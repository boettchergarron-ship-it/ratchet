// Round-24 e2e findings, console side. Run: node test_r24.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

const rd = (f) => readFileSync(new URL(f, new URL('../static/', import.meta.url)), 'utf8');
const part = rd('./part.js'), fea = rd('./fea.js');
const find = (ns, id) => { for (const n of ns) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };

// F1: a console solve waiting on the engine lock (bundle.solve.queued) reads Queued, not Solving, with no progress bar claim
assert.match(part, /const svQ = solving && queueStateOf\(st, sv\) === 'queued', svWait = svQ, svStart = solving && queueStateOf\(st, sv\) === 'starting';/);  // the ribbon's job-state rule (fea-model.js queueStateOf)
assert.match(part, /solving \? \(svQ \? 'queued' : 'solving'\)/);
assert.match(part, /solving && !svQ \? 'running'/);
assert.match(part, /runStatus\(runIn\)/);   // S1: the header and Details text come from the one run status (runstatus.js)  // r30 F4: the shared words (fea-model.js queuedText), also used by fea.js
assert.match(M.queuedText(65), /^Queued behind another part's run for 1 min 5 s: /);

// F3: changing the display units redraws the load labels on the 3D arrows
assert.match(part, /reprobe\?\.\(\); rebuildBCGlyphs\(\); \}/);

// F4: a capped SF legend names the real minimum (viz extremes min_uncapped)
assert.match(part, /d\.extremes\?\.\[f\]\?\.min_uncapped\?\.value/);
assert.match(part, /everywhere\$\{Number\.isFinite\(realMin\) \? ` \(min \$\{fmtSf\(realMin\)\}\)` : ''\}/);

// F5: material not chosen: the Preset reads "Not chosen", so picking the default preset is a change; the pick counts as an edit
const s = M.defaultSetup({});
const det = M.details(s, 'material', { matUnset: true });
const pr = det.groups.flatMap((g) => g.rows).find((r) => r.key === 'preset' || r.k === 'preset' || r.id === 'preset');
assert.ok(pr, 'preset row');
assert.equal(pr.value, '');
assert.match(pr.options[0].label, /^Not chosen \(default Structural Steel \(A36\)\)/);
const det2 = M.details(s, 'material', { matUnset: false });
assert.equal(det2.groups.flatMap((g) => g.rows).find((r) => r === pr || r.label === 'Preset').value, 'structural_steel');
assert.match(fea, /const dirty = \(\) => !!draft && \(K\(draft\) !== baseJson \|\| matPicked\);/);
assert.match(fea, /if \(sel === 'material' && k === 'preset' && val !== 'custom' && !saved\?\.material\) matPicked = true;/);

// F6: before the first save Mesh shows its default size as a preset, not "Not set up"
const t = M.buildTree({ ...s, mesh: { size_mm: 3.3, refine: 1.5 } }, { savedSetup: null, facesCount: 10 });
const mesh = find(t, 'mesh');
assert.equal(mesh.state, 'preset');
assert.equal(mesh.label, 'Mesh · default 3.3 mm');
const t2 = M.buildTree({ ...s, mesh: { size_mm: 3.3, refine: 1.5 } }, { savedSetup: s, facesCount: 10 });
assert.equal(find(t2, 'mesh').label, 'Mesh');

// F8: the change-request Note rounds the safety factor like the rest of the UI
assert.match(fea, /static safety factor \$\{Number\.isFinite\(sf\?\.value\) \? \+sf\.value\.toFixed\(2\) : sf\?\.value\}/);

console.log('PASS test_r24.mjs');
