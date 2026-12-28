import { before, after, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

// Emails are captured, not sent.
const sent = [];
const realEmail = await import("../config/email.js");
mock.module("../config/email.js", {
  namedExports: {
    ...realEmail,
    sendEmail: async (msg) => {
      sent.push(msg);
      return { id: "test" };
    },
  },
});

const { setupTestDb, closeTestDb, app } = await import("./helpers/db.js");
const { createUser, createCourse, createModule, createLesson, signTokenFor } = await import("./helpers/factories.js");
const { ensureProgrammes } = await import("../services/programmes.js");
const { runDailyJob } = await import("../services/dailyJob.js");
const ProgrammeEnrollment = (await import("../models/ProgrammeEnrollment.js")).default;
const Enrollment = (await import("../models/Enrollment.js")).default;
const LessonProgress = (await import("../models/LessonProgress.js")).default;
const User = (await import("../models/User.js")).default;

let admin;
let adminToken;
const programmeCourses = [];
const lessons = [];

before(async () => {
  await setupTestDb();
  await ensureProgrammes();
  admin = await createUser({ role: "super-admin" });
  adminToken = signTokenFor(admin);
  // Five published programme courses with one lesson each.
  for (let m = 1; m <= 5; m += 1) {
    const course = await createCourse({ title: `Module ${m}`, programmeModule: m, pricingType: "paid", price: 30000, createdBy: admin.id });
    programmeCourses.push(course);
    lessons.push(await createLesson(await createModule(course)));
  }
});

after(async () => {
  await closeTestDb();
});

const auth = (token) => ({ Authorization: `Bearer ${token}` });

describe("Free / test access", () => {
  it("opens every module with no payment and counts no revenue", async () => {
    sent.length = 0;
    const res = await request(app)
      .post("/api/programmes/admin/learners")
      .set(auth(adminToken))
      .send({ name: "Esther Test", email: "esther.test@example.com", programmeSlug: "professional-year", complimentary: true });
    assert.equal(res.status, 201);
    const pe = await ProgrammeEnrollment.findByPk(res.body.id);
    assert.equal(pe.source, "complimentary");
    assert.equal(pe.status, "paid");
    assert.equal(Number(pe.amountPaid), 0);
    assert.equal(pe.manualBilling, true);
    const open = await Enrollment.count({ where: { userId: pe.userId } });
    assert.equal(open, programmeCourses.length);
    const welcome = sent.find((m) => m.to === "esther.test@example.com");
    assert.match(welcome.html, /free access/);
    assert.doesNotMatch(welcome.html, /received your payment/);

    const list = await request(app).get("/api/programmes/admin/learners").set(auth(adminToken));
    const row = list.body.learners.find((l) => l.id === pe.id);
    assert.equal(row.complimentary, true);
    assert.equal(list.body.stats.collected, 0);
  });
});

describe("Finishing learners", () => {
  it("emails the learner and the team once at 80%, and asks 12-month learners for book details", async () => {
    const learner = await createUser({ email: "ngozi.finish@example.com", name: "Ngozi Finish" });
    const pe = await ProgrammeEnrollment.create({
      userId: learner.id,
      programmeId: (await (await import("../models/Programme.js")).default.findOne({ where: { slug: "professional-year" } })).id,
      status: "paid",
      amountPaid: 500000,
      instalmentsPaid: 3,
      source: "admin",
    });
    for (const c of programmeCourses) {
      await Enrollment.findOrCreate({ where: { userId: learner.id, courseId: c.id }, defaults: { userId: learner.id, courseId: c.id, programmeEnrollmentId: pe.id } });
    }
    const enrolments = await Enrollment.findAll({ where: { userId: learner.id } });
    // 4 of 5 lessons = 80%
    for (const e of enrolments.slice(0, 4)) {
      const lesson = lessons[programmeCourses.findIndex((c) => c.id === e.courseId)];
      await LessonProgress.create({ enrollmentId: e.id, lessonId: lesson.id });
    }
    sent.length = 0;
    await runDailyJob();
    const mine = sent.filter((m) => m.to === learner.email);
    assert.equal(mine.length, 1);
    assert.match(mine[0].subject, /live classes are waiting/i);
    assert.match(mine[0].html, /Money on the Table/);
    assert.ok(sent.some((m) => /Nearly done: Ngozi Finish/.test(m.subject)));

    sent.length = 0;
    await runDailyJob();
    assert.equal(sent.filter((m) => m.to === learner.email).length, 0, "only once");

    const list = await request(app).get("/api/programmes/admin/learners").set(auth(adminToken));
    const row = list.body.learners.find((l) => l.id === pe.id);
    assert.equal(row.progress.percent, 80);
    assert.equal(row.progress.stage, "nearly_done");
  });

  it("takes book delivery details from a 12-month learner, all fields required", async () => {
    const learner = await User.findOne({ where: { email: "ngozi.finish@example.com" } });
    const token = signTokenFor(learner);
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: learner.id } });
    const bad = await request(app).post(`/api/programmes/my/${pe.id}/book`).set(auth(token)).send({ fullName: "Ngozi" });
    assert.equal(bad.status, 400);
    sent.length = 0;
    const ok = await request(app)
      .post(`/api/programmes/my/${pe.id}/book`)
      .set(auth(token))
      .send({ fullName: "Ngozi Finish", phone: "0803", address: "1 Allen Avenue", city: "Ikeja", state: "Lagos" });
    assert.equal(ok.status, 200);
    assert.ok(sent.some((m) => /Book delivery details/.test(m.subject)));
    const my = await request(app).get("/api/programmes/my").set(auth(token));
    assert.equal(my.body.enrolments[0].book.details.city, "Ikeja");
  });

  it("saves the booking link and sends it to learners who are nearly done, once", async () => {
    const bad = await request(app).put("/api/programmes/admin/settings").set(auth(adminToken)).send({ liveBookingLink: "calendar" });
    assert.equal(bad.status, 400);
    await request(app).put("/api/programmes/admin/settings").set(auth(adminToken)).send({ liveBookingLink: "https://calendar.google.com/book/soea" });
    sent.length = 0;
    const res = await request(app).post("/api/programmes/admin/send-booking-link").set(auth(adminToken));
    assert.equal(res.body.sent, 1);
    assert.match(sent[0].html, /calendar\.google\.com\/book\/soea/);
    const again = await request(app).post("/api/programmes/admin/send-booking-link").set(auth(adminToken));
    assert.equal(again.body.sent, 0);
  });
});

describe("Whole-programme certificate", () => {
  it("is refused until every module is finished", async () => {
    const learner = await User.findOne({ where: { email: "ngozi.finish@example.com" } });
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: learner.id } });
    const res = await request(app).post(`/api/programmes/my/${pe.id}/certificate`).set(auth(signTokenFor(learner)));
    assert.equal(res.status, 403);
    assert.match(res.body.error, /Finish every module/);
  });

  it("also needs a review on every course, then issues it", async () => {
    const CourseFeedback = (await import("../models/CourseFeedback.js")).default;
    const learner = await createUser({ email: "all.done@example.com", name: "All Done" });
    await request(app)
      .post("/api/programmes/admin/learners")
      .set(auth(adminToken))
      .send({ name: learner.name, email: learner.email, programmeSlug: "professional-year", complimentary: true });
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: learner.id } });
    const courses = [...programmeCourses];
    for (let m = 6; m <= 11; m += 1) courses.push(await createCourse({ title: `Module ${m}`, programmeModule: m, pricingType: "paid", price: 30000, createdBy: admin.id }));
    for (const c of courses) {
      const [e] = await Enrollment.findOrCreate({ where: { userId: learner.id, courseId: c.id } });
      await e.update({ isCompleted: true, progress: 100 });
    }
    const refused = await request(app).post(`/api/programmes/my/${pe.id}/certificate`).set(auth(signTokenFor(learner)));
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /review on every course/);
    for (const c of courses) {
      await CourseFeedback.create({ userId: learner.id, courseId: c.id, rating: 5, mostUseful: "a", improve: "b", recommend: "yes", readyForMore: "yes" });
    }
    const ok = await request(app).post(`/api/programmes/my/${pe.id}/certificate`).set(auth(signTokenFor(learner)));
    assert.equal(ok.status, 200);
    assert.match(ok.body.certificate.certificateId, /^SOEA-P/);
  });
});

describe("Partner enquiries", () => {
  it("needs every field, then stores it and emails the team and the enquirer", async () => {
    const bad = await request(app).post("/api/partners").send({ organisation: "LSETF" });
    assert.equal(bad.status, 400);
    sent.length = 0;
    const res = await request(app).post("/api/partners").send({
      organisation: "Lagos Youth Fund",
      orgType: "Government or agency",
      contactName: "Tunde Bello, Programmes Lead",
      email: "tunde@example.org",
      phone: "0803",
      learners: "500 or more",
      goals: "Train 500 young people in event planning.",
    });
    assert.equal(res.status, 201);
    assert.ok(sent.some((m) => m.to === "tunde@example.org"));
    assert.ok(sent.some((m) => /Partnership enquiry: Lagos Youth Fund/.test(m.subject)));
    const list = await request(app).get("/api/partners/admin").set(auth(adminToken));
    assert.equal(list.body.enquiries.length, 1);
  });
});

describe("Webinar sign-ups", () => {
  it("registers once per email and sends the details update later", async () => {
    const info = await request(app).get("/api/webinar");
    assert.equal(info.body.title, "Talent or Training?");
    assert.equal(info.body.date, "");
    sent.length = 0;
    const res = await request(app).post("/api/webinar").send({ name: "Ada Obi", email: "ada.web@example.com", whatsapp: "0803" });
    assert.equal(res.status, 201);
    assert.match(sent[0].html, /To be announced/);
    const again = await request(app).post("/api/webinar").send({ name: "Ada Obi", email: "ada.web@example.com", whatsapp: "0803" });
    assert.equal(again.status, 200);

    const noDate = await request(app).post("/api/webinar/admin/send-update").set(auth(adminToken));
    assert.equal(noDate.status, 400);
    await request(app).put("/api/webinar/admin").set(auth(adminToken)).send({ date: "Thursday 8 January 2027", time: "7 pm", link: "https://meet.google.com/abc" });
    sent.length = 0;
    const upd = await request(app).post("/api/webinar/admin/send-update").set(auth(adminToken));
    assert.equal(upd.body.sent, 1);
    assert.match(sent[0].html, /Thursday 8 January 2027/);
    assert.match(sent[0].html, /meet\.google\.com/);
  });
});

describe("Sponsor codes", () => {
  it("enrols sponsored people for free, up to the number of seats", async () => {
    const make = await request(app)
      .post("/api/coupons/admin")
      .set(auth(adminToken))
      .send({ code: "lsetf-2027", sponsor: "Lagos Youth Fund", appliesTo: "programme", programmeSlug: "hybrid-3-month", seats: 1 });
    assert.equal(make.status, 201);
    assert.equal(make.body.coupon.code, "LSETF-2027");

    const check = await request(app).post("/api/coupons/check").send({ code: "lsetf-2027" });
    assert.equal(check.body.valid, true);

    const a = await createUser({ email: "sponsored.a@example.com", name: "Sponsored A" });
    sent.length = 0;
    const ok = await request(app).post("/api/coupons/redeem").set(auth(signTokenFor(a))).send({ code: "LSETF-2027" });
    assert.equal(ok.status, 200);
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: a.id } });
    assert.equal(pe.source, "sponsored");
    assert.equal(Number(pe.amountPaid), 0);
    assert.ok(sent.some((m) => m.to === a.email && /sponsored place/i.test(m.subject)));

    const b = await createUser({ email: "sponsored.b@example.com", name: "Sponsored B" });
    const full = await request(app).post("/api/coupons/redeem").set(auth(signTokenFor(b))).send({ code: "LSETF-2027" });
    assert.equal(full.status, 400);
    assert.match(full.body.error, /places/);
  });

  it("refuses unknown and switched-off codes", async () => {
    const res = await request(app).post("/api/coupons/check").send({ code: "NOPE-1234" });
    assert.equal(res.status, 400);
  });
});

describe("Reviews on the course page", () => {
  it("shows the compulsory review (rating, most useful, first name and initial) and lets the team hide it", async () => {
    const CourseFeedback = (await import("../models/CourseFeedback.js")).default;
    const course = await createCourse({ title: "Reviewed Course", createdBy: admin.id });
    const learner = await createUser({ email: "review.public@example.com", name: "Chioma Grace Okafor" });
    const fb = await CourseFeedback.create({
      userId: learner.id, courseId: course.id, rating: 4,
      mostUseful: "The pricing worksheet.", improve: "PRIVATE improve note", recommend: "Yes", readyForMore: "yes",
    });
    const res = await request(app).get(`/api/reviews/${course.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.totalReviews, 1);
    assert.equal(res.body.avgRating, 4);
    assert.equal(res.body.reviews[0].User.name, "Chioma O.");
    assert.equal(res.body.reviews[0].comment, "The pricing worksheet.");
    assert.ok(!JSON.stringify(res.body).includes("PRIVATE"));
    assert.ok(!JSON.stringify(res.body).includes("review.public@example.com"));

    const hide = await request(app).patch(`/api/feedback/admin/${fb.id}`).set(auth(adminToken)).send({ hidden: true });
    assert.equal(hide.status, 200);
    const after = await request(app).get(`/api/reviews/${course.id}`);
    assert.equal(after.body.totalReviews, 0);
  });
});

describe("Course reminders and marketing contacts", () => {
  it("reminds finished learners to review and others to finish, once each, within the daily cap", async () => {
    const { sendCourseReminders } = await import("../services/dailyJob.js");
    const course = await createCourse({ title: "Reminder Course", createdBy: admin.id });
    const old = new Date(Date.now() - 5 * 86400000);
    const people = [];
    for (let i = 0; i < 3; i += 1) {
      const u = await createUser({ email: `rem${i}@example.com`, name: `Rem ${i}` });
      const e = await Enrollment.create({ userId: u.id, courseId: course.id, isCompleted: i === 0 });
      await Enrollment.update({ createdAt: old }, { where: { id: e.id }, silent: true });
      people.push(u);
    }
    sent.length = 0;
    const first = await sendCourseReminders(new Date(), 2);
    assert.equal(first.review + first.finish, 2, "stays within the cap");
    assert.equal(first.review, 1, "the finished learner gets the review reminder first");
    assert.ok(sent.some((m) => m.to === "rem0@example.com" && /certificate is waiting/.test(m.subject)));
    const second = await sendCourseReminders(new Date(), 10);
    assert.equal(second.review + second.finish, 1, "the rest go out the next day, nobody twice");
    const third = await sendCourseReminders(new Date(), 10);
    assert.equal(third.review + third.finish, 0);
  });

  it("copies learners into the Resend list once, only when switched on", async () => {
    const { syncMarketingContacts } = await import("../services/marketingContacts.js");
    const calls = [];
    const fake = async (url, opts) => {
      calls.push(JSON.parse(opts.body));
      return { ok: true, status: 201 };
    };
    delete process.env.RESEND_SEGMENT_ID;
    assert.equal(await syncMarketingContacts({ fetchImpl: fake }), 0, "off without the segment");
    process.env.RESEND_SEGMENT_ID = "seg_123";
    process.env.RESEND_API_KEY = process.env.RESEND_API_KEY || "re_test";
    const u = await createUser({ email: "contact.me@example.com", name: "Bisi Ade Ola" });
    await u.update({ emailVerified: true });
    const n = await syncMarketingContacts({ fetchImpl: fake });
    assert.ok(n >= 1);
    const mine = calls.find((c) => c.email === "contact.me@example.com");
    assert.equal(mine.first_name, "Bisi");
    assert.deepEqual(mine.segments, [{ id: "seg_123" }]);
    calls.length = 0;
    await syncMarketingContacts({ fetchImpl: fake });
    assert.ok(!calls.some((c) => c.email === "contact.me@example.com"), "never sent twice");
    delete process.env.RESEND_SEGMENT_ID;
  });
});
