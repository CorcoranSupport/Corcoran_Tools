import { addColumn, normalizeUnit } from "../core/util.js";

const UNIT_RE = /^(.*?)[\s,]*#\s*([A-Za-z0-9\-]+)\s*$/;

export default {
  id: "address",
  label: "Split street & unit",
  description: "Upper-case unit numbers (#6a -> #6A) and add Street and Unit columns from Address.",
  defaultOn: true,
  run(table) {
    addColumn(table, "Street", "Address");
    addColumn(table, "Unit", "Street");
    let units = 0;
    for (const row of table.rows) {
      for (const c of ["Address", "Owner's Mailing Address"]) {
        if (typeof row[c] === "string") row[c] = normalizeUnit(row[c]);
      }
      const m = UNIT_RE.exec(String(row["Address"] ?? ""));
      row["Street"] = m ? m[1] : row["Address"] ?? "";
      row["Unit"] = m ? m[2] : "";
      if (m) units++;
    }
    table.log.push(`address: ${units} units split out`);
  },
};
