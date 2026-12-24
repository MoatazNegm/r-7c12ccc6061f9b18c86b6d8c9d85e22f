// A copied id gets the stored value once only; odd values are skipped without an error.
import assert from 'node:assert/strict';
import { keepStoredLots, dropClientLots } from '../shared/ownedLots.js';
import { lots } from './helpers.mjs';

const stored = [{ id: 'l1', components: [{ id: 'c1', takenSupplierLots: lots('a') }] }];
let sent = [{ id: 'l1', components: [{ id: 'c1' }, { id: 'c1', takenSupplierLots: lots('x') }] }];
keepStoredLots(stored, sent);
assert.deepEqual(sent[0].components, [{ id: 'c1', takenSupplierLots: lots('a') }, { id: 'c1' }]);
sent = [{ id: 'l2', components: [{ id: 'c1' }] }, { id: 'l1', components: [{ id: 'c1' }] }];
keepStoredLots(stored, sent);
assert.deepEqual(sent.map(l => l.components[0].takenSupplierLots), [undefined, lots('a')], 'the own line comes first');
sent = [{ id: 'l2', components: [{ id: 'c1' }] }, { id: 'l3', components: [{ id: 'c1' }] }];
keepStoredLots(stored, sent);
assert.deepEqual(sent.map(l => l.components[0].takenSupplierLots), [lots('a'), undefined]);
const twice = [...stored, { id: 'l9', components: [{ id: 'c1', takenSupplierLots: lots('b') }] }];
sent = [{ id: 'l2', components: [{ id: 'c1' }] }];
keepStoredLots(twice, sent);
assert.equal('takenSupplierLots' in sent[0].components[0], false, 'two stored parts hold the id: no safe match');

sent = [null, 5, 'x', { id: 'l1', components: 'nope', supplierLots: lots('x') }, { components: [null, 3, 'y', []] }];
keepStoredLots([null, { id: 'l1', components: {} }], sent);
keepStoredLots(null, undefined);
keepStoredLots({}, 'x');
dropClientLots(null);
dropClientLots(undefined);
assert.equal('supplierLots' in sent[3], false);
console.log('ok');
