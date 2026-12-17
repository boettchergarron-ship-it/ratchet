// Slice S2: one verdict for every results surface. Run: node test_s2_verdict.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';
import * as S from '../static/status.js';
import { verdict, tidyVec } from '../static/report-text.js';

const rd = (f) => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8');
const part = rd('part.js'), report = rd('report.js'), html = rd('report.html'), fea = rd('fea.js'), model = rd('fea-model.js');

const np = { analysis: 'static', converged: false, pass: false, change_pct: { verdict: 12 }, mesh_passes: { stop: 'limit', stop_reason: 'extra passes used up' },
  sf: { value: 1.2, required: 1.5, pass: false, at: { xyz: [1, 2, 3], support: 'FIXED' } }, mesh_checked: true };
const ok = { analysis: 'static', converged: true, pass: true, sf: { value: 3, required: 1.5, pass: true } };
const bad = { analysis: 'static', converged: true, pass: false, sf: { value: 1.1, required: 1.5, pass: false } };

// one function decides the state: an unconverged mesh is not proven, never a fail, in every surface
assert.equal(M.verdictOf(np).state, 'notproven');
assert.equal(M.verdictOf(ok).state, 'pass');
assert.equal(M.verdictOf(bad).state, 'fail');
assert.equal(M.verdictOf(ok, { old: 'Pass' }).state, 'outofdate');
assert.equal(M.verdictOf(ok, { old: 'Pass' }).was, 'pass');
assert.equal(M.verdictOf(null).state, 'none');

// a not-proven result: one plain line saying it is not a yes or a no, the estimate once, no AI tool names
const v = M.verdictOf(np);
assert.match(v.plain, /not yet a yes or a no/);
assert.match(v.plain, /estimate/);
assert.match(v.headline, /^Not proven yet/);
assert.doesNotMatch(JSON.stringify(v), /inspect_part|mesh\.auto_passes|n_min/);
assert.equal(S.NOT_PROVEN_PLAIN.startsWith('This is not yet a yes or a no'), true);

// the report sentence never says PASS or FAIL for the same unproven result
const sentence = JSON.stringify(verdict(np, false, '', null));
assert.doesNotMatch(String(sentence), /\bFAIL\b/);
assert.match(String(sentence), /NOT PROVEN/);

// an action a message names exists where the message points: the steps carry the exclude button
const steps = M.nextSteps(np, { dfm: null, setup: null, canSolve: true });
assert.ok(steps.some((s) => s.button && /exclude/i.test(s.button.attr + s.button.label)), 'exclude button in the steps');
assert.match(S.stepsHtml(steps), /<ol class="nextsteps">/);
assert.doesNotMatch(M.refineAdvice(np), /inspect_part|mesh\.auto_passes/);

// "See what to do next" lists its steps in place
assert.match(fea, /fea-nextlist/);
assert.match(rd('part.html'), /id="fea-nextlist"/);

// the unproven criterion row reads Not proven, not "result failed"
assert.match(model, /id === 'criteria' && R_\.converged === false/);

// vectors in report tables: no float noise
assert.equal(tidyVec('[-2.753e-14, 4,000, 0.0]', '-2.753e-14, 4,000, 0.0'), '[0, 4,000, 0]');

// the report page: out of date leads, report can be saved, reports share the console header link
assert.match(report, /OUT OF DATE/);
assert.match(html, /id="dlrep"/);
assert.match(html, /Download all files \(\.zip\)/);
assert.match(report, /Available after a completed check/);

// the Details panel and the chip use the same verdict; the disabled chip tooltip promises nothing
assert.match(part, /verdictOf\(r, \{/);
assert.match(part, /Not available yet: there are no results\. Run a Full check first\./);

// the legend and the Details panel call the peak the same thing
assert.match(part, /Highest stress \$\{/);
assert.doesNotMatch(part, /Peak \(verdict\)/);

// one number format per row
assert.match(fea, /rowFmt/);
console.log('s2 verdict ok');
