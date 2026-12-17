// Round-26 e2e findings, console side. Run: node test_r26.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

const rd = (f) => readFileSync(new URL(f, new URL('../static/', import.meta.url)), 'utf8');
const part = rd('./part.js'), fea = rd('./fea.js'), rep = rd('./report.js');
const find = (ns, id) => { for (const n of ns) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };
const s = { analysis: 'static', material: { name: 'A36', E_MPa: 200000, nu: 0.26, yield_MPa: 250, density_t_mm3: 7.85e-9 }, mesh: { size_mm: 2 },
  bcs: [{ type: 'fixed', region: 'A' }], loads: [{ type: 'force', region: 'B', vector_N: [0, 0, -100] }], regions: { A: { faces: [1] }, B: { faces: [2] } },
  probes: { vm_max: { field: 'S', comp: 'mises', stat: 'max' } }, criteria: { sf_required: 1.5, stress_probe: 'vm_max' }, convergence: { probes: ['vm_max'], tol_pct: 5 } };

// F1: a rerun answer at Report sends the part back to Analysis (one rule: part page, report page, server)
assert.equal(M.redoGate('report', 'exclude HUB_HOLES and rerun'), 'analysis');
assert.equal(M.redoGate('report', 'change'), 'analysis');
assert.equal(M.redoGate('cad_review', 'change'), 'cad');
assert.equal(M.redoGate('report', 'accept as is, no rerun'), null);
assert.equal(M.redoGate('report', 'accept'), null);
assert.equal(M.redoGate('report', 'run topology optimisation'), null);
assert.equal(M.redoGate('setup', 'rerun later'), null);
assert.match(part, /changeGate = answeredNow && lastAns \? redoGate\(st\.gate/);
assert.match(rep, /changeGate = answeredNow && lastAns \? redoGate\(st\.gate/);

// F5: while a solve runs, no row under Solution reads Complete
for (const solve of [{ state: 'running', by: 'agent' }, { state: 'running', by: 'agent', queued: true }]) {
  const t = M.buildTree(s, { solve, savedSetup: s, facesCount: 3 });
  const sol = find(Array.isArray(t) ? t : [t], 'solution');
  assert.ok(sol, 'solution node');
  for (const c of sol.children) assert.notEqual(c.state, 'ok', `${c.id} reads Complete while ${solve.queued ? 'queued' : 'running'}`);
}

// F4: a frame's Solve note is information in its Details, not a "Needs attention" warning
assert.match(fea, /sel === 'analysis' && r !== FRAME_SOLVE\)/);
assert.match(fea, /frame\(\) && !agent\(\) \? `<p class="fea-plain">\$\{esc\(FRAME_SOLVE\)\}<\/p>`/);

// F3: the frame header shows the largest displacement
assert.match(part, /Largest displacement · frame/);
// Q7: a 3D click only selects a face (no window.fea.picked hook exists); the Apply button confirms it, and the hint says so
assert.doesNotMatch(fea, /picked: \(\) => \{\}/);
assert.match(fea, /A face clicked in the 3D view is confirmed with the Apply bar/);
// Q2: a Full check says it refines the mesh by itself, in its tooltip and its confirm text; the running line shows the engine's label whole
assert.match(fea, /the Full check refines the mesh by itself \(up to 2 more passes\)/);
// S1: the running line shows the engine's label whole, from the one run status
assert.match(fea, /function progress\(\) \{ return rstat\(\)\.long; \}/);
assert.match(fea, /<span>\$\{esc\(r\.long\)\}<\/span>/);
// Q1: the status chip number of an unproven result is greyed like the header tile
assert.match(fea, /estimate, not proven\\\)\/, \(m\) => `<span class="muted">/);
console.log('test_r26: all passed');
