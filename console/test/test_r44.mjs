// Round-44 e2e findings, console side. Run: node test_r44.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';

// F2: a run that failed only on a verification check gets check advice, never "thicken the weakest section"
const chk = { pass: false, analysis: 'static', converged: true, sf: { value: 3.43, required: 1.5, pass: true },
  checks: [{ probe: 'syy_mid', fea: 16.717, target: 21, err_pct: -20.4, tol_pct: 10, pass: false }] };
const a = M.failAdvice(chk);
assert.match(a, /A verification check missed its target \(syy_mid: FEA 16\.7 vs target 21, -20\.4 % of 10 % allowed\): review the check's target/);
assert.doesNotMatch(a, /Thicken/, 'SF passed: no strength advice');
// a failed SF still gets the strength advice, with the check line beside it
assert.match(M.failAdvice({ ...chk, sf: { value: 1.2, required: 1.5, pass: false } }), /^Thicken the weakest section.*A verification check missed/);
assert.doesNotMatch(M.failAdvice({ ...chk, checks: [{ ...chk.checks[0], pass: true }], pass: true }), /verification check/);

// F1: the bore diameter comes from a least-squares circle through the face's own vertices: Ø 10 for an r 5 bore,
// whatever order or partial arc the mesh gives
const verts = [], tris = [], fids = [];
const N = 24, L = 18;
for (let i = 0; i < N; i++) { const t = (2 * Math.PI * i) / N; verts.push(9 + 5 * Math.cos(t), 76, 20 + 5 * Math.sin(t)); verts.push(9 + 5 * Math.cos(t), 76 + L, 20 + 5 * Math.sin(t)); }
for (let i = 0; i < N; i++) { const j = (i + 1) % N; tris.push(2 * i, 2 * j, 2 * i + 1, 2 * j, 2 * j + 1, 2 * i + 1); fids.push(6, 6); }
tris.push(0, 2, 4); fids.push(7);   // another face's triangle is ignored
const r = M.circleFitR(fids, tris, verts, 6, [1, 0, 0], [0, 0, 1]);
assert.ok(Math.abs(r - 5) < 1e-9, `r = ${r}`);
// a 90 degree arc only (a split cylinder face)
const half = fids.map((f, k) => (f === 6 && k < N / 2 ? 6 : 9));
assert.ok(Math.abs(M.circleFitR(half, tris, verts, 6, [1, 0, 0], [0, 0, 1]) - 5) < 1e-9);
assert.equal(M.circleFitR([6], [0, 1, 0], verts, 6, [1, 0, 0], [0, 0, 1]), null, 'degenerate: no radius');

// F3: the required SF nobody set (still the 1.5 preset, no brief value) is flagged as a default in the Outline
const setup = { analysis: 'static', material: { name: 'Aluminium', E_MPa: 70000, nu: 0.33, yield_MPa: 276 }, criteria: { stress_probe: 'vm_max', sf_required: 1.5 },
  probes: { vm_max: { region: 'ALL', field: 'S', comp: 'mises', reduce: 'max' } }, regions: {}, bcs: [], loads: [] };
const find = (ns, id) => { for (const n of ns) { if (n.id === id) return n; const c = find(n.children || [], id); if (c) return c; } return null; };
const crit = find(M.buildTree(setup, { savedSetup: setup }), 'criteria');
assert.equal(crit.label, 'Safety Factor');
assert.equal(crit.state, 'warn');
assert.match(crit.msg, /Required safety factor is the default 1\.5: check it matches what was decided/);
assert.notEqual(find(M.buildTree({ ...setup, criteria: { ...setup.criteria, sf_required: 2 } }, { savedSetup: setup }), 'criteria').state, 'warn', 'a chosen SF is not a default');
assert.notEqual(find(M.buildTree(setup, { savedSetup: setup, sfBrief: 1.5 }), 'criteria').state, 'warn', 'the brief set it');
assert.notEqual(find(M.buildTree(setup, { savedSetup: setup, results: { analysis: 'static', pass: true } }), 'criteria').state, 'warn', 'after a solve the label shows the threshold');

// F5: a probe that repeats another (same scope, field, component, reduction) is flagged, pointing at the one it repeats
const dup = { ...setup, probes: { ...setup.probes, probe_1: { region: 'ALL', field: 'S', comp: 'mises', reduce: 'max' } } };
const w = M.validate(dup).find((m) => m.nodeId === 'probe/probe_1' && /same as probe vm_max/.test(m.msg));
assert.ok(w && w.level === 'warn' && w.advisory && w.other === 'probe/vm_max', JSON.stringify(M.validate(dup)));
assert.ok(!M.validate(dup).some((m) => m.nodeId === 'probe/vm_max' && /same as/.test(m.msg)), 'the first one is not flagged');
const diff = { ...setup, probes: { ...setup.probes, probe_1: { region: 'ALL', field: 'S', comp: 's1', reduce: 'max' } } };
assert.ok(!M.validate(diff).some((m) => /same as probe/.test(m.msg)));

console.log('test_r44.mjs: all passed');
