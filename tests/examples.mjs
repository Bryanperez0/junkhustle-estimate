// The 8 example jobs from the build spec, in the same input shape the app uses.
import { CONFIG } from "../public/js/config.js";

const item = (id, qty) => {
  const i = CONFIG.items.find((x) => x.id === id);
  return { name: i.name, qty, low: i.low, high: i.high, category: "household" };
};
const debris = (cy) => ({ name: "Construction debris", qty: 1, low: cy, high: cy, category: "construction_debris" });
const base = { construction: false, elevator: false, stairs: 0, longCarry: false, firstTime: false };

export const EXAMPLES = [
  {
    name: "1. 1 couch, ground floor, household, not first-time",
    input: { lines: [item("couch", 1)], details: { ...base } },
    expect: { volLow: 2, volHigh: 4, low: 175, high: 250 },
  },
  {
    name: "2. Sectional + fridge + 10 trash bags, 2 flights, first-time",
    input: { lines: [item("sectional", 1), item("fridge", 1), item("trash_bag", 10)], details: { ...base, stairs: 2, firstTime: true } },
    expect: { volLow: 7, volHigh: 9, low: 350, high: 550 },
  },
  {
    name: "3. 6 cu yd construction debris, elevator",
    input: { lines: [], constructionYards: 6, details: { ...base, construction: true, elevator: true } },
    expect: { volLow: 6, volHigh: 6, low: 568, high: 600 },
  },
  {
    name: "4. 1 couch + 2 cu yd drywall (mixed load)",
    input: { lines: [item("couch", 1), debris(2)], details: { ...base, construction: true } },
    expect: { volLow: 4, volHigh: 6, low: 375, high: 520 },
  },
  {
    name: "5. Dresser + washer + dryer, long carry",
    input: { lines: [item("dresser", 1), item("washer", 1), item("dryer", 1)], details: { ...base, longCarry: true } },
    expect: { volLow: 3, volHigh: 3.5, low: 200, high: 275 },
  },
  {
    name: "6. 21 cu yd household (big cleanout)",
    input: { lines: [{ name: "Household junk", qty: 1, low: 21, high: 21, category: "household" }], details: { ...base } },
    expect: { volLow: 21, volHigh: 21, low: 1020, high: 1020, bigCleanout: true },
  },
  {
    name: "7. 4 regular tires with rims + 1 queen mattress",
    input: { lines: [item("queen_mattress", 1)], tires: { regularRim: 4 }, details: { ...base } },
    expect: { volLow: 1.8, volHigh: 1.8, low: 203, high: 203 },
  },
  {
    name: "8. 21 cu yd construction debris (deposit)",
    input: { lines: [], constructionYards: 21, details: { ...base, construction: true } },
    expect: { volLow: 21, volHigh: 21, low: 1530, high: 1632, bigCleanout: true, deposit: true },
  },
];
