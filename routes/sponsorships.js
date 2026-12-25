import express from "express";
import SponsorOrder from "../models/SponsorOrder.js";
import { protect, adminOnly } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { initializePaystackTransaction, verifyPaystackTransaction } from "../config/paystack.js";
import { appUrl } from "../config/email.js";
import {
  MAX_SEATS,
  createSponsorOrder,
  findPackage,
  fulfilSponsorOrder,
  sponsorPackages,
} from "../services/sponsorship.js";

/**
 * Sponsors paying for places straight from the Partner with us page. Paystack
 * references start "spons-" so the shared webhook can route them here.
 */
const router = express.Router();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const limiter = rateLimit({
  name: "sponsor-checkout",
  windowMs: 10 * 60 * 1000,
  limit: 20,
  message: "Too many attempts. Wait a few minutes and try again.",
});

const clean = (v, max = 200) => String(v ?? "").trim().slice(0, max);

/** Checks a sponsor's choice and details; returns { error } or the cleaned values. */
export async function readSponsorChoice(body) {
  const pack = await findPackage(String(body?.package || ""));
  if (!pack) return { error: "Please choose a package." };
  const seats = parseInt(body?.seats, 10);
  if (!Number.isInteger(seats) || seats < 1 || seats > MAX_SEATS) {
    return { error: `Please enter how many people you are sponsoring (1 to ${MAX_SEATS}).` };
  }
  const details = {
    organisation: clean(body?.organisation),
    contactName: clean(body?.contactName),
    email: clean(body?.email).toLowerCase(),
    phone: clean(body?.phone, 40),
  };
  if (Object.values(details).some((v) => !v)) {
    return { error: "Please fill in your organisation, name, email address and phone number." };
  }
  if (!EMAIL_RE.test(details.email)) return { error: "Please enter a valid email address." };
  return { pack, seats, ...details };
}

// GET /api/sponsorships/packages
router.get("/packages", async (_req, res, next) => {
  try {
    res.json({ packages: await sponsorPackages(), maxSeats: MAX_SEATS });
  } catch (err) {
    next(err);
  }
});

// POST /api/sponsorships/checkout — { package, seats, organisation, contactName, email, phone }
router.post("/checkout", limiter, async (req, res, next) => {
  try {
    const choice = await readSponsorChoice(req.body);
    if (choice.error) return res.status(400).json({ error: choice.error });
    const order = await createSponsorOrder(choice);
    const init = await initializePaystackTransaction({
      email: order.email,
      amount: order.amount * 100,
      currency: "NGN",
      reference: order.reference,
      callback_url: appUrl(`/partners?sponsorship=${encodeURIComponent(order.reference)}`),
      metadata: {
        kind: "sponsorship",
        organisation: order.organisation,
        package: order.package,
        seats: order.seats,
      },
    });
    res.json({ reference: order.reference, authorizationUrl: init.authorization_url, amount: order.amount });
  } catch (err) {
    next(err);
  }
});

/** Confirms a Paystack sponsorship payment and makes the code (also used by the webhook). */
export async function confirmSponsorPayment(reference) {
  const order = await SponsorOrder.findOne({ where: { reference } });
  if (!order) return null;
  if (order.status === "paid") return order;
  const data = await verifyPaystackTransaction(reference);
  if (data?.status === "success" && Number(data.amount) >= order.amount * 100) {
    await fulfilSponsorOrder(order, { channel: data.channel || "paystack", paidAt: data.paid_at ? new Date(data.paid_at) : new Date() });
  } else if (data?.status === "failed" || data?.status === "abandoned") {
    await order.update({ status: "failed" });
  }
  return order;
}

// GET /api/sponsorships/verify/:reference — back from Paystack.
router.get("/verify/:reference", limiter, async (req, res, next) => {
  try {
    const order = await confirmSponsorPayment(req.params.reference);
    if (!order) return res.status(404).json({ error: "We could not find that payment." });
    res.json({
      status: order.status,
      seats: order.seats,
      organisation: order.organisation,
      email: order.email,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/sponsorships/admin — every sponsorship paid or started.
router.get("/admin", protect, adminOnly, async (_req, res, next) => {
  try {
    res.json({ orders: await SponsorOrder.findAll({ order: [["createdAt", "DESC"]] }) });
  } catch (err) {
    next(err);
  }
});

export default router;
