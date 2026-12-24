// Shared helpers for cleanup steps.

export const isBlank = (v) => v === undefined || v === null || String(v).trim() === "";

export function addColumn(table, name, after) {
  if (table.columns.includes(name)) return;
  const i = after ? table.columns.indexOf(after) : -1;
  if (i >= 0) table.columns.splice(i + 1, 0, name);
  else table.columns.push(name);
}

export function titleCase(s) {
  return s
    .toLowerCase()
    .replace(/(^|[\s\-'.])([a-z])/g, (_, p, c) => p + c.toUpperCase())
    .replace(/\bMc([a-z])/g, (_, c) => "Mc" + c.toUpperCase());
}

// Only re-case when the value is entirely upper- or lower-case; leave mixed case alone.
export function fixCase(s) {
  if (!/[a-z]/.test(s) || !/[A-Z]/.test(s)) return /[A-Za-z]/.test(s) ? titleCase(s) : s;
  return s;
}

// "#6a" at the end of an address -> "#6A"
export function normalizeUnit(addr) {
  return String(addr).replace(/#\s*([A-Za-z0-9\-]+)\s*$/, (_, u) => "#" + u.toUpperCase());
}

// ---- ZIP codes. Excel keeps 08108 as the number 8108, so the leading zeros are lost in the export. ----
export const isZipColumn = (name) => /zip/i.test(String(name));

// A ZIP code the way it should read: 8108 -> 08108, 8108-1234 -> 08108-1234, 8108.0 -> 08108, and a ZIP+4
// that lost its hyphen, 81081234 -> 08108-1234. Anything that does not look like a US ZIP code is only trimmed.
export function fixZip(value) {
  const v = String(value ?? "").trim().replace(/^(\d+)\.0+$/, "$1");
  if (/^\d{3,5}$/.test(v)) return v.padStart(5, "0");
  const plus4 = v.match(/^(\d{3,5})\s*-\s*(\d{4})$/);
  if (plus4) return `${plus4[1].padStart(5, "0")}-${plus4[2]}`;
  if (/^\d{7,9}$/.test(v)) return `${v.padStart(9, "0").slice(0, 5)}-${v.padStart(9, "0").slice(5)}`;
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

export const addrKey = (a) => normalizeUnit(String(a ?? "")).toLowerCase().replace(/\s+/g, " ").trim();