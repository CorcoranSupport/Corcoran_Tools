export const KEEP_COLUMNS = [
  "Address", "City", "State", "Zipcode", "Owner Occupied",
  "Owner Name for Mailing", "Owner's Mailing Address", "Owner's City", "Owner's State", "Owner's Zip",
];

export default {
  id: "keep-columns",
  label: "Keep only mailing columns",
  description: "Keep Address, City, State, Zipcode, Owner Occupied and the owner name/mailing columns; purge everything else.",
  defaultOn: true,
  run(table) {
    const norm = (s) => String(s).toLowerCase().replace(/[\u2019`]/g, "'").replace(/\s+/g, " ").trim();
    const have = new Map(table.columns.map((c) => [norm(c), c]));
    const missing = [];
    const cols = [];
    for (const want of KEEP_COLUMNS) {
      // accept the "Stte" typo-style variants by falling back to exact normalized match only
      const src = have.get(norm(want));
      if (!src) { missing.push(want); continue; }
      cols.push(want);
      if (src !== want) for (const r of table.rows) r[want] = r[src];
    }
    const dropped = table.columns.filter((c) => !KEEP_COLUMNS.some((k) => norm(k) === norm(c)));
    for (const r of table.rows) for (const k of Object.keys(r)) if (!cols.includes(k)) delete r[k];
    table.columns = cols;
    table.log.push(`keep-columns: kept ${cols.length}, purged ${dropped.length}` + (missing.length ? `; MISSING in file: ${missing.join(", ")}` : ""));
  },
};
