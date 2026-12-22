import { fixCase } from "../core/util.js";

const ENTITY = /\b(LLC|L\.L\.C\.?|INC\.?|INCORPORATED|CORP\.?|CORPORATION|CO\.?|COMPANY|LP|L\.P\.|LLP|LTD|TRUST|TRUSTEES?|ESTATE|HOLDINGS?|PARTNERS(HIP)?|ASSOCIATES|ASSOCIATION|BANK|REALTY|PROPERTIES|DEVELOPMENT|HDFC|FUND|GROUP|ENTERPRISES?|MANAGEMENT|EQUITY|CAPITAL|INVESTORS?|CITY OF|STATE OF)\b/i;
const SUFFIX = /^(JR\.?|SR\.?|II|III|IV|V|ESQ\.?|MD|PHD)$/i;
const fix = (s) => s.split(" ").map((w) => (SUFFIX.test(w) && w.length <= 3 && /^[ivIV]+$/.test(w) ? w.toUpperCase() : fixCase(w))).join(" ");

/** "Last, First M" | "LAST, FIRST" | "First Last" | "Last, First & First2" -> "First M Last". Entities untouched. */
export function formatOwnerName(raw) {
  const name = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { name: "", entity: false };
  if (ENTITY.test(name)) return { name, entity: true };
  let out;
  if (name.includes(",")) {
    const parts = name.split(",").map((p) => p.trim()).filter(Boolean);
    const last = parts[0];
    const suffixes = [];
    const given = [];
    for (const p of parts.slice(1)) (SUFFIX.test(p) ? suffixes : given).push(p);
    let first = given.join(" ");
    // trailing suffix inside the given part: "John Jr"
    const w = first.split(" ");
    while (w.length > 1 && SUFFIX.test(w[w.length - 1])) suffixes.unshift(w.pop());
    first = w.join(" ");
    out = [first, last, ...suffixes].filter(Boolean).join(" ");
  } else {
    out = name;
  }
  return { name: fix(out), entity: false };
}

export default {
  id: "owner-name",
  label: "Owner name as First Last",
  description: 'Rewrite Owner Name for Mailing as "First Last" (from "Last, First", ALL CAPS, etc.); companies and trusts are left as-is.',
  defaultOn: true,
  run(table) {
    const col = "Owner Name for Mailing";
    let changed = 0, entities = 0;
    for (const row of table.rows) {
      const o = formatOwnerName(row[col]);
      if (o.entity) entities++;
      if (o.name !== row[col]) { row[col] = o.name; changed++; }
    }
    table.log.push(`owner-name: ${changed} names rewritten (${entities} company/trust names left as-is)`);
  },
};
