// R18a: a running solve shows it is alive. One clock (runstatus.js startClock + since) redraws every elapsed time each second with no poll answer;
// the run's own facts (this pass, each finished pass, last solver output) come from the server's progress and are never a forecast.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as RS from '../static/runstatus.js';

const T0 = Date.parse('2026-12-16T10:00:00Z'), s0 = T0 / 1000;
const solve = { state: 'running', at: '2026-12-16T10:00:00Z', step: 'fea' };
const progress = { label: 'Solving the stresses at 186,437 mesh points (pass 2 of 3, element size 1.6 mm; each pass re-meshes finer to check the result has settled)', phase: 'solve', pct: 40, started: s0, updated: s0 + 700,
  pass: { n: 2, of: 3, mesh_mm: 1.6, at: s0 + 400 }, passes: [{ n: 1, of: 3, mesh_mm: 2.4, nodes: 61234, took_s: 400 }], output_at: s0 + 790 };

// fake timers: the page gets NO new poll answer; only the clock ticks. The shown text must advance with the wall time.
let now = T0 + 800000, ticks = [], listeners = {};
const env = { setInterval: (f, ms) => { assert.equal(ms, 1000); ticks.push(f); return 7; }, clearInterval: () => {}, addEventListener: (e, f) => { listeners[e] = f; }, document: { addEventListener: (e, f) => { listeners[e] = f; } } };
let shown = '';
const stop = RS.startClock(() => { shown = RS.runStatus({ solve, status: { queue_state: 'started' }, progress, now }).short; }, env);
assert.equal(ticks.length, 1);
ticks[0](); const a = shown;
now += 21000; ticks[0](); const b = shown;
now += 28000; ticks[0](); const c = shown;
assert.notEqual(a, b); assert.notEqual(b, c);
assert.match(a, /^Solving the stresses at 186,437 mesh points · pass 2 of 3 for 6 min 40 s · 13 min 20 s · solver output 10 s ago$/);
assert.match(b, /· 13 min 41 s ·/); assert.match(c, / · 14 min 9 s ·/, '49 s of wall time is 49 s on screen');
assert.match(c, /pass 2 of 3 for 7 min 29 s/);
now += 5000; listeners.visibilitychange(); assert.match(shown, / · 14 min 14 s ·/, 'a tab that comes back is caught up at once');
stop();

// the elapsed time of the status line, the pass and the STEP build are all RS.since from a start time
assert.equal(RS.since(T0, T0 + 61000), '1 min 1 s');
assert.equal(RS.buildText({ at: '2026-12-16T10:00:00Z' }, T0 + 75000), 'Building the 3D model from your STEP file · 1 min 15 s');
assert.equal(RS.buildText({ at: '2026-12-16T10:00:00Z' }, T0 + 76000), 'Building the 3D model from your STEP file · 1 min 16 s');

// finished-pass facts, now-pass, and a plain silence message
now = T0 + 800000;
const r = RS.runStatus({ solve, status: {}, progress, now });
assert.match(r.long, /Now on pass 2 of 3 \(element size 1\.6 mm\), running 6 min 40 s\./);
assert.match(r.long, /Finished: pass 1 took 6 min 40 s at 2\.4 mm \(61,234 mesh points\)\./);
assert.match(r.long, /Last solver output 10 s ago\./);
assert.deepEqual(r.passes.map((x) => x.took_s), [400]);
const quiet = RS.runStatus({ solve, status: {}, progress: { ...progress, output_at: s0 + 500 }, now });
assert.match(quiet.long, /The solver has written no output for 5 min 0 s: a large pass can be quiet for a long time, but if this is not expected, Stop it\./);
assert.match(quiet.short, /no solver output for 5 min 0 s$/);
// no ETA and no percent invented (settled): no estimate means the usual notice, and the words carry no "remaining"
assert.match(r.long, /No time estimate/); assert.doesNotMatch(r.long + r.short, /remaining|left|ETA/i);
// without the facts nothing is claimed
const bare = RS.runStatus({ solve, status: {}, progress: { label: 'Meshing', phase: 'mesh', pct: 10, started: s0, updated: s0 }, now: T0 + 5000 });
assert.equal(bare.short, 'Meshing · 5 s'); assert.doesNotMatch(bare.long, /Finished:|solver output/);

// the page code uses the one clock, not its own setInterval for run times
const rd = (f) => readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8');
assert.match(rd('fea.js'), /RS\.startClock\(/); assert.match(rd('part.js'), /startClock\(paintRun\)/);
assert.doesNotMatch(rd('part.js'), /setInterval\(paintRun/);
console.log('test_r18a: all passed');
