import crypto from "crypto";
import Coupon from "../models/Coupon.js";
import Programme from "../models/Programme.js";
import SponsorOrder from "../models/SponsorOrder.js";
import * as notify from "./notifications.js";

/** The SOEA Futures Scholarship packages a sponsor can pay for directly. */
export const STARTER_PRICE = 90000;
export const STARTER_COURSES = 3;
export const MAX_SEATS = 500;

export async function sponsorPackages() {
  const programmes = await Programme.findAll({ order: [["price", "ASC"]] });
  const bySlug = Object.fromEntries(programmes.map((p) => [p.slug, p]));
  const list = [
    {
      key: "starter",
      name: "Starter",
      what: "Three online courses of each person's choice",
      price: STARTER_PRICE,
    },
  ];
  if (bySlug["hybrid-3-month"]) {
    list.push({
      key: "hybrid-3-month",
      name: "Hybrid Seat",
      what: "One three-month intake: live classes, practicals, mentorship",
      price: Number(bySlug["hybrid-3-month"].price),
    });
  }
  if (bySlug["professional-year"]) {
    list.push({
      key: "professional-year",
      name: "Professional Year",
      what: "Twelve months, all three intakes",
      price: Number(bySlug["professional-year"].price),
    });
  }
  return list;
}

export async function findPackage(key) {
  return (await sponsorPackages()).find((p) => p.key === key) || null;
}

async function newCode() {
  let code;
  do {
    code = `SPONSOR-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  } while (await Coupon.findOne({ where: { code } }));
  return code;
}

/**
 * The money is in: make a sponsor code with one place per seat, email it to the
 * sponsor, and tell the team. Safe to call twice (a webhook and a return visit).
 */
export async function fulfilSponsorOrder(order, { channel = "", paidAt = new Date() } = {}) {
  if (order.status === "paid") return order;
  const pack = await findPackage(order.package);
  const coupon = await Coupon.create({
    code: await newCode(),
    sponsor: order.organisation,
    appliesTo: order.package === "starter" ? "starter" : "programme",
    programmeSlug: order.package === "starter" ? null : order.package,
    courseChoices: STARTER_COURSES,
    seats: order.seats,
    note: `Paid sponsorship ${order.reference} by ${order.contactName} (${order.email}, ${order.phone})`,
  });
  await order.update({ status: "paid", channel, paidAt, couponId: coupon.id });
  await notify.sponsorshipPaid({ order, coupon, packageName: pack?.name || order.package });
  await notify.teamNote({
    subject: `Sponsorship paid: ${order.organisation}, ${order.seats} ${order.seats === 1 ? "place" : "places"}`,
    intro: `${order.contactName} from ${order.organisation} has paid for ${order.seats} ${pack?.name || ""} ${order.seats === 1 ? "place" : "places"}. Their sponsor code is ${coupon.code}. Reach out to thank them and agree next steps.`,
    rows: [
      ["Organisation", order.organisation],
      ["Contact", order.contactName],
      ["Email", order.email],
      ["Phone", order.phone],
      ["Package", pack?.name || order.package],
      ["Places", String(order.seats)],
      ["Amount", `₦${Number(order.amount).toLocaleString("en-NG")}`],
      ["Paid by", channel || "Paystack"],
      ["Code", coupon.code],
    ],
    link: { href: "/dashboard/coupons", label: "Open sponsor codes" },
  });
  return order;
}

export async function createSponsorOrder({ pack, seats, organisation, contactName, email, phone, prefix = "spons" }) {
  return SponsorOrder.create({
    reference: `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    package: pack.key,
    seats,
    pricePerSeat: pack.price,
    amount: pack.price * seats,
    organisation,
    contactName,
    email,
    phone,
  });
}
