// Round-32 e2e findings, console side. Run: node test_r32.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

const part = readFileSync(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8'), app = readFileSync(new URL('./app.js', new URL('../static/', import.meta.url)), 'utf8');
const fea = readFileSync(new URL('./fea.js', new URL('../static/', import.meta.url)), 'utf8');

// F1: a run refused at the node limit reads as a mesh-size choice (node counts, coarser mesh.size_mm), never as a CAD-face fault
const msg = "Solver or mesher failed: [mesh] [fine] 1367227 nodes is over the node limit of 500000 (checked right after meshing, before any solve): raise mesh.size_mm to 2.5 mm (x), or lower mesh.refine";
// the solve record the server sends: code 'node_limit' and limit {level, nodes, cap, size_mm} from the engine's NODE_LIMIT fields
const nl = { state: 'failed', msg, code: 'node_limit', limit: { level: 'fine', nodes: 1367227, cap: 500000, size_mm: 2.5 } };
const lim = M.nodeLimit(nl);
assert.ok(lim);
assert.match(lim.why, /1,367,227 nodes, over the node limit of 500,000/);
assert.match(lim.next, new RegExp(`Element size ${nl.limit.size_mm} mm\\)`));
assert.doesNotMatch(lim.why + lim.next, /face|CAD/);
assert.equal(M.nodeLimit({ state: 'failed', msg: '[mesh] gmsh could not mesh the model (surface 5 self-intersects)' }), null);
assert.equal(M.nodeLimit({ state: 'failed', msg, code: 'node_limit' }), null, 'no limit fields, no reading');
assert.match(fea, /const lim = M\.nodeLimit\(s\);[\s\S]{0,900}?\n\s*if \(lim\) return \{ m, face: null, limit: true/);
assert.match(app, /const lim = nodeLimit\(\{ code: p\.solve_code, limit: p\.solve_limit \}\);/);
// the Mesh tree item names the node limit, not "The mesher failed."
const s = { analysis: 'static', material: { name: 'Al', E_MPa: 70000, nu: 0.33, yield_MPa: 276 }, mesh: { size_mm: 1.2 }, bcs: [], loads: [] };
const flat = (ns) => ns.flatMap((n) => [n, ...flat(n.children || [])]);
const failed = { state: 'failed', msg, rejected: true, code: 'node_limit', limit: nl.limit };
let t = flat(M.buildTree(s, { solve: failed, savedSetup: s }));
assert.match(t.find((n) => n.id === 'mesh').msg, /over the node limit/);

// F2: after a refused rerun with the earlier result kept, Solution Information carries the failure and the rows follow the kept result
const res = { analysis: 'static', sf: { value: 3, pass: true }, levels: { fine: { probes: {} } } };
t = flat(M.buildTree(s, { solve: failed, savedSetup: s, results: res, keptPrev: true, fields: [{ value: 'vm', label: 'Von Mises' }] }));
assert.equal(t.find((n) => n.id === 'solinfo').state, 'refused');   // r46 F1: this rerun was a node-limit refusal: Solution Information says refused
assert.equal(t.find((n) => n.id === 'result/vm').state, 'solved');
assert.equal(t.find((n) => n.id === 'solution').state, 'solved');
// without kept_prev a failed solve still marks the rows Not available
t = flat(M.buildTree(s, { solve: failed, savedSetup: s, results: res, fields: [{ value: 'vm', label: 'Von Mises' }] }));
assert.equal(t.find((n) => n.id === 'result/vm').state, 'na');
assert.match(fea, /keptPrev: !!bundle\?\.kept_prev/);

// F4: the topology constraint picker is hidden on modal, buckling and frame parts
assert.match(part, /\$\('toponote'\)\.hidden = isFrame\(b\) \|\| \(!!an && an !== 'static'\)/);

// F5: at the Report gate with no optimize run yet, Optimize stays Not started (it may come after the Report answer)
assert.match(part, /if \(g === 'optimize' && !evid\.optimize && GATES\[cur\] === 'report' && !finished\) \{ cls = 'todo'; txt = 'Not started'; \}/);
console.log('test_r32.mjs: all pass');
