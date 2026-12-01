// Shared helpers for appointment slot handling (EAT timezone).

// Helper function to create datetime in East Africa Time
export const createEATDateTime = (date, time) => {
  const dateTimeString = `${date}T${time}:00`;
  const utcDate = new Date(dateTimeString);
  // Convert to East Africa Time (UTC+3)
  const eatDate = new Date(utcDate.getTime() + 3 * 60 * 60 * 1000);
  return eatDate;
};

// Appointments/blocks store scheduledAt as an instant whose UTC ISO equals
// the EAT wall time. Availability endpoints must send busy ranges as
// timezone-less wall-time strings so the browser parses them as local time.
export const toWallISO = (date) => new Date(date).toISOString().slice(0, 19);

// Normalize incoming slot selection into [{ date, time }] list.
// Supports new `slots` array or legacy single `date` + `time`.
export const normalizeSlots = (body) => {
  const { slots, date, time } = body;
  if (Array.isArray(slots) && slots.length > 0) {
    return slots
      .filter((s) => s && s.date && s.time)
      .map((s) => ({ date: s.date, time: s.time }));
  }
  if (date && time) return [{ date, time }];
  return [];
};

// Detect overlaps among the requested slots themselves (same duration + buffer).
export const checkInternalSlotConflicts = (slotList, durationMinutes) => {
  const bufferMs = 10 * 60 * 1000;
  const intervals = slotList
    .map((s) => {
      const start = createEATDateTime(s.date, s.time).getTime();
      return { start, end: start + durationMinutes * 60 * 1000 };
    })
    .sort((a, b) => a.start - b.start);

  for (let i = 1; i < intervals.length; i++) {
    const prev = intervals[i - 1];
    const curr = intervals[i];
    // overlap if curr.start (minus buffer) < prev.end (plus buffer)
    if (curr.start - bufferMs < prev.end + bufferMs) {
      return { hasConflict: true, reason: "Selected slots overlap each other" };
    }
  }
  return { hasConflict: false };
};
