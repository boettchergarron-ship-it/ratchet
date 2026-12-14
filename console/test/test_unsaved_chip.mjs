// Regression: the results chip must say "Unsaved edits" only when the solve-relevant setup differs from the saved one.
// fea.js oldKind() = solveDirty() ? 'draft' : ... and solveDirty() = dirty() && K(solveKeys(draft)) !== K(solveKeys(parse(baseJson))).
// Run: node test_unsaved_chip.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';

const J = (o) => JSON.stringify(o);
// same stable key as fea.js K(): sorted keys, numbers to 6 significant digits
const K = (o) => JSON.stringify(o, (k, v) => (typeof v === 'number' ? +v.toPrecision(6) : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const solveDirty = (draft, baseJson) => K(M.solveKeys(draft)) !== K(M.solveKeys(JSON.parse(baseJson)));

// a saved setup: what save() stores (draft -> toEngine) and what take() loads back from the server
const draft = M.normalize(M.defaultSetup({ props: {}, brief: {} }));
const baseJson = K(draft);

// 1. nothing edited: the draft equals its baseline, so no "Unsaved edits"
assert.equal(solveDirty(draft, baseJson), false, 'untouched draft must not count as edited');

// 2. save then reload: the engine form returned by the server, normalized again, must not count as edited
const engine = M.toEngine(draft);
const reloaded = M.normalize(JSON.parse(J(engine)));
assert.equal(solveDirty(reloaded, baseJson), false, 'engine round trip must not count as edited');

// 3. the same round trip with the suppressed-items copy (setup_ui) stored by save()
const ui = M.normalize(JSON.parse(J(draft)));
assert.equal(solveDirty(ui, baseJson), false, 'setup_ui round trip must not count as edited');

// 4. a real solve-relevant edit must count as edited (hand check: tol_pct 1 -> 2)
const edited = M.normalize(JSON.parse(J(draft)));
edited.convergence = { ...(edited.convergence || {}), tol_pct: 2 };
assert.equal(solveDirty(edited, baseJson), true, 'a changed convergence tolerance is an unsaved edit');

// 5. key order and 7th-digit float noise are not edits (K rounds to 6 significant digits)
const noisy = M.normalize(JSON.parse(J(draft)));
noisy.convergence = { ...(noisy.convergence || {}), tol_pct: (noisy.convergence?.tol_pct ?? 1) * (1 + 1e-9) };
assert.equal(solveDirty(noisy, baseJson), false, 'float noise below 6 significant digits is not an edit');

console.log('test_unsaved_chip: 5 passed, 0 failed');
