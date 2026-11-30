import { useEffect, useState } from "react";
import dayjs from "dayjs";
import { DAY_START_HOUR, DAY_END_HOUR, HOUR_HEIGHT } from "./calendarUtils";

// Horizontal "now" indicator line rendered inside a single day column.
// Only visible when `dayKey` ("YYYY-MM-DD") matches today. Updates every 30s.
export default function CurrentTimeLine({ dayKey }) {
  const [now, setNow] = useState(() => dayjs());

  useEffect(() => {
    const id = setInterval(() => setNow(dayjs()), 30000);
    return () => clearInterval(id);
  }, []);

  if (now.format("YYYY-MM-DD") !== dayKey) return null;

  const minutesFromStart = now.hour() * 60 + now.minute() - DAY_START_HOUR * 60;
  const totalMinutes = (DAY_END_HOUR - DAY_START_HOUR) * 60;
  if (minutesFromStart < 0 || minutesFromStart > totalMinutes) return null;

  const top = (minutesFromStart / 60) * HOUR_HEIGHT;
  const timeLabel = now.format("HH:mm");

  return (
    <div
      className="absolute left-0 right-0 z-30 pointer-events-none"
      style={{ top }}
    >
      <div className="relative h-0">
        <div className="absolute left-0 right-0 h-0.5 bg-red-500" />
        <div className="absolute -left-1 -top-[3px] w-2 h-2 rounded-full bg-red-500 border border-white" />
        <span className="absolute right-0 -top-2 text-[9px] font-semibold text-red-600 bg-white/90 px-1 rounded">
          {timeLabel}
        </span>
      </div>
    </div>
  );
}
