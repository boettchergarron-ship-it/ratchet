import { materialDiff, materialDisplay } from '../static/fea-model.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// the source with the AI helper's name constants (static/names.js) written out, so pins read the words
const readSrc = (u, e) => readFileSync(u, e).replace(/\$\{AI_NAME_CAP\}|' \+ AI_NAME_CAP \+ '/g, 'Your AI').replace(/\$\{AI_NAME\}|' \+ AI_NAME \+ '/g, 'your AI');
import { newestAnswerId, seqOf, stepFailed } from '../static/fea-model.js';

// part.js is DOM-bound, so the pure readout helper is cut out of its source and run here.
const src = readSrc(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8');
const line = src.split('\n').find((l) => l.startsWith('const fmtSf = '));
assert.ok(line, 'fmtSf definition found');
const fmt = (v) => String(v);
const fmtSf = new Function('fmt', `${line.replace(/;\s*(\/\/.*)?$/, '')}; return fmtSf;`)(fmt);

// Bolt 23: SF readouts show 3 significant digits (2.7095 reads 2.71, not 2.7095 or 2.70)
assert.equal(fmtSf(2.7095), '2.71');
assert.equal(fmtSf(1.5), '1.50');
// F37: an SF at or above 10 shows its real value, not a "10+" cap (10 -> 10.0, 12.345 -> 12.3, 153.4 -> 153)
assert.equal(fmtSf(10), '10.0');
assert.equal(fmtSf(12.345), '12.3');
assert.equal(fmtSf(153.4), '153');
assert.equal(fmtSf(null), 'n/a');

// F26/F33: the brief line shows the answered material (from the saved setup) and never "material not set"
{
  const start = src.indexOf('const PROC_WORD');
  const end = src.indexOf('// what Approve locks in');
  assert.ok(start > 0 && end > start, 'brief helpers found');
  const briefLine = new Function('fmt', 'materialDiff', 'lastMatKeys', 'lastSetup', 'FM', `${src.slice(start, end)}; return briefLine;`)(fmt, materialDiff, null, { material: { name: '7075-T6 (library, yield 503 MPa)' } }, { materialDisplay });
  assert.equal(briefLine({ process: 'mill', sf_required: 2 }, false), '7075-T6 (library, yield 503 MPa) · CNC milled · SF ≥ 2');
  const none = new Function('fmt', 'materialDiff', 'lastMatKeys', 'lastSetup', 'FM', `${src.slice(start, end)}; return briefLine;`)(fmt, materialDiff, null, null, { materialDisplay });
  assert.doesNotMatch(none({ process: 'mill' }, false), /not set/);
  assert.equal(none({ material: '6061-T6' }, false), 'Aluminum 6061-T6');   // R19d: one display name of a material
}

// r7 F2: the convergence table converts a probe by its field in setup.probes ("umax" is a displacement, so it shows in the length unit)
{
  const pk = src.split('\n').find((l) => l.startsWith('const probeKind = '));
  assert.ok(pk, 'probeKind found');
  const kind = (setup) => new Function('lastSetup', `${pk.replace(/;\s*(\/\/.*)?$/, '')}; return probeKind;`)(setup);
  assert.equal(kind({ probes: { umax: { field: 'U', comp: 'umag' }, top_syy: { field: 'S' } } })('umax'), 'len');
  assert.equal(kind({ probes: { top_syy: { field: 'S' } } })('top_syy'), 'stress');
  assert.equal(kind(null)('vm_max'), 'stress');
  assert.equal(kind(null)('pad_uz'), 'len');
}

// F31: an option reads as your AI wrote it (no underscore-to-space relabelling)
{
  const ol = src.split('\n').find((l) => l.startsWith('const OPT_LABEL = '));
  const ql = src.split('\n').find((l) => l.startsWith('const qLabel = '));
  assert.ok(ol && ql, 'option label helpers found');
  const qLabel = new Function(`${ol}; ${ql.replace(/;\s*(\/\/.*)?$/, '')}; return qLabel;`)();
  assert.equal(qLabel({ step: 'analysis' }, 'volume_fraction 0.4, profile_2d, extrude x'), 'volume_fraction 0.4, profile_2d, extrude x');
  assert.equal(qLabel({ step: 'analysis' }, 'approve'), 'Approve');
}

// Brake 9 / Bolt 2 / Rocker 19: the legend must not clip to percentiles; the true field extremes are used
const rc = src.indexOf('function recolor(');
assert.ok(rc >= 0, 'recolor found');
const body = src.slice(rc, src.indexOf('\n}\n', rc));
assert.doesNotMatch(body, /\.pct\b/, 'recolor sets no percentile clip');
assert.doesNotMatch(body, /clipped = true/, 'recolor does not mark the legend clipped by percentile');

// Rocker 5: the part page's prompt names create_upload(part_id=<id>); the hand-off box uses the same prompt when the part is new
const sp = src.split('\n').find((l) => l.startsWith('const startPrompt = '));
assert.ok(sp, 'startPrompt definition found');
const startPrompt = new Function('P', `${sp.replace(/;\s*(\/\/.*)?$/, '')}; return startPrompt();`)('abc-123');
assert.equal(startPrompt, 'Use the Ratchet connector. Call get_workflow, then call create_upload(part_id=abc-123) and run the design loop for this part.');
assert.match(src, /aiPromptNow = [^\n]*\? startPrompt\(\) : continuePrompt\(\)/, 'hand-off box and More > Copy AI prompt show startPrompt when the part is new');

// Rocker 14: an answered row is titled with its Question text; every answered row is class locked (questions are read-only, P5)
const qt = src.split('\n').find((l) => l.startsWith('const qTitle = '));
assert.ok(qt, 'qTitle definition found');
const qTitle = new Function('GLABEL', 'sent', `${qt.replace(/;\s*(\/\/.*)?$/, '')}; return qTitle;`)({}, (s) => s);
assert.equal(qTitle({ text: 'Which faces hold the part?', step: 'setup' }), 'Which faces hold the part?'); // the heading keeps the question mark, as the body does (r4 F18)
assert.match(src, /n\.className = 'q ' \+ \(q\.answer \? 'locked' : 'open'\);/, 'answered row is class locked');
// P5: the console shows questions read-only: no Reopen, no reason box, no Send change
assert.doesNotMatch(src, /data-reopen|data-send-change|Reopen this gate/, 'no Reopen or change form in the console');
assert.match(src, /Answer in your AI chat/, 'the card points to the AI chat');
assert.match(src, /qTitles\[q\.id\] = qTitle\(q\);/, 'row titles come from the Question text');
assert.match(src, /function addFastener\(T, fg, c, ends, cs, i\)/, 'bolts and pins get steel fastener solids');
assert.match(src, /localStorage\.getItem\('loop-fasteners'\) !== '0'/, 'Show fasteners defaults on and is saved in localStorage');

// Brake 16: an answered Question changed by an applied Note names the Note as n-001 (the id as stored)
assert.match(src, /Changed by Note \$\{esc\(by\[by\.length - 1\]\.id\)\}/, 'changed-by line shows the Note id as stored');

// Brake 14: an answer held in the undo window is sent on navigation (pagehide resolves the hold; the send uses keepalive)
assert.match(src, /window\.addEventListener\('pagehide', onHide\)/, 'hold listens for pagehide');
assert.match(src, /const onHide = \(\) => done\(false\);/, 'pagehide ends the hold so the send runs');
assert.doesNotMatch(src, /answer.*keepalive: true/, 'no console answer send: questions are answered in the AI chat');
assert.match(src, /window\.addEventListener\('beforeunload', \(e\) => \{ if \(!leaving && unsentWork\(\)\)/, 'unsent work warns before unload');

// Brake 10: the legend cap at desktop widths leaves room for the stale strip (top up to 44px) and a 12px bottom gap
const css = readSrc(new URL('./part.css', new URL('../static/', import.meta.url)), 'utf8');
assert.match(css, /@media \(min-width: 1024px\) \{ body\.cad \.legend \{ max-height: calc\(100% - 56px\); overflow: auto; \} \}/, 'desktop legend cap');

// r4 F26: a report Question without an Approve option does not say Approve finishes the part
assert.match(src, /q\.step === 'report' && !q\.options\.includes\('approve'\) \? `your pick decides: accepting moves your AI on to \$\{esc\(GLABEL\[nx\]\)\} and your AI marks the part finished; a rerun or change sends it back to work`/, 'report question without approve names the pick');

// r5 F15: the current step's Loop steps lead reads the same word as the Outline (lower-cased first letter, caps kept)
assert.match(src, /if \(shown\(g\)\) \{ txt = shown\(g\); if \(i === cur\) curStateTxt = txt\.replace\(\/\^\.\/, \(c\) => c\.toLowerCase\(\)\);/, 'current step state text is lower-cased in the Loop steps lead');

// r5 F12: the Load cases row flags a saved load direction that differs from the brief's
assert.match(src, /const bDir = \(String\(brief\?\.load_cases \|\| ''\)\.match\(\/\(\[\+-\]\)\\s\*\(\[XYZ\]\)\\b\/i\)/, 'brief load direction parsed from load_cases');
assert.match(src, /Setup load differs from brief: \$\{esc\(loadDiff\)\}/, 'load direction flag on the Load cases row');
assert.match(src, /const sig = JSON\.stringify\(\[brief \|\| null, matDiff, loadDiff, lastSetup\?\.material \|\| null\]\);/, 'brief signature covers the load flag');

// r5 F14: the New part load row accepts "Set later" (direction unknown before a model exists) and the brief text says so
const appSrc = readSrc(new URL('./app.js', new URL('../static/', import.meta.url)), 'utf8');
assert.match(appSrc, /\['\?', 'Set later \(no model yet\)'\]/, 'load direction offers Set later');
assert.match(appSrc, /dir\.value === '\?' \? `\$\{\+f\.value\} \$\{forceUnit\(\)\} in a direction set later from the CAD model`/, 'Set later load text in the brief');

// round 9 F6: a setup Question the user has not approved says what the answer does, not that approving locks it (tautology);
// r41 F10: and never "locked" before the line that says the answer can be reopened
assert.match(src, /q\.step === 'setup' \? 'Your answer sets this input for the solve\.'/, 'setup lock line when not approved');
assert.ok(!/'Your answer is locked/.test(src), 'no "locked" wording before the reopen line');
// round 9 F1: the vm_max probe is named from the setup's region in part and report, never a fixed "all regions"
assert.match(src, /vmPeakName\(lastSetup\)/, 'part page names the vm_max peak from the setup');
assert.ok(!/'peak von Mises \(all regions\)'/.test(src), 'no fixed all-regions label left in part.js');
// report.html's text lives in report.js and report-text.js (shared with the part page's Report pane since r19 F3)
const repSrc = readSrc(new URL('./report.js', new URL('../static/', import.meta.url)), 'utf8') + readSrc(new URL('./report-text.js', new URL('../static/', import.meta.url)), 'utf8');
assert.match(repSrc, /vmPeakName\(b\.setup\)/, 'report names the vm_max peak from the setup');
assert.ok(!/'Peak von Mises \(all regions\)' : 'Verdict stress'/.test(repSrc), 'no fixed all-regions label left in report.js');
// round 9 F17: a frame result card names its governing member and stress
assert.match(src, /frameSfMember\(r\)/, 'frame SF card uses the governing member');
// round 9 F14: report tables print an unloaded spot as "unloaded", not "None"
assert.match(repSrc, /c\.trim\(\) === 'None'/, 'report table None cells read unloaded');
// round 9 F7: the report summary carries the lowest natural frequency, named f1 (lower case) as the table names it
assert.match(repSrc, /rows\.push\(\['Lowest frequency', `\$\{f2\(mv\)\} Hz \(\$\{mk\}\)`\]\)/, 'report summary lowest frequency card');

// no text in the 3D BC glyphs: no magnitude label sprite on a pressure or a force
assert.doesNotMatch(src, /makeLoadLabel|pShown|fillText\(text/, 'no BC text label sprites');
// P5: questions are read-only in the console, so no reopen request is sent (the old r13 F5 reopen error path is gone)
assert.doesNotMatch(src, /answers\/\$\{q\.id\}\/reopen/, 'no reopen request in the console');
assert.ok(!/n\.querySelector\('\.err'\)\.textContent/.test(src), 'no unguarded .err write left');
// r13 F9: a viz file without faces data waits instead of throwing in splitByFace
assert.match(src, /if \(!Array\.isArray\(data\?\.vertices\) \|\| !data\.vertices\.length \|\| !Array\.isArray\(data\?\.triangles\)/, 'ensureViewer guards missing faces data before buildMesh');
assert.match(src, /vizKey = null; vizTag = null;\s*\n\s*vmsg\('The 3D view has no face data yet/, 'missing faces data resets the viewer key so a retry reloads');
// r13 F8: the footer labels a multi-body viewer size as assembly; a single body keeps its plain size
assert.match(src, /s\.nBodies = data\.tri_body\?\.length \? new Set\(data\.tri_body\)\.size : 1;/, 'viewer counts bodies');
assert.match(src, /else if \(V\.nBodies > 1\) parts\.push\(row\('Assembly size \(part \+ mating parts\)'/, 'footer labels assembly size');
// r13 F10: Layer SF is a Color by field, its legend and readout, and reads the fdm n_min
assert.match(src, /fdm_n: 'Layer SF'/, 'Layer SF in Color by');
assert.match(src, /fdm_n: \['Layer safety factor', ''\]/, 'Layer SF legend');
assert.match(src, /f === 'fdm_n' \? rsl\?\.fdm\?\.n_min/, 'Layer SF legend range from fdm n_min');
assert.match(src, /const isSfF = \(f\) => f === 'sf' \|\| f === 'fatigue_n' \|\| f === 'fdm_n';/, 'Layer SF formats as an SF');
{
  const vizPy = readSrc(new URL('../../viz.py', new URL('../static/', import.meta.url)), 'utf8');
  assert.match(vizPy, /fields\["fdm_n"\] = fdm_n/, 'viz.py exports fdm_n from fdm.json');
  assert.match(vizPy, /for k_ in \("mises", "s1", "sf", "fatigue_n", "fdm_n"\)/, 'viz.py legend range covers fdm_n');
  const engPy = readSrc(new URL('../../engine.py', new URL('../static/', import.meta.url)), 'utf8');
  assert.ok(engPy.indexOf('run_viz("fine")') > engPy.indexOf('fdl = fdm.run(P, "fine"'), 'fine viz runs after fdm writes fdm.json');
  assert.match(engPy, /for stale_ in \("fatigue\.json", "fdm\.json"\)/, 'stale fdm.json removed with the mesh');
}
// r13 F18: at the report gate the next step is Done, not "Next gate: Report"
assert.match(src, /nxt && nxt === GATES\[cur\]\s*\n\s*\? ' Next: Done, once you sign this gate off\.'/, 'report gate says next is Done');

// P5: the reopen rule is gone from every surface (questions are read-only in the console)
assert.doesNotMatch(src, /REOPEN_RULE|reopenFuture|REOPEN_UNTIL|reopenUntil/, 'no reopen rule text or helpers left');
// r12 F6: Optimize never reads Passed when its confirming solve or DFM check failed; Analysis keeps its own verdict
// F6: after an optimise run the Analysis step reads the static verdict kept in static_results, Optimize reads results
{
  const topo = { results: { pass: false }, static_results: { pass: true }, dfm: { pass: true } };
  assert.equal(stepFailed(topo, 'analysis'), false, 'static pass: Analysis is not failed');
  assert.equal(stepFailed(topo, 'optimize'), true, 'failed confirming solve: Optimize is failed');
  assert.equal(stepFailed({ results: { pass: false } }, 'analysis'), true, 'no archive: Analysis falls back to results');
  assert.equal(stepFailed({ results: { pass: true }, dfm: { pass: false } }, 'optimize'), true, 'DFM fail: Optimize is failed');
}
// F2: a refused run's setup is said to be not solved in the Setup form, from the bundle flag only
{
  const start = src.indexOf('const refusedNote = ');
  const end = src.indexOf('\n', start);
  const rn = (bd) => new Function('window', `${src.slice(start, end).replace(/;\s*$/, '')}; return refusedNote();`)({ __feaBundle: bd });
  assert.equal(rn({ setup_refused: true }), '<p class="verdict untrusted" role="status"><b>Refused, not solved:</b> the result shown is from the previous setup</p>');
  assert.equal(rn({ setup_refused: false }), '');
  assert.equal(rn(undefined), '');
  assert.match(src, /refusedNote\(\) \+ \(untied \?/, 'setup form renders the note');
}
assert.match(src, /done: gateFailed\(st\.gate\) \? \['passed', 'Finished, result failed'\]/, 'current done step uses gateFailed');
assert.match(src, /txt = stepSuperseded\(b, g\) \? 'Failed result superseded by the Optimize run' : gateFailed\(g\) \? 'Finished, result failed' : 'Passed'/, 'passed steps use gateFailed (r45 F5: superseded first)');
// r12 F13: a mode frequency column names its unit (Hz)
assert.match(src, /\/\^f\\d\+\$\/i\.test\(p\) \? 'Hz'/, 'unitOf gives Hz for mode frequencies');
assert.match(src, /probeKind\(x\) \|\| \/\^f\\d\+\$\/i\.test\(x\) \? ` \(\$\{unitOf\(x\)\}\)`/, 'convergence header adds Hz to frequency columns');
// r12 F9: the Color by menu offers ux, uy and uz as well as the magnitude
assert.match(src, /uy: 'Displacement uy'/, 'Color by offers uy');
assert.match(src, /uy: \['Displacement uy', 'len'\]/, 'uy legend');
// r12 F1: a live run that finishes re-renders the Solution tree (the stale flag is part of the tree's signature)
{
  const feaSrc = readSrc(new URL('./fea.js', new URL('../static/', import.meta.url)), 'utf8');
  assert.match(feaSrc, /b\.setup_stale, !!H\(\)\?\.stale\?\.\(\)\]\);/, 'onBundle signature includes the live stale flag');
}

console.log('test_part.mjs: all assertions passed');

// P5: canReopen is removed; the newest-answer helper stays exported from fea-model.js for other readers
assert.doesNotMatch(src, /canReopen/, 'no canReopen left in the part page');
// F4: the convergence table fills the lowest bf column from level.buckle.factor; F7/F18/F16/F8 wired
assert.match(src, /x === 'lowest_bf' \? l\.buckle\?\.factor/);
assert.match(src, /r\.converged === false \? ' · mesh not converged'/);
assert.equal((src.match(/tension and shear across the layers/g) || []).length, 0, 'one Layer SF card');
assert.match(src, /fatigue n \$\{fmtSf\(r\.fatigue\.n_min\)\}/);
assert.match(src, /bg \? 'Buckling factor' : 'Safety factor'/);
// item 2: where the server refuses a STEP upload (AI-written cad/part.py), the empty card explains instead of offering an upload
assert.match(src, /const cadOwned = window\.__canStep === false && !frame;/, 'empty card detects an AI-owned CAD (upload refused)');
assert.match(src, /so an uploaded STEP file would be rebuilt over: each run regenerates the model from that script\. To change the shape, ask your AI to edit cad\/part\.py/, 'AI-owned CAD card says to edit cad/part.py');
assert.match(src, /cadOwned \? ownNote : 'Next: upload your STEP file/, 'sl branch swaps the upload hint for the AI-owned note');
// Q3: one button adds the connection's region to criteria.exclude (saved setup and its console copy) and starts the same kind of run
assert.match(src, /Exclude this zone and re-evaluate/, 'singular-peak banner has the one exclude button');
assert.match(src, /exclude: \[\.\.\.\(s\.criteria\?\.exclude \|\| \[\]\), sing\.raw\]/, 'the button adds connection_region to criteria.exclude');
assert.match(src, /bnd\.solve\?\.mode === 'coarse' \? 'coarse' : 'full'/, 'the new run is the same kind as the last one');
