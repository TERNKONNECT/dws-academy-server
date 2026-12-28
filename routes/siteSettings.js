import express from "express";
import { getSetting, setSetting } from "../models/SiteSetting.js";
import { protect, adminOnly, strictAdminOnly } from "../middleware/auth.js";

/**
 * Website settings the team changes in the admin (Esther, 28 December 2026):
 * the Google Analytics and Meta pixel IDs. Empty means that tool stays off.
 */
const router = express.Router();

const RULES = {
  gaMeasurementId: { key: "analytics.ga", test: /^G-[A-Z0-9]{4,16}$/, label: "Google Analytics ID (it starts with G-)" },
  metaPixelId: { key: "analytics.metaPixel", test: /^\d{8,20}$/, label: "Meta pixel ID (numbers only)" },
};

export async function analyticsIds() {
  return {
    gaMeasurementId: await getSetting(RULES.gaMeasurementId.key),
    metaPixelId: await getSetting(RULES.metaPixelId.key),
  };
}

// GET /api/settings/public — what every page needs to switch the counters on.
router.get("/public", async (_req, res, next) => {
  try {
    res.set("Cache-Control", "public, max-age=300");
    res.json(await analyticsIds());
  } catch (err) {
    next(err);
  }
});

// GET /api/settings/admin
router.get("/admin", protect, adminOnly, async (_req, res, next) => {
  try {
    res.json(await analyticsIds());
  } catch (err) {
    next(err);
  }
});

// PUT /api/settings/admin — { gaMeasurementId, metaPixelId }; an empty value turns that tool off.
router.put("/admin", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const updates = {};
    for (const [field, rule] of Object.entries(RULES)) {
      if (req.body?.[field] === undefined) continue;
      const value = String(req.body[field] ?? "").trim().replace(/\s+/g, "").toUpperCase();
      if (value && !rule.test.test(value)) {
        return res.status(400).json({ error: `That does not look like a ${rule.label}.` });
      }
      updates[field] = value;
    }
    for (const [field, value] of Object.entries(updates)) await setSetting(RULES[field].key, value);
    res.json({ message: "Saved", ...(await analyticsIds()) });
  } catch (err) {
    next(err);
  }
});

export default router;
