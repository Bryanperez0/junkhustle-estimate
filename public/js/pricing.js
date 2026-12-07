// Pricing and booking-date rules. Pure functions: no page/DOM code here,
// so the same file runs in the browser and in the Node tests.
import { CONFIG } from "./config.js";

const round2 = (n) => Math.round(n * 100) / 100;

/** Price for a volume in cubic yards, using full trailers + rounded-up tier for the rest. */
export function priceForVolume(cy, cfg = CONFIG) {
  const vol = round2(Math.max(0, Number(cy) || 0));
  if (vol <= 0) return { price: 0, description: "No load", fullTrailers: 0, tier: null };

  const cap = cfg.trailerCubicYards;
  const full = cfg.tiers[cfg.tiers.length - 1];
  let fullTrailers = Math.floor(vol / cap);
  let remainder = round2(vol - fullTrailers * cap);
  let tier = null;

  if (remainder > 0) {
    tier = cfg.tiers.find((t) => remainder <= t.cy) || full;
  }

  const price = fullTrailers * full.price + (tier ? tier.price : 0);
  const parts = [];
  if (fullTrailers > 0) parts.push(`${fullTrailers} full trailer${fullTrailers > 1 ? "s" : ""}`);
  if (tier) parts.push(tier.label);
  return { price, description: parts.join(" + "), fullTrailers, tier };
}

/** Total tire counts and fees. */
export function tireSummary(tires = {}, cfg = CONFIG) {
  const t = { regular: 0, regularRim: 0, semi: 0, semiRim: 0, ...tires };
  const n = (k) => Math.max(0, Math.floor(Number(t[k]) || 0));
  const R = cfg.tires.regular;
  const S = cfg.tires.semi;
  const rows = [
    { key: "regular", label: `${R.label}, no rim`, count: n("regular"), cy: R.cy, fee: R.fee },
    { key: "regularRim", label: `${R.label} with rim`, count: n("regularRim"), cy: R.cy, fee: R.feeRim },
    { key: "semi", label: `${S.label}, no rim`, count: n("semi"), cy: S.cy, fee: S.fee },
    { key: "semiRim", label: `${S.label} with rim`, count: n("semiRim"), cy: S.cy, fee: S.feeRim },
  ].filter((r) => r.count > 0);
  return {
    rows,
    count: rows.reduce((s, r) => s + r.count, 0),
    cy: round2(rows.reduce((s, r) => s + r.count * r.cy, 0)),
    fee: rows.reduce((s, r) => s + r.count * r.fee, 0),
  };
}

/**
 * Full estimate.
 * input = {
 *   lines: [{ name, qty, low, high, category }],  // per-item cubic yards
 *   tires: { regular, regularRim, semi, semiRim },
 *   constructionYards: number,                     // customer-entered debris amount
 *   details: { construction, elevator, stairs, longCarry, firstTime }
 * }
 */
export function calcEstimate(input, cfg = CONFIG) {
  const lines = (input.lines || []).filter((l) => (Number(l.qty) || 0) > 0);
  const d = input.details || {};
  const tires = tireSummary(input.tires, cfg);
  const debrisCy = Math.max(0, Number(input.constructionYards) || 0);

  let volLow = 0;
  let volHigh = 0;
  for (const l of lines) {
    volLow += l.qty * l.low;
    volHigh += l.qty * l.high;
  }
  volLow = round2(volLow + debrisCy + tires.cy);
  volHigh = round2(volHigh + debrisCy + tires.cy);

  const isConstruction =
    !!d.construction || debrisCy > 0 || lines.some((l) => l.category === "construction_debris");

  const loadLow = priceForVolume(volLow, cfg);
  const loadHigh = priceForVolume(volHigh, cfg);

  const breakdown = [];
  breakdown.push({
    key: "load",
    label: "Load size",
    detail: `${fmtCy(volLow)}–${fmtCy(volHigh)} cu yd (${loadLow.description}${
      loadHigh.description !== loadLow.description ? " to " + loadHigh.description : ""
    })`,
    low: loadLow.price,
    high: loadHigh.price,
  });

  if (isConstruction && (loadLow.price > 0 || loadHigh.price > 0)) {
    const mLow = Math.round(loadLow.price * cfg.construction.markupLow);
    const mHigh = Math.round(loadHigh.price * cfg.construction.markupHigh);
    breakdown.push({
      key: "construction",
      label: "Construction debris markup",
      detail: `+${pct(cfg.construction.markupLow)} to +${pct(cfg.construction.markupHigh)} on the whole load`,
      low: mLow,
      high: mHigh,
    });
  }

  if (tires.count > 0) {
    breakdown.push({
      key: "tires",
      label: "Tire fees",
      detail: tires.rows.map((r) => `${r.count} × ${r.label} ($${r.fee})`).join(", "),
      low: tires.fee,
      high: tires.fee,
    });
  }

  if (d.elevator) {
    breakdown.push({ key: "elevator", label: "Elevator access", detail: "Flat fee, any floor", low: cfg.fees.elevator, high: cfg.fees.elevator });
  } else {
    const flights = Math.min(cfg.fees.maxFlights, Math.max(0, Math.floor(Number(d.stairs) || 0)));
    if (flights > 0) {
      const fee = flights * cfg.fees.stairsPerFlight;
      breakdown.push({
        key: "stairs",
        label: "Stairs",
        detail: `${flights} flight${flights > 1 ? "s" : ""} × $${cfg.fees.stairsPerFlight}`,
        low: fee,
        high: fee,
      });
    }
  }

  if (d.longCarry) {
    breakdown.push({
      key: "longCarry",
      label: "Long carry",
      detail: "Depends on distance, confirmed on-site",
      low: cfg.fees.longCarryLow,
      high: cfg.fees.longCarryHigh,
    });
  }

  if (d.firstTime) {
    breakdown.push({
      key: "firstTime",
      label: "First-time customer discount",
      detail: "",
      low: -cfg.fees.firstTimeDiscount,
      high: -cfg.fees.firstTimeDiscount,
    });
  }

  const totalLow = Math.max(0, breakdown.reduce((s, b) => s + b.low, 0));
  const totalHigh = Math.max(0, breakdown.reduce((s, b) => s + b.high, 0));

  return {
    empty: volHigh <= 0,
    volume: { low: volLow, high: volHigh },
    load: { low: loadLow, high: loadHigh },
    isConstruction,
    tires,
    breakdown,
    total: { low: totalLow, high: totalHigh },
    bigCleanout: volHigh > cfg.trailerCubicYards,
    depositRequired: totalHigh > cfg.deposit.over,
  };
}

function fmtCy(n) {
  return String(round2(n));
}
function pct(x) {
  return `${Math.round(x * 100)}%`;
}

// ---------------------------------------------------------------------
// Booking date rules (Eastern Time)
// ---------------------------------------------------------------------

/** Date/time parts in the business time zone. */
export function zonedParts(now = new Date(), tz = CONFIG.timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

/** Add days to a YYYY-MM-DD calendar date (time-zone safe). */
export function addDays(ymd, days) {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

const pad = (n) => String(n).padStart(2, "0");

/**
 * Earliest/ latest bookable date and the message to show.
 * Before 12pm ET: today allowed. At/after 12pm ET: tomorrow.
 * Big cleanout: tomorrow, no matter the time.
 */
export function bookingDateRules(now = new Date(), bigCleanout = false, cfg = CONFIG) {
  const p = zonedParts(now, cfg.timeZone);
  const today = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  const beforeCutoff = p.hour < cfg.booking.sameDayCutoffHour;
  const phone = cfg.business.phoneDisplay;

  let todayAllowed = beforeCutoff && !bigCleanout;
  let message;
  if (bigCleanout) {
    message = `Big cleanouts are next-day pickup at the earliest. Questions? Call or text ${phone}.`;
  } else if (beforeCutoff) {
    message = "Book before noon for the best chance at same-day pickup.";
  } else {
    message = `Need it today? Call or text ${phone}.`;
  }

  const minDate = todayAllowed ? today : addDays(today, 1);
  return {
    today,
    nowHour: p.hour,
    todayAllowed,
    minDate,
    maxDate: addDays(today, cfg.booking.maxDaysAhead),
    message,
  };
}

/** Time windows still available for a chosen date (past windows today are disabled). */
export function availableWindows(dateYmd, now = new Date(), cfg = CONFIG) {
  const p = zonedParts(now, cfg.timeZone);
  const today = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  return cfg.booking.timeWindows.map((w) => ({
    ...w,
    available: dateYmd !== today || p.hour < w.endHour,
  }));
}

/** Validate a chosen date against the rules. Returns an error string or "". */
export function validateDate(dateYmd, now = new Date(), bigCleanout = false, cfg = CONFIG) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateYmd || "")) return "Please pick a date.";
  const r = bookingDateRules(now, bigCleanout, cfg);
  if (dateYmd < r.minDate) {
    return r.todayAllowed ? "Please pick today or a later date." : `The earliest available date is ${r.minDate}. ${r.message}`;
  }
  if (dateYmd > r.maxDate) return `Please pick a date within the next ${cfg.booking.maxDaysAhead} days.`;
  return "";
}
