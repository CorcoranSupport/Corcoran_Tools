// A small line editor: every line is its own block with its own formatting (font, size, bold, italic,
// underline, colour, alignment). Merge fields are ordinary text written as «Column».
import { fontCss, LINE_STYLE } from "../core/formats.js";

const KEYS = Object.keys(LINE_STYLE);
const SHOWN_MAX = 28; // pt; bigger sizes are capped in the editor only, the preview shows the real size

// hooks: onChange(editor) after the text or formatting changed, onSelect(editor) when the caret moved in it.
export function createEditor(root, { base = {}, onChange = () => {}, onSelect = () => {} } = {}) {
  const baseStyle = { ...LINE_STYLE, ...base };
  root.contentEditable = "true";
  root.spellcheck = false;
  root.classList.add("mm-editor");
  root.setAttribute("role", "textbox");
  root.setAttribute("aria-multiline", "true");

  let sel = { start: 0, end: 0 }; // lines the formatting buttons act on
  let caret = null; // where the caret last was, for inserting after focus moved to a button
  let pristine = true; // the user has not typed here yet

  const lineEls = () => [...root.children];
  const styleOf = (el) => {
    try { return { ...baseStyle, ...JSON.parse(el.dataset.s || "{}") }; } catch { return { ...baseStyle }; }
  };

  function paint(el, style) {
    const s = Object.fromEntries(KEYS.map((k) => [k, style[k] ?? baseStyle[k]]));
    el.dataset.s = JSON.stringify(s);
    Object.assign(el.style, {
      fontFamily: fontCss(s.fontFamily), fontSize: `${Math.min(s.fontSize, SHOWN_MAX)}pt`, fontWeight: s.bold ? "700" : "400",
      fontStyle: s.italic ? "italic" : "normal", textDecoration: s.underline ? "underline" : "none", color: s.color, textAlign: s.align,
    });
  }

  function makeLine(text, style) {
    const el = document.createElement("div");
    if (text) el.textContent = text; else el.appendChild(document.createElement("br"));
    paint(el, style);
    return el;
  }

  // ---- selection ---------------------------------------------------------------------------
  function lineIndex(node) {
    let el = node;
    while (el && el.parentNode !== root) el = el.parentNode;
    return el ? lineEls().indexOf(el) : -1;
  }

  function readSelection() {
    const s = document.getSelection();
    if (!s || !s.rangeCount) return false;
    const r = s.getRangeAt(0);
    if (!root.contains(r.startContainer) || !root.contains(r.endContainer)) return false;
    caret = r.cloneRange();
    const last = Math.max(0, root.children.length - 1);
    let start = r.startContainer === root ? r.startOffset : lineIndex(r.startContainer);
    let end = r.endContainer === root ? r.endOffset - 1 : lineIndex(r.endContainer);
    // A selection that stops at the very start of a line (triple-click) does not include that line.
    if (!r.collapsed && r.endContainer !== root && r.endOffset === 0) {
      const el = lineEls()[end];
      if (el && (r.endContainer === el || r.endContainer === el.firstChild)) end--;
    }
    start = Math.min(Math.max(start, 0), last);
    sel = { start, end: Math.min(Math.max(end, start), last) };
    return true;
  }

  function caretPosition() {
    const s = document.getSelection();
    if (!s || !s.rangeCount) return null;
    const r = s.getRangeAt(0);
    const line = root.contains(r.endContainer) ? lineIndex(r.endContainer) : -1;
    if (line < 0) return null;
    const before = document.createRange();
    before.selectNodeContents(lineEls()[line]);
    before.setEnd(r.endContainer, r.endOffset);
    return { line, offset: before.toString().length };
  }

  function placeCaret(line, offset = Infinity) {
    const el = lineEls()[Math.min(Math.max(line, 0), root.children.length - 1)];
    if (!el) return;
    const r = document.createRange();
    const node = el.firstChild;
    if (node && node.nodeType === 3) r.setStart(node, Math.min(offset, node.length)); else r.setStart(el, 0);
    r.collapse(true);
    const s = document.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }

  // ---- keep the DOM to one plain block per line ----------------------------------------------
  function normalize() {
    let at = caretPosition(), changed = false, prev = baseStyle;
    let afterText = false; // the node before was loose text, so a <br> after it only ends that line
    for (const node of [...root.childNodes]) {
      if (node.nodeType === 1 && node.tagName === "DIV") {
        if (!node.dataset.s) paint(node, prev);
        // The browser adds spans and font tags when lines with different formatting are joined.
        if ([...node.children].some((c) => c.tagName !== "BR")) {
          const text = node.textContent;
          node.textContent = text;
          if (!text) node.appendChild(document.createElement("br"));
          changed = true;
        }
        prev = styleOf(node);
        afterText = false;
        continue;
      }
      const isBreak = node.nodeType === 1 && node.tagName === "BR";
      if (isBreak && afterText) { node.remove(); afterText = false; changed = true; continue; }
      // Text typed straight into an empty editor, or put there by a script (el.innerText = "line 1\nline 2"
      // leaves text and <br>s, el.textContent one text holding the line ends), or anything else that is not a line.
      const text = node.textContent;
      if (!text && node.nodeType === 3) { node.remove(); continue; }
      const lines = text.split(/\r\n?|\n/).map((t) => makeLine(t, prev));
      node.replaceWith(...lines);
      at = at || { line: lineEls().indexOf(lines.at(-1)), offset: lines.at(-1).textContent.length };
      afterText = !isBreak;
      changed = true;
    }
    if (!root.children.length) { root.appendChild(makeLine("", prev)); at = at || { line: 0, offset: 0 }; changed = true; }
    if (changed && at && document.activeElement === root) placeCaret(at.line, at.offset);
    return changed;
  }

  // ---- reading and writing -------------------------------------------------------------------
  const getLines = () => lineEls().map((el) => ({ ...styleOf(el), text: el.textContent.replace(/\u00a0/g, " ").replace(/[\r\n]+/g, " ") }));

  function setLines(lines) {
    root.replaceChildren(...(lines.length ? lines : [{ text: "" }]).map((l) => makeLine(l.text || "", { ...baseStyle, ...l })));
    sel = { start: 0, end: 0 };
    caret = null;
    markEmpty();
  }

  // Lets the stylesheet show the placeholder text.
  function markEmpty() {
    root.classList.toggle("mm-empty", root.children.length <= 1 && !root.textContent.trim());
  }

  // Replace the text with these lines, keeping the formatting already chosen for the first line.
  function setText(texts) {
    const style = current();
    setLines(texts.map((text) => ({ ...style, text })));
  }

  function current() {
    const el = lineEls()[Math.min(sel.start, root.children.length - 1)];
    return el ? styleOf(el) : { ...baseStyle };
  }

  function apply(patch) {
    const els = lineEls();
    for (let i = sel.start; i <= Math.min(sel.end, els.length - 1); i++) paint(els[i], { ...styleOf(els[i]), ...patch });
    onChange(api);
  }

  const toggle = (key) => apply({ [key]: !current()[key] });

  // Put the caret back where it was if focus has moved to a button or menu.
  function focusCaret() {
    root.focus();
    const s = document.getSelection();
    if (s.rangeCount && root.contains(s.anchorNode)) return;
    if (caret && root.contains(caret.startContainer)) { s.removeAllRanges(); s.addRange(caret); }
    else placeCaret(root.children.length - 1);
  }

  function insertLines(texts) {
    focusCaret();
    texts.forEach((text, i) => {
      if (i) document.execCommand("insertParagraph");
      if (text) document.execCommand("insertText", false, text);
    });
  }

  root.addEventListener("input", () => { pristine = false; normalize(); markEmpty(); readSelection(); onChange(api); });
  root.addEventListener("paste", (e) => {
    e.preventDefault();
    insertLines((e.clipboardData?.getData("text/plain") || "").replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n"));
  });
  root.addEventListener("drop", (e) => e.preventDefault());
  root.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && { b: 1, i: 1, u: 1 }[key]) { e.preventDefault(); toggle({ b: "bold", i: "italic", u: "underline" }[key]); }
    else if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); document.execCommand("insertParagraph"); }
  });
  const onSelectionChange = () => { if (readSelection()) onSelect(api); };
  document.addEventListener("selectionchange", onSelectionChange);

  const api = {
    el: root, getLines, setLines, setText, current, apply, toggle, insertLines,
    insertText: (text) => insertLines([text]),
    isPristine: () => pristine,
    isEmpty: () => !getLines().some((l) => l.text.trim()),
    // Text put in the box without the events typing sends (a script setting its text) is taken in here.
    sync: () => { if (normalize()) { pristine = false; markEmpty(); } },
    destroy: () => document.removeEventListener("selectionchange", onSelectionChange),
  };
  setLines([]);
  return api;
}
