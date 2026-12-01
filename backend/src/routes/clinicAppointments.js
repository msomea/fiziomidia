import express from "express";
import { authenticate } from "../middlewares/auth.js";
import {
  requestClinicAppointment,
  getClinicAvailablePTs,
  getClinicAppointments,
  updateClinicAppointmentStatus,
  getClinicPTsForAssignment,
  getMemberClinicAppointments,
  getClinicAppointmentsForPT,
  getClinicAppointmentById,
  getClinicAvailability,
  deleteClinicAppointment,
  rescheduleClinicAppointment,
} from "../controllers/clinicAppointmentController.js";

const router = express.Router();

// api/clinic-appointments
// Members can request clinic appointments
router.post("/", authenticate, requestClinicAppointment);

// Get available PTs for a clinic (public endpoint for clinic pages)
router.get("/clinic/:clinicId/available-pts", getClinicAvailablePTs);

// Get clinic appointments (clinic owner or admin only)
router.get("/clinic/:clinicId", authenticate, getClinicAppointments);

// Get clinic appointments for PTs who work at the clinic
router.get("/clinic/:clinicId/pt-view", authenticate, getClinicAppointmentsForPT);
// Get clinic availability for booking calendar (busy ranges + working hours)
router.get("/clinic/:clinicId/availability", authenticate, getClinicAvailability);

// Get member's clinic appointments
router.get("/member/appointments", authenticate, getMemberClinicAppointments);

// Get PTs for assignment (clinic owner or admin only)
router.get("/clinic/:clinicId/pts-for-assignment", authenticate, getClinicPTsForAssignment);

// Get a single clinic appointment by ID
router.get("/:appointmentId", authenticate, getClinicAppointmentById);

// Update clinic appointment status (accept/reject/cancel) - clinic owner or admin only
router.patch("/:appointmentId/status", authenticate, updateClinicAppointmentStatus);
// Reschedule a clinic appointment - clinic owner, assigned PT, or admin
router.patch("/:appointmentId/reschedule", authenticate, rescheduleClinicAppointment);
// Delete a clinic appointment (clinic owner, assigned PT, or admin)
router.delete("/:appointmentId", authenticate, deleteClinicAppointment);


export default router;
