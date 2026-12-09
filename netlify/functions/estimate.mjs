// AI photo/video estimate. Serves at /.netlify/functions/estimate
// POST { images: [base64 JPEG, ...], videoFrames: [base64 JPEG, ...] }
//   -> { ok, items, hazardous, demolition, notes }
// videoFrames are stills the browser took from one customer video.
// Needs GEMINI_API_KEY (and optionally GEMINI_MODEL) set in the Netlify UI.
// On any problem it returns { ok:false } so the page falls back to the item list.
import { CONFIG } from "../../public/js/config.js";

const DEFAULT_MODEL = "gemini-4-hydrogen";
const GEMINI_TIMEOUT_MS = 45000; // Netlify allows 60s; the page waits 55s
// Lower thinking = faster answers. Gemini 4 models accept low/medium/high/xhigh;
// Gemini 3.x Flash/Flash-Lite also accept "minimal". Override with GEMINI_THINKING.
const DEFAULT_THINKING = "low";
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
  return `You are the estimator for JunkHustle Junk Removal in Palm Beach County, Florida.
Look at the customer's photos (or video frames) and list every item they want hauled away. Estimate how much trailer space each item takes, in cubic yards.

Use JunkHustle's own size table. When an item matches a row, set list_id to that row's id and use those exact sizes (cy_low = low number, cy_high = high number):
${table}
- Regular tire (sedan, SUV, pickup, trailer) = ${R.cy} cubic yards each
- Semi truck tire or larger = ${S.cy} cubic yards each

For items NOT in the table, set list_id to null and estimate cy_low and cy_high yourself (per single item). 1 cubic yard is a 3 ft x 3 ft x 3 ft space.

Categories (exactly one per item):
- "household": furniture, appliances, mattresses, bags, boxes, general junk, yard items.
- "construction_debris": drywall, wood/lumber, loose or already broken-up concrete, dirt, rocks, tile, and similar. For a pile of debris, return ONE item for the pile with its total size and quantity 1.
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
- notes: one short sentence about anything uncertain, or an empty string.`;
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
        },
        required: ["name", "list_id", "quantity", "category", "cy_low", "cy_high", "tire_type", "has_rim"],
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
  },
  required: ["items", "hazardous", "demolition", "notes"],
};

const num = (v, max) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n * 100) / 100) : 0;
};
const str = (v, max = 60) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);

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
      if (!cy_low && !cy_high) continue; // nothing usable
      if (!cy_low) cy_low = cy_high;
      if (cy_high < cy_low) cy_high = cy_low;
    }
    items.push({ name: ref ? ref.name : name, list_id: ref ? ref.id : null, quantity, category, cy_low, cy_high });
  }
  const flag = (f) => ({
    found: !!f?.found,
    items: (Array.isArray(f?.items) ? f.items : []).map((x) => str(x, 40)).filter(Boolean).slice(0, 10),
  });
  return { items, hazardous: flag(raw?.hazardous), demolition: flag(raw?.demolition), notes: str(raw?.notes, 200) };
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

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GEMINI_TIMEOUT_MS);
  try {
    // tuned=true: JSON schema + thinking level. tuned=false: plain JSON request,
    // used only if the model rejects one of those settings.
    const callGemini = (withSchema) =>
      fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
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
            ...(withSchema ? { responseJsonSchema: SCHEMA, thinkingConfig: { thinkingLevel: thinking } } : {}),
          },
        }),
      });

    let res = await callGemini(true);
    if (res.status === 400) {
      // Some models reject a schema; try once more with the schema in the prompt instead.
      console.warn(`Gemini 400 with schema/thinking settings (model ${model}): ${(await res.text().catch(() => "")).slice(0, 300)}`);
      res = await callGemini(false);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error(`Gemini error ${res.status} (model ${model}): ${detail.slice(0, 500)}`);
      return json({ ok: false, error: "ai_unavailable" }, 502);
    }
    const data = await res.json();
    const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    let parsed;
    try {
      parsed = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ""));
    } catch {
      console.error("Gemini returned non-JSON:", text.slice(0, 300));
      return json({ ok: false, error: "ai_bad_output" }, 502);
    }
    console.log(`Gemini OK in ${Date.now() - started} ms (model ${model}, thinking ${thinking}, ${images.length} photo(s), ${frames.length} video frame(s))`);
    return json({ ok: true, model, ...sanitize(parsed) });
  } catch (e) {
    const timedOut = e?.name === "AbortError";
    console.error(timedOut ? `Gemini timed out after ${Date.now() - started} ms (model ${model}, thinking ${thinking})` : `Gemini request failed: ${e?.message}`);
    return json({ ok: false, error: timedOut ? "timeout" : "ai_unavailable" }, timedOut ? 504 : 502);
  } finally {
    clearTimeout(timer);
  }
};
