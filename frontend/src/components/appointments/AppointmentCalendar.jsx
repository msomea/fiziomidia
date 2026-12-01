import { useMemo, useState } from "react";
import dayjs from "dayjs";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { ChevronLeft, ChevronRight, CalendarDays, List } from "lucide-react";
import AppointmentDetailModal from "./AppointmentDetailModal";
import CurrentTimeLine from "./CurrentTimeLine";
import { deleteAvailabilityBlock } from "../../api/availabilityBlocks";
import {
  HOURS,
  HOUR_HEIGHT,
  DAY_START_HOUR,
  SLOT_MINUTES,
  startOfWeek,
  weekDays,
  appointmentStart,
  blockTop,
  blockHeight,
  layoutDayAppointments,
  statusColor,
  minutesToTime,
} from "./calendarUtils";

const isMobile = () =>
  typeof window !== "undefined" && window.innerWidth < 768;

export default function AppointmentCalendar({
  appointments = [],
  blocks = [],
  mode = "pt", // "pt" | "clinic" | "member"
  modeFor, // optional (appt) => mode override
  onChanged,
  detailPathFor,
  onSlotClick, // optional (dateStr, timeStr) => void — enables empty-slot actions
}) {
  const { t } = useTranslation();
  const [view, setView] = useState(isMobile() ? "day" : "week");
  const [cursor, setCursor] = useState(() => dayjs());
  const [selected, setSelected] = useState(null);
  const [hiddenBlocks, setHiddenBlocks] = useState(() => new Set());

  const days = useMemo(() => {
    if (view === "day") return [cursor.startOf("day")];
    return weekDays(startOfWeek(cursor));
  }, [view, cursor]);

  const shift = (dir) =>
    setCursor((c) => (view === "day" ? c.add(dir, "day") : c.add(dir, "week")));

  const byDay = useMemo(() => {
    const map = new Map();
    for (const appt of appointments) {
      const start = appointmentStart(appt);
      if (!start) continue;
      const key = start.format("YYYY-MM-DD");
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(appt);
    }
    return map;
  }, [appointments]);

  const todayKey = dayjs().format("YYYY-MM-DD");

  // Break blocks grouped by day (wall-time fields preferred)
  const blockStart = (b) =>
    b.date && b.startTime ? dayjs(`${b.date}T${b.startTime}`) : dayjs(b.start);
  const blockEnd = (b) =>
    b.date && b.endTime ? dayjs(`${b.date}T${b.endTime}`) : dayjs(b.end);

  const blocksByDay = useMemo(() => {
    const map = new Map();
    for (const b of blocks) {
      if (hiddenBlocks.has(b._id)) continue;
      const s = blockStart(b);
      const e = blockEnd(b);
      if (!s.isValid() || !e.isValid()) continue;
      // A block may span midnight — register on each covered day
      let cursor = s.startOf("day");
      const last = e.startOf("day");
      while (cursor.isBefore(last) || cursor.isSame(last)) {
        const key = cursor.format("YYYY-MM-DD");
        if (!map.has(key)) map.set(key, []);
        map.get(key).push({ ...b, _s: s, _e: e });
        cursor = cursor.add(1, "day");
      }
    }
    return map;
  }, [blocks, hiddenBlocks]);

  const handleGridClick = (day, e) => {
    if (!onSlotClick) return;
    if (e.target.closest("button")) return; // clicked an appointment/block
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const minutesFromStart = (y / HOUR_HEIGHT) * 60;
    const totalMinutes = DAY_START_HOUR * 60 + minutesFromStart;
    const snapped = Math.floor(totalMinutes / SLOT_MINUTES) * SLOT_MINUTES;
    const hh = Math.floor(snapped / 60);
    if (hh < DAY_START_HOUR || hh >= 24) return;
    onSlotClick(day.format("YYYY-MM-DD"), minutesToTime(snapped));
  };

  const handleBlockClick = (block, e) => {
    e.stopPropagation();

    // Optimistic hide + undo toast (same pattern as forum post delete)
    setHiddenBlocks((prev) => new Set(prev).add(block._id));

    let undoClicked = false;
    toast(
      (tToast) => (
        <div className="flex items-center gap-3">
          <span>{t("break_deleted")}</span>
          <button
            onClick={() => {
              undoClicked = true;
              setHiddenBlocks((prev) => {
                const next = new Set(prev);
                next.delete(block._id);
                return next;
              });
              toast.dismiss(tToast.id);
            }}
            className="text-blue-500 underline"
          >
            {t("undo")}
          </button>
        </div>
      ),
      { duration: 5000 },
    );

    setTimeout(async () => {
      if (undoClicked) return;
      try {
        await deleteAvailabilityBlock(block._id);
        onChanged?.();
      } catch (err) {
        setHiddenBlocks((prev) => {
          const next = new Set(prev);
          next.delete(block._id);
          return next;
        });
        toast.error(err?.response?.data?.error || t("failed_delete_break"));
      }
    }, 5000);
  };

  return (
    <div className="bg-white rounded-xl shadow">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-b">
        <div className="flex items-center gap-1">
          <button
            onClick={() => shift(-1)}
            className="p-1.5 rounded hover:bg-gray-100 text-caribbean"
            aria-label={t("previous")}
          >
            <ChevronLeft size={18} />
          </button>
          <button
            onClick={() => setCursor(dayjs())}
            className="px-3 py-1 text-sm rounded-full bg-alice text-caribbean hover:bg-gray-200"
          >
            {t("today")}
          </button>
          <button
            onClick={() => shift(1)}
            className="p-1.5 rounded hover:bg-gray-100 text-caribbean"
            aria-label={t("next")}
          >
            <ChevronRight size={18} />
          </button>
          <span className="ml-2 font-semibold text-caribbean">
            {view === "day"
              ? cursor.format("ddd, DD MMM YYYY")
              : `${startOfWeek(cursor).format("DD MMM")} – ${startOfWeek(cursor)
                  .add(6, "day")
                  .format("DD MMM YYYY")}`}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => setView("day")}
            className={`flex items-center gap-1 px-3 py-1 text-sm rounded-full border ${
              view === "day"
                ? "bg-caribbean text-white border-caribbean"
                : "bg-white text-caribbean border-gray-300"
            }`}
          >
            <CalendarDays size={14} /> {t("day")}
          </button>
          <button
            onClick={() => setView("week")}
            className={`flex items-center gap-1 px-3 py-1 text-sm rounded-full border ${
              view === "week"
                ? "bg-caribbean text-white border-caribbean"
                : "bg-white text-caribbean border-gray-300"
            }`}
          >
            <List size={14} /> {t("week")}
          </button>
        </div>
      </div>

      {/* Grid */}
      <div className="overflow-x-auto">
        <div className="flex min-w-[640px]">
          {/* Hour labels gutter */}
          <div
            className="w-10 shrink-0 relative"
            style={{ height: HOURS.length * HOUR_HEIGHT + 40 }}
          >
            <div className="h-10" />
            <div className="relative" style={{ height: HOURS.length * HOUR_HEIGHT }}>
              {HOURS.map((h) => (
                <div
                  key={h}
                  className="absolute right-1 text-[10px] text-gray-400 -translate-y-1/2"
                  style={{ top: (h - 7) * HOUR_HEIGHT }}
                >
                  {String(h).padStart(2, "0")}:00
                </div>
              ))}
            </div>
          </div>

          <div className="flex-1 grid grid-cols-1">
        <div
          className={`grid ${
            view === "week" ? "grid-cols-7" : "grid-cols-1"
          }`}
        >
          {/* Day headers */}
          {days.map((d) => (
            <div
              key={d.format("YYYY-MM-DD")}
              className={`text-center py-2 border-b text-sm font-medium ${
                d.format("YYYY-MM-DD") === todayKey
                  ? "text-caribbean bg-alice/60"
                  : "text-tufts"
              }`}
            >
              <div className="uppercase text-xs">{d.format("ddd")}</div>
              <div>{d.format("DD MMM")}</div>
            </div>
          ))}

          {/* Time grid body */}
          <div
            className={`col-span-full grid ${
              view === "week" ? "grid-cols-7" : "grid-cols-1"
            }`}
            style={{ height: HOURS.length * HOUR_HEIGHT }}
          >
            {days.map((d) => {
              const key = d.format("YYYY-MM-DD");
              const dayAppts = byDay.get(key) || [];
              const layout = layoutDayAppointments(dayAppts);
              return (
                <div
                  key={key}
                  className={`relative border-l border-gray-100 overflow-hidden ${
                    onSlotClick ? "cursor-pointer" : ""
                  }`}
                  style={{
                    backgroundImage:
                      "repeating-linear-gradient(to bottom, transparent 0, transparent 47px, #f3f4f6 47px, #f3f4f6 48px)",
                  }}
                  onClick={(e) => handleGridClick(d, e)}
                >
                  <CurrentTimeLine dayKey={key} />
                  {/* Break blocks */}
                  {(blocksByDay.get(key) || []).map((b) => {
                    const s = b._s.isBefore(d.startOf("day"))
                      ? d.startOf("day")
                      : b._s;
                    const e = b._e.isAfter(d.endOf("day"))
                      ? d.endOf("day")
                      : b._e;
                    const top = blockTop(s);
                    const height = Math.max(
                      ((e.valueOf() - s.valueOf()) / 3600000) * HOUR_HEIGHT,
                      18,
                    );
                    return (
                      <div
                        key={b._id}
                        title={`${b.notes || t("break")} — ${t("click_to_delete")}`}
                        onClick={(e) => handleBlockClick(b, e)}
                        className="absolute left-0 right-0 rounded-sm cursor-pointer hover:brightness-95"
                        style={{
                          top,
                          height,
                          background:
                            "repeating-linear-gradient(45deg, #e5e7eb, #e5e7eb 6px, #f3f4f6 6px, #f3f4f6 12px)",
                          borderTop: "1px dashed #9ca3af",
                          borderBottom: "1px dashed #9ca3af",
                        }}
                      />
                    );
                  })}
                  {dayAppts.map((appt) => {
                    const start = appointmentStart(appt);
                    if (!start) return null;
                    const top = blockTop(start);
                    const height = Math.max(blockHeight(appt), 22);
                    const meta = layout.get(appt._id) || { lane: 0, lanes: 1 };
                    const widthPct = 100 / meta.lanes;
                    return (
                      <button
                        key={appt._id}
                        onClick={() => setSelected(appt)}
                        title={`${start.format("HH:mm")} – ${t(
                          `status_${(appt.status || "").toLowerCase()}`,
                        )}`}
                        className={`absolute rounded px-1 py-0.5 text-left text-[10px] leading-tight overflow-hidden border shadow-sm hover:brightness-95 hover:z-20 ${statusColor(
                          appt.status,
                        )}`}
                        style={{
                          top,
                          height,
                          left: `${meta.lane * widthPct}%`,
                          width: `${widthPct}%`,
                        }}
                      >
                        <div className="font-semibold truncate">
                          {start.format("HH:mm")}
                          {appt.requester?.fullName
                            ? ` · ${appt.requester.fullName}`
                            : ""}
                        </div>
                        {height > 34 && (
                          <div className="truncate opacity-90">
                            {appt.clinic?.name || appt.pt?.fullName || ""}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
          </div>
        </div>
      </div>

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
