import mongoose from "mongoose";
import User from "../../models/User.js";
import PTRequest from "../../models/PTRequest.js";
import Clinic from "../../models/Clinic.js";
import Appointment from "../../models/Appointment.js";
import Post from "../../models/Post.js";
import Comment from "../../models/Comment.js";
import ClinicPromotion from "../../models/ClinicPromotion.js";
import PTPromotion from "../../models/PTPromotion.js";
import CopyrightReport from "../../models/CopyrightReport.js";
import AIGeneratedContent from "../../models/AIGeneratedContent.js";
import AIActivityLog from "../../models/AIActivityLog.js";
import { runAgent } from "../core/agentManager.js";

/*
Virtual Administrator — Phase 3.
Daily monitoring: aggregates platform stats via plain MongoDB queries,
asks the LLM to summarize + flag anomalies, stores the report in
AIActivityLog, and (via adminMonitorScheduler) emails admins.
READ-ONLY by design — never mutates platform data.
*/

// Africa/Dar_es_Salaam is UTC+3 year-round (no DST)
const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

// Start of the current day in EAT — matches the scheduler's timezone
// so "today's" counts aren't truncated by server-local midnight.
export const dayStart = () => {
  const eatNow = new Date(Date.now() + EAT_OFFSET_MS);
  return new Date(
    Date.UTC(
      eatNow.getUTCFullYear(),
      eatNow.getUTCMonth(),
      eatNow.getUTCDate(),
    ) - EAT_OFFSET_MS,
  );
};

// Strip markdown syntax so the report renders as clean plain text
// (emails, admin UI, logs) even if the model slips.
const toPlainText = (text) =>
  (text || "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "- ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .trim();

// Anomaly thresholds — conservative; flags require human review
const THRESHOLDS = {
  pendingPTRequests: 10,
  pendingCopyrightReports: 5,
  pendingAIContent: 10,
  newUsersSpike: 50,
};

/**
 * Gather platform stats via conventional MongoDB queries, then ask the
 * LLM to summarize + flag anomalies. The LLM interprets; it never invents numbers.
 */
export const generateReport = async () => {
  // Rolling 24-hour window ending now — avoids empty "today" reports
  // early in the day and matches what admins expect from a daily digest.
  const now = new Date();
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const periodLabel = `last 24 hours (${since.toISOString()} → ${now.toISOString()})`;
  const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const [
    newUsers,
    pendingPTLicenses,
    pendingClinicJoinRequests,
    newClinics,
    newPosts,
    newComments,
    appointmentsInWindow,
    pendingReports,
    expiringClinicPromos,
    expiringPTPromos,
    pendingAIContent,
    pendingForumContent,
    flaggedLogs,
  ] = await Promise.all([
    User.countDocuments({ createdAt: { $gte: since } }),
    // PT license verifications — what admins actually action in the dashboard
    User.countDocuments({
      role: "physiotherapist",
      "ptProfile.licenses": {
        $elemMatch: { verificationStatus: "pending" },
      },
    }),
    // Clinic→PT join requests awaiting the PT's response (not admin-actionable)
    PTRequest.countDocuments({ status: "pending" }),
    Clinic.countDocuments({ createdAt: { $gte: since } }),
    Post.countDocuments({ createdAt: { $gte: since } }),
    Comment.countDocuments({ createdAt: { $gte: since } }),
    Appointment.countDocuments({ createdAt: { $gte: since } }),
    CopyrightReport.countDocuments({ status: "pending" }),
    ClinicPromotion.countDocuments({
      status: "active",
      endAt: { $gte: new Date(), $lte: weekAhead },
    }),
    PTPromotion.countDocuments({
      status: "active",
      endAt: { $gte: new Date(), $lte: weekAhead },
    }),
    AIGeneratedContent.countDocuments({ status: "pending_review" }),
    AIGeneratedContent.countDocuments({
      agent: "forumContent",
      status: "pending_review",
    }),
    AIActivityLog.countDocuments({
      requiresHumanReview: true,
      reviewedAt: null,
    }),
  ]);

  const stats = {
    period: periodLabel,
    newUserRegistrations: newUsers,
    pendingPTLicenseVerifications: pendingPTLicenses,
    pendingClinicJoinRequestsAwaitingPT: pendingClinicJoinRequests,
    newClinics,
    newForumPosts: newPosts,
    newForumComments: newComments,
    appointmentsCreated: appointmentsInWindow,
    pendingCopyrightReports: pendingReports,
    promotionsExpiringWithin7Days: expiringClinicPromos + expiringPTPromos,
    aiDraftsAwaitingReview: pendingAIContent,
    pendingForumContentGenerated: pendingForumContent,
    aiItemsRequiringReview: flaggedLogs,
  };

  // Rule-based anomaly flags — deterministic, stored for human review
  const anomalies = [];
  if (pendingPTLicenses > THRESHOLDS.pendingPTRequests)
    anomalies.push(
      `${pendingPTLicenses} PT license verifications pending (threshold ${THRESHOLDS.pendingPTRequests})`,
    );
  if (pendingReports > THRESHOLDS.pendingCopyrightReports)
    anomalies.push(
      `${pendingReports} pending copyright reports (threshold ${THRESHOLDS.pendingCopyrightReports})`,
    );
  if (pendingAIContent > THRESHOLDS.pendingAIContent)
    anomalies.push(
      `${pendingAIContent} AI drafts awaiting review (threshold ${THRESHOLDS.pendingAIContent})`,
    );
  if (newUsers > THRESHOLDS.newUsersSpike)
    anomalies.push(
      `${newUsers} new registrations in 24h — possible spike/bot activity`,
    );

  const prompt = `Here is the FizioMidia platform activity data for the ${periodLabel} (all numbers are exact database counts):

${JSON.stringify(stats, null, 2)}

Rule-based anomaly flags already detected: ${anomalies.length ? anomalies.join("; ") : "none"}

Write a concise admin report (max 300 words):
1. State the reporting period clearly (the "period" field above)
2. Summary of activity
3. Items needing attention (pending PT license verifications, copyright reports, AI drafts awaiting review, expiring promotions)
4. Comment on the flagged anomalies — are they genuinely concerning or within normal range?
Use the exact numbers provided; do not invent counts.
IMPORTANT: Output PLAIN TEXT only — no markdown. Never use **bold**, *italic*, # headers, bullet symbols like • or -, or [links](url). Use simple sentences and numbered lists like "1." if needed.`;

  const result = await runAgent("virtualAdmin", prompt, {
    maxOutputTokens: 900,
    temperature: 0.4,
  });

  if (!result.ok) {
    await AIActivityLog.create({
      agent: "virtualAdmin",
      action: "REPORT_GENERATION_FAILED",
      details: { code: result.code, error: result.error },
    });
    return { ok: false, error: result.error, code: result.code, stats };
  }

  // Store the report so GET /api/ai/admin/daily-report can serve it later
  await AIActivityLog.create({
    agent: "virtualAdmin",
    action: "REPORT_GENERATED",
    model: result.model,
    tokensUsed: (result.promptTokens || 0) + (result.completionTokens || 0),
    details: { stats, anomalies, report: toPlainText(result.text) },
  });

  // Persist anomaly flags for the human-review queue
  for (const anomaly of anomalies) {
    await AIActivityLog.create({
      agent: "virtualAdmin",
      action: "ANOMALY_FLAGGED",
      requiresHumanReview: true,
      details: { anomaly, stats },
    });
  }

  return {
    ok: true,
    report: toPlainText(result.text),
    stats,
    anomalies,
    model: result.model,
  };
};;;;;;;
