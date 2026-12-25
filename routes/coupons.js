import express from "express";
import crypto from "crypto";
import { Op } from "sequelize";
import Coupon, { CouponRedemption } from "../models/Coupon.js";
import Programme from "../models/Programme.js";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import User from "../models/User.js";
import { protect, adminOnly, strictAdminOnly } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { enrolComplimentary } from "../services/programmes.js";
import * as notify from "../services/notifications.js";

/**
 * Sponsor codes. A partner pays the team; the team makes a code here with a number
 * of seats; the sponsored people enter the code on the Join page or a course page
 * and are enrolled for free. Nothing is counted as Paystack revenue.
 */
const router = express.Router();

const limiter = rateLimit({
  name: "coupon",
  windowMs: 15 * 60 * 1000,
  limit: 20,
  message: "Too many attempts. Please wait a few minutes and try again.",
});

const normal = (code) => String(code ?? "").trim().toUpperCase().replace(/\s+/g, "");

/** Courses a Starter code can choose from: published, paid courses (not the free class). */
async function starterCourses() {
  const courses = await Course.findAll({
    where: { status: "published", pricingType: "paid" },
    attributes: ["id", "title", "programmeModule"],
    order: [["programmeModule", "ASC"], ["title", "ASC"]],
  });
  return courses.filter((c) => !/free class/i.test(c.title));
}

async function describe(coupon) {
  if (coupon.appliesTo === "starter") {
    return { label: `${coupon.courseChoices} online courses of your choice` };
  }
  if (coupon.appliesTo === "programme") {
    const programme = await Programme.findOne({ where: { slug: coupon.programmeSlug } });
    return { programme, label: programme?.name || "the programme" };
  }
  const course = coupon.courseId ? await Course.findByPk(coupon.courseId) : null;
  return { course, label: course?.title || "a course" };
}

function problem(coupon) {
  if (!coupon || !coupon.active) return "This code is not valid.";
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < Date.now()) return "This code has expired.";
  if (coupon.used >= coupon.seats) return "All the places on this code have been taken.";
  return "";
}

// POST /api/coupons/check — { code } → what it gives, before signing in.
router.post("/check", limiter, async (req, res, next) => {
  try {
    const coupon = await Coupon.findOne({ where: { code: normal(req.body?.code) } });
    const why = problem(coupon);
    if (why) return res.status(400).json({ valid: false, error: why });
    const { label, programme, course } = await describe(coupon);
    res.json({
      valid: true,
      gives: label,
      sponsor: coupon.sponsor,
      appliesTo: coupon.appliesTo,
      programmeSlug: programme?.slug || null,
      courseId: course?.id || null,
      courseChoices: coupon.appliesTo === "starter" ? coupon.courseChoices : 0,
      courses: coupon.appliesTo === "starter" ? (await starterCourses()).map((c) => ({ id: c.id, title: c.title })) : [],
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/coupons/redeem — { code, phone } for a signed-in learner.
router.post("/redeem", protect, limiter, async (req, res, next) => {
  try {
    const coupon = await Coupon.findOne({ where: { code: normal(req.body?.code) } });
    const why = problem(coupon);
    if (why) return res.status(400).json({ error: why });
    if (await CouponRedemption.findOne({ where: { couponId: coupon.id, userId: req.user.id } })) {
      return res.status(409).json({ error: "You have already used this code." });
    }
    const user = await User.findByPk(req.user.id);
    const { label, programme, course } = await describe(coupon);

    if (coupon.appliesTo === "programme") {
      if (!programme) return res.status(400).json({ error: "This code is not valid." });
      await enrolComplimentary({
        user,
        name: user.name,
        email: user.email,
        phone: String(req.body?.phone || "").slice(0, 40),
        programme,
        note: `Sponsor code ${coupon.code}${coupon.sponsor ? ` (${coupon.sponsor})` : ""}`,
        adminId: null,
        sendWelcome: false,
        source: "sponsored",
      });
    } else if (coupon.appliesTo === "starter") {
      const picked = [...new Set((Array.isArray(req.body?.courseIds) ? req.body.courseIds : []).map(String))];
      const allowed = new Set((await starterCourses()).map((c) => c.id));
      if (picked.length !== coupon.courseChoices || picked.some((id) => !allowed.has(id))) {
        return res.status(400).json({ error: `Please choose ${coupon.courseChoices} courses.` });
      }
      for (const courseId of picked) {
        await Enrollment.findOrCreate({ where: { userId: user.id, courseId }, defaults: { userId: user.id, courseId } });
      }
    } else {
      if (!course) return res.status(400).json({ error: "This code is not valid." });
      const [, created] = await Enrollment.findOrCreate({
        where: { userId: user.id, courseId: course.id },
        defaults: { userId: user.id, courseId: course.id },
      });
      if (!created) return res.status(409).json({ error: "You are already enrolled on this course." });
    }

    // Take a seat only after the enrolment worked; the check-and-add is one statement.
    const [taken] = await Coupon.update(
      { used: coupon.used + 1 },
      { where: { id: coupon.id, used: { [Op.lt]: coupon.seats } } },
    );
    if (!taken) return res.status(400).json({ error: "All the places on this code have been taken." });
    await CouponRedemption.create({ couponId: coupon.id, userId: user.id });

    await notify.sponsoredWelcome({ user, what: label, sponsor: coupon.sponsor, accountCreated: false });
    await notify.teamNote({
      subject: `Sponsor code used: ${coupon.code}`,
      intro: `${user.name} has joined ${label} with a sponsor code.`,
      rows: [
        ["Name", user.name],
        ["Email", user.email],
        ["Code", coupon.code],
        ["Sponsor", coupon.sponsor || "Not given"],
        ["Seats used", `${coupon.used + 1} of ${coupon.seats}`],
      ],
      link: { href: "/dashboard/coupons", label: "Open sponsor codes" },
    });
    res.json({
      message: `You are in! Your sponsored place on ${label} is confirmed.`,
      redirect: coupon.appliesTo === "programme" ? "/my-programme" : "/my-learning",
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

// ── Admin ─────────────────────────────────────────────────────────────────────

router.get("/admin", protect, adminOnly, async (_req, res, next) => {
  try {
    const coupons = await Coupon.findAll({
      order: [["createdAt", "DESC"]],
      include: [{ model: CouponRedemption, include: [{ model: User, attributes: ["name", "email"] }] }],
    });
    const programmes = await Programme.findAll({ order: [["price", "ASC"]], attributes: ["slug", "name"] });
    const courses = await Course.findAll({ where: { status: "published" }, attributes: ["id", "title"], order: [["title", "ASC"]] });
    res.json({
      coupons: coupons.map((c) => ({
        id: c.id,
        code: c.code,
        sponsor: c.sponsor,
        appliesTo: c.appliesTo,
        programmeSlug: c.programmeSlug,
        courseId: c.courseId,
        seats: c.seats,
        used: c.used,
        expiresAt: c.expiresAt,
        active: c.active,
        note: c.note,
        createdAt: c.createdAt,
        people: (c.CouponRedemptions || []).map((r) => ({ name: r.User?.name, email: r.User?.email, at: r.createdAt })),
      })),
      programmes,
      courses,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/admin", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const b = req.body || {};
    let code = normal(b.code);
    if (!code) code = `SOEA-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    if (!/^[A-Z0-9-]{4,30}$/.test(code)) {
      return res.status(400).json({ error: "Codes use 4 to 30 letters, numbers or dashes." });
    }
    if (await Coupon.findOne({ where: { code } })) return res.status(409).json({ error: "That code is already in use." });
    const appliesTo = ["course", "starter"].includes(b.appliesTo) ? b.appliesTo : "programme";
    if (appliesTo === "programme" && !(await Programme.findOne({ where: { slug: b.programmeSlug || "" } }))) {
      return res.status(400).json({ error: "Choose the programme this code opens." });
    }
    if (appliesTo === "course" && !(b.courseId && (await Course.findByPk(b.courseId)))) {
      return res.status(400).json({ error: "Choose the course this code opens." });
    }
    const seats = Math.max(1, Math.min(10000, Number(b.seats) || 1));
    const coupon = await Coupon.create({
      code,
      sponsor: String(b.sponsor || "").trim().slice(0, 200),
      appliesTo,
      programmeSlug: appliesTo === "programme" ? b.programmeSlug : null,
      courseChoices: 3,
      courseId: appliesTo === "course" ? b.courseId : null,
      seats,
      expiresAt: b.expiresAt ? new Date(b.expiresAt) : null,
      note: String(b.note || "").slice(0, 2000),
    });
    res.status(201).json({ coupon, message: `Code ${coupon.code} is ready, with ${seats} ${seats === 1 ? "place" : "places"}.` });
  } catch (err) {
    next(err);
  }
});

router.patch("/admin/:id", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const coupon = await Coupon.findByPk(req.params.id);
    if (!coupon) return res.status(404).json({ error: "Not found" });
    const updates = {};
    if (typeof req.body?.active === "boolean") updates.active = req.body.active;
    if (req.body?.seats !== undefined) updates.seats = Math.max(coupon.used, Math.min(10000, Number(req.body.seats) || coupon.seats));
    if (req.body?.expiresAt !== undefined) updates.expiresAt = req.body.expiresAt ? new Date(req.body.expiresAt) : null;
    await coupon.update(updates);
    res.json({ coupon });
  } catch (err) {
    next(err);
  }
});

export default router;
