// Layout: merge every recipient into the template and place the text on pages.
// Output is a plain page model (inches / points) that the HTML, PDF and Word renderers all share,
// so what the preview shows is what gets printed and saved:
//
//   page  { width, height, blocks, images?, record? }              inches
//   image { role, x, y, width, height, data, src? }                inches; data: a PNG or JPEG data URL, src: a lighter URL for the screen
//   block { role, x, y, width, height, padX, padY, valign, lines }   inches
//   line  { text, fontFamily, fontSize, bold, italic, underline, color, align, lineHeight, baseline, p }   points
//
// measure(text, style) must return the text width in points for style { fontFamily, fontSize, bold, italic }.
// measure.baseline(style), if present, returns where the baseline sits in a line box, as a fraction of the font size.
import { labelPosition, labelsPerSheet } from "./labels.js";
import { isBlankMerge, mergeLines } from "./template.js";

export const LINE_HEIGHT = 1.2; // x font size
export const MIN_FONT_SIZE = 6;
const FIT = 0.98; // keep a little slack so another renderer's text metrics cannot force a re-wrap
const BASELINE = 0.95;

function wrapLine(line, maxWidth, width) {
  if (!line.trim() || width(line) <= maxWidth) return [line];
  const out = [];
  const indent = line.match(/^\s*/)[0]; // spaces typed to push the line right stay on its first piece
  let current = "";
  for (const word of line.trim().split(/\s+/)) {
    const candidate = current ? `${current} ${word}` : indent + word;
    if (current && width(candidate) > maxWidth) { out.push(current); current = word; }
    else current = candidate;
  }
  if (current) out.push(current);
  return out;
}

// Shrinking scales every line by the same factor, in half points, never below the minimum size.
const scaled = (size, scale) => (scale >= 1 ? size : Math.max(Math.min(size, MIN_FONT_SIZE), Math.floor(size * scale * 2) / 2));
const heightOf = (lines) => lines.reduce((h, l) => h + l.lineHeight, 0);

function wrapAll(lines, maxWidth, measure, scale = 1) {
  const out = [];
  for (const line of lines) {
    const style = { fontFamily: line.fontFamily, fontSize: scaled(line.fontSize, scale), bold: !!line.bold, italic: !!line.italic };
    const rest = {
      underline: !!line.underline, color: line.color || "#000000", align: line.align || "left",
      lineHeight: style.fontSize * LINE_HEIGHT, baseline: (measure.baseline?.(style) ?? BASELINE) * style.fontSize, p: line.p,
    };
    for (const text of wrapLine(line.text, maxWidth, (t) => measure(t, style))) out.push({ text, ...style, ...rest });
  }
  return out;
}

// Fit formatted lines into a box (inches). Wraps long lines, then optionally shrinks the text until it all fits.
// Returns { lines, shrunk, overflow }; when it still does not fit, lines are cut to what is visible.
export function fitBlock(lines, box, measure, { shrink = true } = {}) {
  const maxWidth = box.width * 72 * FIT;
  const maxHeight = box.height * 72;
  for (let scale = 1; ; scale -= 0.04) {
    const out = wrapAll(lines, maxWidth, measure, scale);
    const fits = heightOf(out) <= maxHeight + 0.01 && out.every((l) => measure(l.text, l) <= maxWidth);
    const smallest = lines.every((l) => scaled(l.fontSize, scale) <= MIN_FONT_SIZE);
    if (!fits && shrink && !smallest) continue;
    if (!fits) {
      let used = 0, keep = 0;
      while (keep < out.length && used + out[keep].lineHeight <= maxHeight + 0.01) used += out[keep++].lineHeight;
      out.length = Math.max(1, keep);
    }
    return { lines: out, shrunk: scale < 1 && lines.some((l) => scaled(l.fontSize, scale) < l.fontSize), overflow: !fits };
  }
}

function block(role, rect, padding, fitted, valign, extra = {}) {
  return { role, ...rect, padX: padding.x, padY: padding.y, valign, lines: fitted.lines, overflow: !!fitted.overflow, ...extra };
}

const inner = (rect, padding) => ({ width: rect.width - 2 * padding.x, height: rect.height - 2 * padding.y });
const NONE = { x: 0, y: 0 };

// The part of a block that its text covers (inches): what the preview lets the user take hold of.
export function textExtent(b, measure) {
  const room = b.width - 2 * b.padX;
  let left = room, right = 0;
  for (const l of b.lines) {
    if (!l.text.trim()) continue; // a blank line has no width of its own
    const w = Math.min(room, measure(l.text, l) / 72);
    const x = l.align === "center" ? (room - w) / 2 : l.align === "right" ? room - w : 0;
    left = Math.min(left, x);
    right = Math.max(right, x + w);
  }
  const height = Math.min(heightOf(b.lines) / 72, b.height - 2 * b.padY);
  const spare = b.height - 2 * b.padY - height;
  const y = b.y + b.padY + (b.valign === "center" ? spare / 2 : b.valign === "bottom" ? spare : 0);
  return { x: b.x + b.padX + Math.min(left, right), y, width: Math.max(0, right - left), height };
}

function newStats() {
  return { recipients: 0, skipped: 0, shrunk: 0, overflow: 0, pages: 0 };
}

function count(stats, fitted) {
  if (fitted.overflow) stats.overflow++;
  else if (fitted.shrunk) stats.shrunk++;
}

// The lines for one recipient, numbered by template line; null for a blank spreadsheet row.
// record null: the lines as typed (see mergeLines).
function merged(lines, record) {
  if (record && isBlankMerge(lines, record)) return null;
  const out = mergeLines(lines, record);
  return out.length ? out : null;
}

// settings: { lines, shrink, valign }
export function layoutLabels(format, records, settings, measure) {
  const per = labelsPerSheet(format);
  const stats = newStats();
  const pages = [];
  const rect = { width: format.label.width, height: format.label.height };
  for (const record of records) {
    const lines = merged(settings.lines, record);
    if (!lines) { stats.skipped++; continue; }
    const fitted = fitBlock(lines, inner(rect, format.padding), measure, settings);
    count(stats, fitted);
    const index = stats.recipients % per;
    if (index === 0) pages.push({ width: format.page.width, height: format.page.height, blocks: [] });
    const { x, y } = labelPosition(format, index);
    pages[pages.length - 1].blocks.push(block("label", { x, y, ...rect }, format.padding, fitted, settings.valign || "center", { index }));
    stats.recipients++;
  }
  stats.pages = pages.length;
  return { pages, stats };
}

// A position the user gave (a number, or text from an input box); anything else means "the usual place".
const given = (v, usual) => {
  const n = v === "" || v == null ? NaN : Number(v);
  return Number.isFinite(n) ? n : usual;
};
const EDGE = 0.25; // inches an address is kept from the left and top edges: about what a printer leaves unprinted

// Where the stamp picture goes. It starts with its top right corner where the preview's STAMP outline is.
// stamp: { ratio (height / width), width? (inches; default: as big as fits the outline),
//          right?, top? (inches from the left / top of the envelope to that corner, once it has been moved) }
export function stampRect(format, stamp) {
  const { page, stamp: box } = format;
  const ratio = stamp.ratio > 0 ? stamp.ratio : 1;
  const wanted = Number(stamp.width) > 0 ? Number(stamp.width) : Math.min(box.width, box.height / ratio);
  const width = Math.min(wanted, page.width / 2, (page.height - 2 * box.y) / ratio);
  const height = width * ratio;
  const right = Math.min(page.width, Math.max(width, given(stamp.right, box.x + box.width)));
  const y = Math.min(page.height - height, Math.max(0, given(stamp.top, box.y)));
  return { x: right - width, y, width, height };
}

// Where the two addresses and the stamp sit on an envelope (inches). Each can be moved:
// settings { x, y } is the delivery address and { returnX, returnY } the return address, from the left / top;
// settings.stamp carries its own place (see stampRect). Whatever is left out stays where the envelope
// size puts it, and everything is kept on the envelope.
export function envelopePlaces(format, settings = {}) {
  const { page, delivery, returnAddress } = format;
  // The far limits leave room for a short address; the near ones never pull a size's usual place inwards.
  const corner = (x, y, usual) => ({
    x: Math.min(page.width - 1.5, Math.max(Math.min(EDGE, usual.x), given(x, usual.x))),
    y: Math.min(page.height - 0.75, Math.max(Math.min(EDGE, usual.y), given(y, usual.y))),
  });
  const to = corner(settings.x, settings.y, delivery), from = corner(settings.returnX, settings.returnY, returnAddress);
  // Blank lines typed above an address move it down, so each may use the envelope down to the bottom margin.
  const height = (at) => page.height - at.y - delivery.bottom;
  return {
    delivery: { ...to, width: page.width - to.x - delivery.right, height: height(to) },
    return: { ...from, width: Math.min(returnAddress.width, page.width - from.x - delivery.right), height: height(from) },
    stamp: settings.stamp ? stampRect(format, settings.stamp) : null,
  };
}

// settings: { lines, returnLines, shrink, x, y, returnX, returnY, stamp }  (places: see envelopePlaces;
// stamp: { data, src?, ratio, width?, right?, top? } - a picture, to begin with in the top right corner)
// An envelope shows whatever there is: with nothing in the delivery box it carries the return address alone.
// A record of null gives the layout as typed (fields and all), whatever is in it.
export function layoutEnvelopes(format, records, settings, measure) {
  const stats = newStats();
  const pages = [];
  const page = format.page;
  const at = envelopePlaces(format, settings);
  const images = at.stamp ? [{ role: "stamp", ...at.stamp, data: settings.stamp.data, src: settings.stamp.src }] : null;
  const hasDelivery = (settings.lines || []).some((l) => String(l.text ?? "").trim());
  for (const record of records) {
    const lines = merged(settings.lines, record);
    const ret = mergeLines(settings.returnLines, record);
    // A row with nothing for the delivery address is a blank row - unless that box was left empty on purpose.
    if (record && !lines && (hasDelivery || !ret.length)) { stats.skipped++; continue; }
    const blocks = [];
    if (ret.length) blocks.push(block("return", at.return, NONE, fitBlock(ret, at.return, measure, settings), "top"));
    if (lines) {
      const fitted = fitBlock(lines, at.delivery, measure, settings);
      count(stats, fitted);
      blocks.push(block("delivery", at.delivery, NONE, fitted, "top"));
    }
    pages.push({ width: page.width, height: page.height, blocks, ...(images && { images }) });
    stats.recipients++;
  }
  stats.pages = pages.length;
  return { pages, stats };
}

// One envelope showing the layout as typed, for the preview while there is nothing to merge yet.
export const envelopeSample = (format, settings, measure) => layoutEnvelopes(format, [null], settings, measure).pages[0];

// settings: { lines }. One letter per recipient; a long letter runs on to further pages.
export function layoutLetters(format, records, settings, measure) {
  const stats = newStats();
  const pages = [];
  const { page, margin } = format;
  const body = { x: margin.left, y: margin.top, width: page.width - margin.left - margin.right, height: page.height - margin.top - margin.bottom };
  const maxHeight = body.height * 72;
  for (const record of records) {
    const source = merged(settings.lines, record);
    if (!source) { stats.skipped++; continue; }
    // Full width, no slack: this is where Word itself breaks the lines when the letter is saved as a document.
    const lines = wrapAll(source, body.width * 72, measure);
    let current = [], used = 0;
    const flush = () => pages.push({ width: page.width, height: page.height, record: stats.recipients, blocks: [block("body", body, NONE, { lines: current }, "top")] });
    for (const line of lines) {
      if (current.length && used + line.lineHeight > maxHeight + 0.01) { flush(); current = []; used = 0; }
      current.push(line);
      used += line.lineHeight;
    }
    flush();
    stats.recipients++;
  }
  stats.pages = pages.length;
  return { pages, stats };
}

// settings.startAt (1-based): the recipient that becomes the first label, envelope or letter.
export function layout(format, records, settings, measure) {
  const from = Math.min(records.length, Math.max(0, (Math.floor(settings.startAt) || 1) - 1));
  const rest = from ? records.slice(from) : records;
  const fn = format.id === "labels" ? layoutLabels : format.id === "letters" ? layoutLetters : layoutEnvelopes;
  const result = fn(format, rest, settings, measure);
  result.stats.before = from;
  return result;
}

// Preview-only outlines: the label grid, the stamp corner of an envelope, the margins of a letter.
export function guides(format) {
  if (format.id === "labels") {
    return Array.from({ length: labelsPerSheet(format) }, (_, i) => {
      const { x, y } = labelPosition(format, i);
      return { x, y, width: format.label.width, height: format.label.height, round: format.ellipse };
    });
  }
  if (format.id === "letters") {
    const { page, margin } = format;
    return [{ x: margin.left, y: margin.top, width: page.width - margin.left - margin.right, height: page.height - margin.top - margin.bottom, faint: true }];
  }
  return [{ ...format.stamp, text: "STAMP" }];
}