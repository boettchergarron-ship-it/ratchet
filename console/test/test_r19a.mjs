// R19a: every run is one kind of thing. Run: node test_r19a.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';
import { runStatus, userWhy, meshLast } from '../static/runstatus.js';

const now = Date.parse('2026-12-14T12:10:00');
const iso = (m) => new Date(now - m * 60000).toISOString();
// 982: a queued run of ANY kind (solve, quick, mesh) names what it waits for in the short label, and Stop is the wait's cancel
for (const mode of ['full', 'coarse', 'mesh']) {
  const r = runStatus({ solve: { state: 'running', mode, at: iso(1), queued: true, queue: { part: 'bracket', head_min: 4 } }, status: { queue_state: 'queued' }, now });
  assert.equal(r.state, 'queued', mode);
  assert.match(r.short, /^Queued, waiting for part bracket · 1 min/, `${mode}: ${r.short}`);
}
// 895: the Mesh tree row never says "Not built yet" while a run is queued or running
const s = { ...M.defaultSetup({ bbox: [[0, 0, 0], [100, 20, 10]] }), mesh: { size_mm: 6, refine: 1.5 } };
const find = (nodes, id) => { for (const n of nodes) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };
const meshRow = (ctx) => find(M.buildTree(s, { facesCount: 6, props: { volume_mm3: 2e4 }, savedSetup: s, ...ctx }), 'mesh');
for (const [q, want] of [[false, 'running'], [true, 'queued']]) {
  const n = meshRow({ solve: { state: 'running', mode: 'mesh', queued: q } });
  assert.equal(n.state, want); assert.doesNotMatch(n.msg, /Not built yet/);
}
// 1007 / 1008: a failed mesh build keeps its reason as a sentence on the page (status text and tree), no file names or tags
const why = userWhy('Solver or mesher failed: [setup] material Aluminum 7075-T6 -> 7075-T6 | [setup] read clevis-tab | [cad] part.py failed');
assert.equal(why, 'The 3D model build failed.');
assert.equal(userWhy('The 3D model: part.py timed out after 120 s'), 'The 3D model: the 3D model build timed out after 120 s.');
assert.doesNotMatch(userWhy('[cad] part.py timed out after 120 s'), /\.py|\[/);
const last = meshLast({}, null, { state: 'failed', msg: 'Solver or mesher failed: [cad] part.py failed' });
assert.equal(last.text, 'Mesh build failed: The 3D model build failed');
const n = meshRow({ solve: { state: 'failed' }, meshRun: { state: 'failed', msg: 'Solver or mesher failed: [cad] part.py failed' } });
assert.equal(n.state, 'error'); assert.match(n.msg, /Mesh build failed: The 3D model build failed\./);
// a retry in progress is the active run: no ended record is said beside it
const retry = runStatus({ solve: { state: 'running', mode: 'mesh', at: iso(0.5) }, meshRun: { state: 'failed', msg: 'x' }, now });
assert.equal(retry.state, 'running'); assert.equal(retry.last, undefined);
// 990: every glyph the outline can draw for a run is in the status key
const html = readFileSync(new URL('../static/part.html', import.meta.url), 'utf8');
const key = html.match(/class="tst-legend"[^>]*>(.*?)<\/div>/s)[1];
const css = readFileSync(new URL('../static/fea.css', import.meta.url), 'utf8');
for (const st of ['running', 'queued', 'building']) {
  assert.ok(css.includes(`.tst-${st}::before`), `${st} has a glyph`);
  assert.ok(key.includes(`tst-${st}`), `status key lists ${st}`);
}
// 996: every run first takes the field being edited (the change event), then saves it, before it posts
const fea = readFileSync(new URL('../static/fea.js', import.meta.url), 'utf8');
const body = fea.slice(fea.indexOf('async function solve(mode)'), fea.indexOf('await post(', fea.indexOf('async function solve(mode)')));
assert.ok(body.indexOf("dispatchEvent(new Event('change'") > 0 && body.indexOf("dispatchEvent(new Event('change'") < body.indexOf('await save()'));
// 996 / 999: log wording names the kind; no internal file name in a build failure line
const srv = readFileSync(new URL('../server.py', import.meta.url), 'utf8');
assert.match(srv, /'mesh build' if mode == 'mesh' else 'solve'\} started from the console/);
assert.doesNotMatch(srv, /append_log\(pd, f"build failed/);
// 999: a failed STEP build is kept after a reload and offers Retry on the Geometry note
assert.match(fea, /__stepExp\?\.state === 'failed'[^]*data-step-retry/);
console.log('test_r19a ok');

// R19i: an engine refusal and a worker that was ended read as sentences, never as file names or exit codes
assert.equal(userWhy('Run refused before any solve (invalid setup or over the mesh node limit): [setup] material steel -> A36 | [setup] invalid setup.json: mesh.size_mm must be > 0'), 'Run refused before any solve (invalid setup or over the mesh node limit): invalid setup: mesh.size_mm must be > 0.');
assert.equal(userWhy('Solver or mesher failed: [setup] read p | [jobs] engine ended with unexpected exit code 15'), 'The solver ended unexpectedly: it was stopped from outside or crashed.');
