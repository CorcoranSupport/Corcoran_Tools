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

The last one is for browsers that cannot keep a download, which is common in the browsers built into AI
assistants: the host notices every download a tool starts and keeps the file in the tool's window, where a
script can fetch it (`llms.txt` gives the snippet). Addons do nothing for it. The last 10 files (up to
100 MB) are kept until the tool is closed or cleared.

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