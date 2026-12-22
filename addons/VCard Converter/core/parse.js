// vCard 2.1 / 3.0 / 4.0 parser. Pure functions, no DOM.
// parseVCards(text) -> [{ props: [{ group, name, params:{TYPE:[...],...}, raw, value }] }]
// `value` is the decoded (QP/charset) but still ESCAPED text; use splitValue/unescape for structure.

const QP_CHARSET_FALLBACK = "utf-8";

function decodeQP(str, charset) {
  const s = str.replace(/=\r?\n/g, "");
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const c = s.charCodeAt(i);
      if (c < 128) bytes.push(c);
      else for (const b of new TextEncoder().encode(s[i])) bytes.push(b);
    }
  }
  const u8 = Uint8Array.from(bytes);
  const cs = (charset || QP_CHARSET_FALLBACK).toLowerCase();
  try { return new TextDecoder(cs).decode(u8); } catch { return new TextDecoder("utf-8").decode(u8); }
}

const isQPSoftBreak = (l) => l.endsWith("=") && /^[^:]*;\s*(ENCODING=)?QUOTED-PRINTABLE/i.test(l);

// Unfold physical lines into logical lines. Handles CRLF/LF/CR, RFC folding (leading space/tab),
// and vCard 2.1 quoted-printable soft breaks (trailing "=").
export function unfold(text) {
  const phys = text.replace(/^\ufeff/, "").split(/\r\n|\n|\r/);
  const out = [];
  for (const line of phys) {
    const last = out.length - 1;
    if (last >= 0 && (line[0] === " " || line[0] === "\t")) {
      out[last] += line.slice(1);
    } else if (last >= 0 && isQPSoftBreak(out[last])) {
      out[last] = out[last].slice(0, -1) + line; // soft break
    } else {
      out.push(line);
    }
  }
  return out;
}

// Find the first ':' that is not inside a double-quoted param value.
function findColon(line) {
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (c === ":" && !q) return i;
  }
  return -1;
}

function splitParams(s) {
  const parts = [];
  let cur = "", q = false;
  for (const c of s) {
    if (c === '"') { q = !q; cur += c; }
    else if (c === ";" && !q) { parts.push(cur); cur = ""; }
    else cur += c;
  }
  parts.push(cur);
  return parts;
}

function parseLine(line) {
  const ci = findColon(line);
  if (ci < 0) return null;
  const head = line.slice(0, ci);
  let value = line.slice(ci + 1);
  const [nameRaw, ...paramParts] = splitParams(head);
  let name = nameRaw.trim();
  let group = "";
  const dot = name.lastIndexOf(".");
  if (dot >= 0) { group = name.slice(0, dot); name = name.slice(dot + 1); }
  name = name.toUpperCase();
  if (!name) return null;
  const params = {};
  const add = (k, v) => { (params[k] ||= []).push(...v.split(",").map((x) => x.replace(/^"|"$/g, "").trim()).filter(Boolean)); };
  for (const p of paramParts) {
    const eq = p.indexOf("=");
    if (eq < 0) { // vCard 2.1 bare parameter: TEL;WORK;VOICE
      const bare = p.trim().toUpperCase();
      if (!bare) continue;
      if (bare === "QUOTED-PRINTABLE" || bare === "BASE64" || bare === "B") add("ENCODING", bare);
      else add("TYPE", bare);
    } else {
      add(p.slice(0, eq).trim().toUpperCase(), p.slice(eq + 1));
    }
  }
  const enc = (params.ENCODING?.[0] || "").toUpperCase();
  const charset = params.CHARSET?.[0];
  if (enc === "QUOTED-PRINTABLE") value = decodeQP(value, charset);
  return { group, name, params, enc, value };
}

export function parseVCards(text) {
  const lines = unfold(text);
  const cards = [];
  let cur = null, depth = 0;
  for (const line of lines) {
    if (!line) continue;
    const up = line.trim().toUpperCase();
    if (up === "BEGIN:VCARD") {
      if (cur) depth++; else cur = { props: [] };
      continue;
    }
    if (up === "END:VCARD") {
      if (depth > 0) depth--;
      else if (cur) { cards.push(cur); cur = null; }
      continue;
    }
    if (!cur || depth > 0) continue; // ignore text outside cards and nested (AGENT) cards
    const p = parseLine(line);
    if (p) cur.props.push(p);
  }
  if (cur && cur.props.length) cards.push(cur); // truncated file: keep the last partial card
  return cards;
}

// Split an escaped value on an unescaped delimiter, then unescape each piece.
export function unescape(s) {
  return s.replace(/\\([nN,;:\\])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));
}
export function splitValue(s, delim) {
  const out = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) { cur += s[i] + s[i + 1]; i++; }
    else if (s[i] === delim) { out.push(cur); cur = ""; }
    else cur += s[i];
  }
  out.push(cur);
  return out.map(unescape);
}
