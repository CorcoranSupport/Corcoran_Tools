// vCard contacts -> flat CSV rows. Pure functions, no DOM.
import { parseVCards, splitValue, unescape } from "./parse.js";

export const DEFAULTS = { flattenStructured: true, includeCustom: true, includePhotoData: false };

const IGNORED_TYPES = new Set(["INTERNET", "VOICE", "PREF", "X400", "TEXT", "MSG"]);
const titleCase = (s) => s.toLowerCase().replace(/(^|[\s_\-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

// Apple label "_$!<Mobile>!$_" -> "Mobile"
const cleanLabel = (v) => unescape(v).replace(/^_\$!<(.*)>!\$_$/, "$1").trim();

// Type text for a typed property: "Home, Fax". TYPE params win; else Apple group label (item1.X-ABLabel).
function typeLabel(prop, groupLabels) {
  const types = (prop.params.TYPE || []).map((t) => t.toUpperCase()).filter((t) => !IGNORED_TYPES.has(t));
  const uniq = [...new Set(types)].map(titleCase);
  const g = prop.group && groupLabels[prop.group.toLowerCase()];
  return (uniq.length ? uniq : g ? [g] : []).join(", ");
}

const MULTI = {
  TEL: "Phone", EMAIL: "Email", URL: "Website", IMPP: "Instant Message", ADR: "Address",
  "X-SOCIALPROFILE": "Social Profile", RELATED: "Related", "X-ABRELATEDNAMES": "Related Name", "X-ABDATE": "Date",
  LABEL: "Address Label", LANG: "Language", TZ: "Time Zone", GEO: "Geo", MEMBER: "Member", CALURI: "Calendar URI", CALADRURI: "Calendar Request URI", FBURL: "Free/Busy URL",
};
const SIMPLE = {
  FN: "Display Name", NICKNAME: "Nickname", BDAY: "Birthday", ANNIVERSARY: "Anniversary", GENDER: "Gender",
  TITLE: "Job Title", ROLE: "Role", NOTE: "Notes", CATEGORIES: "Categories", REV: "Last Revised", UID: "UID",
  PRODID: "Product ID", KIND: "Kind", MAILER: "Mailer", SORT: "Sort String", "SORT-STRING": "Sort String", CLASS: "Class", VERSION: "vCard Version",
  "PHONETIC-FIRST-NAME": "Phonetic First Name", "PHONETIC-LAST-NAME": "Phonetic Last Name",
};
const BINARY = new Set(["PHOTO", "LOGO", "SOUND", "KEY"]);

function cleanValue(name, v) {
  if (name === "TEL") return v.replace(/^tel:/i, "");
  if (name === "EMAIL") return v.replace(/^mailto:/i, "");
  return v;
}

function binaryValue(prop, opt) {
  const v = prop.value.trim(); const b64len = v.replace(/\s+/g, "").length;
  if (/^(https?|ftp|file):/i.test(v) || /^cid:/i.test(v)) return v; // linked, not embedded
  const type = (prop.params.TYPE?.[0] || (v.match(/^data:([^;,]+)/i)?.[1] || "").split("/").pop() || "").toLowerCase();
  if (opt.includePhotoData) {
    if (/^data:/i.test(v)) return v;
    const mime = type ? (type.includes("/") ? type : "image/" + type.replace("jpg", "jpeg")) : "image/jpeg";
    return `data:${mime};base64,${v.replace(/\s+/g, "")}`;
  }
  return `Yes (embedded${type ? " " + type : ""}, ${Math.round((b64len * 3) / 4 / 1024)} KB)`;
}

export function contactToRow(card, options = {}) {
  const opt = { ...DEFAULTS, ...options };
  const row = {};
  const counts = {};
  const put = (col, value) => {
    if (value === undefined || value === null || String(value).trim() === "") return;
    let key = col, n = (counts[col] = (counts[col] || 0) + 1);
    if (n > 1) key = `${col} ${n}`;
    row[key] = value;
  };
  const putJoined = (col, value) => { // repeated simple fields are joined, nothing is dropped
    if (value === undefined || value === null || String(value).trim() === "") return;
    row[col] = row[col] ? row[col] + "; " + value : value;
  };

  // Apple-style group labels: item1.X-ABLabel:_$!<Other>!$_
  const groupLabels = {};
  const consumedLabels = new Set();
  for (const p of card.props) if (p.group && p.name === "X-ABLABEL") groupLabels[p.group.toLowerCase()] = cleanLabel(p.value);

  const names = card.props.filter((p) => p.name === "N");
  const orgs = card.props.filter((p) => p.name === "ORG");
  let first = "", last = "";
  if (names.length) {
    const [fam, giv, mid, pre, suf] = splitValue(names[0].value, ";").map((s) => s.trim());
    // Additional names (v3 allows comma-separated lists) are kept as space-joined text.
    const j = (s) => (s || "").split(/\s*,\s*/).join(" ");
    if (opt.flattenStructured) {
      put("First Name", j(giv)); put("Middle Name", j(mid)); put("Last Name", j(fam)); put("Prefix", j(pre)); put("Suffix", j(suf));
    } else put("Name", splitValue(names[0].value, ";").join(";"));
    first = j(giv); last = j(fam);
    for (const extra of names.slice(1)) putJoined("Name (extra)", splitValue(extra.value, ";").filter(Boolean).join(" "));
  }

  const fn = card.props.find((p) => p.name === "FN");
  let display = fn ? unescape(fn.value).trim() : "";
  if (!display) display = [splitValue(names[0]?.value || "", ";")[3], first, splitValue(names[0]?.value || "", ";")[2], last].filter(Boolean).join(" ").trim();
  if (!display && orgs[0]) display = splitValue(orgs[0].value, ";")[0] || "";
  if (!display) display = card.props.find((p) => p.name === "EMAIL")?.value || "";
  if (!display) display = cleanValue("TEL", card.props.find((p) => p.name === "TEL")?.value || "");
  // N missing but FN present: derive first/last so name columns are never empty.
  if (!names.length && display && opt.flattenStructured && !orgs.some((o) => splitValue(o.value, ";")[0] === display)) {
    const w = display.split(/\s+/);
    put("First Name", w.length > 1 ? w.slice(0, -1).join(" ") : w[0]);
    if (w.length > 1) put("Last Name", w[w.length - 1]);
  }
  put("Display Name", display);

  for (const p of card.props) {
    const name = p.name;
    if (name === "N" || name === "FN" || name === "X-ABLABEL") continue;
    if (name === "VERSION") continue;
    if (name.startsWith("X-") && !opt.includeCustom && !MULTI[name]) continue;
    if (name === "ORG") {
      const parts = splitValue(p.value, ";");
      if (opt.flattenStructured) { putJoined("Company", parts[0]); putJoined("Department", parts.slice(1).filter(Boolean).join(" / ")); }
      else putJoined("Company", parts.filter(Boolean).join("; "));
    } else if (name === "ADR") {
      const n = (counts.Address = (counts.Address || 0) + 1);
      const base = `Address ${n}`;
      const [po, ext, street, city, region, zip, country, ...rest] = splitValue(p.value, ";").map((s) => s.trim());
      const set = (k, v) => { if (v) row[`${base} ${k}`] = v; };
      set("Type", typeLabel(p, groupLabels));
      if (opt.flattenStructured) {
        set("Street", street); set("Extended", ext); set("PO Box", po); set("City", city);
        set("State", region); set("Postal Code", zip); set("Country", country); set("Extra", rest.filter(Boolean).join(" "));
      } else set("Full", [street, ext, po, city, region, zip, country].filter(Boolean).join(", "));
    } else if (MULTI[name]) {
      const val = cleanValue(name, unescape(p.value));
      if (String(val).trim() === "") continue;
      const n = (counts[MULTI[name]] = (counts[MULTI[name]] || 0) + 1);
      const t = typeLabel(p, groupLabels);
      if (t) row[`${MULTI[name]} ${n} Type`] = t;
      row[`${MULTI[name]} ${n} Value`] = val;
    } else if (BINARY.has(name)) {
      putJoined(titleCase(name), binaryValue(p, opt));
    } else if (SIMPLE[name]) {
      const v = name === "CATEGORIES" || name === "NICKNAME" ? splitValue(p.value, ",").join(", ") : name === "GENDER" ? splitValue(p.value, ";").filter(Boolean).join(" ") : unescape(p.value);
      putJoined(SIMPLE[name], v);
      if (name === "BDAY" && p.params["X-APPLE-OMIT-YEAR"]) { /* year is a placeholder; value kept verbatim */ }
    } else {
      // Unknown / custom property (X-..., vendor, etc.): keep it, named after the property.
      putJoined(name.startsWith("X-") ? name : titleCase(name), unescape(p.value));
    }
  }
  return row;
}

const PRIORITY = [
  "Display Name", "First Name", "Middle Name", "Last Name", "Prefix", "Suffix", "Name", "Nickname", "Company", "Department", "Job Title", "Role",
  "Phone", "Email", "Address", "Website", "Instant Message", "Social Profile", "Birthday", "Anniversary", "Gender", "Categories", "Notes",
];
function rank(h) {
  for (let i = 0; i < PRIORITY.length; i++) if (h === PRIORITY[i] || h.startsWith(PRIORITY[i] + " ")) return i;
  return PRIORITY.length + (h.startsWith("X-") ? 1 : 0);
}

export function orderColumns(rows) {
  const seen = new Map();
  for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) seen.set(k, seen.size);
  const num = (h) => Number(h.match(/ (\d+)(?: |$)/)?.[1] || 0);
  return [...seen.keys()].sort((a, b) => rank(a) - rank(b) || num(a) - num(b) || seen.get(a) - seen.get(b));
}

export function convert(text, options = {}) {
  const cards = parseVCards(text);
  const rows = cards.map((c) => contactToRow(c, options));
  return { cards, rows, columns: orderColumns(rows) };
}

export function toCSV(columns, rows) {
  const esc = (v) => {
    const s = v === undefined || v === null ? "" : String(v);
    return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const out = [columns.map(esc).join(",")];
  for (const r of rows) out.push(columns.map((c) => esc(r[c])).join(","));
  return out.join("\r\n");
}
