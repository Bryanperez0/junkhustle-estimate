// After each booking: emails the owner a "new booking request" alert, and
// emails the customer a copy of their request.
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

/** Customer phone as +1XXXXXXXXXX for tel:/sms: links, or "" if it doesn't look like a US number. */
function e164(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  if (d.length === 10) return `+1${d}`;
  if (d.length === 11 && d.startsWith("1")) return `+${d}`;
  return "";
}

/** Notification for the owner: a new customer wants to book. Always built (even without a customer email). */
export function buildOwnerEmail(data, submissionId = "") {
  const v = (k, max = 300) => clip(data?.[k], max);
  const name = v("name", 80) || "A customer";
  const first = name.split(/\s+/)[0];
  const date = fmtDate(v("date", 20));
  const custEmail = EMAIL_RE.test(v("email", 100)) ? v("email", 100) : "";
  const tel = e164(v("phone", 20));
  const confirmText = `Hi ${first}, this is JunkHustle Junk Removal. We got your pickup request for ${date}${v("time_of_day", 60) ? `, ${v("time_of_day", 60)}` : ""}. We'll be there between ___. Reply YES to confirm.`;
  const yes = (k) => (v(k, 10) === "Yes" ? "Yes" : v(k, 10) === "No" ? "No" : v(k, 10));

  const customer = [
    ["Name", name],
    ["Phone", v("phone", 20)],
    ["Email", custEmail || v("email", 100)],
    ["Address", [v("address", 160), v("city", 60)].filter(Boolean).join(", ")],
  ];
  const job = [
    ["Preferred date", date],
    ["Time of day", v("time_of_day", 60)],
    ["Estimate", v("price_range", 60)],
    ["Items", v("items", 1000)],
    ["Other items", v("other_items", 500)],
    ["Volume", v("volume_cu_yd", 30) ? `${v("volume_cu_yd", 30)} cu yd` : ""],
    ["Price breakdown", v("price_breakdown", 1000)],
    ["Construction debris", yes("construction_debris")],
    ["Elevator", yes("elevator")],
    ["Flights of stairs", v("stairs_flights", 5)],
    ["Long carry", yes("long_carry")],
    ["First-time customer", yes("first_time_customer")],
    ["Big cleanout (over 1 trailer)", yes("big_cleanout")],
    ["Deposit required", yes("deposit_required")],
    ["AI photo estimate used", yes("ai_photo_estimate_used")],
    ["AI flags", v("ai_flags", 300)],
    ["Customer notes", v("notes", 1000)],
  ];
  const keep = (rows) => rows.filter(([, val]) => val);
  const alerts = [
    yes("big_cleanout") === "Yes" ? "Big cleanout: more than one trailer, so book a next-day slot or later." : "",
    yes("deposit_required") === "Yes" ? `Deposit required: over $${CONFIG.deposit.over.toLocaleString("en-US")}, ${CONFIG.deposit.percent}%.` : "",
    v("ai_flags", 300) ? `AI flags: ${v("ai_flags", 300)}` : "",
  ].filter(Boolean);

  const text = [
    "NEW BOOKING REQUEST from the estimate site.",
    "It is NOT confirmed yet. Text the customer to confirm an exact 1-hour arrival window.",
    "",
    ...alerts,
    alerts.length ? "" : null,
    "CUSTOMER",
    ...keep(customer).map(([k, val]) => `${k}: ${val}`),
    "",
    "JOB",
    ...keep(job).map(([k, val]) => `${k}: ${val}`),
    "",
    custEmail ? "Reply to this email to write back to the customer." : "",
    submissionId ? `Netlify submission ID: ${submissionId}` : "",
  ]
    .filter((l) => l !== null)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

  const btn = (href, label, primary) =>
    `<a href="${esc(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold;${
      primary ? "background:#5c6b10;color:#fff" : "border:2px solid #011730;color:#011730"
    }">${esc(label)}</a>`;
  const table = (rows) =>
    `<table style="width:100%;border-collapse:collapse;font-size:15px;margin-bottom:16px">${keep(rows)
      .map(
        ([k, val]) =>
          `<tr><td style="padding:6px 8px 6px 0;border-bottom:1px solid #e3e7ee;font-weight:bold;vertical-align:top;width:40%">${esc(k)}</td><td style="padding:6px 0;border-bottom:1px solid #e3e7ee">${esc(val)}</td></tr>`
      )
      .join("")}</table>`;

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#011730">
<div style="max-width:600px;margin:0 auto;background:#fff;border-radius:10px;padding:24px">
<p style="margin:0 0 4px;font-size:13px;font-weight:bold;color:#5c6b10;letter-spacing:.5px">NEW BOOKING REQUEST</p>
<h1 style="font-size:22px;margin:0 0 4px">${esc(name)} wants a pickup</h1>
<p style="margin:0 0 16px;font-size:16px">${esc([date, v("time_of_day", 60)].filter(Boolean).join(" · "))}${v("price_range", 60) ? ` · <strong>${esc(v("price_range", 60))}</strong>` : ""}</p>
<p style="margin:0 0 16px;padding:10px 12px;background:#fff7e6;border-radius:8px">Not confirmed yet. Text the customer to confirm an exact 1-hour arrival window.</p>
${alerts.map((a) => `<p style="margin:0 0 8px;padding:8px 12px;background:#fdecea;border-radius:8px;color:#8a1c12">${esc(a)}</p>`).join("")}
<div style="margin:8px 0 16px">${[
    tel ? btn(`sms:${tel}?&body=${encodeURIComponent(confirmText)}`, "Text to confirm", true) : "",
    tel ? btn(`tel:${tel}`, "Call customer") : "",
    custEmail ? btn(`mailto:${custEmail}`, "Email customer") : "",
  ].join("")}</div>
<h2 style="font-size:17px;margin:0 0 6px">Customer</h2>
${table(customer)}
<h2 style="font-size:17px;margin:0 0 6px">Job</h2>
${table(job)}
<p style="margin:0;font-size:13px;color:#4a5568">${custEmail ? "Reply to this email to write back to the customer. " : ""}Also saved in Netlify → Forms → booking${submissionId ? ` (ID ${esc(submissionId)})` : ""}.</p>
</div></body></html>`;

  return {
    subject: `New booking request: ${name} – ${[date, v("time_of_day", 60)].filter(Boolean).join(", ")}${v("price_range", 60) ? ` – ${v("price_range", 60)}` : ""}`,
    text,
    html,
    replyTo: custEmail || undefined,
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

  const data = payload.data || {};
  const user = env("GMAIL_USER");
  const pass = env("GMAIL_APP_PASSWORD");
  if (!user || !pass) {
    console.warn("Booking emails skipped: GMAIL_USER / GMAIL_APP_PASSWORD not set in Netlify");
    return new Response("not configured");
  }
  // Owner alerts go to OWNER_EMAIL if set, otherwise the business email in config.js.
  const owner = env("OWNER_EMAIL") || CONFIG.business.email;

  const transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 10000,
    socketTimeout: 15000,
  });
  const id = payload.id || "?";
  const results = [];

  // 1) Owner: "a customer wants to book". Sent first; it matters most.
  try {
    await transporter.sendMail({ from: `"JunkHustle Booking Site" <${user}>`, to: owner, ...buildOwnerEmail(data, payload.id) });
    console.log(`Owner booking alert sent (submission ${id})`);
    results.push("owner sent");
  } catch (e) {
    // Codes only: error messages can contain email addresses.
    // EAUTH usually means the app password is wrong or 2-step verification is off.
    console.error(`Owner booking alert failed: ${e?.code || "error"} ${e?.responseCode || ""}`.trim());
    results.push("owner failed");
  }

  // 2) Customer: a copy of their request.
  const mail = buildBookingEmail(data);
  if (!mail) {
    console.warn("Customer email skipped: no valid customer email");
    results.push("customer skipped");
  } else {
    try {
      await transporter.sendMail({ from: `"JunkHustle Junk Removal" <${user}>`, replyTo: CONFIG.business.email, ...mail });
      console.log(`Customer booking email sent (submission ${id})`);
      results.push("customer sent");
    } catch (e) {
      console.error(`Customer booking email failed: ${e?.code || "error"} ${e?.responseCode || ""}`.trim());
      results.push("customer failed");
    }
  }
  const failed = results.some((r) => r.endsWith("failed"));
  return new Response(results.join(", "), { status: failed ? 500 : 200 });
};
