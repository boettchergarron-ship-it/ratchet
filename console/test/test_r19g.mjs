// R19g: what lies over the 3D view. One "has a 3D model" test, one rule for the viewer hint, one load palette with a contrast check.
// Run: node test_r19g.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../static/fea-model.js';
const src = (f) => fs.readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8');
const fea = src('fea.js'), part = src('part.js'), css = src('part.css');

// ---- one fact: this part has a 3D model (UX-974, 995) ----
assert.equal(M.has3D(null, 0), false);
assert.equal(M.has3D({}, 0), false);
assert.equal(M.has3D({}, 12), true, 'a model drawn in the viewer counts before the bundle lists faces');
assert.equal(M.has3D({ props: { volume_mm3: 1 } }, 0), true);
assert.equal(M.has3D({ faces: [{ id: 1 }] }, 0), true);
assert.equal(M.has3D({ frame: true }, 0), true);
// the tree reads the same answer, and a context that names it wins
const noModelTree = (ctx) => M.buildTree({ analysis: 'static', material: { name: 'Steel', E_MPa: 2e5, nu: 0.3 }, mesh: { size_mm: 2 } }, { savedSetup: null, ...ctx });
const flat = (n) => [n, ...(n.children || []).flatMap(flat)];
const geo = (ctx) => flat({ children: noModelTree(ctx) }).find((n) => n.id === 'geometry' || /geometry/i.test(n.label || ''));
assert.equal(geo({ hasModel: true, facesCount: 0 })?.state === 'warn', false, 'a model on screen is never "No 3D model yet"');
assert.equal(geo({ hasModel: false, facesCount: 9 })?.state, 'warn');
// no page keeps its own copy of the test
for (const [name, s] of [['fea.js', fea], ['part.js', part]]) {
  assert.ok(!/!\(H\(\)\?\.faces\?\.\(\)\?\.length \|\| bundle\.faces\?\.length\)/.test(s), `${name}: no private "no faces" test`);
  assert.ok(!/(?<![\w.])hasModel\(/.test(s.replace(/\/\/.*$/gm, '')), `${name}: asks has3D, not hasModel`);
}
assert.match(fea, /else if \(!ctx\(\)\.hasModel && kind !== 'mating_part'\) toast\(/, 'the "No 3D model yet" toast asks the one test');
assert.ok(!/ctx\.facesCount === 0/.test(src('fea-model.js')), 'fea-model.js does not count faces to decide there is no model');

// ---- one rule for the viewer hint (UX-116): it needs a reason, and only a refused pick looks like a warning ----
assert.ok(!/Point at the model: the face lights up/.test(part), 'no default hint over a part nothing asks to pick on');
assert.match(part, /p\.hidden = !V \|\| .*\|\| !p\.textContent;/, 'hidden whenever there is nothing to say');
assert.match(part, /classList\.toggle\('warn'/);
assert.match(css, /\.selprompt \{[^}]*border: 1px solid var\(--border\)/, 'a plain hint has a plain border');
assert.match(css, /\.selprompt\.warn \{[^}]*#f59e0b/, 'the warning border is for a refused pick only');
assert.ok(!/\.selprompt \{[^}]*#f59e0b/.test(css));

// ---- one palette for a load and its face (UX-978) ----
const P = M.LOAD_PALETTE;
const tinted = M.blendHex(P.tint, P.tintSel, P.body);
assert.ok(M.contrast(P.arrow, tinted) >= 3, `arrow vs its selected face tint: ${M.contrast(P.arrow, tinted).toFixed(2)} (needs 3)`);
assert.ok(M.contrast(P.arrow, M.blendHex(P.tint, P.tintNote, P.body)) >= 3, 'arrow vs the faint note tint');
assert.ok(M.contrast(P.arrow, P.body) >= 3, 'arrow vs the bare body');
assert.equal(M.blendHex(0xffffff, 1, 0), 0xffffff);
assert.equal(M.blendHex(0xffffff, 0, 0x123456), 0x123456);
assert.ok(M.contrast(0x000000, 0xffffff) > 20.9 && M.contrast(0x777777, 0x777777) === 1);
assert.equal(P.css, '#' + P.tint.toString(16), 'the tree scope colour is the tint');
for (const hex of ['0x991b1b', '#991b1b', '0x7f1d1d']) assert.ok(!part.includes(hex) && !fea.includes(hex), `${hex} is not hand-copied outside the palette`);
assert.match(part, /LOAD_COL = FM\.LOAD_PALETTE\.arrow/);
console.log('test_r19g ok');
