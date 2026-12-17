// R20d: one "what can this part do now" (canDo), the Get it made card without a model, the file name as a title.
import assert from 'node:assert/strict';
import { canDo, addModelDo, READY_WORD } from '../static/fea-model.js';
import { makeCardHTML } from '../static/make.js';
import { stepTitle } from '../static/step-attach.js';

const none = canDo({ props: null, faces: [] }, 0, true), has = canDo({ props: { bbox: [[0, 0, 0], [1, 1, 1]] } }, 0, true);
assert.equal(none.model, false); assert.equal(none.setup, false); assert.equal(none.check, false); assert.equal(none.order, false);
assert.match(none.next, /^add a 3D model first/); assert.doesNotMatch(none.next + none.ready, /Full check|supports/);
assert.equal(has.model, true); assert.match(has.next, /supports and loads.*Full check/); assert.equal(has.ready, READY_WORD);
assert.equal(canDo({}, 1).model, true, 'the viewer drawing faces counts as a model');
assert.match(addModelDo(false), /no 3D model yet/);
const make = { process: 'cnc_3axis', formats: ['step'], files: ['cad/part.step'], vendors: [{ id: 'x', name: 'Shop', url: 'https://x.test' }] };
const empty = makeCardHTML('p', make, 'Aluminum', 'This part has no check result yet.', '', false);
assert.match(empty, /no 3D model to order/); assert.doesNotMatch(empty, /send as|Quantity|Run the check first|Shop<|make-vendor/);
assert.match(makeCardHTML('p', make, 'Aluminum', '', '', true), /make-vendor/);
assert.match(makeCardHTML('p', make, 'Aluminum', '', '', true), /<h2 id="h-make" class="sr-only"/, 'the pane top bar names the panel; the heading is for screen readers');
assert.equal(stepTitle('brake-pedal.step'), 'Brake pedal');
console.log('test_r20d: ok');
