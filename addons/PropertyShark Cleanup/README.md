# PropertyShark Cleanup

Cleans a PropertyShark export (.xlsx / .csv). Ships as a Tools Dashboard addon; the same
core also runs from the command line.

## Layout

This folder is itself the Tools Dashboard addon (addon.json at the root).

    addon.json  index.js  styles.css   addon manifest + UI: mount(container, ctx)
    core/       cleanup pipeline + CSV writer
    steps/      one module per cleanup step; order and list in steps/index.js
    cli.js      command-line runner (not used by the dashboard)
    test/       node --test

## Steps (all on by default)

trim; owner-name (Owner Name for Mailing -> "First Last", companies/trusts left as-is);
keep-columns (keep Address, City, State, Zipcode, Owner Occupied, Owner Name for Mailing,
Owner's Mailing Address/City/State/Zip; purge all others).

## Use

    npm install
    npm test
    node cli.js export.xlsx                      # writes export-cleaned.xlsx
    node cli.js export.xlsx -o out.csv --skip trim
    node cli.js --list

## Install into Tools Dashboard

Copy this folder into `Tools Dashboard/addons/` and refresh. Overwrite to update.
