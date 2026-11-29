import Partner from "../../models/Partner.js";
import { CacheService, CacheKeys } from "../../utils/redis.js";
import {
  uploadToCloudinary,
  deleteFromCloudinary,
} from "../../services/uploadService.js";
import {
  logAdminActivity,
  getPartnerTargetInfo,
} from "../../middlewares/adminActivityLogger.js";

const invalidatePartnersCache = () => CacheService.del(CacheKeys.PARTNERS());

const parseBoolean = (value, fallback = false) => {
  if (value === undefined) return fallback;
  return value === true || value === "true";
};

const parseSortOrder = (value, fallback = 0) => {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
};

const normalizeWebsite = (value) => {
  const website = String(value || "").trim();
  if (!website) return "";
  return /^https?:\/\//i.test(website) ? website : `https://${website}`;
};

export const listPartners = async (req, res) => {
  try {
    const partners = await Partner.find({})
      .select("_id name title description website image isActive sortOrder createdAt updatedAt")
      .sort({ sortOrder: 1, createdAt: 1 })
      .lean();

    return res.json({ success: true, partners });
  } catch (err) {
    console.error("Failed to list partners:", err);
    return res.status(500).json({
      success: false,
      message: "Failed to list partners",
    });
  }
};

export const createPartner = [
  logAdminActivity("PARTNER_CREATED", getPartnerTargetInfo),
  async (req, res) => {
    let uploadedImage = null;

    try {
      const name = String(req.body.name || "").trim();
      const title = String(req.body.title || "").trim();
      const description = String(req.body.description || "").trim();
      const website = normalizeWebsite(req.body.website);
      const sortOrder = parseSortOrder(req.body.sortOrder, 0);

      if (!name || !title) {
        return res.status(400).json({
          success: false,
          message: "Name and title are required",
        });
      }

      if (sortOrder === null) {
        return res.status(400).json({
          success: false,
          message: "Invalid sort order",
        });
      }

      if (!req.file) {
        return res.status(400).json({
          success: false,
          message: "Partner image is required",
        });
      }

      if (!req.file.mimetype.startsWith("image/")) {
        return res.status(400).json({
          success: false,
          message: "Only image files are allowed",
        });
      }

      uploadedImage = await uploadToCloudinary(req.file);

      const partner = await Partner.create({
        name,
        title,
        description,
        website,
        image: uploadedImage.secure_url,
        imagePublicId: uploadedImage.public_id,
        isActive: parseBoolean(req.body.isActive, true),
        sortOrder,
      });

      await invalidatePartnersCache();

      return res.status(201).json({
        success: true,
        message: "Partner created",
        partner,
      });
    } catch (err) {
      if (uploadedImage?.public_id) {
        await deleteFromCloudinary(uploadedImage.public_id).catch((deleteErr) =>
          console.error("Failed to delete uploaded partner image:", deleteErr),
        );
      }

      console.error("Failed to create partner:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to create partner",
      });
    }
  },
];

export const updatePartner = [
  logAdminActivity("PARTNER_UPDATED", getPartnerTargetInfo),
  async (req, res) => {
    let uploadedImage = null;
    let previousImagePublicId = null;

    try {
      const partner = await Partner.findById(req.params.id);
      if (!partner) {
        return res.status(404).json({
          success: false,
          message: "Partner not found",
        });
      }

      if (req.body.name !== undefined) {
        partner.name = String(req.body.name).trim();
      }

      if (req.body.title !== undefined) {
        partner.title = String(req.body.title).trim();
      }

      if (req.body.description !== undefined) {
        partner.description = String(req.body.description || "").trim();
      }

      if (req.body.website !== undefined) {
        partner.website = normalizeWebsite(req.body.website);
      }

      if (req.body.sortOrder !== undefined) {
        const sortOrder = parseSortOrder(req.body.sortOrder, partner.sortOrder);
        if (sortOrder === null) {
          return res.status(400).json({
            success: false,
            message: "Invalid sort order",
          });
        }
        partner.sortOrder = sortOrder;
      }

      if (req.body.isActive !== undefined) {
        partner.isActive = parseBoolean(req.body.isActive, partner.isActive);
      }

      if (!partner.name || !partner.title) {
        return res.status(400).json({
          success: false,
          message: "Name and title are required",
        });
      }

      if (req.file) {
        if (!req.file.mimetype.startsWith("image/")) {
          return res.status(400).json({
            success: false,
            message: "Only image files are allowed",
          });
        }

        previousImagePublicId = partner.imagePublicId;
        uploadedImage = await uploadToCloudinary(req.file);
        partner.image = uploadedImage.secure_url;
        partner.imagePublicId = uploadedImage.public_id;
      }

      try {
        await partner.save();
      } catch (saveErr) {
        if (uploadedImage?.public_id) {
          await deleteFromCloudinary(uploadedImage.public_id).catch((deleteErr) =>
            console.error("Failed to delete uploaded partner image:", deleteErr),
          );
        }
        throw saveErr;
      }

      if (
        uploadedImage &&
        previousImagePublicId &&
        previousImagePublicId !== partner.imagePublicId
      ) {
        await deleteFromCloudinary(previousImagePublicId).catch((deleteErr) =>
          console.error("Failed to delete previous partner image:", deleteErr),
        );
      }

      await invalidatePartnersCache();

      return res.json({
        success: true,
        message: "Partner updated",
        partner,
      });
    } catch (err) {
      console.error("Failed to update partner:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to update partner",
      });
    }
  },
];

export const deletePartner = [
  logAdminActivity("PARTNER_DELETED", getPartnerTargetInfo),
  async (req, res) => {
    try {
      const partner = await Partner.findByIdAndDelete(req.params.id);
      if (!partner) {
        return res.status(404).json({
          success: false,
          message: "Partner not found",
        });
      }

      if (partner.imagePublicId) {
        await deleteFromCloudinary(partner.imagePublicId).catch((deleteErr) =>
          console.error("Failed to delete partner image:", deleteErr),
        );
      }

      await invalidatePartnersCache();

      return res.json({
        success: true,
        message: "Partner deleted",
      });
    } catch (err) {
      console.error("Failed to delete partner:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to delete partner",
      });
    }
  },
];
