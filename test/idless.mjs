// Parts without an id: unique, two alike, edited, never by position.
import assert from 'node:assert/strict';
import { keepStoredLots } from '../shared/ownedLots.js';
import { lots, copy } from './helpers.mjs';

const restored = (stored, sent) => {
    const lines = [{ id: 'l', components: copy(sent) }];
    keepStoredLots([{ id: 'l', components: stored }], lines);
    return lines[0].components.map(c => c.takenSupplierLots?.[0].supplierId ?? null);
};
const p = (extra, name) => ({ ...extra, ...(name ? { takenSupplierLots: lots(name) } : {}) });

const bolt = { description: 'bolt', componentNumber: 'B-1', quantity: 2 }, nut = { description: 'nut', quantity: 1 };
assert.deepEqual(restored([p(bolt, 'a'), p(nut, 'b')], [nut, bolt]), ['b', 'a']);
assert.deepEqual(restored([p(bolt, 'a'), p(bolt, 'b')], [bolt, bolt]), [null, null], 'two alike on both sides');
assert.deepEqual(restored([p(bolt, 'a'), p(bolt, 'b')], [bolt]), [null], 'two alike stored');
assert.deepEqual(restored([p(bolt, 'a')], [bolt, bolt]), [null, null], 'two alike sent');
assert.deepEqual(restored([p(bolt, 'a'), p({ ...bolt, quantity: 5 }, 'b')], [{ ...bolt, quantity: 5 }, bolt]), ['b', 'a']);
assert.deepEqual(restored([p(bolt, 'a')], [{ ...bolt, quantity: 9 }]), ['a'], 'quantity edited');
assert.deepEqual(restored([p(bolt, 'a')], [{ ...bolt, description: 'long bolt' }]), ['a'], 'description edited');
assert.deepEqual(restored([p({ inventoryItemId: 'i1', componentNumber: 'X' }, 'a')], [{ inventoryItemId: 'i1', componentNumber: 'Y' }]), ['a']);
assert.deepEqual(restored([p({ description: 'bolt' }, 'a')], [{ description: 'washer' }]), [null], 'same position, other part');
assert.deepEqual(restored([p({ quantity: 1 }, 'a')], [{ quantity: 2 }]), [null], 'nothing filled');
assert.deepEqual(restored([p({ id: 'c1', ...bolt }, 'a')], [bolt]), [null], 'a stored part with an id is matched by id only');

// an object as a sent or stored id, or as a compared field, matches nothing and throws nothing
const odd = { toString: 1 };
assert.deepEqual(restored([p({ id: 'c1' }, 'a')], [{ id: odd }, { id: [odd] }]), [null, null]);
assert.deepEqual(restored([p({ id: odd, ...bolt }, 'a')], [bolt, { id: odd }]), [null, null]);
assert.deepEqual(restored([p(bolt, 'a')], [{ description: odd, componentNumber: [odd] }]), [null]);
assert.deepEqual(restored([p({ description: odd }, 'a')], [{ description: odd }]), [null]);
assert.deepEqual(restored([p(bolt, 'a')], [{ ...bolt, quantity: odd }]), ['a'], 'matched by the other fields');
const oddLine = [{ id: odd, components: [{ id: 'c1' }] }];
keepStoredLots([{ id: odd, components: [p({ id: 'c1' }, 'a')] }, { id: 'l' }], oddLine);
assert.deepEqual(oddLine[0].components, [{ id: 'c1', takenSupplierLots: lots('a') }], 'only the part id matches');
console.log('ok');
