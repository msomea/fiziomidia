import { useState } from "react";
import dayjs from "dayjs";
import { useTranslation } from "react-i18next";
import { Plus, X } from "lucide-react";

// Monday-first display order; values match dayjs .day() (0=Sun..6=Sat)
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const DAY_NAME_KEYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

// Builds a weekly recurrence pattern (e.g. "every Monday 10:00, every
// Tuesday 13:00") and expands it into concrete { date, time } slots over a
// fixed horizon (number of weeks). Past slots are skipped.
export default function RecurrenceBuilder({ onGenerate, maxWeeks = 12 }) {
  const { t } = useTranslation();
  const [days, setDays] = useState([]);
  const [dayTimes, setDayTimes] = useState({});
  const [startDate, setStartDate] = useState(() =>
    dayjs().add(1, "day").format("YYYY-MM-DD"),
  );
  const [weeks, setWeeks] = useState(4);
  const [error, setError] = useState("");

  const toggleDay = (d) => {
    setError("");
    setDays((prev) => {
      const next = prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d];
      if (!prev.includes(d)) {
        setDayTimes((pt) => ({ ...pt, [d]: pt[d] && pt[d].length ? pt[d] : ["09:00"] }));
      }
      return next;
    });
  };

  const addTime = (d) =>
    setDayTimes((pt) => ({ ...pt, [d]: [...(pt[d] || []), "09:00"] }));

  const removeTime = (d, idx) =>
    setDayTimes((pt) => ({ ...pt, [d]: (pt[d] || []).filter((_, i) => i !== idx) }));

  const setTime = (d, idx, val) =>
    setDayTimes((pt) => {
      const arr = [...(pt[d] || [])];
      arr[idx] = val;
      return { ...pt, [d]: arr };
    });

  const generate = () => {
    if (days.length === 0) {
      setError(t("recur_select_day"));
      return;
    }
    const start = dayjs(startDate).startOf("day");
    if (!start.isValid()) {
      setError(t("recur_invalid_date"));
      return;
    }
    const now = dayjs();
    const totalDays = Math.max(1, Math.min(maxWeeks, weeks || 1)) * 7;
    const slots = [];
    for (let i = 0; i < totalDays; i++) {
      const date = start.add(i, "day");
      const dow = date.day();
      if (!days.includes(dow)) continue;
      const times = dayTimes[dow] || [];
      for (const time of times) {
        if (!time) continue;
        const [hh, mm] = time.split(":").map(Number);
        if (Number.isNaN(hh) || Number.isNaN(mm)) continue;
        const slotStart = date.hour(hh).minute(mm).second(0);
        if (slotStart.isBefore(now)) continue; // skip past slots
        slots.push({ date: date.format("YYYY-MM-DD"), time });
      }
    }
    slots.sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));
    if (slots.length === 0) {
      setError(t("recur_no_slots"));
      return;
    }
    setError("");
    onGenerate?.(slots);
  };

  return (
    <div className="bg-alice/40 border border-caribbean/20 rounded-lg p-3 mb-3">
      <p className="text-sm font-medium text-caribbean mb-2">{t("recur_pattern")}</p>

      {/* Days of week */}
      <div className="flex flex-wrap gap-2 mb-3">
        {DAY_ORDER.map((d) => {
          const active = days.includes(d);
          return (
            <button
              key={d}
              type="button"
              onClick={() => toggleDay(d)}
              className={`px-3 py-1 text-xs rounded-full border transition ${
                active
                  ? "bg-caribbean text-white border-caribbean"
                  : "bg-white text-caribbean border-gray-300 hover:bg-gray-50"
              }`}
            >
              {t(DAY_NAME_KEYS[d])}
            </button>
          );
        })}
      </div>

      {/* Times per selected day */}
      {days.length > 0 && (
        <div className="space-y-2 mb-3">
          {days.map((d) => (
            <div key={d} className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-tufts w-20">
                {t(DAY_NAME_KEYS[d])}
              </span>
              {(dayTimes[d] || []).map((time, idx) => (
                <div key={idx} className="flex items-center gap-1">
                  <input
                    type="time"
                    value={time}
                    onChange={(e) => setTime(d, idx, e.target.value)}
                    className="border border-gray-300 rounded px-2 py-1 text-xs"
                  />
                  {(dayTimes[d] || []).length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeTime(d, idx)}
                      className="text-red-500 hover:text-red-700"
                      aria-label={t("remove")}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              ))}
              <button
                type="button"
                onClick={() => addTime(d)}
                className="flex items-center gap-1 text-xs text-caribbean hover:underline"
              >
                <Plus size={12} /> {t("recur_add_time")}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Start date + weeks */}
      <div className="flex flex-wrap items-end gap-3 mb-2">
        <div>
          <label className="block text-xs text-gray-600 mb-1">{t("recur_start_date")}</label>
          <input
            type="date"
            value={startDate}
            min={dayjs().format("YYYY-MM-DD")}
            onChange={(e) => setStartDate(e.target.value)}
            className="border border-gray-300 rounded px-2 py-1 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs text-gray-600 mb-1">{t("recur_weeks")}</label>
          <input
            type="number"
            min={1}
            max={maxWeeks}
            value={weeks}
            onChange={(e) => setWeeks(parseInt(e.target.value, 10) || 1)}
            className="border border-gray-300 rounded px-2 py-1 text-sm w-20"
          />
        </div>
        <button
          type="button"
          onClick={generate}
          className="px-4 py-1.5 text-sm rounded-full bg-caribbean text-white hover:bg-caribbean/90"
        >
          {t("recur_generate")}
        </button>
      </div>

      {error && <p className="text-xs text-red-600 mt-1">{error}</p>}
    </div>
  );
}
