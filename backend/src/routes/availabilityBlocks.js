import express from "express";
import { authenticate } from "../middlewares/auth.js";
import {
  createAvailabilityBlock,
  getAvailabilityBlocks,
  deleteAvailabilityBlock,
} from "../controllers/availabilityBlockController.js";

const router = express.Router();

// api/availability-blocks
router.post("/", authenticate, createAvailabilityBlock);
router.get("/", authenticate, getAvailabilityBlocks);
router.delete("/:id", authenticate, deleteAvailabilityBlock);

export default router;
