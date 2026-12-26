import { before, after, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

// Emails are captured, not sent; uploaded receipts are "stored" in memory.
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
mock.module("../config/storage.js", {
  namedExports: {
    uploadFile: async (file, folder) => ({ url: `https://files.test/${folder}/${file.originalname}`, id: `${folder}/${file.originalname}` }),
    getFileUrl: async (_id, fallback) => fallback,
    deleteFile: async () => {},
    createUploadUrl: async () => ({}),
  },
});

const { setupTestDb, closeTestDb, app } = await import("./helpers/db.js");
const { createUser, createCourse, createModule, createLesson, signTokenFor } = await import("./helpers/factories.js");
const { ensureProgrammes } = await import("../services/programmes.js");
const TransferClaim = (await import("../models/TransferClaim.js")).default;
const ProgrammeEnrollment = (await import("../models/ProgrammeEnrollment.js")).default;
const Enrollment = (await import("../models/Enrollment.js")).default;
const User = (await import("../models/User.js")).default;

let admin;
let adminToken;
let paidCourse;
let freeCourse;

before(async () => {
  await setupTestDb();
  await ensureProgrammes();
  admin = await createUser({ role: "super-admin" });
  adminToken = signTokenFor(admin);
  paidCourse = await createCourse({ title: "Paid course", pricingType: "paid", price: 30000, createdBy: admin.id });
  freeCourse = await createCourse({ title: "The Eventpreneur: Free Class", createdBy: admin.id });
  await createLesson(await createModule(freeCourse));
});

after(async () => {
  await closeTestDb();
});

const receipt = Buffer.from("%PDF-1.4 receipt");

describe("Bank transfers", () => {
  it("shows the account to pay into", async () => {
    const res = await request(app).get("/api/transfers/bank-details");
    assert.equal(res.status, 200);
    assert.equal(res.body.accountNumber, "0066053700");
    assert.equal(res.body.bankName, "Access Bank");
  });

  it("refuses a receipt without the required details", async () => {
    const res = await request(app)
      .post("/api/transfers")
      .field("name", "Ada Obi")
      .field("email", "ada@example.com")
      .field("phone", "0803")
      .field("payingFor", "programme")
      .field("programmeSlug", "hybrid-3-month")
      .field("option", "full")
      .field("amount", "350000")
      .field("paidOn", "2026-12-21");
    assert.equal(res.status, 400);
    assert.match(res.body.error, /receipt/);
  });

  it("takes a receipt, emails the payer and the team, and onboards them on Approve", async () => {
    sent.length = 0;
    const res = await request(app)
      .post("/api/transfers")
      .field("name", "Ada Obi")
      .field("email", "Ada@Example.com")
      .field("phone", "08030000000")
      .field("payingFor", "programme")
      .field("programmeSlug", "hybrid-3-month")
      .field("option", "full")
      .field("amount", "₦350,000")
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "receipt.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.ok(sent.some((m) => m.to === "ada@example.com" && /receipt/.test(m.subject)));
    assert.ok(sent.some((m) => /Bank transfer receipt from Ada Obi/.test(m.subject)));

    const list = await request(app).get("/api/transfers/admin").set("Authorization", `Bearer ${adminToken}`);
    assert.equal(list.status, 200);
    const claim = list.body.find((c) => c.email === "ada@example.com");
    assert.equal(claim.status, "pending");
    assert.equal(claim.amount, 350000);

    sent.length = 0;
    const ok = await request(app)
      .post(`/api/transfers/admin/${claim.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const user = await User.findOne({ where: { email: "ada@example.com" } });
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: user.id } });
    assert.equal(Number(pe.amountPaid), 350000);
    assert.ok(sent.some((m) => m.to === "ada@example.com" && /Welcome/.test(m.subject)));
    assert.equal((await TransferClaim.findByPk(claim.id)).status, "approved");

    const again = await request(app)
      .post(`/api/transfers/admin/${claim.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(again.status, 409, "cannot be approved twice");
  });

  it("takes one receipt for several courses and enrols them in all of them", async () => {
    const second = await createCourse({ title: "Second paid course", pricingType: "paid", price: 20000, createdBy: admin.id });
    const res = await request(app)
      .post("/api/transfers")
      .field("name", "Dayo Bello")
      .field("email", "dayo@example.com")
      .field("phone", "0807")
      .field("payingFor", "course")
      .field("courseIds", paidCourse.id)
      .field("courseIds", second.id)
      .field("amount", "50000")
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.png", contentType: "image/png" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const list = await request(app).get("/api/transfers/admin").set("Authorization", `Bearer ${adminToken}`);
    const claim = list.body.find((c) => c.email === "dayo@example.com");
    assert.match(claim.item, /Paid course/);
    assert.match(claim.item, /Second paid course/);
    const ok = await request(app)
      .post(`/api/transfers/admin/${claim.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(ok.status, 200);
    const dayo = await User.findOne({ where: { email: "dayo@example.com" } });
    assert.equal(await Enrollment.count({ where: { userId: dayo.id } }), 2);
  });

  it("counts an instalment transfer as an instalment", async () => {
    const res = await request(app)
      .post("/api/transfers")
      .field("name", "Efe Ola")
      .field("email", "efe@example.com")
      .field("phone", "0808")
      .field("payingFor", "programme")
      .field("programmeSlug", "hybrid-3-month")
      .field("option", "instalment")
      .field("amount", "175000")
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 201);
    const list = await request(app).get("/api/transfers/admin").set("Authorization", `Bearer ${adminToken}`);
    const claim = list.body.find((c) => c.email === "efe@example.com");
    assert.match(claim.item, /instalment/);
    await request(app).post(`/api/transfers/admin/${claim.id}/approve`).set("Authorization", `Bearer ${adminToken}`);
    const efe = await User.findOne({ where: { email: "efe@example.com" } });
    const pe = await ProgrammeEnrollment.findOne({ where: { userId: efe.id } });
    assert.equal(Number(pe.amountPaid), 175000);
    assert.equal(pe.paymentMode, "instalment");
  });

  it("never takes less than an instalment, allows paying ahead, and never more than the full price", async () => {
    const send = (amount) =>
      request(app)
        .post("/api/transfers")
        .field("name", "Funmi Ade")
        .field("email", "funmi@example.com")
        .field("phone", "0809")
        .field("payingFor", "programme")
        .field("programmeSlug", "professional-year")
        .field("option", "instalment")
        .field("amount", amount)
        .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.pdf", contentType: "application/pdf" });
    const low = await send("100000");
    assert.equal(low.status, 400);
    assert.match(low.body.error, /at least ₦166,667/);
    const high = await send("600000");
    assert.equal(high.status, 400);
    assert.equal((await send("215000")).status, 201, "paying ahead is fine");
    const claim = await TransferClaim.findOne({ where: { email: "funmi@example.com" } });
    assert.equal(claim.amount, 215000);
  });

  it("uses the set price for a full payment or courses, whatever is typed", async () => {
    const res = await request(app)
      .post("/api/transfers")
      .field("name", "Gbenga Oke")
      .field("email", "gbenga@example.com")
      .field("phone", "0810")
      .field("payingFor", "programme")
      .field("programmeSlug", "professional-year")
      .field("option", "full")
      .field("amount", "100")
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 201);
    assert.equal((await TransferClaim.findOne({ where: { email: "gbenga@example.com" } })).amount, 500000);
  });

  it("takes a book payment and records the pre-order on Approve", async () => {
    const BookPreorder = (await import("../models/BookPreorder.js")).default;
    const noAddress = await request(app)
      .post("/api/transfers")
      .field("name", "Hauwa Musa").field("email", "hauwa@example.com").field("phone", "0811")
      .field("payingFor", "book").field("quantity", "2")
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.pdf", contentType: "application/pdf" });
    assert.equal(noAddress.status, 400);
    const res = await request(app)
      .post("/api/transfers")
      .field("name", "Hauwa Musa").field("email", "hauwa@example.com").field("phone", "0811")
      .field("payingFor", "book").field("quantity", "2").field("deliveryDetails", "12 Allen Avenue, Ikeja")
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 201);
    const claim = await TransferClaim.findOne({ where: { email: "hauwa@example.com" } });
    assert.equal(claim.amount, 30000);
    sent.length = 0;
    const ok = await request(app).post(`/api/transfers/admin/${claim.id}/approve`).set("Authorization", `Bearer ${adminToken}`);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const order = await BookPreorder.findOne({ where: { email: "hauwa@example.com" } });
    assert.equal(order.status, "success");
    assert.equal(order.quantity, 2);
    assert.equal(order.channel, "bank_transfer");
  });

  it("lets a sponsor pay for several people, and onboards each of them", async () => {
    const people = [
      { name: "Ife One", email: "ife1@example.com", phone: "0815" },
      { name: "Ife Two", email: "ife2@example.com", phone: "0812" },
    ];
    const bad = await request(app)
      .post("/api/transfers")
      .field("name", "Sponsor Sam").field("email", "sam@example.com").field("phone", "0813")
      .field("payingFor", "programme").field("programmeSlug", "hybrid-3-month").field("option", "instalment")
      .field("amount", "175000").field("people", JSON.stringify(people))
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.pdf", contentType: "application/pdf" });
    assert.equal(bad.status, 400, "one instalment is not enough for two people");
    assert.match(bad.body.error, /₦350,000 for 2 people/);

    const res = await request(app)
      .post("/api/transfers")
      .field("name", "Sponsor Sam").field("email", "sam@example.com").field("phone", "0813")
      .field("payingFor", "programme").field("programmeSlug", "hybrid-3-month").field("option", "full")
      .field("people", JSON.stringify(people))
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const claim = await TransferClaim.findOne({ where: { email: "sam@example.com" } });
    assert.equal(claim.amount, 700000);

    const list = await request(app).get("/api/transfers/admin").set("Authorization", `Bearer ${adminToken}`);
    assert.match(list.body.find((c) => c.id === claim.id).item, /for 2 people/);

    sent.length = 0;
    const ok = await request(app).post(`/api/transfers/admin/${claim.id}/approve`).set("Authorization", `Bearer ${adminToken}`);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    for (const p of people) {
      const user = await User.findOne({ where: { email: p.email } });
      const pe = await ProgrammeEnrollment.findOne({ where: { userId: user.id } });
      assert.equal(Number(pe.amountPaid), 350000);
      assert.ok(sent.some((m) => m.to === p.email && /Welcome/.test(m.subject)));
    }
    assert.ok(sent.some((m) => m.to === "sam@example.com" && /sponsorship is confirmed/.test(m.subject)));
    assert.equal(await User.count({ where: { email: "sam@example.com" } }), 0, "the sponsor does not get an account");
  });

  it("refuses sponsored people without a valid email", async () => {
    const res = await request(app)
      .post("/api/transfers")
      .field("name", "Sponsor Sue").field("email", "sue@example.com").field("phone", "0814")
      .field("payingFor", "course").field("courseIds", paidCourse.id)
      .field("people", JSON.stringify([{ name: "No Email", email: "" }]))
      .field("paidOn", "2026-12-21")
      .attach("receipt", receipt, { filename: "r.pdf", contentType: "application/pdf" });
    assert.equal(res.status, 400);
  });

  it("enrols a course payer on Approve, and emails a rejection with the reason", async () => {
    const a = await TransferClaim.create({
      name: "Bola Ade", email: "bola@example.com", phone: "0805", payingFor: "course",
      courseId: paidCourse.id, amount: 30000,
    });
    const ok = await request(app)
      .post(`/api/transfers/admin/${a.id}/approve`)
      .set("Authorization", `Bearer ${adminToken}`);
    assert.equal(ok.status, 200);
    const bola = await User.findOne({ where: { email: "bola@example.com" } });
    assert.ok(await Enrollment.findOne({ where: { userId: bola.id, courseId: paidCourse.id } }));

    const b = await TransferClaim.create({
      name: "Chi Eze", email: "chi@example.com", phone: "0806", payingFor: "programme",
      programmeSlug: "hybrid-3-month", amount: 175000,
    });
    sent.length = 0;
    const no = await request(app)
      .post(`/api/transfers/admin/${b.id}/reject`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "We could not find the transfer." });
    assert.equal(no.status, 200);
    assert.ok(sent.some((m) => m.to === "chi@example.com" && /could not find the transfer/.test(m.html)));
  });

  it("keeps the admin list for admins only", async () => {
    const learner = await createUser({ role: "user" });
    const res = await request(app).get("/api/transfers/admin").set("Authorization", `Bearer ${signTokenFor(learner)}`);
    assert.equal(res.status, 403);
  });
});

describe("Free class feedback", () => {
  it("asks for feedback before the certificate, then issues it", async () => {
    const learner = await createUser({ role: "user", email: "learner@example.com" });
    const token = signTokenFor(learner);
    await Enrollment.create({ userId: learner.id, courseId: freeCourse.id, isCompleted: true, completedAt: new Date() });

    const first = await request(app)
      .post("/api/certificates/issue")
      .set("Authorization", `Bearer ${token}`)
      .send({ courseId: freeCourse.id });
    assert.equal(first.status, 428);
    assert.equal(first.body.needsFeedback, true);

    const missing = await request(app)
      .post(`/api/feedback/${freeCourse.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ rating: 5, mostUseful: "Pricing", improve: "", recommend: "Yes", readyForMore: "yes" });
    assert.equal(missing.status, 400, "the three questions are required");

    const nil = await request(app)
      .post(`/api/feedback/${freeCourse.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ rating: 5, mostUseful: "NIL", improve: "NIL", recommend: "Yes", readyForMore: "yes" });
    assert.equal(nil.status, 400);
    assert.match(nil.body.error, /full sentence/);

    const short = await request(app)
      .post(`/api/feedback/${freeCourse.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        rating: 5,
        mostUseful: "Before this course, I guessed. Now, I plan.",
        improve: "This course would be even better if it had more examples from real weddings and a budget template.",
        recommend: "I would recommend this course to new planners because it is practical, clear and easy to follow.",
        readyForMore: "yes",
      });
    assert.equal(short.status, 400);
    assert.equal(short.body.field, "mostUseful");
    assert.match(short.body.error, /at least 8 words/);

    const dots = await request(app)
      .post(`/api/feedback/${freeCourse.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        rating: 5,
        mostUseful: "Before this course, I … Now, I …",
        improve: "This course would be even better if it had more examples from real weddings and a budget template.",
        recommend: "I would recommend this course to new planners because it is practical, clear and easy to follow.",
        readyForMore: "yes",
      });
    assert.equal(dots.status, 400);

    sent.length = 0;
    const given = await request(app)
      .post(`/api/feedback/${freeCourse.id}`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        rating: 5,
        mostUseful: "Before this course, I priced events by guessing. Now, I build a budget with a profit margin before I quote.",
        improve: "This course would be even better if it had more examples from real weddings and a budget template.",
        recommend: "I would recommend this course to new planners because it is practical, clear and easy to follow.",
        readyForMore: "yes",
        comments: "",
      });
    assert.equal(given.status, 201);
    assert.ok(sent.some((m) => /ready for more courses/.test(m.subject)), "the team hears about a warm lead");

    const cert = await request(app)
      .post("/api/certificates/issue")
      .set("Authorization", `Bearer ${token}`)
      .send({ courseId: freeCourse.id });
    assert.equal(cert.status, 201);

    const admin = await request(app).get("/api/feedback/admin").set("Authorization", `Bearer ${adminToken}`);
    assert.equal(admin.body[0].user.email, "learner@example.com");
    assert.equal(admin.body[0].readyLabel, "Yes, I am ready");
  });
});
