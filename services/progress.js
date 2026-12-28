import crypto from "crypto";
import { Op } from "sequelize";
import Course from "../models/Course.js";
import Module from "../models/Module.js";
import Lesson from "../models/Lesson.js";
import Enrollment from "../models/Enrollment.js";
import LessonProgress from "../models/LessonProgress.js";
import User from "../models/User.js";
import ProgrammeCertificate from "../models/ProgrammeCertificate.js";
import CourseFeedback from "../models/CourseFeedback.js";
import { MODULE_COUNT } from "./programmes.js";

/** Programme learners at or past this share of their lessons are "nearly done". */
export const NEARLY_DONE_PCT = 80;

/**
 * How far each learner is through the programme's online classes: lessons finished
 * out of the lessons in the published programme courses, courses finished, and the
 * last time they finished a lesson. Courses still "coming soon" are not counted
 * until they are published.
 */
export async function programmeProgress(userIds) {
  const out = new Map();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return out;

  const courses = await Course.findAll({
    where: { status: "published", programmeModule: { [Op.between]: [1, MODULE_COUNT] }, pricingType: { [Op.ne]: "free" } },
    attributes: ["id"],
  });
  const courseIds = courses.map((c) => c.id);
  const lessons = courseIds.length
    ? await Lesson.findAll({
        attributes: ["id"],
        include: [{ model: Module, attributes: [], where: { courseId: { [Op.in]: courseIds } } }],
      })
    : [];
  const lessonIds = new Set(lessons.map((l) => l.id));
  const totalLessons = lessonIds.size;

  const enrollments = courseIds.length
    ? await Enrollment.findAll({
        where: { userId: { [Op.in]: ids }, courseId: { [Op.in]: courseIds } },
        attributes: ["id", "userId", "isCompleted", "completedAt"],
      })
    : [];
  const byEnrollment = new Map(enrollments.map((e) => [e.id, e.userId]));
  const progress = enrollments.length
    ? await LessonProgress.findAll({
        where: { enrollmentId: { [Op.in]: [...byEnrollment.keys()] } },
        attributes: ["enrollmentId", "lessonId", "completedAt"],
      })
    : [];

  for (const id of ids) {
    out.set(id, {
      lessonsDone: 0,
      lessonsTotal: totalLessons,
      coursesDone: 0,
      coursesTotal: courseIds.length,
      percent: 0,
      lastActiveAt: null,
      stage: "not_started",
    });
  }
  for (const e of enrollments) {
    if (e.isCompleted) out.get(e.userId).coursesDone += 1;
  }
  for (const lp of progress) {
    if (!lessonIds.has(lp.lessonId)) continue;
    const row = out.get(byEnrollment.get(lp.enrollmentId));
    row.lessonsDone += 1;
    if (!row.lastActiveAt || lp.completedAt > row.lastActiveAt) row.lastActiveAt = lp.completedAt;
  }
  for (const row of out.values()) {
    row.percent = row.lessonsTotal ? Math.min(100, Math.round((row.lessonsDone / row.lessonsTotal) * 100)) : 0;
    const finished = row.coursesTotal > 0 && row.coursesDone >= row.coursesTotal;
    row.stage = finished || row.percent >= 100
      ? "finished"
      : row.percent >= NEARLY_DONE_PCT
        ? "nearly_done"
        : row.lessonsDone > 0
          ? "learning"
          : "not_started";
  }
  return out;
}

/** Which of the programme's modules this learner has finished (one finished course per module). */
export async function finishedModules(userId) {
  const done = await Enrollment.findAll({
    where: { userId, isCompleted: true },
    include: [{ model: Course, attributes: ["programmeModule"], where: { programmeModule: { [Op.between]: [1, MODULE_COUNT] }, pricingType: { [Op.ne]: "free" } } }],
  });
  return [...new Set(done.map((e) => e.Course.programmeModule))].sort((a, b) => a - b);
}

/** The whole-programme certificate: issued once every module, 1 to 11, is finished. */
export async function programmeCertificateStatus(userId, pe, programme) {
  const modules = await finishedModules(userId);
  const existing = await ProgrammeCertificate.findOne({ where: { userId, programmeId: programme.id } });
  // The review on every course is compulsory (Esther, 25 December 2026), so finished courses without one hold it back too.
  const done = await Enrollment.findAll({
    where: { userId, isCompleted: true },
    attributes: ["courseId"],
    include: [{ model: Course, attributes: ["title", "programmeModule"], where: { programmeModule: { [Op.between]: [1, MODULE_COUNT] }, pricingType: { [Op.ne]: "free" } } }],
  });
  const reviewed = new Set(
    (await CourseFeedback.findAll({ where: { userId, courseId: done.map((e) => e.courseId) }, attributes: ["courseId"] })).map((f) => f.courseId),
  );
  const reviewsMissing = done.filter((e) => !reviewed.has(e.courseId)).map((e) => ({ courseId: e.courseId, title: e.Course.title }));
  return {
    eligible: modules.length >= MODULE_COUNT && reviewsMissing.length === 0,
    modulesDone: modules.length,
    modulesTotal: MODULE_COUNT,
    reviewsMissing,
    certificate: existing ? publicProgrammeCertificate(existing) : null,
  };
}

export async function issueProgrammeCertificate(userId, programme) {
  const existing = await ProgrammeCertificate.findOne({ where: { userId, programmeId: programme.id } });
  if (existing) return existing;
  const user = await User.findByPk(userId);
  let certificateId;
  do {
    certificateId = `SOEA-P${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  } while (await ProgrammeCertificate.findOne({ where: { certificateId } }));
  return ProgrammeCertificate.create({
    certificateId,
    userId,
    programmeId: programme.id,
    studentName: user.name,
    programmeName: programme.name,
    issuedAt: new Date(),
  });
}

export function publicProgrammeCertificate(c) {
  return {
    certificateId: c.certificateId,
    studentName: c.studentName,
    programmeName: c.programmeName,
    issuedAt: c.issuedAt,
  };
}
