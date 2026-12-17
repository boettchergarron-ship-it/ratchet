// S4: picking faces in the 3D view. One name per face, one scope check per pick, one overlay container, auto-advance.
// Run: node test_s4_pick.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../static/fea-model.js';
const src = (f) => fs.readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8');

const fixed = (faces, extra = {}) => ({ dofs: [1, 2, 3], region: { faces }, ...extra });
const load = (faces, extra = {}) => ({ type: 'distributed', region: faces ? { faces } : null, force: [0, 0, -500], ...extra });
const base = (o) => ({ analysis: 'static', material: { name: 'Steel', E_MPa: 200000, nu: 0.3, yield_MPa: 250, density_t_mm3: 7.85e-9 }, ...o });

// ---- one face name (UX-768, 150, 292, 650, 923, 800) ----
{
  assert.equal(M.faceShort({ hole: '0.6299 in' }), 'Hole Ø 0.6299 in');
  assert.equal(M.faceLabel({ id: 12, hole: '0.6299 in', name: 'Curved face, Ø 0.6299 in' }), 'Face 12 · Hole Ø 0.6299 in', 'a bore reads the same in the list, the status line and the summary');
  assert.equal(M.faceLabel({ id: 5, name: '-X end face, 40 × 18 mm', end: '-X end' }), 'Face 5 · -X end face, 40 × 18 mm', 'an end already named is not repeated');
  assert.equal(M.faceLabel({ id: 3, name: 'Flat face facing +Z, 40 × 10 mm' }), 'Face 3 · Flat face facing +Z, 40 × 10 mm');
  assert.equal(M.faceLabel({ id: 9 }), 'Face 9 · Part');
  // every place that names a face asks the same function
  const fea = src('fea.js'), part = src('part.js');
  assert.match(fea, /const faceText = \(f\) => H\(\)\?\.faceLabel/, 'Details names a face with feaHost.faceLabel');
  assert.match(fea, /const holeName = \(f\) => f\.short/, 'the pick list row uses the faceList short name');
  assert.match(part, /const faceNameOf = \(f\) => window\.feaHost\?\.faceLabel/, 'the 3D status line uses feaHost.faceLabel');
  assert.match(part, /f\.label = `Face \$\{f\.id\} · \$\{f\.short\}`/);
  assert.match(part, /FM\.faceShort\(\{ hole: holes\.get/, 'part.js builds the name with the model function');
  assert.ok(!/Curved face, Ø[^`]*full circle/.test(fea), 'no second wording for a bore in fea.js');
}

// ---- one status message at a time naming ONE face (UX-957) ----
{
  const part = src('part.js'), i = part.indexOf('const selPrompt = '), body = part.slice(i, part.indexOf('const emitSel', i));
  assert.ok(!body.includes('Until then'), 'a hover message no longer carries the selected face too');
  assert.match(body, /pickMsg \? pickMsg/, 'a refused pick is the only message while it shows');
  assert.equal([...body.matchAll(/faceNameOf\(/g)].length, 1, 'only the hovered face is named in the hover message; the selection comes from selText');
}

// ---- overlays: one stacked container (UX-941, 913, 200) ----
{
  const html = src('part.html'), css = src('part.css');
  assert.match(html, /<div class="vstack" id="vstack"><p class="selprompt" id="selprompt"[^>]*><\/p><button[^>]*id="applybar"/, 'status line and Apply bar share #vstack');
  const rule = (sel) => css.split('\n').filter((l) => l.startsWith(`body.cad ${sel} {`)).join('\n');
  assert.ok(!/position:\s*absolute/.test(rule('.selprompt')) && !/position:\s*absolute/.test(rule('.applybar')), 'the children never position themselves');
  const stack = rule('.vstack');
  assert.match(stack, /position: absolute/);
  assert.match(stack, /max-width: min\(560px, calc\(100% - 2 \* \(var\(--legend-w\) \+ 20px\)\)\)/, 'capped at 560 px and clear of the legend column at any width');
  assert.match(stack, /flex-direction: column/);
  assert.ok(!/\.selprompt \{[^}]*bottom: 12px/.test(css) && !/\.applybar \{[^}]*bottom: 12px/.test(css), 'the Apply bar no longer sits on the toolbar');
}

// ---- the scope check on every pick (UX-924, 142) ----
{
  const s = base({ bcs: [fixed([7])], loads: [load(null)] });
  assert.match(M.pickConflict(s, 'load/0', 'region', [7]), /^Face 7 is already held by a Fixed Support\. Pick another face for this load\.$/, 'a load on the held face is refused');
  assert.equal(M.pickConflict(s, 'load/0', 'region', [8]), null, 'another face is fine');
  assert.match(M.pickConflict(s, 'load/0', 'region', [7, 8]), /Face 7 is already held/, 'only the clashing face is named');
  const t = base({ bcs: [fixed(null && [])], loads: [load([4])] });
  t.bcs[0].region = null;
  assert.match(M.pickConflict(t, 'bc/0', 'region', [4]), /^Face 4 carries a load\./, 'a support on the loaded face is refused');
  assert.equal(M.pickConflict(t, 'bc/0', 'region', [5]), null);
  // suppressed items do not count
  assert.equal(M.pickConflict(base({ bcs: [fixed([7], { suppressed: true })], loads: [load(null)] }), 'load/0', 'region', [7]), null);
  // named selections count
  const n = base({ regions: { base: { faces: [2] } }, bcs: [{ dofs: [1, 2, 3], region: 'base' }], loads: [load(null)] });
  assert.match(M.pickConflict(n, 'load/0', 'region', [2]), /Face 2 is already held/);
  // load steps
  const st = base({ bcs: [fixed([7])], steps: [{ name: 'Load case 1', loads: [load(null)] }] });
  assert.match(M.pickConflict(st, 'step/0/load/0', 'region', [7]), /already held/);
  // both sides of a bolt
  const b = base({ connections: [{ name: 'Bolt 1', type: 'bolt', head: { faces: [14] }, thread: null, d_mm: 8, preload_N: 100 }] });
  assert.equal(M.pickConflict(b, 'conn/0', 'thread', [14]), 'Face 14 is already the Head of Bolt 1. Pick a different face for the Thread.');
  assert.equal(M.pickConflict(b, 'conn/0', 'thread', [6]), null);
  assert.equal(M.pickConflict(b, 'conn/0', 'head', [14]), null, 'its own row is not a conflict');
  const p = base({ connections: [{ name: 'Pin 1', type: 'pin', a: { faces: [3] }, b: null, dofs: [1] }] });
  assert.match(M.pickConflict(p, 'conn/0', 'b', [3]), /Face 3 is already the Scope A of Pin 1/);
  // nothing to check
  assert.equal(M.pickConflict(s, 'load/0', 'region', []), null);
  assert.equal(M.pickConflict(s, 'nope/9', 'region', [7]), null);
  // wired: 3D click, list tick and Apply all call it
  const fea = src('fea.js'), part = src('part.js');
  assert.match(part, /window\.fea\?\.pickCheck\?\.\(fid\)/, '3D click');
  assert.match(fea, /pickCheck: \(fid\) =>[^\n]*conflictOf/, 'pickCheck runs the model check');
  assert.match(fea, /const no = e\.target\.checked \? conflictOf\(/, 'list tick');
  assert.match(fea, /const bad = badFaces\(t\.dataset\.apply, ids\)/, 'Apply');
}

// ---- after a pick is applied, the one thing left that needs a face is armed (UX-303, 954) ----
{
  const s = base({ bcs: [fixed([1])], loads: [load(null)] });
  assert.deepEqual(M.needsFace(s), ['load/0']);
  assert.equal(M.nextFaceItem(s, 'bc/0'), 'load/0', 'exactly one left: armed');
  const two = base({ bcs: [fixed([1])], loads: [load(null), load(null)] });
  assert.equal(M.nextFaceItem(two, 'bc/0'), null, 'two left: the user chooses');
  assert.equal(M.nextFaceItem(base({ bcs: [fixed([1])], loads: [load([2])] }), 'bc/0'), null, 'nothing left');
  const bolt = base({ bcs: [fixed([1])], loads: [load([2])], connections: [{ name: 'Bolt 1', type: 'bolt', head: { faces: [5] }, thread: null, d_mm: 8, preload_N: 100 }] });
  assert.equal(M.nextFaceItem(bolt, 'bc/0'), 'conn/0', 'a bolt still lacking a face counts');
  const fea = src('fea.js');
  assert.match(fea, /H\(\)\?\.setPickNote\?\.\(`\$\{was\} applied\. Next: click a face for/, 'the 3D status line says so');
  assert.ok(!/toast\(`Face applied\. Now pick/.test(fea), 'no second toast beside the status line');
}
console.log('test_s4_pick ok');
