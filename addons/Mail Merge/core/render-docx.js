// Page model -> Word document (.docx), built the way Word builds its own merge results:
// labels are a fixed table sized to the label sheet (with spacer columns and rows for the gaps),
// envelopes are pages with each address in a positioned frame, letters are ordinary paragraphs.
// Google Docs has no frames, so a document meant for it ({ frames: false }) lays envelopes out as plain text.
import { zip } from "./zip.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const twips = (inches) => Math.round(inches * 1440);
const emu = (inches) => Math.round(inches * 914400);
const esc = (s) => String(s)
  .replace(/[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "") // not allowed in XML
  .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

function runProps(l) {
  const font = esc(l.fontFamily).replace(/"/g, "&quot;");
  const size = Math.round(l.fontSize * 2);
  const color = /^#[0-9a-f]{6}$/i.test(l.color || "") && l.color.toLowerCase() !== "#000000" ? `<w:color w:val="${l.color.slice(1).toUpperCase()}"/>` : "";
  return `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>${l.bold ? "<w:b/>" : ""}${l.italic ? "<w:i/>" : ""}${color}` +
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${l.underline ? '<w:u w:val="single"/>' : ""}</w:rPr>`;
}

// One paragraph. first: properties that must lead (page break, frame); before/after in twips;
// indent: twips on both sides, or left and right separately; extra: further runs (a picture anchored to this paragraph).
function paragraph(l, { first = "", indent = 0, left = indent, right = indent, before = 0, after = 0, text = l.text, extra = "" } = {}) {
  const rPr = runProps(l);
  const spacing = `<w:spacing w:before="${before}" w:after="${after}" w:line="${Math.round(l.lineHeight * 20)}" w:lineRule="exact"/>`;
  const ind = left || right ? `<w:ind w:left="${left}" w:right="${right}"/>` : "";
  const jc = `<w:jc w:val="${l.align === "center" || l.align === "right" ? l.align : "left"}"/>`;
  return `<w:p><w:pPr>${first}${spacing}${ind}${jc}${rPr}</w:pPr>${text ? `<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>` : ""}${extra}</w:p>`;
}

// A paragraph that takes up (almost) no room: 1pt tall.
const tiny = (first = "", extra = "") => `<w:p><w:pPr>${first}<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/><w:szCs w:val="2"/></w:rPr></w:pPr>${extra}</w:p>`;

// Pictures: each different picture is one file in the document, however many pages show it.
export const dataUrlBytes = (url) => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1)), (c) => c.charCodeAt(0));

function mediaOf(pages) {
  const media = new Map(); // data URL -> { id, name }
  for (const page of pages) for (const img of page.images || []) {
    if (media.has(img.data)) continue;
    const n = media.size + 1;
    media.set(img.data, { id: `rId${n}`, name: `image${n}.${/^data:image\/jpe?g/i.test(img.data) ? "jpeg" : "png"}` });
  }
  return media;
}

// A picture floating in front of the text at a fixed place on the page. n: a number unique in the document.
function picture(img, file, n) {
  const size = `cx="${emu(img.width)}" cy="${emu(img.height)}"`;
  return `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${251658240 + n}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1">` +
    `<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(img.x)}</wp:posOffset></wp:positionH>` +
    `<wp:positionV relativeFrom="page"><wp:posOffset>${emu(img.y)}</wp:posOffset></wp:positionV>` +
    `<wp:extent ${size}/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${n}" name="Picture ${n}"/><wp:cNvGraphicFramePr/>` +
    `<a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}"><pic:nvPicPr><pic:cNvPr id="${n}" name="${file.name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${file.id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${size}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`;
}
const PAGE_BREAK = "<w:pageBreakBefore/>";

function section(page, margins, { landscape = false, code } = {}) {
  return `<w:sectPr><w:pgSz w:w="${twips(page.width)}" w:h="${twips(page.height)}"${landscape ? ' w:orient="landscape"' : ""}${code ? ` w:code="${code}"` : ""}/>` +
    `<w:pgMar w:top="${margins.top}" w:right="${margins.right}" w:bottom="${margins.bottom}" w:left="${margins.left}" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>`;
}

// The paragraphs of one label, envelope address or frame: one per printed line.
function blockParagraphs(b, options = {}) {
  const padY = twips(b.padY || 0);
  return b.lines.map((l, i) => paragraph(l, {
    ...options,
    before: i === 0 && b.valign === "top" ? padY : 0,
    after: i === b.lines.length - 1 && b.valign === "bottom" ? padY : 0,
  })).join("");
}

function labelTable(pages, format) {
  const cellMargin = 15; // Word's own label tables: 0.75pt cell margins, the rest of the inset as an indent
  const labelW = twips(format.label.width), labelH = twips(format.label.height);
  const gapW = Math.max(0, twips(format.pitch.x - format.label.width)), gapH = Math.max(0, twips(format.pitch.y - format.label.height));
  const indent = Math.max(0, twips(format.padding.x) - cellMargin);
  const grid = [];
  for (let c = 0; c < format.cols; c++) { if (c && gapW) grid.push(gapW); grid.push(labelW); }
  const valign = pages[0]?.blocks[0]?.valign || "center";
  const cell = (width, content, extra = "") => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${extra}<w:vAlign w:val="${valign}"/></w:tcPr>${content}</w:tc>`;
  const row = (height, cells) => `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${height}" w:hRule="exact"/></w:trPr>${cells}</w:tr>`;
  const spacer = row(gapH, cell(grid.reduce((a, b) => a + b, 0), tiny(), `<w:gridSpan w:val="${grid.length}"/>`));

  let rows = "";
  for (const page of pages) {
    const byIndex = new Map(page.blocks.map((b) => [b.index, b]));
    for (let r = 0; r < format.rows; r++) {
      let cells = "";
      for (let c = 0; c < format.cols; c++) {
        if (c && gapW) cells += cell(gapW, tiny());
        const b = byIndex.get(r * format.cols + c);
        cells += cell(labelW, b && b.lines.length ? blockParagraphs(b, { indent }) : "<w:p/>");
      }
      rows += row(labelH, cells);
      if (gapH && r < format.rows - 1) rows += spacer;
    }
  }
  // Bottom margin leaves room for exactly one sheet of rows, so the next sheet starts on a new page.
  const top = twips(format.margin.top), side = twips(format.margin.left);
  const used = format.rows * labelH + (format.rows - 1) * gapH;
  const bottom = Math.max(0, twips(format.page.height) - top - used - 40);
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="${cellMargin}" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="${cellMargin}" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows}</w:tbl>` +
    tiny() + // Word needs a paragraph after a table; this one is too small to spill onto a new page
    section(format.page, { top, right: side, bottom, left: side });
}

const textHeight = (b) => b.lines.reduce((h, l) => h + l.lineHeight, 0) / 72; // inches

// Where a block's text starts, allowing for its vertical alignment (inches from the top of the page).
function textTop(b) {
  const spare = b.height - 2 * b.padY - textHeight(b);
  return b.y + b.padY + Math.max(0, b.valign === "center" ? spare / 2 : b.valign === "bottom" ? spare : 0);
}

const frame = (x, y, width) => `<w:framePr w:w="${twips(width)}" w:hRule="auto" w:wrap="around" w:vAnchor="page" w:hAnchor="page" w:x="${twips(x)}" w:y="${twips(y)}"/>`;

// Sheets whose labels do not sit on a regular grid: every label is a frame placed on the page.
function labelFrames(pages, format) {
  let body = "";
  pages.forEach((page, i) => {
    body += tiny(i ? PAGE_BREAK : "");
    for (const b of page.blocks) body += blockParagraphs({ ...b, valign: "" }, { first: frame(b.x + b.padX, textTop(b), b.width - 2 * b.padX) });
  });
  return body + section(format.page, { top: 0, right: 0, bottom: 0, left: 0 });
}

// Each address is a frame placed on the page, so it sits exactly where the preview shows it, wherever it
// was moved to; frames do not push each other about the way ordinary text and a frame do.
// The top margin (1/6in) keeps the one ordinary paragraph of each envelope above anything an address can reach.
const ENVELOPE_MARGINS = { top: 240, right: 360, bottom: 360, left: 360 };

function envelopesBody(pages, format) {
  const media = mediaOf(pages);
  let body = "", pictures = 0;
  pages.forEach((page, i) => {
    // An empty paragraph starts each envelope; the stamp picture is anchored to it.
    body += tiny(i ? PAGE_BREAK : "", (page.images || []).map((img) => picture(img, media.get(img.data), ++pictures)).join(""));
    for (const b of page.blocks) body += blockParagraphs({ ...b, valign: "" }, { first: frame(b.x, b.y, b.width) });
  });
  return body + section(format.page, ENVELOPE_MARGINS, { landscape: true, code: format.code });
}

// The same envelope without frames, for Google Docs: the addresses run down the page as ordinary text,
// upper one first. Indents put each one the right distance from the left, and the space above its first
// line puts it the right distance down. Two addresses that share any height cannot both be where they
// were put this way: the lower one then starts under the upper one (see flowOverlaps).
const byHeight = (page) => [...page.blocks].sort((a, b) => a.y - b.y);

function envelopesFlow(pages, format) {
  const { page } = format;
  const media = mediaOf(pages);
  const top = Math.min(page.height, ...pages.flatMap((p) => p.blocks.map((b) => b.y))); // the top margin: where the highest address starts
  let body = "", pictures = 0;
  pages.forEach((p, i) => {
    let lead = { first: i ? PAGE_BREAK : "", extra: (p.images || []).map((img) => picture(img, media.get(img.data), ++pictures)).join("") };
    let reached = top; // how far down the envelope the text has got, inches
    for (const b of byHeight(p)) {
      const left = twips(b.x), right = Math.max(0, twips(page.width - b.x - b.width));
      b.lines.forEach((l, k) => {
        body += paragraph(l, { ...lead, left, right, before: k ? 0 : twips(Math.max(0, b.y - reached)) });
        lead = {};
      });
      reached = Math.max(reached, b.y) + textHeight(b);
    }
    if (lead.first !== undefined) body += tiny(lead.first, lead.extra); // an envelope with no text still takes its page
  });
  return body + section(page, { top: twips(top), right: 0, bottom: 0, left: 0 }, { landscape: true, code: format.code });
}

// True when a document without frames cannot keep every envelope address where it was put.
export const flowOverlaps = (pages) => pages.some((p) => {
  const blocks = byHeight(p);
  return blocks.some((b, i) => i > 0 && b.y < blocks[i - 1].y + textHeight(blocks[i - 1]) - 0.005);
});

// Label sheets whose labels are not in straight rows and columns can only be built from frames.
export const framesNeeded = (format) => format.id === "labels" && !!format.positions;

// Letters keep real paragraphs (wrapped lines are joined back up), so they stay easy to edit in Word.
function lettersBody(pages, format) {
  const letters = new Map();
  for (const page of pages) {
    if (!letters.has(page.record)) letters.set(page.record, []);
    for (const b of page.blocks) letters.get(page.record).push(...b.lines);
  }
  let body = "", n = 0;
  for (const lines of letters.values()) {
    for (let i = 0; i < lines.length; ) {
      let j = i + 1;
      while (j < lines.length && lines[j].p === lines[i].p) j++;
      const text = lines.slice(i, j).map((l) => l.text).join(" ");
      body += paragraph(lines[i], { text, first: n && i === 0 ? PAGE_BREAK : "" });
      i = j;
    }
    n++;
  }
  const m = format.margin;
  return body + section(format.page, { top: twips(m.top), right: twips(m.right), bottom: twips(m.bottom), left: twips(m.left) }, { code: format.code });
}

// frames: false leaves out frames, for Google Docs (not possible for every label sheet: see framesNeeded).
export function documentXml(pages, format, { frames = true } = {}) {
  if (!frames && framesNeeded(format)) throw new Error("this label sheet can only be laid out with frames");
  const body = format.id === "labels" ? (format.positions ? labelFrames(pages, format) : labelTable(pages, format))
    : format.id === "letters" ? lettersBody(pages, format) : frames ? envelopesBody(pages, format) : envelopesFlow(pages, format);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${WP}"><w:body>${body}</w:body></w:document>`;
}

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const contentTypes = (media) => `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
  [...new Set(media.map((m) => m.name.split(".").pop()))].map((ext) => `<Default Extension="${ext}" ContentType="image/${ext}"/>`).join("") +
  `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
const RELS = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`;
const documentRels = (media) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  media.map((m) => `<Relationship Id="${m.id}" Type="${R}/image" Target="media/${m.name}"/>`).join("") + `</Relationships>`;

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// -> Promise<Uint8Array>
export function renderDocx(pages, format, options) {
  const media = [...mediaOf(pages)].map(([data, file]) => ({ ...file, data }));
  return zip([
    { name: "[Content_Types].xml", data: contentTypes(media) },
    { name: "_rels/.rels", data: RELS },
    { name: "word/document.xml", data: documentXml(pages, format, options) },
    ...(media.length ? [{ name: "word/_rels/document.xml.rels", data: documentRels(media) }] : []),
    ...media.map((m) => ({ name: `word/media/${m.name}`, data: dataUrlBytes(m.data) })),
  ]);
}