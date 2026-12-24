#!/usr/bin/env node
// Optional helper. Installing an addon is just copying its folder into addons/; this wraps that.
//   node tools/addon.mjs list
//   node tools/addon.mjs add <addon-dir>    copy (or update) an addon folder into addons/
//   node tools/addon.mjs remove <folder>    delete an installed addon folder
//   node tools/addon.mjs sync               write addons/registry.json and the guide for AI agents (llms.txt,
//                                           automation.json); only needed on a plain static host
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanAddons } from "./scan.mjs";
import { writeGuide } from "./agent-guide.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const addonsDir = path.join(root, "addons");
const fail = (m) => { console.error("Error: " + m); process.exit(1); };
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const sync = () => {
  fs.writeFileSync(path.join(addonsDir, "registry.json"), JSON.stringify({ addons: scanAddons(addonsDir) }, null, 2) + "\n");
  // The guide is written for the address the site is published at ("homepage" in package.json).
  for (const problem of writeGuide(root, pkg.homepage, pkg.title)) console.warn("Guide: " + problem);
};
const [cmd, arg] = process.argv.slice(2);

switch (cmd) {
  case "list":
    for (const a of scanAddons(addonsDir)) {
      const m = JSON.parse(fs.readFileSync(path.join(addonsDir, a.path, "addon.json"), "utf8"));
      console.log(`${a.path.padEnd(26)} ${m.id}  v${m.version ?? "?"}  ${m.name}`);
    }
    break;
  case "add": {
    if (!arg) fail("usage: add <addon-dir>");
    const src = path.resolve(arg);
    if (!fs.existsSync(path.join(src, "addon.json"))) fail(`no addon.json in ${src}`);
    const m = JSON.parse(fs.readFileSync(path.join(src, "addon.json"), "utf8"));
    for (const k of ["id", "name", "entry"]) if (!m[k]) fail(`addon.json is missing "${k}"`);
    if (!fs.existsSync(path.join(src, m.entry))) fail(`entry file "${m.entry}" not found`);
    const dest = path.join(addonsDir, path.basename(src));
    if (src === dest) fail("source is already inside addons/");
    const existed = fs.existsSync(dest);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(src, dest, { recursive: true, filter: (f) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(f) });
    sync();
    console.log(`${existed ? "Updated" : "Installed"} ${m.name} -> addons/${path.basename(src)}`);
    break;
  }
  case "remove": {
    const dest = arg && path.join(addonsDir, arg);
    if (!arg || !fs.existsSync(path.join(dest, "addon.json"))) fail(`no installed addon folder "${arg}"`);
    fs.rmSync(dest, { recursive: true, force: true });
    sync();
    console.log(`Removed ${arg}`);
    break;
  }
  case "sync":
    sync();
    console.log("Wrote addons/registry.json, llms.txt and automation.json");
    break;
  default:
    fail("usage: addon.mjs list | add <dir> | remove <folder> | sync");
}