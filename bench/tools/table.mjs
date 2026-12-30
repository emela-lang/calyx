// Prints one run of the runner as Markdown: the median of each operation, its ratio to
// vanillajs, and the geometric mean of the ratios. `node tools/table.mjs results/raw/<label>`
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
const results = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
const name = (r) => r.framework.replace(/-v[^-]*-keyed$/, "").replace(/-keyed$/, "");
const order = (f) => (f === "vanillajs" ? 0 : f.startsWith("calyx") ? 1 : 2);
const frameworks = [...new Set(results.map(name))].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
const benchmarks = [...new Set(results.map((r) => r.benchmark))].sort();

function table(title, type, key) {
  const rows = benchmarks.filter((b) => results.some((r) => r.benchmark === b && r.type === type && r.values[key]));
  if (rows.length === 0) return;
  console.log(`\n${title}\n\n| | ${frameworks.join(" | ")} |\n|---|${frameworks.map(() => "---:").join("|")}|`);
  const ratios = new Map(frameworks.map((f) => [f, []]));
  for (const b of rows) {
    const median = (f) => results.find((r) => r.benchmark === b && name(r) === f)?.values[key]?.median;
    const base = median("vanillajs");
    const cells = frameworks.map((f) => {
      const v = median(f);
      if (v === undefined) return "-";
      if (base) ratios.get(f).push(v / base);
      return base ? `${v.toFixed(1)} (${(v / base).toFixed(2)})` : v.toFixed(1);
    });
    console.log(`| ${b} | ${cells.join(" | ")} |`);
  }
  const mean = (xs) => (xs.length === rows.length ? Math.exp(xs.reduce((a, x) => a + Math.log(x), 0) / xs.length).toFixed(3) : "-");
  console.log(`| geometric mean | ${frameworks.map((f) => mean(ratios.get(f))).join(" | ")} |`);
}

table("Total, ms (click to paint)", "cpu", "total");
table("Script, ms", "cpu", "script");
table("Memory, MB", "memory", "DEFAULT");
