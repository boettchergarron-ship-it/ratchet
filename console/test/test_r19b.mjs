// R19b: where a part stands, the same on every surface. Run: node test_r19b.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeWarning, makeCardHTML, NO_RESULT } from '../static/make.js';
import { verdictOf } from '../static/fea-model.js';

const rd = (f) => readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8');

// UX-981: Get it made while a check is queued or running does not say there is no result, and offers no second run
const q = makeWarning(null, { run: 'queued' });
assert.match(q, /queued/); assert.notEqual(q, NO_RESULT);
assert.match(makeWarning(null, { run: 'solving' }), /running/);
assert.match(makeWarning({ pass: false }, { run: 'queued' }), /queued/);   // an old failed result does not hide the run
assert.equal(makeWarning(null), NO_RESULT);
assert.equal(makeWarning({ pass: false }), 'The last check failed.');
assert.doesNotMatch(makeCardHTML('p', { process: 'fdm', files: [] }, '', q), /data-run-check/);
assert.match(makeCardHTML('p', { process: 'fdm', files: [] }, '', NO_RESULT), /data-run-check/);

// UX-1005: the header's failed word comes from the one verdict, so a fatigue-only failure is a failure too
assert.equal(verdictOf({ pass: true, fatigue: { pass: false, n_min: 0.8, required: 1 }, sf: { value: 3, required: 2, pass: true } }).state, 'fail');
const part = rd('part.js');
assert.match(part, /const verdictFail = [^;]*verdictOf\(b\.results, \{ dfm: b\.dfm \}\)\.state === 'fail'/);
assert.match(part, /run: \['queued', 'solving'\]\.includes\(stShort\)/);

// UX-992: while a run is queued or running, the Loop steps text does not tell the user to press Full check
assert.match(part, /renderGates\(\{ \.\.\.st, gate: stg[^)]*\}, b, \['queued', 'solving'\]\.includes\(stShort\)/);
assert.match(part, /\? run \? '' : b\.results && !b\.sample_geometry/);

// UX-1005 (list), UX-983, UX-979: the home list
const app = rd('app.js');
assert.match(app, /const isBelow = [^\n]*fat_pass === false[^\n]*layer_pass === false[^\n]*buckle_pass === false/);
assert.match(app, /const done = p\.gate === 'done' && !isBelow\(p\) && !isRerun\(p\) && !isSolveErr\(p\)/);   // Done gate + failed check is not "Done"
assert.match(app, /bad \? rowWords\(p\)/);
// the example rule: pull the function out of the source and run it
const m = app.match(/const actorWords = [^\n]*/)[0];
const actorWords = new Function('isMine', `${m}; return actorWords;`)((p) => !p.sample);
assert.equal(actorWords({ sample: true }, 'You approved “Pick”'), 'Approved “Pick”');
assert.equal(actorWords({ sample: true }, 'You answered “Q”: B'), 'Answered “Q”: B');
assert.equal(actorWords({ sample: true }, 'Solve finished: SF 2.10'), 'Solve finished: SF 2.10');
assert.equal(actorWords({}, 'You approved “Pick”'), 'You approved “Pick”');
assert.match(app, /\.map\(\(l\) => \(\{ \.\.\.l, msg: actorWords\(l\.p, l\.msg\) \}\)\)/);
// a queued row has a pill style of its own, not the plain tag look
assert.match(rd('style.css'), /\.badge\.b-queued::before/);
console.log('test_r19b: all passed');
