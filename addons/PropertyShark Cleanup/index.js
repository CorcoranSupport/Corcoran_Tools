import { STEPS, cleanup, toCSV } from "./core/cleanup.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function mount(root) {
  root.innerHTML = `
    <h2 style="margin-top:0;font-size:24px;">PropertyShark Cleanup</h2>
    <p style="color:var(--text-muted);margin-bottom:10px;">Drop a PropertyShark export (.xlsx or .csv) to clean it.</p>
    <div class="psc-drop" data-ref="drop">DRAG & DROP EXPORT HERE<br><span style="font-weight:normal;font-size:13px;">or click to browse</span>
      <div data-ref="fileinfo" style="color:var(--accent-orange);margin-top:10px;"></div></div>
    <input type="file" data-ref="input" accept=".xlsx,.xls,.csv" style="display:none">
    <div class="psc-steps" data-ref="steps">${STEPS.map((s) => `
      <label class="checkbox-label"><input type="checkbox" data-step="${s.id}" ${s.defaultOn ? "checked" : ""}>
      <span>${esc(s.label)}<small>${esc(s.description)}</small></span></label>`).join("")}</div>
    <button class="btn btn-orange" data-ref="run" disabled>Clean</button>
    <div class="psc-table-wrap hidden" data-ref="preview"><table class="psc-table"><thead></thead><tbody></tbody></table></div>
    <div class="psc-actions hidden" data-ref="downloads">
      <button class="btn btn-orange" data-ref="dl-xlsx">Download XLSX</button>
      <button class="btn btn-orange" data-ref="dl-csv">Download CSV</button>
    </div>
    <div class="psc-status" data-ref="status">Ready. Select a PropertyShark export to begin.</div>`;

  const $ = (n) => root.querySelector(`[data-ref="${n}"]`);
  let rows = null, baseName = "propertyshark", result = null;

  const setStatus = (t, color) => { $("status").textContent = t; $("status").style.color = color || "var(--text-muted)"; };

  async function load(file) {
    try {
      if (!window.XLSX) throw new Error("SheetJS failed to load (check your connection).");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: "", raw: false });
      baseName = file.name.replace(/\.[^.]+$/, "");
      $("fileinfo").textContent = `${file.name} (${rows.length} rows)`;
      $("run").disabled = rows.length === 0;
      $("preview").classList.add("hidden");
      $("downloads").classList.add("hidden");
      setStatus(rows.length ? `Loaded ${rows.length} rows. Choose steps and click Clean.` : "No rows found in that file.", rows.length ? "var(--accent-teal)" : "red");
    } catch (e) {
      setStatus("Error reading file: " + e.message, "red");
    }
  }

  $("drop").addEventListener("click", () => $("input").click());
  $("drop").addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("hover"); });
  $("drop").addEventListener("dragleave", () => $("drop").classList.remove("hover"));
  $("drop").addEventListener("drop", (e) => { e.preventDefault(); $("drop").classList.remove("hover"); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); });
  $("input").addEventListener("change", (e) => { if (e.target.files[0]) load(e.target.files[0]); });

  $("run").addEventListener("click", () => {
    const enabled = {};
    root.querySelectorAll("[data-step]").forEach((c) => (enabled[c.dataset.step] = c.checked));
    result = cleanup(rows, enabled);
    $("preview").querySelector("thead").innerHTML = "<tr>" + result.columns.map((c) => `<th>${esc(c)}</th>`).join("") + "</tr>";
    $("preview").querySelector("tbody").innerHTML = result.rows.slice(0, 25).map((r) => "<tr>" + result.columns.map((c) => `<td title="${esc(r[c])}">${esc(r[c])}</td>`).join("") + "</tr>").join("");
    $("preview").classList.remove("hidden");
    $("downloads").classList.remove("hidden");
    setStatus(`${result.stats.rowsIn} rows in -> ${result.stats.rowsOut} rows out, ${result.stats.columnsOut} columns. Previewing first 25.\n` + result.log.join("\n"), "var(--accent-teal)");
  });

  const save = (blob, name) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $("dl-csv").addEventListener("click", () => save(new Blob(["\ufeff" + toCSV(result)], { type: "text/csv;charset=utf-8" }), `${baseName}-cleaned.csv`));
  $("dl-xlsx").addEventListener("click", () => {
    const ws = XLSX.utils.json_to_sheet(result.rows, { header: result.columns });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Cleaned");
    XLSX.writeFile(wb, `${baseName}-cleaned.xlsx`);
  });

  return {
    onClose() {
      rows = null; result = null;
      $("input").value = ""; $("fileinfo").textContent = "";
      $("run").disabled = true;
      $("preview").classList.add("hidden"); $("downloads").classList.add("hidden");
      setStatus("Ready. Select a PropertyShark export to begin.");
    },
  };
}
