// Round-47 e2e findings, console side. Run: node test_r47.mjs
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';
import { logText } from '../static/status.js';

// F8: a new probe (Scope "No selection", region null) keeps no selection when its Field changes; a scoped probe keeps its scope
const base = { analysis: 'static', material: { E_MPa: 70000, nu: 0.33, yield_MPa: 276 }, mesh: { size_mm: 2 }, regions: { TOP: { faces: [3] } },
  bcs: [], loads: [], probes: { probe_1: { region: null, field: 'S', comp: 'mises', reduce: 'max' }, probe_2: { region: 'TOP', field: 'S', comp: 'mises', reduce: 'max' } } };
const s1 = M.setProp(base, 'probe/probe_1', 'field', 'U');
assert.equal(s1.probes.probe_1.region, null, 'an unscoped probe stays unscoped, not All bodies');
assert.equal(s1.probes.probe_1.field, 'U');
const s2 = M.setProp(base, 'probe/probe_2', 'field', 'U');
assert.equal(s2.probes.probe_2.region, 'TOP');
const s3 = M.setProp({ ...base, probes: { p: { field: 'S', comp: 'mises', reduce: 'max' } } }, 'probe/p', 'field', 'U');
assert.equal(s3.probes.p.region, 'ALL', 'a probe with no region key still defaults to the whole part');

// F11: the agent's reply_to_note line reads in user words in the Activity log, without the note id
assert.equal(logText('Agent applied Note n-001: Load changed to 2000 N'), 'Your AI applied your note: “Load changed to 2000 N”');
assert.equal(logText('Agent rejected Note n-012: out of scope'), 'Your AI rejected your note: “out of scope”');
console.log('test_r47.mjs: all pass');
