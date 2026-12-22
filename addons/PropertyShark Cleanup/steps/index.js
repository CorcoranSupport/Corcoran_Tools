// Cleanup steps in execution order. To add a step: create a module exporting
// { id, label, description, defaultOn, run(table) } and list it here.
import trim from "./trim.js";
import numbers from "./numbers.js";
import dates from "./dates.js";
import address from "./address.js";
import propkey from "./propkey.js";
import owners from "./owners.js";
import ownerOccupied from "./owner-occupied.js";
import mergeDuplicates from "./merge-duplicates.js";
import dropEmpty from "./drop-empty.js";

export const STEPS = [trim, numbers, dates, address, propkey, owners, ownerOccupied, mergeDuplicates, dropEmpty];
