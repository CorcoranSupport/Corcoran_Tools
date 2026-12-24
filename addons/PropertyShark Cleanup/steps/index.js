// Cleanup steps in execution order. To add a step: create a module exporting
// { id, label, description, defaultOn, run(table) } and list it here.
import trim from "./trim.js";
import ownerName from "./owner-name.js";
import zip from "./zip.js";
import keepColumns from "./keep-columns.js";

export const STEPS = [trim, ownerName, zip, keepColumns];