import mongoose from "mongoose";
import ForumSub from "../../models/ForumSub.js";
import Post from "../../models/Post.js";
import AIGeneratedContent from "../../models/AIGeneratedContent.js";
import AIActivityLog from "../../models/AIActivityLog.js";
import { runAgent } from "../core/agentManager.js";
import { CRON_TIMEZONE } from "../../utils/cronTimezone.js";
import {
  getRelevantTerms,
  formatTermsForPrompt,
  enforceGlossary,
} from "../services/glossaryService.js";

/*
Forum Content Agent — Phase 0 stub.
Phase 2 implements: scheduler, dedupe, full generation pipeline,
approval emails, publish-on-approve.
This stub provides the generation entry point used by tests/admin.
*/

const MAX_TITLE_CONTEXT = 400;
const NON_REJECTED_STATUSES = [
  "draft",
  "pending_review",
  "approved",
  "published",
  "regeneration_requested",
];

const normalizeTopic = (value) =>
  (value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const tzOffsetMs = (timeZone, date) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const asUTC = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour) % 24,
    Number(map.minute),
    Number(map.second),
  );
  return asUTC - date.getTime();
};

const startOfToday = (timeZone) => {
  const now = new Date();
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const guess = new Date(`${ymd}T00:00:00Z`);
  return new Date(guess.getTime() - tzOffsetMs(timeZone, guess));
};

/**
 * Generate a draft topic for a forum subcategory.
 * Saves as AIGeneratedContent with status "pending_review" — NEVER publishes.
 * @param {string|mongoose.Types.ObjectId} forumSubId
 */
export const generateDraft = async (forumSubId) => {
  const sub = await ForumSub.findById(forumSubId).lean();
  if (!sub)
    return {
      ok: false,
      error: "Forum subcategory not found",
      code: "FORUM_SUB_NOT_FOUND",
    };

  // English title/description give the agent the subforum's real purpose;
  // output stays Kiswahili regardless.
  const subNameEn = sub.title?.en || sub.title?.sw || "general";
  const subTitleSw = sub.title?.sw || sub.title?.en || "general";
  const subDescEn = sub.description?.en || sub.description?.sw || "";

  const startToday = startOfToday(CRON_TIMEZONE);

  const [postDocs, aiDraftDocs, allSubs, rejected, todayDrafts] =
    await Promise.all([
      // ALL post titles in this subforum — no limit
      Post.find({ sub: forumSubId })
        .sort({ createdAt: -1 })
        .select("title createdAt")
        .lean(),
      // ALL non-rejected AI draft titles forum-wide — catches drafts from
      // other subforums and earlier runs of the same cron job
      AIGeneratedContent.find({
        agent: "forumContent",
        status: { $in: NON_REJECTED_STATUSES },
      })
        .sort({ createdAt: -1 })
        .select("title forumSub createdAt")
        .lean(),
      ForumSub.find({}).select("title").lean(),
      // Rejected drafts — cheap avoid-list so the agent doesn't reproduce them
      AIGeneratedContent.find({
        agent: "forumContent",
        forumSub: forumSubId,
        status: { $in: ["rejected", "regeneration_requested"] },
      })
        .sort({ createdAt: -1 })
        .limit(10)
        .select("title reviewNotes")
        .lean(),
      // Everything the forumContent agent produced today (forum-wide)
      AIGeneratedContent.find({
        agent: "forumContent",
        createdAt: { $gte: startToday },
        status: { $ne: "rejected" },
      })
        .select("topic title")
        .lean(),
    ]);

  const subNameById = new Map(
    allSubs.map((s) => [
      String(s._id),
      s.title?.en || s.title?.sw || "general",
    ]),
  );

  // Merge post titles + AI draft titles, newest first, capped for prompt size
  const covered = [
    ...postDocs.map((p) => ({ at: p.createdAt, line: `- ${p.title}` })),
    ...aiDraftDocs.map((d) => ({
      at: d.createdAt,
      line: `- [${subNameById.get(String(d.forumSub)) || "forum"}] ${d.title}`,
    })),
  ]
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, MAX_TITLE_CONTEXT);
  const coveredTitles = covered.map((c) => c.line).join("\n");
  const titlesTruncated =
    postDocs.length + aiDraftDocs.length > MAX_TITLE_CONTEXT;

  const rejectedList = rejected
    .map(
      (r) =>
        `- "${r.title}"${r.reviewNotes ? ` (rejected because: ${r.reviewNotes})` : ""}`,
    )
    .join("\n");

  const todayList = todayDrafts
    .map((d) => `- ${d.topic ? `${d.topic} — ` : ""}${d.title}`)
    .join("\n");

  // Pull only the glossary terms relevant to this subforum — the full
  // glossary is too large to include in every prompt.
  const glossaryContext = [subNameEn, subDescEn, subTitleSw]
    .filter(Boolean)
    .join(" ");
  const relevantTerms = getRelevantTerms(glossaryContext, 40);
  const glossarySection = relevantTerms.length
    ? `\nAdditional Kiswahili terminology relevant to this subforum — use these exact terms:\n${formatTermsForPrompt(relevantTerms)}\n`
    : "";

  const prompt = `You are an experienced Kiswahili health educator writing for the FizioMidia physiotherapy community forum.

Subforum: "${subNameEn}"${subDescEn ? ` — ${subDescEn}` : ""}
The subforum name/description above is in English for YOUR understanding only — your entire OUTPUT must be in Kiswahili. Write ONE in-depth educational discussion post in fluent, natural Kiswahili about a topic genuinely relevant to this subforum's purpose.
${glossarySection}
Topics and titles already covered (published posts in this subforum + AI drafts across the whole forum) — DO NOT repeat or closely duplicate these, and do NOT cover the same condition or matter even under a different topic label or angle:
${coveredTitles || "(none)"}${titlesTruncated ? "\n(older titles omitted)" : ""}

Topics already covered TODAY across the whole forum — do NOT write about the same condition or matter today:
${todayList || "(none)"}

STRUCTURE — follow this proven format used by our most-read posts:
1. KICHWA (title): catchy, under 120 characters, may use CAPS for emphasis, in Kiswahili.
Previously REJECTED drafts for this subforum — do NOT reuse these topics, angles, or repeat the same mistakes:
${rejectedList || "(none)"}

2. MWILI (body), 400-600 words, MUST contain ALL of these sections in order:
   a. Opening hook: a common myth or question patients ask (e.g. "Je, kila mgonjwa ... anahitaji ...?")
   b. Short background: explain the condition/problem in simple terms (2-3 short paragraphs)
   c. 3-5 numbered sections ("1.", "2.", ...) each with a clear sub-heading line, covering causes, what helps, what does NOT help, and when to see a professional
   d. Use short bullet lists (lines starting with "- ") for symptoms, exercises, or warnings
   e. A "Tahadhari" or warnings paragraph about what patients/families should avoid
   f. Closing: key takeaway message + one open discussion question for readers

STYLE EXAMPLE (structure only — write your OWN topic, do NOT copy this):
"Je, kila mgonjwa aliyepata kiharusi anahitaji kufanyiwa masaji?\n\nKiharusi (Stroke) ni tatizo linalotokea pale damu inaposhindwa kufika vizuri kwenye sehemu ya ubongo...\n\nKatika jamii zetu, kuna dhana kwamba... Lakini je, hii ni kweli?\n\nJibu ni HAPANA...\n\n1. Kwa nini masaji si tiba kuu ya kiharusi?\nKiharusi husababisha madhara kwenye ubongo...\n- Kupungua kwa nguvu za misuli\n- Kupooza upande mmoja wa mwili\n- Kukakamaa kwa misuli\n\n2. Ni matibabu gani yana umuhimu zaidi baada ya kiharusi?\nTiba ya Fiziotherapia (Physiotherapy) ni sehemu muhimu...\n\n3. Tahadhari kwa wagonjwa na walezi\n- Epuka kukanda au kuvuta kwa nguvu...\n- Usilazimishe kiungo kilichokakamaa...\n\nUjumbe muhimu: Kumsaidia mtu aliyepata kiharusi hakumaanishi kumfanyia masaji kila siku... Je, unajuaje wewe kuhusu matibabu ya kiharusi katika jamii yako?"

RULES:
- The ENTIRE output must be in Kiswahili — no English sentences (medical terms in brackets are OK)
- Use CORRECT Kiswahili medical terms — follow this glossary (English in brackets is allowed once for clarity):
  spinal cord = uti wa mgongo | brain = ubongo | stroke = kiharusi | physiotherapy = fiziotherapia | physiotherapist = mfiziotherapia |physiotherapists = wafiziotherapia |
  back pain = maumivu ya mgongo | neck pain = maumivu ya shingo | joint = kiungo | muscle = msuli
  ligament = mshipi wa viungo | tendon = mshipi wa misuli | bone = mfupa | fracture = mvunjiko wa mfupa
  sprain = kuteguka kiungo | arthritis = baridi yabisi (rheumatoid arthritis = uvimbe wa viungo)
  osteoporosis = udhaifu wa mifupa | herniated disc = diski iliyoteleza
  rehabilitation = utengamao| exercise = mazoezi | posture = mkao wa mwili | chronic pain = maumivu sugu
  inflammation = uvimbe | swelling = uvimbe | numbness = ganzi | paralysis = kupooza | wheelchair = kiti mwendo
  crutches = fimbo za kutembelea | brace = kifaa cha kuzuia kiungo | massage = masaji | ultrasound therapy = tiba ya ultrasound
  electrotherapy = tiba ya umeme | hydrotherapy = tiba ya maji | heat therapy = tiba ya joto | cold therapy = tiba ya baridi
  patient = mgonjwa | caregiver = mlezi | clinic = kliniki | hospital = hospitali | doctor = daktari | balance = usawa wa mwili | coordination = uratibu wa mwili |
  diagnosis = utambuzi | treatment = matibabu | recovery = kupona | prevention = kuzuia | symptoms = dalili
- Be accurate, safe, and encouraging; never diagnose or prescribe
- Write the FULL body — do not stop early, do not summarize, do not use placeholders
- NO MARKDOWN — the forum is plain text. Never use **bold**, *italic*, # headers, inline code, or [links](url). Write list items as plain lines starting with "- " followed by a short phrase, e.g.:
  - Kuongezeka kwa uvimbe
  - Maumivu yanayozidi baada ya saa 48
  NOT like: "- **Kipengele (Kingine):** maelezo marefu..."
- Format your response EXACTLY as:
TOPIC: <2-5 word topic label in Kiswahili, e.g. "maumivu ya shingo">
KICHWA: <title in Kiswahili>
MWILI:
<full body in Kiswahili>`;

  const callModel = async (extraInstruction = "") => {
    const fullPrompt = extraInstruction
      ? `${prompt}\n\n${extraInstruction}`
      : prompt;
    const runOnce = () =>
      runAgent("forumContent", fullPrompt, {
        // 400-600 word post needs ~2-3k tokens; 10k invited runaway output
        // and 60s+ generations that hit the provider timeout.
        maxOutputTokens: 10000,
        temperature: 0.8,
        timeoutMs: 120_000,
      });

    let r = await runOnce();
    // One automatic retry on transient failures — generation is slow but valuable
    if (
      !r.ok &&
      [
        "AI_TIMEOUT",
        "AI_EMPTY_RESPONSE",
        "AI_NETWORK_ERROR",
        "AI_HTTP_503",
      ].includes(r.code)
    ) {
      // 503 = model overloaded — brief backoff before retrying
      if (r.code === "AI_HTTP_503")
        await new Promise((res) => setTimeout(res, 5000));
      r = await runOnce();
    }
    return r;
  };

  const parseGeneration = (text) => {
    const topicMatch = text.match(/^TOPIC:\s*(.+)$/im);
    const titleMatch = text.match(/^(?:KICHWA|TITLE):\s*(.+)$/im);
    const bodyMatch = text.match(/(?:MWILI|BODY):\s*([\s\S]+)$/i);
    return {
      topic: topicMatch ? topicMatch[1].trim() : null,
      title: titleMatch ? titleMatch[1].trim() : null,
      body: bodyMatch ? bodyMatch[1].trim() : text,
    };
  };

  const topicTakenToday = async (topicLabel) => {
    const norm = normalizeTopic(topicLabel);
    if (!norm) return false;
    const todays = await AIGeneratedContent.find({
      agent: "forumContent",
      createdAt: { $gte: startToday },
      status: { $ne: "rejected" },
      topic: { $ne: null },
    })
      .select("topic")
      .lean();
    return todays.some((d) => normalizeTopic(d.topic) === norm);
  };

  const logGenerationFailure = async (details, requiresHumanReview = false) => {
    await AIActivityLog.create({
      agent: "forumContent",
      action: "CONTENT_GENERATION_FAILED",
      details: { forumSubId: String(forumSubId), ...details },
      requiresHumanReview,
    });
  };

  const handleModelFailure = async (result) => {
    await logGenerationFailure(
      { code: result.code, error: result.error },
      result.code === "AI_QUOTA_EXCEEDED",
    );
    return { ok: false, error: result.error, code: result.code };
  };

  const handleTooShort = async (text, bodyLength) => {
    await logGenerationFailure(
      {
        code: "CONTENT_TOO_SHORT",
        error: `Generated body too short (${bodyLength} chars)`,
        rawPreview: text.slice(0, 300),
      },
      true,
    );
    return {
      ok: false,
      error: "Generated body too short — please regenerate",
      code: "CONTENT_TOO_SHORT",
    };
  };

  let result = await callModel();
  if (!result.ok) return handleModelFailure(result);

  let parsed = parseGeneration(result.text);
  if (parsed.body.length < 300)
    return handleTooShort(result.text, parsed.body.length);

  // One-per-topic-per-day guard (forum-wide): if the generated topic was
  // already used today, retry once demanding a different topic.
  if (parsed.topic && (await topicTakenToday(parsed.topic))) {
    result = await callModel(
      `IMPORTANT: A draft on the topic "${parsed.topic}" was already generated today. You MUST choose a completely DIFFERENT topic and condition that is not covered today.`,
    );
    if (!result.ok) return handleModelFailure(result);
    parsed = parseGeneration(result.text);
    if (parsed.body.length < 300)
      return handleTooShort(result.text, parsed.body.length);
    if (parsed.topic && (await topicTakenToday(parsed.topic))) {
      await logGenerationFailure(
        {
          code: "DUPLICATE_TOPIC_TODAY",
          error: `Topic "${parsed.topic}" already generated today`,
          topic: parsed.topic,
        },
        true,
      );
      return {
        ok: false,
        error: "Generated topic already covered today — please regenerate",
        code: "DUPLICATE_TOPIC_TODAY",
      };
    }
  }

  // Deterministic terminology enforcement — replace English glossary terms
  // with Kiswahili (parenthesized clarifications are preserved).
  const enforcedTitle = enforceGlossary(parsed.title || "");
  const enforcedBody = enforceGlossary(parsed.body);
  const glossaryReplacements =
    enforcedTitle.replacements + enforcedBody.replacements;

  const title = enforcedTitle.text || `Majadiliano: ${subTitleSw}`;
  const body = enforcedBody.text;
  const topic = parsed.topic ? normalizeTopic(parsed.topic) || null : null;

  const draft = await AIGeneratedContent.create({
    agent: "forumContent",
    forumSub: forumSubId,
    title,
    body,
    topic,
    language: "sw",
    status: "pending_review",
    model: result.model,
    promptTokens: result.promptTokens,
    completionTokens: result.completionTokens,
  });

  await AIActivityLog.create({
    agent: "forumContent",
    action: "CONTENT_GENERATED",
    generatedContent: draft._id,
    model: result.model,
    tokensUsed: (result.promptTokens || 0) + (result.completionTokens || 0),
    details: { glossaryReplacements },
  });

  return { ok: true, draft };
};;
