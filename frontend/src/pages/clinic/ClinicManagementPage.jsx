import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "react-i18next";
import { Building2, Loader2 } from "lucide-react";
import { getClinicOwnedByPT, getMyPTRequests } from "../../api/clinics";
import { getClinicAppointments } from "../../api/clinicAppointments";
import { getMyClinicPromotions } from "../../api/promotions";
import ClinicManagement from "../../components/ptsetting/ClinicManagement";
import AppointmentCalendar from "../../components/appointments/AppointmentCalendar";
import ClinicPromotionStatus from "../../components/dashboard/ClinicPromotionStatus";
import ClinicInvitations from "../../components/dashboard/pt/ClinicInvitations";

export default function ClinicManagementPage() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [clinics, setClinics] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [clinicPromotions, setClinicPromotions] = useState([]);
  const [ptRequests, setPtRequests] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user?._id) return;
    setLoading(true);
    try {
      const clinicList = await getClinicOwnedByPT(user._id);
      const list = clinicList || [];
      setClinics(list);

      const results = await Promise.all(
        list.map((c) =>
          getClinicAppointments(c._id).catch(() => ({ appointments: [] })),
        ),
      );
      const merged = results.flatMap((r) => r.appointments || []);
      const seen = new Set();
      setAppointments(
        merged.filter((a) => {
          if (seen.has(a._id)) return false;
          seen.add(a._id);
          return true;
        }),
      );
    } catch {
      setAppointments([]);
    } finally {
      setLoading(false);
    }

    try {
      const promotions = await getMyClinicPromotions();
      setClinicPromotions(promotions || []);
    } catch {
      setClinicPromotions([]);
    }

    if (user.role === "physiotherapist") {
      try {
        const requests = await getMyPTRequests();
        setPtRequests(requests || []);
      } catch {
        setPtRequests([]);
      }
    } else {
      setPtRequests([]);
    }
  }, [user?._id, user?.role]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const handler = () => load();
    window.addEventListener("clinicsUpdated", handler);
    return () => window.removeEventListener("clinicsUpdated", handler);
  }, [load]);

  if (!user) return null;

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 mt-16 space-y-6">
      <h1 className="text-2xl font-bold text-caribbean flex items-center gap-2">
        <Building2 size={24} />
        {t("clinic_management")}
      </h1>

      {/* Clinic add / edit / delete + PT management */}
      <ClinicManagement user={user} t={t} defaultOpen />

      {/* Clinic promotions for owned clinics */}
      {clinics.length > 0 && (
        <ClinicPromotionStatus
          clinics={clinics}
          clinicPromotions={clinicPromotions}
        />
      )}

      {/* Clinic invitations (PT only) */}
      {user.role === "physiotherapist" && (
        <ClinicInvitations invitations={ptRequests} t={t} onChanged={load} />
      )}

      {/* Clinic appointments across all owned clinics */}
      <div className="bg-white rounded-xl shadow p-4">
        <h2 className="text-lg font-semibold text-caribbean mb-3">
          {t("clinic_appointments")}
        </h2>
        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="animate-spin text-caribbean" size={28} />
          </div>
        ) : appointments.length === 0 ? (
          <p className="text-gray-500 text-center py-8">
            {t("no_appointments_found")}
          </p>
        ) : (
          <AppointmentCalendar
            appointments={appointments}
            mode="clinic"
            onChanged={load}
          />
        )}
      </div>
    </div>
  );
}
