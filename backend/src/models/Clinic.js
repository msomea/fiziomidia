import mongoose from "mongoose";
const { Schema } = mongoose;

const ClinicSchema = new Schema({
  name: String,
  address: String,
  location: {
    type: { type: String, enum: ["Point"], default: "Point" },
    coordinates: [Number], // [lon, lat]
  },
  contactPhone: String,
  ownerUserId: { type: Schema.Types.ObjectId, ref: "User" },
  physiotherapists: [{ type: Schema.Types.ObjectId, ref: "User" }],
  services: [String],
  imageUrl: { type: String },
  imagePublicId: { type: String },

  rating: {
    average: Number,
    count: Number,
  },

  region: String,
  district: String,
  ward: String,
  street: String,

  workingHours: [
    {
      dayOfWeek: {
        type: String,
        enum: [
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
          "Sunday",
        ],
      },
      from: { type: String },
      to: { type: String },
      isAvailable: { type: Boolean, default: true },
    },
  ],
});

ClinicSchema.index({ location: "2dsphere" });

export default mongoose.model("Clinic", ClinicSchema);
