// R19l: a run just pressed is "Starting" until the engine answers (queued or running): one phase function, every place uses it. Run: node test_r19l.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';
import { runStatus, runPhase, queueStateOf } from '../static/runstatus.js';

const now = Date.parse('2026-12-16T12:00:00');
const at = new Date(now - 1000).toISOString();
for (const mode of ['full', 'coarse', 'mesh']) {
  const sv = { state: 'running', mode, at, starting: true };
  assert.equal(runPhase(sv), 'starting'); assert.equal(M.queueStateOf(null, sv), 'starting'); assert.equal(queueStateOf(null, sv), 'starting');
  const r = runStatus({ solve: sv, now });
  assert.equal(r.state, 'starting', mode); assert.equal(r.active, true); assert.equal(r.word, 'Starting');
  assert.match(r.short, /^Starting · 1 s$/); assert.doesNotMatch(r.short + r.long, /\brunning\b|\bsolving\b|\bmeshing\b/i);
}
// once the engine has answered the flag is gone: queued stays queued, a started run is running
assert.equal(runPhase({ state: 'running', queued: true }), 'queued');
assert.equal(runPhase({ state: 'running', step: 'start' }), 'running');
assert.equal(runPhase({ state: 'done' }), null);
// the tree rows (Solution, Mesh) follow the same phase: never "running" while starting
const s = M.defaultSetup({ bbox: [[0, 0, 0], [100, 20, 10]] });
const find = (nodes, id) => { for (const n of nodes) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };
const tree = M.buildTree(s, { facesCount: 6, props: { volume_mm3: 2e4 }, savedSetup: s, solve: { state: 'running', mode: 'mesh', at, starting: true } });
assert.equal(find(tree, 'mesh').state, 'starting'); assert.match(find(tree, 'mesh').msg, /^Starting/);
console.log('test_r19l ok');
// a bolt added from a hole names its ends by geometry (plane + cylinder on the hole's axis): the fit check still finds the hole (found in the browser)
const geo = (d) => { const sd = { analysis: 'static', material: { preset: 'steel' }, regions: {}, connections: [] }; const r = M.addFastener(sd, { kind: 'bolt', size: 'M6', d_mm: d, axis: 'x', center: [0, 0.01, -0.02], ends: [{ at: 25 }, { at: -25 }] }); return r.setup; };
const hh = [{ id: 6, d_mm: 6, d_txt: '6 mm', axis: 'x', center: [0, 0, 0] }, { id: 9, d_mm: 6, d_txt: '6 mm', axis: 'x', center: [0, 20, 0] }];
let gw = M.validate(geo(12), { holes: hh }).filter((x) => /does not fit the picked hole/.test(x.msg));
assert.equal(gw.length, 1); assert.match(gw[0].msg, /Face 6\b/);
assert.equal(M.validate(geo(5.6), { holes: hh }).filter((x) => /hole/.test(x.msg) && x.level === 'warn' && /does not fit/.test(x.msg)).length, 0);
console.log('test_r19l geometry ok');
