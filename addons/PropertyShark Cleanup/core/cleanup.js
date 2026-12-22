import { STEPS } from "../steps/index.js";

export { STEPS };

/**
 * rows: array of plain objects keyed by the export's header names.
 * enabled: optional { [stepId]: boolean }; steps default to their defaultOn.
 * Returns { columns, rows, log, stats } and never mutates the input rows.
 */
export function cleanup(rows, enabled = {}) {
  const columns = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!columns.includes(k)) columns.push(k);
  const table = { columns, rows: rows.map((r) => ({ ...r })), log: [] };
  for (const step of STEPS) {
    if (enabled[step.id] ?? step.defaultOn) step.run(table);
  }
  table.stats = { rowsIn: rows.length, rowsOut: table.rows.length, columnsOut: table.columns.length };
  return table;
}

export function toCSV(table) {
  const esc = (v) => {
    const s = v === undefined || v === null ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [table.columns.map(esc).join(","), ...table.rows.map((r) => table.columns.map((c) => esc(r[c])).join(","))].join("\r\n");
}
