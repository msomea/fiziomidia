import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Table2, List } from "lucide-react";
import AppointmentDetailModal from "./AppointmentDetailModal";
import { appointmentStart } from "./calendarUtils";

const STATUS_STYLES = {
  pending: "bg-amber-100 text-amber-700",
  accepted: "bg-emerald-100 text-emerald-700",
  completed: "bg-slate-100 text-slate-700",
  declined: "bg-red-100 text-red-700",
  cancelled: "bg-gray-100 text-gray-600",
};

const fmtDateTime = (appt) => {
  const start = appointmentStart(appt);
  return start ? start.format("DD MMM YYYY HH:mm") : "—";
};

const COLUMNS = {
  pt: [
    { key: "patient", labelKey: "patient" },
    { key: "clinic", labelKey: "clinic" },
    { key: "datetime", labelKey: "date_time" },
    { key: "status", labelKey: "status" },
  ],
  clinic: [
    { key: "patient", labelKey: "patient" },
    { key: "pt", labelKey: "assigned_pt" },
    { key: "datetime", labelKey: "date_time" },
    { key: "status", labelKey: "status" },
  ],
  member: [
    { key: "pt", labelKey: "physiotherapist" },
    { key: "clinic", labelKey: "clinic" },
    { key: "datetime", labelKey: "date_time" },
    { key: "status", labelKey: "status" },
  ],
};

const patientName = (a) =>
  a.patientDetails?.fullName || a.requester?.fullName || "—";

const LIST_PRIMARY = {
  pt: patientName,
  clinic: patientName,
  member: (a) => a.pt?.fullName || "—",
};

const LIST_SECONDARY = {
  pt: (a) => a.clinic?.name || "—",
  clinic: (a) => a.pt?.fullName || "—",
  member: (a) => a.clinic?.name || "—",
};

export default function AppointmentViews({
  appointments = [],
  mode = "pt",
  onChanged,
  detailPathFor,
  modeFor,
  title,
  action,
}) {
  const { t } = useTranslation();
  const [view, setView] = useState("table");
  const [selected, setSelected] = useState(null);

  const sorted = [...appointments].sort((a, b) => {
    const sa = appointmentStart(a)?.valueOf() ?? 0;
    const sb = appointmentStart(b)?.valueOf() ?? 0;
    return sa - sb;
  });

  const columns = COLUMNS[mode] || COLUMNS.pt;

  const statusBadge = (status) => {
    const key = (status || "").toLowerCase();
    return (
      <span
        className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
          STATUS_STYLES[key] || STATUS_STYLES.pending
        }`}
      >
        {t(`status_${key}`)}
      </span>
    );
  };

  const cell = (appt, key) => {
    switch (key) {
      case "patient":
        return patientName(appt);
      case "pt":
        return appt.pt?.fullName || "—";
      case "clinic":
        return appt.clinic?.name || "—";
      case "datetime":
        return fmtDateTime(appt);
      case "status":
        return statusBadge(appt.status);
      default:
        return "—";
    }
  };

  const toggleBtn = (value, icon, label) => (
    <button
      onClick={() => setView(value)}
      className={`flex items-center gap-1 px-3 py-1 text-sm rounded-full border transition ${
        view === value
          ? "bg-caribbean text-white border-caribbean"
          : "bg-white text-caribbean border-gray-300"
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="bg-white rounded-xl shadow">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-b">
        <div className="flex items-center gap-2">
          {title && <h3 className="font-semibold text-caribbean">{title}</h3>}
          {action}
        </div>
        <div className="flex items-center gap-1">
          {toggleBtn("table", <Table2 size={14} />, t("table_view"))}
          {toggleBtn("list", <List size={14} />, t("list_view"))}
        </div>
      </div>

      {sorted.length === 0 ? (
        <p className="text-gray-500 text-center py-8">
          {t("no_appointments_found")}
        </p>
      ) : view === "table" ? (
        <div className="overflow-auto max-h-[500px]">
          <table className="table w-full min-w-[640px]">
            <thead>
              <tr className="bg-alice text-caribbean">
                {columns.map((c) => (
                  <th key={c.key} className="sticky top-0 z-10 bg-alice">{t(c.labelKey)}</th>
                ))}
                <th className="sticky top-0 z-10 bg-alice">{t("actions")}</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((appt) => (
                <tr
                  key={appt._id}
                  className="text-tufts hover:bg-gray-50 cursor-pointer"
                  onClick={() => setSelected(appt)}
                >
                  {columns.map((c) => (
                    <td key={c.key}>{cell(appt, c.key)}</td>
                  ))}
                  <td onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => setSelected(appt)}
                      className="btn btn-xs btn-outline btn-info"
                    >
                      {t("view_details")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-3 space-y-3 max-h-[500px] overflow-y-auto">
          {sorted.map((appt) => (
            <button
              key={appt._id}
              onClick={() => setSelected(appt)}
              className="w-full text-left bg-white border rounded-xl p-4 hover:shadow transition"
            >
              <div className="flex justify-between items-start gap-2">
                <div>
                  <p className="font-semibold text-caribbean">
                    {LIST_PRIMARY[mode](appt)}
                  </p>
                  <p className="text-sm text-gray-500">{fmtDateTime(appt)}</p>
                </div>
                {statusBadge(appt.status)}
              </div>
              <p className="text-sm text-gray-600 mt-2">
                {LIST_SECONDARY[mode](appt)}
              </p>
            </button>
          ))}
        </div>
      )}

      {selected && (
        <AppointmentDetailModal
          appointment={selected}
          mode={modeFor ? modeFor(selected) : mode}
          onClose={() => setSelected(null)}
          onChanged={() => {
            setSelected(null);
            onChanged?.();
          }}
          detailPath={detailPathFor?.(selected)}
        />
      )}
    </div>
  );
}
