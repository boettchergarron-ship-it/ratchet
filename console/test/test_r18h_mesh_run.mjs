// R18h: a mesh build is a run of its own kind in the one run-status object. Run: node test_r18h_mesh_run.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as RS from '../static/runstatus.js';

const T0 = Date.parse('2026-12-16T10:00:00Z'), iso = (s) => new Date(T0 + s * 1000).toISOString();
const lastSolve = { state: 'done', mode: 'full', at: iso(0), end: iso(30) };
const mesh = { elements: 1467, nodes: 2951, at: iso(100), took_s: 8 };

// while it runs: kind mesh, its own words, no promise of results
const run = RS.runStatus({ solve: { state: 'running', mode: 'mesh', at: iso(95) }, status: {}, progress: { label: 'Starting the run', phase: 'mesh', started: iso(95), updated: iso(96) }, now: T0 + 98000 });
assert.equal(run.kind, 'mesh'); assert.equal(run.state, 'running'); assert.match(run.short, /^Building the mesh · 3 s/);
assert.match(run.long, /nothing is solved/); assert.doesNotMatch(run.long, /Results appear/);
assert.equal(RS.runStatus({ solve: { state: 'running', mode: 'full', at: iso(95) }, status: {}, now: T0 + 98000 }).kind, 'solve');

// ended: counts and seconds, said as a mesh build; the last solve is not overwritten (its record is untouched and says done)
const built = RS.runStatus({ solve: lastSolve, status: {}, mesh, now: T0 + 101000 });
assert.equal(built.state, 'none'); assert.equal(built.last.state, 'built');
assert.equal(built.last.text, 'Mesh built: 1,467 elements, 2,951 nodes in 8 s. Nothing was solved');
// a mesh older than the last solve is not "what just happened"; no mesh, no line
assert.equal(RS.runStatus({ solve: lastSolve, status: {}, mesh: { ...mesh, at: iso(10) } }).last, null);
assert.equal(RS.runStatus({ solve: lastSolve, status: {} }).last, null);
// no earlier solve at all (solve.json holds only the time estimates)
assert.equal(RS.runStatus({ solve: { took: { mesh: 8 } }, status: {}, mesh }).last.state, 'built');
// failed and stopped builds are mesh builds with their own record (bundle.mesh_run); the last solve's record stays what it was
const f = RS.runStatus({ solve: lastSolve, status: {}, mesh: null, meshRun: { state: 'failed', mode: 'mesh', at: iso(95), end: iso(99) } });
assert.equal(f.last.state, 'failed'); assert.equal(f.last.lead, 'Mesh build failed.');
const st = RS.runStatus({ solve: lastSolve, status: {}, meshRun: { state: 'stopped', mode: 'mesh', at: iso(95), end: iso(99) } });
assert.equal(st.last.state, 'stopped'); assert.equal(st.last.text, 'Mesh build stopped');
// a failed full solve is not a mesh failure
assert.equal(RS.runStatus({ solve: { state: 'failed', mode: 'full' }, status: {} }).last, null);

// the page reads it: status line, Details lead and the fast poll right after the build all use the one object
const rd = (f) => readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8');
assert.match(rd('fea.js'), /mesh: bundle\?\.mesh, meshRun: bundle\?\.mesh_run \}\)/); assert.match(rd('fea.js'), /rstat\(\)\.last/);
assert.match(rd('part.js'), /b\.mesh\?\.at/);
console.log('test_r18h_mesh_run: all passed');
// the engine's own label for a mesh-only run says "Mesh mesh:": the status drops the doubled word
const lab = RS.runStatus({ solve: { state: 'running', mode: 'mesh', at: iso(95) }, status: {}, progress: { label: 'Mesh mesh: building the mesh, step 3 of 3', phase: 'mesh', started: iso(95), updated: iso(96) }, now: T0 + 98000 });
assert.match(lab.short, /^Building the mesh, step 3 of 3 · 3 s/);
