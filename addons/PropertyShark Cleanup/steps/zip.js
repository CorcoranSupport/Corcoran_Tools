import { fixZip, isBlank, isUsState, isZipColumn, stateColumnFor } from "../core/util.js";

export default {
  id: "zip",
  label: "Fix ZIP codes",
  description: "Put back the leading zeros Excel drops from ZIP codes (8108 becomes 08108). Owners with an address abroad are left alone.",
  defaultOn: true,
  run(table) {
    let changed = 0;
    for (const c of table.columns.filter(isZipColumn)) {
      const stateColumn = stateColumnFor(c, table.columns);
      for (const row of table.rows) {
        if (isBlank(row[c])) continue;
        // A state that is not one of the United States means a foreign address: its postal code is not a ZIP code.
        const state = stateColumn ? String(row[stateColumn] ?? "").trim() : "";
        if (state && !isUsState(state)) continue;
        const fixed = fixZip(row[c]);
        if (fixed !== row[c]) { row[c] = fixed; changed++; }
      }
    }
    table.log.push(`zip: ${changed} ZIP codes fixed`);
  },
};
