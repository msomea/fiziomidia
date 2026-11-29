import Partner from "../models/Partner.js";
import { CacheService, CacheKeys, CacheTTL } from "../utils/redis.js";

export const getPartners = async (req, res) => {
  try {
    const cacheKey = CacheKeys.PARTNERS();
    const cached = await CacheService.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const partners = await Partner.find({ isActive: true })
      .select("_id name title description website image sortOrder")
      .sort({ sortOrder: 1, createdAt: 1 })
      .lean();

    const response = {
      success: true,
      partners,
    };

    await CacheService.set(cacheKey, response, CacheTTL.SHORT);
    return res.json(response);
  } catch (err) {
    console.error("Failed to fetch partners:", err);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch partners",
    });
  }
};
