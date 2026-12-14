// Round-51 console fixes: general rules behind the e2e findings. Run: node test_r51.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';
import { logLine, runGroups } from '../static/status.js';

const find = (nodes, id) => { for (const n of nodes) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };

// item 1: a solved criterion whose own pass flag is false reads resfail; a passing or unknown one keeps its state
assert.equal(M.critState(false, 'solved'), 'resfail');
assert.equal(M.critState(true, 'solved'), 'solved');
assert.equal(M.critState(undefined, 'solved'), 'solved');
assert.equal(M.critState(false, 'queued'), 'queued', 'only a solved state turns into resfail');

// item 1: a solid part with a buckling requirement gets a buckling row; a failing buckling pass flag reads resfail
{
  const base = JSON.parse(readFileSync(new URL('../../parts/cantilever-01/setup.json', new URL('../static/', import.meta.url)), 'utf8'));
  const s = { ...base, analysis: 'buckle', criteria: { ...base.criteria, sf_required: 1.5, buckle_required: 2 } };
  const failing = { analysis: 'buckle', pass: false, sf: { value: 3.1, required: 1.5, pass: true }, buckling: { required: 2, pass: false, global: { value: 1.2 } } };
  const t = M.buildTree(s, { results: failing });
  assert.equal(find(t, 'buckling').state, 'resfail', 'failing buckling pass flag reads result failed');
  const passing = { ...failing, buckling: { ...failing.buckling, pass: true, global: { value: 2.4 } } };
  assert.equal(find(M.buildTree(s, { results: passing }), 'buckling').state, 'solved');
  // the yield SF row of a static part: its own pass flag decides resfail
  const st = { ...s, analysis: 'static', convergence: { ...(base.convergence || {}), probes: [base.criteria.stress_probe] } };
  const failSf = { analysis: 'static', pass: false, sf: { value: 1.1, required: 1.5, pass: false } };
  assert.equal(find(M.buildTree(st, { results: failSf }), 'criteria').state, 'resfail', 'failing SF reads result failed');
  const okSf = { analysis: 'static', pass: true, sf: { value: 3.1, required: 1.5, pass: true } };
  assert.equal(find(M.buildTree(st, { results: okSf }), 'criteria').state, 'solved', 'passing SF keeps Solved');
}

// item 4: a topology keep region counts as used
const regs = { KEEP_ZONE: { box: { x: [0, 1] } }, LOOSE: { box: { x: [2, 3] } } };
assert.deepEqual(Object.keys(M.usedRegions({ regions: regs, topology: { keep: ['KEEP_ZONE'] } })), ['KEEP_ZONE']);
assert.deepEqual(Object.keys(M.usedRegions({ regions: regs, topology: {} })), []);

// item 8: the one reopen rule and the one refusal lead
assert.equal(M.REOPEN_NEWEST, 'Only the newest answer can be reopened');
{
  const q1 = { id: 'Q1', created: '2026-12-10T10:00:00Z', answer: { at: '2026-12-10T10:05:00Z' } };
  const q2 = { id: 'Q2', created: '2026-12-10T10:06:00Z', answer: { at: '2026-12-10T10:07:00Z' } };
  assert.equal(M.lockReasonOf(q1, [q1, q2], 'setup'), M.REOPEN_NEWEST.toLowerCase());
}
{
  const lim = M.nodeLimit({ state: 'failed', code: 'node_limit', limit: { level: 'fine', nodes: 873886, cap: 500000, size_mm: 2.5 } });
  assert.ok(lim.lead.startsWith(M.REFUSED_WORD), 'lead starts with the refusal word');
}

// item 10: "(previous rev.)" is added to a stale non-CAD view only
assert.equal(M.viewLabel('stress', 'Stress', true), 'Stress (previous rev.)');
assert.equal(M.viewLabel('cad', 'CAD', true), 'CAD');
assert.equal(M.viewLabel('stress', 'Stress', false), 'Stress');

// item 9: the probe advisory's verdict flag follows criteria.stress_probe, not the key name
{
  const cant = JSON.parse(readFileSync(new URL('../../parts/cantilever-01/setup.json', new URL('../static/', import.meta.url)), 'utf8'));
  const vmProbe = cant.probes[cant.criteria.stress_probe];
  const probes = { vm_max: vmProbe, peak_copy: vmProbe };
  const base = { ...cant, probes, criteria: { ...cant.criteria, stress_probe: 'vm_max' } };
  // the verdict is criteria.stress_probe (vm_max here), so the copy's advisory says it measures the same as the Verdict stress
  const adv = M.validate(base).find((a) => a.nodeId === 'probe/peak_copy');
  assert.equal(adv.verdict, true, 'the copy of the verdict probe is flagged as the same measure');
  assert.match(adv.msg, /\(the Verdict stress\)/);
  // the key name vm_max does not make a probe the verdict: here the verdict is peak_copy, the earlier probe
  const rev = { ...base, probes: { peak_copy: probes.peak_copy, vm_max: probes.vm_max }, criteria: { stress_probe: 'peak_copy', sf_required: 1.5 } };
  const adv2 = M.validate(rev).find((a) => a.nodeId === 'probe/vm_max');
  assert.equal(adv2.verdict, true, 'the earlier same-measure probe is the verdict, whatever the later key is');
  assert.match(adv2.msg, /same as probe peak_copy \(the Verdict stress\)/);
  // and a same-measure probe that is not the criteria's stress probe is not flagged as the verdict
  const other = { ...base, probes: { vm_max: probes.vm_max, peak_copy: probes.peak_copy, third: probes.vm_max }, criteria: { stress_probe: 'peak_copy', sf_required: 1.5 } };
  const adv3 = M.validate(other).find((a) => a.nodeId === 'probe/third');
  assert.equal(adv3.verdict, false);
  assert.doesNotMatch(adv3.msg, /\(the Verdict stress\)/);
}
// item 11: the node-limit next line names the size range from the limit fields, at two different sizes
{
  const at = (size, lo) => M.nodeLimit({ code: 'node_limit', limit: { level: 'fine', nodes: 900000, cap: 500000, size_mm: size, lo_mm: lo } }).next;
  assert.match(at(2.5, 1), /mesh\.size_mm 2\.5 mm; any size from 1 to 2\.5 mm will likely run/);
  assert.match(at(4, 1.5), /mesh\.size_mm 4 mm; any size from 1\.5 to 4 mm will likely run/);
  assert.doesNotMatch(at(4, undefined), /any size from/, 'no lo_mm, no range');
}
console.log('test_r51: all assertions passed');

// items 5 and 6: a note line reads its structured fields; a stored line with no ev reads its message
assert.equal(logLine({ ev: 'note-added', msg: 'anything', note: { id: 'n1', text: 'use 3 mm' } }), 'You added a note: “use 3 mm”');
assert.equal(logLine({ ev: 'note-rejected', msg: 'x', note: { id: 'n2', text: 'thicker', reply: 'no room' } }), 'Your AI rejected your note: “thicker” · its reply: “no room”');
assert.equal(logLine({ ev: 'note-applied', msg: 'x', note: { id: 'n3', text: 'lighter' } }), 'Your AI applied your note: “lighter”');
assert.equal(logLine({ msg: 'Solve finished.' }), 'Solve finished.');
{
  const g = runGroups([
    { t: 1, msg: 'solve started', step: 'setup' },
    { t: 2, msg: 'our turn to run', step: 'queue', ev: 'queue-wait' },
  ]);
  assert.equal(g.runBegan[1], undefined, 'an ev of queue-wait is not a turn line, whatever its text');
  assert.equal(g.runQueued[1], true, 'an ev of queue-wait is a waiting line, whatever its text');
}
{
  const g = runGroups([
    { t: 1, msg: 'solve started', step: 'setup' },
    { t: 2, msg: 'waiting in the queue', step: 'queue', ev: 'queue-turn' },
  ]);
  assert.equal(g.runBegan[1], 2, 'an ev of queue-turn is the turn, whatever its text');
  assert.equal(g.runQueued[1], undefined);
}
{
  const rows = [
    { t: 1, msg: 'solve started', step: 'setup' },
    { t: 2, msg: 'Our turn', step: 'queue' },
  ];
  assert.equal(runGroups(rows).runBegan[1], 2, 'a stored line with no ev still reads its message');
}
