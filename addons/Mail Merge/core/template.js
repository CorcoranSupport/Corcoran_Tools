// Merge templates. A template is a list of lines, each { text, ...formatting }.
// A field is written like Word shows it: «Column Name». Everything else is literal text.

const FIELD_RE = /\u00ab([^\u00ab\u00bb\r\n]+)\u00bb/g;

export const fieldToken = (name) => `\u00ab${name}\u00bb`;

const textOf = (lines) => (typeof lines === "string" ? lines : (lines || []).map((l) => l.text).join("\n"));

export function templateFields(lines) {
  const names = new Set();
  for (const m of textOf(lines).matchAll(FIELD_RE)) names.add(m[1].trim());
  return [...names];
}

function lookup(record, name) {
  if (Object.hasOwn(record, name)) return record[name];
  const want = name.trim().toLowerCase();
  const key = Object.keys(record).find((k) => k.trim().toLowerCase() === want);
  return key === undefined ? "" : record[key];
}

// Fields in the template that are not columns of the recipient list.
export function unknownFields(lines, columns) {
  const have = new Set(columns.map((c) => c.trim().toLowerCase()));
  return templateFields(lines).filter((f) => !have.has(f.toLowerCase()));
}

// An empty field leaves stray spaces and separators behind ("«City», «State»" -> ", NY"); tidy those.
function tidy(line) {
  return line
    .replace(/\s+/g, " ")
    .replace(/ ([,;:.])/g, "$1")
    .replace(/([,;:])(?:\s*[,;:])+/g, "$1")
    .replace(/^[\s,;:]+|[\s,;:]+$/g, "");
}

// Merge one record into the template. Returns the paragraphs to print, each keeping its formatting
// plus `p`, its paragraph number (a paragraph that is later wrapped keeps one number for all its lines).
// Like Word's address block, a line whose fields all came up empty is dropped - along with any text
// typed on it, so "Apt «Unit»" or "c/o «Care Of»" does not print a dangling "Apt" or "c/o".
// What the user typed to position the text is kept: spaces at the start of a line push it right and
// blank lines push what follows down. Blank lines at the very bottom do nothing and are dropped.
// With no record (null) the lines come back as typed, fields and all: the layout before a list is chosen.
export function mergeLines(lines, record) {
  const out = [];
  for (const source of lines || []) {
    const raw = String(source.text ?? "").replace(/[\r\n]+/g, " ").trimEnd();
    let fields = 0, empty = 0;
    const merged = !record ? raw : raw.replace(FIELD_RE, (_, name) => {
      const value = String(lookup(record, name.trim()) ?? "").trim();
      fields++;
      if (!value) empty++;
      return value;
    });
    if (!fields) { out.push({ ...source, text: raw }); continue; }
    if (empty === fields) continue;
    const indent = raw.match(/^\s*/)[0];
    // A cell can itself hold several lines (Alt+Enter in Excel).
    for (const part of merged.split(/\r\n?|\n/)) {
      const text = empty ? tidy(part) : part.trim();
      if (text) out.push({ ...source, text: indent + text });
    }
  }
  while (out.length && !out[out.length - 1].text.trim()) out.pop();
  out.forEach((line, p) => (line.p = p));
  return out;
}

// True when merging produced nothing from the record itself (a blank spreadsheet row).
export function isBlankMerge(lines, record) {
  const fields = templateFields(lines);
  if (!fields.length) return false;
  return fields.every((f) => !String(lookup(record, f) ?? "").trim());
}