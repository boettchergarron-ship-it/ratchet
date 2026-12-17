// Round-25 e2e findings, console side. Run: node test_r25.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// the source with the AI helper's name constants (static/names.js) written out, so pins read the words
const readSrc = (u, e) => readFileSync(u, e).replace(/\$\{AI_NAME_CAP\}|' \+ AI_NAME_CAP \+ '/g, 'Your AI').replace(/\$\{AI_NAME\}|' \+ AI_NAME \+ '/g, 'your AI');
import * as M from '../static/fea-model.js';

const rd = (f) => readSrc(new URL(f, new URL('../static/', import.meta.url)), 'utf8');
const part = rd('./part.js'), fea = rd('./fea.js');
const find = (ns, id) => { for (const n of ns) { if (n.id === id) return n; const c = n.children && find(n.children, id); if (c) return c; } return null; };
const rows = (d) => d.groups.flatMap((g) => g.rows);
const s = { analysis: 'static', material: { name: 'A36', E_MPa: 200000, nu: 0.26, yield_MPa: 250, density_t_mm3: 7.85e-9 }, mesh: { size_mm: 2 } };

// F1: your AI's job (submit_job / optimize_topology) feeds Solution Information: queued, never "not solved" with "To solve"
const q = M.details(s, 'solinfo', { solve: { state: 'running', by: 'agent', queued: true, at: '2026-12-11T20:59:00-06:00' }, savedSetup: s });
const qs = rows(q).find((r) => r.label === 'State').value;
assert.match(qs, /^Queued since \d\d:\d\d$/);   // S1: the State row is the short label; the one long explanation is in the Details alert
assert.ok(!rows(q).some((r) => r.label === 'To solve'), 'no "To solve" while queued');
assert.ok(!(q.actions || []).some((a) => a.id === 'stop'), 'no console Stop action for your AI job');
const r = M.details(s, 'solinfo', { solve: { state: 'running', by: 'agent' }, savedSetup: s });
assert.match(rows(r).find((x) => x.label === 'State').value, /^Running \(your AI's run\)$/);
const tree = M.buildTree(s, { solve: { state: 'running', queued: true }, savedSetup: s, facesCount: 10 });
assert.equal(find(tree, 'solinfo').state, 'queued');
assert.match(fea, /queued: 'Queued: waiting for another run to finish'/);   // S1: one short wording; the long explanation is in the Details alert
// still "not solved" with nothing running
const n = M.details(s, 'solinfo', { savedSetup: s });
assert.equal(rows(n).find((x) => x.label === 'State').value, 'not solved');

// F3: a setup naming the library's steel entry (A36) reads as the Structural Steel preset
const det = M.details(s, 'material', { matUnset: false });
assert.equal(rows(det).find((x) => x.label === 'Preset').value, 'structural_steel');
assert.equal(M.MATERIALS.structural_steel.nu, 0.26);

// F4: a queued part polls as fast as a running one
assert.match(part, /state === 'running' \|\| state === 'queued' \|\| window\.__feaBundle/);
// F5: no promise of the next gate when more Questions can follow
assert.match(part, /lets your AI go on: it may still ask more at/);
assert.doesNotMatch(part, /sends your AI on to \$\{esc\(GLABEL\[nx\]\)\}/);
// F6: #questions also opens Questions on a hash change
assert.match(part, /addEventListener\('hashchange', \(\) => \{ if \(location\.hash === '#questions'\) goQuestions\(\); \}\)/);
// F8: an excluded region farther than 1 mm is named with its distance
assert.match(part, /near\[1\] <= 1 \? `just outside/);
// F10: recon's count is cutouts
assert.match(part, /\['Cutouts', recon\.loops/);
console.log('test_r25: ALL PASS');
