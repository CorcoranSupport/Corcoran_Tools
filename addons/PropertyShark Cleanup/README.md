# PropertyShark Cleanup

Cleans a PropertyShark export (.xlsx / .csv). Ships as a Tools Dashboard addon; the same
core also runs from the command line.

## Layout

This folder is itself the Tools Dashboard addon (addon.json at the root).

    addon.json  index.js  styles.css   addon manifest + UI: mount(container, ctx)
    core/       cleanup pipeline + CSV writer
    steps/      one module per cleanup step; order and list in steps/index.js
    cli.js      command-line runner (not used by the dashboard)
    mcp.js      the cleanup as a tool for AI assistants (Tools Dashboard/mcp)
    automation.json   the page's controls and steps, for agents driving the site (llms.txt)
    test/       node --test

## Steps (all on by default)

trim; owner-name (Owner Name for Mailing -> "First Last", companies/trusts left as-is);
zip (put back the leading zeros Excel drops from Zipcode and Owner's Zip: 8108 -> 08108,
8108-1234 -> 08108-1234; a row whose state is not a US state is an address abroad and is left alone);
keep-columns (keep Address, City, State, Zipcode, Owner Occupied, Owner Name for Mailing,
Owner's Mailing Address/City/State/Zip; purge all others).

ZIP codes are written as text, so the XLSX keeps the zeros. A CSV holds 08108 too, but Excel drops
the zero again when it opens a CSV: use the XLSX if the file will be opened in Excel.

## Use

    npm install
    npm test
    node cli.js export.xlsx                      # writes export-cleaned.xlsx
    node cli.js export.xlsx -o out.csv --skip trim
    node cli.js --list

## Install into Tools Dashboard

Copy this folder into `Tools Dashboard/addons/` and refresh. Overwrite to update.