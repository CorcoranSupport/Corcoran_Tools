// VCard Convert Tool for AI assistants. The dashboard's MCP server (Tools Dashboard/mcp) loads this file,
// named by "mcp" in addon.json, and hands over ctx.files. The conversion itself is core/, the same code
// the page runs.
import { convert, toCSV } from "./core/convert.js";
import { decodeBytes } from "./core/decode.js";

function run(args, ctx) {
  const files = args.files.map((f) => ctx.files.read(f, "vCard file"));
  const text = files.map((f) => decodeBytes(f.bytes)).join("\n");
  const { rows, columns } = convert(text, { flattenStructured: args.split_names_and_addresses ?? true, includeCustom: args.include_custom_fields ?? true, includePhotoData: args.include_photos ?? false });
  if (!rows.length) throw new ctx.ToolError(`No contacts were found in ${files.map((f) => f.name).join(", ")}. A vCard file holds blocks that start with BEGIN:VCARD.`);
  const saved = ctx.files.save({ name: `${files[0].base}_converted.csv`, data: "\ufeff" + toCSV(columns, rows), output: args.output, near: files[0].path, overwrite: args.overwrite });
  return [
    `Saved ${saved}`,
    `${rows.length} ${rows.length === 1 ? "contact" : "contacts"} and ${columns.length} columns from ${files.length === 1 ? files[0].name : `${files.length} files`}.`,
    `Columns: ${columns.join(" | ")}`,
    `First contact: ${JSON.stringify(Object.fromEntries(Object.entries(rows[0]).filter(([, v]) => v !== "" && v != null).map(([k, v]) => [k, String(v).length > 80 ? String(v).slice(0, 77) + "..." : v])))}`,
  ].join("\n");
}

export const tools = [
  {
    name: "vcard_to_csv",
    title: "vCard to CSV",
    description: "Convert vCard contact files (.vcf, versions 2.1, 3.0 and 4.0, as exported by phones, Outlook, Google and iCloud) into one CSV spreadsheet, one row per contact, keeping every field. " +
      "Several files are combined into one CSV. The result is saved beside the first file as <name>_converted.csv unless output says otherwise.",
    inputSchema: {
      type: "object",
      properties: {
        files: { type: "array", minItems: 1, items: { type: "string" }, description: "Full paths of the .vcf files." },
        split_names_and_addresses: { type: "boolean", description: "Give the parts of names, addresses and organisations their own columns (first name, last name, street, city, state, zip, company, department, ...). Default true." },
        include_custom_fields: { type: "boolean", description: "Keep custom fields (those starting with X-). Default true." },
        include_photos: { type: "boolean", description: "Keep embedded photos as data in a column. Default false: it makes the file very large." },
        output: { type: "string", description: "Where to save: a full file path ending in .csv, or a folder. Default: beside the first vCard file." },
        overwrite: { type: "boolean", description: "Replace a file that is already at the output path. Default false: the new file gets a number added to its name." },
      },
      required: ["files"], additionalProperties: false,
    },
    run,
  },
];