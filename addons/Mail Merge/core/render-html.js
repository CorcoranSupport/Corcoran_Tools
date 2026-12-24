// Page model -> HTML. Used for the on-screen preview and for printing, so both come from the same markup.
import { fontCss } from "./formats.js";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const n = (v) => +v.toFixed(4);

export const PAGE_CSS = `
.mmp-page { position: relative; background: #fff; color: #000; overflow: hidden; box-sizing: border-box; }
.mmp-block { position: absolute; box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden; }
.mmp-line { white-space: pre; }
.mmp-image { position: absolute; display: block; }
.mmp-guide { position: absolute; box-sizing: border-box; border: 1px dashed #94a3b8; border-radius: 0.09in; color: #94a3b8;
  font: 600 7pt Arial, sans-serif; display: flex; align-items: center; justify-content: center; letter-spacing: 1px; }
.mmp-guide.mmp-round { border-radius: 50%; }
.mmp-guide.mmp-faint { border-color: #cbd5e1; border-radius: 0; }
.mmp-over { outline: 1.5px solid #dc2626; outline-offset: -1.5px; }
.mmp-handle { position: absolute; box-sizing: border-box; border: 1px dashed transparent; border-radius: 0.04in; cursor: move; touch-action: none; user-select: none; }
.mmp-handle:hover, .mmp-handle.mmp-moving { border-color: #7c3aed; background: rgba(124, 58, 237, .07); }
`;

const JUSTIFY = { top: "flex-start", center: "center", bottom: "flex-end" };
const COLOR = /^#[0-9a-f]{6}$/i;

function lineHtml(l) {
  const style = [
    `font-family:${fontCss(l.fontFamily)}`, `font-size:${n(l.fontSize)}pt`, `line-height:${n(l.lineHeight)}pt`,
    `font-weight:${l.bold ? 700 : 400}`, `font-style:${l.italic ? "italic" : "normal"}`, `text-align:${l.align}`,
  ];
  if (l.underline) style.push("text-decoration:underline");
  if (COLOR.test(l.color) && l.color.toLowerCase() !== "#000000") style.push(`color:${l.color}`);
  return `<div class="mmp-line" style="${esc(style.join(";"))}">${l.text ? esc(l.text) : "&nbsp;"}</div>`;
}

const role = (item, mark) => (mark && item.role ? ` data-role="${esc(item.role)}"` : "");

function blockHtml(b, flagOverflow, mark) {
  const style = [
    `left:${n(b.x)}in`, `top:${n(b.y)}in`, `width:${n(b.width)}in`, `height:${n(b.height)}in`,
    `padding:${n(b.padY)}in ${n(b.padX)}in`, `justify-content:${JUSTIFY[b.valign] || "flex-start"}`,
  ].join(";");
  return `<div class="mmp-block${flagOverflow && b.overflow ? " mmp-over" : ""}"${role(b, mark)} style="${style}">${b.lines.map(lineHtml).join("")}</div>`;
}

function guideHtml(r) {
  const cls = `mmp-guide${r.round ? " mmp-round" : ""}${r.faint ? " mmp-faint" : ""}`;
  return `<div class="${cls}" style="left:${n(r.x)}in;top:${n(r.y)}in;width:${n(r.width)}in;height:${n(r.height)}in">${esc(r.text || "")}</div>`;
}

const at = (r) => `left:${n(r.x)}in;top:${n(r.y)}in;width:${n(r.width)}in;height:${n(r.height)}in`;
const imageHtml = (i, mark) => `<img class="mmp-image"${role(i, mark)} alt="" src="${esc(i.src || i.data)}" style="${at(i)}">`;
const handleHtml = (h) => `<div class="mmp-handle" data-role="${esc(h.role)}" title="${esc(h.title || "")}" style="${at(h)}"></div>`;

// Preview only: guides are outlines ([{x, y, width, height, text?, round?, faint?}]) drawn behind the text,
// flagOverflow outlines text that does not fit in red, and handles ([{role, x, y, width, height, title?}])
// lie over the things that can be dragged - those blocks and pictures are then marked with their role.
export function pageHtml(page, { guides = [], flagOverflow = guides.length > 0, handles = [] } = {}) {
  const mark = handles.length > 0;
  return `<div class="mmp-page" style="width:${n(page.width)}in;height:${n(page.height)}in">${guides.map(guideHtml).join("")}` +
    `${(page.images || []).map((i) => imageHtml(i, mark)).join("")}${page.blocks.map((b) => blockHtml(b, flagOverflow, mark)).join("")}${handles.map(handleHtml).join("")}</div>`;
}

// A complete document sized to the paper, with no margins, one .mmp-page per printed page.
export function printDocument(pages, title = "Mail Merge") {
  const { width, height } = pages[0];
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: ${n(width)}in ${n(height)}in; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.mmp-page { break-after: page; page-break-after: always; }
.mmp-page:last-child { break-after: auto; page-break-after: auto; }
${PAGE_CSS}</style></head><body>${pages.map((p) => pageHtml(p)).join("")}</body></html>`;
}