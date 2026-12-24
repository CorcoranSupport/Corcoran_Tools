# Tools Dashboard MCP server

Lets an AI assistant use the dashboard's tools. MCP (Model Context Protocol) is the common way
assistants are given tools, so this works with any app that supports it: Claude Desktop, Claude Code,
Cursor, VS Code, and others.

The assistant's app starts this server on the same computer and the tools work on files there: the
assistant gives a file's full path, the tool saves its result as a new file and says where. The file it
was given is never changed, and nothing is sent anywhere.

## Tools

    dashboard_tools          what is installed and which tools can be used from here
    mail_merge_read_list     columns, row count and first rows of an Excel/CSV list
    mail_merge_find_labels   search Word's label vendors and products (Avery 5160, ...)
    mail_merge_create        labels, envelopes or letters as PDF, Word, or Word-for-Google-Docs
    propertyshark_cleanup    a PropertyShark export -> a clean mailing list (.xlsx or .csv)
    vcard_to_csv             .vcf contact files -> one CSV
    photo_resize             photos -> at least 1500 px on the short side, under 20 MB, JPEG/PNG

Home Platform CSV Tool has no tools here: it exists only as a built web page, with nothing a server can run.

They run the same code as the dashboard page (each addon's `core/`), so the results match what the
page saves. Differences from the page:

- Mail merge offers Arial, Times New Roman and Courier New (the page can use any font installed).
- There is no Print: make a PDF and print that.
- Photos are saved into a folder instead of a .zip.

## Set up (once per computer)

Needs Node.js 20 or newer. In this folder:

    npm install

Check it:

    node server.mjs --list

## Connect an assistant

Every app wants the same two things: the command `node` and the full path of `server.mjs`.

Claude Desktop: Settings > Developer > Edit Config, then add to `claude_desktop_config.json` and
restart the app:

    {
      "mcpServers": {
        "tools-dashboard": {
          "command": "node",
          "args": ["C:\\Users\\henry\\Projects\\Hermes Projects\\Tools Dashboard\\mcp\\server.mjs"]
        }
      }
    }

Cursor: the same block in `.cursor/mcp.json` (or `~/.cursor/mcp.json` for every project).

Claude Code:

    claude mcp add tools-dashboard -- node "C:\Users\henry\Projects\Hermes Projects\Tools Dashboard\mcp\server.mjs"

Then ask for what you want in plain words, for example "make Avery 5160 labels from
C:\Users\henry\Documents\contacts.xlsx".

Assistants that only run in a web page (ChatGPT, Claude on the web) cannot start a program on this
computer, so they cannot use this server as it is. An agent that can drive a browser can use the
published site instead: its `llms.txt` lists every tool's page elements and steps (see the main README).

## Where results go

Beside the input file, named the way the dashboard names its downloads (`contacts-labels.pdf`,
`export-cleaned.xlsx`, `phone_converted.csv`, a `Photos_Resized` folder). A tool can be told another
place with `output`. A file that is already there is not replaced unless `overwrite` is set: the new one
is saved as `name (2)`.

To send every result to one folder, set `TOOLS_DASHBOARD_OUTPUT` for the server:

    "env": { "TOOLS_DASHBOARD_OUTPUT": "C:\\Users\\henry\\Documents\\Tools Dashboard" }

## How it is built

    server.mjs      the MCP server (stdio): lists the tools, runs them
    host.mjs        finds the tools: every installed addon that names an "mcp" module
    lib/files.mjs   reading inputs, saving results, paths
    lib/schema.mjs  checks what the assistant sent, and says what to fix
    lib/images.mjs  pictures without a browser (jimp, heic-decode)
    test/           node --test: a real MCP client against the installed addons

Like the dashboard page, the server knows nothing about any one tool. An addon offers tools by naming
a module in its addon.json:

    "mcp": "mcp.js"

    // mcp.js
    export const tools = [{
      name: "my_tool",                 // lower case, digits, underscores; unique across addons
      title: "My Tool",
      description: "What it does and when to use it, written for the assistant.",
      inputSchema: { type: "object", properties: { file: { type: "string" } }, required: ["file"], additionalProperties: false },
      readOnly: false,                 // true when it saves nothing
      async run(args, ctx) {           // returns the text shown to the assistant
        const file = ctx.files.read(args.file);            // { path, name, base, ext, dir, bytes }
        if (!file.bytes.length) throw new ctx.ToolError("The file is empty."); // a problem the user can fix
        const saved = ctx.files.save({ name: `${file.base}-done.txt`, data: "...", output: args.output, near: file.path, overwrite: args.overwrite });
        return `Saved ${saved}`;
      },
    }];

`ctx.libs` holds what the page would have loaded from a CDN: `XLSX` (SheetJS), `jsPDF`, and `images`
(`kind(bytes)`, `open(bytes)` -> `{ width, height, resize(w, h), jpeg(quality), png() }`). Addons keep
no dependencies of their own; add a library here (package.json, server.mjs) when a tool needs one.
Arguments are checked against `inputSchema` before `run()` is called. Copying an addon folder into
`addons/` is all it takes; the server picks its tools up the next time it starts.

xlsx is the same version the page loads (0.18.5), so lists are read the same way in both.