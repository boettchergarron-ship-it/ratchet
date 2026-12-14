// Round-21 e2e findings, console side. Run: node test_r21.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../static/fea-model.js';

// F1: with criteria.exclude, the vm_max probe (whole-region peak) is never called "Verdict stress" in the tree or its Details
const s = { analysis: 'static', probes: { vm_max: { field: 'S', comp: 'mises', reduce: 'max', region: 'ALL' } }, criteria: { stress_probe: 'vm_max', exclude: ['BORE'] } };
assert.equal(M.probeLabel('vm_max', s.probes.vm_max, s), 'Peak von Mises (all regions)');
assert.equal(M.probeLabel('vm_max', s.probes.vm_max, { ...s, criteria: { stress_probe: 'vm_max' } }), 'Verdict stress');
const flat = (n) => [n, ...(n.children || []).flatMap(flat)];
const items = flat({ children: M.buildTree(s, {}) }).filter((n) => n.id === 'probe/vm_max');
assert.ok(items.length && items.every((n) => n.label === 'Peak von Mises (all regions)'), JSON.stringify(items.map((n) => n.label)));

// F2: an analysis-gate status message is progress, never the "Agent's suggestion"
const fea = readFileSync(new URL('./fea.js', new URL('../static/', import.meta.url)), 'utf8');
assert.match(fea, /\['report', 'optimize', 'done'\]\.includes\(st\.gate\) \? String\(st\.msg/);

// F4: the header Mass never shows a label without a number, and no width rule drops it on desktop
const part = readFileSync(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8'), css = readFileSync(new URL('./part.css', new URL('../static/', import.meta.url)), 'utf8');
assert.match(part, /\$\('tk-mass'\)\.classList\.toggle\('hide', !mTxt\)/);
assert.doesNotMatch(css, /max-width: 1279px\) \{ body\.cad \.top-kpis #tk-mass/);
console.log('test_r21 OK');
