import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { fetchAppointments } from "../../api/appointments";
import toast from "react-hot-toast";
import { useAuth } from "../../contexts/AuthContext";
import { Loader2, X, CalendarDays, List, Plus } from "lucide-react";
import AppointmentCalendar from "../../components/appointments/AppointmentCalendar";
import { appointmentStart } from "../../components/appointments/calendarUtils";
import ScheduleActionModal from "../../components/appointments/ScheduleActionModal";
import { getAvailabilityBlocks } from "../../api/availabilityBlocks";

export default function PTAppointmentsPage() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [appointments, setAppointments] = useState([]);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState("calendar");
  const [blocks, setBlocks] = useState([]);
  const [actionSlot, setActionSlot] = useState(null); // {date, time} | null
  const [showActionModal, setShowActionModal] = useState(false);

  const loadAppointments = async () => {
    try {
      const data = await fetchAppointments();
      setAppointments(data.appointments);
    } catch {
      toast.error(t("failed_load_appointments"));
    } finally {
      setLoading(false);
    }
  };

  const loadBlocks = async () => {
    try {
      const data = await getAvailabilityBlocks();
      setBlocks(data.blocks || []);
    } catch {
      // breaks are optional — don't block the page
    }
  };

  useEffect(() => {
    if (!user?._id) return;
    loadAppointments();
    loadBlocks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, user?._id]);

  // Refetch when the user returns to the tab so reschedules/breaks show up
  useEffect(() => {
    if (!user?._id) return;
    const onFocus = () => {
      loadAppointments();
      loadBlocks();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, user?._id]);

  const filteredAppointments =
    filter === "all"
      ? appointments
      : appointments.filter(
          (appt) => appt.status?.toLowerCase() === filter
        );

  if (loading) {
    return (
      <div className="h-screen flex flex-col items-center justify-center">
        <Loader2 className="w-10 h-10 text-caribbean animate-spin" />
        <p className="mt-3 text-caribbean animate-pulse">
          {t("loading_appointment")}
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mt-16 bg-white shadow rounded-xl mx-auto px-6 sm:px-6 py-6">
      
      {/* Header */}
      <div className="flex justify-between items-center mb-4">
        <h3 className="font-semibold text-lg text-caribbean">
          {t("all_appointment")}
        </h3>
        <button onClick={() => navigate(-1)}>
          <X className="text-red-400 hover:text-red-800" />
        </button>
      </div>

      {/* Filter Tabs (Scrollable on Mobile) */}
      <div className="flex gap-2 mb-4 overflow-x-auto no-scrollbar">
        {["all", "pending", "accepted", "cancelled", "declined"].map(
          (status) => (
            <button
              key={status}
              onClick={() => setFilter(status)}
              className={`whitespace-nowrap px-3 py-1 rounded-full text-sm border transition ${
                filter === status
                  ? "bg-caribbean text-white"
                  : "bg-tufts hover:bg-gray-200 hover:text-caribbean"
              }`}
            >
              {t(`status_${status}`)}
            </button>
          )
        )}
      </div>

      {/* View Toggle */}
      <div className="flex gap-2 mb-4">
        <button
          onClick={() => setView("calendar")}
          className={`flex items-center gap-1 px-3 py-1 rounded-full text-sm border transition ${
            view === "calendar"
              ? "bg-caribbean text-white border-caribbean"
              : "bg-white text-caribbean border-gray-300"
          }`}
        >
          <CalendarDays size={14} /> {t("calendar")}
        </button>
        <button
          onClick={() => setView("list")}
          className={`flex items-center gap-1 px-3 py-1 rounded-full text-sm border transition ${
            view === "list"
              ? "bg-caribbean text-white border-caribbean"
              : "bg-white text-caribbean border-gray-300"
          }`}
        >
          <List size={14} /> {t("list_view")}
        </button>
      </div>

      {view === "calendar" ? (
        <>
          <div className="flex justify-end mb-2">
            <button
              onClick={() => setShowActionModal(true)}
              className="flex items-center gap-1 px-3 py-1.5 text-sm rounded-full bg-caribbean text-white hover:bg-tufts"
            >
              <Plus size={14} /> {t("new_appointment")}
            </button>
          </div>
          <AppointmentCalendar
            appointments={filteredAppointments}
            blocks={blocks}
            mode="pt"
            onChanged={() => {
              loadAppointments();
              loadBlocks();
            }}
            onSlotClick={(date, time) => {
              setActionSlot({ date, time });
              setShowActionModal(true);
            }}
            detailPathFor={(appt) =>
              appt.clinic && !appt.pt
                ? `/pt/clinic-appointments/${appt._id}`
                : `/pt/appointments/${appt._id}`
            }
          />
        </>
      ) : (
      <>
      {/* 🟢 MOBILE VIEW (Cards) */}
      <div className="md:hidden space-y-3">
        {filteredAppointments.map((appt) => (
          <div
            key={appt._id}
            className="bg-white rounded-xl shadow p-4 border"
          >
            <div className="flex justify-between items-center">
              <p className="font-semibold text-caribbean">
                {appt.patientDetails?.fullName || appt.requester?.fullName}
              </p>
              <span className="text-xs bg-alice px-2 py-1 rounded">
                {t(`status_${appt.status?.toLowerCase()}`)}
              </span>
            </div>

            <p className="text-sm text-gray-500 mt-1">
              {appointmentStart(appt)?.format("DD MMM YYYY HH:mm") || "—"}
            </p>

            <p className="text-sm text-gray-600 mt-1">
              {appt.clinic?.name}
            </p>

            <button
              onClick={() =>
                navigate(`/pt/appointments/${appt._id}`)
              }
              className="mt-3 w-full btn btn-sm bg-caribbean text-white hover:bg-tufts"
            >
              {t("manage")}
            </button>
          </div>
        ))}
      </div>

      {/* 🔵 DESKTOP VIEW (Table) */}
      <div className="hidden md:block overflow-x-auto">
        <table className="table w-full">
          <thead>
            <tr className="bg-alice text-caribbean">
              <th>{t("patient")}</th>
              <th>{t("date")}</th>
              <th>{t("clinic")}</th>
              <th>{t("status")}</th>
              <th>{t("actions")}</th>
            </tr>
          </thead>

          <tbody>
            {filteredAppointments.map((appt) => (
              <tr key={appt._id} className="text-tufts">
                <td>{appt.patientDetails?.fullName || appt.requester?.fullName}</td>
                <td>
                  {appointmentStart(appt)?.format("DD/MM/YYYY HH:mm") || "—"}
                </td>
                <td>{appt.clinic?.name}</td>
                <td>
                  {t(`status_${appt.status?.toLowerCase()}`)}
                </td>
                <td>
                  <button
                    onClick={() =>
                      navigate(`/pt/appointments/${appt._id}`)
                    }
                    className="btn btn-xs btn-outline btn-info"
                  >
                    {t("manage")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>
      )}

      {showActionModal && (
        <ScheduleActionModal
          initialDate={actionSlot?.date}
          initialTime={actionSlot?.time}
          onClose={() => {
            setShowActionModal(false);
            setActionSlot(null);
          }}
          onCreated={() => {
            loadAppointments();
            loadBlocks();
          }}
        />
      )}
    </div>
  );
}
