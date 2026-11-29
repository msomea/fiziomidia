import AdminActivityLog from "../models/AdminActivityLog.js";

export const logAdminActivity = (action, getTargetInfo = () => ({})) => {
  return async (req, res, next) => {
    // Store original res.json and res.status
    const originalJson = res.json;
    const originalStatus = res.status;

    let responseData = null;
    let statusCode = 200;

    // Override res.json to capture response data
    res.json = function (data) {
      responseData = data;
      return originalJson.apply(this, arguments);
    };

    // Override res.status to capture status code
    res.status = function (code) {
      statusCode = code;
      return originalStatus.apply(this, arguments);
    };

    // Continue to the actual controller
    res.on("finish", () => {
      if (req.user?.role === "admin" && statusCode >= 200 && statusCode < 300) {
        const targetInfo = getTargetInfo(req, responseData);

        // 🔥 FIRE AND FORGET (non-blocking)
        setImmediate(() => {
          AdminActivityLog.create({
            admin: req.user._id,
            action,
            targetId: targetInfo.targetId,
            targetType: targetInfo.targetType,
            description: targetInfo.description,
            details: {
              ...targetInfo.details,
              method: req.method,
              endpoint: req.originalUrl,
              statusCode,
            },
            ipAddress: req.ip || req.connection.remoteAddress,
            userAgent: req.get("User-Agent"),
          }).catch((err) => console.error("⚠️ Admin Log failed:", err.message));
        });
      }
    });

    next();
  };
};

// Helper functions for different action types
export const getUserTargetInfo = (req, responseData) => ({
  targetId: req.params.id,
  targetType: "User",
  description: `User ${req.params.id} role updated to ${req.body.role}`,
  details: { newRole: req.body.role, user: responseData?.user }
});

export const getLicenseTargetInfo = (req, _responseData) => ({
  targetId: req.params.id,
  targetType: "User",
  description: `License ${req.body.status} for user ${req.params.id}`,
  details: {
    status: req.body.status,
    notes: req.body.notes,
    index: req.body.index,
  },
});

export const getAppointmentTargetInfo = (req, _responseData) => ({
  targetId: req.params.id,
  targetType: "Appointment",
  description: `Appointment ${req.params.id} ${req.method === "DELETE" ? "deleted" : "updated"}`,
  details: { updates: req.body },
});

export const getPromotionTargetInfo = (req, _responseData) => ({
  targetId: req.params.id,
  targetType: "Promotion",
  description: `Promotion ${req.params.id} ${req.method === "DELETE" ? "deleted" : "updated"}`,
  details: { updates: req.body },
});

export const getSponsorshipTargetInfo = (req, _responseData) => ({
  targetId: req.params.id,
  targetType: "ForumSub",
  description: `Sponsorship ${req.body.isSponsored ? "enabled" : "disabled"} for forum sub ${req.params.id}`,
  details: { sponsorshipData: req.body },
});

export const getProductTargetInfo = (req, responseData) => {
  const isCreate = req.method === 'POST';
  const isDelete = req.method === 'DELETE';
  
  return {
    targetId: isCreate ? responseData?.product?._id : req.params.id,
    targetType: "SponsoredProduct",
    description: `Sponsored product ${isCreate ? 'created' : isDelete ? 'deleted' : 'updated'} ${isCreate ? '' : req.params.id}`,
    details: { productData: req.body, product: responseData?.product }
  };
};

export const getTeamMemberTargetInfo = (req, responseData) => {
  const isCreate = req.method === "POST";
  const isDelete = req.method === "DELETE";

  return {
    targetId: isCreate ? responseData?.member?._id : req.params.id,
    targetType: "TeamMember",
    description:
      `Team member ${isCreate ? "created" : isDelete ? "deleted" : "updated"} ${isCreate ? responseData?.member?._id || "" : req.params.id}`.trim(),
    details: { memberData: req.body, member: responseData?.member },
  };
};

export const getPartnerTargetInfo = (req, responseData) => {
  const isCreate = req.method === "POST";
  const isDelete = req.method === "DELETE";

  return {
    targetId: isCreate ? responseData?.partner?._id : req.params.id,
    targetType: "Partner",
    description:
      `Partner ${isCreate ? "created" : isDelete ? "deleted" : "updated"} ${isCreate ? responseData?.partner?._id || "" : req.params.id}`.trim(),
    details: { partnerData: req.body, partner: responseData?.partner },
  };
};

export const getEmailTargetInfo = (req, _responseData) => ({
  targetId: req.params.id,
  targetType: "User",
  description: `Email sent to user ${req.params.id}: ${req.body.title}`,
  details: { emailTitle: req.body.title, emailBody: req.body.body },
});

export const getModRequestTargetInfo = (req, _responseData) => ({
  targetId: req.params.id,
  targetType: "ModRequest",
  description: `Moderator request ${req.params.id} role updated to ${req.body.role}`,
  details: { newRole: req.body.role },
});

export const getClinicPromotionTargetInfo = (req, responseData) => ({
  targetId: req.params.id,
  targetType: "ClinicPromotion",
  description: `Clinic promotion ${req.params.id} ${req.route.path.includes("approve") ? "approved" : req.route.path.includes("reject") ? "rejected" : req.route.path.includes("expire") ? "expired" : req.route.path.includes("priority") ? "priority updated" : "deleted"}`,
  details: { updates: req.body, promotion: responseData?.promotion },
});

export const getForumSubTargetInfo = (req, responseData) => ({
  targetId: req.params.id,
  targetType: "ForumSub",
  description: `Forum sub ${req.params.id} deleted`,
  details: { subTitle: responseData?.sub?.title },
});

export const getRateLimitTargetInfo = (req, responseData) => ({
  targetId: null,
  targetType: "RateLimit",
  description: `Rate limit data cleared for pattern: ${req.body.pattern || "rl:*"}`,
  details: {
    pattern: req.body.pattern,
    clearedCount: responseData?.clearedCount,
  },
});
