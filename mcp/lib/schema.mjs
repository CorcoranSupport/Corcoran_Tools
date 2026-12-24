// Checks what an assistant sent against a tool's inputSchema, and says what to change in plain words.
// Covers the part of JSON Schema the tools use: type, enum, required, properties, additionalProperties,
// items, minItems, minimum, maximum, pattern.

const typeOf = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);
const fits = (type, v) => typeOf(v) === type || (type === "number" && typeOf(v) === "integer");
const show = (v) => { const s = JSON.stringify(v); return s.length > 60 ? s.slice(0, 57) + "..." : s; };

function check(schema, value, at, problems) {
  if (schema.type && !fits(schema.type, value)) return problems.push(`${at} must be ${/^[aeio]/.test(schema.type) ? "an" : "a"} ${schema.type} (got ${show(value)})`);
  if (schema.enum && !schema.enum.includes(value)) return problems.push(`${at} must be one of: ${schema.enum.join(", ")} (got ${show(value)})`);
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) problems.push(`${at} must be ${schema.minimum} or more (got ${value})`);
    if (schema.maximum !== undefined && value > schema.maximum) problems.push(`${at} must be ${schema.maximum} or less (got ${value})`);
  }
  if (typeof value === "string" && schema.pattern && !new RegExp(schema.pattern).test(value)) problems.push(`${at} is not in the expected form${schema.description ? ` (${schema.description})` : ""}: got ${show(value)}`);
  if (Array.isArray(value)) {
    if (schema.minItems && value.length < schema.minItems) problems.push(`${at} needs at least ${schema.minItems} ${schema.minItems === 1 ? "item" : "items"}`);
    if (schema.items) value.forEach((v, i) => check(schema.items, v, `${at}[${i}]`, problems));
  }
  if (typeOf(value) === "object") {
    const known = schema.properties || {};
    for (const name of schema.required || []) if (value[name] === undefined) problems.push(`${at === "arguments" ? "" : at + "."}${name} is required`);
    for (const [name, v] of Object.entries(value)) {
      const where = at === "arguments" ? name : `${at}.${name}`;
      if (known[name]) { if (v !== undefined) check(known[name], v, where, problems); }
      else if (schema.additionalProperties === false) problems.push(`${where} is not an option here (the options are: ${Object.keys(known).join(", ")})`);
    }
  }
}

// -> a list of problems; empty when the arguments are fine.
export function problemsWith(schema, args) {
  const problems = [];
  check(schema, args ?? {}, "arguments", problems);
  return problems;
}
