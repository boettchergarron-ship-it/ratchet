// Round-29 e2e findings, console side. Run: node test_r29.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';

// F2: an unconverged verdict stress 0.6 mm from an excluded faces region (BORE = faces [6]) gets the singularity advice, from the
// engine's own gap (sf.at.near_excluded); the geometric fallback cannot measure a faces region
const setup = { regions: { BORE: { faces: [6] } }, criteria: { exclude: ['BORE'] } };
const r = { converged: false, change_pct: { verdict: 16.63 }, sf: { pass: true, exclude: ['BORE'], at: { xyz: [18, 81.515, 20.923], near_excluded: { region: 'BORE', name: 'BORE', gap_mm: 0.62, limit_mm: 1.2 } } } };
const adv = M.failAdvice(r, null, setup);
assert.match(adv, /The verdict stress sits 0\.6 mm from the excluded region BORE/, adv);
assert.match(adv, /Widen BORE .*in criteria\.exclude/, adv);
assert.equal(M.nearExcludedAdvice({ ...r, sf: { ...r.sf, at: { ...r.sf.at, near_excluded: { region: 'BORE', name: 'BORE', gap_mm: 7, limit_mm: 1.2 } } } }, setup), '', 'F2: farther than the engine limit_mm: no advice');
assert.equal(M.nearExcludedAdvice({ ...r, sf: { ...r.sf, at: { ...r.sf.at, near_excluded: { region: 'BORE', name: 'BORE', gap_mm: 1.5, limit_mm: 3 } } } }, setup).length > 0, true, 'item 1: the limit is the result\'s own limit_mm, not a fixed 3 mm');
assert.equal(M.nearExcludedAdvice({ ...r, sf: { ...r.sf, at: { ...r.sf.at, near_excluded: { region: 'BORE', name: 'BORE', gap_mm: 0.62 } } } }, setup), '', 'item 1: no limit_mm on the result: no advice, no fixed mm');
assert.equal(M.nearExcludedAdvice({ ...r, sf: { ...r.sf, at: { xyz: [18, 81.5, 20.9] } } }, setup), '', 'F2: old result without the gap, faces region: no guess');

// F5 / F6: frame Details: each section size is a length row (Display units convert it); Solution lists member forces, reactions and the largest displacement
const fs = { analysis: 'frame', criteria: { sf_required: 2 }, material: { name: '4130' },
  frame: { nodes: { A: [0, 0, 0], C: [500, 0, 0] }, sections: { T25: { tube: { od_mm: 25.4, wall_mm: 1.65 } } }, members: [{ name: 'AC', a: 'A', b: 'C', section: 'T25' }] } };
const fr = { analysis: 'frame', pass: true, sf: { value: 18.4, step: 'static', member: 'AC' }, buckling: {}, max_disp: { value: 0.188, node: 'C', step: 'static' },
  members: [{ name: 'AC', steps: { static: { a: { N: 2774.6 } } } }], reactions: { static: { A: [1975, 0, 15.71, 0, -4751, 0] } } };
const rows = (d) => d.groups.flatMap((g) => g.rows.map((x) => ({ ...x, group: g.title })));
const fd = rows(M.details(fs, 'frame', { results: fr }));
const od = fd.find((x) => x.key === 'section.T25.od_mm');
assert.ok(od && od.value === 25.4 && od.unit === 'len', 'F5: section od is a len row');
assert.ok(fd.find((x) => x.key === 'section.T25.wall_mm')?.unit === 'len', 'F5: wall is a len row');
assert.ok(!/25\.4/.test(fd.find((x) => x.key === 'sections')?.value || ''), 'F5: no unlabeled mm numbers in the Sections summary');
const sd = rows(M.details(fs, 'solution', { results: fr }));
assert.ok(sd.find((x) => x.key === 'out.N.AC')?.value === 2774.6, 'F6: member axial force');
assert.ok(sd.find((x) => x.key === 'out.N.AC')?.unit === 'force', 'F6: force unit');
assert.deepEqual(sd.find((x) => x.key === 'out.RF.static.A')?.value, [1975, 0, 15.71], 'F6: reaction force');
assert.deepEqual(sd.find((x) => x.key === 'out.RM.static.A')?.value, [0, -4751, 0], 'F6: reaction moment');
assert.ok(sd.find((x) => x.key === 'out.disp')?.value === 0.188 && sd.find((x) => x.key === 'out.disp').unit === 'len', 'F6: largest displacement');

// F8: the engine writes full digits; tidy rounds once (45.314697 -> 45.31)
assert.equal(M.tidy('| plus | 45.314697 |'), '| plus | 45.31 |');
console.log('test_r29.mjs: all passed');
