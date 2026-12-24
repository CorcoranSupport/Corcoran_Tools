// Turn spreadsheet rows (array of arrays, first non-empty row = headers) into a recipient list,
// and guess a starting address layout from the column names.
import { fieldToken } from "./template.js";

const cell = (v) => String(v ?? "").trim();

function columnLetter(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const isZipColumn = (name) => /zip|postal/i.test(name);

export function tableFromRows(rows) {
  const data = (rows || []).filter((r) => Array.isArray(r) && r.some((v) => cell(v) !== ""));
  if (!data.length) return { columns: [], records: [] };
  const [header, ...body] = data;
  const width = Math.max(...data.map((r) => r.length));

  const columns = [];
  const index = [];
  const seen = new Map();
  for (let i = 0; i < width; i++) {
    let name = cell(header[i]).replace(/\s+/g, " ").replace(/[\u00ab\u00bb]/g, "");
    if (!name) {
      if (!body.some((r) => cell(r[i]) !== "")) continue; // empty, unnamed column
      name = `Column ${columnLetter(i)}`;
    }
    const key = name.toLowerCase();
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    columns.push(n > 1 ? `${name} (${n})` : name);
    index.push(i);
  }

  const records = body.map((r) => {
    const rec = {};
    columns.forEach((name, c) => {
      let v = cell(r[index[c]]);
      // Excel stores 07030 as the number 7030; put the leading zeros back.
      if (isZipColumn(name) && /^\d{3,4}$/.test(v)) v = v.padStart(5, "0");
      rec[name] = v;
    });
    return rec;
  });
  return { columns, records };
}

const norm = (s) => s.toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const ROLES = {
  first: [/^first( name)?$/, /^f ?name$/, /first name/, /given name/],
  last: [/^last( name)?$/, /^l ?name$/, /last name/, /surname/],
  name: [/^(full )?name$/, /full name/, /name for mailing/, /recipient/, /owner name/, /contact name/, /name/],
  address2: [/(address|street|addr)( line)? ?2$/, /^(apt|apartment|unit|suite|ste)( (number|no|num))?$/],
  address: [/^(mailing |street |home )?address( line)?( ?1)?$/, /^(home )?street( ?1)?$/, /mailing address/, /street/, /address/],
  city: [/^city$/, /city/, /town/],
  state: [/^state$/, /^st$/, /state/, /province/],
  zip: [/^zip ?(code)?$/, /zip/, /postal/],
};

function pickRoles(columns) {
  const used = new Set();
  const pick = (role) => {
    for (const re of ROLES[role]) {
      const hit = columns.find((c) => !used.has(c) && re.test(norm(c)));
      if (hit) { used.add(hit); return hit; }
    }
    return null;
  };
  const r = {};
  for (const role of ["first", "last", "address2", "address", "city", "state", "zip"]) r[role] = pick(role);
  r.name = r.first && r.last ? null : pick("name");
  return r;
}

// Lists that carry both a property address and an owner mailing address (PropertyShark) default to the mailing one.
function mailingRoles(columns) {
  const r = pickRoles(columns.filter((c) => /mail|owner/i.test(c)));
  return r.address && r.city ? r : pickRoles(columns);
}

// Suggest "name / street / city, state zip" from the column names.
export function suggestTemplate(columns) {
  const r = mailingRoles(columns);

  const t = (c) => (c ? fieldToken(c) : "");
  const join = (parts, sep = " ") => parts.filter(Boolean).join(sep);
  const nameLine = r.first && r.last ? join([t(r.first), t(r.last)]) : t(r.name) || join([t(r.first), t(r.last)]);
  const streetLine = join([t(r.address), t(r.address2)]);
  const cityLine = join([join([t(r.city), t(r.state)], ", "), t(r.zip)]);
  return [nameLine, streetLine, cityLine].filter(Boolean).join("\n");
}

// Suggest a letter greeting ("Dear «First Name»,"), or "" when no name column is recognisable.
export function suggestGreeting(columns) {
  const r = mailingRoles(columns);
  const who = r.first || r.name;
  return who ? `Dear ${fieldToken(who)},` : "";
}
