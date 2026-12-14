// Round-31 e2e findings, console side. Run: node test_r31.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

const part = readFileSync(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8'), app = readFileSync(new URL('./app.js', new URL('../static/', import.meta.url)), 'utf8');
const html = readFileSync(new URL('./part.html', new URL('../static/', import.meta.url)), 'utf8');

// F1: the bundle is current before renderResults reads prev_kept, and prev_kept is in the render signature, so the
// "Earlier result kept until this run finishes" label goes when the run lands, without a reload
// exact lines in order: the error clear, the r31 comment, the bundle assignment, withSent, the r32 picker block, then the status read
assert.match(part, /^    \$\('loaderr'\)\.textContent = '';\n    \/\/ the bundle is current before anything renders[^\n]*\n    window\.__feaBundle = b;\n    withSent\(b\);[^\n]*\n    \/\/ topology is static-only[^\n]*\n    \{ const an = [^\n]*\}\n    const st = b\.status \|\| \{\};$/m);
assert.equal((part.match(/window\.__feaBundle = b;/g) || []).length, 1);
assert.match(part, /const sig = JSON\.stringify\(\[[^\n]*window\.__feaBundle\?\.prev_kept/);

// F2: Convergence Details say the verdict stress replaced the stress probe in the last solve
const s = { analysis: 'static', regions: { BORE_ZONE: { faces: [6] } }, probes: { tip_uz: { region: 'BORE_ZONE', field: 'U', comp: 'z', reduce: 'max' }, vm_max: { region: 'ALL', field: 'S', comp: 'mises', reduce: 'max' } },
  convergence: { probes: ['tip_uz', 'vm_max'], tol_pct: 5 }, criteria: { stress_probe: 'vm_max', sf_required: 2, exclude: ['BORE_ZONE'] } };
const res = { analysis: 'static', change_pct: { tip_uz: 0.5, verdict: 1.05 }, sf: { probe: 'vm_max', exclude: ['BORE_ZONE'], exclude_names: ['BORE_ZONE'] }, levels: { fine: { probes: { tip_uz: 0.12, vm_max: 103.8 } } } };
const dj = JSON.stringify(M.details(s, 'convergence', { results: res }));
assert.match(dj, /was replaced by Verdict stress \(outside BORE_ZONE\) in the convergence check/);
assert.doesNotMatch(JSON.stringify(M.details(s, 'convergence', { results: { ...res, change_pct: { tip_uz: 0.5, vm_max: 1.03 } } })), /replaced by Verdict stress/);

// F3: the Note form's topology picker is marked optional, for topology optimisation only
assert.match(html, /Add rotating \/ topology constraint… <span class="muted">\(optional: only for a topology optimisation run/);

// F4: the home row's Below SF names the other failed checks (mesh not converged) and DFM, as list_parts does
assert.match(app, /`Below SF \(\$\{Number\(p\.sf\)\.toFixed\(2\)\}[^\n]*p\.res_pass === false && p\.res_why \? `; \$\{p\.res_why\}`[^\n]*p\.dfm_pass === false/);
console.log('test_r31.mjs: all pass');
