import dayjs from "dayjs";

export const DAY_START_HOUR = 7;
export const DAY_END_HOUR = 21;
export const HOUR_HEIGHT = 48; // px per hour row
export const SLOT_MINUTES = 30;
export const DEFAULT_DAY_RANGE = { from: "07:00", to: "21:00" };

export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export const HOURS = Array.from(
  { length: DAY_END_HOUR - DAY_START_HOUR },
  (_, i) => DAY_START_HOUR + i,
);

// Monday-first week start for a given date
export const startOfWeek = (date) => {
  const d = dayjs(date);
  const day = d.day(); // 0=Sun
  const diff = day === 0 ? -6 : 1 - day;
  return d.add(diff, "day").startOf("day");
};

export const weekDays = (weekStart) =>
  Array.from({ length: 7 }, (_, i) => weekStart.add(i, "day"));

// Resolve an appointment's wall-clock start (EAT) as a dayjs object.
// Prefer legacy scheduledDate/scheduledTime strings; fall back to scheduledAt.
export const appointmentStart = (appt) => {
  if (appt.scheduledDate && appt.scheduledTime) {
    return dayjs(`${appt.scheduledDate}T${appt.scheduledTime}`);
  }
  if (appt.scheduledAt) {
    return dayjs(appt.scheduledAt);
  }
  return null;
};

export const appointmentEnd = (appt) => {
  const start = appointmentStart(appt);
  if (!start) return null;
  return start.add(appt.durationMinutes || 60, "minute");
};

// Position helpers for absolute block rendering inside a day column
export const blockTop = (start) =>
  ((start.hour() * 60 + start.minute() - DAY_START_HOUR * 60) / 60) *
  HOUR_HEIGHT;

export const blockHeight = (appt) => {
  const mins = appt.durationMinutes || 60;
  return (mins / 60) * HOUR_HEIGHT;
};

// Assign overlapping appointments to lanes so blocks sit side-by-side.
// Returns Map<apptId, {lane, lanes}> for appointments on a single day.
export const layoutDayAppointments = (dayAppts) => {
  const sorted = [...dayAppts].sort(
    (a, b) => appointmentStart(a) - appointmentStart(b),
  );
  const lanes = []; // each lane: last end time
  const result = new Map();

  for (const appt of sorted) {
    const start = appointmentStart(appt);
    const end = appointmentEnd(appt);
    let lane = lanes.findIndex((laneEnd) => laneEnd <= start);
    if (lane === -1) {
      lane = lanes.length;
      lanes.push(end);
    } else {
      lanes[lane] = end;
    }
    result.set(appt._id, { lane, lanes: lanes.length });
  }
  // second pass to know total lanes per cluster — approximate with max lanes
  const maxLanes = Math.max(lanes.length, 1);
  for (const appt of sorted) {
    const meta = result.get(appt._id);
    meta.lanes = maxLanes;
  }
  return result;
};

export const STATUS_COLORS = {
  pending: "bg-amber-400/90 border-amber-500 text-amber-950",
  accepted: "bg-emerald-500/90 border-emerald-600 text-white",
  completed: "bg-slate-400/90 border-slate-500 text-white",
  declined: "bg-red-400/80 border-red-500 text-white",
  cancelled: "bg-gray-300/80 border-gray-400 text-gray-700",
};

export const statusColor = (status) =>
  STATUS_COLORS[(status || "").toLowerCase()] || STATUS_COLORS.pending;

// Working-hours helpers for the slot picker.
// workingHours: [{ dayOfWeek: "Monday", from: "08:00", to: "17:00", isAvailable }]
export const dayWorkingRange = (date, workingHours) => {
  if (!workingHours || workingHours.length === 0) {
    return DEFAULT_DAY_RANGE; // no config → full default day
  }
  const name = WEEKDAY_NAMES[date.day()];
  const wh = workingHours.find(
    (w) => w.dayOfWeek === name && w.isAvailable,
  );
  if (!wh) return null; // closed this day
  return { from: wh.from, to: wh.to };
};

export const timeToMinutes = (hhmm) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export const minutesToTime = (mins) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

// Does [slotStart, slotStart+duration) overlap any busy range?
export const overlapsBusy = (slotStart, durationMin, busy) => {
  const s = slotStart.valueOf();
  const e = s + durationMin * 60000;
  return busy.some((b) => {
    const bs = new Date(b.start).valueOf();
    const be = new Date(b.end).valueOf();
    return s < be && e > bs;
  });
};
