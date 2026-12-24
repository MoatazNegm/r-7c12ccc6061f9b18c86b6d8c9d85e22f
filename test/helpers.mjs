import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { regions, run, reply } from '../harness/regions.mjs';
import * as lib from '../shared/ownedLots.js';

export const R = regions(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server-lines.js'));
export const lots = (name, quantity = 1) => [{ supplierId: name, supplierName: name, quantity }];
export const copy = v => JSON.parse(JSON.stringify(v));

// r08: the order save with stored lines and sent lines; `processing` stands for processedOrderInternal
export function saveOrder(storedLines, sentLines, processing = o => o) {
    const oldItem = { id: 'o1', items: storedLines };
    const body = { items: sentLines };
    return run('let updated = { ...oldItem, ...req.body };\n' + R.r08 + '\nreturn updated;', {
        ...lib, oldItem, req: { body }, db: { orders: [oldItem] }, user: 'tester', res: reply(),
        ORDER_SAVE_KEEPS_ODD_QTY: new Set(), processedOrderInternal: processing, lineChangeLogs: () => []
    });
}

// r10: the line routes; returns a function that calls one of them on the stored order
export function lineRoutes(order) {
    const handlers = {}, db = { orders: [order] };
    const add = method => (route, h) => { handlers[method + (route.endsWith(':itemId') ? ' line' : '')] = h; };
    run(R.r10, {
        ...lib, app: { post: add('post'), put: add('put'), delete: add('delete') }, getDb: () => db, getDbPath: () => '',
        writeDb: () => true, processedOrderInternal: o => o, lineChangeLogs: () => [], firstFraction: () => undefined,
        orderFraction: () => undefined, ORDER_SAVE_KEEPS_ODD_QTY: new Set(), EXEMPT_FLAG_FIELDS: [], LINE_PROGRESS_COUNTS: [],
        reallyDroppedCount: () => 0, ownStockRaises: () => []
    });
    return (key, params, body) => {
        const res = reply();
        handlers[key]({ headers: {}, params: { id: order.id, ...params }, body }, res);
        if (res.code >= 400) throw new Error('refused: ' + JSON.stringify(res.body));
        return db.orders[0];
    };
}

// r15 / r16: one component action on the order
export function componentAction(action, order, payload) {
    const region = action === 'add-component' ? R.r15 : R.r16;
    run(`switch (action) {\n${region}\nbreak; } }`, {
        ...lib, action, order, payload, db: { orders: [order] }, res: reply(), EXEMPT_FLAG_FIELDS: [], PO_OWNED_FIELDS: [], compHasId: c => !!c.id, ownStockRaises: () => []
    });
    return order;
}
