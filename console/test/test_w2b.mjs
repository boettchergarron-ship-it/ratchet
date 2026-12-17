// W2b: one Needs-attention box (918), size from server data (Get it made), viz reload after a solve (939), build elapsed time (544). Run: node test_w2b.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as RS from '../static/runstatus.js';
import * as MK from '../static/make.js';
import * as ST from '../static/status.js';

const fea = readFileSync(new URL('../static/fea.js', import.meta.url), 'utf8');
const part = readFileSync(new URL('../static/part.js', import.meta.url), 'utf8');
const srv = readFileSync(new URL('../server.py', import.meta.url), 'utf8');

// 544: the build message shows elapsed time from the build's own start, never a promised duration
const T0 = Date.parse('2026-12-16T10:00:00Z');
assert.equal(RS.buildText({ state: 'running', at: '2026-12-16T10:00:00Z' }, T0 + 75000), 'Building the 3D model from your STEP file · 1 min 15 s');
assert.equal(RS.buildText({ state: 'running', at: '2026-12-16T10:00:00Z' }, T0 + 4000), 'Building the 3D model from your STEP file · 4 s');
assert.equal(RS.buildText({ state: 'running' }, T0), 'Building the 3D model from your STEP file', 'no start time: no number');
assert.doesNotMatch(fea, /about a minute/, 'no promised duration in the status line');
assert.match(fea, /RS\.buildText\(window\.__stepExp\)/);

// Get it made: the size comes from props.bbox, before any 3D view; the viewer is only the fallback
assert.equal(MK.sizeText({ bbox: [[0, 0, 0], [20, 10, 5]] }, null), '20 × 10 × 5 mm');
assert.equal(MK.sizeText({ bbox: [[-1, 0, 0], [17.04, 90, 40]] }, [1, 2, 3]), '18 × 90 × 40 mm', 'props win over the viewer');
assert.equal(MK.sizeText(null, [18.04, 90, 40]), '18 × 90 × 40 mm');
assert.equal(MK.sizeText({ bbox: null }, null), ''); assert.equal(MK.sizeText({}, [1, 2]), '');
assert.match(part, /sizeText\(b\.props, V\?\.dimMM\)/);

// 939: a solve rewrites viz/fine.json under the same name; a changed stamp reloads it, an unknown one never does
assert.equal(ST.vizStale(100, 200), true); assert.equal(ST.vizStale(100, 100), false);
assert.equal(ST.vizStale(undefined, 200), false); assert.equal(ST.vizStale(100, undefined), false);
assert.match(srv, /"viz_stamp"/);
assert.match(part, /vizStale\(vizLoadedStamp\[baseKey\]/);

// 918: one "Needs attention" box in Details: the lines are merged, the box is built once
assert.equal((fea.match(/class="warn fea-one"/g) || []).length, 1);
assert.doesNotMatch(fea, /openWhy\.map\(\(r\) => `<li class="warn">Needs attention/);
console.log('test_w2b ok');
