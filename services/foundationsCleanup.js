import { Op } from "sequelize";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import Payment from "../models/Payment.js";
import TransferClaim from "../models/TransferClaim.js";
import ProgrammeEnrollment from "../models/ProgrammeEnrollment.js";
import Certificate from "../models/Certificate.js";
import User from "../models/User.js";
import { CouponRedemption } from "../models/Coupon.js";
import { getSetting, setSetting } from "../models/SiteSetting.js";

/**
 * One-off clean-up decided by Esther on 26 December 2026: Foundations of the Event
 * Industry (programme Module 1) is a paid course (₦30,000), but about 50 people got
 * in without paying. Everyone who did not pay for it loses it: their enrolment and
 * progress are deleted and their Foundations certificate is cancelled. No email.
 *
 * Kept: a successful Paystack payment for the course; an approved bank transfer that
 * covered the course; a hybrid programme learner (any status but cancelled, free/test
 * access included); a sponsor code used for it; added one by one by an admin.
 *
 * Runs once, on deploy. A record of who was removed is kept in the
 * "cleanup.foundations.removed" setting.
 */
export const DONE_KEY = "cleanup.foundations.done";

export async function removeUnpaidFoundations({ dryRun = false } = {}) {
  if (!dryRun && (await getSetting(DONE_KEY))) return { skipped: "already done" };
  const course = await Course.findOne({
    where: { programmeModule: 1, title: { [Op.iLike]: "Foundations%" } },
  });
  if (!course) return { skipped: "Foundations course not found" };

  const enrolments = await Enrollment.findAll({
    where: { courseId: course.id },
    include: [{ model: User, attributes: ["id", "name", "email", "role"] }],
  });
  const userIds = enrolments.map((e) => e.userId);

  const [payments, claims, programmes, redemptions] = await Promise.all([
    Payment.findAll({ where: { courseId: course.id, status: "success" }, attributes: ["userId"] }),
    TransferClaim.findAll({ where: { status: "approved", payingFor: "course" } }),
    ProgrammeEnrollment.findAll({
      where: { userId: userIds, status: { [Op.ne]: "cancelled" } },
      attributes: ["userId"],
    }),
    CouponRedemption.findAll({ where: { userId: userIds }, attributes: ["userId"] }),
  ]);
  const paid = new Set(payments.map((p) => p.userId));
  const programme = new Set(programmes.map((p) => p.userId));
  // Anyone who used a sponsor code: their place was paid for by a sponsor.
  const sponsored = new Set(redemptions.map((r) => r.userId));
  const transferEmails = new Set();
  for (const c of claims) {
    const ids = c.courseIds?.length ? c.courseIds : c.courseId ? [c.courseId] : [];
    if (!ids.includes(course.id)) continue;
    const people = Array.isArray(c.people) && c.people.length ? c.people : [{ email: c.email }];
    for (const p of people) if (p?.email) transferEmails.add(String(p.email).trim().toLowerCase());
  }

  const keep = [];
  const remove = [];
  for (const e of enrolments) {
    const email = String(e.User?.email || "").toLowerCase();
    const reason =
      e.User?.role && e.User.role !== "user" ? "staff account"
      : paid.has(e.userId) ? "paid on Paystack"
      : transferEmails.has(email) ? "paid by bank transfer"
      : programme.has(e.userId) || e.programmeEnrollmentId ? "programme learner"
      : sponsored.has(e.userId) ? "sponsor code"
      : e.enrolledBy ? "added by an admin"
      : "";
    (reason ? keep : remove).push({ e, reason });
  }

  const record = remove.map(({ e }) => ({
    userId: e.userId,
    name: e.User?.name,
    email: e.User?.email,
    enrolledAt: e.createdAt,
    isCompleted: e.isCompleted,
  }));
  if (dryRun) return { course: course.title, kept: keep.length, removed: record.length, removedPeople: record, keptReasons: keep.map((k) => k.reason) };

  const removeIds = remove.map(({ e }) => e.userId);
  const certificates = removeIds.length
    ? await Certificate.destroy({ where: { courseId: course.id, userId: removeIds } })
    : 0;
  // Lesson progress and quiz attempts go with the enrolment (cascade).
  const deleted = removeIds.length
    ? await Enrollment.destroy({ where: { courseId: course.id, userId: removeIds } })
    : 0;
  await setSetting("cleanup.foundations.removed", JSON.stringify({ at: new Date().toISOString(), people: record }));
  await setSetting(DONE_KEY, new Date().toISOString());
  return { course: course.title, kept: keep.length, removed: deleted, certificatesCancelled: certificates };
}
