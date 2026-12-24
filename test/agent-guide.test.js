// The guide for AI agents (llms.txt, automation.json): built from each addon's automation file.
// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildGuide, guideText, toPlaywright } from "../tools/agent-guide.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// A site with the given addons: { folder: { manifest, automation?, source? } }.
function site(addons) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-guide-"));
  for (const [folder, { manifest, automation, source = "" }] of Object.entries(addons)) {
    fs.mkdirSync(path.join(dir, folder));
    fs.writeFileSync(path.join(dir, folder, "addon.json"), JSON.stringify({ entry: "index.js", ...manifest, ...(automation && { automation: "automation.json" }) }));
    fs.writeFileSync(path.join(dir, folder, "index.js"), source);
    if (automation) fs.writeFileSync(path.join(dir, folder, "automation.json"), JSON.stringify(automation));
  }
  return dir;
}
const SOURCE = `<input type="file" data-ref="input"><select data-ref="size"></select><input data-ref="name"><input type="checkbox" id="keep">
  <div data-ref="text"></div><button data-ref="go">Go</button><button>Save all</button><div class="msg" data-ref="status"></div>`;
const GUIDE = {
  summary: "Turns a list into a thing.",
  controls: [
    { id: "list", kind: "file", selector: '[data-ref="input"]', does: "The list." },
    { id: "size", kind: "select", selector: '[data-ref="size"]', does: "The size.", values: ["a", "b"] },
    { id: "name", kind: "input", selector: '[data-ref="name"]', does: "The name." },
    { id: "keep", kind: "checkbox", selector: "#keep", does: "Keep it." },
    { id: "text", kind: "editor", selector: '[data-ref="text"]', does: "The text." },
    { id: "go", kind: "button", selector: '[data-ref="go"]', does: "Makes it.", when: "a list is loaded" },
    { id: "save", kind: "button", text: "Save all", does: "Saves it." },
    { id: "status", kind: "output", selector: '.msg[data-ref="status"]', does: "What happened." },
  ],
  recipes: [{ goal: "The thing", steps: [
    { upload: "list", what: "path of the list" }, { wait: "status", until: "Loaded" }, { select: "size", value: "b" }, { select: "size", label: "Big" },
    { fill: "name", what: "a name" }, { check: "keep" }, { uncheck: "keep" }, { type: "text", value: ["Dear «Name»,", "", "Hello"] }, { read: "status", what: "the count" },
    { click: "go", note: "takes a moment" }, { click: "save", downloads: "thing.pdf" },
  ] }],
  notes: ["Close only when done."],
};

test("puts every addon's controls into one guide", () => {
  const dir = site({ "My Tool": { manifest: { id: "my-tool", name: "My Tool", version: "1.2.0", description: "Short." }, automation: GUIDE, source: SOURCE }, Plain: { manifest: { id: "plain", name: "Plain", description: "Nothing written." } }, _Off: { manifest: { id: "off", name: "Off" } } });
  const { index, problems } = buildGuide(dir, { siteUrl: "https://example.org/tools", title: "Tools" });
  assert.deepEqual(problems, []);
  assert.deepEqual(index.tools.map((t) => t.id), ["my-tool", "plain"]); // a folder starting with _ is switched off
  const tool = index.tools[0];
  assert.deepEqual([tool.url, tool.container, tool.ready], ["https://example.org/tools/#my-tool", '[data-addon="my-tool"]', '[data-addon="my-tool"][data-state="ready"]']);
  assert.equal(tool.controls[0].selector, '[data-addon="my-tool"] [data-ref="input"]'); // selectors come out whole
  assert.deepEqual([tool.controls[6].text, tool.controls[6].selector], ["Save all", undefined]);
  assert.equal(index.tools[1].controls, undefined);

  const text = guideText(index);
  assert.match(text, /^# Tools\n\n> Tools that run entirely in the visitor's browser/);
  assert.match(text, /The same information as data: https:\/\/example\.org\/tools\/automation\.json/);
  // for browsers that cannot keep downloads or click what is out of sight
  assert.equal(index.host.saved.selector, "a[data-saved]");
  assert.ok(text.includes("as a hidden link, `[data-addon=\"<id>\"] a[data-saved]`, newest last."));
  assert.ok(text.includes("document.querySelectorAll('[data-addon=\"<id>\"] a[data-saved]')"));
  assert.ok(text.includes('scrollIntoView({ block: "center" })'));
  for (const line of [
    "### My Tool (`my-tool`)", "- Open: https://example.org/tools/#my-tool", '- Ready when this matches: `[data-addon="my-tool"][data-state="ready"]`',
    '- `list` (file): `[data-ref="input"]`. The list.', '- `size` (select): `[data-ref="size"]`. The size. Values: `a`, `b`.',
    '- `go` (button): `[data-ref="go"]`. Makes it. Available when a list is loaded.', '- `save` (button): the button with the text "Save all". Saves it.',
    "To get: The thing", "1. Set `list` to <path of the list>.", '2. Wait until `status` contains "Loaded".', "3. In `size`, select `b`.", "4. In `size`, select the option labelled `Big`.",
    "5. Fill `name` with <a name>.", "6. Check `keep`.", "7. Uncheck `keep`.", "8. Type into `text`, one line each: `Dear «Name», /  / Hello`.", "9. Read `status` for the count.",
    "10. Click `go`. (takes a moment)", "11. Click `save`. The browser downloads thing.pdf.", "- Close only when done.",
    "### Plain (`plain`)", "No list of controls has been written for this tool. Open it and work from what is on the screen.",
  ]) assert.ok(text.includes(line + "\n") || text.endsWith(line), line);
  assert.match(text, /## Example\n\nThe first job of My Tool, as a Playwright script/);
});

test("a recipe as Playwright code", () => {
  const { index } = buildGuide(site({ T: { manifest: { id: "my-tool", name: "My Tool" }, automation: GUIDE, source: SOURCE } }), { siteUrl: "http://localhost:8080/" });
  const code = toPlaywright(index.tools[0], index.tools[0].recipes[0]).split("\n");
  assert.deepEqual(code.slice(code.indexOf('await page.goto("http://localhost:8080/#my-tool");')), [
    'await page.goto("http://localhost:8080/#my-tool");',
    `const tool = page.locator('[data-addon="my-tool"][data-state="ready"]');`,
    "await tool.waitFor();",
    `await tool.locator('[data-ref="input"]').setInputFiles("<path of the list>");`,
    `await tool.locator('.msg[data-ref="status"]').filter({ hasText: "Loaded" }).waitFor();`,
    `await tool.locator('[data-ref="size"]').selectOption("b");`,
    `await tool.locator('[data-ref="size"]').selectOption({ label: "Big" });`,
    `await tool.locator('[data-ref="name"]').fill("<a name>");`,
    `await tool.locator('[data-ref="name"]').dispatchEvent("change");`,
    'await tool.locator("#keep").setChecked(true);',
    'await tool.locator("#keep").setChecked(false);',
    `await tool.locator('[data-ref="text"]').click();`,
    'await page.keyboard.press("ControlOrMeta+A");',
    'await page.keyboard.press("Delete");',
    'for (const [i, line] of ["Dear «Name»,","","Hello"].entries()) {',
    '  if (i) await page.keyboard.press("Enter");',
    "  await page.keyboard.insertText(line);",
    "}",
    `console.log(await tool.locator('.msg[data-ref="status"]').innerText());`,
    "// takes a moment",
    `await tool.locator('[data-ref="go"]').click();`,
    'await download(() => tool.getByRole("button", { name: "Save all", exact: true }).click()); // thing.pdf',
    "await browser.close();",
    "",
  ]);
});

test("says what is wrong with an addon's automation file", () => {
  const bad = {
    controls: [
      { id: "list", kind: "file", selector: '[data-ref="gone"]', does: "The list." },
      { id: "list", kind: "upload", selector: '[data-ref="input"]', does: "Again." },
      { id: "go", kind: "button", does: "No way to find it." },
      { id: "save", kind: "output", text: "Save all" },
    ],
    recipes: [{ goal: "The thing", steps: [{ click: "nope" }, { type: "go", value: "x" }, { wait: "go" }, { click: "go", fill: "go" }, { upload: "list" }] }, { goal: "Nothing" }],
  };
  const { problems } = buildGuide(site({ Bad: { manifest: { id: "bad", name: "Bad" }, automation: bad, source: SOURCE }, Broken: { manifest: { id: "broken", name: "Broken", automation: "missing.json" } } }), { siteUrl: "http://x/" });
  for (const want of [
    "Bad: automation file has no summary",
    'Bad: control "list" uses "gone", which is nowhere in the addon\'s code',
    'Bad: control "list" is listed twice',
    'Bad: control "list" has kind "upload"; the kinds are file, button, select, input, checkbox, editor, output',
    'Bad: control "go" needs a selector or a text, one of the two',
    'Bad: control "save" does not say what it does',
    'Bad: control "save": only a button can be found by its text',
    'Bad: recipe "The thing", step 1: there is no control "nope"',
    'Bad: recipe "The thing", step 2: cannot type a button ("go")',
    'Bad: recipe "The thing", step 3: wait needs "until", the text to wait for',
    'Bad: recipe "The thing", step 4: needs exactly one of click, upload, select, fill, type, check, uncheck, wait, read',
    'Bad: recipe "The thing", step 5: upload needs a value or "what"',
    "Bad: a recipe needs a goal and steps",
  ]) assert.ok(problems.includes(want), `${want}\n  got: ${problems.join("\n       ")}`);
  assert.ok(problems.some((p) => p.startsWith("Broken: missing.json cannot be read")));
});

test("the installed addons: nothing to fix, and the published guide is up to date", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const { index, problems } = buildGuide(path.join(root, "addons"), { siteUrl: pkg.homepage, title: pkg.title });
  assert.deepEqual(problems, []);
  assert.ok(index.tools.length > 0);
  // Both files are written by `node tools/addon.mjs sync`; a static host serves them as they are.
  const stale = "run `node tools/addon.mjs sync` to bring the published guide up to date";
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "automation.json"), "utf8")), index, stale);
  assert.equal(fs.readFileSync(path.join(root, "llms.txt"), "utf8"), guideText(index), stale);
});
