// Round-49 e2e findings, console side. Run: node test_r49.mjs
import assert from 'node:assert/strict';
import { logText, runGroups } from '../static/status.js';
import { wholePeak, stressNote } from '../static/report-text.js';
import { probePhrase } from '../static/fea-model.js';

// F3: a run still waiting in the queue is marked queued (submitted, not started) until the queue's "our turn" line
const sub = { t: '2026-12-11T19:18:00', step: 'mcp', msg: 'solve started from MCP submit_job' };
const wait = { t: '2026-12-11T19:18:01', step: 'queue', msg: "waiting for another part's run to finish" };
const turn = { t: '2026-12-11T19:37:00', step: 'queue', msg: 'our turn, starting' };
let g = runGroups([sub, wait]);
assert.equal(g.runQueued[1], true, 'queued before its turn'); assert.equal(g.runBegan[1], undefined); assert.equal(g.open, true);
g = runGroups([sub, wait, turn]);
assert.equal(g.runBegan[1], turn.t, 'started at its turn');
assert.equal(runGroups([sub]).runQueued[1], undefined, 'no queue wait: not queued');

// F10: a note and its reply are quoted verbatim (probe names are not rewritten inside the quotes)
assert.equal(logText('Agent applied Note n-001: add a shaft probe | reply: Added probe shaft_vm (peak von Mises in SHAFT, step pos) and rerun'),
  'Your AI applied your note: “add a shaft probe” · its reply: “Added probe shaft_vm (peak von Mises in SHAFT, step pos) and rerun”');
assert.equal(logText('You added Note n-002: check vm_max at the bore'), 'You added a note: “check vm_max at the bore”');
// ... and a defined max probe reads as what it is, not "von Mises at shaft"
const probes = { shaft_vm: { region: 'SHAFT_ALL', field: 'S', comp: 'mises', reduce: 'max' } };
assert.equal(logText('[fine] shaft_vm=53.08', '', probes), 'Fine mesh: max von Mises in SHAFT_ALL 53.08 MPa');
assert.equal(probePhrase({ region: 'ALL', comp: 's1', reduce: 'max' }), 'peak max principal stress');
assert.equal(logText('[fine] push_root_vm=12.5'), 'Fine mesh: von Mises at push root 12.5 MPa', 'a key the setup does not define keeps the name guess');

// F9: equal peaks in two steps (a fully reversed load) name both steps, in the log and the report alike
assert.equal(logText('[fine] vm_max=55.823@pos,neg', 'peak von Mises (part only)'), 'Fine mesh: peak von Mises (part only) 55.82 MPa (steps pos and neg, equal)');
assert.deepEqual(wholePeak({ steps: { pos: { vm_max: 55.823 }, neg: { vm_max: 55.823 } } }, 'vm_max'), { v: 55.823, step: 'pos and neg' });
assert.deepEqual(wholePeak({ steps: { pos: { vm_max: 50 }, neg: { vm_max: 55.823 } } }, 'vm_max'), { v: 55.823, step: 'neg' });
const r9 = { sf: { stress_MPa: 43.57, probe: 'vm_max', exclude: ['SEAT'], at: { step: 'pos' } }, levels: { fine: { probes: { vm_max: 55.823 }, steps: { pos: { vm_max: 55.823 }, neg: { vm_max: 55.823 } } } } };
assert.match(stressNote(r9), /is 55\.82 MPa at steps pos and neg \(equal\)\./);
console.log('test_r49 OK');
