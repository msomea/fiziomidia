import Appointment from "../models/Appointment.js";
import { invalidateAppointmentCaches } from "../utils/redis.js";
import Clinic from "../models/Clinic.js";
import AvailabilityBlock from "../models/AvailabilityBlock.js";
import mongoose from "mongoose";
import User from "../models/User.js";
import { notifyAppointmentRescheduled } from "../services/appointmentNotificationService.js";
import {
  createEATDateTime,
  normalizeSlots,
  checkInternalSlotConflicts,
  toWallISO,
} from "../utils/appointmentSlots.js";

// Check for conflicting appointments
const checkAppointmentConflict = async (
  ptId,
  scheduledAt,
  durationMinutes = 60,
  excludeId = null,
  hasWorkingHours = true,
) => {
  try {
    if (!hasWorkingHours) {
      return { hasConflict: false };
    }

    const appointmentStart = new Date(scheduledAt);
    const appointmentEnd = new Date(
      appointmentStart.getTime() + durationMinutes * 60 * 1000,
    );

    // Add 10-minute buffer for more flexible scheduling
    const bufferedStart = new Date(appointmentStart.getTime() - 10 * 60 * 1000);
    const bufferedEnd = new Date(appointmentEnd.getTime() + 10 * 60 * 1000);

    // Build query to find potentially overlapping appointments within buffered time range
    const conflictQuery = {
      pt: new mongoose.Types.ObjectId(ptId),
      status: { $in: ["pending", "accepted"] }, // Only check active appointments
      scheduledAt: {
        $gte: new Date(bufferedStart.toISOString()), // Start from buffered start time
        $lt: new Date(bufferedEnd.toISOString()), // End at buffered end time
      },
    };

    // Exclude current appointment if updating
    if (excludeId) {
      conflictQuery._id = { $ne: new mongoose.Types.ObjectId(excludeId) };
    }

    const conflictingAppointments = await Appointment.find(conflictQuery);

    for (const conflict of conflictingAppointments) {
      const conflictStart = new Date(conflict.scheduledAt);
      const conflictEnd = new Date(
        conflictStart.getTime() + conflict.durationMinutes * 60 * 1000,
      );

      // Check for time overlap with 10-minute buffer
      // Case 1: New appointment (with buffer) starts during existing appointment
      if (bufferedStart >= conflictStart && bufferedStart < conflictEnd) {
        return {
          hasConflict: true,
          conflict,
          reason: "Time slot too close to existing appointment",
          conflictTime: `${conflictStart.toTimeString().slice(0, 5)} - ${conflictEnd.toTimeString().slice(0, 5)}`,
        };
      }

      // Case 2: New appointment (with buffer) ends during existing appointment
      if (bufferedEnd > conflictStart && bufferedEnd <= conflictEnd) {
        return {
          hasConflict: true,
          conflict,
          reason: "Time slot overlaps with existing appointment",
          conflictTime: `${conflictStart.toTimeString().slice(0, 5)} - ${conflictEnd.toTimeString().slice(0, 5)}`,
        };
      }

      // Case 3: New appointment (with buffer) completely contains existing appointment
      if (bufferedStart <= conflictStart && bufferedEnd >= conflictEnd) {
        return {
          hasConflict: true,
          conflict,
          reason: "Time slot conflicts with existing appointment",
          conflictTime: `${conflictStart.toTimeString().slice(0, 5)} - ${conflictEnd.toTimeString().slice(0, 5)}`,
        };
      }

      // Case 4: Existing appointment starts during new appointment's buffered time
      if (conflictStart >= bufferedStart && conflictStart < bufferedEnd) {
        return {
          hasConflict: true,
          conflict,
          reason: "Time slot too close to existing appointment",
          conflictTime: `${conflictStart.toTimeString().slice(0, 5)} - ${conflictEnd.toTimeString().slice(0, 5)}`,
        };
      }
    }

    return { hasConflict: false };
  } catch (error) {
    throw new Error(
      `Change time, PT has existing appointment: ${error.message}`,
    );
  }
};

// Check for overlapping availability blocks (breaks) owned by a user/clinic
const checkBlockConflict = async ({ ownerId, clinicId, start, end }) => {
  const query = {
    start: { $lt: end },
    end: { $gt: start },
  };
  if (clinicId) query.clinic = clinicId;
  else query.owner = ownerId;
  const block = await AvailabilityBlock.findOne(query);
  return { hasConflict: !!block, block };
};

// Validate PT availability for requested date and time
const validatePTAvailability = async (ptId, date, time) => {
  const pt = await User.findById(ptId);
  if (!pt || pt.role !== "physiotherapist") {
    throw new Error("Physiotherapist not found");
  }

  // Check if PT is accepting new patients
  if (!pt.ptProfile?.availability?.isAcceptingNewPatients) {
    throw new Error("Physiotherapist is not accepting new patients");
  }

  // Check if next available date is set and in the future
  if (pt.ptProfile?.availability?.nextAvailableDate) {
    const nextAvailable = new Date(pt.ptProfile.availability.nextAvailableDate);
    const requestedDate = new Date(date);
    if (requestedDate < nextAvailable) {
      throw new Error(
        `Physiotherapist is not available until ${nextAvailable.toDateString()}`,
      );
    }
  }

  // Check working hours for the requested day (use EAT timezone)
  const scheduledDateTime = createEATDateTime(date, time);
  const dayOfWeek = scheduledDateTime.toLocaleDateString("en-US", {
    weekday: "long",
    timeZone: "Africa/Dar_es_Salaam",
  });

  const workingHours = pt.ptProfile?.workingHours?.find(
    (wh) => wh.dayOfWeek === dayOfWeek && wh.isAvailable,
  );

  if (!workingHours) {
    // If no working hours are configured, allow booking (more user-friendly)
    // PTs should configure working hours in their profile for proper scheduling
    console.log(
      `[INFO] No working hours configured for ${dayOfWeek}, allowing booking`,
    );
    return { hasWorkingHours: false, isValid: true };
  }

  // Validate time is within working hours
  if (time < workingHours.from || time > workingHours.to) {
    throw new Error(
      `Requested time ${time} is outside working hours (${workingHours.from} - ${workingHours.to})`,
    );
  }

  return { hasWorkingHours: true, isValid: true };
};

// Request a new appointment (single or recurring multi-slot)
export const requestAppointment = async (req, res) => {
  try {
    const {
      pt,
      clinic,
      notes,
      durationMinutes = 60,
      appointmentType,
    } = req.body; // pt = selected PT ID, clinic = selected clinic ID
    const requesterId = req.user._id; // get logged-in member

    if (!pt) return res.status(400).json({ message: "PT is required" });

    const slotList = normalizeSlots(req.body);
    if (slotList.length === 0) {
      return res
        .status(400)
        .json({ message: "Date/time or slots are required" });
    }

    // Validate every requested slot before creating anything
    const validatedSlots = [];
    for (const slot of slotList) {
      const { date, time } = slot;
      const scheduledAt = createEATDateTime(date, time);

      // Validate PT availability
      let availabilityResult;
      try {
        availabilityResult = await validatePTAvailability(pt, date, time);
      } catch (validationError) {
        return res.status(400).json({
          message: "Check PT Availability",
          error: `${date} ${time}: ${validationError.message}`,
        });
      }

      // Check conflicts against existing appointments
      try {
        const conflictCheck = await checkAppointmentConflict(
          pt,
          scheduledAt,
          durationMinutes,
          null,
          availabilityResult.hasWorkingHours,
        );
        if (conflictCheck.hasConflict) {
          return res.status(409).json({
            message: "Appointment conflict detected",
            error: `${date} ${time}: ${conflictCheck.reason}. Conflicting time: ${conflictCheck.conflictTime}`,
            conflict: conflictCheck.conflict,
          });
        }
      } catch (conflictError) {
        return res.status(500).json({
          message: "Change time, PT has existing appointment",
          error: conflictError.message,
        });
      }

      validatedSlots.push({ date, time, scheduledAt });
    }

    // Ensure the requested slots don't overlap each other
    const internal = checkInternalSlotConflicts(slotList, durationMinutes);
    if (internal.hasConflict) {
      return res.status(409).json({
        message: "Appointment conflict detected",
        error: internal.reason,
      });
    }

    const isRecurring =
      appointmentType === "recurring" || validatedSlots.length > 1;
    const seriesId = isRecurring ? new mongoose.Types.ObjectId() : undefined;

    const created = [];
    for (const slot of validatedSlots) {
      const appointment = new Appointment({
        requester: new mongoose.Types.ObjectId(requesterId),
        pt: new mongoose.Types.ObjectId(pt),
        clinic: clinic ? new mongoose.Types.ObjectId(clinic) : undefined,
        scheduledAt: slot.scheduledAt,
        durationMinutes: durationMinutes,
        appointmentType: isRecurring ? "recurring" : "single",
        seriesId,
        // Keep legacy fields for backward compatibility
        scheduledDate: slot.date,
        scheduledTime: slot.time,
        notes,
      });
      await appointment.save();
      created.push(appointment);
    }

    // Create notification(s) for the PT
    try {
      const ptUser = await User.findById(pt);
      if (ptUser) {
        const hasWorkingHours = ptUser.ptProfile?.workingHours?.length > 0;

        let notificationMessage;
        let notificationType = "new_appointment";
        let notificationPriority = "important";

        if (isRecurring) {
          notificationMessage = `New recurring appointment request from ${req.user.fullName || "A patient"} with ${created.length} selected slot(s)`;
        } else {
          const slot = validatedSlots[0];
          notificationMessage = `New appointment request from ${req.user.fullName || "A patient"} for ${slot.date} at ${slot.time}`;
        }

        if (!hasWorkingHours) {
          notificationMessage +=
            ". ⚠️ Please configure your working hours in your profile setting for better scheduling.";
          notificationType = "setup_working_hours";
          notificationPriority = "important";
        }

        const notification = {
          type: notificationType,
          message: notificationMessage,
          priority: notificationPriority,
          relatedId: created[0]._id,
          relatedModel: "Appointment",
          read: false,
          createdAt: new Date(),
        };

        ptUser.notifications.push(notification);
        await ptUser.save();

        console.log(
          `📱 Notification sent to PT ${ptUser.fullName} for ${created.length} appointment(s) (Priority: ${notificationPriority})`,
        );
      }
    } catch (notificationError) {
      console.error("Failed to create PT notification:", notificationError);
      // Don't fail the appointment creation if notification fails
    }

    res.status(201).json({
      message: isRecurring
        ? `${created.length} recurring appointments booked successfully`
        : "Appointment booked successfully",
      appointment: created[0],
      appointments: created,
    });
  } catch (error) {
    console.error("Request appointment error:", error);
    res.status(400).json({
      message: "Appointment validation failed",
      error: error.message,
    });
  }
};

// Get appointments
export const getAppointments = async (req, res) => {
  try {
    const { ptId, limit, search, clinic, pt, requester, status } = req.query;
    // Ensure req.user exists
    if (!req.user) {
      return res.status(401).json({ error: "User not authenticated" });
    }
    let filter = {};

    if (req.user.role === "physiotherapist") {
      filter.pt = req.user._id;
    } else if (req.user.role === "member") {
      filter.requester = req.user._id;
    } else if (req.user.role === "admin") {
      // For admin, apply additional filters if provided
      if (ptId) filter.pt = ptId;
      if (pt) filter.pt = pt;
      if (requester) filter.requester = requester;
      if (status) filter.status = status;
      if (clinic) filter.clinic = clinic;

      // Handle search functionality - search across clinic name, PT name, and requester name
      if (search) {
        // Find clinics that match the search term
        const clinics = await Clinic.find({
          name: { $regex: search, $options: "i" },
        }).select("_id");

        // Find PTs that match the search term
        const pts = await User.find({
          fullName: { $regex: search, $options: "i" },
          role: "physiotherapist",
        }).select("_id");

        // Find requesters that match the search term
        const requesters = await User.find({
          fullName: { $regex: search, $options: "i" },
        }).select("_id");

        // Build OR condition for search
        const searchConditions = [];
        if (clinics.length > 0) {
          searchConditions.push({ clinic: { $in: clinics.map((c) => c._id) } });
        }
        if (pts.length > 0) {
          searchConditions.push({ pt: { $in: pts.map((p) => p._id) } });
        }
        if (requesters.length > 0) {
          searchConditions.push({
            requester: { $in: requesters.map((r) => r._id) },
          });
        }

        // If we found any matches, add to filter
        if (searchConditions.length > 0) {
          filter.$or = searchConditions;
        } else {
          // If no matches found, return empty result
          return res.json({ appointments: [] });
        }
      }
    } else if (req.user.role !== "admin") {
      return res.status(403).json({ error: "Forbidden" });
    }

    const appts = await Appointment.find(filter)
      .populate("pt", "fullName email ptProfile.speciality")
      .populate("requester", "fullName email")
      .populate("clinic", "name address")
      .sort({ createdAt: -1 })
      .limit(Number(limit) || 50); // Increased limit for admin

    res.json({ appointments: appts });
  } catch (err) {
    console.error("Appointments API error:", err.message, err.stack);
    res.status(500).json({ error: "Failed to fetch appointments" });
  }
};


// Update appointment status
export const updateAppointmentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, scheduledAt, date, time, durationMinutes, applyToSeries } =
      req.body;
    const appt = await Appointment.findById(id);
    if (!appt) return res.status(404).json({ error: "Not found" });

    const isRequester =
      appt.requester && req.user._id.toString() === appt.requester.toString();
    if (
      req.user.role !== "admin" &&
      req.user._id.toString() !== (appt.pt?._id || appt.pt)?.toString() &&
      !isRequester
    ) {
      return res.status(403).json({ error: "Forbidden" });
    }

    // Only allow valid status updates
    const validStatuses = ["accepted", "declined", "cancelled", "completed"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: "Invalid status value" });
    }

    // Series-wide update: accept/decline/cancel every pending occurrence
    if (applyToSeries && appt.seriesId && status === "accepted") {
      const seriesAppts = await Appointment.find({
        seriesId: appt.seriesId,
        pt: appt.pt,
        status: "pending",
      });

      const updated = [];
      for (const s of seriesAppts) {
        s.status = status;
        await s.save();
        updated.push(s);
      }

      for (const s of updated) {
        await invalidateAppointmentCaches(s);
      }

      // Single notification to the requester summarizing the series
      try {
        if (appt.requester) {
          const requesterUser = await User.findById(appt.requester);
          if (requesterUser) {
            requesterUser.notifications.push({
              type: "appointment_update",
              message: `Your recurring appointment series (${updated.length} appointment(s)) has been ${status}`,
              priority: "update",
              relatedId: appt._id,
              relatedModel: "Appointment",
              read: false,
              createdAt: new Date(),
            });
            await requesterUser.save();
          }
        }
      } catch (e) {
        console.error("Series notification failed:", e);
      }

      return res.json({
        message: `Series updated: ${updated.length} appointment(s) ${status}`,
        appointments: updated,
      });
    }

    // Handle scheduledAt updates (support both new format and legacy)
    let newScheduledAt = appt.scheduledAt;
    if (scheduledAt) {
      newScheduledAt = new Date(scheduledAt);
    } else if (date && time) {
      newScheduledAt = createEATDateTime(date, time);
      appt.scheduledDate = date;
      appt.scheduledTime = time;
    }

    // Check for conflicts if updating time (only for accepted/pending appointments)
    if (
      (scheduledAt || (date && time)) &&
      ["pending", "accepted"].includes(status)
    ) {
      const finalDuration = durationMinutes || appt.durationMinutes || 60;

      // Check if PT has working hours configured
      const ptUser = await User.findById(appt.pt);
      const hasWorkingHours = ptUser?.ptProfile?.workingHours?.length > 0;

      try {
        const conflictCheck = await checkAppointmentConflict(
          appt.pt.toString(),
          newScheduledAt,
          finalDuration,
          id, // Exclude current appointment from conflict check
          hasWorkingHours,
        );
        if (conflictCheck.hasConflict) {
          return res.status(409).json({
            message: "Appointment conflict detected",
            error: `${conflictCheck.reason}. Conflicting time: ${conflictCheck.conflictTime}`,
            conflict: conflictCheck.conflict,
          });
        }
      } catch (conflictError) {
        return res.status(500).json({
          message: "Change time, PT has existing appointment",
          error: conflictError.message,
        });
      }
    }

    appt.status = status;
    appt.scheduledAt = newScheduledAt;

    if (durationMinutes) {
      appt.durationMinutes = durationMinutes;
    }

    await appt.save();

    // Invalidate dashboard caches so PT/member/admin see the new status
    await invalidateAppointmentCaches(appt);

    // Create notification for the PT when updating appointments (remind about working hours if needed)
    try {
      const ptUser = await User.findById(appt.pt);
      if (ptUser) {
        const hasWorkingHours = ptUser.ptProfile?.workingHours?.length > 0;

        if (!hasWorkingHours && (scheduledAt || (date && time))) {
          const setupNotification = {
            type: "setup_working_hours",
            message:
              "⚠️ You updated an appointment but still have no working hours configured. Please set your working hours in your profile for better scheduling.",
            priority: "important",
            relatedId: appt._id,
            relatedModel: "Appointment",
            read: false,
            createdAt: new Date(),
          };

          ptUser.notifications.push(setupNotification);
          await ptUser.save();
        }
      }
    } catch (ptNotificationError) {
      console.error(
        "Failed to create PT reminder notification:",
        ptNotificationError,
      );
    }

    // Create notification for the patient when PT updates appointment status
    try {
      const patientUser = await User.findById(appt.requester);
      if (patientUser) {
        let notificationMessage = "";

        switch (status) {
          case "accepted":
            notificationMessage = `Your appointment for ${new Date(appt.scheduledAt).toLocaleDateString()} at ${new Date(appt.scheduledAt).toTimeString().slice(0, 5)} has been accepted`;
            break;
          case "declined":
            notificationMessage = `Your appointment for ${new Date(appt.scheduledAt).toLocaleDateString()} at ${new Date(appt.scheduledAt).toTimeString().slice(0, 5)} has been declined`;
            break;
          case "cancelled":
            notificationMessage = `Your appointment for ${new Date(appt.scheduledAt).toLocaleDateString()} at ${new Date(appt.scheduledAt).toTimeString().slice(0, 5)} has been cancelled`;
            break;
          case "completed":
            notificationMessage = `Your appointment for ${new Date(appt.scheduledAt).toLocaleDateString()} has been completed`;
            break;
          default:
            notificationMessage = `Your appointment status has been updated to ${status}`;
        }

        const notification = {
          type: "appointment_update",
          message: notificationMessage,
          priority: "update", // Appointment status updates are important
          relatedId: appt._id,
          relatedModel: "Appointment",
          read: false,
          createdAt: new Date(),
        };

        patientUser.notifications.push(notification);
        await patientUser.save();
      }
    } catch (notificationError) {
      console.error(
        "Failed to create patient notification:",
        notificationError,
      );
      // Don't fail the status update if notification fails
    }

    res.json({ appointment: appt });
  } catch (err) {
    console.error("Error updating appointment status:", err);
    res.status(500).json({ error: "Failed to update appointment status" });
  }
};


// Get a single appointment
export const getAppointmentById = async (req, res) => {
  try {
    const { id } = req.params;
    const appt = await Appointment.findById(id)
      .populate("clinic")
      .populate("requester", "fullName email")
      .populate("pt", "fullName email specialization")
    if (!appt) return res.status(404).json({ error: "Appointment not found" });

    const userId = req.user._id.toString();
    const requesterId = appt.requester?._id || appt.requester;
    const ptId = appt.pt?._id || appt.pt;
    if (
      req.user.role === "guest" &&
      userId !== ptId?.toString() &&
      userId !== requesterId?.toString()
    ) {
      return res.status(403).json({ error: "Forbidden" });
    }

    res.json({ appointment: appt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// Get appointments by member
export const getAppointmentsByMember = async (req, res) => {
  try {
    const memberId = req.params.id;

    // Only allow admin or the member themselves
    if (req.user.role !== "admin" && req.user._id.toString() !== memberId) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const appts = await Appointment.find({ requester: memberId })
      .populate("pt", "fullName email phone")
      .populate("requester", "fullName email")
      .populate("clinic", "address name contactPhone")
      .sort({ createdAt: -1 });

    return res.status(200).json({ appts });
  } catch (err) {
    console.error("❌ Failed to fetch data", err);
    return res.status(500).json({ error: err.message });
  }
};

// Get PT availability for booking calendar (busy ranges + working hours)
export const getPTAvailability = async (req, res) => {
  try {
    const { pt, start, end } = req.query;
    if (!pt || !start || !end) {
      return res.status(400).json({ error: "pt, start and end are required" });
    }

    const ptUser = await User.findById(pt).select("ptProfile.workingHours");
    if (!ptUser || ptUser.role !== "physiotherapist") {
      return res.status(404).json({ error: "Physiotherapist not found" });
    }

    // Range in EAT wall time, consistent with createEATDateTime
    const rangeStart = createEATDateTime(start, "00:00");
    const endDate = new Date(`${end}T00:00:00`);
    endDate.setDate(endDate.getDate() + 1);
    const rangeEnd = new Date(endDate.getTime() + 3 * 60 * 60 * 1000);

    const appointments = await Appointment.find({
      pt,
      status: { $in: ["pending", "accepted"] },
      scheduledAt: { $gte: rangeStart, $lt: rangeEnd },
    }).select("scheduledAt durationMinutes");

    const busy = appointments.map((a) => ({
      start: toWallISO(a.scheduledAt),
      end: toWallISO(
        new Date(
          new Date(a.scheduledAt).getTime() +
            (a.durationMinutes || 60) * 60 * 1000,
        ),
      ),
    }));

    // PT break blocks also count as busy
    const blocks = await AvailabilityBlock.find({
      owner: pt,
      start: { $lt: rangeEnd },
      end: { $gt: rangeStart },
    }).select("start end");
    for (const b of blocks) {
      busy.push({ start: toWallISO(b.start), end: toWallISO(b.end) });
    }

    res.json({
      workingHours: ptUser.ptProfile?.workingHours || [],
      busy,
    });
  } catch (err) {
    console.error("PT availability error:", err);
    res.status(500).json({ error: "Failed to fetch availability" });
  }
};

// Reschedule an appointment (PT, clinic owner, or admin — never members)
export const rescheduleAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    const { date, time, durationMinutes, scheduledAt: rawScheduledAt } =
      req.body;

    const appt = await Appointment.findById(id)
      .populate("requester", "fullName email")
      .populate("pt", "fullName email")
      .populate("clinic", "name ownerUserId");
    if (!appt) return res.status(404).json({ error: "Appointment not found" });

    // Members cannot reschedule
    if (req.user.role === "member") {
      return res
        .status(403)
        .json({ error: "Members cannot reschedule appointments" });
    }

    const isPT = appt.pt && req.user._id.toString() === appt.pt._id.toString();
    const isClinicOwner =
      appt.clinic?.ownerUserId &&
      req.user._id.toString() === appt.clinic.ownerUserId.toString();
    if (req.user.role !== "admin" && !isPT && !isClinicOwner) {
      return res.status(403).json({ error: "Forbidden" });
    }

    if (!["pending", "accepted"].includes(appt.status)) {
      return res.status(400).json({
        error: `Cannot reschedule an appointment with status "${appt.status}"`,
      });
    }

    const newScheduledAt = rawScheduledAt
      ? new Date(rawScheduledAt)
      : date && time
        ? createEATDateTime(date, time)
        : null;
    if (!newScheduledAt || isNaN(newScheduledAt.getTime())) {
      return res.status(400).json({ error: "Valid date/time is required" });
    }

    const finalDuration = durationMinutes || appt.durationMinutes || 60;
    const oldScheduledAt = appt.scheduledAt;

    // Conflict check against other appointments
    const ptId = appt.pt?._id || appt.pt;
    if (ptId) {
      const ptUser = await User.findById(ptId);
      const hasWorkingHours = ptUser?.ptProfile?.workingHours?.length > 0;
      const conflictCheck = await checkAppointmentConflict(
        ptId.toString(),
        newScheduledAt,
        finalDuration,
        id,
        hasWorkingHours,
      );
      if (conflictCheck.hasConflict) {
        return res.status(409).json({
          message: "Appointment conflict detected",
          error: `${conflictCheck.reason}. Conflicting time: ${conflictCheck.conflictTime}`,
        });
      }
    }

    // Conflict check against break blocks
    const blockCheck = await checkBlockConflict({
      ownerId: req.user._id,
      clinicId: appt.clinic?._id || appt.clinic || undefined,
      start: newScheduledAt,
      end: new Date(newScheduledAt.getTime() + finalDuration * 60 * 1000),
    });
    if (blockCheck.hasConflict) {
      return res.status(409).json({
        message: "Time slot is blocked",
        error: "The requested time overlaps a scheduled break",
      });
    }

    appt.scheduledAt = newScheduledAt;
    // Keep wall-clock fields in sync. When only an ISO scheduledAt was
    // given, derive the EAT wall time (UTC+3) from the instant.
    if (date) appt.scheduledDate = date;
    else {
      const eat = new Date(newScheduledAt.getTime() + 3 * 60 * 60 * 1000);
      appt.scheduledDate = eat.toISOString().split("T")[0];
    }
    if (time) appt.scheduledTime = time;
    else {
      const eat = new Date(newScheduledAt.getTime() + 3 * 60 * 60 * 1000);
      appt.scheduledTime = eat.toISOString().slice(11, 16);
    }
    if (durationMinutes) appt.durationMinutes = durationMinutes;
    await appt.save();

    await invalidateAppointmentCaches(appt);
    await notifyAppointmentRescheduled(appt, oldScheduledAt, newScheduledAt);

    res.json({
      message: "Appointment rescheduled successfully",
      appointment: appt,
    });
  } catch (err) {
    console.error("Reschedule appointment error:", err);
    res.status(500).json({ error: "Failed to reschedule appointment" });
  }
};

// Create an appointment on behalf of a patient (PT or clinic owner)
// patientMode: "registered" (patientId) | "unregistered" (patientDetails)
export const createManualAppointment = async (req, res) => {
  try {
    const {
      patientMode,
      patientId,
      patientDetails,
      pt,
      clinic,
      date,
      time,
      durationMinutes = 60,
      notes,
    } = req.body;

    if (!date || !time) {
      return res.status(400).json({ error: "Date and time are required" });
    }
    if (!["registered", "unregistered"].includes(patientMode)) {
      return res
        .status(400)
        .json({ error: "patientMode must be 'registered' or 'unregistered'" });
    }

    const creatorId = req.user._id;
    const isAdmin = req.user.role === "admin";
    const isPT = req.user.role === "physiotherapist";

    // Resolve the acting PT (defaults to creator for PTs)
    const effectivePT = pt || (isPT ? creatorId : undefined);
    if (!effectivePT) {
      return res.status(400).json({ error: "A physiotherapist is required" });
    }

    const ptUser = await User.findById(effectivePT);
    if (!ptUser || ptUser.role !== "physiotherapist") {
      return res.status(400).json({ error: "Invalid physiotherapist" });
    }

    // If a clinic is given, verify the actor owns it (or is the PT working there)
    let clinicDoc = null;
    if (clinic) {
      clinicDoc = await Clinic.findById(clinic);
      if (!clinicDoc) {
        return res.status(404).json({ error: "Clinic not found" });
      }
      const ownsClinic =
        clinicDoc.ownerUserId?.toString() === creatorId.toString();
      const worksAtClinic = clinicDoc.physiotherapists?.some(
        (id) => id.toString() === creatorId.toString(),
      );
      if (!isAdmin && !ownsClinic && !worksAtClinic && !isPT) {
        return res.status(403).json({ error: "Forbidden" });
      }
    }

    // Resolve patient
    let requesterId;
    let details = null;
    if (patientMode === "registered") {
      if (!patientId) {
        return res.status(400).json({ error: "patientId is required" });
      }
      const patient = await User.findById(patientId);
      if (!patient) {
        return res.status(404).json({ error: "Patient not found" });
      }
      requesterId = patient._id;
      details = {
        fullName: patient.fullName,
        phone: patient.phone,
        email: patient.email,
      };
    } else {
      if (!patientDetails?.fullName) {
        return res
          .status(400)
          .json({ error: "patientDetails.fullName is required" });
      }
      // requester = creator so ownership checks keep working
      requesterId = creatorId;
      details = {
        fullName: patientDetails.fullName,
        phone: patientDetails.phone,
        email: patientDetails.email,
      };
    }

    const scheduledAt = createEATDateTime(date, time);

    // Validate PT availability
    let availabilityResult;
    try {
      availabilityResult = await validatePTAvailability(
        effectivePT,
        date,
        time,
      );
    } catch (validationError) {
      return res.status(400).json({
        message: "Check PT availability",
        error: validationError.message,
      });
    }

    // Conflict checks
    const conflictCheck = await checkAppointmentConflict(
      effectivePT,
      scheduledAt,
      durationMinutes,
      null,
      availabilityResult.hasWorkingHours,
    );
    if (conflictCheck.hasConflict) {
      return res.status(409).json({
        message: "Appointment conflict detected",
        error: `${conflictCheck.reason}. Conflicting time: ${conflictCheck.conflictTime}`,
      });
    }

    const blockCheck = await checkBlockConflict({
      ownerId: effectivePT,
      clinicId: clinic || undefined,
      start: scheduledAt,
      end: new Date(scheduledAt.getTime() + durationMinutes * 60 * 1000),
    });
    if (blockCheck.hasConflict) {
      return res.status(409).json({
        message: "Time slot is blocked",
        error: "The requested time overlaps a scheduled break",
      });
    }

    const appointment = new Appointment({
      requester: new mongoose.Types.ObjectId(requesterId),
      patientDetails: details,
      pt: new mongoose.Types.ObjectId(effectivePT),
      clinic: clinic ? new mongoose.Types.ObjectId(clinic) : undefined,
      scheduledAt,
      scheduledDate: date,
      scheduledTime: time,
      durationMinutes,
      appointmentType: "single",
      status: "accepted", // owner-created appointments are confirmed
      notes,
    });
    await appointment.save();

    await invalidateAppointmentCaches(appointment);

    // Notify the patient (registered only — unregistered have no account)
    if (patientMode === "registered") {
      try {
        const patient = await User.findById(requesterId);
        if (patient) {
          patient.notifications.push({
            type: "appointment_update",
            message: `An appointment was scheduled for you on ${date} at ${time}${clinicDoc ? ` at ${clinicDoc.name}` : ""}`,
            priority: "update",
            relatedId: appointment._id,
            relatedModel: "Appointment",
            read: false,
            createdAt: new Date(),
          });
          await patient.save();
        }
      } catch (e) {
        console.error("Patient notification failed:", e);
      }
    }

    // Notify the assigned PT if different from creator
    if (effectivePT.toString() !== creatorId.toString()) {
      try {
        const assignedPT = await User.findById(effectivePT);
        if (assignedPT) {
          assignedPT.notifications.push({
            type: "new_appointment",
            message: `New appointment scheduled for you on ${date} at ${time} with ${details.fullName}`,
            priority: "important",
            relatedId: appointment._id,
            relatedModel: "Appointment",
            read: false,
            createdAt: new Date(),
          });
          await assignedPT.save();
        }
      } catch (e) {
        console.error("PT notification failed:", e);
      }
    }

    res.status(201).json({
      message: "Appointment created successfully",
      appointment,
    });
  } catch (err) {
    console.error("Manual appointment creation error:", err);
    res.status(500).json({ error: "Failed to create appointment" });
  }
};

// Delete an appointment
export const deleteAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    const appt = await Appointment.findById(id);
    if (!appt) return res.status(404).json({ error: "Appointment not found" });

    // Only requester, PT, or admin can delete
    const userId = req.user._id.toString();
    const isRequester = appt.requester && userId === appt.requester.toString();
    const isPT = appt.pt && userId === (appt.pt._id || appt.pt).toString();
    if (req.user.role !== "admin" && !isPT && !isRequester) {
      return res.status(403).json({ error: "Forbidden" });
    }

    await appt.deleteOne();

    // Invalidate dashboard caches due to appointment deletion
    await invalidateAppointmentCaches(appt);
    console.log(`🗑️ Dashboard caches invalidated due to appointment deletion`);

    res.json({ message: "Appointment deleted successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
