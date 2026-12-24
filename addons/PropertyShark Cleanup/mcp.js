// PropertyShark Cleanup for AI assistants. The dashboard's MCP server (Tools Dashboard/mcp) loads this
// file, named by "mcp" in addon.json, and hands over ctx.libs.XLSX and ctx.files. The cleanup itself is
// core/ and steps/, the same code the page runs.
import { STEPS, cleanup, toCSV } from "./core/cleanup.js";

const READS = [".xlsx", ".xls", ".xlsm", ".xlsb", ".csv"];

function run(args, ctx) {
  const { XLSX } = ctx.libs;
  const file = ctx.files.read(args.file, "PropertyShark export");
  if (!READS.includes(file.ext)) throw new ctx.ToolError(`${file.name} is not a spreadsheet this tool reads. Give the PropertyShark export as .xlsx, .xls or .csv.`);
  // Read as the page reads it: the first sheet, each cell as Excel shows it.
  let rows;
  try {
    const book = XLSX.read(file.bytes, { type: "buffer" });
    rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { defval: "", raw: false });
  } catch (e) {
    throw new ctx.ToolError(`${file.name} could not be read as a spreadsheet (${e.message}).`);
  }
  if (!rows.length) throw new ctx.ToolError(`${file.name} has no rows under its column names.`);

  const skip = args.skip_steps ?? [];
  const result = cleanup(rows, Object.fromEntries(skip.map((id) => [id, false])));
  const csv = (args.format ?? "xlsx") === "csv";
  let data;
  if (csv) data = "\ufeff" + toCSV(result);
  else {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(result.rows, { header: result.columns }), "Cleaned");
    data = XLSX.write(book, { type: "buffer", bookType: "xlsx" });
  }
  const saved = ctx.files.save({ name: `${file.base}-cleaned.${csv ? "csv" : "xlsx"}`, data, output: args.output, near: file.path, overwrite: args.overwrite });
  const { rowsIn, rowsOut, columnsOut } = result.stats;
  return [
    `Saved ${saved}`,
    `${rowsIn} rows in, ${rowsOut} rows and ${columnsOut} columns out, from ${file.name}.`,
    `Columns: ${result.columns.join(" | ")}`,
    `Steps run:\n${result.log.map((l) => `  ${l}`).join("\n")}`,
    skip.length ? `Steps left out: ${skip.join(", ")}.` : "",
    result.rows.length ? `First row: ${JSON.stringify(result.rows[0])}` : "",
    csv ? `Note: Excel drops the leading zeros of ZIP codes again when it opens a CSV. Use format "xlsx" if the file will be opened in Excel.` : "",
  ].filter(Boolean).join("\n");
}

export const tools = [
  {
    name: "propertyshark_cleanup",
    title: "PropertyShark Cleanup",
    description: "Clean a PropertyShark property export (.xlsx, .xls or .csv) into a mailing list and save it as a new spreadsheet. " +
      `Steps, all on unless left out with skip_steps: ${STEPS.map((s) => `${s.id} (${s.description})`).join("; ")}. ` +
      "The result is saved beside the export as <name>-cleaned.xlsx unless output says otherwise, ready to use as a mailing list.",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string", description: "Full path of the PropertyShark export." },
        skip_steps: { type: "array", items: { type: "string", enum: STEPS.map((s) => s.id) }, description: "Steps to leave out. Default: none." },
        format: { type: "string", enum: ["xlsx", "csv"], description: "xlsx (default) keeps ZIP codes as text. csv is plain text; Excel drops leading zeros when it opens one." },
        output: { type: "string", description: "Where to save: a full file path ending in .xlsx or .csv to match format, or a folder. Default: beside the export." },
        overwrite: { type: "boolean", description: "Replace a file that is already at the output path. Default false: the new file gets a number added to its name." },
      },
      required: ["file"], additionalProperties: false,
    },
    run,
  },
];