import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { X, Loader2 } from "lucide-react";
import toast from "react-hot-toast";
import {
  updateAppointmentStatus,
  deleteAppointment,
  rescheduleAppointment,
} from "../../api/appointments";
import {
  updateClinicAppointmentStatus,
  getClinicPTsForAssignment,
  deleteClinicAppointment,
  rescheduleClinicAppointment,
} from "../../api/clinicAppointments";
import { appointmentStart, appointmentEnd } from "./calendarUtils";

export default function AppointmentDetailModal({
  appointment,
  mode = "pt",
  onClose,
  onChanged,
  detailPath,
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [showAssign, setShowAssign] = useState(false);
  const [showReschedule, setShowReschedule] = useState(false);
  const [newDate, setNewDate] = useState("");
  const [newTime, setNewTime] = useState("");
  const [availablePTs, setAvailablePTs] = useState([]);
  const [selectedPT, setSelectedPT] = useState(appointment.pt?._id || "");
  const [notes, setNotes] = useState(appointment.adminNotes || "");

  const status = (appointment.status || "").toLowerCase();
  const start = appointmentStart(appointment);
  const end = appointmentEnd(appointment);
  const clinicId = appointment.clinic?._id || appointment.clinic;

  const run = async (fn, successMsg) => {
    try {
      setBusy(true);
      await fn();
      toast.success(successMsg || t("status_updated"));
      onChanged?.();
    } catch (err) {
      toast.error(
        err?.response?.data?.message || err?.response?.data?.error || t("failed_update_status"),
      );
    } finally {
      setBusy(false);
    }
  };

  const canManage = mode !== "member";
  const isClinic = mode === "clinic";

  const isSeries = !!appointment.seriesId;

  // ---- PT / member flow (single-appointment API) ----
  const ptUpdate = (newStatus, extra = {}) =>
    run(
      () =>
        updateAppointmentStatus(
          appointment._id,
          newStatus,
          undefined,
          undefined,
          undefined,
          undefined,
          extra,
        ),
      t("status_updated"),
    );

  const ptReschedule = () =>
    run(
      () =>
        rescheduleAppointment(appointment._id, {
          date: newDate,
          time: newTime,
        }),
      t("appointment_rescheduled"),
    );

  const clinicReschedule = () =>
    run(
      () =>
        rescheduleClinicAppointment(appointment._id, {
          date: newDate,
          time: newTime,
        }),
      t("appointment_rescheduled"),
    );

  // ---- Clinic-owner flow ----
  const clinicUpdate = (newStatus, extra = {}) =>
    run(
      () =>
        updateClinicAppointmentStatus(appointment._id, {
          status: newStatus,
          ...extra,
        }),
      t("status_updated"),
    );

  const acceptExtra = isSeries ? { applyToSeries: true } : {};

  const openAssign = async () => {
    if (!clinicId) return;
    try {
      const res = await getClinicPTsForAssignment(clinicId);
      setAvailablePTs(res.pts || []);
      setShowAssign(true);
    } catch {
      toast.error(t("failed_load_pts"));
    }
  };

  const confirmAccept = () => {
    if (!selectedPT && !appointment.pt) {
      toast.error(t("must_assign_pt"));
      return;
    }
    clinicUpdate("accepted", {
      ...(selectedPT ? { assignedPT: selectedPT } : {}),
      ...(notes ? { notes } : {}),
      ...(isSeries ? { applyToSeries: true } : {}),
    });
  };

  // Members can't PATCH status (route is PT/admin only) — they delete instead
  const memberDelete = () =>
    run(() => deleteAppointment(appointment._id), t("appointment_deleted"));

  // PT / clinic owner can delete cancelled or declined appointments
  const managerDelete = () =>
    run(
      () =>
        isClinic
          ? deleteClinicAppointment(appointment._id)
          : deleteAppointment(appointment._id),
      t("appointment_deleted"),
    );

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-xl p-5 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-3">
          <h3 className="text-lg font-semibold text-caribbean">
            {t("appointment_details")}
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X size={20} />
          </button>
        </div>

        <div className="space-y-2 text-sm text-tufts">
          <div className="flex justify-between">
            <span className="text-gray-500">{t("patient")}</span>
            <span className="font-medium">
              {appointment.patientDetails?.fullName ||
                appointment.requester?.fullName ||
                "—"}
            </span>
          </div>
          {(appointment.patientDetails?.phone ||
            appointment.patientDetails?.email ||
            appointment.requester?.email) && (
            <div className="flex justify-between">
              <span className="text-gray-500">{t("contact")}</span>
              <span className="font-medium break-all text-right">
                {appointment.patientDetails?.phone ||
                  appointment.patientDetails?.email ||
                  appointment.requester?.email}
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-gray-500">{t("physiotherapist")}</span>
            <span className="font-medium">
              {appointment.pt?.fullName || t("no_specific_pt")}
            </span>
          </div>
          {appointment.clinic?.name && (
            <div className="flex justify-between">
              <span className="text-gray-500">{t("clinic")}</span>
              <span className="font-medium">{appointment.clinic.name}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-gray-500">{t("date")}</span>
            <span className="font-medium">
              {start ? start.format("ddd, DD MMM YYYY") : "—"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">{t("time")}</span>
            <span className="font-medium">
              {start && end
                ? `${start.format("HH:mm")} – ${end.format("HH:mm")}`
                : "—"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-500">{t("status")}</span>
            <span className="font-semibold capitalize">
              {t(`status_${status}`)}
            </span>
          </div>
          {(appointment.notes || appointment.adminNotes) && (
            <div>
              <span className="text-gray-500">{t("notes")}</span>
              <p className="font-medium mt-0.5">
                {appointment.adminNotes || appointment.notes}
              </p>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="mt-5 space-y-2">
          {canManage && status === "pending" && (
            <>
              {isClinic ? (
                <button
                  disabled={busy}
                  onClick={openAssign}
                  className="w-full py-2.5 rounded-lg bg-green-500 hover:bg-green-600 text-white font-medium disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {busy && <Loader2 size={16} className="animate-spin" />}
                  {isSeries ? t("accept_series") : t("accept")}
                </button>
              ) : (
                <button
                  disabled={busy}
                  onClick={() => ptUpdate("accepted", acceptExtra)}
                  className="w-full py-2.5 rounded-lg bg-green-500 hover:bg-green-600 text-white font-medium disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {busy && <Loader2 size={16} className="animate-spin" />}
                  {isSeries ? t("accept_series") : t("accept")}
                </button>
              )}
              <button
                disabled={busy}
                onClick={() =>
                  isClinic ? clinicUpdate("declined") : ptUpdate("declined")
                }
                className="w-full py-2.5 rounded-lg bg-yellow-500 hover:bg-yellow-600 text-white font-medium disabled:opacity-50"
              >
                {t("decline")}
              </button>
            </>
          )}

          {canManage && status === "accepted" && isClinic && (
            <button
              disabled={busy}
              onClick={openAssign}
              className="w-full py-2.5 rounded-lg bg-blue-500 hover:bg-blue-600 text-white font-medium disabled:opacity-50"
            >
              {t("reassign_pt")}
            </button>
          )}

          {/* Reschedule — managers only, pending/accepted */}
          {canManage && ["pending", "accepted"].includes(status) && (
            <button
              disabled={busy}
              onClick={() => {
                setNewDate(start ? start.format("YYYY-MM-DD") : "");
                setNewTime(start ? start.format("HH:mm") : "");
                setShowReschedule((v) => !v);
              }}
              className="w-full py-2.5 rounded-lg bg-blue-500 hover:bg-blue-600 text-white font-medium disabled:opacity-50"
            >
              {t("reschedule")}
            </button>
          )}

          {showReschedule && canManage && ["pending", "accepted"].includes(status) && (
            <div className="border rounded-lg p-3 space-y-2 bg-gray-50">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="border rounded p-2 text-sm"
                />
                <input
                  type="time"
                  value={newTime}
                  onChange={(e) => setNewTime(e.target.value)}
                  className="border rounded p-2 text-sm"
                />
              </div>
              <div className="flex gap-2">
                <button
                  disabled={busy || !newDate || !newTime}
                  onClick={() => (isClinic ? clinicReschedule() : ptReschedule())}
                  className="flex-1 py-2 bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 text-sm font-medium"
                >
                  {t("confirm_reschedule")}
                </button>
                <button
                  onClick={() => setShowReschedule(false)}
                  className="px-3 py-2 border bg-red-500 border-gray-300 rounded text-sm hover:bg-red-700"
                >
                  {t("cancel")}
                </button>
              </div>
            </div>
          )}

          {(status === "accepted" || status === "pending") && (
            <button
              disabled={busy}
              onClick={() =>
                isClinic ? clinicUpdate("cancelled") : ptUpdate("cancelled")
              }
              className="w-full py-2.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-medium disabled:opacity-50"
            >
              {t("cancel")}
            </button>
          )}

          {!canManage && ["pending", "accepted"].includes(status) && (
            <button
              disabled={busy}
              onClick={memberDelete}
              className="w-full py-2.5 rounded-lg bg-red-500 hover:bg-red-600 text-white font-medium disabled:opacity-50"
            >
              {t("delete")}
            </button>
          )}

          {canManage && ["cancelled", "declined"].includes(status) && (
            <button
              disabled={busy}
              onClick={managerDelete}
              className="w-full py-2.5 rounded-lg bg-gray-500 hover:bg-gray-600 text-white font-medium disabled:opacity-50"
            >
              {t("delete")}
            </button>
          )}

          {detailPath && (
            <button
              onClick={() => {
                onClose();
                navigate(detailPath);
              }}
              className="w-full py-2.5 rounded-lg bg-gray-200 hover:bg-gray-300 text-tufts font-medium"
            >
              {t("view_details")}
            </button>
          )}
        </div>

        {/* PT assignment sub-panel (clinic accept / reassign) */}
        {showAssign && (
          <div className="mt-4 border-t pt-4 space-y-3">
            <h4 className="font-medium text-caribbean">
              {status === "accepted" ? t("reassign_pt") : t("accept_appointment")}
            </h4>
            <div>
              <label className="block text-tufts text-sm font-medium mb-1">
                {t("assign_physiotherapist")} {t("optional")}
              </label>
              <select
                value={selectedPT}
                onChange={(e) => setSelectedPT(e.target.value)}
                className="w-full border rounded p-2"
              >
                <option value="">{t("no_specific_pt")}</option>
                {availablePTs.map((pt) => (
                  <option key={pt._id} value={pt._id}>
                    {pt.fullName}
                    {pt.ptProfile?.speciality ? ` - ${pt.ptProfile.speciality}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-tufts text-sm font-medium mb-1">
                {t("admin_notes")} {t("optional")}
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                className="w-full border rounded p-2"
                placeholder={t("add_notes_placeholder")}
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setShowAssign(false)}
                className="flex-1 py-2 border bg-tufts border-gray-300 rounded hover:bg-gray-50 hover:text-tufts"
              >
                {t("back")}
              </button>
              <button
                onClick={confirmAccept}
                disabled={busy}
                className="flex-1 py-2 bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {busy && <Loader2 size={16} className="animate-spin" />}
                {status === "accepted" ? t("update") : t("confirm_accept")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
