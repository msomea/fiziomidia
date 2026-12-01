import Appointment from "../models/Appointment.js";
import Clinic from "../models/Clinic.js";
import User from "../models/User.js";
import AvailabilityBlock from "../models/AvailabilityBlock.js";
import mongoose from "mongoose";
import { invalidateAppointmentCaches } from "../utils/redis.js";
import { notifyAppointmentRescheduled } from "../services/appointmentNotificationService.js";
import {
  createEATDateTime,
  normalizeSlots,
  checkInternalSlotConflicts,
  toWallISO,
} from "../utils/appointmentSlots.js";

// Check clinic working hours and availability
const checkClinicAvailability = async (clinicId, date, time) => {
  const clinic = await Clinic.findById(clinicId);
  if (!clinic) {
    throw new Error("Clinic not found");
  }

  // Check if clinic has working hours configured
  const hasWorkingHours = clinic.workingHours && clinic.workingHours.length > 0;

  if (!hasWorkingHours) {
    return { hasWorkingHours: false, isValid: true, clinic };
  }

  // Validate time is within working hours
  const scheduledDateTime = createEATDateTime(date, time);
  const dayOfWeek = scheduledDateTime.toLocaleDateString("en-US", {
    weekday: "long",
    timeZone: "Africa/Dar_es_Salaam",
  });

  const workingHours = clinic.workingHours.find(
    (wh) => wh.dayOfWeek === dayOfWeek && wh.isAvailable,
  );

  if (!workingHours) {
    return { hasWorkingHours: false, isValid: true, clinic };
  }

  // Check if requested time is within working hours
  if (time < workingHours.from || time > workingHours.to) {
    return {
      hasWorkingHours: true,
      isValid: false,
      clinic,
      reason: `Requested time ${time} is outside clinic working hours (${workingHours.from} - ${workingHours.to})`,
    };
  }

  return { hasWorkingHours: true, isValid: true, clinic };
};

// Check for conflicting appointments at clinic level.
// Mirrors getClinicAvailability: only owner-accepted clinic appointments
// block clinic-wide slots. When `ptId` is provided, that PT's active
// (pending/accepted) appointments across all sources are also checked.
const checkClinicAppointmentConflict = async (
  clinicId,
  scheduledAt,
  durationMinutes = 60,
  excludeId = null,
  hasWorkingHours = true,
  ptId = null,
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

    const overlaps = (conflict) => {
      const conflictStart = new Date(conflict.scheduledAt);
      const conflictEnd = new Date(
        conflictStart.getTime() + conflict.durationMinutes * 60 * 1000,
      );
      return bufferedStart < conflictEnd && bufferedEnd > conflictStart;
    };

    const buildQuery = (extra) => ({
      ...extra,
      scheduledAt: {
        $gte: new Date(bufferedStart.toISOString()),
        $lt: new Date(bufferedEnd.toISOString()),
      },
      ...(excludeId
        ? { _id: { $ne: new mongoose.Types.ObjectId(excludeId) } }
        : {}),
    });

    // 1) Clinic-wide: only owner-accepted appointments block slots
    const clinicConflicts = await Appointment.find(
      buildQuery({
        clinic: new mongoose.Types.ObjectId(clinicId),
        status: "accepted",
      }),
    );

    for (const conflict of clinicConflicts) {
      if (overlaps(conflict)) {
        const conflictStart = new Date(conflict.scheduledAt);
        const conflictEnd = new Date(
          conflictStart.getTime() + conflict.durationMinutes * 60 * 1000,
        );
        return {
          hasConflict: true,
          conflict,
          reason: "Time slot conflicts with existing clinic appointment",
          conflictTime: `${conflictStart.toTimeString().slice(0, 5)} - ${conflictEnd.toTimeString().slice(0, 5)}`,
        };
      }
    }

    // 2) PT-specific: that PT's active appointments across all sources
    if (ptId) {
      const ptConflicts = await Appointment.find(
        buildQuery({
          pt: new mongoose.Types.ObjectId(ptId),
          status: { $in: ["pending", "accepted"] },
        }),
      );

      for (const conflict of ptConflicts) {
        if (overlaps(conflict)) {
          const conflictStart = new Date(conflict.scheduledAt);
          const conflictEnd = new Date(
            conflictStart.getTime() + conflict.durationMinutes * 60 * 1000,
          );
          return {
            hasConflict: true,
            conflict,
            reason:
              "Time slot conflicts with existing physiotherapist appointment",
            conflictTime: `${conflictStart.toTimeString().slice(0, 5)} - ${conflictEnd.toTimeString().slice(0, 5)}`,
          };
        }
      }
    }

    return { hasConflict: false };
  } catch (error) {
    throw new Error(
      `Change time, clinic has existing appointment: ${error.message}`,
    );
  }
};

// Request appointment at clinic level (single or recurring multi-slot)
export const requestClinicAppointment = async (req, res) => {
  try {
    const {
      clinic,
      pt,
      notes,
      durationMinutes = 60,
      appointmentType,
    } = req.body;
    const requesterId = req.user._id; // get logged-in member

    if (!clinic) return res.status(400).json({ message: "Clinic is required" });

    const slotList = normalizeSlots(req.body);
    if (slotList.length === 0) {
      return res
        .status(400)
        .json({ message: "Date/time or slots are required" });
    }

    // Fetch clinic once for PT validation and notifications
    const clinicData = await Clinic.findById(clinic);
    if (!clinicData) {
      return res.status(404).json({ message: "Clinic not found" });
    }

    // If PT is specified, validate PT works at this clinic (once)
    if (pt) {
      try {
        const ptUser = await User.findById(pt);
        if (!ptUser || ptUser.role !== "physiotherapist") {
          return res
            .status(400)
            .json({ message: "Invalid physiotherapist selected" });
        }

        const ptWorksAtClinic = clinicData.physiotherapists.some(
          (ptId) => ptId.toString() === pt,
        );

        if (!ptWorksAtClinic) {
          return res.status(400).json({
            message: "Selected physiotherapist does not work at this clinic",
          });
        }
      } catch (ptError) {
        return res.status(400).json({
          message: "Invalid physiotherapist",
          error: ptError.message,
        });
      }
    }

    // Validate every requested slot before creating anything
    const validatedSlots = [];
    let lastAvailability = null;
    for (const slot of slotList) {
      const { date, time } = slot;
      const scheduledAt = createEATDateTime(date, time);

      // Validate clinic availability (working hours)
      let availabilityResult;
      try {
        availabilityResult = await checkClinicAvailability(clinic, date, time);
      } catch (validationError) {
        return res.status(400).json({
          message: "Check clinic availability",
          error: `${date} ${time}: ${validationError.message}`,
        });
      }
      if (availabilityResult && availabilityResult.isValid === false) {
        return res.status(400).json({
          message: "Check clinic availability",
          error: `${date} ${time}: ${availabilityResult.reason}`,
        });
      }
      lastAvailability = availabilityResult;

      // Check for appointment conflicts only if clinic has working hours
      try {
        const conflictCheck = await checkClinicAppointmentConflict(
          clinic,
          scheduledAt,
          durationMinutes,
          null,
          availabilityResult.hasWorkingHours,
          pt || null,
        );
        if (conflictCheck.hasConflict) {
          return res.status(409).json({
            message: "Clinic appointment conflict detected",
            error: `${date} ${time}: ${conflictCheck.reason}. Conflicting time: ${conflictCheck.conflictTime}`,
            conflict: conflictCheck.conflict,
          });
        }
      } catch (conflictError) {
        return res.status(500).json({
          message: "Change time, clinic has existing appointment",
          error: conflictError.message,
        });
      }

      validatedSlots.push({ date, time, scheduledAt });
    }

    // Ensure the requested slots don't overlap each other
    const internal = checkInternalSlotConflicts(slotList, durationMinutes);
    if (internal.hasConflict) {
      return res.status(409).json({
        message: "Clinic appointment conflict detected",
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
        pt: pt ? new mongoose.Types.ObjectId(pt) : undefined,
        clinic: new mongoose.Types.ObjectId(clinic),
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

    // Create notification for the CLINIC OWNER
    try {
      const clinicOwner = await User.findById(clinicData.ownerUserId);

      if (clinicOwner) {
        const hasWorkingHours =
          lastAvailability?.hasWorkingHours ??
          (clinicData.workingHours && clinicData.workingHours.length > 0);

        let notificationMessage;
        let notificationType = "new_clinic_appointment";
        let notificationPriority = "important";

        if (isRecurring) {
          notificationMessage = `New recurring clinic appointment request from ${req.user.fullName || "A patient"} with ${created.length} selected slot(s) at ${clinicData.name}`;
        } else {
          const slot = validatedSlots[0];
          notificationMessage = `New clinic appointment request from ${req.user.fullName || "A patient"} for ${slot.date} at ${slot.time} at ${clinicData.name}`;
        }

        if (!hasWorkingHours) {
          notificationMessage +=
            ". ⚠️ Please configure your clinic working hours for better scheduling.";
          notificationType = "setup_clinic_hours";
          notificationPriority = "important";
        }

        if (!pt) {
          notificationMessage +=
            ". ℹ️ No physiotherapist specified - please assign one.";
          notificationType = "assign_physiotherapist";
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

        clinicOwner.notifications.push(notification);
        await clinicOwner.save();

        // If PT was specified, also notify them
        if (pt) {
          try {
            const ptUser = await User.findById(pt);
            if (ptUser) {
              const ptNotification = {
                type: "clinic_appointment_assigned",
                message: isRecurring
                  ? `New recurring clinic appointment assigned to you from ${req.user.fullName || "A patient"} with ${created.length} slot(s) at ${clinicData.name}`
                  : `New clinic appointment assigned to you from ${req.user.fullName || "A patient"} for ${validatedSlots[0].date} at ${validatedSlots[0].time} at ${clinicData.name}`,
                priority: "update",
                relatedId: created[0]._id,
                relatedModel: "Appointment",
                read: false,
                createdAt: new Date(),
              };

              ptUser.notifications.push(ptNotification);
              await ptUser.save();
            }
          } catch (ptNotificationError) {
            console.error(
              "Failed to create PT notification:",
              ptNotificationError,
            );
          }
        }
      }
    } catch (notificationError) {
      console.error(
        "Failed to create clinic owner notification:",
        notificationError,
      );
      // Don't fail the appointment creation if notification fails
    }

    res.status(201).json({
      message: isRecurring
        ? `${created.length} recurring clinic appointments requested successfully`
        : "Clinic appointment requested successfully",
      appointment: created[0],
      appointments: created,
    });
  } catch (error) {
    console.error("Request clinic appointment error:", error);
    res.status(400).json({
      message: "Clinic appointment validation failed",
      error: error.message,
    });
  }
};

// Get available PTs for a clinic
export const getClinicAvailablePTs = async (req, res) => {
  try {
    const { clinicId } = req.params;
    
    const clinic = await Clinic.findById(clinicId)
      .populate('physiotherapists', 'fullName email ptProfile.speciality ptProfile.availability');
    
    if (!clinic) {
      return res.status(404).json({ error: "Clinic not found" });
    }

    // Filter PTs who are accepting new patients
    const availablePTs = clinic.physiotherapists.filter(pt => 
      pt.ptProfile?.availability?.isAcceptingNewPatients !== false
    );

    res.json({ 
      clinic: {
        _id: clinic._id,
        name: clinic.name,
        address: clinic.address,
        contactPhone: clinic.contactPhone,
        workingHours: clinic.workingHours
      },
      availablePTs 
    });
  } catch (error) {
    console.error("Error fetching clinic available PTs:", error);
    res.status(500).json({ error: "Failed to fetch clinic available PTs" });
  }
};

// Get clinic appointments (for clinic owners)
export const getClinicAppointments = async (req, res) => {
  try {
    const { clinicId } = req.params;
    const userId = req.user._id;
    
    
    // Verify user owns the clinic
    const clinic = await Clinic.findById(clinicId);
    
    if (!clinic) {
      return res.status(404).json({ error: "Clinic not found" });
    }
    
    if (clinic.ownerUserId.toString() !== userId.toString() && req.user.role !== "admin") {
      return res.status(403).json({ error: "Forbidden - you don't own this clinic" });
    }

    const appointments = await Appointment.find({ clinic: clinicId })
      .populate("pt", "fullName email ptProfile.speciality")  
      .populate("requester", "fullName email")
      .sort({ createdAt: -1 });



    res.json({ appointments });
  } catch (error) {
    console.error("Error fetching clinic appointments:", error);
    res.status(500).json({ error: "Failed to fetch clinic appointments" });
  }
};

// Accept or reject clinic appointment (for clinic owners)
export const updateClinicAppointmentStatus = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const {
      status,
      assignedPT,
      scheduledDate,
      scheduledTime,
      notes,
      applyToSeries,
    } = req.body;
    const userId = req.user._id;

    // Validate status
    const validStatuses = ["accepted", "declined", "cancelled"];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: "Invalid status value" });
    }

    const appointment = await Appointment.findById(appointmentId)
      .populate("clinic")
      .populate("requester", "fullName email")
      .populate("pt", "fullName email");

    if (!appointment) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    // Verify user owns the clinic
    if (
      appointment.clinic.ownerUserId.toString() !== userId.toString() &&
      req.user.role !== "admin"
    ) {
      return res
        .status(403)
        .json({ error: "Forbidden - you don't own this clinic" });
    }

    // If accepting, ensure a PT is assigned
    if (status === "accepted" && !assignedPT && !appointment.pt) {
      return res.status(400).json({
        error: "Must assign a physiotherapist when accepting appointment",
      });
    }

    // Series-wide accept: update every pending occurrence in the series
    if (applyToSeries && appointment.seriesId && status === "accepted") {
      const seriesAppts = await Appointment.find({
        seriesId: appointment.seriesId,
        clinic: appointment.clinic._id,
        status: "pending",
      });

      // Apply PT assignment to all occurrences lacking one
      const ptToAssign = assignedPT || appointment.pt || undefined;
      const updated = [];
      for (const s of seriesAppts) {
        s.status = status;
        if (ptToAssign) s.pt = ptToAssign;
        if (notes) s.adminNotes = notes;
        await s.save();
        updated.push(s);
      }

      for (const s of updated) {
        await invalidateAppointmentCaches(s);
      }

      // Single notification to the requester
      try {
        if (appointment.requester?._id || appointment.requester) {
          const requesterUser = await User.findById(
            appointment.requester._id || appointment.requester,
          );
          if (requesterUser) {
            requesterUser.notifications.push({
              type: "clinic_appointment_update",
              message: `Your recurring clinic appointment series (${updated.length} appointment(s)) at ${appointment.clinic.name} has been ${status}`,
              priority: "update",
              relatedId: appointment._id,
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

    // Update appointment
    appointment.status = status;
    appointment.adminNotes = notes;

    // Handle PT assignment
    if (assignedPT) {
      // Verify the PT works at this clinic
      const clinic = await Clinic.findById(appointment.clinic._id);
      const ptWorksAtClinic = clinic.physiotherapists.some(
        (ptId) => ptId.toString() === assignedPT,
      );

      if (!ptWorksAtClinic) {
        return res.status(400).json({
          error: "Selected physiotherapist does not work at this clinic",
        });
      }

      appointment.pt = assignedPT;
    }

    // Handle time updates if provided
    if (scheduledDate && scheduledTime) {
      const scheduledAt = createEATDateTime(scheduledDate, scheduledTime);
      appointment.scheduledAt = scheduledAt;
      appointment.scheduledDate = scheduledDate;
      appointment.scheduledTime = scheduledTime;
    }

    await appointment.save();

    // Invalidate dashboard caches so clinic owner/PT/member/admin see the new status
    await invalidateAppointmentCaches(appointment);

    // Create notifications
    try {
      // Notify the patient about the status update
      const patientUser = await User.findById(appointment.requester._id);
      if (patientUser) {
        let notificationMessage = "";
        let notificationType = "clinic_appointment_update";

        switch (status) {
          case "accepted":
            notificationMessage = `Your appointment at ${appointment.clinic.name} on ${new Date(appointment.scheduledAt).toLocaleDateString()} at ${new Date(appointment.scheduledAt).toTimeString().slice(0, 5)} has been accepted`;
            break;
          case "declined":
            notificationMessage = `Your appointment at ${appointment.clinic.name} on ${new Date(appointment.scheduledAt).toLocaleDateString()} at ${new Date(appointment.scheduledAt).toTimeString().slice(0, 5)} has been declined`;
            break;
          case "cancelled":
            notificationMessage = `Your appointment at ${appointment.clinic.name} on ${new Date(appointment.scheduledAt).toLocaleDateString()} at ${new Date(appointment.scheduledAt).toTimeString().slice(0, 5)} has been cancelled`;
            break;
        }

        if (assignedPT && status === "accepted") {
          const ptUser = await User.findById(assignedPT);
          if (ptUser) {
            notificationMessage += ` with ${ptUser.fullName}`;
          }
        }

        const patientNotification = {
          type: notificationType,
          message: notificationMessage,
          priority: "update",
          relatedId: appointment._id,
          relatedModel: "Appointment",
          read: false,
          createdAt: new Date(),
        };

        patientUser.notifications.push(patientNotification);
        await patientUser.save();
      }

      // If a PT was assigned, notify them
      if (assignedPT && status === "accepted") {
        const ptUser = await User.findById(assignedPT);
        if (ptUser) {
          const ptNotification = {
            type: "appointment_assigned",
            message: `You have been assigned an appointment at ${appointment.clinic.name} on ${new Date(appointment.scheduledAt).toLocaleDateString()} at ${new Date(appointment.scheduledAt).toTimeString().slice(0, 5)} with ${appointment.requester.fullName}`,
            priority: "important",
            relatedId: appointment._id,
            relatedModel: "Appointment",
            read: false,
            createdAt: new Date(),
          };

          ptUser.notifications.push(ptNotification);
          await ptUser.save();
        }
      }
    } catch (notificationError) {
      console.error("Failed to create notifications:", notificationError);
      // Don't fail the status update if notifications fail
    }

    // Return updated appointment with populated data
    const updatedAppointment = await Appointment.findById(appointment._id)
      .populate("pt", "fullName email ptProfile.speciality")
      .populate("requester", "fullName email")
      .populate("clinic", "name address");

    res.json({
      message: `Appointment ${status} successfully`,
      appointment: updatedAppointment,
    });
  } catch (error) {
    console.error("Error updating clinic appointment status:", error);
    res.status(500).json({ error: "Failed to update appointment status" });
  }
};

// Get available PTs for appointment assignment (for clinic owners)
export const getClinicPTsForAssignment = async (req, res) => {
  try {
    const { clinicId } = req.params;
    const userId = req.user._id;
    
    // Verify user owns the clinic
    const clinic = await Clinic.findById(clinicId);
    if (!clinic) {
      return res.status(404).json({ error: "Clinic not found" });
    }
    
    if (clinic.ownerUserId.toString() !== userId.toString() && req.user.role !== "admin") {
      return res.status(403).json({ error: "Forbidden - you don't own this clinic" });
    }

    // Get all PTs working at the clinic with their availability
    const pts = await User.find({ 
      _id: { $in: clinic.physiotherapists },
      role: "physiotherapist"
    }).select("fullName email ptProfile.speciality ptProfile.availability ptProfile.workingHours");

    res.json({ pts });
  } catch (error) {
    console.error("Error fetching clinic PTs for assignment:", error);
    res.status(500).json({ error: "Failed to fetch clinic PTs" });
  }
};

// Get member's clinic appointments (only for clinics they own)
export const getMemberClinicAppointments = async (req, res) => {
  try {
    const userId = req.user._id;
    // First, find all clinics owned by this member
    const ownedClinics = await Clinic.find({ ownerUserId: userId }).select(
      "_id",
    );
    const ownedClinicIds = ownedClinics.map((clinic) => clinic._id);

    // Get appointments for clinics they own OR appointments assigned to them as PT
    const appointments = await Appointment.find({
      $or: [
        { clinic: { $in: ownedClinicIds } },
        { pt: userId, clinic: { $exists: true, $ne: null } },
      ],
    })
      .populate("clinic", "name address contactPhone ownerUserId")
      .populate("pt", "fullName email ptProfile.speciality")
      .populate("requester", "fullName")
      .sort({ createdAt: -1 });

    res.json({ appointments });
  } catch (error) {
    console.error("Error fetching member clinic appointments:", error);
    res.status(500).json({ error: "Failed to fetch clinic appointments" });
  }
};

// Get clinic appointments for PTs who work at the clinic (not just owners)
export const getClinicAppointmentsForPT = async (req, res) => {
  try {
    const { clinicId } = req.params;
    const userId = req.user._id;
    
    // Verify the clinic exists
    const clinic = await Clinic.findById(clinicId);
    
    if (!clinic) {
      return res.status(404).json({ error: "Clinic not found" });
    }
    
    // Check if PT works at this clinic (is in the physiotherapists array)
    const worksAtClinic = clinic.physiotherapists.some(ptId => 
      ptId.toString() === userId.toString()
    );
    
    if (!worksAtClinic && req.user.role !== "admin") {
      return res.status(403).json({ error: "Forbidden - you don't work at this clinic" });
    }

    // Get appointments for this clinic
    const appointments = await Appointment.find({ clinic: clinicId })
      .populate("pt", "fullName email ptProfile.speciality")  
      .populate("requester", "fullName email")
      .sort({ createdAt: -1 });

    res.json({ appointments });
  } catch (error) {
    console.error("Error fetching clinic appointments for PT:", error);
    res.status(500).json({ error: "Failed to fetch clinic appointments" });
  }
};

// Delete a clinic appointment (clinic owner, assigned PT, or admin)
export const deleteClinicAppointment = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const userId = req.user._id;

    const appointment = await Appointment.findById(appointmentId).populate(
      "clinic",
      "ownerUserId",
    );

    if (!appointment) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    const isClinicOwner =
      appointment.clinic?.ownerUserId?.toString() === userId.toString();
    const isAssignedPT = appointment.pt?.toString() === userId.toString();

    if (!isClinicOwner && !isAssignedPT && req.user.role !== "admin") {
      return res.status(403).json({ error: "Forbidden" });
    }

    await appointment.deleteOne();

    // Invalidate dashboard caches due to appointment deletion
    await invalidateAppointmentCaches(appointment);

    res.json({ message: "Appointment deleted successfully" });
  } catch (error) {
    console.error("Error deleting clinic appointment:", error);
    res.status(500).json({ error: "Failed to delete appointment" });
  }
};

// Get clinic availability for booking calendar (busy ranges + working hours)
// Only owner-accepted clinic appointments block clinic-wide slots.
// When `pt` is provided, that PT's active (pending/accepted) appointments
// across all sources are merged in as busy ranges.
export const getClinicAvailability = async (req, res) => {
  try {
    const { clinicId } = req.params;
    const { start, end, pt } = req.query;
    if (!start || !end) {
      return res.status(400).json({ error: "start and end are required" });
    }

    const clinic = await Clinic.findById(clinicId).select(
      "workingHours ownerUserId",
    );
    if (!clinic) {
      return res.status(404).json({ error: "Clinic not found" });
    }

    // Range in EAT wall time, consistent with createEATDateTime
    const rangeStart = createEATDateTime(start, "00:00");
    const endDate = new Date(`${end}T00:00:00`);
    endDate.setDate(endDate.getDate() + 1);
    const rangeEnd = new Date(endDate.getTime() + 3 * 60 * 60 * 1000);

    const toBusy = (a) => ({
      start: toWallISO(a.scheduledAt),
      end: toWallISO(
        new Date(
          new Date(a.scheduledAt).getTime() +
            (a.durationMinutes || 60) * 60 * 1000,
        ),
      ),
    });

    // Clinic-wide busy: only appointments accepted by the clinic owner
    const clinicAppointments = await Appointment.find({
      clinic: clinicId,
      status: "accepted",
      scheduledAt: { $gte: rangeStart, $lt: rangeEnd },
    }).select("scheduledAt durationMinutes");

    const busy = clinicAppointments.map(toBusy);

    // Clinic/owner break blocks also count as busy
    const blockQuery = {
      start: { $lt: rangeEnd },
      end: { $gt: rangeStart },
      $or: [{ clinic: clinicId }, { owner: clinic.ownerUserId }],
    };
    const blocks = await AvailabilityBlock.find(blockQuery).select("start end");
    for (const b of blocks) {
      busy.push({ start: toWallISO(b.start), end: toWallISO(b.end) });
    }

    // PT-specific busy: all of that PT's active appointments
    let workingHours = clinic.workingHours || [];
    if (pt) {
      const ptAppointments = await Appointment.find({
        pt,
        status: { $in: ["pending", "accepted"] },
        scheduledAt: { $gte: rangeStart, $lt: rangeEnd },
      }).select("scheduledAt durationMinutes");

      const seen = new Set(busy.map((b) => `${b.start}|${b.end}`));
      for (const a of ptAppointments) {
        const range = toBusy(a);
        const key = `${range.start}|${range.end}`;
        if (!seen.has(key)) {
          seen.add(key);
          busy.push(range);
        }
      }

      // If the clinic has no working hours configured, fall back to the
      // selected PT's working hours so slots respect their availability.
      if (workingHours.length === 0) {
        const ptUser = await User.findById(pt).select("ptProfile.workingHours");
        workingHours = ptUser?.ptProfile?.workingHours || [];
      }
    }

    res.json({
      workingHours,
      busy,
    });
  } catch (error) {
    console.error("Clinic availability error:", error);
    res.status(500).json({ error: "Failed to fetch clinic availability" });
  }
};

// Get a single clinic appointment by ID
export const getClinicAppointmentById = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const userId = req.user._id;

    // Find the appointment and populate related fields
    const appointment = await Appointment.findById(appointmentId)
      .populate("pt", "fullName email ptProfile.speciality")
      .populate("requester", "fullName email")
      .populate("clinic", "name");

    if (!appointment) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    // Check if user is authorized to view this appointment
    // User can view if they are:
    // 1. The requester
    // 2. The assigned PT
    // 3. The clinic owner
    // 4. An admin
    
    const requesterId = appointment.requester?._id || appointment.requester;
    const isRequester = requesterId?.toString() === userId.toString();
    const isAssignedPT = appointment.pt?._id?.toString() === userId.toString();
    const clinic = await Clinic.findById(appointment.clinic._id);
    const isClinicOwner = clinic?.ownerUserId?.toString() === userId.toString();
    const isAdmin = req.user.role === "admin";

    if (!isRequester && !isAssignedPT && !isClinicOwner && !isAdmin) {
      return res.status(403).json({ error: "Forbidden - you don't have permission to view this appointment" });
    }

    res.json({ appointment });
  } catch (error) {
    console.error("Error fetching clinic appointment:", error);
    res.status(500).json({ error: "Failed to fetch clinic appointment" });
  }
};

// Reschedule a clinic appointment (clinic owner, assigned PT, or admin)
export const rescheduleClinicAppointment = async (req, res) => {
  try {
    const { appointmentId } = req.params;
    const { date, time, durationMinutes, scheduledAt: rawScheduledAt } =
      req.body;
    const userId = req.user._id;

    const appointment = await Appointment.findById(appointmentId)
      .populate("requester", "fullName email")
      .populate("pt", "fullName email")
      .populate("clinic", "name ownerUserId");

    if (!appointment) {
      return res.status(404).json({ error: "Appointment not found" });
    }

    // Members cannot reschedule
    if (req.user.role === "member") {
      return res
        .status(403)
        .json({ error: "Members cannot reschedule appointments" });
    }

    const isClinicOwner =
      appointment.clinic?.ownerUserId &&
      userId.toString() === appointment.clinic.ownerUserId.toString();
    const isAssignedPT =
      appointment.pt && userId.toString() === appointment.pt._id.toString();

    if (!isClinicOwner && !isAssignedPT && req.user.role !== "admin") {
      return res.status(403).json({ error: "Forbidden" });
    }

    if (!["pending", "accepted"].includes(appointment.status)) {
      return res.status(400).json({
        error: `Cannot reschedule an appointment with status "${appointment.status}"`,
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

    const finalDuration = durationMinutes || appointment.durationMinutes || 60;
    const oldScheduledAt = appointment.scheduledAt;

    // Conflict check: clinic-wide accepted appointments + assigned PT's active ones
    const clinic = await Clinic.findById(appointment.clinic._id);
    const hasWorkingHours =
      clinic?.workingHours && clinic.workingHours.length > 0;

    const appointmentStart = new Date(newScheduledAt);
    const appointmentEnd = new Date(
      appointmentStart.getTime() + finalDuration * 60 * 1000,
    );
    const bufferedStart = new Date(appointmentStart.getTime() - 10 * 60 * 1000);
    const bufferedEnd = new Date(appointmentEnd.getTime() + 10 * 60 * 1000);

    const overlaps = (c) => {
      const cs = new Date(c.scheduledAt);
      const ce = new Date(
        cs.getTime() + (c.durationMinutes || 60) * 60 * 1000,
      );
      return bufferedStart < ce && bufferedEnd > cs;
    };

    const conflictQuery = {
      scheduledAt: {
        $gte: new Date(bufferedStart.toISOString()),
        $lt: new Date(bufferedEnd.toISOString()),
      },
      _id: { $ne: appointment._id },
    };

    // Clinic-wide: only owner-accepted appointments block slots
    const clinicConflicts = await Appointment.find({
      ...conflictQuery,
      clinic: appointment.clinic._id,
      status: "accepted",
    });
    const clinicHit = clinicConflicts.find(overlaps);
    if (clinicHit && hasWorkingHours) {
      return res.status(409).json({
        message: "Clinic appointment conflict detected",
        error: "Time slot conflicts with an existing clinic appointment",
      });
    }

    // PT-specific conflicts
    if (appointment.pt) {
      const ptConflicts = await Appointment.find({
        ...conflictQuery,
        pt: appointment.pt._id || appointment.pt,
        status: { $in: ["pending", "accepted"] },
      });
      const ptHit = ptConflicts.find(overlaps);
      if (ptHit) {
        return res.status(409).json({
          message: "Appointment conflict detected",
          error: "Time slot conflicts with an existing physiotherapist appointment",
        });
      }
    }

    // Break blocks
    const block = await AvailabilityBlock.findOne({
      start: { $lt: appointmentEnd },
      end: { $gt: appointmentStart },
      $or: [
        { clinic: appointment.clinic._id },
        { owner: clinic?.ownerUserId },
        ...(appointment.pt
          ? [{ owner: appointment.pt._id || appointment.pt }]
          : []),
      ],
    });
    if (block) {
      return res.status(409).json({
        message: "Time slot is blocked",
        error: "The requested time overlaps a scheduled break",
      });
    }

    appointment.scheduledAt = newScheduledAt;
    // Keep wall-clock fields in sync. When only an ISO scheduledAt was
    // given, derive the EAT wall time (UTC+3) from the instant.
    if (date) appointment.scheduledDate = date;
    else {
      const eat = new Date(newScheduledAt.getTime() + 3 * 60 * 60 * 1000);
      appointment.scheduledDate = eat.toISOString().split("T")[0];
    }
    if (time) appointment.scheduledTime = time;
    else {
      const eat = new Date(newScheduledAt.getTime() + 3 * 60 * 60 * 1000);
      appointment.scheduledTime = eat.toISOString().slice(11, 16);
    }
    if (durationMinutes) appointment.durationMinutes = durationMinutes;
    await appointment.save();

    await invalidateAppointmentCaches(appointment);
    await notifyAppointmentRescheduled(
      appointment,
      oldScheduledAt,
      newScheduledAt,
    );

    res.json({
      message: "Appointment rescheduled successfully",
      appointment,
    });
  } catch (error) {
    console.error("Error rescheduling clinic appointment:", error);
    res.status(500).json({ error: "Failed to reschedule appointment" });
  }
};
