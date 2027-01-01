import express from "express";
import WebinarRegistration from "../models/WebinarRegistration.js";
import { getSetting, setSetting } from "../models/SiteSetting.js";
import { protect, adminOnly, strictAdminOnly } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import * as notify from "../services/notifications.js";

const router = express.Router();
const WEBINAR = "talent-or-training";
const FIELDS = ["title", "date", "time", "host", "link", "open"];
const DEFAULTS = { title: "Talent or Training?", date: "", time: "", host: "", link: "", open: "yes" };

const limiter = rateLimit({
  name: "webinar-register",
  windowMs: 60 * 60 * 1000,
  limit: 10,
  message: "Too many attempts. Please try again later.",
});

/**
 * One-off on deploy (Esther, 1 January 2027): the confirmed webinar from the flyer.
 * Fills only the details that are still empty, so anything typed in the admin stays.
 */
export const CONFIRMED_WEBINAR = { date: "Wednesday, 6 January 2027", time: "2:00 PM", host: "Debbie Falade" };
export async function fillConfirmedWebinar() {
  const filled = [];
  for (const [f, value] of Object.entries(CONFIRMED_WEBINAR)) {
    if (!(await getSetting(`webinar.${f}`, ""))) {
      await setSetting(`webinar.${f}`, value);
      filled.push(f);
    }
  }
  return filled;
}

export async function webinarDetails() {
  const out = {};
  for (const f of FIELDS) out[f] = await getSetting(`webinar.${f}`, DEFAULTS[f]);
  return out;
}

const clean = (v, max = 200) => String(v ?? "").trim().slice(0, max);

// GET /api/webinar — what the sign-up page shows (no joining link).
router.get("/", async (_req, res, next) => {
  try {
    const d = await webinarDetails();
    res.json({ title: d.title, date: d.date, time: d.time, host: d.host, open: d.open !== "no" });
  } catch (err) {
    next(err);
  }
});

// POST /api/webinar — { name, email, whatsapp, role }
router.post("/", limiter, async (req, res, next) => {
  try {
    const d = await webinarDetails();
    if (d.open === "no") return res.status(400).json({ error: "Registration for this webinar is closed." });
    const data = {
      name: clean(req.body?.name),
      email: clean(req.body?.email).toLowerCase(),
      whatsapp: clean(req.body?.whatsapp, 40),
      role: clean(req.body?.role),
    };
    if (!data.name || !data.email || !data.whatsapp) {
      return res.status(400).json({ error: "Please enter your name, email address and WhatsApp number." });
    }
    if (!/^\S+@\S+\.\S+$/.test(data.email)) return res.status(400).json({ error: "Please enter a valid email address." });
    const [registration, created] = await WebinarRegistration.findOrCreate({
      where: { webinar: WEBINAR, email: data.email },
      defaults: { ...data, webinar: WEBINAR },
    });
    if (created) await notify.webinarRegistered({ registration, details: d });
    res.status(created ? 201 : 200).json({
      message: created ? "You are registered. Check your email for confirmation." : "You are already registered with this email address.",
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/webinar/admin — details (with link) and the sign-ups.
router.get("/admin", protect, adminOnly, async (_req, res, next) => {
  try {
    const registrations = await WebinarRegistration.findAll({
      where: { webinar: WEBINAR },
      order: [["createdAt", "DESC"]],
    });
    res.json({ details: await webinarDetails(), registrations });
  } catch (err) {
    next(err);
  }
});

// PUT /api/webinar/admin — save the details.
router.put("/admin", protect, strictAdminOnly, async (req, res, next) => {
  try {
    for (const f of FIELDS) {
      if (req.body?.[f] !== undefined) await setSetting(`webinar.${f}`, clean(req.body[f], 500));
    }
    const d = await webinarDetails();
    if (d.link && !/^https:\/\/\S+$/i.test(d.link)) {
      return res.status(400).json({ error: "The joining link must start with https://" });
    }
    res.json({ details: d, message: "Webinar details saved." });
  } catch (err) {
    next(err);
  }
});

// POST /api/webinar/admin/send-update — email everyone registered with the current details.
router.post("/admin/send-update", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const d = await webinarDetails();
    if (!d.date) return res.status(400).json({ error: "Add the webinar date first." });
    const message = clean(req.body?.message, 2000);
    const rows = await WebinarRegistration.findAll({ where: { webinar: WEBINAR } });
    let sent = 0;
    for (const registration of rows) {
      await notify.webinarUpdate({ registration, details: d, message });
      await registration.update({ lastUpdateAt: new Date() });
      sent += 1;
    }
    res.json({ sent, message: `Sent the details to ${sent} ${sent === 1 ? "person" : "people"}.` });
  } catch (err) {
    next(err);
  }
});

export default router;
