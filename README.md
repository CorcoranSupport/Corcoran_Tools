# Corcoran Tools Dashboard

Every tool is an addon: a folder with an addon.json. The dashboard shows a card for every
folder inside `addons/` and mounts each one in a modal on first open.

## Add / update / remove an addon

Copy the addon folder into `Tools Dashboard/addons/` and refresh the page. To update, overwrite
the folder; to remove, delete it. Rename a folder to start with `_` to disable it.

Addon sources live next to this project in `Hermes Projects/`:
Photo Resizer, Home Platform CSV Tool, VCard Converter, PropertyShark Cleanup, Mail Merge.

## Run

    Start Dashboard.bat        (Windows)   or   node tools/serve.mjs     -> http://localhost:8080/

It must be served over http. `serve.mjs` lists the addons/ folder live. On a plain static host
(no Node), run `node tools/addon.mjs sync` after changing addons to write addons/registry.json.

Helpers: `node tools/addon.mjs list | add <dir> | remove <folder> | sync`.

## AI agents and scripts

There are two ways for an AI to use the tools.

**On the published site, through a browser** (`llms.txt`, `automation.json`). The site has no server, so
there is no API to call: an agent uses a tool by driving the page, the way Playwright or Puppeteer does.
`llms.txt` tells it how: the address that opens each tool, the page element for every control, the steps
for the common jobs, and what gets downloaded. `automation.json` is the same as data. The page links to
both, and these hooks in the host make it dependable to drive:

    index.html#mail-merge                              opens that tool
    [data-addon="mail-merge"][data-state="ready"]      the tool's window, once it has loaded
    [data-open="mail-merge"]                           its button on the front page
    [data-addon="mail-merge"] a[data-saved]            every file the tool has saved (hidden links, newest last)
    index.html?agent=1#mail-merge                      opens it in automation mode: nothing is downloaded

Saving. A tool saves by handing the file to the browser as a download, and a browser that has not been
told where downloads go may open a "Save As" window, which stops an automated job. `llms.txt` has a
section, "Saving files", that tells an agent what to do: before saving, set `Browser.setDownloadBehavior`
(and `Page.setDownloadBehavior`) to "allow" with the folder the user asked for; after saving, check the
tool's status and that the file is in the folder; never wait for a Playwright download event; treat a
"Save As" window as a failure; and never report "saved successfully" when the absence of that window could
not be confirmed. Every tool's entry in `automation.json` carries the same as data (`downloads`). An addon
adds only what its own page says once it has saved, in its automation file:

    "downloads": { "wait": "status", "until": "Saved " }

The last two hooks are the evidence and the way out. The host notices every download a tool starts and
keeps the file in the tool's window (the last 10, up to 100 MB, until the tool is closed or cleared), so a
script can see that the tool saved and under which name. With `?agent=1` in the address the file is kept
there and goes no further: nothing is downloaded, so no window can appear. That is for a browser where the
ordinary save cannot be made to work; the agent then reads the file from the page (`llms.txt` gives the
snippet) and says so in its report. Addons do nothing for any of this.

Each addon describes its own controls in a file named by "automation" in its addon.json:

    { "summary": "What the tool does.",
      "controls": [{ "id": "list", "kind": "file", "selector": "[data-ref=\"input\"]", "does": "The list." }],
      "recipes":  [{ "goal": "Labels as a PDF", "steps": [{ "upload": "list", "what": "path of the list" },
                     { "wait": "status", "until": "List loaded" }, { "click": "save-pdf", "downloads": "<list name>-labels.pdf" }] }],
      "notes":    ["Anything an agent would trip over."] }

Selectors are CSS, relative to the tool's window. Kinds: file, button, select, input, checkbox, editor,
output. Step actions: click, upload, select, fill, type, check, uncheck, wait, read. A control may be
found by `"text"` (a button's exact text) instead of a selector, and may say `"when"` it is available.

`node tools/addon.mjs sync` writes `llms.txt` and `automation.json` for the address in package.json
("homepage"), and warns about a control whose selector is no longer in the addon's code. Run it before
publishing; `npm test` fails if the published guide is out of date. `tools/serve.mjs` serves both live.
When a tool's page changes, change its `automation.json` with it.

**On this computer, without a browser** (`mcp/`). An MCP server that lets an AI assistant run the tools
on local files: mail merge, PropertyShark cleanup, vCard to CSV and photo resizing. Each addon brings
its own tools in an `mcp.js` named by "mcp" in its addon.json. Set-up and the list of tools:
`mcp/README.md`.

## Addon contract

    addon.json
    {
      "id": "my-tool", "name": "My Tool", "version": "1.0.0",
      "description": "...", "keywords": ["..."],
      "icon": "emoji", "color": "blue|purple|teal|orange",
      "size": "small|large|xl",
      "entry": "index.js",
      "mcp": "mcp.js",                       // optional: tools for AI assistants (see mcp/README.md)
      "automation": "automation.json",       // optional: its page elements and steps, for llms.txt (see below)
      "clear": true,                         // optional: show the Clear button (see below)
      "guide": "My Tool User Guide.pdf",     // optional: show the Help button, which opens this file (see below)
      "styles": ["styles.css"],              // relative to the addon, or absolute URLs
      "scripts": ["https://cdn.../lib.js"]   // loaded as classic scripts before mount
    }

    index.js
    export function mount(container, ctx) {   // ctx: { baseUrl, close() }
      container.innerHTML = "...";
      return {                                   // both optional
        onClose() { /* the window was closed */ },
        onReset() { /* Clear was pressed: forget saved settings, stop timers and listeners */ },
      };
    }

The dashboard stylesheet provides .btn (+ -teal/-orange/-purple), .checkbox-label, .form-group,
.hidden and the --accent-* CSS variables. index.legacy.html is the pre-addon dashboard.

Every tool opens full screen (filling the browser window). The button next to the close (X) button
drops it back to a window of the addon's size and back again; it is part of the host
(core/addon-host.js), so addons need nothing for it. X or Esc closes the tool from either size,
and the next open is full screen again.

Addons with "clear": true also get a Clear button there. It asks for a second click, then calls
onClose() and onReset() and mounts the addon again from scratch, so the tool is like new. mount()
must therefore be safe to call more than once on the same container; anything a fresh mount would
bring back (localStorage settings) has to be removed in onReset(). Home Platform CSV Tool does not
set it: its prebuilt bundle can only be mounted once.

Addons with an "automation" file get an AI prompts button there. It opens a window of prompts, one for
each job in that file and one for anything else, which a person copies, completes and gives to an AI
assistant that can control a browser. A prompt sends the assistant to `llms.txt` and tells it to do the
whole job by itself and to save into the person's folder without a "Save As" window (the CDP download
calls of "Saving files"). The prompts are built by `core/prompts.js` from the automation file, so a new
job there gets its prompt with nothing more to write.

Addons with a "guide" get a Help button there too. It opens that file, the tool's user guide, in a new
browser tab, so it has to be a file the browser can show: a PDF, not a Word document. Each addon keeps
its guide as `<Tool name> User Guide.docx` with the PDF made from it beside it; `sync` and `npm test`
complain when the file named by "guide" is missing.