// Prints the 8 example jobs as a table: node tests/print-examples.mjs
import { calcEstimate } from "../public/js/pricing.js";
import { EXAMPLES } from "./examples.mjs";

const money = (n) => (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-US");
console.log("| Job | Volume (cu yd) | Load tier (low / high) | Breakdown | Total range | Flags |");
console.log("|---|---|---|---|---|---|");
for (const ex of EXAMPLES) {
  const r = calcEstimate(ex.input);
  const bd = r.breakdown
    .map((b) => `${b.label} ${b.low === b.high ? money(b.low) : money(b.low) + "–" + money(b.high)}`)
    .join("; ");
  const flags = [r.isConstruction && "construction", r.bigCleanout && "big cleanout", r.depositRequired && "20% deposit"]
    .filter(Boolean)
    .join(", ");
  console.log(
    `| ${ex.name} | ${r.volume.low}–${r.volume.high} | ${r.load.low.description} / ${r.load.high.description} | ${bd} | ${money(r.total.low)}–${money(r.total.high)} | ${flags || "–"} |`
  );
}
