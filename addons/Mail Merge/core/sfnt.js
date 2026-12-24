// Just enough of the TrueType/OpenType container format to hand a PDF writer one usable font file:
// tell the flavours apart, and pull a single face out of a collection (.ttc, e.g. Cambria).

const TRUETYPE = [0x00010000, 0x74727565]; // 1.0, 'true'
const CFF = 0x4f54544f; // 'OTTO'
const COLLECTION = 0x74746366; // 'ttcf'

const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

// "truetype" | "cff" | "collection" | "unknown"
export function fontKind(bytes) {
  if (!bytes || bytes.length < 12) return "unknown";
  const tag = view(bytes).getUint32(0);
  return TRUETYPE.includes(tag) ? "truetype" : tag === CFF ? "cff" : tag === COLLECTION ? "collection" : "unknown";
}

function tables(v, offset) {
  const count = v.getUint16(offset + 4);
  return Array.from({ length: count }, (_, i) => {
    const at = offset + 12 + i * 16;
    return { at, tag: v.getUint32(at), offset: v.getUint32(at + 8), length: v.getUint32(at + 12) };
  });
}

const NAME = 0x6e616d65; // 'name'

// The names a face goes by: { family, style, full, postscript }.
function faceNames(bytes, offset) {
  const v = view(bytes);
  const table = tables(v, offset).find((t) => t.tag === NAME);
  const out = {};
  if (!table) return out;
  const count = v.getUint16(table.offset + 2), strings = table.offset + v.getUint16(table.offset + 4);
  const wanted = { 1: "family", 2: "style", 4: "full", 6: "postscript" };
  for (let i = 0; i < count; i++) {
    const at = table.offset + 6 + i * 12;
    const platform = v.getUint16(at), key = wanted[v.getUint16(at + 6)];
    const length = v.getUint16(at + 8), start = strings + v.getUint16(at + 10);
    if (!key || start + length > bytes.length) continue;
    let s = "";
    if (platform === 1) for (let k = 0; k < length; k++) s += String.fromCharCode(bytes[start + k]);
    else for (let k = 0; k + 1 < length; k += 2) s += String.fromCharCode(v.getUint16(start + k));
    if (s && (!out[key] || platform === 3)) out[key] = s; // prefer the Windows (Unicode) entry
  }
  return out;
}

const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

// Pull one face out of a collection as a standalone font file.
// wanted: { postscriptName?, fullName? } - falls back to the first face when nothing matches.
export function extractFace(bytes, wanted = {}) {
  const v = view(bytes);
  const offsets = Array.from({ length: v.getUint32(8) }, (_, i) => v.getUint32(12 + i * 4));
  const offset = offsets.find((o) => same(faceNames(bytes, o).postscript, wanted.postscriptName))
    ?? offsets.find((o) => same(faceNames(bytes, o).full, wanted.fullName))
    ?? offsets[0];
  const list = tables(v, offset);
  const header = 12 + list.length * 16;
  const size = list.reduce((n, t) => n + ((t.length + 3) & ~3), header);
  const out = new Uint8Array(size);
  out.set(bytes.subarray(offset, offset + header));
  const ov = view(out);
  let at = header;
  list.forEach((t, i) => {
    out.set(bytes.subarray(t.offset, t.offset + t.length), at);
    ov.setUint32(12 + i * 16 + 8, at);
    at += (t.length + 3) & ~3;
  });
  return out;
}

// A font file a PDF writer can embed (TrueType outlines), or null when this one is not usable.
export function embeddableFont(bytes, wanted) {
  let kind = fontKind(bytes);
  if (kind === "collection") { bytes = extractFace(bytes, wanted); kind = fontKind(bytes); }
  return kind === "truetype" ? bytes : null;
}
