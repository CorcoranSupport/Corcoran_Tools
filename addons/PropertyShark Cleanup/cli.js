#!/usr/bin/env node
// Usage: node cli.js <input.xlsx|csv> [-o output.xlsx|csv] [--skip step1,step2] [--list]
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { STEPS, cleanup, toCSV } from "./core/cleanup.js";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);

if (args.includes("--list")) {
  for (const s of STEPS) console.log(`${s.id.padEnd(18)} ${s.description}`);
  process.exit(0);
}
const input = args.find((a, i) => !a.startsWith("-") && args[i - 1] !== "-o" && args[i - 1] !== "--skip");
if (!input) {
  console.error("Usage: node cli.js <input.xlsx|csv> [-o output.xlsx|csv] [--skip step1,step2] [--list]");
  process.exit(1);
}
const opt = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const skip = (opt("--skip") ?? "").split(",").filter(Boolean);
const unknown = skip.filter((s) => !STEPS.some((x) => x.id === s));
if (unknown.length) { console.error("Unknown step(s): " + unknown.join(", ")); process.exit(1); }

const XLSX = require("xlsx");
const wb = XLSX.readFile(input, { raw: false });
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
const result = cleanup(rows, Object.fromEntries(skip.map((s) => [s, false])));

const parsed = path.parse(input);
const out = opt("-o") ?? path.join(parsed.dir, `${parsed.name}-cleaned.xlsx`);
if (/\.csv$/i.test(out)) fs.writeFileSync(out, "\ufeff" + toCSV(result));
else {
  const nb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(nb, XLSX.utils.json_to_sheet(result.rows, { header: result.columns }), "Cleaned");
  XLSX.writeFile(nb, out);
}
console.log(result.log.join("\n"));
console.log(`${result.stats.rowsIn} rows -> ${result.stats.rowsOut} rows, ${result.stats.columnsOut} columns\nWrote ${out}`);
