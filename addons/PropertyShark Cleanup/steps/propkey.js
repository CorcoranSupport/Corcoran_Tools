import { addColumn } from "../core/util.js";

export default {
  id: "propkey",
  label: "Extract PropKey",
  description: "Add a PropKey column parsed from the property report URL (used to merge co-owners).",
  defaultOn: true,
  run(table) {
    addColumn(table, "PropKey");
    let n = 0;
    for (const row of table.rows) {
      const m = /propkey=(\d+)/i.exec(String(row["See property report"] ?? ""));
      row["PropKey"] = m ? m[1] : "";
      if (m) n++;
    }
    table.log.push(`propkey: ${n}/${table.rows.length} rows have a PropKey`);
  },
};
