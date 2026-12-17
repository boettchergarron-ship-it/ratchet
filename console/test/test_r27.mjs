// Round-27 e2e findings, console side. Run: node test_r27.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';
import { changeStatus, CHANGE_WORD } from '../static/status.js';

const rd = (f) => readFileSync(new URL(f, new URL('../static/', import.meta.url)), 'utf8');
const part = rd('./part.js'), fea = rd('./fea.js'), html = rd('./part.html');
const find = (ns, id) => { for (const n of ns) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };
const s = { analysis: 'static', material: { name: 'A36', E_MPa: 200000, nu: 0.26, yield_MPa: 250, density_t_mm3: 7.85e-9 }, mesh: { size_mm: 2 },
  bcs: [{ type: 'fixed', region: 'A' }], loads: [{ type: 'force', region: 'B', vector_N: [0, 0, -100] }], regions: { A: { faces: [1] }, B: { faces: [2] } },
  probes: { vm_max: { field: 'S', comp: 'mises', stat: 'max' } }, criteria: { sf_required: 1.5, stress_probe: 'vm_max' }, convergence: { probes: ['vm_max'], tol_pct: 5 } };
const results = { analysis: 'static', converged: false, pass: false, sf: { value: 3.2, required: 1.5, pass: true },
  levels: { fine: { probes: { vm_max: 80 }, equilibrium: { static: { reaction_force: [0, 0, 100], reaction_moment: [1, 2, 3], applied_force: [0, 0, -100] } } } } };

// F4: a rerun queued or running after an unconverged result: Convergence follows the solve, not the old verdict
for (const solve of [{ state: 'running', by: 'agent' }, { state: 'running', by: 'agent', queued: true }]) {
  const t = M.buildTree(s, { solve, savedSetup: s, facesCount: 3, results });
  const cv = find(Array.isArray(t) ? t : [t], 'convergence');
  assert.equal(cv.state, solve.queued ? 'queued' : 'running', `Convergence while ${solve.queued ? 'queued' : 'running'}: ${cv.state} ${cv.msg || ''}`);
}
{ // with no run in progress the unconverged result still shows as an error
  const t = M.buildTree(s, { solve: { state: 'done' }, savedSetup: s, facesCount: 3, results });
  assert.equal(find(Array.isArray(t) ? t : [t], 'convergence').state, 'error');
}

// F10: a support's Details shows the reaction of the last solve
const d = M.details(s, 'bc/0', { results, facesCount: 3 });
const rows = (d.groups || []).flatMap((g) => g.rows);
assert.ok(rows.some((r) => r.key === 'out.rf' && /Reaction force/.test(r.label)), 'support reaction row');
// and the load row names its face like the support row
assert.match(fea, /const held = \/\^\(bc\|load\)/);

// F6: an answer that locks while the page is open says why
assert.match(part, /const lockReason = \(q, qs\) => lockReasonOf\(q, qs, lastSt\.gate\);/);   // r45 F4: the rule moved to fea-model.js
assert.equal(M.lockReasonOf({ id: 'q-001', answer: { at: 1 } }, [{ id: 'q-001', answer: { at: 1 } }], 'done'), 'your AI marked the part done');
assert.match(part, /Locked\$\{lockWhy\[q\.id\] \?/);
// F1 (P5): reopening left the console with the question answers, so the redo-gate rule is gone from part.js too
assert.doesNotMatch(part, /lastSt\.redo_from === q\.step && lastSt\.gate === REDO\[q\.step\]/);
// F3: the step after the queue reads starting
assert.match(readFileSync(new URL('../static/runstatus.js', import.meta.url), 'utf8'), /start: 'starting the solver'/);
// F7: after a stop your AI's line is its last report
assert.match(part, /\['stopped', 'failed'\]\.includes\(st\.state\)\) \? `Last report/);
// F8: an agent run's time, not the console solve's
assert.match(fea, /s\.agent_run \? \(s\.run_took_s > 0/);
// F9: the empty Results pane says what is left before Solve
assert.match(part, /<div class="if-model"><p>\$\{esc\(lastNext\)\}<\/p>/);
assert.match(fea, /ready: \(\) =>/);
// F12: the Results chip names mesh convergence, and a Fail lists its reasons
assert.match(html, /The verdict covers static stress, mesh convergence/);
assert.deepEqual(M.failReasons({ converged: false, sf: { pass: true } }), ['mesh not converged']);
// F2: the home row (app.js) and the part page (part.js) read one change-request status, from the same redo rule
const app = rd('./app.js');
assert.equal(changeStatus(M.redoGate('cad_review', 'change'), 'CAD'), 'Changes requested · CAD');
assert.equal(changeStatus(M.redoGate('report', 'rerun with finer mesh'), 'Analysis'), 'Changes requested · Analysis');
assert.equal(changeStatus(M.redoGate('report', 'accept'), 'Done'), '', 'an accept is no change request');
assert.equal(CHANGE_WORD, 'Changes requested');
assert.match(app, /isAns\(p\) && p\.change_gate \? changeStatus\(p\.change_gate, gateLabel\(p\.change_gate\)\)/);
assert.match(part, /const m = changeGate \? \['running', CHANGE_WORD\]/);
assert.match(part, /changeGate \? CHANGE_WORD : answeredNow/);
console.log('test_r27: all passed');
