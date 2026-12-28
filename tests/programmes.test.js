import { before, after, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import request from "supertest";
import * as realEmail from "../config/email.js";

// Capture emails instead of sending them.
const sent = [];
mock.module("../config/email.js", {
  namedExports: {
    ...realEmail,
    sendEmail: async (msg) => {
      sent.push(msg);
      return { id: "test" };
    },
  },
});

// Paystack stand-in: verify returns whatever the test registered for a reference.
const transactions = new Map();
const initialized = [];
const disabled = [];
mock.module("../config/paystack.js", {
  namedExports: {
    getPaystackSecretKey: () => process.env.PAYSTACK_SECRET_KEY,
    initializePaystackTransaction: async (payload) => {
      initialized.push(payload);
      return { authorization_url: `https://checkout.paystack.com/${payload.reference}`, reference: payload.reference };
    },
    verifyPaystackTransaction: async (reference) => {
      if (!transactions.has(reference)) throw new Error("Transaction not found");
      return transactions.get(reference);
    },
    listCustomerSubscriptions: async () => [
      { subscription_code: "SUB_1", email_token: "tok", status: "active", amount: 16666700 },
    ],
    disableSubscription: async (code, token) => {
      disabled.push({ code, token });
      return {};
    },
  },
});

const { setupTestDb, closeTestDb, app } = await import("./helpers/db.js");
const { createUser, createCourse, createModule, createLesson, signTokenFor } = await import(
  "./helpers/factories.js"
);
const Enrollment = (await import("../models/Enrollment.js")).default;
const User = (await import("../models/User.js")).default;
const ProgrammeEnrollment = (await import("../models/ProgrammeEnrollment.js")).default;
const ProgrammePayment = (await import("../models/ProgrammePayment.js")).default;
const { ensureProgrammes, addMonths, classifyCharge, programmeSummary } = await import("../services/programmes.js");
const Programme = (await import("../models/Programme.js")).default;
const { runDailyJob } = await import("../services/dailyJob.js");

const courses = [];
let admin;
let adminToken;

before(async () => {
  await setupTestDb();
  await ensureProgrammes();
  admin = await createUser({ role: "super-admin" });
  adminToken = signTokenFor(admin);
  for (let n = 1; n <= 11; n += 1) {
    const course = await createCourse({ title: `Module ${n} course`, programmeModule: n, pricingType: "paid", price: 30000, createdBy: admin.id });
    const mod = await createModule(course);
    await createLesson(mod);
    courses.push(course);
  }
});

after(async () => {
  await closeTestDb();
});

beforeEach(() => {
  sent.length = 0;
});

let refCounter = 0;
function charge({ email, amount, page, plan, reference, paidAt }) {
  const ref = reference || `T${Date.now()}${refCounter++}`;
  const data = {
    id: refCounter,
    status: "success",
    reference: ref,
    amount: amount * 100,
    currency: "NGN",
    channel: "card",
    paid_at: (paidAt || new Date()).toISOString(),
    customer: { id: 555, email, first_name: "Ada", last_name: "Obi", phone: "" },
    plan: plan ? { plan_code: plan } : {},
    metadata: page ? { referrer: `https://paystack.shop/pay/${page}` } : {},
  };
  transactions.set(ref, data);
  return data;
}

async function webhook(event, data) {
  const body = { event, data };
  return request(app)
    .post("/api/payments/webhook")
    .set("x-paystack-signature", crypto.createHmac("sha512", process.env.PAYSTACK_SECRET_KEY).update(JSON.stringify(body)).digest("hex"))
    .send(body);
}

async function openModules(email) {
  const user = await User.findOne({ where: { email } });
  const rows = await Enrollment.findAll({ where: { userId: user.id } });
  const byId = new Map(courses.map((c) => [c.id, c.programmeModule]));
  return rows.map((r) => byId.get(r.courseId)).sort((a, b) => a - b);
}

describe("Programmes: recognising Paystack charges", () => {
  it("tells the pages apart even though one slug starts with the other", async () => {
    const programmes = await ensureProgrammes();
    const full = classifyCharge({ amount: 35000000, metadata: { referrer: "https://paystack.shop/pay/schoolofeventsafrica35" } }, programmes);
    const monthly = classifyCharge({ amount: 17500000, metadata: { referrer: "https://paystack.shop/pay/schoolofeventsafrica350in" } }, programmes);
    assert.equal(full.kind, "full");
    assert.equal(full.programme.slug, "hybrid-3-month");
    assert.equal(monthly.kind, "instalment");
    assert.equal(monthly.programme.slug, "hybrid-3-month");
  });

  it("ignores a charge that isn't a programme payment", async () => {
    const programmes = await ensureProgrammes();
    assert.equal(classifyCharge({ amount: 3000000, metadata: {} }, programmes), null);
  });
});

describe("Programmes: paying in full", () => {
  it("creates the account, unlocks all 11 modules and sends the welcome email", async () => {
    const email = "full.payer@example.com";
    const data = charge({ email, amount: 500000, page: "schoolofeventsafrica50" });
    const res = await webhook("charge.success", data);
    assert.equal(res.status, 200);

    const user = await User.findOne({ where: { email } });
    assert.ok(user, "account created from the payment email");
    assert.equal(user.emailVerified, true);
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: user.id } });
    assert.equal(pe.status, "paid");
    assert.equal(pe.paymentMode, "full");
    assert.deepEqual(await openModules(email), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

    const welcome = sent.find((m) => m.to === email);
    assert.match(welcome.subject, /Welcome to the Professional Year/);
    assert.match(welcome.html, /Forgot password/);
    assert.match(welcome.html, /I9JXZL1I00G1o5ThoXJA6L/, "Inner Circle link included");
    assert.ok(sent.some((m) => m.to === "schoolofeventsafrica@gmail.com"), "team copy sent");
  });

  it("counts a webhook delivered twice only once", async () => {
    const email = "twice@example.com";
    const data = charge({ email, amount: 350000, page: "schoolofeventsafrica35" });
    await webhook("charge.success", data);
    await webhook("charge.success", data);
    const user = await User.findOne({ where: { email } });
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: user.id } });
    assert.equal(pe.amountPaid, 350000);
    assert.equal(await ProgrammePayment.count({ where: { programmeEnrollmentId: pe.id } }), 1);
  });
});

describe("Programmes: monthly instalments", () => {
  it("unlocks modules block by block for the ₦500k plan, then stops the subscription", async () => {
    const email = "monthly500@example.com";
    await webhook("charge.success", charge({ email, amount: 166667, plan: "PLN_500" }));
    const user = await User.findOne({ where: { email } });
    let pe = await ProgrammeEnrollment.findOne({ where: { userId: user.id } });
    assert.equal(pe.instalmentsPaid, 1);
    assert.equal(pe.status, "active");
    assert.equal(
      new Date(pe.nextDueAt).toISOString(),
      addMonths(pe.startedAt, 1).toISOString(),
      "next instalment due a month after the first",
    );
    assert.deepEqual(await openModules(email), [1, 2, 3]);

    await webhook("charge.success", charge({ email, amount: 166667, plan: "PLN_500" }));
    pe = await pe.reload();
    assert.equal(pe.instalmentsPaid, 2);
    assert.equal(pe.status, "active");
    assert.deepEqual(await openModules(email), [1, 2, 3, 4, 5, 6, 7]);
    assert.match(sent.filter((m) => m.to === email).at(-1).subject, /Payment received/);

    await webhook("charge.success", charge({ email, amount: 166667, plan: "PLN_500" }));
    pe = await pe.reload();
    assert.equal(pe.status, "paid");
    assert.equal(pe.nextDueAt, null);
    assert.deepEqual(await openModules(email), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("opens Modules 1–5 after the first ₦175,000 on the 3-month plan", async () => {
    const email = "monthly350@example.com";
    await webhook("charge.success", charge({ email, amount: 175000, page: "schoolofeventsafrica350in" }));
    assert.deepEqual(await openModules(email), [1, 2, 3, 4, 5]);
    const user = await User.findOne({ where: { email } });
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: user.id } });
    assert.equal(pe.status, "active");
    assert.ok(pe.nextDueAt > new Date());
  });
});

describe("Programmes: missed payments", () => {
  it("reminds, then pauses unfinished modules 3 days after the due date, then restores on payment", async () => {
    const email = "late@example.com";
    await webhook("charge.success", charge({ email, amount: 175000, page: "schoolofeventsafrica350in" }));
    const user = await User.findOne({ where: { email } });
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: user.id } });
    const token = signTokenFor(user);

    // Finish Module 1, so it should stay open while paused.
    const finished = await Enrollment.findOne({ where: { userId: user.id, courseId: courses[0].id } });
    await finished.update({ isCompleted: true, completedAt: new Date() });

    const due = new Date(pe.nextDueAt);
    const day = 86400000;

    sent.length = 0;
    let counts = await runDailyJob(new Date(due.getTime() - 2 * day));
    assert.equal(counts.dueSoon >= 1, true);
    assert.ok(sent.some((m) => m.to === email && /Reminder/.test(m.subject)));
    counts = await runDailyJob(new Date(due.getTime() - 2 * day));
    assert.equal(sent.filter((m) => m.to === email && /Reminder/.test(m.subject)).length, 1, "reminder sent only once");

    await runDailyJob(new Date(due.getTime() + 1 * day + 3600000));
    assert.ok(sent.some((m) => m.to === email && /overdue/i.test(m.subject)));

    await runDailyJob(new Date(due.getTime() + 3 * day + 3600000));
    await pe.reload();
    assert.equal(pe.status, "paused");
    assert.ok(sent.some((m) => m.to === email && /paused/i.test(m.subject)));

    const lesson = await (await import("../models/Lesson.js")).default.findOne({
      include: [{ model: (await import("../models/Module.js")).default, where: { courseId: courses[1].id } }],
    });
    const blocked = await request(app)
      .post(`/api/enrollments/${courses[1].id}/lessons/${lesson.id}/complete`)
      .set("Authorization", `Bearer ${token}`);
    assert.equal(blocked.status, 403, "unfinished module locked while paused");

    const course1 = await request(app).get(`/api/courses/${courses[0].id}`).set("Authorization", `Bearer ${token}`);
    const course2 = await request(app).get(`/api/courses/${courses[1].id}`).set("Authorization", `Bearer ${token}`);
    assert.notDeepEqual(JSON.stringify(course1.body).includes("example.com/video.mp4"), false, "finished module still open");
    assert.equal(JSON.stringify(course2.body).includes("example.com/video.mp4"), false, "paused module hides its lessons");

    // Paying the second instalment restores everything.
    await webhook("charge.success", charge({ email, amount: 175000, page: "schoolofeventsafrica350in" }));
    await pe.reload();
    assert.equal(pe.status, "paid");
    assert.equal(await Enrollment.count({ where: { userId: user.id, accessPaused: true } }), 0);
  });

  it("emails the learner when Paystack can't charge their card", async () => {
    const email = "declined@example.com";
    await webhook("charge.success", charge({ email, amount: 166667, page: "schoolofeventsafrica500in" }));
    sent.length = 0;
    const res = await webhook("invoice.payment_failed", {
      invoice_code: "INV_1",
      amount: 16666700,
      customer: { email },
    });
    assert.equal(res.status, 200);
    assert.ok(sent.some((m) => m.to === email && /did not go through/.test(m.subject)));
  });
});

describe("Programmes: paying from the dashboard", () => {
  it("lets a learner clear the balance early and stops their subscription", async () => {
    const email = "early@example.com";
    await webhook("charge.success", charge({ email, amount: 166667, page: "schoolofeventsafrica500in" }));
    const user = await User.findOne({ where: { email } });
    const token = signTokenFor(user);

    const mine = await request(app).get("/api/programmes/my").set("Authorization", `Bearer ${token}`);
    assert.equal(mine.status, 200);
    const summary = mine.body.enrolments[0];
    assert.equal(summary.balance, 333333);
    assert.equal(summary.modules.filter((m) => m.unlocked).length, 3);

    const start = await request(app)
      .post(`/api/programmes/my/${summary.id}/pay`)
      .set("Authorization", `Bearer ${token}`)
      .send({ which: "balance" });
    assert.equal(start.status, 200);
    assert.equal(initialized.at(-1).amount, 333333 * 100);

    disabled.length = 0;
    await webhook("charge.success", charge({ email, amount: 333333, reference: start.body.reference }));
    const pe = await ProgrammeEnrollment.findByPk(summary.id);
    assert.equal(pe.status, "paid");
    assert.equal(disabled.length, 1, "monthly subscription stopped");

    const verify = await request(app)
      .get(`/api/programmes/verify/${start.body.reference}`)
      .set("Authorization", `Bearer ${token}`);
    assert.equal(verify.body.status, "success");
  });
});

describe("Programmes: admin", () => {
  it("enrols someone who paid before, with the modules their payment covers", async () => {
    const res = await request(app)
      .post("/api/programmes/admin/learners")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Past Payer",
        email: "past.payer@example.com",
        phone: "+2348000000000",
        programmeSlug: "professional-year",
        amountPaid: 200000,
      });
    assert.equal(res.status, 201);
    assert.equal(res.body.accountCreated, true);
    assert.deepEqual(await openModules("past.payer@example.com"), [1, 2, 3]);
    assert.ok(sent.some((m) => m.to === "past.payer@example.com" && /Welcome/.test(m.subject)));

    const list = await request(app).get("/api/programmes/admin/learners").set("Authorization", `Bearer ${adminToken}`);
    assert.equal(list.status, 200);
    assert.ok(list.body.learners.some((l) => l.user.email === "past.payer@example.com"));
  });

  it("lets the team open modules by hand for a part-payer, with no reminders or pausing", async () => {
    const email = "part.payer@example.com";
    const res = await request(app)
      .post("/api/programmes/admin/learners")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        name: "Part Payer",
        email,
        programmeSlug: "hybrid-3-month",
        amountPaid: 150000,
        instalmentsGranted: 1,
        manualBilling: true,
        paidAt: "2026-10-01",
      });
    assert.equal(res.status, 201);
    assert.deepEqual(await openModules(email), [1, 2, 3, 4, 5]);
    const pe = await ProgrammeEnrollment.findByPk(res.body.id);
    assert.equal(pe.status, "active", "not paused although October was long ago");
    assert.equal(pe.nextDueAt, null);

    sent.length = 0;
    await runDailyJob(new Date());
    await pe.reload();
    assert.equal(pe.status, "active");
    assert.equal(sent.filter((m) => m.to === email).length, 0, "no reminders for team-managed learners");

    const full = await request(app)
      .patch(`/api/programmes/admin/learners/${pe.id}/access`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ instalmentsGranted: 2 });
    assert.equal(full.status, 200);
    assert.deepEqual(await openModules(email), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("sends one of every email to the admin who asks for a test", async () => {
    sent.length = 0;
    const res = await request(app)
      .post("/api/programmes/admin/test-emails")
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.failed.length, 0);
    assert.equal(sent.filter((m) => m.to === admin.email).length, 12);
    assert.ok(sent.some((m) => m.to === "schoolofeventsafrica@gmail.com"));
  });

  it("moves a learner put on the wrong programme, adjusting their modules", async () => {
    const email = "wrong.plan@example.com";
    const add = await request(app)
      .post("/api/programmes/admin/learners")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ name: "Wrong Plan", email, programmeSlug: "professional-year", amountPaid: 150000, instalmentsGranted: 1, manualBilling: true });
    assert.equal(add.status, 201);
    assert.deepEqual(await openModules(email), [1, 2, 3]);

    const moved = await request(app)
      .patch(`/api/programmes/admin/learners/${add.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ programmeSlug: "hybrid-3-month", phone: "+2348030000000" });
    assert.equal(moved.status, 200);
    assert.deepEqual(await openModules(email), [1, 2, 3, 4, 5]);
    const pe = await ProgrammeEnrollment.findByPk(add.body.id, { include: ["Programme"] });
    assert.equal(pe.Programme.slug, "hybrid-3-month");
    assert.equal(pe.manualBilling, true);

    const corrected = await request(app)
      .patch(`/api/programmes/admin/learners/${add.body.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ amountPaid: 350000 });
    assert.equal(corrected.status, 200);
    await pe.reload();
    assert.equal(pe.status, "paid");
    assert.deepEqual(await openModules(email), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    const history = await ProgrammePayment.findAll({ where: { programmeEnrollmentId: pe.id } });
    assert.equal(history.reduce((sum, p) => sum + p.amount, 0), 350000, "history adds up");
  });

  it("does not let a learner use the admin routes", async () => {
    const learner = await createUser();
    const res = await request(app)
      .post("/api/programmes/admin/learners")
      .set("Authorization", `Bearer ${signTokenFor(learner)}`)
      .send({ name: "x", email: "x@example.com", programmeSlug: "professional-year", amountPaid: 1 });
    assert.equal(res.status, 403);
  });

  it("lists the plans and their Paystack links publicly", async () => {
    const res = await request(app).get("/api/programmes");
    assert.equal(res.status, 200);
    const year = res.body.programmes.find((p) => p.slug === "professional-year");
    assert.equal(year.payMonthlyUrl, "https://paystack.shop/pay/schoolofeventsafrica500in");
    assert.equal(year.payInFullUrl, "https://paystack.shop/pay/schoolofeventsafrica50");
  });
});

describe("Nudges", () => {
  it("nudges a learner who hasn't logged in for 3 days, once", async () => {
    const learner = await createUser({ email: "quiet@example.com" });
    const course = await createCourse({ title: "Solo course" });
    await Enrollment.create({ userId: learner.id, courseId: course.id });
    await learner.update({ lastActiveAt: new Date(Date.now() - 4 * 86400000) });
    sent.length = 0;
    await runDailyJob(new Date());
    await runDailyJob(new Date());
    assert.equal(sent.filter((m) => m.to === "quiet@example.com").length, 1);
  });
});

describe("Daily job endpoint", () => {
  it("runs with the right key and refuses without it", async () => {
    const { dailyJobKey } = await import("../routes/programmes.js");
    const denied = await request(app).post("/api/programmes/cron/daily");
    assert.equal(denied.status, 401);
    const wrong = await request(app).post("/api/programmes/cron/daily").set("x-daily-job-key", "nope");
    assert.equal(wrong.status, 401);
    const ok = await request(app).post("/api/programmes/cron/daily").set("x-daily-job-key", dailyJobKey());
    assert.equal(ok.status, 200);
    assert.equal(typeof ok.body.nudges, "number");
  });

  it("matches the key the GitHub workflow computes", async () => {
    const { dailyJobKey } = await import("../routes/programmes.js");
    const { execSync } = await import("node:child_process");
    const shell = execSync(
      `printf '%s' "${process.env.JWT_SECRET}:soea-daily-job" | sha256sum | cut -d' ' -f1`,
    ).toString().trim();
    assert.equal(shell, dailyJobKey());
  });
});

describe("People who started but stopped", () => {
  it("nudges someone who made an account but never enrolled, once per step", async () => {
    const user = await createUser({ email: "signed.up@example.com" });
    await user.update({ createdAt: new Date(Date.now() - 2 * 86400000) }, { silent: false });
    await (await import("../config/db.js")).default.query(
      `UPDATE users SET "createdAt" = NOW() - INTERVAL '2 days' WHERE id = :id`,
      { replacements: { id: user.id } },
    );
    sent.length = 0;
    await runDailyJob(new Date());
    await runDailyJob(new Date());
    const mine = sent.filter((m) => m.to === "signed.up@example.com");
    assert.equal(mine.length, 1);
    assert.match(mine[0].subject, /one step away/);
  });

  it("reminds someone who started paying for a course but didn't finish", async () => {
    const user = await createUser({ email: "half.paid@example.com" });
    const course = await createCourse({ title: "Pricing Masterclass" });
    const Payment = (await import("../models/Payment.js")).default;
    const payment = await Payment.create({ userId: user.id, courseId: course.id, amount: 30000, reference: `pend-${Date.now()}`, status: "pending" });
    await (await import("../config/db.js")).default.query(
      `UPDATE payments SET "createdAt" = NOW() - INTERVAL '5 hours' WHERE id = :id`,
      { replacements: { id: payment.id } },
    );
    sent.length = 0;
    await runDailyJob(new Date());
    assert.ok(sent.some((m) => m.to === "half.paid@example.com" && /Finish enrolling in Pricing Masterclass/.test(m.subject)));
  });
});

describe("Admin dashboard revenue", () => {
  it("counts programme payments", async () => {
    const res = await request(app).get("/api/superadmin/stats").set("Authorization", `Bearer ${adminToken}`);
    assert.equal(res.status, 200);
    assert.ok(res.body.totalRevenue >= 500000);
    assert.ok(res.body.programme.learners > 0);
  });
});

describe("Module quizzes", () => {
  it("adds a ten-question quiz to each programme course once, updates its own quizzes, and never touches the team's", async () => {
    const { ensureModuleQuizzes, QUIZ_BANK } = await import("../services/quizBank.js");
    const Quiz = (await import("../models/Quiz.js")).default;
    assert.equal(QUIZ_BANK.length, 11);
    for (const entry of QUIZ_BANK) {
      assert.equal(entry.questions.length, 10);
      for (const qn of entry.questions) {
        assert.equal(qn.options.length, 4);
        assert.ok(qn.correctIndex >= 0 && qn.correctIndex < 4);
        assert.doesNotMatch(`${qn.text} ${qn.options.join(" ")} ${qn.explanation}`, /n't|'re|'ve|'ll\b/, "full words, no contractions");
      }
    }
    const first = await ensureModuleQuizzes();
    assert.equal(first.length, 11);
    const again = await ensureModuleQuizzes();
    assert.equal(again.length, 0, "running twice adds nothing");
    assert.ok((await Quiz.count()) >= 11);

    // An older quiz this code added (5 questions) is brought up to date.
    const old = await Quiz.findOne({ where: { title: QUIZ_BANK[0].title } });
    await old.update({ title: "Module 1 quiz: Old name", questions: old.questions.slice(0, 5) });
    // A quiz the team wrote in the admin is left alone.
    const team = await Quiz.findOne({ where: { title: QUIZ_BANK[1].title } });
    await team.update({ title: "Our own planning quiz", questions: team.questions.slice(0, 3) });
    const updated = await ensureModuleQuizzes();
    assert.deepEqual(updated, [QUIZ_BANK[0].title]);
    await old.reload();
    await team.reload();
    assert.equal(old.title, QUIZ_BANK[0].title);
    assert.equal(old.questions.length, 10);
    assert.equal(team.title, "Our own planning quiz");
    assert.equal(team.questions.length, 3);
  });
});

describe("Batch 4", () => {
  it("sends the welcome email again from the admin", async () => {
    const pe = await ProgrammeEnrollment.findOne({
      include: [{ model: User, where: { email: "past.payer@example.com" } }],
    });
    sent.length = 0;
    const res = await request(app)
      .post(`/api/programmes/admin/learners/${pe.id}/resend-welcome`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(res.status, 200);
    const mail = sent.find((m) => m.to === "past.payer@example.com");
    assert.ok(mail && /Welcome/.test(mail.subject));
    assert.match(mail.html, /Forgot password/, "never signed in, so it explains how to set a password");
  });

  it("puts the logo inside the email as an inline image", async () => {
    const original = globalThis.fetch;
    const key = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = "re_test";
    let body;
    globalThis.fetch = async (_url, init) => {
      body = JSON.parse(init.body);
      return new Response(JSON.stringify({ id: "x" }), { status: 200 });
    };
    try {
      await realEmail.sendEmail({ to: "a@example.com", subject: "Hi", html: realEmail.emailLayout({ title: "Hi", body: "<p>Hello</p>" }) });
    } finally {
      globalThis.fetch = original;
      process.env.RESEND_API_KEY = key;
    }
    assert.equal(body.attachments[0].content_id, "soea-logo");
    assert.ok(body.attachments[0].content.length > 1000);
  });

  it("tells My Programme which modules are coming soon or not published", async () => {
    const pe = await ProgrammeEnrollment.findOne({ include: [{ model: Programme }] });
    const summary = await programmeSummary(pe, pe.Programme);
    for (const m of summary.modules) {
      assert.equal(m.comingSoon, [6, 7, 8, 10].includes(m.number));
      assert.equal(typeof m.published, "boolean");
    }
  });

  it("gives new certificates a SOEA- code", async () => {
    const src = (await import("fs")).readFileSync(new URL("../routes/certificates.js", import.meta.url), "utf8");
    assert.match(src, /`SOEA-\$\{/);
  });
});

describe("Email wording", () => {
  it("uses full words, the logo and a sign-off", async () => {
    sent.length = 0;
    await request(app).post("/api/programmes/admin/test-emails").set("Authorization", `Bearer ${adminToken}`);
    assert.ok(sent.length >= 13);
    for (const m of sent) {
      const text = `${m.subject} ${m.html.replace(/<[^>]+>/g, " ")}`;
      assert.doesNotMatch(text, /\b\w+(n't|'re|'ve|'ll)\b/i, `contraction in "${m.subject}"`);
      assert.match(m.html, /cid:soea-logo/);
    }
    assert.ok(sent.some((m) => /Yours in Events,/.test(m.html)));
  });
});
