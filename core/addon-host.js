// Tools Dashboard addon host.
// Reads addons/registry.json (generated live by tools/serve.mjs from the addons/ folder), fetches each addon's addon.json, renders a card per addon,
// and lazily mounts the addon's entry module inside a modal on first open.
//
// Addon contract:
//   addon.json  { id, name, description, icon, color, size: small|large|xl, entry,
//                 keywords?, styles?: [relative or absolute urls], scripts?: [urls], version? }
//   entry module exports mount(container, ctx) -> optional { onClose() }
//   ctx = { baseUrl, close() }

const REGISTRY_URL = "./addons/registry.json";
const SIZE_CLASS = { small: "modal-container", large: "modal-container-large", xl: "modal-container-xl" };
const COLORS = ["blue", "purple", "teal", "orange"];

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
  addon.modal.overlay.style.display = "flex";
  if (!addon.mounting) addon.mounting = mountAddon(addon);
}

function closeModal(addon) {
  addon.modal.overlay.style.display = "none";
  try { addon.instance?.onClose?.(); } catch (e) { console.error(`[${addon.id}] onClose failed`, e); }
}

function buildModal(addon) {
  const overlay = el("div", "modal-overlay");
  const box = el("div", SIZE_CLASS[addon.size] || SIZE_CLASS.large);
  const close = el("button", "close-modal", "\u00d7");
  const body = el("div", "addon-body");
  box.append(close, body);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  close.addEventListener("click", () => closeModal(addon));
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeModal(addon); });
  return { overlay, body };
}

async function mountAddon(addon) {
  const body = addon.modal.body;
  body.textContent = "Loading\u2026";
  try {
    await Promise.all([...(addon.styles || []).map((s) => loadStyle(resolveUrl(addon.baseUrl, s))), ...(addon.scripts || []).map((s) => loadScript(resolveUrl(addon.baseUrl, s)))]);
    const mod = await import(resolveUrl(addon.baseUrl, addon.entry));
    body.textContent = "";
    addon.instance = (await mod.mount(body, { baseUrl: addon.baseUrl, close: () => closeModal(addon) })) || {};
  } catch (e) {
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
  for (const a of addons) if (a.modal?.overlay.style.display === "flex") closeModal(a);
});
searchInput.addEventListener("input", applySearch);

let addons = [];
if (location.protocol === "file:") {
  noResults.textContent = "Addons can't load from a file:// page. Double-click \"Start Dashboard.bat\" (or run: node tools/serve.mjs) and open http://localhost:8080/";
  noResults.style.display = "block";
} else try {
  addons = await loadAddons();
  addons.forEach((a) => grid.appendChild(renderCard(a)));
  if (!addons.length) { noResults.textContent = "No addons installed. Copy an addon folder into the addons folder."; noResults.style.display = "block"; }
} catch (e) {
  console.error(e);
  noResults.textContent = "Could not load addons (" + e.message + "). Serve this folder over http, e.g. node tools/serve.mjs";
  noResults.style.display = "block";
}
