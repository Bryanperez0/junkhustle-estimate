// End-to-end smoke test on a phone-sized browser.
// 1) Start the site:  npx netlify-cli dev   (serves http://localhost:8888)
// 2) Run:            node tests/e2e.mjs [baseUrl] [screenshotDir]
// Netlify Forms only stores submissions on the deployed site, so the booking
// POST is intercepted here and its fields are checked instead.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const BASE = process.argv[2] || "http://localhost:8888";
const SHOTS = process.argv[3] || "";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC",
  "base64"
);

const browser = await chromium.launch();
const results = [];
async function run(name, fn, contextOptions = { ...devices["iPhone 13"] }) {
  const ctx = await browser.newContext(contextOptions);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await fn(page);
    assert.deepEqual(errors, [], "no page errors");
    results.push(["PASS", name]);
  } catch (e) {
    results.push(["FAIL", name, e.message]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/FAIL-${name.replace(/\W+/g, "_")}.png`, fullPage: true });
  }
  await ctx.close();
}
const shot = (page, n) => SHOTS && page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });

async function details(page, { construction = "no", elevator = "no", longCarry = "no", firstTime = "no", stairs = 0 } = {}) {
  await page.selectOption("#city", "West Palm Beach");
  if (construction) await page.check(`input[name=construction][value=${construction}]`);
  await page.check(`input[name=elevator][value=${elevator}]`);
  if (elevator === "no") {
    await page.fill("#stairs", String(stairs));
    await page.dispatchEvent("#stairs", "input");
  }
  await page.check(`input[name=longCarry][value=${longCarry}]`);
  await page.check(`input[name=firstTime][value=${firstTime}]`);
}

async function book(page, captured) {
  await page.route("**/", (route) => {
    if (route.request().method() === "POST") {
      captured.body = new URLSearchParams(route.request().postData());
      return route.fulfill({ status: 200, body: "ok" });
    }
    return route.continue();
  });
  await page.fill("#fName", "Test Customer");
  await page.fill("#fPhone", "5615550123");
  await page.fill("#fEmail", "test.customer@example.org");
  await page.fill("#fAddress", "123 Example St");
  const min = await page.getAttribute("#fDate", "min");
  await page.fill("#fDate", min);
  await page.dispatchEvent("#fDate", "change");
  await page.locator("input[name=time_choice]:not([disabled])").first().check();
  await page.click("#submitBtn");
  await page.waitForSelector("[data-step='5']:not(.hidden)");
  return min;
}

// A. Manual path, 1 couch
await run("Manual items -> price -> booking -> confirmation", async (page) => {
  await page.goto(BASE);
  await shot(page, "1-start");
  await page.click("#tabItems");
  await page.click("[data-kind=item][data-id=couch][data-delta='1']");
  await shot(page, "2-items");
  await page.click("#toStep2");
  await details(page);
  await shot(page, "3-details");
  await page.click("#toStep3");
  assert.equal(await page.textContent("#priceRange"), "$175 – $250");
  assert.match(await page.textContent(".estimate-only"), /Estimate only\. Final price is confirmed on-site before any work starts\./);
  await shot(page, "4-price");
  await page.click("#toStep4");
  const msg = await page.textContent("#dateMsg");
  assert.ok(/before noon|Need it today/.test(msg), "date message shown");
  await shot(page, "5-book");
  const captured = {};
  await book(page, captured);
  const b = captured.body;
  assert.equal(b.get("form-name"), "booking");
  assert.equal(b.get("price_range"), "$175 – $250");
  assert.equal(b.get("items"), "1 × Couch / sofa");
  assert.equal(b.get("city"), "West Palm Beach");
  assert.ok(b.get("time_of_day"));
  assert.ok(!b.has("time_choice"));
  assert.match(b.get("estimate_summary"), /Estimate: \$175 – \$250/);
  const sms = await page.getAttribute("#smsBtn", "href");
  assert.ok(sms.startsWith("sms:+15618308800?&body="));
  assert.equal(await page.isVisible("#smsBtn"), true, "phone shows the text button");
  assert.equal(await page.isVisible("#copyBtn"), false);
  assert.match(decodeURIComponent(sms), /Couch \/ sofa/);
  await shot(page, "6-confirmation");
});

// B. AI not configured -> friendly fallback to item list
await run("AI unavailable falls back to item list", async (page) => {
  await page.goto(BASE);
  await page.setInputFiles("#photoInput", { name: "junk.png", mimeType: "image/png", buffer: PNG });
  await page.click("#analyzeBtn");
  await page.waitForSelector("#panelItems:not(.hidden)", { timeout: 35000 });
  assert.match(await page.textContent("#aiBanner"), /No problem\. Pick your items below/);
  await shot(page, "7-ai-fallback");
});

// C. AI success (mocked response) loads into the item list
await run("AI results load into editable list with flags", async (page) => {
  await page.route("**/.netlify/functions/estimate", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        items: [
          { name: "Couch / sofa", list_id: "couch", quantity: 1, category: "household", cy_low: 2, cy_high: 4 },
          { name: "Office desk", list_id: null, quantity: 1, category: "household", cy_low: 1, cy_high: 1.5 },
          { name: "Drywall pile", list_id: null, quantity: 1, category: "construction_debris", cy_low: 2, cy_high: 2 },
          { name: "Tire", list_id: null, quantity: 2, category: "tire", cy_low: 0.2, cy_high: 0.2, tire_type: "regular", has_rim: true },
        ],
        hazardous: { found: true, items: ["Paint cans"] },
        demolition: { found: true, items: ["Shed"] },
        notes: "",
      }),
    })
  );
  await page.goto(BASE);
  await page.setInputFiles("#photoInput", { name: "junk.png", mimeType: "image/png", buffer: PNG });
  await page.click("#analyzeBtn");
  await page.waitForSelector("#panelItems:not(.hidden)");
  assert.match(await page.textContent("#aiBanner"), /found 5 items/);
  assert.equal(await page.locator(".tag-ai").count(), 2);
  assert.match(await page.textContent("#aiFlags"), /This needs a demolition quote\. Call or text \(561\) 830-8800\./);
  assert.match(await page.textContent("#aiFlags"), /hazardous/);
  await shot(page, "8-ai-results");
  // customer edits: remove the desk
  await page.click("[data-remove-extra]:near(:text('Office desk'))");
  assert.equal(await page.locator(".tag-ai").count(), 1);
  await page.click("#toStep2");
  assert.equal(await page.isChecked("input[name=construction][value=yes]"), true, "AI pre-filled construction");
  assert.equal(await page.isDisabled("input[name=construction][value=no]"), true);
  await details(page, { construction: null });
  await page.click("#toStep3");
  // couch 2-4 + drywall 2 + 2 tires 0.4 = 4.4-6.4 cy -> $250/$325, +50%/+60%, tires $14
  assert.equal(await page.textContent("#priceRange"), "$389 – $534");
  assert.match(await page.textContent("#priceNotes"), /whole load is priced as construction debris/);
  await shot(page, "9-ai-price");
});

// D. Big cleanout + deposit, elevator replaces stairs
await run("Big cleanout, deposit, elevator", async (page) => {
  await page.goto(BASE);
  await page.click("#tabItems");
  await page.fill("#debrisCy", "21");
  await page.dispatchEvent("#debrisCy", "input");
  await page.click("#toStep2");
  await details(page, { construction: null, elevator: "yes" });
  assert.equal(await page.isDisabled("#stairs"), true, "stairs disabled with elevator");
  await page.click("#toStep3");
  assert.equal(await page.textContent("#priceRange"), "$1,610 – $1,712");
  const notes = await page.textContent("#priceNotes");
  assert.match(notes, /Big cleanout/);
  assert.match(notes, /Jobs over \$1,500 require a 20% deposit\./);
  await shot(page, "10-big-cleanout-price");
  await page.click("#toStep4");
  const { minDate, today } = await page.evaluate(async () => {
    const p = await import("/js/pricing.js");
    return { minDate: document.querySelector("#fDate").min, today: p.bookingDateRules(new Date()).today };
  });
  assert.ok(minDate > today, "big cleanout earliest date is tomorrow");
  assert.match(await page.textContent("#dateMsg"), /next-day pickup at the earliest/);
  const captured = {};
  await book(page, captured);
  assert.equal(captured.body.get("big_cleanout"), "Yes");
  assert.equal(captured.body.get("deposit_required"), "Yes (20%)");
  assert.equal(captured.body.get("stairs_flights"), "n/a (elevator)");
  assert.equal(await page.isVisible("#confirmDeposit"), true);
});

// E. Validation never dead-ends
await run("Empty item list and missing answers show messages", async (page) => {
  await page.goto(BASE);
  await page.click("#toStep2");
  assert.match(await page.textContent("#step1Error"), /Add at least one item/);
  await page.click("[data-kind=item][data-id=tv][data-delta='1']");
  await page.click("#toStep2");
  await page.click("#toStep3");
  assert.match(await page.textContent("#step2Error"), /Please answer/);
});

// F. Video: the browser sends still frames, not the video file
for (const [file, mimeType] of [["walkaround.webm", "video/webm"], ["walkaround.mp4", "video/mp4"]]) {
  await run(`Video upload sends frames (${file})`, async (page) => {
    let sent;
    await page.route("**/.netlify/functions/estimate", (route) => {
      sent = JSON.parse(route.request().postData());
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          items: [{ name: "Couch / sofa", list_id: "couch", quantity: 1, category: "household", cy_low: 2, cy_high: 4 }],
          hazardous: { found: false, items: [] },
          demolition: { found: false, items: [] },
          notes: "",
        }),
      });
    });
    await page.goto(BASE);
    const buffer = readFileSync(new URL(`./fixtures/${file}`, import.meta.url));
    await page.setInputFiles("#photoInput", [
      { name: file, mimeType, buffer },
      { name: "second." + file.split(".")[1], mimeType, buffer },
      { name: "junk.png", mimeType: "image/png", buffer: PNG },
    ]);
    assert.equal(await page.locator(".thumb video").count(), 1, "only one video kept");
    assert.equal(await page.locator(".thumb img").count(), 1);
    assert.match(await page.textContent("#aiStatus"), /One video at a time/);
    await shot(page, `10-video-thumbs-${file}`);
    await page.click("#analyzeBtn");
    await page.waitForSelector("#panelItems:not(.hidden)", { timeout: 40000 });
    assert.match(await page.textContent("#aiBanner"), /found 1 item/);
    assert.equal(sent.images.length, 1, "photo sent");
    assert.equal(sent.videoFrames.length, 6, "6 frames sent");
    assert.equal(new Set(sent.videoFrames).size, 6, "frames differ");
    assert.ok(JSON.stringify(sent).length < 1_500_000, "small upload");
  });
}

// G. Computer: no texting app, so show the number and a copy button
await run(
  "Desktop confirmation shows copy button, not text link",
  async (page) => {
    await page.goto(BASE);
    await page.click("#tabItems");
    await page.click("[data-kind=item][data-id=couch][data-delta='1']");
    await page.click("#toStep2");
    await details(page);
    await page.click("#toStep3");
    await page.click("#toStep4");
    await book(page, {});
    assert.equal(await page.isVisible("#smsBtn"), false, "no sms link on a computer");
    assert.equal(await page.isVisible("#copyBtn"), true);
    assert.match(await page.textContent("#desktopActions"), /\(561\) 830-8800/);
    await page.click("#copyBtn");
    await page.waitForFunction(() => document.querySelector("#copyStatus").textContent.length > 0);
    assert.match(await page.textContent("#copyStatus"), /Copied/);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /Couch \/ sofa/);
    assert.match(copied, /Estimate: \$175 – \$250/);
    await shot(page, "11-desktop-confirmation");
  },
  { viewport: { width: 1280, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] }
);

await browser.close();
for (const r of results) console.log(r.join("  "));
process.exit(results.some((r) => r[0] === "FAIL") ? 1 : 0);
