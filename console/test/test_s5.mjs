// S5 (Details panel, outline items and inputs): one source for what Details says and does. Run: node test_s5.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';
import { qty } from '../static/numfmt.js';

const rows = (d) => d.groups.flatMap((g) => g.rows);
const row = (d, key) => rows(d).find((r) => r.key === key);
const fea = readFileSync(new URL('../static/fea.js', import.meta.url), 'utf8');
const partJs = readFileSync(new URL('../static/part.js', import.meta.url), 'utf8');
const base = () => ({ analysis: 'static', material: { name: 'Steel', E_MPa: 200000, nu: 0.3, yield_MPa: 250, density_t_mm3: 7.85e-9 }, mesh: { size_mm: 4 }, bcs: [], regions: {} });
const HOLES = [{ id: 7, d_mm: 14, d_txt: '14 mm', size: 'M12' }, { id: 9, d_mm: 8.4, d_txt: '8.4 mm', size: 'M8' }];

// UX-900 / 920 / 895: every outline item kind opens its own Details with no error, on a part with holes (Mesh threw "G is not defined")
{
  let s = base();
  s = M.insert(s, 'fixed', { faces: [1] }).setup;
  s = M.insert(s, 'force', { faces: [2] }).setup;
  s = M.insert(s, 'bolt', { faces: [7] }).setup;
  s = M.insert(s, 'face_sizing', { faces: [3] }).setup;
  s = M.insert(s, 'step', {}).setup;
  const ctx = { holes: HOLES, facesCount: 12, props: { volume_mm3: 20000, bbox: [[0, 0, 0], [10, 20, 100]] } };
  const ids = ['model', 'geometry', 'geometry/part', 'material', 'ns', 'connections', 'mesh', 'analysis', 'settings', 'supports', 'loads', 'solution', 'solinfo', 'bc/0', 'conn/0', 'mesh/local/0', 'step/0', 'step/1'];
  for (const id of ids) assert.doesNotThrow(() => M.details(s, id, ctx), `Details of ${id}`);
  const tree = M.outline ? null : null;
  const d = M.details(s, 'mesh', ctx);
  assert.equal(d.title, 'Mesh');
  assert.ok(row(d, 'mesh.size_mm'), 'Mesh has its Element size');
  assert.ok(d.groups.some((g) => /holes/i.test(g.title)), 'hole elements row group');
  // 962: before any solve a rough element count follows the size
  const est = row(d, 'mesh.estimate');
  assert.match(est.value, /^about [\d,]+$/);
  const big = row(M.details({ ...s, mesh: { size_mm: 2 } }, 'mesh', ctx), 'mesh.estimate').value;
  assert.ok(+big.replace(/\D/g, '') > +est.value.replace(/\D/g, ''), 'a smaller size gives more elements');
  assert.equal(row(M.details(s, 'mesh', { ...ctx, results: { levels: { fine: { elements: 5, nodes: 9 } } } }), 'mesh.estimate'), undefined, 'the real count replaces the estimate');
  // 758: the finer pass shows its resulting size
  assert.ok(Math.abs(row(d, 'mesh.fine_size').value - 4 / 1.5) < 1e-9);
  assert.match(row(d, 'mesh.refine').hint, /4 mm.*2\.67 mm/);
}

// UX-967: a new load lands in the load case last selected, even when another node is selected
{
  let s = base();
  s = M.insert(s, 'step', {}).setup; s = M.insert(s, 'step', {}).setup;   // Load case 1 and 2
  assert.ok(s.steps.length >= 2);
  const r = M.insert(s, 'force', { faces: [2], nodeId: 'supports', step: 0 });
  assert.equal(r.nodeId.split('/').slice(0, 2).join('/'), 'step/0', 'lands in Load case 1');
  const r2 = M.insert(s, 'force', { faces: [2], nodeId: 'step/1', step: 0 });
  assert.match(r2.nodeId, /^step\/1\//, 'the selected load case wins');
  assert.equal(M.details(r.setup, r.nodeId, {}).groups.flatMap((g) => g.rows).find((x) => x.key === 'stepName').label, 'Load case');
  assert.match(fea, /targetStep = \+m\[1\]/);
  assert.match(fea, /step: targetStep/);
}

// UX-385 / 918: the first empty required field of a new item
{
  const f = M.insert(base(), 'force', { faces: [2] });
  assert.equal(M.firstEmptyField(f.setup, f.nodeId), 'vector');
  const g = M.insert(base(), 'pressure', { faces: [2] });
  assert.equal(M.firstEmptyField(g.setup, g.nodeId), null, 'a pressure starts with a value');
  assert.equal(M.firstEmptyField(M.setProp(g.setup, g.nodeId, 'p_MPa', 0), g.nodeId), 'p_MPa');
  const filled = M.setProp(f.setup, f.nodeId, 'vector', [0, -5, 0]);
  assert.equal(M.firstEmptyField(filled, f.nodeId), null);
  const b = M.insert(base(), 'bolt', { faces: [7] });
  assert.equal(M.firstEmptyField(b.setup, b.nodeId), null, 'a bolt starts with its preload');
  const fs = M.insert(base(), 'face_sizing', { faces: [3] }).setup;
  assert.equal(M.firstEmptyField(fs, 'mesh/local/0'), null);
  fs.mesh.local[0].size_mm = 0;
  assert.equal(M.firstEmptyField(fs, 'mesh/local/0'), 'size_mm');
  // the value boxes come before Define By and Behavior
  const keys = rows(M.details(f.setup, f.nodeId, { facesCount: 4 })).map((r) => r.key);
  assert.ok(keys.indexOf('vector') < keys.indexOf('defineBy') && keys.indexOf('defineBy') < keys.indexOf('behavior'), keys.join());
  assert.match(fea, /focusFirstEmpty\(r\.nodeId\)/);
}

// UX-306 / 959: the bolt size against the hole, both numbers
{
  const s = base();
  const b = M.insert(s, 'bolt', { faces: [7] });
  let conn = M.setProp(b.setup, b.nodeId, 'thread', { faces: [7] });
  let d = M.details(conn, b.nodeId, { holes: HOLES, facesCount: 4 });
  assert.match(row(d, 'd_mm').hint, /Bolt Ø 8 mm is much smaller.*Ø 14 mm, Face 7/);
  assert.match(row(d, 'hole_d').value, /14 mm/);
  conn = M.setProp(b.setup, b.nodeId, 'thread', { faces: [9] });
  d = M.details(conn, b.nodeId, { holes: HOLES, facesCount: 4 });
  assert.match(row(d, 'd_mm').hint, /fits/);
  assert.equal(row(d, 'd_mm').warn, undefined);
  const tiny = M.setProp(conn, b.nodeId, 'd_mm', 10);
  assert.match(row(M.details(tiny, b.nodeId, { holes: HOLES, facesCount: 4 }), 'd_mm').hint, /Ø 10 mm does not fit.*Ø 8\.4 mm/);
  assert.equal(M.boltHoleFit({ d_mm: 8 }, s, { holes: HOLES }).hole, null, 'no picked hole: no claim');
}

// UX-960 / 906: plain words and a typical value for the preload
{
  const b = M.insert(base(), 'bolt', { faces: [7] });
  const d = M.details(b.setup, b.nodeId, { holes: [], facesCount: 4 });
  assert.match(row(d, 'preload_N').label, /Preload \(tightening force\)/);
  assert.match(row(d, 'preload_N').hint, /How hard the bolt is tightened.*M8.*16500 N/);
  assert.match(row(d, 'head').label, /Head side/);
  assert.match(row(d, 'thread').label, /Threaded hole/);
  assert.match(d.plain, /clamps two faces/);
}

// UX-633: a blocker names its load case when there are several
{
  let s = M.insert(base(), 'step', {}).setup; s = M.insert(s, 'step', {}).setup;
  const msgs = M.validate(s).map((m) => m.msg).filter((m) => /^No geometry selected/.test(m));
  s = M.insert(s, 'force', { faces: [], nodeId: 'step/1' }).setup;
  const m2 = M.validate(s).find((m) => /^No geometry selected .*Load/.test(m.msg));
  assert.match(m2.msg, /Load case 2, .*pick its face/);
  const single = M.validate(M.insert(base(), 'force', { faces: [] }).setup).find((m) => /^No geometry selected .*Load/.test(m.msg));
  assert.doesNotMatch(single.msg, /Load case/);
}

// UX-715 / 903: the number of load cases, and what Add load case does
{
  const plain = M.details(base(), 'settings', {});
  assert.match(row(plain, 'steps').value, /^1 /);
  let s = M.insert(M.insert(base(), 'force', { faces: [2] }).setup, 'step', {}).setup;
  const d = M.details(s, 'settings', {});
  assert.equal(row(d, 'loadcase.count').value, String(s.steps.length));
  const add = d.actions.find((a) => a.id === 'add-step');
  assert.match(add.hint, /new, separate load case/);
  assert.match(fea, /a\.hint \? ` title=/);
}

// UX-777 / 478: the required safety factor is editable from Analysis Settings and Static Structural, and the brief says where
{
  const ctx = { brief: { sf_required: 2.5 } };
  for (const id of ['settings', 'analysis']) {
    const r = row(M.details(base(), id, ctx), 'brief.sf_required');
    assert.equal(r.type, 'num'); assert.equal(r.value, 2.5);
  }
  assert.ok(row(M.details(base(), 'material', ctx), 'brief.sf_required') && row(M.details(base(), 'material', ctx), 'brief.process'));
  assert.match(partJs, /To change the material, process or required SF/);
}

// UX-299: the Materials tooltip names where the material came from
{
  const s = base(); s.material.name = 'Aluminum 7075-T6';
  assert.match(M.matSaysFrom(s, { brief: { material: 'Aluminum 6061-T6' } }), /set on this page.*6061-T6/);
  assert.match(M.matSaysFrom(s, { brief: { material: 'Aluminum 7075-T6' } }), /New part form/);
  assert.doesNotMatch(M.matSaysFrom(s, { brief: { material: 'Aluminum 6061-T6' } }), /you chose in the New part form/);
}

// UX-755: Excluded regions says what to type; UX-847: density names its family
{
  const s = base(); s.regions = { fixed_end: { faces: [1] } };
  assert.match(row(M.details(s, 'criteria', {}), 'criteria.exclude').hint, /for example fixed_end/);
  assert.match(row(M.details(s, 'material', {}), 'material.density_t_mm3').hint, /g with g\/cm³.*lb with lb\/in³/);
}

// UX-619 / 921 / 510: commit on input, one number format, a typed 2.0 stays 2.0, no 499.9998
{
  assert.match(fea, /LIVE = new Set\(\['num', 'int', 'vec3', 'text'\]\)/);
  assert.match(fea, /renderDetails\(af\)/, 'a live edit refreshes the status lines and the Push button');
  assert.match(fea, /typedTxt\.set\(`\$\{sel\}\|\$\{k\}`/);
  assert.match(fea, /toPrecision\(12\)/, 'the pushed components keep the typed size');
  // the one rule, on its own: 500 lbf stored as N and read back
  // (behaviour, through numfmt.js: the displayed rule is its 4 significant figures, no float noise, never -0)
  const k = 1 / 4.4482216152605, f = (v) => qty(v * k);
  assert.equal(f(2224.11), '500');
  assert.equal(f(-2224.1108076), '-500');
  assert.equal(qty(0.0975437), '0.09754', 'a converted density reads 4 figures');
  assert.equal(qty(1234567.8), '1,235,000');
  assert.equal(qty(-1e-17), '-1e-17', 'tiny values read in scientific notation');
  assert.equal(qty(-0), '0');
}

// UX-631 / 940: one rule for how a face is saved; one message for a Force with no face
{
  assert.match(fea, /then Apply\. A face ticked in the Geometry list in Details is saved at once/);
  assert.doesNotMatch(fea, /Force added with no face and zero magnitude/);
}

// UX-178: Display > Mesh is off, with its reason, until a mesh exists
{
  assert.match(partJs, /function syncMeshBtn\(\)/);
  assert.match(partJs, /b\.disabled = !has/);
  assert.match(partJs, /No mesh yet: a solve builds it/);
}
console.log('PASS test_s5.mjs');
