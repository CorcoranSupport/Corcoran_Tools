const NUMERIC = ["Gross SF", "Rooms", "Beds", "Baths", "Year built", "Total units", "Stories", "Lot sqft", "Sale price"];

export default {
  id: "numbers",
  label: "Convert numeric columns",
  description: "Turn Sale price, Gross SF, Beds, Baths, etc. into real numbers (zip codes are left as text).",
  defaultOn: true,
  run(table) {
    let changed = 0;
    for (const row of table.rows) {
      for (const c of NUMERIC) {
        const v = row[c];
        if (typeof v !== "string" || v === "") continue;
        const s = v.replace(/[$,\s]/g, "");
        if (/^-?\d+(\.\d+)?$/.test(s)) { row[c] = Number(s); changed++; }
      }
    }
    table.log.push(`numbers: ${changed} cells converted`);
  },
};
