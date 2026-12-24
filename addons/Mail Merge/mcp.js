// Mail Merge for AI assistants. The dashboard's MCP server (Tools Dashboard/mcp) loads this file, named
// by "mcp" in addon.json, and hands over what the browser page gets from the dashboard: ctx.libs.XLSX and
// ctx.libs.jsPDF, plus ctx.files to read the list and save the result. The merge itself is core/, the
// same code the page runs.
import fs from "node:fs";
import { suggestGreeting, suggestTemplate, tableFromRows } from "./core/data.js";
import { BASE_FONTS, ENVELOPES, ENVELOPE_LIMITS, LINE_STYLE, MARGINS, PAPERS, START_SIZE, envelopeFormat, letterFormat } from "./core/formats.js";
import { AVERY_5160, CUSTOM_FIELDS, customProduct, describeProduct, labelFormat, labelsPerSheet, productFromRow } from "./core/labels.js";
import { LINE_HEIGHT, layout } from "./core/layout.js";
import { flowOverlaps, framesNeeded, renderDocx } from "./core/render-docx.js";
import { renderPdf, toPdfText, unsupportedInPdf } from "./core/render-pdf.js";
import { fieldToken, unknownFields } from "./core/template.js";

const plural = (n, word) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const FONTS = Object.keys(BASE_FONTS);
const LIST_TYPES = [".xlsx", ".xls", ".xlsm", ".xlsb", ".ods", ".csv", ".txt"];

// ---- text widths without a browser --------------------------------------------------------------
// The page measures text with the browser's fonts. Here the widths come from the PDF's own fonts, which
// Arial, Times New Roman and Courier New were drawn to match, so lines wrap and shrink the same way.
// Where the baseline sits in a line, from each font's ascent and descent (as the page works it out).
const ASCENT = { Arial: [0.9053, 0.2119], "Times New Roman": [0.8911, 0.2163], "Courier New": [0.8325, 0.3003] };
function pdfMeasure(jsPDF) {
  const doc = new jsPDF({ unit: "pt" });
  const face = (s) => doc.setFont((BASE_FONTS[s.fontFamily] || BASE_FONTS.Arial).pdf, s.bold ? (s.italic ? "bolditalic" : "bold") : s.italic ? "italic" : "normal");
  const measure = (text, s) => face(s).getStringUnitWidth(toPdfText(text)) * s.fontSize;
  measure.baseline = (s) => { const [up, down] = ASCENT[s.fontFamily] || ASCENT.Arial; return (LINE_HEIGHT - (up + down)) / 2 + up; };
  return measure;
}

// ---- the recipient list -------------------------------------------------------------------------
// Read exactly as the page reads it: text files as typed, spreadsheets with each cell as Excel shows it.
function readWorkbook(file, XLSX, ToolError) {
  if (!LIST_TYPES.includes(file.ext)) throw new ToolError(`${file.name} is not a list this tool reads. Give an Excel file (.xlsx, .xls) or a .csv file.`);
  try {
    if (!/\.(csv|txt)$/.test(file.ext)) return XLSX.read(file.bytes, { type: "buffer" });
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes); } catch { text = new TextDecoder("windows-1252").decode(file.bytes); }
    return XLSX.read(text, { type: "string", raw: true });
  } catch (e) {
    throw new ToolError(`${file.name} could not be read as a spreadsheet (${e.message}).`);
  }
}

function readList(args, ctx) {
  const { XLSX } = ctx.libs;
  const file = ctx.files.read(args.file, "list");
  const book = readWorkbook(file, XLSX, ctx.ToolError);
  const sheets = book.SheetNames;
  const sheet = args.sheet ? sheets.find((n) => n.trim().toLowerCase() === String(args.sheet).trim().toLowerCase()) : sheets[0];
  if (!sheet) throw new ctx.ToolError(`${file.name} has no sheet called "${args.sheet}". Its sheets are: ${sheets.join(", ")}.`);
  const table = tableFromRows(XLSX.utils.sheet_to_json(book.Sheets[sheet], { header: 1, defval: "", raw: false, blankrows: false }));
  return { ...table, file, sheet, sheets };
}

// The list for a merge: a file, or rows handed over directly.
function recipients(args, ctx) {
  if (args.file && args.records) throw new ctx.ToolError("Give either file or records, not both.");
  if (args.file) {
    const list = readList(args, ctx);
    return { ...list, base: list.file.base, near: list.file.path, from: `${list.file.name}${list.sheets.length > 1 ? `, sheet ${list.sheet}` : ""}` };
  }
  if (!args.records) throw new ctx.ToolError("Give the list to merge: file (the path of an Excel or CSV file) or records (the rows themselves).");
  const columns = [];
  for (const r of args.records) for (const k of Object.keys(r)) if (!columns.includes(k)) columns.push(k);
  if (!columns.length) throw new ctx.ToolError("records has no columns: each item must be an object such as {\"Name\": \"Ann Lee\", \"City\": \"Hoboken\"}.");
  const cell = (v) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : v);
  return { ...tableFromRows([columns, ...args.records.map((r) => columns.map((c) => cell(r[c])))]), base: "mail-merge", near: null, from: "the rows given" };
}

// ---- the layout ---------------------------------------------------------------------------------
// Fields may be written {{Column}}, <<Column>> or as Word shows them, «Column».
const fields = (text) => String(text ?? "").replace(/\{\{\s*([^{}\r\n]+?)\s*\}\}|<<\s*([^<>\r\n]+?)\s*>>/g, (_, a, b) => fieldToken(a ?? b));

function toLines(items, base) {
  const lines = [];
  for (const item of items || []) {
    const style = {
      ...base,
      ...(item.font && { fontFamily: item.font }), ...(item.size && { fontSize: item.size }), ...(item.align && { align: item.align }), ...(item.color && { color: item.color }),
      ...(item.bold !== undefined && { bold: item.bold }), ...(item.italic !== undefined && { italic: item.italic }), ...(item.underline !== undefined && { underline: item.underline }),
    };
    // One item is one line; text holding line breaks is that many lines in the same style.
    for (const text of fields(item.text).split(/\r\n?|\n/)) lines.push({ ...style, text });
  }
  return lines;
}
const shown = (lines) => lines.map((l) => `  ${l.text}`).join("\n");

// ---- label products -----------------------------------------------------------------------------
let vendorList = null;
function vendors() {
  if (!vendorList) {
    try { vendorList = JSON.parse(fs.readFileSync(new URL("data/labels.json", import.meta.url), "utf8")).vendors; }
    catch { const p = AVERY_5160; vendorList = [{ name: p.vendor, products: [[p.name, p.type, 0, p.page.width, p.page.height, p.label.width, p.label.height, p.cols, p.rows, p.margin.left, p.margin.top, p.pitch.x, p.pitch.y]] }]; }
  }
  return vendorList;
}
const low = (s) => String(s ?? "").trim().toLowerCase();
const productLine = (p) => { const d = describeProduct(p); return `${p.vendor} | ${p.name} | ${d.type} | ${d.width} wide x ${d.height} high | ${d.perSheet}`; };

function findVendor(name, ToolError) {
  const all = vendors(), want = low(name);
  const hit = all.find((v) => low(v.name) === want) || (all.filter((v) => low(v.name).includes(want)).length === 1 ? all.find((v) => low(v.name).includes(want)) : null);
  if (!hit) throw new ToolError(`There is no label vendor called "${name}". Use mail_merge_find_labels to see the vendors.`);
  return hit;
}

// The product that was meant: its exact name, else its product number ("5160"), else the only one containing the words.
function findProduct(args, ToolError) {
  const want = low(args.label_product || "5160");
  const pools = args.label_vendor ? [[findVendor(args.label_vendor, ToolError)]] : [vendors().filter((v) => v.name === AVERY_5160.vendor), vendors()];
  for (const pool of pools) {
    const all = pool.flatMap((v) => v.products.map((row) => ({ vendor: v.name, row })));
    for (const test of [(n) => n === want, (n) => n.startsWith(want + " "), (n) => n.includes(want)]) {
      const hits = all.filter((p) => test(low(p.row[0])));
      if (hits.length === 1) return productFromRow(hits[0].vendor, hits[0].row);
      if (hits.length > 1) {
        throw new ToolError(`"${args.label_product}" fits ${hits.length} label products. Give label_vendor and the full label_product name, for example:\n` +
          hits.slice(0, 12).map((p) => `  ${p.vendor} | ${p.row[0]}`).join("\n") + (hits.length > 12 ? `\n  ... use mail_merge_find_labels to see them all` : ""));
      }
    }
  }
  throw new ToolError(`No label product matches "${args.label_product}"${args.label_vendor ? ` from ${args.label_vendor}` : ""}. Use mail_merge_find_labels to search the list.`);
}

function findLabels(args, ctx) {
  const limit = args.limit ?? 25, words = low(args.search).split(/\s+/).filter(Boolean);
  if (!words.length && !args.vendor) {
    return `${vendors().length} label vendors (the same list as Word's Label Options). Search with "search", or give "vendor" to see its products.\n\n` +
      vendors().map((v) => `${v.name} (${v.products.length})`).join("\n");
  }
  const pool = args.vendor ? [findVendor(args.vendor, ctx.ToolError)] : vendors();
  const hits = pool.flatMap((v) => v.products.filter((row) => words.every((w) => low(`${v.name} ${row[0]} ${row[1]}`).includes(w))).map((row) => productFromRow(v.name, row)));
  if (!hits.length) return `No label product matches "${args.search}"${args.vendor ? ` from ${pool[0].name}` : ""}. Try fewer words, or just the product number.`;
  return `${plural(hits.length, "label product")}${hits.length > limit ? `, the first ${limit} shown (raise "limit", or search more narrowly)` : ""}.\n` +
    `vendor | product | type | label size | labels per sheet\n` + hits.slice(0, limit).map(productLine).join("\n") +
    `\n\nTo use one, give mail_merge_create its vendor as label_vendor and its product as label_product.`;
}

// ---- stamp picture ------------------------------------------------------------------------------
const STAMP_PX = 600; // as on the page: the stamp is kept at most this many pixels on its longest side
async function stampFrom(args, ctx) {
  const file = ctx.files.read(args.stamp_image, "stamp picture");
  let picture;
  try { picture = await ctx.libs.images.open(file.bytes); } catch (e) { throw new ctx.ToolError(`${file.name} could not be used as the stamp picture (${e.message}). Use a PNG or JPEG picture.`); }
  const scale = Math.min(1, STAMP_PX / Math.max(picture.width, picture.height));
  if (scale < 1) picture.resize(Math.max(1, Math.round(picture.width * scale)), Math.max(1, Math.round(picture.height * scale)));
  const data = `data:image/png;base64,${(await picture.png()).toString("base64")}`;
  return { data, ratio: picture.height / picture.width, ...(args.stamp_width && { width: args.stamp_width }) };
}

// ---- tools --------------------------------------------------------------------------------------
function describeList(args, ctx) {
  const list = readList(args, ctx), show = args.sample_rows ?? 5;
  if (!list.columns.length) return `${list.file.name}${list.sheets.length > 1 ? `, sheet ${list.sheet}` : ""} is empty.`;
  const layoutText = suggestTemplate(list.columns), greeting = suggestGreeting(list.columns);
  return [
    `${list.file.name}: ${plural(list.records.length, "row")}, ${plural(list.columns.length, "column")}.`,
    list.sheets.length > 1 ? `Sheets: ${list.sheets.join(", ")} (this is ${list.sheet}; give "sheet" for another).` : "",
    `Columns: ${list.columns.join(" | ")}`,
    show && list.records.length ? `First ${Math.min(show, list.records.length)} of ${list.records.length} rows:\n${list.records.slice(0, show).map((r) => JSON.stringify(r)).join("\n")}` : "",
    layoutText ? `Address layout suggested from the column names (what mail_merge_create uses when no layout is given):\n${layoutText.split("\n").map((l) => `  ${l}`).join("\n")}`
      : `No name and address columns were recognised, so mail_merge_create needs a layout built from the columns above.`,
    greeting ? `Suggested letter greeting: ${greeting}` : "",
    `ZIP codes are shown with their leading zeros restored, as they will print.`,
  ].filter(Boolean).join("\n\n");
}

const NAMES = { labels: "label", envelopes: "envelope", letters: "letter" };

async function create(args, ctx) {
  const { ToolError } = ctx, kind = args.kind;
  const list = recipients(args, ctx);
  if (!list.records.length) throw new ToolError(`There are no rows to merge in ${list.from}.`);

  // The page's own starting sizes; font_size is for the main text, so a return address keeps its smaller one.
  const base = { ...LINE_STYLE, fontFamily: args.font ?? LINE_STYLE.fontFamily, fontSize: args.font_size ?? START_SIZE[kind], align: args.align ?? LINE_STYLE.align };
  let lines = toLines(args.layout, base), suggested = false;
  if (!lines.some((l) => l.text.trim())) {
    if (kind === "letters") throw new ToolError(`A letter needs its text: give "layout", one item per line, with {{Column}} where a value from the list goes. The columns are: ${list.columns.join(", ")}.`);
    const text = suggestTemplate(list.columns);
    if (!text) throw new ToolError(`No name and address columns were recognised in ${list.from}, so give "layout" yourself. The columns are: ${list.columns.join(", ")}.`);
    lines = toLines([{ text }], base);
    suggested = true;
  }
  const returnLines = kind === "envelopes" ? toLines(args.return_address, { ...base, fontSize: START_SIZE.return }) : [];
  const unknown = [...new Set([...unknownFields(lines, list.columns), ...unknownFields(returnLines, list.columns)])];
  if (unknown.length) throw new ToolError(`The layout uses ${unknown.length === 1 ? "a field that is not a column" : "fields that are not columns"} of the list: ${unknown.join(", ")}. The columns are: ${list.columns.join(", ")}.`);
  if (args.start_at > list.records.length) throw new ToolError(`start_at is ${args.start_at}, but the list has only ${plural(list.records.length, "row")}.`);

  let format, settings = { lines, startAt: args.start_at ?? 1, shrink: args.shrink_to_fit ?? true }, on;
  if (kind === "labels") {
    let product;
    if (args.custom_label) {
      const made = customProduct(args.custom_label);
      if (made.errors) throw new ToolError(`custom_label cannot be used: ${made.errors.join(" ")}`);
      product = made.product;
    } else product = findProduct(args, ToolError);
    format = labelFormat(product);
    settings.valign = args.text_position ?? "top";
    on = `${product.vendor} / ${product.name}, ${labelsPerSheet(format)} per sheet`;
  } else if (kind === "envelopes") {
    const size = args.envelope_size ?? ENVELOPES.find((e) => e.id === (args.envelope ?? "10"));
    if (args.envelope_size && [size.width, size.height].some((v) => v < ENVELOPE_LIMITS.min || v > ENVELOPE_LIMITS.max)) throw new ToolError(`envelope_size must be between ${ENVELOPE_LIMITS.min} and ${ENVELOPE_LIMITS.max} inches each way.`);
    format = envelopeFormat(size);
    Object.assign(settings, { returnLines, x: args.delivery_position?.x, y: args.delivery_position?.y, returnX: args.return_position?.x, returnY: args.return_position?.y });
    if (args.stamp_image) settings.stamp = await stampFrom(args, ctx);
    on = `${format.name} envelopes (${format.detail})`;
  } else {
    format = letterFormat(PAPERS.find((p) => p.id === (args.paper ?? "letter")), MARGINS.find((m) => m.id === (args.margins ?? "normal")));
    on = `${format.name} paper (${format.detail}), ${args.margins ?? "normal"} margins`;
  }

  const { pages, stats } = layout(format, list.records, settings, pdfMeasure(ctx.libs.jsPDF));
  if (!pages.length) throw new ToolError(`Nothing to merge: every row from row ${settings.startAt} on is blank in the columns the layout uses.`);

  const output = args.format ?? "pdf", notes = [];
  let name, data;
  if (output === "pdf") {
    name = `${list.base}-${kind}.pdf`;
    data = renderPdf(pages, ctx.libs.jsPDF).output("arraybuffer");
    const bad = unsupportedInPdf(pages);
    if (bad) notes.push(`${plural(bad, "line")} ${bad === 1 ? "has" : "have"} characters that Arial, Times New Roman and Courier New cannot show in a PDF (other alphabets, for instance). Use format "docx" for those.`);
  } else if (output === "docx") {
    name = `${list.base}-${kind}.docx`;
    data = await renderDocx(pages, format);
    if (kind === "envelopes") notes.push(`This file is for Word. For Google Docs use format "google-docs": Docs does not keep this file's address positions.`);
  } else {
    if (framesNeeded(format)) throw new ToolError(`Google Docs cannot lay out ${format.name}: its labels are not in straight rows and columns. Use format "pdf" or "docx" for this sheet.`);
    name = `${list.base}-${kind}-google-docs.docx`;
    data = await renderDocx(pages, format, { frames: false });
    notes.push(`To use it, upload the file to Google Drive and open it there with Google Docs.`);
    if (kind === "envelopes" && flowOverlaps(pages)) notes.push(`Google Docs cannot put two addresses side by side, so the lower one starts under the upper one in this file.`);
  }
  const saved = ctx.files.save({ name, data, output: args.output, near: list.near, overwrite: args.overwrite });

  const item = NAMES[kind];
  if (stats.before) notes.push(`Started at row ${stats.before + 1}: the ${plural(stats.before, "row")} before it ${stats.before === 1 ? "was" : "were"} left out.`);
  if (stats.skipped) notes.push(`${plural(stats.skipped, "blank row")} skipped.`);
  if (stats.shrunk) notes.push(`${plural(stats.shrunk, item)} had ${stats.shrunk === 1 ? "its" : "their"} text made smaller to fit.`);
  if (stats.overflow) notes.push(`WARNING: ${plural(stats.overflow, item)} ${stats.overflow === 1 ? "has" : "have"} more text than fits, and the rest is cut off. Use a smaller font_size, fewer lines or a larger ${kind === "labels" ? "label" : "envelope"}.`);
  return [
    `Saved ${saved}`,
    `${plural(stats.recipients, "recipient")} from ${list.from} on ${plural(pages.length, format.unit)}: ${on}.`,
    ...notes,
    `${suggested ? "No layout was given, so this one was built from the column names" : "Layout"}:\n${shown(lines)}`,
    returnLines.length ? `Return address:\n${shown(returnLines)}` : "",
  ].filter(Boolean).join("\n");
}

// ---- what an assistant is told ------------------------------------------------------------------
const line = (what) => ({
  type: "array",
  description: `${what} One item per printed line. In "text", write {{Column Name}} where a value from the list goes, for example {{First Name}} {{Last Name}}. ` +
    `A line whose fields are all empty for a recipient is left out. Spaces at the start of a line move it right; an item with empty text is a blank line.`,
  items: {
    type: "object",
    properties: {
      text: { type: "string", description: "The line, with {{Column Name}} fields." },
      bold: { type: "boolean" }, italic: { type: "boolean" }, underline: { type: "boolean" },
      size: { type: "number", minimum: 6, maximum: 72, description: "Font size in points, for this line." },
      font: { type: "string", enum: FONTS },
      color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$", description: "a colour such as #1f4e79" },
      align: { type: "string", enum: ["left", "center", "right"] },
    },
    required: ["text"], additionalProperties: false,
  },
});
const position = (what) => ({
  type: "object", description: `${what}, in inches from the left (x) and top (y) edges of the envelope. Leave out to use the usual place for the envelope size.`,
  properties: { x: { type: "number", minimum: 0 }, y: { type: "number", minimum: 0 } }, required: ["x", "y"], additionalProperties: false,
});
const FILE = { type: "string", description: "Full path of the recipient list: an Excel file (.xlsx, .xls) or a .csv file. Its first row holds the column names." };
const SHEET = { type: "string", description: "Which sheet of an Excel file to use. Default: the first." };

export const tools = [
  {
    name: "mail_merge_read_list",
    title: "Mail Merge: read a recipient list",
    readOnly: true,
    description: "Read an Excel or CSV recipient list and report its sheets, column names, number of rows, the first rows, and the address layout the merge would suggest from the column names. " +
      "Use it before mail_merge_create to learn the column names for the layout.",
    inputSchema: {
      type: "object",
      properties: { file: FILE, sheet: SHEET, sample_rows: { type: "integer", minimum: 0, maximum: 50, description: "How many rows to show. Default 5." } },
      required: ["file"], additionalProperties: false,
    },
    run: describeList,
  },
  {
    name: "mail_merge_find_labels",
    title: "Mail Merge: find a label product",
    readOnly: true,
    description: "Search the label products mail merge knows (every vendor and product in Microsoft Word's Label Options, such as Avery 5160). " +
      "With no arguments it lists the vendors. Returns the vendor and product names to give mail_merge_create.",
    inputSchema: {
      type: "object",
      properties: {
        search: { type: "string", description: "Words or a product number to look for, for example \"5163\" or \"avery return address\"." },
        vendor: { type: "string", description: "Only this vendor's products, for example \"Avery US Letter\"." },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Most products to list. Default 25." },
      },
      additionalProperties: false,
    },
    run: findLabels,
  },
  {
    name: "mail_merge_create",
    title: "Mail Merge: make labels, envelopes or letters",
    description: "Mail merge, as in Microsoft Word: merge a recipient list into address labels, envelopes or letters, one per row of the list, and save the result as a PDF (ready to print) or a Word document (to edit). " +
      "The list is an Excel or CSV file (file), or rows given directly (records). With no layout, labels and envelopes get a name and address layout built from the column names. " +
      "Defaults: Avery 5160 labels, Size 10 envelopes, Letter paper, Arial, PDF. The result is saved beside the list unless output says otherwise; the reply gives the path and what was merged.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["labels", "envelopes", "letters"], description: "What to make." },
        file: FILE, sheet: SHEET,
        records: { type: "array", minItems: 1, items: { type: "object" }, description: "The recipients themselves, instead of file: one object per recipient, keyed by column name, for example [{\"Name\": \"Ann Lee\", \"Address\": \"1 Main St\", \"City\": \"Hoboken\", \"State\": \"NJ\", \"Zip\": \"07030\"}]." },
        layout: line("What is printed for each recipient: the label text, the delivery address of an envelope, or the whole letter."),
        font: { type: "string", enum: FONTS, description: "Font for every line that does not set its own. Default Arial." },
        font_size: { type: "number", minimum: 6, maximum: 72, description: `Font size in points for every line of the layout that does not set its own. Default ${START_SIZE.labels} for labels and letters, ${START_SIZE.envelopes} for the delivery address of an envelope. A return address is ${START_SIZE.return} point unless its lines set a size.` },
        align: { type: "string", enum: ["left", "center", "right"], description: "Alignment for every line that does not set its own. Default left." },
        start_at: { type: "integer", minimum: 1, description: "The row of the list that becomes the first label, envelope or letter; rows before it are left out. Default 1." },
        shrink_to_fit: { type: "boolean", description: "Make text smaller when it does not fit its label or envelope. Default true." },
        label_vendor: { type: "string", description: "Labels: the vendor, as in Word's Label Options. Default \"Avery US Letter\"." },
        label_product: { type: "string", description: "Labels: the product name or number, for example \"5160\" or \"5163 Shipping Labels\". Default 5160. Find others with mail_merge_find_labels." },
        custom_label: {
          type: "object", description: "Labels: a sheet that is not in the list, measured in inches (as Word's New Label box), instead of label_vendor and label_product.",
          properties: { name: { type: "string" }, ...Object.fromEntries(CUSTOM_FIELDS.map(([key, label]) => [key, { type: "number", minimum: 0, description: label }])) },
          required: ["name", ...CUSTOM_FIELDS.map(([key]) => key)], additionalProperties: false,
        },
        text_position: { type: "string", enum: ["top", "center", "bottom"], description: "Labels: where the text sits in the height of each label. Default top." },
        envelope: { type: "string", enum: ENVELOPES.map((e) => e.id), description: `Envelopes: the size. Default "10" (Size 10, 4 1/8 x 9 1/2 in). ${ENVELOPES.map((e) => `${e.id} = ${e.name} (${e.detail})`).join("; ")}.` },
        envelope_size: {
          type: "object", description: "Envelopes: a size that is not in the list, in inches, instead of envelope.",
          properties: { width: { type: "number" }, height: { type: "number" } }, required: ["width", "height"], additionalProperties: false,
        },
        return_address: line("Envelopes: the return address, printed top left on every envelope."),
        delivery_position: position("Envelopes: where the delivery address starts"),
        return_position: position("Envelopes: where the return address starts"),
        stamp_image: { type: "string", description: "Envelopes: full path of a PNG or JPEG picture to print in the top right corner of every envelope, where the stamp goes." },
        stamp_width: { type: "number", minimum: 0.25, maximum: 4, description: "Envelopes: width of the stamp picture in inches. Default: as large as fits the stamp corner." },
        paper: { type: "string", enum: PAPERS.map((p) => p.id), description: "Letters: the paper. Default letter." },
        margins: { type: "string", enum: MARGINS.map((m) => m.id), description: `Letters: the margins, as Word's presets. Default normal. ${MARGINS.map((m) => `${m.id} = ${m.detail}`).join("; ")}.` },
        format: { type: "string", enum: ["pdf", "docx", "google-docs"], description: "pdf (default): ready to print. docx: a Word document that can be edited. google-docs: a Word document laid out to survive being uploaded to Google Drive and opened with Google Docs." },
        output: { type: "string", description: "Where to save: a full file path with the right ending (.pdf or .docx), or a folder. Default: beside the list file, named after it (for example contacts-labels.pdf)." },
        overwrite: { type: "boolean", description: "Replace a file that is already at the output path. Default false: the new file gets a number added to its name." },
      },
      required: ["kind"], additionalProperties: false,
    },
    run: create,
  },
];