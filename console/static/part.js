import { toast, shortcuts, palette as cmdPalette, loopHelp, HELP_TOPICS, UNDO_MS, copied } from './kb.js';
import { renderMake, makeWarning, sizeText } from './make.js';
import * as FM from './fea-model.js';   // faceLabel: the one name of a face
import { plainToken, vizStale, $, esc, sent, stall, logLine, engineWords, revStale, QTITLE, runGroups, RUN_END, isRunStart as isStart, CHANGE_WORD, namesStep, resultUnproven, notProven, stopOf, meshPassLine, stopReasonOf, singularAt, peakZone, stepsHtml, NOT_PROVEN_PLAIN, regionName, lineBlock, glossed } from './status.js';
import { reportSource } from './report-text.js';
import { qty, sig4, coord, coords } from './numfmt.js';   // the one number rule: 4 significant figures
import { runStatus, afterWord, fitLabel, stopLabel, stopTitle, startClock, dur as durTxt, since as sinceText } from './runstatus.js';   // dur and since: the one clock text (runstatus.js)
import { READY_WORD, canDo, verdictOf, VERDICT_WORD, notProvenNext, refineStalled, queueStateOf, NO_ESTIMATE, stepFailed,modalFreqs, lowestFreq, stageOf, redoGate, OPT_RE, isOpt, isRedo, meshCheck, failReasons, failAdviceList, sfMissing, noSfReq, overallLine, briefPreset, isFrame, has3D, frameMargins, nearestRegion, usedRegions, frameSfMember, vmPeakName, governingBuckle, bucklingReq, exNames, failAdvice, queuedText, queueAhead, seqOf, newestAnswerId, circleFitR, lockReasonOf, materialDiff, stepSuperseded, solveErrWord, sfName, viewLabel as tabLabel, REOPEN_NEWEST, holeFromMesh, holeFromTriangle, mateFaceOf, mateScope } from './fea-model.js';
import { sfRampRgb } from './sf-ramp.js'; // the one SF ramp (pics.py reads the same file)
import './md.js'; // its picture ramp note covers the report and Files pictures on this page too
import { AI_NAME, AI_NAME_CAP, picTitle } from './names.js';
const P = new URLSearchParams(location.search).get('p') || new URLSearchParams(location.search).get('part');
const fmt = (v) => {
  if (typeof v !== 'number') return esc(v);
  if (Number.isInteger(v)) return v.toLocaleString('en-US');
  return Math.abs(v) < 1e-3 || Math.abs(v) >= 1e6 ? v.toExponential(3) : nf(+v.toPrecision(4)); // 4 significant figures: the same digits as Details, the alert and the report
};
// one number style for tables, legend ticks and the probe: 4+ digit numbers get thousands separators (10,730), like integer node counts
function nf(n, dec) { return Math.abs(n) >= 1e3 ? n.toLocaleString('en-US', dec == null ? { maximumFractionDigits: 3 } : { minimumFractionDigits: dec, maximumFractionDigits: dec }) : dec == null ? String(n) : n.toFixed(dec); }
const r2 = (v) => (typeof v === 'number' && !Number.isInteger(v) ? String(+v.toFixed(2)) : fmt(v)); // percent cells: 2 decimals max
const isSfF = (f) => f === 'sf' || f === 'fatigue_n' || f === 'fdm_n';
// header KPI label: "(previous setup)" sits in .tk-why so the header can fold it into a ↻ while the draft bar says why (text stays for screen readers)
const fmtHz = (v) => qty(v);   // natural frequencies
const kpiLabel = (el, base, why) => { el.textContent = base; if (why) { const s = document.createElement('span'); s.className = why === 'previous setup' ? 'tk-why' : ''; s.textContent = ` (${why})`; el.append(s); } };
const fmtSf = (v) => (typeof v === 'number' && v >= 10 ? (v >= 100 ? String(Math.round(v)) : v.toPrecision(3)) : Number.isFinite(+v) && v !== '' && v != null ? (+v).toPrecision(3) : typeof v === 'number' || v == null || v === '' ? 'n/a' : fmt(v)); // SF readouts: 3 significant digits (2.7095 reads 2.71)imals everywhere (header, Details, home, report); 10+ when >= 10
const hms = (t) => {
  const d = new Date(t);
  if (t && !isNaN(d)) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return (t || '').slice(11, 19);
};
const U = (v, u) => `${v} <span class="unit">${u}</span>`;

// ---------- unit system (engine canonical: mm, N, MPa, kg) ----------
const UNITS = {
  si: {
    len: { k: 1, u: 'mm' }, area: { k: 1, u: 'mm²' }, stress: { k: 1, u: 'MPa' },
    force: { k: 1, u: 'N' }, moment: { k: 1, u: 'N·mm' }, mass: { k: 1000, u: 'g' },
  },
  ips: {
    len: { k: 1 / 25.4, u: 'in' }, area: { k: 1 / (25.4 * 25.4), u: 'in²' }, stress: { k: 145.03773773020923, u: 'psi' },
    force: { k: 1 / 4.4482216152605, u: 'lbf' }, moment: { k: 1 / 112.9848290276167, u: 'lbf·in' }, mass: { k: 2.2046226218487757, u: 'lb' },
  },
  ips_ksi: {
    len: { k: 1 / 25.4, u: 'in' }, area: { k: 1 / (25.4 * 25.4), u: 'in²' }, stress: { k: 0.14503773773020923, u: 'ksi' },
    force: { k: 1 / 4.4482216152605, u: 'lbf' }, moment: { k: 1 / 112.9848290276167, u: 'lbf·in' }, mass: { k: 2.2046226218487757, u: 'lb' },
  },
};
let unitSys = null;
try { unitSys = localStorage.getItem('loop-units'); } catch { /* storage blocked */ }
if (!UNITS[unitSys]) unitSys = 'si';
const us = () => UNITS[unitSys];
const conv = (v, kind) => (typeof v === 'number' ? v * us()[kind].k : v);
const toSI = (v, kind) => (typeof v === 'number' ? v / us()[kind].k : v);
const fmtU = (v, kind) => U(fmt(conv(v, kind)), us()[kind].u);
const fmtUs = fmtU; // U() already separates number and unit
const fmtLen = (mm) => coord(conv(mm, 'len'));
const fmtPt = (p) => coords(p.map((v) => conv(v, 'len'))).join(', ');   // a point: one scale for the three numbers (numfmt.js coords)   // numfmt.js: 4 significant figures in every unit system, noise reads 0
const unitKind = (u) => ({ mm: 'len', MPa: 'stress', N: 'force', Nm: 'moment', Nmm: 'moment', g: 'mass', kg: 'mass' }[u] || '');
const fmtSI = (v) => (typeof v === 'number' ? nf(+v.toPrecision(4)) : esc(v));

let reprobe = null; // set by the viewer: re-reads the open probe readout after a unit switch
const unitEl = $('units');
if (unitEl) {
  unitEl.value = unitSys;
  unitEl.addEventListener('change', () => {
    unitSys = UNITS[unitEl.value] ? unitEl.value : 'si';
    try { localStorage.setItem('loop-units', unitSys); } catch { /* storage blocked */ }
    resSig = '';
    if (lastResArgs) renderResults(...lastResArgs);
    if (lastNotes.some((n) => Array.isArray(n.anchor?.point))) { nSig = ''; renderNotes(lastNotes); }
    resetLegendRange();
    // the load and pressure labels on the 3D arrows carry units too: redraw them now, not on the next result pick
    if (V) { updateVMeta(); recolor(); updatePlane(); updateMeasureReadout(); reprobe?.(); rebuildBCGlyphs(); }
    if (fmState.open) renderFaceMenu();
    if (setupOpen) renderSetupForm();
    syncFeedSi();
  });
}
// the Job feed quotes the engine log verbatim, so it stays in SI: say so when another unit system is shown
function syncFeedSi() { const e = $('feedsi'); if (e) e.hidden = unitSys === 'si'; }
syncFeedSi();

const setInvalid = (el, bad) => el.setAttribute('aria-invalid', bad ? 'true' : 'false');
['stoptext'].forEach((id) => document.getElementById(id).addEventListener('input', (e) => e.target.removeAttribute('aria-invalid')));
const mday = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const tm = (t) => {
  const d = new Date(t);
  if (!t || isNaN(d)) return '';
  const hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${mday(d)}, ${hm}`; // always dated, today too: one time format across Notes, answers and the footer
};
const when = (t) => (tm(t) ? `<time datetime="${esc(t)}" title="${esc(t)}">${tm(t)}</time>` : esc(t));
const base = `/parts/${encodeURIComponent(P)}/files/`;

async function api(url, opts, tries = 3) {
  const r = await fetch(url, opts).catch(() => { throw Object.assign(new Error('Could not reach the server. Your input is kept; try again in a moment.'), { status: 0 }); });
  // a 503 (the server short of memory while a solve runs) is passing: a read waits its Retry-After and asks again
  if (r.status === 503 && tries > 1 && (!opts?.method || opts.method === 'GET')) {
    await new Promise((ok) => setTimeout(ok, 1000 * Math.min(10, Number(r.headers.get('Retry-After')) || 3)));
    return api(url, opts, tries - 1);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(r.status === 403 ? 'Refused: the request did not come from localhost.' : j.error || (Array.isArray(j.errors) && j.errors.length ? ((x) => (typeof x === 'string' ? x : x.msg || x.message || JSON.stringify(x)))(j.errors[0]) : r.status >= 500 ? 'The server had a problem. Try again in a moment.' : `The request failed (error ${r.status}). Reload the page and try again.`)), { status: r.status });
  return j;
}

// ---------- gate map ----------
const GATES = ['brief', 'concepts', 'cad', 'cad_review', 'setup', 'analysis', 'optimize', 'report', 'done'];
// no AI connected: the part is ready for the user's own solve, not paused (UX-029)
// one rule for "the 3D model is being built": a build is running and there is no model yet (a rebuild under a shown model is not)
const has3d = (b) => has3D(b, V?.data?.face_ids?.length ? 1 : 0);   // the one "this part has a 3D model" test (fea-model.js has3D), with what the viewer draws
const stepBuilding = () => FM.stepBuilding(window.__feaBundle || {}, V?.data?.face_ids?.length ? 1 : 0, window.__stepExp);
const cando = (b = window.__feaBundle || {}) => canDo(b, V?.data?.face_ids?.length ? 1 : 0, window.__canStep);   // fea-model.js canDo: what this part can do now
const stepPreparing = () => FM.stepPreparing(window.__feaBundle || {}, V?.data?.face_ids?.length ? 1 : 0, window.__stepExp);
const readyWord = () => (stepBuilding() ? FM.BUILD_WORD.building : stepPreparing() ? FM.BUILD_WORD.preparing : cando().ready);
const GLABEL = { brief: 'Requirements', concepts: 'Concepts', cad: 'CAD', cad_review: 'CAD review', setup: 'FEA inputs', analysis: 'Analysis', optimize: 'Optimize', report: 'Report', done: 'Done' };

// true when every blocking question is answered but the server still says "waiting" (the agent has not passed the gate yet); set by tick()
let answeredNow = false;
// the gate the agent redoes after a change request at the current gate (cad_review sends it back to cad); null otherwise; set by tick()
let changeGate = null;
// a Loop step picked by click or Enter: its explanation replaces the Details line until another step is picked
let selGate = null;
const NEXT_WHAT = { concepts: 'a concept to build', cad_review: 'the CAD geometry', setup: 'loads, fixtures, mesh and material', report: 'the final numbers' };
let lastState = null;
let answeredSteps = new Set();   // gates with an answer, from the last poll
let consoleOnly = false;         // no agent status on record: passed steps were set up in the console; your AI part's unanswered passed gate reads "passed"
// a picked step always shows its own Details (the Steps tab), even while a Question or Notes is on screen; an open Question stays pinned there
let openQPin = '';
$('gatemap').addEventListener('click', (e) => { const li = e.target.closest('li[data-gate]'); if (li && lastState) { selGate = li.dataset.gate; if ($('t-l-model')?.getAttribute('aria-selected') !== 'true') clickId('t-l-model'); renderGates(lastState); $('gatemap').querySelector(`li[data-gate="${selGate}"]`)?.focus(); } });
$('gatemap').addEventListener('keydown', (e) => {
  const li = e.target.closest('li[data-gate]'); if (!li) return;
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); li.click(); return; }
  // roving tabindex: the list is one Tab stop; the arrow keys, Home and End move inside it
  const all = [...$('gatemap').querySelectorAll('li[data-gate]')], i = all.indexOf(li);
  const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: all.length - 1 }[e.key];
  if (to === undefined || !all[to]) return;
  e.preventDefault(); all.forEach((x) => { x.tabIndex = x === all[to] ? 0 : -1; }); all[to].focus();
});
// anything the user typed beyond the title
// the objective create_upload records on its own (by: 'mcp', from the tool call, not typed) is not a brief
const hasBrief = (brief) => !!(brief && (brief.description || brief.material || brief.process || (brief.objective && brief.by !== 'mcp') || brief.sf_required != null || brief.analyses?.length || brief.topology_options || brief.load_cases || brief.supports || brief.mounting_interface || brief.mating_parts?.length));
let lastB = {};   // the bundle of the last renderGates call, for a re-render from a step click

// by hand (no AI loop ever set a gate): a solve that happened must agree with the Solution tree, and with no AI
// set up on this console the list must not read as if an AI will come and ask
function renderGates(st, b = lastB, run = '') {   // run: 'queued' | 'solving' while a run of this part is underway: then nothing is left to press
  lastState = st; lastB = b = b || {};
  const solved = !st.gate && !!(b.results || b.coarse);
  const byHand = solved || (!st.gate && aiUrl === '');
  const ran = !solved ? 'To do' : b.sample_geometry ? 'Sample bar only' : 'Done'; // a solved sample bar does not tick off your part
  const handTxt = { brief: hasBrief(b.brief) ? 'Written' : 'Not needed', concepts: 'Not needed', cad: 'Not needed', cad_review: 'Not needed', setup: ran, analysis: ran, optimize: 'Not needed', report: 'Not needed', done: 'Not needed' };
  // before any gate, a typed brief already counts as written (new part)
  // a saved brief is done: the Brief step reads "Written" once it has content, with or without the agent's gate (Rocker 7)
  const shown = (g) => (byHand || (g === 'brief' && hasBrief(b.brief) && (!st.gate || (st.gate === 'brief' && !changeGate && !answeredNow))) ? handTxt[g] : '');
  // after a change request the redone step is the current one again: no ✓ on it, later steps not started
  const cur = GATES.indexOf(changeGate || st.gate);
  const finished = st.gate === 'done' && st.state === 'done';
  let curStateTxt = '';
  const slg = st.state === 'running' ? stall(st.state, st.updated, Date.now(), solvingNow) : null;
  const gateTxt = (m) => (stopPend && ['Running', 'Agent working'].includes(m) ? `${m} · stop requested` : slg && ['Running', 'Agent working'].includes(m) ? 'Stalled' : m); // the age and the way out are said once, on the Results card
  const gm = $('gatemap'), focusG = gm.contains(document.activeElement) ? document.activeElement.dataset.gate : null;
  // by hand, only the steps that apply are listed: skipped AI-loop steps would read as a half-finished job
  const listed = GATES.filter((g) => shown(g) !== 'Not needed');
  const tabG = [focusG, selGate, GATES[Math.max(0, cur)]].find((g) => listed.includes(g)) || listed[0];
  // a step the loop moved past with no record of its work was never asked (or never ran): skipped, not passed (Brake 11, Bolt 8, Rocker 18)
  // Optimize fails when its confirming solve or its DFM check failed, never reads Passed; Analysis fails on its own result
  // the Analysis step keeps the static verdict an optimise run replaced (b.static_results); Optimize judges its confirming solve (b.results)
  const gateFailed = (g) => stepFailed(b, g);   // fea-model.js: one rule for every step
  const evid = { brief: hasBrief(b.brief), concepts: answeredSteps.has('concepts'), cad: !!b.cad_src, cad_review: answeredSteps.has('cad_review'), setup: answeredSteps.has('setup'), optimize: !!(b.size || b.topo) };
  const gHtml = listed.map((g, n) => {
    const i = GATES.indexOf(g);
    let cls = 'todo', txt = 'Not started', icon = String(n + 1);
    // Optimize comes after the Report gate's answer ("Accept, go to topology"): at Report it is still open, not skipped
    // the gate is still open: Report comes first, so it is not yet skipped
    if (g === 'optimize' && !evid.optimize && GATES[cur] === 'report' && !finished) { cls = 'todo'; txt = 'Not started'; }
    else if ((i < cur || finished) && g in evid && !evid[g]) { cls = 'skipped'; txt = 'Skipped'; icon = '–'; }
    // a finished Analysis whose result failed keeps saying so at every later gate, as the header does
    else if (i < cur || finished) { cls = 'passed'; txt = stepSuperseded(b, g) ? 'Failed result superseded by the Optimize run' : gateFailed(g) ? 'Finished, result failed' : 'Passed'; icon = '✓'; }   // a DFM fail of the rebuilt part fails Optimize
    else if (i === cur) {
      // an answer handed over, or a paused part, is not running: neutral icons (… answered, ‖ paused), never the ⚡ of a running step
      const m = changeGate ? ['running', CHANGE_WORD] : answeredNow ? [aiLinked ? 'running' : 'answered', ANS_WAIT()]
        : { waiting: ['waiting', 'Waiting on you'], running: aiPaused ? ['paused', readyWord()] : ['running', st.agent ? 'Agent working' : 'Running'], new: aiPaused ? ['paused', readyWord()] : ['paused', 'Not started: hand it to ' + AI_NAME + ''], failed: ['failed', failWord], stopped: ['failed', 'Stopped'], done: gateFailed(st.gate) ? ['passed', 'Finished, result failed'] : ['passed', 'Passed'] }[st.state || 'new']   // no status yet = a new part
        || ['running', sent(st.state) || 'Current'];
      cls = m[0] === 'passed' ? 'passed' : `current ${m[0]}`;
      txt = gateTxt(m[1]);
      curStateTxt = txt.replace(/^./, (c) => c.toLowerCase()); // keep "AI" in caps
      if (m[0] === 'passed') icon = '✓';
    }
    // a later step with its own open Question (e.g. a report Question asked while the part sits at Optimize) waits on the user too
    else if (openQs.some((q) => q.step === g && q.blocking !== false)) { cls = 'current waiting'; txt = 'Waiting on you'; }
    // the current step's line (Loop steps, its lead) reads the same word the Outline shows, e.g. Brief "Written"
    if (shown(g)) { txt = shown(g); if (i === cur) curStateTxt = txt.replace(/^./, (c) => c.toLowerCase()); if (txt !== 'To do' && txt !== 'Sample bar only') { cls = 'passed'; icon = '✓'; } }
    // a finished step whose result failed carries a red cross, not the green check of a Passed step
    if (txt === 'Finished, result failed') { cls += ' resfail'; icon = '✕'; }
    return `<li class="gate ${cls}" role="button" aria-pressed="${g === (selGate || GATES[Math.max(0, cur)])}" title="Show this step below" tabindex="${g === tabG ? 0 : -1}" data-gate="${g}"${i === cur ? ' aria-current="step"' : ''}><span class="gi" aria-hidden="true">${icon}</span><svg class="ti" aria-hidden="true"><use href="#i-${{ setup: 'settings', analysis: 'analysis' }[g] || 'g-' + g}"/></svg><span class="gn">${GLABEL[g]}</span>${!byHand && ['concepts', 'cad_review', 'setup', 'report'].includes(g) ? `<span class="gate-tag ${cls === 'skipped' ? 'is-na' : icon === '✓' ? 'is-done' : i === cur ? 'is-pend' : 'is-later'}" title="${cls === 'skipped' ? '' + AI_NAME_CAP + ' never asked this Question, so nothing was approved here' : icon === '✓' && !answeredSteps.has(g) && !consoleOnly ? 'No answer recorded' : `${esc(GHELP[g])} (Help: How the loop works)`}">${cls === 'skipped' ? 'n/a' : icon === '✓' ? (answeredSteps.has(g) ? 'you approved' : consoleOnly ? 'skipped (set up by hand)' : 'passed') : i === cur ? (answeredNow ? 'answered' : st.state === 'waiting' ? 'waiting on you' : answeredSteps.has(g) ? 'you approved' : 'you approve next') : 'you approve'}</span>` : ''}<span class="${shown(g) ? 'gstate muted' : 'sr-only'}"> (${txt})</span></li>`;
  }).join('');
  // re-render only on change, and keep keyboard focus on the same step (a poll must not throw focus away)
  if (gm.dataset.h !== gHtml) { gm.dataset.h = gHtml; gm.innerHTML = gHtml; if (focusG) gm.querySelector(`li[data-gate="${focusG}"]`)?.focus(); }
  // under the list: who acts at each step (AI loop), or what to do next (by hand)
  $('gatewhy').hidden = false;
  $('gatewhy').textContent = !byHand ? '' + AI_NAME_CAP + ' does the work at every step. At steps tagged “you approve”, it stops until you approve.' : solved
    ? b.sample_geometry
      ? 'The sample bar is solved, not your part. The Download all files (.zip) file is not your finished report: its name says SAMPLE-BAR-not-your-part. For your own, replace the bar with your STEP file, add supports and loads, then press Full check. ' + noStepHint()
      : 'This part is finished. Next: check Results, then press Download all files (.zip) for the report, results and model. The result is a full analysis, valid for the supports, loads and material you set. No written report comes with it; if your class or team asks for one, write it from those results.'
    : 'Next: do the “To do” steps in the Setup tab.';
  const TR = GATES.slice(0, 8), tc = Math.min(cur, 7), ht = $('hdtrack');
  if (ht) {
    ht.classList.toggle('is-complete', finished);
    ht.innerHTML = TR.map((g, i) => {
      const c = finished || i < tc || ['Done', 'Written'].includes(shown(g)) ? 'is-done' : i === tc && cur >= 0 ? `is-cur${st.state === 'waiting' ? ' is-wait' : st.state === 'running' ? ' is-run' : ''}` : 'is-todo';
      return `<li class="${c}" title="${GLABEL[g]}"><span class="lt-dot"></span><span class="lt-l">${GLABEL[g]}</span></li>`;
    }).join('');
  }
  const lp = $('loopprog');
  if (lp) {
    lp.hidden = cur < 0;
    $('loopl').innerHTML = cur < 0 ? '' : TR.map((g, i) => {
      const c = finished || i < tc ? 'done' : i === tc ? 'cur' : 'todo';
      return `<li class="lp-${c}"${c === 'cur' ? ' aria-current="step"' : ''}><span class="lp-dot" aria-hidden="true"></span>${GLABEL[g]}${c === 'cur' && curStateTxt ? `<span class="lp-s">${esc(curStateTxt)}</span>` : ''}</li>`;
    }).join('');
  }
  const gname = GLABEL[st.gate] || sent(st.gate || '');
  const raw = (st.msg || '').trim();
  // stalled: the agent's message is its last report, not what is happening now
  // once the answer is in, the agent's last report ("waiting for your review") is stale: drop it
  // paused (no AI): the message is also only the agent's last report, not work in progress
  // after a stop or failure the agent's line is its last report
  const detail = answeredNow ? '' : raw && (slg || aiPaused || ['stopped', 'failed'].includes(st.state)) ? `Last report ${tm(st.updated) || st.updated}: “${raw.replace(/[.!?]$/, '')}”` : raw;
  const punct = detail && !/[.!?]$/.test(detail) ? '.' : '';
  const lead = gname ? `${gname}${curStateTxt ? `: ${curStateTxt}` : ''}.` : '';
  // only the four steps that ask you (GHELP) are gates; the steps between run on their own and are named as such
  const ahead = cur >= 0 ? GATES.slice(cur + 1) : [];
  // a part standing at a gate (e.g. Report) still has that gate ahead of it until it is signed off
  const nxt = ahead.find((g) => GHELP[g]) || (cur >= 0 && GHELP[GATES[cur]] && st.state !== 'done' ? GATES[cur] : undefined);
  const between = nxt && ahead.includes(nxt) ? ahead.slice(0, ahead.indexOf(nxt)).filter((g) => GLABEL[g]).map((g) => GLABEL[g]) : [];
  // a part standing at its own gate (report) has nothing ahead of it: the next step is Done, not that gate again
  const nextTxt = cur < 0 || finished ? '' : nxt && nxt === GATES[cur]
    ? ' Next: Done, once you sign this gate off.'
    : nxt
    ? !aiLinked
    ? run ? '' : b.results && !b.sample_geometry ? ' No AI is connected. This part already has a result. To run it again, change the setup in the Setup tab and press Full check.'
    : ` No AI is connected: ${cando(b).model ? 'set up the part and press Full check in the Setup tab yourself' : cando(b).next}.`
    : ` Next for you: ${esc(GLABEL[nxt])}${between.length ? ` (${esc(between.join(' and '))} run${between.length > 1 ? '' : 's'} without you)` : ''}.${NEXT_WHAT[nxt] ? ` You'll approve ${esc(NEXT_WHAT[nxt])}.` : ''}`
    : ' Last gate passed: no more questions for this part.';
  // questions are answered in the AI chat, so the pin only names the open question
  const pin = openQPin ? `<span class="qpin">Open question: <b>${esc(openQPin)}</b> · Answer in ${AI_NAME} chat</span> ` : '';
  // the selected step is the current one: its status and the next gate stay in view (an answered step must not lose them)
  const curSel = selGate && selGate === GATES[cur] && !finished;
  // the current step of a part nothing runs on (paused, or new and not handed over) must not read as running
  const selHelp = GHELP[selGate] || (curSel && aiPaused ? '' + AI_NAME_CAP + ' runs this step once it connects; the Setup tab works without it' : curSel && (st.state || 'new') === 'new' ? '' + AI_NAME_CAP + ' runs this step once you hand it the part (prompt below)' : '' + AI_NAME_CAP + ' runs this step on its own');
  // a just-created part has no status yet: say what starts it, where the user is looking (with an AI, the handoff box below gives the prompt)
  const fresh = st.state ? ''
    : solved ? 'Solved from the Setup tab.'
    : aiUrl !== '' ? ''
    : isFrame(window.__feaBundle) ? '<b>Next step:</b> ' + AI_NAME + ' sets up and solves this frame with solve_frame (no STEP file needed).'
    // which half shows follows the model, like the Results empty state (part.css): without a model Solve is off
    : '<b>Next step:</b> <span class="if-model">add supports and loads in the Setup tab, then press Full check.</span>'
      + `<span class="if-nomodel">${window.__canStep ? 'upload this part’s STEP file (Upload STEP file button), then add supports and loads in the Setup tab and press Full check.' : 'this part has no 3D model yet.'}</span>`;
  const html = selGate && GLABEL[selGate] ? `${pin}<b>${esc(GLABEL[selGate])}${curSel && curStateTxt ? `: ${esc(curStateTxt)}` : ''}.</b> ${esc(selHelp)}${/[.!?]$/.test(selHelp) ? '' : '.'}${curSel && nextTxt ? `<span class="nexttxt"> ${nextTxt.trim()}</span>` : ''}`
    : lead || detail || nextTxt
      ? `${lead ? `<b>${esc(lead)}</b>` : ''}${lead && detail ? ' ' : ''}${esc(detail)}${punct}${nextTxt ? `<span class="nexttxt">${lead || detail ? ' ' : ''}${nextTxt.trim()}</span>` : ''}`
      : fresh;
  if ($('msg').dataset.html !== html) { $('msg').dataset.html = html; $('msg').innerHTML = html; } // unchanged polls keep focus on its controls
}

// ---------- questions ----------
const qSig = {};
const EYEICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 8s2.5-4.2 6.5-4.2S14.5 8 14.5 8s-2.5 4.2-6.5 4.2S1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/></svg>';
const OPT_LABEL = { approve: 'Approve', change: 'Request changes…' };
const GHELP = { concepts: 'You pick the concept to build', cad_review: 'You check the CAD geometry is right to analyse', setup: 'You approve loads, fixtures, mesh and material', report: 'You sign off the final numbers' };
// a Question's card is titled from its own text (the gate's generic QTITLE names would hide what is asked)
const qTitle = (q) => String(q.text || '').trim() || `${GLABEL[q.step] || sent(q.step)} question`;
// open Questions of this render (set by renderQuestions)
let openQs = [];
// an option reads as the agent wrote it ("volume_fraction 0.4, profile_2d"), not re-cased and de-underscored
const qLabel = (q, o) => (OPT_LABEL[o] || (q.step === 'concepts' ? `Concept ${o}` : String(o)));
const qConfirmLabel = (q, o) => (o === 'change' ? 'Request changes' : o === 'approve' ? 'Approve' : q.step === 'concepts' ? `Concept ${o}` : String(o));

// why an answer is locked (the page was open while the agent moved on), shown on the locked card
const lockWhy = {};
// a later Question asked before this answer (several asked at once) is not "the agent moved on": the reason says the later
// Questions are open; one asked after it is the agent's next question; an older answer is locked because only the newest reopens
const lockReason = (q, qs) => lockReasonOf(q, qs, lastSt.gate);   // fea-model.js
const tmOf = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);
// read-only: an answered question shows its answer and that it is locked; changes go through the AI chat
function qLockedHTML(q) {
  const a = q.answer, id = q.id.toUpperCase();
  return `<summary class="qsum" title="Question ${esc(id)}"><span class="qsum-main">${esc(qTitles[q.id] || QTITLE[q.step] || GLABEL[q.step] || q.step)}</span><span class="qsum-ans" title="Answered: ${esc(qConfirmLabel(q, a.answer))}">${esc(qConfirmLabel(q, a.answer))}</span><span class="qsum-time muted">${when(a.at)}</span><span class="qsum-ro muted" title="${esc(lockWhy[q.id] ? `Locked because ${lockWhy[q.id]}. To change course, add a Note; ${AI_NAME} reads it at the next gate.` : 'Locked: answers are given in ' + AI_NAME + ' chat. To change course, add a Note.')}"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg> Locked${lockWhy[q.id] ? `: ${esc(lockWhy[q.id])}` : ''}</span>${q.step === 'concepts' && q.why && a.answer === q.recommended ? `<span class="qsum-why" title="${esc(q.why)}">${esc(q.why)}</span>` : ''}${a.answer === 'change' && a.reason ? `<span class="qsum-why qsum-reason" title="${esc(a.reason)}">You asked: “${esc(a.reason)}”</span>` : ''}</summary>`
    + `<div class="qbody"><p class="qtext">${esc(q.text)}</p>`
    + (a.reason ? `<p class="why">Reason: ${esc(a.reason)}</p>` : '')
    // an applied Note with setup changes that came after this answer changed what it locked: say so on the answered card
    + (() => { const by = lastNotes.filter((n) => n.status === 'applied' && n.setup && tmOf(n.replied_at || n.at) > tmOf(a.at)); return by.length ? `<p class="why qnote-by">Changed by Note ${esc(by[by.length - 1].id)}: ${AI_NAME} applied it after this answer.</p>` : ''; })()
    + `<p class="muted why">Locked${lockWhy[q.id] ? ` because ${esc(lockWhy[q.id])}` : ''}. To change course, add a note in Notes; ${AI_NAME} reads it at the next gate.</p></div>`;
}

// the brief in one line, built once: the Brief card hint and the gate card share the same order (material · process · SF), the gate adds loads and mounts
// brief text in the Material pane's words and units: "Poisson's ratio 0.33", "2.81 g/cm³", "CNC milled"
const PROC_WORD = { mill: 'CNC milled', milling: 'CNC milled', cnc: 'CNC machined', print: '3D printed', fdm: '3D printed (FDM)', sls: '3D printed (SLS)', cast: 'Cast', turn: 'CNC turned' };
const plainMat = (s) => (s == null ? s : String(FM.materialDisplay(s)).replace(/\bnu\b/g, 'Poisson\'s ratio').replace(/\bSut\b/g, 'ultimate strength').replace(/\bE (?=\d)/g, 'Young\'s modulus ')
  .replace(/g\/cc\b/g, 'g/cm³').replace(/\bmm3\b/g, 'mm³').replace(/\baluminium\b/g, 'aluminum'));
const plainProc = (s) => (s == null ? s : PROC_WORD[String(s).trim().toLowerCase()] || String(s));
function briefLine(b, full) {
  const lcMax = full ? 60 : 40;   // the collapsed line names the load too
  const lc = b.load_cases ? (b.load_cases.length > lcMax ? b.load_cases.slice(0, lcMax - 1) + '…' : b.load_cases) : '';
  // the answered material (the saved setup) when the brief has none; no "material not set" text
  // a material or SF changed in Setup since the brief is what will be solved, so the line shows it
  const mat = materialDiff(b.material, lastSetup?.material, lastMatKeys) || b.material || lastSetup?.material?.name || '';
  const sf = lastSetup?.criteria?.sf_required ?? b.sf_required;
  // the objective create_upload fills in by itself ("analysis") is not a brief the user wrote
  const autoObj = b.by === 'mcp' && /^(frame )?analysis$/.test(b.objective || '');
  return [mat ? plainMat(mat) : '', plainProc(b.process), sf != null ? `SF ≥ ${fmt(sf)}` : '', lc, full && !autoObj && b.objective,
    full && b.mounting_interface && `mounts to ${String(b.mounting_interface).replace(/^inputs\//, '')}`,
    full && b.mating_parts?.length && `${b.mating_parts.length} mating part${b.mating_parts.length > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
}
// what Approve locks in, one plain sentence above the buttons
const LOCKS = { concepts: 'Picking a concept locks the design direction for the CAD step.', cad_review: 'Approving locks this geometry for the analysis.', setup: 'Approving locks this answer for the solve.', report: 'Your answer decides this result: accepting it lets ' + AI_NAME + ' mark the part finished; a rerun or change sends it back to work.', optimize: 'Your answer sets how ' + AI_NAME + ' optimises the part (or confirms its optimised result); then it moves on to Report.' };
let qNoCad = false; // this revision has no web model: the 3D view shows an older one
// others: the other open blocking Questions at the same gate; the agent waits for all of them
function qHTML(q, others = 0) {
  const id = q.id.toUpperCase();
  const noModel = q.step === 'cad_review' && qNoCad;
  const b = lastBriefObj || {};
  const bl = briefLine(b, true);
  // the brief in one line, so the gate can be judged without switching to the Steps tab
  // the step is the visible heading; the task title (kept for screen readers and the palette) would only repeat the question text; the id stays in a tooltip
  // the visible title is the same short title the feed and the Reopen dialog quote (qTitles), the long prompt sits below it
  const head = `<h3 class="qtitle${String(q.text || '').trim() ? ' sr-only' : ''}">${esc(qTitle(q))}</h3><div class="qmeta muted" title="Question ${esc(id)}"><span class="qstep">${esc(GLABEL[q.step] || q.step)}</span> · ${q.blocking === false ? 'question' : 'your answer needed'}${q.blocking === false ? ' · Optional: ' + AI_NAME + ' keeps going' : ''}</div><p class="qtext">${esc(q.text)}</p>`;
  // no model of this revision to look at: Approve carries a warning sign, and the card says what the 3D view shows
  // the options are listed as text only: the answer is given in the AI chat, not here
  const btns = `<ul class="qopts" aria-label="Options">${q.options.map((o) => `<li${o === q.recommended ? ' class="rec"' : ''}>${noModel && o !== 'change' ? '<span aria-hidden="true">⚠ </span>' : ''}${esc(qLabel(q, o))}${o === q.recommended ? ' <span class="muted">(recommended)</span>' : ''}</li>`).join('')}</ul>`;
  const noModelP = noModel ? `<p class="qwarn" role="note"><b>⚠ The 3D view shows an older revision.</b> This revision has no model to view here, so check it in your CAD before you approve.</p>` : '';
  const to3d = q.step === 'cad_review' && !noModel ? `<button type="button" class="sm to3d" data-to3d>${EYEICON}<span>Show 3D view</span></button>` : '';
  const nx = GATES[GATES.indexOf(q.step) + 1];
  const brief = bl ? `<p class="qbrief hint" title="From the brief"><b>Requirements:</b> ${esc(bl)} <button type="button" class="linkbtn" data-openbrief>All requirements</button></p>` : '';
  // the words name only the controls the card shows: no Approve button, no "Approve"; no change option, no "Request changes"
  const appr = q.options.includes('approve');
  const optDone = !!(lastB.size || lastB.topo), opt = (o) => isOpt(q.action_ids?.[q.options.indexOf(o)], optDone);   // an optimisation already ran, so accepting its result runs nothing more
  const toOpt = q.step === 'report' && q.options.some(opt);   // the loop can still have Optimize ahead
  // name only what the shown options do: the options that go on to Optimize, and "accepting as is" only when such an option exists
  const optNames = q.options.filter(opt).map((o) => `“${qLabel(q, o)}”`).join(' or ');
  const asIs = q.options.some((o) => o !== 'change' && !opt(o) && /accept|approve|as is|finish|done|sign/i.test(o));
  const redo = q.options.some(isRedo);
  const optGo = `${optNames} runs the Optimize step next${asIs ? '; accepting as is lets ' + AI_NAME + ' mark the part finished' : ''}`;
  const reportLock = toOpt ? `Your answer decides this result: ${optGo}${redo ? '; a rerun or change sends it back to work' : ''}.` : LOCKS.report;
  // a report Question without an Approve option (a rerun or accept-as-is pair) does not say that Approve finishes the part
  const go = q.step === 'optimize' ? `your answer lets ${AI_NAME} run or finish the optimisation, then move on to ${esc(GLABEL[nx])}` : toOpt ? `${AI_NAME} does what the option you pick says: ${esc(optGo)}`
    : q.step === 'report' && !q.options.includes('approve') ? `your pick decides: accepting moves ${AI_NAME} on to ${esc(GLABEL[nx])} and ${AI_NAME} marks the part finished; a rerun or change sends it back to work`
    : `${q.step === 'concepts' || !appr ? 'picking an option' : 'Approve'} lets ${AI_NAME} go on: it may still ask more at ${esc(GLABEL[q.step] || q.step)}, then moves on to ${esc(GLABEL[nx])}${nx === 'done' ? ' and marks the part finished' : ''}`;   // more Questions can follow at this gate, so the next gate is not promised // an optimize Question comes before the optimisation
  const next0 = nx ? `<details class="qmore"><summary>After your answer</summary><p class="qnext hint">What happens next: ${others ? `${AI_NAME} waits until you answer ${others === 1 ? 'the other open question' : `all ${others + 1} open questions`} at ${esc(GLABEL[q.step] || q.step)}; then ${go}` : go} <button type="button" class="linkbtn" data-loophelp>How the loop works</button></p></details>` : '';
  // without a model to view, the no-model callout needs the room: the brief folds so Approve stays in view
  const briefOut = ['cad_review', 'setup'].includes(q.step) && !noModel;
  // the next gate is always in view; only the brief folds away
  const next = (briefOut ? brief : brief ? `<details class="qmore"><summary>Requirements</summary>${brief}</details>` : '') + next0;
  // a reopened gate names the answer it replaces (server keeps it in status.reopened_from until a new answer)
  const ro = lastSt.reopened_from?.q === q.id && lastSt.reopened_from.answer != null ? `<p class="why qprev"><b>Your previous answer:</b> ${esc(qConfirmLabel(q, lastSt.reopened_from.answer))}</p>` : '';
  return head + ro + noModelP + (q.why ? `<p class="why"><b>${AI_NAME_CAP} says:</b> ${esc(q.why)}</p>` : '') + next
    // read-only: the lock rule and the options are shown, the answer is given in the AI chat
    + `<p class="qlock">${esc(((l) => (appr ? l : q.step === 'setup' ? 'Your answer sets this input for the solve.' : l.replace(/^Approving locks( in)?\b/, 'Your answer sets').replace(/^Approving\b/, 'Your answer')))((q.step === 'report' ? reportLock : LOCKS[q.step]) || (nx ? `Approving locks in ${GLABEL[q.step] || q.step} and sends ${AI_NAME} on to ${GLABEL[nx]}.` : 'Approving lets ' + AI_NAME + ' mark the part finished.')))}</p>`
    // with no AI, lead with what the user can do here: the question holds back the AI only, never a solve by hand
    + `<p class="qchat hint">${aiLinked ? '' : '<b>No AI is connected, and this question does not stop you.</b> ' + (cando().model ? 'Check the model in the 3D view, add supports and loads in the Setup tab, then press Full check.' : esc(cando().next.replace(/^./, (c) => c.toUpperCase()) + '.')) + ' To answer it, connect an AI. '}<b>Answer in ${AI_NAME} chat.</b> The options below are what you can tell ${AI_NAME}; they are not buttons here.</p><div class="opts">${btns}${to3d}</div>`;
}

// Question ids in agent log lines become the card titles the user sees ("Asked q-001 (material)" -> "Asked “Pick a concept to build”")
const qTitles = {};
const qNamed = (s) => s.replace(/\bq-(\d+)(?: \([^)]*\))?/gi, (m, n) => { const t = qTitles['q-' + n]; return t ? `“${t}”` : `question ${+n}`; });
// one empty-state pattern for every pane list (Questions, Notes): an icon, one sentence saying what will appear, one saying what to do
const EMPTY_ICONS = { q: 'M4 3.5h12v10l-4 3H4zM12 16.5v-3h4M7 7.5h6M7 10.5h4', note: 'M4 3.5h12v10l-4 3H4zM12 16.5v-3h4M7 7.5h6M7 10.5h4' };
const emptyState = (icon, what, todo) => `<div class="pane-empty"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${EMPTY_ICONS[icon] || icon}"/></svg><p><b>${esc(what)}</b> ${esc(todo)}</p></div>`;
function renderQuestions(qs) {
  for (const q of qs) qTitles[q.id] = qTitle(q);
  const list = $('qlist');
  const sorted = [...qs].sort((x, y) => (!!x.answer - !!y.answer) || (x.blocking === false) - (y.blocking === false) || x.id.localeCompare(y.id));
  openQs = sorted.filter((q) => !q.answer && !holds[q.id]?.sending);   // an answer whose POST is in flight is not open
  $('questions').classList.toggle('noq', !sorted.length);   // phones drop the empty card so the results come first
  if (!sorted.length) { list.innerHTML = emptyState('q', 'No questions yet.', 'Questions from ' + AI_NAME + ' show up here, and you answer them here.'); return; }
  list.querySelectorAll(':scope > span, :scope > .pane-empty').forEach((s) => s.remove());
  list.querySelector(':scope > .qhint')?.remove();
  const want = sorted.map((q) => q.id);
  for (const q of sorted) {
    // read-only: every locked row knows why it is locked (recomputed, so an answer that stopped being the newest says so)
    if (q.answer) lockWhy[q.id] = lockReason(q, qs);
    const others = q.answer || q.blocking === false ? 0 : qs.filter((x) => x.id !== q.id && !x.answer && !holds[x.id] && x.blocking !== false && x.step === q.step).length;   // one held or sending is answered
    const sig = JSON.stringify(q) + (lockWhy[q.id] || '') + others + JSON.stringify(lastNotes.map((x) => [x.id, x.status, !!x.setup]));
    let el = list.querySelector(`[data-qid="${q.id}"]`);
    if (el && qSig[q.id] === sig) continue;
    // an answer in its undo window keeps its pending card (buttons off): a redraw (another gate's answer changes `others`) would bring back live buttons and a second send (409)
    if (el && !q.answer && holds[q.id]) continue;
    const ae = document.activeElement;
    const keep = el?.contains(ae) ? (ae.dataset.opt != null ? `[data-opt="${ae.dataset.opt}"]` : ae.id && '#' + ae.id) : '';
    const wasOpen = el?.tagName === 'DETAILS' && el.open;
    const held = q.answer && holds[q.id] && !holds[q.id].sending && holds[q.id];   // our own answer in flight is not one from elsewhere
    if (held) { held.stop('elsewhere'); delete holds[q.id]; }
    const n = document.createElement(q.answer ? 'details' : 'div');
    n.dataset.qid = q.id;
    // a reopenable answer is not "locked": it carries its own class so the Reopen row styles and reads as open to change
    n.className = 'q ' + (q.answer ? 'locked' : 'open');
    if (q.answer && wasOpen) n.open = true;
    n.innerHTML = q.answer ? qLockedHTML(q) : qHTML(q, others);
    // "Answer now" lands on the card itself: Approve can be disabled until the CAD tick, so it cannot take focus
    if (!q.answer) { n.tabIndex = -1; n.setAttribute('role', 'group'); n.setAttribute('aria-label', `Open question: ${qTitle(q)}`); }
    wire(n, q);
    qSig[q.id] = sig;
    if (el) el.replaceWith(n); else list.append(n);
    if (held) { elsewhereNote(n, held.reason); n.querySelector('.elsewhere textarea, summary')?.focus(); }
    else if (keep && n.querySelector(keep)) n.querySelector(keep).focus();
    else if (el && ae === el && !q.answer) n.focus({ preventScroll: true });
    // the card just turned into its answered row: focus that was in the card (or dropped to body when its buttons disabled) lands on the row
    else if (el && q.answer && el.tagName !== 'DETAILS' && (el.contains(ae) || !ae || ae === document.body)) n.querySelector('summary')?.focus();
  }
  if (!sorted.some((q) => q.answer)) list.insertAdjacentHTML('beforeend', '<p class="qhint">Answered questions and notes appear here.</p>');
  const have = [...list.children].map((c) => c.dataset.qid).filter(Boolean);
  if (have.join() !== want.join()) {
    const focused = list.contains(document.activeElement);
    if (!focused) { want.forEach((id) => list.append(list.querySelector(`[data-qid="${id}"]`))); list.querySelector(':scope > .qhint') && list.append(list.querySelector(':scope > .qhint')); }
  }
}

const holds = {};
// answers this tab sent, laid on a bundle the server served before it stored them (30 s at most; dropped once the server has it or on reopen)
const sentAns = {};
function withSent(b) {
  let hit = false;
  for (const q of b.questions || []) {
    const s = sentAns[q.id]; if (!s) continue;
    if (q.answer || Date.now() - s.t > 30000) delete sentAns[q.id]; else { q.answer = s.a; hit = true; }
  }
  return hit;
}
// shown on the redrawn (locked) card when someone else answered while this tab held an answer
function elsewhereNote(card, reason) {
  const p = document.createElement('div'); p.className = 'elsewhere'; p.setAttribute('role', 'alert');
  p.innerHTML = `<p><b>Answered elsewhere</b> while your answer was waiting to send, so yours was not sent. Reopen the gate to change it.</p>`;
  if (reason) { const l = document.createElement('label'); l.textContent = 'Your reason (kept, copy it if you reopen)'; const t = document.createElement('textarea'); t.readOnly = true; t.value = reason; t.id = 'kept-' + card.dataset.qid; l.htmlFor = t.id; p.append(l, t); }
  if (card.tagName === 'DETAILS') card.open = true;
  card.querySelector('summary') ? card.querySelector('summary').after(p) : card.prepend(p);
}
// questions are read-only in the console: the answer is given in the AI chat (record_answer), so the card only offers the 3D view
function wire(card, q) {
  if (q.answer) return;
  card.querySelector('[data-to3d]')?.addEventListener('click', () => $('viewer').scrollIntoView({ block: 'start' }));
}

// ---------- notes ----------
const TAG_CLS = { Load: 'b-load', Fixture: 'b-fix', Geometry: 'b-geom', Topology: 'b-topo', Connection: 'b-conn', Mesh: 'b-mesh', FEA: 'b-fea' };
const TAG_RE = /^\[(Load|Fixture|Geometry|Topology|Connection|Mesh|FEA):\s*([^\]]+)\]\s*(.*)$/s;
function formatNoteBody(text) {
  const m = String(text || '').match(TAG_RE);
  if (!m) return `<p class="notebody">${esc(text)}</p>`;
  const [, cat, sub, rest] = m;
  return `<p class="notebody"><span class="badge ${TAG_CLS[cat] || ''}">${esc(cat)} · ${esc(sub)}</span> ${esc(rest)}</p>`;
}
let mob = null, lastSolveRec = null, nSig = '', lastNotes = [], lastFaces = [], lastResults = null, lastSetup = null, faceTags = new Map();
// the word for a failed run, set each tick: Below SF when the results say the SF failed (same rule as the home list), else Solve error
let failWord = 'Solve error';
// the last run (refused, failed or stopped) wrote no result and the earlier one is back: it is current, not a solve error
const KEPT_WORD = 'Last run gave no result · earlier result kept';
let solvingNow = false; // a console solve is running (set each tick): the verdict on screen is the previous run's
let inconsRun = false; // bundle consistency: the run's two stresses disagree, so its SF is not trusted (set each tick)
function anchorChip(a) {
  if (a?.face != null && a.face >= 0) return `<button type="button" class="sm face-btn" data-face="${esc(a.face)}">Face ${esc(a.face)}</button>`;
  if (Array.isArray(a?.point) && a.point.length === 3) {
    const pt = a.point.map((v) => fmtLen(Number(v))).join(', ');
    return `<span class="badge pt-chip" title="Point (${esc(a.point.join(', '))} mm)">Point (${esc(pt)})</span>`;
  }
  return '';
}
// one line under every Note: the agent's reply, or where it will appear while the Note is still pending
// the one word for a note's state, on its badge and on the Notes button: with no AI connected nothing is pending, it is saved
const noteState = (n) => (!aiLinked && (n.status || 'pending') === 'pending' ? 'saved' : n.status || 'pending');
function noteReply(n, cls) {
  if (n.reply) return `<p class="${cls}">${AI_NAME_CAP} (${esc(n.status || 'replied')}): ${esc(n.reply)}</p>`;
  return '';   // the sentence for a note still waiting is the same for every note: said once under the list (noteWaitingText)
}
// the one sentence under the Notes list when any note is still waiting (never repeated per note)
const noteWaitingText = (notes) => (notes.some((n) => !n.reply && (n.status || 'pending') === 'pending')
  ? (aiLinked ? 'No reply yet. ' + AI_NAME_CAP + ' checks Notes before each solve and after each result.'
    : 'No AI is connected: notes stay saved here without changing the part. Connect ' + AI_NAME + ' on the home page for replies.') : '');
function renderNotes(notes) {
  lastNotes = notes || [];
  const sig = JSON.stringify([lastNotes, unitSys, aiLinked]);
  if (sig === nSig) return;
  nSig = sig;
  $('nlist').innerHTML = lastNotes.length ? lastNotes.map((n) => `<div class="note"><div class="notehead muted" title="Note ${esc(n.id.toUpperCase())}">${when(n.at)}`
    + `${anchorChip(n.anchor)}${n.stop ? ' · <b>Stop requested</b>' : ''}<span class="badge st-${esc(n.status || 'pending')}">${esc(noteState(n))}</span></div>${formatNoteBody(n.text)}`
    + noteReply(n, 'note-reply muted')
    + `${(n.status || 'pending') === 'pending' ? `<button type="button" class="sm" data-withdraw="${esc(n.id)}">Withdraw</button>` : ''}`
    + `${n.setup ? `<details class="note-setup"><summary>Analysis settings change</summary><dl class="note-kv">${Object.entries(n.setup).map(([k, v]) => `<dt>${esc(k.replace(/_/g, ' '))}</dt><dd class="mono">${esc(typeof v === 'object' ? JSON.stringify(v) : String(v))}</dd>`).join('')}</dl></details>` : ''}</div>`).join('') + (noteWaitingText(lastNotes) ? `<p class="note-reply muted">${esc(noteWaitingText(lastNotes))}</p>` : '')
    : emptyState('note', 'No notes yet.', 'Write one in the box above to leave a message for ' + AI_NAME + '.');
  if (V?.mesh) rebuildBCGlyphs();
  const npend = lastNotes.filter((n) => n.status === 'pending').length;   // pending Notes stay visible on the outline button
  if ($('ncount')) { $('ncount').textContent = npend ? `${npend} pending` : ''; if (npend && !aiLinked) $('ncount').textContent = `${npend} ${noteState({})}`; $('ncount').hidden = !npend; }
}
$('nlist').addEventListener('click', (e) => {
  const w = e.target.closest('[data-withdraw]');
  if (w) { window.fea.withdrawNote(w.dataset.withdraw); return; }   // fea.js posts it, then refreshes the notes list
  const b = e.target.closest('[data-face]');
  const fid = b ? +b.dataset.face : -1;
  if (b && fid >= 0 && V?.data?.face_ids.includes(fid)) { pickFace(V, fid, false); $('viewer').scrollIntoView({ block: 'nearest' }); }
});
const postNote = (text, anchor, stop, setup) => api(`/api/parts/${encodeURIComponent(P)}/notes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, anchor, stop, ...(setup ? { setup } : {}) }) });
let okTimer = null;
$('ntext')?.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); $('noteform')?.requestSubmit(); } });
$('noteform').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const text = $('ntext').value.trim(), btn = $('nsubmit');
  $('nerr').textContent = ''; $('nnok').textContent = '';
  if (!text) { $('nerr').textContent = 'Write something first.'; setInvalid($('ntext'), true); $('ntext').focus(); return; }
  const anchor = $('nanchor').checked && picked != null ? { face: picked } : null;
  btn.disabled = true;
  $('nnok').textContent = '';
  const titlesBefore = new Set([...document.querySelectorAll('#nlist .note .notehead')].map((h) => h.title));
  try {
    await postNote(text, anchor, false);
    $('ntext').value = ''; $('nanchor').checked = false;
    $('nnok').textContent = aiLinked ? 'Note saved · pending until ' + AI_NAME + ' reads it (listed below)' : 'Note saved with the part (listed below)'; toast('Note added', { kind: 'success' });
    clearTimeout(okTimer); okTimer = setTimeout(() => ($('nnok').textContent = ''), 6000);
    // the composer folds away once the note is sent; "Write another note" opens it again
    $('noteform').hidden = true; $('nnew').hidden = false; $('nnew').focus();
    // once the list re-renders, the card that was not there before comes into view
    Promise.resolve(tick(true)).then(() => [...document.querySelectorAll('#nlist .note')].find((c) => !titlesBefore.has(c.querySelector('.notehead')?.title))?.scrollIntoView({ block: 'nearest' }));
  } catch (e) { $('nerr').textContent = e.message; toast(e.message, { kind: 'error' }); }
  btn.disabled = false; btn.textContent = 'Send note';
});
const showNoteForm = () => { $('noteform').hidden = false; $('nnew').hidden = true; };
$('nnew').addEventListener('click', () => { showNoteForm(); $('ntext').focus(); });

// quick rotating / topology constraint note builder
const tnKind = $('tn-kind'), tnAxisRow = $('tn-axis-row'), tnNWrap = $('tn-n-wrap'), tnKeepWrap = $('tn-keep-wrap');
const syncTn = () => {
  if (!tnKind) return;
  const k = tnKind.value;
  tnAxisRow?.classList.toggle('hide', k === 'keep');
  tnNWrap?.classList.toggle('hide', k !== 'cyclic');
  tnKeepWrap?.classList.toggle('hide', k !== 'keep');
};
tnKind?.addEventListener('change', syncTn);
syncTn();
$('topoform')?.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const k = tnKind.value, ax = ($('tn-axis')?.value || '').toUpperCase(), extra = ($('tn-note')?.value || '').trim();
  const errEl = $('tn-err'), go = $('tn-go');
  errEl.textContent = '';
  let text = '';
  if (k !== 'keep' && !ax) { errEl.textContent = 'Choose an axis.'; $('tn-axis')?.focus(); return; }
  if (k === 'cyclic') {
    const n = Math.max(2, Math.min(64, parseInt($('tn-n')?.value || '4', 10) || 4));
    text = `[Topology: Rotating / Cyclic] N=${n} around ${ax} axis (treat as rotating part; cyclic symmetry & multi-angle load sweep)${extra ? ' · ' + extra : ''}`;
  } else if (k === 'extrude') {
    text = `[Topology: Extrude] Uniform 2D through-cutouts along ${ax} axis${extra ? ' · ' + extra : ''}`;
  } else if (k === 'mirror') {
    text = `[Topology: Mirror] Mirror symmetry across ${ax}=0 plane${extra ? ' · ' + extra : ''}`;
  } else if (k === 'keep') {
    const kp = ($('tn-keep')?.value || '').trim();
    if (!kp) { errEl.textContent = 'Describe which regions must stay solid.'; $('tn-keep')?.setAttribute('aria-invalid', 'true'); $('tn-keep')?.focus(); return; }
    text = `[Topology: Keep solid] ${kp}${extra ? ' · ' + extra : ''}`;
  }
  go.disabled = true;
  if (await holdUndo('Constraint note', go)) { go.disabled = false; go.textContent = 'Save constraint note'; return; }
  try {
    await postNote(text, null, false);
    if ($('tn-keep')) $('tn-keep').value = '';
    if ($('tn-note')) $('tn-note').value = '';
    $('toponote').open = false;
    $('nok').textContent = 'Topology constraint saved';
    clearTimeout(okTimer); okTimer = setTimeout(() => ($('nok').textContent = ''), 4000);
    tick(true);
  } catch (e) { errEl.textContent = e.message; }
  go.disabled = false; go.textContent = 'Save constraint note';
});

// stop job: confirm dialog, then stop the queued or running solve now (console or MCP job) and a Note with stop:true for the agent
let stopNoneSeen = false;   // the last Stop now found nothing to stop; a second Stop now posts the stop Note on purpose
$('stopbtn').addEventListener('click', () => { stopNoneSeen = false; $('stoperr').textContent = ''; $('stopdlg').showModal(); $('stoptext').focus(); });
$('stopcancel').addEventListener('click', () => $('stopdlg').close());
$('stopform').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const text = $('stoptext').value.trim();
  if (!text) { $('stoperr').textContent = 'Give a reason.'; setInvalid($('stoptext'), true); $('stoptext').focus(); return; }
  const go = $('stopgo'), lab = go.textContent;
  go.disabled = true; go.textContent = 'Stopping…'; go.setAttribute('aria-busy', 'true'); $('stoperr').textContent = '';
  try {
    let r = null;
    try { r = await api(`/api/parts/${encodeURIComponent(P)}/solve/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: text }) }); }
    catch (e) { if (e.status !== 409) throw e; } // 409: no solve is queued or running; the stop Note still halts your AI
    // a run that ended before the click: the Note says nothing was stopped, and the dialog stays open with that message (a toast was missed)
    const NONE = 'Nothing was stopped: no run was queued or running (it had already finished).';
    // nothing stopped: no stop Note unless the user asks for it with a second Stop now (it would halt the agent for nothing)
    if (!r && !stopNoneSeen) { stopNoneSeen = true; $('stoperr').textContent = `${NONE} No Note was posted. To halt ${AI_NAME} anyway, click Stop now again (it posts your reason as a stop Note); otherwise Cancel.`; go.disabled = false; go.textContent = lab; go.removeAttribute('aria-busy'); tick(true); return; }
    await postNote(r ? text : `${text}\n\n(${NONE} This Note only halts ${AI_NAME} at its next step.)`, null, true); $('stoptext').value = '';
    if (!r) { stopNoneSeen = false; $('stoperr').textContent = `${NONE} Your stop Note was posted and says so; ${AI_NAME} halts at its next step.`; go.disabled = false; go.textContent = lab; go.removeAttribute('aria-busy'); tick(true); return; }
    $('stopdlg').close();
    toast(r ? `Job stopped${r.kept_previous ? '; the previous result is kept' : ''}. ${AI_NAME_CAP} gets your stop Note.` : 'Nothing to stop: no run was queued or running (it may have just finished). Your stop Note was posted, so ' + AI_NAME + ' halts at its next step.', { kind: r ? 'success' : 'info', ms: r ? 3000 : 9000 }); // say plainly that the run had finished and the Note went anyway
    tick(true);
  }
  catch (e) { $('stoperr').textContent = e.message; }
  go.disabled = false; go.textContent = lab; go.removeAttribute('aria-busy');
});

// ---------- failed or stopped run ----------
function lastFeedLine() {
  const li = document.querySelector('#feedlog .fl .m');   // the feed is newest first
  return li ? li.textContent.trim().slice(0, 240) : '';
}
function failedHTML(st) {
  const lf = lastFeedLine();
  return `<div class="failbox" role="status"><p><b>Run stopped at ${esc(GLABEL[st.gate] || sent(st.gate || 'the brief'))}.</b> ${esc(st.cause || st.msg || 'No reason was recorded.')}</p>`
    + (st.cause && st.msg ? `<details class="faildet"><summary>Details for support</summary><p class="mono">${esc(st.msg)}</p></details>` : '')
    + (lf && lf !== st.msg ? `<p class="muted">Last message from ${AI_NAME}: ${esc(lf)}</p>` : '')
    + `<p class="muted">Work done so far is kept.</p></div>`;
}
// "Exclude this zone and re-evaluate": add the governing peak's connection region to criteria.exclude (the saved setup, and its console copy),
// then start the same kind of run again. The raw result stays shown until the new run finishes.
async function excludeZone(btn) {
  const bnd = window.__feaBundle, sing = peakZone(bnd?.results, bnd?.setup);
  if (!sing || !bnd?.setup) { toast('This result no longer has a zone to exclude. Reload the page.', { kind: 'error' }); return; }
  if (window.fea?.dirty?.()) { toast('You have unsaved setup edits. Save or undo them first, then exclude this zone.', { kind: 'error' }); return; }
  const add = (s) => ({ ...s, criteria: { ...(s.criteria || {}), exclude: [...(s.criteria?.exclude || []), sing.raw] } });
  const mode = bnd.solve?.mode === 'coarse' ? 'coarse' : 'full', hdr = { 'Content-Type': 'application/json' }, id = encodeURIComponent(P);
  btn.disabled = true;
  try {
    await api(`/api/parts/${id}/setup`, { method: 'POST', headers: hdr, body: JSON.stringify({ setup: add(bnd.setup), check_only: false, ...(bnd.setup_ui ? { ui: add(bnd.setup_ui) } : {}) }) });
    await api(`/api/parts/${id}/solve`, { method: 'POST', headers: hdr, body: JSON.stringify({ mode }) });
    toast(`${sing.name} zone excluded; ${mode === 'coarse' ? 'quick look' : 'full check'} started`, { kind: 'success' });
    tick(true);
  } catch (e) { btn.disabled = false; toast(e.message, { kind: 'error' }); }
}
function showPeakOnModel() {
  showPeak = true;
  const fs = $('field'); if (fs.value !== 'mises' && [...fs.options].some((o) => o.value === 'mises')) { fs.value = 'mises'; fs.dispatchEvent(new Event('change')); } // pin must read the verdict stress, not SF
  V?.draw?.();
  $('canvas').scrollIntoView({ block: 'nearest' });
}
// the "See what to do next" list (fea.js fills it) has the same Exclude and Show on model buttons as the verdict block
$('fea-nextlist')?.addEventListener('click', (e) => { const ez = e.target.closest('[data-exclude-zone]'); if (ez) { excludeZone(ez); return; } if (e.target.closest('[data-showpeak]')) showPeakOnModel(); });
$('resbody').addEventListener('click', (e) => {
  const g = e.target.closest('[data-goto]'); if (g) clickId(g.dataset.goto);
  const ez = e.target.closest('[data-exclude-zone]'); if (ez) { excludeZone(ez); return; }
  if (e.target.closest('[data-showpeak]')) showPeakOnModel();
  if (e.target.closest('[data-openrep]')) {
    const r = $('report');
    if (r.classList.contains('hide')) { location.href = `report.html?p=${encodeURIComponent(P)}`; return; } // no report text in the bundle: the report page is the deliverable
    r.open = true; r.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); $('repsum').focus();
  }
});
$('loaderr').addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) { $('loaderr').textContent = 'Retrying…'; tick(); } if (e.target.closest('[data-reload]')) location.reload(); });

// ---------- results, report, pictures ----------
const CLS = { t: '', n: ' class="num"', c: ' class="ctr"' };
function table(head, rows, cols) {
  const c = (i) => CLS[cols[i] || 't'];
  return `<div class="tablewrap"><table><thead><tr>${head.map((h, i) => `<th${c(i)}>${esc(h)}</th>`).join('')}</tr></thead><tbody>`
    + rows.map((r) => `<tr>${r.map((v, i) => `<td data-label="${esc(head[i])}"${c(i)}><span class="cv">${v}</span></td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
}
// neutral as a string ("Untrusted", "Out of date") replaces the verdict: those results must not read Pass or Fail
// neutral true = an earlier revision's verdict: grey, and it says "was"
const yn = (b, neutral, label = b ? 'Pass' : 'Fail') => typeof neutral === 'string' ? `<span class="badge">${neutral}</span>` : neutral === true ? `<span class="badge">was ${label}</span>` : `<span class="badge${b ? ' b-pass' : ' b-failed'}">${label}</span>`;
const dash = (v) => (v == null ? '–' : fmt(v));
// inch units: 4 significant figures, always lb so every part reads the same unit (0.004630 lb)
const massDisp = (kg) => {
  if (unitSys === 'si' || typeof kg !== 'number' || !Number.isFinite(kg)) return fmtU(kg, 'mass');
  const lb = conv(kg, 'mass');
  return U(qty(lb), 'lb');   // one mass unit per unit setting
};
// the probe's own field (setup.probes) decides its unit; the name is only a guess for probes the setup does not define ("umax" is a length)
const probeKind = (p) => ({ U: 'len', S: 'stress' }[lastSetup?.probes?.[p]?.field]) || (/(^|_)u(x|y|z|mag)?(_|$)/i.test(p) ? 'len' : /(^|_)(vm|s\d|sig)|^verdict$/i.test(p) ? 'stress' : '');
const unitOf = (p) => { const k = probeKind(p); return k ? us()[k].u : /^f\d+$/i.test(p) ? 'Hz' : /(^|_)sf/i.test(p) ? 'ratio' : ''; };   // a mode frequency is in Hz
const kpi = (label, val, sub, ok, neutral) => `<div class="kpi${ok === false && !neutral ? ' fail' : ''}"><span class="k-label">${esc(label)}</span><span class="k-val">${val}</span>`
  + `${sub ? `<span class="k-sub">${sub}</span>` : ''}${ok == null ? '' : ' ' + yn(ok, neutral)}</div>`;
const kv = (rows) => `<dl class="kv">${rows.filter((r) => r[1] != null).map(([k, v, t]) => `<dt>${esc(k)}</dt><dd${t ? ` class="${t === 'n' ? 'num' : 'mono'}"` : ''}>${v}</dd>`).join('')}</dl>`;
const PROBE = { tip_uz: ['Tip deflection uz', 'Tip deflection'], vm_max: ['Verdict stress (von Mises)', 'Verdict stress'], verdict: ['Verdict stress (von Mises, excluded regions left out)', 'Verdict stress'] }; // vm_max is the SF's stress: Details and the report call it Verdict stress
// engine mode probes: bf1 = buckling factor of mode 1, f1 = frequency of mode 1
let vmExcl = false; // the shown run's SF leaves regions out (criteria.exclude): its vm_max probe is then the peak over the whole part, not the verdict stress (set each tick)
const probe = (id, short) => (id === 'vm_max' && vmExcl ? [vmPeakName(lastSetup), vmPeakName(lastSetup)] : PROBE[id])?.[short ? 1 : 0]   // named for the probe's real region, "all regions" only for ALL
  || String(id).replace(/^bf(\d+)$/i, 'Buckling factor, mode $1').replace(/^f(\d+)$/i, 'Mode $1 frequency').replace(/^(?!Buckling|Mode \d).*$/, (s) => sent(s));
const sec = (title, prov) => `<h2>${esc(title)}</h2><p class="prov">${esc(prov)}</p>`;
const pct = (v) => (v == null ? null : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
const HC = { concept: 'Concept', sigma_max: 'Max stress σ', sf: 'Estimated SF', mass: 'Mass' };
const hcRow = (k, v) => {
  let [, n, u = ''] = k.match(/^(.*?)(?:_(MPa|mm|g|kg|Nmm|Nm|N|deg|Hz|rad))?$/);
  const kind = unitKind(u);
  let val;
  if (v && typeof v === 'object') {
    val = Object.entries(v).map(([a, x]) => { const [l, y] = hcRow(a, x); return `${esc(l)} ${y}`; }).join(', ');
  } else if (n === 'sf' && typeof v === 'number') {
    val = v >= 10 ? '10+' : v.toFixed(2);
  } else if (kind && typeof v === 'number') {
    const siVal = u === 'g' ? v / 1000 : u === 'Nm' ? v * 1000 : v;
    val = u === 'kg' && unitSys === 'si' ? U(fmt(v), 'kg') : fmtU(siVal, kind);
  } else {
    const uDisp = u === 'deg' ? '°' : u;
    val = uDisp ? U(fmt(v), uDisp) : fmt(v);
  }
  return [HC[n] || sent(n), val];
};
function extraMetric(x) {
  if (!x) return '–';
  const lvs = Object.keys(x.levels || {});
  const probes = x.levels?.fine?.probes || x.levels?.coarse?.probes || (lvs.length ? x.levels[lvs[lvs.length - 1]]?.probes : null) || {};
  const fmtM = (v) => fmt(Math.abs(v) >= 1000 ? Math.round(v) : +v.toPrecision(3));
  if (x.analysis === 'buckle') {
    // the buckling factor is the lowest positive one: a negative factor is a mode of the reversed load
    const bfs = Object.keys(probes).filter((p) => /^bf\d+$/i.test(p) && typeof probes[p] === 'number');
    const k = bfs.filter((p) => probes[p] > 0).sort((a, b) => probes[a] - probes[b])[0] || bfs[0];
    if (k != null && typeof probes[k] === 'number') return `${esc(k)} = ${fmtM(probes[k])}`;
  }
  if (x.analysis === 'modal') {
    const k = Object.keys(probes).find((p) => /^f1$/i.test(p)) || Object.keys(probes).find((p) => /^f\d+/i.test(p));
    if (k != null && typeof probes[k] === 'number') return `${esc(k)} = ${U(fmtM(probes[k]), 'Hz')}`;
  }
  if (x.sf?.value != null) return `SF ${fmtM(Number(x.sf.value))}`;
  const fk = Object.keys(probes)[0];
  if (fk != null && typeof probes[fk] === 'number') return `${esc(fk)} = ${fmtM(probes[fk])}`;
  return '–';
}
let setupBlocked = false;   // fea.js fixFirst: a setup gap blocks Solve
let resSig = '', isStale = false, lastResArgs = null, stopPend = false, setupStale = '';
// the AI connector address from /api/ai: '' when this server has no MCP_URL, so a pasted prompt could not reach an AI (null = not loaded yet)
let aiUrl = null;
api('/api/ai').then((j) => { aiUrl = j.url || ''; if (lastResArgs) { resSig = ''; renderResults(...lastResArgs); } }).catch(() => {});
let lastBriefObj = null;
// done parts with no results payload: show the sign-off from the status message and the brief (no invented numbers)
// running but silent past the stall limit: lead with the stall, not "working", and offer the way out
function stalledHTML(st, sl) {
  return `<div class="verdict stalled" role="status"><b>Stalled</b> · ${esc(GLABEL[st.gate] || 'this step')} · ${esc(sl.age)}</div>`
    + `<p>The job is still marked running, but ${AI_NAME} has not reported since ${when(st.updated)}, so the last Feed line may be out of date. Ask ${AI_NAME} to continue the job and the job continues. <button type="button" class="linkbtn" data-loophelp>What does Stalled mean?</button></p>`
    + `<div class="rs-acts"><button type="button" class="sm" data-goto="t-r-feed">Open Feed</button></div>`
    + aiPromptHTML(`Use the Ratchet connector. Continue part "${P}": call get_answers and job_status, then carry on from where you stopped.`);
}
// the text that hands this part to the user's own AI (the connector is set up on the Parts page)
const startPrompt = () => `Use the Ratchet connector. Call get_workflow, then call create_upload(part_id=${P}) and run the design loop for this part.`;
let aiPromptNow = ''; // the prompt the hand-off panel shows, kept for More > Copy AI prompt (set on every status refresh, panel shown or not)
const continuePrompt = () => `Use the Ratchet connector. Call get_workflow, then continue part ${P}.`;
// the sample bar's zip is no deliverable: the way to one for a user who has no STEP file
const noStepHint = () => (aiUrl === '' ? 'No STEP file? For a plain rectangular block, use “Make a block by size” in the Setup tab. For other shapes, draw the part in a CAD tool (Onshape has a free plan) and export it as STEP.' : 'No STEP file? ' + AI_NAME_CAP + ' can make the model: in the Results tab, open “No CAD file? Have ' + AI_NAME + ' make the model”.');
// the part id in a prompt stays on one line (it only breaks when it is wider than the box)
const idKeep = (html) => html.replace(esc(P), `<span class="idk">${esc(P)}</span>`);
const aiPromptHTML = (text) => `<div class="ai-copy"><span class="ai-k">Prompt for ${AI_NAME}</span><code>${idKeep(esc(text))}</code><button type="button" class="sm" data-copy-prompt>Copy</button></div>`;
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy-prompt]'); if (!b) return;
  try { await navigator.clipboard.writeText(b.previousElementSibling.textContent); copied(b); toast('Prompt copied', { kind: 'success' }); }
  catch { toast('Could not copy', { kind: 'error' }); }
});
// gate card "Full brief": Steps tab, brief card open and in view
document.addEventListener('click', (e) => { if (!e.target.closest('[data-openbrief]')) return; clickId('t-l-model'); const b = $('brief'); if (b) { b.open = true; b.scrollIntoView({ block: 'nearest' }); b.querySelector('summary')?.focus(); } });
// reached SF on a done part: results.json first, else the report's first "SF n" line, else the sign-off message (never invented)
function reachedSf(st) {
  if (Number.isFinite(Number(lastResults?.sf?.value)) && lastResults.sf.value !== null) return { v: Number(lastResults.sf.value), req: lastResults.sf.required, src: 'results file' };
  // numbers need a digit ("SF." or "SF n/a" is not an SF); a non-finite value means no reached SF at all
  const rm = (window.__report || '').match(/\bSF\**\s*[=:]?\s*\**(\d+(?:\.\d+)?)\**(?:\s*\((?:needs|required)\s*(\d+(?:\.\d+)?)\))?/i);
  if (rm) return { v: Number(rm[1]), req: rm[2] != null ? Number(rm[2]) : null, src: 'report' };
  const mm = (st.msg || '').match(/SF\s*[=:]?\s*(\d+(?:\.\d+)?)/i);
  return mm ? { v: Number(mm[1]), req: null, src: 'sign-off message' } : null;
}
function doneSummary(st) {
  const got = reachedSf(st), rq = got?.req ?? lastBriefObj?.sf_required;
  const margin = got && rq ? Math.round((got.v / rq - 1) * 100) : null;
  return `<div class="verdict pass" role="status"><b>SIGNED OFF</b> · ${esc((st.msg || 'Done').replace(/^Signed off:?\s*/i, '') || 'Done')}</div>`
    + `<div class="kpis">${got ? kpi('Reached SF', esc(fmtSf(got.v)), `${margin != null ? `${margin >= 0 ? '+' : ''}${margin}% margin · ` : ''}from the ${esc(got.src)}`, rq != null ? got.v >= rq : null)
      : kpi('Reached SF', 'Not saved', 'no results file or report SF')}${rq != null ? kpi('Required SF', `≥ ${esc(fmt(rq))}`, '') : ''}</div>`
    ; // no "Open report files" button: with report text the Report disclosure below is the one control, and with none there is nothing to open (UX-187)
  // no "no 3D" note here: the empty viewport itself says why (vmsg), once
}
// results.json left from an earlier revision: the part is back at or before the Analysis step
const staleResults = (b, st) => revStale(st, b.results, b.geom_newer);   // one stale rule with the header and report.html (status.js revStale)
// what the Download zip holds right now, in the button's own words
// the tooltip holds the contents as far as 200 characters allow, then says there is more
const zipGuide = (b, head = '') => {
  const lead = `${head} Open START_HERE.txt first. Inside: `, items = b.zip || [], kept = [];
  for (const it of items) { if ((lead + [...kept, it].join(', ') + ', and more.').length > 200) break; kept.push(it); }
  return lead.trim() + ' ' + kept.join(', ') + (kept.length < items.length ? ', and more.' : '.');
};
function downloadLabel(b) {
  const st = b.status || {}, solve = b.solve?.state;
  const sf = b.results?.sf, rv = st.revision ?? st.rev;
  const num = sf?.value == null || b.sample_geometry || staleResults(b, st) ? '' : ` SF ${fmtSf(sf.value)} (required ${fmt(sf.required)}) is for the built geometry${rv != null ? `, Rev ${rv}` : ''}.`;
  if (b.sample_geometry) return zipGuide(b, `Download sample bar .zip, not your part.${num}`);
  if (st.state === 'done') return zipGuide(b, `Download all files (.zip): report, results and model in one file.${num}`);
  const why = st.state === 'running' || solve === 'running' ? 'a run is still going, so the zip may be missing results'
    : [st.state, solve].some((s) => s === 'failed' || s === 'stopped') ? 'the last run did not finish, so the zip may be missing results'
    : !b.results ? 'there are no solve results yet'
    : staleResults(b, st) ? 'its results are from the previous revision' : '';
  if (why) return zipGuide(b, `Download all files (.zip). Not ready: ${why}.${num}`);
  // no "yet": a solve from the Setup tab never gets a report later, so do not promise one
  return zipGuide(b, `Download all files (.zip): complete with the latest solve results${b.report ? ' and report' : '. It has no written report; the results are inside'}${st.state === 'waiting' ? '; not signed off yet' : ''}.${num}`);
}
// the same list on the Results card, so nobody has to open the zip to learn what is in it
const zipSummary = () => (window.__zip?.length ? `<p class="muted">The <b>Download all files (.zip)</b> button (top bar) holds: ${esc(window.__zip.join('; '))}.${window.__zipReport ? '' : ' <b>No written report</b> was made for this part, so the zip has none: this screen is the summary.'}</p>` : '');
// the empty Results pane names what is still missing before a solve (supports and loads, Save, the open question), not always "add supports"
function solveNext() {
  const f = window.fea, unsaved = !!f?.dirty?.(), openQ = (window.__feaBundle?.questions || []).some((q) => !q.answer && q.blocking !== false);
  if (!cando().model) return cando().next.replace(/^./, (c) => c.toUpperCase()) + '.';
  if (!f?.ready?.()) return 'Add supports and loads in the Setup tab, then press Full check.';
  const todo = [unsaved && 'let the setup save (Ctrl+S saves now)', openQ && 'answer the open question in ' + AI_NAME + ' chat'].filter(Boolean);
  return todo.length ? `Supports and loads are in. Next: ${todo.join(', then ')}, then press Full check.` : 'Supports and loads are saved: press Full check in the Setup tab.';
}
let lastNext = '';
function renderResults(r, hc, topo, size, extra, st, props, dfm, recon) {
  lastResults = r;
  lastResArgs = [r, hc, topo, size, extra, st, props, dfm, recon];
  window.__gate = st.gate; window.__rev = st.revision ?? st.rev;
  const sig = JSON.stringify([r, hc, topo, size, extra, st.gate, st.state, props, dfm, recon, unitSys, inconsRun, setupStale, solvingNow, lastSetup?.material, lastSolveRec?.state, lastSolveRec?.msg, setupBlocked, window.__canStep, window.__stepExp?.state, window.__sample, window.__zip, !window.__report, window.__feaBundle?.prev_kept, window.__feaBundle?.dfm_note, (lastNext = solveNext())]);
  if (sig === resSig) return;
  resSig = sig;
  const chip = $('verdictchip');
  // results written by this analysis (done, or failed on its own check) are current; only an earlier gate means a previous revision
  // stale = the results belong to an earlier geometry revision; setupOld = same geometry, but the setup changed since the solve
  // (an unsaved draft, or a saved setup not solved yet). setupOld keeps the numbers on screen, marked out of date, never "Not analysed yet".
  const stale = revStale(st, r, st.geomNewer);
  // a queued or running agent rerun set the last result aside: it stays shown, verdict and pictures, until the run lands
  const prevRun = !!r && !!window.__feaBundle?.prev_kept;
  const setupOld = !!r && !stale && !!setupStale && !prevRun;
  const mute = stale ? true : inconsRun ? 'Untrusted' : setupOld ? 'Out of date' : false;
  // name the cause when it is known (the verdict's yield is not the saved material's)
  const yNow = lastSetup?.material?.yield_MPa, yRes = r?.sf?.yield_MPa;
  const matChanged = typeof yNow === 'number' && typeof yRes === 'number' && Math.abs(yNow - yRes) > 1e-6 * Math.max(1, yNow);
  const fixFirst = setupBlocked;   // the setup itself blocks Solve: never offer a Solve here
  const oldTxt = setupStale === 'draft' ? 'previous setup: you have unsaved edits' : `previous setup${matChanged ? ' (material changed)' : ''}: ${fixFirst ? 'fix the setup first' : 'solve again to update'}`;
  isStale = stale;
  // #viewstale belongs to renderViews (previous-revision shape); stale results are marked on the Results card
  if (V) recolor(); // the legend's "previous setup" tag follows the setup flag too
  const dfmFail = !!(dfm && dfm.pass === false);
  const fat = r?.fatigue, fatFail = !!fat && (fat.pass === false || (fat.n_min != null && fat.required != null && fat.n_min < fat.required));
  const allPass = !!(r && r.pass) && !dfmFail && !fatFail;
  const why = [fatFail && !(r && r.pass === false) ? 'fatigue' : '', dfmFail ? 'DFM' : ''].filter(Boolean).join(', ');
  // the header chip is the always-present Results control; it carries the verdict only while the results match the current gate
  const shown = r && (prevRun || (!stale && !setupOld));
  // the sample bar is not the user's part: no pass/fail verdict or headline SF for it, only "not checked"
  const sample = !!window.__sample;
  // an inconsistent run is never Pass or Fail: it reads Re-run needed; with no results at all the chip has nothing to show, so it is disabled
  const incons = shown && inconsRun;
  // a static run with no SF, fatigue or checks has nothing behind a Pass: the chip says so instead (fea-model.js sfMissing, the report's rule too)
  const noSf = allPass && sfMissing(r);
  // the one verdict (fea-model.js verdictOf): chip, tile, Details, tree, status line and report all read it
  const vdct = verdictOf(r, { dfm, setup: lastSetup, untrusted: !!inconsRun, canSolve: !fixFirst });
  document.body.dataset.nosf = r && sfMissing(r) ? '1' : '';   // md.js figure captions
  chip.className = 'badge' + (shown && sample && !incons ? ' b-waiting' : shown && !incons && !noSf ? (r.converged === false ? ' b-waiting' : allPass ? ' b-pass' : ' b-failed') : '');
  // while a solve runs, the verdict shown is the previous run's until the new results land
  // one wording for the setup-changed state, draft or saved: plain text (no span, so no flex gap before the colon)
  // out-of-date results keep their verdict, with the reason after it in words (never only a glyph)
  // an unconverged mesh: the SF is not reliable, so the chip never reads Pass or Fail beside it (verdict_summary sets unproven)
  const unproven = vdct.state === 'notproven';
  const verdictHtml = unproven ? vdct.headline : r && !inconsRun ? (noSf ? 'SF not computed' : `<span aria-hidden="true">${allPass ? '✓' : '✕'}</span> ${allPass ? 'Pass' : 'Fail' + (r.pass === false ? '' : why ? ` (${why})` : '')}`) : '';
  // after a quick solve the header shows its safety factor, not "No results yet" beside Done (the coarse level, fea.js results())
  const quickSf = !r && window.__feaBundle?.solve?.mode === 'coarse' && window.__feaBundle?.solve?.state === 'done' ? window.__feaBundle?.coarse?.sf : null;
  chip.innerHTML = incons ? 'Results: untrusted' : shown && sample ? 'Results: your part not checked' : shown ? `${prevRun ? (['stopped', 'failed'].includes(st.state) ? `Earlier result kept (this run ${st.state === 'stopped' ? 'was stopped' : 'failed'})` : 'Earlier result kept until this run finishes') : solvingNow ? 'Last run' : 'Results'}: ${verdictHtml}` : stale ? 'Results: previous revision' : setupOld ? (verdictHtml ? `Results: ${verdictHtml.replace(/<span aria-hidden="true">.<\/span> /, '')}<span class="tk-why"> · ${setupStale === 'draft' ? 'previous setup' : 'out of date'}</span>` : (setupStale === 'draft' ? 'Results: previous setup' : 'Results: out of date')) : r ? 'Results' : quickSf != null ? `Results: safety factor ${fmtSf(quickSf)} (quick)` : st.state === 'done' && st.gate === 'done' ? 'No stored results' : 'No results yet';   // a set-aside result is r (prevRun)
  const chipTip = chip.dataset.tip0 ??= chip.title;   // the markup's tooltip, kept for the other states
  chip.title = setupOld ? (setupStale === 'draft' ? 'Unsaved edits: these results are for the saved setup' : `Out of date: ${fixFirst ? 'fix the setup first (see Static Structural)' : 'solve again to update'}`) : unproven && !failReasons(r, dfm).some((w) => w !== 'mesh not converged') ? `${chipTip}. Not proven: the mesh did not converge, so the safety factor is not reliable. ${notProvenNext(r)}` : r && !allPass && !incons && failReasons(r, dfm).length ? `${chipTip}. This result fails on: ${failReasons(r, dfm).join('; ')}` : chipTip;   // a Fail names what failed
  chip.disabled = !r;
  // a disabled control never promises an action in its tooltip: it says why it is off
  if (!r) chip.title = quickSf != null ? 'Not available for a quick look: its safety factor is only an estimate. Run a Full check to open full results.' : 'Not available yet: there are no results. Run a Full check first.';
  const dfmChip = $('dfmchip');
  if (dfmChip) {
    const nV = (dfm?.violations || []).length;
    dfmChip.classList.toggle('hide', !dfmFail);
    if (dfmFail) {
      const dn = window.__feaBundle?.dfm_note;   // the DFM check used another build direction than the shown result
      dfmChip.textContent = `DFM: ${nV} ${nV === 1 ? 'violation' : 'violations'}${dn ? ' · other build direction' : ''}`;
      dfmChip.title = `DFM rules failed (${nV} ${nV === 1 ? 'violation' : 'violations'})${dn ? `: ${dn}` : ''}`;
    }
  }

  let h = '', k = '';
  const best = size?.best;
  const lv = Object.keys(r?.levels || {});
  const finest = lv[lv.length - 1], fine = r?.levels?.[finest];
  // a sample bar pass never shows in pass green; a fail stays red
  const okp = (p) => ((sample || r?.converged === false) && p ? undefined : p);   // a pass read off an unconverged mesh is not one: the verdict above says Not proven
  // the sample bar's SF lives only in its own labelled Results tile, never beside "Your part SF"
  if (r?.sf && sample) k += kpi(sample ? 'Sample bar static SF, not your part' : `${sfName(r, 'Static SF')}${finest ? ` · ${finest} mesh` : ''}`, fmtSf(r.sf.value), `required ${fmt(r.sf.required)} · ${((m) => (m ? `member ${esc(m.member)}${m.mpa != null ? `, ${fmtUs(m.mpa, 'stress')}` : ''}` : esc(r.sf.exclude?.length ? `verdict stress (outside ${exNames(r.sf).join(', ')})` : probe(r.sf.probe || 'vm_max', true))))(frameSfMember(r))}`, okp(r.sf.pass), mute);  // with excluded regions the SF uses the verdict stress, not the all-regions peak
  else if (r?.analysis === 'buckle' && governingBuckle(fine)) { const gb = governingBuckle(fine), bq = bucklingReq(lastSetup), bl = (fine?.plausibility || []).some((p) => p.code === 'mode_local' && (p.mode == null || p.mode === gb.mode)); k += kpi(sample ? 'Sample bar buckling factor, not your part' : `Buckling factor${finest ? ` · ${finest} FEA` : ''}`, fmtSf(gb.factor), `${bq != null ? `required ${fmt(bq)} · ` : ''}mode ${esc(String(gb.mode ?? 1))}${bl ? ' · local mode, likely a mesh artefact' : ''}`, okp(r.buckling?.pass ?? (bq != null ? gb.factor >= bq : undefined)), mute); }   // a buckle result's factor gets its tile, as the static SF does
  else if (lowestFreq(r)) { const lf = lowestFreq(r), all = modalFreqs(r); k += kpi('Lowest frequency', `${fmtHz(lf[1])} Hz`, `${lf[0]} · ${all.length} ${all.length === 1 ? 'mode' : 'modes'}: ${all.map(([m, v]) => `${m} ${fmtHz(v)}`).join(', ')} Hz`); }   // the modal result's frequencies, as the report lists
  else if (noSfReq(r)) k += kpi('Static SF', 'None required', 'no SF requirement: Pass means the FEA matches the analytical targets (Checks below)');
  // the built geometry's mass uses the saved material's density (a material change updates it at once); props.mass_kg is the CAD default
  // while a rerun keeps the earlier result, the mass is that result's geometry (results.volume_mm3), never the rebuilt part's; an older result without it shows no mass
  const keptR = prevRun, vol = keptR ? r?.volume_mm3 : props?.volume_mm3;
  const dens = lastSetup?.material?.density_t_mm3, massNow = r?.mass_kg == null && r?.mass_g == null && vol > 0 && dens > 0 ? vol * dens * 1000 : null;
  const mass = r?.mass_kg ?? (r?.mass_g != null ? r.mass_g / 1000 : null) ?? massNow ?? (keptR ? null : props?.mass_kg ?? (props?.mass_g != null ? props.mass_g / 1000 : null));
  { const ok = !!r?.sf && Number(r.sf.value) >= Number(r.sf.required);
        if (r?.sf) { const unp = r.converged === false && !inconsRun; $('tk-sfv').textContent = fmtSf(r.sf.value); $('tk-sfreq').textContent = `/ ${fmt(r.sf.required)} req${unp && !stale && !setupOld ? ' · not proven' : ''}`; $('tk-sf').className = 'tk ' + (stale || inconsRun || setupOld ? 'prev' : r.sf.pass === false ? 'bad' : r.converged === false ? 'prev' : ok ? 'ok' : 'bad'); kpiLabel($('tk-sfl'), sfName(r, 'FEA SF'), stale ? 'previous revision' : inconsRun ? 'untrusted' : setupOld ? 'previous setup' : r.converged === false ? 'estimate' : ''); $('tk-sf').title = inconsRun ? 'Re-run needed: the two stresses of the last run disagree, so this SF is not trusted' : stale ? 'Previous revision' : setupOld ? `Out of date: ${oldTxt}` : r.converged === false ? `${notProven(stopOf(r))}. This safety factor (${fmtSf(r.sf.value)}) is an estimate: the mesh did not converge` : `${['static', 'frame'].includes(r.analysis) ? `Safety factor = yield strength ÷ peak stress, a ratio with no unit: ${fmtSf(r.sf.value)} means the load would have to grow ${fmtSf(r.sf.value)} times before the part yields.` : `Safety factor: a ratio with no unit, ${fmtSf(r.sf.value)} here, of what the part can carry to what it carries.`} ${ok ? 'Meets' : 'Below'} the required ${fmt(r.sf.required)}.`; }
    // a done part without a results file: the header shows the same reached SF and mass as its Results (from the report / sign-off)
    // the report text or sign-off message is only a fallback when no results file exists; a results file without an SF is the
    // newest run, so an SF from the report (an older run) would sit beside its Pass
    const doneSf = !r?.sf && !r && st.state === 'done' ? reachedSf(st) : null, dRq = doneSf ? (doneSf.req ?? lastBriefObj?.sf_required) : null;
    if (doneSf) { $('tk-sfv').textContent = fmtSf(doneSf.v); $('tk-sfreq').textContent = dRq != null ? `/ ${fmt(dRq)} req` : ''; $('tk-sf').className = 'tk ' + (dRq == null ? '' : doneSf.v >= dRq ? 'ok' : 'bad'); $('tk-sfl').textContent = sfName(r, 'FEA SF'); $('tk-sf').title = `Reached SF, from the ${doneSf.src}`; }
    // a static result with no SF still gets the readout, so every solved part shows one: "not computed" in words
    const sfNone = !r?.sf && !doneSf && sfMissing(r);
    if (sfNone) { $('tk-sfv').textContent = 'not computed'; $('tk-sfreq').textContent = ''; $('tk-sf').className = 'tk'; $('tk-sfl').textContent = sfName(r, 'FEA SF'); $('tk-sf').title = 'This run computed no safety factor, so its Pass is not backed by an SF'; }
    const sfNoReq = !r?.sf && !doneSf && noSfReq(r);   // a benchmark judged by analytical checks
    if (sfNoReq) { $('tk-sfv').textContent = 'none required'; $('tk-sfreq').textContent = ''; $('tk-sf').className = 'tk'; $('tk-sfl').textContent = sfName(r, 'FEA SF'); $('tk-sf').title = 'No SF requirement: this Pass means the FEA matches the analytical targets'; }
    // a solid buckling run has no SF: its first buckling factor takes the SF tile, with the required factor when the setup gives one
    const bk1 = !r?.sf && !doneSf && r?.analysis === 'buckle' ? governingBuckle(r?.levels?.[finest]) : null, bf1 = bk1?.factor ?? null, bfReq = bucklingReq(lastSetup);
    if (bf1 != null) { const okb = bfReq == null ? null : bf1 >= bfReq; $('tk-sfv').textContent = fmtSf(bf1); $('tk-sfreq').textContent = bfReq != null ? `/ ${fmt(bfReq)} req` : ''; $('tk-sf').className = 'tk ' + (stale || inconsRun || setupOld ? 'prev' : okb == null ? '' : okb ? 'ok' : 'bad'); kpiLabel($('tk-sfl'), 'Buckling factor', stale ? 'previous revision' : setupOld ? 'previous setup' : ''); $('tk-sf').title = `Lowest positive buckling load factor (mode ${bk1.mode}, the mode the part buckles in; negative factors are reversed-load modes and are not shown): the load can grow ${fmtSf(bf1)} times before the part buckles${bfReq != null ? `; required ${fmt(bfReq)}` : ''}`; }
    // a modal run has no SF: its lowest natural frequency takes the tile, every mode in its title
    const lfq = !r?.sf && !doneSf && !sfNone && !sfNoReq && bf1 == null ? lowestFreq(r) : null;
    if (lfq) { $('tk-sfv').textContent = `${fmtHz(lfq[1])} Hz`; $('tk-sfreq').textContent = `(${lfq[0]})`; $('tk-sf').className = 'tk ' + (stale || inconsRun || setupOld ? 'prev' : ''); kpiLabel($('tk-sfl'), 'Lowest frequency', stale ? 'previous revision' : setupOld ? 'previous setup' : ''); $('tk-sf').title = `Natural frequencies: ${modalFreqs(r).map(([m, v]) => `${m} ${fmtHz(v)} Hz`).join(', ')}`; }
    $('tk-sf').classList.toggle('hide', !(r?.sf || doneSf || sfNone || sfNoReq || bf1 != null || lfq) || stale);
    if (sample) { $('tk-sf').classList.remove('ok', 'bad', 'prev'); $('tk-sfl').textContent = 'Your part SF'; $('tk-sfv').textContent = 'Not checked'; $('tk-sfreq').textContent = ''; $('tk-sf').title = 'Only the 200 × 20 × 10 mm sample bar was solved, not your part'; }
    // the number in plain words, visible without hovering
    const mv = r?.sf?.value ?? doneSf?.v;
    // a peak set in the bolt preload step does not scale with the external load: no load multiple is claimed then
    const preGov = r?.sf?.at?.step === 'preload', preRun = !preGov && !!r?.levels?.[finest]?.steps?.preload, exZ = r?.sf?.exclude?.length ? ` outside the excluded ${r.sf.exclude.length === 1 ? 'zone' : 'zones'} (${exNames(r.sf, lastSetup).join(', ')})` : '';
    const fmg = frameMargins(r);   // a frame buckles before it yields when its buckling factor is lower: the sentence uses the lowest
    if (fmg?.buckPass === false && !stale && !setupOld) $('tk-sf').className = 'tk bad';   // a frame that fails on buckling is not a green SF tile
    const lay = r?.fdm?.pass === false && Number.isFinite(r.fdm.n_min) ? `print layers fail at ${fmtSf(r.fdm.n_min)}× (${fmt(r.fdm.required)} req)` : '';   // the failed layer check beside the SF; its own tk-fail span (item 2)
    if (lay && !stale && !setupOld && !inconsRun) $('tk-sf').className = 'tk bad';
    // a buckling factor from a local (likely mesh-artefact) mode or an unconverged run says so in the headline
    const bkLocal = bf1 != null && (r?.levels?.[finest]?.plausibility || []).some((p) => p.code === 'mode_local' && (p.mode == null || p.mode === bk1.mode));
    const bkCav = bf1 == null ? '' : [r?.converged === false ? 'mesh not converged' : '', bkLocal ? 'local mode, likely a mesh artefact' : ''].filter(Boolean).join(', ');
    const meanTxt = bf1 != null ? `Buckles at ${fmtSf(bf1)}× the load${bkCav ? ` (${bkCav})` : ''}` : fmg?.by === 'buckling' ? `Buckles at ${fmtSf(fmg.buck)}× the load (yield at ${fmtSf(fmg.sf ?? mv)}×): buckling governs` : mv == null ? '' : sample ? 'Only the sample bar was solved, not your part' : preGov ? (exZ ? `Peak stress${exZ} is set by the bolt preload, not the external load` : 'Peak stress is set by the bolt preload, not the external load') : preRun ? `SF = yield / peak stress at the given load plus bolt preload${exZ} (not a load multiple: the preload does not scale)` : `Takes ${fmtSf(mv)}× the load before permanent damage${exZ}`; // a bolted run's peak carries the preload, so no load multiple; the preload case names the excluded zone too
    // the header carries the fatigue factor like list_parts and the report; the sentence is its own span (.tk-mean),
    // so the header's CSS can clip the sentence (screen readers keep it) before Mass, Help or More
    const ftx = r?.fatigue && Number.isFinite(r.fatigue.n_min) && !sample ? `fatigue n ${fmtSf(r.fatigue.n_min)}${r.fatigue.required != null ? ` / ${fmt(r.fatigue.required)} req` : ''}` : '';
    // the fatigue factor comes first, so the clipped sentence never hides it, and a real ' · ' text separates the two (read aloud too)
    { const el = $('tk-sfmean'); el.textContent = ''; if (ftx) { const f = document.createElement('span'); f.className = 'tk-fat'; f.textContent = ftx; f.title = `Fatigue safety factor: the cyclic stress could rise ${fmtSf(r.fatigue.n_min)}× before fatigue damage at the required life${r.fatigue.required != null ? ` (required ${fmt(r.fatigue.required)})` : ''}`; el.append(f); } if (ftx && (meanTxt || lay)) el.append(' · '); if (lay) { const fl = document.createElement('span'); fl.className = 'tk-fail'; fl.textContent = lay; fl.title = lay; el.append(fl); if (meanTxt) el.append(' · '); } if (meanTxt) { const m = document.createElement('span'); m.className = 'tk-mean'; m.textContent = meanTxt; m.title = meanTxt; el.append(m); } el.removeAttribute('title'); } // each figure carries its own tooltip
    $('tk-sfmean').title = $('tk-sfmean').textContent;   // the full verdict sentence is the title of the row too, for a clipped or wrapped sentence
    const mRe = /\b(\d+(?:\.\d+)?)\s*(kg|g)\b/, dm = st.state === 'done' ? (String(st.msg || '').match(mRe) || String(window.__report || '').match(/mass[^\n\d]{0,20}(\d+(?:\.\d+)?)\s*(kg|g)\b/i)) : null;
    // the hand calc used the brief's material: a saved material with another density scales its mass (mass ∝ density)
    const hcMat = lastBriefObj?.material ? briefPreset(lastBriefObj) : null,hcNow = lastSetup?.material?.density_t_mm3, hcK = hcMat?.density_t_mm3 > 0 && hcNow > 0 && Math.abs(hcNow / hcMat.density_t_mm3 - 1) > 0.01 ? hcNow / hcMat.density_t_mm3 : 1;
    const hm = keptR ? mass : mass ?? (typeof hc?.mass_g === 'number' ? hc.mass_g / 1000 * hcK : null) ?? (dm ? Number(dm[1]) / (dm[2] === 'kg' ? 1 : 1000) : null);
    // the label never shows without a number (a non-finite mass formats to nothing)
    const mTxt = hm != null && hm !== '' && Number.isFinite(Number(hm)) ? massDisp(Number(hm)) : ''; $('tk-massv').innerHTML = mTxt; $('tk-mass').classList.toggle('hide', !mTxt);
    // same stale rule as SF: a mass from the previous revision says so
    // label the mass by its source: a hand calc estimate never reads as an FEA/CAD result, and only a stale built mass says previous revision
    // a setup edit (e.g. a new material density) leaves the solved mass behind too, so it carries the same "(previous setup)" as SF
    const fromHc = mass == null && hm != null && typeof hc?.mass_g === 'number', mprev = !!stale && !fromHc, mold = !mprev && setupOld && !fromHc && (setupStale === 'draft' ? densOf(previewSetup) !== densOf(lastSetup) : massNow == null);   // a mass from the saved density is the previous setup's only while a density edit is unsaved: loads never change mass
    // short label in the header: the material behind a scaled hand-calc mass goes in the tooltip
    const oldShape = !!stale || !$('viewstale').classList.contains('hide');   // the 3D view shows an earlier revision's shape: a hand calc mass is not that shape's either
    kpiLabel($('tk-massl'), 'Mass', fromHc ? (oldShape ? 'hand calc · earlier revision' : 'hand calc') : mprev ? 'previous revision' : mold ? 'previous setup' : '');
    $('tk-massl').title = fromHc ? `Hand calc estimate${hcK !== 1 ? `, scaled to the saved material (${lastSetup.material.name || 'saved material'})` : ''}. No FEA or CAD mass yet.` : ''; $('tk-mass').classList.toggle('prev', mprev || mold || (fromHc && oldShape));
    $('tk-mass').title = (fromHc && oldShape ? 'The 3D view and results are an earlier revision, so this hand calc estimate may not match the current shape. ' : '') + (fromHc ? (hcK !== 1 ? `Hand calc estimate for ${hcMat.name}, scaled to the saved ${lastSetup.material.name || 'material'} density; the built geometry mass appears after CAD` : 'Hand calc estimate; the built geometry mass appears after CAD') : mprev ? 'Previous revision' : mold ? `Out of date: ${oldTxt}` : massNow != null ? `Mass of the built geometry with ${lastSetup?.material?.name || 'the saved material'}` : 'Mass of the built geometry'); }
  if (mass != null) k += kpi('Mass · built geometry', massDisp(mass), '');
  // a frame's buckling factor sits next to its yield SF
  { const fm = frameMargins(r); if (fm?.buck != null) k += kpi('Buckling factor · frame', fmtSf(fm.buck), `required ${fmt(fm.buckReq)} · lowest of whole-frame and member Euler${fm.by === 'buckling' ? ' · governs' : ''}`, okp(fm.buckPass), mute); }
  // a frame's stiffness: its largest displacement and the node it is at
  if (isFrame({ results: r }) && r?.max_disp?.value != null) k += kpi('Largest displacement · frame', fmtU(r.max_disp.value, 'len'), `node ${esc(String(r.max_disp.node ?? '?'))}${r.max_disp.step ? ` · step ${esc(String(r.max_disp.step))}` : ''}`, null, mute);
  if (r && !isFrame({ results: r })) {   // a frame has no mesh: no mesh card
    // the mesh answer in one line: change between the last two levels against the tolerance
    // with no convergence probes the mesh is "Not checked" (amber, no badge), with the verdict stress change shown (fea-model.js meshCheck)
    const mc = meshCheck(r), cp = Object.values(mc.probed ? mc.judged : mc.pct), ch = cp.length ? Math.max(...cp.map(Math.abs)) : null, tol = lastSetup?.convergence?.tol_pct;
    // name the probe the percentage belongs to
    const ck = ch != null ? Object.keys(mc.judged).find((k) => Math.abs(mc.judged[k]) === ch) : null;
    const det = [ch != null ? `${mc.probed ? `${probe(ck)} changed ${ch.toFixed(2)}% (${cp.length > 1 ? `largest of ${cp.length} quantities judged` : 'one quantity judged'}${tol ? `, limit ${fmt(tol)}%` : ''})` : `verdict stress ${ch.toFixed(2)}% change`}${lv.length > 1 ? `, ${lv[lv.length - 2]} → ${finest}` : ''}` : '', !mc.probed ? (r.mesh_note || 'mesh not checked') : '', fine?.nodes ? `${fmt(fine.nodes)} nodes (finest)` : ''].filter(Boolean).join(' · ');
    // an untrusted run: the mesh numbers come from the results file the verdict does not use, so the card says so
    const mLab = inconsRun ? 'Mesh · results file, not the verdict' : 'Mesh', nu = inconsRun ? ' · not used' : '';
    k += mc.probed ? kpi(mLab, (r.converged ? 'Converged' : 'Not converged') + nu, esc(det), okp(r.converged), r.converged === false && typeof mute !== 'string' ? 'Not proven' : mute) : kpi(mLab, `<span class="k-warn">Not checked</span>${nu}`, esc(det));
  }
  if (r?.fatigue) k += kpi(sample ? 'Sample bar fatigue SF, not your part' : 'Fatigue SF · Goodman', fmtSf(r.fatigue.n_min), `required ${fmt(r.fatigue.required)}`, okp(r.fatigue.pass), mute);
  // 3D-printed part: the layer (across-the-layers) safety factor sits next to the static SF; it often governs
  if (r?.fdm?.n_min != null) k += kpi(sample ? 'Sample bar layer SF, not your part' : 'Layer SF · across print layers', fmtSf(r.fdm.n_min), `required ${fmt(r.fdm.required)} · layers stack along ${esc((r.fdm.build_dir || []).map((x) => fmt(x)).join(', '))}`, okp(r.fdm.pass), mute);

  let d = '';
  if (r) {
    if (r.fatigue) d += kv([['Fatigue strength Sf (Marin-corrected, at design life)', fmtU(r.fatigue.Sf_MPa, 'stress'), 'n'], ['Alternating stress', fmtU(r.fatigue.sa_MPa, 'stress'), 'n'], ['Mean stress', fmtU(r.fatigue.sm_MPa, 'stress'), 'n']]);
    if (r.checks?.length) {
      const ks = r.checks.map((c) => probeKind(c.probe));
      const usList = r.checks.map((c) => unitOf(c.probe)), one = usList.every((u) => u === usList[0]) && usList[0];
      const cell = (v, i) => { const cv = ks[i] ? conv(v, ks[i]) : v; return one || !usList[i] ? fmt(cv) : U(fmt(cv), usList[i]); };
      d += sec('Checks', 'Finest-mesh FEA probes against analytical targets') + table(['Probe', `FEA${one ? ` (${one})` : ''}`, `Target${one ? ` (${one})` : ''}`, 'Error %', 'Tol %', 'Result'],
        r.checks.map((c, i) => [`<span>${esc(probe(c.probe))}</span>`, cell(c.fea, i), cell(c.target, i), c.pass == null ? '–' : r2(c.err_pct), r2(c.tol_pct), c.pass == null ? '<span class="badge" title="The setup changed since the hand calculation, so this target is not compared. Update the target, or solve again after setting it.">Not comparable</span>' : yn(c.pass, mute)]), 'tnnnnc');
    }
    if (r.levels) {
      const mc = meshCheck(r), keys = Object.keys(mc.pct);
      // a multi-step run (bolt preload + static) names the step each column is read at, as the report's Step column does:
      // a probe is read at its own step (setup probes.<n>.step, else the last one); the verdict stress is the worst step
      const stN = Object.keys(r.levels?.fine?.steps || {}), cstep = (x) => (stN.length < 2 ? '' : x === 'verdict' ? ', worst step' : `, ${lastSetup?.probes?.[x]?.step || stN[stN.length - 1]} step`);
      const stepNote = stN.length > 1 && keys.includes('vm_max') && r.sf?.at?.step && r.sf.at.step !== (lastSetup?.probes?.vm_max?.step || stN[stN.length - 1]) ? `<p class="sf-cap">This table reads the Verdict stress at the ${esc(lastSetup?.probes?.vm_max?.step || stN[stN.length - 1])} step; the safety factor uses the worst step (${esc(r.sf.at.step)}, ${fmtUs(r.sf.stress_MPa, 'stress')}).</p>` : '';
      d += sec(inconsRun ? 'Convergence · results file, not used' : 'Convergence', inconsRun ? 'From the results file the verdict disagrees with: not used for the verdict' : 'Mesh refinement; change is finest level vs the one before') + (inconsRun ? '<div class="notused">' : '') + table(['Level', 'Nodes', 'Elements', ...keys.map((x) => `${probe(x, true)}${cstep(x)}${probeKind(x) || /^f\d+$/i.test(x) ? ` (${unitOf(x)})` : ''}`), ...keys.map((x) => (keys.length > 1 ? `Δ ${probe(x, true)} %` : 'Δ %'))],
        Object.entries(r.levels).map(([n, l], i, a) => [esc(sent(n)), fmt(l.nodes), fmt(l.elements), ...keys.map((x) => { const v = x === 'verdict' ? l.stress : x === 'lowest_bf' ? l.buckle?.factor : l.probes?.[x]; return v == null ? '–' : probeKind(x) ? fmt(conv(v, probeKind(x))) : fmt(v); }),
          ...keys.map((x) => (i === a.length - 1 ? r2(mc.pct[x]) : '–'))]), 'tnnnnnnnnn') + stepNote
        + (mc.probed ? (['vm_max', 'verdict'].some((x) => mc.pct[x] != null && mc.judged[x] == null && (x === 'verdict' || !vmExcl)) ? '<p class="sf-cap">The verdict stress change is shown, not judged against the limit; the convergence probes decide Converged.</p>' : '') : `<p class="sf-cap">${esc(r.mesh_note || 'mesh not checked')}; the change shown is the verdict stress, finest level vs the one before.</p>`) + (inconsRun ? '</div>' : '');
      // the SF's own stress was not a convergence probe: the Converged badge does not cover the SF (job_results says the same)
      if (r.sf && r.sf.convergence_probe === false) d += '<p class="sf-cap k-warn">The safety factor is not mesh-checked: its stress is not one of the convergence probes. Add the Verdict stress probe to Convergence and solve again.</p>';
    }
  }
  // the engine's plausibility flags on the fine level sit with the verdict, as in the report (engine WARN_ONLY codes only warn)
  { const pl = r?.levels?.fine?.plausibility || []; if (pl.length) d += sec('Plausibility', 'Checks the engine ran on the finished result') + pl.map((p) => `<p class="sf-cap k-warn"><b>${['mode_local', 'free_body', 'contact_open', 'buckle_reversed', 'mesh_inverted'].includes(p.code) ? 'Warning' : 'Fails the result'}</b> (${esc(String(p.code).replace(/_/g, ' '))}): ${esc(p.msg)}</p>`).join(''); }
  if (size) {
    const sfc = (size.constraints || []).find((c) => /sf/i.test(c.name) || /sf/i.test(c.source || ''));
    d += sec('Size optimizer', 'Coarse-mesh search, confirmed by a full run') + kv([
      ['Status', esc(sent(size.status))], ['Objective', esc(sent(size.objective))],
      ['Best parameters', best ? Object.entries(best.params || {}).map(([a, v]) => `${esc(a)} = ${/^(iso|smooth|ratio|n|count)$/i.test(a) ? fmt(v) : fmtU(v, 'len')}`).join(', ') : null, 'n'],
      [size.status === 'confirmed' ? 'Mass (shipped, confirmed)' : 'Mass (candidate, not built)', best?.mass_kg != null ? massDisp(best.mass_kg) : null, 'n'], ['Change vs baseline', pct(best?.mass_change_pct), 'n'],
      ['SF (optimizer, confirmed)', sfc && best ? `${dash(best.values?.[sfc.name])} (required ${dash(sfc.required)})` : null, 'n'],
    ]);
  }
  if (topo) {
    const cBits = [];
    if (topo.cyclic) cBits.push(`Rotating (${topo.cyclic.n}× cyclic around ${String(topo.cyclic.axis || 'x').toUpperCase()})`);
    if (topo.extrude) cBits.push(`2D extrude (${String(topo.extrude).toUpperCase()})`);
    if (topo.mirror) {
      const ms = Array.isArray(topo.mirror) ? topo.mirror : [topo.mirror];
      cBits.push(...ms.map((m) => `Mirror (${String(m.axis || 'y').toUpperCase()}=${m.at ?? 0})`));
    }
    const keepList = Array.isArray(topo.keep) ? topo.keep : [];
    const keepHtml = keepList.length
      ? `${keepList.map((k) => esc(plainToken(k))).join(', ')}${topo.kept_volume_fraction != null ? ` (${(topo.kept_volume_fraction * 100).toFixed(1)}% vol)` : ''}`
      : '<span class="badge b-waiting">None (BC/load faces only)</span>';
    d += sec('Topology', 'Design-space study, not the built geometry') + kv([
      ['Volume fraction', `${dash(topo.volume_fraction)} (target ${dash(topo.volume_fraction_target)})`, 'n'], ['Mass (design space)', topo.mass_kg == null ? null : massDisp(topo.mass_kg), 'n'],
      ['Constraints', cBits.length ? esc(cBits.join(' · ')) : 'Unconstrained 3D (single load position)'],
      ['Preserved geometry', keepHtml],
      ['Compliance ratio', dash(topo.compliance_ratio), 'n'], ['Iterations', dash(topo.iterations), 'n'], ['Converged', topo.converged ? yn(true, mute) : '<span class="badge b-waiting" title="Stopped at max iterations">Not converged</span>']]);
  }
  const ex = Object.entries(extra || {});
  const exHtml = ex.length ? sec('Additional analyses', 'Extra analysis cases run on the built geometry') + table(['Case', 'Analysis', 'Key metric', 'Converged', 'Result'], ex.map(([n, x]) => [esc(n), esc(sent(x.analysis)), extraMetric(x), yn(x.converged, mute), yn(x.pass, mute)]), 'ttncc') : '';

  if (r?.sf && stale) {
    h += `<div class="sfsum stale" role="status"><div class="sf-l">Safety factor</div><div class="sf-v sf-none">Not analysed yet</div><div class="sf-r">This revision has no FEA result yet; it gets one in the Analysis step.</div></div>`;
  } else if (r?.sf && sample) {
    // the headline is the user's part; the sample bar's number is a labelled footnote, never the big figure
    h += `<div class="sfsum${stale ? ' stale' : ''}"><div class="sf-l">Your part safety factor</div><div class="sf-v sf-none">Not checked</div><div class="sf-r">Only the sample bar was solved, not your part.</div></div>`;
  } else if (r?.sf) {
    const sfOk = Number(r.sf.value) >= Number(r.sf.required);
    if (r.sf.stress_MPa > 0) {
      const xyz = r.sf.at?.xyz, tol = 0.5;
      const inBox = xyz ? lastFaces.filter((f) => f.bbox && xyz.every((v, i) => v >= f.bbox[i] - tol && v <= f.bbox[i + 3] + tol)) : [];
      // the engine lists the CAD faces the peak node lies on ([] = inside the solid, no face); older runs fall back to the smallest face box around it
      const atF = r.sf.at?.faces, fc = Array.isArray(atF) ? (atF.length ? lastFaces.find((f) => f.id === atF[0]) || { id: atF[0] } : null) : inBox.sort((a, b) => a.area_mm2 - b.area_mm2)[0];
      // name the feature: the Named Selection box covering the point, else the nearest one within 10 mm, plus the CAD face
      const near = xyz ? nearestRegion(usedRegions(lastSetup), xyz, tol) : null;   // boxes, cylinders and planes
      // a peak inside an excluded region is not the verdict: the verdict is taken just outside it, so the line says that
      const exNm = lastSetup?.criteria?.exclude || [];
      // a peak on a held face names its support region (the engine marks it: face regions have no box to measure)
      const sup = r.sf.at?.support;
      const regTxt = sup ? `at the support ${esc(regionName(sup, lastSetup))}: a held face often reads higher than it really is` : near && near[1] <= 10 ? (exNm.includes(near[0]) ? (near[1] <= 1 ? `just outside ${esc(regionName(near[0], lastSetup))} (excluded)` : `${fmtUs(+near[1].toFixed(1), 'len')} from ${esc(regionName(near[0], lastSetup))} (excluded)`) : `${near[1] === 0 ? 'in' : 'near'} ${esc(regionName(near[0], lastSetup))}`) : '';  // region names as criteria.exclude takes them (PIVOT_ZONE)
      // a run that stored no verdict point: say so, and say where Show on model puts the pin instead
      // in words first: where the stress is highest (the part's most strained spot); the point's coordinates and face number wait in a fold
      const coords = xyz ? `${xyz.map((v) => fmtUs(v, 'len')).join(', ')} ${esc(us().len.u)}${fc ? `, CAD face ${fc.id}` : ''}` : '';
      const loc = xyz ? `${regTxt || 'at the point marked on the model'}` : `the highest point outside ${(r.sf.exclude || exNm).length ? esc((r.sf.exclude ? exNames(r.sf, lastSetup) : exNm.map((k) => regionName(k, lastSetup))).join(', ')) + ' (excluded)' : 'the excluded zones'}; location not stored`;
      // the verdict word and the safety factor are stated once, in the verdict block; this row is only where the highest stress is
      // one grid, as every Details row: label, value, action (Show on model); the point's coordinates are a second row under the value
      h += `<div class="peakrow" role="status"><span class="peak-l">Highest stress</span><span class="peak-v"><b>${fmtUs(r.sf.stress_MPa, 'stress')}</b>${loc ? ` ${loc}` : ''}${mute ? ` · <b class="prev">${mute}</b>` : ''}</span><button type="button" class="rb primary peak-a" data-showpeak>Show on model</button>${coords ? `<details class="peak-xyz"><summary class="peak-l">Coordinates</summary><span class="peak-v">${coords}</span></details>` : ''}</div>`;
    }
    const chip = stale ? '<span class="sfchip prev">Previous revision</span>' : mute ? `<span class="sfchip prev">${mute}</span>` : r.converged === false ? '<span class="sfchip prev">estimate</span>' : `<span class="sfchip ${sfOk ? 'pass' : 'fail'}">${sfOk ? 'Pass' : 'Fail'}</span>`;
    // a frame whose buckling governs leads with the buckling factor, not the yield SF
    const fmg = frameMargins(r), bg = fmg?.by === 'buckling' && fmg.buck != null && fmg.buckReq != null;
    const bchip = stale ? chip : mute ? chip : `<span class="sfchip ${fmg?.buckPass === false ? 'fail' : 'pass'}">${fmg?.buckPass === false ? 'Fail' : 'Pass'}</span>`;
    if (bg || stale) h += `<div class="sfsum${stale ? ' stale' : ''}"><div class="sf-l">${bg ? 'Buckling factor' : 'Safety factor'}</div><div class="sf-v${r.converged === false && r.sf.pass !== false ? ' prev' : ''}">${fmtSf(bg ? fmg.buck : r.sf.value)}</div><div class="sf-r">required ${fmt(bg ? fmg.buckReq : r.sf.required)}</div>${bg ? bchip : chip}</div>`;
  }
  const hcHtml = hc ? sec('Hand calc estimate (before CAD)', hc.concept ? `Concept ${hc.concept}` : 'Concept') + kv(Object.entries(hc).filter(([a]) => a !== 'concept').map(([a, v]) => [...hcRow(a, v), a === 'concept' ? 'm' : 'n'])) : '';
  if (stale) {
    if (!r?.sf) h += `<p class="sf-cap">Not analysed yet · showing previous revision (${r?.pass ? 'pass' : 'fail'})</p>`;
    // one SF line on top; older numbers (previous revision, hand calc) wait in one fold
    const prevBody = (k ? `<div class="kpis">${k}</div>` : '') + d + exHtml + dfmRecon(dfm, recon) + hcHtml;
    const was = [r?.sf ? `last analysed SF ${fmtSf(r.sf.value)} (required ${fmt(r.sf.required)})` : '', hc?.sf != null ? `hand calc SF ${fmt(hc.sf)}` : ''].filter(Boolean).join(', ');
    if (prevBody) h += `<details class="prev"><summary>Earlier revision (not this geometry)${was ? `: ${esc(was)}` : ''}</summary><div class="prevbody">${prevBody}</div></details>`;
  } else {
    const sfTxt = finest ? ` (${esc(finest)} mesh)` : ''; // the SF itself is on the one SF line above
    if (r && sample) h += `<div class="verdict" role="status"><b>YOUR PART: NOT CHECKED</b> · ${esc(r.analysis)} analysis of the sample bar${sfTxt}${dfmFail ? ' · Manufacturability (DFM) must-pass rule failed' : ''}</div>`;
    else if (r && inconsRun) h += `<div class="verdict untrusted" role="status"><b>UNTRUSTED</b> · re-run needed: the two stresses of the last run disagree, so this run gives no verdict</div>`;
    // the Solve button sits in the notice that asks for it (phones have no ribbon in view); fea.js owns it ([data-solve-now])
    else if (r && setupOld) h += `<div class="verdict untrusted" role="status"><b>OUT OF DATE (was ${esc(VERDICT_WORD[verdictOf(r, { dfm, setup: lastSetup, old: 'previous setup' }).was] || 'not judged')})</b> · ${esc(r.analysis)} analysis${sfTxt} of the ${esc(oldTxt)}${setupStale !== 'draft' ? (fixFirst ? ' <button type="button" class="sm" data-go-setup="1">See Static Structural</button>' : ` <button type="button" class="sm primary" data-solve-now="1">${esc(FM.ACTIONS.full)}</button>`) : ''}</div>`;
    else if (r && vdct.state === 'nosf') h += `<div class="verdict untrusted" role="status"><b>SF NOT COMPUTED</b> · ${esc(r.analysis)} analysis${sfTxt}: ${esc(vdct.plain)}</div>`;
    else if (r && vdct.state === 'notproven') {
      // the one verdict: the settled first line, the plain "not yet a yes or a no" line, the estimate once, then the steps (with their buttons)
      const stop = stopOf(r), passLine = meshPassLine(r), why = stopReasonOf(r), sing = !fixFirst ? vdct.steps.some((x) => x.id === 'exclude') : false;
      h += `<div class="verdict untrusted" role="status">${lineBlock([`<b>${esc(vdct.headline)}</b>`, esc(vdct.plain), `${esc(r.analysis)} analysis${sfTxt} · safety factor ${fmtSf(r.sf?.value)} (estimate)`])}${passLine || why ? `<details><summary>Why, and how the mesh was refined</summary>${passLine ? `<span class="mesh-pass-line">${esc(passLine)}</span>` : ''}${why ? `<br><span class="mesh-stop-reason">${esc(engineWords(why))}</span>` : ''}</details>` : '<br>'}${stepsHtml(vdct.steps.filter((x) => x.id !== 'show' && (!fixFirst || !x.button)))}</div>`;
    }
    else if (r) h += `<div class="verdict ${vdct.state === 'pass' ? 'pass' : 'fail'}" role="status">${yn(vdct.state === 'pass')} · ${esc(vdct.state === 'pass' ? vdct.headline.replace(/^Pass: /, '') : vdct.headline.replace(/^Fail: ?/, '') || vdct.plain)}<span class="muted"> · ${esc(r.analysis)} analysis${sfTxt}${r.converged === false ? ' · mesh not converged' : ''}</span></div>`;
    // what the safety factor means, once, beside the verdict (yield strength over peak stress), with the plain reading of its size
    if (r && !sample && !inconsRun && !setupOld && r.sf?.value > 0 && ['static', 'frame'].includes(r.analysis)) {
      const sv = Number(r.sf.value), grow = sv >= 10 ? Math.round(sv) : +sv.toPrecision(2);
      h += `<p class="sf-cap sf-explain">Safety factor is the yield strength divided by the highest stress: the load could grow about ${grow} times before the part yields.${r.converged === false ? ' Here it is only an estimate.' : ''}${sv >= 100 ? ' A value this high is unusual: check that the load size and the supports are what you meant (Setup tab).' : ''}</p>`;
    }
    // a failed result with a zone to leave out: the same step list (its one button), under the verdict
    if (vdct.state === 'fail' && !fixFirst && !sample && !inconsRun && !setupOld) { const ex = vdct.steps.filter((x) => x.id === 'exclude'); if (ex.length) h += `<div class="verdict untrusted sing-zone" role="status">${stepsHtml(ex)}</div>`; }
    if (r && !sample && !inconsRun && !setupOld && !noSf && (r.pass === false || dfmFail || (r.converged === false && vdct.state !== 'notproven'))) { const adv = failAdviceList(r, dfm, lastSetup); if (adv.length) h += `<div class="sf-cap fail-advice">${r.converged === false ? '<p>Strength is not proven yet: this result is neither a pass nor a fail until the mesh converges.</p>' : ''}<p>What to change:</p><ul>${adv.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>`; }
    if (k) h += `<div class="kpis">${k}</div>`;
    if (r) h += zipSummary();
    h += d+ exHtml + dfmRecon(dfm, recon) + hcHtml;
  }
  if (!r && st.gate === 'done' && st.state === 'done') h = doneSummary(st) + h;
  const sl = stall(st.state, st.updated, Date.now(), solvingNow);
  const ai = aiPromptHTML(has3d(window.__feaBundle || {}) ? continuePrompt() : startPrompt());
  // numbers from the sample bar: lead with the way to a result for the user's own part
  if (sample && h) h = '<p><b>These numbers are for the sample bar, not your part.</b> To get a result for your own design, export it from your CAD tool as one solid body in STEP (.step or .stp), replace the bar, then add supports and loads and press Full check. No STEP file? If your part is a plain rectangular block, make one by size instead.</p>'
    + (window.__canStep ? '<button type="button" class="sm primary" data-step-upload data-step-swap>Replace with your STEP file</button> <button type="button" class="sm" data-step-block>Make a block by size</button>' : '')
    + (aiUrl === '' ? '' : `<details class="ai-secondary"><summary>No CAD file? Have ${AI_NAME} make the model</summary><p class="muted">Paste this into a chat with ${AI_NAME}.</p>${ai}</details>`) + h;
  if (!h && isFrame(window.__feaBundle) && st.state !== 'running' && st.state !== 'failed' && st.state !== 'stopped') h = '<p><b>Frame part.</b> ' + AI_NAME_CAP + ' sets it up and solves it with beam elements (no STEP file, faces or mesh). The yield safety factor, the buckling factor and the frame picture show here after the solve.</p>';
  $('resbody').innerHTML = h ||(st.state === 'running' && sl ? stalledHTML(st, sl) : st.state === 'running' ? `<p><span class="pulse"></span> ${AI_NAME_CAP} is working on ${esc(GLABEL[st.gate] || 'this step')}. Results appear here when it finishes.</p>`
    + (st.updated ? `<p class="muted">In this step since ${esc(hms(st.updated))} (<span data-since="${esc(st.updated)}">${esc(sinceTxt(st.updated))}</span>).${st.gate === 'analysis' ? ' Fine-mesh analysis solves usually take 10 to 20 min.' : ''}</p>` : '') : st.state === 'failed' || st.state === 'stopped' ? failedHTML(st) : `<div class="sfsum" role="status"><div class="sf-l">Safety factor</div><div class="sf-v sf-none">Not analysed yet</div><div class="sf-r">After the first solve, the safety factor and pass or fail show here, and a Download button for the deliverable .zip appears in the top bar.</div></div>`
      + `<details class="ai-secondary"><summary>See an example result</summary><p class="muted">Made-up numbers to show what a result looks like. Not your part.</p>`
      + `<div class="sfsum"><div class="sf-l">Example safety factor</div><div class="sf-v">2.10</div><div class="sf-r">required 1.5</div><span class="sfchip pass">Pass</span></div>`
      + `<p class="muted">Pass means the safety factor is at or above the required value.</p></details>`
      + `<div class="if-model"><p>${esc(lastNext)}</p><button type="button" class="sm primary" data-goto="t-rb-setup">Open Setup tab</button>`
      + (aiUrl === '' ? '' : `<details class="ai-secondary"><summary>Run it with an AI instead</summary><p class="muted">Paste this into a chat with ${AI_NAME} to start or continue the design loop.</p>${ai}</details>`) + '</div>'
      + `<div class="if-nomodel">${stepBuilding() ? '<p role="status"><span class="pulse"></span> Reading your STEP file…</p>' : window.__canStep
        ? `<p><b>Next step:</b> this part has no 3D model. Upload its STEP file, add supports and loads in the Setup tab, then press Full check.</p>${stepUploadHTML()}`
          + (aiUrl === '' ? '' : `<details class="ai-secondary"><summary>Have ${AI_NAME} make the model instead</summary><p class="muted">Paste this into a chat with ${AI_NAME}.</p>${ai}</details>`)
        : aiUrl === '' ? '<p>This part has no 3D model yet.</p>' : `<p><b>Next step:</b> this part has no 3D model. ${AI_NAME_CAP} makes the model and runs the analysis. Paste this into a chat with ${AI_NAME}:</p>${ai}`}</div>`);
  $('resbody').classList.toggle('muted', !h);
}

const PROC_LABEL = {
  cnc_3axis: 'CNC 3-axis',
  mill_turn: 'Mill-turn',
  turning: 'Turning',
  profile_2d: '2D profile',
  sheet_metal: 'Sheet metal',
  am_fdm: 'FDM',
  am_sla: 'SLA',
  am_sls: 'SLS',
  am_metal: 'Metal AM',
  mesh_3d: '3D mesh',
};
const procLabel = (p) => PROC_LABEL[p] || sent(p || '');
const DFM_LEN_RULES = new Set([
  'min_wall', 'min_web', 'min_hole_d', 'min_slot',
  'inside_corner_r', 'bend_r', 'through_features', 'uniform_thickness', 'laser_7xxx_2xxx',
]);
const where = (w) => {
  if (!w) return '';
  if (w.face != null) return `face ${w.face}`;
  if (w.edge != null) return `edge ${w.edge}`;
  if (Array.isArray(w.point)) {
    const pts = w.point.map((v) => fmt(+(conv(Number(v), 'len')).toPrecision(4))).join(', ');
    return `(${pts}) ${us().len.u}`;
  }
  return JSON.stringify(w);
};
const dfmVal = (x, val, isLimit = false) => {
  if (val == null) return '–';
  if (typeof val !== 'number') return esc(val);
  if (x.rule === 'through_features' && x.unit) {
    if (isLimit) return fmtU(val, 'len');
    const suffix = String(x.unit).replace(/^mm\b\s*/, '');
    return `${fmtU(val, 'len')}${suffix ? ` ${esc(suffix)}` : ''}`;
  }
  if (DFM_LEN_RULES.has(x.rule) || x.unit === 'mm') return fmtU(val, 'len');
  if (x.unit) {
    const u = isLimit && String(x.unit).startsWith('%') ? '%' : x.unit;
    return U(fmt(val), esc(u));
  }
  return fmt(val);
};
const txt = (a) => (typeof a === 'string' ? a : a?.text || a?.msg || [a?.rule, a?.why || a?.note].filter(Boolean).join(': ') || JSON.stringify(a));
function dfmRecon(dfm, recon) {
  let h = '';
  if (recon) {
    const warnNonMfg = (recon.warnings || []).some((w) => /additive only|not manufacturable|re-model/i.test(txt(w)))
      || (recon.mode === 'mesh_3d' && recon.process && !/^am_/i.test(recon.process));
    const reconSub = warnNonMfg
      ? 'Faceted 3D layout (needs re-model for CNC/plate)'
      : 'Topology layout rebuilt as a manufacturable Part';
    h += sec('Recon', reconSub) + kv([
      ['Mode', esc(procLabel(recon.mode || ''))], ['Process', recon.process ? esc(procLabel(recon.process)) : null],
      ['Mass', recon.mass_kg != null ? massDisp(recon.mass_kg) : null, 'n'], ['Volume fraction', recon.volume_fraction != null ? dash(recon.volume_fraction) : null, 'n'],
      ['Cutouts', recon.loops != null ? dash(Array.isArray(recon.loops) ? recon.loops.length : recon.loops) : null, 'n'],
      ['Dropped', recon.dropped?.length ? recon.dropped.map((x) => esc(`${x.what}: ${x.why}`)).join('<br>') : null],
      ['Warnings', recon.warnings?.length ? recon.warnings.map((x) => esc(txt(x))).join('<br>') : null]]);
  }
  if (dfm) {
    const v = dfm.violations || [], adv = dfm.advisories || [];
    h += sec('DFM check', `Hard Rules for ${procLabel(dfm.process) || 'the process'}`) + kv([['Result', yn(!!dfm.pass)], ['Violations', fmt(v.length), 'n'], ['Advisories', fmt(adv.length), 'n']]);
    const ov = dfm.overrides || (dfm.settings && dfm.settings.overrides) || null;
    // what the agent set with check_dfm (build_dir, supports) is named as that, not as a brief override
    const byChk = new Set(dfm.settings?.set_by_check_dfm || []), ovRows = (f) => Object.entries(ov || {}).filter(([k]) => f(byChk.has(k))).map(([k, x]) => `${esc(k)} = ${esc(JSON.stringify(x))}`).join('<br>');
    if (ov && Object.keys(ov).length) h += kv([['Applied overrides', ovRows((c) => !c)], ['Set by the DFM check', ovRows((c) => c)]].filter(([, v]) => v));
    if (v.length) h += table(['Rule', 'Value', 'Limit', 'Where', 'Fix'], v.map((x) => [esc(sent(x.rule || '')), dfmVal(x, x.value, false), dfmVal(x, x.limit, true), esc(where(x.where)), esc(x.fix || '')]), 'tnntt');
    if (adv.length) h += `<ul class="adv">${adv.map((a) => `<li>${esc(txt(a))}</li>`).join('')}</ul>`;
  }
  return h;
}

let briefSig = '';
let lastMatKeys = null;
function renderBrief(brief) {
  const card = $('brief');
  if (!card) return;
  // the saved setup's material can differ from the brief's (a console edit): say so on the Material row
  const matDiff = materialDiff(brief?.material, lastSetup?.material, lastMatKeys);   // fea-model.js
  // the saved load direction can differ from the brief's ("along -Z"); say so on the Load cases row like the Material row
  const dirOf = (v) => { const a = Array.isArray(v) && v.length === 3 ? v.map(Number) : null; if (!a || !a.some((c) => c)) return ''; const i = a.reduce((k, c, j) => (Math.abs(c) > Math.abs(a[k]) ? j : k), 0); return (a[i] < 0 ? '-' : '+') + 'XYZ'[i]; };
  const bDir = (String(brief?.load_cases || '').match(/([+-])\s*([XYZ])\b/i) || []).slice(1).join('').toUpperCase();
  const sDirs = (lastSetup?.loads || []).map((ld) => dirOf([ld?.vector, ld?.force, ld?.direction].find((x) => Array.isArray(x) && x.length === 3 && x.some((c) => +c)))).filter(Boolean);
  const loadDiff = bDir && sDirs.length && !sDirs.includes(bDir) ? sDirs[0] : '';
  const sig = JSON.stringify([brief || null, matDiff, loadDiff, lastSetup?.material || null]);
  if (sig === briefSig) return;
  briefSig = sig;
  const hasAny = hasBrief(brief);
  card.classList.toggle('hide', !hasAny);
  if (!hasAny) { $('briefbody').innerHTML = ''; return; }
  $('brief-hint').textContent = briefLine(brief);

  const topo = brief.topology_options;
  const topoBits = [];
  if (topo?.cyclic) topoBits.push(`Rotating (${topo.cyclic.n}× cyclic around ${String(topo.cyclic.axis || 'x').toUpperCase()})`);
  if (topo?.extrude) topoBits.push(`2D extrude (${String(topo.extrude).toUpperCase()})`);
  if (topo?.mirror) {
    const ms = Array.isArray(topo.mirror) ? topo.mirror : [topo.mirror];
    topoBits.push(...ms.map((m) => `Mirror (${String(m.axis || 'y').toUpperCase()}=${m.at ?? 0})`));
  }
  if (topo?.preserved_geometry) topoBits.push(`Keep solid: ${topo.preserved_geometry}`);

  const cleanFile = (p) => String(p || '').replace(/^inputs\//, '');
  let h = '';
  if (brief.description) h += `<p class="brief-desc">${esc(brief.description)}</p>`;
  const rows = [
    ['Material', brief.material ? esc(plainMat(brief.material)) + (matDiff ? `<br><span class="warn">Setup material differs from brief: ${esc(matDiff)} (saved in FEA inputs)</span>` : '')
      // no brief material, but the saved setup names one (the agent's submit_job): that is the material in use, not "Not set"
      : lastSetup?.material && (lastSetup.material.name || lastSetup.material.E_MPa) ? `${esc(lastSetup.material.name ? plainMat(lastSetup.material.name) : `E ${fmt(lastSetup.material.E_MPa)} MPa, ν ${fmt(lastSetup.material.nu)}`)} <span class="muted">(saved in FEA inputs)</span>`
      : `<span class="warn">Not set: Structural Steel is used until you or ${AI_NAME} choose one (FEA inputs › Materials)</span>`],
    ['Process', brief.process ? esc(plainProc(brief.process)) : null],
    ['Objective', brief.objective ? esc(brief.objective) + (/\bmin(imi[sz]e|imum)?\.?\s+(mass|weight)\b/i.test(brief.objective) ? '<span class="muted"> (as light as possible while it still meets the required SF)</span>' : '') : null],
    ['Required SF', brief.sf_required != null ? fmt(brief.sf_required) : null, 'n'],
    ['Analyses', Array.isArray(brief.analyses) && brief.analyses.length ? brief.analyses.map((a) => `<span class="badge">${esc(sent(a))}</span>`).join(' ') : null],
    ['Topology constraints', topoBits.length ? esc(topoBits.join(' · ')) : null],
    ['Mounting interface', brief.mounting_interface ? `<span class="mono">${esc(cleanFile(brief.mounting_interface))}</span>` : null],
    ['Mating parts', Array.isArray(brief.mating_parts) && brief.mating_parts.length ? brief.mating_parts.map((f) => `<span class="mono">${esc(cleanFile(f))}</span>`).join(', ') : null],
  ];
  if (rows.some((r) => r[1] != null)) h += kv(rows) + '<p class="muted brief-where">To change the material, process or required SF: open Materials or Analysis Settings in the Setup outline, then edit them in Details.</p>';   // UX-777, UX-478: the brief says where
  if (brief.load_cases) h += `<h2>Load cases</h2><p class="brief-loads">${esc(brief.load_cases)}${loadDiff ? `<br><span class="warn">Setup load differs from brief: ${esc(loadDiff)} (saved in FEA inputs)</span>` : ''}</p>`;
  if (brief.supports) h += `<h2>Supports</h2><p class="brief-loads">${esc(brief.supports)}</p>`;
  $('briefbody').innerHTML = h;
}
let expSig = '';
function renderExports(files, chk) {
  const sig = JSON.stringify([files, chk]);
  if (sig === expSig) return;
  expSig = sig;
  $('exports').classList.toggle('hide', !files?.length); filesEmpty();
  if (!files?.length) { $('expbody').innerHTML = ''; return; }
  const ok = {};
  Object.values(chk || {}).forEach((c) => { if (c && c.file) ok[c.file] = c.match; });
  const ir = chk?.ir_rebuild;
  let h = ir ? `<p>${yn(ir.match, false, ir.match ? 'Match' : 'Mismatch')} Feature IR rebuild vs analysed geometry: volume ${ir.d_volume_pct >= 0 ? '+' : ''}${fmt(ir.d_volume_pct)} %, bbox within ${fmt(ir.d_bbox_mm)} mm</p>` : '';
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(1)} kB`);
  h += table(['File', 'Size', 'Re-import check'], files.map((f) => [
    `<a class="mono" href="/parts/${encodeURIComponent(P)}/files/export/${f.path.split('/').map(encodeURIComponent).join('/')}" download>${esc(f.path)}</a>`,
    kb(f.bytes), f.path in ok ? yn(ok[f.path]) : '–']), 'tnc');
  const nat = Object.entries(chk?.native || {});
  if (nat.length) h += sec('Native CAD rebuilds', 'Scripts that rebuild the feature tree in your CAD') + kv(nat.map(([k, v]) => [k === 'solidworks' ? 'SOLIDWORKS' : k === 'freecad' ? 'FreeCAD' : sent(k), esc(v)]));
  $('expbody').innerHTML = h;
}

function inline(s) {
  return esc(s).replace(/!\[([^\]]*)\]\((pics\/[A-Za-z0-9_.-]+\.png)\)/g, `<span class="repfig"><img class="repimg" alt="$1" src="${base}$2"></span>`)
    .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*(PASS|FAIL)\*\*/g, (m, w) => yn(w === 'PASS')).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
}
function md(src) {
  const lines = src.split('\n'); let out = '', i = 0;
  const top = Math.min(...(src.match(/^#+(?=\s)/gm) || ['#']).map((s) => s.length)); // shallowest heading renders as h3
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith('```')) {
      let code = ''; i++;
      while (i < lines.length && !lines[i].startsWith('```')) code += lines[i++] + '\n';
      i++; out += `<pre>${esc(code)}</pre>`;
    } else if (/^#{1,6}\s/.test(l)) {
      const n = Math.min(l.match(/^#+/)[0].length - top, 1) + 3; out += `<h${n}>${inline(l.replace(/^#+\s*/, ''))}</h${n}>`; i++;
    } else if (l.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || '')) {
      const head = cells(l); i += 2; const rows = [];
      while (i < lines.length && lines[i].includes('|')) rows.push(cells(lines[i++]));
      const isNum = (c) => /^[-+]?[\d.,]+(e[-+]?\d+)?%?$/i.test(c), isYn = (c) => /^(yes|no|pass|fail)$/i.test(c);
      const col = (j) => (rows.length && rows.every((r) => isYn(r[j] || '')) ? 'c' : rows.length && rows.every((r) => isNum(r[j] || '')) ? 'n' : 't');
      const cell = (c) => (isYn(c) ? yn(/^(yes|pass)$/i.test(c)) : inline(c));
      out += `<div class="tablewrap"><table><thead><tr>${head.map((c, j) => `<th${CLS[col(j)]}>${inline(c)}</th>`).join('')}</tr></thead><tbody>`
        + rows.map((r) => `<tr>${r.map((c, j) => `<td data-label="${esc(head[j])}"${CLS[col(j)]}><span class="cv">${cell(c)}</span></td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
    } else if (/^\s*[-*]\s/.test(l)) {
      out += '<ul>'; while (i < lines.length && /^\s*[-*]\s/.test(lines[i])) out += `<li>${inline(lines[i++].replace(/^\s*[-*]\s/, ''))}</li>`; out += '</ul>';
    } else if (!l.trim()) i++;
    else {
      let p = ''; while (i < lines.length && lines[i].trim() && !/^(#|```|\s*[-*]\s)/.test(lines[i]) && !lines[i].includes('|')) p += lines[i++] + ' ';
      if (!p) { p = lines[i++]; }
      out += `<p>${inline(p.trim())}</p>`;
    }
  }
  return out;
}
let repSig = null;
function renderReport(b) {
  const r = b.results, dfm = b.dfm;
  const oldWord = !inconsRun && revStale(b.status, r, b.geom_newer) ? 'earlier revision' : '';
  const sig = `${b.report}|${inconsRun}|${oldWord}|${JSON.stringify(r?.sf ?? null)}|${r?.pass}|${dfm?.pass}`;
  if (sig === repSig) return;
  repSig = sig;
  // report.html's own text (report-text.js): the record's verdict sentences, probe keys in words, units on the convergence rows
  let t = b.report ? reportSource({ ...b, setup: b.setup || lastSetup }, inconsRun, oldWord) : '';
  // an untrusted run says UNTRUSTED where the engine text says PASS or FAIL (as report.html does)
  if (inconsRun) t = t.replace(/\*\*(PASS|FAIL)\*\*|\b(PASS|FAIL)\b/g, 'UNTRUSTED (re-run needed)');
  const m = t.match(/^#\s+(.+)$/m);
  $('repsum').textContent = m ? `Report: ${m[1].replace(/[*`]/g, '')}` : 'Report';
  $('reportbody').innerHTML = t ? `<p><a class="btn sm" href="report.html?p=${encodeURIComponent(P)}">Open report</a></p><p class="muted">Values in mm · MPa · N. The report is always SI: it is the deliverable, so the console's unit choice does not change it.</p>` + md(m ? t.replace(m[0], '') : t) : '';
  $('report').classList.toggle('hide', !t);
}

let picSig = '';
// the Files pane's "No exports or pictures yet" shows only while both lists are empty
// the words go too (not only hidden), so no reader of the pane's text finds "No ... yet" beside listed pictures
function filesEmpty() {
  const e = $('files-empty'); if (!e) return;
  const none = $('exports').classList.contains('hide') && $('pics').classList.contains('hide') && ($('makecard')?.classList.contains('hide') ?? true), p = e.querySelector('p');
  e.classList.toggle('hide', !none); e.hidden = !none; if (p) p.textContent = none ? 'No exports or pictures yet.' : '';
  // the pane is named for what it leads with: Get it made when that card is shown, else Files
  const lead = $('makecard')?.classList.contains('hide') === false ? 'Get it made' : 'Files';
  const tab = $('t-r-files'); if (tab && tab.textContent !== lead) tab.textContent = lead;
  const tog = $('bptog')?.querySelector('span'); if (tog && tog.textContent !== lead) tog.textContent = lead;
}
function renderPics(pics) {
  const sig = JSON.stringify(pics);
  if (sig === picSig) return;
  picSig = sig;
  $('pics').classList.toggle('hide', !pics.length); filesEmpty();
  $('picgrid').innerHTML = pics.map((p) => `<figure><button type="button" data-pic="${esc(p.name)}" aria-label="Open ${esc(picTitle(p.name))} full size"><img alt="${esc(picTitle(p.name))}" src="${base}pics/${encodeURIComponent(p.name)}"></button><figcaption>${esc(picTitle(p.name))}</figcaption></figure>`).join('');
}
$('picgrid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pic]');
  if (!b) return;
  $('lbimg').src = `${base}pics/${encodeURIComponent(b.dataset.pic)}`; $('lbimg').alt = picTitle(b.dataset.pic); $('lbcap').textContent = picTitle(b.dataset.pic);
  $('lightbox').showModal();
});
$('lightbox').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

// ---------- 3D view ----------
let mateSel = new Map(); // mating-part patches picked in the 3D view: virtual id (MATE_FID - first triangle) -> { id, tris, region, body, label }
let selFaces = new Set(), previewSetup = null; // selFaces: every selected face id (Ctrl/Shift+click); picked = the last-picked one
const drawSetup = () => previewSetup || lastSetup;
const densOf = (s) => s?.material?.density_t_mm3 ?? null;
// The highlight is only paint on the canvas, so the selected faces are also named in words:
// in the prompt over the model and in the view's accessible name
// only real face ids: a probe or spot with no face (null) never reads "Face null selected"
const isFid = (f) => f !== null && f !== '' && Number.isInteger(Number(f)) && Number(f) >= 0;
// a face is named ONE way everywhere (FM.faceLabel through feaHost.faceLabel): the pick list, this line, the Apply bar and the summary
const faceNameOf = (f) => window.feaHost?.faceLabel?.(f) || `Face ${f}`;
const selText = () => { const fs = [...selFaces].filter(isFid); if (!fs.length && mateSel.size) return [...mateSel.values()].map((m) => m.label).join('; ') + ' selected'; return !fs.length ? '' : fs.length === 1 ? `${faceNameOf(fs[0])} selected` : `Faces ${fs.join(', ')} selected`; };
const viewLabel = () => {
  const el = V?.renderer.domElement; if (!el) return;
  el.setAttribute('aria-label', `${V.colorName ? `3D model colored by ${V.colorName}` : '3D model'}, ${selText() || 'no face selected'}`);
};
// The prompt shows once a model does: it names the face under the cursor, else the selected faces, else how to pick
let pickHint = '';   // what the selected setup item needs clicked in the 3D view (feaHost.setPickHint)
// ONE message at a time, naming ONE face: a refused pick or a note first, then the face under the pointer, then the selection, then what to click
let pickMsg = '', pickMsgT = 0, pickNote = '';
const selPrompt = (fid = null, miss = false) => {
  const p = $('selprompt'); if (!p) return;
  const hov = isFid(fid) && !selFaces.has(Number(fid)), refuse = hov && window.fea?.pickCheck?.(fid);   // a face the armed tool would refuse says so before the click
  const shown = pickMsg ? null : isFid(fid) ? Number(fid) : selFaces.size === 1 ? [...selFaces][0] : null;
  p.textContent = pickMsg ? pickMsg
    : refuse ? refuse
    : hov ? `${faceNameOf(fid)}: click to select it.`
      : isFid(fid) ? `${selText()}.`
        : miss ? `Nothing ${selFaces.size ? 'added' : 'selected'}: no face there (a hole, a cut-away or empty space). Click a solid surface${$('feadetails')?.querySelector('[data-pickface]')?.offsetParent ? ' or tick a face in the list' : ''}.`
          : selText() ? `${selText()}.`
            : pickNote || pickHint;   // the one rule: a hint shows only while something asks for a pick (an armed setup item), a face is under the pointer or selected, or a pick was refused; nothing armed, nothing shown
  p.hidden = !V || ['starting', 'queued', 'running'].includes(document.body.dataset.run) || !p.textContent;
  p.classList.toggle('warn', !!pickMsg || !!refuse || (miss && !isFid(fid)));   // only a refused pick is drawn as a warning; the other hints are plain
  p.title = shown != null && V?.data ? (() => { try { return faceWhere(faceGeo(shown)); } catch { return ''; } })() : '';   // the long position text stays in the tooltip
};
const emitSel = () => { selPrompt(); viewLabel(); window.dispatchEvent(new CustomEvent('fea:selection', { detail: { ids: [...selFaces], mate: [...mateSel.values()].map(({ id, body, label, region }) => ({ id, body, label, region })) } })); };
let picked = null, pickedTris = 0, V = null, vizTag = null, vizDir = 'viz/', vizKey = null, threeP = null;
let hoverFaceFn = null; // the viewer's hover highlight, so a row in the Details face list can light its face (feaHost.previewFace)
let viewMap = new Map(), prefField = null, userField = false, govField = null;
// field of the criterion with the smallest margin (value / required): fatigue_n when fatigue governs, else the default
const governing = (r) => { const f = r?.fatigue, s = r?.sf; return f?.n_min != null && f.required > 0 && (!(s?.value != null && s.required > 0) || f.n_min / f.required < s.value / s.required) ? 'fatigue_n' : null; };
let showMesh = false, userToggledMesh = false, deformOn = false, deformMode = 'auto', deformScale = 1.0, showGhost = true;
let animating = false, animRaf = 0, animStart = 0;
let showPins = false, showPeak = false, showBCs = true, isOrtho = false, planeFlip = false;
// which setup BCs the 3D view draws, set from the tree (setBCView): null = none; { analysis: true } = the supports and the current step's loads; { load: id } = that load's arrow only
let bcView = null, bcStep = 0; // bcStep: the setup step whose loads show with the supports (the first, until a step node is picked)
let banded = false, palette = 'ratchet', sfCutoff = false, rangeMin = null, rangeMax = null;
let toolMode = 'pick'; // 'pick' | 'probe' | 'measure'
let measPts = [];
let bodyModes = {}; // body index -> 'show' | 'ghost' | 'hide'

function resetLegendRange() {
  rangeMin = null; rangeMax = null;
  if ($('vc-min')) $('vc-min').value = '';
  if ($('vc-max')) $('vc-max').value = '';
}

// Ratchet Inferno = --stress-ramp in style.css (dark and light): low stress dark plum, high stress the hottest colour (#FFF1C4) in both themes.
const RI_DARK = ['3A0C45', '6E1550', 'A8233F', 'DA3D1E', 'FF6B1A', 'FF9A2E', 'FFC95A', 'FFF1C4'].map((h) => [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16) / 255));
const RI_LIGHT = RI_DARK;
const lightTheme = matchMedia('(prefers-color-scheme: light)');
// SF cutoff view: --fail for below-requirement, a neutral warm grey for the rest (theme-aware)
const cutRgb = (fail) => fail ? (lightTheme.matches ? [0.725, 0.11, 0.11] : [0.973, 0.318, 0.286]) : (lightTheme.matches ? [0.72, 0.70, 0.66] : [0.55, 0.57, 0.61]);
const cutCss = (fail) => `rgb(${cutRgb(fail).map((x) => Math.round(x * 255))})`;
const PALETTES = {
  ratchet: RI_DARK,
  viridis: [[.267, .005, .329], [.283, .141, .458], [.254, .265, .53], [.207, .372, .553], [.164, .471, .558], [.128, .567, .551], [.135, .659, .518], [.267, .749, .441], [.478, .821, .318], [.741, .873, .15], [.993, .906, .144]],
  classic: [[0, .18, .75], [0, .55, .95], [0, .82, .85], [.1, .82, .35], [.65, .9, .1], [.98, .78, .05], [.98, .42, .05], [.86, .08, .08]],
};
const paletteStops = () => palette === 'ratchet' && lightTheme.matches ? RI_LIGHT : PALETTES[palette] || RI_DARK;
lightTheme.addEventListener('change', () => { if (V) recolor(); });
// SF fields run the ramp the other way: the lowest (critical) SF gets the hot end, the same colour as peak stress (recolor sets it)
let rampRev = false;
function cmap(t) {
  const stops = rampRev ? sfRampRgb : paletteStops(); // SF: hot (low SF) to moss (the cap), whatever the stress palette is
  t = Math.min(1, Math.max(0, t));
  if (banded) t = Math.floor(Math.min(0.9999, t) * 10) / 9;
  const x = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  return stops[i].map((a, k) => a + (stops[i + 1][k] - a) * f);
}
// every displacement component the run exported is offered (a -Y load moves uy, not uz); the menu shows only fields data.fields holds
const FIELDS = { mises: 'Von Mises stress', s1: 'Max principal stress', sf: 'Static SF', fatigue_n: 'Fatigue SF', fdm_n: 'Layer SF', umag: 'Displacement', ux: 'Displacement ux', uy: 'Displacement uy', uz: 'Displacement uz' };
const vmsg = (t, loading) => { const m = $('vmsg'); m.textContent = t; m.classList.toggle('loading', !!loading); m.classList.toggle('hide', !t); delete m.dataset.k; };
// STEP upload from the browser: the way to a 3D model that needs no AI
function stepUploadHTML() {
  const sx = window.__stepExp || {};
  if (stepBuilding()) return '<p role="status"><span class="pulse"></span> Building the 3D model from your STEP file…</p>';
  return (sx.state === 'failed' ? `<p role="alert">${esc(sx.msg || 'The 3D model did not build.')}</p>` : '')
    + '<div class="step-acts"><button type="button" class="sm primary" data-step-upload>Upload STEP file</button>'
    + ' <button type="button" class="sm" data-step-block>Make a block by size</button>'
    + ' <button type="button" class="sm" data-step-sample>Try a sample bar (not yours)</button></div>'
    + '<details class="step-how"><summary>How to export STEP</summary>'
    + '<p>Make the model in your CAD tool, then export one solid body as STEP (.step or .stp, AP214 or AP242, 50 MB max). Native CAD files do not work.<br> SOLIDWORKS: File &gt; Save As &gt; STEP. Fusion: File &gt; Export &gt; STEP. Onshape: right-click the Part Studio tab &gt; Export &gt; STEP.</p>'
    + '<p class="muted">No STEP file? A block by size is a solid block with your own length, width and thickness, checked as your part. The sample bar (200 × 20 × 10 mm) is practice only: its safety factor says nothing about your design.</p></details>';
}
async function sendStep(file, query = '') {
  try {
    await api(`/api/parts/${encodeURIComponent(P)}/step${query}`,{ method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    // a swapped-out sample leaves the old mesh, picks and setup on screen: start the page fresh
    if (!$('samplechip').classList.contains('hide')) return location.reload();
    clearTimeout(timer); tick();
  } catch (err) { toast(err.message, { kind: 'error' }); }
}
// No CAD tool: a block of the user's size, made from the 200 × 20 × 10 sample STEP by scaling its 3D points.
// The 2D face curves (pcurves) would not follow the scale, so the edges drop them; the CAD library rebuilds them on read.
// ponytail: rectangular blocks only; other shapes need a STEP file or the user's AI
function boxStep(step, size) {
  const line = new Map([...step.matchAll(/(#\d+) = SURFACE_CURVE\('',(#\d+)/g)].map((m) => [m[1], m[2]]));
  return step.replace(/(EDGE_CURVE\('',#\d+,#\d+,)(#\d+)/g, (m, head, c) => head + (line.get(c) || c))
    .replace(/(CARTESIAN_POINT\('',\()([^,()]+),([^,()]+),([^,()]+)\)/g, (m, head, ...v) => `${head}${[200, 20, 10].map((s, i) => (v[i] * size[i] / s).toFixed(6)).join(',')})`);
}
function askBlock() {
  const swap = !$('samplechip').classList.contains('hide');
  const d = document.body.appendChild(document.createElement('dialog'));
  d.id = 'blockdlg';
  d.setAttribute('aria-labelledby', 'h-block');
  d.setAttribute('closedby', 'any'); // a click outside closes it, like Cancel
  d.innerHTML = '<h2 id="h-block">Make a block by size</h2><p>A solid rectangular block, with no holes or cut-outs. You cannot edit the size later: for another size, make a new part.'
    + (swap ? ' It replaces the sample bar, and clears the supports, loads and results made on the bar.' : '') + '</p><form method="dialog" novalidate>'
    + ['Length', 'Width', 'Thickness'].map((n) => `<label>${n} (mm) <input type="number" min="0.5" max="2000" step="any" required inputmode="decimal"></label>`).join('')
    + '<p class="err" id="block-err" role="alert"></p><div class="opts"><button value="">Cancel</button><button value="yes" class="primary">Make block</button></div></form>';
  // the browser's own "fill in this field" bubble vanishes and marks nothing: say it in the dialog
  d.querySelector('form').addEventListener('submit', (e) => {
    if (e.submitter?.value !== 'yes') return;
    const bad = [...d.querySelectorAll('input')].filter((i) => { setInvalid(i, !i.validity.valid); return !i.validity.valid; });
    $('block-err').textContent = bad.length ? `Enter ${bad.map((i) => i.parentElement.textContent.split(' ')[0].toLowerCase()).join(', ')}: a number from 0.5 to 2000 mm.` : '';
    if (bad.length) { e.preventDefault(); bad[0].focus(); }
  });
  d.addEventListener('input', (e) => e.target.removeAttribute('aria-invalid'));
  d.addEventListener('close', async () => {
    const size = [...d.querySelectorAll('input')].map((i) => +i.value);
    d.remove();
    if (d.returnValue !== 'yes') return;
    toast('Building your block…', 'info');
    const r = await fetch('/sample-block.step').catch(() => null);
    return r?.ok ? sendStep(new Blob([boxStep(await r.text(), size)]), `?block=${size}`) : toast('The block was not made. Try again.', { kind: 'error' });
  });
  d.showModal();
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-step-block]')) return askBlock();
  if (e.target.closest('[data-step-sample]')) {
    if (e.detail > 1) return;   // a double-click must not upload twice
    toast('Loading the sample bar…', 'info');
    const r = await fetch('/sample-block.step').catch(() => null);
    return r?.ok ? sendStep(await r.blob()) : toast('The sample bar did not load. Try again.', { kind: 'error' });
  }
  if (!e.target.closest('[data-step-upload]')) return;
  if (e.target.closest('#swapstep, [data-step-swap]') && !await ask('Replace the sample bar with your part?', 'Supports, loads and results made on the sample bar are cleared, because they do not fit your geometry. You pick the faces again on your model.', 'Choose STEP file')) return;
  const f = Object.assign(document.createElement('input'), { type: 'file', accept: '.step,.stp' });
  f.onchange = () => {
    const file = f.files[0];
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) return toast('That file is over 50 MB. Export a smaller STEP file.', { kind: 'error' });
    toast(`Uploading ${file.name}…`, 'info');
    sendStep(file);
  };
  f.click();
});

// no model at all: one short line inside the viewport, plus the upload button when this user may use it
function noModelMsg(state, st) {
  const sl = state === 'running' ? stall(state, st.updated, Date.now(), solvingNow) : null;
  const g = GLABEL[st.gate] || sent(st.gate || 'the brief'), preCad = GATES.indexOf(st.gate) < GATES.indexOf('cad');
  // a frame (setup analysis "frame") has no STEP file: its picture and results replace the upload prompts
  const frame = isFrame(window.__feaBundle);
  // the server refuses a STEP upload when the AI wrote this part's CAD (cad/part.py): every run rebuilds the model from that script, so the card says what to do instead
  const cadOwned = window.__canStep === false && !frame;
  const ownNote = `This part's CAD was written by ${AI_NAME} (cad/part.py), so an uploaded STEP file would be rebuilt over: each run regenerates the model from that script. To change the shape, ask ${AI_NAME} to edit cad/part.py, then run the solve again.`;
  const t = frame ? (state === 'done' || lastResults ? 'A frame has no 3D model. Its picture and results are in Results.' : 'A frame needs no STEP file: ' + AI_NAME + ' sets it up and solves it with beam elements. Its picture shows here after the solve.')
    : state === 'done' ? `No 3D model files are saved for this revision, so the 3D view is off.${(window.__feaBundle?.pics || []).length || lastResults ? ' The saved results are in Results.' : ''}`
    : sl ? `No 3D model for this revision${preCad ? ' before the CAD step' : ''}. ${cadOwned ? ownNote : 'Next: upload your STEP file, or let ' + AI_NAME + ' build it, then pick faces.'}`
    : (state === 'running' || !state || state === 'new') && !aiLinked ? (cadOwned ? `No 3D model yet. ${ownNote}` : `No 3D model yet. Next: upload your STEP file, or let ${AI_NAME} ${preCad || st.gate === 'cad' ? 'build the CAD' : 'upload the model'} once it connects.`)
    : state === 'running' ? '' + AI_NAME_CAP + ' is still working. The 3D model appears when the first result is ready.'
    : state === 'failed' || state === 'stopped' ? `No 3D model: the run ${state === 'failed' ? 'failed' : 'stopped'} at ${g}${preCad ? ', before the CAD step' : ''}. Results says why.`
    : `No 3D view yet. ${preCad ? 'The CAD step has not run, so there are no faces to pick. The 3D view appears after it' : 'It appears here after the CAD step'}${state === 'waiting' && !answeredNow ? '; answer the open question to let the run continue' : answeredNow ? (aiLinked ? '; your answer is in and ' + AI_NAME + ' is continuing' : '; your answer is saved and waits for ' + AI_NAME + ' to connect') : ''}.`;
  // a done part with no 3D model but a saved picture: the viewport shows that real 2D picture (stress plot preferred) instead of an empty grey box
  const pics = state === 'done' ? (window.__pics || []) : [];
  const pic = pics.find((p) => /stress|mises/i.test(p.name)) || pics[pics.length - 1];
  const m = $('vmsg');
  const building = (stepBuilding() || stepPreparing()) && !frame && !pic;   // one message while the STEP converts, never the upload prompt over it
  const up = !building && window.__canStep && !frame && !pic && state !== 'done' && (state !== 'running' || sl) ? stepUploadHTML() : '';   // a done part has no model to replace: no upload prompt
  const sx = window.__stepExp, failedBuild = sx?.state === 'failed' && sx.msg && !frame && !pic;   // a build that ended in failure is said here too, in the Geometry note's words
  const t2 = building ? (stepPreparing() ? `${FM.BUILD_WORD.preparing}. The model appears here in a moment.` : `Building the 3D model from your STEP file. The model appears here when it is ready.`) : failedBuild ? `${sx.msg} Retry build is in Details of Geometry.` : pic ? (frame ? 'Frame picture saved by the run (2D, cannot be rotated):' : 'No 3D model saved. Picture saved by the run (2D, cannot be rotated):') : up && preCad ? 'No 3D view yet: this part has no 3D model. Upload one to see it and pick faces.' : t;
  const key = t2 + (pic?.name || '') + up;
  if (m.dataset.k === key) return;
  vmsg(t2, building); m.dataset.k = key;   // the spinner shows the conversion is under way
  m.classList.toggle('haspic', !!pic);
  if (up) m.insertAdjacentHTML('beforeend', `<div class="vup">${up}</div>`);
  if (pic) {
    const u = `${base}pics/${encodeURIComponent(pic.name)}`;
    m.insertAdjacentHTML('beforeend', `<figure class="vpic"><img src="${u}" alt="Saved result picture: ${esc(picTitle(pic.name))}"><figcaption><b>${esc(picTitle(pic.name))}</b> · ${pic.name === 'frame.png' ? 'members coloured by yield safety factor (colour bar, no unit)' : 'Ansys picture: units are in its colour-bar header'} · <a href="${u}" target="_blank" rel="noopener">Open full size</a></figcaption></figure>`);
  }
}
const LEG = { mises: ['Von Mises stress', 'stress'], s1: ['Max principal stress', 'stress'], sf: ['Static safety factor', ''], fatigue_n: ['Fatigue safety factor', ''], fdm_n: ['Layer safety factor', ''], umag: ['Displacement magnitude', 'len'], ux: ['Displacement ux', 'len'], uy: ['Displacement uy', 'len'], uz: ['Displacement uz', 'len'] };

// triangle indices that match the viewer's vertex arrays (basePos, mesh positions): splitByFace renumbers the vertices
const renderTris = (data) => V.renderTris || data.triangles;

// default positions are undeformed (a face's reported centre is the CAD one); glyphs pass the drawn positions
const holeSeen = new WeakMap();   // face list -> holes found on any mesh of it
function faceGeo(fid, pos = V?.basePos || V?.data?.vertices) {
  if (!V?.data || fid == null || fid < 0) return null;
  // the rendered mesh is split per face (splitByFace), so pos follows the render index, not data.triangles (areas off 50-200x)
  const { vertices: verts, triangles: tris, face_ids: fids } = V.data, idx = renderTris(V.data);
  let area = 0, cx = 0, cy = 0, cz = 0, nx = 0, ny = 0, nz = 0, count = 0, trueArea = 0;
  const triSamples = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];   // the face's extent in mm (faceName)
  for (let t = 0; t < fids.length; t++) {
    if (fids[t] !== fid) continue;
    count++;
    {
      // true area: undeformed model millimetres, whatever the deform display shows
      const j0 = tris[t * 3] * 3, j1 = tris[t * 3 + 1] * 3, j2 = tris[t * 3 + 2] * 3;
      const px = verts[j1] - verts[j0], py = verts[j1 + 1] - verts[j0 + 1], pz = verts[j1 + 2] - verts[j0 + 2];
      const qx = verts[j2] - verts[j0], qy = verts[j2 + 1] - verts[j0 + 1], qz = verts[j2 + 2] - verts[j0 + 2];
      trueArea += 0.5 * Math.hypot(py * qz - pz * qy, pz * qx - px * qz, px * qy - py * qx);
    }
    const i0 = idx[t * 3] * 3, i1 = idx[t * 3 + 1] * 3, i2 = idx[t * 3 + 2] * 3;
    const ax = pos[i0], ay = pos[i0 + 1], az = pos[i0 + 2];
    const bx = pos[i1], by = pos[i1 + 1], bz = pos[i1 + 2];
    const cx0 = pos[i2], cy0 = pos[i2 + 1], cz0 = pos[i2 + 2];
    for (const k of [i0, i1, i2]) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], pos[k + d]); hi[d] = Math.max(hi[d], pos[k + d]); }
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx0 - ax, vy = cy0 - ay, vz = cz0 - az;
    const tx = uy * vz - uz * vy, ty = uz * vx - ux * vz, tz = ux * vy - uy * vx;
    const a2 = Math.hypot(tx, ty, tz), ta = 0.5 * a2;
    const tcx = (ax + bx + cx0) / 3, tcy = (ay + by + cy0) / 3, tcz = (az + bz + cz0) / 3;
    area += ta;
    cx += tcx * ta; cy += tcy * ta; cz += tcz * ta;
    nx += tx * 0.5; ny += ty * 0.5; nz += tz * 0.5;
    if (a2 > 1e-12) triSamples.push({ c: [tcx, tcy, tcz], n: [tx / a2, ty / a2, tz / a2], a: ta });
  }
  if (!count) return null;
  const meta = lastFaces.find((f) => f.id === fid);
  const centroid = area > 0 ? [cx / area, cy / area, cz / area] : (meta?.centroid || [0, 0, 0]);
  let bestTri = null, bestD2 = Infinity;
  for (const ts of triSamples) {
    const dx = ts.c[0] - centroid[0], dy = ts.c[1] - centroid[1], dz = ts.c[2] - centroid[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestD2) { bestD2 = d2; bestTri = ts; }
  }
  const surfacePoint = bestTri ? bestTri.c : centroid;
  const nl = Math.hypot(nx, ny, nz);
  const curved = area > 0 && nl < 0.25 * area;
  const normal = curved && bestTri
    ? bestTri.n
    : (nl > 1e-12 ? [nx / nl, ny / nl, nz / nl] : (bestTri ? bestTri.n : [0, 0, 1]));
  const res = {
    fid, tris: count, area_mm2: meta?.area_mm2 ?? trueArea, ext: meta?.bbox?.length === 6 ? [0, 1, 2].map((d) => meta.bbox[d + 3] - meta.bbox[d]) : hi.map((h, d) => h - lo[d]),
    centroid, surfacePoint, normal, curved, triSamples,
    type: meta?.type || (count <= 4 ? 'planar' : 'surface'),
    radius: meta?.radius ?? null,
    axis_point: meta?.axis_point ?? null, sweep_deg: meta?.sweep_deg ?? null,   // the CAD cylinder's axis (engine faces.json)
  };
  if (String(meta?.type || '').toLowerCase() === 'cylinder' && !res.radius) {
    // Fit exact cylinder radius from triangle normals (axis) + 3 well-spread projected vertices (works for full, 180° split, and partial arcs)
    let fitR = null;
    if (triSamples.length >= 2) {
      let big = triSamples[0];
      for (const ts of triSamples) if (ts.a > big.a) big = ts;
      const n0 = big.n;
      let axX = 0, axY = 0, axZ = 0;
      for (const ts of triSamples) {
        const n1 = ts.n;
        let cx1 = n0[1] * n1[2] - n0[2] * n1[1];
        let cy1 = n0[2] * n1[0] - n0[0] * n1[2];
        let cz1 = n0[0] * n1[1] - n0[1] * n1[0];
        const cl = Math.hypot(cx1, cy1, cz1);
        if (cl <= 0.05) continue;
        if (axX * cx1 + axY * cy1 + axZ * cz1 < 0) { cx1 = -cx1; cy1 = -cy1; cz1 = -cz1; }
        axX += cx1 * ts.a; axY += cy1 * ts.a; axZ += cz1 * ts.a;
      }
      const axL = Math.hypot(axX, axY, axZ);
      const axVec = axL > 1e-6 ? [axX / axL, axY / axL, axZ / axL] : null;
      if (axVec) {
        const ref = Math.abs(axVec[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const u0 = [axVec[1] * ref[2] - axVec[2] * ref[1], axVec[2] * ref[0] - axVec[0] * ref[2], axVec[0] * ref[1] - axVec[1] * ref[0]];
        const ul = Math.hypot(...u0); u0[0] /= ul; u0[1] /= ul; u0[2] /= ul;
        const w0 = [axVec[1] * u0[2] - axVec[2] * u0[1], axVec[2] * u0[0] - axVec[0] * u0[2], axVec[0] * u0[1] - axVec[1] * u0[0]];
        // the undeformed model vertices, indexed by data.triangles (pos follows the render index, so mixing the two read
        // unrelated points); a least-squares circle through every projected vertex, so the size never depends on the view or mesh
        fitR = circleFitR(fids, tris, verts, fid, u0, w0);
      }
    }
    if (fitR != null) {
      res.radius = fitR;
    } else if (meta?.bbox) {
      let spans = null;
      if (Array.isArray(meta.bbox) && meta.bbox.length === 6 && typeof meta.bbox[0] === 'number') {
        spans = [0, 1, 2].map((k) => Math.abs(meta.bbox[k + 3] - meta.bbox[k]));
      } else if (Array.isArray(meta.bbox) && meta.bbox.length === 2 && Array.isArray(meta.bbox[0]) && Array.isArray(meta.bbox[1])) {
        spans = [0, 1, 2].map((k) => Math.abs(meta.bbox[1][k] - meta.bbox[0][k]));
      }
      if (spans) {
        spans.sort((a, b) => a - b);
        if (spans[1] > 0) res.radius = spans[1] / 2;
      }
    }
  }
  return res;
}

// which end of a long part the face is at, so a bar's support can be placed without the 3D view
// the long axis of the part and where the face centre sits along it (0 at the min end, 1 at the max end); null with no clear long axis
function faceAxisPos(info) {
  const b = V?.bbox; if (!b || !info) return null;
  const span = [...'xyz'].map((k) => b.max[k] - b.min[k]), L = span.indexOf(Math.max(...span));
  if (!(span[L] > 0) || span.some((s, k) => k !== L && s * 1.5 > span[L])) return null; // no clear long axis: no ends to name
  return { L, t: (info.centroid[L] - b.min['xyz'[L]]) / span[L] };
}
function faceAlong(info) {
  const p = faceAxisPos(info); if (!p) return '';
  const { L, t } = p, plus = t > 0.5 ? 1 : 0;
  const end = `${plus ? '+' : '-'}${'XYZ'[L]} end`;  // the axis only; top/bottom words disagreed with the Z-up view (they were dropped from the face direction too)
  if (!info.curved && Math.abs(info.normal[L]) > 0.99 && (t < 0.01 || t > 0.99)) return `the ${end} of the part`;
  return t < 1 / 3 || t > 2 / 3 ? `near the ${end}` : 'midway along the length';
}
// item 7: the end a face sits at as a typed value for the face list ('+Z end'), null when it is not at an end
function faceEnd(info) {
  const p = faceAxisPos(info); if (!p || !(p.t < 1 / 3 || p.t > 2 / 3)) return null;
  return `${p.t > 0.5 ? '+' : '-'}${'XYZ'[p.L]} end`;
}
// item 7: a curved face (CAD cylinder/cone/... or a small-arc mesh face), the same test faceWhere words it with
function faceCurved(info) {
  return !!info && (!!info.curved || /cyl|cone|sphere|torus|spline|revol|extrusion|freeform/i.test(String(info.type || '')));
}

// which face is this: the way it points (same names as the standard views, Y up), which end of the part, and where its centre is
function faceWhere(info) {
  if (!info) return '';
  const n = info.normal, i = [0, 1, 2].reduce((a, b) => (Math.abs(n[b]) > Math.abs(n[a]) ? b : a), 0);
  // the axis alone (no Top/Front words: the viewer is Y up, the New part form Z up), and a CAD cylinder or cone is curved even when its arc is small
  const ax = `${n[i] < 0 ? '-' : '+'}${'XYZ'[i]}`, curved = faceCurved(info);
  const dir = curved ? 'Curved face' : Math.abs(n[i]) > 0.99 ? `Flat face, facing ${ax}` : `Angled face, facing mostly ${ax}`;
  const along = faceAlong(info);
  // a cylinder's diameter (CAD radius, else the fit) in every face list, as inspect_part lists it, so bores tell apart
  const dia = info.radius > 0 ? `, Ø ${fmt(conv(info.radius * 2, 'len'))} ${us().len.u}` : '';
  // a cylinder names its axis point and arc (a half of a split hole is 180°); the area centroid of a curved face is not its centre
  const arc = info.axis_point && info.sweep_deg ? (info.sweep_deg >= 359.9 ? ', full circle' : `, ${fmt(info.sweep_deg)}° arc`) : '';
  const at = info.axis_point ? `axis through (${fmtPt(info.axis_point)})` : `${curved ? 'area centroid' : 'centre'} (${fmtPt(info.centroid)})`;
  return `${dir}${dia}${arc}${along ? `, ${along}` : ''}, ${at} ${us().len.u}`;
}
// the face's name in the Details list: where it is, then its size, e.g. "+Y end face, 40 × 18 mm" (a bore: "Ø 12 mm")
function faceName(info) {
  if (!info) return '';
  const n = info.normal, i = [0, 1, 2].reduce((a, b) => (Math.abs(n[b]) > Math.abs(n[a]) ? b : a), 0);
  const u = us().len.u, curved = faceCurved(info), end = faceEnd(info);
  const what = end ? `${end} face` : curved ? 'Curved face' : Math.abs(n[i]) > 0.99 ? `Flat face facing ${n[i] < 0 ? '-' : '+'}${'XYZ'[i]}` : 'Angled face';
  let size = '';
  if (info.radius > 0) size = `Ø ${fmt(conv(info.radius * 2, 'len'))} ${u}`;
  else if (!curved && info.ext) size = `${[0, 1, 2].filter((d) => d !== i).map((d) => fmt(conv(info.ext[d], 'len'))).join(' × ')} ${u}`;
  return size ? `${what}, ${size}` : what;
}
function faceSummaryText(info) {
  if (!info) return '';
  const bits = [faceWhere(info), sent(info.type)];
  bits.push(`Area ${fmt(conv(info.area_mm2, 'area'))} ${us().area.u}`);
  return bits.join(' · ');
}

function updateVMeta() {
  const el = $('vmeta'), parts = [];
  const val = (t) => { const s = document.createElement('span'); s.className = 'mv'; s.textContent = t; return s; };
  const row = (label, v) => { const s = document.createElement('span'); s.append(label + ' '); if (v) s.append(val(v)); return s; };
  // the previous revision's shape is on screen: its size is not this revision's, so say so
  if (V?.dimMM) { const prev = !$('viewstale').classList.contains('hide'); if (prev && window.__gate === 'cad_review') { /* the gate card already says to measure in SOLIDWORKS; the old size is not shown */ } else if (prev) parts.push(row('Size (previous revision)', `${V.dimMM.map(fmtLen).join(' × ')} ${us().len.u}`)); else if (/(^|\/)topo(--|$)/.test(vizKey || '')) parts.push(row('Layout size', `${V.dimMM.map(fmtLen).join(' × ')} ${us().len.u}`)); else if (V.nBodies > 1) parts.push(row('Assembly size (part + mating parts)', `${V.dimMM.map(fmtLen).join(' × ')} ${us().len.u}`)); // the box covers every body, so it is labelled
  else parts.push(val(`${V.dimMM.map(fmtLen).join(' × ')} ${us().len.u}`)); }   // the topology view is the layout, not the built part
  if (picked != null) {
    const info = faceGeo(picked);
    parts.push(row('Face', `${picked}${info ? ` (${fmt(conv(info.area_mm2, 'area'))} ${us().area.u})` : ''}`));
  }
  if (toolMode !== 'pick') {
    const hint = document.createElement('span'); hint.className = 'mh';
    hint.textContent = toolMode === 'probe' ? 'Probe mode: hover or click part' : 'Measure mode: click 2 points';
    parts.push(hint);
  }
  el.replaceChildren(...parts.flatMap((n, i) => i ? [' · ', n] : [n]));
}

function clearMeasure() {
  measPts = [];
  if (V?.measGroup) {
    while (V.measGroup.children.length) {
      const c = V.measGroup.children[0];
      c.geometry?.dispose(); c.material?.dispose();
      V.measGroup.remove(c);
    }
    V.draw();
  }
  $('vmeas').classList.add('hide');
  $('vmeas').innerHTML = '';
}

function updateMeasureReadout() {
  const el = $('vmeas');
  if (toolMode !== 'measure' && !measPts.length) { el.classList.add('hide'); return; }
  if (!measPts.length) {
    el.classList.remove('hide');
    el.innerHTML = '<span>Measure: click point 1 on the part</span>';
    return;
  }
  if (measPts.length === 1) {
    el.classList.remove('hide');
    const p = measPts[0];
    el.innerHTML = `<span>P1 (${fmtLen(p.x)}, ${fmtLen(p.y)}, ${fmtLen(p.z)}) ${us().len.u} · click point 2</span><button type="button" class="sm" data-mclear>Clear</button>`;
    return;
  }
  const [a, b] = measPts;
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, tot = Math.hypot(dx, dy, dz);
  const lu = us().len.u;
  el.classList.remove('hide');
  el.innerHTML = `<span><b>${fmt(conv(tot, 'len'))} ${lu}</b> · ΔX ${fmtLen(dx)} · ΔY ${fmtLen(dy)} · ΔZ ${fmtLen(dz)} ${lu}</span><button type="button" class="sm" data-mclear>Clear</button>`;
}
$('vmeas').addEventListener('click', (e) => { if (e.target.closest('[data-mclear]')) { clearMeasure(); if (toolMode === 'measure') updateMeasureReadout(); } });

function setToolMode(mode) {
  toolMode = toolMode === mode ? 'pick' : mode;
  $('vprobe-btn').setAttribute('aria-pressed', String(toolMode === 'probe'));
  $('vprobe-hud').setAttribute('aria-pressed', String(toolMode === 'probe'));
  $('vmeas-btn').setAttribute('aria-pressed', String(toolMode === 'measure'));
  if (toolMode !== 'probe') $('vprobe').classList.add('hide');
  if (toolMode === 'measure') { closeFaceMenu(); updateMeasureReadout(); }
  else if (!measPts.length) $('vmeas').classList.add('hide');
  if (toolMode === 'probe') closeFaceMenu();
  if (V?.renderer) V.renderer.domElement.style.cursor = toolMode === 'pick' ? 'default' : 'crosshair';
  updateVMeta();
}
$('vprobe-btn').addEventListener('click', () => setToolMode('probe'));
$('vprobe-hud').addEventListener('click', () => setToolMode('probe'));
$('vmeas-btn').addEventListener('click', () => setToolMode('measure'));

function clearPick() {
  picked = null; pickedTris = 0; selFaces.clear(); mateSel.clear(); syncNotePins(); emitSel();
  closeFaceMenu();
  if (V?.overlay) { V.scene.remove(V.overlay); V.overlay.geometry.dispose(); V.overlay = null; V.draw(); }
  $('vclear').disabled = true;
  if ($('vzsel')) $('vzsel').disabled = true;
  $('vact').classList.add('hide');
  $('face').value = '';
  updateVMeta();
}
$('vclear').addEventListener('click', clearPick);
$('vact').addEventListener('click', () => { if (picked != null) openFaceMenu(picked); });

const resetView = () => {
  if (!V?.home) return;
  V.camera.up.set(0, 1, 0);
  V.camera.position.copy(V.home.pos);
  V.controls.target.copy(V.home.target);
  if (isOrtho) syncOrthoFrustum();
  V.controls.update();
  V.draw();
};
$('vreset').addEventListener('click', resetView);
$('viso').addEventListener('click', resetView);

$('vmesh').addEventListener('click', () => {
  if (meshNodeOn && V && !V.hasFeaMesh) { vmsg(noFeaMsg); return; }   // nothing to draw: say why instead of looking pressed
  showMesh = !showMesh;
  userToggledMesh = true;
  applyMeshVis();
});
// UX-178: Display > Mesh draws the FEA mesh, which only a solve builds: with none it is off and says why, never a pressed button with nothing drawn
function syncMeshBtn() {
  const b = $('vmesh'), has = !!V?.hasFeaMesh;
  b.disabled = !has;
  b.title = has ? 'Show or hide the mesh edges on the model' : 'No mesh yet: a solve builds it (Quick look is the fastest). Then this shows it.';
  if (!has && showMesh && !meshNodeOn) { showMesh = false; applyMeshVis(); }
}
// the Mesh tree node turns the FEA mesh edges on (meshNodeOn); with no FEA mesh there is nothing to draw, so the view stays as it is
let meshNodeOn = false;
function applyMeshVis() {
  const on = showMesh && (!meshNodeOn || !!V?.hasFeaMesh);
  $('vmesh').setAttribute('aria-pressed', String(on));   // pressed only while mesh edges are drawn
  if (V) {
    if (V.wireframe) V.wireframe.visible = on;
    if (V.edges) V.edges.visible = !on && !animating;
    V.draw();
  }
}

$('vpins').addEventListener('click', () => {
  showPins = !showPins;
  $('vpins').setAttribute('aria-pressed', String(showPins));
  if (V) V.draw();
});

$('vbcs').addEventListener('click', () => {
  showBCs = !showBCs;
  $('vbcs').setAttribute('aria-pressed', String(showBCs));
  if (V?.bcGroup) { syncBCVisible(); V.draw(); }
});

// Show fasteners (the Fasteners toggle): bolts and pins drawn as steel solids; on by default, saved per browser
let showFasteners = true, fastSel = null; // fastSel: the connection node picked in the tree (its solids highlight)
try { showFasteners = localStorage.getItem('loop-fasteners') !== '0'; } catch { /* storage blocked */ }
function applyFastenerBtn() {
  const b = $('vfast');
  b.setAttribute('aria-pressed', String(showFasteners));
  b.firstElementChild.textContent = 'Fasteners: ' + (showFasteners ? 'Shown' : 'Hidden');
}
applyFastenerBtn();
$('vfast').addEventListener('click', () => {
  showFasteners = !showFasteners;
  try { localStorage.setItem('loop-fasteners', showFasteners ? '1' : '0'); } catch { /* storage blocked */ }
  applyFastenerBtn();
  if (V?.bcGroup) { syncBCVisible(); V.draw(); }
});
// the fasteners of the connection node picked in the tree take the highlight colour; the rest keep the steel grey
function paintFasteners() {
  if (!V?.fastGroup) return;
  for (const o of V.fastGroup.children) o.material.emissive.setHex(o.userData.connNode === fastSel ? 0x6d28d9 : 0x000000);
  V.draw?.();
}

let connMode = 'solid'; // 'solid' | 'ghost' | 'hide'
$('vconn').addEventListener('click', () => {
  connMode = { solid: 'ghost', ghost: 'hide', hide: 'solid' }[connMode];
  applyConnMode();
});
function applyConnMode() {
  const b = $('vconn');
  b.setAttribute('aria-pressed', String(connMode !== 'hide'));
  b.firstElementChild.textContent = 'Connections: ' + { solid: 'Solid', ghost: 'Ghost', hide: 'Hide' }[connMode];
  const g = V?.connGroup;
  if (!g) return;
  g.visible = connMode !== 'hide';
  const f = connMode === 'ghost' ? 0.3 : 1;
  g.traverse((o) => {
    const m = o.material; if (!m) return;
    if (m.userData.base == null) m.userData.base = m.transparent ? m.opacity : 1;
    m.transparent = true; m.opacity = m.userData.base * f;
  });
  V.draw();
}
// Supports and loads are tagged in rebuildBCGlyphs (userData.bcKind). They show only for the tree node picked (bcView), contour or not.
// Untagged glyphs (anchored notes, geometry and mesh overlays) keep the old rule: hidden under a result contour.
// tag the glyphs added to g since child index n0 (one drawFixtureOnFace or note load)
function markNew(g, n0, tags) { for (const o of g.children.slice(n0)) Object.assign(o.userData, tags); }
function bcShown(o) {
  const v = bcView;
  if (!v) return false;
  if (v.load) return o.userData.loadId === v.load;
  if (o.userData.bcKind === 'load' && o.userData.loadId) return v.analysis && o.userData.step === bcStep; // a setup load: the current step's
  return !!v.analysis; // supports and note-anchored loads
}
function syncBCVisible() {
  if (!V?.bcGroup) return;
  const f = $('field')?.value;
  const contour = !!V.mesh && !!f && f !== 'none';
  const meshOnly = !!bcView?.mesh; // the Mesh node shows the mesh edges alone: every glyph, connection and scope overlay hides
  V.bcGroup.visible = showBCs && !meshOnly;
  if (V.connGroup) V.connGroup.visible = !meshOnly;
  if (V.fastGroup) V.fastGroup.visible = showFasteners && !meshOnly;
  if (V.scopeGroup) V.scopeGroup.visible = !meshOnly;
  for (const o of V.bcGroup.children) o.visible = o.userData.bcKind ? bcShown(o) : !contour;
}

$('vdisp-btn').addEventListener('click', () => {
  const open = $('vdisp-bar').classList.toggle('hide');
  $('vdisp-btn').setAttribute('aria-expanded', String(!open));
  $('vdisp-btn').setAttribute('aria-pressed', String(!open));
});

$('vc-band').addEventListener('click', () => {
  banded = !banded;
  $('vc-band').setAttribute('aria-pressed', String(banded));
  recolor();
});
$('vc-pal').addEventListener('change', () => { palette = $('vc-pal').value; recolor(); });
const syncRangeDisabled = () => {
  const dis = !!sfCutoff;
  if ($('vc-min')) $('vc-min').disabled = dis;
  if ($('vc-max')) $('vc-max').disabled = dis;
  if ($('vc-auto')) $('vc-auto').disabled = dis;
};
$('vc-sfcut').addEventListener('change', () => { sfCutoff = $('vc-sfcut').checked; syncRangeDisabled(); recolor(); });
syncRangeDisabled();
const syncRangeInputs = () => {
  const lo = $('vc-min').value.trim(), hi = $('vc-max').value.trim();
  rangeMin = lo === '' || isNaN(Number(lo)) ? null : Number(lo);
  rangeMax = hi === '' || isNaN(Number(hi)) ? null : Number(hi);
  recolor();
};
$('vc-min').addEventListener('change', syncRangeInputs);
$('vc-max').addEventListener('change', syncRangeInputs);
$('vc-auto').addEventListener('click', () => {
  $('vc-min').value = ''; $('vc-max').value = '';
  rangeMin = null; rangeMax = null;
  recolor();
});

// Deformed shape & animation controls
function stopAnim() {
  animating = false;
  if (animRaf) { cancelAnimationFrame(animRaf); animRaf = 0; }
  $('vd-play').setAttribute('aria-pressed', 'false');
  $('vd-play').textContent = 'Play';
  if (V) applyDeform(1);
}
function syncDeformUI() {
  $('vdeform').setAttribute('aria-pressed', String(deformOn));
  $('vdeform-bar').classList.toggle('hide', !deformOn);
  $('vd-auto').setAttribute('aria-pressed', String(deformMode === 'auto'));
  $('vd-true').setAttribute('aria-pressed', String(deformMode === 'true'));
  $('vd-scale').disabled = deformMode === 'true';
  const eff = deformMode === 'true' ? 1 : deformScale * (V?.autoScale || 1);
  $('vd-out').textContent = deformMode === 'true' ? '1× true' : `${eff >= 10 ? Math.round(eff) : +eff.toFixed(1)}×`;
}
$('vdeform').addEventListener('click', () => {
  deformOn = !deformOn;
  if (!deformOn) stopAnim();
  syncDeformUI();
  if (V) applyDeform(1);
});
$('vd-auto').addEventListener('click', () => { deformMode = 'auto'; syncDeformUI(); if (V) applyDeform(1); });
$('vd-true').addEventListener('click', () => { deformMode = 'true'; syncDeformUI(); if (V) applyDeform(1); });
$('vd-scale').addEventListener('input', () => { deformScale = Number($('vd-scale').value) / 100; syncDeformUI(); if (V) applyDeform(1); });
$('vd-ghost').addEventListener('change', () => { showGhost = $('vd-ghost').checked; if (V?.ghost) { V.ghost.visible = deformOn && showGhost; V.draw(); } });
$('vd-play').addEventListener('click', () => {
  if (animating) { stopAnim(); return; }
  if (!deformOn) { deformOn = true; syncDeformUI(); }
  animating = true;
  animStart = performance.now();
  $('vd-play').setAttribute('aria-pressed', 'true');
  $('vd-play').textContent = 'Pause';
  const isMode = V?.data?.mode != null;
  const stepAnim = (now) => {
    if (!animating || !V) return;
    const t = (now - animStart) * 0.0026;
    const phase = isMode ? Math.sin(t) : 0.5 - 0.5 * Math.cos(t);
    applyDeform(phase, true);
    animRaf = requestAnimationFrame(stepAnim);
  };
  animRaf = requestAnimationFrame(stepAnim);
});

// Perspective / Orthographic toggle
function syncOrthoFrustum() {
  if (!V) return;
  const box = $('canvas'), w = box.clientWidth || 1, h = box.clientHeight || 1, asp = w / h;
  const dist = V.camera.position.distanceTo(V.controls.target) || (V.diag || 10);
  const halfH = dist * Math.tan((V.perspCam.fov * Math.PI) / 360);
  V.orthoCam.left = -halfH * asp; V.orthoCam.right = halfH * asp;
  V.orthoCam.top = halfH; V.orthoCam.bottom = -halfH;
  V.orthoCam.near = -V.diag * 20; V.orthoCam.far = V.diag * 40;
  V.orthoCam.zoom = 1;
  V.orthoCam.updateProjectionMatrix();
}
$('vproj').addEventListener('click', () => {
  if (!V) return;
  isOrtho = !isOrtho;
  $('vproj').setAttribute('aria-pressed', String(isOrtho));
  $('vproj').querySelector('span').textContent = isOrtho ? 'Orthographic' : 'Perspective'; // label only: keep the icon
  const prev = V.camera;
  const next = isOrtho ? V.orthoCam : V.perspCam;
  next.position.copy(prev.position);
  next.up.copy(prev.up);
  next.quaternion.copy(prev.quaternion);
  if (isOrtho) {
    V.camera = next;
    syncOrthoFrustum();
  } else {
    const zoom = prev.zoom || 1;
    if (zoom !== 1) {
      const off = next.position.clone().sub(V.controls.target).divideScalar(zoom);
      next.position.copy(V.controls.target).add(off);
    }
    V.camera = next;
    next.updateProjectionMatrix();
  }
  prev.remove(V.dl);
  V.camera.add(V.dl);
  V.controls.object = V.camera;
  V.controls.update();
  V.draw();
});

// Clickable orientation triad
$('vgizmo').addEventListener('click', (e) => {
  if (!V?.gizmoCam || !V.home) return;
  const r = $('vgizmo').getBoundingClientRect();
  const cx = e.clientX - r.left, cy = e.clientY - r.top;
  const { T } = V;
  const axes = [
    ['x', new T.Vector3(1, 0, 0), new T.Vector3(0, 0, 1)],
    ['y', new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)],
    ['z', new T.Vector3(0, 0, 1), new T.Vector3(0, 1, 0)],
  ];
  let best = null, bestD = 24;
  for (const [name, vec, up] of axes) {
    const p = vec.clone().multiplyScalar(1.3).project(V.gizmoCam);
    const px = (p.x * 0.5 + 0.5) * r.width, py = (-p.y * 0.5 + 0.5) * r.height;
    const d = Math.hypot(cx - px, cy - py);
    if (d < bestD) { bestD = d; best = [name, vec, up]; }
  }
  if (!best) { resetView(); return; }
  const [, dir, up] = best;
  const curDir = V.camera.position.clone().sub(V.controls.target).normalize();
  snapView(dir.clone().multiplyScalar(curDir.dot(dir) > 0.96 ? -1 : 1), up);
});

// Shared by gizmo, standard-view select and Ctrl+digit: camera sits at target + dir*dist; keeps target and distance.
function snapView(dir, up) {
  if (!V) return;
  const dist = V.camera.position.distanceTo(V.controls.target) || (V.diag * 1.7);
  V.camera.up.copy(up);
  V.camera.position.copy(V.controls.target).addScaledVector(dir, dist);
  if (isOrtho) syncOrthoFrustum();
  V.controls.update();
  V.draw();
}

// Zoom to fit: keep view direction, centre on box, distance so its bounding sphere fits.
// the share of the canvas width a contour legend docked on its left covers (0 when it sits elsewhere, e.g. the phone strip below)
function legendShare() {
  const lg = $('legend'), cv = V?.renderer?.domElement;
  if (!lg?.classList.contains('lgon') || !cv) return 0;
  const lr = lg.getBoundingClientRect(), cr = cv.getBoundingClientRect();
  if (!(cr.width > 0 && lr.width > 0 && lr.top < cr.bottom && lr.bottom > cr.top && lr.left < cr.left + cr.width / 2)) return 0;
  return Math.min(0.45, Math.max(0, (lr.right - cr.left + 8) / cr.width));
}
// first contour legend on a narrow canvas (it covers 20 %+ of the width): refit the untouched home view clear of it and make that the new home
function legendRefit() {
  if (!V?.home || V.legendFit || isOrtho || legendShare() < 0.2) return;
  if (V.camera.position.distanceTo(V.home.pos) > V.diag * 1e-6) return;   // the user already moved the view: leave it
  V.legendFit = true;
  fitView();
  V.home = { pos: V.camera.position.clone(), target: V.controls.target.clone() };
}
function fitView(box) {
  if (!V) return;
  box = box || V.bbox;
  if (!box || box.isEmpty()) return;
  const sph = box.getBoundingSphere(new V.T.Sphere());
  // the canvas's own size: cam.aspect is still 1 when the first legend refit runs (the part drew at ~40 % size)
  const cv = V.renderer?.domElement, cam = V.perspCam, asp = (cv?.clientHeight ? cv.clientWidth / cv.clientHeight : 0) || cam.aspect || 1;
  // a contour legend docked over the left of the canvas (narrow desktops) takes that strip out of the fit,
  // so the whole part sits in the free space to its right instead of under the legend
  const L = isOrtho ? 0 : legendShare();
  // with the legend docked on the left, the triad's corner on the right is kept clear too
  let R = 0;
  if (L > 0) { const g = $('vgizmo')?.getBoundingClientRect(), cr = cv.getBoundingClientRect(); if (g?.width && g.left > cr.left + cr.width / 2) R = Math.min(0.2, Math.max(0, (cr.right - g.left + 8) / cr.width)); }
  const tanV = Math.tan((cam.fov * Math.PI) / 360);
  const halfFov = Math.atan(tanV * Math.min(1, asp * (1 - L - R)));
  const dir = V.camera.position.clone().sub(V.controls.target);
  if (dir.lengthSq() < 1e-12) dir.set(0.9, -1.1, 0.8);
  dir.normalize();
  // fit the box's 8 corners as this camera sees them, not its bounding sphere: the sphere drew a flat part at about
  // a third of the free space (110 px wide in a 400 x 300 px area at 1024 px). Falls back to the sphere when looking along "up".
  let dist = Math.max(sph.radius, V.diag * 1e-4) / Math.sin(halfFov) * 1.05;
  const ax = new V.T.Vector3().crossVectors(V.camera.up, dir), ctr = sph.center.clone();
  if (ax.lengthSq() > 1e-9) {
    ax.normalize();
    const ay = new V.T.Vector3().crossVectors(dir, ax), tX = tanV * asp * (1 - L - R);
    // the whole part fits on its own vertices (a box's corners stick out past an angled part: the rocker drew 160 px wide
    // in a 400 x 300 px area at 1024 px), centred on its outline, not its bounding sphere; a zoom to one face keeps that face's box.
    const pts = [], pos = arguments[0] ? null : V.mesh?.geometry?.attributes?.position?.array;
    if (pos?.length) for (let i = 0, st = 3 * Math.max(1, Math.ceil(pos.length / 18000)); i < pos.length; i += st) pts.push(new V.T.Vector3(pos[i], pos[i + 1], pos[i + 2]));   // at most ~6000 vertices
    else for (let i = 0; i < 8; i++) pts.push(new V.T.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const q of pts) { const x = q.dot(ax), y = q.dot(ay); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    ctr.addScaledVector(ax, (x0 + x1) / 2 - ctr.dot(ax)).addScaledVector(ay, (y0 + y1) / 2 - ctr.dot(ay));
    let need = 0;
    for (const q of pts) { const p = q.clone().sub(ctr), pz = p.dot(dir); need = Math.max(need, Math.abs(p.dot(ax)) / tX + pz, Math.abs(p.dot(ay)) / tanV + pz); }   // toward the camera: a nearer point draws larger
    if (need > 0) dist = Math.min(dist, Math.max(need * 1.06, sph.radius * 1.05, V.diag * 1e-4));   // never inside the part
  }
  V.controls.target.copy(ctr);
  V.camera.position.copy(ctr).addScaledVector(dir, dist);
  if (L > 0) {
    V.camera.lookAt(ctr); V.camera.updateMatrixWorld();
    const right = new V.T.Vector3().setFromMatrixColumn(V.camera.matrixWorld, 0), shift = (L - R) * dist * tanV * asp;
    V.camera.position.addScaledVector(right, -shift); V.controls.target.addScaledVector(right, -shift);
  }
  V.orthoCam.zoom = 1;
  if (isOrtho) syncOrthoFrustum();
  V.controls.update();
  V.draw();
}
function faceBox(fid) {
  if (!V?.data || fid == null) return null;
  const { triangles: tris, face_ids: fids } = V.data;
  const pos = V.mesh?.geometry?.attributes?.position?.array || V.data.vertices;
  const box = new V.T.Box3(), p = new V.T.Vector3();
  for (let t = 0; t < fids.length; t++) {
    if (fids[t] !== fid) continue;
    for (let k = 0; k < 3; k++) box.expandByPoint(p.fromArray(pos, tris[t * 3 + k] * 3));
  }
  return box.isEmpty() ? null : box;
}
function stdView(name) {
  if (!V) return;
  const v = (x, y, z) => new V.T.Vector3(x, y, z), Y = v(0, 1, 0);
  if (name === 'front') snapView(v(0, 0, 1), Y);
  else if (name === 'back') snapView(v(0, 0, -1), Y);
  else if (name === 'left') snapView(v(-1, 0, 0), Y);
  else if (name === 'right') snapView(v(1, 0, 0), Y);
  else if (name === 'top') snapView(v(0, 1, 0), v(0, 0, -1));
  else if (name === 'bottom') snapView(v(0, -1, 0), v(0, 0, 1));
  else if (name === 'iso' && V.home) snapView(V.home.pos.clone().sub(V.home.target).normalize(), Y);
  else if (name === 'normal' && picked != null) {
    const n = faceGeo(picked)?.normal;
    if (!n) return;
    const d = v(n[0], n[1], n[2]).normalize();
    snapView(d, Math.abs(d.y) > 0.99 ? v(0, 0, -Math.sign(d.y)) : Y);
  }
}
$('vfit')?.addEventListener('click', () => fitView());
$('vzsel')?.addEventListener('click', () => { const b = faceBox(picked); if (b) fitView(b); });
$('vstd')?.addEventListener('change', (e) => { stdView(e.target.value); e.target.value = ''; });
document.addEventListener('keydown', (e) => {
  if (!V || e.target.closest?.('input,textarea,select,[contenteditable="true"]') || document.querySelector('dialog[open]')) return;
  if (e.altKey) { const am = /^Digit([1-8])$/.exec(e.code); if (am && !e.ctrlKey && !e.metaKey) { e.preventDefault(); stdView(['front', 'back', 'left', 'right', 'top', 'bottom', 'iso', 'normal'][am[1] - 1]); } return; }
  if (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f') { e.preventDefault(); fitView(); return; }
  });

function syncNotePins() {
  V?.bcGroup?.children.forEach((o) => { if (o.userData.noteFace != null) o.visible = picked === o.userData.noteFace; });
  V?.draw?.();
}
function setPicked(fid) {
  $('vclear').disabled = false;
  if ($('vzsel')) $('vzsel').disabled = false;
  $('vact').classList.remove('hide');
  picked = fid; syncNotePins();
  $('face').value = fid;
  updateVMeta();
}

// ---------- face action menu (4 categories -> subtype -> details) ----------
const FM_ICONS = {
  load: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2v11M5 9.5 9 13.5l4-4M3 16h12"/></svg>',
  fixture: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11.5h12M4.5 11.5 2.5 15M8 11.5 6 15M11.5 11.5 9.5 15M15 11.5 13 15M9 3.5l4.5 8h-9Z"/></svg>',
  geometry: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 2 15.5 5.5v7L9 16 2.5 12.5v-7Z"/><path d="M9 9v7M9 9 15.5 5.5M9 9 2.5 5.5"/></svg>',
  connection: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="5" height="12" rx="1"/><rect x="11" y="3" width="5" height="12" rx="1"/><path d="M7 7h4M7 11h4"/></svg>',
  mesh: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 2.5h13v13h-13zM2.5 9h13M9 2.5v13M2.5 2.5 9 9M9 9l6.5 6.5M9 2.5l6.5 6.5"/></svg>',
};

const MATE_FID = -1000; // face-menu id of a mating-body triangle t is MATE_FID - t (real face ids are >= 0)
const FM_CATS = [
  { id: 'load', label: 'Place load', sub: 'Force, pressure, bearing, torque' },
  { id: 'fixture', label: 'Add fixture', sub: 'Fixed, pinned, roller, DOFs' },
  { id: 'connection', label: 'Connection', sub: 'Bonded, contact, bolt, pin' },
  { id: 'geometry', label: 'Geometry', sub: 'Preserve, adjust, keep-out' },
  { id: 'mesh', label: 'Mesh control', sub: 'Local element size' },
];

const fmSubs = (cat) => {
  const u = us();
  return {
    load: [
      { id: 'force', label: 'Force', sub: `Vector Fx, Fy, Fz (${u.force.u})` },
      { id: 'pressure', label: 'Pressure', sub: `Normal stress (${u.stress.u})` },
      { id: 'bearing', label: 'Bearing load', sub: `Compressive bore / seat (${u.force.u})` },
      { id: 'remote', label: 'Remote / moment', sub: `Force & torque (${u.force.u}, ${u.moment.u})` },
    ],
    fixture: [
      { id: 'fixed', label: 'Fixed support', sub: 'Zero displacement (X, Y, Z)' },
      { id: 'pinned', label: 'Pinned / bore', sub: 'Cylindrical radial constraint' },
      { id: 'roller', label: 'Sliding / roller', sub: 'Restrain normal axis only' },
      { id: 'dofs', label: 'Custom DOFs', sub: 'Choose specific axes & rotations' },
    ],
    connection: [
      { id: 'bonded', label: 'Bonded', sub: 'Glued / tied to another face' },
      { id: 'contact', label: 'Contact', sub: 'Touching, can separate or slide' },
      { id: 'bolt', label: 'Bolt through hole', sub: 'Click a hole: size, grip and both ends found from it' },
      { id: 'pin', label: 'Pin through hole', sub: 'Click a hole: pin spans its outer faces' },
    ],
    geometry: [
      { id: 'preserved', label: 'Preserved geometry', sub: 'Keep solid & unchanged' },
      { id: 'adjust', label: 'Adjust geometry', sub: 'Thicker, thinner, resize, move' },
      { id: 'keepout', label: 'Keep-out zone', sub: 'Clearance / no material' },
      { id: 'exclude', label: 'Exclude stress', sub: 'Support or singularity zone' },
      { id: 'interface', label: 'Mating interface', sub: 'Bonded or contact surface' },
    ],
  }[cat] || [];
};

let fmState = { open: false, face: null, cat: null, sub: null, saved: '' };

function closeFaceMenu() {
  fmState = { open: false, face: null, cat: null, sub: null, saved: '' };
  const el = $('facebox');
  if (el) { el.classList.add('hide'); el.innerHTML = ''; }
}

function openFaceMenu(fid) {
  fmState = { open: true, face: fid, cat: null, sub: null, saved: '' };
  renderFaceMenu();
}

function fmDetailHTML(cat, sub) {
  const u = us(), isSI = unitSys === 'si';
  const vec3 = (prefix, label, unit, ph) => `
    <fieldset class="fm-vec"><legend>${esc(label)} <span class="unit">${esc(unit)}</span></legend>
      <div class="fm-grid3">
        <div><label for="fm-${prefix}x">X</label><input id="fm-${prefix}x" name="${prefix}x" type="number" step="any" inputmode="decimal" placeholder="${ph[0]}"></div>
        <div><label for="fm-${prefix}y">Y</label><input id="fm-${prefix}y" name="${prefix}y" type="number" step="any" inputmode="decimal" placeholder="${ph[1]}"></div>
        <div><label for="fm-${prefix}z">Z</label><input id="fm-${prefix}z" name="${prefix}z" type="number" step="any" inputmode="decimal" placeholder="${ph[2]}"></div>
      </div>
    </fieldset>`;
  const optCase = '<div class="fm-row"><label for="fm-case">Load case <span class="muted">(optional)</span></label><input id="fm-case" name="case" placeholder="e.g. operating, peak"></div>';
  const optNote = '<div class="fm-row"><label for="fm-note">Extra detail <span class="muted">(optional)</span></label><input id="fm-note" name="note" placeholder="Extra detail for ' + AI_NAME + '"></div>';

  if (cat === 'mesh') {
    const ms = lastSetup?.mesh?.size_mm;
    return `<div class="fm-row"><label for="fm-msz">Element size on this face (${esc(u.len.u)}) <span class="req" aria-hidden="true">*</span></label><input id="fm-msz" name="msz" type="number" step="any" min="0" inputmode="decimal" required aria-required="true" placeholder="e.g. ${isSI ? '0.5' : '0.02'}">`
      + `<p class="hint">${ms ? `Global size is ${fmtLen(ms)} ${esc(u.len.u)}. ` : ''}The fine level uses this size divided by the refine ratio. Use it on fillets, bores and other stress raisers.</p></div>` + optNote;
  }
  if (cat === 'connection') {
    const ids = (V?.data ? [...new Set(V.data.face_ids)] : lastFaces.map((f) => f.id)).filter((f) => f >= 0 && f !== fmState.face).sort((a, b) => a - b);
    const lbl = { bonded: 'Bonded to', contact: 'In contact with', bolt: 'Thread / nut seat', pin: 'Linked to' }[sub];
    const partner = `<div class="fm-row"><label for="fm-partner">${lbl} <span class="req" aria-hidden="true">*</span></label><div class="fm-pick"><select id="fm-partner" name="partner"><option value="">Choose…</option>${ids.map((f) => `<option value="${f}">Face ${f}</option>`).join('')}<option value="body">A Mating Part (describe)</option></select><button type="button" class="sm toggle" data-fm-pickpartner aria-pressed="false">Pick on model</button></div></div>`
      + `<div class="fm-row hide" id="fm-body-wrap"><label for="fm-body">Mating Part and its face</label><input id="fm-body" name="body" placeholder="e.g. ROTOR hub bore (inputs/rotor.step)"></div>`;
    if (sub === 'bonded') return partner + `<div class="fm-row"><label for="fm-tol">Gap tolerance (${esc(u.len.u)}) <span class="muted">(optional)</span></label><input id="fm-tol" name="tol" type="number" step="any" min="0" inputmode="decimal" placeholder="${isSI ? '0.05' : '0.002'}"></div>` + optNote;
    if (sub === 'contact') return partner + `<div class="fm-row"><label for="fm-cmu">Friction coefficient μ</label><input id="fm-cmu" name="cmu" type="number" step="any" min="0" inputmode="decimal" value="0.15"><p class="hint">0 = frictionless. Contact is nonlinear and slower to solve.</p></div>` + optNote;
    if (sub === 'bolt') {
      return `<p class="fm-desc">Face ${fmState.face} is the bolt head or washer seat.</p>` + partner
        + `<div class="grid2"><div class="fm-row"><label for="fm-d">Nominal diameter (${esc(u.len.u)}) <span class="req" aria-hidden="true">*</span></label><input id="fm-d" name="d" type="number" step="any" min="0" inputmode="decimal" placeholder="${isSI ? '8' : '0.3125'}"></div>`
        + `<div class="fm-row"><label for="fm-pre">Preload (${esc(u.force.u)}) <span class="req" aria-hidden="true">*</span></label><input id="fm-pre" name="pre" type="number" step="any" min="0" inputmode="decimal" placeholder="${isSI ? '25000' : '5600'}"></div></div>`
        + '<p class="hint">Axial only: shear goes through contact friction unless a pin is added.</p>' + optNote;
    }
    if (sub === 'pin') {
      return partner + `<fieldset class="fm-vec"><legend>Linked DOFs <span class="req" aria-hidden="true">*</span></legend><div class="fm-dofs">`
        + [['1', 'X'], ['2', 'Y'], ['3', 'Z']].map(([v, l]) => `<label class="dof-chip"><input type="checkbox" name="dof" value="${v}" checked><span>${l}</span></label>`).join('')
        + `</div></fieldset><div class="fm-row"><label for="fm-k">Stiffness (N/mm) <span class="muted">(optional, rigid if blank)</span></label><input id="fm-k" name="k" type="number" step="any" min="0" inputmode="decimal"></div>` + optNote;
    }
  }
  if (cat === 'load') {
    if (sub === 'pressure') {
      const ph = unitSys === 'si' ? '2.5' : unitSys === 'ips' ? '360' : '0.36';
      return `<div class="fm-row"><label for="fm-p">Pressure (${esc(u.stress.u)}) <span class="req" aria-hidden="true">*</span></label><input id="fm-p" name="p" type="number" step="any" inputmode="decimal" required aria-required="true" placeholder="e.g. ${ph}"><p class="hint">Positive pushes into the face; negative pulls.</p></div>`
        + optCase + optNote;
    }
    if (sub === 'force') {
      return vec3('f', 'Force vector', u.force.u, ['0', '0', isSI ? '-500' : '-110'])
        + `<div class="fm-row"><label for="fm-dist">Distribution</label><select id="fm-dist" name="dist"><option value="distributed">Distributed (uniform traction)</option><option value="rigid">Rigid body (stiffens face)</option></select></div>`
        + optCase + optNote;
    }
    if (sub === 'bearing') {
      return vec3('f', 'Bearing force vector', u.force.u, ['0', isSI ? '-1000' : '-225', '0'])
        + '<p class="hint">Compressive load distributed over the loaded half of a bore or cylindrical seat.</p>'
        + optCase + optNote;
    }
    if (sub === 'remote') {
      return vec3('f', 'Force', u.force.u, ['0', '0', '0'])
        + vec3('m', 'Moment', u.moment.u, ['0', '0', isSI ? '10000' : '90'])
        + `<div class="fm-row"><label for="fm-at">Reference point x, y, z (${esc(u.len.u)}) <span class="muted">(optional)</span></label><input id="fm-at" name="at" placeholder="Face centroid if blank"></div>`
        + `<div class="fm-row"><label for="fm-coup">Coupling</label><select id="fm-coup" name="coup"><option value="distributing">Distributing (deformable)</option><option value="kinematic">Kinematic (rigid)</option></select></div>`
        + optCase + optNote;
    }
  }
  if (cat === 'fixture') {
    if (sub === 'fixed') {
      return `<p class="fm-desc">Holds all translations <b>X, Y, Z</b> (DOFs 1–3) at zero on Face ${fmState.face}.</p>` + optNote;
    }
    if (sub === 'pinned') {
      return `<div class="fm-row"><label for="fm-axis">Bore / pin axis</label><select id="fm-axis" name="axis"><option value="auto">Auto from cylindrical face</option><option value="x">X axis</option><option value="y">Y axis</option><option value="z">Z axis</option></select></div>`
        + `<div class="check"><input type="checkbox" id="fm-axial" name="axial"><label for="fm-axial">Also restrain axial motion</label></div>`
        + optNote;
    }
    if (sub === 'roller') {
      return `<div class="fm-row"><label for="fm-axis">Restrained direction</label><select id="fm-axis" name="axis"><option value="normal">Normal to face (slide in-plane)</option><option value="x">X only</option><option value="y">Y only</option><option value="z">Z only</option></select></div>` + optNote;
    }
    if (sub === 'dofs') {
      return `<fieldset class="fm-vec"><legend>Restrained DOFs <span class="req" aria-hidden="true">*</span></legend><div class="fm-dofs">`
        + [['1', 'X'], ['2', 'Y'], ['3', 'Z'], ['4', 'Rx'], ['5', 'Ry'], ['6', 'Rz']].map(([v, l], i) => `<label class="dof-chip"><input type="checkbox" name="dof" value="${v}"${i < 3 ? ' checked' : ''}><span>${l}</span></label>`).join('')
        + `</div></fieldset>` + optNote;
    }
  }
  if (cat === 'geometry') {
    if (sub === 'preserved') {
      return `<div class="fm-row"><label for="fm-pad">Minimum wall / pad thickness (${esc(u.len.u)}) <span class="muted">(optional)</span></label><input id="fm-pad" name="pad" type="number" step="any" min="0" inputmode="decimal" placeholder="e.g. ${isSI ? '4' : '0.16'}"></div>`
        + `<div class="check"><input type="checkbox" id="fm-keep" name="keep" checked><label for="fm-keep">Keep solid during optimization</label></div>`
        + `<div class="check"><input type="checkbox" id="fm-ring" name="ring"><label for="fm-ring">Preserve full ring / all matching features around axis</label></div>`
        + optNote;
    }
    if (sub === 'adjust') {
      return `<div class="fm-row"><label for="fm-act">Change</label><select id="fm-act" name="act">${['Free to change (optimizer may reshape)', 'Make thicker', 'Make thinner', 'Enlarge (hole, boss, slot)', 'Shrink', 'Move / offset', 'Add fillet or chamfer', 'Remove this feature'].map((a) => `<option>${a}</option>`).join('')}</select></div>`
        + `<div class="fm-row"><label for="fm-amt">By how much (${esc(u.len.u)}) <span class="muted">(optional)</span></label><input id="fm-amt" name="amt" type="number" step="any" inputmode="decimal" placeholder="e.g. ${isSI ? '2' : '0.08'}"></div>`
        + `<div class="fm-row"><label for="fm-lim">Limit <span class="muted">(optional)</span></label><input id="fm-lim" name="lim" placeholder="e.g. keep outer diameter ≤ 60 mm"></div>` + optNote;
    }
    if (sub === 'keepout') {
      return `<div class="fm-row"><label for="fm-clr">Required clearance (${esc(u.len.u)}) <span class="muted">(optional)</span></label><input id="fm-clr" name="clr" type="number" step="any" min="0" inputmode="decimal" placeholder="e.g. ${isSI ? '5' : '0.20'}"></div>` + optNote;
    }
    if (sub === 'exclude') {
      return `<div class="fm-row"><label for="fm-why">Exclusion reason</label><select id="fm-why" name="why"><option value="Support zone">Support zone</option><option value="Bolt seat / washer">Bolt seat / washer</option><option value="Accepted singularity">Accepted singularity</option><option value="Mating contact edge">Mating contact edge</option></select></div>` + optNote;
    }
    if (sub === 'interface') {
      return `<div class="fm-row"><label for="fm-itype">Interface type</label><select id="fm-itype" name="itype"><option value="Bonded">Bonded (tied)</option><option value="Frictionless contact">Frictionless contact</option><option value="Frictional contact">Frictional contact</option></select></div>`
        + `<div class="fm-row hide" id="fm-mu-wrap"><label for="fm-mu">Friction coefficient μ</label><input id="fm-mu" name="mu" type="number" step="any" min="0" inputmode="decimal" value="0.15"></div>`
        + optNote;
    }
  }
  return '';
}

function fmBuildPayload(form) {
  const u = us(), isSI = unitSys === 'si';
  const fd = new FormData(form);
  const g = (k) => (fd.get(k) || '').toString().trim();
  const num = (k) => { const v = g(k); return v === '' ? 0 : Number(v); };
  const siVec = (v, kind) => `[${v.map((x) => fmtSI(toSI(x, kind))).join(', ')}] ${UNITS.si[kind].u}`;
  const tail = () => {
    const parts = [];
    if (g('case')) parts.push(`case: ${g('case')}`);
    if (g('note')) parts.push(g('note'));
    return parts.length ? ' · ' + parts.join(' · ') : '';
  };
  const { cat, sub } = fmState;
  const lenTxt = (k) => { const pv = Number(g(k)); return `${g(k)} ${u.len.u}${isSI || isNaN(pv) ? '' : ` (${fmtSI(toSI(pv, 'len'))} mm)`}`; };
  if (cat === 'mesh') {
    if (!(Number(g('msz')) > 0)) return { err: `Enter an element size > 0 in ${u.len.u}.`, focus: '#fm-msz' };
    return { text: `[Mesh: Local size] ${lenTxt('msz')} on this face${tail()}` };
  }
  if (cat === 'connection') {
    const pv = g('partner');
    if (!pv) return { err: 'Choose the other face (or pick it on the model).', focus: '#fm-partner' };
    if (pv === 'body' && !g('body')) return { err: 'Describe the Mating Part and its face.', focus: '#fm-body' };
    const other = pv === 'body' ? `Mating Part: ${g('body')}` : `Face ${pv}`;
    if (sub === 'bonded') return { text: `[Connection: Bonded] to ${other}${g('tol') ? `, gap tolerance ${lenTxt('tol')}` : ''}${tail()}` };
    if (sub === 'contact') {
      const mu = Number(g('cmu') || 0);
      if (isNaN(mu) || mu < 0) return { err: 'Friction must be 0 or more.', focus: '#fm-cmu' };
      return { text: `[Connection: Contact] with ${other}, ${mu > 0 ? `frictional μ = ${mu}` : 'frictionless'}${tail()}` };
    }
    if (sub === 'bolt') {
      if (!(Number(g('d')) > 0)) return { err: `Enter the bolt diameter in ${u.len.u}.`, focus: '#fm-d' };
      if (!(Number(g('pre')) > 0)) return { err: `Enter the preload in ${u.force.u}.`, focus: '#fm-pre' };
      const pre = Number(g('pre'));
      return { text: `[Connection: Bolt] head seat on this face, thread / nut seat on ${other}, d ${lenTxt('d')}, preload ${pre} ${u.force.u}${isSI ? '' : ` (${fmtSI(toSI(pre, 'force'))} N)`}${tail()}` };
    }
    if (sub === 'pin') {
      const dofs = fd.getAll('dof');
      if (!dofs.length) return { err: 'Select at least one DOF to link.' };
      const names = { 1: 'X', 2: 'Y', 3: 'Z' };
      return { text: `[Connection: Pin] to ${other}, link ${dofs.map((d) => names[d]).join(', ')} (DOFs [${dofs.join(', ')}]), ${g('k') ? `k = ${g('k')} N/mm` : 'rigid'}${tail()}` };
    }
  }
  if (cat === 'load') {
    if (sub === 'pressure') {
      const p = g('p');
      if (p === '' || isNaN(Number(p)) || Number(p) === 0) return { err: `Enter a nonzero pressure in ${u.stress.u}.`, focus: '#fm-p' };
      const pv = Number(p);
      const siPart = isSI ? '' : `${fmtSI(toSI(pv, 'stress'))} MPa, `;
      return { text: `[Load: Pressure] ${pv} ${u.stress.u} (${siPart}${pv > 0 ? 'into face' : 'outward / suction'})${tail()}` };
    }
    if (sub === 'force') {
      const v = [num('fx'), num('fy'), num('fz')];
      if (!v.some((x) => x !== 0)) return { err: `Enter at least one nonzero force component (${u.force.u}).`, focus: '#fm-fx' };
      const siPart = isSI ? '' : `${siVec(v, 'force')}, `;
      return { text: `[Load: Force] [${v.join(', ')}] ${u.force.u} (${siPart}${g('dist')})${tail()}` };
    }
    if (sub === 'bearing') {
      const v = [num('fx'), num('fy'), num('fz')];
      if (!v.some((x) => x !== 0)) return { err: `Enter at least one nonzero bearing force component (${u.force.u}).`, focus: '#fm-fx' };
      const siPart = isSI ? '' : ` (${siVec(v, 'force')})`;
      return { text: `[Load: Bearing] [${v.join(', ')}] ${u.force.u}${siPart}${tail()}` };
    }
    if (sub === 'remote') {
      const fv = [num('fx'), num('fy'), num('fz')], mv = [num('mx'), num('my'), num('mz')];
      if (!fv.some((x) => x !== 0) && !mv.some((x) => x !== 0)) return { err: 'Enter a nonzero force or moment.', focus: '#fm-fx' };
      const bits = [];
      if (fv.some((x) => x !== 0)) bits.push(`F=[${fv.join(', ')}] ${u.force.u}${isSI ? '' : ` (${siVec(fv, 'force')})`}`);
      if (mv.some((x) => x !== 0)) bits.push(`M=[${mv.join(', ')}] ${u.moment.u}${isSI ? '' : ` (${siVec(mv, 'moment')})`}`);
      if (g('at')) bits.push(`at [${g('at')}] ${u.len.u}`);
      bits.push(g('coup'));
      return { text: `[Load: Remote] ${bits.join(', ')}${tail()}` };
    }
  }
  if (cat === 'fixture') {
    if (sub === 'fixed') return { text: `[Fixture: Fixed] Hold X, Y, Z (DOFs 1–3)${tail()}` };
    if (sub === 'pinned') {
      const ax = g('axis') === 'auto' ? 'cylindrical bore axis' : `${g('axis').toUpperCase()} axis`;
      const axial = form.querySelector('#fm-axial')?.checked ? ', radial + axial' : ', radial only';
      return { text: `[Fixture: Pinned] ${ax}${axial}${tail()}` };
    }
    if (sub === 'roller') {
      const ax = g('axis') === 'normal' ? 'normal to face (sliding in-plane)' : `${g('axis').toUpperCase()} restrained`;
      return { text: `[Fixture: Roller] ${ax}${tail()}` };
    }
    if (sub === 'dofs') {
      const dofs = fd.getAll('dof');
      if (!dofs.length) return { err: 'Select at least one DOF to restrain.' };
      const names = { 1: 'X', 2: 'Y', 3: 'Z', 4: 'Rx', 5: 'Ry', 6: 'Rz' };
      return { text: `[Fixture: Custom DOFs] Restrain ${dofs.map((d) => names[d]).join(', ')} (DOFs [${dofs.join(', ')}])${tail()}` };
    }
  }
  if (cat === 'geometry') {
    if (sub === 'preserved') {
      const bits = [form.querySelector('#fm-keep')?.checked ? 'keep solid in optimization' : 'preserve face geometry'];
      if (form.querySelector('#fm-ring')?.checked) bits.push('preserve full ring / all matching features around axis');
      if (g('pad')) {
        const pv = Number(g('pad'));
        bits.push(`min thickness ${g('pad')} ${u.len.u}${isSI || isNaN(pv) ? '' : ` (${fmtSI(toSI(pv, 'len'))} mm)`}`);
      }
      return { text: `[Geometry: Preserved] ${bits.join(', ')}${tail()}` };
    }
    if (sub === 'adjust') {
      const bits = [g('act')];
      if (g('amt')) bits.push(`by ${lenTxt('amt')}`);
      if (g('lim')) bits.push(`limit: ${g('lim')}`);
      return { text: `[Geometry: Adjust] ${bits.join(', ')}${tail()}` };
    }
    if (sub === 'keepout') {
      const pv = Number(g('clr'));
      const clr = g('clr') ? `clearance ${g('clr')} ${u.len.u}${isSI || isNaN(pv) ? '' : ` (${fmtSI(toSI(pv, 'len'))} mm)`}` : 'keep clear of material';
      return { text: `[Geometry: Keep-out] ${clr}${tail()}` };
    }
    if (sub === 'exclude') return { text: `[Geometry: Exclude stress] ${g('why')}${tail()}` };
    if (sub === 'interface') {
      const it = g('itype');
      const mu = it === 'Frictional contact' && g('mu') ? ` (μ = ${g('mu')})` : '';
      return { text: `[Geometry: Interface] ${it}${mu}${tail()}` };
    }
  }
  return { err: 'Select an option.' };
}

function renderFaceMenu() {
  const el = $('facebox');
  if (!fmState.open || fmState.face == null) { el.classList.add('hide'); return; }
  el.classList.remove('hide');
  const subs = fmState.cat ? fmSubs(fmState.cat) : [];
  const catObj = FM_CATS.find((c) => c.id === fmState.cat);
  const subObj = subs.find((s) => s.id === fmState.sub);
  const crumb = [`Face ${fmState.face}`, catObj?.label, subObj?.label].filter(Boolean);
  const canBack = !!fmState.cat && !fmState.saved;
  const finfo = faceSummaryText(faceGeo(fmState.face)) && `${faceNameOf(fmState.face)}: ${faceSummaryText(faceGeo(fmState.face))}`;
  let body = '';

  if (fmState.saved) {
    body = `<p class="ok fm-saved">${esc(fmState.saved)}</p>`
      + `<div class="fm-actions"><button type="button" class="sm primary" data-fm-again>Add another</button><button type="button" class="sm" data-fm-close>Done</button></div>`;
  } else if (!fmState.cat) {
    const here = faceTags.get(fmState.face) || [];
    body = (finfo ? `<p class="fm-geo">${esc(finfo)}</p>` : '')
      + (here.length ? `<div class="fm-here"><span class="vd-lbl">On this face</span><ul>${here.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>` : '')
      + `<div class="fm-grid2">${FM_CATS.map((c) => `<button type="button" class="fm-tile" data-fm-cat="${c.id}"><span class="fm-ic">${FM_ICONS[c.id]}</span><span class="fm-lbl">${esc(c.label)}</span><span class="fm-sub">${esc(c.sub)}</span></button>`).join('')}</div>`
      + '<p class="hint fm-foot">Saved as an anchored Note for ' + AI_NAME + '\'s next step.</p>';
  } else if (subs.length && !fmState.sub) {
    body = `<div class="fm-list">${subs.map((s) => `<button type="button" class="fm-opt" data-fm-sub="${s.id}"><span class="fm-lbl">${esc(s.label)}</span><span class="fm-sub">${esc(s.sub)}</span></button>`).join('')}</div>`;
  } else {
    const submitLabel = fmState.cat === 'mesh' ? `Set local mesh on Face ${fmState.face}` : `Apply ${subObj?.label.toLowerCase() || ''} to Face ${fmState.face}`;
    body = `<form id="fm-form" novalidate>${fmDetailHTML(fmState.cat, fmState.sub)}<p class="err" id="fm-err" role="alert"></p><div class="fm-actions"><button type="submit" class="sm primary" id="fm-go">${esc(submitLabel)}</button><button type="button" class="sm" data-fm-back>Back</button></div></form>`;
  }

  el.innerHTML = `<div class="fm-head">${canBack ? '<button type="button" class="fm-iconbtn" data-fm-back aria-label="Back">&larr;</button>' : ''}<span class="fm-title">${crumb.map(esc).join(' <span class="muted" aria-hidden="true">›</span> ')}</span><button type="button" class="fm-iconbtn" data-fm-close aria-label="Close face actions">&times;</button></div><div class="fm-body">${body}</div>`;

  const partnerSel = el.querySelector('#fm-partner');
  if (partnerSel) {
    const syncBody = () => el.querySelector('#fm-body-wrap')?.classList.toggle('hide', partnerSel.value !== 'body');
    partnerSel.addEventListener('change', syncBody); syncBody();
  }
  const itype = el.querySelector('#fm-itype');
  if (itype) {
    const syncMu = () => el.querySelector('#fm-mu-wrap')?.classList.toggle('hide', itype.value !== 'Frictional contact');
    itype.addEventListener('change', syncMu); syncMu();
  }
  const form = el.querySelector('#fm-form');
  if (form) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errEl = el.querySelector('#fm-err'); errEl.textContent = '';
      form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
      const res = fmBuildPayload(form);
      if (res.err) {
        errEl.textContent = res.err;
        if (res.focus) { const f = form.querySelector(res.focus); f?.setAttribute('aria-invalid', 'true'); f?.focus(); }
        return;
      }
      const go = el.querySelector('#fm-go'), lab = go.textContent;
      go.disabled = true; go.textContent = 'Saving…';
      try {
        await postNote(res.text, { face: fmState.face }, false);
        fmState = { open: true, face: fmState.face, cat: null, sub: null, saved: `Saved to Face ${fmState.face}: ${res.text.replace(/^\[([^\]]+)\]\s*/, '$1 — ')}` };
        renderFaceMenu();
        tick(true);
      } catch (e) {
        errEl.textContent = e.message;
        go.disabled = false; go.textContent = lab;
      }
    });
    form.querySelector('input, textarea, select')?.focus();
  } else {
    el.querySelector('.fm-body button')?.focus();
  }
}

// face-menu subtype -> Outline item kind (when fea.js is loaded)
// Add bolt / pin through the hole whose wall was clicked: size, grip and both outer faces come from the mesh (holeFromMesh)
function addFromHole(kind, fid) {
  const h = fid <= MATE_FID ? holeFromTriangle(V.data, MATE_FID - fid) : holeFromMesh(V.data, fid);
  if (!h.ok) { toast(h.error, { ms: 8000 }); return; }
  if (kind === 'bolt' && !h.size) { toast(`No bolt fits this ${h.d_mm} mm hole: the smallest, M3, needs 3 mm or more.`, { ms: 8000 }); return; }
  if (!window.fea) { toast('Open the part in the FEA panel to add a connection.', { ms: 8000 }); return; }
  closeFaceMenu();
  window.fea.addFastener({ kind, size: h.size, d_mm: h.d_mm, axis: h.axis, center: h.center, ends: h.ends });
  toast(`${kind === 'bolt' ? h.size : 'Pin'} added through the ${h.d_mm} mm hole (grip ${h.grip_mm} mm). Check it in the preview, then Save.`, { ms: 8000 });
}
const FEA_KIND = {
  load: { force: 'force', pressure: 'pressure', bearing: 'bearing', remote: 'remote_force' },
  fixture: { fixed: 'fixed', pinned: 'cylindrical', roller: 'displacement', dofs: 'displacement' },
  connection: { bonded: 'bonded', contact: 'contact', bolt: 'bolt', pin: 'pin' },
};
$('facebox').addEventListener('click', (e) => {
  if (e.target.closest('[data-fm-close]')) { closeFaceMenu(); return; }
  const pp = e.target.closest('[data-fm-pickpartner]');
  if (pp) { fmState.pickPartner = !fmState.pickPartner; pp.setAttribute('aria-pressed', String(fmState.pickPartner)); pp.textContent = fmState.pickPartner ? 'Click a face…' : 'Pick on model'; return; }
  if (e.target.closest('[data-fm-again]')) { fmState = { open: true, face: fmState.face, cat: null, sub: null, saved: '' }; renderFaceMenu(); return; }
  if (e.target.closest('[data-fm-back]')) {
    if (fmState.saved) fmState.saved = '';
    else if (fmState.sub) fmState.sub = null;
    else fmState.cat = null;
    renderFaceMenu(); return;
  }
  const catBtn = e.target.closest('[data-fm-cat]');
  if (catBtn) {
    if (window.fea && catBtn.dataset.fmCat === 'mesh') { const ids = selFaces.size ? [...selFaces] : [fmState.face]; closeFaceMenu(); window.fea.insertFromFaces('face_sizing', ids); return; }
    fmState.cat = catBtn.dataset.fmCat; fmState.sub = null; renderFaceMenu(); return;
  }
  const subBtn = e.target.closest('[data-fm-sub]');
  if (subBtn) {
    if (fmState.cat === 'connection' && (subBtn.dataset.fmSub === 'bolt' || subBtn.dataset.fmSub === 'pin')) { addFromHole(subBtn.dataset.fmSub, fmState.face); return; }
    const kind = window.fea && FEA_KIND[fmState.cat]?.[subBtn.dataset.fmSub];
    if (kind) { const ids = selFaces.size ? [...selFaces] : [fmState.face]; closeFaceMenu(); window.fea.insertFromFaces(kind, ids); return; }
    fmState.sub = subBtn.dataset.fmSub; renderFaceMenu();
  }
});
['pointerdown', 'pointerup', 'wheel'].forEach((ev) => $('facebox').addEventListener(ev, (e) => e.stopPropagation()));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (fmState.open) closeFaceMenu(); else if (toolMode !== 'pick') setToolMode(toolMode); else if ((picked != null || selFaces.size) && !e.target.closest?.('input:not([type=checkbox]), textarea, select, dialog')) clearPick(); else if (setupOpen && !$('askdlg').open) { const go = () => clickId('t-l-model'); if (openSetup(false, go)) go(); } else if ($('viewer').classList.contains('expanded')) setExpanded(false); } });

async function loadThree() {
  if (!threeP) threeP = Promise.all([import('three'), import('three/addons/controls/OrbitControls.js')]);
  return threeP;
}

// view selector & step/mode selector
const PREV_REV = 'Previous revision, not under review';
const VLABEL = { fine: 'Fine mesh', topo: 'Topology', coarse: 'Coarse mesh', mesh: 'Built mesh (no solve)', cad: 'CAD geometry' };
const VIEW_PRIO = { fine: 4, topo: 3, coarse: 2, mesh: 1.5, cad: 1 };
let meshAtSeen;   // the time of the built mesh the view list last saw (undefined before the first look)
let userChoseView = false, showPrevShape = true; // the viewport always shows a shape: at CAD review the previous revision, marked stale
document.addEventListener('click', (e) => { if (e.target.closest('[data-showprev]')) { e.target.closest('[data-showprev]').remove(); $('showprev').click(); } });
// fallback the other way: the engineer can hide the ghosted previous shape and get the placeholder
document.addEventListener('click', (e) => { if (!e.target.closest('[data-hideprev]')) return; showPrevShape = false; renderViews(...lastRV); $('showprev').focus(); });
document.addEventListener('click', (e) => { if (e.target.closest('#fea-reviewcad')) document.querySelector('#qlist > div[data-qid]')?.scrollIntoView({ block: 'center' }); });   // Review CAD: the open CAD-review question, where Approve or Request changes sit
$('showprev').addEventListener('click', () => {
  showPrevShape = true; document.body.classList.remove('cadgate');
  const sel = $('view'); sel.querySelector('option[data-none]')?.remove(); sel.disabled = sel.options.length < 2; sel.value = sel.dataset.pick || sel.options[0]?.value || '';
  renderViews(...lastRV);
  $('vfit').focus();
});
let lastRV = [[], []];
const ackedQ = new Set(); // question ids whose "I checked this revision in my CAD" box is ticked
function renderViews(list, extraViz) {
  lastRV = [list, extraViz];
  const sel = $('view');
  const sortedPrimary = (list || []).slice().sort((a, b) => (VIEW_PRIO[b] ?? 0) - (VIEW_PRIO[a] ?? 0));
  const entries = sortedPrimary.map((t) => ({ id: t, dir: 'viz/', tag: t, label: tabLabel(t, VLABEL[t] || sent(t), isStale) }));
  for (const ev of extraViz || []) {
    if (!ev?.id || !ev?.dir || !ev?.tag) continue;
    const dir = ev.dir.endsWith('/') ? ev.dir : ev.dir + '/';
    entries.push({ id: ev.id, dir, tag: ev.tag, label: ev.label || ev.id });
  }
  viewMap = new Map(entries.map((e) => [e.id, e]));
  const sig = JSON.stringify(entries.map((e) => [e.id, e.label]));
  if (sel.dataset.sig !== sig) {
    const cur = sel.value;
    sel.dataset.sig = sig;
    sel.innerHTML = entries.map((e) => `<option value="${esc(e.id)}">${esc(e.label)}</option>`).join('');
    if (entries.length) {
      const early = ['brief', 'concepts', 'cad', 'cad_review', 'setup'].includes(window.__gate);
      sel.value = (userChoseView && viewMap.has(cur)) ? cur : (early && viewMap.has('cad') ? 'cad' : entries[0].id);
    }
  }
  // a mesh that was just built is shown at once: the view moves to it (a mesh already stored when the page opened is left as the person had it)
  { const mAt = window.__feaBundle?.mesh?.at || null;
    if (meshAtSeen === undefined) meshAtSeen = mAt;
    else if (mAt && mAt !== meshAtSeen) { meshAtSeen = mAt; if (viewMap.has('mesh')) { sel.value = 'mesh'; userChoseView = false; } } }
  sel.disabled = entries.length < 2;
  // a view list of one entry says why it cannot change: a mesh view exists only after a solve has meshed the part
  sel.title = sel.disabled && entries.length ? 'Only the CAD geometry exists so far. The mesh views appear after Build mesh or the first solve (Quick look is fastest) has meshed the part.' : '';
  if (entries.length && !viewMap.has(sel.value)) sel.value = entries[0].id;
  const earlyNoCad = ['brief', 'concepts', 'cad', 'cad_review', 'setup'].includes(window.__gate) && entries.length && !viewMap.has('cad');
  const vs = $('viewstale');
  const atReview = window.__gate === 'cad_review';
  // at CAD review the setup stays editable, so the viewport never covers it with a placeholder: the previous shape stays, named by its revision
  const revTxt = window.__rev != null ? `Rev ${window.__rev}: no web view yet, showing an older shape` : PREV_REV;
  if (earlyNoCad) { vs.innerHTML = atReview ? `<b>${revTxt}</b>${answeredNow ? '' : '<span class="vs-long"> · not the geometry you are approving</span>'}` : `<b>${PREV_REV}</b><span class="vs-long"> · the 3D model of this revision is not ready (the Model row reads Waiting for geometry), so this older shape is shown for reference; check the new one in your CAD</span>`; vs.classList.remove('hide'); } else vs.classList.add('hide');
  if (V) updateVMeta();
  window.__noCad = !!earlyNoCad;
  // CAD review with no web view of this revision: the viewport shows the previous shape (stale pill); cadgate placeholder only if showPrevShape is turned off
  const ph = !!earlyNoCad && window.__gate === 'cad_review' && !showPrevShape;
  document.body.classList.toggle('cadgate', ph);
  document.body.classList.toggle('prevgate', !!earlyNoCad && window.__gate === 'cad_review' && showPrevShape);
  V?.draw?.(); // ghost or unghost the previous shape now, not on the next orbit
  if (entries.length && !ph) viewHintOnce();
  // the viewport shows a placeholder, so the select says so instead of naming a view that is not on screen
  sel.querySelector('option[data-none]')?.remove();
  const pick = sel.value;
  if (ph) { sel.insertAdjacentHTML('afterbegin', '<option value="" data-none>Not shown</option>'); sel.dataset.pick = pick; sel.value = ''; sel.disabled = true; }
  if (ph) $('cadph-step').textContent = 'The question card says how to check it.';
  document.querySelectorAll('#qlist > div[data-qid]').forEach((c) => {
    let w = c.querySelector(':scope > .q-warn');
    if (!w) c.querySelector(':scope > .opts > .q-ack')?.remove();
    // the STEP file arrived (or a server build changed state) since the card was drawn: redraw the warning
    const wkey = `${!!window.__cadStep}|${window.__stepExp?.state || ''}|${showPrevShape}`;
    if (w && earlyNoCad && w.dataset.step !== wkey) { w.remove(); w = null; }
    if (earlyNoCad && !w) {
      // no web view of this revision: Approve is demoted and locked until the engineer confirms a CAD check
      w = document.createElement('div'); w.className = 'q-warn'; w.setAttribute('role', 'note'); w.id = 'qw-' + c.dataset.qid; w.dataset.step = wkey;
      const hasStep = !!window.__cadStep, sx = window.__stepExp || {}, src = !!window.__cadSrc, building = sx.state === 'running';
      // without a STEP file: build one on the server from cad/part.py (engine CAD step), or approve from your own SOLIDWORKS check
      // one status line for this revision's files, whatever the viewer shows and whoever is looking
      const files = `<p class="q-files">${hasStep ? 'A STEP file of this revision is ready to download.' : building ? 'A STEP file of this revision is being built on the server.' : src ? 'The server has this revision’s CAD file but no STEP file yet.' : `<b>No model of this revision to view or download:</b> the 3D view shows an older revision. <b>Request changes</b> (pre-filled) asks ${AI_NAME} to export a STEP file. Approve only if you checked it in your own SOLIDWORKS copy.`}</p>`;
      // one no-model callout per card: this one replaces the card's own "3D view shows an older revision" warning
      c.querySelector(':scope > .qwarn')?.remove();
      w.innerHTML = files + (hasStep
        ? `<p>Check this revision in your CAD: <a href="${base}cad/part.step" download>Download STEP</a></p>`
        : (src ? `<p>Make a STEP file on this PC from the part’s CAD file (about a minute; no agent run), then download and check it.</p>` : '')
          + (src ? `<div class="opts"><button type="button" class="sm" data-buildstep${building ? ' disabled aria-busy="true"' : ''}>${building ? `Building STEP… started ${tm(sx.at)}` : sx.state === 'failed' ? 'Retry STEP build' : 'Build STEP now'}</button></div>` : '')
          + `<p class="err" role="alert">${sx.state === 'failed' ? esc(sx.msg || 'The STEP build failed.') : ''}</p>`)
        + `<label class="q-ack"><input type="checkbox" data-ack><span>I checked this revision in my CAD and it matches the brief.</span></label>`;
      // directly under the question, so the sticky action row cannot cover it on a short screen
      c.querySelector('.qtext')?.after(w);
      // the confirmation tick and its hint lead the sticky button row, directly above Approve, so a short screen never hides them under it
      const ackEl = w.querySelector('.q-ack');
      if (ackEl) c.querySelector(':scope > .opts')?.prepend(ackEl);
      // the tick survives redraws of this warning (STEP built, shape shown/hidden, poll redraw of the card)
      const ack = c.querySelector(':scope > .opts > .q-ack [data-ack]'), qid = c.dataset.qid;
      if (ack) ack.checked = ackedQ.has(qid);
      ack?.addEventListener('change', (e) => { if (e.target.checked) ackedQ.add(qid); else ackedQ.delete(qid); });
      w.querySelector('[data-buildstep]')?.addEventListener('click', async (e) => {
        const b = e.currentTarget; b.disabled = true; b.setAttribute('aria-busy', 'true'); b.textContent = 'Building STEP…';
        try { await api(`/api/parts/${encodeURIComponent(P)}/export-step`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Building the STEP file from the CAD source', { kind: 'success' }); tick(true); }
        catch (err) { b.disabled = false; b.removeAttribute('aria-busy'); b.textContent = 'Retry STEP build'; w.querySelector('.err').textContent = err.message; }
      });
    } else if (!earlyNoCad && w) { w.remove(); c.querySelector(':scope > .opts > .q-ack')?.remove(); const qt = c.querySelector('.qtext[data-orig]'); if (qt) { qt.textContent = qt.dataset.orig; qt.removeAttribute('title'); delete qt.dataset.orig; } }
  });
  return viewMap.get(pick) || null;
}
$('face').addEventListener('change', () => { const v = $('face').value; if (v === '') clearPick(); else if (V?.data && +v >= 0) pickFace(V, +v, true); });
$('view').addEventListener('change', () => {
  userChoseView = true;
  resetLegendRange();
  $('viewstale').classList.add('hide');
  const entry = viewMap.get($('view').value);
  if (entry) ensureViewer(entry.tag, entry.dir);
});
// the current step (bcStep) and the Step / Mode dropdown are one choice: setting either one sets the other
function setCurrentStep(j) {
  bcStep = j;
  const sel = $('vstep'), opt = sel.options[j];
  if (!opt || $('vstepwrap').classList.contains('hide') || sel.value === opt.value) return;
  sel.value = opt.value;
  ensureViewer(opt.value, vizDir);
}
$('vstep').addEventListener('change', () => { bcStep = $('vstep').selectedIndex; ensureViewer($('vstep').value, vizDir); });

// first 3D view in this browser (mouse/trackpad widths): say once how to rotate, since trackpads have no middle button
function viewHintOnce() {
  let seen = null; try { seen = localStorage.getItem('loop-ui-viewhint'); } catch { /* storage blocked */ }
  if (seen || viewHintArmed || !matchMedia('(min-width: 601px)').matches) return;
  viewHintArmed = true;
  // shown on the first drag in the viewport (when the user is trying to rotate), not on page load where it would cover the HUD
  // a click (probe, select) is not a rotate attempt: only a drag of more than a few pixels shows it
  let down = null;
  const cv = $('canvas');
  cv.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  cv.addEventListener('pointerup', () => { down = null; });
  const onMove = (e) => {
    if (!down || !e.buttons || Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 6) return;
    cv.removeEventListener('pointermove', onMove);
    try { localStorage.setItem('loop-ui-viewhint', '1'); } catch { /* storage blocked */ }
    const t = toast('3D view: middle-drag (or left-drag) rotates, Ctrl+middle or right-drag pans, scroll zooms, F fits, Esc deselects. Press ? for all shortcuts.', { kind: 'info', ms: 8000, action: { label: 'Got it', fn: () => {} } });
    // the next click or scroll in the view, or any tab change, means the user has moved on: the hint goes
    setTimeout(() => {
      for (const ev of ['pointerdown', 'wheel']) cv.addEventListener(ev, () => t.remove(), { once: true, passive: true });
      document.addEventListener('click', (ev) => { if (ev.target.closest?.('[role=tab]')) t.remove(); }, { capture: true });
    }, 0);
  };
  cv.addEventListener('pointermove', onMove);
}
let viewHintArmed = false;
const vizLoadedStamp = {};
async function ensureViewer(tag, dir = vizDir) {
  const normDir = dir.endsWith('/') ? dir : dir + '/';
  const key = normDir + tag;
  if (!tag || key === vizKey) return;
  // no STEP on this part: viz/cad.json is not there, so do not fetch it (the 404 Rocker 8 found)
  if (tag === 'cad' && window.__cadStep === false) return;
  stopAnim();
  vizKey = key;
  vizDir = normDir;
  vizTag = tag;
  if (!V) vmsg('Loading 3D view…', true);
  vizLoadedStamp[key.split('--')[0]] = (window.__vizStamp || {})[key.split('--')[0]];   // the stamp this load is for; a later change reloads it
  let T, OC, data;
  try {
    [[T, { OrbitControls: OC }], data] = await Promise.all([loadThree(), api(base + normDir + `${tag}.json`)]);
  } catch (e) {
    if (vizKey === key) { vizKey = null; vizTag = null; }
    vmsg('The 3D view could not load. Check the connection, then retry.');
    const rb = document.createElement('button'); rb.type = 'button'; rb.className = 'btn'; rb.textContent = 'Retry';
    rb.addEventListener('click', () => { vizKey = null; vmsg('Loading 3D view…', true); ensureViewer(tag, dir); });
    $('vmsg').append(' ', rb);
    return;
  }
  if (vizKey !== key) return;
  // a viz file with no faces data cannot be split by face; the viewer waits and a retry can reload it
  if (!Array.isArray(data?.vertices) || !data.vertices.length || !Array.isArray(data?.triangles) || !data.triangles.length) {
    vizKey = null; vizTag = null;
    vmsg('The 3D view has no face data yet. Check the run, then retry.');
    return;
  }
  vmsg('');
  if (!V) V = initScene(T, OC);
  buildMesh(T, data);
  selPrompt(); // the model is now shown, so the "Click a face" prompt may show
}

function makeGizmo(T) {
  const gs = new T.Scene();
  const gc = new T.PerspectiveCamera(40, 1, 0.1, 20);
  const axes = [['X', [1, 0, 0], '#EF4444'], ['Y', [0, 1, 0], '#22C55E'], ['Z', [0, 0, 1], '#3B82F6']];
  gs.add(new T.Mesh(new T.SphereGeometry(0.12, 12, 12), new T.MeshBasicMaterial({ color: 0x94a3b8 })));
  for (const [label, dir, hex] of axes) {
    // arrow from the common origin: shaft 0..1 on +Y, cone head 1..1.28, then turned onto the axis
    const mat = new T.MeshBasicMaterial({ color: hex });
    const arrow = new T.Group();
    const shaft = new T.Mesh(new T.CylinderGeometry(0.045, 0.045, 1, 10), mat); shaft.position.y = 0.5;
    const head = new T.Mesh(new T.ConeGeometry(0.12, 0.28, 12), mat); head.position.y = 1.14;
    arrow.add(shaft, head);
    arrow.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...dir));
    gs.add(arrow);
    // letter only, in the axis colour, at the tip
    const c = document.createElement('canvas'); c.width = 96; c.height = 96;
    const ctx = c.getContext('2d');
    ctx.font = '700 72px "Barlow Semi Condensed", system-ui, sans-serif';
    ctx.fillStyle = hex; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, 48, 50);
    const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace;
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, depthTest: false }));
    sp.position.set(dir[0] * 1.5, dir[1] * 1.5, dir[2] * 1.5);
    sp.scale.set(0.66, 0.66, 1);
    gs.add(sp);
  }
  return { gs, gc };
}

function updatePins() {
  const layer = $('vpins-layer');
  if (!(showPins || showPeak || V?.extrema?.peakLabel) || !V?.extrema || !V.mesh) { layer.innerHTML = ''; return; }   // a mode shape's peak pin shows by default
  const { T, camera, plane, extrema } = V;
  const pos = V.mesh.geometry.attributes.position.array;
  const w = $('canvas').clientWidth, h = $('canvas').clientHeight;
  const unit = extrema.unit ? ' ' + extrema.unit : '';
  // Show on model pins only the verdict peak; contour max and min pins sit behind the Min/Max toggle, off by default
  const peak = extrema.iPeak != null ? [['peak', extrema.iPeak, extrema.peakLabel || `Highest stress ${extrema.peakTxt}`]] : [];
  const items = !showPins ? peak
    : extrema.iPeak != null
      ? [...peak, ...(extrema.maxIsPeak ? [] : [['max', extrema.iMax, 'Contour max']]), ['min', extrema.iMin, `Min ${fmt(extrema.vMin)}${unit}`]]
      : [['max', extrema.iMax, `Max ${isSfF(extrema.field) ? fmtSf(extrema.vMax) : fmt(extrema.vMax)}${unit}`], ['min', extrema.iMin, `Min ${isSfF(extrema.field) ? fmtSf(extrema.vMin) : fmt(extrema.vMin)}${unit}`]];
  let html = '';
  const placed = []; // label boxes already drawn: a pin whose label would cover one drops below it, on a leader line
  for (const [cls, vi, label] of items) {
    if (vi == null) continue;
    const ri = V.origToRender ? V.origToRender[vi] : vi;
    const p = new T.Vector3(pos[ri * 3], pos[ri * 3 + 1], pos[ri * 3 + 2]);
    if (plane.distanceToPoint(p) < 0) continue;
    const pr = p.clone().project(camera);
    if (pr.z > 1) continue;
    const x = (pr.x * 0.5 + 0.5) * w, y = (-pr.y * 0.5 + 0.5) * h;
    if (x < 0 || x > w || y < 0 || y > h) continue;
    // ponytail: fixed 140 px x 26 px label box and 26 px step; a label-width measure would be exact, add when labels clip
    let ly = y;
    while (placed.some(([px, py]) => Math.abs(x - px) < 140 && Math.abs(ly - py) < 26)) ly += 26;
    placed.push([x, ly]);
    if (ly !== y) html += `<span class="vpin-lead" style="position:absolute;left:${x.toFixed(1)}px;top:${y.toFixed(1)}px;width:2px;height:${(ly - y).toFixed(1)}px;background:${cls === 'min' ? '#1A4FA8' : '#B4300F'};transform:translateX(-50%)"></span>`;
    html += `<span class="vpin vpin-${cls}" style="left:${x.toFixed(1)}px;top:${ly.toFixed(1)}px">${esc(label)}</span>`;
  }
  layer.innerHTML = html;
}

function initScene(T, OC) {
  const box = $('canvas');
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.localClippingEnabled = true;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  box.append(renderer.domElement);
  const scene = new T.Scene();
  const perspCam = new T.PerspectiveCamera(40, 1, 0.1, 1e6);
  const orthoCam = new T.OrthographicCamera(-10, 10, 10, -10, -1000, 1000);
  scene.add(new T.AmbientLight(0xffffff, 0.55));
  scene.add(new T.HemisphereLight(0xffffff, 0x334155, 0.35));
  const dl = new T.DirectionalLight(0xffffff, 1.35); dl.position.set(1, 1.2, 1.5);
  perspCam.add(dl);
  const fill = new T.DirectionalLight(0xffffff, 0.3); fill.position.set(-1.2, -0.4, 0.6); // soft cool-side fill for depth
  perspCam.add(fill);
  scene.add(perspCam);
  scene.add(orthoCam);
  const { gs: gizmoScene, gc: gizmoCam } = makeGizmo(T);
  const bcGroup = new T.Group();
  const connGroup = new T.Group();
  const measGroup = new T.Group();
  scene.add(bcGroup);
  scene.add(connGroup);
  scene.add(measGroup);
  const el = renderer.domElement;
  el.style.cursor = 'default'; el.tabIndex = 0; el.setAttribute('role', 'img'); el.setAttribute('aria-label', '3D model, no face selected'); el.setAttribute('aria-describedby', 'viewhint');
  el.title = 'Rotate: middle-drag or left-drag. Pan: right-drag. Zoom: scroll. Fit: middle double-click. Click selects; Esc deselects. Arrows rotate 15°, Shift+arrows 90°.';

  // SolidWorks-style mouse. Registered BEFORE OrbitControls so these run first on the same element:
  // middle-drag (or Alt+left-drag) rotates freely about the screen axes, Ctrl+middle pans (OrbitControls
  // turns Ctrl+ROTATE into pan), Shift+middle zooms, wheel toward you zooms in (the SolidWorks default).
  let spinAt = null;
  const spin = (ax, ay) => { // radians about screen-up and screen-right, through the orbit target
    const q = new T.Quaternion().setFromAxisAngle(new T.Vector3().setFromMatrixColumn(s.camera.matrix, 1), ax)
      .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3().setFromMatrixColumn(s.camera.matrix, 0), ay));
    s.camera.position.sub(controls.target).applyQuaternion(q).add(controls.target);
    s.camera.up.applyQuaternion(q).normalize();
    controls.update(); draw();
  };
  // Ansys Mechanical mouse: middle-drag rotates, Ctrl+middle and right-drag pan, Shift+middle zooms; left-drag rotates too (trackpad fallback), left click selects
  el.addEventListener('pointerdown', (e) => {
    const mod = e.shiftKey, ctl = e.ctrlKey || e.metaKey;
    const rot = (e.button === 0 || e.button === 1) && !mod && !ctl;
    controls.zoomSpeed = 1;
    controls.mouseButtons.MIDDLE = rot ? -1 : mod ? T.MOUSE.DOLLY : T.MOUSE.ROTATE; // Ctrl+middle: OrbitControls turns ROTATE with Ctrl into pan
    controls.mouseButtons.RIGHT = mod || ctl ? -1 : T.MOUSE.PAN;
    if (rot) { spinAt = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); }
  });
  el.addEventListener('pointermove', (e) => {
    if (!spinAt) return;
    const k = 2 * Math.PI / el.clientHeight;
    spin((spinAt[0] - e.clientX) * k, (spinAt[1] - e.clientY) * k); spinAt = [e.clientX, e.clientY];
  });
  for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => { spinAt = null; });
  el.addEventListener('wheel', (e) => { controls.zoomSpeed = e.ctrlKey ? 1 : -1; }, { passive: true }); // Ctrl+wheel = trackpad pinch, keep its direction
  el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no browser autoscroll
  const controls = new OC(perspCam, renderer.domElement);
  controls.mouseButtons = { LEFT: -1, MIDDLE: T.MOUSE.ROTATE, RIGHT: T.MOUSE.PAN };
  controls.zoomToCursor = true;
  const plane = new T.Plane(new T.Vector3(-1, 0, 0), 1e9);
  const s = {
    T, renderer, scene, camera: perspCam, perspCam, orthoCam, dl, controls, plane,
    gizmoScene, gizmoCam, bcGroup, connGroup, measGroup,
    mesh: null, ghostMesh: null, edges: null, wireframe: null, ghost: null, overlay: null,
    data: null, bbox: null, dimMM: null, diag: 1, basePos: null, wireIdx: null, maxU: 0, autoScale: 1, extrema: null,
  };
  const draw = () => {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, w, h);
    renderer.autoClear = true;
    // CAD review with no web view of this revision: the previous shape is ghosted in the material, not by a canvas filter, so the triad keeps its colours
    const ghost = document.body.classList.contains('prevgate');
    if (s.mesh?.material && s.mesh.material.userData.prevGhost !== ghost) { const m = s.mesh.material; m.userData.prevGhost = ghost; m.transparent = ghost; m.opacity = ghost ? 0.35 : 1; m.depthWrite = !ghost; m.needsUpdate = true; }
    renderer.render(scene, s.camera);
    // the triad is drawn where its click target (#vgizmo) sits, so CSS can keep it clear of the HUD toolbar
    const gb = $('vgizmo').getBoundingClientRect(), bb = box.getBoundingClientRect();
    const sz = Math.round(gb.width) || 72, gx = Math.round(gb.left - bb.left), gy = Math.round(bb.bottom - gb.bottom);
    gizmoCam.position.set(0, 0, 4.9).applyQuaternion(s.camera.quaternion);
    gizmoCam.quaternion.copy(s.camera.quaternion);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.setScissorTest(true);
    renderer.setViewport(gx, gy, sz, sz);
    renderer.setScissor(gx, gy, sz, sz);
    renderer.render(gizmoScene, gizmoCam);
    // name the standard view the camera sits in (SOLIDWORKS shows it the same way), or "Custom view" after free orbit
    const vn = $('vname');
    if (vn && s.controls) {
      const d = s.camera.position.clone().sub(s.controls.target).normalize();
      let n = 'Custom view';
      for (const [k, x, y, z] of [['Front', 0, 0, 1], ['Back', 0, 0, -1], ['Left', -1, 0, 0], ['Right', 1, 0, 0], ['Top', 0, 1, 0], ['Bottom', 0, -1, 0]]) if (d.x * x + d.y * y + d.z * z > 0.995) n = k;
      if (n === 'Custom view' && s.home && s.home.pos.clone().sub(s.home.target).normalize().dot(d) > 0.995) n = 'Isometric';
      if (vn.textContent !== n) vn.textContent = n;
    }
    renderer.setScissorTest(false);
    renderer.autoClear = true;
    updatePins();
  };
  s.draw = draw;
  controls.addEventListener('change', () => {
    const d = s.camera.position.distanceTo(controls.target);
    perspCam.near = Math.min(s.diag / 100, Math.max(s.diag / 1e5, d / 200)); perspCam.far = d + s.diag * 20;
    perspCam.updateProjectionMatrix();
    draw();
  });
  new ResizeObserver(() => {
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    perspCam.aspect = w / h; perspCam.updateProjectionMatrix();
    if (isOrtho) syncOrthoFrustum();
    draw();
  }).observe(box);

  el.addEventListener('keydown', (e) => {
    const d = (e.shiftKey ? 90 : 15) * Math.PI / 180, zoom = (f) => { s.camera.position.sub(controls.target).multiplyScalar(f).add(controls.target); controls.update(); draw(); };
    if (e.key === 'ArrowLeft') spin(-d, 0); else if (e.key === 'ArrowRight') spin(d, 0);
    else if (e.key === 'ArrowUp') spin(0, -d); else if (e.key === 'ArrowDown') spin(0, d);
    else if (e.key === '+' || e.key === '=') zoom(0.9); else if (e.key === '-' || e.key === '_') zoom(1.1);
    else if (e.key === 'Home') resetView();
    else return;
    e.preventDefault();
  });

  const raycastHits = (clientX, clientY) => {
    if (!s.mesh) return [];
    const r = el.getBoundingClientRect();
    const ndc = new T.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const rc = new T.Raycaster(); rc.setFromCamera(ndc, s.camera);
    return rc.intersectObject(s.mesh).filter((h) => plane.distanceToPoint(h.point) >= 0);
  };
  const raycastHit = (clientX, clientY) => raycastHits(clientX, clientY)[0] || null;
  // a face the armed tool refuses (a held face under a Force pick, a loaded face under a Support pick) can hide a face it accepts on the same line of sight:
  // the first click says why it is refused and, when such a face lies behind, that another click on the spot takes it; that second click picks it
  let refusedAt = null;
  const faceBehind = (clientX, clientY, fid) => {
    const chk = window.fea?.pickCheck; if (!chk) return null;
    return raycastHits(clientX, clientY).find((h) => { const f = s.data.face_ids[h.faceIndex]; return f != null && f >= 0 && f !== fid && !chk(f); }) || null;
  };
  // a pick that lands a few pixels off a thin face (an edge, a narrow fillet) takes the nearest face hit instead of none
  const nearHit = (clientX, clientY) => {
    for (const [dx, dy] of [[6, 0], [-6, 0], [0, 6], [0, -6], [5, 5], [-5, 5], [5, -5], [-5, -5], [12, 0], [-12, 0], [0, 12], [0, -12], [9, 9], [-9, 9], [9, -9], [-9, -9]]) {
      const h = raycastHit(clientX + dx, clientY + dy); if (h) return h;
    }
    return null;
  };

  let probeAt = null;
  // a unit switch re-reads the open probe at the same screen point, so its numbers follow the legend's units
  reprobe = () => { if (probeAt && !$('vprobe').classList.contains('hide')) showProbeAt(probeAt); };
  const showProbeAt = (e, click = false) => {
    probeAt = { clientX: e.clientX, clientY: e.clientY };
    const hit = raycastHit(e.clientX, e.clientY);
    const boxEl = $('vprobe');
    const place = () => {
      const cr = $('canvas').getBoundingClientRect();
      boxEl.style.left = `${Math.min(cr.width - 210, Math.max(8, e.clientX - cr.left + 14))}px`; boxEl.style.top = `${Math.min(cr.height - 76, Math.max(8, e.clientY - cr.top + 14))}px`;
    };
    // a click that misses the part says so instead of leaving the readout empty; hovering empty space just hides it
    if (!hit || !hit.face) { if (click) { boxEl.textContent = 'No part under the cursor: click on the model'; boxEl.classList.remove('hide'); place(); } else boxEl.classList.add('hide'); return; }
    const { a, b, c } = hit.face;
    const pos = s.mesh.geometry.attributes.position;
    const va = new T.Vector3().fromBufferAttribute(pos, a);
    const vb = new T.Vector3().fromBufferAttribute(pos, b);
    const vc = new T.Vector3().fromBufferAttribute(pos, c);
    const bary = new T.Vector3();
    T.Triangle.getBarycoord(hit.point, va, vb, vc, bary);
    const oa = s.vertSrc ? s.vertSrc[a] : a, ob = s.vertSrc ? s.vertSrc[b] : b, oc = s.vertSrc ? s.vertSrc[c] : c;
    const interp = (arr) => (arr ? arr[oa] * bary.x + arr[ob] * bary.y + arr[oc] * bary.z : null);
    const f = $('field').value;
    const fVal = interp(s.data.fields?.[f]);
    const isMode = s.data.mode != null;
    const isModeDisp = isMode && (f === 'umag' || f === 'ux' || f === 'uy' || f === 'uz');
    const lkind = isModeDisp ? '' : (LEG[f]?.[1] || ''), lunit = lkind ? us()[lkind].u : '';
    const fLabel = isModeDisp ? (f === 'umag' ? 'Mode shape' : `Mode ${f}`) : (LEG[f]?.[0] || f);
    const lines = [];
    // the brief's required SF (the results' own, else the brief's) decides the probe's status; the display cap of 10 never does
    const sfRq = lastResults?.sf?.required ?? lastBriefObj?.sf_required;
    const sfTag = (v) => (sfRq == null ? '' : v >= 9.995 ? (sfRq <= 10 ? ` (meets SF ${fmt(sfRq)})` : '') : v < sfRq ? ` (below SF ${fmt(sfRq)})` : ` (meets SF ${fmt(sfRq)})`);
    if (fVal != null) lines.push(`<b>${esc(fLabel)}: ${isSfF(f) ? fmtSf(fVal) + (sfTag(fVal)) : fmt(lkind ? conv(fVal, lkind) : fVal)}${lunit ? ' ' + lunit : ''}</b>`);
    // the viz SF field is capped at 10, like the legend's "≥ 10.0": a capped value reads "≥ 10.0", not an exact 10
    // no counted point is below the part's lowest SF, so above the cap that lowest value is the better floor (excluded spots are not counted)
    const low = lastResults?.sf?.value, skip = new Set(s.data.excluded || []), floor = Number.isFinite(low) && low > 10 && ![oa, ob, oc].some((i) => skip.has(i)) ? low : null;
    if (f !== 'sf' && s.data.fields?.sf) { const v = interp(s.data.fields.sf); lines.push(v >= 9.995 ? (floor != null ? `SF here: at least ${fmtSf(floor)} (the part's lowest safety factor)` : `SF here: 10 or more (the colour scale stops at 10; the part's own safety factor is the lowest, ${Number.isFinite(low) ? fmtSf(low) : 'in Results'})`) : `SF ${fmtSf(v)}${sfTag(v)}`); }
    // capped at 10 here, but the part's own lowest SF may be far lower or higher: say so beside the cap, with the real number
    const capped = isSfF(f) && fVal >= 9.995;
    if (capped) lines.push(`<span class="muted">"≥ 10.0" is the colour scale's top; it is not the part's safety factor${Number.isFinite(lastResults?.sf?.value) ? ` (lowest: ${fmtSf(lastResults.sf.value)})` : ''}</span>`);
    if (lastResults?.converged === false) lines.push('<span class="muted">Not proven yet: refine the mesh. The mesh did not converge, so read these values as estimates</span>');
    if (f !== 'umag' && s.data.fields?.umag) lines.push(isMode ? `mode |u| ${fmt(interp(s.data.fields.umag))}` : `Displacement ${fmt(conv(interp(s.data.fields.umag), 'len'))} ${us().len.u}`);
    const fid = s.data.face_ids[hit.faceIndex];
    lines.push(`<span class="muted">at X ${fmtLen(hit.point.x)}, Y ${fmtLen(hit.point.y)}, Z ${fmtLen(hit.point.z)} ${us().len.u}${fid != null && fid >= 0 ? ` · Face ${fid}` : ''}</span>`);
    // a hidden "; " between lines, so copied text and screen readers get separated values
    boxEl.innerHTML = lines.join('<span class="sr-only">; </span><br>');
    boxEl.classList.remove('hide');
    place();
  };

  let down = null, lastMid = 0;
  const idleCursor = () => (toolMode === 'pick' ? 'default' : 'crosshair');
  el.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; if (e.button === 1) el.style.cursor = 'grabbing'; });
  el.addEventListener('pointercancel', () => { el.style.cursor = idleCursor(); });
  el.addEventListener('pointermove', (e) => { if (toolMode === 'probe' && !e.buttons) showProbeAt(e); });
  el.addEventListener('pointerleave', () => { if (toolMode === 'probe') $('vprobe').classList.add('hide'); });
  // hover highlight: shows which face a click would take, before the click
  const hoverFace = (fid) => {
    if (s.hover && s.hover.userData.fid === fid && s.hover.userData.of === s.mesh.geometry) return;
    if (!s.hover && fid == null) return;
    if (s.hover) { s.scene.remove(s.hover); s.hover.geometry.dispose(); s.hover.material.dispose(); s.hover = null; }
    if (fid != null) {
      s.hover = faceOverlay(s, (f) => f === fid, 0.34);
      Object.assign(s.hover.userData, { fid, of: s.mesh.geometry });
      s.scene.add(s.hover);
    }
    el.style.cursor = fid == null ? idleCursor() : 'pointer';
    selPrompt(fid);
    s.draw();
  };
  el.addEventListener('pointermove', (e) => {
    if (toolMode !== 'pick' || e.buttons || e.pointerType === 'touch' || !s.mesh) return;
    const hit = raycastHit(e.clientX, e.clientY), fid = hit ? s.data.face_ids[hit.faceIndex] : null;
    hoverFace(fid != null && fid >= 0 ? fid : null);
  });
  for (const ev of ['pointerleave', 'pointerdown', 'wheel']) el.addEventListener(ev, () => hoverFace(null), { passive: true });
  hoverFaceFn = (fid) => { if (s.mesh) hoverFace(fid); };
  el.addEventListener('pointerup', (e) => {
    if (e.button === 1) {
      el.style.cursor = idleCursor();
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const now = performance.now();
      if (now - lastMid < 350) { lastMid = 0; fitView(); return; }
      lastMid = now;
      const hit = raycastHit(e.clientX, e.clientY);
      if (hit) { const dv = hit.point.clone().sub(controls.target); controls.target.add(dv); s.camera.position.add(dv); controls.update(); draw(); }
      return;
    }
    if (e.button !== 0 || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || !s.mesh) return;
    if (toolMode === 'probe') { showProbeAt(e, true); return; }
    // phones: the Probe button sits three menus deep, so a tap on a contour reads its value too (and still picks the face)
    if (toolMode === 'pick' && matchMedia('(max-width: 600px)').matches && $('legend')?.classList.contains('lgon')) showProbeAt(e);
    const hit = raycastHit(e.clientX, e.clientY) || (toolMode === 'pick' ? nearHit(e.clientX, e.clientY) : null);
    const multi = e.ctrlKey || e.metaKey || e.shiftKey;
    if (!hit) { // click on empty space deselects, and says why nothing is selected (unless multi-select kept a selection)
      if (toolMode === 'pick' && !fmState.pickPartner) { if (picked != null && !multi) clearPick(); if (picked == null) selPrompt(null, true); }
      return;
    }
    if (toolMode === 'measure') {
      if (measPts.length >= 2) clearMeasure();
      const pt = hit.point.clone();
      measPts.push(pt);
      const dot = new T.Mesh(new T.SphereGeometry(s.diag * 0.014, 12, 12), new T.MeshBasicMaterial({ color: 0x06b6d4, depthTest: false }));
      dot.position.copy(pt); dot.renderOrder = 10;
      s.measGroup.add(dot);
      if (measPts.length === 2) {
        const lg = new T.BufferGeometry().setFromPoints(measPts);
        const line = new T.Line(lg, new T.LineBasicMaterial({ color: 0x06b6d4, depthTest: false }));
        line.renderOrder = 9;
        s.measGroup.add(line);
      }
      updateMeasureReadout();
      s.draw();
      return;
    }
    const fid = s.data.face_ids[hit.faceIndex];
    if (fmState.pickPartner && (fid == null || fid < 0) && (s.data.tri_body?.[hit.faceIndex] ?? -1) >= 0) {
      const m = mateFaceOf(s.data, hit.faceIndex), sel = $('fm-partner'), pp = $('facebox').querySelector('[data-fm-pickpartner]');
      fmState.pickPartner = false;
      if (pp) { pp.setAttribute('aria-pressed', 'false'); pp.textContent = 'Pick on model'; }
      if (!m.ok) { toast(m.error, { ms: 8000 }); return; }
      if (sel) { sel.value = 'body'; sel.dispatchEvent(new Event('change')); }
      const inp = $('fm-body'); if (inp) inp.value = m.label;
      return;
    }
    if (fmState.pickPartner && fid != null && fid >= 0) {
      fmState.pickPartner = false;
      const sel = $('fm-partner'), pp = $('facebox').querySelector('[data-fm-pickpartner]');
      if (sel && fid !== fmState.face) { sel.value = String(fid); sel.dispatchEvent(new Event('change')); }
      if (pp) { pp.setAttribute('aria-pressed', 'false'); pp.textContent = fid === fmState.face ? 'Pick a different face' : 'Pick on model'; }
      return;
    }
    // a mating body's face has no face id: left click opens its face menu too (same as right click), so holes in it can be used
    if ((fid == null || fid < 0) && (s.data.tri_body?.[hit.faceIndex] ?? -1) >= 0) { pickMate(s, hit.faceIndex, multi); if (!multi) openFaceMenu(MATE_FID - hit.faceIndex); return; }
    if (fid == null || fid < 0) { selPrompt(null, true); return; }
    if (window.fea?.pickCheck?.(fid)) {
      const no = window.fea.pickCheck(fid), again = refusedAt && refusedAt.fid === fid && Math.hypot(e.clientX - refusedAt.x, e.clientY - refusedAt.y) <= 5, back = faceBehind(e.clientX, e.clientY, fid);
      if (again && back) { refusedAt = null; feaHost.setPickMsg(''); pickFace(s, s.data.face_ids[back.faceIndex], !window.fea); return; }
      refusedAt = back ? { fid, x: e.clientX, y: e.clientY } : null;
      feaHost.setPickMsg(back ? `${no} Click the same spot again to pick the face behind it.` : no); return;
    }
    refusedAt = null; feaHost.setPickMsg('');   // the scope check: a face another part of the setup already uses is refused here
    if (multi) pickFace(s, fid, false, true);
    // click the picked face again to deselect, but not while a Setup row waits for Apply: a repeat click would undo the pick
    else if (fid === picked && selFaces.size <= 1 && !$('feadetails')?.querySelector('[data-apply]')?.offsetParent) clearPick();
    else pickFace(s, fid, !window.fea);
  });
  // right-click a face: face actions menu for the face under the cursor
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (toolMode !== 'pick' || !s.mesh || !down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
    const hit = raycastHit(e.clientX, e.clientY), fid = hit ? s.data.face_ids[hit.faceIndex] : null;
    // a mating body's face has no face id: its triangle index is encoded as MATE_FID - t, so the face menu can still offer hole connections
    if (hit && fid < 0 && (s.data.tri_body?.[hit.faceIndex] ?? -1) >= 0) { openFaceMenu(MATE_FID - hit.faceIndex); return; }
    if (fid == null || fid < 0) return;
    if (!selFaces.has(fid)) pickFace(s, fid, true); else { setPicked(fid); openFaceMenu(fid); }
  });
  return s;
}

// translucent amber copy of the faces that match `test`
function faceOverlay(s, test, opacity) {
  const { T, data } = s;
  const verts = s.mesh?.geometry?.attributes?.position?.array || data.vertices;
  const rtris = s.renderTris || data.triangles;
  const pos = [];
  data.face_ids.forEach((f, t) => {
    if (!test(f, t)) return;
    for (let k = 0; k < 3; k++) { const v = rtris[t * 3 + k] * 3; pos.push(verts[v], verts[v + 1], verts[v + 2]); }
  });
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  return new T.Mesh(g, new T.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity, side: T.DoubleSide, depthTest: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, clippingPlanes: [s.plane] }));
}

function updateOverlayGeom(s, fid) {
  if (!s?.data || fid == null) return;
  if (s.overlay) { s.scene.remove(s.overlay); s.overlay.geometry.dispose(); s.overlay = null; }
  const mt = new Set([...mateSel.values()].flatMap((m) => m.tris));
  s.overlay = faceOverlay(s, (f, t) => f === fid || selFaces.has(f) || mt.has(t), 0.58);
  s.scene.add(s.overlay);
  pickedTris = s.overlay.geometry.attributes.position.count / 3;
}

// click on a mating-part face: highlight its patch and keep it as a scope pick (see mateFaceOf); Ctrl/Shift adds or removes
function pickMate(s, seed, toggle = false) {
  const m = mateFaceOf(s.data, seed);
  if (!m.ok) { toast(m.error, { ms: 8000 }); return null; }
  const id = MATE_FID - Math.min(...m.tris);
  if (!toggle) { selFaces = new Set(); picked = null; mateSel.clear(); }
  if (toggle && mateSel.has(id)) mateSel.delete(id); else mateSel.set(id, { id, tris: m.tris, region: m.region, body: m.body, label: m.label });
  if (!mateSel.size && !selFaces.size) { clearPick(); return null; }
  updateOverlayGeom(s, picked ?? -1e9);
  $('vclear').disabled = false;
  emitSel();
  s.draw();
  return m;
}

function pickFace(s, fid, openMenu = true, toggle = false) {
  if (fid == null || fid < 0) return;
  if (toggle && selFaces.has(fid)) {
    selFaces.delete(fid);
    if (!selFaces.size) { clearPick(); return; }
    fid = [...selFaces].pop();
  } else if (toggle) selFaces.add(fid);
  else { selFaces = new Set([fid]); mateSel.clear(); }
  updateOverlayGeom(s, fid);
  setPicked(fid);
  emitSel();
  s.draw();
  if (openMenu) openFaceMenu(fid);
}

function makeSolidArrow(T, dir, tip, len, color) {
  const g = new T.Group();
  const d = dir.clone().normalize();
  const headLen = len * 0.34, shaftLen = len - headLen, r = len * 0.045;
  // opaque (opacity 1); transparent only so the glyph sorts after the translucent face tints, which the scope's x-ray pass would otherwise paint over
  const mat = new T.MeshBasicMaterial({ color, transparent: true, opacity: 1, depthWrite: true, clippingPlanes: [V.plane] });
  const shaft = new T.Mesh(new T.CylinderGeometry(r, r, shaftLen, 10), mat);
  shaft.position.y = -headLen - shaftLen * 0.5;
  const head = new T.Mesh(new T.ConeGeometry(r * 2.8, headLen, 12), mat);
  head.position.y = -headLen * 0.5;
  g.add(shaft, head);
  g.position.copy(tip);
  g.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d);
  return g;
}

// one arrow per loaded face, with a magnitude label. Dark red, fully opaque (LOAD_COL); a selected Load's glyph is a touch brighter and larger.
const LOAD_COL = FM.LOAD_PALETTE.arrow, LOAD_SEL_COL = FM.LOAD_PALETTE.arrow;
let scopeFaces = new Set(), scopeIsLoad = false; // the faces of the tree node picked last, and whether that node is a Load (showScope)
let stepLoadFaces = new Map(); // step index -> Set of face ids its setup loads cover (filled by rebuildBCGlyphs)
function setLoadSel(g, on) {
  if (g.userData.arc) g.scale.setScalar(on ? 1.6 : 1); // a moment's arc grows evenly about its centre
  else g.scale.set(on ? 1.6 : 1, 1, on ? 1.6 : 1);
  g.traverse((o) => { if (o.isMesh) o.material.color.set(on ? LOAD_SEL_COL : LOAD_COL); });
}
// loadId: the tree node of the setup load (load/N or step/J/load/N); step: the setup step it belongs to (0 for a flat loads list)
function addLoadArrow(T, bcGroup, p, dir, norm, len, fid, loadId, step) {
  // the tip lifts off the face by the length that points into it (for any direction), so the whole arrow sits outside the face
  const tip = p.clone().addScaledVector(norm, len * (0.15 + Math.max(0, dir.dot(norm))));
  const g = makeSolidArrow(T, dir, tip, len, LOAD_COL);
  // drawn over the part, like Mechanical's load arrows: an in-plane force on an edge-on face was hidden inside the body
  g.traverse((o) => { if (o.isMesh) { o.material.depthTest = false; o.renderOrder = 9; } });
  g.userData.loadFaces = [fid]; g.userData.bcKind = 'load'; g.userData.loadId = loadId ?? null; g.userData.step = step ?? null;
  setLoadSel(g, scopeIsLoad && scopeFaces.has(fid));
  bcGroup.add(g);
}

// a moment: one curved glyph about the moment axis, two half-arcs each with a head at its end, so each head chases the other's tail.
// It turns the right-hand way about the moment vector, and sits fully off its face (the circle is lifted off by its reach along the normal).
function addMomentArc(T, bcGroup, p, norm, mom, len, fid, loadId, step, R) {
  const M = new T.Vector3(...mom);
  if (M.lengthSq() === 0) return;
  const mh = M.clone().normalize();
  const ax = Math.abs(mh.x) < 0.9 ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 1, 0);
  const e1 = ax.addScaledVector(mh, -ax.dot(mh)).normalize(), e2 = new T.Vector3().crossVectors(mh, e1); // e1 x e2 = mh
  const sc = R / (len * 0.8), tr = len * 0.045 * sc, headLen = len * 0.34 * sc, headR = tr * 2.8, gap = 0.5; // the ring and its tube and head scale together
  const rel = (th) => new T.Vector3().addScaledVector(e1, R * Math.cos(th)).addScaledVector(e2, R * Math.sin(th));
  const tanOf = (th) => new T.Vector3().crossVectors(mh, new T.Vector3().addScaledVector(e1, Math.cos(th)).addScaledVector(e2, Math.sin(th))).normalize();
  const s = Math.sqrt(Math.max(0, 1 - mh.dot(norm) ** 2));
  const g = new T.Group();
  g.position.copy(p).addScaledVector(norm, R * s + headR + tr + len * 0.05);
  const mat = new T.MeshBasicMaterial({ color: LOAD_COL, transparent: true, opacity: 1, depthTest: false, clippingPlanes: [V.plane] }); // opacity 1: fully opaque, sorted after the face tints
  for (const [a0, a1] of [[gap, Math.PI - gap], [Math.PI + gap, 2 * Math.PI - gap]]) {
    const pts = [];
    for (let i = 0; i <= 24; i++) pts.push(rel(a0 + (a1 - a0) * i / 24));
    const t1 = tanOf(a1);
    const head = new T.Mesh(new T.ConeGeometry(headR, headLen, 12), mat);
    head.position.copy(rel(a1)).addScaledVector(t1, headLen * 0.5);
    head.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), t1);
    g.add(new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 48, tr, 8, false), mat), head);
  }
  g.traverse((o) => { if (o.isMesh) o.renderOrder = 9; });
  g.userData.arc = true; g.userData.loadFaces = [fid]; g.userData.bcKind = 'load'; g.userData.loadId = loadId ?? null; g.userData.step = step ?? null;
  setLoadSel(g, scopeIsLoad && scopeFaces.has(fid));
  bcGroup.add(g);
}

function makeFixturePin(T, pos, outNormal, size, color = 0x22c55e, baseColor = 0x15803d) {
  // SOLIDWORKS-style constraint anchor protruding outward from the fixed face
  const g = new T.Group();
  const mat = new T.MeshBasicMaterial({ color, transparent: true, opacity: 1, clippingPlanes: [V.plane] });
  const coneLen = size * 0.62, r = size * 0.24;
  const cone = new T.Mesh(new T.ConeGeometry(r, coneLen, 4), mat);
  cone.position.y = coneLen * 0.5;
  cone.rotation.x = Math.PI; // apex touches the face at y = 0, base flares outward along +y
  const basePlate = new T.Mesh(new T.CylinderGeometry(r * 1.15, r * 1.15, size * 0.14, 12), new T.MeshBasicMaterial({ color: baseColor, transparent: true, opacity: 1, clippingPlanes: [V.plane] }));
  basePlate.position.y = coneLen + size * 0.07;
  g.add(cone, basePlate);
  g.traverse((o) => { if (o.isMesh) o.renderOrder = 9; }); // drawn after the scope tint, so it stays opaque when its face is scoped
  g.position.copy(pos);
  g.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), outNormal.clone().normalize());
  return g;
}

function faceVerts(data, verts, fid) {
  const seen = new Set(), pts = [], tris = renderTris(data);
  data.face_ids.forEach((f, t) => {
    if (f !== fid) return;
    for (let k = 0; k < 3; k++) {
      const vi = tris[t * 3 + k];
      if (!seen.has(vi)) { seen.add(vi); pts.push([verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2]]); }
    }
  });
  return pts;
}

function buildFaceVertsMap(data, verts) {
  const seenByFace = new Map(), map = new Map();
  const { face_ids: fids } = data, tris = renderTris(data);
  for (let t = 0; t < fids.length; t++) {
    const fid = fids[t];
    if (fid == null || fid < 0) continue;
    let seen = seenByFace.get(fid), pts = map.get(fid);
    if (!seen) { seen = new Set(); pts = []; seenByFace.set(fid, seen); map.set(fid, pts); }
    for (let k = 0; k < 3; k++) {
      const vi = tris[t * 3 + k];
      if (!seen.has(vi)) { seen.add(vi); pts.push([verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2]]); }
    }
  }
  return map;
}

// the longest side of a face's bounding box (0 when the face has no triangles)
function faceSpan(data, verts, fid) {
  const tris = V?.renderTris || data.triangles, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  data.face_ids.forEach((f, t) => {
    if (f !== fid) return;
    for (let k = 0; k < 3; k++) { const vi = tris[t * 3 + k] * 3; for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], verts[vi + a]); hi[a] = Math.max(hi[a], verts[vi + a]); } }
  });
  return lo[0] === Infinity ? 0 : Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
}
function addFaceOverlay(T, bcGroup, data, verts, fid, color, opacity, edgeColor) {
  // verts is the render mesh's (re-split) position buffer, so index it with the render triangles, not the raw ones
  const pos = [], tris = V?.renderTris || data.triangles;
  data.face_ids.forEach((f, t) => {
    if (f !== fid) return;
    for (let k = 0; k < 3; k++) { const vi = tris[t * 3 + k] * 3; pos.push(verts[vi], verts[vi + 1], verts[vi + 2]); }
  });
  if (!pos.length) return;
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  bcGroup.add(new T.Mesh(g, new T.MeshBasicMaterial({ color, transparent: true, opacity, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, clippingPlanes: [V.plane] })));
  if (edgeColor != null) {
    bcGroup.add(new T.LineSegments(new T.EdgesGeometry(g, 20), new T.LineBasicMaterial({ color: edgeColor, clippingPlanes: [V.plane] })));
  }
}

function pickAngularTris(triSamples, ax, center, maxPins, diag) {
  if (!triSamples.length) return [];
  const [u, w] = [0, 1, 2].filter((k) => k !== ax);
  let axMin = Infinity, axMax = -Infinity;
  for (const ts of triSamples) {
    if (ts.c[ax] < axMin) axMin = ts.c[ax];
    if (ts.c[ax] > axMax) axMax = ts.c[ax];
  }
  const midAx = 0.5 * (axMin + axMax);
  const axTol = Math.max(0.5, (axMax - axMin) * 0.35);
  const midBand = triSamples.filter((ts) => Math.abs(ts.c[ax] - midAx) <= axTol);
  const pool = midBand.length >= 3 ? midBand : triSamples;
  const items = pool.map((ts) => ({ ts, ang: Math.atan2(ts.c[w] - center[w], ts.c[u] - center[u]) })).sort((a, b) => a.ang - b.ang);
  // Find largest angular gap to handle faces that wrap across -PI/+PI vs partial arcs (like 180° split cylinders)
  let maxGap = -1, gapIdx = 0;
  for (let i = 0; i < items.length; i++) {
    const next = i + 1 < items.length ? items[i + 1].ang : items[0].ang + 2 * Math.PI;
    const g = next - items[i].ang;
    if (g > maxGap) { maxGap = g; gapIdx = i; }
  }
  const start = (gapIdx + 1) % items.length;
  const ordered = [];
  for (let i = 0; i < items.length; i++) ordered.push(items[(start + i) % items.length]);
  const arcSpan = Math.max(0.1, 2 * Math.PI - maxGap);
  const nPins = Math.max(2, Math.min(maxPins, Math.round((maxPins * arcSpan) / (2 * Math.PI))));
  const chosen = [];
  for (let k = 0; k < nPins; k++) {
    const frac = (k + 0.5) / nPins;
    const idx = Math.min(ordered.length - 1, Math.floor(frac * ordered.length));
    chosen.push(ordered[idx].ts);
  }
  return chosen;
}

function drawFixtureOnFace(T, bcGroup, data, verts, fid, diag, bc = null) {
  const info = faceGeo(fid, verts);
  if (!info) return;
  const isCylBC = !!(bc && bc.cyl);
  const sz = Math.min(diag * 0.039, Math.max(1.5, diag * 0.033)); // 60% of the earlier support pin size
  const pinCol = isCylBC ? 0x14b8a6 : 0x22c55e;
  const baseCol = isCylBC ? 0x0f766e : 0x15803d;
  addFaceOverlay(T, bcGroup, data, verts, fid, pinCol, 0.30, isCylBC ? 0x0d9488 : 0x22c55e);

  if (isCylBC && info.triSamples.length) {
    const ax = 'xyz'.indexOf(bc.cyl.axis);
    const cc = bc.cyl.center || info.centroid;
    const samples = ax >= 0 ? pickAngularTris(info.triSamples, ax, cc, Math.min(8, Math.max(4, Math.floor(info.triSamples.length / 4))), diag) : [info.triSamples[0]];
    for (const ts of samples) {
      bcGroup.add(makeFixturePin(T, new T.Vector3(...ts.c), new T.Vector3(...ts.n), sz, pinCol, baseCol));
    }
    return;
  }

  if (info.curved && info.triSamples.length) {
    if (info.radius && info.radius * 2 < sz * 1.2) {
      bcGroup.add(makeFixturePin(T, new T.Vector3(...info.surfacePoint), new T.Vector3(...info.normal), sz, pinCol, baseCol));
      return;
    }
    const stride = Math.max(1, Math.floor(info.triSamples.length / 4));
    const placed = [];
    for (let i = 0; i < info.triSamples.length && placed.length < 4; i += stride) {
      const ts = info.triSamples[i];
      const p = new T.Vector3(...ts.c);
      if (placed.every((q) => q.distanceTo(p) >= sz * 0.8)) {
        placed.push(p);
        bcGroup.add(makeFixturePin(T, p, new T.Vector3(...ts.n), sz, pinCol, baseCol));
      }
    }
    if (!placed.length) bcGroup.add(makeFixturePin(T, new T.Vector3(...info.surfacePoint), new T.Vector3(...info.normal), sz, pinCol, baseCol));
    return;
  }

  const norm = new T.Vector3(...info.normal).normalize();
  const pts = faceVerts(data, verts, fid);
  const anchors = [new T.Vector3(...info.surfacePoint)];
  if (pts.length) {
    const stride = Math.max(1, Math.floor(pts.length / 4));
    for (let i = 0; i < pts.length && anchors.length < 5; i += stride) {
      const p = new T.Vector3(...pts[i]);
      if (anchors.every((q) => q.distanceTo(p) >= sz * 0.9)) anchors.push(p);
    }
  }
  for (const p of anchors) bcGroup.add(makeFixturePin(T, p, norm, sz, pinCol, baseCol));
}

function matchRegionFaces(reg, data, verts, regions = drawSetup()?.regions, ptsMap = null) {
  if (!reg || !data?.face_ids) return [];
  const pmap = ptsMap || buildFaceVertsMap(data, verts);
  const allFids = [...pmap.keys()];
  const diag = V?.diag || 1;
  const tolDef = diag * 1e-3;

  const evalReg = (r, stack) => {
    if (!r) return new Set();
    if (typeof r === 'string') {
      if (r === 'ALL') return new Set(allFids);
      if (stack.has(r) || !regions?.[r]) return new Set();
      const next = new Set(stack); next.add(r);
      return evalReg(regions[r], next);
    }
    if (Array.isArray(r.faces)) return new Set(r.faces.filter((f) => pmap.has(f)));
    if (r.plane) {
      const ax = 'xyz'.indexOf(r.plane.axis), at = r.plane.at;
      if (ax < 0 || at == null) return new Set();
      const tol = r.tol != null ? Math.max(r.tol, 1e-3) : tolDef;
      return new Set(allFids.filter((fid) => pmap.get(fid).every((p) => Math.abs(p[ax] - at) <= tol)));
    }
    if (r.cylinder) {
      const cyl = r.cylinder, ax = 'xyz'.indexOf(cyl.axis), rad = cyl.radius, c = cyl.center;
      if (ax < 0 || rad == null || !Array.isArray(c) || c.length < 3) return new Set();
      const [u, w] = [0, 1, 2].filter((k) => k !== ax);
      const cu = c[u], cw = c[w];
      const tol = Math.max(r.tol ?? Math.max(0.05, Math.abs(rad) * 0.02), 1e-3);
      return new Set(allFids.filter((fid) => pmap.get(fid).every((p) => {
        const dist = Math.hypot(p[u] - cu, p[w] - cw);
        return cyl.inside ? dist <= rad + tol : Math.abs(dist - rad) <= tol;
      })));
    }
    if (r.box && typeof r.box === 'object') {
      const entries = Object.entries(r.box).map(([k, rng]) => ['xyz'.indexOf(k), rng]).filter(([ai, rng]) => ai >= 0 && Array.isArray(rng) && rng.length === 2);
      if (!entries.length) return new Set();
      const tol = r.tol != null ? Math.max(r.tol, 1e-3) : tolDef;
      return new Set(allFids.filter((fid) => pmap.get(fid).every((p) => entries.every(([ai, [lo, hi]]) => p[ai] >= lo - tol && p[ai] <= hi + tol))));
    }
    if (r.ellipse) {
      const el = r.ellipse, ax = 'xyz'.indexOf(el.axis), ea = el.a, eb = el.b, c = el.center;
      if (ax < 0 || !ea || !eb || !Array.isArray(c) || c.length < 2) return new Set();
      const [u, w] = [0, 1, 2].filter((k) => k !== ax);
      const cu = c.length === 2 ? c[0] : c[u], cw = c.length === 2 ? c[1] : c[w];
      const tol = Math.max(r.tol ?? 0.02, 1e-3);
      return new Set(allFids.filter((fid) => pmap.get(fid).every((p) => {
        const val = ((p[u] - cu) / ea) ** 2 + ((p[w] - cw) / eb) ** 2;
        return el.inside ? val <= 1 + tol : Math.abs(val - 1) <= tol;
      })));
    }
    if (Array.isArray(r.or)) {
      const out = new Set();
      for (const sub of r.or) for (const f of evalReg(sub, stack)) out.add(f);
      return out;
    }
    if (Array.isArray(r.and)) {
      if (!r.and.length) return new Set();
      let cur = evalReg(r.and[0], stack);
      for (let i = 1; i < r.and.length && cur.size; i++) {
        const rhs = evalReg(r.and[i], stack);
        cur = new Set([...cur].filter((f) => rhs.has(f)));
      }
      return cur;
    }
    if (r.not != null) {
      const subs = Array.isArray(r.not) ? r.not : [r.not];
      const excl = new Set();
      for (const sub of subs) for (const f of evalReg(sub, stack)) excl.add(f);
      return new Set(allFids.filter((f) => !excl.has(f)));
    }
    return new Set();
  };

  return [...evalReg(reg, new Set())];
}

function rebuildBCGlyphs() {
  if (!V?.bcGroup || !V.data) return;
  const { T, bcGroup, connGroup, diag, data } = V;
  const fg = V.fastGroup || (V.fastGroup = new T.Group()); // Show fasteners: bolts and pins as solids, own group so the Connections toggle leaves them alone
  if (!fg.parent) V.scene.add(fg);
  for (const grp of [bcGroup, connGroup, fg]) {
    while (grp.children.length) {
      const ch = grp.children[0];
      ch.traverse?.((o) => { o.geometry?.dispose?.(); o.material?.map?.dispose?.(); o.material?.dispose?.(); });
      grp.remove(ch);
    }
  }
  const verts = V.mesh?.geometry?.attributes?.position?.array || data.vertices;
  const baseVerts = V.basePos || data.vertices;
  const ptsMap = buildFaceVertsMap(data, baseVerts);
  const fixedFaces = new Set();
  const arrowLen = diag * 0.114; // 60% of the earlier 0.19 * diag
  faceTags = new Map();
  const tag = (fid, t) => { if (!faceTags.has(fid)) faceTags.set(fid, []); faceTags.get(fid).push(t); };

  // 1) Render fixtures and loads from setup.json when present
  const S = drawSetup();
  if (S) {
    const regs = S.regions || {};
    for (const bc of S.bcs || []) {
      if (!bc?.region || bc.suppressed) continue; // just inserted, no faces yet; a suppressed support is left out of the solve, so it is not drawn
      for (const fid of matchRegionFaces(bc.region, data, baseVerts, regs, ptsMap)) {
        if (!fixedFaces.has(fid)) { fixedFaces.add(fid); const n0 = bcGroup.children.length; drawFixtureOnFace(T, bcGroup, data, verts, fid, diag, bc); markNew(bcGroup, n0, { bcKind: 'support' }); }
        tag(fid, `Fixture (FEA inputs, ${typeof bc.region === 'string' ? bc.region : 'inline region'}${Array.isArray(bc.dofs) ? `, DOFs ${bc.dofs.join(' ')}` : ''})`);
      }
    }
    drawSetupConnections(T, connGroup, data, verts, baseVerts, ptsMap, diag, tag, S, fg);
    for (const lc of S.mesh?.local || []) for (const fid of lc.faces || []) tag(fid, `Local mesh ${fmtLen(lc.size_mm)} ${us().len.u} (FEA inputs)`);
    // every setup load, with its tree node: load/N, or step/J/load/N (bcStep decides which step's loads show)
    const loadRows = S.loads ? S.loads.map((ld, i) => [ld, `load/${i}`, 0])
      : (S.steps || []).flatMap((st, j) => (st.loads || []).map((ld, i) => [ld, `step/${j}/load/${i}`, j]));
    stepLoadFaces = new Map(); // step -> the faces its loads cover, painted by the step and analysis views (showScope)
    for (const [ld, loadId, step] of loadRows) {
      if (!ld?.region || ld.suppressed) continue; // no faces yet (also centrifugal); suppressed loads are not drawn
      const mom = Array.isArray(ld.moment) && ld.moment.length === 3 && ld.moment.some((c) => +c) ? ld.moment.map(Number) : null;
      let momShown = false; // a moment is one arc per load, on its first face
      for (const fid of matchRegionFaces(ld.region, data, baseVerts, regs, ptsMap)) {
        tag(fid, `Load ${ld.type} (FEA inputs, ${typeof ld.region === 'string' ? ld.region : 'inline region'})`);
        const info = faceGeo(fid, verts);
        if (!info) continue;
        if (!stepLoadFaces.has(step)) stepLoadFaces.set(step, new Set());
        stepLoadFaces.get(step).add(fid);
        const p = new T.Vector3(...info.surfacePoint), norm = new T.Vector3(...info.normal).normalize();
        let dir = norm.clone().negate();
        const vec = [ld.vector, ld.force, ld.direction].find((x) => Array.isArray(x) && x.length === 3 && x.some((c) => +c));
        // the loaded face gets the deep-red tint as a selected Load (LOAD_PALETTE.tint at tintSel), tagged like its arrow so it shows with it
        const n0 = bcGroup.children.length;
        addFaceOverlay(T, bcGroup, data, verts, fid, FM.LOAD_PALETTE.tint, FM.LOAD_PALETTE.tintSel, null);
        markNew(bcGroup, n0, { bcKind: 'load', loadId, step });
        for (const o of bcGroup.children.slice(n0)) if (o.isMesh) { o.material.polygonOffsetFactor = -4; o.material.polygonOffsetUnits = -4; } // a face seen edge-on wins the depth test against the body only with the scope's offset
        if (mom && !momShown) { // the ring is ~4% of the part's diagonal (60% of the earlier 7%), and never wider than its face
          const span = faceSpan(data, verts, fid);
          addMomentArc(T, bcGroup, p, norm, mom, arrowLen, fid, loadId, step, span > 0 ? Math.min(0.042 * diag, 0.4 * span) : 0.042 * diag);
          momShown = true;
        }
        if (mom && !vec) continue; // a moment-only load: its arc is the whole glyph
        if (vec) {
          const v = new T.Vector3(...vec.map(Number));
          if (v.lengthSq() > 0) dir = v.normalize();
        } else if ((ld.type === 'pressure' && (ld.p_MPa < 0 || ld.value < 0)) || ld.type === 'suction') dir = norm.clone();
        addLoadArrow(T, bcGroup, p, dir, norm, arrowLen, fid, loadId, step);
      }
    }
  }

  // 2) Render anchored Notes (loads, fixtures, geometry regions, free-text pins)
  for (const n of lastNotes) {
    if (Array.isArray(n.anchor?.point) && n.anchor.point.length === 3) {
      const pin = new T.Mesh(new T.SphereGeometry(diag * 0.018, 12, 12), new T.MeshBasicMaterial({ color: 0x0284c7, clippingPlanes: [V.plane] }));
      pin.position.set(Number(n.anchor.point[0]), Number(n.anchor.point[1]), Number(n.anchor.point[2]));
      bcGroup.add(pin);
      continue;
    }
    const fid = n.anchor?.face;
    if (fid == null || fid < 0) continue;
    const info = faceGeo(fid, verts);
    if (!info) continue;
    const p = new T.Vector3(...info.surfacePoint);
    const norm = new T.Vector3(...info.normal).normalize();
    const txt = String(n.text || '');
    const m = txt.match(TAG_RE);
    tag(fid, m ? `${m[1]} · ${m[2]} (${n.id})` : `Note ${n.id}`);
    if (m && ['Load', 'Fixture', 'Geometry', 'Connection', 'Mesh'].includes(m[1])) {
      const [, cat, sub, rest] = m;
      if (cat === 'Load') {
        let dir = norm.clone().negate();
        if (/outward|suction/i.test(rest)) dir = norm.clone();
        const vm = rest.match(/\[([-\d.eE+]+),\s*([-\d.eE+]+),\s*([-\d.eE+]+)\]/);
        if (vm) {
          const v = new T.Vector3(+vm[1], +vm[2], +vm[3]);
          if (v.lengthSq() > 0) dir = v.normalize();
        }
        const n0 = bcGroup.children.length;
        const na = makeSolidArrow(T, dir, p, arrowLen, LOAD_COL);
        na.traverse((o) => { if (o.isMesh) o.renderOrder = 9; });
        bcGroup.add(na);
        addFaceOverlay(T, bcGroup, data, verts, fid, FM.LOAD_PALETTE.tint, FM.LOAD_PALETTE.tintNote, FM.LOAD_PALETTE.tint);
        markNew(bcGroup, n0, { bcKind: 'load' }); // a note's load: no tree node, so it shows with the analysis node only
      } else if (cat === 'Fixture') {
        if (!fixedFaces.has(fid)) { fixedFaces.add(fid); const n0 = bcGroup.children.length; drawFixtureOnFace(T, bcGroup, data, verts, fid, diag); markNew(bcGroup, n0, { bcKind: 'support' }); }
      } else if (cat === 'Geometry') {
        const col = /keep-out/i.test(sub) ? 0xea580c : /exclude/i.test(sub) ? 0x64748b : 0x0284c7;
        addFaceOverlay(T, bcGroup, data, verts, fid, col, 0.30, col);
      } else if (cat === 'Connection') {
        const col = CONN_COL[sub.toLowerCase()] || 0x9333ea;
        addFaceOverlay(T, connGroup, data, verts, fid, col, 0.5, col);
        const pm = rest.match(/Face (\d+)/), other = pm ? faceGeo(+pm[1], verts) : null;
        if (other) {
          addFaceOverlay(T, connGroup, data, verts, +pm[1], col, 0.5, col);
          tag(+pm[1], `Connection · ${sub} with Face ${fid} (${n.id})`);
          addConnLink(T, connGroup, p, new T.Vector3(...other.surfacePoint), col, diag, sub === 'Bolt');
        }
      } else if (cat === 'Mesh') {
        addFaceOverlay(T, bcGroup, data, verts, fid, 0x0d9488, 0.30, 0x0d9488);
      }
    } else {
      const pin = new T.Mesh(new T.SphereGeometry(diag * 0.018, 12, 12), new T.MeshBasicMaterial({ color: 0x0284c7, clippingPlanes: [V.plane] }));
      pin.position.copy(p).addScaledVector(norm, diag * 0.025);
      pin.userData.noteFace = fid; pin.visible = picked === fid; // shown only once its face is picked
      bcGroup.add(pin);
    }
  }
  syncBCVisible();
  paintFasteners();
  applyConnMode(); // also redraws
}

const CONN_COL = { bonded: 0x9333ea, contact: 0xea580c, bolt: 0x0891b2, pin: 0xdb2777 };

// Link between two connection ends: dashed line (solid for a bolt) with a dot at each end
function addConnLink(T, g, p, q, col, diag, solid) {
  const geo = new T.BufferGeometry().setFromPoints([p, q]);
  const ln = new T.Line(geo, solid
    ? new T.LineBasicMaterial({ color: col, depthTest: false, linewidth: 2 })
    : new T.LineDashedMaterial({ color: col, dashSize: diag * 0.02, gapSize: diag * 0.012, depthTest: false }));
  ln.computeLineDistances(); ln.renderOrder = 8; g.add(ln);
  for (const e of [p, q]) {
    const d = new T.Mesh(new T.SphereGeometry(diag * 0.012, 10, 10), new T.MeshBasicMaterial({ color: col, depthTest: false }));
    d.position.copy(e); d.renderOrder = 9; g.add(d);
  }
}

// Setup connections: both ends tinted by type, plus a link between the end centroids.
// Part faces match by CAD face id; Mating Part regions (`body`) match by triangle, since their faces have no id.
function drawSetupConnections(T, g, data, verts, baseVerts, ptsMap, diag, tag, S = drawSetup(), fg = null) {
  const regions = S.regions || {}, bodies = data.bodies || [], tb = data.tri_body || [];
  const bodyOf = (r, seen = new Set()) => {
    if (typeof r === 'string') { if (seen.has(r)) return 'PART'; seen.add(r); return bodyOf(regions[r], seen); }
    return r?.body || 'PART';
  };
  const triMaps = {};
  const end = (r) => {
    const b = bodyOf(r), pts = [], fids = [], tris = [];
    const bi = b === 'PART' || b === '*' ? -1 : bodies.indexOf(b);
    if (bi < 0) {
      for (const fid of matchRegionFaces(r, data, baseVerts, regions, ptsMap)) { fids.push(fid); pts.push(...(ptsMap.get(fid) || [])); }
      if (!fids.length) { // a seat cut from a large face (plane AND circle) matches no whole face: match its triangles instead
        if (!triMaps.all) {
          const m = new Map(), n = renderTris(data).length / 3;
          for (let t = 0; t < n; t++) m.set(t, [0, 1, 2].map((k) => { const vi = renderTris(data)[t * 3 + k] * 3; return [baseVerts[vi], baseVerts[vi + 1], baseVerts[vi + 2]]; }));
          triMaps.all = m;
        }
        for (const t of matchRegionFaces(r, { face_ids: [0] }, baseVerts, regions, triMaps.all)) { tris.push(t); pts.push(...triMaps.all.get(t)); }
      }
    } else {
      if (!triMaps[bi]) {
        const m = new Map();
        for (let t = 0; t < tb.length; t++) if (tb[t] === bi) m.set(t, [0, 1, 2].map((k) => { const vi = renderTris(data)[t * 3 + k] * 3; return [baseVerts[vi], baseVerts[vi + 1], baseVerts[vi + 2]]; }));
        triMaps[bi] = m;
      }
      const m = triMaps[bi];
      for (const t of matchRegionFaces(r, { face_ids: [0] }, baseVerts, regions, m)) { tris.push(t); pts.push(...m.get(t)); }
    }
    const c = pts.length ? pts.reduce((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0]).map((x) => x / pts.length) : null;
    return { fids, tris, c, pts };
  };
  const conns = S.connections || [];
  for (let i = 0; i < conns.length; i++) {
    const c = conns[i];
    if (!c || c.suppressed) continue;
    const col = CONN_COL[c.type] || 0x9333ea;
    const cs = [], ends = [];
    for (const r of (c.type === 'bolt' ? [c.head, c.thread] : [c.a, c.b])) {
      if (!r) continue;
      const e = end(r);
      ends.push(e);
      for (const fid of e.fids) {
        addFaceOverlay(T, g, data, verts, fid, col, 0.5, col);
        tag(fid, `Connection ${c.type} ${c.name || ''} (FEA inputs, ${typeof r === 'string' ? r : 'inline region'})`);
      }
      if (e.tris.length) addTriOverlay(T, g, data, verts, e.tris, col);
      if (e.c) cs.push(new T.Vector3(...e.c));
    }
    if (cs.length === 2) addConnLink(T, g, cs[0], cs[1], col, diag, c.type === 'bolt');
    if (fg && cs.length === 2) addFastener(T, fg, c, ends, cs, i);
  }
}

// Show fasteners: a bolt or pin drawn as plain steel solids along the line between its two end centroids (the hole axis).
// Bolt: head (1.6 d across, 0.7 d high) on the head seat, shank of d through the grip, hex nut (0.8 d high) on the nut seat.
// Pin: one cylinder of the pin's diameter, taken from its end faces' distance to that axis (a pin has no d_mm).
function addFastener(T, fg, c, ends, cs, i) {
  const axis = new T.Vector3().subVectors(cs[1], cs[0]), L = axis.length();
  if (!(L > 1e-9)) return;
  const ax = axis.clone().normalize();
  const mat = new T.MeshPhongMaterial({ color: FM.LOAD_PALETTE.body, specular: 0x777777, shininess: 40, clippingPlanes: [V.plane] });
  const part = (geo, origin, dir, len) => {
    const m = new T.Mesh(geo, mat);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir);
    m.position.copy(origin).addScaledVector(dir, len / 2);
    m.userData.fastener = true; m.userData.connNode = `conn/${i}`;
    fg.add(m);
  };
  if (c.type === 'bolt') {
    const d = +c.d_mm;
    if (!(d > 0)) return;
    part(new T.CylinderGeometry(0.8 * d, 0.8 * d, 0.7 * d, 24), cs[0], ax.clone().negate(), 0.7 * d); // head, on the head seat, away from the nut
    part(new T.CylinderGeometry(d / 2, d / 2, L, 16), cs[0], ax, L);                                    // shank through the grip
    part(new T.CylinderGeometry(0.8 * d, 0.8 * d, 0.8 * d, 6), cs[1], ax, 0.8 * d);                     // hex nut, on the nut seat
  } else if (c.type === 'pin') {
    const pts = ends.flatMap((e) => e.pts || []);
    if (!pts.length) return;
    let sum = 0;
    for (const p of pts) {
      const v = new T.Vector3(...p).sub(cs[0]);
      sum += v.clone().addScaledVector(ax, -v.dot(ax)).length();
    }
    const r = sum / pts.length;
    if (!(r > 0)) return;
    part(new T.CylinderGeometry(r, r, L, 24), cs[0], ax, L);
  }
}

function addTriOverlay(T, g, data, verts, tris, col) {
  const pos = [];
  for (const t of tris) for (let k = 0; k < 3; k++) { const vi = renderTris(data)[t * 3 + k] * 3; pos.push(verts[vi], verts[vi + 1], verts[vi + 2]); }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.add(new T.Mesh(geo, new T.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.5, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, clippingPlanes: [V.plane] })));
  g.add(new T.LineSegments(new T.EdgesGeometry(geo, 20), new T.LineBasicMaterial({ color: col, clippingPlanes: [V.plane] })));
}

function applyBodies() {
  if (!V?.mesh || !V.data?.bodies || V.data.bodies.length < 2) return;
  const { T, data } = V;
  const tris = V.renderTris || data.triangles, tb = data.tri_body || [];
  const solidIdx = [], ghostIdx = [];
  for (let t = 0; t < tb.length; t++) {
    const mode = bodyModes[tb[t]] || 'show';
    if (mode === 'hide') continue;
    const dst = mode === 'ghost' ? ghostIdx : solidIdx;
    dst.push(tris[t * 3], tris[t * 3 + 1], tris[t * 3 + 2]);
  }
  V.mesh.geometry.setIndex(solidIdx);
  if (V.ghostMesh) { V.scene.remove(V.ghostMesh); V.ghostMesh.geometry.dispose(); V.ghostMesh = null; }
  if (ghostIdx.length) {
    const gg = new T.BufferGeometry();
    gg.setAttribute('position', V.mesh.geometry.attributes.position);
    gg.setIndex(ghostIdx);
    V.ghostMesh = new T.Mesh(gg, new T.MeshPhongMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.22, depthWrite: false, side: T.DoubleSide, clippingPlanes: [V.plane] }));
    V.scene.add(V.ghostMesh);
  }
  syncWirePositions(V, V.deformK || 0);
  V.draw();
}

function renderBodiesUI(bodies) {
  const wrap = $('vbodies-wrap'), host = $('vbodies');
  if (!bodies || bodies.length < 2) { wrap.classList.add('hide'); host.innerHTML = ''; return; }
  wrap.classList.remove('hide');
  bodyModes = {};
  bodies.forEach((_, i) => (bodyModes[i] = 'show'));
  host.innerHTML = bodies.map((nm, i) => `<label class="vbody-row"><span>${esc(nm)}</span><select class="sm" data-body="${i}" aria-label="${esc(nm)}: show, ghost or hide"><option value="show">Show</option><option value="ghost">Ghost</option><option value="hide">Hide</option></select></label>`).join('');
  host.querySelectorAll('[data-body]').forEach((sel) => sel.addEventListener('change', () => {
    bodyModes[+sel.dataset.body] = sel.value;
    applyBodies();
  }));
}

function splitByFace(data) {
  const V0 = data.vertices, T0 = data.triangles, fids = data.face_ids || [], tb = data.tri_body || [];
  const nOrig = V0.length / 3, nTri = T0.length / 3;
  const origToRender = new Uint32Array(nOrig);
  const map = new Map();
  const pos = [], vertSrc = [], tris = new Uint32Array(T0.length);
  for (let t = 0; t < nTri; t++) {
    const b = tb.length ? tb[t] : 0;
    let fid = fids.length ? fids[t] : -1;
    if (fid < 0) {
      // Mating parts have fid=-1: separate flat faces from curved walls by normal bucket so rims stay crisp
      const i0 = T0[t * 3] * 3, i1 = T0[t * 3 + 1] * 3, i2 = T0[t * 3 + 2] * 3;
      const ax = V0[i1] - V0[i0], ay = V0[i1 + 1] - V0[i0 + 1], az = V0[i1 + 2] - V0[i0 + 2];
      const bx = V0[i2] - V0[i0], by = V0[i2 + 1] - V0[i0 + 1], bz = V0[i2 + 2] - V0[i0 + 2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const ux = nx / nl, uy = ny / nl, uz = nz / nl;
      fid = Math.abs(uz) > 0.85 ? (uz > 0 ? -2 : -3) : Math.abs(ux) > 0.85 ? (ux > 0 ? -4 : -5) : Math.abs(uy) > 0.85 ? (uy > 0 ? -6 : -7) : -1;
    }
    const foff = fid + 16, numOk = b >= 0 && b < 256 && foff >= 0 && foff < 65536 && nOrig < 1e7;
    const bf = numOk ? (foff * 256 + b) : 0;
    for (let k = 0; k < 3; k++) {
      const ov = T0[t * 3 + k];
      const key = numOk ? (ov * 16777216 + bf) : `${ov}_${b}_${fid}`;
      let rv = map.get(key);
      if (rv === undefined) {
        rv = vertSrc.length;
        map.set(key, rv);
        vertSrc.push(ov);
        origToRender[ov] = rv;
        pos.push(V0[ov * 3], V0[ov * 3 + 1], V0[ov * 3 + 2]);
      }
      tris[t * 3 + k] = rv;
    }
  }
  return { pos: new Float32Array(pos), tris, vertSrc: new Uint32Array(vertSrc), origToRender };
}

function buildWireIdx(tris) {
  const seen = new Set(), out = [];
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const lo = u < v ? u : v, hi = u < v ? v : u, k = lo * 1e7 + hi;
      if (!seen.has(k)) { seen.add(k); out.push(lo, hi); }
    }
  }
  return new Uint32Array(out);
}

function syncWirePositions(s, k = 0) {
  if (!s.wireframe) return;
  if (s.meshBasePos && s.meshEdges) {
    const mb = s.meshBasePos, md = s.meshDisp, me = s.meshEdges, meb = s.meshEdgeBody;
    const wp = s.wireframe.geometry.attributes.position.array;
    const nSeg = me.length / 2;
    let out = 0;
    for (let e = 0; e < nSeg; e++) {
      if (meb && (bodyModes[meb[e]] || 'show') === 'hide') continue;
      for (let j = 0; j < 2; j++) {
        const vi = me[e * 2 + j] * 3;
        wp[out++] = mb[vi] + (k && md ? md[vi] * k : 0);
        wp[out++] = mb[vi + 1] + (k && md ? md[vi + 1] * k : 0);
        wp[out++] = mb[vi + 2] + (k && md ? md[vi + 2] * k : 0);
      }
    }
    s.wireframe.geometry.setDrawRange(0, out / 3);
    s.wireframe.geometry.attributes.position.needsUpdate = true;
    return;
  }
  if (!s.wireIdx) return;
  const pos = s.mesh.geometry.attributes.position.array;
  const wp = s.wireframe.geometry.attributes.position.array;
  const idx = s.wireIdx;
  for (let i = 0; i < idx.length; i++) {
    const vi = idx[i] * 3, oi = i * 3;
    wp[oi] = pos[vi]; wp[oi + 1] = pos[vi + 1]; wp[oi + 2] = pos[vi + 2];
  }
  s.wireframe.geometry.attributes.position.needsUpdate = true;
}

function applyDeform(phase = 1, isAnimFrame = false) {
  const s = V; if (!s?.mesh || !s.basePos) return;
  const posAttr = s.mesh.geometry.attributes.position, arr = posAttr.array, baseP = s.basePos;
  const f = s.data.fields || {};
  const ux = f.ux, uy = f.uy, uz = f.uz;
  const k = deformOn ? (deformMode === 'true' ? 1 : deformScale * s.autoScale) * phase : 0;
  s.deformK = k;
  const n = baseP.length / 3;
  const vs = s.vertSrc;
  if (k === 0) {
    arr.set(baseP);
  } else {
    for (let i = 0; i < n; i++) {
      const oi = vs ? vs[i] : i;
      arr[i * 3] = baseP[i * 3] + (ux ? ux[oi] * k : 0);
      arr[i * 3 + 1] = baseP[i * 3 + 1] + (uy ? uy[oi] * k : 0);
      arr[i * 3 + 2] = baseP[i * 3 + 2] + (uz ? uz[oi] * k : 0);
    }
  }
  posAttr.needsUpdate = true;
  if (!isAnimFrame) {
    s.mesh.geometry.computeVertexNormals();
    s.mesh.geometry.computeBoundingSphere();
  }
  syncWirePositions(s, k);
  if (s.edges) {
    if (isAnimFrame) {
      s.edges.visible = false;
    } else {
      s.scene.remove(s.edges); s.edges.geometry.dispose();
      s.edges = new s.T.LineSegments(new s.T.EdgesGeometry(s.mesh.geometry, 35), new s.T.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.28, clippingPlanes: [s.plane] }));
      s.edges.visible = !showMesh;
      s.scene.add(s.edges);
    }
  }
  if (s.ghost) s.ghost.visible = deformOn && showGhost;
  if (picked != null) updateOverlayGeom(s, picked);
  if (!isAnimFrame) rebuildBCGlyphs();
  s.draw();
}

function buildMesh(T, data) {
  const s = V;
  if (s.mesh) { s.scene.remove(s.mesh); s.mesh.geometry.dispose(); }
  if (s.ghostMesh) { s.scene.remove(s.ghostMesh); s.ghostMesh.geometry.dispose(); s.ghostMesh = null; }
  if (s.edges) { s.scene.remove(s.edges); s.edges.geometry.dispose(); s.edges = null; }
  if (s.wireframe) { s.scene.remove(s.wireframe); s.wireframe.geometry.dispose(); s.wireframe = null; }
  if (s.ghost) { s.scene.remove(s.ghost); s.ghost.geometry.dispose(); s.ghost = null; }
  if (s.overlay) { s.scene.remove(s.overlay); s.overlay.geometry.dispose(); s.overlay = null; }
  clearMeasure();
  s.data = data;
  s.deformK = 0;
  s.nBodies = data.tri_body?.length ? new Set(data.tri_body).size : 1; // more than one body means the footer size is the assembly
  const split = splitByFace(data);
  s.basePos = split.pos;
  s.renderTris = split.tris;
  s.vertSrc = split.vertSrc;
  s.origToRender = split.origToRender;
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(s.basePos), 3));
  g.setAttribute('color', new T.Float32BufferAttribute(new Float32Array(s.basePos.length), 3));
  g.setIndex(new T.BufferAttribute(s.renderTris, 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  s.bbox = g.boundingBox;
  // excluded stress zones are painted grey in the vertex colours (recolor), so no shader hack or per-fragment threshold draws stripes
  const mat = new T.MeshPhongMaterial({ vertexColors: true, flatShading: false, side: T.DoubleSide, clippingPlanes: [s.plane], shininess: 24, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  s.mesh = new T.Mesh(g, mat);
  s.scene.add(s.mesh);

  const hasFeaWire = !!(data.mesh_vertices?.length && data.mesh_edges?.length);
  s.hasFeaMesh = hasFeaWire;
  const meshOn = showMesh && (!meshNodeOn || hasFeaWire);
  if (!userToggledMesh) {
    showMesh = false; // clean contour by default, like Ansys/SOLIDWORKS; Display > Mesh turns it on
    $('vmesh').setAttribute('aria-pressed', String(showMesh));
  }

  const eg = new T.EdgesGeometry(g, 35);
  s.edges = new T.LineSegments(eg, new T.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.28, clippingPlanes: [s.plane] }));
  s.edges.visible = !meshOn;
  s.scene.add(s.edges);

  s.ghost = new T.LineSegments(eg.clone(), new T.LineBasicMaterial({ color: 0x64748b, transparent: true, opacity: 0.38, clippingPlanes: [s.plane] }));
  s.ghost.visible = false;
  s.scene.add(s.ghost);

  if (hasFeaWire) {
    s.meshBasePos = new Float32Array(data.mesh_vertices);
    s.meshEdges = data.mesh_edges;
    s.meshEdgeBody = data.mesh_edge_body || null;
    s.meshDisp = data.mesh_disp || null;
    s.wireIdx = null;
    const wg = new T.BufferGeometry();
    wg.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(s.meshEdges.length * 3), 3));
    s.wireframe = new T.LineSegments(wg, new T.LineBasicMaterial({ color: 0x05080f, transparent: true, opacity: 0.85, clippingPlanes: [s.plane] }));
  } else {
    s.meshBasePos = null; s.meshEdges = null; s.meshEdgeBody = null; s.meshDisp = null;
    s.wireIdx = buildWireIdx(s.renderTris);
    const wg = new T.BufferGeometry();
    wg.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(s.wireIdx.length * 3), 3));
    s.wireframe = new T.LineSegments(wg, new T.LineBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.52, clippingPlanes: [s.plane] }));
  }
  s.wireframe.visible = meshOn;
  s.scene.add(s.wireframe);
  syncWirePositions(s, 0);

  const c = s.bbox.getCenter(new T.Vector3()), size = s.bbox.getSize(new T.Vector3()).length() || 1;
  s.diag = size;
  // Soft contact shadow: radial-gradient disc just under the model (Z is up). Not pickable, ignored by raycasts.
  if (s.ground) { s.scene.remove(s.ground); s.ground.geometry.dispose(); s.ground.material.map.dispose(); s.ground.material.dispose(); }
  { const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const cx = cv.getContext('2d'), gr = cx.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.28)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = gr; cx.fillRect(0, 0, 128, 128);
    const gm = new T.Mesh(new T.PlaneGeometry(size * 1.5, size * 1.5), new T.MeshBasicMaterial({ map: new T.CanvasTexture(cv), transparent: true, depthWrite: false, clippingPlanes: [] }));
    gm.position.set(c.x, c.y, s.bbox.min.z - size * 0.002); gm.renderOrder = -1; gm.raycast = () => {}; gm.name = 'ground-shadow';
    s.ground = gm; s.scene.add(gm); }
  s.dimMM = s.bbox.getSize(new T.Vector3()).toArray();
  s.controls.target.copy(c);
  s.camera.position.copy(c).add(new T.Vector3(0.9, -1.1, 0.8).normalize().multiplyScalar(size * 1.7));
  s.perspCam.near = size / 100; s.perspCam.far = size * 20; s.perspCam.updateProjectionMatrix();
  s.controls.minDistance = size / 1000; s.controls.maxDistance = size * 30;
  if (isOrtho) syncOrthoFrustum();
  s.controls.update();
  s.home = { pos: s.camera.position.clone(), target: s.controls.target.clone() };

  // displacement info for Deform button
  const fl = data.fields || {};
  let maxU = 0;
  const nv = data.vertices.length / 3;
  if (fl.ux || fl.uy || fl.uz) {
    for (let i = 0; i < nv; i++) {
      const m = Math.hypot(fl.ux?.[i] || 0, fl.uy?.[i] || 0, fl.uz?.[i] || 0);
      if (m > maxU) maxU = m;
    }
  }
  s.maxU = maxU;
  s.autoScale = maxU > 1e-12 ? (0.12 * size) / maxU : 1;
  const canDeform = maxU > 1e-12;
  $('vdeform').disabled = !canDeform;
  if (!canDeform && deformOn) { deformOn = false; stopAnim(); }
  syncDeformUI();

  // step / mode dropdown
  const steps = data.steps || [];
  if (steps.length > 1) {
    $('vstepwrap').classList.remove('hide');
    // engine labels "Mode 1 (bf 20.5)" / "Mode 1 (363.3 Hz)" read "Mode 1 · buckling factor 20.5" / "Mode 1 · 363.3 Hz"
    const stepWords = (l) => String(l ?? '').replace(/\s*\(bf\s*([^)]+)\)/i, ' · buckling factor $1').replace(/\s*\(([\d.]+\s*Hz)\)/i, ' · $1');
    $('vstep').innerHTML = steps.map((st) => `<option value="${esc(st.id)}" title="${esc(st.label)}">${esc(stepWords(st.label))}</option>`).join('');
    $('vstep').value = vizTag;
    bcStep = Math.max(0, $('vstep').selectedIndex);   // the dropdown's step is the current step (first step when the view is not a step's)
  } else {
    $('vstepwrap').classList.add('hide');
  }

  // field select
  const names = Object.keys(FIELDS).filter((k) => data.fields?.[k]);
  const prev = $('field').value;
  const isTopo = vizTag === 'topo' || vizTag?.startsWith('topo--');
  const isMode = data.mode != null;
  // every solved part opens on the same field (the first: von Mises); a field the user picked on this part is remembered per part
  if (!isTopo && !isMode && !userField && !prefField) { try { const k = localStorage.getItem('fea-field:' + P); if (k && names.includes(k)) prefField = k; } catch {} }
  if (!isTopo && !isMode && prev && prev !== 'none' && !prefField && names.includes(prev)) prefField = prev;
  $('field').innerHTML = names.map((k) => `<option value="${k}">${esc(isMode && k === 'umag' ? 'Mode shape' : FIELDS[k])}</option>`).join('') + '<option value="none">None</option>';
  let chosen;
  if (prefField && names.includes(prefField)) chosen = prefField;
  else if (names.includes(prev)) chosen = prev;
  else chosen = names[0] || 'none';
  // stale result and no plain-geometry view: show uncoloured geometry, never the old stress plot
  if (isStale && !isMode && !viewMap.has('cad')) chosen = 'none';
  if (!isTopo && !isMode && chosen !== 'none' && !prefField) prefField = chosen;
  if (chosen !== prev) resetLegendRange();
  $('field').value = chosen;
  $('field').disabled = false;
  // nothing to colour by (geometry only, or a previous revision's stress that must not be shown): hide the control
  $('field').closest('.rfield').classList.toggle('hide', !names.length || (isStale && !isMode && !viewMap.has('cad')));

  const ids = [...new Set(data.face_ids)].filter((f) => f >= 0).sort((a, b) => a - b);
  $('face').innerHTML = '<option value="">none</option>' + ids.map((f) => `<option value="${f}">Face ${f}</option>`).join('');
  $('face').disabled = ids.length === 0;
  ['vmesh', 'vpins', 'vbcs', 'vconn', 'vfast', 'vprobe-btn', 'vprobe-hud', 'vmeas-btn', 'vdisp-btn'].forEach((id) => ($(id).disabled = false));
  syncMeshBtn();

  renderBodiesUI(data.bodies);
  updateVMeta();
  recolor();
  updatePlane();
  if (deformOn) applyDeform(1);
  else rebuildBCGlyphs();
  if (picked != null) { const keep = [...selFaces].filter((f) => ids.includes(f)); if (!keep.length) clearPick(); else { selFaces = new Set(keep); pickFace(s, ids.includes(picked) ? picked : keep[keep.length - 1], false, true); if (!selFaces.has(picked)) selFaces.add(picked); } }
  window.dispatchEvent(new Event('feaviewerbuilt')); // fea.js re-runs its scope for the tree selection (the step tint follows the #vstep step)
}

function recolor() {
  syncBCVisible();
  const s = V; if (!s || !s.mesh) return;
  const f = $('field').value, d = s.data, col = s.mesh.geometry.attributes.color, arr = col.array;
  const vals = d.fields?.[f];
  rampRev = isSfF(f);
  const ex = new Set(d.excluded || []);
  const isMode = d.mode != null;
  const isModeDisp = isMode && (f === 'umag' || f === 'ux' || f === 'uy' || f === 'uz');
  const lkind = isModeDisp ? '' : (LEG[f]?.[1] || ''), lunit = lkind ? us()[lkind].u : '';
  // the engine's mode_local flag for this mode: the legend says the mode is local and the pin marks it
  const localMode = isModeDisp ? (window.__feaBundle?.results?.levels?.fine?.plausibility || []).find((p) => p.code === 'mode_local' && p.mode === d.mode) : null;
  let lo = 0, hi = 1;
  if (vals) { [lo, hi] = d.ranges?.[f] || [Math.min(...vals), Math.max(...vals)]; }
  // Default range: the true field extremes (viz.py gives node extremes for mises and sf, the numbers job_results and the
  // report print). No percentile clip: a clipped legend showed 30.01 MPa where the report said 39.82 (Brake 9, Bolt 2, Rocker 19).
  // A manual Legend range still overrides.
  let clipped = false;
  const useLo = rangeMin != null ? (lkind ? toSI(rangeMin, lkind) : rangeMin) : lo;
  const useHi = rangeMax != null ? (lkind ? toSI(rangeMax, lkind) : rangeMax) : hi;
  clipped = clipped && rangeMin == null && rangeMax == null;
  // the top value of the field beside Color by (the same number as the legend's top tick)
  const fmx = $('fieldmax'); if (fmx) fmx.textContent = vals && Number.isFinite(useHi) ? `Max ${lkind ? `${fmt(conv(useHi, lkind))} ${us()[lkind].u}` : fmt(useHi)}` : '';   // plain text: the output is set as textContent, so no unit markup

  // Determine SF cutoff data (direct sf field, or derived from mises + results.sf)
  const sfReq = lastResults?.sf?.required ?? lastBriefObj?.sf_required ?? 1.5;
  const sfArr = d.fields?.sf;
  let vmLimit = null;
  if (!sfArr && d.fields?.mises && lastResults?.sf?.value) {
    const maxVm = d.ranges?.mises?.[1] || Math.max(...d.fields.mises);
    vmLimit = (maxVm * lastResults.sf.value) / sfReq;
  }
  const canCut = sfCutoff && !!(sfArr || (f === 'mises' && vmLimit != null));

  let iMax = null, vMax = -Infinity, iMin = null, vMin = Infinity;
  const nOrig = d.vertices.length / 3;
  // one value everywhere: an SF field at its display cap takes the top ('10 or more') colour, as fine-sf.png does; any other flat field sits mid-scale
  const sfCapped = isSfF(f) && !(useHi > useLo) && useLo >= 9.999, flatT = sfCapped ? 1 : 0.5;
  const origRgb = new Float32Array(nOrig * 3);
  for (let i = 0; i < nOrig; i++) {
    let rgb = [0.55, 0.65, 0.75];
    if (vals) {
      if (!ex.has(i)) {
        if (vals[i] > vMax) { vMax = vals[i]; iMax = i; }
        if (vals[i] < vMin) { vMin = vals[i]; iMin = i; }
      }
      if (canCut) {
        const fail = sfArr ? sfArr[i] < sfReq : vals[i] > vmLimit;
        rgb = cutRgb(fail);
      } else {
        rgb = cmap(useHi > useLo ? (vals[i] - useLo) / (useHi - useLo) : flatT);
      }
      if (ex.has(i)) rgb = [0.55, 0.55, 0.55]; // excluded zone: plain grey, per vertex
    }
    origRgb[i * 3] = rgb[0]; origRgb[i * 3 + 1] = rgb[1]; origRgb[i * 3 + 2] = rgb[2];
  }
  const vs = s.vertSrc;
  if (vs) {
    for (let r = 0; r < vs.length; r++) {
      const o = vs[r] * 3;
      arr[r * 3] = origRgb[o]; arr[r * 3 + 1] = origRgb[o + 1]; arr[r * 3 + 2] = origRgb[o + 2];
    }
  } else {
    arr.set(origRgb);
  }
  if (vals && iMax == null) {
    for (let i = 0; i < nOrig; i++) {
      if (vals[i] > vMax) { vMax = vals[i]; iMax = i; }
      if (vals[i] < vMin) { vMin = vals[i]; iMin = i; }
    }
  }
  // the Min pin reads the legend's number: the node minimum (viz.py extremes, the report's number). The surface vertices only
  // blend neighbouring nodes, so their lowest value stops short of it (2.49 against 2.26); the pin goes to that node's place
  const nodeMin = d.extremes?.[f]?.min;
  if (vals && rangeMin == null && lo != null && Array.isArray(nodeMin?.xyz) && nodeMin.xyz.length === 3) {
    let best = Infinity, near = null;
    for (let i = 0; i < nOrig; i++) {
      const q = (d.vertices[i * 3] - nodeMin.xyz[0]) ** 2 + (d.vertices[i * 3 + 1] - nodeMin.xyz[1]) ** 2 + (d.vertices[i * 3 + 2] - nodeMin.xyz[2]) ** 2;
      if (q < best) { best = q; near = i; }
    }
    if (near != null) { iMin = near; vMin = lo; }
  }
  // the Max pin shows the verdict stress when the contour agrees with it within 5%, so pin and Details peak row read the same number
  // Peak pin = the verdict stress, placed at the verdict point (nearest mesh vertex to its xyz); with no xyz (or none on this mesh) it sits on the highest non-excluded node, since the verdict is taken outside excluded zones
  const pinVs = window.__feaBundle?.results?.sf?.stress_MPa, vxyz = window.__feaBundle?.results?.sf?.at?.xyz;
  let iPeak = null;
  if (vals && f === 'mises' && pinVs > 0) {
    let best = Infinity, near = null;
    if (Array.isArray(vxyz)) {
      for (let i = 0; i < nOrig; i++) {
        const q = (d.vertices[i * 3] - vxyz[0]) ** 2 + (d.vertices[i * 3 + 1] - vxyz[1]) ** 2 + (d.vertices[i * 3 + 2] - vxyz[2]) ** 2;
        if (q < best) { best = q; near = i; }
      }
    }
    if (near != null && Math.sqrt(best) <= 0.05 * (s.diag || 1)) iPeak = near;
    else for (let i = 0; i < nOrig; i++) if (!ex.has(i) && (iPeak == null || vals[i] > vals[iPeak])) iPeak = i;
  }
  // a mode shape: its peak is pinned, so a mode carried by a few nodes (all of the part in the 0 colour) still shows where it is
  const modePeak = !!(vals && isModeDisp && iPeak == null && iMax != null);
  if (modePeak) iPeak = iMax;
  s.extrema = vals ? {
    iMax, vMax: lkind ? conv(vMax, lkind) : vMax,
    iPeak, peakLabel: modePeak ? `Mode ${d.mode} peak${localMode ? ' (local mode)' : ''}` : null, peakTxt: modePeak ? null : iPeak != null ? fmtU(pinVs, 'stress').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : null, // a pin label is text: no unit markup
    maxIsPeak: modePeak || (iPeak != null && Math.abs(vMax - pinVs) / pinVs <= 0.05),
    iMin, vMin: lkind ? conv(vMin, lkind) : vMin,
    unit: lunit, field: f,
  } : null;
  col.needsUpdate = true;

  // Ansys / SOLIDWORKS-style vertical legend: title, unit, colour bar (max on top), tick values.
  // Explanations (percentile clip, corner nodes, excluded zones) go in the tooltip, not on screen.
  const rgbCss = (c) => `rgb(${c.map((x) => Math.round(x * 255))})`;
  const dLo = lkind ? conv(useLo, lkind) : useLo, dHi = lkind ? conv(useHi, lkind) : useHi;
  // one notation per legend: fixed decimals to 4 significant figures of the largest tick (0.1616 ... 0.0005), never a lone exponent
  const legMax = Math.max(Math.abs(dLo), Math.abs(dHi));
  const legDec = legMax > 0 && Number.isFinite(legMax) ? Math.min(6, Math.max(0, 3 - Math.floor(Math.log10(legMax)))) : 0;
  // 4 significant figures like the Results panel: 17,648 psi reads 17,650 in both; legDec 0 alone left 5 digits from 10,000 up
  const fv = (v) => (isSfF(f) ? fmtSf(v) : Number.isFinite(v) ? nf(Math.abs(v) < 0.5 * 10 ** -legDec ? 0 : Math.abs(v) >= 1e4 ? +v.toPrecision(4) : v, legDec) : 'n/a');
  const legTitle = isModeDisp
    ? (f === 'umag' ? 'Mode shape (normalised)' : `Mode shape ${f} (normalised)`)
    : (LEG[f]?.[0] || f);
  const tips = [];
  if (clipped) {
    const [tLo, tHi] = d.ranges[f].map((v) => (lkind ? conv(v, lkind) : v));
    tips.push(`Colours span the 2nd to 98th percentile; true range ${fv(tLo)} to ${fv(tHi)}${lunit ? ' ' + lunit : ''}. Set Contours > Legend range to override.`);
  }
  if (!canCut && (f === 'mises' || f === 's1' || f === 'fatigue_n')) tips.push('Colours show surface corner points only; the peak counts every point, so it can be higher than the scale top.');
  if (ex.size) tips.push('Gray: support zones and accepted singularities, left out of the scale and the peak.');
  let bar, ticks;
  if (!canCut && vals && !(useHi > useLo)) {
    // a flat field: one colour and one label, never six identical ticks
    bar = rgbCss(cmap(flatT));
    // every node at the cap of 10: the real minimum (viz.py extremes.<f>.min_uncapped, as the picture title gives it) is named too
    const realMin = sfCapped ? d.extremes?.[f]?.min_uncapped?.value : null;
    ticks = [[50, sfCapped ? `≥ ${fv(dLo)} everywhere${Number.isFinite(realMin) ? ` (min ${fmtSf(realMin)})` : ''} <b>(display capped at 10)</b>` : `${fv(dLo)} everywhere`]];
  } else if (canCut) {
    bar = `linear-gradient(to top,${cutCss(true)} 0 50%,${cutCss(false)} 50% 100%)`;
    ticks = [[25, `SF ≥ ${fmt(sfReq)}`], [75, `SF &lt; ${fmt(sfReq)}`]];
  } else {
    const N = 10, segs = [], TK = [10, 8, 6, 4, 2, 0]; // six ticks: max, four between, min
    if (banded) {
      for (let k = 0; k < N; k++) { const c = rgbCss(cmap((k + 0.5) / N)); segs.push(`${c} ${k * 10}% ${(k + 1) * 10}%`); }
    } else {
      const st = rampRev ? sfRampRgb : paletteStops();
      st.forEach((c, i) => segs.push(`${rgbCss(c)} ${(i / (st.length - 1)) * 100}%`));
    }
    bar = `linear-gradient(to top,${segs.join(',')})`;
    ticks = [];
    for (const k of TK) {
      // every legend labels both ends the same way; a percentile-clipped stress end says so (SF ends are never clipped low, the top reads "10+")
      const clipEnd = clipped && !isSfF(f);
      const tag = k === N ? ` <b>${clipEnd ? '· 98th pct' : 'Max'}</b>` : k === 0 ? ` <b>${clipEnd ? '· 2nd pct' : 'Min'}</b>` : '';
      const capTop = k === N && isSfF(f) && dHi >= 9.999; // SF fields are capped at 10: the top end is "10+", not the real maximum
      ticks.push([(1 - k / N) * 100, fv(dLo + (dHi - dLo) * k / N) + (capTop ? '+' : '') + tag]);
    }
  }
  // the legend top, the contour peak and the verdict stress can differ: whenever the legend top is not the verdict, one strip says which is which
  const vsMPa = window.__feaBundle?.results?.sf?.stress_MPa, cMax = d.ranges?.[f]?.[1] ?? hi;
  const vAbove = !!(vals && !isModeDisp && !canCut && f === 'mises' && vsMPa > 0 && useHi > 0 && vsMPa > useHi * 1.001);
  // the contour max (the popover's number) and the verdict differ at displayed precision: the legend says why, same as the popover
  // only a contour max BELOW the verdict is the midside-node gap; above it, excluded regions explain it (the Excluded row)
  const cmDiffers = !!(vals && !isModeDisp && !canCut && f === 'mises' && clipped && cMax > 0 && vsMPa > 0 && cMax < vsMPa && fv(lkind ? conv(cMax, lkind) : cMax) !== fv(lkind ? conv(vsMPa, lkind) : vsMPa));
  const lg = $('legend');
  const setupOld =!!lastResults && !isStale && !!setupStale; // same rule as renderResults: results on screen are for the previous setup
  lg.title = tips.join('\n');
  lg.classList.toggle('lgon', !!vals); // phones: a contour legend gets its own strip under the model (part.css)
  lg.innerHTML = vals
    ? `<div class="lg-title">${esc(canCut ? 'Static SF vs required' : legTitle)}</div>`
      + (setupOld ? '<div class="lg-unit">previous setup</div>' : '')
      // one peak on the legend: the verdict stress leads whenever the scale stops below it; the contour max and the
      // percentile clip are explained behind the "Legend vs verdict" strip
      + (vAbove || cmDiffers ? `<div class="lg-unit lg-vd"><span class="nowrap">Highest stress ${esc(lkind ? fmt(conv(vsMPa, lkind)) : fv(vsMPa))}&nbsp;${esc(lunit)}</span>${inconsRun ? ' · untrusted' : ''}<br>${vAbove ? 'It is above this colour scale: higher values show in the top colour.' : 'The colours show surface points only, so their top is a little lower.'}</div>` : '')
      + (lunit && !canCut ? `<div class="lg-unit">Unit: ${esc(lunit)}</div>` : '')
      + (localMode ? `<div class="lg-unit lg-vd" title="${esc(localMode.msg)}">Local mode: few nodes move (pinned); likely a mesh artefact</div>` : '')
      + `<div class="lg-body"><div class="lg-bar" style="background:${bar}"></div><div class="lg-ticks">${ticks.map(([t, s]) => `<span style="top:${t}%">${vAbove || cmDiffers ? s.replace(' <b>Max</b>', ' <b>scale top</b>') : s}</span>`).join('')}</div></div>`
      + (ex.size ? '<div class="lg-ex"><i></i>Excluded</div>' : '')
    : '<span class="muted">Geometry only</span>';
  const off = (a) => Math.abs(a - vsMPa) / vsMPa > 0.05;
  const mism = !!(vals && !isModeDisp && !canCut && f === 'mises' && vsMPa > 0 && useHi > 0 && (off(useHi) || useHi < vsMPa * 0.999));  // a legend top below the verdict always gets the strip, whatever the gap
  // SF fields: the verdict minimum counts every node (midside and interior too), the colours only surface corner nodes
  const rsl = window.__feaBundle?.results, vSf = f === 'sf' ? rsl?.sf?.value : f === 'fatigue_n' ? rsl?.fatigue?.n_min : f === 'fdm_n' ? rsl?.fdm?.n_min : null;
  const mismSf = !!(vals && !canCut && isSfF(f) && vSf > 0 && useLo > vSf && fmtSf(useLo) !== fmtSf(vSf));
  const mEl = $('viewmismatch');
  if (mEl) {
    mEl.classList.toggle('hide', !mism && !mismSf);
    if (mismSf) {
      // one label for the strip in every case; the cause is named first in the opened text
      // the colours and the verdict agree: a scale note, not a disagreement
      mEl.querySelector('b').textContent = inconsRun ? 'Why the verdict differs' : 'Legend vs verdict';
      // the body never repeats the strip title
      mEl.querySelector('.vs-long').textContent = ` · ${inconsRun ? 'Legend vs verdict: legend' : 'Legend'} bottom ${fmtSf(useLo)}, verdict ${f === 'sf' ? 'static' : 'fatigue'} SF ${fmtSf(vSf)}. The colours show surface corner nodes only; the verdict also counts midside and interior nodes.`;
      mEl.title = (mEl.querySelector('b').textContent + mEl.querySelector('.vs-long').textContent).trim();
    } else if (mism) {
      // contour data carries no timestamp, so "earlier run" is never claimed: excluded zones explain a high all-node peak, otherwise say the two disagree
      const bnd = window.__feaBundle, exL = exNames({ exclude: bnd?.setup?.criteria?.exclude || bnd?.results?.sf?.exclude || [] }, bnd?.setup);
      const peakOff = isFinite(vMax) && off(vMax), inExcl = ex.size > 0 && !peakOff && cMax > 0 && off(cMax);
      // only a real disagreement (contour peak off the verdict, an untrusted run) is titled "differs"; a clipped legend is "Legend vs verdict"
      mEl.querySelector('b').textContent = peakOff || inconsRun ? 'Why the verdict differs' : inExcl ? 'Excluded region vs verdict' : 'Legend vs verdict';
      const dv = (x) => `${fv(lkind ? conv(x, lkind) : x)} ${lunit}`;
      const sub = peakOff ? 'Contour vs verdict' : inExcl ? 'Excluded region' : 'Legend vs verdict';
      // the body never repeats the strip title: "Legend vs verdict · legend top …", not "… · Legend vs verdict: legend top"
      mEl.querySelector('.vs-long').textContent = (sub === mEl.querySelector('b').textContent ? ' ·' : ` · ${sub}:`) + (inExcl
        ? ` contour max ${dv(cMax)} is in an excluded region${exL.length ? ` (${exL.join(', ')})` : ''}; the verdict ${dv(vsMPa)} is taken outside it. Legend top ${dv(useHi)}${clipped ? ' (98th percentile clip)' : ''}${vsMPa > useHi ? ', below the verdict: the colours stop at the legend top' : ''}.`
        : ` legend top ${dv(useHi)}${clipped ? ` (98th percentile; contour max ${dv(cMax)})` : ''}, verdict stress ${dv(vsMPa)}${vsMPa > useHi ? ': the colours stop at the legend top' : ''}. `
          + (peakOff ? `The contour is drawn on surface corner nodes only, so its top can sit below the verdict, which is the peak over all nodes (midside and interior too); the verdict is the number the safety factor uses.${inconsRun ? ' This run\u2019s two stresses also disagree, so re-run before trusting either.' : ''}` : 'The legend leaves out the top 2% of nodes so a few peaks do not wash out the colours.'
            + (clipped && cMax > 0 && cMax !== vsMPa ? ` The contour max (${dv(cMax)}) uses the surface corner nodes the colours are drawn on; the verdict (${dv(vsMPa)}) is the peak over all nodes, midside and interior too, so the two differ slightly.` : '')));
      mEl.title = (mEl.querySelector('b').textContent + mEl.querySelector('.vs-long').textContent).trim();
    }
    // the strip reads the same results as the legend: when those are for the previous setup, it says so too
    if (setupOld && (mism || mismSf)) { const tb = mEl.querySelector('b'); tb.textContent += ' (previous setup)'; mEl.title = `Previous setup: ${mEl.title}`; }
    // every width shows only the title chip (part.css), so the note never covers the model; the title is a button that opens the reason.
    // Closed on every page load, so a note opened on one part never opens itself on the next
    if (!mEl.dataset.wired) {
      mEl.dataset.wired = '1';
      const btn = mEl.querySelector('.vs-tog');
      const setOpen = (on) => { mEl.classList.toggle('open', on); btn.setAttribute('aria-expanded', String(on)); };
      mEl.addEventListener('click', (e) => { if (e.target.closest('.vs-help')) return; setOpen(!mEl.classList.contains('open')); });
      // Esc closes it like a toast; focus stays on its button
      mEl.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || !mEl.classList.contains('open')) return; e.preventDefault(); e.stopPropagation(); setOpen(false); btn.focus(); });
    }
  }
  s.colorName = vals ? (isModeDisp ? legTitle : (LEG[f]?.[0] || f)) : null;
  viewLabel();
  if (vals) requestAnimationFrame(legendRefit);
  s.draw();
}

function updatePlane() {
  const s = V; if (!s || !s.bbox) return;
  const ax = $('axis').value;
  $('slide').disabled = ax === 'none';
  $('slide').style.setProperty('--fill', ($('slide').value / 10) + '%');
  $('vflip').disabled = ax === 'none';
  $('slide').closest('.rfield').hidden = ax === 'none';
  let txt = 'off';
  if (ax === 'none') {
    s.plane.constant = 1e9;
  } else {
    const i = 'xyz'.indexOf(ax), lo = s.bbox.min.getComponent(i), hi = s.bbox.max.getComponent(i);
    const pos = lo + (hi - lo) * ($('slide').value / 1000);
    const sign = planeFlip ? 1 : -1;
    s.plane.normal.set(0, 0, 0).setComponent(i, sign);
    s.plane.constant = -sign * pos + (hi - lo) * 1e-6;
    txt = `${ax} ${planeFlip ? '≥' : '≤'} ${fmtLen(pos)} ${us().len.u}`;
  }
  $('slideout').textContent = txt; $('slide').setAttribute('aria-valuetext', txt);
  s.draw();
}
$('field').addEventListener('change', () => {
  const v = $('field').value;
  const isTopo = vizTag === 'topo' || vizTag?.startsWith('topo--');
  userField = true;
  if (!isTopo && V?.data?.mode == null && v && v !== 'none') { prefField = v; try { localStorage.setItem('fea-field:' + P, v); } catch {} }
  resetLegendRange();
  recolor();
});
$('axis').addEventListener('change', updatePlane);
$('slide').addEventListener('input', updatePlane);
$('vflip').addEventListener('click', () => {
  planeFlip = !planeFlip;
  $('vflip').setAttribute('aria-pressed', String(planeFlip));
  updatePlane();
});

// ---------- feed ----------
let since = 0, feedRows = [];   // feedRows: every log line so far, oldest first; the feed shows them newest first
const syncFeedScroll = () => { const f = $('feedlog'); f.classList.toggle('scrolled', f.scrollTop > 2); };
$('feedlog').addEventListener('scroll', syncFeedScroll, { passive: true });
// the footer time is the newest of the part's update and the newest feed line, so it never trails an answer or a solve line
let feedNewest = 0;
// header "setup incomplete" flag: the part's state (gapCtx, set on each render) and fea.js's blocked state, whichever arrives last
let gapCtx = false;
const syncSetupGap = () => {
  const g = $('setupgap'); if (!g) return;
  g.hidden = !(gapCtx && window.fea?.fixFirst?.());
  // names the first gap, so the button says what is missing, not just that something is
  const gap = g.hidden ? '' : window.fea?.firstGap?.() || '';
  g.title = gap ? `${gap}. ${FM.ACTIONS.full} is blocked until the setup is complete: open Static Structural` : `${FM.ACTIONS.full} is blocked until the setup is complete: open Static Structural`;
};
let partCreated = '';
function updFooter(st = lastSt) {
  // the newest of both: the agent's last report (status) can be newer than every feed line
  const upd = Math.max(feedNewest || 0, Date.parse(st?.updated) || 0), born = Date.parse(partCreated) || 0, newest = upd || born;
  // seconds too: the feed rows show hh:mm:ss, so the footer is never a minute behind an entry in the same minute; always dated, so it never reads as earlier than an older day's feed line
  // a new part with no event yet says when it was created
  const d = new Date(newest), up = newest ? `${mday(d)}, ${hms(newest)}` : '';
  const tip = up ? `${upd ? 'Newest change to this part (status, feed line or answer)' : 'Part created'}: ${d.toLocaleString()} · ${d.toISOString()}` : '';
  $('upd').textContent = up; $('upd').title = tip; $('upd-wrap').classList.toggle('hide', !up); $('sb-upd').textContent = up ? `Part ${upd ? 'updated' : 'created'} ${up}` : ''; $('sb-upd').title = tip;
}
// one text for a feed line, shown in the row and read by the live region: Questions by title, never by id
const noIds = qNamed;
const feedText = (l) => {
  // the server cuts a Note line at 80 characters: end it at a whole word, with "…", and show an approval as "You approved"
  // item 6: a note line's own note.text (structured ev) is the text cut; a stored line with no ev reads its message
  const nt = l.ev === 'note-added' && l.note ? String(l.note.text ?? '') : /^You added Note n-\d+: ([\s\S]*)$/.exec(l.msg || '')?.[1] ?? null;
  const txt = nt != null && nt.length >= 80 ? `You added a note: “${nt.replace(/\s+\S*$/, '')}…` : logLine(l, vmExcl ? vmPeakName(lastSetup).replace(/^P/, 'p') : '', lastSetup?.probes, lastSetup);
  return noIds(txt.replace(/^You answered (q-\d+(?: \([^)]*\))?): approve$/i, 'You approved $1')).replace(/^(Posted “[^”]*”):.*$/, '$1');
};
const feedRow = (l) => {
  const txt = feedText(l);
  return `<div class="fl"><time datetime="${esc(l.t)}" title="${esc(l.t)}">${esc(hms(l.t))}</time><span class="s">${esc(GLABEL[l.step] || sent(l.step))}</span><span class="m"${/: (PASS|FAIL)$/.test(txt) || /\bvm_max=|\bSF \d|^coarse->fine /.test(l.msg) ? ' data-chk' : ''}>${esc(txt)}</span></div>`;
};
// Jobs chip: the feed opens as a popover from the header
const jobsBtn = $('jobsbtn'), jobsPop = $('jobspop');
const setJobs = (open) => {
  jobsPop.hidden = !open; jobsBtn.setAttribute('aria-expanded', String(open));
  if (open) placeJobs();
  if (open) { const f = $('feedlog'); f.scrollTop = 0; f.focus({ preventScroll: true }); }   // the feed is newest first, so it opens at the top
};
// the popover opens under its button and shifts left as far as needed to stay inside the window
function placeJobs() {
  jobsPop.style.left = '0px';
  const r = jobsPop.getBoundingClientRect(), over = r.right - (document.documentElement.clientWidth - 8);
  if (over > 0) jobsPop.style.left = `${-Math.min(over, r.left - 8)}px`;
}
addEventListener('resize', () => { if (!jobsPop.hidden) placeJobs(); });
jobsBtn.addEventListener('click', () => setJobs(jobsPop.hidden));
document.addEventListener('click', (e) => { if (!jobsPop.hidden && !e.target.closest('#jobs')) setJobs(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !jobsPop.hidden) { setJobs(false); jobsBtn.focus(); } });
function addFeed(lines, rebuilt = false) {
  const e = $('feedempty');
  if (!lines.length) { if (e) { e.className = 'pane-empty'; e.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h8"/></svg><p>' + (lastSt.state === 'running' ? (aiLinked ? `${esc(GLABEL[lastSt.gate] || 'This')} step running since ${when(lastSt.updated)}; ${AI_NAME} has not posted a Feed update yet.` : `${esc(GLABEL[lastSt.gate] || 'This')} step paused since ${when(lastSt.updated)}: waiting for ${AI_NAME} to connect. Nothing runs until it does (see ${AI_NAME_CAP} on the home page).`) : 'No activity yet.') + '</p>' + (lastResults ? '<button type="button" class="sm" data-goto="t-r-results">Open results</button>' : ''); } return; }
  const f = $('feedlog');
  e?.remove();
  const stick = f.scrollTop < 40 || since === 0;
  if (since === 0) { feedRows = []; const lv = $('feedlive'); if (lv) lv.textContent = ''; }   // a rebuild from line 0 (or the first load) starts the list again
  feedRows.push(...lines);
  feedNewest = Math.max(feedNewest, ...lines.map((l) => Date.parse(l.t) || 0));
  // a Run starts at each console solve or MCP submit (status.js runGroups): runNo[i] is the run of feedRows[i], runStart[n] its start time
  const { runNo, runStart, runBegan, runQueued, gap, run, open } = runGroups(feedRows);
  // a gap line is filed under the run that follows it (as that run's lead-in); gap lines after the last run are "Since last run".
  // an agent run has no end line: console lines after its newest engine or agent line (a save, an answer) are gap lines too
  let endIdx = -1, nextRun = null;
  const anchored = new Set();
  for (let i = feedRows.length - 1; i >= 0; i--) {
    const l = feedRows[i], isGap = gap[i] || (l.step === 'console' && !isStart(l) && !RUN_END.test(l.msg) && !anchored.has(runNo[i]));
    if (isGap) { if (nextRun != null) runNo[i] = nextRun; }
    else { anchored.add(runNo[i]); nextRun = runNo[i]; if (endIdx < 0) endIdx = i; }
  }
  // the re-run and stall lines stay at the top: they describe the newest state
  const keep = ['feedincons', 'feedstall'].map((id) => $(id)).filter(Boolean);
  let html = '', day = null, cur = null, sinceOpen = false;
  for (let i = feedRows.length - 1; i >= 0; i--) {
    const l = feedRows[i], dt = new Date(l.t), d = !isNaN(dt) ? dt.toDateString() : '';
    // a date divider sits above a run header, never below it
    if (d && d !== day) { day = d; html += `<div class="fday">${d === new Date().toDateString() ? 'Today' : mday(dt)}</div>`; }
    if (run > 0 && i > endIdx) {
      if (!sinceOpen) { sinceOpen = true; html += '<div class="frun">Since last run</div>'; }
      html += feedRow(l);
      continue;
    }
    if (runNo[i] !== cur) { cur = runNo[i]; if (cur > 0) html += `<div class="frun">Run ${cur} ·${runBegan[cur] ? `submitted ${esc(hms(runStart[cur]).slice(0, 5))}, started ${esc(hms(runBegan[cur]).slice(0, 5))}` : runQueued[cur] ? `submitted ${esc(hms(runStart[cur]).slice(0, 5))}${cur === run && open ? ' (queued)' : ', never started'}` : `started ${esc(hms(runStart[cur]).slice(0, 5))}`}</div>`; }
    html += feedRow(l);
  }
  f.innerHTML = html;
  for (const x of keep.reverse()) f.prepend(x);
  // screen readers hear only the newest line, and only for lines that arrive after the page loaded
  // the newest entry of this part's own Feed (feedRows), never a line left from another part
  if (since > 0 || rebuilt) { const lv = $('feedlive'), nw = feedRows.at(-1); if (lv && nw) lv.textContent = `Feed: ${feedText(nw)}`; }
  if (stick) f.scrollTop = 0;
  syncFeedScroll();
  updFooter();
}

// phones: the summary line under the header follows every results render (also a setup flag change), not only the poll tick
function renderMobKpi() {
  if (!mob) return;
  // phones hide the header KPI group: one plain line keeps Mass in view
  // the SF and its verdict word lead in a larger row; the qualifier (untrusted, previous setup) is the verdict word, never dropped
  { const sfc = $('tk-sf').className, sfq = $('tk-sfl').textContent.match(/\((.*)\)/)?.[1];
    const vw = sfq ? sfq[0].toUpperCase() + sfq.slice(1) : / ok/.test(sfc) ? 'Pass' : / bad/.test(sfc) ? 'Fail' : '';
    const sfh = $('tk-sf').classList.contains('hide') ? '' : `<span class="mk-sf"><b>SF ${esc($('tk-sfv').textContent.trim().replace(/^\d+\.\d+/, (n) => (+n).toPrecision(3)))}</b>${$('tk-sfreq').textContent.trim() ? ' ' + esc($('tk-sfreq').textContent.trim()) : ''}${vw ? ` <span class="mk-v ${/ ok/.test(sfc) ? 'ok' : / bad/.test(sfc) ? 'bad' : 'prev'}">${esc(vw)}</span>` : ''}</span>`;
    const m = [
    // the mesh check in the same line, so phones see it without scrolling to the MESH card
    (() => { const rr = mob.results, ch = Object.values(rr?.change_pct || {}).filter(Number.isFinite); return isStale || rr?.converged == null || !ch.length ? '' : inconsRun ? 'Mesh: not used (re-run needed)' :`Mesh ${rr.converged ? 'converged' : 'not converged'} ${Math.max(...ch.map(Math.abs)).toFixed(2)}%`; })(),
    $('tk-mass').classList.contains('hide') ? '' : `${$('tk-massl').textContent} ${$('tk-massv').textContent.replace(/(\d)([a-z])/i, '$1 $2')}`].filter(Boolean).join(' · ');
    // the out-of-date notice's Solve (renderResults) is repeated here, so phones see it without scrolling or opening a menu
    const sn = $('resbody')?.querySelector('[data-solve-now]') ? `<button type="button" class="sm primary mk-solve" data-solve-now="1">${esc(FM.ACTIONS.full)}</button>` : '';
    $('mobkpi').innerHTML = sfh + sn + (m ? `<span class="mk-rest">${esc(m)}</span>` : ''); $('mobkpi').hidden = !(m || sfh); }
}
// ---------- polling ----------
const DLICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v8M4.5 7 8 10.5 11.5 7M2.5 13.5h11"/></svg>';
$('pid').textContent = P;
$('banner').querySelector('a').addEventListener('click', (e) => {
  e.preventDefault();
  const q = document.querySelector('#qlist .q.open');
  if (q) openQuestion(q.dataset.qid);
});
// Cancel (or Esc in an empty field) leaves the New note form: the error clears and focus returns to the Notes tab;
// typed text is discarded with an Undo
function cancelNote() {
  const t = $('ntext').value;
  $('ntext').value = ''; $('nerr').textContent = ''; setInvalid($('ntext'), false);
  $('t-l-notes').focus();
  if (t.trim()) toast('Note discarded', { action: { label: 'Undo', fn: () => { clickId('t-l-notes'); $('ntext').value = t; $('ntext').focus(); } }, ms: UNDO_MS });
}
$('ncancel').addEventListener('click', cancelNote);
$('ntext').addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('ntext').value.trim()) { e.preventDefault(); e.stopPropagation(); cancelNote(); } });
let timer = null, running = false, pending = false;
let gone = false, lastSt = {}, isArchived = false;
// Files dock (right side on desktop): opens itself the first time the run reaches Done, unless the user closed it for this part
let bpDone = false;
function setBpane(open) {
  $('bpane')?.classList.toggle('bopen', open);
  $('bptog')?.setAttribute('aria-expanded', String(open));
}
// Get it made sits in the Files dock: open the dock first (capture runs before make.js scrolls to the card)
document.addEventListener('click', (e) => { if (e.target.closest?.('#getmade, [data-get-made]')) setBpane(true); }, true);
let aiLinked = false, aiAt = 0, aiPaused = false;   // aiPaused: your AI step reads paused because no AI is connected; aiLinked: the AI connector has made a request (checked every 30 s); none until the first check says so
const ANS_WAIT = () => (aiLinked ? 'Answer received, ' + AI_NAME + ' continuing' : 'Answer received, waiting for ' + AI_NAME + ' to connect');
// P4 agent (P2 plus age_s and working): the strip under the header says what the AI is doing. A question the AI asked is answered in its chat, never here
let workSince = 0;   // when the current agent run was first seen working (0 = not working); the elapsed time counts from it
// at most one bar above the ribbon: the AI strip (a question waiting for the user wins) hides the first-visit "How this page works" bar until it clears
const syncBars = () => { $('intro').hidden = !!LS.get('intro') || !$('workbar').hidden; };
function renderWorkbar(b, open) {
  const ag = b.agent || null;
  const working = !!ag?.working && !open;
  if (!working) workSince = 0; else if (!workSince) workSince = Date.now();
  // the strip reports only what is happening (the AI works, or waits on an answer): the hand-off prompt has its own box, so advice never pushes the page down
  const text = open ? (aiLinked ? '' + AI_NAME_CAP + ' asked you a question in the chat: answer it there' : 'A question is waiting in ' + AI_NAME + ' chat (no AI is connected now): you can keep setting up by hand') : working ? (ag.msg || '' + AI_NAME_CAP + ' is working') : '';
  $('workbar').hidden = !text;
  $('workbar').dataset.mode = working ? 'run' : open ? 'ask' : '';
  $('wbmsg').textContent = text;
  syncBars();
  $('wbtime').textContent = working ? durTxt((Date.now() - workSince) / 1000) : '';
}
startClock(() => { if (workSince) $('wbtime').textContent = durTxt((Date.now() - workSince) / 1000); });
// the run status (runstatus.js) is the one source for the header pill label and bar, the Details alert and the viewer banner:
// they all paint from the same runStatus() call, on the poll and on the 1 s tick, so they show one clock and one wording
let runIn = null;
function paintRun() {
  const sb = $('solvebar'); if (!runIn || sb.hidden) return;
  const r = runStatus(runIn), det = r.state === 'running' && (r.pct != null || (r.est > 0 && !r.over));
  const pc = r.pct != null ? r.pct : r.est ? Math.min(95, Math.round(100 * r.elapsedS / r.est)) : 0;
  sb.classList.toggle('det', det);
  if (det) { sb.setAttribute('aria-valuenow', String(pc)); sb.firstElementChild.style.width = pc + '%'; }
  else { sb.removeAttribute('aria-valuenow'); sb.firstElementChild.style.width = ''; }
  sb.setAttribute('aria-valuetext', r.short);
  const lab = $('solvelabel'), whole = afterWord(r.state === 'running' ? '' : $('statebadge').textContent, r.short);
  lab.textContent = whole; lab.textContent = fitLabel(whole, (t) => { lab.textContent = t; return lab.scrollWidth <= lab.clientWidth; });   // UX-1033: never cut inside a word; the whole text is the title
  const cut = lab.textContent !== whole;
  lab.title = r.state === 'queued' || r.state === 'starting' ? r.long : cut ? whole + (r.est ? '' : ' ' + NO_ESTIMATE) : r.est ? '' : NO_ESTIMATE;
  document.body.dataset.run = r.state;   // the viewer shows no pick hint, and the solve buttons are off, while a run is queued or running
  for (const pg of document.querySelectorAll('.fea-prog')) {
    const sp = pg.querySelector('span'), bar = pg.querySelector('progress');
    if (sp) sp.textContent = r.long;
    if (bar) { if (det) bar.value = pc; else bar.removeAttribute('value'); }
  }
}
startClock(paintRun);

async function tick() {
  if (running) { pending = true; return; }
  running = true; pending = false;
  clearTimeout(timer);
  let state = '', solving = false, fastPoll = false;
  try {
    const saveSeq = window.fea?.saveSeq?.();
    const [b, l, ai] = await Promise.all([
      api(`/api/parts/${encodeURIComponent(P)}`),
      api(`/api/parts/${encodeURIComponent(P)}/log?since=${since}`),
      Date.now() - aiAt > 30000 ? api('/api/ai').catch(() => null) : null,
    ]);
    // the AI connector's last request: with none, a re-run or an answer waits for the AI to connect
    if (ai) {
      aiLinked = !!ai.last_request; window.__aiLinked = aiLinked; aiAt = Date.now();
    }
    $('loaderr').textContent = '';
    // the bundle is current before anything renders from it (renderResults reads prev_kept, dfm_note, questions)
    window.__feaBundle = b;
    withSent(b);   // a poll sent before an answer's POST must not bring the open question back
    // topology is static-only: a modal, buckling or frame part gets no rotating / topology constraint picker
    { const an = b.setup?.analysis || b.results?.analysis; $('toponote').hidden = isFrame(b) || (!!an && an !== 'static'); }
    const st = b.status || {};
    // results the setup has since moved away from (server "earlier") stay on screen, marked out of date like any other edit
    if (!b.results && b.earlier) { b.results = b.earlier.results; b.consistency = b.earlier.consistency; }
    window.__stepExp = b.step_export || null; window.__canStep = !!b.can_upload_step; // set before anything reads it: the header pill must not lag a poll behind
    const stg = stageOf(st.gate, b);   // the same stage the home row shows
    state = st.state || '';
    lastFaces = b.faces || [];
    lastSetup = b.setup || null; lastSolveRec = b.solve || null; lastBriefObj = b.brief || null;
    syncSetupForm();
    answeredSteps = new Set(b.questions.filter((q) => q.answer).map((q) => q.step));
    consoleOnly = !b.status?.gate;
    const blockingOpen = b.questions.filter((q) => !q.answer && q.blocking !== false);
    const open = blockingOpen.length;
    // the server stays "waiting" until the agent passes the gate, so an answered question must not keep the waiting wording
    answeredNow = !open && state === 'waiting';
    const lastAns = b.questions.filter((q) => q.answer && q.step === st.gate).sort((x, y) => String(y.answer.at || '').localeCompare(String(x.answer.at || '')))[0];
    changeGate = answeredNow && lastAns ? redoGate(st.gate, lastAns.answer?.answer) : null;   // a rerun answer at Report also sends the part back to Analysis
    const titleText = b.brief?.title || P;
    $('title').textContent = titleText;
    $('title').title = titleText;
    $('pid').title = P;
    document.title = (open ? `(${open}) ` : '') + titleText + ' - Ratchet Console';
    const gname = GLABEL[stg] || sent(stg);
    // the FEA solve has its own state (solve.json): a live solve reads Solving, and a solve that finished after the last status write overrides it
    const sv = b.solve || {};
    solving = solvingNow = sv.state === 'running';
    // a console solve waiting for another part's run (the engine lock) is queued, not solving: the pill says Queued, as job_status does
    // the same job-state rule the ribbon uses (fea.js queueState): queued, or started (running, Solving + step)
    const svQ = solving && queueStateOf(st, sv) === 'queued', svWait = svQ, svStart = solving && queueStateOf(st, sv) === 'starting';   // Starting: pressed, the engine has not said queued or running yet (runstatus.js runPhase)
    const svEnd = Date.parse(sv.end || '');
    const solveDone = !solving && (sv.state === 'done' || sv.state === 'failed') && (!st.updated || svEnd > Date.parse(st.updated));
    inconsRun = !!b.consistency;
    vmExcl = !!(b.results?.sf?.exclude?.length);
    // same rule as the home row (app.js isRerun): an untrusted result reads Re-run needed unless something is running or waits on you
    let stShort = open ? 'waiting' : answeredNow ? 'running' : solving ? (svQ ? 'queued' : 'solving') : solveDone ? sv.state : (state || 'new');
    if (inconsRun && !['waiting', 'running', 'solving', 'queued'].includes(stShort)) stShort = 'failed';
    // a pending console re-run request (the same Note the home row reads) turns "needed" into "requested" on every surface
    const rqPend = (b.notes || []).some((n) => n.status === 'pending' && /^Re-run request from the console:/.test(n.text || ''));
    failWord = inconsRun ? (rqPend ? 'Re-run requested' : 'Re-run needed') : b.results?.sf?.pass === false ? 'Below SF' : b.kept_prev ? KEPT_WORD : solveErrWord(sv);   // a node-limit refusal reads Run refused
    // "running" with no solver job queued or running is the agent at work (server job_status "agent"), not a job
    // a finished solve whose verdict fails reads as the failure, never as a plain Done beside FAIL (UX-130, same rule as report.js)
    const verdictFail = stShort === 'done' && !inconsRun && !!b.results && verdictOf(b.results, { dfm: b.dfm }).state === 'fail';   // the one verdict: fatigue and layer failures too, as the Results chip reads it
    const agentOn = (stShort === 'running' || (stShort === 'done' && st.gate !== 'done')) && !!st.agent && !answeredNow;
    const stWord = stShort === 'failed' ? failWord : verdictFail ? (b.results.sf?.pass === false ? 'Below SF' : 'Fail') : agentOn ? `${AI_NAME_CAP} working` : stShort === 'done' && st.gate === 'done' && b.kept_prev ? 'Done · last rerun gave no result' : sent(stShort);   // done after a refused rerun keeps that note second
    // no AI connected: an answered gate or a "running" agent step is not moving; say what it waits for
    const AI_WAIT = 'waiting for ' + AI_NAME + ' to connect';
    // a no-solver attempt leaves the agent's step where it was: a part waiting for its AI stays Paused
    aiPaused = !aiLinked && !open && !solving && !changeGate && (answeredNow || stShort === 'running' || stShort === 'new');
    // a part nothing has started (new) or that waits for an AI gets the prompt to hand it over, here on its page as the New part form promises
    // a change request with no AI connected is not being redone: the same pill names it and the hand-off prompt shows
    const noAiChange = !aiLinked && !!changeGate && !open && !solving;
    // after a solve the part prompt and its Copy stay under Loop steps until the part is signed off
    const ho = stShort === 'new' || aiPaused || noAiChange || (['done', 'failed', 'queued', 'solving', 'stopped'].includes(stShort) && st.gate !== 'done' && hasBrief(b.brief) && !b.agent?.working && !st.agent && b.solve?.by !== 'agent');
    $('handoff').hidden = !ho;
    // after a change request it sits under the answered card in Questions, where the user just acted; otherwise under Loop steps
    const hoAt = noAiChange ? $('qlist') : $('msg');
    if ($('handoff').previousElementSibling !== hoAt) hoAt.after($('handoff'));
    // "start" only before any model or setup exists: it names create_upload(part_id=...), the same prompt the results pane gives
    aiPromptNow = stShort === 'new' && (!stg || stg === 'brief') && !has3d(b) ? startPrompt() : continuePrompt();
    if (ho) {
      $('ho-t').innerHTML = aiLinked ? '<b>Optional: hand this part to ' + AI_NAME + '.</b> It is connected: paste this prompt into it.'
        : ['queued', 'solving'].includes(stShort) ? '<b>Your run is under way; nothing else is needed.</b><br>To hand the part to ' + AI_NAME + ' too: connect it with the Ratchet connector (' + AI_NAME_CAP + ' on the home page), then paste this prompt.'
        : b.results && !b.sample_geometry ? '<b>This part has a result.</b> To run it again, change the setup in the Setup tab, then press Full check.<br> An AI is optional. To hand the part to one, connect it with the Ratchet connector (' + AI_NAME_CAP + ' on the home page), then paste this prompt.'
        : !cando(b).model ? '<b>Add a 3D model first:</b> ' + esc(cando(b).next.replace(/^add a 3D model first: /, '')) + '.<br> An AI is optional. To hand the part to one, connect it with the Ratchet connector (' + AI_NAME_CAP + ' on the home page), then paste this prompt.'
        : '<b>Set up and solve it here:</b> add a support and a load in the Setup tab, then press Full check.<br> An AI is optional. To hand the part to one, connect it with the Ratchet connector (' + AI_NAME_CAP + ' on the home page), then paste this prompt.';
      $('ho-prompt').innerHTML = idKeep(esc(aiPromptNow));
    }
    // a step the agent finished on a part with no 3D model has nothing to solve yet: it is paused, not "Done"
    const noModelDone = stShort === 'done' && st.gate !== 'done' && !has3d(b);   // a frame's model is its nodes and members
    const pill = aiPaused ? readyWord()
      : noModelDone ? `Paused · ${gname} · no 3D model`
      // a console solve (solve.json, running or newer than the agent's status) is not at the agent's gate: name the run, not "Brief"
      // a running or finished console solve reads like the home row ("Solving" + the timer beside it, then "Done"), not
      // "Done · console run"; the shorter pill also keeps the part name whole while solving
      : !open && !changeGate && !answeredNow && (stShort === 'solving' || svWait || (solveDone && stShort === sv.state)) ? stWord
      : gname && namesStep(stShort, b) ?`${open ? 'Waiting on you' : changeGate ? CHANGE_WORD : answeredNow ? 'Answered' : stWord} · ${changeGate ? GLABEL[changeGate] : gname}` : stWord;
    // a finished run with no SF, fatigue or checks is not a clean Done: the home row's rule (app.js isUnver)
    const unver = pill === stWord && stShort === 'done' && !!b.results && b.results.pass !== false && sfMissing(b.results);
    // an unconverged mesh is solved but not proven: amber, never a green Done beside "Not proven"
    const unprov = !aiPaused && !noModelDone && !open && !changeGate && !answeredNow && resultUnproven(stShort, agentOn && !verdictFail, b);
    // "Done" is green only with a current result behind it
    const quick = sv.mode === 'coarse' && sv.state === 'done' && !!b.coarse;
    const noRes = pill === stWord && stShort === 'done' && solveDone && !b.results && !quick;
    const oldRes = pill === stWord && stShort === 'done' && !!b.results && !!b.setup_stale;
    const doneWord = oldRes ? 'Done · out of date' : noRes ? 'Done · no result' : '';
    // the Results button beside the pill carries the not-proven reason, so the pill stays short
    // a mesh build is a run of its own kind: the pill names it (Meshing, or how it ended), the same words as the status line and the Mesh row (runstatus.js)
    const mr = runStatus({ solve: sv, status: st, progress: b.progress, mesh: b.mesh, meshRun: b.mesh_run }), mlast = !solving && !open && !changeGate && !answeredNow && ['failed', 'stopped'].includes(mr.last?.state) ? mr.last : null;
    const meshWord = svStart && !open && !changeGate && !answeredNow ? 'Starting' : solving && mr.kind === 'mesh' && !svQ && !open && !changeGate && !answeredNow ? 'Meshing' : mlast ? mlast.lead.replace(/\.$/, '') : '';
    $('statebadge').textContent = meshWord || (svStart && !open && !changeGate && !answeredNow ? 'Starting' : noAiChange ? `${pill} · AI not connected` : doneWord || (unprov ? 'Done · not proven' : unver ? 'Done · unverified' : pill));
    $('statebadge').title = aiPaused ? `${gname || 'This'} step: ${AI_NAME} runs it once it connects (${AI_NAME_CAP} panel on the home page). ${cando(b).model ? 'Without an AI you can set up and press Full check here.' : 'Without an AI you can add the 3D model here first.'}` : rqPend && inconsRun ? `Re-run requested, ${aiLinked ? 'waiting for ' + AI_NAME + '' : AI_WAIT}` : unver ? 'The run finished, but nothing checks the result against a limit: no safety factor, fatigue or checks' : svQ || stShort === 'queued' ? runStatus({ solve: sv, status: st, progress: b.progress }).long : '';
    // a job queued on the engine is not running yet: the grey idle pill, labelled Queued
    $('statebadge').className = 'badge b-' + (mlast ? mlast.state : open ? 'waiting' : svStart ? 'queued' : solving && !svQ ? 'running' : answeredNow ? 'answered' : aiPaused || noModelDone || stShort === 'queued' ? 'idle' : unver || unprov || doneWord ? 'unverified' : verdictFail ? 'failed' : stShort);
    // a setup gap that blocks Solve is named in the stage pill, linking to the FEA outline (Static Structural)
    // only from FEA inputs on: before that nobody has asked for an FEA setup, even with an earlier revision's results;
    // and not while the agent's step is next after an answer: the flag must never ask the user to act then
    gapCtx = !open && !solving && !answeredNow && !(st.state === 'done' && st.gate === 'done') && GATES.indexOf(stg) >= GATES.indexOf('setup'); syncSetupGap();   // a signed-off part has no setup left to complete
    $('solvebar').hidden = !solving; $('solvelabel').hidden = !solving;
    renderWorkbar(b, open);
    // one run status drives the header bar and label, the Details alert and the status line (runstatus.js)
    runIn = solving ? { solve: sv, status: st, progress: b.progress } : null;
    if (solving) { paintRun(); } else {
      document.body.dataset.run = 'none'; runStatus({ solve: sv, status: st });
      if (solveDone && sv.state === 'done') {
        // the run ended: the bar reads full, not the last poll's 95 % (it stays hidden until the next solve)
        const sb = $('solvebar'); sb.classList.add('det'); sb.setAttribute('aria-valuenow', '100'); sb.firstElementChild.style.width = '100%';
      }
    }
    selPrompt();   // the pick hint goes while a run is queued or running
    // poll every second while a solve runs and for 15 s after it ends, so the viewer and Details catch up within 2 s
    fastPoll = solving || Date.now() - Math.max(svEnd || 0, Date.parse(b.mesh?.at || '') || 0, Date.parse(b.mesh_run?.end || '') || 0) < 15000;   // a mesh build's end counts too: its counts must be on screen at once
    const sl = open || solving || aiPaused ? null : stall(state, st.updated);
    if (sl) $('statebadge').title = sl.title;
    if (sl) { $('statebadge').textContent = `Stalled · ${gname ? gname + ' · ' : ''}${sl.age}`; $('statebadge').className = 'badge b-stall'; }
    // stalled: the last Feed line ("... running") is stale, so say so under it
    if (sl) { if (!$('feedstall')) $('feedlog').insertAdjacentHTML('afterbegin', '<div class="fl" id="feedstall"><time></time><span class="s">Stalled</span><span class="m"></span></div>'); $('feedstall').querySelector('.m').textContent = `No update for ${sl.age}. The line above may be out of date: ask ${AI_NAME} to continue, or add a Note.`; }
    else $('feedstall')?.remove();
    // an inconsistent run: the PASS/FAIL lines above it in the feed are not the verdict, so the last line says so
    if (inconsRun) {
      if (!$('feedincons')) $('feedlog').insertAdjacentHTML('afterbegin', '<div class="fl" id="feedincons"><time></time><span class="s"></span><span class="m"></span></div>');
      // the same pending Note the home row reads (server rerun_requested): once asked, both say "requested"
      const rq = (b.notes || []).filter((n) => n.status === 'pending' && /^Re-run request from the console:/.test(n.text || '')).pop();
      $('feedincons').querySelector('.s').textContent = rq ? 'Re-run requested' : 'Re-run needed';
      $('feedincons').querySelector('.m').textContent = `The verdict does not match these results: the two stresses of the last run disagree. ${rq ? `Re-run requested at ${tm(rq.at)}, ${aiLinked ? 'waiting for ' + AI_NAME + '' : 'waiting for ' + AI_NAME + ' to connect'}.` : 'Ask ' + AI_NAME + ' to re-run the analysis.'}`;
    }
    else $('feedincons')?.remove();
    renderMake(P, b.make, [lastBriefObj?.material || lastSetup?.material?.name, lastBriefObj?.process || b.make?.process].filter(Boolean).map((x, i) => (i ? plainProc(x) : plainMat(x))).join(', '), makeWarning(b.results, { stale: !!b.results && revStale(b.status, b.results, b.geom_newer), untrusted: !!b.consistency, dfmFail: b.dfm?.pass === false, run: ['queued', 'solving'].includes(stShort) && sv.mode !== 'mesh' ? stShort : '' }), sizeText(b.props, V?.dimMM), cando(b).order); filesEmpty(); $('getmade')?.classList.toggle('hide', $('makecard').classList.contains('hide'));   // the top-bar Get it made button shows only with a make card
    isArchived = !!b.archived; applyArch(); $('archivel').textContent = isArchived ? 'Unarchive part' : 'Archive part…';
    partCreated = b.brief?.created || ''; updFooter(st);
    const rv = st.revision ?? st.rev; $('tk-revv').textContent = rv != null ? `Rev ${rv}` : ''; $('tk-rev').classList.toggle('hide', rv == null);
    const dlt = downloadLabel(b);
    $('dl').innerHTML = `${DLICON}<span class="lg">Download all files (.zip)</span>`;
    $('dl').setAttribute('aria-label', dlt.split(/[.:] /)[0]); $('dl').title = dlt; // short name; the details are the title (accessible description)
    $('dl').dataset.guide = 'Unzip it and open START_HERE.txt first';
    $('dl').classList.toggle('hide', state !== 'done' && !b.results); // no analysis has run yet: nothing to download
    stopPend = state === 'running' && (b.notes || []).some((n) => n.stop && n.status === 'pending');
    const sp = stopPend ? (b.notes || []).filter((n) => n.stop && n.status === 'pending').pop() : null;
    // with no AI connected nothing runs, so there is nothing to stop
    const stopLock = stopPend && !solving;
    $('stopbtn').hidden = !['running', 'queued'].includes(state) || (aiPaused && !stopPend) || (!stopPend && !solving && !!stall(state, st.updated));
    $('stopbtn').disabled = stopLock;   // a queued or running solver job can always be stopped from here (the earlier Note only reaches your AI)
    // no solver job queued or running (the agent at work): the button only asks the AI to stop, so it does not say "Stop job"
    const stopWord = st.agent ? 'Ask AI to stop' : svQ ? stopLabel({ state: 'queued' }) : 'Stop job';
    $('stopbtn').querySelector('span').textContent = stopLock ? `Stop requested ${tm(sp.at)}` : stopWord;
    $('stopbtn').setAttribute('aria-label', stopLock ? `Stop requested at ${tm(sp.at)}; waiting for ${AI_NAME} to reach a safe point` : stopWord);
    $('stopbtn').title = stopLock ? '' + AI_NAME_CAP + ' halts at its next safe point.' : svQ ? stopTitle({ state: 'queued' }) : '';
    lastSt = st;
    const isDone = st.gate === 'done' && st.state === 'done';
    let bpClosed = null; try { bpClosed = localStorage.getItem('loop-ui-bpane-closed:' + P); } catch { /* storage blocked */ }
    if (isDone && !bpDone && bpClosed !== '1') setBpane(true);
    bpDone = isDone;
    const oq = blockingOpen.slice().sort((x, y) => x.id.localeCompare(y.id));
    $('banner').classList.toggle('hide', !open);
    if (open) {
      const btxt = `${oq[0].text.length > 90 ? oq[0].text.slice(0, 89) + '…' : oq[0].text}`;
      const bt = $('bannertext');
      if (bt.dataset.t !== btxt) {
        bt.dataset.t = btxt; bt.textContent = ''; $('bannercount').textContent = `${open} open question${open > 1 ? 's' : ''}`;
        const lg = document.createElement('span'); lg.className = 'bt-long'; lg.textContent = btxt;
        const sh = document.createElement('span'); sh.className = 'bt-short'; sh.textContent = `${open} open question${open > 1 ? 's' : ''}`;
        bt.append(lg, sh);
      }
    }
    openQPin = oq[0] ? (qTitles[oq[0].id] || qTitle(oq[0])) : '';
    $('samplechip').classList.toggle('hide', !b.sample_geometry);
    for (const id of ['swapstep', 'fea-swap-btn', 'fea-block-btn']) $(id).classList.toggle('hide', !(b.sample_geometry && b.can_upload_step));
    window.__sample = !!b.sample_geometry; // renderResults reads it
    // a console solve that ended after the last status write sets the current step's state too, so the tree and the header pill read the same word
    renderGates({ ...st, gate: stg, state: solveDone ? sv.state : st.state }, b, ['queued', 'solving'].includes(stShort) ? stShort : '');
    lastBriefObj = b.brief || null;
    qNoCad = !(b.viz || []).includes('cad');
    renderQuestions(b.questions);
    renderNotes(b.notes);
    lastMatKeys = b.material_keys || null;
    renderBrief(b.brief);
    window.__report = b.report || '';
    window.__zip = b.zip || [];
    window.__zipReport = !!b.zip_report;   // the zip's own list says whether it holds a report (the server's zip_files), not the page's copy of report.md
    // a solve that finished after the last status write is the current run: results and viewer are not previous-revision
    const stR = solveDone && sv.state === 'done' ? { ...st, gate: 'analysis', state: 'done' } : st;
    renderResults(b.results, b.handcalc, b.topo, b.size, b.analyses, { ...stR, geomNewer: b.geom_newer }, b.props, b.dfm, b.recon);
    mob = { results: b.results }; renderMobKpi();
    window.__cadStep = !!b.cad_step; window.__cadSrc = !!b.cad_src;
    renderExports(b.exports, b.export_check);
    renderReport(b);
    renderPics(b.pics); window.__pics = b.pics || [];
    // a solve that ends as not used deletes its engine lines on the server: when the log shrinks, rebuild the feed from line 0
    const rebuilt = l.next < since;
    if (rebuilt) { $('feedlog').querySelectorAll('.fl:not(#feedincons):not(#feedstall), .fday').forEach((x) => x.remove()); since = 0; Object.assign(l, await api(`/api/parts/${encodeURIComponent(P)}/log?since=0`)); }
    addFeed(l.lines, rebuilt); since = l.next;
    // an untrusted run: the engine's PASS/FAIL check lines are not the verdict, so they read as superseded values
    for (const m of document.querySelectorAll('#feedlog .m[data-chk]')) {
      if (m.dataset.t == null) { m.dataset.t = m.textContent; m.dataset.raw = m.title; }
      m.textContent = inconsRun ? `Results file, not used (disagrees with verdict): ${m.dataset.t.replace(/: (PASS|FAIL)$/, '')}` : m.dataset.t;
      m.title = inconsRun ? 'This run is untrusted (its two stresses disagree), so this engine check is not the verdict. Re-run needed.' : m.dataset.raw;
      m.classList.toggle('superseded', inconsRun);
    }
    $('live').innerHTML = `${state === 'running' && !aiPaused ? '<span class="pulse"></span>' : ''}${open ? 'Waiting on you' : aiPaused && !answeredNow ? readyWord() : changeGate ? (aiLinked ? `Changes requested, ${AI_NAME} redoing ${esc(GLABEL[changeGate])}` : 'Changes requested, waiting for ' + AI_NAME + ' to connect') : answeredNow ? ANS_WAIT() : (state === 'failed' ? failWord : sent(state)) || 'Idle'} · last checked ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    document.body.classList.toggle('frame', isFrame(b));   // a frame takes no STEP file: no upload prompts, no "no 3D model" to-dos (part.css)
    const targetEntry = renderViews(b.viz, b.extra_viz);
    if (targetEntry) {
      document.body.classList.remove('nodata', 'nodata-done');
      document.querySelectorAll('#viewer .rgroup, #viewer .vhud').forEach((g) => { g.inert = false; });
      selPrompt();
      ['t-rb-section', 't-rb-display', 't-rb-inspect'].forEach((id) => { const t = $(id); t.removeAttribute('aria-disabled'); t.removeAttribute('title'); });
      const baseKey = targetEntry.dir + targetEntry.tag;
      window.__vizStamp = b.viz_stamp || {};
      if (!vizKey || (vizKey !== baseKey && !vizKey.startsWith(baseKey + '--'))) {
        if (vizKey) resetLegendRange();
        ensureViewer(targetEntry.tag, targetEntry.dir);
      } else if (vizStale(vizLoadedStamp[baseKey], window.__vizStamp[baseKey])) {
        // a solve rewrote the file this view shows (same name): load it again, as a reload of the page would, so the legend top is the verdict's run
        const k = vizKey; vizKey = null; ensureViewer(k.slice(targetEntry.dir.length), targetEntry.dir);
      }
    } else if (!V) {
      document.body.classList.add('nodata'); document.body.classList.toggle('nodata-done', state === 'done');
      document.body.classList.toggle('stepbuild', stepBuilding() || stepPreparing());
      const noModelWord = stepBuilding() ? `${FM.BUILD_WORD.building}…` : stepPreparing() ? `${FM.BUILD_WORD.preparing}…` : state === 'done' ? 'No 3D model saved' : 'No 3D model yet';
      // no model: the viewer stays on screen (ribbon, HUD, viewport) with its commands disabled and the reason centred inside.
      // The Setup ribbon is never inert: Save, the "+N more reasons" button and Solve's own reason work without a model; fea.js disables each insert that needs faces
      document.querySelectorAll('#viewer .rgroup, #viewer .vhud').forEach((g) => { g.inert = !g.closest('#p-rb-setup'); });
      // the ribbon tabs that only act on a model read as unavailable too (still focusable, so the reason is announced)
      ['t-rb-section', 't-rb-display', 't-rb-inspect'].forEach((id) => { const t = $(id); t.setAttribute('aria-disabled', 'true'); t.title = `${noModelWord}: this tab is off until there is a model`; });
      if (['t-rb-section', 't-rb-display', 't-rb-inspect'].some((id) => $(id).getAttribute('aria-selected') === 'true')) clickId('t-rb-results');
      // the disabled selects say why they are empty instead of "Loading…" or blank
      ['view', 'field'].forEach((id) => { const el = $(id); if (el && (!el.options.length || el.options[0].textContent === 'Loading…' || ['', '–'].includes(el.options[0].textContent.trim()) || /^(No 3D model|Building)/.test(el.options[0].textContent))) { el.innerHTML = `<option value="">${id === 'view' ? noModelWord : 'None'}</option>`; el.disabled = true; } });
      noModelMsg(state, st); updateVMeta();
    }
    b.save_seq = saveSeq;
    window.dispatchEvent(new CustomEvent('fea:bundle', { detail: b }));
  } catch (e) {
    if (e.status === 404) {
      gone = true;
      $('loaderr').innerHTML = `Part not found: ${esc(P)}. It may have been removed, or the link is wrong. <a href="/">All parts</a>`;
      $('title').textContent = 'Part not found'; document.title = 'Part not found - Ratchet Console';
      $('resbody').innerHTML = '<p>Nothing to show: this part does not exist or you have no access to it.</p>';
      $('statebadge').textContent = ''; $('statebadge').className = 'badge hide';
    } else if (e.status === 403) {
      // refused: not from localhost (the server's Host/Origin check); retrying cannot help, so stop polling
      gone = true;
      $('loaderr').innerHTML = 'Refused: this page was not opened from localhost, so it stopped updating. Open the console at its localhost address. <a href="/">All parts</a>';
    } else if (e.status == null) {
      console.error(e);
      $('loaderr').innerHTML = 'This page hit an error while showing the latest update (a page bug, not your connection). Your answers are kept on the server. <button type="button" class="sm" data-reload>Reload page</button>';
    } else if (e.status >= 400 && e.status < 500) { console.error(e); $('loaderr').innerHTML = `The server refused the update request (error ${e.status}). Your answers are kept. <button type="button" class="sm" data-reload>Reload page</button>`; }
    else $('loaderr').innerHTML = e.status >= 500 ? `The server had a problem (error ${e.status}). Your answers are kept. Retrying every 10 s. <button type="button" class="sm" data-retry>Retry now</button>` : `Could not reach the server, so the page may be out of date. Your answers are kept. Retrying every 10 s. <button type="button" class="sm" data-retry>Retry now</button>`;
  }
  running = false;
  if (gone) return;
  if (pending) return tick();
  // a pending Note waits for the agent's reply (reply_to_note): poll fast so its status and reply show live
  const notePending = lastNotes.some((n) => (n.status || 'pending') === 'pending');
  timer = setTimeout(tick, fastPoll ? 1000 : window.__stepExp?.state === 'running' || state === 'running' || state === 'queued' || window.__feaBundle?.solve?.state === 'running' ? 2000 : notePending ? 3000 : 10000);
}
// ---------- expand the 3D view ----------
function setExpanded(on) {
  $('viewer').classList.toggle('expanded', on);
  document.body.classList.toggle('vx', on);
  $('vexpand').setAttribute('aria-pressed', String(on));
  $('vexpand-lbl').textContent = on ? 'Exit' : 'Expand';
}
$('vexpand').addEventListener('click', () => setExpanded(!$('viewer').classList.contains('expanded')));
// phones: the view toolbar keeps one row (Fit, Views, Iso, Reset, More); More shows the rest as a second row and closes after a pick
// the view toolbar shows text labels only when the 3D viewer itself is wide enough (the Files panel narrows it); below 800px it is icons with tooltips
// (#viewer is display: contents, so its own box is empty: measure the 3D stage #canvas instead)
if ($('canvas') && 'ResizeObserver' in window) new ResizeObserver(([e]) => $('viewer').classList.toggle('hud-icons', e.contentRect.width < 800)).observe($('canvas'));
{ const hud = $('vmore').closest('.vhud'), setMore =(on) => { hud.classList.toggle('more-open', on); $('vmore').setAttribute('aria-expanded', String(on)); };
  $('vmore').addEventListener('click', () => setMore(!hud.classList.contains('more-open')));
  hud.addEventListener('click', (e) => { const b = e.target.closest('.hud-more'); if (b) setMore(false); });
  hud.addEventListener('keydown', (e) => { if (e.key === 'Escape' && hud.classList.contains('more-open')) { e.stopPropagation(); setMore(false); $('vmore').focus(); } }); }

// ---------- FEA setup drawer: posts a Note carrying a setup.json merge patch ----------
let setupOpen = false, setupDirty = false, setupSig = '';
window.openSetup = openSetup;
// styled confirm (same look as the Stop dialog) instead of the browser's confirm(); resolves true on the action button
// alt: an optional second action; the promise then resolves to 'alt'
// resolves true (yes), 'alt', 'alt2' or false; `safe`: the yes button destroys nothing, so it is not styled as danger
function ask(title, text, yes, alt, { alt2, no = 'Keep editing', safe } = {}) {
  const d = $('askdlg');
  $('h-ask').textContent = title; $('asktxt').textContent = text; $('askyes').textContent = yes;
  $('askalt').textContent = alt || ''; $('askalt').hidden = !alt;
  $('askalt2').textContent = alt2 || ''; $('askalt2').hidden = !alt2;
  $('askno').textContent = no; $('askyes').className = safe ? 'primary' : 'danger';
  d.returnValue = '';
  d.showModal(); $('askno').focus();
  return new Promise((res) => d.addEventListener('close', () => res(d.returnValue.startsWith('alt') ? d.returnValue : d.returnValue === 'yes'), { once: true }));
}
$('askno').addEventListener('click', () => $('askdlg').close());
$('askyes').value = 'yes';
// after(): what to do once the form is really closed (runs later when the user first confirms discarding edits)
function openSetup(on, after) {
  if (!on && setupOpen && setupDirty) {
    ask('Discard unsent FEA input changes?', 'The values you changed in FEA inputs have not been sent to ' + AI_NAME + '.', 'Discard changes').then((ok) => { if (ok) { setupDirty = false; openSetup(false); after?.(); } });
    return false;
  }
  if (on && setupOpen && setupDirty) return true; // keep the half-edited form
  setupOpen = on;
  $('vsetup-bar').classList.toggle('hide', !on);
  $('vsetup-btn').setAttribute('aria-expanded', String(on));
  $('vsetup-btn').setAttribute('aria-pressed', String(on));
  $('viewer').classList.toggle('setup-open', on);
  if (on) { closeFaceMenu(); setupDirty = false; renderSetupForm(); }
  return true;
}
$('vsetup-btn').addEventListener('click', () => { const was = setupOpen; if (!openSetup(!was, () => clickId('t-l-model'))) return; if (was) clickId('t-l-model'); else { $('lpane').classList.remove('collapsed'); clickId('t-l-setup'); } });

// [path, label, kind]; kind: sel:<a|b>, text, int, num, len, stress, dens
const DEFAULT_HINT = {
  'mesh.size_mm': 'auto: agent picks from part size; rule of thumb: at most half the thinnest wall',
  'mesh.refine': 'fine element size = coarse size ÷ this; typical 2 to 3',
  'mesh.curvature_pts': 'typical 12 to 24 on fillets and holes; 0 turns it off',
  'convergence.tol_pct': 'peak stress change from coarse to fine; typical 5 to 10',
  'modes': 'first N natural frequencies; typical 6 to 10',
  'buckle': 'first N buckling load factors; typical 3 to 5',
  'material.nu': 'typical 0.33 for aluminium, 0.29 for steel',
  'fatigue.Sf_MPa': 'typical 0.3 to 0.5 × ultimate strength after factors',
  'topology.volume_fraction': 'the target comes from you, set it to the share of material to keep; lower keeps less material',
  'criteria.sf_required': 'typical 1.3 to 2 on yield', 'fatigue.sf_required': 'typical 1.2 to 1.5 on Goodman',
};
// fields that only apply to one analysis type: shown only when that type is selected, ignored otherwise
const ONLY_FOR = { modes: 'modal', buckle: 'buckle' };
const syncAnalysisRows = () => {
  const a = $('setupform').querySelector('[data-path="analysis"]')?.value;
  $('setupform').querySelectorAll('.fm-row[data-only]').forEach((r) => (r.hidden = r.dataset.only !== a));
};
const SEL_LABEL = { static: 'Static stress', modal: 'Vibration (modal)', buckle: 'Buckling' };
// the value the agent uses when the field is left empty: the brief's SF for the criteria, "auto" otherwise
const defaultVal = (path) => (path === 'criteria.sf_required' && lastBriefObj?.sf_required != null ? `${lastBriefObj.sf_required} (brief)` : path === 'fatigue.sf_required' && lastBriefObj?.sf_required != null ? `${lastBriefObj.sf_required} (brief)` : 'auto');
const SETUP_SECS = [
  ['Analysis', [['analysis', 'Type', 'sel:static|modal|buckle'], ['modes', 'Number of vibration modes', 'int'], ['buckle', 'Number of buckling modes', 'int']]],
  ['Material', [['material.name', 'Name', 'text'], ['material.E_MPa', 'Young’s modulus', 'stress'], ['material.nu', 'Poisson’s ratio', 'num'],
    ['material.yield_MPa', 'Yield strength', 'stress'], ['material.density_t_mm3', 'Density', 'dens']]],
  ['Mesh', [['mesh.size_mm', 'Element size (coarse)', 'len'], ['mesh.refine', 'Fine-mesh refinement factor', 'num'],
    ['mesh.curvature_pts', 'Elements per circle on curves (0 = off)', 'int'], ['convergence.tol_pct', 'Convergence tolerance (%)', 'num']]],
  ['Pass criteria', [['criteria.sf_required', 'Required static safety factor (ratio, no unit)', 'num']]],
  ['Fatigue', [['fatigue.Sf_MPa', 'Endurance limit (after surface and size factors)', 'stress'], ['fatigue.Sut_MPa', 'Ultimate strength', 'stress'], ['fatigue.sf_required', 'Required fatigue safety factor', 'num']]],
  ['Topology', [['topology.volume_fraction', 'Volume fraction kept (0–1)', 'num']]],
];
const DENS = { si: [1e9, 'g/cm³'], ips: [1e9 * 0.036127292, 'lb/in³'], ips_ksi: [1e9 * 0.036127292, 'lb/in³'] };
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const setPath = (o, p, v) => { const ks = p.split('.'); ks.slice(0, -1).reduce((a, k) => (a[k] ??= {}), o)[ks.at(-1)] = v; };
const fieldName = (el) => (el.labels?.[0]?.textContent || el.getAttribute('aria-label') || 'Value').replace(/\s*\(.*$/, '').trim();
const itemName = (el) => el.closest('li')?.querySelector('.vs-item-head span')?.textContent || 'This item';
const sKind = (kind) => ({ len: [us().len.k, us().len.u], stress: [us().stress.k, us().stress.u], dens: DENS[unitSys] }[kind] || [1, '']);
const regTxt = (r) => (typeof r === 'string' ? r : JSON.stringify(r)).slice(0, 60);

function setupItems(s) {
  const out = [];
  (s.bcs || []).forEach((b, i) => out.push(['bcs', i, `Fixture ${regTxt(b.region)}`, b]));
  (s.loads || []).forEach((l, i) => out.push(['loads', i, `Load ${l.type} on ${regTxt(l.region)}`, l]));
  (s.steps || []).forEach((st, j) => (st.loads || []).forEach((l, i) => out.push([`steps.${j}`, i, `Load case ${st.name}: ${l.type} on ${regTxt(l.region)}`, l])));
  (s.connections || []).forEach((c, i) => out.push(['connections', i, `Connection ${c.type} ${c.name || ''}`]));
  (s.mesh?.local || []).forEach((m, i) => out.push(['mesh.local', i, `Local mesh ${fmtLen(m.size_mm)} ${us().len.u} ${m.box ? 'in a box' : 'on Face ' + (m.faces || []).join(', ')}`]));
  return out;
}
// editable inputs for one load or fixture: force/moment vectors, pressure, fixture DOFs (list = 'bcs' | 'loads' | 'steps.N')
const dispNum = (v, k) => String(+(v * k).toPrecision(6));
function editFields(list, i, o) {
  const f = [], at = `data-edit="${list}" data-i="${i}"`;
  for (const [key, kind, lbl] of [['vector', 'force', 'Force'], ['force', 'force', 'Force'], ['moment', 'moment', 'Moment']]) {
    if (!Array.isArray(o?.[key]) || o[key].length !== 3) continue;
    const k = us()[kind].k;
    f.push(`<span class="vs-vec"><span class="muted">${lbl} (${us()[kind].u})</span>${o[key].map((x, c) => `<input type="number" step="any" inputmode="decimal" aria-label="${lbl} ${'XYZ'[c]}" ${at} data-f="${key}" data-c="${c}" data-kind="${kind}" data-init="${dispNum(x, k)}" value="${dispNum(x, k)}">`).join('')}</span>`);
  }
  if (typeof o?.p_MPa === 'number') {
    const k = us().stress.k;
    f.push(`<span class="vs-vec"><span class="muted">Pressure (${us().stress.u})</span><input type="number" step="any" inputmode="decimal" aria-label="Pressure" ${at} data-f="p_MPa" data-kind="stress" data-init="${dispNum(o.p_MPa, k)}" value="${dispNum(o.p_MPa, k)}"></span>`);
  }
  if (list === 'bcs' && Array.isArray(o?.dofs)) {
    const ds = [...new Set([1, 2, 3, ...o.dofs])].sort();
    f.push(`<span class="vs-vec"><span class="muted">Fixed directions</span>${ds.map((d) => `<label class="vs-dof"><input type="checkbox" ${at} data-dof="${d}"${o.dofs.includes(d) ? ' checked' : ''}> ${({1:'Ux',2:'Uy',3:'Uz',4:'Rx',5:'Ry',6:'Rz'})[d] || d}</label>`).join('')}</span>`);
  }
  return f.length ? `<div class="vs-edit">${f.join('')}</div>` : '';
}
const secOpen = new Set(['Analysis', 'Mesh', 'Current loads, fixtures, connections']);
const secHtml = (h, body) => `<details class="vs-sec" data-sec="${esc(h)}"${secOpen.has(h) ? ' open' : ''}><summary>${esc(h)}</summary>${body}</details>`;

let setupExpanded = false;
// the last MCP run was refused (not solved): setup.json holds the refused setup while the result shown is the earlier one
const refusedNote = () => (window.__feaBundle?.setup_refused ? '<p class="verdict untrusted" role="status"><b>Refused, not solved:</b> the result shown is from the previous setup</p>' : '');
function renderSetupForm() {
  const s = lastSetup || {};
  setupSig = JSON.stringify(lastSetup) + unitSys + refusedNote();
  // before the FEA inputs gate the agent has not chosen these yet: one summary line, the full form on request
  const gi = GATES.indexOf(window.__gate);
  const brief = !setupExpanded && gi >= 0 && gi < GATES.indexOf('setup') && !setupItems(s).length;
  $('vs-intro').hidden = brief;
  if (brief) {
    const sf = getPath(s, 'criteria.sf_required') ?? lastBriefObj?.sf_required;
    $('setupform').innerHTML = refusedNote() + `<p class="vs-sum">${esc(SEL_LABEL[s.analysis] || 'Static stress')} · mesh ${s.mesh?.size_mm != null ? `${esc(fmtLen(s.mesh.size_mm))} ${esc(us().len.u)}` : 'auto'} · required SF ${sf != null ? esc(fmt(sf)) : 'from the brief'}.</p>`
      + `<p class="hint">${AI_NAME_CAP} sets the FEA inputs at the FEA inputs step and asks you to check them there. Change them now only if you already know a value.</p>`
      + `<div class="fm-actions"><button type="button" id="vs-expand">Edit FEA inputs now</button></div>`;
    return;
  }
  let n = 0;
  const row = ([path, label, kind]) => {
    const id = `vs-${n++}`, v = getPath(s, path);
    if (kind.startsWith('sel:')) {
      const opts = kind.slice(4).split('|'), cur = v ?? opts[0];
      return `<div class="fm-row"><label for="${id}">${esc(label)}</label><select id="${id}" data-path="${path}" data-kind="sel" data-init="${esc(cur)}">${opts.map((o) => `<option value="${o}"${o === cur ? ' selected' : ''}>${esc(SEL_LABEL[o] || o)}</option>`).join('')}</select></div>`;
    }
    const [k, u] = sKind(kind), init = typeof v === 'number' ? String(+(v * k).toPrecision(6)) : (v ?? '');
    const type = kind === 'text' ? 'text' : 'number', only = ONLY_FOR[path];
    return `<div class="fm-row"${only ? ` data-only="${only}"` : ''}><label for="${id}">${esc(label)}${u ? ` (${u})` : ''}</label><input id="${id}" type="${type}"${type === 'number' ? ' step="any" inputmode="decimal"' : ''} data-path="${path}" data-kind="${kind}" data-init="${esc(init)}" value="${esc(init)}" placeholder="${v == null ? esc(defaultVal(path)) : ''}"${DEFAULT_HINT[path] ? ` title="${esc(DEFAULT_HINT[path])}"` : ''}>${DEFAULT_HINT[path] ? `<span class="fm-hint">${v == null ? `Empty = ${esc(defaultVal(path))}; ` : ''}${esc(DEFAULT_HINT[path].replace(/^auto: /, ''))}</span>` : ''}</div>`;
  };
  const drop = (blk) => (s[blk] ? `<label class="dof-chip vs-drop"><input type="checkbox" data-drop="${blk}"><span>Turn off ${blk}</span></label>` : '');
  const items = setupItems(s);
  // the brief's load locations are only words (typed before any model): list them until a load is tied to a face
  const untied = lastBriefObj?.load_cases && !(s.loads || []).length && !(s.steps || []).some((st) => st.loads?.length);
  $('setupform').innerHTML = refusedNote() + (untied ? `<p class="hint"><b>Loads from your brief, not yet on a face:</b> ${esc(lastBriefObj.load_cases)}. Click each loaded face in the 3D view (Face tool) to add its load.</p>` : '')
    + (lastBriefObj?.supports && !(s.bcs || []).length ? `<p class="hint"><b>Supports from your brief, not yet on a face:</b> ${esc(lastBriefObj.supports)}. Click each held face in the 3D view (Face tool) to add its support.</p>` : '')
    + (lastSetup ? '' : '<p class="hint">No analysis settings yet. Values entered here go to ' + AI_NAME + ' as its starting FEA inputs.</p>')
    + (items.length ? secHtml('Current loads, fixtures, connections', `<ul class="vs-items">${items.map(([list, i, t, o]) => `<li><div class="vs-item-head"><label><input type="checkbox" data-rm="${list}" data-i="${i}"> Remove</label> <span>${esc(t)}</span></div>${editFields(list, i, o)}</li>`).join('')}</ul><p class="hint">Edit a value in place or tick Remove, then send.</p>`) : '')
    + SETUP_SECS.map(([h, rows]) => secHtml(h, `<div class="vs-grid">${rows.map(row).join('')}</div>${h === 'Fatigue' ? drop('fatigue') : h === 'Topology' ? drop('topology') : ''}`)).join('')
    + secHtml('Extra checks', `<div class="vs-grid">`
      + `<div class="fm-row"><label for="vs-fmin">Lowest natural frequency at least (Hz)</label><input id="vs-fmin" type="number" step="any" min="0" inputmode="decimal"></div>`
      + `<div class="fm-row"><label for="vs-bmin">Buckling load factor at least</label><input id="vs-bmin" type="number" step="any" min="0" inputmode="decimal"></div></div>`
      + `<p class="hint">Run as extra analyses next to the static one.</p>`)
    + `<div class="fm-row"><label for="vs-text">Anything else <span class="muted">(optional)</span></label><textarea id="vs-text" rows="2" placeholder="e.g. use second-order contact on the bolt seats; add a 2 g lateral load case"></textarea></div>`
    + `<p class="fm-err" id="vs-err" role="alert"></p><p class="hint" id="vs-ok" role="status"></p>`
    + `<div class="reason confirm hide" id="vs-confirm" role="group" aria-labelledby="vs-ctitle"><p id="vs-ctitle"><b>Send these FEA input changes?</b></p><ul class="vs-lines" id="vs-lines"></ul><p class="hint">${AI_NAME_CAP} applies them at its next step and reruns the analyses they affect. You can undo for ${UNDO_MS / 1000} s after confirming.</p><div class="opts"><button type="button" class="primary" id="vs-yes">Confirm and send</button><button type="button" id="vs-no">Cancel</button></div></div>`
    + `<div class="fm-actions"><button type="submit" class="primary" id="vs-go">Review FEA inputs</button><button type="button" id="vs-reset">Reset</button></div>`;
  syncAnalysisRows();
}

// returns {patch, lines} or {err}; pure on the form + setup so it can be checked
function buildSetupPatch(form, s) {
  const patch = {}, lines = [];
  for (const el of form.querySelectorAll('[data-path]')) {
    const val = el.value.trim();
    if (val === el.dataset.init || val === '' || el.closest('.fm-row')?.hidden) continue;
    const { path, kind } = el.dataset;
    let v = val;
    if (!['sel', 'text'].includes(kind)) {
      const num = Number(val);
      if (!isFinite(num)) return { err: `${fieldName(el)} must be a number.`, el };
      if (kind === 'int' && !Number.isInteger(num)) return { err: `${fieldName(el)} must be a whole number.`, el };
      v = kind === 'int' || kind === 'num' ? num : +(num / sKind(kind)[0]).toPrecision(6);
      if (['mesh.size_mm', 'material.E_MPa', 'material.yield_MPa', 'material.density_t_mm3'].includes(path) && v <= 0) return { err: `${fieldName(el)} must be more than 0.`, el };
      if (path === 'material.nu' && !(v >= 0 && v < 0.5)) return { err: 'Poisson’s ratio must be in [0, 0.5).', el };
      if (path === 'convergence.tol_pct' && !(v >= 0.1 && v <= 50)) return { err: 'Convergence tolerance must be 0.1 to 50 %.', el };
      if (['modes', 'buckle'].includes(path) && v < 1) return { err: `${fieldName(el)} must be at least 1.`, el };
      if (path === 'mesh.refine' && v <= 1) return { err: 'Refine ratio must be > 1.', el };
      if (path === 'topology.volume_fraction' && !(v > 0 && v < 1)) return { err: 'Volume fraction must be between 0 and 1.', el };
    }
    setPath(patch, path, v);
    const old = getPath(s, path);
    lines.push(`${path} = ${typeof v === 'string' ? v : +v.toPrecision(6)}${old != null ? ` (was ${old})` : ''}`);
  }
  for (const el of form.querySelectorAll('[data-drop]:checked')) { patch[el.dataset.drop] = null; lines.push(`turn off ${el.dataset.drop}`); }
  const rm = {}, ed = {};
  for (const el of form.querySelectorAll('[data-rm]:checked')) (rm[el.dataset.rm] ??= new Set()).add(+el.dataset.i);
  // in-place edits of existing loads / fixtures (applied before removal; indices refer to the current setup)
  const addEdit = (list, e) => (ed[list] ??= []).push(e);
  const dofGroups = {};
  for (const el of form.querySelectorAll('[data-edit]')) {
    const { edit: list, f, kind } = el.dataset, i = +el.dataset.i;
    if (el.dataset.dof) { (dofGroups[`${list}|${i}`] ??= []).push(el); continue; }
    const val = el.value.trim();
    if (val === el.dataset.init) continue;
    const num = Number(val);
    if (val === '' || !isFinite(num)) return { err: `${itemName(el)}: ${fieldName(el)} needs a number.`, el };
    const v = +(num / sKind(kind)[0]).toPrecision(6), c = el.dataset.c == null ? null : +el.dataset.c;
    addEdit(list, { i, f, c, v });
    lines.push(`edit ${list}[${i}] ${f}${c == null ? '' : '.' + 'xyz'[c]} = ${v}`);
  }
  for (const [key, els] of Object.entries(dofGroups)) {
    const [list, i] = [key.split('|')[0], +key.split('|')[1]], now = els.filter((e) => e.checked).map((e) => +e.dataset.dof).sort();
    const was = [...(getPath(s, list)?.[i]?.dofs || [])].sort();
    if (now.join() === was.join()) continue;
    if (!now.length) return { err: `${itemName(els[0])} must stay fixed in at least one direction (X, Y or Z), or tick Remove.`, el: els[0] };
    addEdit(list, { i, f: 'dofs', c: null, v: now });
    lines.push(`edit ${list}[${i}] dofs = [${now.join(', ')}]`);
  }
  for (const list of new Set([...Object.keys(rm), ...Object.keys(ed)])) {
    const steps = list.startsWith('steps.') ? structuredClone(patch.steps || s.steps) : null, j = steps ? +list.slice(6) : 0;
    let arr = structuredClone(steps ? steps[j].loads : getPath(s, list) || []);
    for (const { i, f, c, v } of ed[list] || []) { if (c == null) arr[i][f] = v; else arr[i][f][c] = v; }
    if (rm[list]) { arr = arr.filter((_, i) => !rm[list].has(i)); lines.push(`remove ${rm[list].size} from ${list}`); }
    if (steps) { steps[j].loads = arr; patch.steps = steps; } else setPath(patch, list, arr);
  }
  const fmin = form.querySelector('#vs-fmin')?.value.trim(), bmin = form.querySelector('#vs-bmin')?.value.trim();
  if (fmin) lines.push(`add a modal check (extra analysis): lowest natural frequency >= ${fmin} Hz`);
  if (bmin) lines.push(`add a buckling check (extra analysis): load factor >= ${bmin}`);
  const txt = form.querySelector('#vs-text')?.value.trim();
  if (txt) lines.push(txt);
  if (!lines.length) return { err: 'Nothing changed yet.' };
  return { patch: Object.keys(patch).length ? patch : null, lines };
}

$('setupform').addEventListener('input', (e) => { setupDirty = true; $('vs-ok').textContent = ''; if (e.target.dataset?.path === 'analysis') syncAnalysisRows(); });
$('setupform').addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.sec) d.open ? secOpen.add(d.dataset.sec) : secOpen.delete(d.dataset.sec); }, true);
let vsPending = null;
const vsClose = () => { vsPending = null; $('vs-confirm')?.classList.add('hide'); const g = $('vs-go'); if (g) g.disabled = false; };
$('setupform').addEventListener('click', async (e) => {
  const id = e.target.closest('button')?.id;
  if (id === 'vs-reset') { vsClose(); setupDirty = false; renderSetupForm(); }
  if (id === 'vs-expand') { setupExpanded = true; renderSetupForm(); $('setupform').querySelector('select, input')?.focus(); return; }
  else if (id === 'vs-no') { vsClose(); $('vs-go').focus(); }
  else if (id === 'vs-yes' && vsPending) {
    const r = vsPending, err = $('vs-err'), yes = $('vs-yes');
    $('setupform').querySelectorAll('#vs-confirm button').forEach((b) => (b.disabled = true));
    // same UNDO_MS undo window as gate answers: nothing reaches the agent until it runs out
    const undone = await holdUndo('FEA input changes', yes);
    if (undone) { $('setupform').querySelectorAll('#vs-confirm button').forEach((b) => (b.disabled = false)); yes.textContent = 'Confirm and send'; toast('Undone. Nothing was sent.'); yes.focus(); return; }
    try {
      await postNote(`[FEA inputs] ${r.lines.join('; ')}`, null, false, r.patch);
      vsPending = null; setupDirty = false; renderSetupForm();
      $('vs-ok').textContent = 'Sent. ' + AI_NAME_CAP + ' applies it at its next step and reruns what it affects.';
      toast('FEA inputs sent', { kind: 'success' });
      tick(true);
    } catch (ex) { err.textContent = ex.message; $('setupform').querySelectorAll('#vs-confirm button').forEach((b) => (b.disabled = false)); yes.textContent = 'Confirm and send'; }
  }
});
$('setupform').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = $('setupform'), err = $('vs-err'), go = $('vs-go');
  err.textContent = '';
  form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
  const r = buildSetupPatch(form, lastSetup || {});
  if (r.err) { vsClose(); err.textContent = r.err; r.el?.setAttribute('aria-invalid', 'true'); r.el?.focus(); return; }
  vsPending = r; go.disabled = true;
  $('vs-lines').innerHTML = r.lines.map((l) => `<li>${esc(l)}</li>`).join('');
  $('vs-confirm').classList.remove('hide'); $('vs-yes').focus();
});
// UNDO_MS hold with an Undo toast and Esc; leaving the page cancels. Resolves true when undone.
function holdUndo(what, btn, reg, forTitle) {
  // one deadline drives the button, the toast and the send, so the label is read off the same clock that sends;
  // the clock starts when the toast appears, so the first label is exactly UNDO_MS / 1000 (the Help number)
  let end = 0, tt, cd;
  const secs = () => Math.min(UNDO_MS / 1000, Math.max(0, Math.ceil((end - Date.now()) / 1000)));
  const head = forTitle ? `Sending ${what} for ${forTitle}` : `Sending ${what}`;
  // ONE Undo, beside the countdown button: the toast only announces, so two Undos never show at once
  const show = () => { btn.textContent = `Sending in ${secs()} s…`; const m = tt?.querySelector('.kb-toast-msg'); if (m) m.textContent = `${head} in ${secs()} s. Undo beside the button cancels it.`; };   // one countdown in both places
  btn.setAttribute('aria-busy', 'true');
  const undoBtn = document.createElement('button'); undoBtn.type = 'button'; undoBtn.className = 'btn'; undoBtn.textContent = 'Undo';
  btn.after(undoBtn);
  return new Promise((res) => {
    // a hidden tab throttles timers: the label catches up as soon as the tab shows again (nothing pauses; the deadline never moves)
    const onVis = () => { if (!document.hidden && Date.now() < end) show(); };
    const done = (u) => { clearInterval(cd); tt?.remove(); undoBtn.remove(); document.removeEventListener('visibilitychange', onVis); btn.removeAttribute('aria-busy'); window.removeEventListener('keydown', onKey, true); window.removeEventListener('beforeunload', onLeave); window.removeEventListener('pagehide', onHide); res(u); };
    // Esc that closes a face menu, a tool mode or the expanded viewer does only that; it does not cancel the send
    const onKey = (e) => { if (e.key === 'Escape' && !fmState.open && toolMode === 'pick' && !$('viewer').classList.contains('expanded')) { e.stopImmediatePropagation(); done(true); } };
    const onLeave = (e) => { e.preventDefault(); e.returnValue = ''; };
    // leaving the page sends the held FEA input change rather than cancelling it
    const onHide = () => done(false);
    undoBtn.addEventListener('click', () => done(true)); document.addEventListener('visibilitychange', onVis);
    tt = toast('', { kind: 'info', ms: UNDO_MS });
    tt.classList.add('kb-toast-hold'); // phones: the hold toast moves to the top so it never covers the sticky Undo
    end = Date.now() + UNDO_MS;
    const m = document.createElement('span'); m.className = 'kb-toast-msg'; tt.prepend(m); show();
    cd = setInterval(() => { if (Date.now() >= end) { btn.textContent = 'Sending…'; done(false); } else show(); }, 200);
    reg?.(done);
    window.addEventListener('keydown', onKey, true); window.addEventListener('beforeunload', onLeave); window.addEventListener('pagehide', onHide);
  });
}
function syncSetupForm() {
  if (setupOpen && !setupDirty && JSON.stringify(lastSetup) + unitSys + refusedNote() !== setupSig) renderSetupForm();
}

// #dl is a button, not a link: a link can be saved (middle click, "Save link as") without passing the sample bar warning
function saveZip() {
  Object.assign(document.createElement('a'), { href: `/api/parts/${encodeURIComponent(P)}/deliverable.zip`, download: '' }).click();
  toast(`Downloading all files (.zip). ${$('dl').dataset.guide || 'Unzip it and open START_HERE.txt first'}.`, { ms: 10000 });
}
$('dl').addEventListener('click', async () => {
  if (!window.__sample) { saveZip(); return; }
  // the sample bar zip is not the user's deliverable: say so BEFORE any file is saved, with the way to get their own
  const can = window.__canStep, anyway = 'Download sample bar .zip anyway';
  const a = await ask('This .zip is for the sample bar, not your part', 'Nothing has been downloaded yet. This .zip is not a deliverable for your design.'
    + (can ? ' For your own part, replace the bar with your STEP file (one solid body, .step or .stp). No CAD file? Make a block by size instead. Then add supports and loads, press Full check, and Download again.' + (aiUrl === '' ? '' : ' For other shapes, ' + AI_NAME + ' can make the model: see the Results tab.') : ''),
    can ? 'Upload your STEP file' : anyway, can ? anyway : '', { alt2: can && 'Make a block by size', no: 'Cancel', safe: true });
  if (!a) return;
  if (a === 'alt2') return askBlock();
  if (can && a !== 'alt') { $('swapstep').click(); return; }
  saveZip();
});
// a tab brought back to the front refreshes at once: a background tab's timers are throttled, so its header could trail another page
document.addEventListener('visibilitychange', () => { if (P && !document.hidden && !running) { clearTimeout(timer); tick(); } });
if (!P) $('loaderr').innerHTML = 'No part chosen. <a href="/">Pick one from All parts</a>.'; else window.__firstTick = tick();

// ---------- shortcuts, palette, copy link (kb.js) ----------
const clickId = (id) => $(id)?.click();
// one leave guard for every in-app way back to the parts list (keyboard g, palette); the back link and tab close use beforeunload
let leaving = false;
// an answer still in its undo window is unsent too: leaving would send it on the way out, so the leave prompt names it
const unsentWork = () => !!(setupDirty || Object.values(holds).some((h) => h.undo) || [...document.querySelectorAll('#qlist textarea')].some((t) => t.value.trim()));
// setup edits (the FEA draft in fea.js) autosave; one not yet saved is saved before the page leaves, and a failed save keeps the page
const setupUnsaved = () => !!window.fea?.dirty?.();
const go = (href) => { leaving = true; location.href = href; };
async function leaveTo(href) {
  if (setupUnsaved() && !(await window.fea.save())) return;   // a failed save shows its own error and keeps the page
  if (unsentWork()) { ask('Leave this part?', 'Your unsent note, answer reason or FEA input changes will be lost.', 'Leave without sending').then((ok) => ok && go(href)); return; }
  go(href);
}
function goHome() {
  if (setupUnsaved()) { leaveTo('/'); return; }
  if (unsentWork()) { ask('Leave this part?', 'Your unsent note, answer reason or FEA input changes will be lost.', 'Leave without sending').then((ok) => ok && go('/')); return; }
  go('/');
}
// in-app links on the part page (All parts, any same-origin link) ask first while the setup draft has unsaved edits
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
  const u = new URL(a.href);
  if (u.origin !== location.origin || (u.pathname === location.pathname && u.search === location.search)) return;
  if (leaving || !setupUnsaved()) return;
  e.preventDefault();
  leaveTo(u.href);
}, true);
const copyLink = async (lbl) => {
  // a menu click passes its label span (Copied shows there); a shortcut or the palette has no button, so it keeps the toast
  const b = lbl instanceof HTMLElement ? lbl : null;
  try { await navigator.clipboard.writeText(location.href); if (b) copied(b); else toast('Link copied', { kind: 'success' }); }
  catch { toast('Could not copy the link', { kind: 'error' }); }
};
const openQuestion = (qid) => {
  clickId('t-l-q'); $('lpane').classList.remove('collapsed');
  const c = document.querySelector(`#qlist [data-qid="${qid}"]`);
  const open = c?.classList.contains('open');
  c?.scrollIntoView({ block: open ? 'start' : 'nearest' });
  (open ? c : c?.querySelector('summary') || c)?.focus?.({ preventScroll: true });
};
function saveImage() {
  if (!V) return;
  V.draw();
  const a = document.createElement('a');
  a.download = `${P || 'part'}-${$('field').value || 'view'}.png`.replace(/[^\w.-]+/g, '-');
  a.href = V.renderer.domElement.toDataURL('image/png');
  a.click();
  toast('Image saved', { kind: 'success' });
}
const STD = [['front', 'Front'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right'], ['top', 'Top'], ['bottom', 'Bottom'], ['iso', 'Isometric'], ['normal', 'Normal to face']];
const RTABS = [['t-r-results', 'Results'], ['t-r-files', 'Files']]; // the job feed is the header Jobs popover
shortcuts([
  { keys: 'F', label: 'Fit view', group: 'View' },
  { keys: 'Alt+1..8', label: 'Standard views (front, back, left, right, top, bottom, iso, normal)', group: 'View' },
  { keys: 'P', label: 'Save the 3D view as a PNG picture', group: 'View', run: saveImage },
  { keys: 'Esc', label: 'Close menu, cancel tool, exit expanded view', group: 'View' },
  { keys: 'Ctrl+Left-click', label: 'Add or remove a face from the selection', group: 'View' },
  { keys: 'Right-click a face', label: 'Face actions', group: 'View' },
  { keys: '[', label: 'Collapse or expand the left pane', group: 'Panes', run: () => clickId('lcollapse') },
  { keys: ']', label: 'Collapse or expand the right pane', group: 'Panes', run: () => clickId('rcollapse') },
  ...RTABS.map(([id, l], i) => ({ keys: String(i + 1), label: `Right pane: ${l}`, group: 'Panes', run: () => { $('rpane').classList.remove('collapsed'); clickId(id); } })),
  { keys: 'q', label: 'Answer the next open question', group: 'Go', run: () => { const c = document.querySelector('#qlist .q.open[data-qid]'); if (c) openQuestion(c.dataset.qid); else toast('No open question', { kind: 'info' }); } },
  { keys: 's', label: 'Left pane: Steps', group: 'Panes', run: () => { clickId('t-l-model'); requestAnimationFrame(() => $('gatemap')?.querySelector('li[tabindex="0"]')?.focus()); } },
  { keys: 'n', label: 'New note', group: 'Go', run: () => { clickId('t-l-notes'); $('ntext')?.focus(); } },
  { keys: 'i', label: 'Left pane: FEA inputs', group: 'Panes', run: () => { clickId('t-l-setup'); requestAnimationFrame(() => (document.querySelector('#featree button.tn[tabindex="0"]') || document.querySelector('#featree button.tn'))?.focus()); } },
  { keys: 'g', label: 'Back to all parts', group: 'Go', run: goHome },
  { keys: 'c', label: 'Copy link', group: 'Go', run: copyLink },
  { keys: 'Mod+K', label: 'Command palette', group: 'Go' },
  { keys: 'Left-drag', label: 'Rotate (trackpad fallback); left click selects', group: 'Viewer mouse' },
  { keys: 'Middle-drag', label: 'Rotate', group: 'Viewer mouse' },
  { keys: 'Ctrl+Middle-drag, Right-drag', label: 'Pan', group: 'Viewer mouse' },
  { keys: 'Scroll', label: 'Zoom toward the cursor', group: 'Viewer mouse' },
  { keys: 'Shift+Middle-drag', label: 'Zoom', group: 'Viewer mouse' },
  { keys: 'Left-click', label: 'Select a face (again, empty space or Esc: deselect)', group: 'Viewer mouse' },
]);
cmdPalette(() => [
  ...[...document.querySelectorAll('#qlist [data-qid]')].map((c) => ({ label: (c.querySelector('.qtitle')?.textContent || c.querySelector('.qsum-main')?.textContent || 'Question').trim(), hint: c.dataset.qid.toUpperCase() + ' · ' + (c.querySelector('.qtext')?.textContent || c.querySelector('summary')?.textContent || '').trim().slice(0, 70), group: 'Questions', run: () => openQuestion(c.dataset.qid) })),
  // every outline node (supports, loads, results...) by its label: picking one selects it and shows its Details
  ...[...document.querySelectorAll('#featree button.tn[data-fea]')].map((b) => ({ label: b.querySelector('span')?.textContent.trim() || 'Outline item', hint: 'Outline', group: 'Outline', run: () => { clickId('t-l-setup'); const n = document.querySelector(`#featree button.tn[data-fea="${CSS.escape(b.dataset.fea)}"]`); n?.click(); n?.focus(); } })),
  ...RTABS.map(([id, l]) => ({ label: l, hint: 'Right pane', group: 'Panes', run: () => { $('rpane').classList.remove('collapsed'); clickId(id); } })),
  ...[['t-rb-results', 'Viewer'], ['t-rb-section', 'Section'], ['t-rb-display', 'Display'], ['t-rb-inspect', 'Inspect']].map(([id, l]) => ({ label: l, hint: 'Ribbon tab', group: 'Ribbon', run: () => clickId(id) })),
  ...STD.map(([k, l]) => ({ label: `${l} view`, group: 'View', run: () => V && stdView(k) })),
  { label: 'Fit view', group: 'View', run: () => V && fitView() },
  ...[['si', 'mm·MPa·N'], ['ips', 'in·psi·lbf'], ['ips_ksi', 'in·ksi·lbf']].map(([u, l]) => ({ label: `Units: ${l}`, hint: 'Display units', group: 'View', run: () => { unitEl.value = u; unitEl.dispatchEvent(new Event('change')); } })),
  ...[['t-l-model', 'Steps'], ['t-l-q', 'Questions'], ['t-l-notes', 'Notes'], ['t-l-setup', 'FEA inputs']].map(([id, l]) => ({ label: l, hint: 'Left pane', group: 'Panes', run: () => clickId(id) })),
  // the More menu's actions, by the same names
  { label: 'Add a note', hint: 'Write a note for ' + AI_NAME + ' to read', group: 'Actions', run: () => document.querySelector('#moremenu [data-go="note"]')?.click() },
  { label: 'Open report', hint: 'Final report for this part (opens a page)', group: 'Actions', run: () => document.querySelector('#moremenu [data-go="report"]')?.click() },
  { label: 'Download all files (.zip)', group: 'Actions', run: () => clickId('dl') },
  { label: 'Copy link', group: 'Actions', run: copyLink },
  { label: 'Archive or unarchive part', group: 'Actions', run: () => clickId('archivebtn') },
  { label: 'All parts', group: 'Go', run: goHome },
  ...HELP_TOPICS.map(([id, label, hint]) => ({ label, hint, group: 'Help', run: () => loopHelp(id) })),
]);
$('m-ai').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(aiPromptNow || continuePrompt()); toast('AI prompt copied', { kind: 'success' }); }
  catch { toast('Could not copy: open Loop steps and select the prompt by hand', { kind: 'error' }); }
});
$('copylink').addEventListener('click', () => copyLink($('copylink').querySelector('span')));
// Skip to outline: opens the Steps tab and focuses the tree's current item (its one Tab stop)
$('skipout')?.addEventListener('click', (e) => {
  e.preventDefault(); clickId('t-l-model');
  // the Setup tree's current item first (the first tabindex=0 was a Loop steps button, outside the tree)
  const t = $('otree'); (t.querySelector('[role="treeitem"][tabindex="0"]') || t.querySelector('[role="treeitem"]') || t.querySelector('[tabindex="0"]') || t.querySelector('a[href], button:not([disabled]), summary'))?.focus();
});
// a visible key hint while the Setup tree has focus
$('featree')?.addEventListener('focusin', () => { const h = $('treehint'); if (h) h.hidden = false; });
$('featree')?.addEventListener('focusout', (e) => { const h = $('treehint'); if (h && !$('featree').contains(e.relatedTarget)) h.hidden = true; });
// phones: while a toast shows, the scroll areas reserve its height at the bottom (part.css), so the text they end with stays reachable above it
setInterval(() => { const r = document.querySelector('.kb-toasts'), h = r && r.children.length ? r.offsetHeight : 0; document.body.classList.toggle('toast-on', h > 0); document.documentElement.style.setProperty('--toast-h', `${h}px`); }, 250);
// archive hides the part from the home list and counts (files are kept); unarchive brings it back
$('archivebtn').addEventListener('click', async () => {
  const on = !isArchived;
  if (on && !await ask('Archive this part?', 'It leaves the parts list and the counts on the home page. Nothing is deleted: files, results and questions are kept, and you can unarchive it from the Archived filter on the home page or from this menu.', 'Archive part', undefined, { no: 'Cancel' })) return;
  await setArchived(on, true);
  $('morebtn').focus();   // back to the menu's button, not the tree
});
// both directions get an Undo toast that flips it back
async function setArchived(on, undoable) {
  try {
    await api(`/api/parts/${encodeURIComponent(P)}/archive`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archived: on }) });
    isArchived = on; applyArch(); $('archivel').textContent = on ? 'Unarchive part' : 'Archive part…';
    toast(on ? 'Part archived. Unarchive it from this menu or the home page.' : 'Part unarchived', { kind: 'success', ...(undoable ? { action: { label: 'Undo', fn: () => setArchived(!on, false) } } : {}) });
  } catch (e) { toast(e.message, { kind: 'error' }); }
}
// an archived part shows one pill in place of the stage pill (no "waiting for your AI"), with Unarchive beside it
function applyArch() { $('archbadge').hidden = !isArchived; $('statebadge').hidden = isArchived; $('unarchbtn').hidden = !isArchived; }
$('unarchbtn').addEventListener('click', () => setArchived(false, true));
// empty-state buttons: data-goto = click that tab id, data-focus = focus that field
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-goto],[data-focus]');
  if (!b) return;
  if (b.dataset.goto === 't-r-feed') { setJobs(true); return; } // the job feed is the header Jobs popover now
  if (b.dataset.goto) {
    const res = b.dataset.goto.startsWith('t-r-');
    // desktop draws Results inside the left column, so a collapsed column has to open too
    if (res) { $('rpane')?.classList.remove('collapsed'); if ($('lpane').classList.contains('collapsed')) clickId('lcollapse'); }
    clickId(b.dataset.goto);
    if (res) { $('rpane')?.scrollIntoView({ block: 'nearest' }); const pn = $(b.dataset.goto.replace('t-r-', 'p-r-')); if (pn) { pn.scrollTop = 0; pn.scrollIntoView({ block: 'nearest' }); } } // stacked layouts: Results is below the viewport; an already-open Results tab still shows its top
  }
  if (b.dataset.focus) { $(b.dataset.focus)?.scrollIntoView({ block: 'nearest' }); $(b.dataset.focus)?.focus(); }
});
// results "Next step": points at the open question
const syncNext = () => {
  const q = document.querySelector('#qlist .q.open[data-qid]'), n = $('nextstep');
  n.hidden = !q || !$('p-l-q').hidden || !!document.querySelector('#qlist .q.open[data-qid]')?.offsetParent;
  if (!q) { $('nextbtn').textContent = ''; delete $('nextbtn').dataset.qid; }   // no stale 'Answer the ... question' text left behind once it is answered
  if (q) { const stp = (q.querySelector('.qmeta .qstep')?.textContent || '').trim(); $('nextbtn').textContent = /cad/i.test(stp) ? 'Check the CAD geometry to continue' : stp ? `Answer the ${stp.toLowerCase()} question to continue` : 'Answer the question to continue'; $('nextbtn').title = q.dataset.qid.toUpperCase(); $('nextbtn').dataset.qid = q.dataset.qid; }
};
$('nextbtn').addEventListener('click', (e) => openQuestion(e.currentTarget.dataset.qid));
// an answered card is the same element with its class changed (open to answered): watch the class too, so Next step clears
new MutationObserver(syncNext).observe($('qlist'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
document.querySelector('#lpane [role=tablist]').addEventListener('click', () => setTimeout(syncNext));
new MutationObserver(syncNext).observe($('p-l-q'), { attributes: true, attributeFilter: ['hidden'] });
syncNext();
// menu items shared by File and More: the readable report, the .zip, a PNG of the 3D view, back home
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]')?.dataset.go; if (!go) return;
  if (go === 'report') location.href = `report.html?p=${encodeURIComponent(P)}`;
  else if (go === 'dl') $('dl').click();
  else if (go === 'img') saveImage();
  else if (go === 'home') location.href = '/';
  else if (go === 'note') { clickId('t-l-notes'); showNoteForm(); $('ntext').focus(); }
});
// "File" and "More" menus: Esc / outside click / item click close them, arrows move focus, focus returns to the trigger
for (const [bid, mid, wrap] of [['morebtn', 'moremenu', '#more'], ['filebtn', 'filemenu', '#filewrap']]) {
  const btn = $(bid), menu = $(mid);
  // only the items on screen (Help and Download show here on phones, where their header buttons are hidden)
  const vis = () => [...menu.querySelectorAll('[role=menuitem]')].filter((b) => !b.hidden && b.offsetParent);
  const setOpen = (open, focusFirst) => {
    menu.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) vis()[0]?.focus();
  };
  if (bid === 'morebtn') { $('m-help').addEventListener('click', () => $('helpbtn').click()); $('m-dl').addEventListener('click', () => $('dl').click()); }
  btn.addEventListener('click', () => setOpen(menu.hidden, true));
  btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true, true); } });
  menu.addEventListener('click', () => { setOpen(false); btn.focus(); });
  menu.addEventListener('keydown', (e) => {
    const items = vis(), i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus(); }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest(wrap)) setOpen(false); });
}
// ribbon "More" (always shown): lists the controls the narrow ribbon cuts off, the viewport actions the toolbar does not show, and the ribbon tabs when their row is hidden (phones)
{
  const btn = $('rbmorebtn'), menu = $('rbmenu'), body = document.querySelector('#viewer .ribbon-body'), tabs = document.querySelector('#viewer .ribbon-tabs');
  const ctlName = (c) => (c.tagName === 'SELECT' ? (c.labels?.[0]?.textContent || c.getAttribute('aria-label') || 'Option') + '…' : c.getAttribute('aria-label') || c.title || c.textContent.trim());
  const clipped = () => {
    const r = body.getBoundingClientRect();
    const p = body.querySelector('.rpanel:not([hidden])');
    return p ? [...p.querySelectorAll('button, select')].filter((c) => (c.offsetParent ? c.getBoundingClientRect().right > r.right - 24 : !!c.closest('.rb-ovf') && !c.hidden)) : [];
  };
  // Setup strip: when it is wider than the ribbon, tools fold into this menu one at a time by their data-pri (highest number first, the right-most
  // first within a number). The order is fixed, so every state shows the same tools in the same places; the pinned Solve group stays.
  // A tool that is off stays in the strip or in this menu, with its reason as its title.
  const setupP = $('p-rb-setup'), solveG = $('fea-solve');
  const fitSetup = () => {
    if (!setupP || !solveG || setupP.hidden) return;
    const bs = [...setupP.querySelectorAll('.rb[data-pri]:not(.hide)')].map((b, i) => [b, +b.dataset.pri, i]).sort((a, b) => b[1] - a[1] || b[2] - a[2]);
    bs.forEach(([b]) => b.classList.remove('rb-ovf'));
    for (const [b] of bs) { if (setupP.scrollWidth <= setupP.clientWidth + 1) break; b.classList.add('rb-ovf'); }
    const n = setupP.querySelectorAll('.rb-ovf').length;
    btn.title = n ? `Tools: ${n} Setup tool${n > 1 ? 's are' : ' is'} here at this width` : 'Tools';
  };
  if (setupP && solveG) { const ro = new ResizeObserver(fitSetup); ro.observe(setupP); ro.observe(solveG); document.fonts?.ready.then(fitSetup); }
  const tabsHidden = () => !!tabs && getComputedStyle(tabs).display === 'none';
  let acts = [];
  // a disabled control's tooltip opens with this note: the menu says it once in its header, not per item
  const NOTE3D = /^Needs the 3D model: the CAD step builds it\.?\s*/;
  // "Insert Bonded: Two bodies glued" becomes a bold name over one grey description line
  const menuLabel = (t) => { const i = t.indexOf(': '); return i < 0 ? `<b>${esc(t)}</b>` : `<b>${esc(t.slice(0, i))}</b><span class="rbm-d">${esc(t.slice(i + 2))}</span>`; };
  const build = () => {
    acts = [];
    let h = '';
    const cs = clipped();
    if (cs.length) { h += `<p class="rbm-h" aria-hidden="true">${cs.some((c) => c.closest('.rb-ovf')) ? 'More Setup commands' : 'Cut off here'}</p>`; if (cs.some((c) => NOTE3D.test(c.title || ''))) h += '<p class="rbm-h">Needs a 3D model</p>'; cs.forEach((c) => { acts.push(() => { c.scrollIntoView({ block: 'nearest', inline: 'nearest' }); c.tagName === 'SELECT' ? c.focus() : c.click(); }); h += `<button type="button" role="menuitem" tabindex="-1" data-i="${acts.length - 1}"${c.disabled ? ' disabled' : ''}>${menuLabel(ctlName(c).replace(NOTE3D, ''))}</button>`; }); }
    const off = !!document.querySelector('#viewer .vhud[inert]');
    // only the actions the viewport toolbar does not show at this width
    const views = [['vfit', 'Fit to window (F)'], ['vreset', 'Reset view'], ['vsave', 'Save image'], ['vexpand', $('viewer').classList.contains('expanded') ? 'Exit expanded view' : 'Expand the 3D view']].map(([id, t]) => [$(id), t]).filter(([c]) => c && !c.getClientRects().length);
    if (views.length) {
      h += '<p class="rbm-h" aria-hidden="true">View</p>';
      views.forEach(([c, t]) => { acts.push(() => c.click()); h += `<button type="button" role="menuitem" tabindex="-1" data-i="${acts.length - 1}"${off ? ' disabled' : ''}><b>${esc(t)}</b></button>`; });
      if (off) h += '<p class="rbm-h">No 3D model saved for this part, so these are off.</p>';
    }
    if (tabsHidden()) { h += '<p class="rbm-h" aria-hidden="true">Ribbon tab</p>'; tabs.querySelectorAll('[role=tab]').forEach((t) => { acts.push(() => t.click()); h += `<button type="button" role="menuitem" tabindex="-1" data-i="${acts.length - 1}">${esc(t.textContent.trim())}${t.getAttribute('aria-selected') === 'true' ? ' <span class="muted">(open)</span>' : ''}</button>`; }); }
    // the point probe lives on the Inspect tab; Tools names it too so it is found without knowing where it sits
    const pb = $('vprobe-btn');
    if (pb) {
      acts.push(() => { if (!pb.disabled) pb.click(); else clickId('t-rb-inspect'); });
      h += `<p class="rbm-h" aria-hidden="true">Inspect</p><button type="button" role="menuitem" tabindex="-1" data-i="${acts.length - 1}"${pb.disabled ? ' disabled' : ''}><b>Probe a point on the model</b>${pb.disabled ? ' <span class="rbm-d">Needs results</span>' : ''}</button>`;
    }
    // finders for every command and key, so Tools always holds an action
    h += '<p class="rbm-h" aria-hidden="true">Find a command</p>';
    [['Command palette (Ctrl K)', { key: 'k', ctrlKey: true }], ['Keyboard shortcuts (?)', { key: '?', shiftKey: true }]].forEach(([t, k]) => {
      acts.push(() => document.dispatchEvent(new KeyboardEvent('keydown', { ...k, bubbles: true })));
      h += `<button type="button" role="menuitem" tabindex="-1" data-i="${acts.length - 1}">${esc(t)}</button>`;
    });
    menu.innerHTML = h;
  };
  const items = () => [...menu.querySelectorAll('[role=menuitem]:not(:disabled)')];
  const setOpen = (open, focusFirst) => {
    if (open) build();
    menu.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) items()[0]?.focus();
  };
  btn.addEventListener('click', () => setOpen(menu.hidden, true));
  btn.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true, true); } });
  menu.addEventListener('click', (e) => { const b = e.target.closest('[role=menuitem]'); if (!b) return; setOpen(false); btn.focus(); acts[+b.dataset.i]?.(); });
  menu.addEventListener('keydown', (e) => {
    const it = items(), i = it.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); it[(i + (e.key === 'ArrowDown' ? 1 : it.length - 1)) % it.length]?.focus(); }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('#rbmore')) setOpen(false); });
}
$('vsave').addEventListener('click', saveImage);
$('loophelp-btn')?.addEventListener('click', loopHelp);
$('vs-help')?.addEventListener('click', (e) => { e.stopPropagation(); loopHelp('lh-legend'); });
$('helpbtn').addEventListener('click', loopHelp);
document.addEventListener('click', (e) => { const h = e.target.closest('[data-loophelp]'); if (h) loopHelp(h.dataset.loophelp || undefined); });

// ---------- persisted UI prefs + resizable side panes ----------
const LS = {
  get: (k) => { try { return localStorage.getItem('loop-ui-' + k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem('loop-ui-' + k, v); } catch { /* storage blocked */ } },
};
// first visit: one plain strip on what this page is for, until dismissed
syncBars();
$('introok').addEventListener('click', () => { LS.set('intro', '1'); syncBars(); });
const GRIP_MIN = 240, GRIP_MAX = 560, GRIP_DEF = matchMedia('(min-width: 1280px)').matches ? 384 : 320;
for (const [gid, pid, side] of [['lgrip', 'lpane', 'l'], ['rgrip', 'rpane', 'r']]) {
  const grip = $(gid), pane = $(pid), sign = side === 'l' ? 1 : -1;
  const setW = (w, save = true) => {
    const v = Math.max(GRIP_MIN, Math.min(GRIP_MAX, Math.round(w)));
    pane.style.width = v + 'px'; grip.setAttribute('aria-valuenow', String(v));
    if (save) LS.set('w-' + side, v);
  };
  const saved = Number(LS.get('w-' + side));
  if (saved) setW(saved, false); else grip.setAttribute('aria-valuenow', String(GRIP_DEF));
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const x0 = e.clientX, w0 = pane.getBoundingClientRect().width;
    grip.setPointerCapture(e.pointerId); grip.classList.add('drag'); document.body.classList.add('pane-dragging');
    const mv = (m) => setW(w0 + sign * (m.clientX - x0));
    const up = () => { grip.classList.remove('drag'); document.body.classList.remove('pane-dragging'); grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
    e.preventDefault();
  });
  grip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    setW(pane.getBoundingClientRect().width + (e.key === 'ArrowRight' ? 16 : -16) * sign);
    e.preventDefault();
  });
  grip.addEventListener('dblclick', () => { pane.style.width = ''; grip.setAttribute('aria-valuenow', String(GRIP_DEF)); LS.set('w-' + side, ''); });
}
// Details splitter: drag or arrow keys move the tree/Details boundary; the Details height is remembered
{
  const split = $('lsplit'), body = $('lbody'), lp = $('lpane'), tree = $('otree');
  const MIN = 80; // floor for both Details and the tree
  // the tree and Details share what the splitter and caption leave of the pane; Details is pinned, the tree fills the rest
  const room = () => lp.getBoundingClientRect().bottom - tree.getBoundingClientRect().top - split.offsetHeight - lp.querySelector('.pcap').offsetHeight;
  const maxH = () => Math.max(MIN, room() - MIN);
  const setH = (h, save = true) => {
    const v = Math.round(Math.max(MIN, Math.min(maxH(), h)));
    body.style.flex = `0 0 ${v}px`; body.style.minHeight = `${MIN}px`; tree.style.flex = '1 1 0';
    split.setAttribute('aria-valuenow', String(v));
    split.setAttribute('aria-valuemin', String(MIN)); split.setAttribute('aria-valuemax', String(Math.round(maxH())));
    syncResults(v);
    if (save) LS.set('lsplit', v);
  };
  // Results lie over the Details area on desktop, so they follow its height (caption strip + 24px)
  const syncResults = (v) => { if (matchMedia('(min-width: 900px)').matches) $('rpane').style.height = v ? `${v + 24}px` : ''; };
  const wide = () => matchMedia('(min-width: 900px)').matches;
  // back to the CSS share (no splitter height set)
  const reset = () => { body.style.flex = ''; body.style.minHeight = ''; tree.style.flex = ''; syncResults(0); };
  // the saved height applies on desktop only; narrow layouts keep their own Details size
  const apply = () => { const s = Number(LS.get('lsplit')); if (wide() && s) setH(s, false); else reset(); };
  apply();
  if (!LS.get('lsplit')) split.setAttribute('aria-valuenow', String(Math.round(body.getBoundingClientRect().height)));
  split.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const y0 = e.clientY, h0 = body.getBoundingClientRect().height;
    split.setPointerCapture(e.pointerId); split.classList.add('drag'); document.body.classList.add('pane-dragging');
    const mv = (m) => setH(h0 - (m.clientY - y0));
    const up = () => { split.classList.remove('drag'); document.body.classList.remove('pane-dragging'); split.removeEventListener('pointermove', mv); split.removeEventListener('pointerup', up); split.removeEventListener('pointercancel', up); };
    split.addEventListener('pointermove', mv); split.addEventListener('pointerup', up); split.addEventListener('pointercancel', up);
    e.preventDefault();
  });
  split.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    setH(body.getBoundingClientRect().height + (e.key === 'ArrowUp' ? 16 : -16));
    e.preventDefault();
  });
  split.addEventListener('dblclick', () => { reset(); LS.set('lsplit', ''); split.setAttribute('aria-valuenow', String(Math.round(body.getBoundingClientRect().height))); });
  addEventListener('resize', apply);
}
// collapsed state: restore now, save on every toggle (shell.js owns the toggle itself)
for (const [btn, pane, k] of [['lcollapse', 'lpane', 'c-l'], ['rcollapse', 'rpane', 'c-r']]) {
  if (LS.get(k) === '1' && !$(pane).classList.contains('collapsed')) $(btn).click();
  $(btn).addEventListener('click', () => LS.set(k, $(pane).classList.contains('collapsed') ? '1' : '0'));
}
// Files dock toggle: a manual close is kept per part so a reload or a later Done does not re-open it
$('bptog').addEventListener('click', () => {
  const open = !$('bpane').classList.contains('bopen');
  setBpane(open);
  try { localStorage.setItem('loop-ui-bpane-closed:' + P, open ? '0' : '1'); } catch { /* storage blocked */ }
});
// last tab per pane: saved on user clicks only, restored once the first load is in and nothing waits on the user
// ---- Outline tree: fea.js renders and drives the [data-fea] nodes; the static nodes (data-tab) switch the left tabs
// (so the unsent-edits guard in shell.js still runs). ----
const otree = $('otree');
let treeWant = null;
function treeMark(n) {
  otree.querySelectorAll('[aria-current]').forEach((x) => x.removeAttribute('aria-current'));
  n.setAttribute('aria-current', 'true');
}
otree.addEventListener('click', (e) => {
  const n = e.target.closest('button.tn'); if (!n || n.dataset.fea != null) return;
  const t = $(n.dataset.tab);
  if (t && t.getAttribute('aria-selected') !== 'true') { treeWant = n; t.click(); return; } // the observer below marks it once the tab really switched
  treeMark(n);
});
new MutationObserver(() => {
  const t = $('lpane').querySelector('[role=tab][aria-selected="true"]'); if (!t) return;
  const n = treeWant?.dataset.tab === t.id ? treeWant : otree.querySelector('[aria-current]')?.dataset.tab === t.id ? null : otree.querySelector(`[data-tab="${t.id}"]`);
  treeWant = null; if (n) treeMark(n);
}).observe($('lpane').querySelector('[role=tablist]'), { attributes: true, attributeFilter: ['aria-selected'], subtree: true });
const feaFields = () => [...$('field').options].filter((o) => o.hasAttribute('value') && o.value && o.value !== 'none').map((o) => ({ value: o.value, label: o.textContent }));
const emitFields = () => window.dispatchEvent(new CustomEvent('fea:fields', { detail: feaFields() }));
for (const id of ['view', 'field']) new MutationObserver(emitFields).observe($(id), { childList: true });
$('t-r-results').addEventListener('click', () => window.fea?.select('solution')); // "Go to Results" buttons and shortcuts

// ---- host object for fea.js (Ansys-Mechanical-style Outline + Details) ----
window.feaHost = {
  part: P, api, toast,
  refresh: () => tick(true),
  setPickHint(t) { pickHint = t || ''; pickNote = ''; selPrompt(); },
  setPickNote(t) { pickNote = t || ''; selPrompt(); },   // "Face applied. Next: ..." until a face is picked
  setPickMsg(t, ms = 7000) { pickMsg = t || ''; clearTimeout(pickMsgT); if (pickMsg) pickMsgT = setTimeout(() => { pickMsg = ''; selPrompt(); }, ms); selPrompt(); },   // a refused pick, one message
  faceLabel: (id) => feaHost.faceList().find((f) => f.id === Number(id))?.label || `Face ${id}`,
  setFastenerView(sel) { fastSel = sel || null; paintFasteners(); },   // a conn/N tree node highlights that connection's bolt or pin solids
  units: () => us(), unitSys: () => unitSys,
  fmtU: (v, kind) => `${fmt(conv(v, kind))} ${us()[kind].u}`,   // one stress string for the alert, Details and legend
  faces: () => lastFaces,
  faceCount: () => (V?.data?.face_ids?.length ? 1 : 0) + lastFaces.length,   // > 0 when a model is drawn in the viewer or the bundle lists faces: the input of FM.has3D
  faceWhere: (id) => faceWhere(faceGeo(id)),
  previewFace: (id) => hoverFaceFn?.(id != null && id >= 0 ? id : null),   // a Details list row lights its face in 3D (null clears)
  showPeak: () => showPeakOnModel(),
  faceNormal(id) { const i = faceGeo(id); return i && !i.curved && String(i.type).toLowerCase() !== 'cylinder' ? i.normal : null; },   // flat faces only
  selection: () => [...selFaces].filter((f) => f >= 0),
  mateSelection: () => [...mateSel.values()].map(({ id, body, label, region }) => ({ id, body, label, region })),
  lookAtFace(id) {   // a face named by an error: zoom to it (same as Zoom to selection)
    const b = V?.data && faceBox(id);
    if (b) fitView(b);
  },
  // faces for the Details list picker: cached per mesh and unit system, faceGeo walks every triangle
  faceList() {
    if (!V?.data) return [];
    if (V.data.faceList?.unit !== unitSys) {
      V.data.faceList = { unit: unitSys, items: [...new Set(V.data.face_ids)].filter((f) => f >= 0).sort((a, b) => a - b).map((id) => { const info = faceGeo(id); return { id, where: faceWhere(info), name: faceName(info), curved: faceCurved(info), end: faceEnd(info), at: info?.axis_point || info?.centroid || null }; }) };
      const holes = new Map(feaHost.holes().map((h) => [h.id, h])), L = V.data.faceList.items;
      for (const f of L) f.short = FM.faceShort({ hole: holes.get(f.id)?.d_txt, name: f.name || f.where, end: f.end });
      // two faces that read the same (two holes of one size) tell apart by where they are
      for (const f of L) if (f.at && L.some((g) => g !== f && g.short === f.short)) f.short += ` at (${fmtPt(f.at)})`;
      for (const f of L) f.label = `Face ${f.id} · ${f.short}`;
    }
    return V.data.faceList.items;
  },
  // the round holes a bolt or pin can go through, listed under Connections in Setup (UX-039); cached per mesh and unit system
  holes() {
    if (!V?.data) return [];
    if (V.data.holeList?.unit !== unitSys) {
      const seen = (lastFaces && holeSeen.get(lastFaces)) || new Map(), items = [];
      for (const id of [...new Set(V.data.face_ids)].filter((f) => f >= 0).sort((a, b) => a - b)) {
        const g = faceGeo(id);
        if (!g || !(g.radius > 0 || String(g.type).toLowerCase() === 'cylinder')) continue;
        const h = holeFromMesh(V.data, id);
        if (h.ok) seen.set(id, h);
        const k = seen.get(id);
        if (k) items.push({ id, axis: k.axis, center: k.center, d_mm: k.d_mm, d_txt: `${fmt(conv(k.d_mm, 'len'))} ${us().len.u}`, size: k.size || null });
      }
      if (lastFaces) holeSeen.set(lastFaces, seen);
      V.data.holeList = { unit: unitSys, items };
    }
    return V.data.holeList.items;
  },
  addHole: (fid, kind) => addFromHole(kind, fid),   // the same route as a 3D click on the hole
  setSelection(ids) {
    ids = (ids || []).filter((f) => f != null && f >= 0);
    if (ids.length === selFaces.size && ids.every((f) => selFaces.has(f))) return; // no change: avoids an event loop with fea.js
    if (!ids.length) { if (picked != null || selFaces.size) clearPick(); return; }
    selFaces = new Set(ids);
    if (V?.data) { pickFace(V, ids[ids.length - 1], false, false); selFaces = new Set(ids); updateOverlayGeom(V, picked); V.draw(); emitSel(); }
    else { picked = ids[ids.length - 1]; emitSel(); }
  },
  loadArrows: () => (V?.bcGroup?.children || []).filter((o) => o.userData.loadFaces && o.visible).map((o) => o.userData.loadFaces[0]),   // the faces whose load arrow is drawn now (read by the tests)
  setBCView(view) {   // which supports and loads show (see bcShown); the Mesh node shows the FEA mesh edges, and leaving it hides them
    if (view?.step != null) setCurrentStep(view.step);
    bcView = view ? { analysis: view.analysis, load: view.load, mesh: view.mesh } : null;
    if (view?.mesh && !meshNodeOn) { meshNodeOn = true; userToggledMesh = true; showMesh = true; applyMeshVis(); }
    else if (!view?.mesh && meshNodeOn) { meshNodeOn = false; showMesh = false; applyMeshVis(); }
    const noFeaMsg = 'No FEA mesh for this revision yet. Run the FEA step to create it.';
    if (view?.mesh && V && !V.hasFeaMesh) vmsg(noFeaMsg);   // the Mesh node with no mesh: say so, the view shows no mesh edges
    else if ($('vmsg').textContent === noFeaMsg) vmsg('');
    syncBCVisible(); if (V) V.draw();
  },
  showScope(ids, color, pred) {   // pred(point): also highlight triangles whose three vertices satisfy it (geometric Named Selections)
    if (!V?.scene) return;
    // the step and analysis views paint every loaded face of the current step in the Load colour, as a selected Load does
    if (bcView?.analysis && !bcView.load && !bcView.mesh) {
      const sf = stepLoadFaces.get(bcStep);
      if (sf?.size) { if (!(ids?.length || pred)) color = FM.LOAD_PALETTE.css; ids = [...new Set([...(ids || []), ...sf])]; }
    }
    if (V.scopeGroup) { V.scene.remove(V.scopeGroup); V.scopeGroup.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); }); V.scopeGroup = null; }
    const scoped = new Set(); // face ids the scope covers (faces of a geometric region count too): a Load node's arrows highlight from these
    if ((ids?.length || pred) && V.data) {
      const g = new V.T.Group();
      const verts = V.mesh?.geometry?.attributes?.position?.array || V.data.vertices;
      const rtris = V.renderTris || V.data.triangles, set = new Set(ids), pos = [];
      V.data.face_ids.forEach((f, t) => {
        const vs = [0, 1, 2].map((k) => rtris[t * 3 + k] * 3);
        if (set.has(f) || (pred && vs.every((v) => pred([verts[v], verts[v + 1], verts[v + 2]])))) { scoped.add(f); for (const v of vs) pos.push(verts[v], verts[v + 1], verts[v + 2]); }
      });
      const geo = new V.T.BufferGeometry(); geo.setAttribute('position', new V.T.Float32BufferAttribute(pos, 3));
      g.add(new V.T.Mesh(geo, new V.T.MeshBasicMaterial({ color: new V.T.Color(color || '#0284c7'), transparent: true, opacity: String(color || '').toLowerCase() === FM.LOAD_PALETTE.css ? FM.LOAD_PALETTE.tintSel : 0.75, side: V.T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, clippingPlanes: [V.plane] })));
      // an x-ray pass, so a scoped face the body hides (the inside of a bore in the isometric view) still shows filled, fainter, through the part
      const xr = new V.T.Mesh(geo, new V.T.MeshBasicMaterial({ color: new V.T.Color(color || '#0284c7'), transparent: true, opacity: 0.3, side: V.T.DoubleSide, depthTest: false, depthWrite: false, clippingPlanes: [V.plane] })); xr.renderOrder = 2; g.add(xr);
      g.visible = !bcView?.mesh; // the Mesh node hides the scope overlay too
      V.scopeGroup = g; V.scene.add(g);
    }
    // the selected tree node is a Load when the scope is drawn in the Load colour (fea.js COLOR.load); its arrows light up
    scopeFaces = scoped; scopeIsLoad = String(color || '').toLowerCase() === FM.LOAD_PALETTE.css;
    for (const o of V.bcGroup?.children || []) if (o.userData.loadFaces) setLoadSel(o, scopeIsLoad && o.userData.loadFaces.some((f) => scoped.has(f)));
    V.draw();
  },
  setPreviewSetup(setup) {
    const dOld = densOf(previewSetup); previewSetup = setup || null; if (V?.mesh) rebuildBCGlyphs();
    if (densOf(previewSetup) !== dOld && lastResArgs) { resSig = ''; renderResults(...lastResArgs); }   // the Mass tag follows a density edit at once
  },
  // v: 'draft' (unsaved edits), 'saved' (saved setup not solved yet) or '' (results match the setup)
  setSetupStale(v) { v = v || ''; const blk = !!window.fea?.fixFirst?.(); syncSetupGap(); if (v === setupStale && blk === setupBlocked && solveNext() === lastNext) return; setupStale = v; setupBlocked = blk; resSig = ''; if (lastResArgs) renderResults(...lastResArgs); renderMobKpi(); },
  fields: feaFields,
  stale: () => isStale,   // results on screen are from a previous revision
  viewResult(value) { $('field').value = value; $('field').dispatchEvent(new Event('change')); },
};

for (const [pane, k] of [['lpane', 't-l'], ['rpane', 't-r']]) {
  $(pane).querySelector('[role=tablist]').addEventListener('click', (e) => { const t = e.target.closest('[role=tab]'); if (t) LS.set(k, t.id); });
}
// a #questions link that only changes the hash (the in-page banner, or a navigation to this same page) opens the Questions tab at the open Question
const goQuestions = () => { const w = document.querySelector('#qlist .q.open[data-qid]'); if (w) openQuestion(w.dataset.qid); else clickId('t-l-q'); };
window.addEventListener('hashchange', () => { if (location.hash === '#questions') goQuestions(); });
window.addEventListener('hashchange', () => { if (location.hash === '#get-made') clickId('getmade'); });
Promise.resolve(window.__firstTick).finally(() => {
  const waiting = document.querySelector('#qlist .q.open');
  if (location.hash === '#questions') return goQuestions();
  if (location.hash === '#get-made') return clickId('getmade'); // the parts list's "Get it made" link
  // phone: Questions and Notes first, also when nothing is waiting (answered items, Add note)
  if (!waiting && matchMedia('(max-width: 600px)').matches && !location.hash) { const t = $('t-l-q'); if (t && t.getAttribute('aria-selected') !== 'true') { const prev = LS.get('t-l'); t.click(); LS.set('t-l', prev || ''); } return; }
  if (waiting) {
    if (matchMedia('(min-width: 900px)').matches) waiting.scrollIntoView({ block: 'start' }); // a short screen needs those pixels for the warning
    return;
  }
  // a part waiting to be handed to the AI opens on Loop steps, where its prompt is, whatever tab another part left remembered
  if (!$('handoff').hidden) {
    if (!$('handoff').closest('#questions') && $('t-l-model')?.getAttribute('aria-selected') !== 'true') { const prev = LS.get('t-l'); clickId('t-l-model'); LS.set('t-l', prev || ''); }
    // the ribbon opens on Setup too, as for any unfinished part (the left pane stays on Loop steps with the prompt)
    if (!['done', 'failed', 'stopped'].includes(lastSt.state) && $('t-rb-setup')?.getAttribute('aria-selected') !== 'true') clickId('t-rb-setup');
    return;
  }
  for (const k of ['t-l', 't-r']) { const id = LS.get(k); if (id && id !== 't-l-setup' && id !== (k === 't-l' ? 't-l-model' : 't-r-results')) { const t = $(id); if (t && t.getAttribute('aria-selected') !== 'true') t.click(); } }
  // an unfinished part whose support or load still needs a face opens on Setup, where that face is picked (not the Viewer)
  if (!['done', 'failed', 'stopped'].includes(lastSt.state) && window.fea?.fixFirst?.()) { const t = $('t-l-setup'); if (t && t.getAttribute('aria-selected') !== 'true') { const prev = LS.get('t-l'); t.click(); LS.set('t-l', prev || ''); } }
  // an unfinished part's ribbon opens on Setup too: its Fixed, Force and Solve buttons are what it needs next (finished parts keep the Viewer)
  if (!['done', 'failed', 'stopped'].includes(lastSt.state) && $('t-rb-setup')?.getAttribute('aria-selected') !== 'true') clickId('t-rb-setup');
  // desktop shows Results only while a result node is current: finished, failed and stalled parts open on it
  if (matchMedia('(min-width: 900px)').matches && (['done', 'failed', 'stopped'].includes(lastSt.state) || stall(lastSt.state, lastSt.updated, Date.now(), solvingNow))) {
    const tab = LS.get('t-l');
    window.fea?.select('solution');
    LS.set('t-l', tab || ''); // opened by the page, so not the user's tab choice
    document.querySelector('#featree [aria-current]')?.scrollIntoView({ block: 'nearest' });
  }
});

// phones: the outline and Details stack, so a picked outline item brings its Details into view (fea.js renders them on its own click)
$('featree').addEventListener('click', (e) => { if (e.target.closest('[data-fea]') && matchMedia('(max-width: 600px)').matches) requestAnimationFrame(() => ($('backtree')?.offsetParent ? $('backtree') : $('feadetails'))?.scrollIntoView({ block: 'start' })); });
// phones: Back to outline goes up to the tree and puts focus on its current item
$('backtree').addEventListener('click', () => { $('otree').scrollIntoView({ block: 'start' }); ($('featree').querySelector('[aria-current]') || $('featree').querySelector('button'))?.focus({ preventScroll: true }); });

// unsaved note draft: warn before leaving the page
window.addEventListener('beforeunload', (e) => { if (!leaving && unsentWork()) { e.preventDefault(); e.returnValue = ''; } });

// live elapsed time for running steps (renderResults only re-renders on data change)
function sinceTxt(t) { const ms = new Date(t).getTime(); return Number.isFinite(ms) ? sinceText(ms) : ''; }   // the same clock text as the status line, to the second
startClock(() => document.querySelectorAll('[data-since]').forEach((e) => { const x = sinceTxt(e.dataset.since); if (e.textContent !== x) e.textContent = x; }));

$('ho-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('ho-prompt').textContent); copied($('ho-copy')); toast('Prompt copied', { kind: 'success' }); }
  catch { toast('Could not copy: select the prompt and copy it by hand', { kind: 'error' }); }
});
