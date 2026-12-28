import { plural } from "../utils/plural.js";
import {
  appUrl,
  BRAND_NAME,
  emailLayout,
  escapeHtml,
  sendEmail,
  TEAM_EMAIL,
} from "../config/email.js";

/**
 * Every email the school sends about enrolment, payments and progress.
 *
 * Sending never breaks the request or job that triggered it: a failure is logged
 * and the work carries on, since a payment that went through must still unlock
 * the learner's modules even if the email service is down.
 */

const naira = (amount) =>
  `₦${Math.round(Number(amount) || 0).toLocaleString("en-NG")}`;

const date = (value) =>
  value
    ? new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Africa/Lagos",
      }).format(new Date(value))
    : "";

const firstName = (user) => escapeHtml(String(user?.name || "").split(" ")[0] || "there");

const p = (html) => `<p style="margin:0 0 16px;">${html}</p>`;

function table(rows) {
  const cells = rows
    .map(
      ([label, value], i) => `<tr>
        <td style="padding:12px 14px;background:#fafafa;color:#71717a;font-size:13px;${i ? "border-top:1px solid #e4e4e7;" : ""}">${escapeHtml(label)}</td>
        <td align="right" style="padding:12px 14px;color:#111111;font-weight:600;${i ? "border-top:1px solid #e4e4e7;" : ""}">${escapeHtml(value)}</td>
      </tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;border-collapse:collapse;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">${cells}</table>`;
}

function moduleList(modules) {
  const items = modules
    .map((m) => `<li style="margin:0 0 6px;">Module ${m.number}: ${escapeHtml(m.title)}</li>`)
    .join("");
  return `<ul style="margin:0 0 16px;padding-left:20px;">${items}</ul>`;
}

/** Learners the team manages: no due dates, just what opens next. */
function managedRows(summary) {
  const rows = [["Balance", naira(summary.balance)]];
  if (summary.nextModule) {
    rows.push(["Next module", `Module ${summary.nextModule.number} opens at ${naira(summary.nextModule.atAmount)} paid`]);
  }
  return rows;
}

function scheduleRows(summary) {
  return summary.schedule.map((s) => [
    `Instalment ${s.number} · ${naira(s.amount)}`,
    s.paid ? "Paid" : s.dueAt ? `Due ${date(s.dueAt)}` : "Due monthly",
  ]);
}

function innerCircle(summary) {
  return `<p style="margin:0 0 6px;font-weight:700;color:#111111;">Join the Inner Circle</p>
    <p style="margin:0 0 10px;">Our private WhatsApp community for programme learners: updates, mentorship and support.</p>
    <a href="${escapeHtml(summary.innerCircleUrl)}" style="color:#a16207;font-weight:700;">Join the Inner Circle community</a>`;
}

async function safeSend({ to, subject, html, kind }) {
  if (!to) return { skipped: true };
  try {
    return await sendEmail({ to, subject, html });
  } catch (err) {
    console.error(
      JSON.stringify({ scope: "email", event: "send_failed", kind, to, message: err?.message }),
    );
    return { failed: true, message: err?.message || "Email could not be sent" };
  }
}

const dashboard = () => appUrl("/my-programme");

// What each programme includes (kept in step with the Join page).
export const PROGRAMME_PERKS = {
  "hybrid-3-month": [
    "Access to all online and specialist courses",
    "Learning resources and materials",
    "Live virtual classes and practical sessions",
    "3 months of mentorship",
    "1 live Town Hall session",
    "Official SOEA certification",
  ],
  "professional-year": [
    "Access to all online and specialist courses",
    "Learning resources and materials",
    "Live virtual classes and practical sessions",
    "A full year of mentorship",
    "4 live Town Hall sessions",
    "Official SOEA certification",
    "Extended access to the SOEA professional learning experience",
    "A free copy of Money on the Table by Adesuwa Olanrewaju-Dada",
  ],
};

function perksBlock(programme) {
  const perks = PROGRAMME_PERKS[programme.slug];
  if (!perks) return "";
  return p("Your programme includes:") +
    `<ul style="margin:0 0 16px;padding-left:20px;">${perks.map((x) => `<li style="margin:0 0 6px;">${escapeHtml(x)}</li>`).join("")}</ul>`;
}

// ── Programme emails ─────────────────────────────────────────────────────────

export async function programmeWelcome({ user, programme, pe, summary, amount, accountCreated, complimentary = false }) {
  const open = summary.modules.filter((m) => m.unlocked);
  const passwordNote = accountCreated
    ? p(
        `We have made your account with this email address. To sign in for the first time, go to <a href="${escapeHtml(appUrl("/forgot-password"))}" style="color:#a16207;font-weight:700;">Forgot password</a>, enter <strong>${escapeHtml(user.email)}</strong> and choose your own password.`,
      )
    : "";
  const html = emailLayout({
    preview: `You are enrolled on the ${programme.name}.`,
    eyebrow: "Welcome to the programme",
    title: `You are in, ${String(user.name || "").split(" ")[0] || "welcome"}!`,
    body: `
      ${complimentary
        ? p(`Hi ${firstName(user)}, the School of Events Africa team has given you free access to the <strong>${escapeHtml(programme.name)}</strong>. Every module is open for you, and there is nothing to pay.`)
        : p(`Hi ${firstName(user)}, we have received your payment of <strong>${naira(amount)}</strong>. You are now enrolled on the <strong>${escapeHtml(programme.name)}</strong>${pe.intake ? `, ${escapeHtml(pe.intake)}` : ""}.`)}
      ${passwordNote}
      ${complimentary ? "" : table([
        ["Programme", programme.name],
        ["Paid so far", `${naira(summary.amountPaid)} of ${naira(programme.price)}`],
        ...(summary.status === "paid" ? [] : summary.manualBilling ? managedRows(summary) : scheduleRows(summary)),
      ])}
      ${perksBlock(programme)}
      ${open.length ? p("These modules are open for you now:") + moduleList(open) : ""}
      ${complimentary ? "" : summary.status === "paid" ? p("You have paid in full, so every module is open.") : summary.manualBilling ? p("The rest open as your payments to the SOEA team come in. If you have any questions about your payments, message us on WhatsApp on 0903 948 3245.") : p("The rest unlock as each instalment comes in. If you are paying monthly by card, Paystack charges it automatically, and we will remind you a few days before.")}
      ${p("All live classes are virtual. Your live classes, mentorship sessions and Town Halls will be added to your calendar once they are scheduled.")}
    `,
    action: { href: dashboard(), label: "Go to my programme" },
    secondary: innerCircle(summary),
    footerNote: `You are receiving this because you enrolled with ${BRAND_NAME}.`,
    signoff: "Yours in Events,",
  });
  return safeSend({
    to: user.email,
    subject: `Welcome to the ${programme.name}`,
    html,
    kind: "programme_welcome",
  });
}

export async function programmePaymentReceived({ user, programme, summary, amount, result }) {
  const opened = summary.modules.filter((m) => result.newModules.includes(m.number));
  const html = emailLayout({
    preview: `Payment of ${naira(amount)} received.`,
    eyebrow: "Payment received",
    title: result.fullyPaid ? "You have paid in full" : "Thank you, we have received your payment",
    body: `
      ${p(`Hi ${firstName(user)}, we have received <strong>${naira(amount)}</strong> for the ${escapeHtml(programme.name)}.`)}
      ${result.resumed ? p("Your access is back on, and everything you had done is still there.") : ""}
      ${table([
        ["Paid so far", `${naira(summary.amountPaid)} of ${naira(programme.price)}`],
        ...(result.fullyPaid
          ? [["Balance", naira(0)]]
          : summary.manualBilling
            ? managedRows(summary)
            : [["Next payment", `${naira(summary.nextAmountDue)} by ${date(summary.nextDueAt)}`]]),
      ])}
      ${opened.length ? p("Newly unlocked for you:") + moduleList(opened) : ""}
      ${result.fullyPaid ? p("Every module is now open. There is nothing more to pay.") : ""}
    `,
    action: { href: dashboard(), label: "Continue learning" },
    footerNote: "Keep this email as your receipt.",
    signoff: "With gratitude,",
  });
  return safeSend({
    to: user.email,
    subject: result.fullyPaid
      ? `Paid in full: ${programme.name}`
      : `Payment received: ${naira(amount)}`,
    html,
    kind: "programme_payment",
  });
}

export async function programmeDueSoon({ user, programme, pe, summary }) {
  const auto = pe.paymentMode === "instalment";
  const next = summary.schedule.find((s) => !s.paid);
  const unlocks = next?.unlocks?.length ? `Modules ${next.unlocks[0]}–${next.unlocks[next.unlocks.length - 1]}` : "";
  const html = emailLayout({
    preview: `${naira(summary.nextAmountDue)} is due on ${date(summary.nextDueAt)}.`,
    eyebrow: "Payment reminder",
    title: `Your next instalment is due on ${date(summary.nextDueAt)}`,
    body: `
      ${p(`Hi ${firstName(user)}, a quick reminder that <strong>${naira(summary.nextAmountDue)}</strong> for the ${escapeHtml(programme.name)} is due on <strong>${date(summary.nextDueAt)}</strong>.${unlocks ? ` It unlocks ${unlocks}.` : ""}`)}
      ${auto ? p("If you are paying monthly by card, Paystack will charge it automatically, so please make sure the card has enough funds. You can also pay it now from your dashboard.") : p("You can pay it now from your dashboard.")}
      ${p(`If it is still unpaid ${plural(summary.pauseAfterDays, "day")} after the due date, your lessons pause until it is paid. Your progress is always saved.`)}
    `,
    action: { href: dashboard(), label: `Pay ${naira(summary.nextAmountDue)}` },
    signoff: "Cheering you on,",
  });
  return safeSend({
    to: user.email,
    subject: `Reminder: ${naira(summary.nextAmountDue)} due on ${date(summary.nextDueAt)}`,
    html,
    kind: "programme_due_soon",
  });
}

export async function programmeOverdue({ user, programme, summary }) {
  const html = emailLayout({
    preview: "We have not received your instalment yet.",
    eyebrow: "Payment overdue",
    title: "Your instalment has not come through",
    body: `
      ${p(`Hi ${firstName(user)}, your instalment of <strong>${naira(summary.nextAmountDue)}</strong> for the ${escapeHtml(programme.name)} was due on ${date(summary.nextDueAt)}, and we have not received it yet.`)}
      ${p(`Please pay it from your dashboard within the next couple of days. If it is still unpaid ${plural(summary.pauseAfterDays, "day")} after the due date, your lessons will pause until it is paid.`)}
      ${p("If something's wrong, just reply to this email and we will help.")}
    `,
    action: { href: dashboard(), label: `Pay ${naira(summary.nextAmountDue)}` },
    signoff: "Here to help,",
  });
  return safeSend({
    to: user.email,
    subject: "Your instalment is overdue",
    html,
    kind: "programme_overdue",
  });
}

export async function programmePaymentFailed({ user, programme, summary }) {
  const html = emailLayout({
    preview: "Your card payment did not go through.",
    eyebrow: "Payment did not go through",
    title: "We could not charge your card",
    body: `
      ${p(`Hi ${firstName(user)}, Paystack tried to charge your monthly instalment for the ${escapeHtml(programme.name)}, but the payment did not go through. Paystack will not try again by itself.`)}
      ${p(`Please pay <strong>${naira(summary.nextAmountDue)}</strong> from your dashboard. You can use a card, bank transfer or USSD there.`)}
      ${p(`If it is still unpaid ${plural(summary.pauseAfterDays, "day")} after the due date, your lessons will pause until it is paid.`)}
    `,
    action: { href: dashboard(), label: `Pay ${naira(summary.nextAmountDue)}` },
    signoff: "Here to help,",
  });
  return safeSend({
    to: user.email,
    subject: "Your instalment payment did not go through",
    html,
    kind: "programme_payment_failed",
  });
}

export async function programmePaused({ user, programme, summary }) {
  const html = emailLayout({
    preview: "Your lessons are paused until your instalment is paid.",
    eyebrow: "Access paused",
    title: "Your lessons are paused",
    body: `
      ${p(`Hi ${firstName(user)}, your instalment of <strong>${naira(summary.nextAmountDue)}</strong> was due on ${date(summary.nextDueAt)} and is still unpaid, so we have paused your lessons for now.`)}
      ${p("Everything you have done is saved, and modules you have already finished stay open. As soon as the payment comes in, everything comes back.")}
      ${p("If you need help, reply to this email and we will work it out with you.")}
    `,
    action: { href: dashboard(), label: `Pay ${naira(summary.nextAmountDue)} now` },
    signoff: "We are rooting for you,",
  });
  return safeSend({
    to: user.email,
    subject: "Your lessons are paused",
    html,
    kind: "programme_paused",
  });
}

// ── Course emails (everyone) ─────────────────────────────────────────────────

export async function courseEnrolled({ user, course, via = "self" }) {
  const html = emailLayout({
    preview: `You are enrolled in ${course.title}.`,
    eyebrow: "You are enrolled",
    title: `You are enrolled in ${course.title}`,
    body: `
      ${p(`Hi ${firstName(user)}, ${via === "admin" ? "our team has enrolled you in" : "you have enrolled in"} <strong>${escapeHtml(course.title)}</strong>. It is waiting for you in My Learning.`)}
      ${p("Learn at your own pace, and come back any time. We will check in now and then to see how you are getting on.")}
    `,
    action: { href: appUrl(`/learn/${course.id}`), label: "Start learning" },
    signoff: "Yours in Events,",
  });
  return safeSend({
    to: user.email,
    subject: `You are enrolled: ${course.title}`,
    html,
    kind: "course_enrolled",
  });
}

export async function courseCompleted({ user, course, nextCourse }) {
  const html = emailLayout({
    preview: `Well done on finishing ${course.title}!`,
    eyebrow: "Module complete",
    title: `Well done, ${String(user.name || "").split(" ")[0] || "you did it"}!`,
    body: `
      ${p(`You have finished <strong>${escapeHtml(course.title)}</strong>. That is a real step forward, and your certificate is ready.`)}
      ${nextCourse ? p(`Keep the momentum going: <strong>${escapeHtml(nextCourse.title)}</strong> is next.`) : ""}
    `,
    action: nextCourse
      ? { href: appUrl(`/learn/${nextCourse.id}`), label: "Start the next module" }
      : { href: appUrl(`/certificate/${course.id}`), label: "See my certificate" },
    secondary: nextCourse
      ? `<a href="${escapeHtml(appUrl(`/certificate/${course.id}`))}" style="color:#a16207;font-weight:700;">See my certificate</a>`
      : undefined,
    signoff: "Proud of you,",
  });
  return safeSend({
    to: user.email,
    subject: `Well done! You finished ${course.title}`,
    html,
    kind: "course_completed",
  });
}

export async function inactivityNudge({ user, days, course }) {
  const html = emailLayout({
    preview: "Your next lesson is waiting.",
    eyebrow: "We miss you",
    title: days >= 7 ? "It has been a week. Shall we pick up where you left off?" : "Your next lesson is waiting",
    body: `
      ${p(`Hi ${firstName(user)}, it has been ${plural(days, "day")} since you last logged in.${course ? ` You are part-way through <strong>${escapeHtml(course.title)}</strong>.` : ""}`)}
      ${p(days >= 7 ? "Even 15 minutes today keeps you moving. Small, steady steps are how our best learners finish." : "Fifteen minutes is enough for a lesson. Jump back in while it is fresh.")}
    `,
    action: {
      href: course ? appUrl(`/learn/${course.id}`) : appUrl("/my-learning"),
      label: "Continue learning",
    },
    footerNote: `You are receiving this because you are learning with ${BRAND_NAME}.`,
    signoff: "See you in class,",
  });
  return safeSend({
    to: user.email,
    subject: days >= 7 ? "We would love to see you back in class" : "Your next lesson is waiting",
    html,
    kind: `nudge_${days}`,
  });
}

/** Finished a course but has not shared the review yet, so the certificate is waiting. */
export async function reviewReminder({ user, course }) {
  const html = emailLayout({
    preview: "Your certificate is one short review away.",
    eyebrow: "Your certificate is waiting",
    title: `Well done on finishing ${escapeHtml(course.title)}`,
    body: `
      ${p(`Hi ${firstName(user)}, you have finished <strong>${escapeHtml(course.title)}</strong>. That is a real achievement, and your certificate is ready for you.`)}
      ${p("To unlock it, please share a short review. It takes about two minutes. Each answer starts with a sentence for you to finish, such as: <em>Before this course, I … Now, I …</em>")}
      ${p("Your review helps the next event professional decide to start, and it helps us make every class better.")}
      ${p("Once you have your certificate, share it on LinkedIn, Instagram or WhatsApp and tag <strong>@schoolofevents</strong>. We love celebrating our learners.")}
    `,
    action: { href: appUrl(`/certificate/${course.id}`), label: "Share my review and get my certificate" },
    footerNote: `You are receiving this because you finished a course with ${BRAND_NAME}.`,
  });
  return safeSend({
    to: user.email,
    subject: "Your certificate is waiting for you",
    html,
    kind: "review_reminder",
  });
}

/** Started a course but has not finished it yet. */
export async function finishReminder({ user, course, lessonsLeft }) {
  const left = lessonsLeft > 0 ? plural(lessonsLeft, "lesson") : "a few steps";
  const html = emailLayout({
    preview: `You are ${left} away from your certificate.`,
    eyebrow: "You are almost there",
    title: `Finish ${escapeHtml(course.title)} and get your certificate`,
    body: `
      ${p(`Hi ${firstName(user)}, you have made a start on <strong>${escapeHtml(course.title)}</strong>. You are only ${left} away from finishing.`)}
      ${p("When you finish, you share a short review and your certificate is ready straight away, to download and share with your clients and network.")}
      ${p("Fifteen minutes today is enough to keep moving.")}
    `,
    action: { href: appUrl(`/learn/${course.id}`), label: "Continue the class" },
    footerNote: `You are receiving this because you are learning with ${BRAND_NAME}.`,
    signoff: "See you in class,",
  });
  return safeSend({
    to: user.email,
    subject: `You are ${left} away from your certificate`,
    html,
    kind: "finish_reminder",
  });
}

// ── Team notes ───────────────────────────────────────────────────────────────

/**
 * Short, scannable note for the team inbox: one line saying what happened, a table
 * of the details, and an optional "what to do" line.
 */
export async function teamNote({
  subject,
  intro = "",
  rows = [],
  action = "",
  lines = [],
  link = { href: "/dashboard/programme-learners", label: "Open programme learners" },
}) {
  const body = [
    intro ? p(escapeHtml(intro)) : "",
    rows.length ? table(rows.filter(([, v]) => v !== undefined && v !== null && v !== "")) : "",
    ...lines.map((line) => p(escapeHtml(line))),
    action
      ? `<p style="margin:0 0 16px;padding:12px 14px;background:#fff7e0;border-radius:10px;color:#713f12;"><strong>To do:</strong> ${escapeHtml(action)}</p>`
      : "",
  ].join("");
  const html = emailLayout({
    preview: intro || lines[0] || subject,
    eyebrow: "Team update",
    title: subject,
    body,
    action: { href: appUrl(link.href), label: link.label },
    footerNote: "Sent automatically by the website.",
    signoff: "",
  });
  return safeSend({ to: TEAM_EMAIL(), subject: `[SOEA] ${subject}`, html, kind: "team_note" });
}

// ── People who started but did not finish ────────────────────────────────────

export async function finishSigningUp({ user, step }) {
  const second = step >= 2;
  const html = emailLayout({
    preview: "Your free class is still waiting for you.",
    eyebrow: "Pick up where you left off",
    title: second ? "Are you still thinking about it?" : "You are one step away",
    body: `
      ${p(`Hi ${firstName(user)}, you made your ${BRAND_NAME} account${second ? " a few days ago" : ""}, but you have not started learning yet.`)}
      ${p("The easiest place to begin is free: Lesson 1 of <strong>The Eventpreneur</strong>, on structure, niche and positioning for your events business.")}
      ${p(`Ready for more? Our 2027 Hybrid Programme gives you every course, live virtual classes and mentorship. Intake 1 begins on 19 January 2027, and you can join at any time.`)}
    `,
    action: { href: appUrl("/free-class"), label: "Start the free class" },
    secondary: `<a href="${escapeHtml(appUrl("/join"))}" style="color:#a16207;font-weight:700;">See the hybrid programme</a>`,
    footerNote: `You are receiving this because you made an account with ${BRAND_NAME}.`,
    signoff: "Yours in Events,",
  });
  return safeSend({
    to: user.email,
    subject: second ? "Your free class is still waiting" : "You are one step away from your first class",
    html,
    kind: `signup_nudge_${step}`,
  });
}

export async function finishCheckout({ user, course }) {
  const html = emailLayout({
    preview: `You did not finish enrolling in ${course.title}.`,
    eyebrow: "Finish enrolling",
    title: `Do you still want ${course.title}?`,
    body: `
      ${p(`Hi ${firstName(user)}, you started enrolling in <strong>${escapeHtml(course.title)}</strong> but the payment was not completed.`)}
      ${p("If something went wrong at checkout, you can try again in a minute. If you would like help, just reply to this email.")}
    `,
    action: { href: appUrl(`/courses/${course.slug || course.id}`), label: "Finish enrolling" },
    signoff: "Here to help,",
  });
  return safeSend({
    to: user.email,
    subject: `Finish enrolling in ${course.title}`,
    html,
    kind: "checkout_nudge",
  });
}

// ── Paid by bank transfer ─────────────────────────────────────────────────────

/** To the payer, as soon as they send their receipt from the Join page. */
export async function transferReceived({ claim, item }) {
  const html = emailLayout({
    preview: "We have received your payment receipt.",
    eyebrow: "Receipt received",
    title: "Thank you, we have received your receipt",
    body: `
      ${p(`Hi ${escapeHtml(String(claim.name).split(" ")[0])}, thank you for sending your bank transfer receipt for <strong>${escapeHtml(item)}</strong>.`)}
      ${p("Our team will confirm the payment and set up your access, usually within one working day. You will get an email as soon as it is done.")}
    `,
    signoff: "Yours in Events,",
  });
  return safeSend({ to: claim.email, subject: "We have received your payment receipt", html, kind: "transfer_received" });
}

/** To the payer, when the team could not match their transfer. */
export async function transferRejected({ claim, item, reason }) {
  const html = emailLayout({
    preview: "We could not confirm your bank transfer yet.",
    eyebrow: "Payment not confirmed",
    title: "We could not confirm your transfer yet",
    body: `
      ${p(`Hi ${escapeHtml(String(claim.name).split(" ")[0])}, thank you for sending your receipt for <strong>${escapeHtml(item)}</strong>. We have not been able to confirm the payment yet.`)}
      ${reason ? p(`<strong>Reason:</strong> ${escapeHtml(reason)}`) : ""}
      ${p("Please reply to this email or send us a WhatsApp message, and we will sort it out with you.")}
    `,
    signoff: "Here to help,",
  });
  return safeSend({ to: claim.email, subject: "We could not confirm your transfer yet", html, kind: "transfer_rejected" });
}

/** To a sponsor, once their transfer for other people is approved. */
export async function sponsorConfirmed({ claim, item, people }) {
  const list = people
    .map((p) => `<li style="margin:0 0 6px;">${escapeHtml(p.name)} (${escapeHtml(p.email)})</li>`)
    .join("");
  const html = emailLayout({
    preview: "Your sponsorship is confirmed.",
    eyebrow: "Sponsorship confirmed",
    title: "Thank you, your sponsorship is confirmed",
    body: `
      ${p(`Hi ${escapeHtml(String(claim.name).split(" ")[0])}, we have confirmed your payment for <strong>${escapeHtml(item)}</strong>.`)}
      ${p("Each person below now has their own account and access, and we have sent them a welcome email with their login details:")}
      <ul style="margin:0 0 16px;padding-left:20px;">${list}</ul>
      ${p("Thank you for investing in their growth.")}
    `,
    signoff: "With gratitude,",
  });
  return safeSend({ to: claim.email, subject: "Your sponsorship is confirmed", html, kind: "sponsor_confirmed" });
}

// ── Nearly done with the online classes (Esther, 25 December 2026) ──────────────

const LIVE_START = "Tuesday 19 January 2027";

/**
 * Sent when a programme learner has finished most of their online classes (80%),
 * and again with the booking link once the team adds it. Points them to the live
 * classes, mentorship and community that come with their programme, and asks
 * 12-month learners for their book delivery details.
 */
export async function liveSessionsReady({ user, programme, pe, bookingLink = "", needsBook = false, bookingOnly = false }) {
  const bookBlock = needsBook
    ? p(`Your programme also comes with a free copy of <strong>Money on the Table</strong> by Adesuwa Olanrewaju-Dada. Please send us your delivery details on your programme page, so we can get it to you: <a href="${escapeHtml(appUrl("/my-programme#book"))}" style="color:#a16207;font-weight:700;">Send my delivery details</a>.`)
    : "";
  const bookingBlock = bookingLink
    ? p("Book your slots for the live classes and one-to-one mentorship sessions using the button below.")
    : p(`The live classes and mentorship sessions begin on <strong>${LIVE_START}</strong>. We will send you a link to book your slots before then.`);
  const html = emailLayout({
    preview: bookingOnly ? "Book your live class and mentorship slots." : "Your live classes are waiting.",
    eyebrow: bookingOnly ? "Book your slots" : "You are nearly there",
    title: bookingOnly ? "Book your live sessions" : "Your live classes are waiting",
    body: `
      ${bookingOnly
        ? p(`Hi ${firstName(user)}, the booking calendar for your live classes and one-to-one mentorship on the <strong>${escapeHtml(programme.name)}</strong> is now open.`)
        : p(`Hi ${firstName(user)}, well done. You have finished most of your online classes on the <strong>${escapeHtml(programme.name)}</strong>.`) +
          p("Your online classes are only one part of your programme. Next come the live classes, your mentorship sessions and our community, where you learn with your facilitators and classmates.")}
      ${bookingOnly ? "" : perksBlock(programme)}
      ${bookingBlock}
      ${bookBlock}
      ${p("If you have any questions, reply to this email or chat with us on WhatsApp on 0903 948 3245.")}
    `,
    action: bookingLink
      ? { href: bookingLink, label: "Book my slots" }
      : { href: dashboard(), label: "Go to my programme" },
    footerNote: `You are receiving this because you are enrolled on the ${programme.name}.`,
    signoff: "Yours in Events,",
  });
  return safeSend({
    to: user.email,
    subject: bookingOnly ? "Book your live classes and mentorship" : "Your live classes are waiting",
    html,
    kind: bookingOnly ? "live_booking" : "nearly_done",
  });
}

// ── Partner enquiries, webinar sign-ups, sponsor codes ─────────────────────────

export async function partnerEnquiryReceived({ enquiry }) {
  const html = emailLayout({
    preview: "We have received your partnership enquiry.",
    eyebrow: "Partner with us",
    title: "Thank you for reaching out",
    body: `
      ${p(`Hi ${escapeHtml(String(enquiry.contactName).split(" ")[0] || "there")}, thank you for your interest in partnering with ${BRAND_NAME} on behalf of <strong>${escapeHtml(enquiry.organisation)}</strong>.`)}
      ${p("We have received your enquiry. A member of our team will review it and reach out to you within five working days to discuss your goals, your group and how we can work together.")}
      ${p("If anything is urgent, reply to this email or chat with us on WhatsApp on 0903 948 3245.")}
    `,
    footerNote: `You are receiving this because you sent an enquiry to ${BRAND_NAME}.`,
    signoff: "Yours in Events,",
  });
  return safeSend({ to: enquiry.email, subject: "We have received your partnership enquiry", html, kind: "partner_enquiry" });
}

/** "7:00 pm" → "7:00 pm WAT (UTC+1)", so people in other countries know the time zone. */
export function withTimeZone(time) {
  const t = String(time || "").trim();
  if (!t || /\b(WAT|GMT|UTC|BST|EST|EDT|PST|CET|CAT|EAT|Lagos)\b/i.test(t)) return t;
  return `${t} WAT (UTC+1, Lagos time)`;
}

function webinarRows(details) {
  return table([
    ["Webinar", details.title],
    ["Date", details.date || "To be announced"],
    ...(details.time ? [["Time", withTimeZone(details.time)]] : []),
    ...(details.host ? [["Host", details.host]] : []),
    ["Where", "Online. The joining link comes by email before the webinar."],
  ]);
}

const FINDER_PLANS = {
  "professional-year": {
    name: "12-month Hybrid Programme",
    line: "All 11 modules across three intakes, with live classes, practicals on real events and mentorship. ₦500,000, or 3 monthly instalments.",
  },
  "hybrid-3-month": {
    name: "3-month Hybrid Programme",
    line: "All 11 modules in one intake, with live classes and practicals on real events. ₦350,000, or 2 monthly instalments.",
  },
};
const FINDER_MODULES = {
  1: "Foundations of the Event Industry",
  2: "Event Planning and Management",
  3: "Event Design and Guest Experience",
  4: "Event Operations and Production",
  5: "The Eventpreneur: Building Your Business",
  6: "Business Strategy and Operations",
  7: "Finance, Pricing and Legal Compliance",
  8: "Marketing, Sales and Client Acquisition",
  9: "Leadership, EI and Teams",
  10: "Technology, AI and Productivity Tools",
  11: "Photography, Videography and Content Creation",
};

/** "Which course is right for me?": the result, by email. */
export async function finderResult({ name, email, result, modules = [] }) {
  const plan = FINDER_PLANS[result];
  if (!plan) return { skipped: true };
  const first = escapeHtml(String(name || "").split(" ")[0] || "there");
  const useful = modules.filter((n) => FINDER_MODULES[n]).map((n) => ({ number: n, title: FINDER_MODULES[n] }));
  const html = emailLayout({
    preview: `Your best fit: the ${plan.name}.`,
    eyebrow: "Your course match",
    title: `The ${plan.name} fits you best`,
    body: `
      ${p(`Hi ${first}, thank you for answering our questions. Based on your answers, the course that fits you best is the <strong>${escapeHtml(plan.name)}</strong>.`)}
      ${p(escapeHtml(plan.line))}
      ${useful.length ? p("The modules that will help you most:") + moduleList(useful) : ""}
      ${p("Intake 1 starts on 19 January 2027. If you would like to see how we teach first, take our free class.")}
    `,
    action: { href: appUrl("/join"), label: "Join Intake 1" },
    secondary: `<p style="margin:0;">Not ready yet? <a href="${escapeHtml(appUrl("/free-class"))}" style="color:#a16207;font-weight:700;">Take the free class</a>, or message us on WhatsApp on 0903 948 3245 and we will help you choose.</p>`,
    footerNote: `You are receiving this because you used the course finder on the ${BRAND_NAME} website.`,
    signoff: "Yours in Events,",
  });
  return safeSend({ to: email, subject: `Your course match: the ${plan.name}`, html, kind: "finder_result" });
}

export async function webinarRegistered({ registration, details }) {
  const html = emailLayout({
    preview: `You are registered for ${details.title}.`,
    eyebrow: "Free webinar",
    title: "Your seat is saved",
    body: `
      ${p(`Hi ${escapeHtml(String(registration.name).split(" ")[0] || "there")}, thank you for registering for our free webinar, <strong>${escapeHtml(details.title)}</strong>.`)}
      ${webinarRows(details)}
      ${details.link ? p(`Join here: <a href="${escapeHtml(details.link)}" style="color:#a16207;font-weight:700;">${escapeHtml(details.link)}</a>`) : p("We will email you the full details and the joining link as soon as they are confirmed.")}
    `,
    footerNote: `You are receiving this because you registered for a ${BRAND_NAME} webinar.`,
    signoff: "Yours in Events,",
  });
  return safeSend({ to: registration.email, subject: `You are registered: ${details.title}`, html, kind: "webinar_registered" });
}

export async function webinarUpdate({ registration, details, message = "" }) {
  const html = emailLayout({
    preview: `Details for ${details.title}.`,
    eyebrow: "Free webinar",
    title: "Here are the details",
    body: `
      ${p(`Hi ${escapeHtml(String(registration.name).split(" ")[0] || "there")}, thank you for registering for <strong>${escapeHtml(details.title)}</strong>. Here are the details.`)}
      ${message ? p(escapeHtml(message)) : ""}
      ${webinarRows(details)}
      ${details.link ? p(`Join here: <a href="${escapeHtml(details.link)}" style="color:#a16207;font-weight:700;">${escapeHtml(details.link)}</a>`) : ""}
    `,
    action: details.link ? { href: details.link, label: "Join the webinar" } : undefined,
    footerNote: `You are receiving this because you registered for a ${BRAND_NAME} webinar.`,
    signoff: "Yours in Events,",
  });
  return safeSend({ to: registration.email, subject: `Webinar details: ${details.title}`, html, kind: "webinar_update" });
}

export async function sponsoredWelcome({ user, what, sponsor, accountCreated }) {
  const passwordNote = accountCreated
    ? p(`To sign in for the first time, go to <a href="${escapeHtml(appUrl("/forgot-password"))}" style="color:#a16207;font-weight:700;">Forgot password</a>, enter <strong>${escapeHtml(user.email)}</strong> and choose your own password.`)
    : "";
  const html = emailLayout({
    preview: `Your sponsored place on ${what} is confirmed.`,
    eyebrow: "Sponsored place",
    title: `You are in, ${String(user.name || "").split(" ")[0] || "welcome"}!`,
    body: `
      ${p(`Hi ${firstName(user)}, your sponsored place on <strong>${escapeHtml(what)}</strong> is confirmed${sponsor ? `, thanks to <strong>${escapeHtml(sponsor)}</strong>` : ""}. There is nothing to pay.`)}
      ${passwordNote}
    `,
    action: { href: appUrl("/my-learning"), label: "Start learning" },
    footerNote: `You are receiving this because you used a sponsor code with ${BRAND_NAME}.`,
    signoff: "Yours in Events,",
  });
  return safeSend({ to: user.email, subject: "Your sponsored place is confirmed", html, kind: "sponsored_welcome" });
}

/** Sent to a sponsor once their payment is in, with the code to share. */
export async function sponsorshipPaid({ order, coupon, packageName }) {
  const where = coupon.appliesTo === "starter" ? appUrl(`/courses?code=${coupon.code}`) : appUrl(`/join?code=${coupon.code}`);
  const html = emailLayout({
    preview: `Your sponsor code for ${order.seats} ${order.seats === 1 ? "place" : "places"}: ${coupon.code}`,
    eyebrow: "SOEA Futures Scholarship",
    title: "Thank you for sponsoring",
    body: `
      ${p(`Hi ${escapeHtml(String(order.contactName).split(" ")[0] || "there")}, thank you. We have received your payment for <strong>${order.seats} ${escapeHtml(packageName)} ${order.seats === 1 ? "place" : "places"}</strong> for ${escapeHtml(order.organisation)}.`)}
      ${p("Here is your sponsor code. Share it with the people you are sponsoring. Each person uses it once to join for free, until all your places are taken.")}
      <p style="margin:0 0 16px;font-size:26px;font-weight:800;letter-spacing:2px;background:#fef9c3;border-radius:10px;padding:14px 18px;text-align:center;">${escapeHtml(coupon.code)}</p>
      ${p(`They can go straight to <a href="${escapeHtml(where)}" style="color:#a16207;font-weight:700;">${escapeHtml(where)}</a>, create an account and enter the code.${coupon.appliesTo === "starter" ? " Each person chooses their own three online courses." : ""}`)}
      ${table([
        ["Package", packageName],
        ["Places", String(order.seats)],
        ["Amount paid", `₦${Number(order.amount).toLocaleString("en-NG")}`],
        ["Reference", order.reference],
      ])}
      ${p("A member of our team will also reach out to you, to thank you and to agree how you would like to receive progress updates.")}
    `,
    footerNote: `You are receiving this because you sponsored places with ${BRAND_NAME}.`,
    signoff: "Yours in Events,",
  });
  return safeSend({ to: order.email, subject: `Your sponsor code: ${coupon.code}`, html, kind: "sponsorship_paid" });
}
