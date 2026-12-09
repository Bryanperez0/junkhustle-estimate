// JunkHustle Instant Estimate – page logic.
// Prices and rules live in js/config.js. Math lives in js/pricing.js.
import { CONFIG } from "./config.js";
import { calcEstimate, bookingDateRules, availableWindows, validateDate } from "./pricing.js";
import { prepareMedia, requestAiEstimate, isVideo } from "./photos.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const money = (n) => (n < 0 ? "–$" : "$") + Math.abs(Math.round(n)).toLocaleString("en-US");
const range = (lo, hi) => (lo === hi ? money(lo) : `${money(lo)} – ${money(hi)}`);
const cyText = (lo, hi) => (lo === hi ? `~${lo}` : `${lo}–${hi}`);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const B = CONFIG.business;

// ---------------------------------------------------------------------
// State
// ---------------------------------------------------------------------
function freshItems() {
  return {
    qty: Object.fromEntries(CONFIG.items.map((i) => [i.id, 0])),
    extras: [], // { key, name, qty, low, high, category, ai:true }
    tires: { regular: 0, regularRim: 0, semi: 0, semiRim: 0 },
    debrisCy: 0,
  };
}

const state = {
  step: 1,
  items: freshItems(),
  otherNote: "",
  photos: [], // { file, url, video }
  ai: { used: false, hazardous: [], demolition: [], notes: "" },
  details: { city: "", construction: null, elevator: null, stairs: 0, longCarry: null, firstTime: null },
  lastEstimate: null,
  submitted: null,
};
let extraKey = 0;

// ---------------------------------------------------------------------
// Estimate input from state
// ---------------------------------------------------------------------
function buildLines() {
  const lines = [];
  for (const it of CONFIG.items) {
    const q = state.items.qty[it.id];
    if (q > 0) lines.push({ name: it.name, qty: q, low: it.low, high: it.high, category: "household" });
  }
  for (const x of state.items.extras) {
    if (x.qty > 0) lines.push({ name: x.name, qty: x.qty, low: x.low, high: x.high, category: x.category, ai: true });
  }
  return lines;
}

function debrisPresent() {
  return state.items.debrisCy > 0 || state.items.extras.some((x) => x.qty > 0 && x.category === "construction_debris");
}

function estimate() {
  const d = state.details;
  return calcEstimate({
    lines: buildLines(),
    tires: state.items.tires,
    constructionYards: state.items.debrisCy,
    details: {
      construction: d.construction === true || debrisPresent(),
      elevator: d.elevator === true,
      stairs: d.stairs,
      longCarry: d.longCarry === true,
      firstTime: d.firstTime === true,
    },
  });
}

/** Plain-text item list used in the booking, summary, and text message. */
function itemsText() {
  const out = [];
  for (const it of CONFIG.items) {
    const q = state.items.qty[it.id];
    if (q > 0) out.push(`${q} × ${it.name}`);
  }
  for (const x of state.items.extras) {
    if (x.qty > 0)
      out.push(`${x.qty} × ${x.name} (AI estimate ${cyText(x.low, x.high)} cu yd each${x.category === "construction_debris" ? ", construction debris" : ""})`);
  }
  if (state.items.debrisCy > 0) out.push(`Construction debris: ${state.items.debrisCy} cu yd`);
  const t = state.items.tires;
  const R = CONFIG.tires.regular.label;
  const S = CONFIG.tires.semi.label;
  if (t.regular) out.push(`${t.regular} × ${R}, no rim`);
  if (t.regularRim) out.push(`${t.regularRim} × ${R} with rim`);
  if (t.semi) out.push(`${t.semi} × ${S}, no rim`);
  if (t.semiRim) out.push(`${t.semiRim} × ${S} with rim`);
  return out;
}

// ---------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------
function goTo(step, push = true) {
  state.step = step;
  $$(".step").forEach((s) => s.classList.toggle("hidden", Number(s.dataset.step) !== step));
  $$("[data-step-dot]").forEach((li) => {
    const n = Number(li.dataset.stepDot);
    li.classList.toggle("active", n === step);
    li.classList.toggle("done", n < step || step === 5);
  });
  $(".progress").classList.toggle("hidden", step === 5);
  if (step === 2) enterStep2();
  if (step === 3) renderPrice();
  if (step === 4) enterStep4();
  if (push) history.pushState({ step }, "", "");
  window.scrollTo({ top: $("#app").offsetTop - 70, behavior: "smooth" });
}

window.addEventListener("popstate", (e) => {
  const step = (e.state && e.state.step) || 1;
  if (state.step === 5) return; // don't walk back into a submitted form
  goTo(step, false);
});

$$("[data-back]").forEach((b) => b.addEventListener("click", () => history.back()));

// ---------------------------------------------------------------------
// STEP 1 – tabs, photos, items
// ---------------------------------------------------------------------
function showTab(which) {
  const photos = which === "photos";
  $("#panelPhotos").classList.toggle("hidden", !photos);
  $("#panelItems").classList.toggle("hidden", photos);
  $("#tabPhotos").classList.toggle("active", photos);
  $("#tabItems").classList.toggle("active", !photos);
  $("#tabPhotos").setAttribute("aria-selected", String(photos));
  $("#tabItems").setAttribute("aria-selected", String(!photos));
}
$("#tabPhotos").addEventListener("click", () => showTab("photos"));
$("#tabItems").addEventListener("click", () => showTab("items"));
$("#goItems").addEventListener("click", () => showTab("items"));

// Photos
$("#photoInput").addEventListener("change", (e) => {
  const files = Array.from(e.target.files || []).filter(
    (f) => f.type.startsWith("image/") || isVideo(f) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)
  );
  const notes = [];
  let videos = state.photos.filter((p) => p.video).length;
  for (const file of files) {
    if (state.photos.length >= CONFIG.photos.max) {
      notes.push(`Up to ${CONFIG.photos.max} uploads. We kept the first ${CONFIG.photos.max}.`);
      break;
    }
    const video = isVideo(file);
    if (video && videos >= CONFIG.photos.maxVideos) {
      if (!notes.length) notes.push("One video at a time. Remove the first one to use a different video.");
      continue;
    }
    if (video) videos++;
    state.photos.push({ file, url: URL.createObjectURL(file), video });
  }
  setStatus(notes.join(" "));
  e.target.value = "";
  renderThumbs();
});

function renderThumbs() {
  $("#thumbs").innerHTML = state.photos
    .map(
      (p, i) =>
        p.video
          ? `<div class="thumb"><video src="${p.url}#t=0.1" muted playsinline preload="metadata" aria-label="Video"></video><span class="thumb-tag">Video</span><button type="button" data-remove-photo="${i}" aria-label="Remove video">×</button></div>`
          : `<div class="thumb"><img src="${p.url}" alt="Photo ${i + 1}" /><button type="button" data-remove-photo="${i}" aria-label="Remove photo ${i + 1}">×</button></div>`
    )
    .join("");
  $("#analyzeBtn").disabled = state.photos.length === 0;
  $(".upload-btn span").textContent = state.photos.length ? `Add more (${state.photos.length}/${CONFIG.photos.max})` : "Add photos or a video";
  $(".upload-btn").classList.toggle("hidden", state.photos.length >= CONFIG.photos.max);
}
$("#thumbs").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-remove-photo]");
  if (!btn) return;
  const [removed] = state.photos.splice(Number(btn.dataset.removePhoto), 1);
  URL.revokeObjectURL(removed.url);
  renderThumbs();
});

function setStatus(html) {
  $("#aiStatus").innerHTML = html;
}

$("#analyzeBtn").addEventListener("click", async () => {
  const btn = $("#analyzeBtn");
  btn.disabled = true;
  const hasVideo = state.photos.some((p) => p.video);
  setStatus(
    `<span class="spinner"></span>Looking at your ${hasVideo ? (state.photos.length > 1 ? "photos and video" : "video") : "photos"}. This usually takes 10–30 seconds…`
  );
  let result;
  try {
    const media = await prepareMedia(state.photos.map((p) => p.file));
    if (!media.images.length && !media.videoFrames.length) result = { ok: false, reason: "unreadable" };
    else result = await requestAiEstimate(media);
  } catch {
    result = { ok: false, reason: "client_error" };
  }
  btn.disabled = state.photos.length === 0;
  setStatus("");
  if (result.ok) applyAi(result);
  else aiFallback(result.reason);
});

function aiFallback(reason) {
  const why =
    reason === "unreadable"
      ? "We couldn't read those files."
      : reason === "timeout"
        ? "The AI check took too long."
        : "Our photo estimator isn't available right now.";
  showBanner(
    "warn",
    `<p><strong>${why}</strong> No problem. Pick your items below and you'll still get an instant price.</p>`
  );
  showTab("items");
  $("#panelItems").scrollIntoView({ behavior: "smooth", block: "start" });
}

function showBanner(kind, html) {
  const el = $("#aiBanner");
  el.className = `alert alert-${kind}`;
  el.innerHTML = html;
}

function applyAi(res) {
  const items = Array.isArray(res.items) ? res.items : [];
  const fresh = freshItems();
  let found = 0;
  for (const it of items) {
    const q = Math.max(1, Math.min(50, Math.round(Number(it.quantity) || 1)));
    if (it.category === "tire") {
      const key = (it.tire_type === "semi" ? "semi" : "regular") + (it.has_rim ? "Rim" : "");
      fresh.tires[key] += q;
    } else if (it.list_id && it.list_id in fresh.qty && it.category !== "construction_debris") {
      fresh.qty[it.list_id] += q;
    } else {
      fresh.extras.push({
        key: ++extraKey,
        name: String(it.name || "Item").slice(0, 60),
        qty: q,
        low: Number(it.cy_low) || 0,
        high: Math.max(Number(it.cy_high) || 0, Number(it.cy_low) || 0),
        category: it.category === "construction_debris" ? "construction_debris" : "household",
        ai: true,
      });
    }
    found += q;
  }

  state.ai = {
    used: true,
    hazardous: (res.hazardous && res.hazardous.items) || [],
    hazardousFound: !!(res.hazardous && res.hazardous.found),
    demolition: (res.demolition && res.demolition.items) || [],
    demolitionFound: !!(res.demolition && res.demolition.found),
    notes: res.notes || "",
  };

  if (found === 0) {
    renderAiFlags();
    showBanner("warn", "<p><strong>We couldn't spot any items we can price in those photos.</strong> Pick your items below instead.</p>");
    showTab("items");
    return;
  }

  state.items = fresh;
  $("#debrisCy").value = 0;
  if (debrisPresent()) state.details.construction = true; // AI pre-fills Step 2
  renderItems();
  renderAiFlags();
  showBanner(
    "info",
    `<p><strong>Our AI found ${found} item${found > 1 ? "s" : ""} in your photos.</strong> Check the list below. Fix quantities, remove anything that's wrong, or add what it missed.</p>`
  );
  showTab("items");
  $("#panelItems").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderAiFlags() {
  const a = state.ai;
  let html = "";
  if (a.demolitionFound) {
    html += `<div class="alert alert-danger"><p><strong>This needs a demolition quote. Call or text <a href="tel:${B.phoneE164}">${B.phoneDisplay}</a>.</strong></p>${
      a.demolition.length ? `<p class="small">Spotted: ${a.demolition.map(esc).join(", ")}</p>` : ""
    }</div>`;
  }
  if (a.hazardousFound) {
    html += `<div class="alert alert-danger"><p><strong>We can't take hazardous materials.</strong> Please keep these out of the pickup.</p>${
      a.hazardous.length ? `<p class="small">Spotted: ${a.hazardous.map(esc).join(", ")}</p>` : ""
    }</div>`;
  }
  $("#aiFlags").innerHTML = html;
}

// Item list
function stepper(kind, id, qty, label) {
  return `<span class="stepper">
    <button type="button" class="qty-btn" data-kind="${kind}" data-id="${id}" data-delta="-1" aria-label="One less ${esc(label)}" ${qty <= 0 ? "disabled" : ""}>–</button>
    <span class="qty" aria-live="polite">${qty}</span>
    <button type="button" class="qty-btn" data-kind="${kind}" data-id="${id}" data-delta="1" aria-label="One more ${esc(label)}">+</button>
  </span>`;
}

function renderItems() {
  $("#itemList").innerHTML = CONFIG.items
    .map((it) => {
      const q = state.items.qty[it.id];
      return `<li class="item-row ${q ? "has-qty" : ""}"><span class="item-name">${esc(it.name)}<span class="item-size">${cyText(it.low, it.high)} cu yd each</span></span>${stepper("item", it.id, q, it.name)}</li>`;
    })
    .join("");

  $("#extraList").innerHTML = state.items.extras
    .map(
      (x) => `<li class="item-row ${x.qty ? "has-qty" : ""}"><span class="item-name">${esc(x.name)}
        <span class="tag tag-ai">AI estimate</span>${x.category === "construction_debris" ? '<span class="tag tag-debris">Construction debris</span>' : ""}
        <span class="item-size">${cyText(x.low, x.high)} cu yd each (AI estimate)</span>
        <button type="button" class="remove-btn" data-remove-extra="${x.key}">Remove</button></span>
        ${stepper("extra", x.key, x.qty, x.name)}</li>`
    )
    .join("");

  const R = CONFIG.tires.regular;
  const S = CONFIG.tires.semi;
  const tireRows = [
    ["regular", `${R.labelLong}`, R.fee],
    ["regularRim", `${R.labelLong} with rim`, R.feeRim],
    ["semi", `${S.labelLong}`, S.fee],
    ["semiRim", `${S.labelLong} with rim`, S.feeRim],
  ];
  $("#tireList").innerHTML = tireRows
    .map(([key, label, fee]) => {
      const q = state.items.tires[key];
      const cy = key.startsWith("semi") ? S.cy : R.cy;
      return `<li class="item-row ${q ? "has-qty" : ""}"><span class="item-name">${esc(label)}<span class="item-size">${cy} cu yd + $${fee} fee each</span></span>${stepper("tire", key, q, label)}</li>`;
    })
    .join("");

  updateSummary();
}

$("#panelItems").addEventListener("click", (e) => {
  const btn = e.target.closest(".qty-btn[data-kind]");
  if (btn) {
    const delta = Number(btn.dataset.delta);
    const { kind, id } = btn.dataset;
    const clamp = (n) => Math.max(0, Math.min(99, n));
    if (kind === "item") state.items.qty[id] = clamp(state.items.qty[id] + delta);
    if (kind === "tire") state.items.tires[id] = clamp(state.items.tires[id] + delta);
    if (kind === "extra") {
      const x = state.items.extras.find((x) => String(x.key) === id);
      if (x) x.qty = clamp(x.qty + delta);
    }
    renderItems();
    return;
  }
  const rm = e.target.closest("[data-remove-extra]");
  if (rm) {
    state.items.extras = state.items.extras.filter((x) => String(x.key) !== rm.dataset.removeExtra);
    renderItems();
  }
});

$("#debrisCy").addEventListener("input", (e) => {
  const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
  state.items.debrisCy = Math.round(v * 100) / 100;
  updateSummary();
});
$("#otherNote").addEventListener("input", (e) => {
  state.otherNote = e.target.value.trim();
});

function updateSummary() {
  const est = estimate();
  const el = $("#volSummary");
  if (est.empty) {
    el.textContent = "No items yet";
  } else {
    el.innerHTML = `<strong>${cyText(est.volume.low, est.volume.high)} cubic yards</strong>${
      est.bigCleanout ? "Big cleanout (over 1 trailer)" : "Estimated load size"
    }`;
  }
  $("#step1Error").textContent = "";
}

$("#toStep2").addEventListener("click", () => {
  const est = estimate();
  if (est.empty) {
    $("#step1Error").innerHTML = state.otherNote
      ? `Add at least one item so we can price it, or call or text <a href="tel:${B.phoneE164}">${B.phoneDisplay}</a> for a custom quote.`
      : "Add at least one item (or upload photos) to get your price.";
    if ($("#panelItems").classList.contains("hidden")) showTab("items");
    return;
  }
  goTo(2);
});

// ---------------------------------------------------------------------
// STEP 2 – job details
// ---------------------------------------------------------------------
function initStep2() {
  const sel = $("#city");
  sel.insertAdjacentHTML(
    "beforeend",
    CONFIG.cities.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("") +
      `<option value="Other">Other – we'll confirm</option>`
  );
  sel.addEventListener("change", () => (state.details.city = sel.value));

  for (const name of ["construction", "elevator", "longCarry", "firstTime"]) {
    $$(`input[name=${name}]`).forEach((r) =>
      r.addEventListener("change", () => {
        state.details[name] = r.value === "yes";
        if (name === "elevator") syncStairs();
      })
    );
  }

  const stairs = $("#stairs");
  const setStairs = (n) => {
    state.details.stairs = Math.max(0, Math.min(CONFIG.fees.maxFlights, Math.floor(Number(n) || 0)));
    stairs.value = state.details.stairs;
  };
  stairs.addEventListener("input", () => setStairs(stairs.value));
  $$("[data-stairs]").forEach((b) => b.addEventListener("click", () => setStairs(state.details.stairs + Number(b.dataset.stairs))));
}

function setRadio(name, val) {
  $$(`input[name=${name}]`).forEach((r) => (r.checked = val === null ? false : r.value === (val ? "yes" : "no")));
}

function syncStairs() {
  const elev = state.details.elevator === true;
  $("#stairsField").classList.toggle("disabled", elev);
  $$("#stairsField input, #stairsField button").forEach((el) => (el.disabled = elev));
  $("#stairsNote").textContent = elev ? `Elevator access is a flat $${CONFIG.fees.elevator} and replaces the stairs fee.` : `$${CONFIG.fees.stairsPerFlight} per flight.`;
}

function enterStep2() {
  const forced = debrisPresent();
  if (forced) state.details.construction = true;
  setRadio("construction", state.details.construction);
  $$("input[name=construction][value=no]").forEach((r) => (r.disabled = forced));
  $("#constructionHint").textContent = forced
    ? "Your list includes construction debris, so this is set to Yes."
    : "";
  setRadio("elevator", state.details.elevator);
  setRadio("longCarry", state.details.longCarry);
  setRadio("firstTime", state.details.firstTime);
  $("#stairs").value = state.details.stairs;
  $("#city").value = state.details.city;
  syncStairs();
  $("#step2Error").textContent = "";
}

$("#toStep3").addEventListener("click", () => {
  const d = state.details;
  const missing = [];
  if (!d.city) missing.push("your city");
  if (d.construction === null) missing.push("construction debris");
  if (d.elevator === null) missing.push("elevator access");
  if (d.longCarry === null) missing.push("long carry");
  if (d.firstTime === null) missing.push("first-time customer");
  if (missing.length) {
    $("#step2Error").textContent = `Please answer: ${missing.join(", ")}.`;
    return;
  }
  goTo(3);
});

// ---------------------------------------------------------------------
// STEP 3 – price
// ---------------------------------------------------------------------
function priceNotes(est) {
  const notes = [];
  const phone = `<a href="tel:${B.phoneE164}">${B.phoneDisplay}</a>`;
  if (state.ai.demolitionFound) notes.push(["danger", `<strong>This needs a demolition quote. Call or text ${phone}.</strong> The price below doesn't include demolition.`]);
  if (state.ai.hazardousFound) notes.push(["danger", "<strong>We can't take hazardous materials</strong> (paint, chemicals, fuels, asbestos). Please keep them out of the pickup."]);
  if (est.isConstruction)
    notes.push([
      "warn",
      "<strong>Priced as construction debris.</strong> If any construction debris is in the load, the whole load is priced as construction debris. The landfill charges the construction debris rate for mixed loads, which costs much more than regular trash.",
    ]);
  if (est.bigCleanout)
    notes.push(["info", `<strong>Big cleanout.</strong> This is more than one full trailer (over ${CONFIG.trailerCubicYards} cubic yards). Next-day pickup at the earliest.`]);
  if (est.depositRequired) notes.push(["warn", `<strong>Jobs over $${CONFIG.deposit.over.toLocaleString("en-US")} require a ${CONFIG.deposit.percent}% deposit.</strong>`]);
  if (state.details.longCarry) notes.push(["info", "Long carry fee depends on distance and is confirmed on-site."]);
  if (state.items.extras.some((x) => x.qty > 0)) notes.push(["info", "Items marked “AI estimate” were sized by AI from your photos."]);
  if (state.details.city === "Other") notes.push(["info", "We'll confirm your location is in our service area."]);
  if (state.otherNote) notes.push(["info", "Your “other” note isn't in the price. We'll review it and confirm on-site."]);
  return notes;
}

function renderPrice() {
  const est = estimate();
  state.lastEstimate = est;
  $("#priceRange").textContent = range(est.total.low, est.total.high);
  $("#priceNotes").innerHTML = priceNotes(est)
    .map(([k, h]) => `<div class="alert alert-${k}"><p>${h}</p></div>`)
    .join("");
  $("#breakdown tbody").innerHTML = est.breakdown
    .map(
      (b) => `<tr><td>${esc(b.label)}${b.detail ? `<small>${esc(b.detail)}</small>` : ""}</td><td class="num">${money(b.low)}</td><td class="num">${money(b.high)}</td></tr>`
    )
    .join("");
  $("#breakdown tfoot").innerHTML = `<tr><td>Estimated total</td><td class="num">${money(est.total.low)}</td><td class="num">${money(est.total.high)}</td></tr>`;
  const items = itemsText();
  $("#itemsRecap").innerHTML = `<p><strong>Your items:</strong> ${items.map(esc).join("; ")}${
    state.otherNote ? `<br /><strong>Other:</strong> ${esc(state.otherNote)}` : ""
  }</p>`;
}

$("#toStep4").addEventListener("click", () => goTo(4));

// ---------------------------------------------------------------------
// STEP 4 – booking
// ---------------------------------------------------------------------
function enterStep4() {
  const est = state.lastEstimate || estimate();
  const rules = bookingDateRules(new Date(), est.bigCleanout);
  const date = $("#fDate");
  date.min = rules.minDate;
  date.max = rules.maxDate;
  if (date.value && (date.value < rules.minDate || date.value > rules.maxDate)) date.value = "";
  $("#dateMsg").innerHTML = esc(rules.message).replace(B.phoneDisplay, `<a href="tel:${B.phoneE164}">${B.phoneDisplay}</a>`);
  renderWindows();
  $("#step4Error").textContent = "";
}

function renderWindows() {
  const date = $("#fDate").value;
  const prev = ($("input[name=time_choice]:checked") || {}).value;
  const wins = availableWindows(date, new Date());
  $("#windows").innerHTML = wins
    .map(
      (w) => `<label class="${w.available ? "" : "unavailable"}"><input type="radio" name="time_choice" value="${esc(w.label)}" ${
        w.available ? "" : "disabled"
      } ${w.available && prev === w.label ? "checked" : ""} /> ${esc(w.label)}${w.available ? "" : " <span class='small'>(passed)</span>"}</label>`
    )
    .join("");
}
$("#fDate").addEventListener("change", renderWindows);

function fmtDate(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

function validateBooking(est) {
  const f = $("#bookingForm");
  const v = (n) => f.elements[n].value.trim();
  if (!v("name")) return "Please enter your name.";
  if (v("phone").replace(/\D/g, "").length < 10) return "Please enter a phone number we can text (10 digits).";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v("email"))) return "Please enter a valid email.";
  if (!v("address")) return "Please enter the pickup address.";
  const dErr = validateDate(v("date"), new Date(), est.bigCleanout);
  if (dErr) return dErr;
  if (!$("input[name=time_choice]:checked")) return "Please pick a preferred time of day.";
  return "";
}

function yn(b) {
  return b ? "Yes" : "No";
}

function fillHidden(est) {
  const f = $("#bookingForm").elements;
  const d = state.details;
  const items = itemsText();
  const bd = est.breakdown.map((b) => `${b.label}${b.detail ? ` (${b.detail})` : ""}: ${range(b.low, b.high)}`);
  const flags = [];
  if (state.ai.demolitionFound) flags.push(`Demolition spotted: ${state.ai.demolition.join(", ") || "yes"}`);
  if (state.ai.hazardousFound) flags.push(`Hazardous spotted: ${state.ai.hazardous.join(", ") || "yes"}`);

  f.city.value = d.city === "Other" ? "Other – confirm service area" : d.city;
  f.items.value = items.join("; ");
  f.other_items.value = state.otherNote;
  f.volume_cu_yd.value = `${cyText(est.volume.low, est.volume.high)}`;
  f.price_range.value = range(est.total.low, est.total.high);
  f.price_breakdown.value = bd.join(" | ");
  f.construction_debris.value = yn(est.isConstruction);
  f.elevator.value = yn(d.elevator);
  f.stairs_flights.value = d.elevator ? "n/a (elevator)" : String(d.stairs);
  f.long_carry.value = yn(d.longCarry);
  f.first_time_customer.value = yn(d.firstTime);
  f.big_cleanout.value = yn(est.bigCleanout);
  f.deposit_required.value = est.depositRequired ? `Yes (${CONFIG.deposit.percent}%)` : "No";
  f.ai_photo_estimate_used.value = yn(state.ai.used);
  f.ai_flags.value = flags.join("; ");
  f.estimate_summary.value = [
    `Estimate: ${range(est.total.low, est.total.high)}`,
    `Volume: ${cyText(est.volume.low, est.volume.high)} cu yd`,
    `Items: ${items.join("; ")}`,
    state.otherNote ? `Other: ${state.otherNote}` : "",
    `Breakdown: ${bd.join(" | ")}`,
    `City: ${f.city.value} | Construction: ${yn(est.isConstruction)} | Elevator: ${yn(d.elevator)} | Stairs: ${f.stairs_flights.value} | Long carry: ${yn(d.longCarry)} | First-time: ${yn(d.firstTime)}`,
    est.bigCleanout ? "BIG CLEANOUT (over 1 trailer)" : "",
    est.depositRequired ? `Deposit required: ${CONFIG.deposit.percent}%` : "",
    flags.length ? `AI flags: ${flags.join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

$("#bookingForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const est = state.lastEstimate || estimate();
  const err = validateBooking(est);
  const errEl = $("#step4Error");
  if (err) {
    errEl.textContent = err;
    return;
  }
  errEl.textContent = "";
  fillHidden(est);

  const form = e.target;
  const fd = new FormData(form);
  const timeChoice = fd.get("time_choice");
  fd.delete("time_choice");
  fd.set("time_of_day", timeChoice);

  const btn = $("#submitBtn");
  btn.disabled = true;
  btn.textContent = "Sending…";
  try {
    const res = await fetch("/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fd).toString(),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.submitted = {
      name: fd.get("name"),
      phone: fd.get("phone"),
      email: fd.get("email"),
      address: fd.get("address"),
      date: fd.get("date"),
      time: timeChoice,
      notes: fd.get("notes"),
      city: fd.get("city"),
      est,
      items: itemsText(),
    };
    renderConfirmation();
    goTo(5);
  } catch {
    errEl.innerHTML = `We couldn't send your request just now. Please try again, or call or text <a href="tel:${B.phoneE164}">${B.phoneDisplay}</a> and mention your estimate of ${range(est.total.low, est.total.high)}.`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Request pickup";
  }
});

// ---------------------------------------------------------------------
// Confirmation
// ---------------------------------------------------------------------
function renderConfirmation() {
  const s = state.submitted;
  const est = s.est;
  const rows = [
    ["Name", s.name],
    ["Phone", s.phone],
    ["Pickup address", `${s.address}${s.city ? ", " + s.city : ""}`],
    ["Preferred date", fmtDate(s.date)],
    ["Time of day", s.time],
    ["Estimate", range(est.total.low, est.total.high)],
    ["Items", s.items.join("; ") + (state.otherNote ? `; Other: ${state.otherNote}` : "")],
  ];
  $("#confirmSummary").innerHTML = `<ul class="summary-list">${rows
    .map(([k, v]) => `<li><strong>${esc(k)}:</strong> ${esc(v)}</li>`)
    .join("")}</ul>`;

  const body = [
    `Hi JunkHustle, I just booked a pickup on your estimate site.`,
    `Name: ${s.name}`,
    `Phone: ${s.phone}`,
    `Address: ${s.address}${s.city ? ", " + s.city : ""}`,
    `Date: ${fmtDate(s.date)}, ${s.time}`,
    `Items: ${s.items.join("; ")}${state.otherNote ? "; Other: " + state.otherNote : ""}`,
    `Estimate: ${range(est.total.low, est.total.high)}`,
    s.notes ? `Notes: ${s.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  // "?&body=" works on both iPhone and Android.
  $("#smsBtn").href = `sms:${B.phoneE164}?&body=${encodeURIComponent(body)}`;
  state.bookingText = body;
  const phone = isPhone();
  $("#phoneActions").classList.toggle("hidden", !phone);
  $("#desktopActions").classList.toggle("hidden", phone);
  $("#copyStatus").textContent = "";

  const dep = $("#confirmDeposit");
  dep.classList.toggle("hidden", !est.depositRequired);
  dep.textContent = est.depositRequired ? `Jobs over $${CONFIG.deposit.over.toLocaleString("en-US")} require a ${CONFIG.deposit.percent}% deposit.` : "";
}

/** Phones and tablets can text and call from a link; computers usually can't. */
function isPhone() {
  const ua = navigator.userAgent || "";
  if (navigator.userAgentData && typeof navigator.userAgentData.mobile === "boolean" && navigator.userAgentData.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
  // iPads report themselves as a Mac; tell them apart by the touch screen.
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
}

$("#copyBtn").addEventListener("click", async () => {
  const text = state.bookingText || "";
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    // Older browsers: copy through a hidden text box.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;left:-9999px";
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    ta.remove();
  }
  $("#copyStatus").textContent = ok ? "Copied. Paste it into a text or email to us if you'd like." : "Couldn't copy. Your booking was still sent to us.";
});

$("#startOver").addEventListener("click", () => {
  state.items = freshItems();
  state.otherNote = "";
  state.ai = { used: false, hazardous: [], demolition: [], notes: "" };
  state.details = { city: "", construction: null, elevator: null, stairs: 0, longCarry: null, firstTime: null };
  state.photos.forEach((p) => URL.revokeObjectURL(p.url));
  state.photos = [];
  state.submitted = null;
  $("#bookingForm").reset();
  $("#otherNote").value = "";
  $("#debrisCy").value = 0;
  $("#aiBanner").className = "alert alert-info hidden";
  $("#aiFlags").innerHTML = "";
  renderThumbs();
  renderItems();
  showTab("photos");
  goTo(1);
});

// ---------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------
$("#hazList").textContent = CONFIG.hazardous.join(", ").toLowerCase();
$("#demoList").textContent = CONFIG.demolition.join(", ").toLowerCase();
$("#cyHelp").textContent = CONFIG.cubicYardHelp;
initStep2();
renderItems();
renderThumbs();
history.replaceState({ step: 1 }, "", "");
