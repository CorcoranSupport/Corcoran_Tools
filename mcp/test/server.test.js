// The server as an assistant's app uses it: started as a program and spoken to over MCP, against the
// addons installed in ../addons. Run with: node --test
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { images } from "../lib/images.mjs";
import { resolvePath, saveOutput } from "../lib/files.mjs";
import { problemsWith } from "../lib/schema.mjs";

const XLSX = createRequire(import.meta.url)("xlsx");
const server = fileURLToPath(new URL("../server.mjs", import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tools-dashboard-mcp-"));
const at = (...parts) => path.join(dir, ...parts);
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "TOOLS_DASHBOARD_OUTPUT"));

async function connect(extraEnv = {}) {
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server], env: { ...env, ...extraEnv }, stderr: "ignore" }));
  return client;
}
let client;
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  return { text: r.content.map((c) => c.text).join("\n"), error: !!r.isError };
};
const ok = async (name, args) => { const r = await call(name, args); assert.equal(r.error, false, r.text); return r.text; };
const fails = async (name, args) => { const r = await call(name, args); assert.equal(r.error, true, r.text); return r.text; };
const savedPath = (text) => text.match(/^Saved (?:\d+ photos? in )?(.+)$/m)[1];

function book(file, rows, sheet = "Sheet1") {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheet);
  XLSX.writeFile(wb, file);
}
const CONTACTS = [
  ["First Name", "Last Name", "Address", "City", "State", "Zip"],
  ["Ann", "Lee", "12 Park Ave", "Haddon Township", "NJ", 8108], // a ZIP code the way Excel holds it
  ["Bob", "Ray", "1 Beacon St", "Boston", "MA", 2108],
  ["", "", "", "", "", ""],
  ["Cy", "Dow", "45 Martense St", "Brooklyn", "NY", 11226],
];

before(async () => {
  book(at("contacts.xlsx"), CONTACTS);
  client = await connect();
});
after(async () => {
  await client?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("lists the dashboard's tools, each described and with a schema", async () => {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name);
  assert.deepEqual(names.slice().sort(), ["dashboard_tools", "mail_merge_create", "mail_merge_find_labels", "mail_merge_read_list", "photo_resize", "propertyshark_cleanup", "vcard_to_csv"]);
  assert.equal(names[0], "dashboard_tools");
  for (const t of tools) {
    assert.ok(t.description.length > 40, t.name);
    assert.equal(t.inputSchema.type, "object", t.name);
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
  }
  assert.equal(tools.find((t) => t.name === "mail_merge_read_list").annotations.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === "mail_merge_create").annotations.readOnlyHint, false);
  assert.match(client.getInstructions(), /full paths/);

  const about = await ok("dashboard_tools");
  assert.match(about, /Mail Merge \(v[\d.]+\)/);
  assert.match(about, /Tools: mail_merge_read_list, mail_merge_find_labels, mail_merge_create\./);
  assert.match(about, /Home Platform CSV Tool[\s\S]*?only works in the dashboard itself/);
});

test("mail merge: reads a list, ZIP codes with their zeros", async () => {
  const text = await ok("mail_merge_read_list", { file: at("contacts.xlsx") });
  assert.match(text, /contacts\.xlsx: 3 rows, 6 columns\./);
  assert.match(text, /Columns: First Name \| Last Name \| Address \| City \| State \| Zip/);
  assert.match(text, /"Zip":"08108"/);
  assert.match(text, /«First Name» «Last Name»\n\s+«Address»\n\s+«City», «State» «Zip»/);
  assert.match(await fails("mail_merge_read_list", { file: at("contacts.xlsx"), sheet: "Nope" }), /no sheet called "Nope"\. Its sheets are: Sheet1\./);
});

test("mail merge: labels as a PDF beside the list, never over an existing file", async () => {
  const text = await ok("mail_merge_create", { kind: "labels", file: at("contacts.xlsx") });
  assert.equal(savedPath(text), at("contacts-labels.pdf"));
  assert.match(text, /3 recipients from contacts\.xlsx on 1 sheet: Avery US Letter \/ 5160 Address Labels, 30 per sheet\./);
  assert.match(text, /No layout was given/);
  const pdf = fs.readFileSync(at("contacts-labels.pdf")).toString("latin1");
  assert.ok(pdf.startsWith("%PDF-"));
  for (const want of ["Ann Lee", "12 Park Ave", "Haddon Township, NJ 08108", "Boston, MA 02108", "Brooklyn, NY 11226"]) assert.ok(pdf.includes(`(${want})`), want);
  assert.match(pdf, /\/MediaBox \[0 0 612\.? 792\.?\]/);

  assert.equal(savedPath(await ok("mail_merge_create", { kind: "labels", file: at("contacts.xlsx") })), at("contacts-labels (2).pdf"));
  assert.equal(savedPath(await ok("mail_merge_create", { kind: "labels", file: at("contacts.xlsx"), overwrite: true })), at("contacts-labels.pdf"));

  // another product, a layout of its own with formatting, starting at the second row
  const other = await ok("mail_merge_create", {
    kind: "labels", file: at("contacts.xlsx"), label_product: "5163", start_at: 2, font: "Times New Roman", output: at("out", "shipping.pdf"),
    layout: [{ text: "{{First Name}} <<Last Name>>", bold: true, size: 14 }, { text: "«Address»" }, { text: "{{City}}, {{State}} {{Zip}}" }],
  });
  assert.equal(savedPath(other), at("out", "shipping.pdf"));
  assert.match(other, /2 recipients from contacts\.xlsx on 1 sheet: Avery US Letter \/ 5163 Shipping Labels, 10 per sheet\./);
  assert.match(other, /Started at row 2: the 1 row before it was left out\./);
  const shipping = fs.readFileSync(at("out", "shipping.pdf")).toString("latin1");
  assert.ok(shipping.includes("(Bob Ray)") && !shipping.includes("(Ann Lee)"));
  assert.match(shipping, /Times-Bold/);
});

test("mail merge: envelopes and letters, as Word documents, from rows given directly", async () => {
  const records = [{ Name: "Ann Lee", Street: "12 Park Ave", City: "Haddon Township", State: "NJ", Zip: 8108 }, { Name: "Bob Ray", Street: "1 Beacon St", City: "Boston", State: "MA", Zip: "2108" }];
  const args = { kind: "envelopes", records, return_address: [{ text: "The Corcoran Group", bold: true }, { text: "590 Madison Avenue" }, { text: "New York, NY 10022" }], output: dir };
  const word = await ok("mail_merge_create", { ...args, format: "docx" });
  assert.equal(savedPath(word), at("mail-merge-envelopes.docx"));
  assert.match(word, /2 recipients from the rows given on 2 envelopes: Size 10 envelopes/);
  assert.match(word, /For Google Docs use format "google-docs"/);
  const docs = await ok("mail_merge_create", { ...args, format: "google-docs" });
  assert.equal(savedPath(docs), at("mail-merge-envelopes-google-docs.docx"));
  const xml = (file) => { const zip = XLSX.CFB.read(fs.readFileSync(file), { type: "buffer" }); return Buffer.from(zip.FileIndex[zip.FullPaths.findIndex((p) => p.endsWith("word/document.xml"))].content).toString("utf8"); };
  const framed = xml(at("mail-merge-envelopes.docx")), flowing = xml(at("mail-merge-envelopes-google-docs.docx"));
  assert.equal((framed.match(/<w:framePr/g) || []).length, 12); // two addresses of three lines on two envelopes
  assert.equal((flowing.match(/<w:framePr/g) || []).length, 0);
  // the sizes the dashboard page starts with: delivery address 12 point, return address 10
  assert.deepEqual(["20", "22", "24"].map((half) => framed.includes(`<w:sz w:val="${half}"/>`)), [true, false, true]);
  for (const doc of [framed, flowing]) { assert.match(doc, /Haddon Township, NJ 08108/); assert.match(doc, /Boston, MA 02108/); assert.match(doc, /w:w="13680" w:h="5940"/); }

  const letter = await ok("mail_merge_create", {
    kind: "letters", records, format: "docx", output: at("letters.docx"),
    layout: [{ text: "{{Name}}" }, { text: "{{Street}}" }, { text: "{{City}}, {{State}} {{Zip}}" }, { text: "" }, { text: "Dear {{Name}}," }, { text: "" }, { text: "Thank you for coming to the open house." }],
  });
  assert.match(letter, /2 recipients from the rows given on 2 pages: Letter paper/);
  assert.match(xml(at("letters.docx")), /Dear Ann Lee,/);
});

test("mail merge: a stamp picture on envelopes", async () => {
  const stamp = await images.open(await solid(900, 1200, 0xb91c1cff, "image/png"));
  fs.writeFileSync(at("stamp.png"), await stamp.png());
  const text = await ok("mail_merge_create", { kind: "envelopes", file: at("contacts.xlsx"), stamp_image: at("stamp.png"), stamp_width: 0.8, output: at("stamped.pdf") });
  assert.match(text, /3 recipients/);
  const pdf = fs.readFileSync(at("stamped.pdf")).toString("latin1");
  assert.equal((pdf.match(/\/Subtype \/Image/g) || []).length, 1); // one picture, used on every envelope
  assert.match(pdf, /\/MediaBox \[0 0 684\.? 297\.?\]/);
  assert.match(await fails("mail_merge_create", { kind: "envelopes", file: at("contacts.xlsx"), stamp_image: at("contacts.xlsx") }), /could not be used as the stamp picture/);
});

test("mail merge: label products", async () => {
  assert.match(await ok("mail_merge_find_labels"), /\d+ label vendors[\s\S]*Avery US Letter \(\d+\)/);
  assert.match(await ok("mail_merge_find_labels", { search: "5160", vendor: "Avery US Letter" }), /Avery US Letter \| 5160 Address Labels \| Address Labels \| 2\.63" wide x 1" high \| 30 per sheet \(3 across, 10 down\)/);
  assert.match(await ok("mail_merge_find_labels", { search: "zzzz" }), /No label product matches/);
  assert.match(await fails("mail_merge_create", { kind: "labels", file: at("contacts.xlsx"), label_product: "address labels" }), /fits \d+ label products/);
  assert.match(await fails("mail_merge_create", { kind: "labels", file: at("contacts.xlsx"), label_product: "no such thing" }), /No label product matches "no such thing"/);
  const custom = await ok("mail_merge_create", { kind: "labels", file: at("contacts.xlsx"), output: at("custom.pdf"),
    custom_label: { name: "Name badges", top: 1, left: 0.25, pitchY: 3, pitchX: 4, height: 3, width: 4, cols: 2, rows: 3, pageWidth: 8.5, pageHeight: 11 } });
  assert.match(custom, /Other\/Custom \/ Name badges, 6 per sheet/);
});

test("what went wrong is said in a way that can be acted on", async () => {
  assert.match(await fails("mail_merge_create", { kind: "labels", file: at("contacts.xlsx"), layout: [{ text: "{{Name}}" }, { text: "{{City}}" }] }),
    /uses a field that is not a column of the list: Name\. The columns are: First Name, Last Name, Address, City, State, Zip\./);
  assert.match(await fails("mail_merge_create", { kind: "letters", file: at("contacts.xlsx") }), /A letter needs its text/);
  assert.match(await fails("mail_merge_create", { kind: "labels" }), /Give the list to merge/);
  assert.match(await fails("mail_merge_create", { kind: "labels", file: "contacts.xlsx" }), /"contacts\.xlsx" is not a full path/);
  assert.match(await fails("mail_merge_create", { kind: "labels", file: at("missing.xlsx") }), /There is no list at .*missing\.xlsx/);
  assert.match(await fails("mail_merge_create", { kind: "labels", file: at("contacts.xlsx"), output: at("labels.docx") }), /must be a folder or a file ending in \.pdf/);
  assert.match(await fails("mail_merge_create", { kind: "labels", file: at("contacts.xlsx"), start_at: 9 }), /start_at is 9, but the list has only 3 rows/);
  // arguments that do not fit the schema: nothing runs, and every problem is listed
  const text = await fails("mail_merge_create", { kind: "postcards", file: 5, font: "Comic Sans MS", colour: "red", layout: [{ text: "x", size: 200 }] });
  assert.match(text, /mail_merge_create was not run/);
  assert.match(text, /kind must be one of: labels, envelopes, letters \(got "postcards"\)/);
  assert.match(text, /file must be a string \(got 5\)/);
  assert.match(text, /font must be one of: Arial, Times New Roman, Courier New/);
  assert.match(text, /colour is not an option here/);
  assert.match(text, /layout\[0\]\.size must be 72 or less \(got 200\)/);
  assert.match(await fails("propertyshark_cleanup", {}), /file is required/);
  assert.match(await fails("no_such_tool", {}), /There is no tool called "no_such_tool"/);
});

test("PropertyShark Cleanup: an export becomes a mailing list, ZIP codes as text", async () => {
  book(at("export.xlsx"), [
    ["Address", "City", "State", "Zipcode", "Block & Lot", "Owner Occupied", "Owner Name for Mailing", "Owner's Mailing Address", "Owner's City", "Owner's State", "Owner's Zip"],
    ["12 Park Ave", "Haddon Township", "NJ", 8108, "1-2", "Yes", "LEE, ANN", "12 Park Ave", "Haddon Township", "NJ", 8108],
    ["9 Elm St", "Hoboken", "NJ", 7030, "3-4", "No", "Keller, Urs", "Bahnhofstrasse 1", "Zurich", "ZH", 8001],
  ], "Export");
  const text = await ok("propertyshark_cleanup", { file: at("export.xlsx") });
  assert.equal(savedPath(text), at("export-cleaned.xlsx"));
  assert.match(text, /2 rows in, 2 rows and 10 columns out, from export\.xlsx\./);
  assert.match(text, /zip: 3 ZIP codes fixed/);
  const sheet = XLSX.readFile(at("export-cleaned.xlsx")).Sheets.Cleaned;
  assert.deepEqual(XLSX.utils.sheet_to_json(sheet, { header: 1 })[0], ["Address", "City", "State", "Zipcode", "Owner Occupied", "Owner Name for Mailing", "Owner's Mailing Address", "Owner's City", "Owner's State", "Owner's Zip"]);
  assert.deepEqual([sheet.D2.t, sheet.D2.v, sheet.J2.v, sheet.D3.v, sheet.J3.v, sheet.F2.v], ["s", "08108", "08108", "07030", "8001", "Ann Lee"]);
  assert.equal(fs.readFileSync(at("export.xlsx")).length > 0, true);

  const csv = await ok("propertyshark_cleanup", { file: at("export.xlsx"), format: "csv", skip_steps: ["keep-columns", "zip"] });
  assert.equal(savedPath(csv), at("export-cleaned.csv"));
  assert.match(csv, /Steps left out: keep-columns, zip\./);
  const lines = fs.readFileSync(at("export-cleaned.csv"), "utf8").split("\r\n");
  assert.equal(lines[0].charCodeAt(0), 0xfeff);
  assert.equal(lines[1], "12 Park Ave,Haddon Township,NJ,8108,1-2,Yes,Ann Lee,12 Park Ave,Haddon Township,NJ,8108");
  // and on into a mail merge
  assert.match(await ok("mail_merge_create", { kind: "envelopes", file: at("export-cleaned.xlsx") }), /2 recipients from export-cleaned\.xlsx on 2 envelopes[\s\S]*«Owner Name for Mailing»/);
});

test("vCard to CSV", async () => {
  fs.writeFileSync(at("phone.vcf"), ["BEGIN:VCARD", "VERSION:3.0", "N:Lee;Ann;;;", "FN:Ann Lee", "TEL;TYPE=CELL:555-0101", "EMAIL:ann@example.com", "ADR;TYPE=HOME:;;12 Park Ave;Haddon Township;NJ;08108;USA", "END:VCARD",
    "BEGIN:VCARD", "VERSION:3.0", "N:Ray;Bob;;;", "FN:Bob Ray", "ORG:Ray & Co", "END:VCARD"].join("\r\n"));
  fs.writeFileSync(at("more.vcf"), "BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Cy Dow\r\nEND:VCARD\r\n");
  const text = await ok("vcard_to_csv", { files: [at("phone.vcf"), at("more.vcf")] });
  assert.equal(savedPath(text), at("phone_converted.csv"));
  assert.match(text, /3 contacts and \d+ columns from 2 files\./);
  const csv = fs.readFileSync(at("phone_converted.csv"), "utf8");
  for (const want of ["Ann", "Lee", "555-0101", "ann@example.com", "Haddon Township", "08108", "Ray & Co", "Cy Dow"]) assert.ok(csv.includes(want), want);
  assert.equal(csv.split("\r\n").length, 4);
  fs.writeFileSync(at("empty.vcf"), "nothing here");
  assert.match(await fails("vcard_to_csv", { files: [at("empty.vcf")] }), /No contacts were found in empty\.vcf/);
});

// A picture of one colour, as a file's bytes.
async function solid(width, height, color, mime) {
  const [{ createJimp }, { defaultFormats, defaultPlugins }, { default: webp }] = await Promise.all([import("@jimp/core"), import("jimp"), import("@jimp/wasm-webp")]);
  return new (createJimp({ formats: [...defaultFormats, webp], plugins: defaultPlugins }))({ width, height, color }).getBuffer(mime);
}

test("Photo Resizer: small photos enlarged, WebP to JPEG, good photos copied as they are", async () => {
  fs.mkdirSync(at("photos"));
  const small = await solid(800, 600, 0x3366ccff, "image/jpeg"), fine = await solid(2000, 1600, 0x22aa55ff, "image/png"), web = await solid(1000, 3000, 0xcc8800ff, "image/webp");
  fs.writeFileSync(at("photos", "small.jpg"), small);
  fs.writeFileSync(at("photos", "fine.png"), fine);
  fs.writeFileSync(at("photos", "tall.webp"), web);
  fs.writeFileSync(at("photos", "notes.txt"), "not a photo");
  fs.writeFileSync(at("photos", "broken.jpg"), "not really a jpeg");

  const text = await ok("photo_resize", { files: [at("photos")] });
  const folder = at("photos", "Photos_Resized");
  assert.equal(savedPath(text), folder);
  assert.match(text, /Saved 3 photos in/);
  assert.match(text, /small\.jpg: enlarged from 800 x 600 to 2000 x 1500/);
  assert.match(text, /fine\.png: 2000 x 1600, .*already fine, copied as it is/);
  assert.match(text, /tall\.jpg: enlarged from 1000 x 3000 to 1500 x 4500, WebP saved as JPEG/);
  assert.match(text, /1 could not be processed and was left out:\n\s+broken\.jpg: not a JPEG, PNG, WebP or HEIC picture/);
  assert.deepEqual(fs.readdirSync(folder).sort(), ["fine.png", "small.jpg", "tall.jpg"]);
  const sizes = {};
  for (const name of ["small.jpg", "tall.jpg"]) { const p = await images.open(fs.readFileSync(path.join(folder, name))); sizes[name] = [images.kind(fs.readFileSync(path.join(folder, name))), p.width, p.height]; }
  assert.deepEqual(sizes, { "small.jpg": ["jpeg", 2000, 1500], "tall.jpg": ["jpeg", 1500, 4500] });
  assert.ok(fs.readFileSync(path.join(folder, "fine.png")).equals(fine));
  assert.ok(fs.readFileSync(at("photos", "small.jpg")).equals(small)); // the original is untouched

  const one = await ok("photo_resize", { files: [at("photos", "small.jpg")], folder_name: "For Listing!", output_folder: at("listing") });
  assert.equal(savedPath(one), at("listing"));
  assert.deepEqual(fs.readdirSync(at("listing")), ["small.jpg"]);
  assert.match(await fails("photo_resize", { files: [at("photos", "notes.txt")] }), /None of the 1 file could be processed/);
});

test("results go to the folder set for the server when there is one", async () => {
  fs.mkdirSync(at("results"));
  const other = await connect({ TOOLS_DASHBOARD_OUTPUT: at("results") });
  try {
    const r = await other.callTool({ name: "mail_merge_create", arguments: { kind: "labels", file: at("contacts.xlsx") } });
    assert.equal(savedPath(r.content[0].text), at("results", "contacts-labels.pdf"));
  } finally { await other.close(); }
});

test("paths, saving and argument checks", () => {
  if (process.platform === "win32") assert.equal(resolvePath("/mnt/c/Users/x/list.xlsx"), "C:\\Users\\x\\list.xlsx");
  else assert.equal(resolvePath('"C:\\Users\\x\\My Lists\\list.xlsx"'), "/mnt/c/Users/x/My Lists/list.xlsx");
  assert.throws(() => resolvePath("list.xlsx"), /not a full path/);
  assert.throws(() => resolvePath(""), /No file path was given/);
  const first = saveOutput({ name: "a.txt", data: "one", output: dir }), second = saveOutput({ name: "a.txt", data: "two", near: first }), third = saveOutput({ name: "a.txt", data: new Uint8Array([51]), output: first, overwrite: true });
  assert.deepEqual([first, second, third].map((p) => path.basename(p)), ["a.txt", "a (2).txt", "a.txt"]);
  assert.deepEqual([fs.readFileSync(first, "utf8"), fs.readFileSync(second, "utf8")], ["3", "two"]);

  const schema = { type: "object", required: ["a"], additionalProperties: false, properties: { a: { type: "string" }, n: { type: "integer", minimum: 1 }, list: { type: "array", minItems: 1, items: { type: "object", required: ["t"], properties: { t: { type: "string" } }, additionalProperties: false } } } };
  assert.deepEqual(problemsWith(schema, { a: "x", n: 2, list: [{ t: "y" }] }), []);
  assert.deepEqual(problemsWith(schema, undefined), ["a is required"]);
  assert.deepEqual(problemsWith(schema, { a: 1, n: 1.5, list: [], b: 2 }), ['a must be a string (got 1)', "n must be an integer (got 1.5)", "list needs at least 1 item", "b is not an option here (the options are: a, n, list)"]);
  assert.deepEqual(problemsWith(schema, { a: "x", n: 0, list: [{}, { t: 1, u: 2 }] }), ["n must be 1 or more (got 0)", "list[0].t is required", 'list[1].t must be a string (got 1)', "list[1].u is not an option here (the options are: t)"]);
});