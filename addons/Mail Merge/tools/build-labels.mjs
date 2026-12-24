#!/usr/bin/env node
// Builds data/labels.json from the label definitions that ship with Microsoft Office
// (the PGLBL*.XML files Word's "Label vendors" list is read from).
//
//   node tools/build-labels.mjs ["C:\Program Files\Microsoft Office\root\Office16\PAGESIZE"]
//
// The output is derived from the Office files on this PC; re-run after an Office update to refresh it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIRS = [
  "C:\\Program Files\\Microsoft Office\\root\\Office16\\PAGESIZE",
  "C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\PAGESIZE",
  "/mnt/c/Program Files/Microsoft Office/root/Office16/PAGESIZE",
  "/mnt/c/Program Files (x86)/Microsoft Office/root/Office16/PAGESIZE",
];
const dir = process.argv.slice(2).find((a) => !a.startsWith("--")) || DEFAULT_DIRS.find((d) => fs.existsSync(d));
if (!dir || !fs.existsSync(dir)) {
  console.error("Office label definitions not found. Pass the PAGESIZE folder as an argument.");
  process.exit(1);
}

const PER_INCH = { in: 1, mm: 25.4, cm: 2.54, emu: 914400 };
// Flags stored per product (see core/labels.js).
const ELLIPSE = 1, CONTINUOUS = 2, METRIC = 4;

// English names for the shared description groups (the XML only names the group).
const TYPES = {
  mailingLabel: "Mailing Labels", mailingLabel_address: "Address Labels", mailingLabel_shipping: "Shipping Labels",
  mailingLabel_returnAddress: "Return Address Labels", otherLabel: "Other Labels", sticker: "Stickers", iDLabel: "ID Labels",
  mediaLabel: "Media Labels", mediaLabel_CDDVDFace: "CD/DVD Labels", mediaLabel_CDDVDCase: "CD/DVD Case Inserts",
  mediaLabel_CDDVDSpine: "CD/DVD Spine Labels", mediaLabel_computerDisk: "Diskette Labels", mediaLabel_videoSpine: "Video Spine Labels",
  mediaLabel_videoFace: "Video Face Labels", mediaLabel_cassetteFace: "Cassette Labels", nameTag: "Name Tags", nameBadge: "Name Badges",
  fileFolderLabel: "File Folder Labels", sign: "Signs", photoLabel: "Photo Labels", binderDivider: "Binder Dividers",
  indexCard: "Index Cards", postcard: "Postcards", rotaryCard: "Rotary Cards", businessForm: "Business Forms", businessCard: "Business Cards",
  a4: "A4", a3: "A3", mini: "Mini Labels", otherProduct: "Other", designedStandardPaper: "Designed Paper",
};
const NAMES = { pp30: "30 Per Page", mediaLabel: "CD/DVD Label" };
const LOCALES = ["en-us", "en", "en-gb", "allothers", "all"];

function decodeFile(file) {
  const raw = fs.readFileSync(file);
  if (raw[0] === 0xff && raw[1] === 0xfe) return new TextDecoder("utf-16le").decode(raw.subarray(2));
  if (raw[0] === 0xfe && raw[1] === 0xff) return new TextDecoder("utf-16be").decode(raw.subarray(2));
  return new TextDecoder("utf-8").decode(raw);
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const text = (s) => s
  .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e] ?? m))
  .replace(/\s+/g, " ").trim();

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}
const tagAttrs = (xml, name) => { const m = xml.match(new RegExp(`<${name}\\b([^>]*)>`)); return m ? attrs(m[1]) : null; };

// Pick the English wording out of <locName locale="..">/<locDesc locale="..">.
function localized(xml, tag) {
  const found = [...xml.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => ({ locale: (attrs(m[1]).locale || "").toLowerCase(), value: text(m[2]) }));
  for (const want of LOCALES) { const hit = found.find((f) => f.locale === want && f.value); if (hit) return hit.value; }
  return found.find((f) => f.value)?.value || "";
}

const r4 = (n) => Math.round(n * 10000) / 10000;
const truthy = (v) => /^(true|1)$/i.test(v || "");

function parseProduct(tagText, body) {
  const p = attrs(tagText);
  const per = PER_INCH[(p.units || "in").toLowerCase()];
  if (!per) return null;
  const num = (v) => r4((Number(v) || 0) / per);

  const master = tagAttrs(body, "masterPanel");
  if (!master) return null;
  const width = num(master.width), height = num(master.height);
  if (!(width > 0 && height > 0)) return null;

  const nameGroup = tagAttrs(body, "prodName")?.nameGroup || "";
  const descGroup = tagAttrs(body, "desc")?.descGroup || "";
  const name = localized(body, "locName") || NAMES[nameGroup] || `#${p.productID}`;
  const type = localized(body, "locDesc") || TYPES[descGroup] || TYPES[p.layoutGroup] || "";

  let flags = 0;
  if ((master.shape || "").toLowerCase() === "ellipse") flags |= ELLIPSE;
  if (truthy(p.dotMatrixLabel)) flags |= CONTINUOUS;
  if (/^(mm|cm)$/i.test(p.units || "")) flags |= METRIC;

  const sheet = tagAttrs(body, "sheet");
  // No sheet: the label is the page (label printers, single CD labels).
  if (!sheet) return [name, type, flags, width, height, width, height, 1, 1, 0, 0, width, height];
  const pageW = num(sheet.width), pageH = num(sheet.height);
  if (!(pageW > 0 && pageH > 0)) return null;

  const grid = tagAttrs(body, "sheetGrid");
  if (grid) {
    const cols = Math.max(1, parseInt(grid.numAcross, 10) || 1), rows = Math.max(1, parseInt(grid.numDown, 10) || 1);
    return [name, type, flags, pageW, pageH, width, height, cols, rows, num(grid.posX), num(grid.posY), r4(width + num(grid.horizGap)), r4(height + num(grid.vertGap))];
  }
  // Labels placed one by one (staggered sheets).
  const spots = [...body.matchAll(/<panel\b([^>]*)>/g)].map((m) => attrs(m[1])).map((a) => [num(a.posX), num(a.posY)]);
  if (!spots.length) return null;
  spots.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  return [name, type, flags, pageW, pageH, width, height, 0, 0, 0, 0, 0, 0, spots];
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const vendors = new Map();
let seen = 0, skipped = 0;
for (const file of fs.readdirSync(dir).filter((f) => /^PGLBL\d+\.XML$/i.test(f)).sort()) {
  const xml = decodeFile(path.join(dir, file));
  for (const set of xml.matchAll(/<vendorProductSet\b([^>]*)>([\s\S]*?)<\/vendorProductSet>/g)) {
    const vendor = text(attrs(set[1]).vendor || "");
    if (!vendor) continue;
    if (!vendors.has(vendor)) vendors.set(vendor, { name: vendor, id: Number(attrs(set[1]).vendorID) || 0, products: [], ids: [] });
    const entry = vendors.get(vendor);
    for (const m of set[2].matchAll(/<product\b([^>]*)>([\s\S]*?)<\/product>/g)) {
      seen++;
      const product = parseProduct(m[1], m[2]);
      if (!product) { skipped++; continue; }
      entry.products.push(product);
      entry.ids.push(attrs(m[1]).productID);
    }
  }
}

const list = [...vendors.values()].filter((v) => v.products.length).sort((a, b) => collator.compare(a.name, b.name));
for (const v of list) {
  const order = v.products.map((_, i) => i).sort((a, b) => collator.compare(v.products[a][0], v.products[b][0]));
  v.ids = order.map((i) => v.ids[i]);
  v.products = order.map((i) => v.products[i]);
}

const out = {
  source: "Microsoft Office label definitions (PAGESIZE/PGLBL*.XML)",
  columns: ["name", "type", "flags", "pageWidth", "pageHeight", "labelWidth", "labelHeight", "across", "down", "left", "top", "pitchX", "pitchY", "positions"],
  units: "inches",
  vendors: list.map((v) => ({ name: v.name, products: v.products })),
};
const target = path.join(here, "..", "data", "labels.json");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(out));
const total = list.reduce((n, v) => n + v.products.length, 0);
console.log(`${list.length} vendors, ${total} products (${skipped} of ${seen} skipped) -> ${target} (${Math.round(fs.statSync(target).size / 1024)} KB)`);

// --ids: also list Word's label IDs (vendorID * 2^24 + productID), for checking a product against Word itself.
if (process.argv.includes("--ids")) {
  for (const v of list) v.products.forEach((p, i) => console.log([v.name, p[0], v.id * 16777216 + Number(v.ids[i])].join("\t")));
}
