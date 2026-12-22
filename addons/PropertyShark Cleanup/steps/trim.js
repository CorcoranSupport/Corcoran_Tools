export default {
  id: "trim",
  label: "Trim whitespace",
  description: "Trim and collapse whitespace in every cell; treat N/A, --, and similar as blank.",
  defaultOn: true,
  run(table) {
    let changed = 0;
    for (const row of table.rows) {
      for (const c of table.columns) {
        const v = row[c];
        if (typeof v !== "string") continue;
        let n = v.replace(/\s+/g, " ").trim();
        if (/^(n\/?a|none|null|-+|\u2014)$/i.test(n)) n = "";
        if (n !== v) { row[c] = n; changed++; }
      }
    }
    table.log.push(`trim: ${changed} cells changed`);
  },
};
