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

trim, numbers, dates, address (Street/Unit), propkey, owners (First/Last), owner-occupied,
merge-duplicates (co-owners -> Owner 2/3 columns, one row per property), drop-empty.

## Use

    npm install
    npm test
    node cli.js export.xlsx                      # writes export-cleaned.xlsx
    node cli.js export.xlsx -o out.csv --skip dates,drop-empty
    node cli.js --list

## Install into Tools Dashboard

Copy this folder into `Tools Dashboard/addons/` and refresh. Overwrite to update.
