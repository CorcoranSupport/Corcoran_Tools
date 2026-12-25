#!/usr/bin/env node
// Minimal static server. /addons/registry.json is generated live from the addons/ folder,
// so copying an addon folder in and refreshing the page is all it takes. The guide for AI agents
// (/llms.txt, /automation.json) is generated live too.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanAddons } from "./scan.mjs";
import { buildGuide, guideText } from "./agent-guide.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT) || 8080;
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const types = { ".txt": "text/plain; charset=utf-8", ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".pdf": "application/pdf" };

http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (pathname === "/addons/registry.json") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ addons: scanAddons(path.join(root, "addons")) }));
    return;
  }
  if (pathname === "/llms.txt" || pathname === "/automation.json") {
    const { index } = buildGuide(path.join(root, "addons"), { siteUrl: `http://${req.headers.host}/`, title: pkg.title });
    const json = pathname.endsWith(".json");
    res.writeHead(200, { "Content-Type": json ? "application/json" : "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(json ? JSON.stringify(index, null, 2) : guideText(index));
    return;
  }
  const file = path.join(root, pathname);
  const target = file.endsWith(path.sep) ? file + "index.html" : file;
  if (!target.startsWith(root) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) { res.writeHead(404).end("Not found"); return; }
  res.writeHead(200, { "Content-Type": types[path.extname(target)] || "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(target).pipe(res);
}).listen(port, () => console.log(`Tools Dashboard at http://localhost:${port}/`));