import mongoose from "mongoose";
const { Schema } = mongoose;

const AppointmentSchema = new Schema(
  {
    // Optional for owner-created appointments for unregistered patients
    requester: { type: Schema.Types.ObjectId, ref: "User" },
    // Details for patients without a FizioMidia account (walk-ins)
    patientDetails: {
      fullName: { type: String },
      phone: { type: String },
      email: { type: String },
    },
    pt: { type: Schema.Types.ObjectId, ref: "User" },
    clinic: { type: Schema.Types.ObjectId, ref: "Clinic" },
    requestedAt: { type: Date, default: Date.now },
    scheduledAt: { type: Date, required: true },
    // Keep legacy fields for backward compatibility during migration
    scheduledDate: { type: String },
    scheduledTime: { type: String },
    durationMinutes: { type: Number, default: 60 },
    timezone: { type: String, default: "Africa/Dar_es_Salaam" },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", "cancelled", "completed"],
      default: "pending",
    },
    // "single" = one-off appointment, "recurring" = part of a multi-slot series
    appointmentType: {
      type: String,
      enum: ["single", "recurring"],
      default: "single",
    },
    // Groups all occurrences of a recurring appointment request
    seriesId: { type: Schema.Types.ObjectId },
    notes: String,
    adminNotes: String,
  },
  { timestamps: true },
);

AppointmentSchema.index({ seriesId: 1 });

// Method to get scheduled time in East Africa Time
AppointmentSchema.methods.getScheduledAtEAT = function() {
  return new Date(this.scheduledAt.toLocaleString("en-US", {timeZone: "Africa/Dar_es_Salaam"}));
};

// Pre-save middleware to populate legacy fields
AppointmentSchema.pre('save', function(next) {
  if (this.scheduledAt && !this.scheduledDate && !this.scheduledTime) {
    this.scheduledDate = this.scheduledAt.toISOString().split('T')[0];
    this.scheduledTime = this.scheduledAt.toTimeString().slice(0, 5);
  }
  next();
});

export default mongoose.model("Appointment", AppointmentSchema);
