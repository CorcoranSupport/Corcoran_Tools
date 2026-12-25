// Tools Dashboard addon host.
// Reads addons/registry.json (generated live by tools/serve.mjs from the addons/ folder), fetches each addon's addon.json, renders a card per addon,
// and lazily mounts the addon's entry module inside a modal on first open.
//
// Addon contract:
//   addon.json  { id, name, description, icon, color, size: small|large|xl, entry,
//                 keywords?, styles?: [relative or absolute urls], scripts?: [urls], version?, clear?: true,
//                 guide?: "file the browser can show, such as a PDF" }
//   entry module exports mount(container, ctx) -> optional { onClose(), onReset() }
//   ctx = { baseUrl, close() }
//   clear: true adds a Clear button that mounts the addon again from scratch (mount must be safe to call twice);
//   onReset() runs first, for anything a fresh mount would bring back (saved settings, timers, listeners).
//   guide adds a Help button that opens the addon's user guide in a new tab.
//   automation (the addon's controls and jobs, see tools/agent-guide.mjs) adds an "AI prompts" button: a window
//   of prompts, one for each job, that a person can copy and give to an AI assistant.
//
// For scripts and AI agents that drive the page (see llms.txt): index.html#<addon id> opens that tool, each
// tool's window carries data-addon="<id>" and data-state="loading|ready|error", each card's button
// data-open="<id>", and every file a tool saves stays in its window as <a data-saved download="name">.
// index.html?agent=1#<id> opens the tool in automation mode: files are kept in the window only and nothing
// is handed to the browser to download, so no "Save As" window can stop a script.

import { promptsFor } from "./prompts.js";

// The AI prompts always point at the published site, even when the dashboard is open from localhost.
const PUBLIC_SITE_URL = "https://corcoransupport.github.io/Corcoran_Tools/";

const REGISTRY_URL = "./addons/registry.json";
const SIZE_CLASS = { small: "modal-container", large: "modal-container-large", xl: "modal-container-xl" };
const COLORS = ["blue", "purple", "teal", "orange"];
const SAVED_MAX = 10, SAVED_BYTES = 100 * 1024 * 1024; // how much of what a tool saved is kept in its window

const grid = document.getElementById("main-tool-grid");
const searchInput = document.getElementById("tool-search");
const noResults = document.getElementById("no-results-msg");
const loaded = new Map(); // url -> Promise, so each style/script loads once

function loadOnce(url, create) {
  if (!loaded.has(url)) {
    loaded.set(url, new Promise((resolve, reject) => {
      const el = create(url);
      el.onload = resolve;
      el.onerror = () => reject(new Error("Failed to load " + url));
      document.head.appendChild(el);
    }));
  }
  return loaded.get(url);
}
const loadStyle = (url) => loadOnce(url, (u) => Object.assign(document.createElement("link"), { rel: "stylesheet", href: u }));
const loadScript = (url) => loadOnce(url, (u) => Object.assign(document.createElement("script"), { src: u }));

const resolveUrl = (base, rel) => new URL(rel, base).href;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

function openModal(addon) {
  if (!addon.modal) addon.modal = buildModal(addon);
  setFullscreen(addon, true); // every tool opens full screen; its button drops back to a window
  addon.modal.overlay.style.display = "flex";
  if (!addon.mounting) addon.mounting = mountAddon(addon);
}

function closeModal(addon) {
  addon.modal.overlay.style.display = "none";
  if (location.hash.slice(1) === addon.id) history.replaceState(null, "", location.pathname + location.search); // a reload should not reopen it
  setFullscreen(addon, false); // a hidden full-screen tool must not keep the dashboard from scrolling
  armClear(addon, false);
  closePrompts(addon);
  forgetSaved(addon);
  try { addon.instance?.onClose?.(); } catch (e) { console.error(`[${addon.id}] onClose failed`, e); }
}

// ---- what a tool has saved ---------------------------------------------------------------------------
// A tool hands its result to the browser as a download. A browser driven by a script or an AI agent cannot
// always keep a download, so the files a tool saved also stay in its window, as hidden links
//   <a data-saved="3" download="list-labels.pdf" data-size="3984" href="blob:...">
// that a script can read from inside the page (llms.txt says how). The tools do nothing for this: every
// download is a link with a "download" name being clicked, and the clicks are noticed here.
// The files go when the tool is closed or cleared, and the oldest go once there are too many or too much.
const blobs = new Map(); // object URL -> its Blob, for as long as the tool keeps the URL
const makeUrl = URL.createObjectURL.bind(URL), dropUrl = URL.revokeObjectURL.bind(URL);
URL.createObjectURL = (thing) => { const url = makeUrl(thing); if (thing instanceof Blob) blobs.set(url, thing); return url; };
URL.revokeObjectURL = (url) => { blobs.delete(url); dropUrl(url); };

// Automation mode (?agent=1 in the address), for an AI agent or a script. A browser set to ask where to save
// each file answers a download with a "Save As" window, which nothing in the page can close, and the job
// stops there. In this mode a download is kept in the tool's window and goes no further: the agent reads the
// file from the page and writes it wherever it wants.
const IN_PAGE_ONLY = new URLSearchParams(location.search).has("agent");
if (IN_PAGE_ONLY) {
  document.documentElement.dataset.agent = "on";
  document.body.appendChild(el("div", "automation-mode", "Automation mode: saved files are kept in this page, not downloaded"));
}

// -> true when the file was kept and must not go on to the browser (automation mode).
function noteDownload(link) {
  const addon = addons.find((a) => a.modal?.overlay.style.display === "flex");
  if (!addon || !link.hasAttribute("download") || link.dataset.saved !== undefined) return false;
  // The tool lets go of its blob right after the click, so it is picked up now.
  const blob = blobs.get(link.href), name = link.download || "download";
  if (blob) keepFile(addon, name, blob);
  else if (link.href.startsWith("data:")) fetch(link.href).then((r) => r.blob()).then((b) => keepFile(addon, name, b), () => {});
  else return false;
  return IN_PAGE_ONLY;
}

function keepFile(addon, name, blob) {
  const { saved } = addon.modal;
  const kept = Object.assign(el("a", "", name), { href: makeUrl(blob), download: name });
  Object.assign(kept.dataset, { saved: (addon.savedCount = (addon.savedCount || 0) + 1), size: blob.size, type: blob.type });
  saved.appendChild(kept);
  const bytes = () => [...saved.children].reduce((sum, a) => sum + Number(a.dataset.size), 0);
  while (saved.children.length > 1 && (saved.children.length > SAVED_MAX || bytes() > SAVED_BYTES)) forgetLink(saved.firstChild);
}
const forgetLink = (kept) => { dropUrl(kept.href); kept.remove(); };
const forgetSaved = (addon) => [...addon.modal.saved.children].forEach(forgetLink);

// A download starts with link.click(), with a click event sent to a link that is not in the page (how the PDF
// library does it), or with a person clicking a link that is.
const clickLink = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () { if (!noteDownload(this)) return clickLink.call(this); };
HTMLAnchorElement.prototype.dispatchEvent = function (event) {
  if (event?.type === "click" && noteDownload(this)) return true;
  return EventTarget.prototype.dispatchEvent.call(this, event);
};
document.addEventListener("click", (e) => { const link = e.isTrusted && e.target.closest?.("a[download]"); if (link && noteDownload(link)) e.preventDefault(); }, true);

// ---- prompts for an AI assistant ----------------------------------------------------------------------
// A window over the tool with a prompt for each job the tool's automation file lists (core/prompts.js).
// A person copies one, fills in the parts in [brackets] and gives it to an AI assistant that can drive a
// browser; the prompt tells the assistant to do the whole job and to save without a "Save As" window.
const closePrompts = (addon) => { addon.modal.prompts?.remove(); addon.modal.prompts = null; };

async function copyText(text, box) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* no permission, or not a secure page */ }
  box.select();
  try { return document.execCommand("copy"); } catch { return false; }
}

async function showPrompts(addon) {
  if (addon.modal.prompts) return closePrompts(addon);
  const win = (addon.modal.prompts = el("div", "prompt-window")), box = el("div", "prompt-box");
  const close = el("button", "prompt-close", "\u00d7");
  close.type = "button";
  close.title = "Close";
  close.addEventListener("click", () => closePrompts(addon));
  win.addEventListener("click", (e) => { if (e.target === win) closePrompts(addon); });
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", `Prompts for an AI assistant: ${addon.name}`);
  box.append(close, el("h2", "", `Let an AI assistant use ${addon.name} for you`),
    el("p", "", "Copy a prompt, replace the parts in [brackets] with your own details, and give it to an AI assistant that can control a browser on this computer. It tells the assistant how to do the whole job by itself, and how to save the result straight into your folder so that no \u201cSave As\u201d window opens."));
  win.appendChild(box);
  addon.modal.overlay.appendChild(win);
  close.focus();
  if (addon.promptGuide === undefined) addon.promptGuide = await fetch(resolveUrl(addon.baseUrl, addon.automation), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (addon.modal.prompts !== win) return; // closed while loading
  for (const prompt of promptsFor(addon, addon.promptGuide, PUBLIC_SITE_URL)) {
    const item = el("div", "prompt-item"), head = el("div", "prompt-head"), text = el("textarea", "prompt-text"), copy = el("button", "prompt-copy", "Copy");
    text.value = prompt.text;
    text.spellcheck = false;
    text.setAttribute("aria-label", prompt.title);
    copy.type = "button";
    copy.addEventListener("click", async () => {
      copy.textContent = (await copyText(text.value, text)) ? "Copied" : "Press Ctrl+C to copy";
      setTimeout(() => { copy.textContent = "Copy"; }, 2000);
    });
    head.append(el("h3", "", prompt.title), copy);
    item.append(head, text);
    box.appendChild(item);
  }
}

// Full screen: the modal fills the whole browser window, and is how every tool opens.
// The close button works the same in both sizes.
const corners = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON_EXPAND = corners("M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5");
const ICON_SHRINK = corners("M3 8h5V3M21 8h-5V3M3 16h5v5M21 16h-5v5");

function setFullscreen(addon, on) {
  const { overlay, full } = addon.modal;
  overlay.classList.toggle("is-fullscreen", on);
  full.innerHTML = on ? ICON_SHRINK : ICON_EXPAND;
  full.title = on ? "Exit full screen" : "Full screen";
  full.setAttribute("aria-label", full.title);
  full.setAttribute("aria-pressed", String(on));
}

// Clear: put the tool back to how it starts. It asks for a second click, so a stray one cannot lose work.
function armClear(addon, on) {
  const { clear } = addon.modal;
  if (!clear) return;
  clearTimeout(addon.clearTimer);
  clear.classList.toggle("is-armed", on);
  clear.textContent = on ? "Click again to clear" : "Clear";
  clear.title = on ? "Everything in this tool will be reset" : "Reset this tool to how it starts";
  if (on) addon.clearTimer = setTimeout(() => armClear(addon, false), 4000);
}

async function resetAddon(addon) {
  await addon.mounting; // never reset a half-mounted tool
  forgetSaved(addon);
  for (const hook of ["onClose", "onReset"]) {
    try { addon.instance?.[hook]?.(); } catch (e) { console.error(`[${addon.id}] ${hook} failed`, e); }
  }
  addon.instance = null;
  addon.mounting = mountAddon(addon);
}

function buildModal(addon) {
  const overlay = el("div", "modal-overlay");
  const box = el("div", SIZE_CLASS[addon.size] || SIZE_CLASS.large);
  const clear = addon.clear === true ? el("button", "modal-clear") : null;
  const ai = addon.automation ? el("button", "modal-ai", "AI prompts") : null;
  const help = addon.guide ? el("button", "modal-help", "Help") : null;
  const full = el("button", "modal-fullscreen");
  const close = el("button", "close-modal", "\u00d7");
  const body = el("div", "addon-body");
  const saved = el("div", "saved-files"); // what the tool has saved, for scripts; see noteDownload
  saved.hidden = true;
  overlay.dataset.addon = addon.id;
  full.type = close.type = "button";
  close.title = "Close";
  box.append(...(clear ? [clear] : []), ...(ai ? [ai] : []), ...(help ? [help] : []), full, close, body, saved);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  addon.modal = { overlay, body, full, clear, saved };
  setFullscreen(addon, false);
  if (clear) {
    clear.type = "button";
    armClear(addon, false);
    clear.addEventListener("click", () => {
      if (!clear.classList.contains("is-armed")) return armClear(addon, true);
      armClear(addon, false);
      resetAddon(addon);
    });
  }
  if (ai) {
    ai.type = "button";
    ai.title = "Prompts to give an AI assistant, so that it does the job for you";
    ai.addEventListener("click", () => showPrompts(addon));
  }
  if (help) {
    help.type = "button";
    help.title = `How to use ${addon.name} (opens in a new tab)`;
    help.addEventListener("click", () => window.open(resolveUrl(addon.baseUrl, addon.guide), "_blank", "noopener"));
  }
  full.addEventListener("click", () => setFullscreen(addon, !overlay.classList.contains("is-fullscreen")));
  close.addEventListener("click", () => closeModal(addon));
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeModal(addon); });
  return addon.modal;
}

async function mountAddon(addon) {
  const { body, overlay } = addon.modal;
  overlay.dataset.state = "loading";
  body.textContent = "Loading\u2026";
  try {
    await Promise.all([...(addon.styles || []).map((s) => loadStyle(resolveUrl(addon.baseUrl, s))), ...(addon.scripts || []).map((s) => loadScript(resolveUrl(addon.baseUrl, s)))]);
    const mod = await import(resolveUrl(addon.baseUrl, addon.entry));
    body.textContent = "";
    addon.instance = (await mod.mount(body, { baseUrl: addon.baseUrl, close: () => closeModal(addon) })) || {};
    overlay.dataset.state = "ready";
  } catch (e) {
    overlay.dataset.state = "error";
    console.error(`[${addon.id}] failed to mount`, e);
    body.replaceChildren(el("div", "addon-load-error", `Could not load ${addon.name}: ${e.message}`));
    addon.mounting = null; // allow retry on next open
  }
}

function renderCard(addon) {
  const color = COLORS.includes(addon.color) ? addon.color : "blue";
  const card = el("div", "tool-card");
  const meta = el("div", "card-meta");
  meta.append(el("div", `card-icon icon-${color}`, addon.icon || "\ud83e\udde9"), el("h3", "", addon.name), el("p", "", addon.description || ""));
  const btn = el("button", `launch-action-btn icon-${color}`, `Open ${addon.name}`);
  btn.dataset.open = addon.id;
  btn.addEventListener("click", () => openModal(addon));
  card.append(meta, btn);
  card.dataset.search = [addon.name, addon.description, ...(addon.keywords || [])].join(" ").toLowerCase();
  addon.card = card;
  return card;
}

async function loadAddons() {
  const res = await fetch(REGISTRY_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`${REGISTRY_URL} returned ${res.status}`);
  const registry = await res.json();
  const results = await Promise.allSettled(
    registry.addons.map(async (entry) => {
      const baseUrl = new URL(encodeURIComponent(entry.path) + "/", new URL(REGISTRY_URL, location.href)).href;
      const r = await fetch(baseUrl + "addon.json", { cache: "no-store" });
      if (!r.ok) throw new Error(`${entry.path}/addon.json returned ${r.status}`);
      return { ...(await r.json()), baseUrl };
    })
  );
  return results.flatMap((r, i) => {
    if (r.status === "fulfilled") return [r.value];
    console.error("Addon skipped:", registry.addons[i].path, r.reason);
    return [];
  });
}

function applySearch() {
  const q = searchInput.value.toLowerCase().trim();
  let visible = 0;
  for (const card of grid.children) {
    const show = card.dataset.search.includes(q);
    card.style.display = show ? "flex" : "none";
    if (show) visible++;
  }
  noResults.style.display = visible === 0 ? "block" : "none";
}

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const prompting = addons.find((a) => a.modal?.prompts);
  if (prompting) return closePrompts(prompting); // Esc closes the prompts window first, then the tool
  for (const a of addons) if (a.modal?.overlay.style.display === "flex") closeModal(a);
});
searchInput.addEventListener("input", applySearch);

// index.html#mail-merge opens that tool straight away: a link, a bookmark, or a script driving the page.
function openFromAddress() {
  const addon = addons.find((a) => a.id === decodeURIComponent(location.hash.slice(1)));
  if (addon) openModal(addon);
}
window.addEventListener("hashchange", openFromAddress);

let addons = [];
if (location.protocol === "file:") {
  noResults.textContent = "Addons can't load from a file:// page. Double-click \"Start Dashboard.bat\" (or run: node tools/serve.mjs) and open http://localhost:8080/";
  noResults.style.display = "block";
} else try {
  addons = await loadAddons();
  addons.forEach((a) => grid.appendChild(renderCard(a)));
  openFromAddress();
  if (!addons.length) { noResults.textContent = "No addons installed. Copy an addon folder into the addons folder."; noResults.style.display = "block"; }
} catch (e) {
  console.error(e);
  noResults.textContent = "Could not load addons (" + e.message + "). Serve this folder over http, e.g. node tools/serve.mjs";
  noResults.style.display = "block";
}