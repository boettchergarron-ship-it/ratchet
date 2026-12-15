import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { logText, revStale, engineWords, notProven, stopOf, meshPassLine, stopReasonOf, singularAt } from '../static/status.js';

// F7: results of the current geometry are not "an earlier revision" once their analysis job is done
const R = { pass: true, sf: { value: 3.2 } };
assert.equal(revStale({ gate: 'analysis', state: 'done' }, R), false);
assert.equal(revStale({ gate: 'analysis', state: 'running' }, R), true);
assert.equal(revStale({ gate: 'analysis', state: 'failed' }, { pass: false }), false);
assert.equal(revStale({ gate: 'setup', state: 'done' }, R), true);
assert.equal(revStale({ gate: 'report', state: 'done' }, R), false);

// F11: the upload line does not claim the upload page (a curl PUT logs the same line); the byte count is dropped, the body name kept
assert.equal(logText('STEP uploaded over MCP (18974 bytes)'), 'STEP uploaded');
assert.equal(logText('STEP uploaded over MCP (85107 bytes) as mating part SHAFT'), 'STEP uploaded as mating part SHAFT');  // r13 F6
assert.equal(logText('STEP uploaded over MCP (9 bytes) as mating part PLATE'), 'STEP uploaded as mating part PLATE');
assert.equal(logText('STEP uploaded (18974 bytes)'), 'STEP uploaded');  // r15 F11 neutral line
assert.equal(logText('STEP uploaded (9 bytes) as mating part PLATE'), 'STEP uploaded as mating part PLATE');

// Brake 18: the upload-time CAD line has no "mass n/a" in the feed (no material set yet)
const cad = 'cad/part.step written: 1 solid(s), volume 1.2e+04 mm3, mass n/a';
assert.equal(logText(cad), 'CAD model built: 1 solid');
assert.doesNotMatch(logText(cad), /n\/a|mass/);

// r3 F10: the FDM layer line is the layer safety factor, never "fatigue"; with criteria.exclude vm_max is not the verdict stress
const lay = engineWords('Layer strength (build direction [1.0, 0.0, 0.0], Z 19.0 MPa, shear 10.97 MPa): n_min 2.924 at node 18146 [1, 2, 3]');
assert.match(lay, /: layer safety factor 2\.924/); assert.doesNotMatch(lay, /fatigue/);
assert.match(logText('fdm layer n_min 2.924 at node 18146 (required 2) PASS'), /^Layer safety factor/);
assert.match(engineWords('| vm_max | 55.67 | 61.55 |', 'peak von Mises (all regions)'), /peak von Mises \(all regions\)/);
assert.match(engineWords('| vm_max | 1 | 2 |'), /verdict stress/);
// r7 F12: a user probe's unit comes from its field in setup.probes, not its name
assert.equal(logText('[fine] vm_max=52.25 top_syy=13.04 pad_uz=-0.06003', '', { top_syy: { field: 'S' }, pad_uz: { field: 'U' } }), 'Fine mesh: verdict stress 52.25 MPa, top syy 13.04 MPa, pad uz -0.06003 mm');
assert.equal(logText('[fine] top_syy=13.04'), 'Fine mesh: top syy 13.04');  // no setup given: no unit guessed

console.log('PASS test_status.mjs');

// r5 F4 / F25: one MCP submit is one run, however many engine "read" lines it logs (a refused mesh, the topology stages)
{
  const { runGroups } = await import('../static/status.js');
  const L = (t, step, msg) => ({ t: `2026-01-01T00:${t}:00Z`, step, msg });
  const rows = [L('27', 'mcp', 'job submitted over MCP'), L('27', 'setup', 'read setup.json'), L('28', 'mesh', 'x'), L('29', 'console', 'Run refused: node limit'),
    L('33', 'mcp', 'job submitted over MCP'), L('33', 'setup', 'read setup.json'), L('35', 'setup', 'read setup.json'),
    L('40', 'mcp', 'topology job submitted over MCP (profile_2d)'), L('40', 'setup', 'read setup.json'), L('42', 'setup', 'read setup.json'), L('44', 'setup', 'read built.json')];
  const g = runGroups(rows);
  assert.deepEqual(g.runNo, [1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3]);
  assert.equal(g.run, 3);
  // agent runs from before submits were logged: each engine read still opens its own run
  assert.deepEqual(runGroups([L('01', 'setup', 'read a'), L('02', 'setup', 'read b')]).runNo, [1, 2]);
}

// r5 F11: with criteria.exclude the log names vm_max the peak over the part; the judged verdict change is the verdict stress
{
  const { logText: lt } = await import('../static/status.js');
  assert.equal(lt('[fine] vm_max=30.45 vm_away=14.28', 'peak von Mises (all regions)'), 'Fine mesh: peak von Mises (all regions) 30.45 MPa, vm away 14.28 MPa');
  assert.match(lt('[fine] vm_max=30.45'), /verdict stress 30\.45 MPa/);
  assert.match(lt('coarse->fine verdict +2.11% pad_ux -0.40% Converged', 'peak von Mises (all regions)'), /verdict stress \+2\.11%/);
}
// r8 F17: the engine's SF log line names the verdict stress outside the excluded zones, as job_results and the header do
assert.equal(logText('SF 3.51 (required 1.5, criteria stress vm_max outside BORE 143.2 MPa @ step static) PASS', 'peak von Mises (all regions)'), 'Safety factor 3.51 (required 1.5, verdict stress (outside BORE) 143.2 MPa @ step static): PASS');
assert.equal(logText('SF 2.05 (required 2, criteria stress vm_max 121.7 MPa) PASS'), 'Safety factor 2.05 (required 2, verdict stress 121.7 MPa): PASS');

// r11 F1: a finished run below its required SF shows a failed badge on the home row, not "Done" (any state, as the Below SF chip counts it)
{
  const app = readFileSync(new URL('./app.js', new URL('../static/', import.meta.url)), 'utf8');
  assert.match(app, /p\.sf_pass === false && \(p\.state === 'failed' \|\| isBelow\(p\)\) \? `Below SF/);
  assert.match(app, /\/\^\(Below SF\|Fail\) \\\(\/\.test\(bt\) \? 'b-failed'/);
}

// Round 2 Q2/Q3: the unproven first line, the engine's refinement line, and the singular-point label come from the result alone
{
  const mp = { run: 2, max: 3, proven: false, stop: 'node_limit', stop_reason: 'the next pass (element size 1.78 mm) would need about 32,346 nodes, over the node limit of 15,000', passes: [{ fine_mm: 4 }, { fine_mm: 2.667 }] };
  const r = { converged: false, mesh_passes: mp };
  assert.equal(notProven(stopOf(r)), 'Not proven yet: node limit reached');
  assert.equal(notProven(stopOf({ converged: false })), 'Not proven yet: refine the mesh');
  assert.equal(meshPassLine(r), 'Refined by the engine: 2 of 3 passes, element size 4 mm, then 2.67 mm.');
  assert.equal(meshPassLine({ converged: false }), '');
  assert.equal(stopReasonOf(r), mp.stop_reason);
  assert.equal(stopReasonOf({ mesh_passes: { ...mp, proven: true } }), '');
  const at = { connection: 'M8', connection_region: 'M8_HEAD' };
  const res = { converged: false, sf: { pass: false, at } };
  const su = { connections: [{ name: 'M8', type: 'bolt', head: 'M8_HEAD', thread: 'M8_THREAD' }] };
  const s = singularAt(res, su);
  assert.equal(s.label, 'singular point at bolt head M8'); assert.equal(s.raw, 'M8_HEAD');
  assert.equal(singularAt({ ...res, sf: { pass: false, at: { ...at, connection_region: 'M8_THREAD' } } }, su).label, 'singular point at bolt thread M8');
  assert.equal(singularAt(res, { ...su, connections: [{ name: 'M8', type: 'bonded' }] }).label, 'singular point at bonded joint M8');
  assert.equal(singularAt(res, { ...su, criteria: { exclude: ['M8_HEAD'] } }), null);   // already excluded: no button
  assert.equal(singularAt({ converged: true, sf: { pass: true, at } }, su), null);       // proven pass: nothing to say
  assert.equal(singularAt({ converged: false, sf: { at: { connection: 'M8' } } }, su), null);   // no region to exclude
  assert.equal(singularAt(res, { ...su, connections: [] }).label, 'singular point at connection M8');
}
