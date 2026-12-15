// Hand-worked checks for the hole-based bolt/pin helpers in fea-model.js
import assert from 'node:assert/strict';
import * as M from '../static/fea-model.js';

// size from hole diameter: largest M size that fits (8.4 -> M8, 9 -> M8, 7.9 -> M6, 2.9 -> none)
assert.equal(M.boltSizeFor(8.4), 'M8');
assert.equal(M.boltSizeFor(8), 'M8');
assert.equal(M.boltSizeFor(9), 'M8');
assert.equal(M.boltSizeFor(7.9), 'M6');
assert.equal(M.boltSizeFor(36.5), 'M36');
assert.equal(M.boltSizeFor(2.9), null);

// default preload: 0.75 * 600 * As, rounded to 100 N. M8: 450 * 36.6 = 16470 -> 16500. M6: 450 * 20.1 = 9045 -> 9000
assert.equal(M.boltPreloadFor('M8'), 16500);
assert.equal(M.boltPreloadFor('M6'), 9000);
assert.equal(M.boltPreloadFor('M7'), null);

// torque to preload: F = T / (K d) = 20 N m / (0.2 * 8 mm) = 12500 N
assert.equal(M.boltPreloadFromTorque(20, 8), 12500);

// seat region: plane on the axis at `at` inside a cylinder; body key only for mating bodies
assert.deepEqual(M.seatRegion('z', 20, [20, 20, 20], 6.4, 'UPPER'), {
  and: [{ plane: { axis: 'z', at: 20 } }, { cylinder: { center: [20, 20, 20], axis: 'z', radius: 6.4, inside: true } }],
  body: 'UPPER',
});
assert.equal('body' in M.seatRegion('z', 0, [20, 20, 0], 6.4, 'PART'), false);

const base = () => ({ regions: {}, connections: [] });
const ends = [{ at: 20, body: 'UPPER' }, { at: 0 }];
const bolt = { kind: 'bolt', size: 'M8', d_mm: 8, axis: 'z', center: [20, 20, 5], ends };

// bolt: head side = first end, cylinder radius 0.8 d = 6.4, preload from the table
{
  const input = base();
  const r = M.addFastener(input, bolt);
  assert.equal(r.nodeId, 'conn/0');
  assert.deepEqual(r.setup.connections[0], { name: 'M8', type: 'bolt', head: 'M8_HEAD', thread: 'M8_NUT', d_mm: 8, preload_N: 16500, E_MPa: 200000 });
  assert.deepEqual(r.setup.regions.M8_HEAD, M.seatRegion('z', 20, [20, 20, 20], 6.4, 'UPPER'));
  assert.deepEqual(r.setup.regions.M8_NUT, M.seatRegion('z', 0, [20, 20, 0], 6.4, undefined));
  assert.deepEqual(input, base(), 'input setup is not mutated');
}

// flip swaps head and nut sides
{
  const r = M.addFastener(base(), { ...bolt, flip: true });
  assert.deepEqual(r.setup.regions.M8_HEAD, M.seatRegion('z', 0, [20, 20, 0], 6.4, undefined));
  assert.deepEqual(r.setup.regions.M8_NUT, M.seatRegion('z', 20, [20, 20, 20], 6.4, 'UPPER'));
  assert.equal(r.setup.connections[0].head, 'M8_HEAD');
}

// a second M8 gets the next free name and keeps the old one
{
  const r1 = M.addFastener(base(), bolt);
  const r2 = M.addFastener(r1.setup, bolt);
  assert.equal(r2.setup.connections[1].name, 'M8 1');
  assert.equal(r2.setup.connections[1].head, 'M8_HEAD 2');
  assert.equal(r2.nodeId, 'conn/1');
}

// explicit preload wins over the table
{
  const r = M.addFastener(base(), { ...bolt, preload_N: 12000 });
  assert.equal(r.setup.connections[0].preload_N, 12000);
}

// pin: two outer faces as a and b, dofs and k as the insert case uses them
{
  const r = M.addFastener(base(), { kind: 'pin', d_mm: 6, axis: 'z', center: [5, 5, 5], ends: [{ at: 10 }, { at: 0 }] });
  const p = r.setup.connections[0];
  assert.equal(p.type, 'pin');
  assert.equal(p.a, 'PIN_END1');
  assert.equal(p.b, 'PIN_END2');
  assert.deepEqual(p.dofs, [1, 2, 3]);
  assert.equal(p.k_N_per_mm, null);
  assert.deepEqual(r.setup.regions.PIN_END1, M.seatRegion('z', 10, [5, 5, 10], 4.8, undefined));
  // deleting the pin takes its two regions with it: no orphan PIN_END1 / PIN_END2 left in the setup
  const del = M.remove(r.setup, 'conn/0');
  assert.ok(!del.error);
  assert.equal(del.setup.connections.length, 0);
  assert.ok(!('PIN_END1' in del.setup.regions) && !('PIN_END2' in del.setup.regions));
  // a region another item still uses stays
  const kept = M.addFastener(base(), { kind: 'pin', d_mm: 6, axis: 'z', center: [5, 5, 5], ends: [{ at: 10 }, { at: 0 }] }).setup;
  kept.connections.push({ name: 'Other', type: 'contact', a: 'PIN_END1', b: 'PIN_END2', friction: 0, stiffness: null });
  const k2 = M.remove(kept, 'conn/0').setup;
  assert.ok('PIN_END1' in k2.regions);
}

// hole from a clicked wall: a 9 mm hole (R 4.5) through PART z 0..10 and UPPER z 10..20, 8 facets, rings of outer radius 10
function holeMesh({ bottomRing = true } = {}) {
  const V = [], TR = [], FI = [], TB = [];
  const add = (x, y, z) => { V.push(x, y, z); return V.length / 3 - 1; };
  const N = 8, cx = 20, cy = 20;
  const at = (r, i, z) => add(cx + r * Math.cos((2 * Math.PI * i) / N), cy + r * Math.sin((2 * Math.PI * i) / N), z);
  const quad = (a, b, c, d, fid, body) => { TR.push(a, b, c, a, c, d); FI.push(fid, fid); TB.push(body, body); };
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const r0 = at(4.5, i, 0), r1 = at(4.5, j, 0), r10 = at(4.5, j, 10), r10b = at(4.5, i, 10);
    quad(r0, r1, r10, r10b, 7, -1);
    const s0 = at(4.5, i, 10), s1 = at(4.5, j, 10), s20 = at(4.5, j, 20), s20b = at(4.5, i, 20);
    quad(s0, s1, s20, s20b, 8, 0);
    if (bottomRing) quad(r0, r1, at(10, j, 0), at(10, i, 0), 5, -1);
    quad(s20b, s20, at(10, j, 20), at(10, i, 20), 3, 0);
  }
  return { vertices: V, triangles: TR, face_ids: FI, tri_body: TB, bodies: ['UPPER'] };
}
{
  const h = M.holeFromMesh(holeMesh(), 7);
  assert.equal(h.ok, true);
  assert.equal(h.axis, 'z');
  assert.equal(h.d_mm, 9);
  assert.equal(h.grip_mm, 20);
  assert.equal(h.size, 'M8');
  assert.deepEqual(h.center, [20, 20, 0]);
  assert.deepEqual(h.ends, [{ at: 20, body: 'UPPER' }, { at: 0, body: 'PART' }]);
  // clicking the other body's wall gives the same stack
  assert.deepEqual(M.holeFromMesh(holeMesh(), 8).ends, h.ends);
  // the plan from the hole adds a bolt with the schema fields and the M8 preload
  const r = M.addFastener({ regions: {}, connections: [] }, { kind: 'bolt', size: h.size, d_mm: h.d_mm, axis: h.axis, center: h.center, ends: h.ends });
  assert.equal(r.setup.connections[0].preload_N, 16500);
  assert.equal(r.setup.regions.M8_HEAD.body, 'UPPER');
  // a missing face, and a face that is not a hole
  assert.match(M.holeFromMesh(holeMesh(), 99).error, /No face picked/);
  assert.match(M.holeFromMesh(holeMesh(), 5).error, /Not a hole/);
  // no flat ring at the bottom: the nut has nothing to sit on
  assert.match(M.holeFromMesh(holeMesh({ bottomRing: false }), 7).error, /No flat face at one end/);
}

// a clicked mating-body triangle (no face id): its curved neighbours give the wall, same result as the face id
{
  const data = holeMesh();
  const wall = data.face_ids.indexOf(7), flat = data.face_ids.indexOf(5);
  const h = M.holeFromTriangle(data, wall);
  assert.equal(h.ok, true);
  assert.equal(h.d_mm, 9);
  assert.deepEqual(h.ends, [{ at: 20, body: 'UPPER' }, { at: 0, body: 'PART' }]);
  assert.match(M.holeFromTriangle(data, flat).error, /flat/);
  assert.match(M.holeFromTriangle(data, -1).error, /No face picked/);
}

{
  // flip swaps head and thread; a pin is not flipped; the bolt short form shows size, preload and derived torque
  const base = { regions: {}, connections: [] };
  const made = M.addFastener(base, { kind: 'bolt', size: 'M8', d_mm: 8, axis: 'z', center: [20, 20, 0], ends: [{ at: 20, body: 'UPPER' }, { at: 0, body: 'PART' }] }).setup;
  const flipped = M.flipBoltHead(made, 'conn/0').setup;
  assert.equal(flipped.connections[0].head, made.connections[0].thread);
  assert.equal(flipped.connections[0].thread, made.connections[0].head);
  assert.equal(M.flipBoltHead(made, 'conn/0').setup.connections[0].head, made.connections[0].thread);
  assert.deepEqual(M.flipBoltHead(made, 'bc/0').setup, made);
  const d = M.details(made, 'conn/0', {});
  const rows = d.groups.flatMap((g) => g.rows);
  assert.equal(rows.find((r) => r.key === 'size').value, 'M8');
  assert.equal(rows.find((r) => r.key === 'preload_N').value, 16500);
  // 0.2 * 16500 N * 8 mm = 26400 N mm = 26.4 N m
  assert.equal(rows.find((r) => r.key === 'torque_Nm').value, 26.4);
  assert.equal(d.groups.find((g) => g.title === 'Advanced').rows.length, 1);   // head and thread moved to Properties (UX-142)
  assert.ok(d.actions.some((a) => a.id === 'flip' && a.label === 'Flip head side'));
}

{
  // a pin name may not hold "/" (the server rejects it): the first pin is named "Pin"
  const pinned = M.addFastener({ regions: {}, connections: [] }, { kind: 'pin', d_mm: 8, axis: 'z', center: [20, 20, 0], ends: [{ at: 20, body: 'UPPER' }, { at: 0, body: 'PART' }] }).setup;
  assert.equal(pinned.connections[0].name, 'Pin');
  assert.ok(!/[\/\\,=\n\t]/.test(pinned.connections[0].name));
}

// a clicked mating face becomes a patch on its body: a flat ring is plane + box, a hole wall is cylinder + box; the Part is refused
{
  const data = holeMesh();
  const top = data.face_ids.indexOf(3), wall = data.face_ids.indexOf(8), part = data.face_ids.indexOf(7);
  const f = M.mateFaceOf(data, top);
  assert.equal(f.ok, true);
  assert.equal(f.body, 'UPPER');
  assert.equal(f.tris.length, 16);
  assert.deepEqual(f.region.and[0], { plane: { axis: 'z', at: 20 } });
  assert.equal(f.region.body, 'UPPER');
  const w = M.mateFaceOf(data, wall);
  assert.equal(w.ok, true);
  assert.equal(w.tris.length, 16);
  assert.deepEqual(w.region.and[0].cylinder.axis, 'z');
  assert.equal(w.region.and[0].cylinder.radius, 4.5);
  assert.deepEqual(w.region.and[1], { box: { z: [10, 20] } });
  assert.equal(M.mateFaceOf(data, part).ok, false);
  // one patch is its region; several on one body are an "or" tagged with the body; two bodies cannot be applied together
  assert.deepEqual(M.mateScope([f]), f.region);
  const both = M.mateScope([f, w]);
  assert.equal(both.body, 'UPPER');
  assert.equal(both.or.length, 2);
  assert.ok(!('body' in both.or[0]));
  assert.equal(M.mateScope([f, { ...w, body: 'LOWER' }]), null);
  // a bonded partner set from the pick is a plain region object in the setup
  const s2 = M.setProp({ regions: {}, connections: [{ name: 'B', type: 'bonded', a: 'ALL', b: null }] }, 'conn/0', 'b', f.region);
  assert.deepEqual(s2.connections[0].b, f.region);
}

console.log('fastener plan checks passed');
