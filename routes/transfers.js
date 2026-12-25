import express from "express";
import crypto from "crypto";
import TransferClaim from "../models/TransferClaim.js";
import Programme from "../models/Programme.js";
import ProgrammeEnrollment from "../models/ProgrammeEnrollment.js";
import Course from "../models/Course.js";
import Enrollment from "../models/Enrollment.js";
import User from "../models/User.js";
import { protect, strictAdminOnly } from "../middleware/auth.js";
import { memoryUpload } from "../middleware/uploads.js";
import { uploadFile, getFileUrl } from "../config/storage.js";
import {
  adminEnrolLearner,
  creditProgrammePayment,
  findOrCreateLearner,
  notifyAfterPayment,
} from "../services/programmes.js";
import * as notify from "../services/notifications.js";
import { BANK_DETAILS } from "../services/bankTransfer.js";
import BookPreorder from "../models/BookPreorder.js";
import { PRICE_PER_COPY_NGN, applyPreorderPaystackResult } from "./preorders.js";

/**
 * Bank transfers, for people whose Paystack payment does not go through.
 * They pay into the school's account and send the receipt from the Join page; the
 * team checks the money arrived and clicks Approve, which onboards them exactly
 * like a Paystack payment (account, access and welcome email).
 */
import { readSponsorChoice } from "./sponsorships.js";
import { createSponsorOrder, fulfilSponsorOrder, findPackage } from "../services/sponsorship.js";

const router = express.Router();

const receiptUpload = memoryUpload({
  fileSize: 8 * 1024 * 1024,
  allowed: ["image/", "application/pdf"],
  label: "receipt",
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const idsOf = (claim) => (claim.courseIds?.length ? claim.courseIds : claim.courseId ? [claim.courseId] : []);
const OPTION = { full: "full payment", instalment: "instalment" };

const BOOK_TITLE = "Money on the Table";
const naira = (n) => `₦${Math.round(Number(n)).toLocaleString("en-NG")}`;

/** Who the payment is for: the sponsored people, or the payer themselves. */
const beneficiaries = (claim) =>
  claim.people?.length ? claim.people : [{ name: claim.name, email: claim.email, phone: claim.phone }];
const forWhom = (claim) =>
  claim.people?.length ? ` for ${claim.people.length} ${claim.people.length === 1 ? "person" : "people"}` : "";

/** Reads and checks the sponsored people sent with the form (a JSON list). */
function readPeople(raw) {
  if (!raw) return [];
  let list;
  try {
    list = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
  if (!Array.isArray(list) || list.length < 1 || list.length > 20) return null;
  const people = list.map((p) => ({
    name: String(p?.name || "").trim().slice(0, 200),
    email: String(p?.email || "").trim().toLowerCase().slice(0, 200),
    phone: String(p?.phone || "").trim().slice(0, 50),
  }));
  if (people.some((p) => !p.name || !EMAIL_RE.test(p.email) || !p.phone)) return null;
  if (new Set(people.map((p) => p.email)).size !== people.length) return null;
  return people;
}

function sponsorshipText(claim, packName) {
  return `Sponsorship: ${claim.seats} ${packName || claim.sponsorPackage} ${claim.seats === 1 ? "place" : "places"} for ${claim.organisation}`;
}

async function describe(claim) {
  if (claim.payingFor === "sponsorship") {
    return sponsorshipText(claim, (await findPackage(claim.sponsorPackage))?.name);
  }
  if (claim.payingFor === "book") {
    return `${BOOK_TITLE} (${claim.bookQuantity} ${claim.bookQuantity === 1 ? "copy" : "copies"})`;
  }
  if (claim.payingFor === "course") {
    const ids = idsOf(claim);
    const courses = ids.length ? await Course.findAll({ where: { id: ids }, attributes: ["title"] }) : [];
    return (courses.length ? courses.map((c) => c.title).join(", ") : "a course") + forWhom(claim);
  }
  const programme = await Programme.findOne({ where: { slug: claim.programmeSlug } });
  const name = programme ? programme.name : "the Hybrid Programme";
  return (OPTION[claim.option] ? `${name} (${OPTION[claim.option]})` : name) + forWhom(claim);
}

// GET /api/transfers/bank-details — PUBLIC: the account to pay into.
router.get("/bank-details", (_req, res) => {
  res.json(BANK_DETAILS);
});

// POST /api/transfers — PUBLIC: someone who paid by transfer sends their receipt.
router.post("/", receiptUpload.single("receipt"), async (req, res, next) => {
  try {
    const { name, email, phone, payingFor = "programme", programmeSlug, option, amount, paidOn, note, quantity, deliveryDetails } =
      req.body || {};
    // One course id, or several (sent as repeated fields or a comma-separated list).
    const courseIds = [...new Set([req.body?.courseIds, req.body?.courseId].flat().filter(Boolean)
      .flatMap((v) => String(v).split(",")).map((v) => v.trim()).filter(Boolean))];
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (!String(name || "").trim() || !EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: "Please enter your full name and a valid email address." });
    }
    if (!String(phone || "").trim()) {
      return res.status(400).json({ error: "Please enter your phone number." });
    }
    // The amount is worked out from what they chose. Only an instalment can be more than
    // the set figure (paying ahead), never less, and never more than the full price.
    const typed = Math.round(Number(String(amount || "").replace(/[^\d.]/g, "")));
    let paid;
    let copies = 0;
    // Sponsoring: the amount covers every person on the list (books use copies instead).
    const people = payingFor === "book" || payingFor === "sponsorship" ? [] : readPeople(req.body?.people);
    let sponsor = null;
    if (people === null) {
      return res.status(400).json({
        error: "Please give a full name, a phone number and a different, valid email address for each person you are paying for (up to 20).",
      });
    }
    const count = people.length || 1;
    if (payingFor === "programme") {
      const programme = await Programme.findOne({ where: { slug: programmeSlug || "" } });
      if (!programme || !OPTION[option]) {
        return res.status(400).json({ error: "Please choose the programme and how you paid (in full or an instalment)." });
      }
      const price = Number(programme.price);
      if (option === "full") {
        paid = price * count;
      } else {
        const minimum = Math.round(price / programme.instalmentCount) * count;
        if (!Number.isFinite(typed) || typed < minimum) {
          return res.status(400).json({
            error: `An instalment must be at least ${naira(minimum)}${count > 1 ? ` for ${count} people` : ""}.`,
          });
        }
        if (typed > price * count) {
          return res.status(400).json({ error: `The most you can pay is the full ${naira(price * count)}.` });
        }
        paid = typed;
      }
    } else if (payingFor === "course") {
      const found = courseIds.length ? await Course.findAll({ where: { id: courseIds }, attributes: ["id", "price"] }) : [];
      if (!courseIds.length || found.length !== courseIds.length) {
        return res.status(400).json({ error: "Please choose the course or courses you paid for." });
      }
      paid = found.reduce((n, c) => n + Number(c.price || 0), 0) * count;
    } else if (payingFor === "sponsorship") {
      sponsor = await readSponsorChoice({
        package: req.body?.sponsorPackage,
        seats: req.body?.seats,
        organisation: req.body?.organisation,
        contactName: name,
        email: cleanEmail,
        phone,
      });
      if (sponsor.error) return res.status(400).json({ error: sponsor.error });
      paid = sponsor.pack.price * sponsor.seats;
    } else if (payingFor === "book") {
      copies = Math.max(1, Math.min(100, parseInt(quantity, 10) || 1));
      if (!String(deliveryDetails || "").trim()) {
        return res.status(400).json({ error: "Please tell us where to deliver your book." });
      }
      paid = copies * PRICE_PER_COPY_NGN;
    } else {
      return res.status(400).json({ error: "Please choose what you paid for." });
    }
    if (!(paid > 0)) return res.status(400).json({ error: "Please choose what you paid for." });
    if (!paidOn || Number.isNaN(Date.parse(paidOn))) {
      return res.status(400).json({ error: "Please enter the date you made the transfer." });
    }
    if (!req.file) {
      return res.status(400).json({ error: "Please attach your payment receipt (a photo, screenshot or PDF)." });
    }

    const file = await uploadFile(req.file, "lms/transfer-receipts");
    const claim = await TransferClaim.create({
      name: String(name).trim(),
      email: cleanEmail,
      phone: String(phone).trim(),
      payingFor,
      programmeSlug: payingFor === "programme" ? programmeSlug : null,
      courseId: payingFor === "course" ? courseIds[0] : null,
      courseIds: payingFor === "course" ? courseIds : [],
      option: payingFor === "programme" && OPTION[option] ? option : "",
      bookQuantity: copies,
      people,
      deliveryDetails: payingFor === "book" ? String(deliveryDetails).slice(0, 2000) : "",
      sponsorPackage: sponsor ? sponsor.pack.key : null,
      seats: sponsor ? sponsor.seats : 0,
      organisation: sponsor ? sponsor.organisation : "",
      amount: paid,
      paidOn: paidOn || null,
      note: String(note || "").slice(0, 2000),
      receiptUrl: file.url,
      receiptFileId: file.id,
    });

    const item = await describe(claim);
    await notify.transferReceived({ claim, item });
    await notify.teamNote({
      subject: `Bank transfer receipt from ${claim.name}`,
      intro: "Someone has paid by bank transfer and sent their receipt. Check the money has arrived, then approve it.",
      rows: [
        ["Name", claim.name],
        ["Email", claim.email],
        ["Phone", claim.phone],
        ["Paying for", item],
        ["Amount", naira(claim.amount)],
        ["Deliver to", claim.deliveryDetails],
        ["Paying for", people.length ? people.map((p) => `${p.name} (${p.email})`).join(", ") : ""],
        ["Paid on", claim.paidOn || ""],
        ["Note", claim.note],
      ],
      action: "Open Bank transfers in the admin, check the receipt and click Approve.",
      link: { href: "/dashboard/bank-transfers", label: "Open bank transfers" },
    });

    res.status(201).json({
      message: "Thank you. We have received your receipt and will confirm your payment within one working day.",
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/transfers/admin — every receipt, newest first.
router.get("/admin", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const claims = await TransferClaim.findAll({ order: [["createdAt", "DESC"]], limit: 500 });
    const courseIds = [...new Set(claims.flatMap(idsOf))];
    const courses = courseIds.length
      ? await Course.findAll({ where: { id: courseIds }, attributes: ["id", "title"] })
      : [];
    const programmes = await Programme.findAll({ attributes: ["slug", "name"] });
    res.json(
      await Promise.all(
        claims.map(async (c) => ({
          ...c.toJSON(),
          receiptUrl: await getFileUrl(c.receiptFileId, c.receiptUrl),
          item:
            c.payingFor === "sponsorship"
              ? sponsorshipText(c, (await findPackage(c.sponsorPackage))?.name)
              : c.payingFor === "book"
              ? `${BOOK_TITLE} (${c.bookQuantity} ${c.bookQuantity === 1 ? "copy" : "copies"})`
              : c.payingFor === "course"
              ? (idsOf(c).map((id) => courses.find((x) => x.id === id)?.title).filter(Boolean).join(", ") || "A course") +
                forWhom(c)
              : `${programmes.find((x) => x.slug === c.programmeSlug)?.name || "Hybrid Programme"}${
                  OPTION[c.option] ? ` (${OPTION[c.option]})` : ""
                }${forWhom(c)}`,
        })),
      ),
    );
  } catch (err) {
    next(err);
  }
});

// POST /api/transfers/admin/:id/approve — the money has arrived: onboard them.
router.post("/admin/:id/approve", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const claim = await TransferClaim.findByPk(req.params.id);
    if (!claim) return res.status(404).json({ error: "Not found" });
    if (claim.status !== "pending") {
      return res.status(409).json({ error: `This receipt was already ${claim.status}.` });
    }
    const amount = Math.round(Number(req.body?.amount || claim.amount));
    const item = await describe(claim);

    if (claim.payingFor === "sponsorship") {
      const pack = await findPackage(claim.sponsorPackage);
      if (!pack) return res.status(404).json({ error: "That package no longer exists." });
      const order = await createSponsorOrder({
        pack,
        seats: claim.seats,
        organisation: claim.organisation,
        contactName: claim.name,
        email: claim.email,
        phone: claim.phone,
        prefix: "spons-transfer",
      });
      await order.update({ amount });
      await fulfilSponsorOrder(order, { channel: "bank_transfer", paidAt: claim.paidOn ? new Date(claim.paidOn) : new Date() });
    } else if (claim.payingFor === "book") {
      const preorder = await BookPreorder.create({
        fullName: claim.name,
        email: claim.email,
        whatsapp: claim.phone,
        quantity: claim.bookQuantity || 1,
        deliveryDetails: claim.deliveryDetails,
        reference: `transfer-${claim.id}`,
        amount,
        metadata: { source: "bank_transfer", transferClaimId: claim.id },
      });
      await applyPreorderPaystackResult(preorder, { status: "success", channel: "bank_transfer", paid_at: claim.paidOn || undefined });
    } else if (claim.payingFor === "course") {
      const courses = await Course.findAll({ where: { id: idsOf(claim) } });
      if (!courses.length) return res.status(404).json({ error: "Those courses no longer exist." });
      for (const person of beneficiaries(claim)) {
        const { user } = await findOrCreateLearner({ email: person.email, name: person.name });
        for (const course of courses) {
          const [, created] = await Enrollment.findOrCreate({
            where: { userId: user.id, courseId: course.id },
            defaults: { userId: user.id, courseId: course.id },
          });
          if (created) await notify.courseEnrolled({ user, course, via: "admin" });
        }
      }
    } else {
      const programme = await Programme.findOne({ where: { slug: claim.programmeSlug } });
      if (!programme) return res.status(404).json({ error: "That programme no longer exists." });
      const people = beneficiaries(claim);
      // The payment is shared equally; any odd naira goes to the first person.
      const share = Math.floor(amount / people.length);
      for (const [i, person] of people.entries()) {
        const personAmount = i === 0 ? amount - share * (people.length - 1) : share;
        const existingUser = await User.findOne({ where: { email: person.email } });
        const pe = existingUser
          ? await ProgrammeEnrollment.findOne({ where: { userId: existingUser.id, programmeId: programme.id } })
          : null;
        const note = `Bank transfer${claim.people?.length ? ` sponsored by ${claim.name} (${claim.email})` : ""}, approved from receipt ${claim.id}`;
        if (pe && Number(pe.amountPaid) > 0) {
          // Already on the programme: this transfer is another instalment.
          const result = await creditProgrammePayment({
            pe,
            programme,
            reference: `transfer-${claim.id}-${i}`,
            kind: "transfer",
            amount: personAmount,
            paidAt: claim.paidOn ? new Date(claim.paidOn) : new Date(),
            recordedBy: req.user.id,
            note,
          });
          await notifyAfterPayment({ user: existingUser, programme, result, amount: personAmount });
        } else {
          await adminEnrolLearner({
            name: person.name,
            email: person.email,
            phone: person.phone,
            programmeSlug: claim.programmeSlug,
            amountPaid: personAmount,
            paidAt: claim.paidOn || undefined,
            note,
            adminId: req.user.id,
          });
        }
      }
    }

    if (claim.people?.length) {
      await notify.sponsorConfirmed({ claim, item, people: claim.people });
    }

    await claim.update({
      status: "approved",
      amount,
      reviewedBy: req.user.id,
      reviewedAt: new Date(),
    });
    res.json({
      message:
        claim.payingFor === "sponsorship"
          ? `Done. ${claim.name} has been emailed a sponsor code for ${claim.seats} ${claim.seats === 1 ? "place" : "places"}.`
          : `${claim.name} is onboarded for ${item}. They have been emailed.`,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/transfers/admin/:id/reject — the money could not be matched.
router.post("/admin/:id/reject", protect, strictAdminOnly, async (req, res, next) => {
  try {
    const claim = await TransferClaim.findByPk(req.params.id);
    if (!claim) return res.status(404).json({ error: "Not found" });
    if (claim.status !== "pending") {
      return res.status(409).json({ error: `This receipt was already ${claim.status}.` });
    }
    const reason = String(req.body?.reason || "").slice(0, 1000);
    await claim.update({ status: "rejected", reviewNote: reason, reviewedBy: req.user.id, reviewedAt: new Date() });
    if (req.body?.emailPayer !== false) {
      await notify.transferRejected({ claim, item: await describe(claim), reason });
    }
    res.json({ message: `Marked as not confirmed.${req.body?.emailPayer !== false ? ` ${claim.name} has been emailed.` : ""}` });
  } catch (err) {
    next(err);
  }
});

export default router;
