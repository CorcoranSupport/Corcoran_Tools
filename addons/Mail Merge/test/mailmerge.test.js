import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import zlib from "node:zlib";
import { ENVELOPES, LINE_STYLE, MARGINS, PAPERS, envelopeFormat, fontCss, letterFormat } from "../core/formats.js";
import { AVERY_5160, CUSTOM_VENDOR, customProduct, describeProduct, labelFormat, labelPosition, labelsPerSheet, productFromRow, productValues } from "../core/labels.js";
import { cellTidier, copyRecords, countEdits, findRows, fixZip, isEdited, isUsState, isZipColumn, rowsFromTable, stateColumnFor, suggestGreeting, suggestTemplate, tableFromRows } from "../core/data.js";
import { fieldToken, isBlankMerge, mergeLines, templateFields, unknownFields } from "../core/template.js";
import { envelopePlaces, envelopeSample, fitBlock, guides, layout, stampRect, textExtent } from "../core/layout.js";
import { pageHtml, printDocument } from "../core/render-html.js";
import { dataUrlBytes, documentXml, flowOverlaps, framesNeeded, renderDocx } from "../core/render-docx.js";
import { fontKey, fontsToEmbed, renderPdf, unsupportedInPdf } from "../core/render-pdf.js";
import { embeddableFont, extractFace, fontKind } from "../core/sfnt.js";
import { crc32, zip } from "../core/zip.js";

const F = fieldToken;
const L = (text, style = {}) => ({ ...LINE_STYLE, ...style, text });
const tpl = (text, style) => text.split("\n").map((t) => L(t, style));
const texts = (lines) => lines.map((l) => l.text);
const TEMPLATE = tpl(`${F("First")} ${F("Last")}\n${F("Address")} ${F("Apt")}\n${F("City")}, ${F("State")} ${F("Zip")}`);
const person = (i) => ({ First: `First${i}`, Last: `Last${i}`, Address: `${i} Main St`, Apt: "", City: "Brooklyn", State: "NY", Zip: "11201" });
const people = (n) => Array.from({ length: n }, (_, i) => person(i + 1));
// Every character is half the font size wide: predictable, no browser needed.
const measure = (text, s) => text.length * s.fontSize * 0.5;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const count = (s, re) => (s.match(re) || []).length;

const LABELS = labelFormat(AVERY_5160);
const ENV10 = envelopeFormat(ENVELOPES[0]);
const LETTER = letterFormat();
const labelSettings = (extra = {}) => ({ lines: TEMPLATE, shrink: true, ...extra });
// A 1x1 PNG, standing in for a stamp picture twice as tall as it is wide.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const STAMP = { data: PNG, src: "blob:stamp", ratio: 2 };
const envelopeSettings = (extra = {}) => ({ lines: tpl(texts(TEMPLATE).join("\n"), { fontSize: 12 }), returnLines: tpl("Corcoran\n1 Main St", { fontSize: 10 }), shrink: true, ...extra });

test("template: fields, literal text and blank handling", () => {
  const merge = (text, record, options) => texts(mergeLines(tpl(text), record, options));
  assert.deepEqual(templateFields(TEMPLATE), ["First", "Last", "Address", "Apt", "City", "State", "Zip"]);
  assert.deepEqual(texts(mergeLines(TEMPLATE, person(7))), ["First7 Last7", "7 Main St", "Brooklyn, NY 11201"]);
  // empty fields do not leave stray separators, and a line with nothing left is dropped
  assert.deepEqual(texts(mergeLines(TEMPLATE, { First: "Ann", Last: "", Address: "", City: "", State: "NY", Zip: "10001" })), ["Ann", "NY 10001"]);
  // text the user typed is kept, including a blank spacer line
  assert.deepEqual(merge(`To the family of\n\n${F("Last")}, Esq.`, { Last: "Doe" }), ["To the family of", "", "Doe, Esq."]);
  // ...but text sharing a line with fields that are all empty goes with them
  assert.deepEqual(merge(`${F("Name")}\nATTN: ${F("Company")}\nApt ${F("Unit")}`, { Name: "Ann", Company: "", Unit: "" }), ["Ann"]);
  assert.deepEqual(merge(`ATTN: ${F("Company")}`, { Company: "Acme" }), ["ATTN: Acme"]);
  // field names match regardless of case; a multi-line cell becomes several lines
  assert.deepEqual(merge(F("address"), { Address: "1 A St\nFloor 2" }), ["1 A St", "Floor 2"]);
  assert.deepEqual(unknownFields(tpl(`${F("First")} ${F("Nope")}`), ["first", "Last"]), ["Nope"]);
  // blank lines typed above the text push it down and are kept; blank lines at the bottom are dropped
  assert.deepEqual(merge(`\n  \nHello ${F("First")}\n\n`, { First: "Ann" }), ["", "", "Hello Ann"]);
  // spaces typed at the start of a line push it right and are kept, with or without fields, even when a field is empty
  assert.deepEqual(merge(`   ${F("First")} ${F("Last")}  \n  c/o the office\n    ${F("City")}, ${F("State")}`, { First: "Ann", Last: "Lee", City: "", State: "NY" }), ["   Ann Lee", "  c/o the office", "    NY"]);
  assert.deepEqual(merge(`  ${F("address")}`, { Address: "1 A St\nFloor 2" }), ["  1 A St", "  Floor 2"]);
  assert.deepEqual(merge(`  Apt ${F("Unit")}\nx`, { Unit: "" }), ["x"]);
  // no record: the layout as typed, fields and all (the preview before a list is chosen)
  assert.deepEqual(merge(`\n  ${F("First")} ${F("Last")}\nc/o the office\n`, null), ["", `  ${F("First")} ${F("Last")}`, "c/o the office"]);
  assert.equal(isBlankMerge(TEMPLATE, { First: "", Last: " " }), true);
  assert.equal(isBlankMerge(tpl("No fields here"), {}), false);
});

test("template: every line keeps its own formatting and gets a paragraph number", () => {
  const lines = [L(F("First"), { bold: true, fontSize: 14, fontFamily: "Georgia" }), L(F("Apt")), L(F("Address"), { italic: true, color: "#ff0000", align: "center" })];
  const out = mergeLines(lines, { First: "Ann", Apt: "", Address: "1 A St\nFloor 2" });
  assert.deepEqual(out.map((l) => [l.text, l.p, l.fontFamily, l.fontSize, l.bold, l.italic, l.color, l.align]), [
    ["Ann", 0, "Georgia", 14, true, false, "#000000", "left"],
    ["1 A St", 1, "Arial", 11, false, true, "#ff0000", "center"],
    ["Floor 2", 2, "Arial", 11, false, true, "#ff0000", "center"],
  ]);
});

test("data: headers, duplicate and unnamed columns, ZIP zero padding", () => {
  const { columns, records } = tableFromRows([
    [],
    ["Name", "Zip", "Name", "", ""],
    ["Ann", "7030", "x", "extra", ""],
    ["", "", "", "", ""],
    ["Bob", 10001, "y", "", ""],
  ]);
  assert.deepEqual(columns, ["Name", "Zip", "Name (2)", "Column D"]);
  assert.equal(records.length, 2);
  assert.deepEqual(records[0], { Name: "Ann", Zip: "07030", "Name (2)": "x", "Column D": "extra" });
  assert.equal(records[1].Zip, "10001");
  assert.deepEqual(tableFromRows([]), { columns: [], records: [] });
});

test("data: ZIP codes get their leading zeros back", () => {
  // what Excel does to 08108, and the other ways a ZIP code arrives damaged
  for (const [from, to] of [["8108", "08108"], [8108, "08108"], ["501", "00501"], ["08108", "08108"], ["11201", "11201"], [" 8108 ", "08108"], ["8108.0", "08108"], ["11201.00", "11201"],
    ["8108-1234", "08108-1234"], ["08108-1234", "08108-1234"], ["8108 - 1234", "08108-1234"], ["601-1234", "00601-1234"], ["81081234", "08108-1234"], [81081234, "08108-1234"], ["112011234", "11201-1234"], ["5011234", "00501-1234"]]) {
    assert.equal(fixZip(from), to, String(from));
  }
  // not a US ZIP code: left alone
  for (const v of ["", "0", "12", "123456", "1234567890", "K1A 0B1", "SW1A 1AA", "8108-12", "N/A", "8108.5"]) assert.equal(fixZip(v), v, v);
  assert.equal(fixZip(null), "");
  // where foreign codes may sit in the column, only the forms that cannot be one are touched
  assert.deepEqual(["8108", "8108-1234", "81081234", "100-0001", "1000001"].map((v) => fixZip(v, { usOnly: false })), ["08108", "08108-1234", "81081234", "100-0001", "1000001"]);
  assert.deepEqual(["Zip", "ZIP Code", "Zipcode", "Owner's Zip", "Mailing ZIP+4", "Postal Code", "Home Postal Code", "Postcode", "Post Code"].map(isZipColumn), Array(9).fill(true));
  assert.deepEqual(["City", "State", "Phone", "Address", "Position", "Post"].map(isZipColumn), Array(6).fill(false));

  // the state column that goes with each ZIP column decides whether the address is in the United States
  assert.deepEqual(["NJ", "nj", "N.J.", "New Jersey", " new  york ", "PR", "AE", "DC"].map(isUsState), Array(8).fill(true));
  assert.deepEqual(["", "ZH", "Ontario", "NSW", "England", "N", "XX"].map(isUsState), Array(7).fill(false));
  const cols = ["Address", "City", "State", "Zipcode", "Owner's Mailing Address", "Owner's City", "Owner's State", "Owner's Zip"];
  assert.deepEqual([stateColumnFor("Zipcode", cols), stateColumnFor("Owner's Zip", cols)], ["State", "Owner's State"]);
  assert.deepEqual([stateColumnFor("Home Postal Code", ["Home State", "Work State", "Home Postal Code"]), stateColumnFor("Zip", ["Name", "ST", "Zip"]), stateColumnFor("Zip", ["Name", "Zip"]),
    stateColumnFor("Zip", ["Home State", "Work State", "Zip"]), stateColumnFor("Zip", ["Estate", "Street", "Zip"])], ["Home State", "ST", null, null, null]);
  const tidy = cellTidier(cols);
  assert.equal(tidy("Owner's Zip", "8108", { "Owner's State": "NJ" }), "08108");
  assert.equal(tidy("Owner's Zip", "8001", { "Owner's State": "ZH", State: "NY" }), "8001"); // Zurich: not a ZIP code
  assert.equal(tidy("Owner's Zip", " 2000 ", { "Owner's State": "NSW" }), "2000");
  assert.equal(tidy("Owner's Zip", "8108", { "Owner's State": "" }), "08108"); // no state given: taken as a ZIP code
  assert.equal(tidy("Zipcode", "8108", { State: "New Jersey", "Owner's State": "ZH" }), "08108");
  assert.deepEqual([tidy("City", " Rye ", {}), tidy("Address", 8108, {})], [" Rye ", "8108"]); // other columns are not its business

  const { columns, records } = tableFromRows([
    ["Name", "State", "Zip Code", "Owner's State", "Owner's Zip", "Postal Code", "Phone"],
    ["Ann", "NJ", 8108, "NJ", "8108-1234", 7030, 8108],
    ["Bob", "nj", "08108", "MA", 21381234, "K1A 0B1", "5551234"],
    ["Cy", "", "8108.0", "ZH", 8001, 1000001, ""],
    ["Di", "Ontario", 8108, "", "", 2000, ""],
  ]);
  assert.deepEqual(columns, ["Name", "State", "Zip Code", "Owner's State", "Owner's Zip", "Postal Code", "Phone"]);
  assert.deepEqual(records.map((r) => [r["Zip Code"], r["Owner's Zip"], r["Postal Code"], r.Phone]), [
    ["08108", "08108-1234", "07030", "8108"],
    ["08108", "02138-1234", "K1A 0B1", "5551234"],
    ["08108", "8001", "1000001", ""],
    ["8108", "", "2000", ""], // a row in Ontario: its codes are left as they came
  ]);
  // through the merge and back out to a spreadsheet
  assert.deepEqual(texts(mergeLines(tpl(`${F("Name")}\nHaddon Twp, ${F("State")} ${F("Zip Code")}`), records[0])), ["Ann", "Haddon Twp, NJ 08108"]);
  assert.deepEqual(rowsFromTable(columns, records)[1], ["Ann", "NJ", "08108", "NJ", "08108-1234", "07030", "8108"]);
});

test("data: correcting the list - what changed, finding rows, back to a spreadsheet", () => {
  const { columns, records } = tableFromRows([["Name", "City", "Zip"], ["Ann Lee", "Brooklyn", "7030"], ["Bob Ray", "Hoboken", "11201"], ["Cy", "", "10001"]]);
  const original = copyRecords(records);
  assert.notEqual(original[0], records[0]);
  assert.equal(countEdits(records, original, columns), 0);
  records[0].Name = "Anne Lee"; records[2].City = "New York";
  assert.equal(countEdits(records, original, columns), 2);
  assert.deepEqual([isEdited(records, original, 0, "Name"), isEdited(records, original, 0, "City"), isEdited(records, original, 2, "City")], [true, false, true]);
  assert.equal(original[0].Name, "Ann Lee"); // the copy is untouched
  records[0].Name = "Ann Lee"; // typed back to what it was: no longer a change
  assert.equal(countEdits(records, original, columns), 1);
  // any cell, any case; nothing typed = every row
  assert.deepEqual(findRows(records, columns, " YORK "), [2]);
  assert.deepEqual(findRows(records, columns, "0"), [0, 1, 2]);
  assert.deepEqual(findRows(records, columns, "hoboken"), [1]);
  assert.deepEqual(findRows(records, columns, "zzz"), []);
  assert.deepEqual(findRows(records, columns, ""), [0, 1, 2]);
  // column names first, text throughout (a ZIP keeps its leading zero), and it reads back the same
  const rows = rowsFromTable(columns, records);
  assert.deepEqual(rows, [["Name", "City", "Zip"], ["Ann Lee", "Brooklyn", "07030"], ["Bob Ray", "Hoboken", "11201"], ["Cy", "New York", "10001"]]);
  assert.deepEqual(tableFromRows(rows), { columns, records });
});

test("data: suggested address layout and greeting", () => {
  const plain = ["First Name", "Last Name", "Address", "Address 2", "City", "State", "Zip Code", "Email"];
  assert.equal(suggestTemplate(plain), `${F("First Name")} ${F("Last Name")}\n${F("Address")} ${F("Address 2")}\n${F("City")}, ${F("State")} ${F("Zip Code")}`);
  assert.equal(suggestGreeting(plain), `Dear ${F("First Name")},`);
  assert.equal(suggestTemplate(["Home_Street", "First_Name", "Last_Name", "Home_City", "Home_State", "Home_Postal_Code"]),
    `${F("First_Name")} ${F("Last_Name")}\n${F("Home_Street")}\n${F("Home_City")}, ${F("Home_State")} ${F("Home_Postal_Code")}`);
  // PropertyShark Cleanup output: mail goes to the owner, not the property
  const shark = ["Address", "City", "State", "Zipcode", "Owner Occupied", "Owner Name for Mailing", "Owner's Mailing Address", "Owner's City", "Owner's State", "Owner's Zip"];
  assert.equal(suggestTemplate(shark), `${F("Owner Name for Mailing")}\n${F("Owner's Mailing Address")}\n${F("Owner's City")}, ${F("Owner's State")} ${F("Owner's Zip")}`);
  assert.equal(suggestGreeting(shark), `Dear ${F("Owner Name for Mailing")},`);
  assert.equal(suggestTemplate(["Foo", "Bar"]), "");
  assert.equal(suggestGreeting(["Foo", "Bar"]), "");
});

test("labels: Avery 5160 as Word defines it", () => {
  const f = LABELS;
  assert.deepEqual([f.cols, f.rows, f.label.width, f.label.height, f.margin.left, f.margin.top, f.pitch.x, f.pitch.y], [3, 10, 2.63, 1, 0.188, 0.5, 2.75, 1]);
  assert.ok(f.margin.left + (f.cols - 1) * f.pitch.x + f.label.width <= f.page.width);
  near(f.margin.top * 2 + f.rows * f.pitch.y, f.page.height);
  assert.deepEqual(labelPosition(f, 0), { col: 0, row: 0, x: 0.188, y: 0.5 });
  assert.deepEqual(labelPosition(f, 29), { col: 2, row: 9, x: 5.688, y: 9.5 });
  assert.equal(labelsPerSheet(f), 30);
  assert.equal(guides(f).length, 30);
  // Word keeps text 0.75pt + 2.5% of the label width from the edge
  near(f.padding.x, 0.75 / 72 + 2.63 * 0.025);
  assert.deepEqual(describeProduct(AVERY_5160), { type: "Address Labels", height: '1"', width: '2.63"', pageSize: '8.5" x 11"', perSheet: "30 per sheet (3 across, 10 down)" });
});

test("labels: product rows, round and staggered sheets", () => {
  const round = productFromRow("V", ["Round", "Round Labels", 1 | 4, 4, 6, 1.25, 1.25, 0, 0, 0, 0, 0, 0, [[0.3, 0.5], [1.7, 0.5], [1, 1.75]]]);
  assert.deepEqual([round.ellipse, round.metric, round.continuous, round.positions.length], [true, true, undefined, 3]);
  const f = labelFormat(round);
  assert.equal(labelsPerSheet(f), 3);
  assert.deepEqual(labelPosition(f, 2), { x: 1, y: 1.75 });
  near(f.padding.x, 1.25 * 0.1465);
  assert.ok(guides(f).every((g) => g.round));
  assert.equal(describeProduct(round).perSheet, "3 per sheet");
  const pin = productFromRow("V", ["Pin fed", "", 2, 12, 12, 4, 1.4, 3, 8, 0.4, 0, 4.1, 1.5]);
  assert.equal(pin.continuous, true);
  assert.deepEqual(labelPosition(labelFormat(pin), 4), { col: 1, row: 1, x: 4.5, y: 1.5 });
});

test("labels: custom labels are validated like Word's New Label dialog", () => {
  const values = { ...productValues(AVERY_5160), name: " My labels " };
  const { product } = customProduct(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])));
  assert.deepEqual([product.vendor, product.name, product.custom, product.cols, product.rows], [CUSTOM_VENDOR, "My labels", true, 3, 10]);
  assert.deepEqual(labelFormat(product).pitch, { x: 2.75, y: 1 });
  assert.match(customProduct({ ...values, name: "" }).errors[0], /name/);
  assert.match(customProduct({ ...values, cols: 4 }).errors[0], /wider than the page/);
  assert.match(customProduct({ ...values, rows: 12 }).errors[0], /taller than the page/);
  assert.match(customProduct({ ...values, pitchX: 2 }).errors[0], /Horizontal pitch/);
  assert.match(customProduct({ ...values, width: "abc" }).errors[0], /Label width must be a number/);
  // a single label needs no pitch
  const one = customProduct({ name: "One", top: 0, left: 0, pitchX: 0, pitchY: 0, width: 4, height: 6, cols: 1, rows: 1, pageWidth: 4, pageHeight: 6 }).product;
  assert.deepEqual(one.pitch, { x: 4, y: 6 });
});

test("labels: the shipped product list", () => {
  const db = JSON.parse(fs.readFileSync(new URL("../data/labels.json", import.meta.url), "utf8"));
  const total = db.vendors.reduce((n, v) => n + v.products.length, 0);
  assert.ok(db.vendors.length >= 40 && total >= 7000, `${db.vendors.length} vendors, ${total} products`);
  for (const name of ["Avery US Letter", "Avery A4/A5", "Microsoft", "HERMA", "Office Depot", "Staples"]) assert.ok(db.vendors.some((v) => v.name === name), name);
  const avery = db.vendors.find((v) => v.name === "Avery US Letter");
  const p = productFromRow(avery.name, avery.products.find((r) => r[0] === "5160 Address Labels"));
  assert.deepEqual({ ...p }, { ...AVERY_5160 });
  for (const v of db.vendors) {
    for (const row of v.products) {
      const product = productFromRow(v.name, row);
      const f = labelFormat(product);
      assert.ok(product.name && f.label.width > 0 && f.label.height > 0 && f.page.width > 0 && f.page.height > 0 && labelsPerSheet(f) >= 1, `${v.name} / ${row[0]}`);
      assert.ok(f.padding.x * 2 < f.label.width && f.padding.y * 2 < f.label.height, `${v.name} / ${row[0]} padding`);
    }
  }
});

test("envelopes: Word's sizes, custom sizes, proportions", () => {
  assert.equal(new Set(ENVELOPES.map((e) => e.id)).size, ENVELOPES.length);
  for (const size of ENVELOPES) {
    const f = envelopeFormat(size);
    assert.ok(f.page.width > f.page.height, size.name);
    assert.ok(f.delivery.x > f.returnAddress.x + f.returnAddress.width && f.delivery.y > f.returnAddress.y + f.returnAddress.height, `${size.name} blocks overlap`);
    assert.ok(f.delivery.x < f.page.width - 1.5 && f.delivery.y <= f.page.height - 0.75, `${size.name} delivery`);
    assert.ok(f.stamp.x + f.stamp.width < f.page.width && f.stamp.x > f.delivery.x, `${size.name} stamp`);
  }
  assert.deepEqual([ENV10.page, ENV10.delivery.x, ENV10.delivery.y, ENV10.code], [{ width: 9.5, height: 4.125 }, 4, 2, 20]);
  assert.deepEqual(ENV10.returnAddress, { x: 0.4, y: 0.35, width: 3.35, height: 1.5 });
  near(envelopeFormat(ENVELOPES.find((e) => e.id === "dl")).page.width, 220 / 25.4, 1e-4);
  // custom: given either way round, always laid out landscape
  const custom = envelopeFormat({ width: 5, height: 7 });
  assert.deepEqual([custom.page, custom.name, custom.detail, custom.code], [{ width: 7, height: 5 }, "Custom size", "5 x 7 in", undefined]);
});

test("labels: pagination, skipped blank rows, and Start at", () => {
  const blank = { First: "", Last: "", Address: "", Apt: "", City: "", State: "", Zip: "" };
  const { pages, stats } = layout(LABELS, [...people(31), blank], labelSettings(), measure);
  assert.deepEqual(pages.map((p) => p.blocks.length), [30, 1]);
  assert.deepEqual({ ...stats }, { recipients: 31, skipped: 1, shrunk: 0, overflow: 0, pages: 2, before: 0 });
  const [first, second, , fourth] = pages[0].blocks;
  assert.deepEqual([first.x, first.y, first.width, first.height, first.valign], [0.188, 0.5, 2.63, 1, "center"]);
  near(second.x, 0.188 + 2.75);
  assert.deepEqual([fourth.x, fourth.y], [0.188, 1.5]);
  assert.deepEqual(texts(first.lines), ["First1 Last1", "1 Main St", "Brooklyn, NY 11201"]);
  assert.equal(pages[1].blocks[0].index, 0);

  // Start at 28: recipient 28 becomes the first label - no empty labels in front of it
  const from = layout(LABELS, people(31), labelSettings({ startAt: 28, valign: "top" }), measure);
  assert.deepEqual(from.pages.map((p) => p.blocks.map((b) => b.index)), [[0, 1, 2, 3]]);
  assert.deepEqual(texts(from.pages[0].blocks[0].lines)[0], "First28 Last28");
  assert.deepEqual([from.pages[0].blocks[0].x, from.pages[0].blocks[0].y, from.pages[0].blocks[0].valign], [0.188, 0.5, "top"]);
  assert.deepEqual([from.stats.recipients, from.stats.before], [4, 27]);
  assert.deepEqual(layout(LABELS, people(3), labelSettings({ startAt: 99 }), measure).pages, []);
});

test("fitBlock: wraps, shrinks every line in step, and reports what cannot fit", () => {
  const box = { width: 2, height: 1 }; // 144pt x 72pt -> 23 chars and 5 lines at 12pt
  const at12 = (list) => list.map((t) => L(t, { fontSize: 12 }));
  const short = fitBlock(at12(["short"]), box, measure);
  assert.deepEqual([texts(short.lines), short.shrunk, short.overflow], [["short"], false, false]);
  assert.deepEqual([short.lines[0].fontSize, short.lines[0].lineHeight, short.lines[0].baseline], [12, 14.399999999999999, 0.95 * 12]);
  const wrapped = fitBlock(at12(["one two three four five six seven"]), box, measure);
  assert.deepEqual(texts(wrapped.lines), ["one two three four five", "six seven"]);
  // an indent stays on the first piece of a wrapped line; a short indented line is left alone
  assert.deepEqual(texts(fitBlock(at12(["    one two three four five six seven", "  ok"]), box, measure).lines), ["    one two three four", "five six seven", "  ok"]);

  const six = at12(["1", "2", "3", "4", "5", "6"]);
  const shrunk = fitBlock(six, box, measure);
  assert.equal(shrunk.lines.length, 6);
  assert.ok(shrunk.shrunk && !shrunk.overflow && shrunk.lines[0].fontSize < 12);
  assert.ok(shrunk.lines.reduce((h, l) => h + l.lineHeight, 0) <= 72.01);

  const fixed = fitBlock(six, box, measure, { shrink: false });
  assert.deepEqual([fixed.lines[0].fontSize, fixed.lines.length, fixed.overflow, fixed.shrunk], [12, 5, true, false]);
  const hopeless = fitBlock(at12(Array.from({ length: 20 }, (_, i) => `line ${i}`)), box, measure);
  assert.deepEqual([hopeless.lines[0].fontSize, hopeless.overflow], [6, true]);

  // mixed sizes: a big heading over small text; both come down by the same factor, never below 6pt
  const mixed = fitBlock([L("Heading", { fontSize: 24, bold: true }), ...["a", "b", "c", "d", "e"].map((t) => L(t, { fontSize: 8 }))], box, measure);
  assert.ok(!mixed.overflow && mixed.shrunk);
  assert.ok(mixed.lines[0].fontSize < 24 && mixed.lines[0].fontSize > mixed.lines[1].fontSize && mixed.lines[1].fontSize >= 6);
  assert.deepEqual([mixed.lines[0].bold, mixed.lines[1].bold], [true, false]);
  // a custom baseline function is honoured
  const m = Object.assign((t, s) => measure(t, s), { baseline: (s) => (s.bold ? 0.9 : 0.8) });
  assert.deepEqual(fitBlock([L("x", { fontSize: 10, bold: true }), L("y", { fontSize: 10 })], box, m).lines.map((l) => l.baseline), [9, 8]);
});

test("envelopes: one page per recipient with return and delivery blocks", () => {
  const { pages, stats } = layout(ENV10, people(3), envelopeSettings({ x: 4, y: 2 }), measure);
  assert.equal(pages.length, 3);
  assert.equal(stats.recipients, 3);
  const [ret, del] = pages[1].blocks;
  assert.deepEqual([pages[1].width, pages[1].height], [9.5, 4.125]);
  assert.deepEqual([ret.role, ret.x, ret.y, texts(ret.lines), ret.lines[0].fontSize], ["return", 0.4, 0.35, ["Corcoran", "1 Main St"], 10]);
  assert.deepEqual([del.role, del.x, del.y, del.lines[0].fontSize], ["delivery", 4, 2, 12]);
  assert.deepEqual(texts(del.lines), ["First2 Last2", "2 Main St", "Brooklyn, NY 11201"]);
  assert.ok(del.x + del.width <= 9.5 && del.y + del.height <= 4.125);
  // no return address -> no return block; no position given -> the size's own default
  const bare = layout(ENV10, people(1), envelopeSettings({ returnLines: [] }), measure).pages[0].blocks;
  assert.deepEqual([bare.length, bare[0].x, bare[0].y], [1, 4, 2]);
  // a small envelope keeps the address on the page
  const a2 = envelopeFormat(ENVELOPES.find((e) => e.id === "a2"));
  const small = layout(a2, people(2), envelopeSettings({ startAt: 2 }), measure);
  assert.deepEqual([small.pages.length, small.pages[0].width, small.pages[0].height], [1, 5.75, 4.375]);
  const d = small.pages[0].blocks[1];
  assert.ok(d.x + d.width <= 5.75 && d.y + d.height <= 4.375 && texts(d.lines)[0] === "First2 Last2");
});

test("envelopes: blank lines and leading spaces move the addresses", () => {
  const lines = [L(""), L(""), L(`   ${F("First")} ${F("Last")}`, { fontSize: 12 }), L(F("Address"), { fontSize: 12 })];
  // seven blank 10pt lines put the return address 84pt down: more than the old 1.5in box, and it is not shrunk
  const returnLines = [...Array.from({ length: 7 }, () => L("", { fontSize: 10 })), L("  Corcoran", { fontSize: 10 }), L("1 Main St", { fontSize: 10 }), L("", { fontSize: 10 })];
  const { pages, stats } = layout(ENV10, people(1), envelopeSettings({ lines, returnLines }), measure);
  const [ret, del] = pages[0].blocks;
  assert.deepEqual(texts(del.lines), ["", "", "   First1 Last1", "1 Main St"]);
  assert.deepEqual(texts(ret.lines), ["", "", "", "", "", "", "", "  Corcoran", "1 Main St"]);
  assert.deepEqual([ret.lines[7].fontSize, ret.y, stats.shrunk, stats.overflow], [10, 0.35, 0, 0]);
  near(ret.y + ret.height, 4.125 - ENV10.delivery.bottom);
  // every output keeps them: empty lines take a line of room, leading spaces are kept as typed
  const html = pageHtml(pages[0]);
  assert.equal(count(html, />&nbsp;<\/div>/g), 9);
  assert.ok(html.includes(">   First1 Last1</div>") && html.includes(">  Corcoran</div>"));
  const xml = documentXml(pages, ENV10);
  assert.ok(xml.includes('<w:t xml:space="preserve">   First1 Last1</w:t>') && xml.includes('<w:t xml:space="preserve">  Corcoran</w:t>'));
  assert.equal(count(xml, /<w:p>/g), 1 + 9 + 4);
  assert.equal(count(xml, /<w:p><w:pPr><w:framePr [^>]*\/><w:spacing [^>]*\/><w:jc [^>]*\/><w:rPr>.*?<\/w:rPr><\/w:pPr><\/w:p>/g), 7 + 2); // the blank lines, inside their frames
  balanced(xml);
  // a label takes them too
  assert.deepEqual(texts(layout(LABELS, people(1), labelSettings({ lines: [L(""), L(`  ${F("First")}`)] }), measure).pages[0].blocks[0].lines), ["", "  First1"]);
});

test("envelopes: a stamp picture in the top right corner", async () => {
  // default size: as big as fits the stamp outline (0.87 x 0.98in); twice as tall as wide -> 0.49 x 0.98in
  const fit = stampRect(ENV10, STAMP);
  near(fit.width, 0.49); near(fit.height, 0.98); near(fit.x + fit.width, ENV10.stamp.x + ENV10.stamp.width); near(fit.y, ENV10.stamp.y);
  // a chosen width keeps the top right corner in place; it can never be taller than the envelope allows
  const wide = stampRect(ENV10, { ...STAMP, ratio: 0.5, width: 1.5 });
  near(wide.x, 9.5 - 0.3 - 1.5); near(wide.height, 0.75); near(wide.y, ENV10.stamp.y);
  near(stampRect(ENV10, { ...STAMP, width: 4 }).height, 4.125 - 2 * ENV10.stamp.y);

  const { pages } = layout(ENV10, people(2), envelopeSettings({ stamp: { ...STAMP, width: 1 } }), measure);
  assert.deepEqual(pages.map((p) => p.images.length), [1, 1]);
  const img = pages[1].images[0];
  near(img.x, 8.2); near(img.y, 0.28875); near(img.width, 1); near(img.height, 2);
  assert.equal(layout(ENV10, people(1), envelopeSettings(), measure).pages[0].images, undefined);

  // screen and print use the light URL; no guide is needed to flag overflow
  const html = pageHtml(pages[0], { flagOverflow: true });
  assert.ok(html.includes('<img class="mmp-image" alt="" src="blob:stamp" style="left:8.2in;top:0.2888in;width:1in;height:2in">'));
  assert.ok(html.indexOf("mmp-image") < html.indexOf("mmp-block"));
  assert.equal(count(printDocument(pages), /class="mmp-image"/g), 2);

  const xml = documentXml(pages, ENV10);
  assert.ok(xml.includes('xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"') && xml.includes("xmlns:wp="));
  assert.equal(count(xml, /<wp:anchor /g), 2);
  assert.equal(count(xml, /<a:blip r:embed="rId1"\/>/g), 2);
  assert.ok(xml.includes(`<wp:positionH relativeFrom="page"><wp:posOffset>${Math.round(8.2 * 914400)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>264033</wp:posOffset></wp:positionV><wp:extent cx="914400" cy="1828800"/>`));
  assert.deepEqual([...xml.matchAll(/<wp:docPr id="(\d+)"/g)].map((m) => m[1]), ["1", "2"]);
  // each picture is anchored to the empty paragraph that starts its envelope
  assert.equal(count(xml, /<\/w:pPr><w:r><w:drawing>/g), 2);
  assert.ok(xml.indexOf("<w:drawing>") < xml.indexOf("<w:framePr "));
  balanced(xml);
  const bare = documentXml(layout(ENV10, people(2), envelopeSettings({ returnLines: [], stamp: STAMP }), measure).pages, ENV10);
  assert.equal(count(bare, /<\/w:pPr><w:r><w:drawing>/g), 2);
  balanced(bare);

  const files = unzip(await renderDocx(pages, ENV10), { raw: true });
  assert.deepEqual(Object.keys(files), ["[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/_rels/document.xml.rels", "word/media/image1.png"]);
  assert.deepEqual(new Uint8Array(files["word/media/image1.png"]), dataUrlBytes(PNG));
  assert.equal(files["word/media/image1.png"].subarray(1, 4).toString("latin1"), "PNG");
  assert.ok(files["[Content_Types].xml"].toString().includes('<Default Extension="png" ContentType="image/png"/>'));
  assert.ok(files["word/_rels/document.xml.rels"].toString().includes('<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>'));
  // without a picture the document has no extra parts
  const plain = unzip(await renderDocx(layout(ENV10, people(1), envelopeSettings(), measure).pages, ENV10));
  assert.deepEqual(Object.keys(plain), ["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
  assert.ok(!plain["[Content_Types].xml"].includes("image/"));
});

test("envelopes: the addresses and the stamp can be moved, and stay on the envelope", () => {
  const r4 = (rect) => Object.fromEntries(Object.entries(rect).map(([k, v]) => [k, +v.toFixed(4)]));
  const usual = envelopePlaces(ENV10);
  assert.deepEqual({ ...usual, delivery: r4(usual.delivery), return: r4(usual.return) }, { delivery: { x: 4, y: 2, width: 5, height: 1.7125 }, return: { x: 0.4, y: 0.35, width: 3.35, height: 3.3625 }, stamp: null });
  // text from an input box counts; an empty box means the usual place
  assert.deepEqual(r4(envelopePlaces(ENV10, { x: "3.5", y: "", returnX: null }).delivery), { x: 3.5, y: 2, width: 5.5, height: 1.7125 });
  const moved = envelopePlaces(ENV10, { x: 1, y: 2.5, returnX: 6, returnY: 3, stamp: { ...STAMP, width: 1, right: 5, top: 1.5 } });
  assert.deepEqual(r4(moved.delivery), { x: 1, y: 2.5, width: 8, height: 1.2125 });
  assert.deepEqual(r4(moved.return), { x: 6, y: 3, width: 3, height: 0.7125 }); // no wider than what is left of the envelope
  assert.deepEqual(moved.stamp, { x: 4, y: 1.5, width: 1, height: 2 });
  // nothing can be dragged off the envelope: addresses keep 1/4in from the left and top and room for a short address
  const off = envelopePlaces(ENV10, { x: -3, y: 99, returnX: 99, returnY: -1, stamp: { ...STAMP, width: 1, right: 99, top: 99 } });
  assert.deepEqual([off.delivery.x, off.delivery.y, off.return.x, off.return.y], [0.25, 3.375, 8, 0.25]);
  assert.deepEqual(off.stamp, { x: 8.5, y: 2.125, width: 1, height: 2 });
  assert.deepEqual(envelopePlaces(ENV10, { stamp: { ...STAMP, width: 1, right: -5, top: -5 } }).stamp, { x: 0, y: 0, width: 1, height: 2 });
  // resizing a moved stamp keeps its top right corner where it was put
  near(stampRect(ENV10, { ...STAMP, ratio: 1, width: 0.5, right: 5, top: 1.5 }).x, 4.5);
  // a tiny custom envelope keeps its own (closer) margins
  const tiny = envelopeFormat({ width: 3, height: 2 });
  assert.deepEqual([envelopePlaces(tiny).return.x, envelopePlaces(tiny).return.y], [tiny.returnAddress.x, tiny.returnAddress.y]);
  assert.ok(tiny.returnAddress.x < 0.25);

  const settings = envelopeSettings({ x: 1, y: 2.5, returnX: 6, returnY: 3, stamp: { ...STAMP, width: 1, right: 5, top: 1.5 } });
  const { pages } = layout(ENV10, people(2), settings, measure);
  const [ret, del] = pages[1].blocks;
  assert.deepEqual([ret.role, ret.x, ret.y, ret.width, del.role, del.x, del.y, del.width], ["return", 6, 3, 3, "delivery", 1, 2.5, 8]);
  assert.deepEqual([pages[1].images[0].role, pages[1].images[0].x, pages[1].images[0].y], ["stamp", 4, 1.5]);

  // the part of each block its text covers: what the preview lets the user take hold of
  near(textExtent(ret, measure).width, 9 * 5 / 72); // "1 Main St" at 10pt
  assert.deepEqual([textExtent(ret, measure).x, textExtent(ret, measure).y], [6, 3]);
  near(textExtent(ret, measure).height, 24 / 72);
  const lines = [L(""), L("12345", { fontSize: 10, align: "right" }), L("1234567890", { fontSize: 10, align: "center" })];
  const ext = textExtent({ x: 1, y: 1, width: 2, height: 1, padX: 0, padY: 0, valign: "top", lines: fitBlock(lines, { width: 2, height: 1 }, measure).lines }, measure);
  near(ext.x, 1 + (2 - 50 / 72) / 2); near(ext.width, 2 - (2 - 50 / 72) / 2); near(ext.height, (13.2 + 12 + 12) / 72);
  const centred = layout(LABELS, people(1), labelSettings(), measure).pages[0].blocks[0];
  near(textExtent(centred, measure).y, 0.5 + (1 - 39.6 / 72) / 2);

  // the preview marks what can be dragged and lays a handle over it; print does not
  const handles = [{ role: "return", title: "Drag <me>", x: 5.95, y: 2.95, width: 0.725, height: 0.4333 }];
  const html = pageHtml(pages[1], { handles });
  assert.ok(html.includes('<div class="mmp-block" data-role="return" style="left:6in;top:3in;width:3in;height:0.7125in;'));
  assert.ok(html.includes('<img class="mmp-image" data-role="stamp" alt="" src="blob:stamp" style="left:4in;top:1.5in;width:1in;height:2in">'));
  assert.ok(html.endsWith('<div class="mmp-handle" data-role="return" title="Drag &lt;me&gt;" style="left:5.95in;top:2.95in;width:0.725in;height:0.4333in"></div></div>'));
  assert.ok(!printDocument(pages).includes("data-role") && !printDocument(pages).includes('class="mmp-handle"'));

  // Word: both addresses are frames at the places chosen, the stamp is anchored to the page
  const xml = documentXml(pages, ENV10);
  assert.equal(count(xml, /<w:framePr w:w="4320" w:hRule="auto" w:wrap="around" w:vAnchor="page" w:hAnchor="page" w:x="8640" w:y="4320"\/>/g), 2 * 2);
  assert.equal(count(xml, /<w:framePr w:w="11520" [^>]*w:x="1440" w:y="3600"\/>/g), 2 * 3);
  assert.ok(xml.includes(`<wp:posOffset>${4 * 914400}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${1.5 * 914400}</wp:posOffset>`));
  balanced(xml);
});

test("envelopes: either address alone still makes an envelope", () => {
  const blank = { First: "", Last: "", Address: "", Apt: "", City: "", State: "", Zip: "" };
  // nothing in the delivery box: every recipient gets an envelope with the return address alone
  const only = layout(ENV10, people(3), envelopeSettings({ lines: [L(""), L("  ")], stamp: STAMP }), measure);
  assert.deepEqual(only.pages.map((p) => p.blocks.map((b) => b.role)), [["return"], ["return"], ["return"]]);
  assert.deepEqual([only.stats.recipients, only.stats.skipped, only.stats.pages, only.pages[2].images.length], [3, 0, 3, 1]);
  assert.deepEqual(texts(only.pages[0].blocks[0].lines), ["Corcoran", "1 Main St"]);
  // ...and the other way round, as before
  assert.deepEqual(layout(ENV10, people(2), envelopeSettings({ returnLines: [L("")] }), measure).pages.map((p) => p.blocks.map((b) => b.role)), [["delivery"], ["delivery"]]);
  // a blank row is still skipped when the delivery box has fields; two empty boxes make nothing
  const mixed = layout(ENV10, [person(1), blank, person(2)], envelopeSettings(), measure);
  assert.deepEqual([mixed.pages.length, mixed.stats.recipients, mixed.stats.skipped], [2, 2, 1]);
  assert.deepEqual(layout(ENV10, people(2), envelopeSettings({ lines: [], returnLines: [], stamp: STAMP }), measure).pages, []);
  // a return address with fields follows each recipient
  const personal = layout(ENV10, people(2), envelopeSettings({ lines: [], returnLines: [L(`From ${F("First")}`)] }), measure);
  assert.deepEqual(personal.pages.map((p) => texts(p.blocks[0].lines)), [["From First1"], ["From First2"]]);

  // every output takes an envelope with one address
  const xml = documentXml(only.pages, ENV10);
  assert.equal(count(xml, /<w:framePr /g), 3 * 2);
  assert.equal(count(xml, /w:x="576" w:y="504"/g), 3 * 2);
  assert.equal(count(xml, /<w:pageBreakBefore\/>/g), 2);
  assert.ok(xml.includes('<w:pgMar w:top="240" w:right="360" w:bottom="360" w:left="360" w:header="0" w:footer="0" w:gutter="0"/>'));
  balanced(xml);
  assert.equal(count(printDocument(only.pages), /class="mmp-block"/g), 3);

  // before a list is chosen the preview shows the layout as typed: either box, both, or just the stamp
  const sample = envelopeSample(ENV10, envelopeSettings({ lines: [], returnX: 1, returnY: 1 }), measure);
  assert.deepEqual([sample.width, sample.height, sample.blocks.length, sample.blocks[0].role, sample.blocks[0].x, sample.images], [9.5, 4.125, 1, "return", 1, undefined]);
  const both = envelopeSample(ENV10, envelopeSettings(), measure);
  assert.deepEqual(both.blocks.map((b) => [b.role, texts(b.lines)[0]]), [["return", "Corcoran"], ["delivery", `${F("First")} ${F("Last")}`]]);
  const bare = envelopeSample(ENV10, envelopeSettings({ lines: [], returnLines: [], stamp: STAMP }), measure);
  assert.deepEqual([bare.blocks, bare.images.length], [[], 1]);
});

test("letters: one letter per recipient, wrapped to the margins, running on to more pages", () => {
  const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
  const lines = [...TEMPLATE, L(""), L(`Dear ${F("First")},`, { bold: true }), L(""), L(words), L(""), L("Sincerely,", { align: "right" })];
  const { pages, stats } = layout(LETTER, people(3), { lines, startAt: 2 }, measure);
  assert.deepEqual({ ...stats }, { recipients: 2, skipped: 0, shrunk: 0, overflow: 0, pages: 2, before: 1 });
  const [page] = pages;
  assert.deepEqual([page.width, page.height, page.record, page.blocks.length], [8.5, 11, 0, 1]);
  const body = page.blocks[0];
  assert.deepEqual([body.role, body.x, body.y, body.width, body.height, body.valign], ["body", 1, 1, 6.5, 9, "top"]);
  assert.deepEqual(texts(body.lines).slice(0, 6), ["First2 Last2", "2 Main St", "Brooklyn, NY 11201", "", "Dear First2,", ""]);
  // 6.5in at 11pt holds 85 of these characters; the paragraph wraps and every piece keeps one paragraph number
  const para = body.lines.filter((l) => l.p === 6);
  assert.ok(para.length > 1 && para.every((l) => l.text.length <= 85) && para.some((l) => l.text.length > 83));
  assert.equal(para.map((l) => l.text).join(" "), words);
  assert.deepEqual([body.lines.at(-1).text, body.lines.at(-1).align], ["Sincerely,", "right"]);
  assert.equal(pages[1].record, 1);

  // 9in of body holds 49 lines of 11pt text: 120 one-line paragraphs need three pages per letter
  const long = layout(letterFormat(PAPERS[0], MARGINS[0]), people(2), { lines: [L(F("First")), ...Array.from({ length: 119 }, (_, i) => L(`line ${i}`))] }, measure);
  assert.deepEqual(long.pages.map((p) => [p.record, p.blocks[0].lines.length]), [[0, 49], [0, 49], [0, 22], [1, 49], [1, 49], [1, 22]]);
  assert.equal(long.stats.recipients, 2);
  // narrow margins and other paper change the text area
  const a4 = letterFormat(PAPERS.find((p) => p.id === "a4"), MARGINS.find((m) => m.id === "narrow"));
  const b = layout(a4, people(1), { lines }, measure).pages[0].blocks[0];
  near(b.width, 210 / 25.4 - 1, 1e-4);
  assert.deepEqual(guides(a4)[0].faint, true);
});

test("html: per-line formatting, escaped text, exact positions, one page per sheet when printing", () => {
  const lines = [L(`${F("First")} ${F("Last")}`, { bold: true, underline: true, color: "#1f4e79", fontFamily: "Georgia", fontSize: 12 }), L(F("Address"), { italic: true, align: "center" })];
  const { pages } = layout(LABELS, [{ ...person(1), First: "<b>Tom</b> & \"Jo\"" }, ...people(30)], labelSettings({ lines }), measure);
  const html = pageHtml(pages[0]);
  assert.ok(html.includes("&lt;b&gt;Tom&lt;/b&gt; &amp; &quot;Jo&quot; Last1"));
  assert.ok(!html.includes("<b>Tom"));
  assert.ok(html.includes("left:0.188in;top:0.5in;width:2.63in;height:1in"));
  assert.ok(html.includes("font-family:&quot;Georgia&quot;, sans-serif;font-size:12pt;line-height:14.4pt;font-weight:700;font-style:normal;text-align:left;text-decoration:underline;color:#1f4e79"));
  assert.ok(html.includes(`font-family:${fontCss("Arial")};font-size:11pt;line-height:13.2pt;font-weight:400;font-style:italic;text-align:center"`));
  assert.ok(!html.includes("mmp-guide"));
  assert.equal(count(pageHtml(pages[0], { guides: guides(LABELS) }), /class="mmp-guide"/g), 30);
  const doc = printDocument(pages, "x");
  assert.ok(doc.includes("@page { size: 8.5in 11in; margin: 0; }"));
  assert.equal(count(doc, /class="mmp-page"/g), 2);
  assert.ok(printDocument(layout(ENV10, people(1), envelopeSettings(), measure).pages).includes("@page { size: 9.5in 4.125in; margin: 0; }"));
});

function unzip(bytes, { raw = false } = {}) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  const files = {};
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const method = view.getUint16(at + 10, true), crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true), nameLen = view.getUint16(at + 28, true), local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    assert.equal(view.getUint32(local, true), 0x04034b50);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const body = bytes.subarray(start, start + size);
    const data = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
    assert.equal(crc32(data), crc, `crc of ${name}`);
    files[name] = raw ? data : data.toString("utf8");
    at += 46 + nameLen;
  }
  return files;
}

const unzipped = async (pages, format, options) => unzip(await renderDocx(pages, format, options));
const balanced = (xml) => assert.equal(count(xml, /<w:p>|<w:p\/>/g), count(xml, /<\/w:p>|<w:p\/>/g));

test("zip: round trip", async () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const big = "mail merge ".repeat(500);
  assert.deepEqual(unzip(await zip([{ name: "a.txt", data: "h\u00e9llo" }, { name: "dir/b.xml", data: big }])), { "a.txt": "h\u00e9llo", "dir/b.xml": big });
});

test("docx: labels become Word's own label table", async () => {
  const lines = [L(`${F("First")} ${F("Last")}`, { bold: true, underline: true, color: "#1f4e79", fontFamily: "Georgia", fontSize: 12 }), L(F("Address"))];
  const { pages } = layout(LABELS, [{ ...person(1), Last: "O'Neil & <Sons>" }, ...people(30)], labelSettings({ lines }), measure);
  const files = unzip(await renderDocx(pages, LABELS));
  assert.deepEqual(Object.keys(files), ["[Content_Types].xml", "_rels/.rels", "word/document.xml"]);
  const xml = files["word/document.xml"];
  assert.equal(xml, documentXml(pages, LABELS));
  assert.equal(count(xml, /<w:tr>/g), 20);
  assert.equal(count(xml, /<w:tc>/g), 20 * 5);
  // the same column widths, row height and margins Word produces for 5160
  assert.ok(xml.includes('<w:gridCol w:w="3787"/><w:gridCol w:w="173"/><w:gridCol w:w="3787"/><w:gridCol w:w="173"/><w:gridCol w:w="3787"/>'));
  assert.ok(xml.includes('<w:trHeight w:val="1440" w:hRule="exact"/>'));
  assert.ok(xml.includes('<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="720" w:right="271" w:bottom="680" w:left="271"'));
  assert.ok(xml.includes('<w:vAlign w:val="center"/>'));
  assert.ok(xml.includes("First1 O'Neil &amp; &lt;Sons&gt;</w:t>"));
  assert.ok(xml.includes('<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="Georgia" w:cs="Georgia"/><w:b/><w:color w:val="1F4E79"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:u w:val="single"/>'));
  assert.ok(xml.includes('<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>'));
  balanced(xml);

  // top-aligned text is pushed off the label edge by the paragraph spacing
  const top = documentXml(layout(LABELS, people(1), labelSettings({ valign: "top" }), measure).pages, LABELS);
  assert.ok(top.includes('<w:vAlign w:val="top"/>') && top.includes('<w:spacing w:before="58" w:after="0" w:line="264" w:lineRule="exact"/>'));
});

test("docx: gaps between labels become spacer rows; staggered sheets become frames", () => {
  const gappy = labelFormat(customProduct({ name: "ID", top: 0.75, left: 0.5, pitchX: 3, pitchY: 2.5, width: 3, height: 2, cols: 1, rows: 4, pageWidth: 8.5, pageHeight: 11 }).product);
  const table = documentXml(layout(gappy, people(5), labelSettings(), measure).pages, gappy);
  assert.equal(count(table, /<w:tr>/g), 14); // two sheets of 4 labels + 3 spacers
  assert.equal(count(table, /<w:trHeight w:val="2880" w:hRule="exact"\/>/g), 8);
  assert.equal(count(table, /<w:trHeight w:val="720" w:hRule="exact"\/>/g), 6);
  assert.ok(table.includes('<w:gridCol w:w="4320"/></w:tblGrid>'));
  // 4 x 2in + 3 x 0.5in below a 0.75in margin: the bottom margin leaves room for exactly one sheet
  assert.ok(table.includes(`w:top="1080" w:right="720" w:bottom="${15840 - 1080 - 4 * 2880 - 3 * 720 - 40}" w:left="720"`));
  balanced(table);

  const round = labelFormat(productFromRow("V", ["Round", "", 1, 4, 6, 1.25, 1.25, 0, 0, 0, 0, 0, 0, [[0.3, 0.5], [1.7, 0.5], [1, 1.75]]]));
  const { pages } = layout(round, people(4), labelSettings({ lines: [L(F("First"), { fontSize: 8 })] }), measure);
  assert.deepEqual(pages.map((p) => p.blocks.length), [3, 1]);
  const frames = documentXml(pages, round);
  assert.ok(!frames.includes("<w:tbl>"));
  assert.equal(count(frames, /<w:framePr /g), 4);
  assert.equal(count(frames, /<w:pageBreakBefore\/>/g), 1);
  // third label: text box starts at x = 1 + padding, vertically centred in the 1.25in circle
  const b = pages[0].blocks[2];
  const y = Math.round((b.y + b.padY + (b.height - 2 * b.padY - 9.6 / 72) / 2) * 1440);
  assert.ok(frames.includes(`w:x="${Math.round((1 + b.padX) * 1440)}" w:y="${y}"`));
  assert.ok(frames.includes('<w:pgSz w:w="5760" w:h="8640"/>'));
  balanced(frames);
});

test("docx: envelopes are pages of the chosen size with the delivery address in a positioned frame", () => {
  const { pages } = layout(ENV10, people(3), envelopeSettings({ returnLines: tpl("Corcoran", { fontSize: 10 }), x: 4, y: 2 }), measure);
  const xml = documentXml(pages, ENV10);
  assert.ok(xml.includes('<w:pgSz w:w="13680" w:h="5940" w:orient="landscape" w:code="20"/>'));
  assert.equal(count(xml, /<w:pageBreakBefore\/>/g), 2);
  assert.equal(count(xml, /w:x="5760" w:y="2880"/g), 9); // 3 envelopes x 3 address lines
  assert.equal(count(xml, />Corcoran</g), 3);
  assert.equal(count(xml, /<w:framePr w:w="4824" [^>]*w:x="576" w:y="504"\/>/g), 3); // the return address: 3.35in wide at 0.4in, 0.35in
  balanced(xml);
  const custom = envelopeFormat({ width: 7, height: 5 });
  const other = documentXml(layout(custom, people(2), envelopeSettings({ returnLines: [] }), measure).pages, custom);
  assert.ok(other.includes('<w:pgSz w:w="10080" w:h="7200" w:orient="landscape"/>'));
  assert.equal(count(other, /<w:pageBreakBefore\/>/g), 1);
  balanced(other);
});

test("docx for Google Docs: envelopes without frames, placed by indents and the space above", async () => {
  // usual places: the return address (two 10pt lines) at 0.4in, 0.35in; the delivery address at 4in, 2in
  const { pages } = layout(ENV10, people(2), envelopeSettings({ stamp: { ...STAMP, width: 1 } }), measure);
  const xml = documentXml(pages, ENV10, { frames: false });
  assert.equal(count(xml, /<w:framePr /g), 0);
  assert.ok(xml.includes('<w:pgSz w:w="13680" w:h="5940" w:orient="landscape" w:code="20"/><w:pgMar w:top="504" w:right="0" w:bottom="0" w:left="0"'));
  // return address: 0.4in from the left, 3.35in wide; nothing above its first line (the top margin puts it there)
  assert.equal(count(xml, /<w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="exact"\/><w:ind w:left="576" w:right="8280"\/>/g), 2 * 2);
  // delivery address: 4in from the left; its first line is pushed down from 0.35in + 24pt to 2in
  const gap = Math.round((2 - 0.35 - 24 / 72) * 1440);
  assert.equal(count(xml, new RegExp(`<w:spacing w:before="${gap}" w:after="0" w:line="288" w:lineRule="exact"/><w:ind w:left="5760" w:right="720"/>`, "g")), 2);
  assert.equal(count(xml, /<w:spacing w:before="0" w:after="0" w:line="288" w:lineRule="exact"\/><w:ind w:left="5760" w:right="720"\/>/g), 2 * 2);
  // one paragraph per line and nothing else; the second envelope starts a new page; each carries its stamp
  assert.equal(count(xml, /<w:p>/g), 2 * 5);
  assert.equal(count(xml, /<w:pageBreakBefore\/>/g), 1);
  assert.ok(xml.indexOf("<w:pageBreakBefore/>") < xml.lastIndexOf(">Corcoran<") && xml.indexOf("<w:pageBreakBefore/>") > xml.indexOf("Brooklyn"));
  assert.equal(count(xml, />Corcoran<\/w:t><\/w:r><w:r><w:drawing>/g), 2);
  balanced(xml);
  assert.equal(flowOverlaps(pages), false);
  assert.equal((await unzipped(pages, ENV10, { frames: false }))["word/document.xml"], xml);

  // the delivery address dragged above the return address comes first; the top margin follows the upper one
  const swapped = layout(ENV10, people(1), envelopeSettings({ x: 1, y: 0.5, returnX: 5, returnY: 2 }), measure).pages;
  const flow = documentXml(swapped, ENV10, { frames: false });
  assert.ok(flow.includes('w:top="720"') && flow.indexOf("First1 Last1") < flow.indexOf("Corcoran"));
  assert.ok(flow.includes(`<w:spacing w:before="${Math.round((2 - 0.5 - 43.2 / 72) * 1440)}" w:after="0" w:line="240" w:lineRule="exact"/><w:ind w:left="7200" w:right="${Math.round((9.5 - 5 - 3.35) * 1440)}"/>`));
  assert.equal(flowOverlaps(swapped), false);
  // side by side cannot be kept: the lower one follows straight on, and the caller is told
  const beside = layout(ENV10, people(1), envelopeSettings({ x: 4, y: 2, returnX: 0.4, returnY: 2.1 }), measure).pages;
  assert.equal(flowOverlaps(beside), true);
  assert.ok(!documentXml(beside, ENV10, { frames: false }).match(/w:before="-/));
  // a return address alone
  const alone = documentXml(layout(ENV10, people(2), envelopeSettings({ lines: [] }), measure).pages, ENV10, { frames: false });
  assert.deepEqual([count(alone, /<w:p>/g), count(alone, /<w:pageBreakBefore\/>/g), count(alone, /<w:framePr /g)], [4, 1, 0]);

  // labels on a grid and letters have no frames to begin with; staggered label sheets cannot do without them
  const labels = layout(LABELS, people(3), labelSettings(), measure).pages;
  assert.equal(documentXml(labels, LABELS, { frames: false }), documentXml(labels, LABELS));
  const letters = layout(LETTER, people(2), { lines: TEMPLATE }, measure).pages;
  assert.equal(documentXml(letters, LETTER, { frames: false }), documentXml(letters, LETTER));
  const round = labelFormat(productFromRow("V", ["Round", "", 1, 4, 6, 1.25, 1.25, 0, 0, 0, 0, 0, 0, [[0.3, 0.5], [1.7, 0.5]]]));
  assert.deepEqual([framesNeeded(round), framesNeeded(LABELS), framesNeeded(ENV10), framesNeeded(LETTER)], [true, false, false, false]);
  assert.throws(() => documentXml(layout(round, people(2), labelSettings(), measure).pages, round, { frames: false }), /frames/);
});

test("docx: letters keep real paragraphs", () => {
  const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
  const lines = [L(`Dear ${F("First")},`, { bold: true }), L(""), L(words, { fontFamily: "Calibri" }), ...Array.from({ length: 60 }, (_, i) => L(`line ${i}`))];
  const { pages } = layout(LETTER, people(2), { lines }, measure);
  assert.equal(pages.length, 4);
  const xml = documentXml(pages, LETTER);
  assert.equal(count(xml, /<w:p>/g), 2 * 63); // one paragraph per template line, however it wrapped or paged
  assert.equal(count(xml, /<w:pageBreakBefore\/>/g), 1);
  assert.equal(count(xml, new RegExp(`>${words}<`, "g")), 2);
  assert.ok(xml.includes('<w:pgSz w:w="12240" w:h="15840" w:code="1"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"'));
  assert.ok(xml.indexOf("Dear First2,") > xml.indexOf("<w:pageBreakBefore/>"));
  balanced(xml);
});

test("pdf: page sizes, per-line fonts, embedded fonts and text positions", () => {
  const calls = [];
  class FakePdf {
    constructor(o) { calls.push(["new", o.format, o.orientation]); }
    addPage(f, o) { calls.push(["page", f, o]); }
    addFileToVFS(name, data) { calls.push(["vfs", name, data]); }
    addFont(file, name, style) { calls.push(["addFont", file, name, style]); }
    setFont(...a) { calls.push(["font", ...a]); }
    setFontSize(s) { calls.push(["size", s]); }
    setTextColor(c) { calls.push(["color", c]); }
    setDrawColor(c) { calls.push(["draw", c]); }
    setLineWidth(w) { calls.push(["width", +w.toFixed(3)]); }
    getTextWidth(t) { return t.length * 5; }
    line(x1, y1, x2, y2) { calls.push(["line", +x1.toFixed(2), +y1.toFixed(2), +x2.toFixed(2), +y2.toFixed(2)]); }
    text(t, x, y, o) { calls.push(["text", t, +x.toFixed(2), +y.toFixed(2), o.align]); }
    addImage(data, type, x, y, w, h, alias) { calls.push(["image", data.slice(0, 14), type, +x.toFixed(2), +y.toFixed(2), +w.toFixed(2), +h.toFixed(2), alias]); }
  }
  const lines = [L(`${F("First")} ${F("Last")}`, { align: "center" }), L(F("Address"), { fontFamily: "Calibri", bold: true, underline: true, color: "#1f4e79" }), L(`${F("City")}, ${F("State")}`, { fontFamily: "Times New Roman", italic: true })];
  const { pages } = layout(LABELS, [{ ...person(1), Last: "O\u2019Neil" }, ...people(30)], labelSettings({ lines }), measure);
  assert.deepEqual(fontsToEmbed(pages), [{ key: "Calibri|bold", fontFamily: "Calibri", bold: true, italic: false }]);
  assert.equal(fontKey({ fontFamily: "Calibri", bold: true, italic: true }), "Calibri|bolditalic");

  renderPdf(pages, FakePdf, [{ keys: ["Calibri|bold"], data: "QUJD" }]);
  assert.deepEqual(calls.slice(0, 3), [["new", [612, 792], "portrait"], ["vfs", "mm-font-0.ttf", "QUJD"], ["addFont", "mm-font-0.ttf", "mmfont0", "normal"]]);
  assert.equal(calls.filter((c) => c[0] === "page").length, 1);
  assert.deepEqual(calls.filter((c) => c[0] === "font").slice(0, 3), [["font", "helvetica", "normal"], ["font", "mmfont0", "normal"], ["font", "times", "italic"]]);
  // first label: centred at 0.188 + 2.63 / 2 in; three 13.2pt lines centred in the label between its 0.04in paddings
  const [t1, t2, t3] = calls.filter((c) => c[0] === "text");
  const top = 36 + 2.88 + (72 - 5.76 - 39.6) / 2;
  assert.deepEqual(t1, ["text", "First1 O'Neil", +((0.188 + 1.315) * 72).toFixed(2), +(top + 0.95 * 11).toFixed(2), "center"]);
  const left = +((0.188 + LABELS.padding.x) * 72).toFixed(2);
  assert.deepEqual(t2, ["text", "1 Main St", left, +(top + 13.2 + 0.95 * 11).toFixed(2), "left"]);
  assert.equal(+(t3[3] - t2[3]).toFixed(2), 13.2);
  // the underline runs under the text in the text colour
  const at = calls.findIndex((c) => c === t2);
  assert.deepEqual(calls.slice(at + 1, at + 4), [["draw", "#1f4e79"], ["width", 0.605], ["line", left, +(t2[3] + 1.21).toFixed(2), left + 45, +(t2[3] + 1.21).toFixed(2)]]);
  assert.deepEqual(calls[at - 1], ["color", "#1f4e79"]);

  assert.equal(unsupportedInPdf(pages), 0);
  const cjk = { blocks: [{ lines: [L("\u674e\u96f7"), L("\u674e\u96f7", { fontFamily: "SimSun" })] }] };
  assert.equal(unsupportedInPdf([cjk]), 1); // an embedded font carries its own glyphs

  calls.length = 0;
  renderPdf(layout(ENV10, people(1), envelopeSettings(), measure).pages, FakePdf);
  assert.deepEqual(calls[0], ["new", [684, 297], "landscape"]);
  assert.equal(calls.filter((c) => c[0] === "image").length, 0);

  // the stamp picture is drawn on every envelope, before the text, and shares one alias so it is stored once;
  // spaces at the start of a line and blank lines above it are drawn as typed
  calls.length = 0;
  const indented = [L(""), L(`  ${F("First")}`, { fontSize: 12 })];
  renderPdf(layout(ENV10, people(2), envelopeSettings({ lines: indented, returnLines: [], stamp: { ...STAMP, width: 1 } }), measure).pages, FakePdf);
  const image = ["image", "data:image/png", "PNG", 590.4, 20.79, 72, 144, "mm-image-0"];
  assert.deepEqual(calls.filter((c) => c[0] === "image"), [image, image]);
  assert.ok(calls.findIndex((c) => c[0] === "image") < calls.findIndex((c) => c[0] === "text"));
  assert.deepEqual(calls.filter((c) => c[0] === "text")[0], ["text", "  First1", 288, +(144 + 13.2 + 0.95 * 12).toFixed(2), "left"]);
});

// A tiny stand-in for a font file: a 'glyf' and a 'name' table, enough to exercise the container code.
function fakeFont(postscript, base = 0) {
  const str = Buffer.from(postscript, "utf16le").swap16();
  const name = Buffer.alloc(18 + str.length);
  [0, 1, 18, 3, 1, 0x409, 6, str.length, 0].forEach((v, i) => name.writeUInt16BE(v, i * 2));
  str.copy(name, 18);
  const tables = [["glyf", Buffer.from(`${postscript}!`)], ["name", name]];
  const header = 12 + tables.length * 16;
  const pad = (n) => (n + 3) & ~3;
  const out = Buffer.alloc(tables.reduce((n, [, t]) => n + pad(t.length), header));
  out.writeUInt32BE(0x00010000, 0);
  out.writeUInt16BE(tables.length, 4);
  let at = header;
  tables.forEach(([tag, data], i) => {
    out.write(tag, 12 + i * 16, "latin1");
    out.writeUInt32BE(base + at, 12 + i * 16 + 8);
    out.writeUInt32BE(data.length, 12 + i * 16 + 12);
    data.copy(out, at);
    at += pad(data.length);
  });
  return out;
}

test("sfnt: font flavours and pulling one face out of a collection", () => {
  const names = ["Fake-Regular", "Fake-Bold", "Fake-Italic"];
  const headerSize = 12 + names.length * 4;
  const header = Buffer.alloc(headerSize);
  header.write("ttcf", 0, "latin1");
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt32BE(names.length, 8);
  const fonts = [];
  let at = headerSize;
  names.forEach((n, i) => { header.writeUInt32BE(at, 12 + i * 4); fonts.push(fakeFont(n, at)); at += fonts[i].length; });
  const collection = new Uint8Array(Buffer.concat([header, ...fonts]));

  assert.equal(fontKind(collection), "collection");
  assert.equal(fontKind(new Uint8Array(fakeFont("X"))), "truetype");
  assert.equal(fontKind(new Uint8Array(Buffer.from("OTTO00000000"))), "cff");
  assert.equal(fontKind(new Uint8Array(4)), "unknown");
  for (const n of names) assert.deepEqual(Buffer.from(extractFace(collection, { postscriptName: n.toLowerCase() })), fakeFont(n));
  assert.deepEqual(Buffer.from(extractFace(collection, { postscriptName: "nope" })), fakeFont(names[0]));
  assert.deepEqual(Buffer.from(embeddableFont(collection, { postscriptName: "Fake-Bold" })), fakeFont("Fake-Bold"));
  assert.equal(embeddableFont(new Uint8Array(Buffer.from("OTTO00000000"))), null);
});