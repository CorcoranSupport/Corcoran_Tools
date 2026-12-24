// The guide for AI agents and scripts that drive the site with a browser (Playwright, Puppeteer, a
// browsing agent). The site has no server, so "its API" is the page itself: which element to set a file
// on, which button to click, what to wait for, what gets downloaded.
//
// Like the dashboard, this knows nothing about any one tool. Each addon describes its own controls in a
// file named by "automation" in its addon.json; this puts them together into
//   llms.txt          the guide as text, for an agent to read
//   automation.json   the same as data
// tools/serve.mjs serves both live; `node tools/addon.mjs sync` writes them for a static host.
//
// An addon's automation file:
//   { "summary": "...",
//     "controls": [{ "id", "kind", "selector" | "text", "does", "values"?, "when"? }],
//     "recipes":  [{ "goal", "steps": [{ "<action>": "<control id>", ... }] }],
//     "notes":    ["..."] }
// Selectors are CSS, relative to the tool's own container. A control found by "text" is a button with
// exactly that visible text (for tools whose markup has nothing better to hold on to).
import fs from "node:fs";
import path from "node:path";
import { scanAddons } from "./scan.mjs";

// What each kind of control is, and how a browser operates it.
export const KINDS = {
  file: "A file input, usually hidden. Set the files on it directly; do not click it (Playwright setInputFiles, Puppeteer uploadFile, CDP DOM.setFileInputFiles).",
  button: "Click it.",
  select: "A drop-down or list. Choose an option by its value, or by its visible label where the guide says so.",
  input: "A text or number box. Fill it, then fire its change event (or press Tab) so the page takes the value.",
  checkbox: "A checkbox or radio button. Check or uncheck it.",
  editor: "A text box made of lines (contenteditable). Click it, select all, type; Enter starts a new line.",
  output: "Text the page writes. Read it; never type into it.",
};

// The actions a recipe step can take, and the kinds of control each one fits.
const ACTIONS = {
  click: ["button", "checkbox"], upload: ["file"], select: ["select"], fill: ["input"], type: ["editor"],
  check: ["checkbox"], uncheck: ["checkbox"], wait: Object.keys(KINDS), read: Object.keys(KINDS),
};

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
// A string as JavaScript source; single quotes where that saves escaping every double quote in a selector.
const quoted = (s) => (/"/.test(s) && !/['\\\n]/.test(s) ? `'${s}'` : JSON.stringify(String(s)));

// Every .js file of an addon, as one text: where its selectors have to come from.
function sourceOf(dir) {
  let text = "";
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (/^(node_modules|test|parked|data|\.git)$/.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) text += sourceOf(full);
    else if (/\.m?js$/.test(entry.name) && entry.name !== "mcp.js") text += fs.readFileSync(full, "utf8") + "\n";
  }
  return text;
}

// The names a selector relies on: [attr="value"] values, #ids and .classes.
const selectorNames = (selector) => [...selector.matchAll(/\[[\w-]+[~|^$*]?=["']?([^"'\]]+)["']?\]|#([\w-]+)|\.([\w-]+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);

function checkAddon(folder, guide, source) {
  const problems = [], say = (text) => problems.push(`${folder}: ${text}`);
  const controls = new Map();
  if (!guide.summary) say("automation file has no summary");
  for (const c of guide.controls || []) {
    const at = `control "${c.id}"`;
    if (!c.id) { say("a control has no id"); continue; }
    if (controls.has(c.id)) say(`${at} is listed twice`);
    controls.set(c.id, c);
    if (!KINDS[c.kind]) say(`${at} has kind "${c.kind}"; the kinds are ${Object.keys(KINDS).join(", ")}`);
    if (!c.does) say(`${at} does not say what it does`);
    if (!c.selector === !c.text) say(`${at} needs a selector or a text, one of the two`);
    if (c.text && c.kind !== "button") say(`${at}: only a button can be found by its text`);
    // A selector the addon's code no longer contains has gone stale.
    for (const name of c.selector ? selectorNames(c.selector) : [c.text]) {
      if (!source.includes(name)) say(`${at} uses "${name}", which is nowhere in the addon's code`);
    }
  }
  if (!controls.size) say("automation file lists no controls");
  for (const recipe of guide.recipes || []) {
    const at = `recipe "${recipe.goal}"`;
    if (!recipe.goal || !recipe.steps?.length) { say("a recipe needs a goal and steps"); continue; }
    recipe.steps.forEach((step, i) => {
      const actions = Object.keys(step).filter((k) => ACTIONS[k]);
      if (actions.length !== 1) return say(`${at}, step ${i + 1}: needs exactly one of ${Object.keys(ACTIONS).join(", ")}`);
      const action = actions[0], control = controls.get(step[action]);
      if (!control) return say(`${at}, step ${i + 1}: there is no control "${step[action]}"`);
      if (!ACTIONS[action].includes(control.kind)) say(`${at}, step ${i + 1}: cannot ${action} a ${control.kind} ("${control.id}")`);
      if (action === "wait" && !step.until) say(`${at}, step ${i + 1}: wait needs "until", the text to wait for`);
      if (action === "select" && step.value === undefined && step.label === undefined && !step.what) say(`${at}, step ${i + 1}: select needs a value, a label or "what"`);
      if (["fill", "type", "upload"].includes(action) && step.value === undefined && !step.what) say(`${at}, step ${i + 1}: ${action} needs a value or "what"`);
    });
  }
  return problems;
}

// -> { index, problems }. index is automation.json; problems are things to fix in an addon's automation file.
export function buildGuide(addonsDir, { siteUrl = "", title = "Tools Dashboard" } = {}) {
  const site = siteUrl.replace(/\/*$/, "/");
  const tools = [], problems = [];
  for (const { path: folder } of scanAddons(addonsDir)) {
    const dir = path.join(addonsDir, folder);
    let manifest;
    try { manifest = readJson(path.join(dir, "addon.json")); } catch (e) { problems.push(`${folder}: addon.json cannot be read (${e.message})`); continue; }
    const container = `[data-addon="${manifest.id}"]`;
    const tool = {
      id: manifest.id, name: manifest.name, version: manifest.version, description: manifest.description || "",
      url: `${site}#${manifest.id}`, container, ready: `${container}[data-state="ready"]`,
    };
    if (manifest.automation) {
      try {
        const guide = readJson(path.join(dir, manifest.automation));
        problems.push(...checkAddon(folder, guide, sourceOf(dir)));
        Object.assign(tool, {
          summary: guide.summary || "",
          controls: (guide.controls || []).map((c) => ({ ...c, ...(c.selector && { selector: `${container} ${c.selector}` }) })),
          recipes: guide.recipes || [],
          notes: guide.notes || [],
        });
      } catch (e) {
        problems.push(`${folder}: ${manifest.automation} cannot be read (${e.message})`);
      }
    }
    tools.push(tool);
  }
  const index = {
    title, site, guide: `${site}llms.txt`,
    about: "Tools that run entirely in the visitor's browser. There is no server-side API and no login: to use a tool, drive the page with a browser. Files are read in the page and are not uploaded anywhere; results arrive as browser downloads.",
    open: "Load a tool's url and wait for its ready selector. Selectors are CSS; every tool's controls sit inside its container.",
    kinds: KINDS,
    host: {
      clear: { selector: ".modal-clear", does: "Inside a tool's container: resets the tool to how it starts. Needs two clicks (the second confirms). Not every tool has it." },
      close: { selector: ".close-modal", does: "Inside a tool's container: closes the tool and returns to the list of tools. Some tools forget their file when closed, so close only when the job is done." },
      saved: { selector: "a[data-saved]", does: "Inside a tool's container: one hidden link for each file the tool has saved, newest last, kept until the tool is closed or cleared (the last 10, up to 100 MB). Its download attribute is the file name, data-size the size in bytes, data-saved a number that goes up by one with every file, and href a blob: address that can be fetched from inside the page. For browsers that cannot keep downloads." },
      cards: { selector: "[data-open]", does: "On the front page: one button per tool; its data-open attribute is the tool's id." },
    },
    tools,
  };
  return { index, problems };
}

// ---- as Playwright code -----------------------------------------------------------------------------
// One recipe as a runnable Playwright script. Values the agent must supply appear as "<...>" strings.
const relative = (tool, control) => control.selector.slice(tool.container.length + 1);
const locate = (tool, control) => (control.text
  ? `tool.getByRole("button", { name: ${quoted(control.text)}, exact: true })`
  : `tool.locator(${quoted(relative(tool, control))})`);
const supplied = (step) => (step.value !== undefined ? step.value : `<${step.what}>`); // "<...>": the agent fills it in

export function toPlaywright(tool, recipe) {
  const control = (id) => tool.controls.find((c) => c.id === id);
  const lines = [
    `// ${tool.name}: ${recipe.goal}`,
    `import { chromium } from "playwright";`,
    ``,
    `const browser = await chromium.launch();`,
    `const page = await browser.newPage({ acceptDownloads: true });`,
    `// Runs something that makes the page download a file, and saves the file in the current folder.`,
    `const download = async (trigger) => {`,
    `  const [file] = await Promise.all([page.waitForEvent("download"), trigger()]);`,
    `  await file.saveAs(file.suggestedFilename());`,
    `  console.log("saved", file.suggestedFilename());`,
    `};`,
    ``,
    `await page.goto(${quoted(tool.url)});`,
    `const tool = page.locator(${quoted(tool.ready)});`,
    `await tool.waitFor();`,
  ];
  for (const step of recipe.steps) {
    const action = Object.keys(step).find((k) => ACTIONS[k]), at = locate(tool, control(step[action]));
    const run = (call) => lines.push(step.downloads ? `await download(() => ${call}); // ${step.downloads}` : `await ${call};`);
    if (step.note) lines.push(`// ${step.note}`);
    if (action === "click") run(`${at}.click()`);
    else if (action === "upload") run(`${at}.setInputFiles(${JSON.stringify(supplied(step))})`);
    else if (action === "select") lines.push(`await ${at}.selectOption(${step.label !== undefined ? `{ label: ${quoted(step.label)} }` : quoted(supplied(step))});`);
    else if (action === "fill") lines.push(`await ${at}.fill(${quoted(supplied(step))});`, `await ${at}.dispatchEvent("change");`);
    else if (action === "check" || action === "uncheck") lines.push(`await ${at}.setChecked(${action === "check"});`);
    else if (action === "wait") lines.push(`await ${at}.filter({ hasText: ${quoted(step.until)} }).waitFor();`);
    else if (action === "read") lines.push(`console.log(await ${at}.innerText());`);
    else if (action === "type") {
      lines.push(
        `await ${at}.click();`,
        `await page.keyboard.press("ControlOrMeta+A");`,
        `await page.keyboard.press("Delete");`,
        `for (const [i, line] of ${JSON.stringify([].concat(supplied(step)))}.entries()) {`,
        `  if (i) await page.keyboard.press("Enter");`,
        `  await page.keyboard.insertText(line);`,
        `}`,
      );
    }
  }
  lines.push(`await browser.close();`);
  return lines.join("\n") + "\n";
}

// ---- as text ----------------------------------------------------------------------------------------
const code = (s) => "`" + String(s) + "`";

// Run in the page: the newest file a tool saved, as { name, base64 }. For browsers that cannot keep downloads.
export const SAVED_SNIPPET = `(async () => { const a = [...document.querySelectorAll('[data-addon="<id>"] a[data-saved]')].at(-1); const bytes = new Uint8Array(await (await fetch(a.href)).arrayBuffer()); let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return { name: a.download, base64: btoa(s) }; })()`;

function stepText(tool, step) {
  const action = Object.keys(step).find((k) => ACTIONS[k]), id = code(step[action]);
  const value = step.value !== undefined ? code(Array.isArray(step.value) ? step.value.join(" / ") : step.value) : `<${step.what}>`;
  const text = {
    click: `Click ${id}.`,
    upload: `Set ${id} to ${value}.`,
    select: step.label !== undefined ? `In ${id}, select the option labelled ${code(step.label)}.` : `In ${id}, select ${value}.`,
    fill: `Fill ${id} with ${value}.`,
    type: `Type into ${id}, one line each: ${value}.`,
    check: `Check ${id}.`, uncheck: `Uncheck ${id}.`,
    wait: `Wait until ${id} contains "${step.until}".`,
    read: `Read ${id}${step.what ? ` for ${step.what}` : ""}.`,
  }[action];
  return text + (step.downloads ? ` The browser downloads ${step.downloads}.` : "") + (step.note ? ` (${step.note})` : "");
}

function toolText(tool) {
  const out = [`### ${tool.name} (${code(tool.id)})`, ``, tool.summary || tool.description, ``, `- Open: ${tool.url}`, `- Ready when this matches: ${code(tool.ready)}`];
  if (!tool.controls) {
    out.push(``, `No list of controls has been written for this tool. Open it and work from what is on the screen.`);
    return out.join("\n");
  }
  out.push(``, `Controls (selectors are inside ${code(tool.container)}):`, ``);
  for (const c of tool.controls) {
    const find = c.text ? `the button with the text "${c.text}"` : code(relative(tool, c));
    const extra = [c.values && `Values: ${Array.isArray(c.values) ? c.values.map(code).join(", ") : c.values}.`, c.when && `Available when ${c.when}.`].filter(Boolean).join(" ");
    out.push(`- ${code(c.id)} (${c.kind}): ${find}. ${c.does}${extra ? " " + extra : ""}`);
  }
  for (const recipe of tool.recipes) {
    out.push(``, `To get: ${recipe.goal}`, ``, ...recipe.steps.map((s, i) => `${i + 1}. ${stepText(tool, s)}`));
  }
  if (tool.notes.length) out.push(``, `Notes:`, ``, ...tool.notes.map((n) => `- ${n}`));
  return out.join("\n");
}

// llms.txt: the whole guide as one text file.
export function guideText(index) {
  // The example is taken from the tool with the most jobs written out.
  const withRecipe = index.tools.filter((t) => t.recipes?.length).sort((a, b) => b.recipes.length - a.recipes.length)[0];
  return [
    `# ${index.title}`,
    ``,
    `> ${index.about}`,
    ``,
    `This file is for AI agents and scripts that operate the site through a browser they control (Playwright, Puppeteer, a browsing agent). It lists every tool, the page elements that work it, and the steps for common jobs. The same information as data: ${index.site}automation.json`,
    ``,
    `## How to drive the site`,
    ``,
    `- Site: ${index.site}`,
    `- Each tool has its own address, the site address followed by # and the tool's id. Loading it opens the tool. On the front page, ${code(index.host.cards.selector)} matches one button per tool.`,
    `- A tool is ready when its ready selector matches. Everything belonging to a tool is inside its container, ${code('[data-addon="<id>"]')}, unless the tool's notes name an exception; the selectors below are CSS and are given relative to it.`,
    `- Files go in through file inputs and come out as browser downloads, so the browser must be able to set files on an input. Nothing is sent to a server.`,
    `- If your browser cannot keep a download, or the download never arrives, take the file from the page. Every file a tool saves also stays in its window as a hidden link, ${code('[data-addon="<id>"] ' + index.host.saved.selector)}, newest last. The file name is in its download attribute, its size in bytes in data-size, and its href is a blob: address that can be fetched from inside the page. A new link appearing is also the surest sign that a save has finished. The last 10 files (up to 100 MB) are kept until the tool is closed or cleared. To get the newest one, run this in the page and decode the base64 it returns:`,
    ``,
    "  ```js",
    `  ${SAVED_SNIPPET}`,
    "  ```",
    ``,
    `- A tool can be taller than the window, and parts of it scroll on their own, so a control may be out of sight. Clicking by selector (Playwright, Puppeteer) scrolls to it. If you click by position on the screen, bring the control into view first: ${code('document.querySelector("<selector>").scrollIntoView({ block: "center" })')}.`,
    `- ${code(index.host.clear.selector)}: ${index.host.clear.does}`,
    `- ${code(index.host.close.selector)}: ${index.host.close.does}`,
    `- Some settings are remembered in the browser between visits. A new browser profile starts from the defaults.`,
    ``,
    `Kinds of control:`,
    ``,
    ...Object.entries(index.kinds).map(([kind, how]) => `- ${kind}: ${how}`),
    ...(withRecipe ? [``, `## Example`, ``, `The first job of ${withRecipe.name}, as a Playwright script. Replace the "<...>" values. The other jobs follow the same pattern.`, ``, "```js", toPlaywright(withRecipe, withRecipe.recipes[0]).trimEnd(), "```"] : []),
    ``,
    `## Tools`,
    ``,
    index.tools.map(toolText).join("\n\n"),
    ``,
  ].join("\n");
}

// Writes llms.txt and automation.json into the site folder. -> the problems found.
export function writeGuide(root, siteUrl, title) {
  const { index, problems } = buildGuide(path.join(root, "addons"), { siteUrl, title });
  fs.writeFileSync(path.join(root, "automation.json"), JSON.stringify(index, null, 2) + "\n");
  fs.writeFileSync(path.join(root, "llms.txt"), guideText(index));
  return problems;
}