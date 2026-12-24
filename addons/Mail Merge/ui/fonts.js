// Fonts on this computer: which ones exist (for the font list) and their files (to embed in a PDF).
import { BASE_FONTS } from "../core/formats.js";
import { embeddableFont } from "../core/sfnt.js";

// Checked one by one against what is installed; only the ones found are offered.
export const COMMON_FONTS = [
  "Aptos", "Arial Black", "Arial Narrow", "Bahnschrift", "Baskerville Old Face", "Bell MT", "Bodoni MT", "Book Antiqua", "Bookman Old Style",
  "Bradley Hand ITC", "Brush Script MT", "Calibri", "Calibri Light", "Californian FB", "Calisto MT", "Cambria", "Candara", "Castellar", "Centaur",
  "Century", "Century Gothic", "Century Schoolbook", "Comic Sans MS", "Consolas", "Constantia", "Cooper Black", "Copperplate Gothic Bold",
  "Copperplate Gothic Light", "Corbel", "Edwardian Script ITC", "Elephant", "Engravers MT", "Footlight MT Light", "Franklin Gothic Book",
  "Franklin Gothic Medium", "Freestyle Script", "French Script MT", "Gabriola", "Garamond", "Georgia", "Gill Sans MT", "Goudy Old Style",
  "Harrington", "High Tower Text", "Impact", "Ink Free", "Kunstler Script", "Lucida Bright", "Lucida Calligraphy", "Lucida Console",
  "Lucida Handwriting", "Lucida Sans", "Lucida Sans Unicode", "Microsoft Sans Serif", "Mistral", "Modern No. 20", "Monotype Corsiva",
  "MV Boli", "Old English Text MT", "Palace Script MT", "Palatino Linotype", "Papyrus", "Perpetua", "Perpetua Titling MT", "Rockwell",
  "Script MT Bold", "Segoe Print", "Segoe Script", "Segoe UI", "Sitka Text", "Sylfaen", "Tahoma", "Trebuchet MS", "Tw Cen MT", "Verdana",
  "Vivaldi", "Vladimir Script",
  // macOS
  "American Typewriter", "Avenir", "Avenir Next", "Baskerville", "Chalkboard", "Copperplate", "Didot", "Futura", "Geneva", "Gill Sans",
  "Helvetica", "Helvetica Neue", "Hoefler Text", "Menlo", "Optima", "Palatino", "Snell Roundhand", "Zapfino",
];

const sorted = (names) => [...new Set(names)].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));

// A font is installed when text set in it measures differently from the generic fallbacks.
export function installedFonts(candidates = COMMON_FONTS) {
  const ctx = document.createElement("canvas").getContext("2d");
  const sample = "mmmmmmmmmmlli WQ@ 1234567890";
  const width = (font) => { ctx.font = `72px ${font}`; return ctx.measureText(sample).width; };
  const generic = ["monospace", "sans-serif", "serif"].map((g) => [g, width(g)]);
  const found = candidates.filter((name) => generic.some(([g, w]) => Math.abs(width(`"${name}", ${g}`) - w) > 0.01));
  return sorted([...Object.keys(BASE_FONTS), ...found]);
}

export const canListFonts = () => typeof window.queryLocalFonts === "function";

let asked = null; // Promise<FontData[]>, shared so the browser only asks for permission once
function localFonts() {
  if (!canListFonts()) return Promise.reject(new Error("unsupported"));
  if (!asked) asked = window.queryLocalFonts().catch((e) => { asked = null; throw e; });
  return asked;
}

// Every font family installed here. The browser asks the user for permission the first time.
export async function allFonts() {
  const fonts = await localFonts();
  return sorted([...Object.keys(BASE_FONTS), ...fonts.map((f) => f.family)]);
}

const isBold = (style) => /\b(bold|black|heavy)\b/i.test(style) && !/semi|demi/i.test(style);
const isItalic = (style) => /italic|oblique/i.test(style);
const isPlain = (style) => /^(regular|normal|book|roman|italic|oblique|bold|bold italic|bold oblique)$/i.test(style.trim());

// The installed face closest to what a line asks for (a family without a bold cut falls back to its regular one).
function closest(candidates, face) {
  const score = (f) => (isBold(f.style) === face.bold ? 4 : 0) + (isItalic(f.style) === face.italic ? 2 : 0) + (isPlain(f.style) ? 1 : 0);
  return [...candidates].sort((a, b) => score(b) - score(a))[0];
}

function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const files = new Map(); // postscriptName -> base64 | null

// faces: [{ key, fontFamily, bold, italic }] (from fontsToEmbed).
// Returns { embedded: [{ keys, data }], missing: [family, ...], reason } - missing fonts cannot go into a PDF here.
export async function fontFiles(faces) {
  let fonts;
  try {
    fonts = await localFonts();
  } catch (e) {
    const reason = e.message === "unsupported" ? "this browser cannot read font files (Chrome and Edge can)" : "permission to read this computer's fonts was not given";
    return { embedded: [], missing: sorted(faces.map((f) => f.fontFamily)), reason };
  }
  const embedded = new Map();
  const missing = [];
  for (const face of faces) {
    const family = fonts.filter((f) => f.family.toLowerCase() === face.fontFamily.toLowerCase());
    const pick = family.length ? closest(family, face) : null;
    if (!pick) { missing.push(face.fontFamily); continue; }
    if (!files.has(pick.postscriptName)) {
      let data = null;
      try {
        const font = embeddableFont(new Uint8Array(await (await pick.blob()).arrayBuffer()), { postscriptName: pick.postscriptName, fullName: pick.fullName });
        if (font) data = base64(font);
      } catch { /* unreadable font file */ }
      files.set(pick.postscriptName, data);
    }
    const data = files.get(pick.postscriptName);
    if (!data) { missing.push(face.fontFamily); continue; }
    if (!embedded.has(pick.postscriptName)) embedded.set(pick.postscriptName, { keys: [], data });
    embedded.get(pick.postscriptName).keys.push(face.key);
  }
  return { embedded: [...embedded.values()], missing: sorted(missing), reason: missing.length ? "the font file is in a format a PDF cannot hold, or the font is not installed on this computer" : "" };
}
