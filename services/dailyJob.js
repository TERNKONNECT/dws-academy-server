import { Op } from "sequelize";
import User from "../models/User.js";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import Programme from "../models/Programme.js";
import ProgrammeEnrollment from "../models/ProgrammeEnrollment.js";
import EmailLog from "../models/EmailLog.js";
import Payment from "../models/Payment.js";
import * as notify from "./notifications.js";
import { programmeProgress } from "./progress.js";
import { getSetting } from "../models/SiteSetting.js";
import CourseFeedback from "../models/CourseFeedback.js";
import { countLessonsByCourse, countProgressByEnrollment } from "./completion.js";
import {
  isOverdueForPause,
  pauseEnrolment,
  programmeSummary,
} from "./programmes.js";

/**
 * Runs once a day (see serverless.yml): payment reminders, overdue notices,
 * pausing access for missed payments, and "we miss you" nudges. Every email is
 * recorded in EmailLog first, so running the job twice in a day sends nothing twice.
 */

const DAY = 86400000;
const DUE_SOON_DAYS = 3;
const NUDGE_DAYS = [3, 7];
// Do not nudge people who have been away longer than this: they get no more emails.
const NUDGE_MAX_DAYS = 30;

async function once({ key, kind, user }, send) {
  const [, created] = await EmailLog.findOrCreate({
    where: { key },
    defaults: { key, kind, userId: user?.id || null, to: user?.email || "" },
  });
  if (!created) return false;
  await send();
  return true;
}

export async function runDailyJob(now = new Date()) {
  const counts = { dueSoon: 0, overdue: 0, paused: 0, nudges: 0, signups: 0, checkouts: 0, nearlyDone: 0, finished: 0 };
  const programmes = new Map(
    (await Programme.findAll()).map((p) => [p.id, p]),
  );

  const owing = await ProgrammeEnrollment.findAll({
    where: { status: "active", nextDueAt: { [Op.ne]: null } },
    include: [{ model: User }],
  });

  for (const pe of owing) {
    const programme = programmes.get(pe.programmeId);
    const user = pe.User;
    if (!programme || !user) continue;
    const due = new Date(pe.nextDueAt).getTime();
    const instalment = pe.instalmentsPaid + 1;

    if (isOverdueForPause(pe, now)) {
      await pauseEnrolment(pe, programme);
      const summary = await programmeSummary(pe, programme);
      await once({ key: `paused:${pe.id}:${instalment}`, kind: "paused", user }, async () => {
        await notify.programmePaused({ user, programme, summary });
        await notify.teamNote({
          subject: `Access paused: ${user.name}`,
          intro: `${user.name} has not paid instalment ${instalment} of the ${programme.name}, so their lessons are paused.`,
          rows: [
            ["Name", user.name],
            ["Email", user.email],
            ["Phone", pe.phone],
            ["Was due", new Date(pe.nextDueAt).toDateString()],
            ["Paid so far", `₦${Number(pe.amountPaid).toLocaleString("en-NG")}`],
          ],
          action: "Give them a call or WhatsApp. Their access comes back by itself when they pay.",
        });
      });
      counts.paused += 1;
      continue;
    }

    if (now.getTime() >= due + DAY) {
      const sent = await once(
        { key: `overdue:${pe.id}:${instalment}`, kind: "overdue", user },
        async () => {
          const summary = await programmeSummary(pe, programme);
          await notify.programmeOverdue({ user, programme, summary });
        },
      );
      if (sent) counts.overdue += 1;
      continue;
    }

    if (due - now.getTime() <= DUE_SOON_DAYS * DAY) {
      const sent = await once(
        { key: `due-soon:${pe.id}:${instalment}`, kind: "due_soon", user },
        async () => {
          const summary = await programmeSummary(pe, programme);
          await notify.programmeDueSoon({ user, programme, pe, summary });
        },
      );
      if (sent) counts.dueSoon += 1;
    }
  }

  const progressCounts = await nearlyDoneEmails(programmes);
  counts.nearlyDone = progressCounts.nearlyDone;
  counts.finished = progressCounts.finished;
  counts.nudges = await sendNudges(now);
  counts.signups = await sendSignupNudges(now);
  counts.checkouts = await sendCheckoutNudges(now);
  console.log(JSON.stringify({ scope: "daily_job", event: "done", ...counts }));
  return counts;
}

async function sendNudges(now) {
  // Learners with something unfinished that they can still open.
  const open = await Enrollment.findAll({
    where: { isCompleted: false, accessPaused: false },
    include: [
      {
        model: User,
        where: { role: "user", isBlocked: false, deactivatedAt: null },
        attributes: ["id", "name", "email", "lastActiveAt", "createdAt"],
      },
      { model: Course, attributes: ["id", "title"] },
    ],
    order: [["updatedAt", "DESC"]],
  });

  const byUser = new Map();
  for (const e of open) {
    if (!byUser.has(e.userId)) byUser.set(e.userId, { user: e.User, latest: e, joined: e.createdAt });
    const entry = byUser.get(e.userId);
    if (e.createdAt > entry.joined) entry.joined = e.createdAt;
  }

  let sent = 0;
  for (const { user, latest, joined } of byUser.values()) {
    const lastSeen = user.lastActiveAt || joined;
    if (!lastSeen) continue;
    const days = Math.floor((now.getTime() - new Date(lastSeen).getTime()) / DAY);
    if (days > NUDGE_MAX_DAYS) continue;
    const step = [...NUDGE_DAYS].reverse().find((d) => days >= d);
    if (!step) continue;
    const seenOn = new Date(lastSeen).toISOString().slice(0, 10);
    const didSend = await once(
      { key: `nudge-${step}:${user.id}:${seenOn}`, kind: `nudge_${step}`, user },
      () => notify.inactivityNudge({ user, days, course: latest.Course }),
    );
    if (didSend) sent += 1;
  }
  return sent;
}

/**
 * People who made an account but never enrolled in anything: a nudge after a day,
 * and one more after four days. Accounts older than two weeks are left alone.
 */
async function sendSignupNudges(now) {
  const since = new Date(now.getTime() - 14 * DAY);
  const users = await User.findAll({
    where: {
      role: "user",
      isBlocked: false,
      deactivatedAt: null,
      createdAt: { [Op.between]: [since, new Date(now.getTime() - DAY)] },
    },
    attributes: ["id", "name", "email", "createdAt"],
  });
  let sent = 0;
  for (const user of users) {
    const [enrolled, onProgramme] = await Promise.all([
      Enrollment.count({ where: { userId: user.id } }),
      ProgrammeEnrollment.count({ where: { userId: user.id } }),
    ]);
    if (enrolled || onProgramme) continue;
    const days = Math.floor((now.getTime() - new Date(user.createdAt).getTime()) / DAY);
    const step = days >= 4 ? 2 : 1;
    const didSend = await once(
      { key: `signup-nudge-${step}:${user.id}`, kind: `signup_nudge_${step}`, user },
      () => notify.finishSigningUp({ user, step }),
    );
    if (didSend) sent += 1;
  }
  return sent;
}

/**
 * Someone started paying for a course but did not finish (the checkout is still
 * pending or was abandoned, and they are not enrolled): one reminder, once.
 */
async function sendCheckoutNudges(now) {
  const payments = await Payment.findAll({
    where: {
      status: { [Op.in]: ["pending", "abandoned"] },
      createdAt: { [Op.between]: [new Date(now.getTime() - 7 * DAY), new Date(now.getTime() - 2 * 3600000)] },
    },
    order: [["createdAt", "DESC"]],
  });
  let sent = 0;
  const seen = new Set();
  for (const payment of payments) {
    const pair = `${payment.userId}:${payment.courseId}`;
    if (seen.has(pair)) continue;
    seen.add(pair);
    const [enrolled, paidLater] = await Promise.all([
      Enrollment.count({ where: { userId: payment.userId, courseId: payment.courseId } }),
      Payment.count({ where: { userId: payment.userId, courseId: payment.courseId, status: "success" } }),
    ]);
    if (enrolled || paidLater) continue;
    const [user, course] = await Promise.all([
      User.findByPk(payment.userId, { attributes: ["id", "name", "email"] }),
      Course.findByPk(payment.courseId, { attributes: ["id", "title"] }),
    ]);
    if (!user || !course) continue;
    const didSend = await once(
      { key: `checkout-nudge:${user.id}:${course.id}`, kind: "checkout_nudge", user },
      () => notify.finishCheckout({ user, course }),
    );
    if (didSend) sent += 1;
  }
  return sent;
}

/**
 * Learners who have finished most (80%) or all of their online classes: they get
 * "Your live classes are waiting", and the team gets a note, so someone can reach
 * out about live classes, mentorship and (12-month plan) the book. Once each.
 */
export async function nearlyDoneEmails(programmes) {
  const out = { nearlyDone: 0, finished: 0 };
  const rows = await ProgrammeEnrollment.findAll({
    where: { status: { [Op.in]: ["active", "paid"] }, source: { [Op.ne]: "complimentary" } },
    include: [{ model: User }],
  });
  if (!rows.length) return out;
  const progress = await programmeProgress(rows.map((r) => r.userId));
  const bookingLink = await getSetting("liveBookingLink");
  for (const pe of rows) {
    const programme = programmes.get(pe.programmeId);
    const user = pe.User;
    const pr = progress.get(pe.userId);
    if (!programme || !user || !pr) continue;
    const needsBook = programme.slug === "professional-year" && !pe.bookDelivery;
    if (pr.stage === "nearly_done" || pr.stage === "finished") {
      const sent = await once({ key: `nearlydone:${pe.id}`, kind: "nearly_done", user }, async () => {
        await notify.liveSessionsReady({ user, programme, pe, bookingLink, needsBook });
        await notify.teamNote({
          subject: `Nearly done: ${user.name}`,
          intro: `${user.name} has finished ${pr.percent}% of the online classes on the ${programme.name}. It is a good time to reach out about live classes and mentorship.`,
          rows: [
            ["Name", user.name],
            ["Email", user.email],
            ["Phone", pe.phone],
            ["Lessons finished", `${pr.lessonsDone} of ${pr.lessonsTotal}`],
            ["Courses finished", `${pr.coursesDone} of ${pr.coursesTotal}`],
            ["Book details", programme.slug === "professional-year" ? (pe.bookDelivery ? "Received" : "Not sent yet") : "Not included"],
          ],
          link: { href: "/dashboard/programme-learners", label: "Open programme learners" },
        });
        if (bookingLink) {
          await EmailLog.findOrCreate({
            where: { key: `booking:${pe.id}` },
            defaults: { key: `booking:${pe.id}`, kind: "live_booking", userId: user.id, to: user.email },
          });
        }
      });
      if (sent) out.nearlyDone += 1;
    }
    if (pr.stage === "finished") {
      const sent = await once({ key: `finished:${pe.id}`, kind: "finished", user }, async () => {
        await notify.teamNote({
          subject: `Finished the online classes: ${user.name}`,
          intro: `${user.name} has finished every online class that is open on the ${programme.name}.`,
          rows: [
            ["Name", user.name],
            ["Email", user.email],
            ["Phone", pe.phone],
            ["Courses finished", `${pr.coursesDone} of ${pr.coursesTotal}`],
          ],
          link: { href: "/dashboard/programme-learners", label: "Open programme learners" },
        });
      });
      if (sent) out.finished += 1;
    }
  }
  return out;
}

/**
 * Course reminders (Esther, 26 December 2026), once per learner per course:
 * - finished but no review yet: "Your certificate is waiting" (a day after finishing);
 * - started but not finished: "You are almost there" (two days after enrolling).
 * At most COURSE_REMINDERS_PER_DAY a day, so the free email plan's daily limit is
 * left for welcome emails and password codes; the rest go out on the next days.
 * The daily workflow calls this in small rounds (each must finish within the
 * server's time limit) and stops at the day's total.
 */
export const COURSE_REMINDERS_PER_DAY = 40;

export async function remindersSentToday(now = new Date()) {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return EmailLog.count({ where: { key: { [Op.like]: "course-reminder:%" }, createdAt: { [Op.gte]: start } } });
}

export async function sendCourseReminders(now = new Date(), cap = COURSE_REMINDERS_PER_DAY) {
  const counts = { review: 0, finish: 0 };
  const enrolments = await Enrollment.findAll({
    where: { accessPaused: false, createdAt: { [Op.lte]: new Date(now.getTime() - DAY) } },
    include: [
      { model: User, where: { role: "user", isBlocked: false, deactivatedAt: null }, attributes: ["id", "name", "email"] },
      { model: Course, where: { status: "published" }, attributes: ["id", "title"] },
    ],
    order: [["updatedAt", "ASC"]],
  });
  if (!enrolments.length) return counts;

  const reviewed = new Set(
    (
      await CourseFeedback.findAll({
        where: { userId: [...new Set(enrolments.map((e) => e.userId))] },
        attributes: ["userId", "courseId"],
      })
    ).map((f) => `${f.userId}:${f.courseId}`),
  );
  const already = new Set(
    (
      await EmailLog.findAll({
        where: { key: { [Op.like]: "course-reminder:%" } },
        attributes: ["key"],
      })
    ).map((l) => l.key),
  );
  const open = enrolments.filter((e) => !e.isCompleted);
  const [lessonCounts, doneCounts] = await Promise.all([
    countLessonsByCourse([...new Set(open.map((e) => e.courseId))]),
    countProgressByEnrollment(open.map((e) => e.id)),
  ]);

  const emailedToday = new Set();
  let sent = 0;
  // Reviews first: those learners are one step from their certificate.
  const queue = [
    ...enrolments.filter((e) => e.isCompleted && !reviewed.has(`${e.userId}:${e.courseId}`)).map((e) => ["review", e]),
    ...open
      .filter((e) => now.getTime() - new Date(e.createdAt).getTime() >= 2 * DAY)
      .map((e) => ["finish", e]),
  ];
  for (const [kind, e] of queue) {
    if (sent >= cap) break;
    const key = `course-reminder:${kind}:${e.id}`;
    if (already.has(key) || emailedToday.has(e.userId)) continue;
    const user = e.User;
    const course = e.Course;
    const didSend = await once({ key, kind: `${kind}_reminder`, user }, () =>
      kind === "review"
        ? notify.reviewReminder({ user, course })
        : notify.finishReminder({
            user,
            course,
            lessonsLeft: Math.max(0, (lessonCounts.get(e.courseId) || 0) - (doneCounts.get(e.id) || 0)),
          }),
    );
    if (didSend) {
      sent += 1;
      counts[kind] += 1;
      emailedToday.add(e.userId);
    }
  }
  return counts;
}
