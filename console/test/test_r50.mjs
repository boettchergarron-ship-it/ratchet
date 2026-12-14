// Round-50 e2e findings, console side. Run: node test_r50.mjs
import assert from 'node:assert/strict';
import { runGroups, RUN_END } from '../static/status.js';
import * as M from '../static/fea-model.js';

// F4: a stopped job closes its run, queued or not, so the header never reads "(queued)" after the stop
const sub = { t: '2026-12-12T10:00:00', step: 'mcp', msg: 'solve started from MCP submit_job' };
const wait = { t: '2026-12-12T10:00:01', step: 'queue', msg: "waiting for another part's run to finish" };
const stopJob = { t: '2026-12-12T10:05:00', step: 'console', msg: 'job stopped by user (Stop job); 1 run(s) refunded' };
const stopMcp = { t: '2026-12-12T10:05:00', step: 'mcp', msg: 'the job stopped without a result (the server restarted during the run); its run is refunded. Submit again.' };
const stopSolve = { t: '2026-12-12T10:05:00', step: 'console', msg: 'solve stopped by user; 1 run(s) refunded' };
for (const stop of [stopJob, stopMcp, stopSolve]) {
  const g = runGroups([sub, wait, stop]);
  assert.equal(g.open, false, `"${stop.msg}" closes the run`);
  assert.equal(g.runQueued[1], true, 'the run was queued before the stop');
  assert.equal(RUN_END.test(stop.msg), true, `RUN_END matches "${stop.msg}"`);
}
assert.equal(RUN_END.test('solve started from the console (solve)'), false, 'a start line does not end a run');

// F11/F16: the reduce word never repeats the component's word
assert.equal(M.probeLabel('probe_1', { field: 'S', comp: 's1', reduce: 'max' }), 'Probe 1 · Peak max principal stress');
assert.equal(M.probeLabel('probe_2', { field: 'S', comp: 's3', reduce: 'min' }), 'Probe 2 · Peak min principal stress');
assert.equal(M.probeLabel('probe_3', { field: 'S', comp: 'mises', reduce: 'max' }), 'Probe 3 · Max von Mises', 'a component with another first word keeps its reduce word');
assert.equal(M.probeLabel('probe_4', { field: 'U', comp: 'umag', reduce: 'mean', region: 'SHAFT_ALL' }), 'Probe 4 · Average displacement · SHAFT_ALL');
assert.equal(M.probePhrase({ region: 'ALL', comp: 's1', reduce: 'max' }), 'peak max principal stress');
assert.equal(M.probePhrase({ region: 'ALL', comp: 's3', reduce: 'min' }), 'peak min principal stress');
assert.equal(M.probePhrase({ region: 'SHAFT_ALL', comp: 'mises', reduce: 'max' }), 'max von Mises in SHAFT_ALL');
assert.equal(M.probePhrase({ region: 'ALL', comp: 'nope', reduce: 'max' }), null, 'no known component: no phrase');
for (const comp of Object.keys({ mises: 1, umag: 1, s1: 1, s3: 1, sxx: 1, uz: 1 })) {
  for (const reduce of ['max', 'min', 'mean', 'maxabs', 'value']) {
    const label = M.probeLabel('probe_9', { field: 'S', comp, reduce });
    assert.doesNotMatch(label, /\b(\w+) \1\b/i, `no repeated word in "${label}"`);
    const phrase = M.probePhrase({ region: 'ALL', comp, reduce });
    assert.doesNotMatch(phrase, /\b(\w+) \1\b/i, `no repeated word in "${phrase}"`);
  }
}

// F5: both Reopen buttons come through one selector
assert.equal(typeof M.REOPEN_SEL, 'string');
const sel = M.REOPEN_SEL.split(',').map((s) => s.trim());
assert.deepEqual(sel.sort(), ['[data-reopen-now]', '[data-reopen-row]'].sort(), 'the row and the open-card Reopen both match');
