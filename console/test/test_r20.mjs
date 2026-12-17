// Round-20 e2e findings, console side. Run: node test_r20.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportSource, verdict } from '../static/report-text.js';
import * as M from '../static/fea-model.js';

const sf = { value: 13.828, required: 1.5, pass: true, probe: 'vm_max', stress_MPa: 36.374533, yield_MPa: 503, exclude: [], at: { node: 265, xyz: [0, 80.755, 21.545], step: 'static', support: 'Face 6', connection: null } };

// F5: the formatted report keeps the support-singularity caveat report.md gives
const v = verdict({ analysis: 'static', pass: true, sf });
assert.match(v.sf, /on support region Face 6 \(a peak at a held face may be overstated\)/, v.sf);
assert.match(verdict({ analysis: 'static', pass: true, sf: { ...sf, at: { ...sf.at, support: null, connection: 'BOLT' } } }).sf, /likely singular: in connection\/coupling BOLT/);
assert.match(verdict({ analysis: 'static', pass: true, sf: { ...sf, at: { ...sf.at, support: null, connection: 'M8', connection_region: 'NUT_SEAT' } } }).sf, /coupling M8 \(region NUT_SEAT\)/);  // r24 F2

// F9 / F15: probe rows folded into the convergence table use the unrounded level values, so one stress rounds one way
const rep = ['Overall: **PASS**.', '',
  '| Convergence (limit 5%) | Coarse | Fine | Change | Result |', '|---|---|---|---|---|', '| vm_max | 36.498123 | 36.374533 | -0.34% | Converged |', '',
  '| Probe | Coarse | Fine |', '|---|---|---|', '| vm_max | 36.498 | 36.375 |', '| bore_vm | 36.498 | 36.375 |', '| bf4 | 175.1 | 170.45 |'].join('\n');
const levels = { coarse: { probes: { vm_max: 36.498123, bore_vm: 36.498123, bf4: 175.1 } }, fine: { probes: { vm_max: 36.374533, bore_vm: 36.374533, bf4: 170.4498 } } };
const src = reportSource({ report: rep, results: { analysis: 'static', pass: true, sf, levels, converged: true }, setup: { probes: { bore_vm: { field: 'S' } } } });
const bore = src.split('\n').find((l) => /bore/.test(l));
assert.ok(bore && /36\.37\b/.test(bore) && !/36\.38/.test(bore), bore);
const bf = src.split('\n').find((l) => /bf4|buckling factor 4/i.test(l));
assert.ok(bf && /170\.4\b/.test(bf) && !/170\.5/.test(bf), bf);

// F3: the engine's "SF NOT COMPUTED" verdict is replaced once by the record's line; the engine flag alone marks it
const rNo = { analysis: 'static', pass: true, sf: null, sf_missing: true, levels: {} };
assert.equal(M.sfMissing({ sf_missing: true }), true);
const s3 = reportSource({ report: 'Overall: **SF NOT COMPUTED** (the run finished, but nothing checks the result against a limit: no safety factor, fatigue or checks).', results: rNo });
assert.equal((s3.match(/nothing checks the result/g) || []).length, 1, s3);
assert.match(s3, /SF NOT COMPUTED/);

// F16: a named probe shows its name in the tree, an inserted one its number
assert.match(M.probeLabel('bore_vm', { field: 'S', comp: 'mises', reduce: 'max', region: { faces: [6] } }), /^bore_vm · Max von Mises/);
assert.equal(M.probeLabel('probe_1', { field: 'S', comp: 'mises', reduce: 'max' }), 'Probe 1 · Max von Mises');

// source checks of the viewer and dialogs (DOM code): F4 flat SF field, F2 mode peak pin, F7 plausibility, F13 gate label, F14 stop note, F16 tree insert
const part = readFileSync(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8'), fea = readFileSync(new URL('./fea.js', new URL('../static/', import.meta.url)), 'utf8'), rjs = readFileSync(new URL('./report.js', new URL('../static/', import.meta.url)), 'utf8');
assert.match(part, /sfCapped \? 1 : 0\.5/);
assert.match(part, /everywhere(\$\{[^\n]*?\})? <b>\(display capped at 10\)<\/b>/);  // r24 F4 adds the real min between
assert.match(part, /peakLabel: modePeak/);
assert.match(part, /sec\('Plausibility'/);
assert.match(part, /answeredSteps\.has\(g\) \? 'you approved' : 'you approve next'/);
assert.match(part, /if \(!r && !stopNoneSeen\)/);
assert.match(fea, /M\.startsUnscoped\(a\.slice\(7\)\) \? \[\] : undefined/);
// F10: the report summary leads with the verdict and names a buckling run's governing factor
assert.match(rjs, /Buckling factor \(lowest positive\)/);
assert.ok(!/rows\.unshift\(\['Overall'/.test(rjs));   // R21b UX-1022: the banner carries the verdict; no Overall row repeats it
console.log('PASS test_r20.mjs');
