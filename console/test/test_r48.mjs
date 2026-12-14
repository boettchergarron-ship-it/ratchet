// Round-48 e2e findings, console side. Run: node test_r48.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';
import { logText, runGroups } from '../static/status.js';

// F2: a multi-step run's probe line names the step its value is from
assert.equal(logText('[fine] vm_max=178.17@static umax=0.0122@static', 'peak von Mises (part only)'),
  'Fine mesh: peak von Mises (part only) 178.2 MPa (step static), max displacement 0.0122 mm (step static)');
assert.equal(logText('[fine] vm_max=178.17', 'peak von Mises'), 'Fine mesh: peak von Mises 178.2 MPa', 'a one-step run line is unchanged');

// F4: the applied-note line quotes the user's note, then the agent's reply, each labelled
assert.equal(logText('Agent applied Note n-001: Please state the peak location. | reply: Peak 144 MPa at the spoke root'),
  'Your AI applied your note: “Please state the peak location.” · its reply: “Peak 144 MPa at the spoke root”');

// F5: a run that waited in the queue says when it was submitted and when it started
const rows = [{ t: '2026-12-11T18:19:35', step: 'mcp', msg: 'submit_job' }, { t: '2026-12-11T18:19:35', step: 'queue', msg: "waiting for another part's run to finish" },
  { t: '2026-12-11T18:43:27', step: 'queue', msg: 'our turn, starting' }];
const g = runGroups(rows.map((r, i) => (i === 0 ? { ...r, msg: 'solve started from MCP submit_job' } : r)));
assert.equal(g.run, 1); assert.equal(g.runStart[1], '2026-12-11T18:19:35'); assert.equal(g.runBegan[1], '2026-12-11T18:43:27');
assert.equal(runGroups([{ t: 'a', step: 'mcp', msg: 'solve started' }]).runBegan[1], undefined, 'no queue wait: no second time');

// F6: a helper box used only inside an "and" region is not named as the result's place; a region a load uses is
const s6 = { regions: { TOPBOX: { box: [-1, -1, -1, 1, 1, 1] }, TEETH: { and: ['TOPBOX', { faces: [3] }] }, HUB: { faces: [4] } },
  bcs: [{ region: 'HUB', fix: 'all' }], loads: [{ type: 'force', region: 'TEETH', value: [0, 0, 1] }], probes: { vm_max: { region: 'ALL', field: 'S', comp: 'mises', reduce: 'max' } } };
assert.deepEqual(Object.keys(M.usedRegions(s6)).sort(), ['HUB', 'TEETH']);
assert.equal(M.nearestRegion(M.usedRegions(s6), [0, 0, 0]), null, 'TOPBOX is not named');

// F7: a displacement probe carries the viewer field, so selecting it colours the model by displacement
const s7 = { analysis: 'static', material: { E_MPa: 70000, nu: 0.33, yield_MPa: 276 }, mesh: { size_mm: 2 }, regions: {}, bcs: [], loads: [],
  probes: { umax: { region: 'ALL', field: 'U', comp: 'umag', reduce: 'max' }, top_s1: { region: 'ALL', field: 'S', comp: 's1', reduce: 'max' } } };
const t7 = M.buildTree(s7, { fields: [{ value: 'mises', label: 'Von Mises' }, { value: 'umag', label: 'Displacement' }] });
const find = (n, id) => (n.id === id ? n : (n.children || []).map((c) => find(c, id)).find(Boolean));
const root = Array.isArray(t7) ? { children: t7 } : t7;
assert.equal(find(root, 'probe/umax')?.field, 'umag');
assert.equal(find(root, 'probe/top_s1')?.field, undefined, 'no viewer field for s1: no field');
console.log('test_r48.mjs: all pass');
