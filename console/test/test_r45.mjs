// Round-45 e2e findings, console side. Run: node test_r45.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';

// F1: the brief's 'steel' and the setup's A36 are one library entry: no 'differs' warning; a real difference still warns
assert.equal(M.materialDiff('steel', { name: 'A36', E_MPa: 200000 }, { brief: 'A36', setup: 'A36' }), '');
assert.equal(M.materialDiff('steel', { name: '6061-T6' }, { brief: 'A36', setup: '6061-T6' }), '6061-T6');
// names outside the library keep the grade-token rule
assert.equal(M.materialDiff('Aluminium 6061-T6 plate', { name: '6061-T6' }, { brief: null, setup: '6061-T6' }), '');
assert.equal(M.materialDiff('Titanium Grade 5', { name: 'Ti-6Al-4V custom' }, null), 'Ti-6Al-4V custom');
assert.equal(M.materialDiff('', { name: 'A36' }, null), '');

// F4: an older answer (not the newest) says only the newest reopens; the newest says the agent asked its next question
const at = (m) => `2026-12-12T10:${String(m).padStart(2, '0')}:00Z`;
const qs = [1, 2, 3, 4, 5].map((i) => ({ id: `q-00${i}`, created: at(i), answer: { answer: 'a', at: at(10 + i) } }))
  .concat([{ id: 'q-006', created: at(20), answer: { answer: 'a', at: at(21) } }, { id: 'q-007', created: at(30) }]);
for (const q of qs.slice(0, 5)) assert.equal(M.lockReasonOf(q, qs, 'report'), 'only the newest answer can be reopened', q.id);
assert.equal(M.lockReasonOf(qs[5], qs, 'report'), 'the agent asked its next question');
// answered while later Questions were open and still unanswered: that reason
const open = [{ id: 'q-001', created: at(1), answer: { answer: 'a', at: at(11) } }, { id: 'q-002', created: at(2) }];
assert.match(M.lockReasonOf(open[0], open, 'setup'), /later Questions were already open/);
assert.equal(M.lockReasonOf(qs[0], qs, 'done'), 'the agent marked the part done');

// F5: a failed static result superseded by a passing Optimize run
const b = { topo: {}, static_results: { pass: false }, results: { pass: true }, dfm: { pass: true } };
assert.equal(M.stepSuperseded(b, 'analysis'), true);
assert.equal(M.stepSuperseded({ ...b, results: { pass: false } }, 'analysis'), false, 'the confirming solve failed too');
assert.equal(M.stepSuperseded({ ...b, topo: null }, 'analysis'), false, 'no optimisation ran');
assert.equal(M.stepSuperseded(b, 'optimize'), false);

// F3: a node-limit refusal has its own lead, never 'Solve failed'
const lim = M.nodeLimit({ code: 'node_limit', limit: { level: 'coarse', nodes: 1009128, cap: 500000, size_mm: 3 } });
assert.match(lim.lead, /refused/i);
assert.doesNotMatch(lim.lead, /failed/i);

console.log('test_r45: all passed');
