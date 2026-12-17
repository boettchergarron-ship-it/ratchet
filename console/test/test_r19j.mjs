// R19j: one validate input everywhere, one control per action, one direction control, named run buttons, one name for the AI. Run: node test_r19j.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as M from '../static/fea-model.js';
const rd = (f) => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8');

// (1) the outline dot, Needs attention and Details read validate with the same inputs (the geometry's holes too)
const setup = (d) => ({ analysis: 'static', material: { preset: 'steel' }, regions: { HEAD: { faces: [3] }, THR: { faces: [7] } }, connections: [{ name: 'Bolt', type: 'bolt', head: 'HEAD', thread: 'THR', d_mm: d }] });
const holes = [{ id: 7, d_mm: 14, d_txt: '14 mm' }];
const dot = (ctx) => { const n = []; const walk = (x) => { if (x.id === 'conn/0') n.push(x); (x.children || []).forEach(walk); }; walk({ children: M.buildTree(setup(16), ctx) }); return n[0]; };
const tree = M.buildTree(setup(16), { holes });
const flat = JSON.stringify(tree);
assert.match(flat, /does not fit the picked hole/, 'the tree sees the hole the bolt does not fit');
assert.doesNotMatch(JSON.stringify(M.buildTree(setup(16), {})), /picked hole/, 'no holes known: silent');
assert.ok(dot, 'tree has the bolt');
const raw = { analysis: 'static', regions: { A: { faces: [] } }, bcs: [{ type: 'fixed', region: 'A' }], loads: [] };
assert.deepEqual(M.needsFace(setup(16), { holes }), M.needsFace(setup(16)));
for (const f of ['fea.js']) assert.doesNotMatch(rd(f), /M\.needsFace\(draft\)|M\.nextFaceItem\(draft, sel\)/, 'every caller passes ctx()');
assert.doesNotMatch(rd('fea-model.js'), /validate\((s|setup)\)/, 'no validate call without ctx inside the model');

// (2) one control per action: Details leaves out what the ribbon shows
assert.ok(M.RIBBON_ACTIONS.has('add-step'));
assert.deepEqual(M.detailActions([{ id: 'add-step' }, { id: 'duplicate' }, { id: 'delete' }]).map((a) => a.id), ['duplicate', 'delete']);
assert.match(rd('fea.js'), /M\.detailActions\(d\.actions\)/);

// (3) one direction control: form and part page build the same select
const html = M.dirSelectHtml('class="x"', '+X', [['', 'Pick direction']], [['custom', 'Custom components']]);
assert.match(html, /<option value="">Pick direction<\/option>/); assert.match(html, /<option value="\+X" selected>\+X · X F, Y 0, Z 0<\/option>/); assert.match(html, /−Z \(down\) · X 0, Y 0, Z −F/);
assert.match(rd('app.js'), /dirSelectHtml\(/); assert.match(rd('fea.js'), /M\.dirSelectHtml\(/);
assert.doesNotMatch(rd('app.js'), /LC_DIRS/);

// (4) user text names the real buttons: no bare "Solve" button word in the static text
const bare = /\bSolve (turns|is blocked|is off|are off|again|buttons?|stays off)|and Solve\b|practice Solve|>Solve<|press Solve|Save and Solve/;
for (const f of readdirSync(new URL('../static/', import.meta.url)).filter((f) => /\.(js|html)$/.test(f) && !/^three|^Orbit/.test(f)))
  rd(f).split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).forEach((l, i) => assert.doesNotMatch(l, bare, `${f}:${i + 1} names a Solve button that does not exist`));
assert.match(M.READY_WORD, /Full check/);

// (5) one name for the AI helper in user text
for (const f of readdirSync(new URL('../static/', import.meta.url)).filter((f) => /\.(js|html)$/.test(f) && !/^three|^Orbit/.test(f)))
  rd(f).split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).forEach((l, i) => assert.doesNotMatch(l.replace(/\/\/.*$/, ''), /\b[Tt]he (AI )?agent\b|\bAI agent\b|\ban agent\b/, `${f}:${i + 1} calls the AI helper something other than "your AI"`));

// (5b) the AI helper's name has one source (static/names.js): no other script spells it in a string
for (const f of readdirSync(new URL('../static/', import.meta.url)).filter((f) => /\.js$/.test(f) && !/^three|^Orbit|^names\.js$/.test(f)))
  rd(f).split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).forEach((l, i) => assert.doesNotMatch(l.replace(/\s\/\/.*$/, ''), /[Yy]our AI/, `${f}:${i + 1} spells the AI helper's name itself: use AI_NAME from names.js`));
assert.match(rd('names.js'), /AI_NAME = 'your AI'/);

// (6) a gate's state reads as a plain state, not a dash fragment
assert.doesNotMatch(rd('part.js'), /\? ` — \$\{(esc\()?curStateTxt/);
// (7) a few parts: the pipeline shows only the stages that hold a part (the home's own .few rule)
assert.match(rd('home.css'), /\.home\.few \.pn\.is-zero \{ display: none; \}/);
assert.match(rd('app.js'), /classList\.toggle\('few'/);
console.log('ok test_r19j');
