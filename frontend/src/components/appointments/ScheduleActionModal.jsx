import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { X, Loader2, Search, UserPlus, Coffee } from "lucide-react";
import toast from "react-hot-toast";
import dayjs from "dayjs";
import { createManualAppointment } from "../../api/appointments";
import { createAvailabilityBlock } from "../../api/availabilityBlocks";
import { searchMembers } from "../../api/users";
import { getClinicPTsForAssignment } from "../../api/clinicAppointments";
import { getUserClinics } from "../../api/clinics";
import { useAuth } from "../../contexts/AuthContext";

const DURATIONS = [30, 45, 60, 90];

/**
 * ScheduleActionModal — lets PTs / clinic owners create appointments
 * (registered or unregistered patients) or block break time on a slot.
 *
 * Props:
 *  - onClose
 *  - onCreated()   called after a successful create
 *  - initialDate / initialTime  prefill (e.g. clicked calendar slot)
 *  - clinicId      optional fixed clinic context
 */
export default function ScheduleActionModal({
  onClose,
  onCreated,
  initialDate,
  initialTime,
  clinicId,
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [tab, setTab] = useState("appointment"); // "appointment" | "break"
  const [busy, setBusy] = useState(false);

  // Shared date/time
  const [date, setDate] = useState(initialDate || dayjs().format("YYYY-MM-DD"));
  const [time, setTime] = useState(initialTime || "09:00");

  // Appointment fields
  const [patientMode, setPatientMode] = useState("registered");
  const [memberQuery, setMemberQuery] = useState("");
  const [memberResults, setMemberResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [patientDetails, setPatientDetails] = useState({
    fullName: "",
    phone: "",
    email: "",
  });
  const [clinicPts, setClinicPts] = useState([]);
  const [selectedPT, setSelectedPT] = useState("");
  const [clinics, setClinics] = useState([]);
  const [selectedClinic, setSelectedClinic] = useState(clinicId || "");
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [notes, setNotes] = useState("");

  // Break fields
  const [breakEndTime, setBreakEndTime] = useState("10:00");
  const [breakNotes, setBreakNotes] = useState("");

  const searchTimer = useRef(null);

  // Load clinic PTs when a clinic context exists; load user's clinics otherwise
  useEffect(() => {
    const effectiveClinic = clinicId || selectedClinic;
    if (effectiveClinic) {
      getClinicPTsForAssignment(effectiveClinic)
        .then((res) => setClinicPts(res.pts || []))
        .catch(() => setClinicPts([]));
    } else {
      setClinicPts([]);
    }
  }, [clinicId, selectedClinic]);

  useEffect(() => {
    if (!clinicId && user?._id) {
      getUserClinics(user._id)
        .then((res) => setClinics(res.clinics || res || []))
        .catch(() => setClinics([]));
    }
  }, [clinicId, user?._id]);

  // Debounced member search
  useEffect(() => {
    if (patientMode !== "registered") return;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (memberQuery.trim().length < 2) {
      setMemberResults([]);
      return;
    }
    searchTimer.current = setTimeout(async () => {
      setSearching(true);
      try {
        const results = await searchMembers(memberQuery.trim());
        setMemberResults(results || []);
      } catch {
        setMemberResults([]);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => clearTimeout(searchTimer.current);
  }, [memberQuery, patientMode]);

  const handleSubmitAppointment = async (e) => {
    e.preventDefault();
    if (!date || !time) {
      toast.error(t("select_date_time"));
      return;
    }

    const payload = {
      patientMode,
      pt: selectedPT || undefined,
      clinic: clinicId || selectedClinic || undefined,
      date,
      time,
      durationMinutes,
      notes: notes || undefined,
    };

    if (patientMode === "registered") {
      if (!selectedPatient) {
        toast.error(t("select_patient"));
        return;
      }
      payload.patientId = selectedPatient._id;
    } else {
      if (!patientDetails.fullName.trim()) {
        toast.error(t("patient_name_required"));
        return;
      }
      payload.patientDetails = patientDetails;
    }

    setBusy(true);
    try {
      await createManualAppointment(payload);
      toast.success(t("appointment_created"));
      onCreated?.();
      onClose();
    } catch (err) {
      toast.error(
        err?.response?.data?.error ||
          err?.response?.data?.message ||
          t("failed_create_appointment"),
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitBreak = async (e) => {
    e.preventDefault();
    if (!date || !time || !breakEndTime) {
      toast.error(t("select_date_time"));
      return;
    }
    setBusy(true);
    try {
      await createAvailabilityBlock({
        clinic: clinicId || selectedClinic || undefined,
        date,
        startTime: time,
        endTime: breakEndTime,
        notes: breakNotes || undefined,
      });
      toast.success(t("break_added"));
      onCreated?.();
      onClose();
    } catch (err) {
      toast.error(
        err?.response?.data?.error ||
          err?.response?.data?.message ||
          t("failed_add_break"),
      );
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    "w-full border p-2 rounded focus:ring-2 focus:ring-blue-500 focus:border-blue-500";
  const labelCls = "block mb-1 font-medium text-gray-700 text-sm";

  return (
    <div
      className="fixed inset-0 bg-black/60 z-50 flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl p-5 max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-3">
          <h3 className="text-lg font-semibold text-caribbean">
            {t("schedule_action")}
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X size={20} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-2 mb-4">
          <button
            onClick={() => setTab("appointment")}
            className={`flex items-center gap-1 px-3 py-1.5 text-sm rounded-full border transition ${
              tab === "appointment"
                ? "bg-caribbean text-white border-caribbean"
                : "bg-white text-caribbean border-gray-300"
            }`}
          >
            <UserPlus size={14} /> {t("new_appointment")}
          </button>
          <button
            onClick={() => setTab("break")}
            className={`flex items-center gap-1 px-3 py-1.5 text-sm rounded-full border transition ${
              tab === "break"
                ? "bg-caribbean text-white border-caribbean"
                : "bg-white text-caribbean border-gray-300"
            }`}
          >
            <Coffee size={14} /> {t("add_break")}
          </button>
        </div>

        {tab === "appointment" ? (
          <form onSubmit={handleSubmitAppointment} className="space-y-4">
            {/* Patient mode */}
            <div>
              <label className={labelCls}>{t("patient")}</label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPatientMode("registered")}
                  className={`flex-1 py-2 text-sm rounded-lg border ${
                    patientMode === "registered"
                      ? "bg-caribbean text-white border-caribbean"
                      : "bg-white text-caribbean border-gray-300"
                  }`}
                >
                  {t("registered_member")}
                </button>
                <button
                  type="button"
                  onClick={() => setPatientMode("unregistered")}
                  className={`flex-1 py-2 text-sm rounded-lg border ${
                    patientMode === "unregistered"
                      ? "bg-caribbean text-white border-caribbean"
                      : "bg-white text-caribbean border-gray-300"
                  }`}
                >
                  {t("unregistered_patient")}
                </button>
              </div>
            </div>

            {patientMode === "registered" ? (
              <div>
                <label className={labelCls}>{t("search_patient")}</label>
                <div className="relative">
                  <Search
                    size={16}
                    className="absolute left-2 top-1/2 -translate-y-1/2 text-white"
                  />
                  <input
                    className={`${inputCls} pl-8`}
                    placeholder={t("search_patient_placeholder")}
                    value={memberQuery}
                    onChange={(e) => {
                      setMemberQuery(e.target.value);
                      setSelectedPatient(null);
                    }}
                  />
                </div>
                {searching && (
                  <p className="text-xs text-black mt-1">{t("searching")}</p>
                )}
                {memberResults.length > 0 && !selectedPatient && (
                  <div className="mt-1 border rounded-lg divide-y max-h-40 overflow-y-auto">
                    {memberResults.map((m) => (
                      <button
                        type="button"
                        key={m._id}
                        onClick={() => {
                          setSelectedPatient(m);
                          setMemberQuery(m.fullName);
                          setMemberResults([]);
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-gray-50 text-sm text-tufts"
                      >
                        <span className="font-medium">{m.fullName}</span>
                        <span className="text-caribbean ml-2">
                          {m.email || m.phone}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {selectedPatient && (
                  <p className="text-sm text-green-700 mt-1">
                    {t("selected_patient")}: {selectedPatient.fullName}
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className={labelCls}>{t("patient_name")}</label>
                  <input
                    className={inputCls}
                    value={patientDetails.fullName}
                    onChange={(e) =>
                      setPatientDetails((p) => ({
                        ...p,
                        fullName: e.target.value,
                      }))
                    }
                    required
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("patient_phone")}</label>
                  <input
                    className={inputCls}
                    value={patientDetails.phone}
                    onChange={(e) =>
                      setPatientDetails((p) => ({ ...p, phone: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <label className={labelCls}>{t("patient_email")}</label>
                  <input
                    type="email"
                    className={inputCls}
                    value={patientDetails.email}
                    onChange={(e) =>
                      setPatientDetails((p) => ({ ...p, email: e.target.value }))
                    }
                  />
                </div>
              </div>
            )}

            {/* Clinic select (only when not fixed and user has clinics) */}
            {!clinicId && clinics.length > 0 && (
              <div>
                <label className={labelCls}>{t("clinic")} ({t("optional")})</label>
                <select
                  className={inputCls}
                  value={selectedClinic}
                  onChange={(e) => setSelectedClinic(e.target.value)}
                >
                  <option value="">{t("no_clinic")}</option>
                  {clinics.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* PT select (clinic context) */}
            {(clinicId || selectedClinic) && clinicPts.length > 0 && (
              <div>
                <label className={labelCls}>
                  {t("physiotherapist")} ({t("optional")})
                </label>
                <select
                  className={inputCls}
                  value={selectedPT}
                  onChange={(e) => setSelectedPT(e.target.value)}
                >
                  <option value="">{t("no_specific_pt")}</option>
                  {clinicPts.map((pt) => (
                    <option key={pt._id} value={pt._id}>
                      {pt.fullName}
                      {pt.ptProfile?.speciality
                        ? ` - ${pt.ptProfile.speciality}`
                        : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Date/time/duration */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className={labelCls}>{t("date")}</label>
                <input
                  type="date"
                  className={inputCls}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  min={dayjs().format("YYYY-MM-DD")}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>{t("time")}</label>
                <input
                  type="time"
                  className={inputCls}
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>{t("duration")}</label>
                <select
                  className={inputCls}
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                >
                  {DURATIONS.map((d) => (
                    <option key={d} value={d}>
                      {d} {t("minutes")}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <label className={labelCls}>{t("notes_optional")}</label>
                <input
                  className={inputCls}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-lg bg-caribbean hover:bg-tufts text-white font-medium disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {busy && <Loader2 size={16} className="animate-spin" />}
              {t("create_appointment")}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmitBreak} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={labelCls}>{t("date")}</label>
                <input
                  type="date"
                  className={inputCls}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  min={dayjs().format("YYYY-MM-DD")}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>{t("from")}</label>
                <input
                  type="time"
                  className={inputCls}
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className={labelCls}>{t("to")}</label>
                <input
                  type="time"
                  className={inputCls}
                  value={breakEndTime}
                  onChange={(e) => setBreakEndTime(e.target.value)}
                  required
                />
              </div>
            </div>

            {!clinicId && clinics.length > 0 && (
              <div>
                <label className={labelCls}>{t("clinic")} ({t("optional")})</label>
                <select
                  className={inputCls}
                  value={selectedClinic}
                  onChange={(e) => setSelectedClinic(e.target.value)}
                >
                  <option value="">{t("no_clinic")}</option>
                  {clinics.map((c) => (
                    <option key={c._id} value={c._id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className={labelCls}>{t("notes_optional")}</label>
              <input
                className={inputCls}
                value={breakNotes}
                onChange={(e) => setBreakNotes(e.target.value)}
                placeholder={t("break_placeholder")}
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-lg bg-gray-600 hover:bg-gray-700 text-white font-medium disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {busy && <Loader2 size={16} className="animate-spin" />}
              {t("add_break")}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
