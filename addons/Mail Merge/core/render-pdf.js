// Page model -> PDF via jsPDF (passed in, so this module has no dependency of its own).
import { BASE_FONTS } from "./formats.js";

const faceStyle = (l) => (l.bold ? (l.italic ? "bolditalic" : "bold") : l.italic ? "italic" : "normal");
export const fontKey = (l) => `${l.fontFamily}|${faceStyle(l)}`;

// jsPDF's built-in fonts only cover Windows-1252. Swap typographic characters for plain ones.
const PLAIN = { "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"', "\u2013": "-", "\u2014": "-", "\u2026": "...", "\u00a0": " ", "\u2022": "\u00b7" };
export const toPdfText = (s) => s.replace(/[\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u00a0\u2022]/g, (c) => PLAIN[c]);

function eachLine(pages, fn) {
  for (const page of pages) for (const block of page.blocks) for (const line of block.lines) fn(line, block);
}

// Font faces the pages use that a PDF does not come with; their font files have to be embedded.
export function fontsToEmbed(pages) {
  const faces = new Map();
  eachLine(pages, (l) => {
    if (!BASE_FONTS[l.fontFamily] && l.text) faces.set(fontKey(l), { key: fontKey(l), fontFamily: l.fontFamily, bold: !!l.bold, italic: !!l.italic });
  });
  return [...faces.values()];
}

// Number of lines holding characters the built-in PDF fonts cannot draw (non-Latin scripts and the like).
export function unsupportedInPdf(pages) {
  let count = 0;
  eachLine(pages, (l) => { if (BASE_FONTS[l.fontFamily] && /[^\u0000-\u00ff]/.test(toPdfText(l.text))) count++; });
  return count;
}

// embedded: [{ keys: [fontKey, ...], data: base64 TrueType file }] for every face fontsToEmbed() listed.
export function renderPdf(pages, jsPDF, embedded = []) {
  const size = (p) => [p.width * 72, p.height * 72];
  const orient = (p) => (p.width > p.height ? "landscape" : "portrait");
  const doc = new jsPDF({ unit: "pt", format: size(pages[0]), orientation: orient(pages[0]) });

  const faces = new Map();
  embedded.forEach((font, i) => {
    doc.addFileToVFS(`mm-font-${i}.ttf`, font.data);
    doc.addFont(`mm-font-${i}.ttf`, `mmfont${i}`, "normal");
    for (const key of font.keys) faces.set(key, `mmfont${i}`);
  });

  const pictures = new Map(); // the same picture on every page is stored in the file once
  pages.forEach((page, i) => {
    if (i) doc.addPage(size(page), orient(page));
    for (const img of page.images || []) {
      if (!pictures.has(img.data)) pictures.set(img.data, `mm-image-${pictures.size}`);
      doc.addImage(img.data, /^data:image\/jpe?g/i.test(img.data) ? "JPEG" : "PNG", img.x * 72, img.y * 72, img.width * 72, img.height * 72, pictures.get(img.data), "FAST");
    }
    for (const b of page.blocks) {
      const left = (b.x + b.padX) * 72, right = (b.x + b.width - b.padX) * 72;
      const innerHeight = (b.height - 2 * b.padY) * 72;
      const textHeight = b.lines.reduce((h, l) => h + l.lineHeight, 0);
      const offset = b.valign === "center" ? (innerHeight - textHeight) / 2 : b.valign === "bottom" ? innerHeight - textHeight : 0;
      let top = (b.y + b.padY) * 72 + Math.max(0, offset);
      for (const l of b.lines) {
        const lineTop = top;
        top += l.lineHeight;
        if (!l.text) continue;
        const face = faces.get(fontKey(l));
        if (face) doc.setFont(face, "normal");
        else doc.setFont((BASE_FONTS[l.fontFamily] || BASE_FONTS.Arial).pdf, faceStyle(l));
        doc.setFontSize(l.fontSize);
        doc.setTextColor(l.color || "#000000");
        const text = face ? l.text : toPdfText(l.text);
        const align = l.align === "center" || l.align === "right" ? l.align : "left";
        const x = align === "center" ? (left + right) / 2 : align === "right" ? right : left;
        const y = lineTop + l.baseline;
        doc.text(text, x, y, { align });
        if (l.underline) {
          const width = doc.getTextWidth(text);
          const start = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
          doc.setDrawColor(l.color || "#000000");
          doc.setLineWidth(l.fontSize * 0.055);
          doc.line(start, y + l.fontSize * 0.11, start + width, y + l.fontSize * 0.11);
        }
      }
    }
  });
  return doc;
}