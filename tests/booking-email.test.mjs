// Checks the customer confirmation email built from a booking submission.
import test from "node:test";
import assert from "node:assert/strict";
import handler, { buildBookingEmail, buildOwnerEmail } from "../netlify/functions/submission-created.mjs";

const data = {
  name: "Test Customer",
  phone: "5615550123",
  email: "test.customer@example.org",
  address: "123 Example St",
  city: "West Palm Beach",
  date: "2026-12-10",
  time_of_day: "Morning (7–11am)",
  items: "1 × Couch / sofa",
  other_items: "",
  price_range: "$175 – $250",
  deposit_required: "No",
  notes: "Gate code <1234>",
};

test("email has the booking details and says it's a request", () => {
  const m = buildBookingEmail(data);
  assert.equal(m.to, "test.customer@example.org");
  assert.equal(m.subject, "Your JunkHustle pickup request for Thursday, December 10, 2026");
  assert.match(m.text, /^Hi Test,/);
  assert.match(m.text, /not confirmed yet: we'll text you at 5615550123/);
  assert.match(m.text, /Pickup address: 123 Example St, West Palm Beach/);
  assert.match(m.text, /Items: 1 × Couch \/ sofa/);
  assert.match(m.text, /Estimate: \$175 – \$250/);
  assert.match(m.text, /Estimate only\. Final price is confirmed on-site/);
  assert.match(m.text, /Payment: cash, card, or Zelle\./);
  assert.match(m.text, /\(561\) 830-8800/);
  assert.doesNotMatch(m.text, /deposit/i);
  assert.match(m.html, /Gate code &lt;1234&gt;/, "customer text is escaped in HTML");
  assert.doesNotMatch(m.html, /<1234>/);
});

test("deposit line appears when required", () => {
  const m = buildBookingEmail({ ...data, deposit_required: "Yes" });
  assert.match(m.text, /Jobs over \$1,500 require a 20% deposit\./);
});

test("no email for a missing or bad address", () => {
  assert.equal(buildBookingEmail({ ...data, email: "" }), null);
  assert.equal(buildBookingEmail({ ...data, email: "not-an-email" }), null);
  assert.equal(buildBookingEmail({ ...data, email: "a@b.com, c@d.com" }), null);
});

test("handler ignores other forms and skips when Gmail isn't set up", async () => {
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  const post = (payload) => handler(new Request("http://x/", { method: "POST", body: JSON.stringify({ payload }) }));
  assert.equal(await (await post({ form_name: "contact", data })).text(), "ignored");
  assert.equal(await (await post({ form_name: "booking", data })).text(), "not configured");
});

test("owner alert is a new-booking notification, not the customer's copy", () => {
  const m = buildOwnerEmail({ ...data, volume_cu_yd: "2–4", first_time_customer: "Yes" }, "sub123");
  assert.equal(m.subject, "New booking request: Test Customer – Thursday, December 10, 2026, Morning (7–11am) – $175 – $250");
  assert.equal(m.replyTo, "test.customer@example.org", "replying goes to the customer");
  assert.match(m.text, /^NEW BOOKING REQUEST/);
  assert.match(m.text, /NOT confirmed yet\. Text the customer to confirm/);
  assert.match(m.text, /Phone: 5615550123/);
  assert.match(m.text, /Email: test\.customer@example\.org/);
  assert.match(m.text, /Volume: 2–4 cu yd/);
  assert.match(m.text, /First-time customer: Yes/);
  assert.match(m.text, /submission ID: sub123/);
  assert.match(m.html, /href="sms:\+15615550123\?&amp;body=Hi%20Test%2C%20this%20is%20JunkHustle/);
  assert.match(m.html, /href="tel:\+15615550123"/);
  assert.match(m.html, /Gate code &lt;1234&gt;/);
  assert.doesNotMatch(m.text, /Thanks for choosing JunkHustle/, "not the customer wording");
});

test("owner alert flags big cleanouts and deposits, and works without an email", () => {
  const m = buildOwnerEmail({ ...data, email: "", big_cleanout: "Yes", deposit_required: "Yes", ai_flags: "Hazardous: Paint cans" });
  assert.equal(m.replyTo, undefined);
  assert.match(m.text, /Big cleanout: more than one trailer/);
  assert.match(m.text, /Deposit required: over \$1,500, 20%/);
  assert.match(m.text, /AI flags: Hazardous: Paint cans/);
  assert.doesNotMatch(m.html, /mailto:/);
});
