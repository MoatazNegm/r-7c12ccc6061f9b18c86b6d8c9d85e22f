# Task: two fields of an order that only the server may write

`takenSupplierLots` (on the parts of order lines, see CONTRACT.md) and `supplierLots` are written by the server only. A client can
neither forge, change nor drop them. Write the library `shared/ownedLots.js` and use it in `server-lines.js`. `server-lines.js` is
an extract: change it only between BEGIN/END markers, with small calls into the library; import lines go into the region
`imports`. CONTRACT.md is fixed; the rest of it is done elsewhere.

Each region must run on its own: do not define a helper in one region (or in `imports`) and use it in another. Shared code
belongs in a library you write; otherwise repeat the call.

## Library `shared/ownedLots.js` (ES module, pure, no imports)
1. `dropClientLots(record)`: removes both fields from this one record (not from its lines or parts).
2. `keepStoredLots(oldLines, newLines)`: `newLines` are order lines as a client sent them, `oldLines` the stored ones. On each line and
   each part (`line.components`) of `newLines` it drops both fields and puts back a copy of the stored value, if there is one.
   With `[]` as `oldLines` it only drops. Changes `newLines` in place, never `oldLines`. Values that are not lists, null lines and
   parts that are not objects are skipped without an error.
   - A line is matched by its id.
   - A part with an id is matched by its id: first in the same line, else in another line if exactly one stored part has it.
     A stored part gives its value once only: of two sent parts with the same id only the first gets it.
   - A part without an id is NEVER matched by its position in the list. It is matched to a stored part without an id in the same
     line by content, and only if the match is unique on both sides. Try in this order: (1) `inventoryItemId`, `componentNumber`,
     `supplierPartNumber`, `description`, `supplierId` and `quantity` all the same; (2) `inventoryItemId`, `componentNumber` and
     `description` the same (at least one of them filled); (3) `inventoryItemId` and `componentNumber` the same (at least one filled);
     (4) `inventoryItemId` the same and filled. Parts matched in one step take no part in the next.
   - No safe match: the part gets no stored value.

## Regions of `server-lines.js`
- r08 (order save): restore the stored values on `updated.items` when the request sends lines, BEFORE the order is processed
  (`processedOrderInternal`), so that what the server itself takes during processing is kept.
- r10: `POST .../items`: nothing client-sent stays on the new line or its parts. `PUT .../items/:itemId`: the line and its parts keep
  the stored values, whatever the request says; a request without `components` changes none. Deleting a line leaves the others.
- r15 (`add-component`): nothing client-sent stays on the new part.
- r16 (`update-component`): the stored value stays, whatever `payload.updates` says.
- r04 and r17 copy a part into a second record while the first stays on the order: the copy must not carry `takenSupplierLots`,
  otherwise the same units could be given back twice.

Existing role checks and refusals stay. No stored order is rewritten beyond this.

## Success
`test/` holds at least 6 scenarios, all passing with `node test/<file>.mjs`: forged value on a new and on a stored part; dropped value
restored; a part inserted or removed before others; parts without ids (unique, two alike, edited); a copied id; a value written
during processing survives the save. `harness/regions.mjs` runs the text of a region (see its comments). List your import lines in
your reply. If a path needs code that is not in the extract, say so.
