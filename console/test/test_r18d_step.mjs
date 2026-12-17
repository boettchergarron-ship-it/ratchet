// R18d (UX-968): a STEP file starts a part in fewer clicks. One attach function serves the form's picker, a drop on the Parts page and the buttons.
// Run: node test_r18d_step.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachStep, stepProblem, stepTitle, dragHasFiles, dropTarget, STEP_MSG } from '../static/step-attach.js';

const here = (f) => readFileSync(new URL('../static/' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const app = here('app.js'), index = here('index.html');

// title from the file name, both extensions, any case
assert.equal(stepTitle('clevis-tab.step'), 'Clevis tab');   // R20d: the title is words (the part id keeps the lowercase form)
assert.equal(stepTitle('brake_pedal-2.step'), 'Brake pedal 2');
assert.equal(stepTitle('Arm.STP'), 'Arm');
assert.equal(stepTitle('a.step.stp'), 'A step');
assert.equal(stepProblem({ name: 'x.step' }), '');
assert.equal(stepProblem({ name: 'x.STP' }), '');
assert.equal(stepProblem({ name: 'x.stl' }), STEP_MSG);
assert.equal(stepProblem({ name: 'stepfile' }), STEP_MSG);
assert.equal(stepProblem(null), STEP_MSG);

const mk = () => { const log = { err: null, fired: [] }; const input = { files: [] };
  return { log, ui: { input, setError: (m) => { log.err = m; }, fire: (el, t) => log.fired.push([el === input, t]), makeList: (f) => [f] } }; };
// STEP file: attached, error cleared, "change" fired on the input (the form's own change handler names the part)
{ const { log, ui } = mk(); const f = { name: 'clevis-tab.step' };
  assert.equal(attachStep(f, ui), true); assert.deepEqual(ui.input.files, [f]); assert.equal(log.err, ''); assert.deepEqual(log.fired, [[true, 'change']]); }
// wrong type: the form's error line, nothing attached, no change
{ const { log, ui } = mk();
  assert.equal(attachStep({ name: 'part.stl' }, ui), false); assert.deepEqual(ui.input.files, []); assert.equal(log.err, STEP_MSG); assert.deepEqual(log.fired, []); }

// drop target: only drags that carry files; a drop on a file control of the form is left to that control
const fileDt = { types: ['Files'], files: [{ name: 'a.step' }] };
assert.equal(dragHasFiles(fileDt), true);
assert.equal(dragHasFiles({ types: ['text/plain'] }), false);
assert.equal(dragHasFiles(null), false);
assert.deepEqual(dropTarget({ dataTransfer: fileDt, target: { closest: () => null } }), { name: 'a.step' });
assert.equal(dropTarget({ dataTransfer: fileDt, target: { closest: (s) => (s === 'input[type=file]' ? {} : null) } }), null);
assert.equal(dropTarget({ dataTransfer: { types: ['text/plain'], files: [] }, target: { closest: () => null } }), null);

// wiring: the form's picker, the drop and both buttons all go through the shared module
assert.match(app, /from '\.\/step-attach\.js'/);
assert.equal((app.match(/attachStep\(/g) || []).length, 1, 'one place attaches');
assert.match(app, /document\.addEventListener\('drop'/);
assert.match(app, /id="emptystep"/);
assert.match(index, /id="stepbtn"/);
assert.match(index, /id="stepquick"[^>]*accept="\.step,\.stp"/);
assert.ok(!/autoStepTitle = f\.name\.replace/.test(app), 'the title rule lives in stepTitle only');
console.log('test_r18d_step: ok');
