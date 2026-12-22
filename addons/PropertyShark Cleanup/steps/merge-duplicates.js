import { addColumn, isBlank } from "../core/util.js";

const OWNER_COLS = ["Owner Name for Mailing", "Owner First", "Owner Last", "Owner Full"];
const ANY_YES = ["Owner Occupied", "Mailing Matches Property"];
const OWNER_SUFFIX = { "Owner Name for Mailing": "Name", "Owner First": "First", "Owner Last": "Last", "Owner Full": "Full" };

const keyOf = (r) => (r["PropKey"] ? `pk:${r["PropKey"]}` : `bl:${r["Block & Lot"] ?? ""}|${r["Address"] ?? ""}`);

export default {
  id: "merge-duplicates",
  label: "Merge co-owners",
  description: "One row per property: extra owners become Owner 2 / Owner 3 ... columns. Owner Occupied is Yes if any owner is.",
  defaultOn: true,
  run(table) {
    const groups = new Map();
    for (const row of table.rows) {
      const k = keyOf(row);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(row);
    }
    const maxOwners = Math.max(1, ...[...groups.values()].map((g) => g.length));
    const present = OWNER_COLS.filter((c) => table.columns.includes(c));
    // Lay out new columns right after the last primary-owner column.
    let after = present.length ? present[present.length - 1] : null;
    for (let n = 2; n <= maxOwners; n++) {
      for (const c of present) {
        const name = `Owner ${n} ${OWNER_SUFFIX[c]}`;
        addColumn(table, name, after);
        after = name;
      }
    }
    const out = [];
    for (const g of groups.values()) {
      const base = { ...g[0] };
      for (const c of table.columns) {
        if (isBlank(base[c])) {
          const alt = g.find((r) => !isBlank(r[c]));
          if (alt) base[c] = alt[c];
        }
      }
      for (const c of ANY_YES) if (g.some((r) => r[c] === "Yes")) base[c] = "Yes";
      g.slice(1).forEach((r, i) => {
        for (const c of present) base[`Owner ${i + 2} ${OWNER_SUFFIX[c]}`] = r[c] ?? "";
      });
      out.push(base);
    }
    const merged = table.rows.length - out.length;
    table.rows = out;
    table.log.push(`merge-duplicates: ${merged} extra rows merged into co-owner columns (up to ${maxOwners} owners per property)`);
  },
};
