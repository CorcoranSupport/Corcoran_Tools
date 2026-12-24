// The recipient list as a table, to look over and correct. Clicking a cell edits it. Edits change the
// list held in the tool (and so the merge); the file on the computer is never touched.
import { countEdits, findRows, isEdited } from "../core/data.js";

const PAGE = 100; // rows shown at a time: a list of thousands stays quick to scroll and type in
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
// What was typed in a cell: line breaks kept (a cell may hold several lines), stray spaces at the ends dropped.
const typed = (td) => td.innerText.replace(/\u00a0/g, " ").replace(/\r\n?/g, "\n").trim();

// hooks: onEdit() after the list changed, onDownload() saves the list and returns the file name, onClose(),
// tidy(column, value, record) -> the value to keep for what was typed (ZIP codes get their leading zeros).
export function createListEditor(host, { onEdit = () => {}, onDownload = () => "", onClose = () => {}, tidy = (column, value) => value } = {}) {
  host.innerHTML = `
    <div class="mm-list-head">
      <div class="mm-list-what"><h3 class="mm-list-title" data-l="title"></h3><div class="mm-muted" data-l="info"></div></div>
      <input type="search" class="mm-list-find" data-l="find" placeholder="Find in the list" aria-label="Find in the list">
      <button type="button" class="mm-btn" data-l="undo" disabled>Undo all changes</button>
      <button type="button" class="mm-btn" data-l="download" title="Saves the list, with your changes, as a new Excel file">Download as Excel</button>
      <button type="button" class="mm-btn mm-btn-main" data-l="done">Done</button>
    </div>
    <p class="mm-hint mm-list-hint">Click a cell to correct it, then press Enter or click away. Changes are used for this merge straight away;
      the file on your computer is not changed. <span class="mm-list-saved" data-l="saved"></span></p>
    <div class="mm-list-scroll" data-l="scroll"></div>
    <div class="mm-list-foot">
      <span class="mm-muted" data-l="range"></span>
      <span class="mm-nav"><button type="button" data-l="prev" title="Previous rows">&lsaquo;</button><button type="button" data-l="next" title="Next rows">&rsaquo;</button></span>
    </div>`;
  const $ = (n) => host.querySelector(`[data-l="${n}"]`);
  let list = null; // { title, columns, records, original }
  let shown = [], page = 0, before = "";

  function count() {
    const edits = countEdits(list.records, list.original, list.columns);
    $("info").textContent = `${plural(list.records.length, "row")} \u00b7 ${plural(list.columns.length, "column")}${edits ? ` \u00b7 ${plural(edits, "cell")} changed` : ""}`;
    $("undo").disabled = !edits;
  }

  function draw() {
    const { columns, records, original } = list;
    const pages = Math.max(1, Math.ceil(shown.length / PAGE));
    page = Math.min(Math.max(0, page), pages - 1);
    const rows = shown.slice(page * PAGE, (page + 1) * PAGE);
    $("scroll").innerHTML = !records.length ? `<p class="mm-muted mm-list-none">This sheet has no rows under its column names.</p>`
      : !rows.length ? `<p class="mm-muted mm-list-none">Nothing in the list matches \u201c${esc($("find").value.trim())}\u201d.</p>`
      : `<table class="mm-table"><thead><tr><th>#</th>${columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>` +
        rows.map((r) => `<tr><th>${(r + 1).toLocaleString()}</th>${columns.map((c, k) =>
          `<td contenteditable="plaintext-only" spellcheck="false" data-r="${r}" data-c="${k}"${isEdited(records, original, r, c) ? ' class="mm-changed"' : ""}>${esc(records[r][c])}</td>`).join("")}</tr>`).join("") +
        `</tbody></table>`;
    $("scroll").scrollTop = 0;
    const from = page * PAGE + 1, to = page * PAGE + rows.length, some = shown.length !== records.length;
    $("range").textContent = !rows.length ? "" : `Rows ${from.toLocaleString()}\u2013${to.toLocaleString()} of ${shown.length.toLocaleString()}${some ? ` found (${records.length.toLocaleString()} in the list)` : ""}`;
    $("prev").disabled = page === 0;
    $("next").disabled = page >= pages - 1;
    host.querySelector(".mm-list-foot .mm-nav").classList.toggle("hidden", pages < 2);
    count();
  }

  const search = () => { shown = findRows(list.records, list.columns, $("find").value); page = 0; draw(); };
  const cellOf = (e) => (e.target.closest ? e.target.closest("td[data-r]") : null);

  function commit(td) {
    const row = Number(td.dataset.r), column = list.columns[Number(td.dataset.c)], value = tidy(column, typed(td), list.records[row]);
    if (td.textContent !== value) td.textContent = value; // what is kept: no stray line break, a ZIP code with its zeros
    if (value === String(list.records[row][column] ?? "")) return;
    list.records[row][column] = value;
    td.classList.toggle("mm-changed", isEdited(list.records, list.original, row, column));
    $("saved").textContent = "";
    count();
    onEdit();
  }

  $("scroll").addEventListener("focusin", (e) => { const td = cellOf(e); if (td) before = td.textContent; });
  $("scroll").addEventListener("focusout", (e) => { const td = cellOf(e); if (td) commit(td); });
  $("scroll").addEventListener("keydown", (e) => {
    const td = cellOf(e);
    if (!td) return;
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
      // Enter finishes the cell and moves down, as in a spreadsheet; Shift+Enter starts a new line inside it.
      e.preventDefault();
      const below = td.parentElement.nextElementSibling?.children[td.cellIndex];
      if (below) below.focus(); else td.blur();
    } else if (e.key === "Escape") {
      e.stopPropagation(); // not the tool's own Escape
      td.textContent = before;
      td.blur();
    }
  });
  // Escape anywhere else here closes the list, not the whole tool.
  host.addEventListener("keydown", (e) => { if (e.key === "Escape" && !cellOf(e)) { e.stopPropagation(); close(); } });
  $("find").addEventListener("input", search);
  $("prev").addEventListener("click", () => { page--; draw(); });
  $("next").addEventListener("click", () => { page++; draw(); });
  $("undo").addEventListener("click", () => {
    list.records.forEach((r, i) => { for (const c of list.columns) r[c] = list.original[i][c]; });
    $("saved").textContent = "";
    draw();
    onEdit();
  });
  $("download").addEventListener("click", () => { const name = onDownload(); $("saved").textContent = name ? `Saved ${name}.` : ""; });
  $("done").addEventListener("click", () => close());

  function open(next) {
    list = next;
    $("title").textContent = list.title;
    $("find").value = "";
    $("saved").textContent = "";
    host.classList.remove("hidden");
    search();
    $("find").focus();
  }

  function close() {
    if (host.classList.contains("hidden")) return;
    if (host.contains(document.activeElement)) document.activeElement.blur(); // a cell still being typed in is kept
    host.classList.add("hidden");
    onClose();
  }

  return { open, close, isOpen: () => !host.classList.contains("hidden") };
}