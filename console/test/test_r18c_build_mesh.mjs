// R18c (UX-879): Build mesh, the mesh-only action. Run: node test_r18c_build_mesh.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

const find = (nodes, id) => { for (const n of nodes) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };
const rows = (d) => d.groups.flatMap((g) => g.rows.map((r) => [g.title, r.key, r.label, r.value]));
const s = { ...M.defaultSetup({ bbox: [[0, 0, 0], [100, 20, 10]] }), mesh: { size_mm: 6, refine: 1.5 } };
const props = { volume_mm3: 20000 };
const mesh = { elements: 706, nodes: 1467, size_mm: 6, mesh: { size_mm: 6, refine: 1.5, curvature_pts: 0 }, inverted: 0, mesh_quality: { elements: 706, quality_min: 0.31, quality_mean: 0.72, wall_mm: 10, wall_elements: 1.67, thin_wall: true } };

// 1. the action is on Mesh Details, one id, its label follows the mesh and the last mesh run

{
  const a = (ctx) => M.buildMeshAction(ctx);
  assert.equal(a({}).label, 'Build mesh', 'no mesh yet');
  assert.equal(a({ mesh }).label, 'Build mesh', 'built and current: same short ribbon label, the hint says it is current'); assert.match(a({ mesh }).hint, /current/);
  assert.equal(a({ mesh, meshStale: true }).label, 'Rebuild mesh', 'the mesh settings changed since the build');
  assert.equal(a({ solve: { mode: 'mesh', state: 'running' } }).label, 'Building mesh…', 'running');
  assert.equal(a({ solve: { mode: 'mesh', state: 'failed' } }).label, 'Retry build mesh', 'failed run');
  assert.equal(a({ solve: { mode: 'mesh', state: 'stopped' } }).label, 'Retry build mesh', 'stopped run');
  assert.equal(a({ solve: { mode: 'full', state: 'failed' } }).label, 'Build mesh', 'a failed solve is not a failed mesh build');
  assert.equal(a({}).id, 'build-mesh');
}

// 2. Mesh Details: the estimate until a mesh exists, then the real counts and quality facts (no estimate beside them)
{
  const get = M.details;
  const before = get(s, 'mesh', { props });
  assert.ok(rows(before).some((r) => r[1] === 'mesh.estimate'), 'estimate before any mesh');
  assert.ok(before.actions.some((x) => x.id === 'build-mesh'), 'Build mesh on Mesh Details');
  const after = get(s, 'mesh', { props, mesh });
  const r = Object.fromEntries(rows(after).map((x) => [x[1], x[3]]));
  assert.equal(r['mesh.elements'], 706); assert.equal(r['mesh.nodes'], 1467);
  assert.equal(r['mesh.q_min'], 0.31); assert.equal(r['mesh.q_mean'], 0.72);
  assert.match(r['mesh.wall'], /1\.67.*thin/);
  assert.ok(!('mesh.estimate' in r), 'the estimate goes once a real mesh exists');
  assert.ok(rows(after).some((x) => /built mesh, nothing solved/.test(x[0])), 'the group says no solve happened');
}

// 3. the tree: Not built before, built after, stale when the size changed
{
  const saved = { ...s };
  const st = (ctx, setup = s) => find(M.buildTree(setup, { savedSetup: saved, facesCount: 6, props, ...ctx }), 'mesh').state;
  assert.equal(st({}), 'notbuilt');
  assert.notEqual(st({ mesh }), 'notbuilt', 'a built mesh is not "Not built"');
  assert.notEqual(st({ mesh }), 'stale');
  assert.equal(st({ mesh }, { ...s, mesh: { ...s.mesh, size_mm: 4 } }), 'stale', 'the element size changed after the build');
  assert.equal(M.meshKeyOf({ size_mm: 6, refine: 1.5 }), M.meshKeyOf({ size_mm: 6, refine: 9, curvature_pts: 0, local: [] }), 'refine only affects the check pass, not this mesh');
  assert.notEqual(M.meshKeyOf({ size_mm: 6 }), M.meshKeyOf({ size_mm: 6, local: [{ faces: [1], size_mm: 2 }] }));
}

// 4. no 3D model: the wiring offers the action only through the one solve gate, and the ribbon button exists
{
  const fea = readFileSync(new URL('../static/fea.js', import.meta.url), 'utf8'), html = readFileSync(new URL('../static/part.html', import.meta.url), 'utf8');
  assert.match(html, /id="fea-mesh-btn"/, 'Build mesh in the Mesh ribbon group');
  assert.match(fea, /askSolve\('mesh'\)/, 'both entry points go through askSolve (same refusals as a solve)');
  assert.match(fea, /set\('fea-mesh-btn', !!meshWhy\(\)/, 'the ribbon button is off for the mesh reasons only (R18g)');
  assert.match(fea, /const why = \(mode === 'mesh' \? meshWhy\(\) : solveWhy\(\)\)/, 'the click is refused by the same rule that turns the button off');
  const mw = fea.slice(fea.indexOf('const meshWhy'), fea.indexOf('const meshWhy') + 900);
  assert.ok(!/setupGaps|solveReasons|\.blocked/.test(mw), 'no load, support or saved-setup reason switches Build mesh off (R18g)');
  assert.match(mw, /noModel\(\)/, 'a 3D model is still needed'); assert.match(mw, /nodeId\)\.startsWith\('mesh'\)/, 'bad mesh settings still switch it off');
  // R18g: the built mesh is its own view; the run status says "meshing" for it, never "mesh mesh"
  const RS = await import('../static/runstatus.js');
  assert.equal(RS.stepText({ step: 'mesh', level: 'mesh' }), 'meshing');
  assert.equal(RS.stepText({ step: 'mesh', level: 'coarse' }), 'meshing, coarse mesh');
  const part = readFileSync(new URL('../static/part.js', import.meta.url), 'utf8');
  assert.match(part, /VIEW_PRIO = \{[^}]*mesh: 1\.5/); assert.match(part, /VLABEL = \{[^}]*mesh: 'Built mesh/);
  // R18g: "In this step since" (agent step) reads the one clock text and ticks with the one clock, not its own 30 s minutes timer
  assert.match(part, /import \{[^}]*dur as durTxt, since as sinceText[^}]*\} from '\.\/runstatus\.js'/);
  assert.match(part, /startClock\(\(\) => document\.querySelectorAll\('\[data-since\]'\)/);
  assert.ok(!/setInterval\([^\n]*data-since/.test(part) && !/const durTxt =/.test(part), 'no second clock or duration text in part.js');
}
console.log('PASS test_r18c_build_mesh.mjs');
