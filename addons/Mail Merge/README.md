# Mail Merge

Word-style mail merge in the browser: an Excel or CSV contact list becomes labels, envelopes or
letters. Ships as a Tools Dashboard addon. Nothing is uploaded; the list stays in the browser.

## Steps (same order as Word's Mailings tab)

1. Start Mail Merge - Letters, Envelopes or Labels.
   - Labels: pick a vendor and a product number, as in Word's Label Options (page or continuous-feed
     printers, label information, Details, New Label, Delete). Custom labels are kept under Other/Custom.
   - Envelopes: Word's envelope sizes, a few common card and booklet sizes, or a custom size.
     Optional return address and a stamp image (drop a .png or .jpg) for the top right corner.
     Drag either address or the stamp in the preview to move it; Reset positions puts them back.
   - Letters: paper size and Word's margin presets.
2. Select Recipients - drop an .xlsx / .xls / .csv. The first row holds the column names.
   "View or edit the list" shows every row; click a cell to correct it.
3. Insert Merge Fields - click in the layout box, click a column name to insert it as `«Column»`,
   and type anything else. "Address Block" and "Greeting Line" insert a ready-made block.
   Each line has its own font, size, bold, italic, underline, colour and alignment: put the cursor on
   a line (or select several) and use the formatting bar.
4. Preview Results - every sheet, envelope or page exactly as it will print. Step through them with
   the arrows, or type a number in the box between the arrows and press Enter to go straight there.
5. Finish & Merge - Print, Save as PDF, Save as Word (.docx, editable, like "Edit Individual Documents"),
   or Save for Google Docs (a file to upload to Google Drive and open with Google Docs).

## Behaviour worth knowing

- A line whose fields are all empty is dropped, with any text typed on it ("Apt «Unit»").
  Blank rows are skipped.
- ZIP codes get their leading zeros back. Excel keeps 08108 as the number 8108; in a column named like a
  ZIP or postal code, 8108 becomes 08108, 8108-1234 becomes 08108-1234 and 8108.0 becomes 08108 (and in a
  column called "zip", 81081234 becomes 08108-1234). The same happens to a ZIP code typed in "View or edit
  the list". A row whose state column holds something that is not a US state is an address abroad: its
  postal code is left exactly as it came.
- Spaces typed at the start of a line and blank lines typed above the text are kept, so an address can
  be moved across or down (for example to clear something pre-printed on the envelope). Blank lines at
  the bottom do nothing.
- The stamp image keeps its top right corner in place; "in. wide" resizes it. It prints, and is saved in
  the PDF and the Word file, on every envelope.
- Envelopes: the return address, the delivery address and the stamp can each be dragged in the preview.
  They stay on the envelope (addresses at least 1/4 in from the left and top). The delivery address can
  also be placed with the two "in. from" boxes. Choosing another envelope size puts everything back.
- An envelope shows whatever there is. With the Delivery address box empty, every recipient gets an
  envelope with the return address alone (the summary line says so); with no return address, only the
  delivery address. Before a list is chosen the preview shows both boxes as typed.
- Corrections made in "View or edit the list" are used for the merge straight away and are marked in
  yellow. They change the list held in the tool only: the file on the computer is never touched, and a
  page reload, Clear or loading another file drops them. "Download as Excel" saves the corrected list as
  a new file (`<list>-corrected.xlsx`, current sheet, everything as text so ZIP codes keep leading zeros);
  "Undo all changes" puts the sheet back as it was loaded. Each sheet of a workbook keeps its own
  corrections while the file is loaded. The list shows 100 rows at a time, with a Find box.
- "Start at" makes that recipient the first label, envelope or letter; earlier ones are left out.
- Labels and envelopes: text that is too long is wrapped, then shrunk (down to 6 pt) unless that option
  is off; anything that still does not fit is outlined in red in the preview.
- Letters wrap to the margins and run on to further pages; each recipient starts a new page.
- Fonts: the list shows the common fonts found on this computer; "More fonts" lists every installed
  font (Chrome and Edge ask for permission once).
- Save as PDF embeds any font other than Arial, Times New Roman and Courier New, which needs the same
  permission. Where that is not possible (other browsers, OpenType/CFF fonts) the tool says so:
  use Print and choose "Save as PDF", or Save as Word.
- Print at 100% scale with no margins.
- The last choices (kind, label product, envelope size, paper, return address, stamp image, and where
  things were dragged to on the envelope) are remembered in this browser.
- Clear (top right of the window, click twice) puts everything back to how the tool starts and forgets
  those remembered choices. Custom labels stay; delete them with Delete under Other/Custom.

## Save for Google Docs

Downloads `<list>-<kind>-google-docs.docx`. The user uploads it to Google Drive (New > File upload) and
opens it there with Google Docs. It is a different file from Save as Word:

- Google Docs has no frames, and frames are what place the two addresses on an envelope in the Word
  file. Uploaded to Google Docs, the Word file's delivery address lands under the return address. The
  Google Docs file lays the envelope out as ordinary text instead: the top margin and indents put each
  address across, and the space above the delivery address puts it down the page.
- Two addresses dragged side by side cannot both keep their place that way: the lower one starts under
  the upper one, and the tool says so when it saves.
- Label sheets whose labels are not in straight rows and columns are refused; use Word or PDF for those.
- Labels on a grid and letters are the same document as Save as Word.
- Google re-flows the document with its own fonts and line spacing, so check a page against the preview
  before printing from Google Docs. Print and PDF from this tool are the exact ones.

Saving straight into the user's Google Drive with a Google sign-in was built and then parked: see
`parked/google-one-click/README.md`. Nothing in `parked/` is loaded by the tool.

## Label products

`data/labels.json` holds the vendors and products (about 7,600). It is built from the label definitions
that ship with Microsoft Office - the files Word's own vendor list is read from - so names and
measurements match Word. Rebuild it after an Office update:

    node tools/build-labels.mjs ["C:\Program Files\Microsoft Office\root\Office16\PAGESIZE"]

The data comes from this PC's Office installation: keep it with the internal dashboard rather than publishing it.

## Layout

This folder is itself the Tools Dashboard addon (addon.json at the root).

    addon.json  index.js  styles.css   addon manifest + UI: mount(container, ctx)
    ui/editor.js         line editor with per-line formatting
    ui/list-editor.js    the recipient list as a table: view, find, correct cells
    mcp.js               the same merge as tools for AI assistants (Tools Dashboard/mcp)
    automation.json      the page's controls and steps, for agents driving the site (llms.txt)
    ui/fonts.js          installed fonts, font files for PDF
    core/formats.js      fonts, envelope sizes, letter paper and margins
    core/labels.js       label products -> page geometry, custom label validation
    core/data.js         spreadsheet rows -> recipients, suggested address block and greeting
    core/template.js     «Field» templates: merge + blank-line handling
    core/layout.js       wrap / shrink / paginate -> page model shared by every output
    core/render-html.js  page model -> preview and print
    core/render-pdf.js   page model -> PDF (jsPDF); core/sfnt.js prepares font files
    core/render-docx.js  page model -> Word document (core/zip.js writes the container)
    parked/              built but switched off (one-click save to Google Drive); not installed
    data/labels.json     label vendors and products
    tools/               build-labels.mjs
    test/                node --test

## Test

    npm test

## Install into Tools Dashboard

Copy this folder into `Tools Dashboard/addons/` and refresh. Overwrite to update. Leave `parked/` out:

    rsync -a --delete --exclude node_modules --exclude parked "Mail Merge/" "Tools Dashboard/addons/Mail Merge/"