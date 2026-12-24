#!/usr/bin/env node
// Tools Dashboard MCP server: lets an AI assistant use the dashboard's tools on this computer.
// An assistant's app starts it and talks to it over stdin/stdout (the MCP "stdio" transport):
//
//   node server.mjs           run as an MCP server
//   node server.mjs --list    print the tools it offers and stop (a quick check that it is set up)
//
// Nothing may be printed to stdout except the protocol, so console.log goes to stderr from here on.
console.log = console.error;

import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pkg = JSON.parse(fs.readFileSync(new URL("package.json", import.meta.url), "utf8"));

let sdk, host;
try {
  const [{ Server }, { StdioServerTransport }, types, { jsPDF }, { images }, { loadHost }] = await Promise.all([
    import("@modelcontextprotocol/sdk/server/index.js"), import("@modelcontextprotocol/sdk/server/stdio.js"), import("@modelcontextprotocol/sdk/types.js"),
    import("jspdf"), import("./lib/images.mjs"), import("./host.mjs"),
  ]);
  sdk = { Server, StdioServerTransport, ...types };
  host = await loadHost({ libs: { XLSX: require("xlsx"), jsPDF, images }, homepage: pkg.homepage, log: console.error });
} catch (e) {
  if (e.code !== "ERR_MODULE_NOT_FOUND" && e.code !== "MODULE_NOT_FOUND") throw e;
  console.error(`Tools Dashboard MCP: a package it needs is not installed (${e.message.split("\n")[0]}).\nOpen a terminal in this folder and run:  npm install`);
  process.exit(1);
}

if (process.argv.includes("--list")) {
  for (const t of host.list()) process.stdout.write(`${t.name}\n    ${t.description.split("\n")[0]}\n`);
  for (const a of host.addons.filter((a) => a.problem)) process.stdout.write(`\n${a.name}: tools not loaded: ${a.problem}\n`);
  process.exit(0);
}

const server = new sdk.Server(
  { name: "tools-dashboard", title: "Tools Dashboard", version: pkg.version },
  {
    capabilities: { tools: {} },
    instructions: `Office tools from the Tools Dashboard, working on files on this computer (${host.addons.filter((a) => a.tools.length).map((a) => a.name).join(", ")}). ` +
      "Give files as full paths. Each tool saves its result as a new file and never changes the file it was given. Call dashboard_tools to see what is installed.",
  },
);
server.setRequestHandler(sdk.ListToolsRequestSchema, async () => ({ tools: host.list() }));
server.setRequestHandler(sdk.CallToolRequestSchema, async (request) => host.call(request.params.name, request.params.arguments));
await server.connect(new sdk.StdioServerTransport());
console.error(`[tools-dashboard] MCP server ready: ${host.list().length} tools from ${host.addons.length} installed addons.`);