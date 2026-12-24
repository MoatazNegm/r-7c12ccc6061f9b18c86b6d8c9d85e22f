// The kept copy of a part (cancel, PO revert) carries no takenSupplierLots; the part on the order keeps it.
import assert from 'node:assert/strict';
import { run } from '../harness/regions.mjs';
import { R, lots } from './helpers.mjs';

const part = () => ({ id: 'c1', quantity: 3, takenSupplierLots: lots('a', 3) });
const e = part();
const rec = run(R.r04 + '\nreturn rec;', { e });
assert.equal('takenSupplierLots' in rec, false);
assert.deepEqual(e, part());

const comp = part(), order = {};
run(R.r17, { comp, order, nKept: 1, rvDelivered: 2, nowKept: 'now', revertReason: 'r', rvItem: { id: 'l1' } });
assert.equal('takenSupplierLots' in order.keptSupplierPos[0], false);
assert.deepEqual(comp, part());
console.log('ok');
