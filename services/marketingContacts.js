import { Op } from "sequelize";
import User from "../models/User.js";
import EmailLog from "../models/EmailLog.js";
import Subscriber from "../models/Subscriber.js";

/**
 * Copies learners into a Resend contact list (a "segment"), so the team can send
 * marketing emails ("Broadcasts") from the Resend dashboard. Resend adds the
 * unsubscribe link and keeps track of who unsubscribed; we never re-subscribe anyone.
 *
 * Off until the RESEND_SEGMENT_ID secret is set. Free on Resend's marketing plan up
 * to 1,000 contacts (as of December 2026). Up to CONTACTS_PER_RUN people a day.
 */
export const CONTACTS_PER_RUN = 200;
const API = "https://api.resend.com/contacts";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export async function syncMarketingContacts({ fetchImpl = globalThis.fetch, limit = CONTACTS_PER_RUN } = {}) {
  const segment = process.env.RESEND_SEGMENT_ID;
  const key = process.env.RESEND_CONTACTS_KEY || process.env.RESEND_API_KEY;
  if (!segment || !key) return 0;

  const done = new Set(
    (await EmailLog.findAll({ where: { key: { [Op.like]: "contact:%" } }, attributes: ["key"] })).map((l) => l.key),
  );
  const users = await User.findAll({
    where: { role: "user", isBlocked: false, deactivatedAt: null, emailVerified: true },
    attributes: ["id", "name", "email"],
    order: [["createdAt", "ASC"]],
  });

  // Newsletter sign-ups and the course finder (Esther, 28 December 2026) join too,
  // unless they already have an account.
  const userEmails = new Set(users.map((u) => u.email));
  const subscribers = (await Subscriber.findAll({ attributes: ["id", "email", "name"], order: [["createdAt", "ASC"]] }))
    .filter((s) => !userEmails.has(s.email))
    .map((s) => ({ id: `sub:${s.id}`, name: s.name || "", email: s.email, subscriber: true }));

  let added = 0;
  for (const user of [...users, ...subscribers]) {
    if (added >= limit) break;
    const logKey = `contact:${user.id}`;
    if (done.has(logKey)) continue;
    const [first, ...rest] = String(user.name || "").trim().split(/\s+/);
    const res = await fetchImpl(API, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        first_name: first || "",
        last_name: rest.join(" "),
        segments: [{ id: segment }],
      }),
    });
    // 409/422: already a contact (perhaps unsubscribed): leave them as they are.
    if (res.ok || res.status === 409 || res.status === 422) {
      await EmailLog.findOrCreate({
        where: { key: logKey },
        defaults: { key: logKey, kind: "marketing_contact", userId: user.subscriber ? null : user.id, to: user.email },
      });
      added += 1;
    } else if (res.status === 401 || res.status === 403) {
      throw new Error("Resend refused the contacts request: the API key needs full access (RESEND_CONTACTS_KEY).");
    } else if (res.status === 429) {
      break; // Rate limited: carry on tomorrow.
    }
    await pause(600); // Resend allows about 2 requests a second.
  }
  return added;
}
