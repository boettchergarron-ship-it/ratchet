// Wave 4: the shipped demo part is finished and current; examples read as examples; out-of-date wording once; plain rows; one bar; whole sentences. Run: node test_w4.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportSource, verdict, wasWord } from '../static/report-text.js';
import { makeWarning } from '../static/make.js';
import { revStale } from '../static/status.js';

const rd = (f) => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8');
const fx = (f) => readFileSync(new URL('../fixtures/demo-part/' + f, import.meta.url), 'utf8');
const app = rd('app.js'), part = rd('part.js'), fea = rd('fea.js'), mech = rd('mechanical.css');

// 1. the demo part's stored state is finished: its status is past the Analysis step, so no screen calls its result an earlier revision (status.js revStale)
const st = JSON.parse(fx('status.json')), res = JSON.parse(fx('results.json'));
assert.deepEqual([st.gate, st.state, st.waiting_on], ['done', 'done', []]);
for (const geomNewer of [undefined, null, false]) assert.equal(revStale(st, res, geomNewer), false, `demo result is current (geomNewer ${geomNewer})`);
// the same part sitting at an open CAD review IS stale: the test fixtures that need that state build it from a copy (test_server.py reopen_cad_review)
assert.equal(revStale({ gate: 'cad_review', state: 'waiting' }, res, null), true);

// 2. an example row reads as an example in every state, never a call to act
// exampleWords reads the stage column's own state (stageState, app.js), so both come from the source with the row helpers they use
const stub = "const isRerun = (p) => !!p.needs_rerun && p.state !== 'running'; const isBelow = () => false; const isSolveErr = () => false; const isMine = (p) => !p.sample; const matchF = { complete: () => false };";
const ex = new Function(`${stub} ${app.match(/const stageState = [\s\S]*?\n\};/)[0]} ${app.match(/const exampleWords = [^\n]*/)[0]}; return exampleWords;`)();
assert.equal(ex({ state: 'done', gate: 'done' }), 'Example · finished');
for (const p of [{ state: 'new', gate: 'brief' }, { state: 'waiting', gate: 'cad_review' }, { state: 'running', gate: 'setup' }, { state: 'failed', gate: 'solve' }]) {
  assert.equal(ex(p), 'Example · brief only');
  assert.ok(!/Paused|AI not connected|Waiting|Running/.test(ex(p)));
}
assert.match(app, /return !isMine\(p\) \? exampleWords\(p\)/);   // rowWords asks for it before any other state

// 3. out-of-date wording: the banner says whose results these are, once; the body only says "was PASS", and says it once per sentence of the verdict
const b = { results: res, setup: JSON.parse(fx('setup.json')), report: fx('report.md'), dfm: null };
const old = reportSource(b, false, 'earlier revision');
assert.ok(!/earlier revision/.test(old), 'the body does not repeat the banner');
assert.ok(!/Overall/.test(old), 'no third verdict sentence under the banner and the summary');
assert.ok(/Required 1\.5: was PASS\./.test(old));
const analysis = old.split(/\n\n/).find((x) => /Coarse mesh/.test(x));
assert.ok(analysis && (analysis.match(/was PASS/g) || []).length === 0, analysis);   // the Analysis paragraph holds no verdict at all
assert.ok(!/ \.\s*$|nodes\s\./m.test(analysis), 'no stray full stop left where the Overall sentence was');
assert.equal(wasWord('PASS'), 'was PASS');
assert.equal(verdict(res, false, 'earlier revision').overall, '');
const cur = reportSource(b, false, '');
assert.ok(/Overall: \*\*PASS\*\*/.test(cur) || /Overall: PASS/.test(cur), 'a current result keeps its Overall line');
// Get it made does not repeat the header's "previous revision": it says what to do
assert.ok(!/previous|earlier/i.test(makeWarning(res, { stale: true })));
assert.match(makeWarning(res, { stale: true }), /Full check/);

// 4. the rows that open a tab (Loop steps, Questions, Notes) are plain when selected; only Questions with an open question is filled
assert.match(mech, /\.otree \.tn\[data-tab\]\[aria-current\] > span:first-of-type \{ background: var\(--hover\);/);
assert.match(mech, /\.tn\[data-tab\]\[aria-current\]:has\(\.tabcount:not\(\[hidden\]\)\) > span:first-of-type \{ background: var\(--accent-solid\)/);

// 5. one bar above the ribbon: the AI strip hides the first-visit bar
assert.match(part, /const syncBars = \(\) => \{ \$\('intro'\)\.hidden = !!LS\.get\('intro'\) \|\| !\$\('workbar'\)\.hidden; \};/);
assert.match(part, /\$\('wbmsg'\)\.textContent = text;\s*\n\s*syncBars\(\);/);
assert.ok(!/\$\('intro'\)\.hidden = (true|false)/.test(part.replace(/const syncBars[^\n]*/, '')), 'only syncBars shows or hides the first-visit bar');

// 6. Details text wraps and is never cut mid-sentence
const shortLine = new Function(`${fea.match(/const shortLine = [^\n]*/)[0]}; return shortLine;`)();
const long = 'The finer second solve uses pieces this many times smaller than the Element size. More text.';
assert.equal(shortLine(long), 'The finer second solve uses pieces this many times smaller than the Element size');
assert.ok(!/…/.test(shortLine('x '.repeat(80) + '.')));
assert.ok(!/lc\.slice\(0, 59\)/.test(fea));
console.log('w4 ok');
