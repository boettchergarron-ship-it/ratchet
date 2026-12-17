// R19d: one name per thing, from one place. Run: node test_r19d.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';
import { coords } from '../static/numfmt.js';
const rd = (f) => readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8');
const files = Object.fromEntries(['part.js', 'fea.js', 'report.js', 'make.js', 'fea-model.js', 'part.html'].map((f) => [f, rd(f)]));

// UX-980: a name is never repeated in its own title
assert.equal(M.titled('Fixed Support', 'Fixed Support'), 'Fixed Support');
assert.equal(M.titled('Fixed Support', 'Fixed Support 1'), 'Fixed Support 1');
assert.equal(M.titled('Force', 'motor pull'), 'Force "motor pull"');
assert.equal(M.titled('Force', 'force 2'), 'force 2');
{
  const setup = { bcs: [{ type: 'fixed', name: 'Fixed Support', region: 'a' }], steps: [{ name: 'Load case 1', loads: [] }], regions: { a: { faces: [1] } } };
  const tree = JSON.stringify(M.buildTree(setup, {}));
  assert.doesNotMatch(tree, /Fixed Support \\"Fixed Support\\"/);
  assert.match(tree, /Fixed Support/);
}
// UX-980: a point reads at one scale; a thousandth of the largest is 0
assert.deepEqual(coords([-0.5451, -0.0001186, -2.268]), [-0.545, 0, -2.27]);
assert.deepEqual(coords([10, 20, 30.123]), [10, 20, 30.1]);
assert.deepEqual(coords([0, 0, 0]), [0, 0, 0]);
assert.doesNotMatch(files['part.js'], /(centroid|axis_point|\.at)\.map\(fmtLen\)/, 'a point is never printed number by number');

// UX-989, 1001, 1009: one action table; messages name the buttons
assert.equal(M.ACTIONS.full, 'Full check');
assert.equal(M.ACTIONS.quick, 'Quick look');
assert.equal(M.ACTIONS.addCase, 'Add load case');
assert.match(M.READY_WORD, /Full check/); assert.doesNotMatch(M.READY_WORD, /Solve/);
assert.doesNotMatch(files['report.js'], /set up and Solve/);
assert.doesNotMatch(files['fea.js'], /`Solve off|Solve is off: \$/);
assert.match(files['fea.js'], /M\.ACTIONS\.addCase/);   // the ribbon button and menu say what they do
assert.equal(M.ADD_CASE_LABEL ?? M.ACTIONS.addCase, 'Add load case');
{
  const d = M.details({ analysis: 'static', steps: [{ name: 'Load case 1', loads: [] }], bcs: [], regions: {} }, 'analysis', {});
  assert.ok((d.actions || []).some((a) => a.label === M.ACTIONS.addCase), 'Details uses the same label');
}

// UX-997, 216: outline notes are plain sentences from STATE_TEXT
assert.doesNotMatch(M.STATE_TEXT.defaultMesh(3), /refine|1\.5/);
assert.equal(M.STATE_TEXT.briefNoFace('Force', '500 N −Z'), 'Force: 500 N −Z, pick its face');
assert.doesNotMatch(files['fea-model.js'], /from the brief, needs face/);

// UX-718: a material has one display name
assert.equal(M.materialDisplay('7075-T6'), 'Aluminum 7075-T6');
assert.equal(M.materialDisplay('al_7075_t6'), 'Aluminum 7075-T6');
assert.equal(M.materialDisplay('Aluminum 7075-T6'), 'Aluminum 7075-T6');
assert.equal(M.materialDisplay('Unobtainium'), 'Unobtainium');
assert.match(files['part.js'], /materialDisplay\(s\)/);

// UX-1000: the shop paragraph names which click copies
{
  assert.match(files['make.js'], /Copy details copies the text only/);
}

// UX-490: the same note sentence is said once per list, not per note
assert.match(files['part.js'], /noteWaitingText\(lastNotes\)/);
assert.doesNotMatch(files['part.js'].match(/function noteReply[\s\S]*?\n}/)[0], /No AI is connected/);
// UX-998: the form's direction choices are the part page's X, Y, Z components
assert.equal(M.dirComponents('-Z'), 'X 0, Y 0, Z −F');
assert.equal(M.dirComponents('+X'), 'X F, Y 0, Z 0');
assert.equal(M.dirComponents('?'), '');
assert.match(rd('app.js'), /dirSelectHtml\(/);   // R19j: the form builds its direction select with the shared builder (which prints dirComponents)
console.log('r19d ok');
