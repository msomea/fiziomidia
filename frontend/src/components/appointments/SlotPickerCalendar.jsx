import { useEffect, useMemo, useRef, useState } from "react";
import dayjs from "dayjs";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import {
  HOURS,
  HOUR_HEIGHT,
  startOfWeek,
  weekDays,
  dayWorkingRange,
  timeToMinutes,
  minutesToTime,
  overlapsBusy,
} from "./calendarUtils";
import CurrentTimeLine from "./CurrentTimeLine";

const isMobile = () =>
  typeof window !== "undefined" && window.innerWidth < 768;

const GRID_HEIGHT = HOURS.length * HOUR_HEIGHT;

export default function SlotPickerCalendar({
  availability, // { workingHours, busy }
  loading = false,
  onWeekChange, // (weekStart: "YYYY-MM-DD", weekEnd: "YYYY-MM-DD", ptId?) => void
  onSelectSlot, // (date: dayjs, time: "HH:mm") => void  (single mode)
  selectedSlot, // { date: "YYYY-MM-DD", time: "HH:mm" } optional highlight (single mode)
  durationMinutes = 60,
  ptId, // optional selected PT — refetches availability when changed
  multiSelect = false, // allow selecting multiple slots (recurring)
  selectedSlots = [], // [{ date: "YYYY-MM-DD", time: "HH:mm" }] (multi mode)
  onToggleSlot, // (date: dayjs, time: "HH:mm") => void (multi mode)
}) {
  const { t } = useTranslation();
  const [view, setView] = useState(isMobile() ? "day" : "week");
  const [cursor, setCursor] = useState(() => dayjs());

  // Slots are offered at the appointment duration interval so each slot is a
  // full, non-overlapping block (e.g. 60-min appointments -> hourly slots).
  const slotMinutes = durationMinutes || 60;
  const slotHeight = (slotMinutes / 60) * HOUR_HEIGHT;

  const days = useMemo(() => {
    if (view === "day") return [cursor.startOf("day")];
    return weekDays(startOfWeek(cursor));
  }, [view, cursor]);

  // Notify parent of visible range for fetching
  useEffect(() => {
    const start = view === "day" ? cursor.startOf("day") : startOfWeek(cursor);
    const end = view === "day" ? start : start.add(6, "day");
    onWeekChange?.(start.format("YYYY-MM-DD"), end.format("YYYY-MM-DD"), ptId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, cursor, ptId]);

  const shift = (dir) =>
    setCursor((c) => (view === "day" ? c.add(dir, "day") : c.add(dir, "week")));

  const workingHours = availability?.workingHours || [];
  const busy = availability?.busy || [];
  const now = dayjs();
  const todayKey = now.format("YYYY-MM-DD");

  // On first load, if the visible range has no bookable slot (e.g. the whole
  // current week is already in the past), jump forward to the next period.
  const initialCheckDone = useRef(false);
  useEffect(() => {
    if (initialCheckDone.current) return;
    if (availability == null) return; // wait for first availability fetch
    initialCheckDone.current = true;

    const nowD = dayjs();
    const hasBookable = days.some((d) => {
      const range = dayWorkingRange(d, workingHours);
      if (!range) return false;
      const fromMin = Math.max(timeToMinutes(range.from), 7 * 60);
      const toMin = Math.min(timeToMinutes(range.to), 21 * 60);
      for (let m = fromMin; m + slotMinutes <= toMin; m += slotMinutes) {
        if (!d.startOf("day").add(m, "minute").isBefore(nowD)) return true;
      }
      return false;
    });

    if (!hasBookable) {
      setCursor((c) => (view === "day" ? c.add(1, "day") : c.add(1, "week")));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availability]);

  const slotsForDay = (d) => {
    const range = dayWorkingRange(d, workingHours);
    if (!range) return { closed: true, slots: [] };

    const fromMin = Math.max(timeToMinutes(range.from), 7 * 60);
    const toMin = Math.min(timeToMinutes(range.to), 21 * 60);
    const slots = [];
    for (let m = fromMin; m + slotMinutes <= toMin; m += slotMinutes) {
      const slotStart = d.startOf("day").add(m, "minute");
      const isPast = slotStart.isBefore(now);
      const isBusy = overlapsBusy(slotStart, durationMinutes, busy);
      slots.push({
        minutes: m,
        time: minutesToTime(m),
        disabled: isPast || isBusy,
        slotStart,
      });
    }
    return { closed: false, slots };
  };

  const busyBlocksForDay = (d) =>
    busy
      .map((b) => {
        const bs = dayjs(b.start);
        const be = dayjs(b.end);
        if (!bs.isSame(d, "day")) return null;
        const top = ((bs.hour() * 60 + bs.minute() - 7 * 60) / 60) * HOUR_HEIGHT;
        const height = Math.max(((be.diff(bs, "minute")) / 60) * HOUR_HEIGHT, 20);
        return { top, height };
      })
      .filter(Boolean);

  return (
    <div className="bg-white rounded-xl shadow">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-b">
        <div className="flex items-center gap-1">
          <button type="button"
            onClick={() => shift(-1)}
            className="p-1.5 rounded hover:bg-gray-100 text-caribbean"
            aria-label={t("previous")}
          >
            <ChevronLeft size={18} />
          </button>
          <button type="button"
            onClick={() => setCursor(dayjs())}
            className="px-3 py-1 text-sm rounded-full bg-alice text-caribbean hover:bg-gray-200"
          >
            {t("today")}
          </button>
          <button type="button"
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
          <button type="button"
            onClick={() => setView("day")}
            className={`px-3 py-1 text-sm rounded-full border ${
              view === "day"
                ? "bg-caribbean text-white border-caribbean"
                : "bg-white text-caribbean border-gray-300"
            }`}
          >
            {t("day")}
          </button>
          <button type="button"
            onClick={() => setView("week")}
            className={`px-3 py-1 text-sm rounded-full border ${
              view === "week"
                ? "bg-caribbean text-white border-caribbean"
                : "bg-white text-caribbean border-gray-300"
            }`}
          >
            {t("week")}
          </button>
        </div>
      </div>

      {loading && (
        <div className="flex justify-center py-6">
          <Loader2 className="animate-spin text-caribbean" size={24} />
        </div>
      )}

      {/* Grid */}
      <div className="overflow-x-auto">
        <div className="flex min-w-[640px]">
          {/* Hour gutter */}
          <div className="w-10 shrink-0">
            <div className="h-10" />
            <div className="relative" style={{ height: GRID_HEIGHT }}>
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

          <div className="flex-1">
            <div
              className={`grid ${
                view === "week" ? "grid-cols-7" : "grid-cols-1"
              }`}
            >
              {days.map((d) => {
                const key = d.format("YYYY-MM-DD");
                const { closed, slots } = slotsForDay(d);
                const blocks = busyBlocksForDay(d);
                const isToday = key === todayKey;
                return (
                  <div key={key}>
                    {/* Day header */}
                    <div
                      className={`text-center py-2 border-b text-sm font-medium ${
                        isToday ? "text-caribbean bg-alice/60" : "text-tufts"
                      }`}
                    >
                      <div className="uppercase text-xs">{d.format("ddd")}</div>
                      <div>{d.format("DD MMM")}</div>
                    </div>
                    {/* Slots column */}
                    <div
                      className="relative border-l border-gray-100"
                      style={{ height: GRID_HEIGHT }}
                    >
                      <CurrentTimeLine dayKey={key} />
                      {closed ? (
                        <div className="absolute inset-0 flex items-center justify-center text-xs text-gray-300">
                          {t("closed")}
                        </div>
                      ) : (
                        slots.map((s) => {
                          const isSelected = multiSelect
                            ? selectedSlots.some(
                                (sel) => sel.date === key && sel.time === s.time,
                              )
                            : selectedSlot?.date === key &&
                              selectedSlot?.time === s.time;
                          return (
                            <button type="button"
                              key={s.minutes}
                              disabled={s.disabled}
                              onClick={() =>
                                multiSelect
                                  ? onToggleSlot?.(d, s.time)
                                  : onSelectSlot?.(d, s.time)
                              }
                              className={`absolute left-0 right-0 w-full text-left px-1 text-[9px] leading-none border-b border-gray-50 ${
                                s.disabled
                                  ? "text-gray-300 cursor-not-allowed"
                                  : isSelected
                                    ? "bg-caribbean/30 text-caribbean font-semibold"
                                    : "text-gray-500 hover:bg-emerald-50 hover:text-emerald-700"
                              }`}
                              style={{
                                top: ((s.minutes - 7 * 60) / 60) * HOUR_HEIGHT,
                                height: slotHeight,
                              }}
                            >
                              {s.time}
                            </button>
                          );
                        })
                      )}
                      {/* Busy overlay */}
                      {blocks.map((b, i) => (
                        <div
                          key={i}
                          className="absolute left-0 right-0 bg-red-400/30 border-y border-red-300 pointer-events-none"
                          style={{ top: b.top, height: b.height }}
                          title={t("busy")}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="px-3 py-2 text-xs text-gray-500 flex gap-4 border-t">
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 bg-emerald-100 border border-emerald-300 rounded" />
          {t("available")}
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 bg-red-300/50 border border-red-300 rounded" />
          {t("busy")}
        </span>
      </div>
    </div>
  );
}
