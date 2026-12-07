import { test } from "node:test";
import assert from "node:assert/strict";
import { bookingDateRules, validateDate, availableWindows } from "../public/js/pricing.js";

// December = EST (UTC-5). 16:59Z = 11:59am ET, 17:00Z = 12:00pm ET.
const beforeNoon = new Date("2026-12-08T16:59:00Z");
const atNoon = new Date("2026-12-08T17:00:00Z");
const morning = new Date("2026-12-08T14:00:00Z"); // 9am ET
const lateNight = new Date("2026-12-09T03:30:00Z"); // 10:30pm ET Dec 8

test("before noon ET: today allowed", () => {
  const r = bookingDateRules(beforeNoon, false);
  assert.equal(r.today, "2026-12-08");
  assert.equal(r.minDate, "2026-12-08");
  assert.match(r.message, /before noon/);
  assert.equal(validateDate("2026-12-08", beforeNoon, false), "");
});

test("at/after noon ET: tomorrow earliest", () => {
  const r = bookingDateRules(atNoon, false);
  assert.equal(r.minDate, "2026-12-09");
  assert.match(r.message, /Need it today\? Call or text \(561\) 830-8800/);
  assert.notEqual(validateDate("2026-12-08", atNoon, false), "");
  assert.equal(validateDate("2026-12-09", atNoon, false), "");
});

test("big cleanout: tomorrow earliest even in the morning", () => {
  const r = bookingDateRules(morning, true);
  assert.equal(r.minDate, "2026-12-09");
  assert.notEqual(validateDate("2026-12-08", morning, true), "");
});

test("uses Eastern date, not UTC date, late at night", () => {
  const r = bookingDateRules(lateNight, false);
  assert.equal(r.today, "2026-12-08");
  assert.equal(r.minDate, "2026-12-09");
});

test("past time windows are disabled for today", () => {
  const w = availableWindows("2026-12-08", beforeNoon); // 11:59am
  assert.deepEqual(w.map((x) => x.available), [false, true, true, true]);
  const t = availableWindows("2026-12-09", beforeNoon);
  assert.ok(t.every((x) => x.available));
});
