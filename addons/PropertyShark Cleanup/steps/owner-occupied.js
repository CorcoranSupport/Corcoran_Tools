import { addColumn, addrKey } from "../core/util.js";

export default {
  id: "owner-occupied",
  label: "Verify owner-occupied",
  description: "Normalize Owner Occupied to Yes/No and add Mailing Matches Property (mailing address equals the property address).",
  defaultOn: true,
  run(table) {
    addColumn(table, "Mailing Matches Property", "Owner Occupied");
    let mismatches = 0;
    for (const row of table.rows) {
      const v = String(row["Owner Occupied"] ?? "").trim().toLowerCase();
      if (v) row["Owner Occupied"] = /^(y|yes|true|1)$/.test(v) ? "Yes" : "No";
      const match = addrKey(row["Address"]) !== "" && addrKey(row["Address"]) === addrKey(row["Owner's Mailing Address"]);
      row["Mailing Matches Property"] = match ? "Yes" : "No";
      if (row["Owner Occupied"] && (row["Owner Occupied"] === "Yes") !== match) mismatches++;
    }
    table.log.push(`owner-occupied: ${mismatches} rows where the flag disagrees with the mailing address`);
  },
};
