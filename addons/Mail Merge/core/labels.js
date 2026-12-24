// Label stock. Products come from data/labels.json (built by tools/build-labels.mjs from the label
// definitions Word itself reads), from the user's own custom labels, or from the fallback below.
// All measurements are inches.

export const ELLIPSE = 1, CONTINUOUS = 2, METRIC = 4;
export const CUSTOM_VENDOR = "Other/Custom";

// Used until the product list has loaded, and if it cannot be loaded at all.
export const AVERY_5160 = {
  vendor: "Avery US Letter", name: "5160 Address Labels", type: "Address Labels",
  page: { width: 8.5, height: 11 }, label: { width: 2.63, height: 1 },
  cols: 3, rows: 10, margin: { left: 0.188, top: 0.5 }, pitch: { x: 2.75, y: 1 },
};

// One row of data/labels.json -> product.
export function productFromRow(vendor, row) {
  const [name, type, flags, pageWidth, pageHeight, width, height, cols, rows, left, top, pitchX, pitchY, positions] = row;
  const product = {
    vendor, name, type,
    page: { width: pageWidth, height: pageHeight }, label: { width, height },
    cols, rows, margin: { left, top }, pitch: { x: pitchX, y: pitchY },
  };
  if (flags & ELLIPSE) product.ellipse = true;
  if (flags & CONTINUOUS) product.continuous = true;
  if (flags & METRIC) product.metric = true;
  if (positions) product.positions = positions.map(([x, y]) => ({ x, y }));
  return product;
}

export const labelsPerSheet = (f) => (f.positions ? f.positions.length : f.cols * f.rows);

// Top-left corner of label number `index` (0-based, reading order) on its sheet.
export function labelPosition(f, index) {
  if (f.positions) return { ...f.positions[index] };
  const col = index % f.cols;
  const row = Math.floor(index / f.cols);
  return { col, row, x: f.margin.left + col * f.pitch.x, y: f.margin.top + row * f.pitch.y };
}

// Product -> the format the layout works with. Text is kept off the label edge the way Word does it:
// 0.75 pt plus 2.5% of the label width each side. Round labels use the rectangle that fits inside them.
export function labelFormat(product) {
  const { width, height } = product.label;
  const padding = product.ellipse
    ? { x: width * 0.1465, y: height * 0.1465 }
    : { x: 0.75 / 72 + width * 0.025, y: Math.min(0.04, height * 0.06) };
  const format = {
    id: "labels", name: product.name, detail: product.type || "", unit: "sheet", vendor: product.vendor,
    page: { ...product.page }, label: { width, height }, padding, ellipse: !!product.ellipse,
  };
  if (product.positions) return { ...format, positions: product.positions.map((p) => ({ ...p })) };
  return { ...format, cols: product.cols, rows: product.rows, margin: { ...product.margin }, pitch: { ...product.pitch } };
}

const inches = (v) => `${+v.toFixed(2)}"`;
const millimetres = (v) => `${+(v * 25.4).toFixed(1)} mm`;

// The "Label information" box in Word's Label Options.
export function describeProduct(p) {
  const size = (v) => (p.metric ? `${inches(v)} (${millimetres(v)})` : inches(v));
  const count = labelsPerSheet(p);
  return {
    type: p.type || "Labels",
    height: size(p.label.height),
    width: size(p.label.width),
    pageSize: p.metric ? `${inches(p.page.width)} x ${inches(p.page.height)} (${millimetres(p.page.width)} x ${millimetres(p.page.height)})` : `${inches(p.page.width)} x ${inches(p.page.height)}`,
    perSheet: p.positions ? `${count} per sheet` : `${count} per sheet (${p.cols} across, ${p.rows} down)`,
  };
}

// The fields of Word's "New Label" / "Details" dialog.
export const CUSTOM_FIELDS = [
  ["top", "Top margin"], ["left", "Side margin"], ["pitchY", "Vertical pitch"], ["pitchX", "Horizontal pitch"],
  ["height", "Label height"], ["width", "Label width"], ["cols", "Number across"], ["rows", "Number down"],
  ["pageWidth", "Page width"], ["pageHeight", "Page height"],
];

export function productValues(p) {
  return {
    name: p.name, top: p.margin?.top ?? 0, left: p.margin?.left ?? 0, pitchY: p.pitch?.y ?? p.label.height, pitchX: p.pitch?.x ?? p.label.width,
    height: p.label.height, width: p.label.width, cols: p.cols || 1, rows: p.rows || 1, pageWidth: p.page.width, pageHeight: p.page.height,
  };
}

// values: what the user typed into the New Label form. Returns { product } or { errors: [...] }.
export function customProduct(values) {
  const errors = [];
  const name = String(values.name || "").trim();
  if (!name) errors.push("Give the label a name.");
  const v = {};
  for (const [key, label] of CUSTOM_FIELDS) {
    v[key] = Number(values[key]);
    if (!Number.isFinite(v[key]) || v[key] < 0) errors.push(`${label} must be a number.`);
  }
  if (errors.length) return { errors };
  v.cols = Math.round(v.cols); v.rows = Math.round(v.rows);
  if (v.cols < 1 || v.rows < 1) errors.push("Number across and number down must be at least 1.");
  if (!(v.width > 0 && v.height > 0)) errors.push("Label height and width must be more than 0.");
  if (!(v.pageWidth > 0 && v.pageHeight > 0)) errors.push("Page width and height must be more than 0.");
  if (errors.length) return { errors };
  // One label across or down has no pitch to speak of.
  if (v.cols === 1 || !v.pitchX) v.pitchX = v.width;
  if (v.rows === 1 || !v.pitchY) v.pitchY = v.height;
  if (v.pitchX < v.width - 0.0005) errors.push("Horizontal pitch cannot be smaller than the label width.");
  if (v.pitchY < v.height - 0.0005) errors.push("Vertical pitch cannot be smaller than the label height.");
  if (v.left + (v.cols - 1) * v.pitchX + v.width > v.pageWidth + 0.005) errors.push("The side margin, label width and number across are wider than the page.");
  if (v.top + (v.rows - 1) * v.pitchY + v.height > v.pageHeight + 0.005) errors.push("The top margin, label height and number down are taller than the page.");
  if (errors.length) return { errors };
  return {
    product: {
      vendor: CUSTOM_VENDOR, name, type: "Custom label", custom: true,
      page: { width: v.pageWidth, height: v.pageHeight }, label: { width: v.width, height: v.height },
      cols: v.cols, rows: v.rows, margin: { left: v.left, top: v.top }, pitch: { x: v.pitchX, y: v.pitchY },
    },
  };
}
