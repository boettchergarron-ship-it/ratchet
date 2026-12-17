// S1: one run status (runstatus.js) feeds every place that shows a queued or running solve: one clock, one short label, one long text
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// the source with the AI helper's name constants (static/names.js) written out, so pins read the words
const readSrc = (u, e) => readFileSync(u, e).replace(/\$\{AI_NAME_CAP\}|' \+ AI_NAME_CAP \+ '/g, 'Your AI').replace(/\$\{AI_NAME\}|' \+ AI_NAME \+ '/g, 'your AI');
import * as RS from '../static/runstatus.js';
import * as M from '../static/fea-model.js';

const T0 = Date.parse('2026-12-16T10:00:00Z');
const at = '2026-12-16T10:00:00Z';
const queuedIn = (q) => ({ solve: { state: 'running', queued: true, at, queue: q }, status: { queue_state: 'queued' } });

// one clock: the same input and instant give the same words everywhere, the clock counts the whole wait and never resets at the start
const q1 = RS.runStatus({ ...queuedIn({ part: 'bracket', head_min: 3, limit_min: 60 }), now: T0 + 65000 });
assert.equal(q1.state, 'queued'); assert.equal(q1.short, 'Queued, waiting for part bracket · 1 min 5 s'); assert.equal(q1.elapsedS, 65);
const r1 = RS.runStatus({ solve: { state: 'running', at, step: 'mesh' }, status: { queue_state: 'started' }, progress: { phase: 'mesh', label: 'Meshing', pct: 20, started: T0 / 1000 + 80, updated: T0 / 1000 + 85 }, now: T0 + 90000 });
assert.equal(r1.state, 'running'); assert.equal(r1.elapsedS, 90, 'the run keeps counting from the submit time: no reset to 0 min');
assert.equal(r1.short, 'Meshing · 1 min 30 s');
assert.ok(r1.elapsedS > q1.elapsedS);

// the queued run names the blocker and since when; a part, another program, or an unknown run
const named = RS.runStatus({ ...queuedIn({ part: 'bracket', head_min: 3, limit_min: 60 }), now: T0 + 5000 });
assert.match(named.long, /^Waiting for part bracket, running since \d\d:\d\d\. Your run starts when it ends\. Stop cancels only your wait/);
assert.match(RS.runStatus({ ...queuedIn({ outside: true, head_min: 2, limit_min: 60 }), now: T0 }).long, /^Waiting for another program on this PC, running since/);
assert.match(RS.runStatus({ ...queuedIn({ limit_min: 60 }), now: T0 }).long, /^Waiting for another run on this PC\./);
assert.equal(RS.runStatus({ ...queuedIn({ since: T0 / 1000 - 600, head_min: 10 }), now: T0 }).queue.since, T0 - 600000);
assert.equal(RS.stopLabel(named), 'Cancel my wait'); assert.match(RS.stopTitle(named), /holding the engine keeps going/); assert.equal(RS.stopLabel(r1), 'Stop');

// the long explanation is only in `long`: the short label has none of it; no estimate only with an earlier run (settled)
assert.doesNotMatch(named.short, /Waiting for|Stop cancels/);
assert.match(r1.long, /No time estimate/); assert.doesNotMatch(r1.short, /No time estimate/);
const est = RS.runStatus({ solve: { state: 'running', at, step: 'fea', estimate_s: 120 }, status: {}, now: T0 + 30000 });
assert.match(est.long, /of about 2 min 0 s/); assert.doesNotMatch(est.long, /No time estimate/);
assert.doesNotMatch(named.long, /No time estimate/);

// the first stage shows at once (not "Starting the run"), a quiet solver is said, a stopped wait or no run is no status
assert.match(RS.runStatus({ solve: { state: 'running', at, step: 'cad' }, progress: { label: 'Starting the run', phase: 'mesh', pct: 0, started: T0 / 1000, updated: T0 / 1000 }, now: T0 + 3000 }).short, /^Building the geometry · 3 s$/);
assert.match(RS.runStatus({ solve: { state: 'running', at, step: 'fea' }, progress: { label: 'Solving', phase: 'fea', pct: 40, started: T0 / 1000, updated: T0 / 1000 }, now: T0 + 200000 }).long, /No progress reported for 3 min 20 s/);
assert.equal(RS.runStatus({ solve: { state: 'done' }, now: T0 }).active, false);
assert.equal(RS.runStatus({ solve: { state: 'running', at }, status: { queue_state: 'stopped-in-queue' }, now: T0 }).active, false);

// the places render from it: no second copy of the queue or progress wording is left in the page code
const rd = (f) => readSrc(new URL(`../static/${f}`, import.meta.url), 'utf8');
const fea = rd('fea.js'), part = rd('part.js');
assert.match(fea, /import \* as RS from '.\/runstatus.js'/); assert.match(part, /from '.\/runstatus.js'/);
assert.doesNotMatch(fea, /Queued behind \$\{/); assert.doesNotMatch(part, /queuedText\(el/);
assert.match(fea, /t = rstat\(\)\.short/, 'the status line shows the short label');
assert.match(fea, /esc\(r\.long\)/, 'the Details alert shows the long text, once');
assert.match(part, /whole = afterWord\(/, 'the header shows the short label through afterWord (UX-014: one clock text, the state word is not said twice)');
// the new rule: the badge says the state word, the label after it never repeats it
assert.equal(RS.afterWord('Starting', 'Starting · 1 s'), 'for 1 s'); assert.equal(RS.afterWord('Queued', 'Queued, waiting for part a · 1 min 5 s'), 'waiting for part a · 1 min 5 s');
assert.equal(RS.afterWord('', 'Meshing · 1 min 30 s'), 'Meshing · 1 min 30 s', 'a running label (no badge word) is kept whole');
assert.equal(RS.afterWord('Failed', 'Meshing · 3 s'), 'Meshing · 3 s', 'a label that does not start with the word is kept whole');
// no pick hint while a run is queued or running; the solve buttons are off with a reason
assert.match(part, /\['starting', 'queued', 'running'\]\.includes\(document\.body\.dataset\.run\)/);
assert.match(fea, /set\('fea-solve-btn', !!no \|\| busy\(\)/); assert.match(fea, /set\('fea-coarse-btn', !!no \|\| busy\(\)/);

// the State row and the Mode row use user words, and "setup changed" needs an earlier run
const rows = (d) => d.groups.flatMap((g) => g.rows);
const s = { analysis: 'static', material: { name: 'A36', E_MPa: 200000, nu: 0.26, yield_MPa: 250, density_t_mm3: 7.85e-9 }, mesh: { size_mm: 2 }, bcs: [{ type: 'fixed', region: 'A' }], loads: [{ type: 'force', region: 'B', vector_N: [0, 0, -100] }], regions: { A: { faces: [1] }, B: { faces: [2] } }, probes: { vm_max: { field: 'S', comp: 'mises', stat: 'max' } }, criteria: { sf_required: 1.5, stress_probe: 'vm_max' }, convergence: { probes: ['vm_max'], tol_pct: 5 } };
const d = M.details(s, 'solinfo', { solve: { state: 'running', mode: 'full', at: '2026-12-16T10:00:00-06:00' }, savedSetup: s });
const val = (l) => rows(d).find((r) => r.label === l)?.value;
assert.match(val('State'), /^Running since \d\d:\d\d$/); assert.equal(val('Mode'), 'Full check');
assert.match(fea, /\(results\(\) \|\| \['done', 'failed', 'stopped'\]\.includes\(bundle\?\.solve\?\.state\)\) && \(solveDirty\(\)/);
// saved and unsaved are never both claimed in one message
assert.match(fea, /\/\^\(Unsaved\|Not saved\)\/\.test\(t\) \? 'The CAD review question is still open in your AI chat\.'/);
// UX-1033: a label that does not fit is shortened at a word end (side facts first, the duration stays), never inside a word
const w = (n) => (t) => t.length <= n;
assert.equal(RS.fitLabel('Meshing · 5 s', w(40)), 'Meshing · 5 s');
assert.equal(RS.fitLabel('Fine mesh pass 2 of 3 · pass 2 of 3 for 7 s · 12 s · solver output 3 s ago', w(40)), 'Fine mesh pass 2 of 3 · 12 s');
assert.equal(RS.fitLabel('waiting for part front-suspension-upright · 2 min 3 s', w(24)), 'waiting for… · 2 min 3 s');   // 24 characters: the longest cut at a word end that fits
for (const n of [12, 18, 30]) { const o = RS.fitLabel('waiting for part front-suspension-upright · 2 min 3 s', w(n)); assert.ok(/^waiting(?: for(?: part)?)?…? · 2 min 3 s$|^waiting for part front-suspension-upright/.test(o), o); }
console.log('test_s1_runstatus: all passed');
