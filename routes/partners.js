import express from "express";
import PartnerEnquiry from "../models/PartnerEnquiry.js";
import { protect, adminOnly, strictAdminOnly } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import * as notify from "../services/notifications.js";

const router = express.Router();

const enquiryLimiter = rateLimit({
  name: "partner-enquiry",
  windowMs: 60 * 60 * 1000,
  limit: 10,
  message: "Too many enquiries. Please try again later.",
});

export const ORG_TYPES = [
  "Government or agency",
  "NGO or development partner",
  "Company or foundation",
  "University or school",
  "Individual sponsor",
];
export const LEARNER_RANGES = ["1 to 19", "20 to 99", "100 to 499", "500 or more"];

const clean = (v, max = 300) => String(v ?? "").trim().slice(0, max);

// POST /api/partners — enquiry from the "Partner with us" page.
router.post("/", enquiryLimiter, async (req, res, next) => {
  try {
    const b = req.body || {};
    const data = {
      organisation: clean(b.organisation),
      orgType: clean(b.orgType),
      contactName: clean(b.contactName),
      email: clean(b.email).toLowerCase(),
      phone: clean(b.phone, 40),
      learners: clean(b.learners),
      goals: clean(b.goals, 4000),
    };
    const missing = Object.entries(data).filter(([, v]) => !v).map(([k]) => k);
    if (missing.length) return res.status(400).json({ error: "Please fill in every field.", missing });
    if (!/^\S+@\S+\.\S+$/.test(data.email)) return res.status(400).json({ error: "Please enter a valid email address." });
    if (!ORG_TYPES.includes(data.orgType)) return res.status(400).json({ error: "Choose the type of organisation." });
    if (!LEARNER_RANGES.includes(data.learners)) return res.status(400).json({ error: "Choose the number of learners." });

    const enquiry = await PartnerEnquiry.create(data);
    await notify.teamNote({
      subject: `Partnership enquiry: ${data.organisation}`,
      intro: `${data.contactName} from ${data.organisation} has sent a partnership enquiry.`,
      rows: [
        ["Organisation", data.organisation],
        ["Type", data.orgType],
        ["Contact", data.contactName],
        ["Email", data.email],
        ["Phone", data.phone],
        ["Learners", data.learners],
        ["Goals", data.goals],
      ],
      link: { href: "/dashboard/partners", label: "Open partner enquiries" },
    });
    await notify.partnerEnquiryReceived({ enquiry });
    res.status(201).json({ message: "Thank you. We have received your enquiry and will reach out within five working days." });
  } catch (err) {
    next(err);
  }
});

// GET /api/partners/admin
router.get("/admin", protect, adminOnly, async (_req, res, next) => {
  try {
    const rows = await PartnerEnquiry.findAll({ order: [["createdAt", "DESC"]] });
    res.json({ enquiries: rows });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/partners/admin/:id — { status, notes }
router.patch("/admin/:id", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const row = await PartnerEnquiry.findByPk(req.params.id);
    if (!row) return res.status(404).json({ error: "Not found" });
    const updates = {};
    if (["new", "contacted", "closed"].includes(req.body?.status)) updates.status = req.body.status;
    if (typeof req.body?.notes === "string") updates.notes = req.body.notes.slice(0, 4000);
    await row.update(updates);
    res.json({ enquiry: row });
  } catch (err) {
    next(err);
  }
});

export default router;
