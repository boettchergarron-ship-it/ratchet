// R18b: one number format, one sentence per outline-item state. Run: node test_r18b.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';
import { qty, sig4, coord, DISPLAY_SIG } from '../static/numfmt.js';

// the number rule: at most 4 significant figures, never padded, no float noise, no -0
assert.equal(DISPLAY_SIG, 4);
assert.equal(qty(0.0975437), '0.09754');
assert.equal(qty(0.1702), '0.1702');
assert.equal(qty(0.17021234), '0.1702');
assert.equal(qty(2.7), '2.7');
assert.equal(qty(7.850000000000001), '7.85');
assert.equal(qty(10730.4), '10,730');
assert.equal(qty(0), '0');
assert.equal(qty(-1e-12 * 0), '0');
assert.equal(qty(6.59957e-5), '6.6e-5');
assert.equal(sig4(499.99998), 500);

// Details: a converted Density (g/cm3 to lb/in3) reads with the same rule as every other row
const setup = { analysis: 'static', material: { name: 'Steel', E_MPa: 200000, nu: 0.3, yield_MPa: 250, density_t_mm3: 2.7e-9 }, mesh: { size_mm: 5 }, bcs: [], loads: [] };
const fea = readFileSync(new URL('../static/fea.js', import.meta.url), 'utf8');
assert.match(fea, /const sigFor = \(u\) => \(u\.k !== 1 \? DISPLAY_SIG : 7\)/, 'a converted input is shown at the display rule');
assert.doesNotMatch(fea, /sigFor = \(u\) => \(u\.k !== 1 \? 6/, 'no 6-figure converted value');
const lbin3 = 2.7e-9 * 1e9 * 0.036127292;
assert.equal(qty(lbin3), '0.09754');

// one sentence per state: the outline note and the Details sentence are the same string
const two = { ...setup, steps: [{ name: 'Load case 1', loads: [{ type: 'force', region: { faces: [1] }, force: [0, 0, -100] }] }, { name: 'Load case 2', loads: [] }], bcs: [{ name: 'Fixed', type: 'fixed', region: { faces: [2] }, dofs: [1, 2, 3] }] };
const tree = M.buildTree(two, { facesCount: 6 });
const flat = (n) => [n, ...(n.children || []).flatMap(flat)];
const node = flat({ children: Array.isArray(tree) ? tree : tree.children || [tree] }).find((n) => n.id === 'step/1');
assert.ok(node?.msg, 'the empty load case has an outline note');
const det = M.validate(two).find((v) => v.nodeId === 'step/1');
assert.ok(det, 'the empty load case has a Details sentence');
assert.equal(node.msg, det.msg, 'outline note and Details sentence are one string');
assert.equal(node.msg, M.STATE_TEXT.emptyCase('Load case 2'));
assert.match(node.msg, /Load case 2" has no load/);

// a load case whose load has no face says so by the same function
const noface = { ...two, steps: [two.steps[0], { name: 'Load case 2', loads: [{ type: 'force', force: [0, 0, -1] }] }] };
const n2 = flat({ children: M.buildTree(noface, { facesCount: 6 }) }).find((n) => n.id === 'step/1');
assert.equal(n2.msg, M.STATE_TEXT.caseNoFace('Load case 2'));

// no "step" for a load case in the console text (source scan: user-facing strings only)
for (const f of ['fea-model.js', 'fea.js', 'part.js']) {
  const src = readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8');
  for (const bad of [/Empty step/, /Unknown step/, /'Last step'/, /R\('step', 'Step'/, /Load [Ss]teps? of one/, /Solver settings and load steps/, /'Load step'/, /Add (a )?step/i]) assert.doesNotMatch(src, bad, `${f}: ${bad}`);
}
// R18f: coordinates and lengths use the same rule in every unit system (SI is no longer only capped at 1 decimal)
assert.equal(coord(0.04), 0.04);
assert.equal(coord(1234.56), 1235);
assert.equal(coord(-3e-15), 0);
assert.equal(coord(8.000000000000004), 8);
assert.equal(String(coord(12.3456 / 25.4)), '0.486', '12.3456 mm in inches');
// the fatigue message names load cases, not steps (the settled term)
assert.ok(M.validate({ analysis: 'static', material: setup.material, mesh: setup.mesh, bcs: [], loads: [], fatigue: { Sf_MPa: 1, Sut_MPa: 2 } }).every((v) => !/load steps?/i.test(v.msg)));
// the New part form's material line goes through qty, not its own toFixed/Math.round
{
  const app = readFileSync(new URL('../static/app.js', import.meta.url), 'utf8');
  assert.match(app, /ρ \$\{qty\(m\.rho \* 0\.0361273\)\} lb\/in³/);
  assert.doesNotMatch(app, /rho_pci|E_msi|\.toFixed\(\d\)\}? Msi/);
}
// stray rounding: no console file rounds a displayed number with its own toFixed / toPrecision / toLocaleString / Math.round(x*10^n)/10^n
// except the counted calls below. Each remaining call is one of: the body of a rule helper of its own (report-text.js tidy/f1/xyz, status.js sig,
// part.js fmt/nf/fmtSf, fea.js fmt), a safety-factor, percent or mesh-change figure with its settled 2 decimals, a time or pixel value,
// an integer count with thousands separators, or a value pushed to the solver and not displayed (toPrecision 6 or 12).
// A new call raises a count and fails here: route the number through numfmt.js (qty, sig4, coord), or raise the count with the reason.
{
  const ALLOWED = { 'app.js': 5, 'fea-model.js': 26, 'fea.js': 16, 'make.js': 1, 'part.js': 35, 'report-text.js': 13, 'report.js': 2, 'runstatus.js': 2, 'status.js': 9 };
  const pat = /toFixed|toPrecision|toLocaleString|Math\.round\([^)]*\*\s*(?:1e\d|10\s*\*\*)/g;
  const { readdirSync } = await import('node:fs');
  for (const f of readdirSync(new URL('../static/', import.meta.url)).filter((x) => x.endsWith('.js') && !/^(numfmt|three\.module|OrbitControls)\.js$/.test(x))) {
    const n = (readFileSync(new URL(`../static/${f}`, import.meta.url), 'utf8').match(pat) || []).length;
    assert.ok(n <= (ALLOWED[f] ?? 0), `${f}: ${n} own rounding calls, ${ALLOWED[f] ?? 0} allowed: use numfmt.js`);
  }
}
console.log('r18b ok');
