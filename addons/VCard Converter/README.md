# VCard Convert Tool

Tools Dashboard addon (addon.json at the root). vCard 2.1 / 3.0 / 4.0 -> CSV.

    core/decode.js   bytes -> text (UTF-8/16 BOM, BOM-less UTF-16, Windows-1252 fallback)
    core/parse.js    unfolding, QP/CHARSET, params, groups, escapes
    core/convert.js  contacts -> rows; column ordering; CSV writer
    cli.js           node cli.js a.vcf [b.vcf] [-o out.csv] [--no-flatten] [--no-custom] [--photos]
    mcp.js           the conversion as a tool for AI assistants (Tools Dashboard/mcp)
    automation.json  the page's controls and steps, for agents driving the site (llms.txt)
    test/            node --test

Output columns: Display/First/Middle/Last/Prefix/Suffix, Company, Department, Job Title, then numbered
`Phone n Type/Value`, `Email n ...`, `Address n Type/Street/City/...`, `Website n`, `Social Profile n`, etc.
Photos are summarized ("Yes (embedded jpeg, 12 KB)") unless "Embed photos" is on.