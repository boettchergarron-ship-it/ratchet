// Round-30 e2e findings, console side. Run: node test_r30.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

const part = readFileSync(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8'), fea = readFileSync(new URL('./fea.js', new URL('../static/', import.meta.url)), 'utf8');
const app = readFileSync(new URL('./app.js', new URL('../static/', import.meta.url)), 'utf8');

// F3: the part page's Results panel gives the fail advice (near-excluded singularity: "Widen BORE") for a FAIL
const r = { pass: false, converged: false, change_pct: { verdict: 10.09 }, sf: { value: 18.7, required: 1.5, pass: true, exclude: ['BORE'], at: { xyz: [18, 80, 23], near_excluded: { region: 'BORE', name: 'BORE', gap_mm: 0.7, limit_mm: 1.5 } } } };
assert.match(M.failAdvice(r, null, { regions: { BORE: { faces: [6] } }, criteria: { exclude: ['BORE'] } }), /0\.7 mm from the excluded region BORE.*Widen BORE/);
assert.match(part, /const adv = failAdvice\(r, dfm, lastSetup\); if \(adv\) h \+= `<p class="sf-cap fail-advice">\$\{r\.converged === false \? [^/]*What to change: /);

// F4: a queued solve reads queued in the Results panel and the Details progress, not "Solving" or "Running for"
assert.equal(M.queuedText(101), "Queued behind another part's run for 1 min 41 s: this solve starts when that run ends. Results appear here when it finishes.");
assert.equal(M.queueStateOf({ queue_state: 'queued' }, {}), 'queued');
assert.equal(M.queueStateOf(null, { queued: true }), 'queued');                       // stored status without queue_state
assert.equal(M.queueStateOf({ queue_state: 'started' }, { queued: true }), 'started'); // the server's state wins over the stale flag
assert.equal(M.queueStateOf({ queue_state: 'stopped-in-queue' }, { queued: true }), 'stopped-in-queue');
assert.equal(M.queueStateOf(null, {}), 'started');
for (const t of [M.waitText(101), M.waitText(NaN), M.waitText(7, { limit_min: 30, head_min: 4 }), M.queuedText(101)]) assert.doesNotMatch(t, /Solving|Running for/);
assert.equal(M.waitText(101), "Now waiting in the queue: another part's run must finish first. Waiting for 1 min 41 s.");
assert.equal(M.waitText(NaN), "Now waiting in the queue: another part's run must finish first.");
assert.match(M.waitText(7, { limit_min: 30, head_min: 4 }), /Waiting for 7 s\. The run ahead has held the queue for 4 min; a run is stopped at its 30 min time limit\.$/);
assert.match(part, /sp\.textContent = svQ \? queuedText\(el, sv\.queue, exp\) :/);

// F5: the home row names the unconverged mesh beside the DFM failure
assert.match(app, /`Fail \(\$\{p\.res_pass === false && p\.res_why \? `\$\{p\.res_why\}; ` : ''\}DFM/);

// F8: an unknown region says how to make one and lists the existing Named Selections
const v = M.validate({ analysis: 'static', regions: { FIX: { faces: [6] } }, bcs: [{ region: 'FIX', dofs: [1, 2, 3] }], criteria: { exclude: ['BORE'] } });
assert.match(M.unknownRegion('BORE', { FIX: {} }), /Unknown region "BORE": make it first under Model > Named Selections \(right-click > Named Selection\); existing: FIX/);
assert.ok(v.some((x) => /Named Selections/.test(x.msg)), JSON.stringify(v));

// F9: with criteria.exclude the Safety Factor's stress probe reads as the verdict stress outside the excluded regions
const s = { analysis: 'static', probes: { vm_max: { field: 'S', comp: 'mises', reduce: 'max', region: 'ALL' } }, criteria: { stress_probe: 'vm_max', exclude: ['BORE'], sf_required: 1.5 }, material: { yield_MPa: 503 } };
const d = M.details(s, 'criteria', {});
assert.match(JSON.stringify(d), /Verdict stress \(outside BORE\)/);
const fm = readFileSync(new URL('./fea-model.js', new URL('../static/', import.meta.url)), 'utf8');
assert.match(fm, /k === c\.stress_probe && exl \? `Verdict stress \(outside \$\{exl\}\)`/);

// F10: the Files pane's empty words go when pictures are listed
assert.match(part, /if \(p\) p\.textContent = none \? 'No exports or pictures yet\.' : '';/);

// F11: Next step follows a question card's class change (open to answered)
assert.match(part, /observe\(\$\('qlist'\), \{ childList: true, subtree: true, attributes: true, attributeFilter: \['class'\] \}\)/);

// F12: a new support is saved with its name, and a single support's reaction is labelled with it
const ins = M.insert({}, 'fixed', { faces: [6] }), ins2 = M.insert(ins.setup, 'fixed', { faces: [7] });
assert.equal(ins.setup.bcs[0].name, 'Fixed Support');
assert.equal(ins2.setup.bcs[1].name, 'Fixed Support 1');
assert.match(fm, /on === 1 \? ` at \$\{bcName\(onB\[0\]\)\}`/);

console.log('test_r30: all pass');
