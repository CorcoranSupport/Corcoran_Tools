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
//     "notes":    ["..."],
//     "downloads": { "wait": "<control id>", "until": "text" } }   optional: what its page says once a file is saved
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
  if (guide.downloads) {
    const control = controls.get(guide.downloads.wait);
    if (!control) say(`downloads: there is no control "${guide.downloads.wait}"`);
    else if (control.kind !== "output") say(`downloads: "${control.id}" is a ${control.kind}; what says a file was saved has to be an output`);
    if (!guide.downloads.until) say('downloads needs "until", the text that shows a file was saved');
  }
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

// How a file a tool saves gets on to disk without the browser asking where to put it. The same for every
// tool, so it is kept here; an addon adds only what its own page says once it has saved ("downloads" in its
// automation file). Every tool's entry in automation.json carries the whole of it.
export const SAVE_RULE = 'Before a save job, state the download settings and the folder you are going to use. After the save, check the tool\'s status and the folder. If you cannot see or confirm whether a "Save As" window appeared, say that the status and the file were verified but that the absence of the window could not be proven. Never put "saved successfully" in place of that.';
export const DOWNLOADS = {
  setBeforeSaving: true,
  behavior: "allow",
  folder: "the folder the user asked for, as an absolute path (on Windows with backslashes)",
  calls: ["Browser.setDownloadBehavior", "Page.setDownloadBehavior"],
  playwrightDownloadEvent: "not required",
  saveDialog: "failure",
  rule: SAVE_RULE,
};
const downloadsOf = (said) => ({
  ...DOWNLOADS,
  ...(said && { wait: said.wait, until: said.until }),
  verify: [...(said ? [`\`${said.wait}\` contains "${said.until}"`] : []), "the file is in the folder under the name the tool gave it", "the file was written after the save and is not empty", 'the user, or a check of the desktop\'s windows, confirms that no "Save As" window appeared'],
});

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
      url: `${site}#${manifest.id}`, agentUrl: `${site}?agent=1#${manifest.id}`, container, ready: `${container}[data-state="ready"]`,
    };
    // The user guide for people, which the tool's Help button opens.
    if (manifest.guide) {
      if (fs.existsSync(path.join(dir, manifest.guide))) tool.userGuide = `${site}addons/${encodeURIComponent(folder)}/${encodeURI(manifest.guide)}`;
      else problems.push(`${folder}: guide "${manifest.guide}" is not in the addon folder`);
    }
    if (manifest.automation) {
      try {
        const guide = readJson(path.join(dir, manifest.automation));
        problems.push(...checkAddon(folder, guide, sourceOf(dir)));
        Object.assign(tool, {
          summary: guide.summary || "",
          controls: (guide.controls || []).map((c) => ({ ...c, ...(c.selector && { selector: `${container} ${c.selector}` }) })),
          recipes: guide.recipes || [],
          notes: guide.notes || [],
          downloads: downloadsOf(guide.downloads),
        });
      } catch (e) {
        problems.push(`${folder}: ${manifest.automation} cannot be read (${e.message})`);
      }
    }
    tools.push(tool);
  }
  const index = {
    title, site, guide: `${site}llms.txt`,
    about: "Tools that run entirely in the visitor's browser. There is no server-side API and no login: to use a tool, drive the page with a browser. Files are read in the page and are not uploaded anywhere; results arrive as browser downloads, which the browser has to be told to save without asking.",
    open: "Load a tool's url and wait for its ready selector. Selectors are CSS; every tool's controls sit inside its container. Before using a control that saves a file, set the browser's download behaviour as the tool's downloads entry says.",
    kinds: KINDS,
    host: {
      agent: { address: "?agent=1", does: "In the address before the #, as in every tool's agentUrl: automation mode, for when the ordinary save cannot be made to work or verified. The site hands nothing to the browser to download, so no \"Save As\" window can appear; each file a tool saves is kept in its window only (see saved), to be read from the page. A report must say when a file was obtained this way." },
      clear: { selector: ".modal-clear", does: "Inside a tool's container: resets the tool to how it starts. Needs two clicks (the second confirms). Not every tool has it." },
      close: { selector: ".close-modal", does: "Inside a tool's container: closes the tool and returns to the list of tools. Some tools forget their file when closed, so close only when the job is done." },
      saved: { selector: "a[data-saved]", does: "Inside a tool's container: one hidden link for each file the tool has saved, newest last, kept until the tool is closed or cleared (the last 10, up to 100 MB). Its download attribute is the file name, data-size the size in bytes, data-saved a number that goes up by one with every file, and href a blob: address that can be fetched from inside the page. Evidence that the tool saved, and the exact file name to look for on disk. Read the file from here only when the ordinary save cannot be verified." },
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
    `import fs from "node:fs";`,
    `import path from "node:path";`,
    `import { chromium } from "playwright";`,
    ``,
    `const folder = process.cwd(); // where the files are to go, as an absolute path`,
    `const browser = await chromium.launch();`,
    `const page = await browser.newPage();`,
    `// Downloads go straight into the folder, so the browser has no reason to ask where to save. Which of the`,
    `// three calls takes effect depends on how the browser was started, so all are sent; one may be refused.`,
    `const allow = { behavior: "allow", downloadPath: folder };`,
    `const pageSession = await page.context().newCDPSession(page);`,
    `await (await browser.newBrowserCDPSession()).send("Browser.setDownloadBehavior", allow).catch(() => {});`,
    `await pageSession.send("Browser.setDownloadBehavior", allow).catch(() => {});`,
    `await pageSession.send("Page.setDownloadBehavior", allow).catch(() => {});`,
    `// Runs something that makes the tool save a file, then checks that the file is in the folder: under the`,
    `// name the tool gave it, written after the save, not empty. No download event is waited for.`,
    `const save = async (trigger) => {`,
    `  const kept = ${quoted(`${tool.container} a[data-saved]`)}; // the tool's own record of what it saved`,
    `  const newest = () => page.evaluate((s) => Number([...document.querySelectorAll(s)].at(-1)?.dataset.saved || 0), kept);`,
    `  const started = Date.now(), before = await newest();`,
    `  await trigger();`,
    `  await page.waitForFunction(([s, n]) => Number([...document.querySelectorAll(s)].at(-1)?.dataset.saved || 0) > n, [kept, before]);`,
    `  await page.waitForTimeout(500);`,
    `  const names = await page.evaluate(([s, n]) => [...document.querySelectorAll(s)].filter((a) => Number(a.dataset.saved) > n).map((a) => a.download), [kept, before]);`,
    `  for (const name of names) {`,
    `    const file = path.join(folder, name);`,
    `    const written = () => fs.existsSync(file) && fs.statSync(file).size > 0 && fs.statSync(file).mtimeMs > started - 2000;`,
    `    for (let i = 0; i < 100 && !written(); i++) await page.waitForTimeout(200);`,
    `    if (!written()) throw new Error(name + ": the tool saved it, but it is not in " + folder);`,
    `    console.log("saved", file, fs.statSync(file).size, "bytes");`,
    `  }`,
    `};`,
    ``,
    `await page.goto(${quoted(tool.url)});`,
    `const tool = page.locator(${quoted(tool.ready)});`,
    `await tool.waitFor();`,
  ];
  for (const step of recipe.steps) {
    const action = Object.keys(step).find((k) => ACTIONS[k]), at = locate(tool, control(step[action]));
    const run = (call) => lines.push(step.downloads ? `await save(() => ${call}); // ${step.downloads}` : `await ${call};`);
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

// Run in the page: the newest file a tool saved, as { name, base64 }.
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
  return text + (step.downloads ? ` The tool saves ${step.downloads}.` : "") + (step.note ? ` (${step.note})` : "");
}

function toolText(tool) {
  const out = [`### ${tool.name} (${code(tool.id)})`, ``, tool.summary || tool.description, ``, `- Open: ${tool.url}`, `- Ready when this matches: ${code(tool.ready)}`];
  if (tool.downloads) out.push(tool.downloads.wait ? `- Saved when: ${code(tool.downloads.wait)} contains "${tool.downloads.until}".` : `- Saved when: its page does not say. The file in the folder is the check.`);
  if (tool.userGuide) out.push(`- User guide written for people, with screenshots: ${tool.userGuide}`);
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
    `- Files go in through file inputs, so the browser must be able to set files on an input. They come out as browser downloads, and the browser has to be told where to put them: read "Saving files" below before using any control that saves. Nothing is sent to a server.`,
    `- A tool can be taller than the window, and parts of it scroll on their own, so a control may be out of sight. Clicking by selector (Playwright, Puppeteer) scrolls to it. If you click by position on the screen, bring the control into view first: ${code('document.querySelector("<selector>").scrollIntoView({ block: "center" })')}.`,
    `- ${code(index.host.clear.selector)}: ${index.host.clear.does}`,
    `- ${code(index.host.close.selector)}: ${index.host.close.does}`,
    `- Some settings are remembered in the browser between visits. A new browser profile starts from the defaults.`,
    ``,
    `Kinds of control:`,
    ``,
    ...Object.entries(index.kinds).map(([kind, how]) => `- ${kind}: ${how}`),
    ``,
    `## Saving files`,
    ``,
    `A tool saves a file by handing it to the browser as a download. A browser that has not been told where downloads go may answer with a "Save As" window or a file chooser, and that stops an automated job. Before using any control that saves a file (in the steps below: "The tool saves ..."), set the browser's download handling over CDP:`,
    ``,
    `- Send ${code(DOWNLOADS.calls[0])} with behavior "${DOWNLOADS.behavior}" and downloadPath set to the exact folder the user asked for.`,
    `- Give the folder as an absolute path. On Windows use backslashes, for example ${code("C:\\Users\\name\\Desktop")}.`,
    `- If your automation library has a browser-level CDP session, send it there. Send it on the page's CDP session as well, and on that session also send ${code(DOWNLOADS.calls[1])} with behavior "${DOWNLOADS.behavior}" and the same folder. Which call takes effect depends on how the browser was started: a browser joined over CDP follows the browser-level call, and a page in a browser context made by Playwright follows the page-level one. Send all three and carry on if one is refused.`,
    `- Do this before the save control is used.`,
    `- Do not wait for a Playwright download event. The tool can say it has saved, and the file be in the folder, without a dependable download event.`,
    `- Do not take the file out of the page (the hidden links described at the end of this section) just to be able to report success. That is for when the ordinary save cannot be verified in the folder.`,
    ``,
    `Check every save:`,
    ``,
    `1. Use the save control once.`,
    `2. Wait for the tool to say it has saved, where its page does. Each tool below gives this as "Saved when".`,
    `3. Give the browser a moment to finish writing.`,
    `4. Check that the file is in the folder under the expected name, was written after the save, and is not empty. A file of the same name that was already there is replaced, so its being there proves nothing by itself.`,
    `5. Confirm that no "Save As" window or file chooser appeared: ask the user, or look at the desktop's windows if you can.`,
    `6. Report success only when the tool's status (where its page gives one) and the file on disk have both been checked.`,
    ``,
    `If there is no download event:`,
    ``,
    `- That alone is not a failure. Look for the file in the folder.`,
    `- The tool's status and a new hidden link in its window are further evidence that the tool did save.`,
    `- If the tool says it saved and the file is not there yet, wait and look again.`,
    `- If it is still not there after a reasonable wait, report a failure. Do not assume it worked.`,
    ``,
    `If a "Save As" window or a file chooser appears:`,
    ``,
    `- Do not type a name into it or press its Save button unless the user has asked for that, and do not ask the user to close it or deal with it unless the task allows manual steps.`,
    `- Stop saving. Report that setting the download behaviour was not enough in this browser session, and do not describe the job as free of pop-ups.`,
    `- The job can then be done again in automation mode (end of this section), which never asks the browser to download anything. Say so in the report if you do.`,
    ``,
    `What cannot be taken for granted:`,
    ``,
    `- Browser, page and operating-system download settings can override what automation sets.`,
    `- The browser accepting the CDP calls does not prove that a "Save As" window was suppressed.`,
    `- Whether a window appeared is a fact about the environment. Have it confirmed by the user or by a check of the desktop's windows.`,
    ``,
    `Operating rule for every save job: ${SAVE_RULE}`,
    ``,
    `The files in the page, and automation mode. Every file a tool saves also stays in its window as a hidden link, ${code('[data-addon="<id>"] ' + index.host.saved.selector)}, newest last. The file name is in its download attribute, its size in bytes in data-size, a number that goes up by one with every file in data-saved, and its href is a blob: address that can be fetched from inside the page. The last 10 files (up to 100 MB) are kept until the tool is closed or cleared. A new link is evidence that the tool saved, and its download attribute is the exact name to look for in the folder. With ${code(index.host.agent.address)} in a tool's address, before the #, the site keeps each file there and hands nothing to the browser: nothing is downloaded, no window can appear, the page shows a small "Automation mode" note and ${code("html[data-agent]")} matches. Use it only when the ordinary save cannot be made to work or verified: a browser with no CDP access, one that cannot keep downloads, or one that still opens a "Save As" window. Then run this in the page for the newest file, decode the base64 it returns, write the file to the folder, and say in the report that the file was taken from the page:`,
    ``,
    "  ```js",
    `  ${SAVED_SNIPPET}`,
    "  ```",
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