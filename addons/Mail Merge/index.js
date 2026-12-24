import { ENVELOPES, ENVELOPE_LIMITS, FONT_SIZES, MARGINS, PAPERS, START_SIZE, envelopeFormat, fontCss, letterFormat } from "./core/formats.js";
import { AVERY_5160, CUSTOM_FIELDS, CUSTOM_VENDOR, customProduct, describeProduct, labelFormat, productFromRow, productValues } from "./core/labels.js";
import { copyRecords, countEdits, cellTidier, rowsFromTable, suggestGreeting, suggestTemplate, tableFromRows } from "./core/data.js";
import { fieldToken, unknownFields } from "./core/template.js";
import { LINE_HEIGHT, envelopePlaces, envelopeSample, guides, layout, stampRect, textExtent } from "./core/layout.js";
import { PAGE_CSS, pageHtml, printDocument } from "./core/render-html.js";
import { fontsToEmbed, renderPdf, unsupportedInPdf } from "./core/render-pdf.js";
import { DOCX_MIME, dataUrlBytes, flowOverlaps, framesNeeded, renderDocx } from "./core/render-docx.js";
import { createEditor } from "./ui/editor.js";
import { createListEditor } from "./ui/list-editor.js";
import { allFonts, canListFonts, fontFiles, installedFonts } from "./ui/fonts.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "");
const KINDS = [
  { id: "letters", name: "Letters", detail: "One page per recipient", noun: "letter" },
  { id: "envelopes", name: "Envelopes", detail: "Any size", noun: "envelope" },
  { id: "labels", name: "Labels", detail: "Avery and other vendors", noun: "label" },
];
const MORE_FONTS = "__more";
const KEYS = { settings: "mail-merge.settings", custom: "mail-merge.customLabels", ret: "mail-merge.returnAddress.v2", oldRet: "mail-merge.returnAddress", stamp: "mail-merge.stamp" };
const STAMP_PX = 600; // longest side kept of a stamp picture: plenty for print at stamp size, small enough to remember
const STAMP_WIDTH = { min: 0.25, max: 4 }; // inches
const GOOD = "var(--accent-teal)", WARN = "#b45309", BAD = "#b91c1c";
// What can be dragged about on the envelope preview.
const MOVABLE = { return: "Drag to move the return address", delivery: "Drag to move the delivery address", stamp: "Drag to move the stamp" };
const HANDLE_PAD = 0.05; // inches a drag handle reaches past the text or picture it moves
const round2 = (v) => Math.round(v * 100) / 100;
const isPoint = (p, a, b) => !!p && Number.isFinite(p[a]) && Number.isFinite(p[b]);

const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode, or too big */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* private mode */ } },
};

const alignIcon = (a) => {
  const x = { left: [2, 2, 2], center: [2, 4, 3], right: [2, 6, 4] }[a];
  const w = [12, 8, 10];
  return `<svg viewBox="0 0 16 14" width="16" height="14" aria-hidden="true">${[2, 7, 12].map((y, i) => `<rect x="${x[i]}" y="${y - 1}" width="${w[i]}" height="2" rx="1" fill="currentColor"/>`).join("")}</svg>`;
};
const step = (n, title) => `<h3 class="mm-step-title"><span class="mm-num">${n}</span>${title}</h3>`;
const options = (items, label = (i) => `${i.name} (${i.detail})`) => items.map((i) => `<option value="${esc(i.id)}">${esc(label(i))}</option>`).join("");

const TEMPLATE = `
  <style>${PAGE_CSS}</style>
  <div class="mm" data-ref="app">
    <div class="mm-side">
      <h2 class="mm-title">Mail Merge</h2>
      <p class="mm-sub">Turn an Excel or CSV list into letters, envelopes or labels.</p>

      <section class="mm-step">
        ${step(1, "Start Mail Merge")}
        <div class="mm-seg">${KINDS.map((k) => `<button type="button" data-kind="${k.id}">${k.name}<small>${k.detail}</small></button>`).join("")}</div>

        <div data-only="labels">
          <div class="mm-row"><span class="mm-label">Label vendors</span><select data-ref="vendor"></select></div>
          <div class="mm-row mm-radios">
            <label><input type="radio" name="mm-feed" value="page" checked> Page printers</label>
            <label><input type="radio" name="mm-feed" value="continuous"> Continuous-feed printers</label>
          </div>
          <div class="mm-label mm-gap">Product number</div>
          <input type="search" data-ref="product-search" class="mm-search" placeholder="Search this vendor, e.g. 5160">
          <select data-ref="product" class="mm-products" size="6"></select>
          <div class="mm-muted hidden" data-ref="product-empty"></div>
          <dl class="mm-info" data-ref="info"></dl>
          <div class="mm-buttons">
            <button type="button" class="mm-btn" data-ref="details">Details&hellip;</button>
            <button type="button" class="mm-btn" data-ref="new-label">New Label&hellip;</button>
            <button type="button" class="mm-btn" data-ref="delete-label" disabled>Delete</button>
          </div>
          <div class="mm-form hidden" data-ref="label-form">
            <div class="mm-form-grid">
              <label class="mm-wide">Label name<input type="text" data-f="name" maxlength="60"></label>
              ${CUSTOM_FIELDS.map(([key, label]) => `<label>${label}<input type="number" data-f="${key}" min="0" step="any"></label>`).join("")}
            </div>
            <div class="mm-muted" data-ref="form-note"></div>
            <div class="mm-warn hidden" data-ref="form-errors"></div>
            <div class="mm-buttons">
              <button type="button" class="mm-btn mm-btn-main" data-ref="form-save">Save label</button>
              <button type="button" class="mm-btn" data-ref="form-close">Close</button>
            </div>
          </div>
        </div>

        <div data-only="envelopes">
          <div class="mm-row"><span class="mm-label">Envelope size</span>
            <select data-ref="envelope">${options(ENVELOPES)}<option value="custom">Custom size&hellip;</option></select></div>
          <div class="mm-row hidden" data-ref="envelope-custom">
            <span class="mm-label">Size</span><input type="number" data-ref="env-w" min="${ENVELOPE_LIMITS.min}" max="${ENVELOPE_LIMITS.max}" step="0.125" title="One side, in inches">
            <span class="mm-muted">x</span><input type="number" data-ref="env-h" min="${ENVELOPE_LIMITS.min}" max="${ENVELOPE_LIMITS.max}" step="0.125" title="The other side, in inches"><span class="mm-muted">inches &middot; printed with the long edge across</span>
          </div>
        </div>

        <div data-only="letters">
          <div class="mm-row"><span class="mm-label">Paper</span><select data-ref="paper">${options(PAPERS)}</select></div>
          <div class="mm-row"><span class="mm-label">Margins</span><select data-ref="margins">${options(MARGINS)}</select></div>
        </div>
      </section>

      <section class="mm-step">
        ${step(2, "Select Recipients")}
        <div class="mm-drop" data-ref="drop">Drop your contact list here<span>.xlsx, .xls or .csv &middot; or click to browse</span>
          <div class="mm-fileinfo" data-ref="fileinfo"></div></div>
        <input type="file" data-ref="input" accept=".xlsx,.xls,.csv" style="display:none">
        <div class="mm-row hidden" data-ref="sheet-row"><span class="mm-label">Sheet</span><select data-ref="sheet"></select></div>
        <div class="mm-buttons hidden" data-ref="list-row">
          <button type="button" class="mm-btn" data-ref="view-list" title="See every row of the list and correct anything that is wrong">View or edit the list</button>
        </div>
      </section>

      <section class="mm-step">
        ${step(3, "Insert Merge Fields")}
        <p class="mm-hint">Click in a box below where the field should go, then click its name. Type any other text, spaces and new lines yourself:
          spaces at the start of a line move it across, blank lines above the text move it down.
          Formatting applies to the line the cursor is on, or to every line you select.</p>
        <div class="mm-fields" data-ref="fields"></div>

        <div class="mm-bar" data-ref="bar">
          <select data-ref="font" title="Font"></select>
          <select data-ref="size" title="Font size">${FONT_SIZES.map((s) => `<option>${s}</option>`).join("")}</select>
          <button type="button" data-toggle="bold" title="Bold (Ctrl+B)"><b>B</b></button>
          <button type="button" data-toggle="italic" title="Italic (Ctrl+I)"><i>I</i></button>
          <button type="button" data-toggle="underline" title="Underline (Ctrl+U)"><u>U</u></button>
          <input type="color" data-ref="color" title="Text color" value="#000000">
          <span class="mm-bar-sep"></span>
          ${["left", "center", "right"].map((a) => `<button type="button" data-align="${a}" title="Align ${a}">${alignIcon(a)}</button>`).join("")}
        </div>

        <div data-only="envelopes">
          <div class="mm-label mm-gap">Return address <em>(optional)</em></div>
          <div data-ref="ed-return" data-placeholder="Your name, street address, city / state / ZIP"></div>
          <div class="mm-label mm-gap">Delivery address</div>
          <div data-ref="ed-envelopes"></div>
          <div class="mm-label mm-gap">Stamp image <em>(optional, starts in the top right corner)</em></div>
          <div class="mm-drop mm-drop-small" data-ref="stamp-drop">Drop a stamp image here<span>.png or .jpg &middot; or click to browse</span></div>
          <input type="file" data-ref="stamp-input" accept="image/png,image/jpeg,image/gif,image/webp,image/bmp" style="display:none">
          <div class="mm-row hidden" data-ref="stamp-row">
            <img class="mm-thumb" data-ref="stamp-thumb" alt="">
            <span class="mm-muted mm-grow" data-ref="stamp-name"></span>
            <input type="number" data-ref="stamp-w" min="${STAMP_WIDTH.min}" max="${STAMP_WIDTH.max}" step="0.05" title="Width of the stamp image in inches; the height follows">
            <span class="mm-muted">in. wide</span>
            <button type="button" class="mm-btn" data-ref="stamp-remove">Remove</button>
          </div>
        </div>
        <div data-only="labels">
          <div class="mm-label mm-gap">Label</div>
          <div data-ref="ed-labels"></div>
        </div>
        <div data-only="letters">
          <div class="mm-label mm-gap">Letter</div>
          <div data-ref="ed-letters" class="mm-editor-tall"></div>
        </div>
        <div class="mm-warn hidden" data-ref="unknown"></div>

        <div class="mm-row"><span class="mm-label" data-ref="start-label"></span>
          <input type="number" data-ref="startAt" min="1" value="1"><span class="mm-muted" data-ref="start-note"></span></div>
        <div class="mm-row" data-only="labels"><span class="mm-label">Text position</span>
          <select data-ref="valign" class="mm-short"><option value="top" selected>Top</option><option value="center">Middle</option><option value="bottom">Bottom</option></select></div>
        <div class="mm-row" data-only="envelopes"><span class="mm-label">Delivery address</span>
          <input type="number" data-ref="x" min="0.25" step="0.125"><span class="mm-muted">in. from left</span>
          <input type="number" data-ref="y" min="0.25" step="0.125"><span class="mm-muted">in. from top</span></div>
        <label class="checkbox-label mm-check" data-ref="shrink-row"><input type="checkbox" data-ref="shrink" checked><span>Shrink text that is too long to fit</span></label>
      </section>

      <section class="mm-step">
        ${step(5, "Finish &amp; Merge")}
        <div class="mm-actions">
          <button class="btn btn-purple" data-ref="print" disabled>Print</button>
          <button class="btn btn-purple" data-ref="pdf" disabled>Save as PDF</button>
          <button class="btn btn-purple" data-ref="docx" disabled>Save as Word</button>
          <button class="btn btn-purple" data-ref="gdoc" disabled title="Downloads a file laid out for Google Docs: upload it to Google Drive and open it there with Google Docs">Save for Google Docs</button>
        </div>
        <p class="mm-hint" data-ref="print-tip"></p>
        <div class="mm-status" data-ref="status"></div>
      </section>
    </div>

    <div class="mm-main">
      <div class="mm-prevbar">
        ${step(4, "Preview Results")}
        <div class="mm-nav">
          <button type="button" data-nav="first" title="First">&laquo;</button>
          <button type="button" data-nav="prev" title="Previous">&lsaquo;</button>
          <span class="mm-goto" data-ref="pageinfo">
            <span data-ref="page-unit"></span>
            <input type="number" data-ref="goto" min="1" step="1" inputmode="numeric">
            <span data-ref="page-total"></span>
          </span>
          <button type="button" data-nav="next" title="Next">&rsaquo;</button>
          <button type="button" data-nav="last" title="Last">&raquo;</button>
        </div>
      </div>
      <div class="mm-stats" data-ref="stats"></div>
      <div class="mm-move" data-only="envelopes">
        <span class="mm-muted">Drag the return address, the delivery address or the stamp to where it should print.</span>
        <button type="button" class="mm-btn" data-ref="reset-place" disabled>Reset positions</button>
      </div>
      <div class="mm-stage" data-ref="stage"></div>
    </div>
    <div class="mm-list hidden" data-ref="list"></div>
  </div>`;

export function mount(root) {
  root.innerHTML = TEMPLATE;
  const $ = (n) => root.querySelector(`[data-ref="${n}"]`);
  const saved = store.get(KEYS.settings, {});
  const byId = (items, id) => items.find((i) => i.id === id) || items[0];

  const state = {
    kind: KINDS.some((k) => k.id === saved.kind) ? saved.kind : "labels",
    vendors: [], custom: store.get(KEYS.custom, []).filter((p) => p && p.label && p.page),
    vendor: AVERY_5160.vendor, product: AVERY_5160, feed: "page", feedWanted: "page",
    envelope: saved.envelope === "custom" || ENVELOPES.some((e) => e.id === saved.envelope) ? saved.envelope : ENVELOPES[0].id,
    envelopeCustom: { width: Number(saved.envelopeCustom?.width) || 9.5, height: Number(saved.envelopeCustom?.height) || 4.125 },
    paper: byId(PAPERS, saved.paper).id, margins: byId(MARGINS, saved.margins).id,
    workbook: null, fileName: "", baseName: "mail-merge", columns: [], records: [],
    original: [], // the rows as they were loaded, to show and undo corrections made in the list
    tables: new Map(), // sheet name -> { columns, records, original }: corrections survive a look at another sheet
    format: null, page: 0, result: { pages: [], stats: null }, active: null,
    stamp: null, // { data (PNG data URL), src (blob URL of the same picture), name, ratio (height / width), width (inches) }
    reading: null, // the stamp picture while it is still being read; a save waits for it
    // Where the return address and the stamp were dragged to on the envelope; null = the usual place.
    // (The delivery address has its own two boxes in step 3.)
    place: {
      return: isPoint(saved.place?.return, "x", "y") ? { x: saved.place.return.x, y: saved.place.return.y } : null,
      stamp: isPoint(saved.place?.stamp, "right", "top") ? { right: saved.place.stamp.right, top: saved.place.stamp.top } : null,
    },
    sample: null, // the envelope shown while there is nothing to merge
  };
  let printFrame = null, timer = 0, fonts = installedFonts(), everyFont = false;
  let drag = null, shownScale = 1; // something being dragged on the preview; how much the preview is scaled
  let alive = true; // false once Clear has thrown this copy away: nothing it still does may be saved

  // Text is measured with the browser's own font metrics, so the preview, print and PDF agree.
  const canvas = document.createElement("canvas").getContext("2d");
  const fontString = (s, size) => `${s.italic ? "italic " : ""}${s.bold ? "bold " : ""}${size}px ${fontCss(s.fontFamily)}`;
  const measure = (text, s) => { canvas.font = fontString(s, s.fontSize); return canvas.measureText(text).width; }; // px at N px == pt at N pt
  const baselines = new Map();
  measure.baseline = (s) => {
    const key = fontString(s, 100);
    if (!baselines.has(key)) {
      canvas.font = key;
      const m = canvas.measureText("Hg"), up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent;
      // Where a browser puts the baseline inside a line box of LINE_HEIGHT.
      baselines.set(key, Number.isFinite(up) && Number.isFinite(down) && up + down > 0 ? ((LINE_HEIGHT * 100 - (up + down)) / 2 + up) / 100 : 0.95);
    }
    return baselines.get(key);
  };

  const kind = () => KINDS.find((k) => k.id === state.kind);
  // link: { href, text } adds a link after the message.
  const setStatus = (text, color, link) => {
    $("status").textContent = text;
    $("status").style.color = color || "var(--text-muted)";
    if (link) $("status").append(" ", Object.assign(document.createElement("a"), { href: link.href, textContent: link.text, target: "_blank", rel: "noopener" }));
  };
  const persist = () => alive && store.set(KEYS.settings, {
    kind: state.kind, vendor: state.vendor, product: state.product.name, feed: state.feed,
    envelope: state.envelope, envelopeCustom: state.envelopeCustom, paper: state.paper, margins: state.margins,
    place: { delivery: { x: Number($("x").value), y: Number($("y").value) }, ...state.place },
  });

  const envelopeNow = () => envelopeFormat(state.envelope === "custom" ? state.envelopeCustom : byId(ENVELOPES, state.envelope));
  function currentFormat() {
    if (state.kind === "labels") return labelFormat(state.product);
    if (state.kind === "letters") return letterFormat(byId(PAPERS, state.paper), byId(MARGINS, state.margins));
    return envelopeNow();
  }

  // ---- editors and the formatting bar --------------------------------------------------------
  const refreshSoon = () => { clearTimeout(timer); timer = setTimeout(refresh, 120); };
  const hooks = {
    onChange: (editor) => { if (editor === editors.return && alive) store.set(KEYS.ret, editor.getLines()); refreshSoon(); if (editor === state.active) syncBar(); },
    onSelect: (editor) => { state.active = editor; syncBar(); },
  };
  const editors = {
    labels: createEditor($("ed-labels"), { base: { fontSize: START_SIZE.labels }, ...hooks }),
    envelopes: createEditor($("ed-envelopes"), { base: { fontSize: START_SIZE.envelopes }, ...hooks }),
    return: createEditor($("ed-return"), { base: { fontSize: START_SIZE.return }, ...hooks }),
    letters: createEditor($("ed-letters"), { base: { fontSize: START_SIZE.letters }, ...hooks }),
  };
  const shownEditors = () => (state.kind === "envelopes" ? [editors.return, editors.envelopes] : [editors[state.kind]]);

  function renderFonts() {
    $("font").innerHTML = fonts.map((f) => `<option>${esc(f)}</option>`).join("") + (canListFonts() && !everyFont ? `<option value="${MORE_FONTS}">More fonts\u2026</option>` : "");
  }

  function syncBar() {
    const s = state.active.current();
    if (!fonts.includes(s.fontFamily)) { fonts = [...fonts, s.fontFamily].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })); renderFonts(); }
    $("font").value = s.fontFamily;
    if (![...$("size").options].some((o) => Number(o.value) === s.fontSize)) $("size").add(new Option(String(s.fontSize)));
    $("size").value = String(s.fontSize);
    $("color").value = /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : "#000000";
    $("bar").querySelectorAll("[data-toggle]").forEach((b) => b.classList.toggle("active", !!s[b.dataset.toggle]));
    $("bar").querySelectorAll("[data-align]").forEach((b) => b.classList.toggle("active", b.dataset.align === s.align));
    for (const e of Object.values(editors)) e.el.classList.toggle("mm-target", e === state.active);
  }

  async function moreFonts() {
    try {
      fonts = await allFonts();
      everyFont = true;
      setStatus(`${fonts.length} fonts from this computer are now in the font list.`, GOOD);
    } catch {
      setStatus("The full font list needs permission to see this computer's fonts. The common ones are still available.", WARN);
    }
    renderFonts();
    syncBar();
  }

  // ---- step 1: what to make --------------------------------------------------------------------
  const vendorNames = () => [...state.vendors.map((v) => v.name), CUSTOM_VENDOR];
  function vendorProducts(name) {
    if (name === CUSTOM_VENDOR) return state.custom;
    const v = state.vendors.find((x) => x.name === name);
    if (!v) return [];
    if (!v.cache) v.cache = v.products.map((row) => productFromRow(v.name, row));
    return v.cache;
  }
  const shownProducts = () => {
    const q = $("product-search").value.trim().toLowerCase();
    return vendorProducts(state.vendor).map((p, i) => [p, i])
      .filter(([p]) => !!p.continuous === (state.feed === "continuous") && (!q || `${p.name} ${p.type || ""}`.toLowerCase().includes(q)));
  };

  function renderProducts() {
    const shown = shownProducts();
    $("product").innerHTML = shown.map(([p, i]) => `<option value="${i}" title="${esc(p.type || "")}">${esc(p.name)}</option>`).join("");
    const at = vendorProducts(state.vendor).indexOf(state.product);
    if (shown.some(([, i]) => i === at)) $("product").value = String(at);
    $("product-empty").classList.toggle("hidden", shown.length > 0);
    $("product-empty").textContent = shown.length ? "" : state.vendor === CUSTOM_VENDOR && !state.custom.length
      ? "No custom labels yet. Click New Label to add one." : "Nothing here matches. Try another search, vendor or printer type.";
  }

  function renderLabelInfo() {
    const d = describeProduct(state.product);
    $("info").innerHTML = [["Using", `${state.product.vendor} \u00b7 ${state.product.name}`], ["Type", d.type], ["Height", d.height], ["Width", d.width], ["Page size", d.pageSize], ["Labels", d.perSheet]]
      .map(([k, v]) => `<dt>${k}:</dt><dd>${esc(v)}</dd>`).join("");
    $("delete-label").disabled = !state.product.custom;
  }

  function selectProduct(product, { keepForm = false } = {}) {
    state.product = product;
    state.page = 0;
    if (!keepForm) $("label-form").classList.add("hidden");
    renderProducts();
    renderLabelInfo();
    persist();
    syncKind();
    refresh();
  }

  // Show a vendor's list and pick a product from it: the wanted one if it is there, otherwise the first.
  function showVendor(name, wanted) {
    state.vendor = vendorNames().includes(name) ? name : AVERY_5160.vendor;
    $("vendor").value = state.vendor;
    const all = vendorProducts(state.vendor);
    let product = wanted && all.find((p) => p.name === wanted);
    const has = (feed) => all.some((p) => !!p.continuous === (feed === "continuous"));
    if (product) state.feed = product.continuous ? "continuous" : "page";
    // Label-printer vendors only have continuous-feed products (and most vendors have none): show what there is.
    else state.feed = has(state.feedWanted) || !all.length ? state.feedWanted : state.feedWanted === "page" ? "continuous" : "page";
    root.querySelectorAll('input[name="mm-feed"]').forEach((r) => (r.checked = r.value === state.feed));
    product = product || shownProducts()[0]?.[0];
    if (product) selectProduct(product); else renderProducts();
  }

  async function loadLabels() {
    try {
      const res = await fetch(new URL("data/labels.json", import.meta.url));
      if (!res.ok) throw new Error(res.status);
      state.vendors = (await res.json()).vendors;
    } catch (e) {
      console.error("[mail-merge] label list not loaded", e);
      const p = AVERY_5160;
      state.vendors = [{ name: p.vendor, products: [[p.name, p.type, 0, p.page.width, p.page.height, p.label.width, p.label.height, p.cols, p.rows, p.margin.left, p.margin.top, p.pitch.x, p.pitch.y]] }];
      setStatus("The label product list could not be loaded, so only Avery 5160 and custom labels are available.", WARN);
    }
    $("vendor").innerHTML = vendorNames().map((n) => `<option>${esc(n)}</option>`).join("");
    const fallback = vendorProducts(AVERY_5160.vendor).find((p) => p.name.startsWith("5160 "))?.name;
    if (saved.vendor && vendorProducts(saved.vendor).some((p) => p.name === saved.product)) showVendor(saved.vendor, saved.product);
    else showVendor(AVERY_5160.vendor, fallback);
  }

  function openForm(product, editable, note) {
    const values = productValues(product);
    $("label-form").querySelectorAll("[data-f]").forEach((input) => {
      const v = values[input.dataset.f];
      input.value = typeof v === "number" ? String(+v.toFixed(4)) : v ?? "";
      input.disabled = !editable;
    });
    $("form-note").textContent = note;
    $("form-errors").classList.add("hidden");
    $("form-save").classList.toggle("hidden", !editable);
    $("label-form").classList.remove("hidden");
  }

  function saveLabel() {
    const values = {};
    $("label-form").querySelectorAll("[data-f]").forEach((input) => (values[input.dataset.f] = input.value));
    const { product, errors } = customProduct(values);
    $("form-errors").classList.toggle("hidden", !errors);
    if (errors) { $("form-errors").textContent = errors.join(" "); return; }
    state.custom = [...state.custom.filter((p) => p.name.toLowerCase() !== product.name.toLowerCase()), product]
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    store.set(KEYS.custom, state.custom);
    $("product-search").value = "";
    showVendor(CUSTOM_VENDOR, product.name);
    setStatus(`Saved custom label \u201c${product.name}\u201d under ${CUSTOM_VENDOR}.`, GOOD);
  }

  function deleteLabel() {
    if (!state.product.custom) return;
    const name = state.product.name;
    state.custom = state.custom.filter((p) => p !== state.product);
    store.set(KEYS.custom, state.custom);
    if (state.custom.length) showVendor(CUSTOM_VENDOR);
    else showVendor(AVERY_5160.vendor, vendorProducts(AVERY_5160.vendor).find((p) => p.name.startsWith("5160 "))?.name);
    setStatus(`Deleted custom label \u201c${name}\u201d.`, GOOD);
  }

  function syncEnvelope({ resetPosition = false } = {}) {
    $("envelope").value = state.envelope;
    $("envelope-custom").classList.toggle("hidden", state.envelope !== "custom");
    $("env-w").value = state.envelopeCustom.width;
    $("env-h").value = state.envelopeCustom.height;
    const f = envelopeNow();
    $("x").max = f.page.width - 1.5;
    $("y").max = f.page.height - 0.75;
    if (resetPosition || !$("x").value) { $("x").value = f.delivery.x; $("y").value = f.delivery.y; }
    if (resetPosition) state.place = { return: null, stamp: null };
  }

  // ---- where things sit on the envelope ------------------------------------------------------------
  const placeSettings = () => ({
    x: $("x").value, y: $("y").value, returnX: state.place.return?.x, returnY: state.place.return?.y,
    stamp: state.stamp && { ...state.stamp, ...state.place.stamp },
  });
  const isMoved = () => {
    const f = envelopeNow(), at = envelopePlaces(f, placeSettings()).delivery;
    return !!(state.place.return || state.place.stamp) || at.x !== f.delivery.x || at.y !== f.delivery.y;
  };
  // Where a dragged thing ends up when its top left corner is taken to x, y (inches): kept on the envelope.
  function placeAt(role, x, y, width) {
    const s = placeSettings();
    if (role === "delivery") Object.assign(s, { x: round2(x), y: round2(y) });
    else if (role === "return") Object.assign(s, { returnX: round2(x), returnY: round2(y) });
    else s.stamp = { ...s.stamp, right: round2(x + width), top: round2(y) };
    return envelopePlaces(state.format, s)[role];
  }
  function moveTo(role, at) {
    const tidy = (v) => +v.toFixed(4); // already rounded, or stopped at an edge
    if (role === "delivery") { $("x").value = tidy(at.x); $("y").value = tidy(at.y); }
    else if (role === "return") state.place.return = { x: tidy(at.x), y: tidy(at.y) };
    else state.place.stamp = { right: tidy(at.x + at.width), top: tidy(at.y) };
    persist();
  }

  // ---- envelope stamp picture ------------------------------------------------------------------
  const blobUrl = (dataUrl) => URL.createObjectURL(new Blob([dataUrlBytes(dataUrl)], { type: dataUrl.slice(5, dataUrl.indexOf(";")) }));
  const clampStamp = (w) => Math.min(STAMP_WIDTH.max, Math.max(STAMP_WIDTH.min, Math.round(w * 100) / 100));

  function setStamp(stamp) {
    if (state.stamp) URL.revokeObjectURL(state.stamp.src);
    state.stamp = stamp && { ...stamp, src: blobUrl(stamp.data) };
    if (alive) { if (stamp) store.set(KEYS.stamp, stamp); else store.remove(KEYS.stamp); }
    $("stamp-row").classList.toggle("hidden", !state.stamp);
    $("stamp-thumb").src = state.stamp?.src || "";
    $("stamp-name").textContent = state.stamp?.name || "";
    $("stamp-w").value = state.stamp?.width || "";
  }

  // Any picture the browser can open is redrawn as a PNG, so print, PDF and Word all get the same file.
  async function loadStamp(file) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); } catch { return setStatus(`Could not open ${file.name} as a picture. Use a .png or .jpg file.`, BAD); }
    const scale = Math.min(1, STAMP_PX / Math.max(bitmap.width, bitmap.height));
    const c = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
    c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
    bitmap.close?.();
    const stamp = { data: c.toDataURL("image/png"), name: file.name, ratio: c.height / c.width };
    setStamp({ ...stamp, width: clampStamp(stampRect(envelopeNow(), stamp).width) }); // starts as big as a postage stamp
    $("stamp-input").value = "";
    refresh();
    setStatus("Stamp image added to every envelope. Drag it in the preview to move it; change its width to resize it.", GOOD);
  }

  // Everything that depends on letters / envelopes / labels being chosen.
  function syncKind() {
    root.querySelectorAll("[data-kind]").forEach((b) => b.classList.toggle("active", b.dataset.kind === state.kind));
    root.querySelectorAll("[data-only]").forEach((el) => el.classList.toggle("hidden", el.dataset.only !== state.kind));
    $("app").dataset.mode = state.kind;
    $("shrink-row").classList.toggle("hidden", state.kind === "letters");
    $("start-label").textContent = `Start at ${kind().noun}`;
    if (!shownEditors().includes(state.active)) state.active = editors[state.kind];
    const f = currentFormat();
    $("print-tip").textContent = state.kind === "labels"
      ? `Printing: load ${state.product.name} sheets and set Scale to 100% / Actual size (not \u201cFit to page\u201d) with Margins: None. Try one plain sheet first and hold it against the labels.`
      : state.kind === "envelopes"
        ? `Printing: choose paper size ${f.name} (${f.detail}) in the print dialog, Margins: None, Scale 100%. Feed direction depends on your printer.`
        : `Printing: choose ${f.name} paper, Scale 100% and Margins: None - the letter's own margins are already on the page.`;
    syncBar();
  }

  // ---- step 3: fields ----------------------------------------------------------------------------
  function renderFields() {
    $("fields").innerHTML = state.columns.length
      ? state.columns.map((c) => `<button type="button" class="mm-chip" data-field="${esc(c)}" title="Insert ${esc(fieldToken(c))}">${esc(c)}</button>`).join("") +
        `<button type="button" class="mm-chip mm-chip-alt" data-insert="block" title="Insert name, street and city / state / zip">Address Block</button>` +
        `<button type="button" class="mm-chip mm-chip-alt" data-insert="greeting" title="Insert a greeting such as Dear \u00abFirst Name\u00bb,">Greeting Line</button>`
      : `<span class="mm-muted">Your column names appear here once a list is selected.</span>`;
  }

  // Fill in a starting layout from the column names, in every box the user has not typed in yet.
  // Returns the kinds (labels / envelopes / letters) that were filled.
  function suggest() {
    const block = suggestTemplate(state.columns);
    if (!block) return [];
    const lines = block.split("\n");
    const filled = [];
    for (const k of ["labels", "envelopes"]) if (editors[k].isPristine()) { editors[k].setText(lines); filled.push(k); }
    if (editors.letters.isPristine()) {
      const greeting = suggestGreeting(state.columns);
      editors.letters.setText([...lines, "", ...(greeting ? [greeting, ""] : []), ""]);
      filled.push("letters");
    }
    return filled;
  }

  function settings() {
    const base = { lines: editors[state.kind].getLines(), startAt: Number($("startAt").value), shrink: $("shrink").checked };
    if (state.kind === "labels") return { ...base, valign: $("valign").value };
    if (state.kind === "envelopes") return { ...base, returnLines: editors.return.getLines(), ...placeSettings() };
    return base;
  }

  // ---- merge + preview ---------------------------------------------------------------------------
  function refresh() {
    clearTimeout(timer);
    timer = 0;
    for (const editor of Object.values(editors)) editor.sync(); // text a script put in a box, without the events typing sends
    state.format = currentFormat();
    const chosen = settings();
    state.result = layout(state.format, state.records, chosen, measure);
    const { pages, stats } = state.result;
    state.page = Math.min(Math.max(0, state.page), Math.max(0, pages.length - 1));
    const envelopes = state.kind === "envelopes";
    // With nothing to merge yet, an envelope still shows what has been typed in either box, and the stamp.
    state.sample = envelopes && !pages.length ? envelopeSample(state.format, chosen, measure) : null;
    $("reset-place").disabled = !envelopes || !isMoved();

    const unknown = state.columns.length ? unknownFields(shownEditors().flatMap((e) => e.getLines()), state.columns) : [];
    $("unknown").classList.toggle("hidden", !unknown.length);
    $("unknown").textContent = unknown.length ? `Not a column in this list (prints blank): ${unknown.map(fieldToken).join(" ")}` : "";

    $("startAt").max = Math.max(1, state.records.length);
    $("start-note").textContent = state.records.length ? `of ${state.records.length.toLocaleString()} \u00b7 earlier ones are left out` : "";

    const unit = state.format.unit;
    const parts = [];
    if (!state.records.length) parts.push("Select a recipient list to begin.");
    else if (!stats.recipients) {
      parts.push(shownEditors().every((e) => e.isEmpty()) ? "Insert merge fields to build the layout."
        : stats.before >= state.records.length ? "Nothing to merge: Start at is past the end of the list." : "Nothing to merge: the fields used are empty for every row.");
    } else {
      parts.push(`${plural(stats.recipients, "recipient")} \u00b7 ${plural(stats.pages, unit)}`);
      if (envelopes && editors.envelopes.isEmpty()) parts.push("return address only - the Delivery address box is empty");
      if (stats.before) parts.push(`starting at ${kind().noun} ${(stats.before + 1).toLocaleString()}`);
      if (stats.skipped) parts.push(`${plural(stats.skipped, "blank row")} skipped`);
      if (stats.shrunk) parts.push(`${stats.shrunk.toLocaleString()} shrunk to fit`);
    }
    $("stats").innerHTML = esc(parts.join(" \u00b7 ")) + (stats.overflow ? ` \u00b7 <b class="mm-bad">${stats.overflow.toLocaleString()} too long - text is cut off (outlined in red)</b>` : "");

    const ready = pages.length > 0;
    for (const b of ["print", "pdf", "docx", "gdoc"]) $(b).disabled = !ready;
    // "Sheet [3] of 12": the box takes a number to go straight to that sheet, envelope or page.
    $("pageinfo").classList.toggle("mm-off", !ready);
    $("page-unit").textContent = `${unit[0].toUpperCase()}${unit.slice(1)}`;
    $("page-total").textContent = `of ${pages.length.toLocaleString()}`;
    Object.assign($("goto"), { max: Math.max(1, pages.length), value: ready ? state.page + 1 : "", disabled: !ready });
    $("goto").title = $("goto").ariaLabel = `Type the ${unit} to go to (1 to ${Math.max(1, pages.length).toLocaleString()}) and press Enter`;
    root.querySelectorAll("[data-nav]").forEach((b) => {
      const back = b.dataset.nav === "first" || b.dataset.nav === "prev";
      b.disabled = !ready || (back ? state.page === 0 : state.page === pages.length - 1);
    });
    drawPreview();
  }

  // A handle over each thing on an envelope that can be dragged: the text of an address, the stamp picture.
  function handlesOf(page) {
    const grown = (r) => ({ x: r.x - HANDLE_PAD, y: r.y - HANDLE_PAD, width: r.width + 2 * HANDLE_PAD, height: r.height + 2 * HANDLE_PAD });
    return [
      ...page.blocks.filter((b) => MOVABLE[b.role]).map((b) => ({ role: b.role, title: MOVABLE[b.role], ...grown(textExtent(b, measure)) })),
      ...(page.images || []).filter((i) => MOVABLE[i.role]).map((i) => ({ role: i.role, title: MOVABLE[i.role], ...grown(i) })),
    ];
  }

  function drawPreview() {
    const f = state.format;
    if (!f || drag) return; // a drag moves what is on screen; it is redrawn when the drag ends
    const page = state.result.pages[state.page] || state.sample || { ...f.page, blocks: [] };
    const available = $("stage").clientWidth - 34;
    if (available <= 0) return; // modal hidden
    const scale = shownScale = Math.min(1.15, available / (page.width * 96));
    const handles = state.kind === "envelopes" ? handlesOf(page) : [];
    $("stage").innerHTML = `<div class="mm-sheet" style="width:${page.width * 96 * scale}px;height:${page.height * 96 * scale}px">` +
      `<div style="transform:scale(${scale});transform-origin:0 0;width:${page.width}in">${pageHtml(page, { guides: page.images ? [] : guides(f), flagOverflow: true, handles })}</div></div>`;
  }

  // ---- dragging on the envelope preview ------------------------------------------------------------
  function startDrag(e) {
    const handle = e.target.closest(".mmp-handle");
    if (!handle || drag || e.button !== 0 || state.kind !== "envelopes") return;
    const role = handle.dataset.role, from = envelopePlaces(state.format, placeSettings())[role];
    if (!from) return;
    e.preventDefault();
    const moved = [handle, ...$("stage").querySelectorAll(`.mmp-block[data-role="${role}"], .mmp-image[data-role="${role}"]`)];
    drag = { role, pointer: e.pointerId, x: e.clientX, y: e.clientY, from, at: from, moved };
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("mmp-moving");
  }

  function moveDrag(e) {
    if (!drag || e.pointerId !== drag.pointer) return;
    const inches = 96 * shownScale; // screen pixels per inch of envelope
    drag.at = placeAt(drag.role, drag.from.x + (e.clientX - drag.x) / inches, drag.from.y + (e.clientY - drag.y) / inches, drag.from.width);
    const shift = `translate(${drag.at.x - drag.from.x}in, ${drag.at.y - drag.from.y}in)`;
    for (const el of drag.moved) el.style.transform = shift;
  }

  // keep: false leaves the thing where it was (the drag was interrupted, or the window was closed).
  function endDrag(keep) {
    if (!drag) return;
    const { role, from, at } = drag;
    drag = null;
    if (keep && (at.x !== from.x || at.y !== from.y)) moveTo(role, at);
    refresh();
  }

  // ---- recipients --------------------------------------------------------------------------------
  async function readWorkbook(file) {
    if (!window.XLSX) throw new Error("the spreadsheet reader did not load (check your connection)");
    const buf = await file.arrayBuffer();
    if (!/\.(csv|txt)$/i.test(file.name)) return XLSX.read(buf, { type: "array" });
    let text;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { text = new TextDecoder("windows-1252").decode(buf); }
    return XLSX.read(text, { type: "string", raw: true }); // raw: keep ZIP codes like 07030 as typed
  }

  const readSheet = (name) => tableFromRows(XLSX.utils.sheet_to_json(state.workbook.Sheets[name], { header: 1, defval: "", raw: false, blankrows: false }));

  function showFileInfo() {
    const edits = countEdits(state.records, state.original, state.columns);
    $("fileinfo").textContent = `${state.fileName} \u00b7 ${plural(state.records.length, "row")}, ${plural(state.columns.length, "column")}${edits ? ` \u00b7 ${plural(edits, "cell")} changed here` : ""}`;
    $("list-row").classList.toggle("hidden", !state.columns.length);
  }

  function useSheet(name) {
    if (!state.tables.has(name)) {
      const table = readSheet(name);
      state.tables.set(name, { ...table, original: copyRecords(table.records) });
    }
    const { columns, records, original } = state.tables.get(name);
    state.columns = columns; state.records = records; state.original = original; state.page = 0;
    listEditor.close();
    $("startAt").value = 1;
    const filled = suggest();
    showFileInfo();
    renderFields();
    syncBar();
    refresh();
    if (!records.length) setStatus("No rows found on that sheet. The first row must hold the column names.", BAD);
    else setStatus(filled.includes(state.kind) ? "List loaded and an address layout was filled in from your column names. Adjust it in step 3 if needed."
      : editors[state.kind].isEmpty() ? "List loaded. Build the layout in step 3." : "List loaded. Your layout was kept; check it against the new columns in step 3.", GOOD);
  }

  async function load(file) {
    try {
      state.workbook = await readWorkbook(file);
      state.tables = new Map();
      state.fileName = file.name;
      state.baseName = file.name.replace(/\.[^.]+$/, "") || "mail-merge";
      const names = state.workbook.SheetNames;
      $("sheet").innerHTML = names.map((n) => `<option>${esc(n)}</option>`).join("");
      $("sheet-row").classList.toggle("hidden", names.length < 2);
      const first = names.find((n) => readSheet(n).records.length) || names[0];
      $("sheet").value = first;
      useSheet(first);
    } catch (e) {
      setStatus("Could not read that file: " + e.message, BAD);
    }
  }

  // ---- finish ------------------------------------------------------------------------------------
  const outName = (ext) => `${state.baseName}-${state.kind}.${ext}`;
  const save = (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const summary = () => `${plural(state.result.stats.recipients, "recipient")} on ${plural(state.result.pages.length, state.format.unit)}`;

  // The list as it now stands, corrections included, as a new Excel file. Everything is saved as text,
  // so ZIP codes keep their leading zeros.
  function downloadList() {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rowsFromTable(state.columns, state.records)), $("sheet").value || "List");
    const name = `${state.baseName}-corrected.xlsx`;
    save(new Blob([XLSX.write(book, { type: "array", bookType: "xlsx" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name);
    return name;
  }
  const listEditor = createListEditor($("list"), { onEdit: () => { showFileInfo(); refreshSoon(); }, onDownload: downloadList, tidy: (column, value, record) => cellTidier(state.columns)(column, value, record) });

  function print() {
    printFrame?.remove();
    printFrame = document.createElement("iframe");
    printFrame.setAttribute("aria-hidden", "true");
    printFrame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    printFrame.onload = () => { printFrame.contentWindow.focus(); printFrame.contentWindow.print(); };
    printFrame.srcdoc = printDocument(state.result.pages, `${state.baseName}-${state.kind}`);
    document.body.appendChild(printFrame);
    setStatus(`Sent ${summary()} to the print dialog.`, GOOD);
  }

  async function savePdf() {
    const jsPDF = window.jspdf?.jsPDF;
    const instead = "Use Print and pick \u201cSave as PDF\u201d as the printer, or Save as Word.";
    if (!jsPDF) return setStatus(`The PDF writer did not load (check your connection). ${instead}`, BAD);
    const pages = state.result.pages;
    // Anything other than Arial, Times New Roman and Courier New has to travel inside the PDF.
    const need = fontsToEmbed(pages);
    let embedded = [];
    if (need.length) {
      setStatus("Reading font files\u2026");
      const found = await fontFiles(need);
      if (found.missing.length) return setStatus(`Save as PDF cannot include ${list(found.missing)}: ${found.reason}. ${instead}`, WARN);
      embedded = found.embedded;
    }
    let doc;
    try {
      doc = renderPdf(pages, jsPDF, embedded);
    } catch (e) {
      console.error(e);
      return setStatus(`A font could not be put into the PDF (${e.message}). ${instead}`, WARN);
    }
    doc.save(outName("pdf"));
    const bad = unsupportedInPdf(pages);
    if (bad) setStatus(`Saved ${outName("pdf")}, but ${bad} ${bad === 1 ? "line uses" : "lines use"} characters Arial, Times New Roman and Courier New cannot show in a PDF. Pick another font for those, or use Print or Save as Word.`, WARN);
    else setStatus(`Saved ${outName("pdf")} \u00b7 ${summary()}.`, GOOD);
  }

  async function saveDocx() {
    const bytes = await renderDocx(state.result.pages, state.format);
    save(new Blob([bytes], { type: DOCX_MIME }), outName("docx"));
    // Google Docs drops the frames that place envelope addresses, so that file is not the one to upload there.
    const docs = state.format.id === "envelopes" ? " For Google Docs use Save for Google Docs instead: Docs does not keep this file's address positions." : "";
    setStatus(`Saved ${outName("docx")} \u00b7 ${summary()}. Open it in Word to edit or print.${docs}`, GOOD);
  }

  // Google Docs opens Word files but has no frames, which is how the Word file places envelope addresses:
  // this is the same document laid out without them. The user uploads it to Google Drive themselves.
  // (Saving straight into the user's Drive is parked in parked/google-one-click.)
  async function saveForGoogle() {
    const format = state.format, pages = state.result.pages;
    if (framesNeeded(format)) return setStatus(`Google Docs cannot lay out ${state.product.name}: its labels are not in straight rows and columns. Use Print, Save as PDF or Save as Word for this sheet.`, WARN);
    const name = `${state.baseName}-${state.kind}-google-docs.docx`;
    save(new Blob([await renderDocx(pages, format, { frames: false })], { type: DOCX_MIME }), name);
    const note = format.id === "envelopes" && flowOverlaps(pages) ? " Google Docs cannot put two addresses side by side, so the lower one starts under the upper one in this file." : "";
    setStatus(`Saved ${name} \u00b7 ${summary()}. Upload it to Google Drive (New, then File upload) and open it there with Google Docs.${note}`, note ? WARN : GOOD, { href: "https://drive.google.com/drive/my-drive", text: "Open Google Drive" });
  }

  // ---- events ------------------------------------------------------------------------------------
  $("drop").addEventListener("click", () => $("input").click());
  $("drop").addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("hover"); });
  $("drop").addEventListener("dragleave", () => $("drop").classList.remove("hover"));
  $("drop").addEventListener("drop", (e) => { e.preventDefault(); $("drop").classList.remove("hover"); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); });
  $("input").addEventListener("change", (e) => { if (e.target.files[0]) load(e.target.files[0]); });
  $("sheet").addEventListener("change", (e) => useSheet(e.target.value));
  $("view-list").addEventListener("click", () => listEditor.open({
    title: `${state.fileName}${state.workbook.SheetNames.length > 1 ? ` \u00b7 ${$("sheet").value}` : ""}`,
    columns: state.columns, records: state.records, original: state.original,
  }));
  for (const name of ["startAt", "x", "y", "shrink", "valign"]) $(name).addEventListener("input", refreshSoon);
  for (const name of ["x", "y"]) $(name).addEventListener("change", persist);
  $("stage").addEventListener("pointerdown", startDrag);
  $("stage").addEventListener("pointermove", moveDrag);
  $("stage").addEventListener("pointerup", (e) => { if (e.pointerId === drag?.pointer) endDrag(true); });
  for (const name of ["pointercancel", "lostpointercapture"]) $("stage").addEventListener(name, (e) => { if (e.pointerId === drag?.pointer) endDrag(false); });
  // Go to a sheet, envelope or page by its number. refresh() keeps the number within what there is
  // and puts the real one back in the box; anything that is not a number leaves the preview where it is.
  $("goto").addEventListener("change", (e) => {
    const wanted = Math.round(Number(e.target.value));
    if (e.target.value.trim() !== "" && Number.isFinite(wanted)) state.page = wanted - 1;
    refresh();
  });
  $("goto").addEventListener("focus", (e) => e.target.select());
  $("reset-place").addEventListener("click", () => {
    syncEnvelope({ resetPosition: true });
    persist();
    refresh();
    setStatus("The addresses and the stamp are back in their usual places.", GOOD);
  });

  // Labels
  $("vendor").addEventListener("change", (e) => { $("product-search").value = ""; showVendor(e.target.value); });
  $("product-search").addEventListener("input", renderProducts);
  $("product").addEventListener("change", (e) => { const p = vendorProducts(state.vendor)[Number(e.target.value)]; if (p) selectProduct(p); });
  root.querySelectorAll('input[name="mm-feed"]').forEach((r) => r.addEventListener("change", () => {
    state.feed = state.feedWanted = r.value;
    const first = shownProducts()[0]?.[0];
    if (first) selectProduct(first); else renderProducts();
  }));
  $("details").addEventListener("click", () => {
    if (!$("label-form").classList.contains("hidden")) return $("label-form").classList.add("hidden");
    openForm(state.product, !!state.product.custom, state.product.custom ? "Measurements in inches. Saving under the same name replaces this label."
      : state.product.positions ? "Measurements in inches. The labels on this sheet are staggered, so there is no single margin or pitch." : "Measurements in inches. Click New Label to make your own version.");
  });
  $("new-label").addEventListener("click", () => {
    openForm({ ...state.product, name: "" }, true, "Measurements in inches. Starts from the label selected above; it is saved under Other/Custom.");
    $("label-form").querySelector('[data-f="name"]').focus();
  });
  $("form-save").addEventListener("click", saveLabel);
  $("form-close").addEventListener("click", () => $("label-form").classList.add("hidden"));
  $("delete-label").addEventListener("click", deleteLabel);

  // Envelopes and letters
  const sizeChanged = () => { state.page = 0; persist(); syncEnvelope({ resetPosition: true }); syncKind(); refresh(); };
  $("envelope").addEventListener("change", (e) => { state.envelope = e.target.value; sizeChanged(); });
  for (const [ref, key] of [["env-w", "width"], ["env-h", "height"]]) {
    $(ref).addEventListener("change", (e) => {
      const v = Number(e.target.value);
      state.envelopeCustom[key] = Math.min(ENVELOPE_LIMITS.max, Math.max(ENVELOPE_LIMITS.min, Number.isFinite(v) && v > 0 ? v : state.envelopeCustom[key]));
      sizeChanged();
    });
  }
  $("stamp-drop").addEventListener("click", () => $("stamp-input").click());
  $("stamp-drop").addEventListener("dragover", (e) => { e.preventDefault(); $("stamp-drop").classList.add("hover"); });
  $("stamp-drop").addEventListener("dragleave", () => $("stamp-drop").classList.remove("hover"));
  $("stamp-drop").addEventListener("drop", (e) => { e.preventDefault(); $("stamp-drop").classList.remove("hover"); if (e.dataTransfer.files[0]) loadStamp(e.dataTransfer.files[0]); });
  $("stamp-input").addEventListener("change", (e) => { if (e.target.files[0]) state.reading = loadStamp(e.target.files[0]).catch(() => {}); });
  $("stamp-w").addEventListener("change", (e) => {
    if (!state.stamp) return;
    const { src, ...stamp } = state.stamp;
    setStamp({ ...stamp, width: clampStamp(Number(e.target.value) || stamp.width) });
    refresh();
  });
  $("stamp-remove").addEventListener("click", () => { setStamp(null); state.place.stamp = null; persist(); refresh(); setStatus("Stamp image removed.", GOOD); });
  for (const ref of ["paper", "margins"]) $(ref).addEventListener("change", (e) => { state[ref] = e.target.value; state.page = 0; persist(); syncKind(); refresh(); });

  // Formatting bar. Buttons must not take the focus (and the selection) away from the editor.
  $("bar").addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  $("bar").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.toggle) state.active.toggle(b.dataset.toggle); else state.active.apply({ align: b.dataset.align });
  });
  $("font").addEventListener("change", (e) => (e.target.value === MORE_FONTS ? moreFonts() : state.active.apply({ fontFamily: e.target.value })));
  $("size").addEventListener("change", (e) => state.active.apply({ fontSize: Number(e.target.value) }));
  $("color").addEventListener("input", (e) => state.active.apply({ color: e.target.value }));

  // Field names: keep the caret in the editor when one is clicked.
  $("fields").addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  $("fields").addEventListener("click", (e) => {
    const chip = e.target.closest("button");
    if (!chip) return;
    if (chip.dataset.field !== undefined) return state.active.insertText(fieldToken(chip.dataset.field));
    const text = chip.dataset.insert === "block" ? suggestTemplate(state.columns) : suggestGreeting(state.columns);
    if (!text) return setStatus(`Could not tell which columns hold the ${chip.dataset.insert === "block" ? "name and address" : "name"}. Insert the fields one by one.`, WARN);
    state.active.insertLines(text.split("\n"));
  });

  root.addEventListener("click", (e) => {
    const k = e.target.closest("[data-kind]");
    if (k) { state.kind = k.dataset.kind; state.page = 0; persist(); syncKind(); return refresh(); }
    const nav = e.target.closest("[data-nav]");
    if (nav) {
      const last = state.result.pages.length - 1;
      state.page = { first: 0, prev: state.page - 1, next: state.page + 1, last }[nav.dataset.nav];
      refresh();
    }
  });

  // A save uses what is in the boxes at the moment it is pressed. Typing is merged a moment later (refreshSoon),
  // a script may have put text in a box without the events typing sends, and a picture just chosen may still be loading.
  const settle = async () => { await state.reading; refresh(); };
  const guard = (fn) => async () => {
    try { await settle(); if (state.result.pages.length) await fn(); } catch (e) { console.error(e); setStatus("That did not work: " + e.message, BAD); }
  };
  $("print").addEventListener("click", guard(print));
  $("pdf").addEventListener("click", guard(savePdf));
  $("docx").addEventListener("click", guard(saveDocx));
  $("gdoc").addEventListener("click", guard(saveForGoogle));

  // Redraw on the next frame: resizing the preview from inside the observer callback makes the browser complain.
  const observer = new ResizeObserver(() => requestAnimationFrame(drawPreview));
  observer.observe($("stage"));

  // Opening state. Closing the window keeps the list and layout, so a stray click does not lose work.
  const oldReturn = (() => { try { return localStorage.getItem(KEYS.oldRet) || ""; } catch { return ""; } })();
  const returnLines = store.get(KEYS.ret, null);
  if (Array.isArray(returnLines) && returnLines.length) editors.return.setLines(returnLines);
  else if (oldReturn) editors.return.setText(oldReturn.split(/\r?\n/));
  const savedStamp = store.get(KEYS.stamp, null);
  if (savedStamp && /^data:image\/(png|jpeg);base64,/.test(savedStamp.data) && savedStamp.ratio > 0) setStamp(savedStamp);
  state.active = editors[state.kind];
  renderFonts();
  renderFields();
  $("paper").value = state.paper;
  $("margins").value = state.margins;
  $("vendor").innerHTML = `<option>${esc(state.vendor)}</option>`;
  if (isPoint(saved.place?.delivery, "x", "y") && saved.place.delivery.x > 0 && saved.place.delivery.y > 0) { $("x").value = saved.place.delivery.x; $("y").value = saved.place.delivery.y; }
  syncEnvelope();
  renderLabelInfo();
  syncKind();
  refresh();
  loadLabels();

  return {
    onClose() { printFrame?.remove(); printFrame = null; endDrag(false); },
    // The dashboard's Clear button: forget the list, layouts and remembered choices, and let go of this copy;
    // the dashboard then mounts a fresh one. Custom labels are a saved library with its own Delete, so they stay.
    onReset() {
      alive = false;
      clearTimeout(timer);
      observer.disconnect();
      for (const editor of Object.values(editors)) editor.destroy();
      if (state.stamp) URL.revokeObjectURL(state.stamp.src);
      for (const key of [KEYS.settings, KEYS.ret, KEYS.oldRet, KEYS.stamp]) store.remove(key);
    },
  };
}