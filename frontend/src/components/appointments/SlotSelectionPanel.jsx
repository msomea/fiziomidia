import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import SlotPickerCalendar from "./SlotPickerCalendar";
import RecurrenceBuilder from "./RecurrenceBuilder";

// Controlled slot selector supporting single and recurring (multi-slot) booking.
// value: { type: "single" | "recurring", slots: [{ date: "YYYY-MM-DD", time: "HH:mm" }] }
export default function SlotSelectionPanel({
  availability,
  loading = false,
  onWeekChange,
  ptId,
  durationMinutes = 60,
  value,
  onChange,
}) {
  const { t } = useTranslation();
  const type = value?.type || "single";
  const slots = value?.slots || [];

  // onChange is a React setState in parents, so it accepts an updater function.
  // Using functional updates keeps multi-select correct even for batched clicks.
  const update = (fn) => {
    onChange?.((prev) => {
      const p = prev || { type: "single", slots: [] };
      return fn(p);
    });
  };

  const setType = (newType) => {
    if (newType === type) return;
    // Switching to single keeps at most the first selected slot
    update((p) => ({
      type: newType,
      slots: newType === "single" ? (p.slots[0] ? [p.slots[0]] : []) : p.slots,
    }));
  };

  const selectSlot = (day, hhmm) => {
    update(() => ({
      type: "single",
      slots: [{ date: day.format("YYYY-MM-DD"), time: hhmm }],
    }));
  };

  const toggleSlot = (day, hhmm) => {
    const date = day.format("YYYY-MM-DD");
    update((p) => {
      const exists = p.slots.some((s) => s.date === date && s.time === hhmm);
      const nextSlots = exists
        ? p.slots.filter((s) => !(s.date === date && s.time === hhmm))
        : [...p.slots, { date, time: hhmm }];
      return { type: "recurring", slots: nextSlots };
    });
  };

  const removeSlot = (idx) => {
    update((p) => ({ type: p.type, slots: p.slots.filter((_, i) => i !== idx) }));
  };

  // Replace the selection with slots generated from a weekly recurrence pattern
  const applyRecurrence = (generated) => {
    onChange?.({ type: "recurring", slots: generated });
  };

  const multiSelect = type === "recurring";
  const selectedSlot = type === "single" && slots[0] ? slots[0] : null;
  const selectedSlots = type === "recurring" ? slots : [];

  const typeBtn = (val, label) => (
    <button
      type="button"
      onClick={() => setType(val)}
      className={`px-4 py-1.5 text-sm rounded-full border transition ${
        type === val
          ? "bg-caribbean text-white border-caribbean"
          : "bg-white text-caribbean border-gray-300 hover:bg-gray-50"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <span className="text-sm font-medium text-gray-700">{t("appointment_type")}:</span>
        {typeBtn("single", t("single"))}
        {typeBtn("recurring", t("recurring"))}
      </div>

      {multiSelect && (
        <RecurrenceBuilder onGenerate={applyRecurrence} />
      )}

      <SlotPickerCalendar
        availability={availability}
        loading={loading}
        onWeekChange={onWeekChange}
        ptId={ptId}
        durationMinutes={durationMinutes}
        multiSelect={multiSelect}
        selectedSlots={selectedSlots}
        onToggleSlot={toggleSlot}
        selectedSlot={selectedSlot}
        onSelectSlot={selectSlot}
      />

      {slots.length > 0 && (
        <div className="mt-3 bg-alice/50 border border-caribbean/20 rounded-lg p-3">
          <p className="text-sm font-medium text-caribbean mb-2">
            {t("selected_slots")} ({slots.length})
          </p>
          <ul className="flex flex-wrap gap-2">
            {slots.map((s, idx) => (
              <li
                key={`${s.date}-${s.time}-${idx}`}
                className="flex items-center gap-1 bg-white border border-gray-200 rounded-full px-3 py-1 text-xs text-tufts"
              >
                <span>{s.date} {s.time}</span>
                <button
                  type="button"
                  onClick={() => removeSlot(idx)}
                  className="text-red-500 hover:text-red-700"
                  aria-label={t("remove")}
                >
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
