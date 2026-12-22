// VCard Convert Tool addon. Parsing/conversion lives in core/ (pure ES modules, also used by cli.js and tests).
import { decodeBytes } from "./core/decode.js";
import { convert, toCSV } from "./core/convert.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function mount(root) {
  root.innerHTML = `
    <h2 style="margin-top:0; font-size:24px; color:var(--text-main);">VCard to CSV Converter</h2>
    <p style="color:var(--text-muted); margin-bottom:20px;">Drag & drop one or more .vcf files (vCard 2.1, 3.0 or 4.0) to preview and convert.</p>
    <div id="vcard-drop-zone">
      <div style="font-size:32px; margin-bottom:10px;">📇</div>
      DRAG & DROP .VCF FILES HERE<br><br>
      <span style="font-size:13px; font-weight:normal; color:var(--text-muted);">or click to browse local files</span>
      <div id="vcard-file-info" style="display:none; margin-top:15px; color:var(--accent-teal); font-weight:bold;"></div>
    </div>
    <input type="file" id="vcard-file-input" accept=".vcf,.vcard,.vcf.txt,text/vcard,text/x-vcard,text/directory" multiple style="display:none;">
    <div class="form-group" style="display:flex; gap:20px; flex-wrap:wrap; margin-bottom:20px; justify-content:center;">
      <label class="checkbox-label"><input type="checkbox" id="vcard-flatten-chk" checked> Flatten structured fields (N, ADR, ORG)</label>
      <label class="checkbox-label"><input type="checkbox" id="vcard-custom-chk" checked> Include custom/X- fields</label>
      <label class="checkbox-label"><input type="checkbox" id="vcard-photo-chk"> Embed photos as data (large files)</label>
    </div>
    <div id="vcard-preview-section" style="display:none; margin-top:25px;">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; flex-wrap:wrap; gap:10px;">
        <h3 style="margin:0; font-size:18px; color:var(--text-main);">Data Preview</h3>
        <div>
          <span id="vcard-contact-count" style="background:var(--accent-teal); color:white; padding:4px 10px; border-radius:12px; font-size:12px; font-weight:bold;">0 contacts</span>
          <span id="vcard-field-count" style="background:var(--border-color); color:var(--text-main); padding:4px 10px; border-radius:12px; font-size:12px; font-weight:bold; margin-left:5px;">0 fields</span>
        </div>
      </div>
      <div class="table-container"><table id="vcard-preview-table"><thead><tr id="vcard-table-header"></tr></thead><tbody id="vcard-table-body"></tbody></table></div>
    </div>
    <button class="btn btn-teal" id="vcard-convert-btn" disabled>Convert to CSV</button>
    <button class="btn btn-teal" id="vcard-download-btn" style="display:none;">Download CSV</button>
    <div id="vcard-status">Ready. Select one or more .vcf files to begin.</div>`;

  const $ = (id) => root.querySelector("#" + id);
  const dropZone = $("vcard-drop-zone"), fileInput = $("vcard-file-input"), fileInfo = $("vcard-file-info");
  const flattenChk = $("vcard-flatten-chk"), customChk = $("vcard-custom-chk"), photoChk = $("vcard-photo-chk");
  const convertBtn = $("vcard-convert-btn"), downloadBtn = $("vcard-download-btn");
  const previewSection = $("vcard-preview-section"), contactCount = $("vcard-contact-count"), fieldCount = $("vcard-field-count");
  const tableHeader = $("vcard-table-header"), tableBody = $("vcard-table-body"), status = $("vcard-status");

  let sourceText = "", baseName = "contacts", result = null, csvData = "";

  const setStatus = (t, color) => { status.innerText = t; status.style.color = color || "var(--text-muted)"; };
  const options = () => ({ flattenStructured: flattenChk.checked, includeCustom: customChk.checked, includePhotoData: photoChk.checked });

  function run() {
    result = convert(sourceText, options());
    contactCount.textContent = `${result.rows.length} contact${result.rows.length !== 1 ? "s" : ""}`;
    fieldCount.textContent = `${result.columns.length} fields`;
    tableHeader.innerHTML = result.columns.map((h) => `<th title="${esc(h)}">${esc(h)}</th>`).join("");
    tableBody.innerHTML = result.rows.slice(0, 20).map((r) => "<tr>" + result.columns.map((h) => {
      const v = r[h];
      const shown = v && String(v).length > 120 ? String(v).slice(0, 120) + "…" : v;
      return `<td title="${v ? esc(String(v).slice(0, 500)) : ""}">${v ? esc(shown) : '<span class="empty-cell">—</span>'}</td>`;
    }).join("") + "</tr>").join("");
    previewSection.style.display = "block";
  }

  async function handleFiles(fileList) {
    const files = [...fileList];
    fileInfo.style.display = "block";
    fileInfo.innerText = files.map((f) => `${f.name} (${(f.size / 1024).toFixed(1)} KB)`).join(", ");
    convertBtn.style.display = "block"; downloadBtn.style.display = "none"; convertBtn.disabled = true;
    setStatus("Reading files...");
    try {
      const texts = [];
      for (const f of files) texts.push(decodeBytes(await f.arrayBuffer()));
      sourceText = texts.join("\n");
      baseName = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, "") : "contacts";
      if (!/BEGIN:VCARD/i.test(sourceText)) throw new Error("no BEGIN:VCARD found - is this a vCard file?");
      run();
      if (!result.rows.length) throw new Error("no contacts found in the file(s).");
      convertBtn.disabled = false;
      setStatus(`Parsed ${result.rows.length} contact(s) from ${files.length} file(s). Click 'Convert to CSV' to proceed.`, "var(--accent-teal)");
    } catch (err) {
      previewSection.style.display = "none";
      setStatus("Error: " + err.message, "red");
    }
  }

  dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("hover"); });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("hover"));
  dropZone.addEventListener("drop", (e) => { e.preventDefault(); dropZone.classList.remove("hover"); if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files); });
  dropZone.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", (e) => { if (e.target.files.length) handleFiles(e.target.files); });
  [flattenChk, customChk, photoChk].forEach((el) => el.addEventListener("change", () => {
    if (!sourceText) return;
    run();
    if (downloadBtn.style.display !== "none") csvData = toCSV(result.columns, result.rows);
  }));

  convertBtn.addEventListener("click", () => {
    csvData = toCSV(result.columns, result.rows);
    convertBtn.style.display = "none"; downloadBtn.style.display = "block";
    setStatus(`CSV generated: ${result.rows.length} contacts, ${result.columns.length} columns. Click Download to save locally.`, "var(--accent-teal)");
  });
  downloadBtn.addEventListener("click", () => {
    const blob = new Blob(["\ufeff" + csvData], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${baseName}_converted.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  return {
    onClose() {
      fileInput.value = ""; sourceText = ""; result = null; csvData = "";
      previewSection.style.display = "none"; fileInfo.style.display = "none";
      convertBtn.disabled = true; convertBtn.style.display = "block"; downloadBtn.style.display = "none";
      setStatus("Ready. Select one or more .vcf files to begin.");
    },
  };
}
