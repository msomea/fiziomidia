import mongoose from "mongoose";
const { Schema } = mongoose;

// Blocks of time (breaks, closures) that make a PT/clinic slot unavailable
const AvailabilityBlockSchema = new Schema(
  {
    owner: { type: Schema.Types.ObjectId, ref: "User", required: true },
    clinic: { type: Schema.Types.ObjectId, ref: "Clinic" },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    // Wall-time fields (EAT) for consistent calendar rendering
    date: { type: String },
    startTime: { type: String },
    endTime: { type: String },
    type: {
      type: String,
      enum: ["break"],
      default: "break",
    },
    notes: { type: String },
  },
  { timestamps: true },
);

AvailabilityBlockSchema.index({ owner: 1, start: 1, end: 1 });
AvailabilityBlockSchema.index({ clinic: 1, start: 1, end: 1 });

export default mongoose.model("AvailabilityBlock", AvailabilityBlockSchema);
