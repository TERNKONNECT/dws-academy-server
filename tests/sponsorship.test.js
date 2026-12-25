import { before, after, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";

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
// Paystack: every payment "succeeds" for the amount it was started with.
const started = new Map();
const realPaystack = await import("../config/paystack.js");
mock.module("../config/paystack.js", {
  namedExports: {
    ...realPaystack,
    initializePaystackTransaction: async (payload) => {
      started.set(payload.reference, payload.amount);
      return { authorization_url: `https://paystack.test/${payload.reference}` };
    },
    verifyPaystackTransaction: async (reference) => ({
      status: "success",
      amount: started.get(reference),
      channel: "bank_transfer",
      paid_at: new Date().toISOString(),
    }),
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
const { createUser, createCourse, signTokenFor } = await import("./helpers/factories.js");
const { ensureProgrammes } = await import("../services/programmes.js");
const Coupon = (await import("../models/Coupon.js")).default;
const SponsorOrder = (await import("../models/SponsorOrder.js")).default;
const Enrollment = (await import("../models/Enrollment.js")).default;

let adminToken;
const paid = [];

before(async () => {
  await setupTestDb();
  await ensureProgrammes();
  const admin = await createUser({ role: "super-admin" });
  adminToken = signTokenFor(admin);
  for (let i = 1; i <= 4; i += 1) {
    paid.push(await createCourse({ title: `Course ${i}`, pricingType: "paid", price: 30000, createdBy: admin.id }));
  }
  await createCourse({ title: "The Eventpreneur: Free Class", createdBy: admin.id });
});

after(async () => {
  await closeTestDb();
});

const sponsor = { organisation: "Lagos Youth Fund", contactName: "Tunde Bello", email: "tunde@example.org", phone: "0803" };

describe("Sponsors paying for places", () => {
  it("lists the Futures Scholarship packages with their prices", async () => {
    const res = await request(app).get("/api/sponsorships/packages");
    const byKey = Object.fromEntries(res.body.packages.map((p) => [p.key, p.price]));
    assert.equal(byKey.starter, 90000);
    assert.equal(byKey["hybrid-3-month"], 350000);
    assert.equal(byKey["professional-year"], 500000);
  });

  it("needs every detail", async () => {
    const res = await request(app).post("/api/sponsorships/checkout").send({ package: "starter", seats: 10 });
    assert.equal(res.status, 400);
  });

  it("charges seats × price on Paystack, then emails a code with that many places", async () => {
    const res = await request(app)
      .post("/api/sponsorships/checkout")
      .send({ ...sponsor, package: "hybrid-3-month", seats: 10 });
    assert.equal(res.status, 200);
    assert.equal(res.body.amount, 3500000);
    assert.equal(started.get(res.body.reference), 350000000);

    sent.length = 0;
    const back = await request(app).get(`/api/sponsorships/verify/${res.body.reference}`);
    assert.equal(back.body.status, "paid");
    const order = await SponsorOrder.findOne({ where: { reference: res.body.reference } });
    const coupon = await Coupon.findByPk(order.couponId);
    assert.equal(coupon.seats, 10);
    assert.equal(coupon.programmeSlug, "hybrid-3-month");
    assert.ok(sent.some((m) => m.to === sponsor.email && m.html.includes(coupon.code)));
    assert.ok(sent.some((m) => /Sponsorship paid: Lagos Youth Fund, 10 places/.test(m.subject)));

    // A second confirmation (the webhook) changes nothing.
    sent.length = 0;
    await request(app).get(`/api/sponsorships/verify/${res.body.reference}`);
    assert.equal(sent.length, 0);
    assert.equal(await Coupon.count({ where: { sponsor: sponsor.organisation } }), 1);
  });

  it("makes a Starter code where each person picks any 3 paid courses", async () => {
    const res = await request(app).post("/api/sponsorships/checkout").send({ ...sponsor, package: "starter", seats: 2 });
    await request(app).get(`/api/sponsorships/verify/${res.body.reference}`);
    const order = await SponsorOrder.findOne({ where: { reference: res.body.reference } });
    const coupon = await Coupon.findByPk(order.couponId);
    assert.equal(coupon.appliesTo, "starter");

    const check = await request(app).post("/api/coupons/check").send({ code: coupon.code });
    assert.equal(check.body.courseChoices, 3);
    assert.equal(check.body.courses.length, 4, "paid courses only, not the free class");

    const learner = await createUser({ email: "starter.learner@example.com" });
    const token = signTokenFor(learner);
    const two = await request(app).post("/api/coupons/redeem").set("Authorization", `Bearer ${token}`).send({ code: coupon.code, courseIds: [paid[0].id, paid[1].id] });
    assert.equal(two.status, 400);
    const ok = await request(app)
      .post("/api/coupons/redeem")
      .set("Authorization", `Bearer ${token}`)
      .send({ code: coupon.code, courseIds: [paid[0].id, paid[1].id, paid[2].id] });
    assert.equal(ok.status, 200);
    assert.equal(await Enrollment.count({ where: { userId: learner.id } }), 3);
  });

  it("takes a sponsorship by bank transfer and sends the code when the team approves", async () => {
    const res = await request(app)
      .post("/api/transfers")
      .field("name", sponsor.contactName)
      .field("email", "foundation@example.org")
      .field("phone", sponsor.phone)
      .field("payingFor", "sponsorship")
      .field("sponsorPackage", "professional-year")
      .field("seats", "4")
      .field("organisation", "Ada Foundation")
      .field("paidOn", "2026-12-24")
      .attach("receipt", Buffer.from("%PDF-1.4"), "receipt.pdf");
    assert.equal(res.status, 201);
    const list = await request(app).get("/api/transfers/admin").set("Authorization", `Bearer ${adminToken}`);
    const claim = list.body.find((c) => c.email === "foundation@example.org");
    assert.equal(claim.amount, 2000000);
    assert.match(claim.item, /4 Professional Year places for Ada Foundation/);
    sent.length = 0;
    const ok = await request(app).post(`/api/transfers/admin/${claim.id}/approve`).set("Authorization", `Bearer ${adminToken}`);
    assert.equal(ok.status, 200);
    const coupon = await Coupon.findOne({ where: { sponsor: "Ada Foundation" } });
    assert.equal(coupon.seats, 4);
    assert.ok(sent.some((m) => m.to === "foundation@example.org" && m.html.includes(coupon.code)));
  });
});
