// R20e: sentences are joined by one helper, advice is a list, setup tokens read as words. Run: node test_r20e_words.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';
import * as S from '../static/status.js';
import { verdict } from '../static/report-text.js';

// joinSentences: trims, ends each part with a mark, one space between
assert.equal(S.joinSentences(['Press Full check', ' An AI is optional. ', '', null, 'Done?']), 'Press Full check. An AI is optional. Done?');
// plainToken: a shouting setup identifier reads as a word; mixed case and short tokens are left alone
assert.equal(S.plainToken('BOSSES'), 'Bosses');
assert.equal(S.plainToken('PIVOT_ZONE'), 'Pivot zone');
assert.equal(S.plainToken('Face 7'), 'Face 7');
assert.equal(S.plainToken('X'), 'X');
// advice: a list of single sentences; the joined text has no run-together sentence
const r = { analysis: 'static', converged: false, pass: false, change_pct: { verdict: 12 }, mesh_passes: { stop: 'singular' },
  sf: { value: 1.2, required: 1.5, pass: false, at: { xyz: [1, 2, 3], support: 'FIXED' } }, mesh_checked: true };
const list = M.failAdviceList(r, null, null);
assert.ok(list.length >= 3, 'remedies are separate items');
for (const t of list) { assert.match(t, /[.!?]$/); assert.equal(t.split(/(?<=[.!?]) (?=[A-Z])/).length, 1, `one sentence per item: ${t}`); }
assert.doesNotMatch(M.failAdvice(r, null, null), /[a-z)][.!?][A-Z]/);
assert.deepEqual(M.failAdviceList(null, null), []);
// the safety factor sentence says load case, like the rest of the console
const v = verdict({ ...r, sf: { ...r.sf, pass: true, value: 3, stress_MPa: 80, yield_MPa: 276, at: { xyz: [1, 2, 3], step: 'static' } } }, null, {});
assert.match(v.sf, /load case static/);
assert.doesNotMatch(v.sf, /load step/);
console.log('ok');
