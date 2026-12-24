// Turn spreadsheet rows (array of arrays, first non-empty row = headers) into a recipient list,
// and guess a starting address layout from the column names.
import { fieldToken } from "./template.js";

const cell = (v) => String(v ?? "").trim();

function columnLetter(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// ---- ZIP codes ---------------------------------------------------------------------------------------
// Excel keeps 08108 as the number 8108, so a ZIP code loses its leading zeros on the way in.

const ZIP_NAME = /zip/i, POSTAL_NAME = /postal|post ?code/i;
// Columns that hold ZIP / postal codes, going by their name.
export const isZipColumn = (name) => ZIP_NAME.test(String(name)) || POSTAL_NAME.test(String(name));

// A ZIP code the way it should read: 8108 -> 08108, 8108-1234 -> 08108-1234, 8108.0 -> 08108.
// usOnly (the column is sure to hold US codes) also takes forms that could be a foreign postal code:
// a ZIP+4 that lost its hyphen (81081234 -> 08108-1234) and one starting with three digits (601-1234 -> 00601-1234).
// Anything that does not look like a US ZIP code comes back as it was, only trimmed.
export function fixZip(value, { usOnly = true } = {}) {
  const v = String(value ?? "").trim().replace(/^(\d+)\.0+$/, "$1"); // a number that arrived as 8108.0
  if (/^\d{3,5}$/.test(v)) return v.padStart(5, "0");
  const plus4 = v.match(usOnly ? /^(\d{3,5})\s*-\s*(\d{4})$/ : /^(\d{4,5})\s*-\s*(\d{4})$/);
  if (plus4) return `${plus4[1].padStart(5, "0")}-${plus4[2]}`;
  if (usOnly && /^\d{7,9}$/.test(v)) return `${v.padStart(9, "0").slice(0, 5)}-${v.padStart(9, "0").slice(5)}`;
  return v;
}

const US_STATES = new Set(("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY " +
  "PR VI GU AS MP AA AE AP ALABAMA ALASKA ARIZONA ARKANSAS CALIFORNIA COLORADO CONNECTICUT DELAWARE FLORIDA GEORGIA HAWAII IDAHO ILLINOIS INDIANA IOWA KANSAS KENTUCKY LOUISIANA MAINE " +
  "MARYLAND MASSACHUSETTS MICHIGAN MINNESOTA MISSISSIPPI MISSOURI MONTANA NEBRASKA NEVADA OHIO OKLAHOMA OREGON PENNSYLVANIA TENNESSEE TEXAS UTAH VERMONT VIRGINIA WASHINGTON WISCONSIN WYOMING").split(" ")
  .concat(["NEW HAMPSHIRE", "NEW JERSEY", "NEW MEXICO", "NEW YORK", "NORTH CAROLINA", "NORTH DAKOTA", "RHODE ISLAND", "SOUTH CAROLINA", "SOUTH DAKOTA", "WEST VIRGINIA", "DISTRICT OF COLUMBIA", "PUERTO RICO"]));
// "NJ", "n.j." or "New Jersey": a state (or territory, or military post office) of the United States.
export const isUsState = (v) => US_STATES.has(String(v ?? "").toUpperCase().replace(/[^A-Z ]/g, "").replace(/\s+/g, " ").trim());

const stem = (name, words) => String(name).toLowerCase().replace(/['\u2019]/g, "").replace(words, " ").replace(/[^a-z0-9]+/g, " ").trim();
const STATE_WORD = /\b(state|province|region|st)\b/i;
// The state column that belongs to a ZIP column ("Owner's Zip" -> "Owner's State"), else the only state column there is.
export function stateColumnFor(zipColumn, columns) {
  const states = columns.filter((c) => STATE_WORD.test(c) && !isZipColumn(c));
  const want = stem(zipColumn, /zip ?code|zip\s*\+\s*4|zip|postal ?code|post ?code|postal/g);
  return states.find((c) => stem(c, /\b(state|province|region|st)\b/g) === want) || (states.length === 1 ? states[0] : null);
}

// -> (column, value, record) => the cell as it should be kept, whether read from the file or typed in the
// list. ZIP columns get their zeros back - unless the row's state column says the address is abroad, where
// the postal code is not a ZIP code and nothing may be added to it. Only a column called "zip" is trusted
// to hold nothing but US codes; a "postal code" column gets the cautious rules (see fixZip).
export function cellTidier(columns) {
  const zips = new Map(columns.filter(isZipColumn).map((c) => [c, { state: stateColumnFor(c, columns), usOnly: ZIP_NAME.test(c) }]));
  return (column, value, record = {}) => {
    const rule = zips.get(column), text = String(value ?? "");
    if (!rule) return text;
    const state = rule.state ? String(record[rule.state] ?? "").trim() : "";
    return state && !isUsState(state) ? text.trim() : fixZip(text, { usOnly: rule.usOnly });
  };
}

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

  const tidy = cellTidier(columns);
  const records = body.map((r) => {
    const rec = {};
    columns.forEach((name, c) => {
      rec[name] = cell(r[index[c]]);
    });
    for (const name of columns) rec[name] = tidy(name, rec[name], rec);
    return rec;
  });
  return { columns, records };
}

// ---- looking the list over and correcting it ---------------------------------------------------------

// A copy of the list as loaded, kept to show what was changed and to undo it.
export const copyRecords = (records) => records.map((r) => ({ ...r }));

const same = (a, b) => String(a ?? "") === String(b ?? "");

// How many cells differ from the list as it was loaded.
export function countEdits(records, original, columns) {
  let n = 0;
  records.forEach((r, i) => { for (const c of columns) if (!same(r[c], original[i]?.[c])) n++; });
  return n;
}
export const isEdited = (records, original, row, column) => !same(records[row]?.[column], original[row]?.[column]);

// The rows (as positions in the list) with the text in any cell; every row for an empty search.
export function findRows(records, columns, query) {
  const q = String(query ?? "").trim().toLowerCase();
  const all = records.map((_, i) => i);
  return q ? all.filter((i) => columns.some((c) => String(records[i][c] ?? "").toLowerCase().includes(q))) : all;
}

// Back to spreadsheet rows, column names first.
export const rowsFromTable = (columns, records) => [[...columns], ...records.map((r) => columns.map((c) => String(r[c] ?? "")))];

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