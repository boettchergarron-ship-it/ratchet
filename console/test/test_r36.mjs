// Round-36 e2e findings, console side. Run: node test_r36.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';

const find = (nodes, id) => { for (const n of nodes) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };

// F1: a solved frame criterion that fails (buckling 1.45 < 2) carries the result-failed state, not the green Solved of a passing one
{
  const s = { analysis: 'frame', material: { name: 'steel', E_MPa: 205000, nu: 0.3, yield_MPa: 460 }, criteria: { sf_required: 2, buckle_required: 2 },
    frame: { nodes: { A: [0, 0, 0], B: [2000, 0, 0], C: [1000, 0, 1000] }, sections: { t: { type: 'tube', od: 30, t: 2 } }, members: [{ name: 'AC', a: 'A', b: 'C', section: 't' }, { name: 'CB', a: 'C', b: 'B', section: 't' }],
      supports: [{ node: 'A', dofs: [1, 2, 3, 4] }, { node: 'B', dofs: [2, 3] }], loads: [{ node: 'C', force: [0, 0, -2000] }] } };
  const results = { analysis: 'frame', pass: false, sf: { value: 38.9, required: 2, pass: true }, buckling: { required: 2, pass: false, global: { value: 1.452 }, member: { value: 6.25 } } };
  const t = M.buildTree(s, { results });
  assert.equal(find(t, 'criteria').state, 'solved', 'passing yield SF reads Solved');
  assert.equal(find(t, 'buckling').state, 'resfail', 'failing buckling reads result failed');
  const t2 = M.buildTree(s, { results: { ...results, buckling: { ...results.buckling, pass: true } } });
  assert.equal(find(t2, 'buckling').state, 'solved');
}
// F6: buckling-governed advice is brace/stiffen, never "a stronger material"
{
  const a = M.failAdvice({ analysis: 'frame', pass: false, sf: { value: 38.9, required: 2, pass: true }, buckling: { pass: false, global: { value: 1.452 }, member: { value: 6.25 } } });
  assert.match(a, /brace/);
  assert.match(a, /Young's modulus/);
  assert.doesNotMatch(a, /choose a stronger material/);
  assert.match(M.failAdvice({ analysis: 'static', pass: false, sf: { value: 1.1, required: 2, pass: false } }), /stronger material/, 'a yield failure keeps the strength advice');
}
// F2: a mating part's region never names a point on the Part; a Part region does
{
  const regs = { BORE: { cylinder: { center: [-70.8, 0, 0], axis: 'x', radius: 10 }, body: 'SHAFT' }, HUB: { cylinder: { center: [0, 0, 0], axis: 'x', radius: 20 } } };
  const n = M.nearestRegion(regs, [19.65, 15.79, 0.03]);
  assert.equal(n[0], 'HUB');
  assert.equal(M.nearestRegion({ BORE: regs.BORE }, [19.65, 9.9, 0]), null);
  assert.equal(M.nearestRegion({ ALLB: { box: { x: [0, 1] }, body: '*' } }, [0.5, 0, 0])[0], 'ALLB');
}
// F3: a node-limit refusal from the agent's run (server sets code/limit on it too) reads as a mesh-size choice
{
  const lim = M.nodeLimit({ state: 'failed', by: 'agent', rc: 5, code: 'node_limit', limit: { level: 'fine', nodes: 873886, cap: 500000, size_mm: 2.5 } });
  assert.match(lim.why, /over the node limit of 500,000/);
  assert.equal(lim.size, 2.5);
  assert.match(lim.next, new RegExp(`mesh\\.size_mm ${lim.size} mm\\)`));
}
// F4: a DFM fail fails the Analysis step (no optimisation) and Done; after an optimisation it belongs to Optimize
{
  const b = { results: { pass: true }, dfm: { pass: false } };
  assert.equal(M.stepFailed(b, 'analysis'), true);
  assert.equal(M.stepFailed(b, 'done'), true);
  const o = { results: { pass: true }, static_results: { pass: true }, topo: {}, dfm: { pass: false } };
  assert.equal(M.stepFailed(o, 'analysis'), false);
  assert.equal(M.stepFailed(o, 'optimize'), true);
  assert.equal(M.stepFailed({ results: { pass: true, fatigue: { pass: false } } }, 'analysis'), true, 'a fatigue fail fails Analysis too');
  assert.equal(M.stepFailed({ results: { pass: true }, dfm: { pass: true } }, 'done'), false);
}
// F12: a buckle setup takes criteria.buckle_required only
{
  const base = { analysis: 'buckle', buckle: 3, material: { E_MPa: 2000, nu: 0.4 } };
  const errs = (s) => M.validate(s).filter((i) => i.nodeId === 'criteria' && i.level !== 'warn' && i.level !== 'adv').map((i) => i.msg);
  assert.deepEqual(errs({ ...base, criteria: { buckle_required: 3 } }), []);
  assert.ok(errs({ ...base, criteria: { buckle_required: 0 } }).length);
  assert.ok(errs({ ...base, criteria: { sf_required: 2, stress_probe: 'vm_max' } }).some((m) => /only buckle_required/.test(m)));
}
console.log('test_r36.mjs: all assertions passed');
