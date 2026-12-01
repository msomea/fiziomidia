import User from "../models/User.js";
import { sendEmail } from "./sendEmailService.js";

const fmt = (d) =>
  new Date(d).toLocaleString("en-GB", {
    timeZone: "Africa/Dar_es_Salaam",
    dateStyle: "medium",
    timeStyle: "short",
  });

const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

/**
 * Notify the requester (dashboard + email) that an appointment was rescheduled.
 * For owner-created appointments the "requester" is the creator, so the actual
 * patient identity comes from patientDetails when present.
 */
export const notifyAppointmentRescheduled = async (
  appointment,
  oldScheduledAt,
  newScheduledAt,
) => {
  try {
    const patientName =
      appointment.patientDetails?.fullName ||
      appointment.requester?.fullName ||
      "there";
    const providerName =
      appointment.clinic?.name ||
      appointment.pt?.fullName ||
      "your provider";

    const message = `Your appointment with ${providerName} was rescheduled from ${fmt(
      oldScheduledAt,
    )} to ${fmt(newScheduledAt)}.`;

    // Dashboard notification — only for registered requesters who are not the actor
    if (appointment.requester?._id || appointment.requester) {
      const requesterUser = await User.findById(appointment.requester._id || appointment.requester);
      if (requesterUser) {
        requesterUser.notifications.push({
          type: "appointment_rescheduled",
          message,
          priority: "update",
          relatedId: appointment._id,
          relatedModel: "Appointment",
          read: false,
          createdAt: new Date(),
        });
        await requesterUser.save();
      }
    }

    // Email — to patientDetails.email (unregistered) or requester email
    const to =
      appointment.patientDetails?.email || appointment.requester?.email;
    if (to) {
      const html = `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto">
          <h2 style="color:#0e7c66">Appointment Rescheduled</h2>
          <p>Hi ${escapeHtml(patientName)},</p>
          <p>Your appointment with <strong>${escapeHtml(
            providerName,
          )}</strong> has been rescheduled.</p>
          <table style="border-collapse:collapse;margin:16px 0">
            <tr><td style="padding:4px 12px;color:#666">Previous</td><td style="padding:4px 12px">${fmt(
              oldScheduledAt,
            )}</td></tr>
            <tr><td style="padding:4px 12px;color:#666">New</td><td style="padding:4px 12px"><strong>${fmt(
              newScheduledAt,
            )}</strong></td></tr>
          </table>
          <p style="color:#666;font-size:12px">FizioMidia &mdash; info@mail.fiziomidia.org</p>
        </div>`;
      await sendEmail({
        to,
        subject: `Appointment rescheduled — ${fmt(newScheduledAt)}`,
        html,
      });
    }
  } catch (err) {
    console.error("Failed to send reschedule notification:", err);
    // Never fail the reschedule because of notification issues
  }
};
