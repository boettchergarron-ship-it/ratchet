// r37 findings: converted read-only values keep their significant digits, trailing zeros included (F1)
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';

assert.equal(M.sigText(0.0016762906 / 25.4, 4), '0.00006600');   // coarse probe in inches: 4 digits, not 0.000066
assert.equal(M.sigText(0.0016773409 / 25.4, 4), '0.00006604');   // fine probe in inches
assert.equal(M.sigText(1412.55, 4), '1,413');
assert.equal(M.sigText(-4.3, 4), '-4.300');
assert.equal(M.sigText(0, 4), null);       // zero keeps the caller's plain format
assert.equal(M.sigText(1e-9, 4), null);    // tiny values too
console.log('test_r37.mjs ok');
