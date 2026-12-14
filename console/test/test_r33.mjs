// Round-33 e2e findings, console side. Run: node test_r33.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

const part = readFileSync(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8');
const flat = (ns) => ns.flatMap((n) => [n, ...flat(n.children || [])]);
const s = { analysis: 'static', material: { name: 'Al', E_MPa: 70000, nu: 0.33, yield_MPa: 276 }, mesh: { size_mm: 2.5 }, probes: { vm: { field: 'S', comp: 'mises', reduce: 'max', region: 'ALL' } }, criteria: { stress_probe: 'vm', sf_required: 2.0 },
  regions: { A: { faces: [1] }, B: { faces: [2] } }, bcs: [{ region: 'A', dofs: [1, 2, 3] }], loads: [{ type: 'force', region: 'B', vector: [0, -100, 0] }] };
const failed = { state: 'failed', msg: '[setup] region X has no nodes', rejected: false };

// F3: a kept result with no SF and no convergence probes: the rows say not computed / not checked, and no threshold the user never set
const keptNoSf = { analysis: 'static', pass: true, mesh_checked: false, sf_missing: true, levels: { fine: { probes: {} } } };
let t = flat(M.buildTree(s, { solve: failed, savedSetup: s, results: keptNoSf, keptPrev: true, sfBrief: 1.5 }));
const cr = t.find((n) => n.id === 'criteria'), cv = t.find((n) => n.id === 'convergence');
assert.equal(cr.label, 'Safety Factor: not computed');
assert.equal(cr.state, 'na');
assert.doesNotMatch(cr.label, /1\.5|2/);
assert.equal(cv.state, 'na');
assert.match(cv.msg, /no convergence probes/);
// a result with its own SF: the threshold is the result's
const keptSf = { analysis: 'static', pass: true, converged: true, sf: { value: 5.9, required: 1.3, pass: true }, levels: { fine: { probes: {} } } };
t = flat(M.buildTree(s, { solve: failed, savedSetup: s, results: keptSf, keptPrev: true }));
assert.equal(t.find((n) => n.id === 'criteria').label, 'Safety Factor (≥1.3)');
assert.equal(t.find((n) => n.id === 'criteria').state, 'solved');
assert.equal(t.find((n) => n.id === 'convergence').state, 'solved');

// F4: the static-SF tooltip sits on its own figure; the fatigue figure has its own
assert.match(part, /m\.textContent = meanTxt; m\.title = meanTxt;/);
assert.match(part, /f\.title = `Fatigue safety factor:/);
assert.match(part, /el\.removeAttribute\('title'\); \} \/\/ each figure carries its own tooltip/);
console.log('test_r33: OK');
