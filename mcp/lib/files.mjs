// Files for the tools: where an input is, and where a result goes. A tool never changes the file it was
// given; results are new files, and an existing file is not written over unless that was asked for.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// A problem the assistant or its user can put right. Its message is shown to the assistant as it is.
export class ToolError extends Error {}

const MAX_BYTES = 300 * 1024 * 1024;

// The full path that was meant. A Windows path given to a server running under Linux (WSL) is found on
// /mnt, and the other way round.
export function resolvePath(given, what = "file") {
  let s = String(given ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
  if (!s) throw new ToolError(`No ${what} path was given.`);
  if (s === "~" || /^~[\\/]/.test(s)) s = path.join(os.homedir(), s.slice(1));
  const drive = s.match(/^([A-Za-z]):[\\/](.*)$/), mount = s.match(/^\/mnt\/([a-z])\/(.*)$/);
  if (process.platform !== "win32" && drive) s = `/mnt/${drive[1].toLowerCase()}/${drive[2].replace(/\\/g, "/")}`;
  if (process.platform === "win32" && mount) s = `${mount[1].toUpperCase()}:\\${mount[2].replace(/\//g, "\\")}`;
  if (!path.isAbsolute(s)) throw new ToolError(`"${given}" is not a full path. Give the whole path of the ${what}, for example C:\\Users\\name\\Documents\\list.xlsx.`);
  return path.normalize(s);
}

const stat = (p) => { try { return fs.statSync(p); } catch { return null; } };

// -> { path, name, base (name without its ending), ext (".xlsx", lower case), dir, bytes }
export function readInput(given, what = "file") {
  const full = resolvePath(given, what), info = stat(full);
  if (!info) throw new ToolError(`There is no ${what} at ${full}. Check the path.`);
  if (info.isDirectory()) throw new ToolError(`${full} is a folder, not a ${what}.`);
  if (info.size > MAX_BYTES) throw new ToolError(`${full} is too large (${Math.round(info.size / 1048576)} MB; the limit is ${MAX_BYTES / 1048576} MB).`);
  const parsed = path.parse(full);
  return { path: full, name: parsed.base, base: parsed.name, ext: parsed.ext.toLowerCase(), dir: parsed.dir, bytes: fs.readFileSync(full) };
}

export const isFolder = (given) => !!stat(resolvePath(given, "folder"))?.isDirectory();

// The files directly inside a folder (not in its subfolders), by name.
export function listFolder(given) {
  const full = resolvePath(given, "folder");
  if (!stat(full)?.isDirectory()) throw new ToolError(`There is no folder at ${full}.`);
  return fs.readdirSync(full, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.join(full, d.name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

// Where results go when the tool was not given a file to put them beside: the folder set for this
// server, else the Downloads folder (where the dashboard's own downloads go), else the home folder.
export function defaultFolder(env = process.env) {
  if (env.TOOLS_DASHBOARD_OUTPUT) return resolvePath(env.TOOLS_DASHBOARD_OUTPUT, "output folder");
  const downloads = path.join(os.homedir(), "Downloads");
  return stat(downloads)?.isDirectory() ? downloads : os.homedir();
}

function unused(target) {
  if (!stat(target)) return target;
  const { dir, name, ext } = path.parse(target);
  for (let n = 2; ; n++) {
    const next = path.join(dir, `${name} (${n})${ext}`);
    if (!stat(next)) return next;
  }
}

// Save a result and return where it went.
//   name      the file name the tool would use ("contacts-labels.pdf")
//   output    where the caller asked for it: a file path with the same ending, or a folder
//   near      a path whose folder is used when output is not given (the input file)
//   overwrite replace a file that is already there, instead of saving as "name (2)"
export function saveOutput({ name, data, output, near, overwrite = false }, env = process.env) {
  let target;
  if (output) {
    const full = resolvePath(output, "output");
    const folder = /[\\/]$/.test(String(output).trim()) || stat(full)?.isDirectory();
    if (!folder && path.extname(full).toLowerCase() !== path.extname(name).toLowerCase()) {
      throw new ToolError(`The output path must be a folder or a file ending in ${path.extname(name)} (got ${full}).`);
    }
    target = folder ? path.join(full, name) : full;
  } else {
    target = path.join(env.TOOLS_DASHBOARD_OUTPUT || !near ? defaultFolder(env) : path.dirname(near), name);
  }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!overwrite) target = unused(target);
    fs.writeFileSync(target, typeof data === "string" ? data : Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength));
  } catch (e) {
    throw new ToolError(`Could not save ${target}: ${e.code === "EBUSY" || e.code === "EPERM" ? "the file is open in another program or the folder cannot be written to" : e.message}.`);
  }
  return target;
}

export const files = { read: readInput, save: saveOutput, resolve: resolvePath, isFolder, list: listFolder, defaultFolder };
