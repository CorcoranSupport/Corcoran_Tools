import { addColumn, fixCase } from "../core/util.js";

const ENTITY = /\b(LLC|L\.L\.C\.?|INC\.?|INCORPORATED|CORP\.?|CORPORATION|COMPANY|LP|L\.P\.|LLP|LTD|TRUST|ESTATE|HOLDINGS?|PARTNERS(HIP)?|ASSOCIATES|ASSOCIATION|BANK|REALTY|PROPERTIES|DEVELOPMENT|HDFC|FUND|GROUP|ENTERPRISES?|MANAGEMENT|CITY OF|STATE OF)\b/i;

export function parseOwner(raw) {
  const name = String(raw ?? "").trim();
  if (!name) return { first: "", last: "", full: "", entity: false };
  if (ENTITY.test(name)) return { first: "", last: "", full: name, entity: true };
  let first, last;
  if (name.includes(",")) {
    const i = name.indexOf(",");
    last = name.slice(0, i).trim();
    first = name.slice(i + 1).trim();
  } else {
    const parts = name.split(" ");
    last = parts.length > 1 ? parts.pop() : "";
    first = parts.join(" ");
  }
  first = fixCase(first);
  last = fixCase(last);
  return { first, last, full: [first, last].filter(Boolean).join(" "), entity: false };
}

export default {
  id: "owners",
  label: "Split owner names",
  description: 'Turn "Last, First" into Owner First / Owner Last / Owner Full; companies and trusts are kept whole.',
  defaultOn: true,
  run(table) {
    const src = "Owner Name for Mailing";
    addColumn(table, "Owner First", src);
    addColumn(table, "Owner Last", "Owner First");
    addColumn(table, "Owner Full", "Owner Last");
    let entities = 0;
    for (const row of table.rows) {
      const o = parseOwner(row[src]);
      row["Owner First"] = o.first;
      row["Owner Last"] = o.last;
      row["Owner Full"] = o.full;
      if (o.entity) entities++;
    }
    table.log.push(`owners: ${table.rows.length} names parsed (${entities} entities kept whole)`);
  },
};
