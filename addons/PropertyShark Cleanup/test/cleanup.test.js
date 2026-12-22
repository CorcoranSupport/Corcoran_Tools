import test from "node:test";
import assert from "node:assert/strict";
import { cleanup } from "../core/cleanup.js";
import { parseOwner } from "../steps/owners.js";

const base = {
  Address: "45 Martense St #6a", City: "Brooklyn", "Block & Lot": "3-05086-0066-cp6A",
  "Sale date": "09/23/2025", "Sale price": "312,500", "Distress status": "", "Owner Occupied": "yes",
  "Owner Name for Mailing": "Rearick, Ashley", "Owner's Mailing Address": "45 Martense St #6a",
  "See property report": "https://www.propertyshark.com/mason/Property-Report/?propkey=111",
};

test("parseOwner handles Last, First / entities / caps", () => {
  assert.deepEqual(parseOwner("Schinke, Jo Lloyd"), { first: "Jo Lloyd", last: "Schinke", full: "Jo Lloyd Schinke", entity: false });
  assert.equal(parseOwner("SMITH, JOHN").full, "John Smith");
  assert.equal(parseOwner("45 Martense Street LLC").entity, true);
});

test("cleans a single row", () => {
  const { rows, columns } = cleanup([base]);
  const r = rows[0];
  assert.equal(r["Address"], "45 Martense St #6A");
  assert.equal(r["Street"], "45 Martense St");
  assert.equal(r["Unit"], "6A");
  assert.equal(r["Sale date"], "2025-09-23");
  assert.equal(r["Sale price"], 312500);
  assert.equal(r["PropKey"], "111");
  assert.equal(r["Owner Occupied"], "Yes");
  assert.equal(r["Mailing Matches Property"], "Yes");
  assert.ok(!columns.includes("Distress status"));
});

test("merges co-owners by PropKey", () => {
  const second = { ...base, "Owner Name for Mailing": "Lawrence, Simon", "Owner's Mailing Address": "1 Elsewhere Ave" };
  const { rows, columns, stats } = cleanup([base, second, { ...base, "See property report": "x?propkey=222" }]);
  assert.equal(stats.rowsOut, 2);
  assert.equal(rows[0]["Owner 2 Full"], "Simon Lawrence");
  assert.equal(rows[0]["Owner Occupied"], "Yes");
  assert.ok(columns.includes("Owner 2 First"));
});

test("steps can be disabled and input is not mutated", () => {
  const input = [{ ...base }];
  const { rows } = cleanup(input, { numbers: false, "merge-duplicates": false });
  assert.equal(rows[0]["Sale price"], "312,500");
  assert.equal(input[0]["Address"], "45 Martense St #6a");
});
