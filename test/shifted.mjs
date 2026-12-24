// A part inserted or removed before others, and a part moved to another line.
import assert from 'node:assert/strict';
import { saveOrder, lots } from './helpers.mjs';

const stored = () => [
    { id: 'l1', components: [{ id: 'c1', takenSupplierLots: lots('a') }, { id: 'c2', takenSupplierLots: lots('b') },
        { description: 'bolt', takenSupplierLots: lots('c') }] },
    { id: 'l2', components: [] }];
let out = saveOrder(stored(), [{ id: 'l1', components: [{ id: 'c0' }, { description: 'nut' }, { id: 'c1' }, { id: 'c2' }, { description: 'bolt' }] }, { id: 'l2' }]).items[0];
assert.deepEqual(out.components.map(c => c.takenSupplierLots), [undefined, undefined, lots('a'), lots('b'), lots('c')]);
out = saveOrder(stored(), [{ id: 'l1', components: [{ id: 'c2' }] }]).items[0];
assert.deepEqual(out.components[0].takenSupplierLots, lots('b'));
const moved = saveOrder(stored(), [{ id: 'l1', components: [{ id: 'c1' }] }, { id: 'l2', components: [{ id: 'c2' }] }]).items;
assert.deepEqual(moved[1].components[0].takenSupplierLots, lots('b'));
console.log('ok');
