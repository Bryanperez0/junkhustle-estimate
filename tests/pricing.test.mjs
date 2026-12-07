import { test } from "node:test";
import assert from "node:assert/strict";
import { calcEstimate, priceForVolume } from "../public/js/pricing.js";
import { EXAMPLES } from "./examples.mjs";

for (const ex of EXAMPLES) {
  test(ex.name, () => {
    const r = calcEstimate(ex.input);
    assert.equal(r.volume.low, ex.expect.volLow, "low volume");
    assert.equal(r.volume.high, ex.expect.volHigh, "high volume");
    assert.equal(r.total.low, ex.expect.low, "low total");
    assert.equal(r.total.high, ex.expect.high, "high total");
    assert.equal(r.bigCleanout, !!ex.expect.bigCleanout, "big cleanout flag");
    assert.equal(r.depositRequired, !!ex.expect.deposit, "deposit flag");
  });
}

test("tier edges round up", () => {
  assert.equal(priceForVolume(0).price, 0);
  assert.equal(priceForVolume(0.25).price, 125);
  assert.equal(priceForVolume(1).price, 125);
  assert.equal(priceForVolume(1.01).price, 145);
  assert.equal(priceForVolume(1.75).price, 145);
  assert.equal(priceForVolume(1.8).price, 175);
  assert.equal(priceForVolume(14).price, 695);
  assert.equal(priceForVolume(14.1).price, 695 + 125);
  assert.equal(priceForVolume(21).price, 1020);
  assert.equal(priceForVolume(28).price, 1390);
});

test("elevator replaces stairs", () => {
  const r = calcEstimate({ lines: [{ name: "x", qty: 1, low: 1, high: 1 }], details: { elevator: true, stairs: 3 } });
  assert.ok(r.breakdown.some((b) => b.key === "elevator"));
  assert.ok(!r.breakdown.some((b) => b.key === "stairs"));
  assert.equal(r.total.low, 125 + 80);
});

test("construction markup is not applied to fees", () => {
  const r = calcEstimate({ lines: [], constructionYards: 1, tires: { semi: 1 }, details: { stairs: 1 } });
  // 1.5 cy -> $145; +50% = 72.5 -> 73 (rounded); semi tire $15; stairs $25
  assert.equal(r.total.low, 145 + 73 + 15 + 25);
});

test("big cleanout uses the high volume", () => {
  const r = calcEstimate({ lines: [{ name: "x", qty: 1, low: 12, high: 16 }], details: {} });
  assert.equal(r.bigCleanout, true);
});
