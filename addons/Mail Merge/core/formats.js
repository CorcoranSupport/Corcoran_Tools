// Page geometry in inches, font sizes in points.
// Label stock lives in core/labels.js; this file covers fonts, envelopes and letter paper.

// Fonts every PDF viewer already has; anything else is embedded when saving a PDF.
export const BASE_FONTS = {
  Arial: { css: "Arial, Helvetica, sans-serif", pdf: "helvetica" },
  "Times New Roman": { css: "'Times New Roman', Times, serif", pdf: "times" },
  "Courier New": { css: "'Courier New', Courier, monospace", pdf: "courier" },
};
export const fontCss = (name) => BASE_FONTS[name]?.css || `"${String(name).replace(/["\\]/g, "")}", sans-serif`;
export const FONT_SIZES = [6, 7, 8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];

// Formatting carried by every line of a layout.
export const LINE_STYLE = { fontFamily: "Arial", fontSize: 11, bold: false, italic: false, underline: false, color: "#000000", align: "left" };
// The size each layout starts at, in points (envelopes as Word sets them: delivery address 12, return address 10).
export const START_SIZE = { labels: 11, envelopes: 12, return: 10, letters: 11 };

const mm = (v) => Math.round((v / 25.4) * 10000) / 10000;

// Word's envelope sizes (Envelope Options), then a few common US card and booklet sizes.
// width is the long edge: envelopes are laid out and printed landscape. code = Windows paper size number.
export const ENVELOPES = [
  { id: "10", name: "Size 10", detail: "4 1/8 x 9 1/2 in", width: 9.5, height: 4.125, code: 20 },
  { id: "6.75", name: "Size 6 3/4", detail: "3 5/8 x 6 1/2 in", width: 6.5, height: 3.625, code: 38 },
  { id: "monarch", name: "Monarch", detail: "3 7/8 x 7 1/2 in", width: 7.5, height: 3.875, code: 37 },
  { id: "9", name: "Size 9", detail: "3 7/8 x 8 7/8 in", width: 8.875, height: 3.875, code: 19 },
  { id: "11", name: "Size 11", detail: "4 1/2 x 10 3/8 in", width: 10.375, height: 4.5, code: 21 },
  { id: "12", name: "Size 12", detail: "4 3/4 x 11 in", width: 11, height: 4.75, code: 22 },
  { id: "14", name: "Size 14", detail: "5 x 11 1/2 in", width: 11.5, height: 5, code: 23 },
  { id: "dl", name: "DL", detail: "110 x 220 mm", width: mm(220), height: mm(110), code: 27 },
  { id: "c3", name: "C3", detail: "324 x 458 mm", width: mm(458), height: mm(324), code: 29 },
  { id: "c4", name: "C4", detail: "229 x 324 mm", width: mm(324), height: mm(229), code: 30 },
  { id: "c5", name: "C5", detail: "162 x 229 mm", width: mm(229), height: mm(162), code: 28 },
  { id: "c6", name: "C6", detail: "114 x 162 mm", width: mm(162), height: mm(114), code: 31 },
  { id: "c65", name: "C65", detail: "114 x 229 mm", width: mm(229), height: mm(114), code: 32 },
  { id: "b4", name: "B4", detail: "250 x 353 mm", width: mm(353), height: mm(250), code: 33 },
  { id: "b5", name: "B5", detail: "176 x 250 mm", width: mm(250), height: mm(176), code: 34 },
  { id: "b6", name: "B6", detail: "125 x 176 mm", width: mm(176), height: mm(125), code: 35 },
  { id: "italian", name: "Italian", detail: "110 x 230 mm", width: mm(230), height: mm(110), code: 36 },
  { id: "a2", name: "A2 card", detail: "4 3/8 x 5 3/4 in", width: 5.75, height: 4.375 },
  { id: "a6", name: "A6 card", detail: "4 3/4 x 6 1/2 in", width: 6.5, height: 4.75 },
  { id: "a7", name: "A7 card", detail: "5 1/4 x 7 1/4 in", width: 7.25, height: 5.25 },
  { id: "a9", name: "A9 card", detail: "5 3/4 x 8 3/4 in", width: 8.75, height: 5.75 },
  { id: "6x9", name: "6 x 9 booklet", detail: "6 x 9 in", width: 9, height: 6 },
  { id: "9x12", name: "9 x 12 booklet", detail: "9 x 12 in", width: 12, height: 9 },
  { id: "10x13", name: "10 x 13 booklet", detail: "10 x 13 in", width: 13, height: 10 },
];
export const ENVELOPE_LIMITS = { min: 2, max: 22 }; // custom size, inches per side

const eighth = (v, fn = Math.round) => fn(v * 8) / 8;

// size: an ENVELOPES entry, or { width, height } for a custom size (either way round).
export function envelopeFormat(size) {
  const width = Math.max(size.width, size.height), height = Math.min(size.width, size.height);
  const delivery = { x: eighth(width * 0.42), y: eighth(height * 0.5, Math.floor), right: Math.min(0.5, width * 0.06), bottom: Math.min(0.5, height * 0.1) };
  const ret = { x: Math.min(0.4, width * 0.06), y: Math.min(0.35, height * 0.09) };
  const stamp = { width: Math.min(0.87, width * 0.12), height: Math.min(0.98, height * 0.24) };
  return {
    id: "envelopes",
    name: size.name || "Custom size",
    detail: size.detail || `${+height.toFixed(3)} x ${+width.toFixed(3)} in`,
    unit: "envelope",
    code: size.code,
    page: { width, height },
    returnAddress: { ...ret, width: Math.max(1, Math.min(3.5, delivery.x - ret.x - 0.25)), height: Math.max(0.4, Math.min(1.5, delivery.y - ret.y - 0.1)) },
    delivery,
    stamp: { ...stamp, x: width - stamp.width - Math.min(0.3, width * 0.04), y: Math.min(0.3, height * 0.07) },
  };
}

export const PAPERS = [
  { id: "letter", name: "Letter", detail: "8.5 x 11 in", width: 8.5, height: 11, code: 1 },
  { id: "legal", name: "Legal", detail: "8.5 x 14 in", width: 8.5, height: 14, code: 5 },
  { id: "executive", name: "Executive", detail: "7.25 x 10.5 in", width: 7.25, height: 10.5, code: 7 },
  { id: "a4", name: "A4", detail: "210 x 297 mm", width: mm(210), height: mm(297), code: 9 },
  { id: "a5", name: "A5", detail: "148 x 210 mm", width: mm(148), height: mm(210), code: 11 },
];
// Word's margin presets.
export const MARGINS = [
  { id: "normal", name: "Normal", detail: "1 in all round", top: 1, bottom: 1, left: 1, right: 1 },
  { id: "narrow", name: "Narrow", detail: "0.5 in all round", top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 },
  { id: "moderate", name: "Moderate", detail: "1 in top and bottom, 0.75 in sides", top: 1, bottom: 1, left: 0.75, right: 0.75 },
  { id: "wide", name: "Wide", detail: "1 in top and bottom, 2 in sides", top: 1, bottom: 1, left: 2, right: 2 },
];

export function letterFormat(paper = PAPERS[0], margins = MARGINS[0]) {
  return {
    id: "letters",
    name: paper.name,
    detail: paper.detail,
    unit: "page",
    code: paper.code,
    page: { width: paper.width, height: paper.height },
    margin: { top: margins.top, right: margins.right, bottom: margins.bottom, left: margins.left },
  };
}