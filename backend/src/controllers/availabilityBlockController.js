import AvailabilityBlock from "../models/AvailabilityBlock.js";
import Clinic from "../models/Clinic.js";
import mongoose from "mongoose";
import { createEATDateTime } from "../utils/appointmentSlots.js";

// Create a break/unavailable block (PT or clinic owner)
export const createAvailabilityBlock = async (req, res) => {
  try {
    const { clinic, date, startTime, endTime, start, end, notes } = req.body;

    // Prefer EAT wall-time fields (consistent with appointments);
    // fall back to ISO start/end.
    let startDate, endDate;
    if (date && startTime && endTime) {
      startDate = createEATDateTime(date, startTime);
      endDate = createEATDateTime(date, endTime);
      if (endDate <= startDate) {
        endDate = new Date(endDate.getTime() + 24 * 60 * 60 * 1000);
      }
    } else {
      startDate = new Date(start);
      endDate = new Date(end);
    }

    if (!startDate || !endDate || isNaN(startDate) || isNaN(endDate)) {
      return res.status(400).json({ error: "Valid start and end are required" });
    }
    if (endDate <= startDate) {
      return res.status(400).json({ error: "End must be after start" });
    }

    // If a clinic is given, verify ownership (or PT works there)
    if (clinic) {
      const clinicDoc = await Clinic.findById(clinic);
      if (!clinicDoc) {
        return res.status(404).json({ error: "Clinic not found" });
      }
      const ownsClinic =
        clinicDoc.ownerUserId?.toString() === req.user._id.toString();
      const worksAtClinic = clinicDoc.physiotherapists?.some(
        (id) => id.toString() === req.user._id.toString(),
      );
      if (
        req.user.role !== "admin" &&
        !ownsClinic &&
        !worksAtClinic &&
        req.user.role !== "physiotherapist"
      ) {
        return res.status(403).json({ error: "Forbidden" });
      }
    }

    const block = new AvailabilityBlock({
      owner: new mongoose.Types.ObjectId(req.user._id),
      clinic: clinic ? new mongoose.Types.ObjectId(clinic) : undefined,
      start: startDate,
      end: endDate,
      date: date || undefined,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      type: "break",
      notes,
    });
    await block.save();

    res.status(201).json({ message: "Break added", block });
  } catch (err) {
    console.error("Create availability block error:", err);
    res.status(500).json({ error: "Failed to create break" });
  }
};

// List blocks visible to the current user within a range
export const getAvailabilityBlocks = async (req, res) => {
  try {
    const { start, end, clinic } = req.query;
    const query = {};

    if (clinic) {
      const clinicDoc = await Clinic.findById(clinic);
      if (!clinicDoc) {
        return res.status(404).json({ error: "Clinic not found" });
      }
      const ownsClinic =
        clinicDoc.ownerUserId?.toString() === req.user._id.toString();
      const worksAtClinic = clinicDoc.physiotherapists?.some(
        (id) => id.toString() === req.user._id.toString(),
      );
      if (req.user.role !== "admin" && !ownsClinic && !worksAtClinic) {
        return res.status(403).json({ error: "Forbidden" });
      }
      query.$or = [{ clinic }, { owner: clinicDoc.ownerUserId }];
    } else {
      query.owner = req.user._id;
    }

    if (start && end) {
      // overlap: block.start < rangeEnd && block.end > rangeStart
      query.start = { $lt: new Date(end) };
      query.end = { $gt: new Date(start) };
    }

    const blocks = await AvailabilityBlock.find(query).sort({ start: 1 });
    res.json({ blocks });
  } catch (err) {
    console.error("Get availability blocks error:", err);
    res.status(500).json({ error: "Failed to fetch breaks" });
  }
};

// Delete a block (owner or admin)
export const deleteAvailabilityBlock = async (req, res) => {
  try {
    const { id } = req.params;
    const block = await AvailabilityBlock.findById(id);
    if (!block) {
      return res.status(404).json({ error: "Break not found" });
    }
    if (
      req.user.role !== "admin" &&
      block.owner.toString() !== req.user._id.toString()
    ) {
      return res.status(403).json({ error: "Forbidden" });
    }
    await block.deleteOne();
    res.json({ message: "Break deleted" });
  } catch (err) {
    console.error("Delete availability block error:", err);
    res.status(500).json({ error: "Failed to delete break" });
  }
};
