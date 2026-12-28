import crypto from "crypto";
import { Op } from "sequelize";
import sequelize from "../config/db.js";
import User from "../models/User.js";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import Programme from "../models/Programme.js";
import ProgrammeEnrollment from "../models/ProgrammeEnrollment.js";
import ProgrammePayment from "../models/ProgrammePayment.js";
import EmailLog from "../models/EmailLog.js";
import {
  disableSubscription,
  initializePaystackTransaction,
  listCustomerSubscriptions,
} from "../config/paystack.js";
import { appUrl } from "../config/email.js";
import * as notify from "./notifications.js";

/**
 * Hybrid programmes: the 3-month (₦350k) and 12-month (₦500k) plans.
 *
 * Learners pay on Esther's Paystack payment pages: one page per plan for paying in
 * full, and one subscription page per plan for paying monthly (Paystack charges the
 * card each month, up to the plan's invoice limit). Paystack's webhook tells us
 * about every charge; this file works out which plan and instalment it was,
 * credits it, and unlocks the programme modules that payment covers.
 *
 * A "module" here is one of the 11 programme courses (Course.programmeModule 1-11).
 */

// Access pauses this many days after an instalment's due date if it is still unpaid.
export const PAUSE_AFTER_DAYS = 3;
export const MODULE_COUNT = 11;
export const INNER_CIRCLE_URL = "https://chat.whatsapp.com/I9JXZL1I00G1o5ThoXJA6L";
// Paystack fees borne by the customer can push a charge a little above the price.
const FEE_ALLOWANCE = 1.05;
/** Programme modules still being prepared, shown as "Coming soon" (Esther, 17 December 2026: 6, 7, 8 and 10). */
export const COMING_SOON_MODULES = [6, 7, 8, 10];
// 3 × ₦166,667 is ₦500,001; amounts within this many naira of the price count as paid.
const ROUNDING_ALLOWANCE = 5;

export const PROGRAMME_DEFAULTS = [
  {
    slug: "hybrid-3-month",
    name: "Hybrid Programme (3 months)",
    durationMonths: 3,
    price: 350000,
    instalmentCount: 2,
    instalmentAmount: 175000,
    unlockSchedule: [
      [1, 2, 3, 4, 5],
      [6, 7, 8, 9, 10, 11],
    ],
    paystackPages: {
      full: "schoolofeventsafrica35",
      instalment: "schoolofeventsafrica350in",
    },
  },
  {
    slug: "professional-year",
    name: "Professional Year (12 months)",
    durationMonths: 12,
    price: 500000,
    instalmentCount: 3,
    instalmentAmount: 166667,
    unlockSchedule: [
      [1, 2, 3],
      [4, 5, 6, 7],
      [8, 9, 10, 11],
    ],
    paystackPages: {
      full: "schoolofeventsafrica50",
      instalment: "schoolofeventsafrica500in",
    },
  },
];

export const INTAKES = [
  { label: "Intake 1 · 19 January 2027", startsOn: "2027-01-19" },
  { label: "Intake 2 · 18 May 2027", startsOn: "2027-05-18" },
  { label: "Intake 3 · 21 September 2027", startsOn: "2027-09-21" },
];

export function paystackPageUrl(slug) {
  return `https://paystack.shop/pay/${slug}`;
}

/** The next intake that has not started yet (or the last one). */
export function currentIntakeLabel(now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const upcoming = INTAKES.find((i) => i.startsOn >= today);
  return (upcoming || INTAKES[INTAKES.length - 1]).label;
}

/** Creates the programme rows, or brings them in line with PROGRAMME_DEFAULTS. */
export async function ensureProgrammes() {
  for (const def of PROGRAMME_DEFAULTS) {
    const existing = await Programme.findOne({ where: { slug: def.slug } });
    if (existing) {
      await existing.update(def);
    } else {
      await Programme.create(def);
    }
  }
  return Programme.findAll({ where: { active: true }, order: [["price", "ASC"]] });
}

export function addMonths(date, months) {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + months);
  // 31 Jan + 1 month should be the end of February, not 3 March.
  if (d.getUTCDate() < day) d.setUTCDate(0);
  return d;
}

export function isFullyPaid(programme, amountPaid) {
  return Number(amountPaid) >= programme.price - ROUNDING_ALLOWANCE;
}

export function instalmentsCovered(programme, amountPaid) {
  if (isFullyPaid(programme, amountPaid)) return programme.instalmentCount;
  return Math.min(
    programme.instalmentCount,
    Math.floor((Number(amountPaid) + ROUNDING_ALLOWANCE) / programme.instalmentAmount),
  );
}

/** Instalments' worth of modules to open: what is paid, or more if the team granted it. */
export function effectiveInstalments(programme, pe) {
  return Math.min(
    programme.instalmentCount,
    Math.max(instalmentsCovered(programme, pe.amountPaid), Number(pe.instalmentsGranted) || 0),
  );
}

/** Modules ready to open, in order: everything except those still coming soon. */
export function readyModules() {
  return Array.from({ length: MODULE_COUNT }, (_, i) => i + 1).filter((n) => !COMING_SOON_MODULES.includes(n));
}

/** "By amount paid": the price of one module (₦500,000 ÷ 11 = ₦45,455). */
export function modulePrice(programme) {
  return programme.price / MODULE_COUNT;
}

/** The amount paid at which the k-th ready module opens (k from 1), in whole naira. */
export function amountForPosition(programme, k) {
  return Math.round(k * modulePrice(programme));
}

/** "By amount paid": the ready modules this amount covers, one per module price. */
export function modulesByAmount(programme, amountPaid) {
  const count = Math.floor((Number(amountPaid) + ROUNDING_ALLOWANCE) / modulePrice(programme));
  return readyModules().slice(0, Math.max(0, count));
}

function storedModules(pe) {
  const raw = Array.isArray(pe.modulesOpened) ? pe.modulesOpened : [];
  return raw.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= MODULE_COUNT);
}

export function unlockedModules(programme, pe) {
  if (pe.status === "paid" || isFullyPaid(programme, pe.amountPaid)) {
    return Array.from({ length: MODULE_COUNT }, (_, i) => i + 1);
  }
  let open;
  if (pe.unlockMode === "amount") {
    // Sets the team opened by hand ("Open next set", "Open all modules") still count.
    const granted = programme.unlockSchedule.slice(0, Number(pe.instalmentsGranted) || 0).flat();
    open = [...modulesByAmount(programme, pe.amountPaid), ...granted];
  } else {
    open = programme.unlockSchedule.slice(0, pe.instalmentsPaid).flat();
  }
  return [...new Set([...open, ...storedModules(pe)])].sort((a, b) => a - b);
}

/** "By amount paid": the total at which this module opens, or null (coming soon / not in that mode). */
export function amountForModule(programme, moduleNumber) {
  const k = readyModules().indexOf(moduleNumber);
  return k === -1 ? null : amountForPosition(programme, k + 1);
}

/** Which instalment (1-based) unlocks a module, for "unlocks with instalment 3". */
export function instalmentForModule(programme, moduleNumber) {
  const index = programme.unlockSchedule.findIndex((block) => block.includes(moduleNumber));
  return index === -1 ? null : index + 1;
}

export function balanceOf(programme, pe) {
  return Math.max(0, programme.price - Number(pe.amountPaid || 0));
}

export function nextAmountDue(programme, pe) {
  const balance = balanceOf(programme, pe);
  if (isFullyPaid(programme, pe.amountPaid)) return 0;
  // What is needed to reach the next instalment boundary.
  const target = Math.min(
    programme.price,
    (pe.instalmentsPaid + 1) * programme.instalmentAmount,
  );
  return Math.min(balance, Math.max(0, target - Number(pe.amountPaid || 0)));
}

function computeNextDue(programme, pe) {
  if (pe.manualBilling) return null;
  if (isFullyPaid(programme, pe.amountPaid) || !pe.startedAt) return null;
  return addMonths(pe.startedAt, pe.instalmentsPaid);
}

export function isOverdueForPause(pe, now = new Date()) {
  if (!pe.nextDueAt) return false;
  const pauseAt = new Date(pe.nextDueAt).getTime() + PAUSE_AFTER_DAYS * 86400000;
  return now.getTime() >= pauseAt;
}

/**
 * Makes the learner's course enrolments match what they have paid for, and locks
 * or unlocks them to match the programme's status. Returns the courses that were
 * newly opened.
 */
/** One-off on deploy: open every free-course enrolment that a programme pause had locked. */
export async function unlockFreeCourses() {
  const free = await Course.findAll({ where: { pricingType: "free" }, attributes: ["id"] });
  if (!free.length) return 0;
  const [count] = await Enrollment.update(
    { accessPaused: false },
    { where: { courseId: free.map((c) => c.id), accessPaused: true } },
  );
  return count;
}

export async function syncProgrammeAccess(pe, programme, { transaction, prune = false } = {}) {
  const modules = new Set(unlockedModules(programme, pe));
  // Remember what is open, so a module never closes again (see modulesOpened).
  const remembered = [...modules].sort((a, b) => a - b);
  if (JSON.stringify(remembered) !== JSON.stringify(storedModules(pe))) {
    pe.modulesOpened = remembered;
    if (typeof pe.save === "function" && pe.id) await pe.save({ transaction });
  }
  // Free courses (the free class) are never part of the programme, even if one is
  // tagged with a module number by mistake.
  const courses = await Course.findAll({
    where: { programmeModule: { [Op.between]: [1, MODULE_COUNT] }, pricingType: { [Op.ne]: "free" } },
    order: [["programmeModule", "ASC"], ["createdAt", "ASC"]],
    transaction,
  });

  const opened = [];
  for (const course of courses) {
    if (!modules.has(course.programmeModule)) continue;
    const [enrollment, created] = await Enrollment.findOrCreate({
      where: { userId: pe.userId, courseId: course.id },
      defaults: {
        userId: pe.userId,
        courseId: course.id,
        enrolledBy: pe.enrolledBy || null,
        programmeEnrollmentId: pe.id,
      },
      transaction,
    });
    if (created) opened.push(course);
    else if (!enrollment.programmeEnrollmentId && !enrollment.isCompleted) {
      // Already enrolled on their own (a course bought separately): leave it
      // unlinked, so a missed programme payment never locks what they bought.
    }
  }

  if (prune) {
    // After the team changes someone's programme or payments: take away programme
    // courses their payments no longer cover (finished courses are always kept).
    const keep = courses.filter((c) => modules.has(c.programmeModule)).map((c) => c.id);
    await Enrollment.destroy({
      where: {
        programmeEnrollmentId: pe.id,
        isCompleted: false,
        ...(keep.length ? { courseId: { [Op.notIn]: keep } } : {}),
      },
      transaction,
    });
  }

  const locked = pe.status === "paused" || pe.status === "cancelled";
  const programmeCourseIds = courses.map((c) => c.id);
  await Enrollment.update(
    { accessPaused: locked },
    { where: { programmeEnrollmentId: pe.id, courseId: programmeCourseIds }, transaction },
  );
  // Anything else linked to the programme (a free course tagged by mistake) stays open.
  await Enrollment.update(
    { accessPaused: false },
    {
      where: {
        programmeEnrollmentId: pe.id,
        accessPaused: true,
        ...(programmeCourseIds.length ? { courseId: { [Op.notIn]: programmeCourseIds } } : {}),
      },
      transaction,
    },
  );

  return opened;
}

export async function findOrCreateLearner({ email, name, transaction }) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!normalized) throw new Error("Email is required");
  const existing = await User.findOne({ where: { email: normalized }, transaction });
  if (existing) {
    if (existing.role === "user" && !existing.emailVerified) {
      // They proved the address by paying from it (or the team vouched for it).
      await existing.update({ emailVerified: true }, { transaction });
    }
    return { user: existing, created: false };
  }
  const user = await User.create(
    {
      name: (name || "").trim() || normalized.split("@")[0],
      email: normalized,
      // A random password nobody knows: they set their own with "Forgot password".
      password: crypto.randomBytes(24).toString("hex"),
      role: "user",
      emailVerified: true,
    },
    { transaction },
  );
  return { user, created: true };
}

/**
 * Credits one payment to a programme enrolment and updates everything that follows
 * from it. Safe to call twice with the same reference: the second call does nothing.
 */
export async function creditProgrammePayment({
  pe,
  programme,
  reference,
  kind,
  amount,
  chargedKobo = 0,
  paidAt = new Date(),
  channel = "",
  metadata = {},
  recordedBy = null,
  note = "",
}) {
  const result = await sequelize.transaction(async (transaction) => {
    const existing = await ProgrammePayment.findOne({
      where: { reference },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (existing?.status === "success") return { duplicate: true };

    const fresh = await ProgrammeEnrollment.findByPk(pe.id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const wasFirstPayment = Number(fresh.amountPaid) === 0;
    const wasPaused = fresh.status === "paused";
    const wasFullyPaid = isFullyPaid(programme, fresh.amountPaid);
    const before = unlockedModules(programme, fresh);

    const values = {
      programmeEnrollmentId: fresh.id,
      reference,
      kind,
      amount,
      amountChargedKobo: chargedKobo,
      status: "success",
      paidAt,
      channel,
      recordedBy,
      note,
      metadata,
    };
    if (existing) await existing.update(values, { transaction });
    else await ProgrammePayment.create(values, { transaction });

    fresh.amountPaid = Number(fresh.amountPaid) + Number(amount);
    fresh.instalmentsPaid = effectiveInstalments(programme, fresh);
    if (!fresh.startedAt) fresh.startedAt = paidAt;
    fresh.nextDueAt = computeNextDue(programme, fresh);

    if (isFullyPaid(programme, fresh.amountPaid)) {
      fresh.status = "paid";
      fresh.pausedAt = null;
    } else if (fresh.status !== "cancelled") {
      fresh.status = isOverdueForPause(fresh) ? "paused" : "active";
      if (fresh.status === "active") fresh.pausedAt = null;
    }
    await fresh.save({ transaction });

    const opened = await syncProgrammeAccess(fresh, programme, { transaction });
    const after = unlockedModules(programme, fresh);

    return {
      pe: fresh,
      firstPayment: wasFirstPayment,
      resumed: wasPaused && fresh.status !== "paused",
      fullyPaid: fresh.status === "paid",
      overpaid: wasFullyPaid,
      newModules: after.filter((m) => !before.includes(m)),
      openedCourses: opened,
    };
  });

  if (result.fullyPaid && !result.duplicate) {
    await stopSubscriptions(result.pe, programme);
  }
  return result;
}

/**
 * Once someone has paid in full (for example by clearing the balance early), stop
 * their monthly subscription so the card is not charged again. Best effort: a
 * failure is logged and the team is told, since only Paystack can stop the charge.
 */
export async function stopSubscriptions(pe, programme) {
  if (!pe.paystackCustomerId || pe.paymentMode !== "instalment") return;
  try {
    const subs = await listCustomerSubscriptions(pe.paystackCustomerId);
    const target = subs.filter(
      (s) =>
        ["active", "non-renewing", "attention"].includes(s.status) &&
        Number(s.amount) === programme.instalmentAmount * 100,
    );
    for (const sub of target) {
      await disableSubscription(sub.subscription_code, sub.email_token);
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        scope: "programmes",
        event: "stop_subscription_failed",
        programmeEnrollmentId: pe.id,
        message: err?.message,
      }),
    );
    await notify.teamNote({
      subject: "Check a Paystack subscription",
      intro: `A learner has paid the ${programme.name} in full, but the website could not stop their monthly subscription.`,
      rows: [["Learner ID", pe.userId], ["Programme", programme.name]],
      action: "Cancel it in Paystack (Customers → Subscriptions) so their card is not charged again.",
    });
  }
}

function lastPathSegment(url) {
  try {
    const path = new URL(String(url)).pathname.replace(/\/+$/, "");
    return path.split("/").pop() || "";
  } catch {
    return "";
  }
}

/**
 * Works out which programme and kind of payment a Paystack charge is, from the
 * payment page it came through, its subscription plan, or failing those its amount.
 */
export function classifyCharge(data, programmes) {
  const amountNaira = Number(data?.amount || 0) / 100;
  const page = lastPathSegment(data?.metadata?.referrer);
  const planCode =
    data?.plan && typeof data.plan === "object" ? data.plan.plan_code : data?.plan;

  for (const programme of programmes) {
    const pages = programme.paystackPages || {};
    if (page && page === pages.full) return { programme, kind: "full" };
    if (page && page === pages.instalment) return { programme, kind: "instalment" };
  }

  const near = (target) => amountNaira >= target && amountNaira <= target * FEE_ALLOWANCE;

  if (planCode) {
    const programme = programmes.find((p) => near(p.instalmentAmount));
    if (programme) return { programme, kind: "instalment" };
    return null;
  }

  // A charge that came from neither page nor plan: only a full price is unambiguous.
  const programme = programmes.find((p) => near(p.price));
  return programme ? { programme, kind: "full" } : null;
}

function nameFromCharge(data) {
  const customer = data?.customer || {};
  const fields = data?.metadata?.custom_fields || [];
  const field = (re) =>
    fields.find((f) => re.test(`${f.variable_name} ${f.display_name}`))?.value;
  const first = customer.first_name || field(/first/i) || "";
  const last = customer.last_name || field(/last/i) || "";
  return `${first} ${last}`.trim();
}

function phoneFromCharge(data) {
  const fields = data?.metadata?.custom_fields || [];
  return (
    data?.customer?.phone ||
    fields.find((f) => /phone/i.test(`${f.variable_name} ${f.display_name}`))?.value ||
    ""
  );
}

/**
 * Handles a successful Paystack charge that might be for a programme. Returns
 * `{ handled: false }` when it is not a programme payment, so the caller can carry on.
 * `data` must be the verified transaction from Paystack, not the raw webhook body.
 */
export async function handleProgrammeCharge(data) {
  if (data?.status !== "success") return { handled: false };
  const reference = data.reference;
  const paidAt = data.paid_at ? new Date(data.paid_at) : new Date();
  const channel = data.channel || "";
  const chargedKobo = Number(data.amount || 0);

  // A balance or instalment payment started from the learner's dashboard.
  if (String(reference || "").startsWith("prog-")) {
    const pending = await ProgrammePayment.findOne({ where: { reference } });
    if (!pending) return { handled: false };
    if (chargedKobo < Number(pending.amount) * 100) {
      throw new Error("Programme payment amount too low");
    }
    const pe = await ProgrammeEnrollment.findByPk(pending.programmeEnrollmentId);
    const programme = await Programme.findByPk(pe.programmeId);
    const user = await User.findByPk(pe.userId);
    const result = await creditProgrammePayment({
      pe,
      programme,
      reference,
      kind: pending.kind,
      amount: pending.amount,
      chargedKobo,
      paidAt,
      channel,
      metadata: data,
    });
    if (!result.duplicate) await notifyAfterPayment({ user, programme, result, amount: pending.amount });
    return { handled: true, ...result };
  }

  const programmes = await Programme.findAll({ where: { active: true } });
  const match = classifyCharge(data, programmes);
  if (!match) return { handled: false };
  const { programme, kind } = match;

  if (await ProgrammePayment.findOne({ where: { reference, status: "success" } })) {
    return { handled: true, duplicate: true };
  }

  const email = data?.customer?.email;
  const { user, created } = await findOrCreateLearner({ email, name: nameFromCharge(data) });

  const [pe] = await ProgrammeEnrollment.findOrCreate({
    where: { userId: user.id, programmeId: programme.id },
    defaults: {
      userId: user.id,
      programmeId: programme.id,
      paymentMode: kind === "full" ? "full" : "instalment",
      intake: currentIntakeLabel(paidAt),
      phone: phoneFromCharge(data),
      source: "paystack",
    },
  });
  const updates = {};
  if (data?.customer?.id && !pe.paystackCustomerId) {
    updates.paystackCustomerId = String(data.customer.id);
  }
  if (pe.status === "cancelled") updates.status = "active";
  if (!pe.phone && phoneFromCharge(data)) updates.phone = phoneFromCharge(data);
  if (Object.keys(updates).length) await pe.update(updates);

  const amount = kind === "full" ? programme.price : programme.instalmentAmount;
  const result = await creditProgrammePayment({
    pe,
    programme,
    reference,
    kind,
    amount,
    chargedKobo,
    paidAt,
    channel,
    metadata: data,
  });
  if (!result.duplicate) {
    await notifyAfterPayment({ user, programme, result, amount, accountCreated: created });
  }
  return { handled: true, ...result };
}

export async function notifyAfterPayment({ user, programme, result, amount, accountCreated = false }) {
  const { pe } = result;
  const summary = await programmeSummary(pe, programme);
  if (result.firstPayment) {
    await notify.programmeWelcome({ user, programme, pe, summary, amount, accountCreated });
  } else {
    await notify.programmePaymentReceived({ user, programme, pe, summary, amount, result });
  }
  const naira = (n) => `₦${Math.round(Number(n) || 0).toLocaleString("en-NG")}`;
  await notify.teamNote({
    subject: `${result.firstPayment ? "New programme enrolment" : "Programme payment"}: ${user.name}`,
    intro: result.firstPayment
      ? `${user.name} has joined the ${programme.name}.`
      : `${user.name} has made a payment towards the ${programme.name}.`,
    rows: [
      ["Name", user.name],
      ["Email", user.email],
      ["Phone", pe.phone],
      ["Programme", programme.name],
      ["Intake", pe.intake],
      ["This payment", naira(amount)],
      ["Paid so far", `${naira(pe.amountPaid)} of ${naira(programme.price)}`],
      ["Balance", naira(Math.max(0, programme.price - Number(pe.amountPaid)))],
      ["Next due", pe.manualBilling ? "Managed by the team" : pe.nextDueAt ? new Date(pe.nextDueAt).toDateString() : "Nothing due"],
      ["Status", pe.status === "paid" ? "Paid in full" : pe.status === "paused" ? "Paused" : "Active"],
      ["How", pe.source === "admin" ? "Added by the team" : pe.paymentMode === "full" ? "Paystack, in full" : "Paystack, monthly"],
    ],
    action: result.overpaid
      ? "They had already paid in full, so this is an overpayment. Check Paystack and refund it."
      : "",
  });
}

/** "By amount paid": the next module to open and the total it opens at, or null. */
export function nextModuleByAmount(programme, pe, open = new Set(unlockedModules(programme, pe))) {
  if (pe.unlockMode !== "amount" || isFullyPaid(programme, pe.amountPaid)) return null;
  const ready = readyModules();
  const k = ready.findIndex((n) => !open.has(n));
  if (k === -1) return null;
  return { number: ready[k], atAmount: amountForPosition(programme, k + 1) };
}

/** Everything the learner dashboard and the emails show about one enrolment. */
export async function programmeSummary(pe, programme) {
  const courses = await Course.findAll({
    where: { programmeModule: { [Op.between]: [1, MODULE_COUNT] }, pricingType: { [Op.ne]: "free" } },
    attributes: ["id", "title", "programmeModule", "thumbnail", "status"],
    order: [["programmeModule", "ASC"], ["createdAt", "ASC"]],
  });
  const enrollments = await Enrollment.findAll({
    where: { userId: pe.userId, courseId: courses.map((c) => c.id) },
  });
  const byCourse = new Map(enrollments.map((e) => [e.courseId, e]));
  const open = new Set(unlockedModules(programme, pe));

  const modules = [];
  for (let number = 1; number <= MODULE_COUNT; number += 1) {
    const moduleCourses = courses.filter((c) => c.programmeModule === number);
    for (const course of moduleCourses.length ? moduleCourses : [null]) {
      const enrollment = course ? byCourse.get(course.id) : null;
      modules.push({
        number,
        courseId: course?.id || null,
        title: course?.title || `Module ${number}`,
        thumbnail: course?.thumbnail || "",
        // Learners can only open a published course. Modules 6 and 8 say "Coming soon";
        // any other module whose course is not published yet says "Being prepared".
        published: course?.status === "published",
        comingSoon: COMING_SOON_MODULES.includes(number),
        unlocked: open.has(number),
        unlocksWithInstalment: instalmentForModule(programme, number),
        // "By amount paid": the total paid at which this module opens.
        opensAtAmount: pe.unlockMode === "amount" ? amountForModule(programme, number) : null,
        enrolled: Boolean(enrollment),
        completed: Boolean(enrollment?.isCompleted),
        paused: Boolean(enrollment?.accessPaused) && !enrollment?.isCompleted,
      });
    }
  }

  const schedule = [];
  for (let i = 1; i <= programme.instalmentCount; i += 1) {
    const isLast = i === programme.instalmentCount;
    schedule.push({
      number: i,
      amount: isLast
        ? programme.price - programme.instalmentAmount * (programme.instalmentCount - 1)
        : programme.instalmentAmount,
      dueAt: pe.startedAt ? addMonths(pe.startedAt, i - 1) : null,
      paid: pe.status === "paid" || pe.instalmentsPaid >= i,
      unlocks: programme.unlockSchedule[i - 1] || [],
    });
  }

  return {
    id: pe.id,
    programme: {
      slug: programme.slug,
      name: programme.name,
      price: programme.price,
      durationMonths: programme.durationMonths,
      instalmentCount: programme.instalmentCount,
    },
    intake: pe.intake,
    status: pe.status,
    paymentMode: pe.paymentMode,
    amountPaid: Number(pe.amountPaid),
    balance: balanceOf(programme, pe),
    instalmentsPaid: pe.instalmentsPaid,
    nextDueAt: pe.nextDueAt,
    nextAmountDue: nextAmountDue(programme, pe),
    // Learners the team manages pay the team directly: no pay button, no due dates.
    manualBilling: Boolean(pe.manualBilling),
    unlockMode: pe.unlockMode === "amount" ? "amount" : "sets",
    modulePrice: Math.round(modulePrice(programme)),
    nextModule: nextModuleByAmount(programme, pe, open),
    pauseAfterDays: PAUSE_AFTER_DAYS,
    innerCircleUrl: INNER_CIRCLE_URL,
    schedule,
    modules,
  };
}

/**
 * Starts a Paystack payment, from the learner's dashboard, for either the next
 * instalment ("next") or everything left ("balance").
 */
export async function startDashboardPayment({ pe, programme, user, which }) {
  if (pe.manualBilling) {
    // Learners the team manages pay the team directly (Esther, 28 December 2026).
    const err = new Error("Your payments are arranged with the SOEA team. Message us on WhatsApp on 0903 948 3245.");
    err.status = 400;
    throw err;
  }
  const amount = which === "balance" ? balanceOf(programme, pe) : nextAmountDue(programme, pe);
  if (amount <= 0) {
    const err = new Error("Nothing left to pay");
    err.status = 400;
    throw err;
  }
  const reference = `prog-${pe.id.slice(0, 8)}-${Date.now()}-${crypto
    .randomBytes(3)
    .toString("hex")}`;
  const initialized = await initializePaystackTransaction({
    email: user.email,
    amount: amount * 100,
    currency: "NGN",
    reference,
    callback_url: appUrl(`/my-programme?reference=${encodeURIComponent(reference)}`),
    metadata: {
      programmeEnrollmentId: pe.id,
      userId: user.id,
      kind: which === "balance" ? "balance" : "instalment",
    },
    ...(process.env.PAYSTACK_SUBACCOUNT ? { subaccount: process.env.PAYSTACK_SUBACCOUNT } : {}),
  });
  await ProgrammePayment.create({
    programmeEnrollmentId: pe.id,
    reference,
    kind: which === "balance" ? "balance" : "instalment",
    amount,
    status: "pending",
  });
  return { reference, authorizationUrl: initialized.authorization_url, amount };
}

/**
 * For people who paid before the website took programme payments: the team adds
 * them with what they have paid so far, and everything else (account, unlocked
 * modules, welcome email, reminders) follows as if they had paid on Paystack.
 */
export async function adminEnrolLearner({
  name,
  email,
  phone = "",
  programmeSlug,
  intake,
  amountPaid,
  paidAt,
  note = "",
  adminId,
  sendWelcome = true,
  instalmentsGranted = 0,
  manualBilling = false,
  unlockMode = "sets",
  complimentary = false,
}) {
  const programme = await Programme.findOne({ where: { slug: programmeSlug } });
  if (!programme) {
    const err = new Error("Choose a programme");
    err.status = 400;
    throw err;
  }
  if (complimentary) {
    return enrolComplimentary({ name, email, phone, programme, intake, note, adminId, sendWelcome });
  }
  const amount = Math.round(Number(amountPaid));
  if (!Number.isFinite(amount) || amount <= 0) {
    const err = new Error("Enter the amount they have paid");
    err.status = 400;
    throw err;
  }

  const { user, created } = await findOrCreateLearner({ email, name });
  const [pe, peCreated] = await ProgrammeEnrollment.findOrCreate({
    where: { userId: user.id, programmeId: programme.id },
    defaults: {
      userId: user.id,
      programmeId: programme.id,
      paymentMode: isFullyPaid(programme, amount) ? "full" : "instalment",
      intake: intake || currentIntakeLabel(),
      phone,
      source: "admin",
      enrolledBy: adminId,
      notes: note,
      instalmentsGranted: Math.max(0, Math.min(programme.instalmentCount, Number(instalmentsGranted) || 0)),
      // "By amount paid" is only for learners the team manages.
      manualBilling: Boolean(manualBilling) || unlockMode === "amount",
      unlockMode: unlockMode === "amount" ? "amount" : "sets",
    },
  });
  if (!peCreated && Number(pe.amountPaid) > 0) {
    const err = new Error(
      `${user.email} is already on ${programme.name}. Record a payment on their page instead.`,
    );
    err.status = 409;
    throw err;
  }

  const result = await creditProgrammePayment({
    pe,
    programme,
    reference: `admin-${crypto.randomUUID()}`,
    kind: "admin",
    amount,
    paidAt: paidAt ? new Date(paidAt) : new Date(),
    recordedBy: adminId,
    note,
  });
  if (sendWelcome) {
    await notifyAfterPayment({ user, programme, result, amount, accountCreated: created });
  }
  return { user, pe: result.pe, programme, accountCreated: created };
}

/**
 * Free or test access (Esther, 25 December 2026): every module open, no payment,
 * no reminders or pauses, and nothing counted as revenue. For the team's own test
 * accounts, staff and guests.
 */
export async function enrolComplimentary({ name, email, phone, programme, intake, note, adminId, sendWelcome, source = "complimentary", user: knownUser = null }) {
  const { user, created } = knownUser ? { user: knownUser, created: false } : await findOrCreateLearner({ email, name });
  const [pe, peCreated] = await ProgrammeEnrollment.findOrCreate({
    where: { userId: user.id, programmeId: programme.id },
    defaults: {
      userId: user.id,
      programmeId: programme.id,
      paymentMode: "full",
      status: "paid",
      intake: intake || currentIntakeLabel(),
      phone: phone || "",
      source,
      enrolledBy: adminId,
      notes: note,
      instalmentsGranted: programme.instalmentCount,
      manualBilling: true,
      startedAt: new Date(),
    },
  });
  if (!peCreated) {
    if (source !== "complimentary" && pe.status !== "cancelled") {
      const err = new Error(`You are already on the ${programme.name}.`);
      err.status = 409;
      throw err;
    }
    await pe.update({
      instalmentsGranted: programme.instalmentCount,
      manualBilling: true,
      status: pe.status === "cancelled" || pe.status === "paused" ? "paid" : pe.status,
      pausedAt: null,
    });
  }
  await syncProgrammeAccess(pe, programme);
  if (sendWelcome) {
    const summary = await programmeSummary(pe, programme);
    await notify.programmeWelcome({ user, programme, pe, summary, amount: 0, accountCreated: created, complimentary: true });
  }
  return { user, pe, programme, accountCreated: created };
}

/** Pauses one enrolment (the daily job calls this for overdue instalments). */
export async function pauseEnrolment(pe, programme) {
  await pe.update({ status: "paused", pausedAt: new Date() });
  await syncProgrammeAccess(pe, programme);
}

/** Lifts a pause by hand, optionally moving the due date on by some days. */
export async function resumeEnrolment(pe, programme, { extendDays = 0 } = {}) {
  const updates = { status: isFullyPaid(programme, pe.amountPaid) ? "paid" : "active", pausedAt: null };
  if (extendDays > 0 && pe.nextDueAt) {
    updates.nextDueAt = new Date(new Date(pe.nextDueAt).getTime() + extendDays * 86400000);
  }
  await pe.update(updates);
  await syncProgrammeAccess(pe, programme);
}

/**
 * Paystack's `invoice.payment_failed`: a monthly card charge did not go through and
 * Paystack will not retry it. Tell the learner how to pay, and tell the team.
 */
export async function handleInvoiceFailed(data) {
  const email = String(data?.customer?.email || "").trim().toLowerCase();
  if (!email) return { handled: false };
  const user = await User.findOne({ where: { email } });
  if (!user) return { handled: false };
  const enrolments = await ProgrammeEnrollment.findAll({
    where: { userId: user.id, status: { [Op.in]: ["active", "paused"] } },
    include: [{ model: Programme }],
  });
  if (!enrolments.length) return { handled: false };
  const amountNaira =
    Number(data?.amount ?? data?.subscription?.amount ?? 0) / 100;
  const pe =
    enrolments.find((e) => Math.abs(e.Programme.instalmentAmount - amountNaira) < 2) ||
    enrolments[0];

  const key = `failed:${data?.invoice_code || data?.id || `${pe.id}:${pe.instalmentsPaid + 1}`}`;
  const [, created] = await EmailLog.findOrCreate({
    where: { key },
    defaults: { key, kind: "payment_failed", userId: user.id, to: user.email },
  });
  if (!created) return { handled: true, duplicate: true };

  const summary = await programmeSummary(pe, pe.Programme);
  await notify.programmePaymentFailed({ user, programme: pe.Programme, summary });
  await notify.teamNote({
    subject: `Card payment failed: ${user.name}`,
    intro: `Paystack could not charge ${user.name}'s card for their monthly instalment.`,
    rows: [
      ["Name", user.name],
      ["Email", user.email],
      ["Phone", pe.phone],
      ["Programme", pe.Programme.name],
    ],
    lines: ["They have been emailed a link to pay from their dashboard."],
    action: "Access pauses automatically if it is still unpaid 3 days after the due date. A quick WhatsApp message often helps.",
  });
  return { handled: true };
}

/**
 * Team settings for one learner: how many instalments' worth of modules to open,
 * and whether the team manages their payments by hand (no reminders or pausing).
 */
export async function updateAccessSettings(pe, programme, { instalmentsGranted, manualBilling, unlockMode }) {
  if (instalmentsGranted !== undefined) {
    pe.instalmentsGranted = Math.max(0, Math.min(programme.instalmentCount, Number(instalmentsGranted) || 0));
  }
  if (manualBilling !== undefined) pe.manualBilling = Boolean(manualBilling);
  if (unlockMode === "amount" || unlockMode === "sets") pe.unlockMode = unlockMode;
  // "By amount paid" needs the team to manage the payments; turning that off goes back to sets.
  if (unlockMode === "amount") pe.manualBilling = true;
  else if (manualBilling === false) pe.unlockMode = "sets";
  pe.instalmentsPaid = effectiveInstalments(programme, pe);
  pe.nextDueAt = computeNextDue(programme, pe);
  if (isFullyPaid(programme, pe.amountPaid)) pe.status = "paid";
  else if (pe.status === "paused" && (pe.manualBilling || !isOverdueForPause(pe))) {
    pe.status = "active";
    pe.pausedAt = null;
  }
  await pe.save();
  return syncProgrammeAccess(pe, programme);
}

/**
 * The team corrects a learner's details: their programme (for example 500k chosen by
 * mistake instead of 350k), intake, phone, name, or the total they have paid so far.
 * A change to the total is recorded as an adjustment, so the payment history adds up.
 */
export async function editProgrammeEnrolment(pe, { programmeSlug, intake, phone, name, amountPaid, adminId }) {
  let programme = await Programme.findByPk(pe.programmeId);
  if (programmeSlug && programmeSlug !== programme.slug) {
    const next = await Programme.findOne({ where: { slug: programmeSlug } });
    if (!next) {
      const err = new Error("Choose a programme");
      err.status = 400;
      throw err;
    }
    const clash = await ProgrammeEnrollment.findOne({
      where: { userId: pe.userId, programmeId: next.id, id: { [Op.ne]: pe.id } },
    });
    if (clash) {
      const err = new Error(`They are already on the ${next.name}.`);
      err.status = 409;
      throw err;
    }
    pe.programmeId = next.id;
    pe.instalmentsGranted = Math.min(Number(pe.instalmentsGranted) || 0, next.instalmentCount);
    programme = next;
  }
  if (intake !== undefined) pe.intake = String(intake);
  if (phone !== undefined) pe.phone = String(phone);
  if (name) {
    await User.update({ name: String(name).trim() }, { where: { id: pe.userId } });
  }

  if (amountPaid !== undefined && amountPaid !== "" && amountPaid !== null) {
    const total = Math.round(Number(amountPaid));
    if (!Number.isFinite(total) || total < 0) {
      const err = new Error("Enter the total they have paid");
      err.status = 400;
      throw err;
    }
    const delta = total - Number(pe.amountPaid);
    if (delta !== 0) {
      await ProgrammePayment.create({
        programmeEnrollmentId: pe.id,
        reference: `adjust-${crypto.randomUUID()}`,
        kind: "adjustment",
        amount: delta,
        status: "success",
        paidAt: new Date(),
        recordedBy: adminId || null,
        note: "Total corrected by the team",
      });
      pe.amountPaid = total;
      if (!pe.startedAt && total > 0) pe.startedAt = new Date();
    }
  }

  pe.instalmentsPaid = effectiveInstalments(programme, pe);
  pe.nextDueAt = computeNextDue(programme, pe);
  if (isFullyPaid(programme, pe.amountPaid)) {
    pe.status = "paid";
    pe.pausedAt = null;
  } else if (pe.status === "paid" || pe.status === "paused") {
    pe.status = !pe.manualBilling && isOverdueForPause(pe) ? "paused" : "active";
    if (pe.status === "active") pe.pausedAt = null;
  }
  // A corrected total can close modules the wrong total had opened.
  pe.modulesOpened = [];
  await pe.save();
  await syncProgrammeAccess(pe, programme, { prune: true });
  return { pe, programme };
}
