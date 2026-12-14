import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newestAnswerId, seqOf, stepFailed } from '../static/fea-model.js';

// part.js is DOM-bound, so the pure readout helper is cut out of its source and run here.
const src = readFileSync(new URL('./part.js', new URL('../static/', import.meta.url)), 'utf8');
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
  const briefLine = new Function('fmt', 'lastSetup', `${src.slice(start, end)}; return briefLine;`)(fmt, { material: { name: '7075-T6 (library, yield 503 MPa)' } });
  assert.equal(briefLine({ process: 'mill', sf_required: 2 }, false), '7075-T6 (library, yield 503 MPa) · CNC milled · SF ≥ 2');
  const none = new Function('fmt', 'lastSetup', `${src.slice(start, end)}; return briefLine;`)(fmt, null);
  assert.doesNotMatch(none({ process: 'mill' }, false), /not set/);
  assert.equal(none({ material: '6061-T6' }, false), '6061-T6');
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

// F31: an option reads as the agent wrote it (no underscore-to-space relabelling)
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
assert.match(src, /startNow \? startPrompt\(\) :/, 'hand-off box shows startPrompt when the part is new');

// Rocker 14: an answered row is titled with its Question text; the reopenable newest row is class answered, not locked
const qt = src.split('\n').find((l) => l.startsWith('const qTitle = '));
assert.ok(qt, 'qTitle definition found');
const qTitle = new Function('GLABEL', 'sent', `${qt.replace(/;\s*(\/\/.*)?$/, '')}; return qTitle;`)({}, (s) => s);
assert.equal(qTitle({ text: 'Which faces hold the part?', step: 'setup' }), 'Which faces hold the part?'); // the heading keeps the question mark, as the body does (r4 F18)
assert.match(src, /n\.className = 'q ' \+ \(q\.answer \? \(ro \? 'answered' : 'locked'\) : 'open'\);/, 'reopenable row is class answered');
assert.match(src, /qTitles\[q\.id\] = qTitle\(q\);/, 'row titles come from the Question text');

// Brake 16: an answered Question changed by an applied Note names the Note as n-001 (the id as stored)
assert.match(src, /Changed by Note \$\{esc\(by\[by\.length - 1\]\.id\)\}/, 'changed-by line shows the Note id as stored');

// Brake 14: an answer held in the undo window is sent on navigation (pagehide resolves the hold; the send uses keepalive)
assert.match(src, /window\.addEventListener\('pagehide', onHide\)/, 'hold listens for pagehide');
assert.match(src, /const onHide = \(\) => done\(false\);/, 'pagehide ends the hold so the send runs');
assert.match(src, /await api\(url, \{ method: 'POST'.*keepalive: true \}\);/, 'answer send uses keepalive');
assert.match(src, /window\.addEventListener\('beforeunload', \(e\) => \{ if \(!leaving && unsentWork\(\)\)/, 'unsent work warns before unload');

// Brake 10: the legend cap at desktop widths leaves room for the stale strip (top up to 44px) and a 12px bottom gap
const css = readFileSync(new URL('./part.css', new URL('../static/', import.meta.url)), 'utf8');
assert.match(css, /@media \(min-width: 1024px\) \{ body\.cad \.legend \{ max-height: calc\(100% - 56px\); overflow: auto; \} \}/, 'desktop legend cap');

// r4 F26: a report Question without an Approve option does not say Approve finishes the part
assert.match(src, /q\.step === 'report' && !q\.options\.includes\('approve'\) \? `your pick decides: accepting moves the agent on to \$\{esc\(GLABEL\[nx\]\)\} and the agent marks the part finished; a rerun or change sends it back to work`/, 'report question without approve names the pick');

// r5 F15: the current step's Loop steps lead reads the same word as the Outline (lower-cased first letter, caps kept)
assert.match(src, /if \(shown\(g\)\) \{ txt = shown\(g\); if \(i === cur\) curStateTxt = txt\.replace\(\/\^\.\/, \(c\) => c\.toLowerCase\(\)\);/, 'current step state text is lower-cased in the Loop steps lead');

// r5 F12: the Load cases row flags a saved load direction that differs from the brief's
assert.match(src, /const bDir = \(String\(brief\?\.load_cases \|\| ''\)\.match\(\/\(\[\+-\]\)\\s\*\(\[XYZ\]\)\\b\/i\)/, 'brief load direction parsed from load_cases');
assert.match(src, /Setup load differs from brief: \$\{esc\(loadDiff\)\}/, 'load direction flag on the Load cases row');
assert.match(src, /const sig = JSON\.stringify\(\[brief \|\| null, matDiff, loadDiff, lastSetup\?\.material \|\| null\]\);/, 'brief signature covers the load flag');

// r5 F14: the New part load row accepts "Set later" (direction unknown before a model exists) and the brief text says so
const appSrc = readFileSync(new URL('./app.js', new URL('../static/', import.meta.url)), 'utf8');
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
const repSrc = readFileSync(new URL('./report.js', new URL('../static/', import.meta.url)), 'utf8') + readFileSync(new URL('./report-text.js', new URL('../static/', import.meta.url)), 'utf8');
assert.match(repSrc, /vmPeakName\(b\.setup\)/, 'report names the vm_max peak from the setup');
assert.ok(!/'Peak von Mises \(all regions\)' : 'Verdict stress'/.test(repSrc), 'no fixed all-regions label left in report.js');
// round 9 F17: a frame result card names its governing member and stress
assert.match(src, /frameSfMember\(r\)/, 'frame SF card uses the governing member');
// round 9 F14: report tables print an unloaded spot as "unloaded", not "None"
assert.match(repSrc, /c\.trim\(\) === 'None'/, 'report table None cells read unloaded');
// round 9 F7: the report summary carries the lowest natural frequency, named f1 (lower case) as the table names it
assert.match(repSrc, /rows\.push\(\['Lowest frequency', `\$\{f2\(mv\)\} Hz \(\$\{mk\}\)`\]\)/, 'report summary lowest frequency card');

// r13 F4: one pressure label per load, not one per wetted face
assert.match(src, /let pShown = false;/, 'pressure label flag per load');
assert.match(src, /ld\.type === 'pressure' && Number\.isFinite\(pv\) && !pShown\) \{ label = /, 'pressure label only while no label is shown');
// r13 F5: the 409 text reaches the user even when the card was re-rendered; the toast comes before the null-safe .err write
{
  const catchAt = src.indexOf("await api(`/api/parts/${encodeURIComponent(P)}/answers/${q.id}/reopen`");
  assert.ok(catchAt > 0, 'reopen request found');
  const block = src.slice(catchAt, src.indexOf('tick(); } // r7 F4', catchAt));
  assert.match(block, /toast\(er\.message, \{ kind: 'error', ms: 9000 \}\);\s*const ep = n\.querySelector\('\.err'\); if \(ep\) ep\.textContent = er\.message;/, 'reopen error: toast first, null-safe .err');
  assert.ok(!/n\.querySelector\('\.err'\)\.textContent/.test(src), 'no unguarded .err write left');
}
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
  const vizPy = readFileSync(new URL('../../viz.py', new URL('../static/', import.meta.url)), 'utf8');
  assert.match(vizPy, /fields\["fdm_n"\] = fdm_n/, 'viz.py exports fdm_n from fdm.json');
  assert.match(vizPy, /for k_ in \("mises", "s1", "sf", "fatigue_n", "fdm_n"\)/, 'viz.py legend range covers fdm_n');
  const engPy = readFileSync(new URL('../../engine.py', new URL('../static/', import.meta.url)), 'utf8');
  assert.ok(engPy.indexOf('run_viz("fine")') > engPy.indexOf('fdl = fdm.run(P, "fine"'), 'fine viz runs after fdm writes fdm.json');
  assert.match(engPy, /for stale_ in \("fatigue\.json", "fdm\.json"\)/, 'stale fdm.json removed with the mesh');
}
// r13 F18: at the report gate the next step is Done, not "Next gate: Report"
assert.match(src, /nxt && nxt === GATES\[cur\]\s*\n\s*\? ' Next: Done, once you sign this gate off\.'/, 'report gate says next is Done');

// r12 F12: one reopen rule on every surface, the exact sentence; F8: before an answer the same rule reads as a future rule
{
  const rr = src.split('\n').find((l) => l.startsWith('const REOPEN_RULE = '));
  assert.ok(rr, 'REOPEN_RULE line found');
  const REOPEN_RULE = new Function('REOPEN_UNTIL', `${rr.replace(/;\s*(\/\/.*)?$/, '')}; return REOPEN_RULE;`)('until the agent asks its next question or moves past the next gate');
  assert.equal(REOPEN_RULE, 'You can reopen your newest answer until the agent asks its next question or moves past the next gate.');
  assert.ok(!/Only the answer to the newest question/.test(src), 'old reopen sentence gone');
  const rf = src.split('\n').find((l) => l.startsWith('const reopenFuture = '));
  const reopenFuture = new Function('REOPEN_UNTIL', 'REOPEN_RULE', `${rf.replace(/;\s*(\/\/.*)?$/, '')}; return reopenFuture;`)(
    'until the agent asks its next question or moves past the next gate', REOPEN_RULE);
  assert.equal(reopenFuture(), 'Once you answer, you can reopen your newest answer until the agent asks its next question or moves past the next gate.');
  assert.match(src, /esc\(reopenFuture\(\)\)\}<\/span>/, 'unanswered card shows the future rule');
}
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
  const feaSrc = readFileSync(new URL('./fea.js', new URL('../static/', import.meta.url)), 'utf8');
  assert.match(feaSrc, /b\.setup_stale, !!H\(\)\?\.stale\?\.\(\)\]\);/, 'onBundle signature includes the live stale flag');
}

console.log('test_part.mjs: all assertions passed');

// F2: canReopen picks the newest answer by answer time ('at'), not question order
{
  const s = src.slice(src.indexOf('function canReopen'), src.indexOf('// how long the newest answer stays reopenable'));
  const mk = (st) => new Function('lastSetup', 'lastSt', 'GATES', 'newestAnswerId', 'seqOf', `${s}; return canReopen;`)(null, st, ['brief', 'setup', 'cad', 'analysis', 'report', 'done'], newestAnswerId, seqOf);
  const can = mk({ gate: 'setup' });
  const qs = [1, 2, 3, 4].map((i) => ({ id: `q-00${i}`, step: 'setup', answer: { at: `2026-12-11T15:21:${{ 1: 5, 3: 7, 4: 9, 2: 10 }[i] < 10 ? '0' : ''}${{ 1: 5, 3: 7, 4: 9, 2: 10 }[i]}` } }));
  assert.equal(can(qs[1], qs), true, 'q-002 answered last: reopenable');
  assert.equal(can(qs[3], qs), false, 'q-004 asked last but answered earlier: locked');
  assert.equal(can(qs[0], qs), false);
}
// F4: the convergence table fills the lowest bf column from level.buckle.factor; F7/F18/F16/F8 wired
assert.match(src, /x === 'lowest_bf' \? l\.buckle\?\.factor/);
assert.match(src, /r\.converged === false \? ' · mesh not converged'/);
assert.equal((src.match(/tension and shear across the layers/g) || []).length, 0, 'one Layer SF card');
assert.match(src, /fatigue n \$\{fmtSf\(r\.fatigue\.n_min\)\}/);
assert.match(src, /bg \? 'Buckling factor' : 'Safety factor'/);
