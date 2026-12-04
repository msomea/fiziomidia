import mongoose from "mongoose";
import "express-async-errors";
import express from "express";
import cors from "cors";
import morgan from "morgan";
import path from "path";
import cron from "node-cron";
import { fileURLToPath } from "url";
import helmet from "helmet";
import { ENV } from "./config/env.js";
import { allowedOrigins } from "./constants/allowedOrigins.js";
import { limiters } from "./utils/rateLimiter.js";
import ForumSub from "./models/ForumSub.js";
import { expireSponsoredProductsJob } from "./cron/expiredSponsoredProducts.js";
import { expireClinicPromotionsJob } from "./cron/expiredClinicPromotions.js";
import { expirePTPromotionsJob } from "./cron/expiredPTPromotions.js";
import { CRON_TIMEZONE } from "./utils/cronTimezone.js";
import { registerForumScheduler } from "./ai/agents/forumScheduler.js";
import { registerAdminScheduler } from "./ai/agents/adminMonitorScheduler.js";
import { errorHandler } from "./middlewares/errorHandler.js";

// Routes
import contactRoutes from "./routes/contact.js";
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/users.js";
import ptRoutes from "./routes/pts.js";
import appointmentRoutes from "./routes/appointments.js";
import forumRoutes from "./routes/forum.js";
import promotionRoutes from "./routes/promotions.js";
import messageRoutes from "./routes/message.js";
import conversationRoute from "./routes/conversation.js";
import adminRoutes from "./routes/admin.js";
import locationRoutes from "./routes/location.js";
import sponsoredProduct from "./routes/sponsoredProduct.js";
import clinicRoutes from "./routes/clinics.js";
import reviewRoutes from "./routes/reviews.js";
import notificationRoutes from "./routes/notifications.js";
import clinicAppointmentRoutes from "./routes/clinicAppointments.js";
import availabilityBlockRoutes from "./routes/availabilityBlocks.js";
import homePageRoutes from "./routes/homePage.js";
import educationRoutes from "./routes/education.js";
import teamMemberRoutes from "./routes/teamMembers.js";
import partnerRoutes from "./routes/partners.js";
import aiRoutes from "./routes/aiRoutes.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

/* ---------------------------------- */
/* Global Middleware                     */
/* ---------------------------------- */
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true); // Postman, curl
      if (allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
  }),
);
app.use(helmet());
app.set("trust proxy", "loopback, linklocal, uniquelocal");
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan(ENV.debug ? "dev" : "combined"));

/* ---------------------------------- */
/* Static Uploads                      */
/* ---------------------------------- */
const uploadsDir = path.join(__dirname, "..", "uploads");

app.use(
  "/uploads",
  express.static(uploadsDir, {
    maxAge: "7d",
    immutable: true,
    setHeaders(res) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    },
  }),
);

/* ---------------------------------- */
/* Cron Jobs                           */
/* ---------------------------------- */
cron.schedule(
  "0 0 * * *",
  async () => {
    console.log("🕓 Running daily sponsorship cleanup...");
    await ForumSub.cleanExpiredSponsorships();
  },
  { timezone: CRON_TIMEZONE },
);

expireSponsoredProductsJob();
expireClinicPromotionsJob();
// AI schedulers query MongoDB at registration — defer until the
// connection is open (connectDB runs after this module loads).
const registerAISchedulers = () => {
  registerForumScheduler().catch((err) =>
    console.error("AI forum scheduler registration failed:", err),
  );
  registerAdminScheduler().catch((err) =>
    console.error("AI admin scheduler registration failed:", err),
  );
};
if (mongoose.connection.readyState === 1) registerAISchedulers();
else mongoose.connection.once("open", registerAISchedulers);
expirePTPromotionsJob();

/* ---------------------------------- */
/* Socket.IO Attachment                */
/* ---------------------------------- */
app.use((req, res, next) => {
  const io = req.app.get("io");
  if (io) req.io = io;
  next();
});

/* ---------------------------------- */
/* Serve logo file                     */
/* ---------------------------------- */
app.get("/api/logo", (req, res) => {
  res.setHeader("Cache-Control", "public, max-age=86400"); // 24h
  res.sendFile(path.join(process.cwd(), "public", "fiziomidia_logo_trans.png"));
});

/* ---------------------------------- */
/* API Routes                          */
/* ---------------------------------- */
app.use("/api", limiters.general);
app.use("/api/contact", contactRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/pts", ptRoutes);
app.use("/api/appointments", appointmentRoutes);
app.use("/api/forum", forumRoutes);
app.use("/api/promotions", promotionRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/conversations", conversationRoute);
app.use("/api/locations", locationRoutes);
app.use("/api/sponsored-products", sponsoredProduct);
app.use("/api/clinics", clinicRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/clinic-appointments", clinicAppointmentRoutes);
app.use("/api/availability-blocks", availabilityBlockRoutes);
app.use("/api/education", educationRoutes);
app.use("/api/home-page", homePageRoutes);
app.use("/api/partners", partnerRoutes);
app.use("/api/team-members", teamMemberRoutes);
app.use("/api/ai", aiRoutes);

/* ---------------------------------- */
/* Health Check                        */
/* ---------------------------------- */
app.get("/api/health", (req, res) => {
  res.json({ ok: true, env: ENV.env });
});

/* ---------------------------------- */
/* Error Handler                       */
/* ---------------------------------- */
app.use(errorHandler);

export default app;
