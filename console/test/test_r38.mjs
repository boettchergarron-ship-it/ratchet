// r38 findings: the whole-part peak next to an excluded-region verdict is the worst step's, with its step named (F1)
import assert from 'node:assert/strict';
import { stressNote, wholePeak } from '../static/report-text.js';

const fine = { probes: { vm_max: 135.09 }, steps: { preload: { vm_max: 135.89 }, shear: { vm_max: 135.09 } } };
assert.deepEqual(wholePeak(fine, 'vm_max'), { v: 135.89, step: 'preload' });
assert.deepEqual(wholePeak({ probes: { vm_max: 80 } }, 'vm_max'), { v: 80, step: null }); // one step: its value, no step named
const r = { sf: { probe: 'vm_max', stress_MPa: 122.35, value: 2.04, yield_MPa: 250, exclude_names: ['END0', 'NUT_SEAT'], at: { step: 'preload' } }, levels: { fine } };
const t = stressNote(r);
assert.match(t, /122\.3 MPa at step preload/);
assert.match(t, /excluded regions included, is 135\.9 MPa at step preload/);
assert.ok(!t.includes('135.1'), t);
console.log('test_r38.mjs ok');
