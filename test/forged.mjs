// A forged value on a new and on a stored part (order save, line routes, component actions).
import assert from 'node:assert/strict';
import { saveOrder, lineRoutes, componentAction, lots, copy } from './helpers.mjs';

const stored = [{ id: 'l1', components: [{ id: 'c1', takenSupplierLots: lots('a') }, { id: 'c2' }] }];
const forged = [{ id: 'l1', supplierLots: lots('x'), components: [
    { id: 'c1', takenSupplierLots: lots('x', 9) }, { id: 'c2', takenSupplierLots: lots('x'), supplierLots: lots('x') },
    { id: 'new', takenSupplierLots: lots('x') }] }];
const saved = saveOrder(copy(stored), copy(forged)).items[0];
assert.equal('supplierLots' in saved, false);
assert.deepEqual(saved.components, [{ id: 'c1', takenSupplierLots: lots('a') }, { id: 'c2' }, { id: 'new' }]);

const order = { id: 'o1', logs: [], items: copy(stored) };
const call = lineRoutes(order);
let out = call('post', {}, { id: 'l2', description: 'made up', unit: 'pc', quantity: 1, takenSupplierLots: lots('x'), supplierLots: lots('x'),
    components: [{ id: 'n1', takenSupplierLots: lots('x'), supplierLots: lots('x') }] });
assert.deepEqual(out.items[1].components, [{ id: 'n1' }]);
assert.equal('takenSupplierLots' in out.items[1] || 'supplierLots' in out.items[1], false);
out = call('put line', { itemId: 'l1' }, copy(forged[0]));
assert.equal('supplierLots' in out.items[0], false);
assert.deepEqual(out.items[0].components, [{ id: 'c1', takenSupplierLots: lots('a') }, { id: 'c2' }, { id: 'new' }]);

const o2 = { id: 'o1', internalOrderNumber: 'T-1', logs: [], items: copy(stored) };
componentAction('add-component', o2, { itemId: 'l1', component: { description: 'made up', takenSupplierLots: lots('x'), supplierLots: lots('x') } });
const added = o2.items[0].components.at(-1);
assert.equal(added.description, 'made up');
assert.equal('takenSupplierLots' in added || 'supplierLots' in added, false);
for (const value of [lots('x'), [], null, undefined]) {
    componentAction('update-component', o2, { itemId: 'l1', compId: 'c1', updates: { notes: 'n', takenSupplierLots: value, supplierLots: value } });
    assert.deepEqual(o2.items[0].components[0], { id: 'c1', takenSupplierLots: lots('a'), notes: 'n' });
}
// a "__proto__" key in the updates must not give the part a value through its prototype
componentAction('update-component', o2, { itemId: 'l1', compId: 'c2', updates: JSON.parse('{"__proto__":{"takenSupplierLots":[{"supplierId":"x"}],"supplierLots":[]}}') });
const proto = o2.items[0].components[1];
assert.equal(Object.getPrototypeOf(proto), Object.prototype);
assert.equal(proto.takenSupplierLots, undefined);
assert.equal(proto.supplierLots, undefined);
console.log('ok');
