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
const { createUser, createCourse, signTokenFor } = await import("./helpers/factories.js");
const {
  ensureProgrammes,
  modulesByAmount,
  readyModules,
  amountForModule,
  unlockedModules,
} = await import("../services/programmes.js");
const ProgrammeEnrollment = (await import("../models/ProgrammeEnrollment.js")).default;
const Programme = (await import("../models/Programme.js")).default;
const Enrollment = (await import("../models/Enrollment.js")).default;
const Faculty = (await import("../models/Faculty.js")).default;
const Subscriber = (await import("../models/Subscriber.js")).default;

let admin;
let adminToken;
const courses = {};

before(async () => {
  await setupTestDb();
  await ensureProgrammes();
  admin = await createUser({ role: "super-admin" });
  adminToken = signTokenFor(admin);
  for (let m = 1; m <= 11; m += 1) {
    courses[m] = await createCourse({ title: `Module ${m}`, programmeModule: m, pricingType: "paid", price: 30000, createdBy: admin.id });
  }
});

after(async () => {
  await closeTestDb();
});

const auth = (token) => ({ Authorization: `Bearer ${token}` });

describe("Modules by amount paid", () => {
  it("opens one ready module per price ÷ 11, skipping coming-soon modules", async () => {
    const programme = await Programme.findOne({ where: { slug: "professional-year" } });
    assert.deepEqual(readyModules(), [1, 2, 3, 4, 5, 9, 11]);
    assert.deepEqual(modulesByAmount(programme, 100000), [1, 2]);
    assert.deepEqual(modulesByAmount(programme, 45454), [1]); // within the rounding allowance
    assert.deepEqual(modulesByAmount(programme, 45000), []);
    assert.deepEqual(modulesByAmount(programme, 272727), [1, 2, 3, 4, 5, 9]);
    assert.equal(amountForModule(programme, 3), 136364);
    assert.equal(amountForModule(programme, 9), 272727);
    assert.equal(amountForModule(programme, 6), null);
  });

  it("admin-added learner on 'By amount paid' gets modules as payments are recorded", async () => {
    sent.length = 0;
    const res = await request(app)
      .post("/api/programmes/admin/learners")
      .set(auth(adminToken))
      .send({
        name: "Kemi Ade",
        email: "kemi.ade@example.com",
        programmeSlug: "professional-year",
        amountPaid: 100000,
        unlockMode: "amount",
      });
    assert.equal(res.status, 201);
    const pe = await ProgrammeEnrollment.findByPk(res.body.id);
    assert.equal(pe.unlockMode, "amount");
    assert.equal(pe.manualBilling, true, "by amount is only for learners the team manages");
    assert.equal(pe.nextDueAt, null);
    const open = await Enrollment.findAll({ where: { userId: pe.userId } });
    assert.deepEqual(open.map((e) => e.courseId).sort(), [courses[1].id, courses[2].id].sort());

    const welcome = sent.find((m) => m.to === "kemi.ade@example.com");
    assert.match(welcome.html, /Module 3 opens at ₦136,364 paid/);
    assert.doesNotMatch(welcome.html, /Instalment 2/);
    assert.doesNotMatch(welcome.html, /Paystack charges/);

    // ₦180,000 more: total ₦280,000 opens 3, 4, 5 and 9 (6, 7, 8 and 10 are coming soon).
    sent.length = 0;
    const pay = await request(app)
      .post(`/api/programmes/admin/learners/${pe.id}/payments`)
      .set(auth(adminToken))
      .send({ amount: 180000 });
    assert.equal(pay.status, 200);
    await pe.reload();
    assert.deepEqual(pe.modulesOpened, [1, 2, 3, 4, 5, 9]);
    const count = await Enrollment.count({ where: { userId: pe.userId } });
    assert.equal(count, 6);
    const receipt = sent.find((m) => m.to === "kemi.ade@example.com");
    assert.match(receipt.html, /Module 11 opens at ₦318,182 paid/);
    assert.doesNotMatch(receipt.html, /Next payment/);
  });

  it("learner page shows no pay button data and refuses an online payment", async () => {
    const pe = await ProgrammeEnrollment.findOne({ include: [{ model: (await import("../models/User.js")).default, where: { email: "kemi.ade@example.com" } }] });
    const token = signTokenFor({ id: pe.userId, role: "user" });
    const my = await request(app).get("/api/programmes/my").set(auth(token));
    assert.equal(my.status, 200);
    const summary = my.body.enrolments[0];
    assert.equal(summary.manualBilling, true);
    assert.equal(summary.unlockMode, "amount");
    assert.deepEqual(summary.nextModule, { number: 11, atAmount: 318182 });
    const m9 = summary.modules.find((m) => m.number === 9);
    assert.equal(m9.unlocked, true);
    const m11 = summary.modules.find((m) => m.number === 11);
    assert.equal(m11.opensAtAmount, 318182);

    const pay = await request(app).post(`/api/programmes/my/${pe.id}/pay`).set(auth(token)).send({ which: "next" });
    assert.equal(pay.status, 400);
    assert.match(pay.body.error, /arranged with the SOEA team/);
  });

  it("never closes a module that was open, even if the coming-soon list would change the order", async () => {
    const programme = await Programme.findOne({ where: { slug: "professional-year" } });
    const pe = { status: "active", amountPaid: 100000, unlockMode: "amount", instalmentsGranted: 0, modulesOpened: [1, 2, 9] };
    assert.deepEqual(unlockedModules(programme, pe), [1, 2, 9]);
  });

  it("switching an existing learner to 'By amount paid' from the row menu", async () => {
    const res = await request(app)
      .post("/api/programmes/admin/learners")
      .set(auth(adminToken))
      .send({ name: "Sets Learner", email: "sets.learner@example.com", programmeSlug: "professional-year", amountPaid: 50000 });
    const id = res.body.id;
    let pe = await ProgrammeEnrollment.findByPk(id);
    assert.equal(pe.unlockMode, "sets");
    assert.equal(await Enrollment.count({ where: { userId: pe.userId } }), 0);
    const patch = await request(app)
      .patch(`/api/programmes/admin/learners/${id}/access`)
      .set(auth(adminToken))
      .send({ unlockMode: "amount" });
    assert.equal(patch.status, 200);
    pe = await ProgrammeEnrollment.findByPk(id);
    assert.equal(pe.unlockMode, "amount");
    assert.equal(pe.manualBilling, true);
    assert.equal(await Enrollment.count({ where: { userId: pe.userId } }), 1);
    const list = await request(app).get("/api/programmes/admin/learners").set(auth(adminToken));
    assert.equal(list.body.learners.find((l) => l.id === id).unlockMode, "amount");

    // Turning automatic reminders back on returns to sets, but Module 1 stays open.
    await request(app).patch(`/api/programmes/admin/learners/${id}/access`).set(auth(adminToken)).send({ manualBilling: false });
    pe = await ProgrammeEnrollment.findByPk(id);
    assert.equal(pe.unlockMode, "sets");
    assert.equal(await Enrollment.count({ where: { userId: pe.userId } }), 1);
  });
});

describe("Course facilitator", () => {
  it("shows the chosen faculty member on the course page, and nothing when hidden", async () => {
    const f = await Faculty.create({ name: "Adesuwa Olanrewaju-Dada", jobTitle: "Lead Facilitator", shortDescription: "Seventeen years of events.", avatar: "https://example.com/a.jpg" });
    const put = await request(app).put(`/api/courses/${courses[1].id}`).set(auth(adminToken)).send({ facultyId: f.id });
    assert.equal(put.status, 200);
    let page = await request(app).get(`/api/courses/${courses[1].id}`);
    assert.equal(page.body.facilitator.name, "Adesuwa Olanrewaju-Dada");
    assert.equal(page.body.facilitator.bio, "Seventeen years of events.");
    await f.update({ isActive: false });
    page = await request(app).get(`/api/courses/${courses[1].id}`);
    assert.equal(page.body.facilitator, null);
    // Not a valid id: cleared.
    await request(app).put(`/api/courses/${courses[1].id}`).set(auth(adminToken)).send({ facultyId: "nope" });
    await courses[1].reload();
    assert.equal(courses[1].facultyId, null);
  });
});

describe("Analytics settings", () => {
  it("are empty until set, check the format, and are public", async () => {
    let pub = await request(app).get("/api/settings/public");
    assert.deepEqual(pub.body, { gaMeasurementId: "", metaPixelId: "" });
    const bad = await request(app).put("/api/settings/admin").set(auth(adminToken)).send({ gaMeasurementId: "UA-123" });
    assert.equal(bad.status, 400);
    const ok = await request(app).put("/api/settings/admin").set(auth(adminToken)).send({ gaMeasurementId: " g-ab12cd34 ", metaPixelId: "1234567890123" });
    assert.equal(ok.status, 200);
    pub = await request(app).get("/api/settings/public");
    assert.deepEqual(pub.body, { gaMeasurementId: "G-AB12CD34", metaPixelId: "1234567890123" });
    const anon = await request(app).put("/api/settings/admin").send({ gaMeasurementId: "" });
    assert.equal(anon.status, 401);
  });
});

describe("Course finder", () => {
  it("saves the email for marketing and emails the hybrid programme result", async () => {
    sent.length = 0;
    const res = await request(app)
      .post("/api/finder")
      .send({ name: "Ngozi Eze", email: "Ngozi@Example.com", result: "professional-year", modules: [8, 7] });
    assert.equal(res.status, 201);
    const sub = await Subscriber.findOne({ where: { email: "ngozi@example.com" } });
    assert.equal(sub.source, "finder");
    assert.equal(sub.name, "Ngozi Eze");
    const mail = sent.find((m) => m.to === "ngozi@example.com");
    assert.match(mail.subject, /12-month Hybrid Programme/);
    assert.match(mail.html, /Marketing, Sales and Client Acquisition/);
    assert.doesNotMatch(mail.html, /n't|'re|'ll/);

    const again = await request(app).post("/api/finder").send({ email: "ngozi@example.com", result: "hybrid-3-month" });
    assert.equal(again.status, 200);
    const bad = await request(app).post("/api/finder").send({ email: "x@example.com", result: "foundations" });
    assert.equal(bad.status, 400);
  });
});

describe("Readable course links", () => {
  it("gives each course a link name from its title and finds it by that name or the old id", async () => {
    const { ensureCourseSlugs } = await import("../models/Course.js");
    const c = await createCourse({ title: "Event Design & Guest Experience", createdBy: admin.id });
    assert.equal(c.slug, "event-design-and-guest-experience");
    const twin = await createCourse({ title: "Event Design & Guest Experience", createdBy: admin.id });
    assert.equal(twin.slug, "event-design-and-guest-experience-2");
    const bySlug = await request(app).get("/api/courses/event-design-and-guest-experience");
    assert.equal(bySlug.status, 200);
    assert.equal(bySlug.body.id, c.id);
    assert.equal(bySlug.body.slug, "event-design-and-guest-experience");
    const byId = await request(app).get(`/api/courses/${c.id}`);
    assert.equal(byId.body.slug, "event-design-and-guest-experience");
    assert.equal((await request(app).get("/api/courses/no-such-course")).status, 404);
    // Renaming keeps the link; the team can change it, but not to one in use.
    await request(app).put(`/api/courses/${c.id}`).set(auth(adminToken)).send({ title: "Event Design" });
    await c.reload();
    assert.equal(c.slug, "event-design-and-guest-experience");
    const clash = await request(app).put(`/api/courses/${c.id}`).set(auth(adminToken)).send({ slug: "Event Design & Guest Experience 2" });
    assert.equal(clash.status, 409);
    const ok = await request(app).put(`/api/courses/${c.id}`).set(auth(adminToken)).send({ slug: "Event Design Class" });
    assert.equal(ok.status, 200);
    await c.reload();
    assert.equal(c.slug, "event-design-class");
    // Older courses without one get it on deploy.
    await c.update({ slug: null });
    assert.ok((await ensureCourseSlugs()) >= 1);
    await c.reload();
    assert.equal(c.slug, "event-design");
  });
});

describe("Free class is never locked by the programme", () => {
  it("keeps a free course open for a paused programme learner, even if it is tagged as a module", async () => {
    const { createModule, createLesson } = await import("./helpers/factories.js");
    const { syncProgrammeAccess, unlockFreeCourses, pauseEnrolment } = await import("../services/programmes.js");
    const free = await createCourse({ title: "The Eventpreneur Free Class", pricingType: "free", programmeModule: 5, createdBy: admin.id });
    const lesson = await createLesson(await createModule(free));
    const res = await request(app)
      .post("/api/programmes/admin/learners")
      .set(auth(adminToken))
      .send({ name: "Paused Learner", email: "paused.learner@example.com", programmeSlug: "hybrid-3-month", amountPaid: 175000 });
    const pe = await ProgrammeEnrollment.findByPk(res.body.id, { include: [Programme] });
    // The free class is not pulled into the programme.
    assert.equal(await Enrollment.count({ where: { userId: pe.userId, courseId: free.id } }), 0);
    // The learner joined the free class themselves, and an old link to the programme exists.
    const own = await Enrollment.create({ userId: pe.userId, courseId: free.id, programmeEnrollmentId: pe.id, accessPaused: true });
    await pauseEnrolment(pe, pe.Programme);
    await own.reload();
    assert.equal(own.accessPaused, false, "pausing the programme leaves the free class open");
    await own.update({ accessPaused: true });
    assert.ok((await unlockFreeCourses()) >= 1);
    await own.update({ accessPaused: true });
    const token = signTokenFor({ id: pe.userId, role: "user" });
    const page = await request(app).get(`/api/courses/${free.id}`).set(auth(token));
    assert.equal(page.body.hasAccess, true);
    assert.equal(page.body.modules[0].lessons[0].videoUrl, "https://example.com/video.mp4");
    // Paid programme modules are still locked while paused.
    const paidOpen = await Enrollment.findOne({ where: { userId: pe.userId, courseId: courses[1].id } });
    assert.equal(paidOpen.accessPaused, true);
    // My Programme does not list the free class as Module 5.
    const my = await request(app).get("/api/programmes/my").set(auth(token));
    assert.ok(!my.body.enrolments[0].modules.some((m) => m.courseId === free.id));
    void lesson; void syncProgrammeAccess;
  });

  it("emails the team when a learner reports a lesson problem, once a day for automatic reports", async () => {
    const { createModule, createLesson } = await import("./helpers/factories.js");
    const course = await createCourse({ title: "Video Course", createdBy: admin.id });
    const lesson = await createLesson(await createModule(course), { videoUrl: "" });
    const learner = await createUser({ email: "reporter@example.com" });
    const token = signTokenFor(learner);
    sent.length = 0;
    const first = await request(app).post("/api/feedback/lesson-problem").set(auth(token)).send({ lessonId: lesson.id, automatic: true });
    assert.equal(first.status, 201);
    const again = await request(app).post("/api/feedback/lesson-problem").set(auth(token)).send({ lessonId: lesson.id, automatic: true });
    assert.equal(again.body.message, "Already reported");
    const written = await request(app).post("/api/feedback/lesson-problem").set(auth(token)).send({ lessonId: lesson.id, message: "The video area is blank on my phone." });
    assert.equal(written.status, 201);
    const notes = sent.filter((m) => /Lesson video not showing|reported a problem/.test(m.subject));
    assert.equal(notes.length, 2);
    assert.match(notes[1].html, /The video area is blank on my phone/);
    assert.match(notes[0].html, /Lesson has a video/);
    const anon = await request(app).post("/api/feedback/lesson-problem").send({ lessonId: lesson.id });
    assert.equal(anon.status, 401);
  });
});

describe("Confirmed webinar details", () => {
  it("fills only the empty details", async () => {
    const { fillConfirmedWebinar, webinarDetails } = await import("../routes/webinar.js");
    const { setSetting } = await import("../models/SiteSetting.js");
    await setSetting("webinar.date", "");
    await setSetting("webinar.host", "Someone Else");
    const filled = await fillConfirmedWebinar();
    assert.ok(filled.includes("date"));
    const d = await webinarDetails();
    assert.equal(d.date, "Wednesday, 6 January 2027");
    assert.equal(d.time, "2:00 PM");
    assert.equal(d.host, "Someone Else");
    assert.deepEqual(await fillConfirmedWebinar(), []);
  });
});
