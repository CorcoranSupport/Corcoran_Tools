// Prompts a person can copy and give to an AI assistant, so that the assistant does a job with a tool from
// start to finish: one prompt for each job in the addon's automation file, and one for anything else.
// The prompt sends the assistant to llms.txt for the page's controls and steps, and spells out the part that
// matters most to the person: saving into their folder without a "Save As" window opening.
//
// Pure (no page, no files), so the dashboard page uses it and `node --test` tests it.

// What tells the browser to save without asking; the same calls llms.txt gives under "Saving files".
export const SAVE_CALLS = ["Browser.setDownloadBehavior", "Page.setDownloadBehavior"];

const FILL = "[type it here]";
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// What a job needs from the person: the "what" of every step that takes a value the guide does not give.
function needs(recipe) {
  const out = [];
  for (const step of recipe.steps || []) {
    const takes = ["upload", "select", "fill", "type"].some((action) => step[action] !== undefined);
    if (takes && step.value === undefined && step.label === undefined && step.what && !out.includes(step.what)) out.push(step.what);
  }
  return out;
}
// The file names a job saves, as the automation file words them. Its <list name> becomes (list name): in a
// prompt, brackets that look like something to fill in are for the person, and these are not.
const saves = (recipe) => (recipe.steps || []).map((s) => s.downloads).filter(Boolean).map((name) => name.replace(/<([^<>]+)>/g, "($1)"));

// Things that went wrong when an assistant ran these prompts, so the prompt says how to avoid them.
const TIPS = [
  "Use the full paths exactly as I gave them, without the quotation marks around them.",
  "Read the list's column names from the tool itself (the field buttons that appear once the list has loaded). Do not install anything, such as a Python package, to look inside my file; if you must look inside it, use what is already on this computer.",
  "Work in one browser and one page from start to finish. If a call cannot find the page, list the browser's open pages again and use the one showing this tool, rather than reusing an old page ID or starting over.",
  "Code inside page.evaluate cannot see your script's variables. Pass what it needs as its argument.",
  "Send the download settings of step 3 again, on the current page, right before you click save, then check the file.",
];

function promptText({ tool, site, job, given, optional = [], files, said }) {
  const status = said ? `the tool says it has saved (\`${said.wait}\` contains "${said.until}") and that ` : "";
  const named = files.length ? ` (the tool names it ${files.join(", or ")})` : "";
  return [
    `Do this job for me with ${/\btool$/i.test(tool.name) ? `the ${tool.name}` : `the ${tool.name} tool`} at ${site}, from start to finish, without asking me to click, choose or type anything.`,
    ``,
    `The job: ${job}`,
    ``,
    `What I am giving you:`,
    ...given.map((what) => `- ${capital(what)}: ${FILL}`),
    ...optional.map((what) => `- Optional (delete this line if not wanted), ${what}: ${FILL}`),
    `- Folder to save the result in: [a full path, for example C:\\Users\\you\\Desktop]`,
    ``,
    `How to do it:`,
    `1. Read ${site}llms.txt first and follow it. It gives this tool's page controls and steps under "${tool.name}", and the way to save under "Saving files".`,
    `2. Open ${site}#${tool.id} in a browser you control with code (Playwright, Puppeteer or the Chrome DevTools Protocol) and carry out every step yourself.`,
    `3. Before you use anything that saves a file, make the browser save into my folder without asking. Send ${SAVE_CALLS[0]} with behavior "allow" and downloadPath set to my folder, on the browser's CDP session and on the page's CDP session, and send ${SAVE_CALLS[1]} with the same values on the page's session. This is what keeps a "Save As" window from opening. Do not wait for a download event.`,
    `4. After saving, check that ${status}the file${named} is in my folder, was written just now and is not empty.`,
    `5. If a "Save As" window or a file chooser opens anyway, stop there. Do not type in it or press its buttons, and do not ask me to. Tell me that the download setting did not work in this browser.`,
    `6. Finish with a short report: the folder and download settings you used, the full path and size of the file, what you checked, and whether you were able to confirm that no "Save As" window opened. If you could not confirm that, say so. Do not just say "saved successfully". Also tell me about any problem you ran into on the way, even one you got past.`,
    ``,
    `Things that went wrong in earlier runs, so avoid them:`,
    ...TIPS.map((tip) => `- ${tip}`),
  ].join("\n");
}

// tool: { id, name } from addon.json. guide: the addon's automation file, or null. site: the dashboard's address.
// -> [{ title, text }]
export function promptsFor(tool, guide, site) {
  const at = String(site).replace(/\/*$/, "/"), said = guide?.downloads?.wait && guide.downloads.until ? guide.downloads : null;
  const prompts = (guide?.recipes || []).filter((r) => r.goal).map((recipe) => ({
    title: recipe.goal,
    text: promptText({ tool, site: at, job: recipe.goal + ".", given: needs(recipe), optional: recipe.optional || [], files: saves(recipe), said }),
  }));
  prompts.push({
    title: prompts.length ? "Something else with this tool" : `A job with ${tool.name}`,
    text: promptText({ tool, site: at, job: "[say what you want made, and how it should look]", given: ["the file or files to use, with their full paths"], files: [], said }),
  });
  return prompts;
}
