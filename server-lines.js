// EXTRACT of a large file. Only the marked regions are real; edit inside them only, keep the marker lines.
// Everything else of the file exists unchanged around them (do not redefine names used but not shown here).
// Put your import lines in the region "imports"; the names of the libraries are used as they are (no renaming).

// ==== BEGIN imports ====
import { dropClientLots, keepStoredLots } from './shared/ownedLots.js';
// ==== END imports ====

// ==== BEGIN r04 (kept-copy-on-cancel) ====
    const rec = { ...e };
    ['allocatedFromStockOrderId', 'allocatedFromStockItemId', 'allocatedFromStockCompId', ALLOC_MARK_F, 'inventoryItemId', 'viaWarehouse', 'consumedQty', 'releasedToStockQty', 'allocatedQty', 'poReleasedQty', 'reservedQty', 'cancellationReason', 'revertedPoNumber', 'revertReason', 'keptOnPoRevert', 'takenSupplierLots'].forEach(f => { delete rec[f]; });
// ==== END r04 ====

// ==== BEGIN r08 (order-update) ====
        if (Array.isArray(req.body.items)) {
            updated.items = req.body.items.map((it, idx) => {
                const oldIt = (oldItem.items || []).find(oi => oi.id === it.id) || (oldItem.items || [])[idx];
                const rawPrice = it.pricePerUnit ?? it.unitPrice ?? it.price ?? oldIt?.pricePerUnit ?? oldIt?.unitPrice ?? oldIt?.price;
                const price = (rawPrice !== undefined && rawPrice !== null && !isNaN(Number(rawPrice))) ? Number(rawPrice) : 0;
                return {
                    ...it,
                    pricePerUnit: price,
                    // R38 B11 (row 41): a line sent without its own log keeps the stored one (Line Item Activity)
                    ...((!Array.isArray(it.logs) && oldIt && oldIt.id === it.id && Array.isArray(oldIt.logs)) ? { logs: oldIt.logs } : {})
                };
            });
            // supplier lot records are server-owned: the stored ones go back before the processing, which may write new ones
            keepStoredLots(oldItem.items, updated.items);
        }
        // R34 round 10 (validator 9, defect 3): the lines of a call-off of a CLOSED blanket contract are the called-off value the close
        // settled (paid - called-off gross went to the customer general wallet; the call-off is a realized sale): their quantities,
        // prices and tax cannot change any more, and no line is added or removed. Other fields (notes, ...) stay editable.
        if (Array.isArray(req.body.items)) {
            const rootI = closedRootOfCallOff(oldItem, db.orders || []);
            if (rootI) {
                const diffI = callOffLinesChange(oldItem.items || [], updated.items || []);
                if (diffI) return res.status(400).json({ error: `Refused: order ${oldItem.internalOrderNumber} is a call-off of the closed blanket contract ${rootI.internalOrderNumber}; the closed settlement is final - its line quantities and prices cannot change (${diffI}).` });
            }
        }

        // If order was rolled back to logged and is now updated by the Order Management / Logging team:
        if (oldItem.rolledBackToLogged && (req.body.items || req.body.customerName || req.body.customerReferenceNumber || req.body.orderDate)) {
            delete updated.rolledBackToLogged;
            const nowIso = new Date().toISOString();
            updated.technicalReviewStartedAt = nowIso;
            updated.dataEntryTimestamp = nowIso;
            updated.statusUpdatedAt = nowIso;
            if (!updated.logs) updated.logs = [];
            updated.logs.push(createAuditLog('Order updated by Order Management team after rollback. Technical Review unlocked with new SLA clock.', updated.status, user));
        }

        // ERP-NULL-PART (odd-parts gap G5b): a line whose stored parts are not a list stops the automatic status steps of some statuses
        // (WAITING_SUPPLIERS, MANUFACTURING, MANUFACTURING_COMPLETED); that case is answered with a clear refusal, nothing written (the
        // database read of this request is dropped). Any other error is passed on as before.
        try {
            ORDER_SAVE_KEEPS_ODD_QTY.add(updated); // v1.0001318 (ERP-PUT-QTY0)
            updated = processedOrderInternal(updated, db, user, false, oldItem);
        } catch (e) {
            const nl = nonListPartsSaveRefusal(updated);
            if (nl) return res.status(400).json(nl);
            throw e;
        }
        // R34 round 13 (validator 12, defect 1): the edit never moves or drops a call-off link silently: no other order's call-off may
        // resolve to another contract after it (a renamed reference, a changed customer or blanket flag), and the edited call-off keeps
        // its contract unless its link itself was changed (that new link was checked by the link rule above).
        {
            const relinked = req.body.blanketContractId !== undefined && trimRef(req.body.blanketContractId) !== trimRef(oldItem.blanketContractId);
            const sh = blanketLinkShiftRefusal(blanketLinkMap(db.orders || []), (db.orders || []).map(o => o.id === oldItem.id ? updated : o), oldItem.id, relinked);
            if (sh) return res.status(400).json({ error: sh });
        }
        reconcileInventory(oldItem, updated, db);
        // R38 B11 (row 41): a screen edit names each line change in the order log and in the line's own log (Line Item Activity): line
        // added, line removed, line updated (the fields that changed, old -> new). The plain "Order modified" line stays as before.
        if (Array.isArray(req.body.items)) lineChangeLogs(oldItem, updated, user).forEach(m => { updated.logs = updated.logs || []; updated.logs.push(createAuditLog(m, updated.status, user)); });
// ==== END r08 ====

// ==== BEGIN r10 (order-line-routes) ====
app.post('/api/v1/orders/:id/items', (req, res) => {
    const db = getDb(req);
    const user = req.headers['x-user'] || 'System';
    const order = (db.orders || []).find(o => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found" });
    // v1.0001337 round 2 (validator 1337 V10, lock): add-line obeys the order lock of the order save (an Order Management / Sales-only
    // caller may not add a line to an order past Technical Review: same 403 and text, before any data refusal); other roles unchanged.
    { const lw = ORDER_LINE_WRITE_DENIED(req, db); if (lw) return res.status(403).json({ error: lw }); } // ERP-1339-O4: line routes take the order-line role gate
    { const lk = ORDER_EDIT_LOCKED_REASON(req, order); if (lk) return res.status(403).json({ error: lk }); }

    { const rootN = closedRootOfCallOff(order, db.orders || []); if (rootN) return res.status(400).json({ error: `Refused: order ${order.internalOrderNumber} is a call-off of the closed blanket contract ${rootN.internalOrderNumber}; the closed settlement is final - no line can be added.` }); }
    const item = req.body;
    if (firstFraction([item.quantity]) !== undefined) return res.status(400).json({ error: `Rejected: fraction ${item.quantity} is not allowed (whole units only).` });
    // Round 1329 (ERP-1326-NICE N4): the new line's parts are whole units too (as the order create / save and add-component)
    { const fpA = orderFraction({ items: [{ components: Array.isArray(item.components) ? item.components : [] }] }); if (fpA !== undefined) return res.status(400).json(partFractionBody(fpA)); }
    // v1.0001319 (ERP-ITEMS-QTY-STORE1): a new line's quantity must be a positive number (0, negative, text, empty or missing: 400 in English
    // and Arabic, nothing written), as on the order create and save; it used to be stored as 1.
    { const q = Number(item.quantity); if (!(Number.isFinite(q) && q > 0) || item.quantity === '' || item.quantity === null || typeof item.quantity === 'boolean') return res.status(400).json(lineQtyRefusalBody((order.items || []).length + 1, item.quantity)); }
    if (!item.description || !item.unit) {
        return res.status(400).json({ error: "Item description and unit are required" });
    }
    { const why = oddPartsInRequest(item.components, undefined); if (why) return res.status(400).json(partsRefusalBody((order.items || []).length + 1, why)); } // ERP-NULL-PART (G6)
    const newItem = {
        id: item.id || `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        description: String(item.description).trim(),
        quantity: Number(item.quantity) || 1,
        pricePerUnit: Number(item.pricePerUnit ?? item.unitPrice ?? 0),
        unit: String(item.unit).trim(),
        components: Array.isArray(item.components) ? item.components : [],
        productionType: item.productionType || 'MANUFACTURED',
        isAccepted: item.isAccepted !== undefined ? item.isAccepted : false
    };
    // v1.0001337 round 2 (validator 1337 V9 / V10, stored stock): the new line may not take the id of a line already on the order
    { const dl = dupLineIdRefusal(order, [...(order.items || []), newItem], order.internalOrderNumber || order.id); if (dl) return res.status(400).json(dl); }
    // v1.0001338 (ERP-1338-MINOR (e)): the new line may not carry a copy of an own-stock part already on the order (same id)
    { const os = ownStockDupPartRefusal(order, [...(order.items || []), newItem], order.internalOrderNumber || order.id); if (os) return res.status(400).json(os); }

    keepStoredLots([], [newItem]); // supplier lot records are server-owned: a new line gets none from the client
    exemptFlagsKeepStored([], [newItem]); // Round 1324 (ERP-IDLESS-PO-PART): a new line's parts get no client exemption field
    const poDroppedA = poFieldsKeepStored([], [newItem]); // Round 1325 round 3 (validator 2 must-fix, money): nor a client PO number / PO group (a copy with FAKE-H1)
    const rcvOutA = []; newPartsServerFields([], [newItem], { out: rcvOutA }); // Round 1326 (ERP-PART-RECEIVED-CLIENT (1)): nor a client received quantity / status
    { const dupA = dupPartLinkRefusal(order, [...(order.items || []), newItem]); if (dupA) return res.status(400).json(dupA); } // v1.0001319 (validator 1319 round 2)
    { const sdA = stockDupPartRefusal(order, [...(order.items || []), newItem], isStockOrder(order)); if (sdA) return res.status(400).json(sdA); } // Round 1325 (ERP-STOCK-DUPPART-ALLOC)
    const compKeepSnap = JSON.parse(JSON.stringify(order)); // ERP-COMPKEEP: the order before this request
    order.items = order.items || [];
    order.items.push(newItem);
    lineChangeLogs({ items: (order.items || []).filter(x => x !== newItem) }, { items: [newItem], status: order.status }, user); // R38 B11 (row 41): the line's own log
    order.logs = order.logs || [];
    order.logs.push(createAuditLog(`Line item added: ${newItem.description} (${newItem.quantity} ${newItem.unit})`, order.status, user));

    const updated = processedOrderInternal(order, db, user, false, order, false, compKeepSnap);
    // Round 1326 (ERP-PART-RECEIVED-CLIENT (3)); round 2 (N3): only what the order processing did not set back anyway (a STOCK part sent RESERVED)
    { const dl = droppedFieldsLogText(poDroppedA, reallyDroppedCount(rcvOutA, updated.items)); if (dl) { updated.logs = updated.logs || []; updated.logs.push(createAuditLog(dl, updated.status, user)); } }
    // Round 1329 (ERP-1326-NICE N5): a line added with stock parts reserves that stock (as add-component, the line edit, the line
    // delete and the order save do through reconcileInventory); before, the reservation of the added line was missing (undercount)
    reconcileInventory(compKeepSnap, updated, db);
    const idx = db.orders.findIndex(o => o.id === order.id);
    db.orders[idx] = updated;
    settleStockParts(db, stockOrderIdsOf(compKeepSnap, updated), user); // v1.0001345 round 2
    settleCapMovedStockMoney(db); // v1.0001343 (ERP-STOCKCANCEL-DELIVERED-ENTRY)

    if (writeDb(db, getDbPath(req))) {
        res.status(201).json(updated);
    } else {
        res.status(500).json({ error: "Failed to add item to order" });
    }
});

app.put('/api/v1/orders/:id/items/:itemId', (req, res) => {
    const db = getDb(req);
    const user = req.headers['x-user'] || 'System';
    const order = (db.orders || []).find(o => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found" });
    // v1.0001338 (ERP-1338-LOCK, permissions): the line edit obeys the order lock of the order save and add-line (an Order Management /
    // Sales-only caller may not change a line of an order past Technical Review: same 403 and text, before any data refusal); before,
    // sales1 changed a line of an IN_PRODUCT_HUB order (200). Other roles and the editable statuses are unchanged.
    { const lw = ORDER_LINE_WRITE_DENIED(req, db); if (lw) return res.status(403).json({ error: lw }); } // ERP-1339-O4: line routes take the order-line role gate
    { const lk = ORDER_EDIT_LOCKED_REASON(req, order); if (lk) return res.status(403).json({ error: lk }); }

    order.items = order.items || [];
    const itemIdx = order.items.findIndex(it => it.id === req.params.itemId);
    if (itemIdx === -1) return res.status(404).json({ error: "Order item not found" });

    // R34 round 11 (validator 10, defect 3): the lines of a call-off of a closed blanket contract are final on every path.
    { const rootP = closedRootOfCallOff(order, db.orders || []); if (rootP) return res.status(400).json({ error: `Refused: order ${order.internalOrderNumber} is a call-off of the closed blanket contract ${rootP.internalOrderNumber}; the closed settlement is final - no line can be changed.` }); }
    const oldItem = order.items[itemIdx];
    { const why = oddPartsInRequest(req.body.components, oldItem && oldItem.components); if (why) return res.status(400).json(partsRefusalBody(itemIdx + 1, why)); } // ERP-NULL-PART (G6)
    // v1.0001347 (ERP-1338-NOTES c): an id sent as null, undefined or empty text is no id: the line keeps its stored id (before, the merge
    // below wrote the empty id over it and the next pass gave the line a new generated id). A rename to a free id is unchanged (round 1338 d).
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'id') && (req.body.id === null || req.body.id === undefined || String(req.body.id).trim() === '')) delete req.body.id;
    // Round 1329 (ERP-1326-NICE N1): a stored part is marked received only by Receive (no receivedQty / RECEIVED from a line edit)
    { const rr = lineReceiptRefusal(oldItem, req.body.components); if (rr) return res.status(400).json(rr); }
    // C8 (critical ERP-RECV-STOCK-DELETE, J-N9): a new part of the line edit sent as own stock in a PO / receipt status is refused too
    { const spL = stockPartsStatusRefusal(order.items, [{ components: Array.isArray(req.body.components) ? req.body.components : [] }]); if (spL) return res.status(400).json(spL); }
    // Round 1329 (ERP-1326-NICE N4): a part quantity sent as a fraction is refused (a stored part sent back with its stored quantity is kept)
    if (Array.isArray(req.body.components)) {
        const storedQ = new Map(((oldItem && oldItem.components) || []).filter(c => c && c.id !== undefined).map(c => [String(c.id), c.quantity]));
        const changedQ = req.body.components.filter(c => c && typeof c === 'object' && c.quantity !== undefined && !(c.id !== undefined && storedQ.has(String(c.id)) && sameJsonValue(storedQ.get(String(c.id)), c.quantity))).map(c => c.quantity);
        const fpL = firstFraction(changedQ); if (fpL !== undefined) return res.status(400).json(partFractionBody(fpL));
    }
    if (req.body.quantity !== undefined) {
        const q_ = Number(req.body.quantity);
        if (Number.isFinite(q_) && Math.abs(q_ - Math.round(q_)) > 1e-9) return res.status(400).json({ error: `Rejected: fraction ${q_} is not allowed on a normal order (whole units only).` });
        // v1.0001319 (ERP-ITEMS-QTY-STORE1): 0, negative, text, empty or null is refused (400, English and Arabic, nothing written) as on the
        // order save; the line may send back unchanged the odd quantity it already stores (that value is kept, not turned into 1).
        if (!(Number.isFinite(q_) && q_ > 0) || typeof req.body.quantity === 'boolean' || req.body.quantity === '' || req.body.quantity === null) {
            if (!sameJsonValue(req.body.quantity, oldItem && oldItem.quantity)) return res.status(400).json(lineQtyRefusalBody(itemIdx + 1, req.body.quantity));
        }
    }
    // Round 1324 (ERP-IDLESS-PO-PART): the line keeps its stored exemption fields (allocatedQty, isExtension, forStock, originalQuantity,
    // splitFromExtensionPo); the parts sent keep theirs as stored, a new part gets none
    let poDroppedL = 0; const rcvOutL = []; // Round 1326 (ERP-PART-RECEIVED-CLIENT (3)): counts for the order log line
    if (req.body && typeof req.body === 'object') {
        // supplier lot records are server-owned: the line keeps its stored ones (the merge below), the sent parts get theirs back
        dropClientLots(req.body);
        if (Array.isArray(req.body.components)) keepStoredLots([oldItem], [{ id: oldItem.id, components: req.body.components }]);
        if (Array.isArray(req.body.components)) exemptFlagsKeepStored([oldItem], [{ id: oldItem.id, components: req.body.components }]);
        if (Array.isArray(req.body.components)) poDroppedL = poFieldsKeepStored([oldItem], [{ id: oldItem.id, components: req.body.components }]); // Round 1325 round 3 (money)
        if (Array.isArray(req.body.components)) newPartsServerFields([oldItem], [{ id: oldItem.id, components: req.body.components }], { out: rcvOutL }); // Round 1326 (ERP-PART-RECEIVED-CLIENT (1))
        EXEMPT_FLAG_FIELDS.forEach(f => { delete req.body[f]; });
        // v1.0001335 (ERP-P1-LINE-LOWER-STOCK): manufacturedQty / consumedQty are server-owned (the line and its stored parts keep theirs)
        { const lineB = { ...req.body, id: oldItem.id }; madeUsedKeepStored([oldItem], [lineB]); LINE_PROGRESS_COUNTS.forEach(f => { if (Object.prototype.hasOwnProperty.call(lineB, f)) req.body[f] = lineB[f]; else delete req.body[f]; }); } // v1.0001337 (ERP-1337-C5): all line progress counts
    }
    // v1.0001319 (ERP-ITEMS-PUT-NOLOCK, money): the line edit may not drop or replace a part holding an issued supplier PO (Cancel PO first).
    { const nextItems = order.items.map((it, k) => (k === itemIdx ? { ...oldItem, ...req.body } : it));
      // v1.0001338 (ERP-1338-MINOR (d), stored stock): the line edit may not give the line the id of another line of the order (the
      // add-line / order save refusal, dupLineIdRefusal); before, a rename to a stored id answered 200 and the next save gave the copy the
      // first line's made units (cancel: 4 finished units instead of 2). Older data holding one id twice may still edit those lines.
      { const dlL = dupLineIdRefusal(order, nextItems, order.internalOrderNumber || order.id); if (dlL) return res.status(400).json(dlL); }
      { const osL = ownStockDupPartRefusal(order, nextItems, order.internalOrderNumber || order.id); if (osL) return res.status(400).json(osL); } // v1.0001338 (ERP-1338-MINOR (e))
      const poL = poPartsDropRefusal(order, nextItems, db.orders || []); if (poL) return res.status(400).json(poL);
      const dupL = dupPartLinkRefusal(order, nextItems); if (dupL) return res.status(400).json(dupL); // v1.0001319 (validator 1319 round 2)
      const sdL = stockDupPartRefusal(order, nextItems, isStockOrder(order)); if (sdL) return res.status(400).json(sdL); // Round 1325 (ERP-STOCK-DUPPART-ALLOC)
      const trL = poPartTermsRefusal(order, nextItems, db.orders || []); if (trL) return res.status(400).json(trL); // v1.0001320 (ERP-UPDATECOMP-COSTQTY)
      const rrL = poReleasedRaiseRefusal(order, nextItems); if (rrL) return res.status(400).json(rrL); // v1.0001334 round 2 (M2): a released PO lot comes back up by its released units only
      { const rsL = releasedRaiseStockRefusal(db, order, nextItems); if (rsL) return res.status(400).json(rsL); } // ERP-1334-NONCRIT (a)
      const ubL = usedLowerRefusal(order, nextItems.map((it, k) => (k === itemIdx ? { ...it, id: oldItem.id } : it))); if (ubL) return res.status(400).json(ubL); // v1.0001335 (ERP-P1-LINE-LOWER-STOCK)
      const alL = allocPartClientRefusal(order, nextItems, db.orders || []); if (alL) return res.status(400).json(alL); // v1.0001320 (ERP-ALLOC-RAISE-DRAIN, ERP-ALLOC-PART-REAWARD)
      const miL = tradingMirrorPoRefusal(order, nextItems, db.orders || []); if (miL) return res.status(400).json(miL); // v1.0001320 round 2 (ERP-UPDATECOMP-COSTQTY (a))
      // ERP-OWNSTOCK-RAISE-RESERVE: a raised used-up own-stock part is taken from stock again and reserves the extra units
      { const osRs = ownStockRaises(order, [nextItems[itemIdx]]); const osR = ownStockRaiseRefusal(db, order, osRs); if (osR) return res.status(400).json(osR); applyOwnStockRaises(osRs); } }
    const compKeepSnap = JSON.parse(JSON.stringify(order)); // ERP-COMPKEEP: the order before this request
    order.items[itemIdx] = { ...oldItem, ...req.body };
    ORDER_SAVE_KEEPS_ODD_QTY.add(order); // v1.0001319 (ERP-ITEMS-QTY-STORE1): a line's unchanged odd stored quantity stays as stored
    lineChangeLogs({ items: [oldItem] }, { items: [order.items[itemIdx]], status: order.status }, user); // R38 B11 (row 41): the line's own log (Line Item Activity)
    order.logs = order.logs || [];
    order.logs.push(createAuditLog(`Line item updated: ${order.items[itemIdx].description || oldItem.description}`, order.status, user));

    const updated = processedOrderInternal(order, db, user, false, order, false, compKeepSnap);
    // Round 1326 (ERP-PART-RECEIVED-CLIENT (3)); round 2 (N3): only what the order processing did not set back anyway
    { const dl = droppedFieldsLogText(poDroppedL, reallyDroppedCount(rcvOutL, updated.items)); if (dl) { updated.logs = updated.logs || []; updated.logs.push(createAuditLog(dl, updated.status, user)); } }
    // ERP-ALLOC-LEFT (c): a stock allocation this line change or delete drops releases its inventory reservation (as the order save does)
    reconcileInventory(compKeepSnap, updated, db);
    const idx = db.orders.findIndex(o => o.id === order.id);
    db.orders[idx] = updated;
    settleStockParts(db, stockOrderIdsOf(compKeepSnap, updated), user); // v1.0001345 round 2
    settleCapMovedStockMoney(db); // v1.0001343 (ERP-STOCKCANCEL-DELIVERED-ENTRY)

    if (writeDb(db, getDbPath(req))) {
        res.json(updated);
    } else {
        res.status(500).json({ error: "Failed to update order item" });
    }
});

app.delete('/api/v1/orders/:id/items/:itemId', (req, res) => {
    const db = getDb(req);
    const user = req.headers['x-user'] || 'System';
    const order = (db.orders || []).find(o => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found" });
    // v1.0001338 (ERP-1338-LOCK, permissions): the line delete obeys the order lock too (same roles, statuses, 403 and text)
    { const lw = ORDER_LINE_WRITE_DENIED(req, db); if (lw) return res.status(403).json({ error: lw }); } // ERP-1339-O4: line routes take the order-line role gate
    { const lk = ORDER_EDIT_LOCKED_REASON(req, order); if (lk) return res.status(403).json({ error: lk }); }

    order.items = order.items || [];
    const itemIdx = order.items.findIndex(it => it.id === req.params.itemId);
    if (itemIdx === -1) return res.status(404).json({ error: "Order item not found" });
    // R34 round 11 (validator 10, defect 3): the lines of a call-off of a closed blanket contract are final on every path.
    { const rootD = closedRootOfCallOff(order, db.orders || []); if (rootD) return res.status(400).json({ error: `Refused: order ${order.internalOrderNumber} is a call-off of the closed blanket contract ${rootD.internalOrderNumber}; the closed settlement is final - no line can be removed.` }); }

    // v1.0001319 (ERP-ITEMS-PUT-NOLOCK, money): a line holding a part with an issued supplier PO cannot be removed (Cancel PO first).
    { const poD = poPartsDropRefusal(order, order.items.filter((_, k) => k !== itemIdx), db.orders || []); if (poD) return res.status(400).json(poD); }
    // v1.0001335 (ERP-P1-LINE-LOWER-STOCK, stored stock): a line with manufactured units cannot be removed
    { const ubD = usedLowerRefusal(order, order.items.filter((_, k) => k !== itemIdx)); if (ubD) return res.status(400).json(ubD); }
    const compKeepSnap = JSON.parse(JSON.stringify(order)); // ERP-COMPKEEP: the order before this request
    const removed = order.items.splice(itemIdx, 1)[0];
    order.logs = order.logs || [];
    order.logs.push(createAuditLog(`Line item removed: ${removed.description}`, order.status, user));

    const updated = processedOrderInternal(order, db, user, false, order, false, compKeepSnap);
    // ERP-ALLOC-LEFT (c): a stock allocation this line change or delete drops releases its inventory reservation (as the order save does)
    reconcileInventory(compKeepSnap, updated, db);
    const idx = db.orders.findIndex(o => o.id === order.id);
    db.orders[idx] = updated;
    settleStockParts(db, stockOrderIdsOf(compKeepSnap, updated), user); // v1.0001345 round 2
    settleCapMovedStockMoney(db); // v1.0001343 (ERP-STOCKCANCEL-DELIVERED-ENTRY)

    if (writeDb(db, getDbPath(req))) {
        res.json(updated);
    } else {
        res.status(500).json({ error: "Failed to remove order item" });
    }
});

// ==== END r10 ====

// ==== BEGIN r15 (add-component) ====
            case 'add-component': {
                // Atomically add a component to an item with optional stock reservation
                // R21 (C21): an order rolled back to Logged is locked until Order Management updates it.
                if (order.rolledBackToLogged) throw new Error("Order was rolled back to Logged: it cannot be edited until Order Management updates it.");
                const acItemIdx = order.items.findIndex(i => i.id === payload.itemId);
                if (acItemIdx === -1) throw new Error("Item not found");
                const acItem = order.items[acItemIdx];
                if (!acItem.components) acItem.components = [];

                if (acItem.productionType === 'OUTSOURCING') throw new Error("Rejected: an outsourcing line has no components; fill in its outsourcing request instead.");
                // Round 1324 (ERP-IDLESS-PO-PART): a new part gets no client exemption field (allocatedQty, isExtension, forStock, ...)
                if (payload.component && typeof payload.component === 'object') EXEMPT_FLAG_FIELDS.forEach(f => { delete payload.component[f]; });
                // Round 1325 round 3 (validator 2 must-fix, money): nor a client PO number / PO group (only the server's PO flows set them)
                if (payload.component && typeof payload.component === 'object') PO_OWNED_FIELDS.forEach(f => { delete payload.component[f]; });
                // Round 1329 (ERP-1326-NICE N2): nor a client receivedQty / receipt status / consumedQty / receivedValueNet (as the order save)
                const acDropped = addedPartServerFields(payload.component);
                const acNewId = `comp_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
                const newComp = {
                    id: acNewId,
                    ...payload.component,
                    statusUpdatedAt: new Date().toISOString()
                };
                // ERP-COMPKEEP gaps (G2): an added component always gets the server's own new id; an id in the request is not
                // used (no screen sends one), so it can never take an id the line already holds.
                newComp.id = acNewId;
                dropClientLots(newComp); // supplier lot records are server-owned
                // ERP-C8-NOTES N4: a new part taken from own stock (source STOCK / CONSUMED) is never stored in a PO / receipt status
                // (ORDERED etc.): the same refusal as update-component, the line edit and the order save (400, nothing changed).
                { const acSp = stockPartPoStatusRefusal({}, newComp); if (acSp) { const e = new Error(acSp.error); e.errorAr = acSp.errorAr; throw e; } }

                // ERP-CX03-HELD (supervisor decision 2026-12-14: keep the one-part limit, refuse clearly): a normal (non-blanket) TRADING line
                // keeps one part unless the line is split into stock and procurement; the save's single-part cap dropped a second part added
                // here without a word (200). The same test as that cap, on the line as it would be: refused before anything changes.
                if (acItem.productionType === 'TRADING' && !order.blanketOrder) {
                    const acAfter = [...acItem.components, newComp].filter(c => c != null);
                    const acSplit = acAfter.some(c => c.allocatedFromStockOrderId || c.isExtension || c.splitFromExtensionPo || c.source === 'STOCK' || c.forStock || c.status === 'ORDERED_FOR_STOCK');
                    if (!acSplit && acAfter.length > 1) {
                        const acNum = order.internalOrderNumber || order.id;
                        const e = new Error(`Refused: line ${acItemIdx + 1} of order ${acNum} is a trading line and keeps one part; a second part (${newComp.description || 'new part'}) is not added. For surplus units for stock use a stock order (or take units from stock). Nothing was changed.`);
                        e.errorAr = `مرفوض: البند ${acItemIdx + 1} في الطلب ${acNum} بند تجاري له مكوّن واحد فقط؛ لم يُضف مكوّن ثانٍ. للكميات الزائدة للمخزون استخدم أمر مخزون (أو خذ وحدات من المخزون). لم يتغير شيء.`;
                        throw e;
                    }
                }

                // Generate component number ONLY if not provided
                if (!newComp.componentNumber) {
                    // Priority: Supplier Part Number -> Generated ID
                    if (newComp.supplierPartNumber) {
                        newComp.componentNumber = newComp.supplierPartNumber;
                    } else {
                        const compCount = acItem.components.length;
                        // Unified: Use 1-based indexing for item number consistency
                        newComp.componentNumber = `CMP-${order.internalOrderNumber}-${acItemIdx + 1}-${compCount + 1}`;
                    }
                }

                // If STOCK source, check availability and reserve
                if (newComp.source === 'STOCK' && newComp.inventoryItemId) {
                    const invItem = (db.inventory || []).find(i => i.id === newComp.inventoryItemId);
                    if (invItem) {
                        const available = (invItem.quantityInStock || 0) - (invItem.quantityReserved || 0);
                        if (newComp.quantity > available) {
                            throw new Error(`Insufficient stock: only ${available} ${invItem.unit} available (${invItem.quantityInStock} in stock, ${invItem.quantityReserved || 0} reserved)`);
                        }
                        // Reservation is applied once by reconcileInventory after the action.
                        invItem.lastUpdated = new Date().toISOString();
                    }
                }

                if (newComp.source === 'STOCK' && acItem.productionType === 'OUTSOURCING' && (!newComp.status || newComp.status === 'NEW')) newComp.status = 'RESERVED'; // R30: stock part of an outsourcing item is RESERVED
                acItem.components.push(newComp);
                
                // Build detailed audit log message for procurement components
// ==== END r15 ====

// ==== BEGIN r16 (update-component) ====
            case 'update-component': {
                // Atomically update component fields
                const ucItemIdx = order.items.findIndex(i => i.id === payload.itemId);
                if (ucItemIdx === -1) throw new Error("Item not found");
                const ucComp = order.items[ucItemIdx].components?.find(c => compHasId(c) && c.id === payload.compId); // ERP-COMPKEEP
                if (!ucComp) throw new Error("Component not found");
                dropClientLots(payload.updates); // supplier lot records are server-owned: the part keeps its stored ones
                if (payload.updates) delete payload.updates.__proto__; // an own key of this name would set the part's prototype in Object.assign
                // Round 1324 (ERP-IDLESS-PO-PART): the exemption fields are server-owned; an update keeps the part's stored values
                if (payload.updates && typeof payload.updates === 'object') EXEMPT_FLAG_FIELDS.forEach(f => { delete payload.updates[f]; });
                // Round 1325 round 3 (validator 2 must-fix, money): a stored part without a PO number gets none (nor a PO group) from the client;
                // on a part holding a PO the sent value stays, so the refusals below still refuse a cleared or changed PO number
                if (payload.updates && typeof payload.updates === 'object' && !stockCopyHoldsPo(ucComp)) PO_OWNED_FIELDS.forEach(f => { delete payload.updates[f]; });
                // Round 1329 (ERP-1326-NICE N1): a stored part is marked received only by Receive (no receivedQty / RECEIVED from an update)
                { const rr = (payload.updates && typeof payload.updates === 'object') ? receiptFieldsRefusal(ucComp, payload.updates) : null; if (rr) { const e = new Error(rr.error); e.errorAr = rr.errorAr; throw e; } }
                // ERP-1347-NONCRIT: an update that makes a part AWARDED names a known supplier, as the award action does (v1.0001347
                // ERP-AWARD-NOSUPPLIER); a part on an OUTSOURCING line may stay with no supplier (user ruling 2026-12-14). Nothing changes on refusal.
                if (payload.updates && typeof payload.updates === 'object' && String(payload.updates.status || '').trim().toUpperCase() === 'AWARDED'
                    && String(ucComp.status || '').trim().toUpperCase() !== 'AWARDED') {
                    const supU = Object.prototype.hasOwnProperty.call(payload.updates, 'supplierId') ? payload.updates.supplierId : ucComp.supplierId;
                    const supUT = (supU === undefined || supU === null) ? '' : String(supU).trim();
                    const outsU = String(order.items[ucItemIdx].productionType || '').toUpperCase().trim() === 'OUTSOURCING';
                    if ((!supUT && !outsU) || (supUT && !(db.suppliers || []).some(sp => sp && String(sp.id) === supUT))) {
                        const e = new Error(supUT ? `Refused: supplier ${supUT.slice(0, 40)} was not found; the part was not changed.` : 'Refused: a part is set AWARDED only with its supplier (supplierId); the part was not changed.');
                        e.errorAr = supUT ? `مرفوض: المورد ${supUT.slice(0, 40)} غير موجود؛ لم يتغير المكوّن.` : 'مرفوض: لا يُرسى المكوّن (AWARDED) إلا مع تحديد المورد؛ لم يتغير المكوّن.';
                        throw e;
                    }
                }
                // CX03: raising a stock reservation needs free stock for the extra quantity.
                if (ucComp.source === 'STOCK' && ucComp.inventoryItemId && payload.updates && Number(payload.updates.quantity) > (Number(ucComp.quantity) || 0)) {
                    const ucInv = (db.inventory || []).find(i => i.id === ucComp.inventoryItemId);
                    if (ucInv) {
                        const ucFree = (Number(ucInv.quantityInStock) || 0) - (Number(ucInv.quantityReserved) || 0);
                        const ucExtra = Number(payload.updates.quantity) - (Number(ucComp.quantity) || 0);
                        if (ucExtra > ucFree) throw new Error(`Rejected: insufficient free stock: only ${ucFree} free (${ucInv.quantityInStock} in stock, ${ucInv.quantityReserved || 0} reserved), ${ucExtra} more needed`);
                    }
                }
                // v1.0001335 (ERP-P1-LINE-LOWER-STOCK): the used count is server-owned (consume / production only); an update keeps the stored one
                if (payload.updates && typeof payload.updates === 'object' && Object.prototype.hasOwnProperty.call(payload.updates, 'consumedQty')) delete payload.updates.consumedQty;
                // v1.0001319 (ERP-ITEMS-PUT-NOLOCK, money): an update may not take an issued PO part off its PO (PO number, source, status back
                // to before the PO or CANCELLED without Cancel PO, a stock-allocation link)
                if (payload.updates && typeof payload.updates === 'object') { const ucNext = { ...ucComp, ...payload.updates }; const poU = poPartsDropRefusal(order, order.items.map(it => (it && Array.isArray(it.components) && it.components.includes(ucComp) ? { ...it, components: it.components.map(c => (c === ucComp ? ucNext : c)) } : it)), db.orders || []); if (poU) return res.status(400).json(poU);
                    // v1.0001320 (ERP-UPDATECOMP-COSTQTY, money): quantity, unit cost, tax and supplier of an issued PO part stay as issued (PO Extension & Amendment)
                    const ucItems = order.items.map(it => (it && Array.isArray(it.components) && it.components.includes(ucComp) ? { ...it, components: it.components.map(c => (c === ucComp ? ucNext : c)) } : it));
                    const trU = poPartTermsRefusal(order, ucItems, db.orders || []); if (trU) return res.status(400).json(trU);
                    const rrU = poReleasedRaiseRefusal(order, ucItems); if (rrU) return res.status(400).json(rrU); // v1.0001334 round 2 (M2): released PO units only
                    { const rsU = releasedRaiseStockRefusal(db, order, ucItems); if (rsU) return res.status(400).json(rsU); } // ERP-1334-NONCRIT (a)
                    const ubU = usedLowerRefusal(order, ucItems); if (ubU) return res.status(400).json(ubU); // v1.0001335 (ERP-P1-LINE-LOWER-STOCK): not below the used units
                    // v1.0001320 (ERP-ALLOC-RAISE-DRAIN, ERP-ALLOC-PART-REAWARD): a stock-allocation part keeps status / PO / source; a raise only by what the stock part holds
                    const alU = allocPartClientRefusal(order, ucItems, db.orders || []); if (alU) return res.status(400).json(alU);
                    // ERP-OWNSTOCK-RAISE-RESERVE: a raised used-up own-stock part is taken from stock again and reserves the extra units
                    { const osRs = ownStockRaises(order, ucItems); const osR = ownStockRaiseRefusal(db, order, osRs); if (osR) return res.status(400).json(osR);
                      osRs.forEach(r => { if (r.comp === ucNext) { payload.updates.source = 'STOCK'; payload.updates.consumedQty = r.used; } }); } }
                Object.assign(ucComp, payload.updates);
                if (ucComp.source === 'STOCK' && ['NEW', 'PENDING_OFFER', 'RUNNING_OUTSOURCING_CONTRACT'].includes(ucComp.status)) ucComp.status = 'RESERVED'; // R30: a part taken from stock is RESERVED
                // X the order on the supplier path: WAITING_SUPPLIERS until the last item is delivered.
                // R30 ruling 16:20: non-blanket orders and blanket trade/manufacturing orders are WAITING_SUPPLIERS until all items are received; only blanket outsourcing stays RUNNING_OUTSOURCING_CONTRACT.
                const ucBlanketLike = Boolean(order.blanketOrder || order.contractId || order.blanketContractId);
                const ucBlanketGoods = !(order.items || []).every(i => i.productionType === 'OUTSOURCING'); // R30 19:00: outsourcing orders never WAITING_SUPPLIERS
                if (ucBlanketGoods && payload.updates && payload.updates.noRfpNeeded === false && order.status === OrderStatus.RUNNING_OUTSOURCING_CONTRACT) {
                    order.status = OrderStatus.WAITING_SUPPLIERS;
                    order.logs.push(createAuditLog('[AUTO] No RFP Needed un-ticked. Status moved from RUNNING_OUTSOURCING_CONTRACT to WAITING_SUPPLIERS', order.status, 'System'));
                }
                
// ==== END r16 ====

// ==== BEGIN r17 (kept-copy-on-revert) ====
                    const keptRec = { ...comp };
                    ['inventoryItemId', 'viaWarehouse', 'consumedQty', 'releasedToStockQty', 'allocatedQty', 'poReleasedQty', 'reservedQty', 'cancellationReason', 'revertedPoNumber', 'revertReason', 'takenSupplierLots'].forEach(f => { delete keptRec[f]; });
                    Object.assign(keptRec, {
                        id: `${comp.id}__kept_rv${nKept}`,
                        quantity: rvDelivered, receivedQty: rvDelivered, status: 'IN_STOCK', statusUpdatedAt: nowKept,
                        keptOnPoRevert: true, lastAction: 'KEPT_ON_PO_REVERT', lastActionComment: revertReason,
                        keptFromItemId: rvItem.id, keptFromItemDescription: rvItem.description, keptFromComponentId: comp.id, movedOffOrderLinesAt: nowKept
                    });
                    if ((Number(comp.quantity) || 0) !== rvDelivered) keptRec.originalPoQuantity = Number(comp.quantity) || 0;
                    order.keptSupplierPos = (order.keptSupplierPos || []).concat([keptRec]);
// ==== END r17 ====
