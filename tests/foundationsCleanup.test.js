import { before, after, describe, it } from "node:test";
import assert from "node:assert/strict";

const { setupTestDb, closeTestDb } = await import("./helpers/db.js");
const { createUser, createCourse } = await import("./helpers/factories.js");
const { ensureProgrammes } = await import("../services/programmes.js");
const { removeUnpaidFoundations } = await import("../services/foundationsCleanup.js");
const Enrollment = (await import("../models/Enrollment.js")).default;
const Payment = (await import("../models/Payment.js")).default;
const TransferClaim = (await import("../models/TransferClaim.js")).default;
const ProgrammeEnrollment = (await import("../models/ProgrammeEnrollment.js")).default;
const Programme = (await import("../models/Programme.js")).default;
const Certificate = (await import("../models/Certificate.js")).default;
const LessonProgress = (await import("../models/LessonProgress.js")).default;
const { default: Coupon, CouponRedemption } = await import("../models/Coupon.js");
const { getSetting } = await import("../models/SiteSetting.js");

before(async () => {
  await setupTestDb();
  await ensureProgrammes();
});
after(closeTestDb);

describe("Foundations clean-up (one-off, 26 Dec 2026)", () => {
  it("removes only people who did not pay, cancels their certificate, keeps everyone else, runs once", async () => {
    const admin = await createUser({ role: "super-admin", email: "fc.admin@example.com" });
    const foundations = await createCourse({
      title: "Foundations of the Event Industry", programmeModule: 1, pricingType: "paid", price: 30000, createdBy: admin.id,
    });
    const other = await createCourse({ title: "Another course", createdBy: admin.id });
    const mk = async (email) => {
      const u = await createUser({ email, name: email.split("@")[0] });
      const e = await Enrollment.create({ userId: u.id, courseId: foundations.id });
      return { u, e };
    };
    const paystack = await mk("paystack@example.com");
    await Payment.create({
      userId: paystack.u.id, courseId: foundations.id, reference: "ref-1", accessCode: "a", authorizationUrl: "https://x",
      amount: 30000, currency: "NGN", status: "success", paidAt: new Date(), channel: "card", gatewayResponse: "ok",
      paystackTransactionId: "1", metadata: {},
    });
    const transfer = await mk("transfer@example.com");
    await TransferClaim.create({
      name: "T", email: "Transfer@Example.com", payingFor: "course", courseIds: [foundations.id], amount: 30000, status: "approved",
    });
    const prog = await mk("programme@example.com");
    const programme = await Programme.findOne();
    await ProgrammeEnrollment.create({ userId: prog.u.id, programmeId: programme.id, status: "active", amount: 350000 }).catch(async () =>
      ProgrammeEnrollment.create({ userId: prog.u.id, programmeId: programme.id, status: "active" }),
    );
    const byAdmin = await mk("byadmin@example.com");
    await byAdmin.e.update({ enrolledBy: admin.id });
    const sponsored = await mk("sponsored@example.com");
    const coupon = await Coupon.create({ code: "SPONSOR-T", appliesTo: "course", courseId: foundations.id, seats: 1 });
    await CouponRedemption.create({ couponId: coupon.id, userId: sponsored.u.id });
    const free = await mk("free@example.com");
    await free.e.update({ isCompleted: true });
    await Certificate.create({
      certificateId: "SOEA-TEST1", userId: free.u.id, courseId: foundations.id, studentName: "free", courseName: foundations.title,
    });
    const free2 = await mk("free2@example.com");
    await Enrollment.create({ userId: free2.u.id, courseId: other.id });

    const preview = await removeUnpaidFoundations({ dryRun: true });
    assert.equal(preview.removed, 2);

    const res = await removeUnpaidFoundations();
    assert.equal(res.removed, 2);
    assert.equal(res.kept, 5);
    assert.equal(res.certificatesCancelled, 1);
    const left = (await Enrollment.findAll({ where: { courseId: foundations.id } })).map((e) => e.userId).sort();
    assert.deepEqual(left, [paystack.u.id, transfer.u.id, prog.u.id, byAdmin.u.id, sponsored.u.id].sort());
    assert.equal(await Certificate.count({ where: { userId: free.u.id } }), 0);
    assert.equal(await Enrollment.count({ where: { userId: free2.u.id, courseId: other.id } }), 1, "other courses untouched");
    assert.equal(await LessonProgress.count({ where: { enrollmentId: free.e.id } }), 0);
    const record = JSON.parse(await getSetting("cleanup.foundations.removed"));
    assert.equal(record.people.length, 2);

    const again = await removeUnpaidFoundations();
    assert.equal(again.skipped, "already done");
  });
});
