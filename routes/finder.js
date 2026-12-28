import express from "express";
import Subscriber from "../models/Subscriber.js";
import { rateLimit } from "../middleware/rateLimit.js";
import * as notify from "../services/notifications.js";

/**
 * "Which course is right for me?" (Esther, 28 December 2026). The website works out
 * the answer from 5 questions; this saves the email for marketing and emails the
 * result. Every result is one of the two hybrid programmes.
 */
const router = express.Router();

const limiter = rateLimit({
  name: "course-finder",
  windowMs: 60 * 60 * 1000,
  limit: 10,
  message: "Too many attempts. Please try again later.",
});

export const FINDER_RESULTS = ["professional-year", "hybrid-3-month"];
const clean = (v, max = 120) => String(v ?? "").trim().slice(0, max);

// POST /api/finder — { name, email, result, modules: [numbers] }
router.post("/", limiter, async (req, res, next) => {
  try {
    const name = clean(req.body?.name);
    const email = clean(req.body?.email, 200).toLowerCase();
    const result = clean(req.body?.result, 40);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Please enter a valid email address." });
    }
    if (!FINDER_RESULTS.includes(result)) return res.status(400).json({ error: "Please answer the questions first." });
    const modules = (Array.isArray(req.body?.modules) ? req.body.modules : [])
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 11)
      .slice(0, 3);

    const [subscriber, created] = await Subscriber.findOrCreate({
      where: { email },
      defaults: { email, name, source: "finder" },
    });
    if (!created && name && !subscriber.name) await subscriber.update({ name });
    await notify.finderResult({ name, email, result, modules });
    res.status(created ? 201 : 200).json({ message: "We have emailed you your result." });
  } catch (err) {
    next(err);
  }
});

export default router;
