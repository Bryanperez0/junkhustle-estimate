// Emails the customer a copy of their booking request.
// Netlify runs this automatically after each VERIFIED form submission
// (spam-flagged ones don't trigger it, and outside requests are blocked).
// Sends through Gmail. Set these in the Netlify UI (never in code):
//   GMAIL_USER          the Gmail address to send from, e.g. junkhustlefl@gmail.com
//   GMAIL_APP_PASSWORD  a Google "app password" for that account (not the normal password)
// If either is missing, the booking still goes through; the email is just skipped.
import nodemailer from "nodemailer";
import { CONFIG } from "../../public/js/config.js";

const env = (name) => (globalThis.Netlify?.env?.get(name) ?? process.env[name] ?? "").trim();
const clip = (v, max = 300) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, max);
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;

/** "2026-12-10" -> "Thursday, December 10, 2026" (no time zone shift). */
function fmtDate(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/** Build the customer email from the submitted form fields. Returns null if there's no usable email. */
export function buildBookingEmail(data) {
  const to = clip(data?.email, 100);
  if (!EMAIL_RE.test(to)) return null;
  const B = CONFIG.business;
  const first = clip(data.name, 80).split(/\s+/)[0] || "there";
  const items = [clip(data.items, 1000), data.other_items ? `Other: ${clip(data.other_items, 500)}` : ""].filter(Boolean).join("; ");
  const date = fmtDate(clip(data.date, 20));
  const rows = [
    ["Name", clip(data.name, 80)],
    ["Phone", clip(data.phone, 20)],
    ["Pickup address", [clip(data.address, 160), clip(data.city, 60)].filter(Boolean).join(", ")],
    ["Preferred date", date],
    ["Time of day", clip(data.time_of_day, 60)],
    ["Items", items],
    ["Estimate", clip(data.price_range, 60)],
    ["Your notes", clip(data.notes, 1000)],
  ].filter(([, v]) => v);
  const deposit =
    data.deposit_required === "Yes"
      ? `Jobs over $${CONFIG.deposit.over.toLocaleString("en-US")} require a ${CONFIG.deposit.percent}% deposit.`
      : "";
  // "Cash, Card, Zelle" -> "cash, card, or Zelle" (brand names keep their capital).
  const methods = CONFIG.payment.map((p) => (/^(cash|card|check)$/i.test(p) ? p.toLowerCase() : p));
  const payment = `Payment: ${methods.join(", ").replace(/, ([^,]*)$/, ", or $1")}.`;
  const intro = `Thanks for choosing JunkHustle. We got your pickup request. It is not confirmed yet: we'll text you at ${clip(data.phone, 20)} to confirm an exact 1-hour arrival window.`;
  const estimateNote = "Estimate only. Final price is confirmed on-site before any work starts.";
  const contact = `Questions or changes? Call or text ${B.phoneDisplay}, or reply to this email.`;

  const text = [
    `Hi ${first},`,
    "",
    intro,
    "",
    "YOUR PICKUP REQUEST",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    "",
    estimateNote,
    deposit,
    payment,
    "",
    contact,
    "",
    "JunkHustle Junk Removal LLC",
    "Family-owned · Licensed & insured · Palm Beach County, FL",
  ]
    .filter((l, i, a) => l !== "" || a[i - 1] !== "")
    .join("\n");

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#011730">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;padding:24px">
<p style="margin:0 0 12px">Hi ${esc(first)},</p>
<p style="margin:0 0 16px">${esc(intro)}</p>
<h2 style="font-size:18px;margin:0 0 8px;color:#011730">Your pickup request</h2>
<table style="width:100%;border-collapse:collapse;font-size:15px">${rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 8px 6px 0;border-bottom:1px solid #e3e7ee;font-weight:bold;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:6px 0;border-bottom:1px solid #e3e7ee">${esc(v)}</td></tr>`
    )
    .join("")}</table>
<p style="margin:16px 0 4px;font-size:14px;color:#4a5568">${esc(estimateNote)}</p>
${deposit ? `<p style="margin:4px 0;font-size:14px;color:#8a4b00">${esc(deposit)}</p>` : ""}
<p style="margin:4px 0 16px;font-size:14px">${esc(payment)}</p>
<p style="margin:0 0 16px">${esc(contact)}</p>
<p style="margin:0;font-size:13px;color:#4a5568"><strong style="color:#5c6b10">JunkHustle Junk Removal LLC</strong><br>Family-owned · Licensed &amp; insured · Palm Beach County, FL</p>
</div></body></html>`;

  return {
    to,
    subject: `Your JunkHustle pickup request${date ? ` for ${date}` : ""}`,
    text,
    html,
  };
}

export default async (req) => {
  let payload;
  try {
    ({ payload } = await req.json());
  } catch {
    return new Response("bad request", { status: 400 });
  }
  if (payload?.form_name !== "booking") return new Response("ignored");

  const mail = buildBookingEmail(payload.data || {});
  if (!mail) {
    console.warn("Booking email skipped: no valid customer email");
    return new Response("skipped");
  }
  const user = env("GMAIL_USER");
  const pass = env("GMAIL_APP_PASSWORD");
  if (!user || !pass) {
    console.warn("Booking email skipped: GMAIL_USER / GMAIL_APP_PASSWORD not set in Netlify");
    return new Response("not configured");
  }

  try {
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass },
      connectionTimeout: 10000,
      socketTimeout: 15000,
    });
    await transporter.sendMail({
      from: `"JunkHustle Junk Removal" <${user}>`,
      replyTo: CONFIG.business.email,
      ...mail,
    });
    console.log(`Booking email sent (submission ${payload.id || "?"})`);
    return new Response("sent");
  } catch (e) {
    // Codes only: error messages can contain the customer's address.
    // EAUTH usually means the app password is wrong or 2-step verification is off.
    console.error(`Booking email failed: ${e?.code || "error"} ${e?.responseCode || ""}`.trim());
    return new Response("send failed", { status: 500 });
  }
};
