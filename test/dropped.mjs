// A value the request leaves out is restored; line edit without parts and line delete change none.
import assert from 'node:assert/strict';
import { saveOrder, lineRoutes, lots, copy } from './helpers.mjs';

const stored = [
    { id: 'l1', supplierLots: lots('line'), components: [{ id: 'c1', takenSupplierLots: lots('a') }] },
    { id: 'l2', components: [{ id: 'c2', takenSupplierLots: lots('b') }] }];
const before = copy(stored);
const saved = saveOrder(stored, [{ id: 'l1', components: [{ id: 'c1' }] }, { id: 'l2', components: [{ id: 'c2' }] }]).items;
assert.deepEqual(saved[0].supplierLots, lots('line'));
assert.deepEqual(saved[0].components[0].takenSupplierLots, lots('a'));
assert.deepEqual(saved[1].components[0].takenSupplierLots, lots('b'));
saved[0].components[0].takenSupplierLots[0].quantity = 7;
assert.deepEqual(stored, before, 'stored lines are not changed, the value is a copy');

const call = lineRoutes({ id: 'o1', logs: [], items: copy(before) });
let out = call('put line', { itemId: 'l1' }, { description: 'edited' });
assert.deepEqual(out.items[0].components, before[0].components);
assert.deepEqual(out.items[0].supplierLots, lots('line'));
out = call('put line', { itemId: 'l1' }, { components: [{ id: 'c1' }], supplierLots: null });
assert.deepEqual(out.items[0].components[0].takenSupplierLots, lots('a'));
assert.deepEqual(out.items[0].supplierLots, lots('line'));
out = call('delete line', { itemId: 'l1' });
assert.deepEqual(out.items, [before[1]]);
console.log('ok');
