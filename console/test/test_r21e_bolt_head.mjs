// R21e (UX-1055): the bolt Head row accepts what its own hint offers. One rule (pickAccepts) feeds the check on every pick:
// a click for a bolt with no row chosen is the hole (round wall only); the Head row takes any face; the Thread row takes a hole wall.
// Run: node test_r21e_bolt_head.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';

const s = { analysis: 'static', connections: [{ type: 'bolt', name: 'Bolt Pretension 1', head: null, thread: { faces: [14] } }] };
const flat = () => false, round = () => true;
// the rule, said once
assert.equal(M.pickAccepts(s, 'conn/0').kind, 'hole', 'no row chosen: the click is the hole');
assert.equal(M.pickAccepts(s, 'conn/0', null).kind, 'hole');
assert.equal(M.pickAccepts(s, 'conn/0', 'thread').kind, 'hole');
assert.equal(M.pickAccepts(s, 'conn/0', 'head').kind, 'face', 'the Head row takes any face');
// the Head row (list tick or Apply): a flat seat face is accepted, as the row hint says
assert.equal(M.pickConflict(s, 'conn/0', 'head', [6], undefined, flat), null);
assert.equal(M.pickConflict(s, 'conn/0', 'head', [9], undefined, round), null, 'the hole wall on the head side also works');
// a 3D click before any row was chosen still asks for the hole (the first row is Head, but the user did not choose it)
assert.match(M.pickConflict(s, 'conn/0', 'head', [6], undefined, flat, null), /^Face 6 is flat, not the round wall of a hole\./);
// the Thread row keeps the hole rule
assert.match(M.pickConflict(s, 'conn/0', 'thread', [6], undefined, flat), /^Face 6 is flat, not the round wall of a hole\./);
assert.equal(M.pickConflict(s, 'conn/0', 'thread', [9], undefined, round), null);
// the two sides still cannot share a face
assert.match(M.pickConflict(s, 'conn/0', 'head', [14], undefined, round), /Face 14 is already the Thread of Bolt Pretension 1/);
// the hint of the Head row and the check agree: the hint names the flat seat, so the check must take a flat face
const d = M.details({ ...s, material: { name: 'Steel', E_MPa: 200000, nu: 0.3, yield_MPa: 250, density_t_mm3: 7.85e-9 } }, 'conn/0', {});
const hint = JSON.stringify(d).match(/Head side: the face the bolt head presses on[^"]*/)?.[0] || '';
assert.match(hint, /flat seat/, 'the Head row hint names the flat seat');
console.log('test_r21e_bolt_head: all passed');
