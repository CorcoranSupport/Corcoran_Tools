import { isBlank } from "../core/util.js";

export default {
  id: "drop-empty",
  label: "Drop empty columns",
  description: "Remove columns that have no values in any row.",
  defaultOn: true,
  run(table) {
    const keep = table.columns.filter((c) => table.rows.some((r) => !isBlank(r[c])));
    const dropped = table.columns.filter((c) => !keep.includes(c));
    table.columns = keep;
    table.log.push(`drop-empty: dropped ${dropped.length ? dropped.join(", ") : "no columns"}`);
  },
};
