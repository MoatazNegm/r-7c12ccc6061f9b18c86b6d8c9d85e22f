// What the server itself writes while it processes the save survives it.
import assert from 'node:assert/strict';
import { saveOrder, lots } from './helpers.mjs';

const taking = order => {
    const [kept, fresh] = order.items[0].components;
    assert.deepEqual(kept.takenSupplierLots, lots('a'), 'the stored value is there before the processing');
    assert.equal(fresh.takenSupplierLots, undefined);
    kept.takenSupplierLots = [...kept.takenSupplierLots, ...lots('b')];
    fresh.takenSupplierLots = lots('c');
    return order;
};
const out = saveOrder([{ id: 'l1', components: [{ id: 'c1', takenSupplierLots: lots('a') }] }],
    [{ id: 'l1', components: [{ id: 'c1' }, { id: 'c2', takenSupplierLots: lots('x') }] }], taking).items[0].components;
assert.deepEqual(out[0].takenSupplierLots, [...lots('a'), ...lots('b')]);
assert.deepEqual(out[1].takenSupplierLots, lots('c'));
console.log('ok');
