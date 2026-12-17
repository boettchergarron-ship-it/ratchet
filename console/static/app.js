import { toast, shortcuts, palette, loopHelp, HELP_TOPICS, copied } from './kb.js';
import { notProven as notProvenLine, stall, logLine, QTITLE, changeStatus } from './status.js';
import { qty } from './numfmt.js';
import { rowPhase } from './runstatus.js';
import { stageOf, nodeLimit, solveErrWord, dirSelectHtml } from './fea-model.js';
import { $, esc } from './status.js';
import { attachStep, stepProblem, stepTitle, dropTarget, dragHasFiles } from './step-attach.js';
import { AI_NAME, AI_NAME_CAP } from './names.js';

// the picker lists the materials.py library (GET /api/materials, the list list_materials serves), shown in GPa, MPa and g/cm^3
// lib: the materials.py key a chip inserts (the same key the MCP and the setup resolve); Z: the layer strength of a printed material
const MATERIALS = [];
const setMaterials = (list) => {
  MATERIALS.length = 0;
  MATERIALS.push(...list.map((m) => ({ name: m.key, family: m.family || m.key, lib: m.key, E: +(m.E_MPa / 1000).toPrecision(4), Sy: m.yield_MPa, rho: m.density_t_mm3 * 1e9, Z: m.z_strength_MPa ?? null })));
};

const unitSel = $('units');
const matInput = $('material');
const matProps = $('mat-props');

const renderMatProps = () => {
  if (!matInput || !matProps) return;
  const q = matInput.value.trim().toLowerCase();
  const m = MATERIALS.find((x) => x.lib.toLowerCase() === q);
  if (!m) { matProps.textContent = ''; return; }
  const isSI = !unitSel || unitSel.value === 'si';
  // a printed material's layer (Z) strength, the number the printed part is weakest in
  // every number goes through qty (numfmt.js): 4 significant figures, no padding, the same as Details and the part page
  const zTxt = m.Z == null ? '' : isSI ? ` · Z ${qty(m.Z)} MPa` : unitSel.value === 'ips' ? ` · Z ${qty(m.Z * 145.0377)} psi` : ` · Z ${qty(m.Z * 0.1450377)} ksi`;
  if (isSI) {
    matProps.textContent = `E ${qty(m.E * 1000)} MPa · Yield ${qty(m.Sy)} MPa · ρ ${qty(m.rho)} g/cm³${zTxt}`;
  } else if (unitSel.value === 'ips') {
    matProps.textContent = `E ${qty(m.E * 1000 * 145.0377)} psi · Yield ${qty(m.Sy * 145.0377)} psi · ρ ${qty(m.rho * 0.0361273)} lb/in³${zTxt}`;
  } else {
    matProps.textContent = `E ${qty(m.E * 1000 * 0.1450377)} ksi · Yield ${qty(m.Sy * 0.1450377)} ksi · ρ ${qty(m.rho * 0.0361273)} lb/in³${zTxt}`;
  }
};

if (matInput) {
  matInput.addEventListener('change', renderMatProps);
  // the list comes from the server's library; the dropdown's options are drawn once it lands (type a letter to jump to a material)
  fetch('/api/materials', { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).then((list) => {
    setMaterials(Array.isArray(list) ? list : []);
    const keep = matInput.value;
    matInput.innerHTML = MATERIALS.map((m) => `<option value="${esc(m.lib)}">${esc(m.family.charAt(0).toUpperCase() + m.family.slice(1))}</option>`).join('');
    if (MATERIALS.some((m) => m.lib === keep)) matInput.value = keep;
    renderMatProps();
  }).catch(() => { /* offline: the dropdown keeps its default material */ });
}

const PROCESSES = [
  'CNC milled',
  'Lathe turned',
  'Mill-turn (lathe + CNC)',
  'Waterjet / laser cut',
  'Sheet metal',
  '3D printed (SLS PA12)',
  '3D printed (DMLS metal)',
];
const procInput = $('process');
const procSel = $('process_sel');
const PROC_OTHER = '\u0000other';
let syncProc = () => {};
if (procSel && procInput) {
  // one control: a list of the common processes plus "Other", which shows a text box for a process not listed
  procSel.innerHTML = PROCESSES.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('') + `<option value="${PROC_OTHER}">Other (type it)</option>`;
  syncProc = () => {
    const v = procInput.value.trim().toLowerCase(), hit = PROCESSES.find((p) => p.toLowerCase() === v);
    // an Other box that is open stays open while it is empty or being typed in
    const other = procSel.value === PROC_OTHER && !hit ? true : !hit && v !== '';
    procSel.value = other ? PROC_OTHER : hit || PROCESSES[0];
    procInput.hidden = !other;
  };
  procInput.addEventListener('input', () => { if (procSel.value !== PROC_OTHER) syncProc(); });
  procSel.addEventListener('change', () => {
    if (procSel.value === PROC_OTHER) { procInput.value = ''; procInput.hidden = false; procInput.focus(); }
    else { procInput.value = procSel.value; procInput.hidden = true; }
    procInput.dispatchEvent(new Event('input', { bubbles: true }));
  });
  syncProc();
}

if (unitSel) {
  let saved = null;
  try { saved = localStorage.getItem('loop-units'); } catch { /* storage blocked */ }
  if (saved && [...unitSel.options].some((o) => o.value === saved)) unitSel.value = saved;
  const syncUnitHints = () => {
    const lc = $('load_cases');
    if (lc) lc.placeholder = unitSel.value === 'si' ? 'e.g. 20 N·m torque about Z; 1e6 cycles' : 'e.g. 180 lbf·in torque about Z; 1e6 cycles';
    document.querySelectorAll('.lc-u').forEach((u) => (u.textContent = forceUnit()));
    document.querySelectorAll('.dfm-u').forEach((u) => (u.textContent = unitSel.value === 'si' ? 'mm' : 'in'));
    renderMatProps();
  };
  unitSel.addEventListener('change', () => { try { localStorage.setItem('loop-units', unitSel.value); } catch { /* storage blocked */ } syncUnitHints(); });
  syncUnitHints();
}

// structured load rows (force in the selected unit, direction), folded into load_cases on submit
function forceUnit() { return !unitSel || unitSel.value === 'si' ? 'N' : 'lbf'; }
// every row starts on "Pick direction": a direction is never chosen for the user
// "Set later" is for a part with no model yet, whose axes the user cannot see; the brief then says the direction is open
const LC_LEAD = [['', 'Pick direction'], ['?', 'Set later (no model yet)']];
function addLoadRow() {
  const box = $('lc-rows'); if (!box) return;
  const n = box.children.length + 1, row = document.createElement('div');
  row.className = 'lc-row';
  row.innerHTML = `<input type="number" class="lc-f" min="0" step="any" inputmode="decimal" placeholder="e.g. 500" aria-label="Load ${n} force"><b class="lc-u" aria-hidden="true">${forceUnit()}</b>`
    + dirSelectHtml(`class="lc-dir" aria-label="Load ${n} direction"`, '', LC_LEAD)
    + `<button type="button" class="sm lc-del" aria-label="Remove load ${n}">Remove</button>`
    + '<p class="err lc-err" role="alert"></p>';
  box.append(row);
  return row;
}
// after a removal the rows are renumbered, so every label names its own row ("Load 2 force" never twice)
function renumberLoadRows() {
  [...$('lc-rows').children].forEach((row, i) => {
    const n = i + 1;
    row.querySelector('.lc-f').setAttribute('aria-label', `Load ${n} force`);
    row.querySelector('.lc-dir').setAttribute('aria-label', `Load ${n} direction`);
    row.querySelector('.lc-at')?.setAttribute('aria-label', `Load ${n} location`);
    row.querySelector('.lc-del').setAttribute('aria-label', `Remove load ${n}`);
  });
}
$('lc-add')?.addEventListener('click', () => addLoadRow()?.querySelector('.lc-f').focus());
$('lc-rows')?.addEventListener('click', (e) => {
  const d = e.target.closest('.lc-del'); if (!d) return;
  const box = $('lc-rows'); d.closest('.lc-row').remove(); renumberLoadRows();
  if (!box.children.length) addLoadRow();
  $('lc-add').focus();
});
addLoadRow();
// returns { text, err, el }: a filled force must be above 0 and have a direction; empty rows are skipped
function loadCases() {
  const lines = [];
  for (const r of document.querySelectorAll('#lc-rows .lc-row')) {
    const f = r.querySelector('.lc-f'), dir = r.querySelector('.lc-dir');
    if (f.value === '' && !f.validity.badInput) continue;
    if (!(+f.value > 0)) return { err: 'Enter a force above 0, or remove the row.', el: f };
    if (!dir.value) return { err: 'Pick a direction for the force.', el: dir };
    lines.push(dir.value === '?' ? `${+f.value} ${forceUnit()} in a direction set later from the CAD model` : `${+f.value} ${forceUnit()} along ${dir.value}`);
  }
  const extra = ($('load_cases')?.value || '').trim();
  return { text: [...lines, extra].filter(Boolean).join('; ') };
}

const GLABEL = {
  brief: 'Requirements', concepts: 'Concepts', cad: 'CAD', cad_review: 'CAD review', setup: 'FEA inputs',
  analysis: 'Analysis', optimize: 'Optimize', report: 'Report', done: 'Done',
};
const gateLabel = (g) => GLABEL[g] || String(g ?? '');
const STATE = { waiting: 'Waiting on you', running: 'Running', queued: 'Queued', done: 'Done', failed: 'Failed' };
// a running part with no AI connected cannot move on: it is paused, not running
const PAUSED = 'Paused · AI not connected';
const PAUSED_TIP = 'Nothing runs until ' + AI_NAME + ' connects through MCP and continues this part.';
// a step the agent finished on a part with no 3D model has nothing to solve yet: paused, as the part header reads it (part.js noModelDone)
const PAUSED_NOMODEL = 'Paused · no 3D model';
const stateLabel = (s) => STATE[s] || (String(s ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()));
const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const ago = (iso) => {
  const t = new Date(iso);
  if (isNaN(t)) return '';
  const diff = Date.now() - t;
  if (diff < 60000) return 'just now';
  for (const [unit, secs] of [['day', 86400], ['hour', 3600], ['minute', 60]]) {
    if (diff >= secs * 1000) return rtf.format(-Math.floor(diff / 1000 / secs), unit);
  }
  return 'just now';
};

const GATES = ['brief', 'concepts', 'cad', 'cad_review', 'setup', 'analysis', 'optimize', 'report', 'done'];
// the stage column's state of a part, ONE place: Done (the Done gate, nothing failed or out of date), bad (the Done gate with a failed or out-of-date result), early (finished before the last stage)
const stageState = (p) => {
  const done = p.gate === 'done' && !isBelow(p) && !isRerun(p) && !isSolveErr(p);
  const bad = p.gate === 'done' && !done && isMine(p) && p.state !== 'queued' && p.state !== 'running';
  return { done, bad, early: !done && matchF.complete(p) };
};
const stageHtml = (p, waiting) => {
  const i = Math.max(0, GATES.indexOf(p.gate));
  const n = i + 1;
  const cur = waiting ? ' is-wait' : rowPhase(p) === 'running' ? ' is-run' : '';
  // the Done gate is reached, but Done is the word only for a part the chip counts as finished: a failed or out-of-date check reads as that
  const { done, bad, early } = stageState(p);
  const segs = GATES.map((g, k) => `<i class="${early ? (k <= i ? 'is-fin' : '') : done || k < i ? 'is-done' : k === i ? 'is-cur' + cur : ''}"></i>`).join('');
  const lbl = early ? `Done at ${gateLabel(p.gate)}` : bad ? rowWords(p) : gateLabel(p.gate);
  const num = early ? '' : `<span class="stage-n">${n}/${GATES.length}</span> · `;
  return `<span class="stage${waiting ? ' is-waiting' : ''}"><span class="seg${done ? ' is-complete' : ''}" aria-hidden="true">${segs}</span><span class="stage-l" aria-hidden="true">${num}${esc(lbl)}</span><span class="sr-only">${early ? `Finished at stage ${n} of ${GATES.length}: ${esc(gateLabel(p.gate))}, counted under Done` : `Stage ${n} of ${GATES.length}: ${esc(lbl)}`}</span></span>`;
};
// Pipeline band: how many parts sit at each gate; amber when one waits on you, accent when one runs.
// the stage a part sits under in the pipeline and the gate filter: Done holds every Complete part (a "Done at X" part too),
// and no finished part sits under a stage's current-stage dot. A part at the Done gate that is not Complete (Below SF, unverified,
// re-run needed) still sits at Done: every part is in exactly one node, so the nodes add up to All
// one meaning of Done everywhere: the Done chip's count (matchF.complete), so the pipeline's Done number and the chip agree
const atDone = (p) => ['complete', 'unverified'].includes(chipOf(p)) || (p.gate || 'brief') === 'done';
const inGate = (p, g) => (g === 'done' ? atDone(p) : (p.gate || 'brief') === g && !atDone(p));
const pipeHtml = (parts) => GATES.map((g) => {
  const at = parts.filter((p) => inGate(p, g));
  // the Done node's count includes its unverified runs (Done · unverified, at the Done gate); the label says how many
  const unv = g === 'done' ? at.filter((p) => isUnver(p)).length : 0;
  const wait = at.some(isW);
  const run = at.some((p) => isMine(p) && rowPhase(p) === 'running');
  const stl = at.filter((p) => isStalled(p)).length;
  const cls = wait ? ' is-wait' : stl ? ' is-stall' : run ? ' is-run' : g === 'done' && (at.length || unv) ? ' is-fin' : at.length ? ' is-on' : ' is-zero';
  // an empty stage shows no number and reads "empty", so six "0 parts" do not shout as loud as a stage that holds parts
  const inner = `<span class="pn-c">${at.length || unv ? at.length : '&nbsp;'}${unv ? ` <span class="pn-unv">incl. ${unv} unverified</span>` : ''}</span><span class="pn-node"><span class="pn-dot"></span></span><span class="pn-l">${esc(gateLabel(g))}</span>${stl && !wait ? `<span class="pn-stall">${stl} stalled</span>` : ''}<span class="sr-only">${!at.length && !unv ? '' : at.length === 1 ? ' 1 part' : ` ${at.length} parts`}${unv ? `, ${unv} unverified` : ''}${stl ? `, ${stl} stalled` : ''}</span>`;
  return `<li class="pn${cls}">${at.length || unv ? `<button type="button" class="pn-b" data-g="${g}" aria-pressed="false">${inner}</button>` : `<div class="pn-b">${inner}</div>`}</li>`;
}).join('');
// the reason a solve failed, read from each failed part's solve record (the list itself carries no message); set in loadParts
const solveWhy = new Map();
// the time of a part's newest run start in its feed (a console solve's start, or an agent run's "read" line, as part.js isStart); '' if none
// "Solving · 6 s of ~15 s": elapsed since the solve started (solve.json "at") against the server's estimate; live via refreshTimes
const solveText = (at, est, word = 'Solving') => {
  const t = Date.parse(at || ''), e = Number(est) > 0 ? Math.round(Number(est)) : 0;
  const el = isNaN(t) ? 0 : Math.max(0, Math.round((Date.now() - t) / 1000));
  return `${word} · ${el} s${e && word === 'Solving' ? (el > e ? ` · longer than ~${e} s` : ` of ~${e} s`) : ''}`;
};
// Ids made with the New part form in this browser, so a part from elsewhere on the account is not a mystery.
const MADE_KEY = 'loop-created';
const madeHere = () => { try { return JSON.parse(localStorage.getItem(MADE_KEY)) || []; } catch { return []; } };
// An example row always says what its tag means. Of your own parts only unstarted ones say where they came from; later the stage tells the story.
const EXAMPLE_NOTE = 'came with Ratchet, not your work';
const originText = (p) => !isMine(p) ? EXAMPLE_NOTE
  : p.state !== 'new' ? ''
  : p.by === 'mcp' ? 'added by ' + AI_NAME + ''
  : p.by !== 'user' ? ''
  : madeHere().includes(p.part) ? 'created in this browser' : 'created in another browser or device';
// the part's status in words: the list row and the command palette read the same
// an example row says what the example is, never a call to act (not Waiting, Paused or AI not connected): it ships finished or as a brief only
// the words come from the same part state as the stage column (stageState): a row never says "brief only" beside a Done stage
const exampleWords = (p) => { const s = stageState(p); return !(s.done || s.early || p.gate === 'done') ? 'Example · brief only' : isRerun(p) ? 'Example · changed, re-run needed' : 'Example · finished'; };
const rowWords = (p, stl = isStalled(p) ? stall('running', p.updated, clock) : null) => {
  // the verdict, not a bare "Failed": below the required SF reads apart from a solve error; "Done" only at the last gate
  // a result whose own numbers disagree is not trusted: say re-run, not its SF
  // a queued run is underway: the verdict of the result it sets aside (Fail, Below SF, Re-run needed) is not its state (as the part header reads it)
  // an answer that sent the part back reads the part page's words first (status.js changeStatus, the server's change_gate)
  // an example is never waiting on you or paused (the Waiting chip leaves it out): its row names what it ships
  return !isMine(p) ? exampleWords(p)
    : isAns(p) && p.change_gate ? changeStatus(p.change_gate, gateLabel(p.change_gate))
    : p.state === 'queued' ? stateLabel('queued')
    : p.needs_rerun && p.state !== 'running' ? (p.rerun_requested ? 'Re-run requested' : 'Re-run needed')
    // an unconverged mesh: the SF is not reliable, so the row never reads Pass or Fail beside it (server verdict_summary sets unproven)
    : p.unproven && p.state !== 'running' && !isAgentNext(p) ? notProvenLine(p.unproven_stop)
    // a finished run below its required SF fails like a DFM or mesh failure, whatever its state: isBelow is the chip's test
    : p.sf_pass === false && (p.state === 'failed' || isBelow(p)) ? `Below SF (${Number(p.sf).toFixed(2)}${p.sf_req != null ? ` of ${p.sf_req}` : ''}${p.res_pass === false && p.res_why ? `; ${p.res_why}` : ''}${p.dfm_pass === false ? `; DFM${p.dfm_n ? `: ${p.dfm_n} ${p.dfm_n === 1 ? 'violation' : 'violations'}` : ''}` : ''})`   // every other failed check too, as list_parts names them
    // every fail reason, as list_parts and the report name them (mesh not converged and DFM, not DFM alone)
    : p.dfm_pass === false && p.state !== 'running' && !isAgentNext(p) ? `Fail (${p.res_pass === false && p.res_why ? `${p.res_why}; ` : ''}DFM${p.dfm_n ? `: ${p.dfm_n} ${p.dfm_n === 1 ? 'violation' : 'violations'}` : ''})`
    : p.res_pass === false && p.state !== 'running' && !isAgentNext(p) ? `Fail (${p.res_why || 'engine FAIL'})` // an unconverged or flagged run with no SF behind it is not Done
    : isBelow(p) ? 'Fail'   // a margin the lines above do not name (fatigue, print layer, buckling) still fails: never Done
    : p.state === 'failed' && p.kept_prev ? 'Last run gave no result · earlier result kept'
    : p.state === 'failed' ? solveErrWord({ code: p.solve_code, limit: p.solve_limit })   // a node-limit refusal reads Run refused
    : p.state === 'done' && p.gate === 'done' && p.kept_prev ? 'Done · last rerun gave no result' // the part header's words
    : isNoModel(p) ? PAUSED_NOMODEL
    : isUnver(p) ? 'Done · unverified' // no SF, fatigue or checks behind the Pass: not green, not Complete
    : isAgentNext(p) ? (aiOn ? `${AI_NAME_CAP} working` : PAUSED)
    : p.state === 'done' && p.gate !== 'done' ? `Done at ${gateLabel(p.gate)}`
    : rowPhase(p) === 'starting' ? 'Starting' // pressed, the worker has not answered yet: never Running
    : (p.state === 'running' || isNewWait(p)) && !isSolving(p) && !aiOn ? PAUSED
    : stl ? `Stalled · ${stl.age}`
    : rowPhase(p) === 'queued' ? 'Queued' // waiting for the engine: the part page says Queued too
    : isSolving(p) ? (p.solving === 'mesh' ? 'Building mesh' : 'Solving') // the time is filled in by refreshTimes, so the row signature stays put
    // "running" with no solver job queued or running is the agent at work, not a job (server job_status "agent")
    : p.state === 'running' && p.agent ? `${AI_NAME_CAP} working`
    : stateLabel(p.state);
};
const rowHtml = (p) => {
  const q = p.open_questions;
  // the same stalled test as the chip, the pipeline and refreshTimes: one clock per poll, so they never disagree
  const stl = isStalled(p) ? stall('running', p.updated, clock) : null;
  const bt = rowWords(p, stl);
  // a console solve carries its start and the server's estimate (the part page's timer uses the same figure)
  const solveData = rowPhase(p) === 'starting' ? ' data-starting="1"' : p.state === 'running' && p.solving ? ` data-solve-at="${esc(p.updated || '')}" data-solve-word="${rowPhase(p) === 'queued' ? 'Queued' : p.solving === 'mesh' ? 'Building mesh' : 'Solving'}" data-solve-est="${esc(p.estimate_s ?? '')}"` : p.state === 'running' && p.agent ? ' data-agent="1"' : '';
  const origin = originText(p);
  // the Status column always shows the part's state; an example is marked by a plain tag beside its name, not by a pill in this column
  const exTag = isMine(p) ? '' : ` <span class="ex-tag" title="Example part that ${EXAMPLE_NOTE}">Example</span>`;
  const badge = isW(p)
    ? `<span class="badge b-waiting">Waiting on you (${q})</span>`
    : isAns(p) && p.change_gate ? `<span class="badge b-answered">Changes requested · ${esc(gateLabel(p.change_gate))}${aiOn ? '' : ' · AI not connected'}</span>`
    : isAns(p) ? `<span class="badge b-answered">${ansText()}</span>`
    : `<span class="badge ${stl ? 'b-stall' : isNoModel(p) ? 'b-nomodel' : isUnver(p) || /^Not proven/.test(bt) ? 'b-unverified' : /^(Below SF|Fail) \(/.test(bt) ? 'b-failed' : `b-${!isMine(p) && p.state === 'waiting' ? 'idle' : esc(p.state)}`}${bt === PAUSED ? ' b-paused' : ''}"${bt === PAUSED ? ` title="${PAUSED_TIP}"` : stl ? ` title="${esc(stl.title)}"` : /^Not proven/.test(bt) && p.sf != null ? ` title="Safety factor ${Number(p.sf).toFixed(2)} (estimate) is not proven until the mesh is refined"` : ''} data-step="${esc(gateLabel(p.gate))}"${solveData}>${esc(bt)}</span>`;
  // Time text is filled in by refreshTimes() so the row signature ignores "ago" changes.
  // a solve error is dated by its run's start (the feed's "Run N · started" line), not the part's last update
  const when = p.state === 'failed' && p.runAt ? p.runAt : p.updated;
  const upd = when
    ? `<time class="upd" datetime="${esc(when)}" title="${esc(when)}"></time>` : '<span class="upd"></span>';
  // a trusted pass with files to send can go to a shop straight from the list
  const canMake = isMine(p) && !p.archived && p.state === 'done' && p.sf_pass === true && !p.needs_rerun && !p.unproven && p.dfm_pass !== false && p.res_pass !== false && !isUnver(p) && !isNoModel(p) && p.make?.files?.length;
  return `
      <li data-part="${esc(p.part)}"><a href="part.html?p=${encodeURIComponent(p.part)}">
        <span class="main">
          <span class="name">${esc(p.title)}${exTag}</span>
          <span class="sub" title="${esc(p.part)}${origin ? ` · ${esc(origin)}` : ''}"><span class="pid">${esc(p.part)}</span>${p.archived ? ' · <span class="arch-tag">archived</span>' : ''}${origin ? ` · <span class="origin">${origin}</span>` : ''}</span>
          ${isSolveErr(p) && solveWhy.get(p.part) ? `<span class="why">${esc(solveWhy.get(p.part))}</span>` : ''}
        </span>
        ${stageHtml(p, isW(p))}
        <span class="meta">${badge}</span>
        <span class="upd-wrap">${upd}</span>
      </a>${canMake ? `<button type="button" class="sm make" data-make="${esc(p.part)}" aria-label="Get ${esc(p.title)} made">Get it made</button>` : '<span class="make"></span>'}<button type="button" class="copy-link" data-copy="${esc(p.part)}" aria-label="Copy link to ${esc(p.title)}" title="Copy link"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 9.5a2.5 2.5 0 0 0 3.5 0l2.5-2.5a2.5 2.5 0 0 0-3.5-3.5L8 4.5M9.5 6.5a2.5 2.5 0 0 0-3.5 0L3.5 9a2.5 2.5 0 0 0 3.5 3.5L8 11.5"/></svg></button>${p.archived ? `<button type="button" class="sm unarch" data-unarch="${esc(p.part)}" aria-label="Unarchive ${esc(p.title)}">Unarchive</button>` : `<button type="button" class="sm arch" data-arch="${esc(p.part)}" aria-label="Archive ${esc(p.title)}">Archive</button>`}</li>`;
};

const svgi = (d) => `<svg class="ev-i" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  q: svgi('<circle cx="8" cy="8" r="6"/><path d="M6.2 6.2a1.9 1.9 0 1 1 2.6 1.8c-.5.3-.8.6-.8 1.2M8 11.3v.1"/>'),
  file: svgi('<path d="M4 1.75h5l3 3v9.5H4z"/><path d="M9 1.75v3h3"/>'),
  mesh: svgi('<rect x="2" y="2" width="12" height="12" rx="1"/><path d="M2 6h12M2 10h12M6 2v12M10 2v12"/>'),
  check: svgi('<circle cx="8" cy="8" r="6"/><path d="M5.5 8.2 7.2 10l3.3-3.8"/>'),
  alert: svgi('<circle cx="8" cy="8" r="6"/><path d="M8 5v3.5M8 11v.1"/>'),
};
const evIcon = (m) => /waiting on|question|posted q|q-?\d/i.test(m) ? ICON.q
  : /saved|wrote|exported|\.step|\.json|file/i.test(m) ? ICON.file
  : /mesh/i.test(m) ? ICON.mesh : ICON.check;
const EMPTY_HTML = `<li class="empty-state">
        <svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4 34 12v16L20 36 6 28V12z"/><path d="M6 12l14 8 14-8M20 20v16"/></svg>
        <p class="es-title">No parts yet</p>
        <p class="es-sub">Create a part here, or ask ${AI_NAME} to start one. Its questions and results show up here. Start with New part; connecting an AI is optional.</p>
        <button type="button" class="primary" id="emptynew">New part</button>
        <button type="button" class="sm" id="emptyblock" title="Make a 100 × 30 × 10 mm block and open it, with no form to fill in">New block</button>
        <button type="button" class="sm" id="emptystep">New part from a STEP file</button>
        <button type="button" class="sm" id="emptyai">Set up ${AI_NAME} (optional)</button>
      </li>`;

const refreshTimes = () => {
  document.querySelectorAll('#parts time.upd').forEach((t) => {
    const ts = t.getAttribute('datetime'), age = Date.now() - parseTs(ts);
    // older than 12 h: add the date so "since" is unambiguous
    t.textContent = ago(ts) + (age > 12 * 3600e3 ? ` · ${new Date(parseTs(ts)).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : '');
    // a running part with no update for 45 min is probably stuck: say so instead of a plain "Running"
    const b = t.closest('li')?.querySelector('.badge.b-running, .badge.b-stall');
    // a console solve runs without the AI; any other running step is paused while no AI is connected (paused, never stalled: stalled needs the AI)
    if (b) { const start = b.dataset.starting !== undefined, solving = b.dataset.solveAt !== undefined, paused = !aiOn && !solving && !start, sl = aiOn && !start ? stall('running', ts, clock, solving) : null; b.classList.toggle('b-running', !sl); b.classList.toggle('b-stall', !!sl); b.classList.toggle('b-paused', paused); b.textContent = start ? 'Starting' : paused ? PAUSED : sl ? `Stalled · ${sl.age}` : solving ? solveText(b.dataset.solveAt, b.dataset.solveEst, b.dataset.solveWord) : b.dataset.agent ? `${AI_NAME_CAP} working` : 'Running'; b.title = sl ? `${b.dataset.step ? `Stalled at ${b.dataset.step}. ` : ''}${sl.title}` : paused ? PAUSED_TIP : ''; // the Stage column already names the step
    }
  });
  // the stalled advice is said once, above the list, not under every stalled row (touch users still see it: it is visible text)
  const sn = $('stallnote'), nSt = document.querySelectorAll('#parts .badge.b-stall').length;
  if (sn) { sn.hidden = !nSt; sn.textContent = nSt ? `${nSt === 1 ? '1 part has' : `${nSt} parts have`} stalled (no update for 45 min or more). Open ${nSt === 1 ? 'it' : 'each one'} and check its Feed; if ${AI_NAME} is silent, ask it to continue.` : ''; }
};

// New part card: open only when there are no parts, decided once on the first load and never overriding a user toggle.
const newpart = $('newpart');
let newpartTouched = false;
let newpartDecided = false;
newpart.querySelector('summary').addEventListener('click', () => { newpartTouched = true; });
const openNewPart = () => {
  newpartTouched = true;
  newpart.open = true;
  newpart.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('title')?.focus({ preventScroll: true });
};
$('newpartbtn')?.addEventListener('click', openNewPart);
$('parts').addEventListener('click', (e) => {
  if (e.target.closest('#emptynew')) openNewPart();
  if (e.target.closest('#emptystep')) $('stepquick').click();
  if (e.target.closest('#emptyblock')) newBlock();
  if (e.target.closest('#emptyai')) { aiTouched = true; $('ai').open = true; $('ai').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
});
$('ctanew')?.addEventListener('click', openNewPart);

const parseTs = (s) => { const t = Date.parse(s || ''); return isNaN(t) ? 0 : t; };

// Parts view: filter, status chip, sort and keyboard selection are client-side over the last fetched list.
let lastOk = null;
let allParts = [], statusF = 'all', gateF = '', sortKey = '', sortDir = 1, selId = '', loadFailed = false;
// examples and other accounts' parts are listed, but never counted or flagged as the user's own work
const isMine = (p) => !p.sample;
// Waiting = an open blocking Question. A part the server still holds as "waiting" with none open is answered (same rule as part.js answeredNow).
const isW = (p) => isMine(p) && p.open_questions > 0;
const isAns = (p) => isMine(p) && p.state === 'waiting' && !(p.open_questions > 0);
// an answer reaches the agent only through a connected AI: with none, the row says it is waiting (aiOn is set by loadAi)
let aiOn = false;
const ansText = () => (aiOn ? 'Answered · ' + AI_NAME + ' continuing' : 'Answered · AI not connected');
// one clock per poll (set in loadParts), so the chip, the pipeline, the row pill and refreshTimes agree and do not flip between renders
let clock = Date.now();
// stalled = running with the AI connected and no update past the stall limit; its own chip.
// Paused is the other side of the same test (no AI connected), so a part is never counted as both.
const isStalled = (p) => isMine(p) && p.state === 'running' && !isW(p) && aiOn && !!stall('running', p.updated, clock, isSolving(p));
// Below SF: the server's verdict (sf_pass false) on a part that is not running. Solve error: failed without that verdict.
// Re-run needed (the row's own verdict, before Below SF or Solve error): the results contradict themselves, so the SF is not trusted.
const isRerun = (p) => !!p.needs_rerun && p.state !== 'running';
// a failed DFM check (dfm_pass false) is a failed verdict too: it counts here, never as Done
const isBelow = (p) => (p.sf_pass === false || p.dfm_pass === false || p.res_pass === false || p.fat_pass === false || p.layer_pass === false || p.buckle_pass === false) && p.state !== 'running' && !isRerun(p) && !isAgentNext(p);
const isSolveErr = (p) => p.state === 'failed' && !isBelow(p) && !isRerun(p);
// a new part with no AI connected is as blocked as a paused one: it reads and counts as Paused
const isNewWait = (p) => p.state === 'new' && !aiOn && !isW(p) && !isRerun(p) && !isBelow(p);
// a done step with no 3D model (set in loadParts from the part's detail, the same test as part.js): paused, not Done
const isNoModel = (p) => p.state === 'done' && p.gate !== 'done' && !!p.noModel && !isBelow(p) && !isRerun(p);
// of the run bucket, the parts nothing is working on: no AI connected, or no 3D model. A queued solver job is engine work, never paused
const isSolving = (p) => p.state === 'running' && !!p.solving;
// Starting and Queued are told apart from Running by runstatus.js runPhase (rowPhase): the chips, counts, filters and row words all call it
const isEngineWait = (p) => ['starting', 'queued'].includes(rowPhase(p));
const isPaused = (p) => !isEngineWait(p) && !isSolving(p) && (!aiOn || isNoModel(p));
// one matcher per status chip; the counts and the filter both use these
// archived parts match only the Archived chip: every other chip, count, the pipeline and Recent activity leave them out
// a console solve (running, solving set) runs on this PC without the AI: it counts as Running, never as Paused or Idle
// a queued job (waiting for the engine) counts as Running: it is underway, not Idle
// a finished run whose agent has not moved the part on (server job_status "agent" on a done state) is the agent at work, not Complete
const isAgentNext = (p) => p.state === 'done' && !!p.agent && p.gate !== 'done';
const runBucket = (p) => (['running', 'queued'].includes(p.state) || isAgentNext(p) || isAns(p) || isNewWait(p) || isNoModel(p)) && !isW(p) && !isStalled(p);
// everything the other chips count, so Idle and Complete hold only the rest and the chips add up to All
// a finished run with no safety factor, no fatigue and no checks (sfMissing, set in loadParts from the detail): its Pass is not backed, so not Complete
const isUnver = (p) => p.state === 'done' && !!p.noSf && !isBelow(p) && !isRerun(p) && !runBucket(p) && !isW(p);
const elsewhere = (p) => runBucket(p) || isW(p) || isStalled(p) || isSolveErr(p) || isBelow(p) || isRerun(p) || isUnver(p);
// the one place that says which chip a row is under: every count, the filter, the pipeline and the row's own words call it.
// A row is under exactly one chip (archived and examples first: they are never the user's own work), in the order the row's status reads.
// "unverified" is not a chip of its own: its rows are shown beside the Done chip's count, and the Done filter does not keep them
const chipOf = (p) => p.archived ? 'archived' : !isMine(p) ? 'example' : isW(p) ? 'waiting' : isEngineWait(p) ? 'queued' : isStalled(p) ? 'stalled'
  : runBucket(p) ? (isPaused(p) ? 'paused' : 'running')
  : isSolveErr(p) ? 'solveerr' : isBelow(p) ? 'belowsf' : isRerun(p) ? 'rerun' : isUnver(p) ? 'unverified'
  : (p.gate === 'done' || p.state === 'done') ? 'complete' : 'idle';
// an answered part, or a done step with no 3D model, waits for the agent: Running while it is being worked on, else Paused,
// so each chip's name is true of every row under it and the chips add up to All
const matchF = { all: (p) => !p.archived };
for (const k of ['waiting', 'queued', 'running', 'paused', 'stalled', 'solveerr', 'belowsf', 'rerun', 'unverified', 'idle', 'complete', 'example', 'archived']) matchF[k] = (p) => chipOf(p) === k;
const sortVal = { part: (p) => String(p.title || p.part).toLowerCase(), stage: (p) => Math.max(0, GATES.indexOf(p.gate)), updated: (p) => parseTs(p.updated) };
const partUrl = (id) => new URL('part.html?p=' + encodeURIComponent(id), location.href).href;
const filtEl = $('pfilter');
// Persisted home prefs (status chip, sort, filter text, row density). Every storage access is guarded.
const PREF_KEY = 'loop-home-prefs';
let dense = false;
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify({ f: statusF, sk: sortKey, sd: sortDir, dense })); } catch { /* storage unavailable */ } };
const applyDense = () => { $('home').classList.toggle('dense', dense); $('density').setAttribute('aria-pressed', dense); };
const toggleDense = () => { dense = !dense; applyDense(); savePrefs(); };
try {
  const pr = JSON.parse(localStorage.getItem(PREF_KEY)) || {};
  if (Object.hasOwn(matchF, pr.f)) statusF = pr.f;
  if (Object.hasOwn(sortVal, pr.sk)) { sortKey = pr.sk; sortDir = pr.sd === -1 ? -1 : 1; }
  dense = pr.dense === true;
} catch { /* ignore bad or missing prefs */ }
applyDense();
// arriving from a part page starts on All: a filter left on from an earlier visit hid the part just worked on
if (/part\.html/.test(document.referrer)) statusF = 'all';
$('density').addEventListener('click', toggleDense);
let nArch = 0;
// the note's link is a shortcut for the Archived chip
// a filter other than All is named above the table, with a way back
let filtIds = [];
$('filtnote-ai').addEventListener('click', async () => {
  const txt = `Use the Ratchet connector. Call get_workflow, then continue ${filtIds.length > 1 ? 'these parts' : 'part'}: ${filtIds.join(', ')}.`;
  try { await navigator.clipboard.writeText(txt); copied($('filtnote-ai')); toast(`Prompt for ${filtIds.length} part${filtIds.length > 1 ? 's' : ''} copied: paste it into ${AI_NAME}`, { kind: 'success' }); }
  catch { toast('Copy failed: your browser blocked the clipboard', { kind: 'error' }); }
});
$('filtnote-all').addEventListener('click', () => { statusF = 'all'; renderParts(); document.querySelector('.chip[data-f="all"]')?.focus(); });
// the chip strip's right-edge fade: home.css shows it through scroll-state queries; where those are unsupported this class shows the same fade
const statsEl = $('stats');
const scrollStateOk = CSS.supports('container-type', 'scroll-state');
const fadeChips = () => { if (!scrollStateOk) statsEl.classList.toggle('is-overflow', statsEl.scrollLeft + statsEl.clientWidth < statsEl.scrollWidth - 1); };
statsEl.addEventListener('scroll', fadeChips, { passive: true });
addEventListener('resize', fadeChips);
const viewParts = () => {
  const q = filtEl.value.trim().toLowerCase();
  let v = allParts.filter((p) => matchF[statusF](p) && (!gateF || inGate(p, gateF)) && (!q || `${p.title} ${p.part}`.toLowerCase().includes(q)));
  if (sortKey) { const f = sortVal[sortKey]; v = v.slice().sort((a, b) => (f(a) > f(b) ? 1 : f(a) < f(b) ? -1 : 0) * sortDir); }
  return v;
};
const markSel = (scroll) => {
  document.querySelectorAll('#parts li[data-part]').forEach((li) => {
    const on = li.dataset.part === selId;
    li.classList.toggle('is-sel', on);
    if (on && scroll) li.scrollIntoView({ block: 'nearest' });
  });
};
let chipShown = false;
function renderParts() {
  const v = viewParts();
  const q = filtEl.value.trim();
  // Below SF counts trusted runs only: an empty view points at untrusted runs whose SF is also below required
  const hidUnder = statusF === 'belowsf' && !q && !gateF ? allParts.filter((p) => matchF.rerun(p) && p.sf_pass === false) : [];
  // a text filter that only an archived part matches names that part instead of saying nothing matches
  const archHit = !v.length && q && statusF !== 'archived' ? allParts.filter((p) => p.archived && `${p.title} ${p.part}`.toLowerCase().includes(q.toLowerCase())) : [];
  const html = !allParts.length ? EMPTY_HTML
    : v.length ? v.map(rowHtml).join('')
    : hidUnder.length ? `<li class="nomatch"><span>No trusted run is below its SF. ${hidUnder.length === 1 ? '1 untrusted run is' : `${hidUnder.length} untrusted runs are`} under Re-run needed, below required: ${hidUnder.map((p) => `<a href="${esc(partUrl(p.part))}">${esc(p.title || p.part)}</a>`).join(', ')}.</span><button type="button" class="sm" id="torerun">Show Re-run needed (${hidUnder.length})</button></li>`
    : archHit.length ? `<li class="nomatch"><span>${archHit.length} archived part${archHit.length > 1 ? 's match' : ' matches'} “${esc(q)}”: ${archHit.map((p) => esc(p.title || p.part)).join(', ')}</span><button type="button" class="sm" id="showarch">Show ${archHit.length > 1 ? 'them' : 'it'}</button><button type="button" class="sm" id="clearf">Clear</button></li>`
    : `<li class="nomatch"><span>${q ? `No parts match “${esc(q)}”` : statusF === 'waiting' ? 'No parts are waiting on you' : 'No parts in this view'}</span>${statusF !== 'all' || q || gateF ? '<button type="button" class="sm" id="clearf">Show all</button>' : ''}</li>`;
  if (!v.some((p) => p.part === selId)) selId = '';
  // an empty view has no rows to label: the column headers and the filtered strip go with them
  $('parts-head').hidden = !v.length && !!allParts.length;
  $('archmsg').textContent = statusF === 'archived' ? 'Showing archived parts. They are left out of the counts.' : 'Archived parts are hidden from this list and the counts.';
  $('unarchall').hidden = statusF !== 'archived' || nArch < 2; $('unarchall').disabled = false; $('unarchall').textContent = `Unarchive all ${nArch}`;
  if ($('parts').dataset.sig !== html) { $('parts').innerHTML = html; $('parts').dataset.sig = html; }
  markSel();
  refreshTimes();
  document.querySelectorAll('.chip').forEach((c) => { const on = c.dataset.f === statusF; c.classList.toggle('is-on', on); c.setAttribute('aria-pressed', on); });
  // a filter restored from the last visit: its chip is in view (phones scroll the chip row sideways)
  if (!chipShown && allParts.length) { chipShown = true; document.querySelector('.chip.is-on:not([data-f="all"])')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }
  document.querySelectorAll('#pipe [data-g]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.g === gateF));
  // aria-sort is not allowed on buttons (axe), so the sort state goes into the accessible name
  document.querySelectorAll('.sort').forEach((b) => { b.dataset.label ||= b.textContent.trim(); b.setAttribute('aria-label', b.dataset.label + (b.dataset.sort === sortKey ? (sortDir > 0 ? ', sorted ascending' : ', sorted descending') : '')); });
  filtEl.parentElement.classList.toggle('has-v', !!q);
  const chipName = document.querySelector(`.chip[data-f="${statusF}"] > span`)?.textContent || statusF;
  $('filtnote').hidden = statusF === 'all' || !allParts.length || !v.length;
  $('filtnote-t').textContent = `Filtered: ${chipName}`;
  // batch hand-off: one prompt that names every part in this filtered view, for the user's own AI (archived parts are not handed over)
  filtIds = statusF === 'archived' ? [] : v.filter(isMine).map((p) => p.part);
  $('filtnote-ai').hidden = !filtIds.length; $('filtnote-ai').textContent = filtIds.length === 1 ? 'Copy AI prompt for this part' : `Copy AI prompt for these ${filtIds.length} parts`;
  fadeChips();
  savePrefs();
}
const moveSel = (d) => {
  const v = viewParts(); if (!v.length) return;
  const i = v.findIndex((p) => p.part === selId);
  selId = v[i < 0 ? (d > 0 ? 0 : v.length - 1) : Math.min(v.length - 1, Math.max(0, i + d))].part;
  markSel(true);
};
filtEl.addEventListener('input', renderParts);
// Enter opens the part when exactly one row matches; ArrowDown moves to the first row
filtEl.addEventListener('keydown', (e) => {
  const rows = [...document.querySelectorAll('#parts li[data-part] > a')].filter((a) => a.offsetParent);
  if (e.key === 'Enter' && rows.length === 1) { e.preventDefault(); rows[0].click(); return; }
  if (e.key === 'ArrowDown' && rows.length) { e.preventDefault(); rows[0].focus(); }
});
filtEl.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (filtEl.value) { filtEl.value = ''; renderParts(); } else filtEl.blur(); } });
$('stats').addEventListener('click', (e) => { const c = e.target.closest('.chip'); if (c) { statusF = statusF === c.dataset.f ? 'all' : c.dataset.f; renderParts(); } });
$('pipe').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b) { gateF = gateF === b.dataset.g ? '' : b.dataset.g; renderParts(); } });
$('parts-head').addEventListener('click', (e) => {
  const b = e.target.closest('.sort'); if (!b) return;
  if (sortKey !== b.dataset.sort) { sortKey = b.dataset.sort; sortDir = 1; } else if (sortDir > 0) sortDir = -1; else sortKey = '';
  renderParts();
});
let archToast = null;   // the last "Archived …" notice: an unarchive replaces it
const partsClick = async (e) => {
  if (e.target.closest('#torerun')) { statusF = 'rerun'; renderParts(); document.querySelector('.chip[data-f="rerun"]')?.focus(); return; }
  const mk = e.target.closest('[data-make]'); if (mk) { location.href = `part.html?p=${encodeURIComponent(mk.dataset.make)}#get-made`; return; }
  if (e.target.closest('#showarch')) { statusF = 'archived'; gateF = ''; renderParts(); document.querySelector('#parts li[data-part] a')?.focus(); return; }
  if (e.target.closest('#clearf')) { filtEl.value = ''; statusF = 'all'; gateF = ''; renderParts(); filtEl.focus(); return; }
  const u = e.target.closest('[data-unarch], #unarchall');
  if (u) {
    u.disabled = true;
    // one row, or every archived part at once (batch); Undo archives the same set again
    const all = u.id === 'unarchall', ids = all ? allParts.filter((p) => p.archived).map((p) => p.part) : [u.dataset.unarch];
    const id = ids[0], title = all ? `${ids.length} parts` : u.closest('li')?.querySelector('.name')?.textContent || id;
    const setArch = (archived) => Promise.all(ids.map(async (x) => { const r = await fetch(`/api/parts/${encodeURIComponent(x)}/archive`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archived }) }); if (!r.ok) throw new Error(r.status); }));
    try {
      await setArch(false);
      // the restored row shows under All with focus on it; Undo archives it again
      statusF = 'all';
      archToast?.remove(); archToast = null;
      toast(`Unarchived ${title}: ${all ? 'they are' : 'it is'} back in the list and the counts.`, { kind: 'success', ms: 8000, action: { label: 'Undo', fn: async () => {
        try { await setArch(true); toast(`Archived ${title} again`); await loadParts(); $('pfilter').focus(); } catch { toast(`Could not archive ${all ? 'every part' : 'the part'} again`, { kind: 'error' }); await loadParts(); }
      } } });
      await loadParts();
      (document.querySelector(`#parts li[data-part="${CSS.escape(id)}"] a`) || $('pfilter')).focus();
    } catch { u.disabled = false; toast(all ? 'Could not unarchive every part: the list shows which are still archived' : 'Could not unarchive the part', { kind: 'error' }); if (all) await loadParts(); }
    return;
  }
  const a = e.target.closest('[data-arch]');
  if (a) {
    // archive is reversible (files kept): one click, with Undo in the toast; the row leaves the list and the counts
    const id = a.dataset.arch, title = a.closest('li')?.querySelector('.name')?.textContent || id;
    const setArch = (archived) => fetch(`/api/parts/${encodeURIComponent(id)}/archive`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archived }) }).then((r) => { if (!r.ok) throw new Error(r.status); });
    a.disabled = true;
    try {
      await setArch(true);
      archToast = toast(`Archived ${title}. Unarchive it from the Archived filter.`,{ kind: 'success', ms: 8000, action: { label: 'Undo', fn: async () => {
        try { await setArch(false); toast(`Unarchived ${title}`); await loadParts(); } catch { toast('Could not unarchive the part', { kind: 'error' }); await loadParts(); }
      } } });
      await loadParts();
    } catch { a.disabled = false; toast('Could not archive the part', { kind: 'error' }); }
    return;
  }
  const b = e.target.closest('.copy-link'); if (!b) return;
  try { await navigator.clipboard.writeText(partUrl(b.dataset.copy)); copied(b); toast('Link copied', { kind: 'success' }); }
  catch { toast('Could not copy link', { kind: 'error' }); }
};
$('parts').addEventListener('click', partsClick);
$('unarchall').addEventListener('click', partsClick);   // the batch button sits in the archive note, outside the list
const openPart = (id) => { location.href = partUrl(id); };
shortcuts([
  { keys: 'n', label: 'New part', group: 'Parts', run: openNewPart },
  { keys: '/', label: 'Filter parts', group: 'Parts', run: () => filtEl.focus() },
  { keys: 'd', label: 'Toggle compact rows', group: 'Parts', run: toggleDense },
  { keys: 'j', label: 'Next part', group: 'Parts', run: () => moveSel(1) },
  { keys: 'k', label: 'Previous part', group: 'Parts', run: () => moveSel(-1) },
  { keys: 'ArrowDown', label: 'Next part (arrow)', group: 'Parts', run: () => moveSel(1) },
  { keys: 'ArrowUp', label: 'Previous part (arrow)', group: 'Parts', run: () => moveSel(-1) },
  { keys: 'Enter', label: 'Open selected part', group: 'Parts', run: () => { const a = document.activeElement; if (a && /^(A|BUTTON|SUMMARY)$/.test(a.tagName)) a.click(); else if (selId) openPart(selId); } },
  { keys: 'o', label: 'Open selected part', group: 'Parts', run: () => selId && openPart(selId) },
  { keys: 'Mod+K', label: 'Command palette', group: 'General', run: () => {} },
  { keys: '?', label: 'Show keyboard shortcuts', group: 'General' },
]);
palette(() => [
  ...allParts.map((p) => ({ label: p.title || p.part, hint: `${p.part} · ${!isMine(p) ? 'Example' : isW(p) ? 'Waiting on you' : isAns(p) && p.change_gate ? `Changes requested · ${gateLabel(p.change_gate)}` : isAns(p) ? ansText() : rowWords(p)}`, group: 'Parts', run: () => openPart(p.part) })),
  { label: 'New part', group: 'Commands', run: openNewPart },
  { label: dense ? 'Comfortable rows' : 'Compact rows', group: 'Commands', run: toggleDense },
  // every status chip on the list is a command too (the hidden ones are left out)
  ...[...document.querySelectorAll('#stats .chip')].filter((c) => !c.hidden).map((c) => ({ label: `Show ${c.querySelector('span').textContent}`, hint: 'Status filter', group: 'Commands', run: () => { statusF = c.dataset.f; renderParts(); } })),
  ...(unitSel ? [...unitSel.options].map((o) => ({ label: `Units: ${o.textContent}`, group: 'Commands', run: () => { unitSel.value = o.value; unitSel.dispatchEvent(new Event('change')); toast(`Units set to ${o.textContent}`); } })) : []),
  ...HELP_TOPICS.map(([id, label, hint]) => ({ label, hint, group: 'Help', run: () => loopHelp(id) })),
]);
$('loophelp-btn')?.addEventListener('click', loopHelp);

let pollId = 0;
let partsBusy = false, partsAgain = false;
async function loadParts() {
  if (partsBusy) { partsAgain = true; return; }   // a slow answer is still on its way: no second request stacks up; one reload follows it
  partsBusy = true;
  // a busy server (solves running) can take a while on the first load: say so instead of an error, and give up only after 30 s
  const slow = lastOk ? 0 : setTimeout(() => { const s = document.querySelector('#parts [role="status"]'); if (s) { s.classList.remove('sr-only'); s.classList.add('muted'); s.textContent = 'Loading parts… the server is busy (solves are running), so this can take up to 30 s.'; } }, 4000);
  try {
    // a hung server must not leave "Loading parts…" on screen: give up (10 s on a refresh, 30 s on the first load) and show the retry state
    const r = await fetch('/api/parts', { signal: AbortSignal.timeout(lastOk ? 10000 : 30000) });
    if (!r.ok) throw new Error(r.status);
    const got = await r.json();
    clock = Date.now();
    // an answered part (no open Question, server still "waiting") is Updated at its newest answer, as the part page reads it
    // a re-run request (a pending Note from the console) moves Updated to the request time too
    // the list's detail fields come with /api/parts (server detail_fields): the answer and re-run times, a failed run's solve message and run start, a done run's model and SF
    got.filter((p) => isAns(p) || p.rerun_requested).forEach((p) => {
      const ats = [p.updated, ...(p.ans_ats || [])].filter(Boolean);
      if (ats.length) p.updated = ats.reduce((a, c) => (parseTs(c) > parseTs(a) ? c : a));
    });
    // a solve error shows its reason on the row: the mesher's line when it failed in the mesher, else the solve message's first clause
    got.filter((p) => p.state === 'failed' && !isBelow(p) && !isRerun(p)).forEach((p) => {
      const m = p.solve_msg || '';
      // the newest run start in its feed: the run that failed, so the row date matches the feed's "Run N · started" line
      p.runAt = p.run_at || '';
      // plain words and a next step: no mesher program names; a self-intersecting surface is a face that crosses itself, fixed in CAD
      const raw = (m.includes('[mesh]') ? m.split('[mesh]')[1] : m).split('|')[0].replace(/\bgmsh\s*/gi, '').trim(), face = raw.match(/surface (\d+) self-intersects/i)?.[1];
      const lim = nodeLimit({ code: p.solve_code, limit: p.solve_limit });   // a mesh-size choice, not a mesher or CAD fault (the part page's words)
      const why = !raw ? '' : lim ? `${lim.short} · Next: ${lim.next[0].toLowerCase()}${lim.next.slice(1).replace(/\.$/, '')}` : face ? `Mesher: face ${face} crosses itself · Next: ask ${AI_NAME} to fix face ${face} in CAD`
        : `${m.includes('[mesh]') ? 'Mesher: ' : ''}${raw} · Next: open the part and copy the failure for ${AI_NAME}`;
      if (why) solveWhy.set(p.part, why); else solveWhy.delete(p.part);
    });
    // a done step on a part with no 3D model (no props, no faces, no frame: part.js noModelDone) reads Paused; no_model comes from the server
    // a done run with no SF, fatigue or checks is unverified (fea-model.js sfMissing, the part page's rule): no_sf comes from the server too
    got.filter((p) => p.state === 'done').forEach((p) => {
      p.noModel = !!p.no_model;   // a frame's model is its nodes and members
      p.noSf = !!p.no_sf;
    });
    // the loop stage is the agent's gate only: a console save or solve never moves it (fea-model.js stageOf, the part page's rule too)
    got.forEach((p) => { p.gate = stageOf(p.gate); });
    // a sent change request moves the part back to the step that redoes it, as the part header reads it (part.js changeGate)
    got.forEach((p) => { if (p.change_gate) p.gate = p.change_gate; });
    // archived parts leave the list and the counts; "Show archived" brings them back (read-only flag, files kept)
    nArch = got.filter((p) => p.archived).length;
    $('archnote').hidden = !nArch;
    $('f-arch').hidden = !nArch && statusF !== 'archived';
    const all = got.slice()
      .sort((a, b) => (isMine(b) - isMine(a)) || ((b.open_questions > 0) - (a.open_questions > 0))
        || (parseTs(b.updated) - parseTs(a.updated))
        || String(a.part || '').localeCompare(String(b.part || '')));
    const parts = all.filter((p) => !p.archived);

    newpartDecided = true;
    allParts = all;
    loadFailed = false;
    lastOk = new Date();
    $('listold').hidden = true;
    document.querySelector('.parts-card').classList.toggle('is-empty', parts.length === 0);
    // one count per status chip, from the same matchers the filter uses, so a chip count always matches its rows
    for (const c of document.querySelectorAll('#stats .chip')) {
      const n = all.filter(matchF[c.dataset.f]).length, sn = c.querySelector('.stat-n');
      sn.textContent = n; sn.classList.toggle('is-zero', !n);
      // unverified runs (no SF, fatigue or checks) are not Complete: the count stays, and the chip shows how many sit beside it
      if (c.dataset.f === 'complete') {
        const u = all.filter(matchF.unverified).length;
        if (u) sn.textContent = `${n} (+${u} unverified)`;
        const tip = 'Finished with a safety factor, fatigue or checks behind the Pass. Unverified runs (Done · unverified) are not counted here';
        c.title = tip;
        c.setAttribute('aria-label', `Done ${sn.textContent}. ${tip}`);
      }
      // Below SF stays trusted-only (so the chips add up to All); untrusted parts below required show beside it, and the chip says why
      if (c.dataset.f === 'belowsf') {
        const u = all.filter((p) => !p.archived && matchF.rerun(p) && p.sf_pass === false).length;
        if (u) sn.textContent = `${n} (+${u} untrusted)`;
        const tip = 'Counts trusted results only; untrusted ones are under Re-run needed';
        c.title = tip;
        c.setAttribute('aria-label', `Below safety factor or DFM check: ${sn.textContent}. ${tip}`);
      }
    }
    $('f-example').hidden = !parts.some(matchF.example) && statusF !== 'example';
    $('f-queued').hidden = !parts.some(matchF.queued) && statusF !== 'queued';
    $('f-paused').hidden = !parts.some(matchF.paused) && statusF !== 'paused';
    const nst = parts.filter(matchF.stalled).length;
    $('f-stall').hidden = !nst && statusF !== 'stalled';
    $('ai-stall').hidden = !nst;
    // the pipeline counts the same parts the status chips do (yours, not the examples), so no number disagrees with the chips
    const mine = parts.filter(isMine);
    const ph = pipeHtml(mine);
    if ($('pipe').dataset.sig !== ph) { $('pipe').innerHTML = ph; $('pipe').dataset.sig = ph; }
    $('band').hidden = mine.length === 0;
    $('stats').hidden = all.length === 0;   // no parts: zero counts and an empty pipeline say nothing
    $('home').classList.toggle('few', parts.length < 3);
    // the banner names every part the Waiting chip counts: the first one big, the others as links
    const fw = parts.find(isW), more = parts.filter((p) => p !== fw && matchF.waiting(p));
    $('focus').classList.toggle('is-clear', !fw);
    $('focus').hidden = parts.length === 0;
    $('h-focus').textContent = fw && more.length ? `Waiting on you · ${more.length + 1} parts` : 'Waiting on you';
    $('focus-t').textContent = fw ? fw.title : 'Nothing needs you right now.';
    $('focus-s').innerHTML = fw ? esc(`${gateLabel(fw.gate)} gate · ${fw.open_questions ? `${fw.open_questions} open question${fw.open_questions === 1 ? '' : 's'}` : 'review needed'}`)
      + (more.length ? ` · also waiting: ${more.map((p) => `<a href="part.html?p=${encodeURIComponent(p.part)}#questions">${esc(p.title || p.part)}</a> (${esc(gateLabel(p.gate))})`).join(', ')}` : '') : 'Running parts continue on their own.';
    $('home').classList.toggle('has-wait', !!fw);
    $('focus-go').hidden = !fw;
    if (fw) $('focus-go').href = `part.html?p=${encodeURIComponent(fw.part)}#questions`;
    $('stats').dataset.waiting = parts.filter(matchF.waiting).length;
    // Re-render rows only when data changed, so focus and hover survive a poll.
    renderParts();
    loadActivity(parts);
    const n = parts.filter(isMine).reduce((a, p) => a + p.open_questions, 0);
    document.title = (n ? `(${n}) ` : '') + 'Ratchet Console';
  } catch (e) {
    if (lastOk) {
      // the old list stays on screen: say so until the next good load (stalled flags are from that time too)
      const t = lastOk ? lastOk.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      $('listold-t').textContent = `Showing the list from ${t}; statuses may be out of date. Retrying every 10 s.`;
      $('listold').hidden = false;
      if (!loadFailed) toast('Couldn’t refresh parts; showing the last list. Retrying in 10 s.', { kind: 'error' }); loadFailed = true; return;
    }
    const why = e?.name === 'TimeoutError' ? 'The server did not answer within 30 s.' : 'Couldn’t load parts: the server returned an error or cannot be reached.';
    $('parts').innerHTML = `<li class="load-err" role="alert">${ICON.alert}<span class="le-t">${why} Retrying in 10 s.</span><button type="button" class="sm" id="retry">Retry now</button></li>`;
    $('retry').addEventListener('click', loadParts);
    $('parts').dataset.sig = '';
    loadFailed = true;
  } finally { partsBusy = false; clearTimeout(slow); if (partsAgain) { partsAgain = false; loadParts(); } }
}
// Recent activity says only what a person did or what finished: no log plumbing (→, =, file paths, "written", "Saved ...")
// worded as the part Feed words the same answer (Question title in curly quotes)
// the question's own text first, as the part page's qTitle does (two setup Questions both read "Approve the FEA inputs")
// the Question keeps its own "?": the title is quoted as the user saw it
const qName = (q) => { const t = String(q.text || '').trim(); return `“${t ? (t.length > 80 ? t.slice(0, 80).trimEnd() + '…' : t) : QTITLE[q.step] || gateLabel(q.step)}”`; };
const ansMsg = (q) => q.answer.answer === 'change' ? `You requested changes on ${qName(q)}`
  : q.answer.answer === 'approve' ? `You approved ${qName(q)}`
  : `You answered ${qName(q)}: ${q.answer.answer}`;
// one Approve, one line: the Feed's approval line is the same answer, so humanMsg drops it (see humanMsg)
// engine plumbing never reaches the feed: [mesh]/[fine] tags and raw coordinate triples are dropped from any line
const plain = (s) => s.replace(/\s*\[[a-z]+\]\s*/gi, ' ').replace(/\[?-?\d+\.\d+,\s*-?\d+\.\d+,\s*-?\d+\.\d+\]?/g, '').replace(/\s{2,}/g, ' ').trim();
// an example came with Ratchet: nobody here did what its log says, so its lines drop the "You" subject ("You approved X" reads "Approved X")
const actorWords = (p, s) => (isMine(p) ? s : s.replace(/^You (?=\S)/, '').replace(/^./, (c) => c.toUpperCase()));
const humanMsg = (l, p) => {
  const m = l.msg || '';
  if (/^You (answered|requested changes on|approved) /.test(m)) return null; // the answer row says it, with its gate
  if (/^You /.test(m)) return plain(logLine(l));
  if (/^solve finished/i.test(m)) return `Solve finished${p.sf != null ? `: SF ${Number(p.sf).toFixed(2)}${p.sf_pass == null || p.unproven || p.needs_rerun || isUnver(p) ? '' : p.sf_pass === false || p.dfm_pass === false || p.res_pass === false ? ', fail' : ', pass'}` : ''}`;
  if (/^solve stopped/i.test(m)) return 'You stopped the solve';
  if (/^Setup saved from the console/.test(m)) return 'You saved the setup';
  if (/^mesh build started from the console/i.test(m)) return 'You started a mesh build';
  if (/^solve started from the console/i.test(m)) return 'You started a solve';
  if (/^Solver or mesher failed/i.test(m)) return 'Solve failed in the mesher: change the geometry or mesh settings';
  if (/^Results do not match/i.test(m)) return 'Solve finished, but its results did not match the setup: not used';
  return null;
};
let actAt = 0, actSig = '';
async function loadActivity(parts) {
  const el = $('act');
  // a new answer changes open_questions, so the signature changes and the feed refreshes at once
  const sig = parts.map((p) => `${p.part}|${p.updated}|${p.open_questions}`).join(';');
  if (!el || (sig === actSig && Date.now() - actAt < 30000)) return;
  actAt = Date.now(); actSig = sig;
  try {
    // answers are not in /api/parts or the log: read each part's bundle for its answers, and rank parts by their newest answer or update
    const scanned = await Promise.all(parts.map(async (p) => {
      const b = await fetch(`/api/parts/${encodeURIComponent(p.part)}`, { signal: AbortSignal.timeout(10000) });
      const bundle = b.ok ? await b.json() : {};
      const ans = (bundle.questions || []).filter((q) => q.answer).map((q) => ({ t: q.answer.at, msg: ansMsg(q), p }));
      // a Note sent from the console counts as the part's newest activity, so its "You added Note" line can rank the part into the feed
      const noteAt = (bundle.notes || []).map((n) => parseTs(n.at));
      return { p, ans, at: Math.max(parseTs(p.updated), ...ans.map((a) => parseTs(a.t)), ...noteAt) };
    }));
    // ponytail: the 8 most recently active parts are read; older parts cannot reach the newest 5 events anyway
    // unresolved solve errors are always read, so an open failure never drops out of the feed
    const top = scanned.slice().sort((a, b) => b.at - a.at).filter((x, i) => i < 8 || isSolveErr(x.p));
    const logs = await Promise.all(top.map(async ({ p, ans }) => {
      const r = await fetch(`/api/parts/${encodeURIComponent(p.part)}/log`, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(r.status);
      // a solve error is an event even when its log line is plumbing: it shows with the same reason as the part row
      const fail = isSolveErr(p) && solveWhy.get(p.part) ? [{ t: p.runAt || p.updated, msg: `${nodeLimit({ code: p.solve_code, limit: p.solve_limit })?.lead || 'Solve failed.'} ${solveWhy.get(p.part)}`, p }] : [];
      return [...((await r.json()).lines || []).slice(-40).map((l) => ({ ...l, msg: humanMsg(l, p), p })), ...ans.slice(-6), ...fail];
    }));
    // newest first across all parts; the same message twice on one part shows once, and one part shows at most 2 events
    const seen = new Set(), per = new Map();
    const rows = logs.flat().filter((l) => l.msg).map((l) => ({ ...l, msg: actorWords(l.p, l.msg) })).sort((a, b) => parseTs(b.t) - parseTs(a.t)).filter((l) => {
      const k = `${l.p.part}|${l.msg}`, n = per.get(l.p.part) || 0;
      if (seen.has(k) || n >= 2) return false;
      seen.add(k); per.set(l.p.part, n + 1); return true;
    }).slice(0, 5);
    const hm = (d) => isNaN(d) ? '' : ago(d.toISOString());
    const groups = new Map();
    rows.forEach((l, i) => { if (!groups.has(l.p.part)) groups.set(l.p.part, []); groups.get(l.p.part).push([l, i]); });
    const html = rows.length ? [...groups.values()].map((g) => {
      const p = g[0][0].p;
      const head = `<li class="act-d"><a class="act-s" href="part.html?p=${encodeURIComponent(p.part)}">${esc(p.title || p.part)}</a></li>`;
      return head + g.map(([l, i]) => `<li class="act-r${i === 0 ? ' is-new' : ''}">${evIcon(l.msg)}<span class="act-m">${esc(l.msg)}</span><time class="act-t" datetime="${esc(l.t)}" title="${esc(l.t)}">${esc(hm(new Date(l.t)))}</time></li>`).join('');
    }).join('')
      : '<li class="act-empty">No activity yet.</li>';
    if (el.dataset.sig !== html) { el.innerHTML = html; el.dataset.sig = html; }
    const all = $('act-all');
    if (all) { all.hidden = !rows.length; if (rows.length) all.href = `part.html?p=${encodeURIComponent(rows[0].p.part)}`; }
  } catch (e) {
    el.innerHTML = '<li class="act-empty">Activity unavailable.</li>'; el.dataset.sig = ''; actAt = 0;
  }
}
const firstParts = loadParts();
pollId = setInterval(loadParts, 10000);
// a running console solve's row counts up each second; refreshTimes fills only rows that carry a solve
setInterval(() => { if (document.querySelector('#parts .badge[data-solve-at]')) refreshTimes(); }, 1000);

// a command to copy wraps only between its arguments (a hyphen is no break point); one longer than the line still wraps
const setCmd = (el, text) => {
  el.innerHTML = (String(text).match(/(?:"[^"]*"|[^\s"])+|\s+|"/g) || []).map((t) => (/^\s/.test(t) ? t : `<span class="arg">${esc(t)}</span>`)).join('');
};
for (const id of ['ai-cmd-claude', 'ai-cmd-codex']) setCmd($(id), $(id).textContent);
// Your AI: server URL and the time of the AI's last MCP request; the card starts open until the AI has called once
let aiTouched = false;
$('ai').querySelector('summary').addEventListener('click', () => { aiTouched = true; });
// index.html#ai (the part page's "Connect an AI" link) opens the card and brings it into view
function showAi() {
  if (location.hash !== '#ai') return;
  aiTouched = true; $('ai').open = true; $('ai').scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', showAi);
firstParts.finally(showAi);   // after the list, which pushes the card down
async function loadAi() {
  try {
    const r = await fetch('/api/ai', { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    setCmd($('ai-cmd-desktop'), j.stdio_cmd || '…'); // the stdio command with this app's real folder
    // the server records each MCP request; no request yet means the connector has not been added or used
    $('ai-seen').textContent = !j.url ? 'Optional' : j.last_request ? `Connected · last request ${ago(j.last_request)}` : 'Not connected yet';
    // the home rows say "waiting for your AI" until a request arrives: redraw them when that changes
    const was = aiOn; aiOn = !!j.last_request;
    if (was !== aiOn && allParts.length) renderParts();
    $('ai-seen').title = j.last_request ? new Date(j.last_request).toLocaleString() : j.url ? 'No request from ' + AI_NAME + ' has arrived yet. The console works without one.' : '';
    if (!aiTouched) $('ai').open = !!j.url && !j.last_request;
  } catch { $('ai-seen').textContent = 'Status unavailable'; }
}
loadAi();
setInterval(loadAi, 60000);
$('ai').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy-el]'); if (!b) return;
  try { await navigator.clipboard.writeText($(b.dataset.copyEl).textContent); copied(b); toast('Copied to the clipboard', { kind: 'success' }); }
  catch { toast('Could not copy', { kind: 'error' }); }
});
// AI tool tabs: one command pane per tool
$('ai').querySelector('.ai-tabs').addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]'); if (!t) return;
  for (const b of t.parentElement.querySelectorAll('[data-tab]')) {
    const on = b === t;
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    $('aip-' + b.dataset.tab).hidden = !on;
  }
});
$('listold-retry').addEventListener('click', loadParts);

$('intake').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  document.querySelectorAll('.err').forEach((e) => (e.textContent = ''));
  document.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
  if (!validate()) return;
  const btn = $('go');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Creating…';
  try {
    const fd = new FormData(ev.target);
    const ans = fd.getAll('an');
    fd.delete('an');
    if (ans.length) fd.set('analyses', ans.join(','));
    fd.set('load_cases', loadCases().text || '');
    // Block by size: the server builds the model from the three sizes instead of an uploaded file
    if (modelSrc.value !== 'file') fd.delete('part_model');
    if (modelSrc.value === 'block') { fd.set('block', ['blk_l', 'blk_w', 'blk_t'].map((id) => $(id).value).join(',')); }
    // DFM lengths are typed in the selected unit; the server stores mm
    if (unitSel && unitSel.value !== 'si') for (const k of ['dfm_inside_corner_r_mm', 'dfm_min_wall_mm', 'dfm_min_hole_d_mm']) { const v = fd.get(k); if (v !== null && v !== '') fd.set(k, String(+v * 25.4)); }
    const r = await fetch('/api/parts', { method: 'POST', body: fd });
    const j = await r.json().catch(() => ({}));
    if (r.status === 201) { draftLost = false; try { localStorage.setItem(MADE_KEY, JSON.stringify([...madeHere(), j.part].slice(-200))); localStorage.removeItem(DRAFT_KEY); } catch { /* storage blocked */ }
      statusF = 'all'; gateF = ''; filtEl.value = ''; renderParts();   // no filter left on may hide the new part on the way back
      location.href = 'part.html?p=' + encodeURIComponent(j.part); return; }
    const errs = j.errors || { _: j.error || 'Couldn’t create the part (error ' + r.status + '). Your input is kept; try again.' };
    let first = null;
    for (const [k, v] of Object.entries(errs)) {
      const el = $('e-' + k) || $('e-_');
      el.textContent = v;
      const input = document.getElementById(k);
      if (input && input !== el) input.setAttribute('aria-invalid', 'true');
      first = first || input;
    }
    const n = Object.keys(errs).length;
    if (n > 1) $('e-_').textContent = `${n} fields need attention.`;
    // 409 = the id is taken: say nothing was saved, fill in the next id and name it, so the change is never silent
    if (r.status === 409 && errs.part) {
      const old = partEl.value, [, stem, num] = old.match(/^(.*?)(?:-(\d+))?$/);
      const tail = '-' + (+(num || 1) + 1);
      partEl.value = stem.slice(0, 41 - tail.length) + tail;
      partEdited = true; syncPartHint();
      saveDraft();
      $('e-part').textContent = `Part not created: the id “${old}” is already taken. Changed it to “${partEl.value}”; press Create part again, or type another id.`;
    }
    if (first) showField(first);
  } catch (e) {
    $('e-_').textContent = 'Could not reach the server. Your input is kept; try again in a moment.';
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
});

// Clear a field's error as soon as the user edits it.
const clearError = (ev) => {
  const t = ev.target;
  if (!t.hasAttribute || !t.hasAttribute('aria-invalid')) return;
  t.removeAttribute('aria-invalid');
  const e = $('e-' + t.id);
  if (e) e.textContent = '';
};

// Part id: client-side format check, and a slug suggested from the Title until the user edits Part id.
const partEl = $('part');
const PART_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const PART_MSG = 'Use 2–41 characters: lowercase letters, digits, hyphens; start with a letter or digit.';
let partEdited = false;
// the helper says what the id does now: it follows the Title until the user types in it
const syncPartHint = () => { const h = $('h-part'); if (h) h.textContent = partEdited ? 'You set this id. It no longer follows Title. Clear it to follow Title again.' : 'Follows Title until you edit it. Lowercase letters, digits and hyphens, 2–41 characters.'; };
const checkPart = () => {
  const bad = partEl.value !== '' && !PART_RE.test(partEl.value);
  setErr(partEl, bad ? PART_MSG : '');
};
const slug = (s) => s.trim().toLowerCase().replace(/×/g, 'x').replace(/\s+/g, '-').replace(/[^a-z0-9-]+/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 41).replace(/-+$/, '');

// Client-side checks before POST: Title, Part id and Objective. Focuses the first invalid field.
const setErr = (input, msg) => {
  if (msg) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
  $('e-' + input.id).textContent = msg;
};
// focus, then centre: plain focus() can leave the field or its label under the sticky header
const showField = (el) => { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center' }); };
// What is wrong with the form NOW, from the current field values and nothing else: [{ el, msg, label }]. validate shows it; refreshFooter re-reads it on every change.
const formIssues = () => {
  // the part model: a STEP file, or the three block sizes (checked here, not by setErr, since the sizes have no error line)
  const blk = modelSrc.value === 'block', none = modelSrc.value === 'none';
  const modelMsg = none ? ''
    : blk
    ? (['blk_l', 'blk_w', 'blk_t'].every((id) => +$(id).value >= 0.5 && +$(id).value <= 2000) ? '' : 'Enter three sizes from 0.5 to 2000 mm.')
    : (partModel.files.length ? '' : 'Choose a STEP file, or pick Make a block by size or No model yet.');
  const idMsg = !partEl.value ? ($('title').value.trim() ? 'Enter a part id.' : '') : PART_RE.test(partEl.value) ? '' : PART_MSG;
  const out = [{ el: blk ? $('blk_l') : partModel, msg: modelMsg, label: blk ? 'Block size' : 'Part model', model: true }];
  const checks = [
    [$('title'), $('title').value.trim() ? '' : 'Enter a title.'],
    [partEl, idMsg],
    [matInput, matInput.value.trim() ? '' : 'Enter a material (the default is 6061-T6).'],
    [procInput, procInput.value.trim() ? '' : 'Enter a process (the default is CNC milled).'],
    [$('objective'), $('objective').value.trim() ? '' : 'Enter an objective.'],
    [$('sf_required'), $('sf_required').value !== '' && !(+$('sf_required').value >= 1) ? 'Safety factor must be 1 or more (leave blank for the default 1.5).' : ''],
  ];
  for (const [el, msg] of checks) out.push({ el, msg, label: (el.labels?.[0] || procSel.labels[0]).firstChild.textContent.trim() });
  const lc = loadCases();
  if (lc.err) out.push({ el: lc.el, msg: lc.err, label: lc.el.getAttribute('aria-label'), lc: true });
  return out.filter((x) => x.msg);
};
const formProblems = () => formIssues().map((x) => x.label);
const validate = () => {
  // an empty id follows the Title even if no input event did it; with no Title yet, only the Title is asked for
  if (!partEl.value) partEl.value = slug($('title').value);
  const issues = formIssues();
  // every field shows its own message (or none) from the same list
  const model = issues.find((x) => x.model);
  $('e-part_model').textContent = model ? model.msg : '';
  for (const el of [partModel, $('blk_l')]) el.removeAttribute('aria-invalid');
  if (model) model.el.setAttribute('aria-invalid', 'true');
  for (const el of [$('title'), partEl, matInput, procInput, $('objective'), $('sf_required')]) setErr(el, issues.find((x) => x.el === el)?.msg || '');
  // the message sits in the row of the field it is about (force or direction), not at the end of the group
  document.querySelectorAll('#lc-rows .lc-err').forEach((x) => (x.textContent = ''));
  $('e-load_cases').textContent = '';
  document.querySelectorAll('#lc-rows [aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
  const lc = issues.find((x) => x.lc);
  if (lc) { lc.el.closest('.lc-row').querySelector('.lc-err').textContent = lc.msg; lc.el.setAttribute('aria-invalid', 'true'); }
  const first = issues[0]?.el;
  if (first) {
    footerBad = true;
    $('e-_').textContent = footerText(issues.map((x) => x.label)); // repeated next to the Create button
    showField(first);
  }
  return !first;
};
// the footer line is computed from the fields as they are now: after each change it lists what is still wrong, or goes
const footerText = (bad) => `Part not created. Fix: ${bad.join(', ')}.`;
let footerBad = false;
const refreshFooter = () => {
  if (!footerBad) return;
  const bad = formProblems();
  if (bad.length) $('e-_').textContent = footerText(bad);
  else { footerBad = false; $('e-_').textContent = ''; }
};

$('intake').addEventListener('input', (ev) => {
  clearError(ev);
  queueMicrotask(refreshFooter);
  if (ev.target === partEl) { partEdited = partEl.value !== ''; checkPart(); } // emptied: follow the Title again
  syncPartHint();
});
$('intake').addEventListener('change', (ev) => { clearError(ev); queueMicrotask(refreshFooter); });
$('title').addEventListener('input', () => {
  if (partEdited) return;
  partEl.value = slug($('title').value);
  checkPart();
});
// every file control names its chosen file(s) and offers Remove (which clears the control)
const fileBox = (input) => {
  const box = $(input.id + '-file'); if (!box) return;
  // the browser's own "Choose file  name" text is hidden once a file is chosen: the row below shows the one name
  input.classList.toggle('np-has-file', !!input.files.length);
  box.replaceChildren();
  if (!input.files.length) return;
  const name = [...input.files].map((f) => f.name).join(', ');
  const n = document.createElement('span'); n.className = 'np-fname'; n.textContent = name;
  const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'sm'; rm.textContent = 'Remove'; rm.setAttribute('aria-label', `Remove ${name}`);
  rm.addEventListener('click', () => { input.value = ''; input.dispatchEvent(new Event('change', { bubbles: true })); });
  // the native button is hidden once a file is chosen, so the row offers the replacement itself
  const ch = document.createElement('button'); ch.type = 'button'; ch.className = 'sm'; ch.textContent = 'Change file'; ch.setAttribute('aria-label', `Change file, now ${name}`);
  ch.addEventListener('click', () => input.click());
  box.append(n, ch, rm);
  if (input.id === 'mating_parts') {
    // said at the moment of attaching: a mating part's material is assumed, not asked
    const p = document.createElement('p'); p.className = 'hint np-mat';
    p.textContent = `Material: starts as the part’s (${matInput.selectedOptions[0]?.textContent || matInput.value}). To change one, open Materials on the part page and click its row.`;
    box.append(p);
  }
};
matInput?.addEventListener('change', () => fileBox($('mating_parts')));
document.querySelectorAll('#intake input[type=file]').forEach((f) => f.addEventListener('change', () => fileBox(f)));
// Part model: upload a STEP file, or Block by size (three sizes; the title and objective default to it, so one Create click makes the part and its model)
const srcRadios = [...document.querySelectorAll('input[name="model_src"]')];
const modelSrc = { get value() { return srcRadios.find((r) => r.checked)?.value || 'file'; } };
const partModel = $('part_model'), blockBox = $('block-size');
let autoBlockTitle = '';
const blockName = () => `Block ${$('blk_l').value}×${$('blk_w').value}×${$('blk_t').value}`;
const syncBlockTitle = () => {
  const t = $('title'), name = blockName();
  if (t.value.trim() && t.value !== autoBlockTitle) return;
  t.value = autoBlockTitle = name;
  t.dispatchEvent(new Event('input', { bubbles: true }));
};
const syncModel = () => {
  const blk = modelSrc.value === 'block';
  const file = modelSrc.value === 'file';
  partModel.hidden = !file; $('part_model-file').hidden = !file;
  blockBox.hidden = !blk; $('h-nomodel').hidden = modelSrc.value !== 'none';
  if (blk) { syncBlockTitle(); if (!$('objective').value.trim()) $('objective').value = 'Minimum mass'; }
};
srcRadios.forEach((r) => r.addEventListener('change', syncModel));
// a STEP file names the part: its file name (without the extension) fills the Title while the Title is empty or still holds the last file's name; Part id follows the Title as before
let autoStepTitle = '';
partModel.addEventListener('change', () => {
  const f = partModel.files[0]; if (!f) return;
  const bad = stepProblem(f);
  $('e-part_model').textContent = bad; if (bad) partModel.setAttribute('aria-invalid', 'true'); else partModel.removeAttribute('aria-invalid');
  const t = $('title');
  if (bad || (t.value.trim() && t.value !== autoStepTitle)) return;
  t.value = autoStepTitle = stepTitle(f.name);
  t.dispatchEvent(new Event('input', { bubbles: true }));
});
// a STEP file dropped on the Parts page, or chosen with "New part from a STEP file", opens the New part form with the file attached
const attachToForm = (file) => {
  openNewPart();
  $('src-file').checked = true; syncModel();
  const ok = attachStep(file, {
    input: partModel,
    setError: (m) => { $('e-part_model').textContent = m; if (m) partModel.setAttribute('aria-invalid', 'true'); else partModel.removeAttribute('aria-invalid'); },
    fire: (el, type) => el.dispatchEvent(new Event(type, { bubbles: true })),
    makeList: (f) => { const dt = new DataTransfer(); dt.items.add(f); return dt.files; },
  });
  if (!ok) { partModel.scrollIntoView({ block: 'center' }); return; }
  createNow();
};
// The form has everything it needs (a STEP file named the part, the other fields hold their defaults): create the part with no confirm click.
// Anything still missing keeps the form open with its own errors, so nothing is created blind.
const createNow = () => { $('intake').requestSubmit(); };
// "New block": the block by its sizes (the form's own, 100 x 30 x 10 until changed), made at once
const newBlock = () => { openNewPart(); $('src-block').checked = true; syncModel(); createNow(); };
document.addEventListener('dragover', (e) => { if (dragHasFiles(e.dataTransfer) && !e.target.closest?.('input[type=file]')) e.preventDefault(); });
document.addEventListener('drop', (e) => { const f = dropTarget(e); if (!f) return; e.preventDefault(); attachToForm(f); });
const quick = $('stepquick');
const pickQuick = () => { const f = quick.files[0]; quick.value = ''; if (f) attachToForm(f); };
quick.addEventListener('change', pickQuick);
$('stepbtn')?.addEventListener('click', () => quick.click());
$('blockbtn')?.addEventListener('click', newBlock);
blockBox.addEventListener('input', () => { if (modelSrc.value === 'block') syncBlockTitle(); });
syncModel();
const symKind = $('sym_kind'), symDetail = $('sym-detail'), symNWrap = $('sym-n-wrap');
const syncSymUI = () => {
  if (!symKind || !symDetail) return;
  const v = symKind.value;
  symDetail.classList.toggle('hide', v === 'none');
  if (symNWrap) symNWrap.classList.toggle('hide', v !== 'cyclic');
  // the constraints section stays folded until it matters: Topology ticked or a value already set (e.g. a restored draft)
  const to = $('topo-opts'), topo = document.querySelector('input[name="an"][value="topology"]');
  if (to && (topo?.checked || v !== 'none' || $('extrude_axis')?.value || $('preserved_geometry')?.value)) to.open = true;
};
symKind?.addEventListener('change', syncSymUI);
document.querySelector('input[name="an"][value="topology"]')?.addEventListener('change', syncSymUI);
syncSymUI();

// New-part draft: saved on every edit (files cannot be kept), restored on the next visit; leaving asks first only when input would be lost
const DRAFT_KEY = 'loop-newpart-draft';
let draftLost = false; // typed input that storage could not keep
const formEls = () => [...$('intake').elements].filter((e) => e.name && e.type !== 'file' && e.type !== 'submit');
const saveDraft = () => {
  const d = { f: {}, l: [...document.querySelectorAll('#lc-rows .lc-row')].map((r) => [r.querySelector('.lc-f').value, r.querySelector('.lc-dir').value]) };
  for (const e of formEls()) {
    if (e.type === 'checkbox' || e.type === 'radio') { if (e.checked) (d.f[e.name] ||= []).push(e.value); } else d.f[e.name] = e.value;
  }
  const changed = (e) => (e.type === 'checkbox' || e.type === 'radio' ? e.checked !== e.defaultChecked
    : e.tagName === 'SELECT' ? e.selectedIndex !== Math.max(0, [...e.options].findIndex((x) => x.defaultSelected)) : e.value !== e.defaultValue);
  const any = formEls().some((e) => e.id !== 'units' && changed(e)) || d.l.some((r) => r[0]);
  try { if (any) localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); else localStorage.removeItem(DRAFT_KEY); draftLost = false; } catch { draftLost = any; /* storage blocked */ }
};
$('intake').addEventListener('input', saveDraft);
$('intake').addEventListener('change', saveDraft);
$('lc-rows')?.addEventListener('click', (e) => { if (e.target.closest('.lc-del')) saveDraft(); });
(() => {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch { /* storage blocked or bad JSON */ }
  if (!d || typeof d.f !== 'object' || !d.f) return;
  for (const e of formEls()) {
    const v = d.f[e.name];
    if (e.type === 'checkbox' || e.type === 'radio') e.checked = Array.isArray(v) && v.includes(e.value);
    else if (typeof v === 'string' && (e.tagName !== 'SELECT' || [...e.options].some((o) => o.value === v))) e.value = v;
  }
  if (Array.isArray(d.l) && d.l.length) {
    $('lc-rows').innerHTML = '';
    for (const [f, dir] of d.l) { const r = addLoadRow(); r.querySelector('.lc-f').value = f || ''; r.querySelector('.lc-dir').value = dir || ''; }
  }
  if ($('title').value) partEdited = partEl.value !== '' && partEl.value !== slug($('title').value);
  syncModel(); syncProc(); syncPartHint();
  syncSymUI();
  $('draftnote').hidden = false;
  newpartTouched = true; newpart.open = true;
})();
$('draftclear')?.addEventListener('click', () => {
  $('intake').reset(); document.querySelectorAll('#intake input[type=file]').forEach(fileBox); syncModel(); syncProc();
  $('lc-rows').innerHTML = ''; addLoadRow(); partEdited = false; syncPartHint(); syncSymUI();
  draftLost = false; try { localStorage.removeItem(DRAFT_KEY); } catch { /* storage blocked */ }
  $('draftnote').hidden = true; $('title').focus();
});
// typed input is autosaved to the draft at once (saveDraft), so leaving home loses nothing;
// only input that would be lost (attached files, or text storage refused) asks first, in the browser's own dialog
window.addEventListener('beforeunload', (e) => {
  const files = [...$('intake').querySelectorAll('input[type=file]')].some((f) => f.files.length);
  if ((draftLost || files) && !$('go').disabled) { e.preventDefault(); e.returnValue = ''; }
});

window.__consoleStarted = true;   // last line on purpose: index.html's watchdog says why when the module never got here
