// Checks how the server cleans up and sizes what the AI returns.
import test from "node:test";
import assert from "node:assert/strict";
import { sanitize, pileCy } from "../netlify/functions/estimate.mjs";

test("pile size comes from measured feet", () => {
  // 14 x 6 x 3 ft = 252 cu ft = 9.33 cu yd
  assert.equal(pileCy({ length_ft: 14, width_ft: 6, height_ft: 3 }), 9.33);
  assert.equal(pileCy({ length_ft: 14, width_ft: null, height_ft: 3 }), 0);
});

test("measured pile overrides a low AI guess", () => {
  const out = sanitize({
    items: [
      { name: "Wood pile – left", list_id: null, quantity: 1, category: "construction_debris", cy_low: 2, cy_high: 3, length_ft: 8, width_ft: 6, height_ft: 3 },
      { name: "Wood pile – right", list_id: null, quantity: 1, category: "construction_debris", cy_low: 2, cy_high: 3, length_ft: 8, width_ft: 5, height_ft: 3 },
    ],
  });
  // 8x6x3/27 = 5.33 (high 6.4); 8x5x3/27 = 4.44 (high 5.33)
  assert.deepEqual(out.items.map((i) => [i.cy_low, i.cy_high]), [[5.33, 6.4], [4.44, 5.33]]);
});

test("a higher AI guess is kept; list items ignore measurements", () => {
  const out = sanitize({
    items: [
      { name: "Branches", list_id: null, quantity: 1, category: "household", cy_low: 6, cy_high: 8, length_ft: 6, width_ft: 3, height_ft: 3 },
      { name: "Couch", list_id: "couch", quantity: 1, category: "household", cy_low: 9, cy_high: 9, length_ft: 20, width_ft: 20, height_ft: 10 },
    ],
  });
  assert.deepEqual([out.items[0].cy_low, out.items[0].cy_high], [6, 8]);
  assert.equal(out.items[1].list_id, "couch");
  assert.notEqual(out.items[1].cy_high, 9);
});
