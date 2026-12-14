// Round-23 e2e findings, console side. Run: node test_r23.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rd = (f) => readFileSync(new URL(f, new URL('../static/', import.meta.url)), 'utf8');
const part = rd('./part.js'), css = rd('./part.css'), rt = rd('./report-text.js');

// F1/F5/F14: the SF sentence is its own span (clipped by the header CSS, not a step class) before the word Mass and Mass itself
assert.doesNotMatch(part, /'squeeze', 'tight'|fitHeader/);
assert.match(part, /m\.className = 'tk-mean'/);
assert.match(part, /f\.className = 'tk-fat'/);

// F7: step and mode pictures get worded alt text
const m = rt.match(/\.replace\((\/!\\\[\(coarse\|medium\|fine\)[^\n]*?\/g), \(m, lv, mid, f\)/);
assert.ok(m, 'alt-text regex present');
const re = eval(m[1]);
const alt = (t) => t.replace(re, (x, lv, mid, f) => `${lv}|${mid ?? ''}|${f}`);
assert.equal(alt('![fine-rev-umag]'), 'fine|rev|umag');
assert.equal(alt('![fine--mode-2-umag]'), 'fine|mode-2|umag');
assert.equal(alt('![fine-mises]'), 'fine||mises');
assert.equal(alt('![coarse-fatigue_n]'), 'coarse||fatigue_n');

// F10: done after a refused rerun keeps the note second
assert.match(part, /stShort === 'done' && st\.gate === 'done' && b\.kept_prev \? 'Done · last rerun gave no result'/);
// F11: a local or unconverged buckling factor says so in the header
assert.match(part, /local mode, likely a mesh artefact/);
assert.match(part, /r\?\.converged === false \? 'mesh not converged'/);
// F15: Reopen re-reads the part before the confirm dialog
assert.ok(part.indexOf('const still = !!fq && canReopen(fq, fb.questions || [])') < part.indexOf('if (!await ask(`Reopen the ${GLABEL[q.step] || q.step} gate?`'));
console.log('test_r23 OK');
