// AI photo/video estimate. Serves at /.netlify/functions/estimate
// POST { images: [base64 JPEG, ...], videoFrames: [base64 JPEG, ...] }
//   -> { ok, items, hazardous, demolition, notes }
// videoFrames are stills the browser took from one customer video.
// Needs GEMINI_API_KEY (and optionally GEMINI_MODEL) set in the Netlify UI.
// On any problem it returns { ok:false } so the page falls back to the item list.
import { CONFIG } from "../../public/js/config.js";
import { TRAILER_JPEG_B64 } from "../lib/reference-trailer.mjs";

const DEFAULT_MODEL = "gemini-4-hydrogen";
// Used for a retry when the main model says it is busy (503/429). Override with GEMINI_FALLBACK_MODEL.
const DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite";
const GEMINI_TIMEOUT_MS = 25000; // Netlify cuts the request off at 30s (seen in the logs)
// Lower thinking = faster answers. Gemini 4 models accept low/medium/high/xhigh;
// Gemini 3.x Flash/Flash-Lite also accept "minimal". Override with GEMINI_THINKING.
// "medium": low was fast but measured the same wood pile anywhere from 2 to 13 cu yd.
const DEFAULT_THINKING = "medium";
// How many times to ask about the same photos (override with GEMINI_RUNS, 1–5).
const DEFAULT_RUNS = 3;
// After the first answer comes back, wait this long for the others.
const RUN_GRACE_MS = 8000;
const MAX_IMAGES = 4;
const MAX_VIDEO_FRAMES = 8;
const MAX_IMAGE_B64 = 1_400_000; // ~1 MB per photo after browser compression

const env = (name) => (globalThis.Netlify?.env?.get(name) ?? process.env[name] ?? "").trim();

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

function buildPrompt() {
  const table = CONFIG.items
    .map((i) => `- list_id "${i.id}": ${i.name} = ${i.low === i.high ? i.low : `${i.low}–${i.high}`} cubic yards`)
    .join("\n");
  const R = CONFIG.tires.regular;
  const S = CONFIG.tires.semi;
  const T = CONFIG.trailerFeet;
  return `You are the estimator for JunkHustle Junk Removal in Palm Beach County, Florida.
Look at the customer's photos (or video frames) and list every item they want hauled away. Estimate how much trailer space each item takes, in cubic yards.

Use JunkHustle's own size table. When an item matches a row, set list_id to that row's id and use those exact sizes (cy_low = low number, cy_high = high number):
${table}
- Regular tire (sedan, SUV, pickup, trailer) = ${R.cy} cubic yards each
- Semi truck tire or larger = ${S.cy} cubic yards each

For items NOT in the table, set list_id to null and estimate cy_low and cy_high yourself (per single item). 1 cubic yard is a 3 ft x 3 ft x 3 ft space (27 cubic feet).

PILES (debris, wood, branches, bags, mixed junk) – measure, don't guess:
1. Look closely at the whole photo. Find every pile, including parts that are behind, beside, or partly hidden by other parts.
2. Split every pile longer than about 6 ft into sections of about 4–6 ft each (for example: left end, middle, right end, the part against the wall). This is required, not optional: a 15 ft pile is at least 3 rows. Return one row per section, quantity 1, with a name like "Wood pile – left section". Sections must NOT overlap: every part of the pile belongs to exactly one section. Never count the same junk in two sections.
3. For each section, estimate length_ft, width_ft (depth, front to back), and height_ft in feet. height_ft is the typical height across the section. Use things in the photo for scale: a car is about 15 ft long and 5 ft tall; a car tire is about 2 ft across; a curb is about 6 inches tall; a house door is about 7 ft tall and 3 ft wide; a 96-gallon trash cart is about 3.5 ft tall; an adult is about 5.5–6 ft tall; a road lane is about 10–12 ft wide; a full sheet of plywood or drywall is 4 ft x 8 ft; a 2x4 stud is usually 8 ft long.
4. Set cy_low and cy_high for the section so your measurement (length x width x height / 27) falls inside that range. Size loose lumber and branches by the outside shape of the pile.
5. Give your honest best estimate. Don't pad it up or down. Photos can hide depth, so look for clues (shadows, the far edge, the curb line) before deciding how deep a pile is.
6. The first image is a REFERENCE photo of JunkHustle's own empty trailer (it is not junk to haul). Inside it is ${T.length} ft long and ${T.width} ft wide with ${T.wall} ft walls. Loaded level with the top of the walls, it holds ${CONFIG.trailerCubicYards} cubic yards. Half a trailer is that floor loaded ${T.wall / 2} ft deep; three quarters is ${T.wall * 0.75} ft deep. Picture the crew picking up ALL of the customer's junk and throwing it into this trailer the normal way (loosely, not crushed). Set trailer_fraction to how much of the trailer it would fill: 0.25 = a quarter, 0.5 = half, 0.75 = three quarters, 1 = full, more than 1 = more than one trailer.
7. Check your rows against trailer_fraction. If they disagree, look again and fix whichever one is wrong.
For scale, JunkHustle's full trailer (${T.length} x ${T.width} ft, ${T.wall} ft walls) holds ${CONFIG.trailerCubicYards} cubic yards. A curbside pile 14 ft long, 6 ft deep, and 3 ft high is about 9 cubic yards, most of a trailer.
For single items (a couch, a fridge), leave length_ft, width_ft, and height_ft null.

Categories (exactly one per item):
- "household": furniture, appliances, mattresses, bags, boxes, general junk, yard items.
- "construction_debris": drywall, wood/lumber, loose or already broken-up concrete, dirt, rocks, tile, and similar. Measure debris piles by section as described above.
- "tire": any tire. Set tire_type to "regular" (sedan, SUV, pickup, trailer) or "semi" (semi truck tire or larger), and has_rim true/false.

Flags:
- hazardous: paint, chemicals, fuels (gas, oil, propane tanks), asbestos. Set found=true and list what you see. Still list the other items.
- demolition: hot tubs, sheds, or concrete slabs or structures that would need to be broken up or torn down. Loose concrete that is already broken up is construction_debris, NOT demolition.

Rules:
- Count carefully. Group identical items into one row with a quantity.
- Do not double count the same item seen in more than one photo.
- Ignore things that are clearly not junk (the house itself, cars, people, pets, fixed fences).
- If you can't see any junk, return an empty items list.
- Keep names short and plain (e.g., "Office chair", "Bag of yard waste").
- notes: one short sentence about anything uncertain, or an empty string.
- Never list anything from the reference trailer photo.`;
}

// Standard JSON Schema (Gemini supports a subset).
const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          list_id: { type: ["string", "null"] },
          quantity: { type: "integer" },
          category: { type: "string", enum: ["household", "construction_debris", "tire"] },
          cy_low: { type: "number" },
          cy_high: { type: "number" },
          tire_type: { type: ["string", "null"], enum: ["regular", "semi", null] },
          has_rim: { type: ["boolean", "null"] },
          length_ft: { type: ["number", "null"] },
          width_ft: { type: ["number", "null"] },
          height_ft: { type: ["number", "null"] },
        },
        required: ["name", "list_id", "quantity", "category", "cy_low", "cy_high", "tire_type", "has_rim", "length_ft", "width_ft", "height_ft"],
      },
    },
    hazardous: {
      type: "object",
      properties: { found: { type: "boolean" }, items: { type: "array", items: { type: "string" } } },
      required: ["found", "items"],
    },
    demolition: {
      type: "object",
      properties: { found: { type: "boolean" }, items: { type: "array", items: { type: "string" } } },
      required: ["found", "items"],
    },
    notes: { type: "string" },
    trailer_fraction: { type: "number" },
  },
  required: ["items", "hazardous", "demolition", "notes", "trailer_fraction"],
};

const num = (v, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n * 100) / 100) : 0;
};
const str = (v, max = 60) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);

/** Cubic yards from a pile's measured feet (length x width x height / 27), or 0. */
export function pileCy(it) {
  const l = num(it?.length_ft, 60);
  const w = num(it?.width_ft, 30);
  const h = num(it?.height_ft, 12);
  if (!l || !w || !h) return 0;
  return Math.min(30, Math.round(((l * w * h) / 27) * 100) / 100);
}

/**
 * The AI sizes the job two ways: item by item, and by comparing all of it to
 * JunkHustle's trailer. Use the average of the two totals by scaling the items
 * the AI sized itself (piles and unlisted items). Items from the owner's size
 * table and tires keep their fixed sizes.
 */
export function blendWithTrailer(clean) {
  const fracCy = (clean.trailer_fraction || 0) * CONFIG.trailerCubicYards;
  const itemsCy = totalCy(clean);
  const adjustable = clean.items.filter((i) => !i.list_id && i.category !== "tire");
  const adjCy = totalCy({ items: adjustable });
  if (!fracCy || !itemsCy || !adjCy) return clean;
  const target = (itemsCy + fracCy) / 2;
  // Only the adjustable part changes; keep the change within half to double.
  const k = Math.max(0.5, Math.min(2, (adjCy + (target - itemsCy)) / adjCy));
  const r = (v) => Math.round(v * k * 100) / 100;
  for (const i of adjustable) {
    i.cy_low = r(i.cy_low);
    i.cy_high = r(i.cy_high);
  }
  return clean;
}

/**
 * Scale AI-sized piles by the owner's calibration factor (CONFIG.ai.pileSizeFactor).
 * Piles are construction debris rows and any row the AI measured in feet.
 */
export function calibratePiles(clean, factor = CONFIG.ai?.pileSizeFactor ?? 1) {
  const k = Number(factor) > 0 ? Math.min(3, Number(factor)) : 1;
  for (const i of clean.items) {
    if (!i.pile) continue;
    delete i.pile;
    if (k === 1) continue;
    i.cy_low = Math.min(30, Math.round(i.cy_low * k * 100) / 100);
    i.cy_high = Math.min(30, Math.round(i.cy_high * k * 100) / 100);
  }
  return clean;
}

/** Middle-of-range volume of a cleaned AI answer, in cubic yards. */
export function totalCy(clean) {
  return (clean?.items || []).reduce((t, i) => t + i.quantity * ((i.cy_low + i.cy_high) / 2), 0);
}

/**
 * Pick the middle answer by total volume. With an even number of answers,
 * take the larger of the two middle ones.
 */
export function pickMiddle(results) {
  const sorted = [...results].sort((a, b) => totalCy(a.clean) - totalCy(b.clean));
  return sorted[Math.floor(sorted.length / 2)];
}

/** Clean up whatever the model returned so the page only gets safe, expected values. */
export function sanitize(raw) {
  const known = Object.fromEntries(CONFIG.items.map((i) => [i.id, i]));
  const items = [];
  for (const it of Array.isArray(raw?.items) ? raw.items.slice(0, 40) : []) {
    const category = ["household", "construction_debris", "tire"].includes(it?.category) ? it.category : "household";
    const quantity = Math.max(1, Math.min(50, Math.round(Number(it?.quantity) || 1)));
    const name = str(it?.name) || "Item";
    if (category === "tire") {
      const tire_type = it?.tire_type === "semi" ? "semi" : "regular";
      const t = CONFIG.tires[tire_type];
      items.push({ name, list_id: null, quantity, category, cy_low: t.cy, cy_high: t.cy, tire_type, has_rim: !!it?.has_rim });
      continue;
    }
    const ref = category === "household" && it?.list_id && known[it.list_id] ? known[it.list_id] : null;
    let cy_low = ref ? ref.low : num(it?.cy_low, 30);
    let cy_high = ref ? ref.high : num(it?.cy_high, 30);
    if (!ref) {
      // If the model measured a pile, make sure its range includes that measurement
      // (no padding: the range only widens enough to reach it).
      const dims = pileCy(it);
      if (dims) {
        cy_low = cy_low ? Math.min(cy_low, dims) : dims;
        cy_high = Math.max(cy_high, dims);
      }
      if (!cy_low && !cy_high) continue; // nothing usable
      if (!cy_low) cy_low = cy_high;
      if (cy_high < cy_low) cy_high = cy_low;
    }
    const pile = !ref && (category === "construction_debris" || pileCy(it) > 0);
    items.push({ name: ref ? ref.name : name, list_id: ref ? ref.id : null, quantity, category, cy_low, cy_high, ...(pile ? { pile } : {}) });
  }
  const flag = (f) => ({
    found: !!f?.found,
    items: (Array.isArray(f?.items) ? f.items : []).map((x) => str(x, 40)).filter(Boolean).slice(0, 10),
  });
  const trailer_fraction = Math.min(5, num(raw?.trailer_fraction, 5));
  return calibratePiles(
    blendWithTrailer({
      items,
      hazardous: flag(raw?.hazardous),
      demolition: flag(raw?.demolition),
      notes: str(raw?.notes, 200),
      trailer_fraction,
    })
  );
}

export default async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const apiKey = env("GEMINI_API_KEY");
  if (!apiKey) return json({ ok: false, error: "not_configured" }, 503);
  const model = env("GEMINI_MODEL") || DEFAULT_MODEL;
  const thinking = env("GEMINI_THINKING") || DEFAULT_THINKING;
  const started = Date.now();

  const clean = (list, max) =>
    (Array.isArray(list) ? list : [])
      .filter((s) => typeof s === "string")
      .map((s) => s.replace(/^data:image\/\w+;base64,/, ""))
      .filter((s) => s.length > 100 && s.length <= MAX_IMAGE_B64 && /^[A-Za-z0-9+/=]+$/.test(s))
      .slice(0, max);
  let images, frames;
  try {
    const body = await req.json();
    images = clean(body?.images, MAX_IMAGES);
    frames = clean(body?.videoFrames, MAX_VIDEO_FRAMES);
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }
  if (!images.length && !frames.length) return json({ ok: false, error: "no_images" }, 400);
  const jpeg = (data) => ({ inline_data: { mime_type: "image/jpeg", data } });
  const mediaParts = [
    { text: "REFERENCE PHOTO – JunkHustle's empty trailer (not the customer's junk):" },
    jpeg(TRAILER_JPEG_B64),
    ...(images.length ? [{ text: `Customer photos (${images.length}):` }, ...images.map(jpeg)] : []),
    ...(frames.length
      ? [
          {
            text: `The next ${frames.length} images are still frames from ONE video the customer took, in order, while moving around the junk. The same items show up in several frames. Count each item only once.${images.length ? " The video may also show items from the photos above; don't count those twice either." : ""}`,
          },
          ...frames.map(jpeg),
        ]
      : []),
  ];

  const runs = Math.max(1, Math.min(5, Number(env("GEMINI_RUNS")) || DEFAULT_RUNS));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GEMINI_TIMEOUT_MS);

  // withSchema=true: JSON schema + high media resolution. false: plain JSON request,
  // used only if the model rejects one of those settings.
  const fallbackModel = env("GEMINI_FALLBACK_MODEL") || DEFAULT_FALLBACK_MODEL;
  const callGemini = (withSchema, m = model) =>
    fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      signal: ctrl.signal,
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              { text: buildPrompt() + (withSchema ? "" : `\n\nReply with JSON only, matching this JSON Schema:\n${JSON.stringify(SCHEMA)}`) },
              ...mediaParts,
            ],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          // High media resolution: read the photos in more detail (more image tokens).
          // The plain retry keeps the thinking level: this model's default ("high") is too slow.
          thinkingConfig: { thinkingLevel: thinking },
          ...(withSchema ? { responseJsonSchema: SCHEMA, mediaResolution: "MEDIA_RESOLUTION_HIGH" } : {}),
        },
      }),
    });

  /** One look at the photos. Resolves { ok:true, clean, parsed } or { ok:false, error }. */
  async function runOnce(n) {
    try {
      let res = await callGemini(true);
      if ((res.status === 503 || res.status === 429) && Date.now() - started < 10000) {
        // Main model busy: try the backup model once (spread the retries out a little).
        console.warn(`Gemini busy (${res.status}) on run ${n}, retrying with ${fallbackModel}`);
        await new Promise((r) => setTimeout(r, 400 * n));
        res = await callGemini(true, fallbackModel);
      }
      if (res.status === 400) {
        // Some models reject a schema; try once more with the schema in the prompt instead.
        console.warn(`Gemini 400 with schema/thinking settings (model ${model}): ${(await res.text().catch(() => "")).slice(0, 300)}`);
        res = await callGemini(false);
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        console.error(`Gemini error ${res.status} on run ${n} (model ${model}): ${detail.slice(0, 300)}`);
        return { ok: false, error: "ai_unavailable" };
      }
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
      let parsed;
      try {
        parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
      } catch {
        console.error(`Gemini returned non-JSON on run ${n}:`, text.slice(0, 300));
        return { ok: false, error: "ai_bad_output" };
      }
      return { ok: true, n, parsed, clean: sanitize(parsed) };
    } catch (e) {
      return { ok: false, error: e?.name === "AbortError" ? "timeout" : "ai_unavailable" };
    }
  }

  try {
    // Ask several times at once and use the middle answer. The same photo can get
    // quite different sizes from one look to the next; the middle one is steadier.
    const done = [];
    const failures = [];
    await new Promise((resolve) => {
      let pending = runs;
      let grace;
      for (let n = 1; n <= runs; n++) {
        runOnce(n).then((r) => {
          (r.ok ? done : failures).push(r);
          // Once one answer is in, give the others a few seconds, then go with what we have.
          if (r.ok && !grace) grace = setTimeout(resolve, RUN_GRACE_MS);
          if (--pending === 0) resolve();
        });
      }
    });
    ctrl.abort(); // stop any slow stragglers

    if (!done.length) {
      const timedOut = failures.some((f) => f.error === "timeout");
      console.error(timedOut ? `Gemini timed out after ${Date.now() - started} ms (model ${model}, thinking ${thinking})` : `All ${runs} Gemini runs failed`);
      const error = timedOut ? "timeout" : failures[0]?.error || "ai_unavailable";
      return json({ ok: false, error }, timedOut ? 504 : 502);
    }

    const pick = pickMiddle(done);
    console.log(
      `Gemini OK in ${Date.now() - started} ms (model ${model}, thinking ${thinking}, ${images.length} photo(s), ${frames.length} video frame(s), ` +
        `${done.length}/${runs} runs). Totals cu yd (after trailer blend): ${done.map((r) => `run ${r.n} ${totalCy(r.clean).toFixed(1)} [trailer ${r.parsed?.trailer_fraction}]`).join(", ")}; using run ${pick.n}`
    );
    // What the AI saw, for tuning (item names and sizes only; nothing about the customer).
    console.log(
      "AI items: " +
        (Array.isArray(pick.parsed?.items) ? pick.parsed.items : [])
          .map((i) => `${i?.quantity}x ${str(i?.name, 40)} [${i?.category}] ${i?.cy_low}-${i?.cy_high} cy` + (i?.length_ft ? ` (${i.length_ft}x${i.width_ft}x${i.height_ft} ft)` : ""))
          .join("; ")
    );
    return json({ ok: true, model, ...pick.clean });
  } finally {
    clearTimeout(timer);
  }
};
