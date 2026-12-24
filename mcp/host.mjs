// The tools an AI assistant can use. Like the dashboard page, this knows nothing about any one tool:
// every installed addon whose addon.json names an "mcp" module brings its own.
//
//   addon.json   "mcp": "mcp.js"
//   mcp.js       export const tools = [{ name, title?, description, inputSchema, readOnly?, run(args, ctx) }]
//
// run() returns the text to show the assistant (or { text }), and throws ctx.ToolError for a problem the
// assistant or its user can put right. ctx = { libs: { XLSX, jsPDF, images }, files, ToolError, addon }.
// Addons carry no dependencies of their own: what a browser page would have loaded is handed to them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scanAddons } from "../tools/scan.mjs";
import { ToolError, files } from "./lib/files.mjs";
import { problemsWith } from "./lib/schema.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ADDONS_DIR = path.resolve(here, "..", "addons");
const NAME = /^[a-z][a-z0-9_]{0,63}$/;

export { ToolError };

// libs: what the tools need that a browser would have loaded: { XLSX, jsPDF, images }.
export async function loadHost({ addonsDir = ADDONS_DIR, libs = {}, homepage = "", log = () => {} } = {}) {
  const addons = [], tools = new Map([["dashboard_tools", null]]); // listed first; filled in below
  for (const { path: folder } of scanAddons(addonsDir)) {
    const dir = path.join(addonsDir, folder);
    const addon = { folder, tools: [] };
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(dir, "addon.json"), "utf8"));
      Object.assign(addon, { id: manifest.id, name: manifest.name || folder, version: manifest.version, description: manifest.description || "" });
      if (manifest.mcp) {
        const found = (await import(pathToFileURL(path.join(dir, manifest.mcp)).href)).tools;
        if (!Array.isArray(found)) throw new Error(`${manifest.mcp} does not export a "tools" list`);
        for (const tool of found) {
          if (!NAME.test(tool.name || "")) throw new Error(`tool name "${tool.name}" must be lower case letters, digits and underscores`);
          if (tools.has(tool.name)) throw new Error(`tool name "${tool.name}" is already taken`);
          if (typeof tool.run !== "function" || !tool.description || tool.inputSchema?.type !== "object") throw new Error(`tool "${tool.name}" needs a description, an inputSchema and run()`);
        }
        for (const tool of found) { tools.set(tool.name, { ...tool, addon }); addon.tools.push(tool.name); }
      }
    } catch (e) {
      addon.name ??= folder;
      addon.problem = e.message;
      log(`[tools-dashboard] ${folder}: tools not loaded: ${e.message}`);
    }
    addons.push(addon);
  }

  const about = () => {
    const lines = addons.map((a) => {
      const use = a.problem ? `Its tools could not be loaded (${a.problem}).`
        : a.tools.length ? `Tools: ${a.tools.join(", ")}.`
        : `No tools for assistants: it only works in the dashboard itself, in a web browser.`;
      return `${a.name}${a.version ? ` (v${a.version})` : ""}\n  ${a.description}\n  ${use}`;
    });
    return `The Tools Dashboard has ${addons.length} ${addons.length === 1 ? "tool" : "tools"} installed.\n\n${lines.join("\n\n")}` +
      (homepage ? `\n\nPeople use the same tools in a web browser at ${homepage}` : "") +
      `\n\nFiles are given as full paths on this computer. Every tool saves its result as a new file and leaves the file it was given untouched. ` +
      `When no output path is given, the result goes beside the input file${process.env.TOOLS_DASHBOARD_OUTPUT ? ` (here: into ${files.defaultFolder()})` : ""}, and a file that is already there is not replaced: the new one gets a number added to its name.`;
  };
  tools.set("dashboard_tools", {
    name: "dashboard_tools", title: "What the Tools Dashboard can do", readOnly: true, addon: { name: "Tools Dashboard" },
    description: "List the tools installed in the Tools Dashboard, what each one is for, and which of them can be used from here. Call this first when unsure which tool fits.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: about,
  });

  // The tools as an MCP client lists them.
  const list = () => [...tools.values()].map((t) => ({
    name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
    annotations: { title: t.title, readOnlyHint: !!t.readOnly, destructiveHint: false, idempotentHint: !!t.readOnly, openWorldHint: false },
  }));

  // -> an MCP tool result. Nothing is thrown: what went wrong is told to the assistant, so it can fix it.
  async function call(name, args) {
    const tool = tools.get(name);
    const fail = (text) => ({ content: [{ type: "text", text }], isError: true });
    if (!tool) return fail(`There is no tool called "${name}". The tools are: ${[...tools.keys()].join(", ")}.`);
    const problems = problemsWith(tool.inputSchema, args);
    if (problems.length) return fail(`${name} was not run. Fix ${problems.length === 1 ? "this" : "these"} and call it again:\n- ${problems.join("\n- ")}`);
    try {
      const result = await tool.run(args ?? {}, { libs, files, ToolError, addon: tool.addon });
      return { content: [{ type: "text", text: typeof result === "string" ? result : result.text }] };
    } catch (e) {
      if (e instanceof ToolError) return fail(e.message);
      log(`[tools-dashboard] ${name} failed:`, e);
      return fail(`${name} stopped on an unexpected error: ${e.message}. Nothing was saved.`);
    }
  }

  return { addons, list, call };
}