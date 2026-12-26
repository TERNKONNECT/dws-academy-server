import express from "express";
import CourseFeedback from "../models/CourseFeedback.js";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import User from "../models/User.js";
import { protect, strictAdminOnly } from "../middleware/auth.js";
import * as notify from "../services/notifications.js";
import { answerProblem } from "../utils/reviewAnswers.js";

/**
 * Feedback a learner gives when they finish a course: a star rating, three guided
 * questions, "ready for the other courses?" and an optional comment. The free
 * Eventpreneur class asks for it before the certificate (see routes/certificates.js).
 */
const router = express.Router();

const READY = { yes: "Yes, I am ready", maybe: "Maybe, I would like to know more", not_yet: "Not right now" };
const clean = (v, max = 2000) => String(v ?? "").trim().slice(0, max);

// GET /api/feedback/mine/:courseId — the caller's feedback for a course, if given.
router.get("/mine/:courseId", protect, async (req, res, next) => {
  try {
    const feedback = await CourseFeedback.findOne({
      where: { userId: req.user.id, courseId: req.params.courseId },
    });
    res.json({ feedback });
  } catch (err) {
    next(err);
  }
});

// POST /api/feedback/:courseId — give feedback for a course you are enrolled in.
router.post("/:courseId", protect, async (req, res, next) => {
  try {
    const { courseId } = req.params;
    const enrolled = await Enrollment.findOne({ where: { userId: req.user.id, courseId } });
    if (!enrolled) return res.status(403).json({ error: "You are not enrolled in this course." });

    const rating = Math.round(Number(req.body?.rating));
    const mostUseful = clean(req.body?.mostUseful);
    const improve = clean(req.body?.improve);
    const recommend = clean(req.body?.recommend);
    const readyForMore = clean(req.body?.readyForMore, 20);
    const comments = clean(req.body?.comments);
    if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ error: "Please choose a star rating." });
    for (const [field, text] of [["mostUseful", mostUseful], ["improve", improve], ["recommend", recommend]]) {
      const problem = answerProblem(text);
      if (problem) return res.status(400).json({ error: problem, field });
    }
    if (!READY[readyForMore]) {
      return res.status(400).json({ error: "Please tell us if you are ready to continue with the other courses." });
    }

    const values = { rating, mostUseful, improve, recommend, readyForMore, comments };
    const existing = await CourseFeedback.findOne({ where: { userId: req.user.id, courseId } });
    const feedback = existing
      ? await existing.update(values)
      : await CourseFeedback.create({ userId: req.user.id, courseId, ...values });

    if (!existing && readyForMore === "yes") {
      // A warm lead: tell the team straight away.
      const [user, course] = await Promise.all([User.findByPk(req.user.id), Course.findByPk(courseId)]);
      await notify.teamNote({
        subject: `${user?.name || "A learner"} is ready for more courses`,
        intro: `They finished ${course?.title || "a course"} and said they are ready to continue with the other courses.`,
        rows: [
          ["Name", user?.name],
          ["Email", user?.email],
          ["Rating", `${rating} out of 5`],
          ["Most useful", mostUseful],
        ],
        action: "Reach out with the Hybrid Programme details.",
        link: { href: "/dashboard/feedback", label: "Open feedback" },
      });
    }
    res.status(existing ? 200 : 201).json({ feedback });
  } catch (err) {
    next(err);
  }
});

// GET /api/feedback/admin — all feedback, newest first, with the learner and course.
router.get("/admin", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const rows = await CourseFeedback.findAll({ order: [["createdAt", "DESC"]], limit: 1000 });
    const users = await User.findAll({
      where: { id: [...new Set(rows.map((r) => r.userId))] },
      attributes: ["id", "name", "email"],
    });
    const courses = await Course.findAll({
      where: { id: [...new Set(rows.map((r) => r.courseId))] },
      attributes: ["id", "title"],
    });
    res.json(
      rows.map((r) => ({
        ...r.toJSON(),
        readyLabel: READY[r.readyForMore] || r.readyForMore,
        user: users.find((u) => u.id === r.userId) || null,
        course: courses.find((c) => c.id === r.courseId) || null,
      })),
    );
  } catch (err) {
    next(err);
  }
});

// PATCH /api/feedback/admin/:id — show or hide a review on the course page
router.patch("/admin/:id", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const row = await CourseFeedback.findByPk(req.params.id);
    if (!row) return res.status(404).json({ error: "Feedback not found" });
    await row.update({ hidden: req.body?.hidden === true });
    res.json({ id: row.id, hidden: row.hidden });
  } catch (err) {
    next(err);
  }
});

export default router;
