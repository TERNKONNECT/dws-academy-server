import { readFileSync } from "fs";
const RESEND_API_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "School of Events Africa <hello@schoolofeventsafrica.com>";
export const BRAND_NAME = "School of Events Africa";
// Replies to any email go to the team inbox, and the team gets a short note about
// every enrolment, payment and paused account (see services/notifications.js).
export const TEAM_EMAIL = () =>
  process.env.TEAM_EMAIL?.trim() || "schoolofeventsafrica@gmail.com";
const REPLY_TO = () => process.env.EMAIL_REPLY_TO?.trim() || TEAM_EMAIL();
export const HELP_LINE = "+234 704 375 7985";
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const NAMED_EMAIL_PATTERN = /^.+\s<[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+>$/;

function isProduction() {
  return process.env.NODE_ENV === "production";
}

function isResendTestingRestriction(message = "") {
  return message.includes("You can only send testing emails to your own email address");
}

function getFromAddress() {
  const value = process.env.EMAIL_FROM?.trim();
  if (!value) return DEFAULT_FROM;
  if (EMAIL_PATTERN.test(value) || NAMED_EMAIL_PATTERN.test(value)) return value;

  const looseMatch = value.match(/^(.*)\s+([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/);
  if (looseMatch) {
    return `${looseMatch[1].trim()} <${looseMatch[2]}>`;
  }

  return value;
}

// The SOEA logo travels inside every email (as an inline image), so it shows even
// when an email app blocks pictures from the web.
const LOGO_CID = "soea-logo";
let logoBase64 = null;
function logoAttachment() {
  if (logoBase64 === null) {
    try {
      logoBase64 = readFileSync(new URL("../assets/soea-email-logo.png", import.meta.url)).toString("base64");
    } catch {
      logoBase64 = "";
    }
  }
  return logoBase64
    ? [{ filename: "soea-logo.png", content: logoBase64, content_id: LOGO_CID, content_type: "image/png" }]
    : [];
}

export async function sendEmail({ to, subject, html, from, replyTo }) {
  if (!process.env.RESEND_API_KEY) {
    throw new Error("RESEND_API_KEY is not configured");
  }

  const response = await fetch(RESEND_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: from || getFromAddress(),
      to: [to],
      reply_to: replyTo || REPLY_TO(),
      subject,
      html,
      ...(html.includes(`cid:${LOGO_CID}`) ? { attachments: logoAttachment() } : {}),
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data?.message || "Failed to send email";

    if (!isProduction() && isResendTestingRestriction(message)) {
      console.warn(
        `Email not sent to ${to} because Resend is in testing mode. Subject: ${subject}`,
      );
      return { skipped: true, reason: "resend_testing_mode" };
    }

    if (isResendTestingRestriction(message)) {
      throw new Error(
        "Email delivery is not configured for public recipients. Verify a domain in Resend and set EMAIL_FROM to an address on that domain.",
      );
    }

    throw new Error(message);
  }

  return data;
}

export function appUrl(path = "") {
  const baseUrl = process.env.FRONTEND_URL || "http://localhost:8080";
  return `${baseUrl.replace(/\/$/, "")}${path}`;
}

export function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function emailLayout({
  preview,
  eyebrow,
  title,
  body,
  action,
  secondary,
  footerNote,
  signoff = "Yours in Events,",
}) {
  const currentYear = new Date().getFullYear();
  // Inline image (see logoAttachment); falls back to the website copy where inline images are not used.
  const logo = process.env.EMAIL_LOGO_URL || `cid:${LOGO_CID}`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>${escapeHtml(title)}</title>
  </head>
  <body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preview)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:620px;background:#ffffff;border:1px solid #e4e4e7;border-radius:18px;overflow:hidden;box-shadow:0 16px 40px rgba(24,24,27,0.08);">
            <tr>
              <td align="center" style="background:#ffffff;padding:24px 32px 8px;border-bottom:4px solid #facc15;">
                <a href="${appUrl("/")}" style="text-decoration:none;">
                  <img src="${logo}" width="150" height="150" alt="${BRAND_NAME}" style="display:block;width:150px;height:150px;border:0;outline:none;">
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:34px 32px 12px;">
                <p style="margin:0 0 12px;font-size:12px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;color:#ca8a04;">${escapeHtml(eyebrow)}</p>
                <h1 style="margin:0;font-size:28px;line-height:1.2;color:#111111;">${escapeHtml(title)}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:8px 32px 24px;font-size:16px;line-height:1.7;color:#3f3f46;">
                ${body}
              </td>
            </tr>
            ${action
      ? `<tr>
              <td style="padding:0 32px 28px;">
                <a href="${action.href}" style="display:inline-block;background:#facc15;color:#111111;text-decoration:none;font-weight:800;font-size:15px;padding:14px 22px;border-radius:10px;">${escapeHtml(action.label)}</a>
              </td>
            </tr>`
      : ""
    }
            ${secondary
      ? `<tr>
              <td style="padding:0 32px 28px;">
                <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:16px;">
                  ${secondary}
                </div>
              </td>
            </tr>`
      : ""
    }
            ${signoff
      ? `<tr>
              <td style="padding:0 32px 30px;font-size:16px;line-height:1.6;color:#3f3f46;">
                <p style="margin:0;">${escapeHtml(signoff)}</p>
                <p style="margin:4px 0 0;font-weight:800;color:#111111;">The SOEA Team</p>
                <p style="margin:0;font-size:14px;color:#71717a;">School of Events Africa</p>
              </td>
            </tr>`
      : ""
    }
            <tr>
              <td style="padding:22px 32px;background:#fafafa;border-top:1px solid #e4e4e7;">
                <p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#71717a;">${escapeHtml(footerNote || "If you did not request this email, you can safely ignore it.")}</p>
                <p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#71717a;">Do you have a question? Reply to this email or send us a WhatsApp message on ${HELP_LINE}.</p>
                <p style="margin:0;font-size:12px;color:#a1a1aa;">Copyright ${currentYear} ${BRAND_NAME}. All rights reserved.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function verificationEmailTemplate({ name, otp }) {
  const safeName = escapeHtml(name);
  const safeOtp = escapeHtml(otp);

  return emailLayout({
    preview: "Use your School of Events Africa code to verify your email address.",
    eyebrow: "Account verification",
    title: "Confirm your email address",
    body: `
      <p style="margin:0 0 16px;">Hello ${safeName},</p>
      <p style="margin:0 0 16px;">Welcome to School of Events Africa. Enter the code below to verify your email address and activate your account.</p>
      <p style="margin:0;">This code expires in 15 minutes.</p>
    `,
    secondary: `
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#71717a;text-transform:uppercase;letter-spacing:0.08em;">Your verification code</p>
      <p style="margin:0;font-size:34px;line-height:1.2;font-weight:800;letter-spacing:8px;color:#111111;">${safeOtp}</p>
    `,
    footerNote:
      "If you did not create a School of Events Africa account, you can safely ignore this email.",
  });
}

export function newDeviceEmailTemplate({ name, otp, device }) {
  const safeName = escapeHtml(name);
  const safeOtp = escapeHtml(otp);
  const safeDevice = escapeHtml(device || "a new device");

  return emailLayout({
    preview: "Use this code to finish logging in to School of Events Africa on a new device.",
    eyebrow: "New device",
    title: "Confirm it is you",
    body: `
      <p style="margin:0 0 16px;">Hello ${safeName},</p>
      <p style="margin:0 0 16px;">Someone, hopefully you, just entered your password on ${safeDevice}. Enter the code below to finish logging in. You will only need to do this once on that device.</p>
      <p style="margin:0;">This code expires in 15 minutes.</p>
    `,
    secondary: `
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#71717a;text-transform:uppercase;letter-spacing:0.08em;">Your login code</p>
      <p style="margin:0;font-size:34px;line-height:1.2;font-weight:800;letter-spacing:8px;color:#111111;">${safeOtp}</p>
    `,
    footerNote:
      "If this was not you, do not share this code. Change your password straight away from the Forgot password link on the login page.",
  });
}

export function passwordResetEmailTemplate({ name, otp }) {
  const safeName = escapeHtml(name);
  const safeOtp = escapeHtml(otp);

  return emailLayout({
    preview: "Use your School of Events Africa reset code to create a new password.",
    eyebrow: "Password reset",
    title: "Reset your password",
    body: `
      <p style="margin:0 0 16px;">Hello ${safeName},</p>
      <p style="margin:0 0 16px;">We received a request to reset the password for your School of Events Africa account. Enter the code below on the reset password page.</p>
      <p style="margin:0;">This code expires in 10 minutes.</p>
    `,
    secondary: `
      <p style="margin:0 0 8px;font-size:13px;font-weight:700;color:#71717a;text-transform:uppercase;letter-spacing:0.08em;">Your reset code</p>
      <p style="margin:0;font-size:34px;line-height:1.2;font-weight:800;letter-spacing:8px;color:#111111;">${safeOtp}</p>
    `,
    footerNote:
      "If you did not request a password reset, your password is unchanged and you can ignore this email.",
  });
}

export function adminInviteEmailTemplate({ name, inviterName, link }) {
  const safeName = escapeHtml(name);
  const safeInviterName = escapeHtml(inviterName || "A super admin");
  const safeLink = escapeHtml(link);

  return emailLayout({
    preview:
      "You have been invited to join School of Events Africa as an administrator.",
    eyebrow: "Admin invitation",
    title: "You are invited to become an admin",
    body: `
      <p style="margin:0 0 16px;">Hello ${safeName},</p>
      <p style="margin:0 0 16px;">${safeInviterName} has invited you to join School of Events Africa as an administrator. Once your password is created, you will be able to manage courses and support learners from the admin dashboard.</p>
      <p style="margin:0;">For your security, this invitation expires in 7 days.</p>
    `,
    action: {
      href: safeLink,
      label: "Create Admin Password",
    },
    secondary: `
      <p style="margin:0 0 10px;font-size:13px;line-height:1.6;color:#71717a;">Button not working? Copy and paste this secure invitation link into your browser:</p>
      <p style="margin:0;word-break:break-all;font-size:13px;line-height:1.6;color:#3f3f46;">${safeLink}</p>
    `,
    footerNote:
      "If you were not expecting this invitation, you can safely ignore this email.",
  });
}

export function bookPreorderConfirmationEmailTemplate({
  fullName,
  bookTitle,
  quantity,
  amount,
  currency = "NGN",
  reference,
  communityUrl,
}) {
  const safeName = escapeHtml(fullName);
  const safeBookTitle = escapeHtml(bookTitle);
  const safeReference = escapeHtml(reference);
  const formattedAmount = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
  }).format(amount);

  return emailLayout({
    preview: `Your preorder for ${bookTitle} is confirmed.`,
    eyebrow: "Preorder confirmed",
    title: "You are officially on the list 🎉",
    body: `
      <p style="margin:0 0 16px;">Hi ${safeName},</p>
      <p style="margin:0 0 16px;">Thank you for pre-ordering <strong>${safeBookTitle}</strong>. You have secured your copy before the official release.</p>
      <p style="margin:0;">This book is more than pages. It is a collection of lessons, conversations and experiences created for people who know they are capable of more.</p>
    `,
    secondary: `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td style="padding:4px 0;color:#71717a;font-size:13px;">Book</td>
          <td align="right" style="padding:4px 0;font-weight:700;color:#111111;">${safeBookTitle}</td>
        </tr>
        <tr>
          <td style="padding:4px 0;color:#71717a;font-size:13px;">Quantity</td>
          <td align="right" style="padding:4px 0;color:#3f3f46;">${quantity}</td>
        </tr>
        <tr>
          <td style="padding:4px 0;color:#71717a;font-size:13px;">Amount paid</td>
          <td align="right" style="padding:4px 0;font-weight:700;color:#111111;">${escapeHtml(formattedAmount)}</td>
        </tr>
        <tr>
          <td style="padding:4px 0;color:#71717a;font-size:13px;">Reference</td>
          <td align="right" style="padding:4px 0;color:#3f3f46;">${safeReference}</td>
        </tr>
      </table>
    `,
    action: communityUrl
      ? {
          href: escapeHtml(communityUrl),
          label: "Join the Launch Community",
        }
      : undefined,
    footerNote: "Questions about your preorder? Just reply to this email.",
  });
}

export function paymentInvoiceEmailTemplate({
  name,
  courseTitle,
  amount,
  currency = "NGN",
  reference,
  paidAt,
  courseLink,
}) {
  const safeName = escapeHtml(name);
  const safeCourseTitle = escapeHtml(courseTitle);
  const safeReference = escapeHtml(reference);
  const safeCourseLink = escapeHtml(courseLink);
  const formattedAmount = new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
  }).format(amount);
  const formattedDate = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(paidAt ? new Date(paidAt) : new Date());

  return emailLayout({
    preview: `Payment confirmed for ${courseTitle}.`,
    eyebrow: "Payment receipt",
    title: "Your course payment is confirmed",
    body: `
      <p style="margin:0 0 16px;">Hello ${safeName},</p>
      <p style="margin:0 0 16px;">Thank you for your payment. Your lifetime access to <strong>${safeCourseTitle}</strong> is now active.</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0;border-collapse:collapse;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">
        <tr>
          <td style="padding:14px 16px;background:#fafafa;color:#71717a;font-size:13px;">Course</td>
          <td align="right" style="padding:14px 16px;font-weight:700;color:#111111;">${safeCourseTitle}</td>
        </tr>
        <tr>
          <td style="padding:14px 16px;background:#fafafa;color:#71717a;font-size:13px;border-top:1px solid #e4e4e7;">Amount paid</td>
          <td align="right" style="padding:14px 16px;font-weight:800;color:#111111;border-top:1px solid #e4e4e7;">${escapeHtml(formattedAmount)}</td>
        </tr>
        <tr>
          <td style="padding:14px 16px;background:#fafafa;color:#71717a;font-size:13px;border-top:1px solid #e4e4e7;">Reference</td>
          <td align="right" style="padding:14px 16px;color:#3f3f46;border-top:1px solid #e4e4e7;">${safeReference}</td>
        </tr>
        <tr>
          <td style="padding:14px 16px;background:#fafafa;color:#71717a;font-size:13px;border-top:1px solid #e4e4e7;">Date</td>
          <td align="right" style="padding:14px 16px;color:#3f3f46;border-top:1px solid #e4e4e7;">${escapeHtml(formattedDate)}</td>
        </tr>
      </table>
      <p style="margin:0;">You can start learning right away from your dashboard.</p>
    `,
    action: {
      href: safeCourseLink,
      label: "Start Learning",
    },
    footerNote:
      "This receipt confirms successful payment and lifetime access to the course.",
  });
}
