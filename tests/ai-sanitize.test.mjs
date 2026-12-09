// Checks how the server cleans up and sizes what the AI returns.
import test from "node:test";
import assert from "node:assert/strict";
import { sanitize, pileCy } from "../netlify/functions/estimate.mjs";
import { CONFIG } from "../public/js/config.js";

// Most tests check the AI's raw sizes, so calibration is off unless a test turns it on.
const OWNER_FACTOR = CONFIG.ai.pileSizeFactor;
CONFIG.ai.pileSizeFactor = 1;

test("pile size comes from measured feet", () => {
  // 14 x 6 x 3 ft = 252 cu ft = 9.33 cu yd
  assert.equal(pileCy({ length_ft: 14, width_ft: 6, height_ft: 3 }), 9.33);
  assert.equal(pileCy({ length_ft: 14, width_ft: null, height_ft: 3 }), 0);
});

test("measured pile widens the AI range only enough to include it", () => {
  const out = sanitize({
    items: [
      // From the live wood-pile test: AI said 8.5-10.5, measured 13x8x2.5 ft = 9.63 (inside the range)
      { name: "Wood pile – main", list_id: null, quantity: 1, category: "construction_debris", cy_low: 8.5, cy_high: 10.5, length_ft: 13, width_ft: 8, height_ft: 2.5 },
      { name: "Wood pile – back", list_id: null, quantity: 1, category: "construction_debris", cy_low: 2, cy_high: 3, length_ft: 6, width_ft: 4, height_ft: 2.5 },
      // AI guess too low for its own measurement: 8x6x3 = 5.33
      { name: "Branches", list_id: null, quantity: 1, category: "household", cy_low: 2, cy_high: 3, length_ft: 8, width_ft: 6, height_ft: 3 },
    ],
  });
  assert.deepEqual(out.items.map((i) => [i.cy_low, i.cy_high]), [[8.5, 10.5], [2, 3], [2, 5.33]]);
  const high = out.items[0].cy_high + out.items[1].cy_high;
  assert.ok(high <= 14, "wood pile job is not a big cleanout");
});

test("a smaller measurement widens the low end; list items ignore measurements", () => {
  const out = sanitize({
    items: [
      { name: "Branches", list_id: null, quantity: 1, category: "household", cy_low: 6, cy_high: 8, length_ft: 6, width_ft: 3, height_ft: 3 },
      { name: "Couch", list_id: "couch", quantity: 1, category: "household", cy_low: 9, cy_high: 9, length_ft: 20, width_ft: 20, height_ft: 10 },
    ],
  });
  // 6x3x3/27 = 2 cu yd measured, AI said 6-8 -> range 2-8
  assert.deepEqual([out.items[0].cy_low, out.items[0].cy_high], [2, 8]);
  assert.equal(out.items[1].list_id, "couch");
  assert.notEqual(out.items[1].cy_high, 9);
});

test("middle answer is used when the AI is asked several times", async () => {
  const { pickMiddle } = await import("../netlify/functions/estimate.mjs");
  const run = (n, cy) => ({ n, clean: { items: [{ quantity: 1, cy_low: cy, cy_high: cy }] } });
  // Same photo, three different sizes: 6, 12, 9 -> use 9
  assert.equal(pickMiddle([run(1, 6), run(2, 12), run(3, 9)]).n, 3);
  // Two answers: take the larger
  assert.equal(pickMiddle([run(1, 6), run(2, 9)]).n, 2);
  assert.equal(pickMiddle([run(1, 7)]).n, 1);
});

test("item sizes are averaged with the AI's trailer comparison", () => {
  // Live wood-pile run: sections 12x6x1.5 ft (3.5-4.5) and 10x5x1.5 ft (2.5-3.5) = 7 cu yd mid.
  // If the AI says 3/4 of the trailer (10.5 cu yd), the target is the average: 8.75.
  const out = sanitize({
    items: [
      { name: "Wood pile – front", list_id: null, quantity: 1, category: "construction_debris", cy_low: 3.5, cy_high: 4.5, length_ft: 12, width_ft: 6, height_ft: 1.5 },
      { name: "Wood pile – back", list_id: null, quantity: 1, category: "construction_debris", cy_low: 2.5, cy_high: 3.5, length_ft: 10, width_ft: 5, height_ft: 1.5 },
    ],
    trailer_fraction: 0.75,
  });
  const low = out.items.reduce((t, i) => t + i.cy_low, 0);
  const high = out.items.reduce((t, i) => t + i.cy_high, 0);
  assert.deepEqual([+low.toFixed(2), +high.toFixed(2)], [7.51, 10.01]); // each section rounds to 2 decimals
});

test("owner-sized items and tires are not rescaled", () => {
  const out = sanitize({
    items: [
      { name: "Couch", list_id: "couch", quantity: 1, category: "household", cy_low: 2, cy_high: 4 },
      { name: "Tire", list_id: null, quantity: 4, category: "tire", tire_type: "regular", has_rim: false, cy_low: 0.2, cy_high: 0.2 },
    ],
    trailer_fraction: 1,
  });
  assert.deepEqual(out.items.map((i) => [i.cy_low, i.cy_high]), [[2, 4], [0.2, 0.2]]);
});

test("owner calibration scales piles only (wood-pile job)", () => {
  CONFIG.ai.pileSizeFactor = OWNER_FACTOR;
  try {
    assert.equal(OWNER_FACTOR, 1.5);
    // Last live try came back at about 3.5-7 cu yd for one wood pile; real job was ~10.5.
    const out = sanitize({
      items: [
        { name: "Wood pile", list_id: null, quantity: 1, category: "construction_debris", cy_low: 4, cy_high: 6.5 },
        { name: "Couch", list_id: "couch", quantity: 1, category: "household", cy_low: 2, cy_high: 4 },
        { name: "Tire", list_id: null, quantity: 1, category: "tire", tire_type: "regular", has_rim: false, cy_low: 0.2, cy_high: 0.2 },
        { name: "Office desk", list_id: null, quantity: 1, category: "household", cy_low: 1, cy_high: 1.5 },
      ],
    });
    assert.deepEqual(out.items.map((i) => [i.name, i.cy_low, i.cy_high]), [
      ["Wood pile", 6, 9.75],
      ["Couch / sofa", 2, 4],
      ["Tire", 0.2, 0.2],
      ["Office desk", 1, 1.5],
    ]);
    assert.ok(out.items.every((i) => !("pile" in i)), "internal flag removed");
  } finally {
    CONFIG.ai.pileSizeFactor = 1;
  }
});
