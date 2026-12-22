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

export const addrKey = (a) => normalizeUnit(String(a ?? "")).toLowerCase().replace(/\s+/g, " ").trim();
