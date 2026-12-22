import test from "node:test";
import assert from "node:assert/strict";
import { cleanup } from "../core/cleanup.js";
import { formatOwnerName } from "../steps/owner-name.js";

const row = {
  Address: "45 Martense St #6a", City: "Brooklyn", State: "NY", Zipcode: "11226", "Block & Lot": "x", "Sale price": "$1",
  "Owner Occupied": "No", "Owner Name for Mailing": "Schinke, Jo Lloyd", "Owner's Mailing Address": "1 A St",
  "Owner's City": "Brooklyn", "Owner's State": "NY", "Owner's Zip": "11233", "See property report": "u?propkey=1",
};

test("formatOwnerName", () => {
  const f = (s) => formatOwnerName(s).name;
  assert.equal(f("Schinke, Jo Lloyd"), "Jo Lloyd Schinke");
  assert.equal(f("SMITH, JOHN A"), "John A Smith");
  assert.equal(f("Beharry-McFarland, Renu"), "Renu Beharry-McFarland");
  assert.equal(f("O'Brien, Michelle"), "Michelle O'Brien");
  assert.equal(f("Smith, John, Jr"), "John Smith Jr");
  assert.equal(f("jane doe"), "Jane Doe");
  assert.equal(f("Doe Jane"), "Doe Jane");
  assert.equal(f("Equity, LLC"), "Equity, LLC");
  assert.equal(f(""), "");
});

test("keeps only the requested columns, in order, and fixes names", () => {
  const { rows, columns } = cleanup([row]);
  assert.deepEqual(columns, ["Address", "City", "State", "Zipcode", "Owner Occupied", "Owner Name for Mailing",
    "Owner's Mailing Address", "Owner's City", "Owner's State", "Owner's Zip"]);
  assert.deepEqual(Object.keys(rows[0]), columns);
  assert.equal(rows[0]["Owner Name for Mailing"], "Jo Lloyd Schinke");
});

test("input is not mutated", () => {
  const input = [{ ...row }];
  cleanup(input);
  assert.equal(input[0]["Owner Name for Mailing"], "Schinke, Jo Lloyd");
  assert.ok("Block & Lot" in input[0]);
});
