export default {
  id: "dates",
  label: "ISO dates",
  description: "Convert Sale date from MM/DD/YYYY to YYYY-MM-DD.",
  defaultOn: true,
  run(table) {
    let changed = 0;
    for (const row of table.rows) {
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(row["Sale date"] ?? ""));
      if (!m) continue;
      row["Sale date"] = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
      changed++;
    }
    table.log.push(`dates: ${changed} sale dates converted`);
  },
};
