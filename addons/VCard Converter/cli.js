#!/usr/bin/env node
// Usage: node cli.js <file.vcf> [more.vcf ...] [-o out.csv] [--no-flatten] [--no-custom] [--photos]
import fs from "node:fs";
import path from "node:path";
import { decodeBytes } from "./core/decode.js";
import { convert, toCSV } from "./core/convert.js";

const args = process.argv.slice(2);
const oi = args.indexOf("-o");
const out = oi >= 0 ? args[oi + 1] : null;
const files = args.filter((a, i) => !a.startsWith("-") && args[i - 1] !== "-o");
if (!files.length) { console.error("Usage: node cli.js <file.vcf> ... [-o out.csv] [--no-flatten] [--no-custom] [--photos]"); process.exit(1); }
const options = { flattenStructured: !args.includes("--no-flatten"), includeCustom: !args.includes("--no-custom"), includePhotoData: args.includes("--photos") };
const text = files.map((f) => decodeBytes(fs.readFileSync(f))).join("\n");
const { rows, columns } = convert(text, options);
const dest = out ?? path.join(path.dirname(files[0]), path.parse(files[0]).name + "_converted.csv");
fs.writeFileSync(dest, "\ufeff" + toCSV(columns, rows));
console.log(`${rows.length} contacts, ${columns.length} columns -> ${dest}`);
