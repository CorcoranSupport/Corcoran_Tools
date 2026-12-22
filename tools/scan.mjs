// Finds installed addons: every folder in addons/ that contains an addon.json.
// Folders starting with "_" or "." are ignored (rename a folder to "_name" to disable it).
import fs from "node:fs";
import path from "node:path";

export function scanAddons(addonsDir) {
  return fs.readdirSync(addonsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !/^[_.]/.test(d.name) && fs.existsSync(path.join(addonsDir, d.name, "addon.json")))
    .map((d) => ({ path: d.name }))
    .sort((a, b) => a.path.localeCompare(b.path));
}
