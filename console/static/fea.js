// Ansys-Mechanical-style FEA setup: Outline tree, Details grid, Insert menu, Save/Solve.
// Model logic lives in fea-model.js; the host (part.js) exposes window.feaHost.
import * as M from './fea-model.js';
import { DISPLAY_SIG, qty } from './numfmt.js';   // the one number rule: 4 significant figures
import * as RS from './runstatus.js';
import { notProven as notProvenLine, esc, stepsHtml, GLOSS as TERMS, joinSentences } from './status.js';
import { toast as kbToast, clearNotices, UNDO_MS, copied } from './kb.js';
import { AI_NAME, AI_NAME_CAP } from './names.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const H = () => window.feaHost;
const J = (o) => JSON.stringify(o);
const toast = (m, kind = 'info') => H()?.toast?.(m, { kind });

let bundle = null, saved = null, draft = null, baseJson = '', sel = 'model', tree = [], active = false;
let armedFor = null;   // the part whose first pick was armed (onBundle)
let editKey = null, firstKey = null;   // faces rows share the one 3D selection: only the row last edited (else the default) may show a pending Apply from it
const defaultScopeKey = () => {
  const it = draft && sel ? M.getItem(draft, sel) : null;
  // a bolt's first 3D click asks for the round wall of a hole (pickAccepts: hole), so Thread owns Apply until filled
  if (it?.type === 'bolt' && !facesOf(it.thread).length) return 'thread';
  return firstKey;
};
const ownsSel = (k) => (editKey ?? defaultScopeKey()) === k;
let failHi = null;             // face named by a mesher failure, filled in the accent colour after "Highlight face N"
let holeOpts = null;            // the size and preload chosen on a Detected holes row, applied by addFastener
let pending = null;            // the confirm box in Details: {type:'delete'|'revert', id} or {type:'solve', mode}
let showErrs = false;          // a refused Save lists every validation error (live) until they are fixed
let srvRetry = false;          // the rejected save was the server's fault (5xx): Details offers Retry
let srvErrors = [];            // messages from a rejected save
let saveRetries = 0;           // automatic retries after a server-side save failure
let saveMsg = '';              // the last Save outcome ('Saved at 14:05' or 'Not saved: ...'), shown in the status line until the draft changes
let sig = '', restored = false, uid = 0, building = null;   // building: `at` of the running STEP/faces build
const closed = new Set(), collapsedGrp = new Set(['Advanced']);   // the raw seat scoping of a connection starts folded
const part = () => bundle?.part || H()?.part;
// dirty compares a canonical form (sorted keys, numbers to 6 figures): a value re-typed from its 7-figure display, or an edit
// reverted in other units, is the same setup. ponytail: a change below 1 part in 1e6 counts as none.
const K = (o) => JSON.stringify(o, (k, v) => (typeof v === 'number' ? +v.toPrecision(6) : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
// picking a material preset is a choice even when it equals the default shown: it counts as an edit until saved or discarded
let matPicked = false;
const dirty = () => !!draft && (K(draft) !== baseJson || matPicked);
// a draft that changes what a solve depends on: a probe-only edit (post-processing) keeps the results, mass and legend current
const solveDirty = () => dirty() && K(M.solveKeys(draft)) !== K(M.solveKeys(JSON.parse(baseJson)));
// a setup saved since the last done solve makes the results out of date; the server keeps that flag (bundle.setup_stale), so a reload keeps it
const savedStale = () => !!bundle?.setup_stale;
// after a done quick solve results.json is stale (full run): show the coarse level numbers instead
const results = () => {
  const c = bundle?.coarse, s = bundle?.solve;
  if (s?.mode !== 'coarse' || s.state !== 'done') return bundle?.results;
  if (!c) return bundle?.results && { ...bundle.results, prevFull: true };
  return { coarseOnly: true, levels: { coarse: c }, sf: c.sf == null ? undefined : { value: c.sf, stress_MPa: c.stress }, fatigue: c.fatigue };
};
const busy = () => bundle?.solve?.state === 'running';
// a job the agent submitted (submit_job, optimize_topology) is this part's solve too: Solution Information and the tree show it queued or running, never "not solved"
const solveRec = () => { const s = bundle?.solve, st = bundle?.status; if (s?.state === 'running' || !st || st.agent || !['queued', 'running'].includes(st.state)) return s; return { state: 'running', by: 'agent', ...(st.state === 'queued' ? { queued: true, ...(st.queue ? { queue: st.queue } : {}) } : {}), ...(st.job_started ? { at: st.job_started } : {}) }; };
// what a running solve is doing, how long it has run and how long to expect
const stepText = RS.stepText;
const dur = (n) => (n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60} s`);
// the server's queue_state ("queued", "stopped-in-queue", "started") says whether a run is waiting or has begun; a solve not yet started is never "Solving"
const queueState = () => M.queueStateOf(bundle?.status, bundle?.solve);
// the one run status (runstatus.js): the same object, clock and wording the header, status line and viewer banner use
const rstat = () => RS.runStatus({ solve: bundle?.solve, status: bundle?.status, progress: bundle?.progress, mesh: bundle?.mesh, meshRun: bundle?.mesh_run });
function progress() { return rstat().long; }
// the Solve buttons name their time from the last finished solve of that mode (solve.json took): Quick look (~N s), Full check (~N min)
const modeLabel = (mode, name) => { const v = bundle?.solve?.took?.[mode]; return !v ? name : mode === 'coarse' ? `${name} (~${Math.max(1, Math.round(v))} s)` : `${name} (~${Math.max(1, Math.round(v / 60))} min)`; };
RS.startClock(() => { if (!busy() && window.__stepExp?.state !== 'running') return; const p = $('#fea-prog'); if (p && busy()) p.textContent = progress(); syncRibbon(); });   // not a live region: it would be read out every second
const agent = () => !!bundle?.agent_running;
const asking = () => (bundle?.questions || []).some((q) => !q.answer && q.blocking !== false);
// why Solve is off, '' when it is allowed (Save stays on while a question waits)
// the server's block reason ("nothing has changed since the mesher failed") describes the saved setup, so it lapses once the draft is edited
// setup gaps outrank server limits: a missing support or load is what the user can fix, so it is named first and the server limit follows
// every tree "Needs attention" item (incomplete or warning, e.g. "No geometry selected (Geometry)") outranks the server limit
const setupGaps = () => (draft ? validate(draft).filter((x) => (x.level === 'warn' && !x.advisory) || x.incomplete).map((x) => gapText(x.msg)) : []);
// with no 3D model yet, a missing load names the brief's load it will become
const gapText = (msg) => {
  const lc = String(bundle?.brief?.load_cases || '').trim();
  return lc && noModel() && /^No load defined/.test(msg) ? `No load yet: your brief's load (${lc}) becomes a Force once the CAD step builds the model` : msg;
};
// Save is refused only by a finished error: an incomplete setup (no supports yet, no geometry) is a gap that blocks Solve, not Save
const isBlock = (x) => x.level === 'error' && !x.incomplete;
const blockingErrs = (d) => validate(d).filter(isBlock);
const sentNote = new Set();   // "part|label" of the requests this page has sent: a re-run request shows as requested
// no 3D model (no face ids) yet: supports and loads have nothing to sit on, so that is the first reason everywhere
// (the same "no geometry" rule as the Outline: no face ids AND no model properties; a solved part without face ids still has a model)
const viewerFaces = () => H()?.faceCount?.() ?? (H()?.faces?.()?.length || 0);   // what the 3D view shows (a model drawn counts even before the bundle lists faces)
const noModel = () => !!bundle && !M.has3D(bundle, viewerFaces());
const stepBuilding = () => M.stepBuilding(bundle, viewerFaces(), window.__stepExp);   // the one "being built" rule (fea-model.js), shared with part.js
// a frame (solve_frame) has no faces: the AI sets it up and solves it, and Solve here runs solid parts only
const frame = () => M.isFrame(bundle);
const FRAME_SOLVE = `This is a frame: ${AI_NAME} solves it with beam elements. Ask ${AI_NAME} to change or re-run it; ${M.ACTIONS.full} here runs solid parts only.`;
// why adding a face-scoped item (kind k) is off, '' when it is on: the Add buttons' title and the empty table's note both read this one rule
const addLock = (k) => frame() ? 'A frame is set up by ' + AI_NAME + ' (beam elements): ask ' + AI_NAME + ' to add supports or loads'
  : agent() ? '' + AI_NAME_CAP + ' is working on this part: adding is off until it finishes.'
  : noModel() && !['step', 'mating_part'].includes(k) ? (asking() ? 'Locked until the 3D model exists: build it, or answer the open CAD review question in ' + AI_NAME + ' chat.' : `${NO_MODEL_TIP}.`) : '';
const NO_MODEL = 'No 3D model yet: the CAD step builds it, then you pick faces for supports and loads.';
// the model's numbers exist but its picture is still being written: the viewer is empty, and that is not "no model" (fea-model.js buildState)
const prepReason = () => (stepBuilding() ? `${RS.buildText(window.__stepExp)}.` : M.stepPreparing(bundle, viewerFaces(), window.__stepExp) ? `${M.BUILD_WORD.preparing}: the 3D view shows when it is written.` : '');
const NO_MODEL_TIP = 'Needs the 3D model: the CAD step builds it';
// the reasons Solve is off, one entry each: Details lists them once and the ribbon counts them ("+N more reasons")
// noServer: the setup gaps only (the failed-solve panel words the server's mesh limit itself)
const solveReasons = (noServer) => {
  if (agent()) return ['' + AI_NAME_CAP + ' is working on this part.'];
  if (busy()) return ['A solve is running.'];
  // no 3D model yet while a question waits (the CAD review step makes it): the model reason stays in the list, so the locked Loads have a named cause (UX-250)
  if (asking() && window.__aiLinked) return ['' + AI_NAME_CAP + ' is waiting for your answer in the chat.', ...(noModel() ? [NO_MODEL] : [])];
  if (frame()) return [FRAME_SOLVE];
  const server = (!noServer && !dirty() && bundle?.solve?.blocked) || '';
  const rs = [prepReason() || (document.body.classList.contains('nodata') ? NODATA : noModel() ? NO_MODEL : ''), ...setupGaps().map((g) => (/[.!?]$/.test(g) ? g : g + '.')), server].filter(Boolean);
  // the reason the latest edit caused leads (e.g. "the only support is suppressed" after Suppress); reasons present on load keep their order
  const seq = gapInit ? ++gapSeq : 0; if (draft) gapInit = true;   // reasons known once the setup has loaded are the "on load" set
  [...gapSeen.keys()].forEach((r) => { if (!rs.includes(r)) gapSeen.delete(r); });   // a reason that goes and comes back counts as new
  rs.forEach((r) => { if (!gapSeen.has(r)) gapSeen.set(r, seq); });
  return [...new Set(rs)].map((r, i) => [r, i]).sort((a, b) => gapSeen.get(b[0]) - gapSeen.get(a[0]) || a[1] - b[1]).map(([r]) => r);
};
const gapSeen = new Map(); let gapSeq = 0, gapInit = false;   // first-seen order of each Solve-off reason on this page
const solveWhy = (noServer) => solveReasons(noServer).join(' ');
// why Build mesh is off, '' when it is on: it needs a 3D model and valid mesh settings, nothing else (no loads or supports: the mesh does not depend on them)
const meshWhy = () => {
  if (agent()) return '' + AI_NAME_CAP + ' is working on this part.';
  if (busy()) return 'A solve is running.';
  if (asking() && window.__aiLinked) return '' + AI_NAME_CAP + ' is waiting for your answer in the chat.';
  if (frame()) return FRAME_SOLVE;
  if (prepReason()) return prepReason();
  if (document.body.classList.contains('nodata')) return NODATA;
  if (noModel()) return NO_MODEL;
  const bad = draft ? validate(draft).filter((x) => x.level === 'error' && !x.incomplete && String(x.nodeId).startsWith('mesh')).map((x) => gapText(x.msg)) : [];
  return bad.length ? bad.map((g) => (/[.!?]$/.test(g) ? g : g + '.')).join(' ') : '';
};
// no 3D model saved at all (part.js sets body.nodata): the way to get one
const NODATA = `No 3D model is saved for this part. Upload a STEP file or make a block by size in the 3D view.`;

/* ---------- units ---------- */
function unitOf(u) {
  if (!u) return { k: 1, u: '' };
  // the model stores tonne/mm³ and mm³; density shows in g/cm³ (as the setup form does), volume as stored with mm·MPa·N
  if (u === 'dens' || u === 'vol') {
    const ips = (H()?.unitSys?.() || 'si') !== 'si';
    if (u === 'dens') return ips ? { k: 1e9 * 0.036127292, u: 'lb/in³' } : { k: 1e9, u: 'g/cm³' };   // stored tonne/mm³: 1 g/cm³ is 1e-9 tonne/mm³; the same unit the setup form shows
    return ips ? { k: 1 / 25.4 ** 3, u: 'in³' } : { k: 1, u: 'mm³' };
  }
  // Young's modulus is a stress: it reads in the chosen system's stress unit, like yield
  if (u === 'mod') return H()?.units?.()?.stress || { k: 1, u: 'MPa' };
  return H()?.units?.()?.[u] || { k: 1, u: '' };
}
// the significant digits a stored number carries (1412.55 -> 6): a value shown in other units keeps that precision, never 7 made-up digits
const sigOf = (v) => { const m = String(Math.abs(Number(v))).split('e')[0].replace('.', '').replace(/^0+/, ''); return Math.max(1, Math.min(7, m.length || 1)); };
const fmt = (v, k, sig = 7) => { if (v == null || v === '' || isNaN(v)) return ''; const n = Number((v * k).toPrecision(sig)) || 0; /* || 0: never "-0" */ return Math.abs(n) >= 1e3 && Math.abs(n) < 1e21 ? n.toLocaleString('en-US', { maximumFractionDigits: 20 }) : String(n); }; // 4+ digit numbers get thousands separators everywhere; num() reads them back   // sig 4: result rows
// a read-only value shown in other units keeps its significant digits, trailing zeros included (6.600e-5 reads 0.00006600 in, not 0.000066)
const fmtRo = (v, k, sig) => (k === 1 || !sig || v == null || v === '' || isNaN(v) ? null : M.sigText(v * k, sig)) ?? fmt(v, k, sig);

/* ---------- state ---------- */
const validate = (d) => M.validate(d, ctx());   // every check of the setup sees the geometry too
const ctx = () => ({
  props: bundle?.props, sample: !!bundle?.sample_geometry, canSwap: !!(bundle?.sample_geometry && bundle.can_upload_step), sfBrief: bundle?.brief?.sf_required, brief: bundle?.brief, loadCases: bundle?.brief?.load_cases, solve: solveRec(), results: results(),
  mesh: bundle?.mesh || null, meshRun: bundle?.mesh_run || null, meshStale: !!bundle?.mesh && M.meshKeyOf(bundle.mesh.mesh) !== M.meshKeyOf(draft?.mesh),
  fields: H()?.fields?.() || [], dirty: dirty(), solveDirty: solveDirty(), savedSetup: saved,
  facesCount: H()?.faces?.()?.length || bundle?.faces?.length || 0, hasModel: M.has3D(bundle, viewerFaces()), faceNormal: (id) => H()?.faceNormal?.(id), holes: H()?.holes?.() || [], frame: frame(), matingUploads: bundle?.mating_uploads,
  stale: !!H()?.stale?.() || savedStale(), setupOld: !H()?.stale?.() && (solveDirty() || savedStale()), rev: bundle?.status?.revision ?? bundle?.status?.rev, signedOff: bundle?.status?.gate === 'done',
  building: stepBuilding() || !!building, preparing: M.stepPreparing(bundle, viewerFaces(), window.__stepExp), untrusted: !!bundle?.consistency, keptPrev: !!bundle?.kept_prev,
  matUnset: !!bundle && !bundle.brief?.material && !saved?.material && !dirty(),
  lenText: (mm) => { const u = unitOf('len'); return `${fmt(mm, u.k, 4)} ${u.u}`.trim(); }, forceText: (N) => { const u = unitOf('force'); return `${fmt(N, u.k, 4)} ${u.u}`.trim(); },
});
const lsKey = () => 'fea-draft:' + part();
// true when the next visit brings the edits back (stored here, or nothing to keep)
function persist() {
  try { dirty() ? localStorage.setItem(lsKey(), J(draft)) : localStorage.removeItem(lsKey()); return true; } catch { return false; }
}
// autosave: a committed change saves on its own after a short pause (there is no Save button); Undo steps back through the saved setups
let autoTimer = 0, saving = false, saveSeq = 0;
const undoSaves = [];   // the saved setup before each save, newest last: Undo restores the last one
const scheduleSave = () => { clearTimeout(autoTimer); autoTimer = setTimeout(autoSave, 800); };
// a deliberate commit (Enter, a face tick) saves now: the row says "changed, saving…" for an instant, not for the pause
const flushSave = () => { clearTimeout(autoTimer); if (dirty()) autoSave(); };
// UX-996: the mark on an edited row says what is really happening to the edit, in one of three ways, and each one ends: it is saved (the mark goes),
// it failed (the error and Retry say so), or a run holds the setup (it says so and the edit saves when the run ends)
function changeTag() {
  if (saveMsg.startsWith('Not saved')) return 'changed, not saved: ' + saveMsg.replace(/^Not saved[^:]*:\s*/, '');
  if (agent() || busy()) return 'changed, not saved yet: it saves when the run ends';
  return 'changed, saving…';
}
let lastAutoErr = '';
function autoSave() {
  if (!dirty()) return;
  // a run or the agent holds the setup, or a save is in flight: try again shortly
  if (agent() || busy() || saving) { autoTimer = setTimeout(autoSave, 1500); return; }
  return save({ auto: true });
}
// Undo restores the previous saved setup (saved on the server again), so it is never a draft that could be lost
async function undoSave() {
  const prev = undoSaves.pop(); if (!prev || agent() || busy()) return;
  draft = M.normalize(prev); matPicked = false; pending = null; showErrs = false;
  changed(); renderDetails();
  const ok = await save({ undo: true });
  if (!ok) undoSaves.push(prev);
}
// Ctrl+Z undoes the last saved change, unless a field or menu has the keys
function take(b) {
  saved = b.setup_ui || b.setup || null;   // setup_ui: the saved setup with its suppressed items (server.py ui_setup)
  draft = M.normalize(saved || M.defaultSetup({ props: b.props, brief: b.brief }));
  baseJson = K(draft); matPicked = false;
}
function onBundle(b) {
  bundle = b;
  const x = b.step_export;
  if (building && x && x.state !== 'running' && (building === true || x.at === building)) {
    building = null;
    x.state === 'done' ? toast('Faces rebuilt', 'success') : toast(x.msg || 'The geometry build failed', 'error');
  }
  if (!draft) {
    take(b);
    if (!restored) {
      restored = true;
      try {
        const s = localStorage.getItem(lsKey());
        if (s && K(JSON.parse(s)) !== baseJson) { draft = M.normalize(JSON.parse(s)); scheduleSave(); }
      } catch {}
    }
  } else if (!dirty() && !saving && (b.save_seq ?? saveSeq) === saveSeq) take(b);   // a bundle fetched before the last save holds the older setup
  // a new part opens already asking for its next face: the one item that needs one is armed; with no support at all the status line says to add it
  if (draft && b.faces?.length && armedFor !== part() && !(b.results && Object.keys(b.results).length)) {
    armedFor = part();
    const need = M.needsFace(draft, ctx());
    if (need.length === 1 && $('#t-l-fea')?.getAttribute('aria-selected') === 'true') { select(need[0]); H()?.setPickNote?.(`Next: click a face for ${nodeMap.get(need[0])?.n.label || 'it'}.`); }
    else if (!need.length && !(draft.bcs || []).some((x) => !x.suppressed)) H()?.setPickHint?.('Next: press Fixed in Setup, then click the face that holds the part.');
  }
  // the Solution tree's "Out of date" reads the page's live-run flag too: a run that finishes flips it, so the tree must re-render
  const s = J([b.setup, b.solve, b.mesh_run, b.mesh?.at, solveRec(), b.results, b.agent_running, asking(), b.faces?.length, dirty(), b.setup_stale, !!H()?.stale?.()]);
  const changed = s !== sig; sig = s;
  if (changed || !$('#featree').firstChild) { renderTree(); if (!$('#feadetails').contains(document.activeElement) || !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) renderDetails(); } // a focused button (Rebuild, Solve) must not freeze the pane
  // a finished solve writes new results: the viewer and the results panel reload with them
  const nowBusy = busy();
  if (wasBusy && !nowBusy) { H()?.refresh?.(); }
  wasBusy = nowBusy;
  // the same lead tops the always-visible Details (results) pane, so a failure or a low SF shows on load without a click
  const L = $('#reslead'); if (L) { const h = leadHtml(); if (L.dataset.h !== h) { L.innerHTML = h; L.dataset.h = h; } }
  // phones: the failed-solve lead is repeated right under the header, as a jump to Details (part.css shows it at <= 600 px only)
  const mf = $('#mobfail'), fl = L?.querySelector('.fea-fail .fea-lead');
  if (mf) { mf.hidden = !fl; if (fl) mf.textContent = `${fl.textContent.trim()} See why`; }
  syncRibbon();
  H()?.setPreviewSetup?.(previewDraft());
  H()?.setSetupStale?.(oldKind());
}
const oldKind = () => (solveDirty() ? 'draft' : savedStale() ? 'saved' : '');
let wasBusy = false;

/* ---------- tree ---------- */
const STATE = { unsaved: 'The setup behind the earlier results is not saved with this part: add it here to run again', building: 'Building the 3D model…', preparing: 'Preparing the 3D picture…', empty: 'Not set up', preset: 'Default value, used as shown until you change it', nogeo: 'Waiting for geometry: no 3D model saved yet', ok: 'Complete', warn: 'Input missing or needs attention', error: 'Error', solved: 'Solved', resfail: 'Solved, result failed: below the required value', sample: 'Sample bar solved, not your part', untrusted: 'Untrusted: the two stresses of the last run disagree, re-run needed', running: 'Solving', queued: 'Queued: waiting for another run to finish', stale: 'Out of date, solve again', failed: 'Solve failed', refused: 'Run refused before any solve: the mesh is over the node limit (see Mesh)', na: 'Not available', notbuilt: 'Not built yet: a solve makes the mesh (Quick look is the fastest)', notsolved: 'Not solved', noteval: 'Not evaluated: added after the last solve, the next solve evaluates it', suppressed: 'Suppressed: left out of the solve and the saved setup' };
// plain-word hover text for tree nodes (insert kinds use M.PLAIN), for users who do not know the Ansys terms
const GLOSS = {
  model: 'Everything the solver needs: geometry, material, mesh and the analysis', geometry: 'The part and any mating parts, as imported from CAD',
  material: 'Stiffness, density and strength the solver uses', ns: 'Named groups of faces. Supports and loads point at them.',
  connections: 'How touching bodies are joined: bonded, contact, bolt or pin', mesh: 'Splits the part into small elements. Finer is more accurate but slower.',
  analysis: 'The load case: supports, loads and solve settings', settings: 'Solver settings and load cases', solution: 'What the solve produces: stresses, deflections and checks',
  solinfo: 'Solver log and run status', criteria: 'Strength margin: yield stress divided by peak stress', fatigue: 'Life under repeated loading',
  convergence: 'Whether a finer mesh still changes the answer', 'probe/vm_max': TERMS['Verdict stress'],
  'probe/umax': TERMS['Max displacement'],
};
function flat(ns, out = new Map(), parent = null) { for (const n of ns) { out.set(n.id, { n, parent }); if (n.children) flat(n.children, out, n.id); } return out; }
let nodeMap = new Map();
// a load's size in words for its tree row: "2000 N −Z"
function loadSize(it) {
  if (!it) return '';
  const say = (x, kind) => { const { u, k } = unitOf(kind); return `${qty(x * (k || 1))} ${u}`; };
  if (it.p_MPa) return say(it.p_MPa, 'stress');
  const v = it.vector || it.force, axes = (v || []).map((x, i) => [x, i]).filter(([x]) => x);
  if (!axes.length || it.type === 'moment') return '';
  const [x, i] = axes[0];
  return say(axes.length > 1 ? Math.hypot(...v) : Math.abs(x), 'force') + (axes.length > 1 ? '' : ` ${x < 0 ? '−' : '+'}${'XYZ'[i]}`);
}
function nodeHtml(n, depth = 1) {
  // a support row names the faces it holds, so "Complete" does not leave you guessing which
  const held = /^(bc|load)\/|^step\/\d+\/load\//.test(n.id) ? (M.details(draft, n.id, ctx())?.groups || []).flatMap((x) => x.rows).filter((r) => r.type === 'scope' || r.type === 'faces').flatMap((r) => facesOf(r.value)) : [];
  const on = !held.length ? '' : held.length === 1 ? `Face ${held[0]}` : `${held.length} faces`;
  const size = /(^|\/)load\/\d+$/.test(n.id) && !/, pick its face$/.test(n.label) ? loadSize(M.getItem(draft, n.id)) : '';
  // results out of date while Solve is blocked: never "solve again"
  const why = n.unproven && n.msg ? n.msg : (n.state === 'stale' && (noModel() || setupGaps().length) ? 'Out of date · fix the setup first (see Static Structural)' : n.solve && n.state === 'empty' ? 'Not solved yet' : (n.state === 'preset' || n.state === 'ok' || n.state === 'running' || n.state === 'queued' || n.state === 'starting') && n.msg ? n.msg : STATE[n.state] || n.state) + (n.msg && (n.state === 'warn' || n.state === 'error') ? ': ' + n.msg : '');
  const st = n.state ? `<b class="tst tst-${n.state === 'notsolved' || n.state === 'noteval' ? 'na' : n.state === 'notbuilt' ? 'empty' : n.state}" role="img" aria-label="${esc(why)}" title="${esc(why)}"></b>` : '';
  const g = GLOSS[n.id] || M.PLAIN[n.icon];
  const exp = n.children?.length ? ` aria-expanded="${closed.has(n.id) ? 'false' : 'true'}"` : '';
  const btn = `<button type="button" class="tn" role="treeitem" tabindex="-1" aria-level="${depth}"${exp} data-fea="${esc(n.id)}"${n.res ? ' data-res' : ''}${g ? ` title="${esc(g)}"` : ''}><svg class="ti ti-${esc(n.icon || 'info')}" aria-hidden="true"><use href="#i-${esc(n.icon || 'info')}"/></svg><span>${esc(n.label)}${n.state === 'suppressed' ? ' (suppressed)' : ''}${on ? ` (${esc(on)})` : ''}${size ? `: ${esc(size)}` : ''}</span>${st}</button>`;
  // every row has the same fixed caret column on its left: a branch's toggle button, or an empty gap for a leaf, so labels line up
  if (!n.children?.length) return `<div class="tn-row"><span class="tn-gap" aria-hidden="true"></span>${btn}</div>`;
  // the toggle is its own button (not inside the row button), so it never overlaps the label; aria-expanded says the state
  const open = !closed.has(n.id);
  return `<div class="tn-group" data-fid="${esc(n.id)}"><div class="tn-row"><button type="button" class="tn-caret" tabindex="-1" aria-hidden="true" data-caret="${esc(n.id)}" aria-expanded="${open}"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3.5 2 7 5l-3.5 3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></button>${btn}</div><div class="tn-kids" role="group"${open ? '' : ' hidden'}>${n.children.map((c) => nodeHtml(c, depth + 1)).join('')}</div></div>`;
}
// open or close one branch in place (no re-render, so focus stays on the toggle); closed is the single source of truth
function setOpen(id, open) {
  const g = $(`#featree .tn-group[data-fid="${CSS.escape(id)}"]`); if (!g) return;
  open ? closed.delete(id) : closed.add(id);
  g.querySelector(':scope > .tn-row > .tn-caret')?.setAttribute('aria-expanded', String(open));
  g.querySelector(':scope > .tn-row > .tn')?.setAttribute('aria-expanded', String(open));
  g.querySelector(':scope > .tn-kids').hidden = !open;
}
function renderTree() {
  if (!draft) return;
  tree = M.buildTree(draft, ctx());
  const prev = nodeMap;
  nodeMap = flat(tree);
  // the selected node left the tree (Discard or Undo removed it): select its nearest remaining parent, so Details never shows a dead id
  if (prev.has(sel) && !nodeMap.has(sel)) { let p = prev.get(sel).parent; while (p && !nodeMap.has(p)) p = prev.get(p)?.parent; sel = p || tree[0]?.id || 'model'; }
  // unchanged HTML is left alone: replacing the buttons between mousedown and mouseup (a blur-triggered edit) swallows the click
  // the status-mark legend (UX-093, UX-097) lives in part.html beside the tree: a role=tree may only hold treeitems and groups
  const h = tree.map((n) => nodeHtml(n)).join(''), el = $('#featree');
  if (el.dataset.h !== h) {
    if (ptrDown) return void afterPointer(renderTree);
    el.innerHTML = h; el.dataset.h = h;
  }
  markCurrent();
}
// roving tabindex: one outline node takes Tab (the selected one, else the first); the arrow keys move the rest
function roving(cur) {
  const bs = $$('#featree button.tn');
  cur ??= bs.find((b) => b.dataset.fea === sel) || bs[0];
  bs.forEach((b) => { b.tabIndex = b === cur ? 0 : -1; });
}
function markCurrent() {
  $$('#featree [aria-current]').forEach((e) => e.removeAttribute('aria-current'));
  roving();
  if (!active) return;
  const b = $(`#featree [data-fea="${CSS.escape(sel)}"]`);
  if (b) b.setAttribute('aria-current', 'true');
}
let targetStep = null;   // the load case last selected in the tree
function select(id, { focus = false } = {}) {
  if (!nodeMap.has(id)) id = 'model';
  // a 3D pick made for another item is not this item's: picking another tree node drops it, so Details and the 3D badge
  // describe only the item's own Geometry (its saved faces stay highlighted by showScope)
  if (id !== sel) { editKey = null; failHi = null; clearNotices(); H()?.setSelection?.([]); }   // the failed-face highlight and item notices last until another tree node is picked
  for (let p = nodeMap.get(id)?.parent; p; p = nodeMap.get(p)?.parent) closed.delete(p);   // open the branch so the node is on screen
  sel = id; active = true;
  { const m = /^step\/(\d+)/.exec(id); if (m) targetStep = +m[1]; }   // UX-967: new loads go to the load case last selected in the tree, even after a click on another node
  const item = draft && /^(bc|load)\/|\/load\//.test(id) ? M.getItem(draft, id) : null;
  H()?.setPickHint?.(draft && M.getItem(draft, id)?.type === 'bolt' ? 'Click the round wall of a hole on the part: the bolt goes through the hole you click.'
    : item && 'region' in item && !item.region ? `Click a face for ${nodeMap.get(id).n.label}${M.getItem(draft, id)?.dofs?.length === 3 ? ' (the face bolted or pinned to the frame)' : ''}, then Apply. A face ticked in the Geometry list in Details is saved at once. Drag to turn the part.` : '');   // the 3D view says what to click for the selected item
  $$('#otree [aria-current]').forEach((e) => e.removeAttribute('aria-current'));
  renderTree();
  const tab = $('#t-l-fea');
  if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
  const n = nodeMap.get(id)?.n;
  if (n?.field) H()?.viewResult?.(n.field);   // a result node, or a probe of a field the viewer has
  renderDetails();
  showScope();
  const b = $(`#featree [data-fea="${CSS.escape(id)}"]`);
  b?.scrollIntoView({ block: 'nearest' });
  if (focus) b?.focus();
}
$('#otree')?.addEventListener('click', (e) => { if (e.target.closest('[data-tab]')) active = false; }, true);
$('#featree')?.setAttribute('role', 'tree');
$('#featree')?.setAttribute('aria-label', 'Setup outline');
$('#featree')?.addEventListener('click', (e) => {
  const c = e.target.closest('[data-caret]'); if (c) { setOpen(c.dataset.caret, c.getAttribute('aria-expanded') !== 'true'); return; }
  const b = e.target.closest('[data-fea]'); if (b) { pending = null; select(b.dataset.fea); }
});
$('#featree')?.addEventListener('focusin', (e) => { const b = e.target.closest?.('button.tn'); if (b) roving(b); });
$('#featree')?.addEventListener('keydown', (e) => {
  const b = e.target.closest('[data-fea]'); if (!b) return;
  const vis = $$('#featree button.tn').filter((x) => x.offsetParent);
  const i = vis.indexOf(b), id = b.dataset.fea, branch = b.closest('.tn-row')?.parentElement?.classList.contains('tn-group'), isOpen = !closed.has(id);
  if (e.key === 'ArrowDown') vis[i + 1]?.focus();
  else if (e.key === 'ArrowUp') vis[i - 1]?.focus();
  else if (e.key === 'Home') vis[0]?.focus();
  else if (e.key === 'End') vis[vis.length - 1]?.focus();
  else if (e.key === 'ArrowLeft') { if (branch && isOpen) setOpen(id, false); else $(`#featree [data-fea="${CSS.escape(nodeMap.get(id)?.parent || '')}"]`)?.focus(); }
  else if (e.key === 'ArrowRight') { if (branch) { if (!isOpen) setOpen(id, true); else vis[i + 1]?.focus(); } }   // a leaf has nothing to open
  else if (e.key === 'Delete') { select(id); askDelete(); }
  else if (e.key === 'F2') { select(id); focusName(); }
  else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    // type-ahead (WAI-ARIA tree): letters typed within 700 ms jump to the next shown item whose name starts with them
    clearTimeout(typeAhead.t); typeAhead.t = setTimeout(() => { typeAhead.s = ''; }, 700);
    typeAhead.s += e.key.toLowerCase();
    const name = (x) => (x.querySelector('span')?.textContent || '').trim().toLowerCase();
    const from = typeAhead.s.length === 1 ? i + 1 : i, order = [...vis.slice(from), ...vis.slice(0, from)];
    const hit = order.find((x) => name(x).startsWith(typeAhead.s));
    if (!hit) return;
    hit.focus(); e.stopPropagation();
  }
  else return;
  e.preventDefault();
});
const typeAhead = { s: '', t: 0 };
function focusName() { ($('#feadetails [data-k="name"]') || $('#feadetails input[type=text]'))?.focus(); }
function askDelete() { pending = { type: 'delete', id: sel }; renderDetails(); $('#feadetails [data-confirm="yes"]')?.focus(); }

/* ---------- context menu ---------- */
let menu = null;
function closeMenu() { menu?.remove(); menu = null; }
function groupsFor(id) {
  const p = id.split('/')[0];
  if (['analysis', 'settings', 'bc', 'load', 'step'].includes(p)) return ['supports', 'loads'];
  if (['connections', 'conn'].includes(p)) return ['connections'];
  if (p === 'mesh') return ['mesh'];
  if (['solution', 'solinfo', 'probe'].includes(p)) return ['solution'];
  if (['ns', 'model'].includes(p)) return ['model'];
  if (p === 'geometry') return ['geometry'];
  return [];
}
$('#featree')?.addEventListener('contextmenu', (e) => {
  const b = e.target.closest('[data-fea]'); if (!b) return;
  e.preventDefault(); pending = null; select(b.dataset.fea);
  const gs = groupsFor(sel), items = [];
  let last = '';
  for (const it of M.INSERTS) {
    if (!gs.some((g) => String(it.group).toLowerCase().startsWith(g))) continue;
    if (it.group !== last) { items.push(`<div class="fm-h" role="presentation">Insert ${esc(it.group)}</div>`); last = it.group; }
    items.push(`<button type="button" role="menuitem" tabindex="-1" data-mi="insert:${esc(it.kind)}">${esc(it.kind === 'step' ? M.ACTIONS.addCase : it.label)}</button>`);
  }
  if (items.length) items.push('<hr role="separator">');
  if (M.canSuppress(sel)) items.push(`<button type="button" role="menuitem" tabindex="-1" data-mi="suppress">${M.details(draft, sel, ctx())?.actions?.find((a) => a.id === 'suppress')?.label || 'Suppress'}</button>`);
  items.push('<button type="button" role="menuitem" tabindex="-1" data-mi="duplicate">Duplicate</button><button type="button" role="menuitem" tabindex="-1" data-mi="delete">Delete</button><button type="button" role="menuitem" tabindex="-1" data-mi="rename">Rename</button>');
  closeMenu();
  menu = document.createElement('div');
  menu.className = 'fea-menu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'Outline actions');
  menu.innerHTML = items.join('');
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(0, Math.min(e.clientX, innerWidth - r.width - 4)) + 'px';
  menu.style.top = Math.max(0, Math.min(e.clientY, innerHeight - r.height - 4)) + 'px';
  menu.querySelector('[role=menuitem]').focus();
});
document.addEventListener('mousedown', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', (e) => {
  if (!menu) return;
  const its = $$('[role=menuitem]', menu), i = its.indexOf(document.activeElement);
  if (e.key === 'Escape') { closeMenu(); $(`#featree [data-fea="${CSS.escape(sel)}"]`)?.focus(); }
  else if (e.key === 'ArrowDown') its[(i + 1) % its.length].focus();
  else if (e.key === 'ArrowUp') its[(i - 1 + its.length) % its.length].focus();
  else if (e.key === 'Tab') closeMenu();
  else return;
  e.preventDefault();
}, true);
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.fea-menu [data-mi]'); if (!b) return;
  const a = b.dataset.mi; closeMenu();
  if (a.startsWith('insert:')) insert(a.slice(7), M.startsUnscoped(a.slice(7)) ? [] : undefined);   // a probe inserted from the tree starts unscoped (the Scope asks), never on faces picked for another item
  else if (a === 'duplicate') act('duplicate');
  else if (a === 'suppress') act('suppress');
  else if (a === 'delete') askDelete();
  else focusName();
});

/* ---------- mutations ---------- */
function changed() { saveMsg = ''; persist(); renderTree(); syncRibbon(); H()?.setPreviewSetup?.(previewDraft()); H()?.setSetupStale?.(oldKind()); if (dirty()) scheduleSave(); }
function commit(next) {
  draft = next;
  const a = document.activeElement;
  const f = a?.closest?.('#feadetails') ? { k: a.dataset.k, ax: a.dataset.ax } : null;
  changed(); renderDetails(f); showScope();
}
// the faces a tree item is scoped to (its Scope / Faces rows)
const scopeFaces = (id) => (id ? (M.details(draft, id, ctx())?.groups || []).flatMap((g) => g.rows).filter((r) => r.type === 'scope' || r.type === 'faces').flatMap((r) => facesOf(r.value)) : []);
// Insert Mating Part: the STEP picker opens first; the part is added to the setup once its STEP is stored
function pickMating() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.step,.stp';
  inp.onchange = () => { const f = inp.files?.[0]; if (f) uploadMating(f); };
  inp.click();
}
async function uploadMating(f) {
  const name = f.name.replace(/\.(step|stp)$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'Mating';
  try {
    await H().api(`/api/parts/${encodeURIComponent(part())}/mating/${encodeURIComponent(name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
  } catch (e) { return toast(e.message, 'error'); }
  addMating(name);
}
// a STEP already stored for this part (uploaded picked, or not yet used) becomes a mating part with the part's material
function addMating(name) {
  const r = M.insert(draft, 'mating_part', { mating: name });
  draft = r.setup; changed(); select(r.nodeId);
  const m = draft.mating_parts?.at(-1);
  if (m?.material?.name) toast(`${m.name} added with ${m.material.name}, the part’s material. To change it, click its row under Materials.`);
}
// after an item is added, its first empty required field takes focus and scrolls into view (UX-385, UX-918)
function focusFirstEmpty(id) {
  const k = M.firstEmptyField(draft, id); if (!k) return;
  const el = $(`#feadetails [data-k="${CSS.escape(k)}"]`); if (!el) return;
  el.focus({ preventScroll: true }); el.scrollIntoView?.({ block: 'nearest' });
}
function insert(kind, ids) {
  if (kind === 'mating_part') return pickMating();
  // a new load starts with no face (UX-069): a Named Selection or a new support takes the current 3D selection
  let faces = ids ?? (kind === 'named_selection' || M.INSERTS.find((i) => i.kind === kind)?.group === 'Supports' ? H()?.selection?.() ?? [] : []);
  // a face that already carries a load is not taken as a support's face: a load and a support on one face is refused at solve time
  if (ids == null && M.INSERTS.find((i) => i.kind === kind)?.group === 'Supports') {
    const loaded = new Set([...(draft?.loads || []), ...(draft?.steps || []).flatMap((x) => x?.loads || [])].flatMap((l) => facesOf(l?.region)));
    faces = faces.filter((f) => !loaded.has(f));
  }
  // faces still picked for the selected item (a Force on face 5) are that item's, not a new probe's
  if (M.startsUnscoped(kind) && ids == null && faces.length && J([...scopeFaces(sel)].sort()) === J([...faces].sort())) faces = [];
  const wasPlain = kind === 'step' && !draft.steps && (draft.loads || []).length;
  const r = M.insert(draft, kind, { faces, nodeId: sel, step: targetStep, loadCases: bundle?.brief?.load_cases });
  draft = r.setup; changed(); select(r.nodeId); focusFirstEmpty(r.nodeId);
  if (r.existing) toast(`Face${faces.length > 1 ? 's' : ''} ${faces.join(', ')} already ${faces.length > 1 ? 'have' : 'has'} a Fixed Support: selected it instead of adding a second one.`, 'info');
  else if (kind === 'step' && !wasPlain && r.nodeId !== 'step/0') toast(`${M.getItem(draft, r.nodeId)?.name || 'Load case'} added and selected: pick its face in the 3D view. Loads you add now go to the selected load case; select another load case in the tree to add to that one.`, 'info');
  else if (wasPlain) toast('Load cases on: the existing loads moved into Load case 1, and Load case 2 was added and selected: loads you add now go to the selected load case.');
  if (kind === 'named_selection' && faces.length) toast(`Named Selection made from the ${faces.length} face${faces.length > 1 ? 's' : ''} selected in the 3D view. Change its Type for a box, plane or cylinder.`);
  // a Force starts with no face and no magnitude: say what to set next (UX-080, UX-133, UX-146, UX-176)
  // a Force with a model: the banner over the model says which face to click and the value box in Details is focused, so no toast says it a third way (UX-940)
  else if (kind === 'force' && !faces.length && ctx().facesCount) { /* one message: the banner */ }
  else if (kind === 'bolt' && ctx().facesCount) toast('Bolt Pretension added: click the round wall of a hole in the 3D view, then set the bolt size and pretension in Details.', 'info');
  else if (!ctx().hasModel && kind !== 'mating_part') toast(document.body.classList.contains('nodata') ? `${r.nodeId.startsWith('bc/') ? 'Support' : 'Item'} added, but it applies to no faces yet: it is waiting for a 3D model. Upload a STEP file (or make a block by size in the 3D view), then pick its faces.` : NO_MODEL, 'info');
  // no "click a face" toast here (UX-012): the #selprompt banner over the model already says it, so only one hint shows
}
function facesOf(v) {
  if (Array.isArray(v) && v.every((x) => Number.isInteger(x))) return v;
  if (v && typeof v === 'object' && Array.isArray(v.faces)) return v.faces;
  if (typeof v === 'string') { const r = draft?.regions?.[v]; if (r?.faces) return r.faces; }
  return [];
}
const COLOR = { bc: '#3b82f6', load: M.LOAD_PALETTE.css, conn: '#a855f7', mesh: '#14b8a6', ns: '#eab308' };
function showScope(keepStep) {
  // setup glyphs in the 3D view follow the tree node: Static Structural shows its supports and the current step's loads, a step node makes that step the current one (with its supports),
  // a Load node only its own arrow, anything else none. keepStep (a #vstep change repaints): the step dropdown's step stays as it is
  const stepM = sel.match(/^step\/(\d+)$/);
  H()?.setBCView?.(/^mesh(\/|$)/.test(sel) ? { mesh: true } : sel === 'analysis' ? { analysis: true } : stepM ? (keepStep ? { analysis: true } : { analysis: true, step: +stepM[1] }) : /^(step\/\d+\/)?load\/\d+$/.test(sel) ? { load: sel } : null);
  H()?.setFastenerView?.(/^conn\/\d+$/.test(sel) ? sel : null);   // the connection's bolt or pin solids highlight with its node
  if (failHi != null) return H()?.showScope?.([failHi], getComputedStyle(document.body).getPropertyValue('--accent-solid').trim() || '#e85d04');
  if (!draft) return;
  const d = M.details(draft, sel, ctx());
  const vals = (d?.groups || []).flatMap((g) => g.rows).filter((r) => r.type === 'scope' || r.type === 'faces').map((r) => r.value);
  if (sel.startsWith('ns/')) vals.push(sel.slice(3));   // a Named Selection node shows its own region
  const ids = vals.flatMap(facesOf), bb = bundle?.props?.bbox, diag = bb ? Math.hypot(...bb[1].map((x, i) => x - bb[0][i])) : 0;
  // geometric regions (plane, box, cylinder, and/or/not): highlight the triangles inside them, as the engine selects nodes
  const preds = vals.filter((v) => v && v !== 'ALL' && !facesOf(v).length && (typeof v === 'string' ? draft.regions?.[v] : typeof v === 'object' && !Array.isArray(v))).map((v) => M.regionPred(v, draft.regions, diag));
  const p = sel.split('/'), k = p.includes('load') ? 'load' : p[0];
  // a probe is a result (its verdict is coloured on the model): no scope paint over the stress colours
  if (k === 'probe') return H()?.showScope?.([], null, null);
  H()?.showScope?.(ids, COLOR[k] || '#3b82f6', preds.length ? (q) => preds.some((f) => f(q)) : null);
}
// the 3D view rebuilt (a #vstep change loads another step's viewer): paint the tree selection's scope again
window.addEventListener('feaviewerbuilt', () => showScope(true));
function act(id) {
  if (id === 'duplicate') { const r = M.duplicate(draft, sel); draft = r.setup; changed(); select(r.nodeId); }
  else if (id === 'suppress') { draft = M.setSuppressed(draft, sel, !M.getItem(draft, sel)?.suppressed).setup; changed(); showErrs = blockingErrs(draft).length > 0; renderDetails(); }
  else if (id === 'flip') { draft = M.flipBoltHead(draft, sel).setup; changed(); renderDetails(); }
  else if (id === 'delete') askDelete();
  else if (id === 'add-def') { draft = M.addDef(draft, sel).setup; changed(); renderDetails(); }
  else if (id === 'add-mating') addMating(sel.split('/')[2]);
  else if (id === 'add-mating-part') pickMating();
  else if (id === 'add-bolt') insert('bolt');
  else if (id === 'add-step') insert('step');
  else if (id === 'rebuild-faces') post(`/api/parts/${encodeURIComponent(part())}/export-step`, {}).then((r) => { building = r?.at ?? true; toast('Building geometry…'); H()?.refresh?.(); }).catch((e) => toast(e.message, 'error'));
  else if (id === 'swap-step') document.getElementById('swapstep').click();   // same confirm and file picker as the header button
  else if (id === 'make-block') document.getElementById('fea-block-btn').click();
  else if (id === 'build-mesh') askSolve('mesh');   // the same refusals, queue, Stop and run status as a solve; only the meshing step runs
  else if (id === 'stop') post(`/api/parts/${encodeURIComponent(part())}/solve/stop`, {}).then(() => { toast('Stop requested'); H()?.refresh?.(); }).catch((e) => toast(e.message, 'error'));
}
function doDelete() {
  const id = pending.id; pending = null;
  const r = M.remove(draft, id);
  if (r.error) { toast(r.error, 'error'); return renderDetails(); }
  draft = r.setup; changed();
  // run the setup check now: a removed support or load names itself in the parent's Details instead of at the next Save
  showErrs = blockingErrs(draft).length > 0;
  const P = /^(bc|load)\//.test(id) ? 'analysis' : /^conn\//.test(id) ? 'connections' : /^mesh\/local\//.test(id) ? 'mesh' : /^geometry\/mp\//.test(id) ? 'geometry' : /^probe\//.test(id) ? 'solution' : '';
  let p = P || id; while (p && !nodeMap.has(p)) p = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
  select(p || 'model');
}

/* ---------- network ---------- */
const post = (url, body) => H().api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: J(body) });
async function save(opt = {}) {
  if (!dirty() && saved) { if (!opt.auto) toast('Nothing to save'); return true; }
  const errs = blockingErrs(draft);
  // an autosave never moves the selection: a face picked on a load stays on that load (its Apply is there)
  if (errs.length) { showErrs = true; saveMsg = `Not saved: ${errs[0].msg}`; if (!opt.auto) select(errs[0].nodeId); renderDetails(); syncRibbon(); if (!opt.auto) toast(`Cannot save: ${errs.length} error${errs.length > 1 ? 's' : ''}. ${errs[0].msg}${errs.length > 1 ? ' (all listed in Details; click one to jump)' : ''}`, 'error'); return false; }
  // a bolt with no Head or Thread face yet is not sent: the server refuses it (422). The edit stays in this browser and saves once the face is set
  const unfinished = opt.auto ? validate(draft).find((x) => x.incomplete && /^conn\//.test(x.nodeId)) : null;
  if (unfinished) { saveMsg = `Not saved: ${unfinished.msg}. It saves on its own once that is done.`; persist(); renderDetails(); syncRibbon(); return false; }
  // every load still at zero (a face ticked, no value typed yet): the server refuses it, so nothing is sent and the line says what is left
  // counted on what would be sent (suppressed loads are not), and a bolt's preload is a load of its own: the engine's rule
  const sent = M.toEngine(draft), nLoads = [...(sent.loads || []), ...(sent.steps || []).flatMap((x) => x?.loads || [])].length;
  if (opt.auto && nLoads && !(sent.connections || []).some((c) => c.type === 'bolt') && validate(draft).filter((x) => /^Load is zero/.test(x.msg)).length >= nLoads) { saveMsg = 'Not saved yet: enter the load value (X, Y or Z). It saves on its own once you do.'; persist(); renderDetails(); syncRibbon(); return false; }
  // one toast per save: a setup without a load saves with the warning in the same line, so two toasts never stack on each other
  const noLoad = !(draft.loads || []).length && !(draft.steps || []).length;
  const prevSaved = saved;
  saving = true;
  // the draft as sent: edits made while the request runs are not saved by it
  const snap = JSON.parse(J(draft));
  try {
    const r = await fetch(`/api/parts/${encodeURIComponent(part())}/setup`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: J({ setup: M.toEngine(snap), check_only: false, ...(K(M.toEngine(snap)) !== K(snap) ? { ui: snap } : {}) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      srvErrors = (j.errors || [j.error || 'Save failed (' + r.status + ')']).map((x) => (typeof x === 'string' ? x : x.msg || x.message || J(x)).replace(/every load is zero \([^)]*\)[^;]*/, 'every load is zero: enter a value in the X, Y or Z box of each load'));
      srvRetry = r.status >= 500; saveMsg = `Not saved: ${srvErrors[0]}`; syncRibbon();
      // a failure on the server's side (not the setup's fault) is tried again on its own, a few times
      if (opt.auto && r.status >= 500 && saveRetries < 3) { saveRetries += 1; clearTimeout(autoTimer); autoTimer = setTimeout(autoSave, 5000 * saveRetries); }
      if (opt.auto) { if (srvErrors[0] !== lastAutoErr) toast(`Not saved: ${srvErrors[0]}`, 'error'); lastAutoErr = srvErrors[0]; renderDetails(); return false; }   // a failed autosave keeps the selection, and says why once   // a failed autosave keeps the selection where the user picked
      select('solinfo'); toast(srvErrors[0], 'error'); return false;
    }
  } catch (e) {   // the console did not answer: the same ending as a server fault (a stated error, Retry, a few tries on its own)
    srvErrors = [`The console did not answer (${e.message}).`]; srvRetry = true; saveMsg = `Not saved: ${srvErrors[0]}`;
    if (opt.auto && saveRetries < 3) { saveRetries += 1; clearTimeout(autoTimer); autoTimer = setTimeout(autoSave, 5000 * saveRetries); }
    renderDetails(); syncRibbon(); if (!opt.auto) toast(srvErrors[0], 'error'); return false;
  }
  finally { saving = false; }
  // Undo steps back through these: the setup each save replaced (an Undo save does not add one)
  if (!opt.undo && prevSaved) { undoSaves.push(prevSaved); if (undoSaves.length > 50) undoSaves.shift(); }
  srvErrors = []; srvRetry = false; saveRetries = 0; lastAutoErr = ''; showErrs = false; saveSeq += 1; saved = snap; baseJson = K(snap); matPicked = false; persist();
  // autosave is quiet on success (the "Saved at" line says it); Save-time and Undo messages still toast
  if (opt.undo) toast('Undone: the previous saved setup is back', 'info');
  else if (!opt.auto) { if (noLoad) toast('Setup saved. No load is set: the solve would have nothing pushing on the part.', 'info'); else toast('Setup saved', 'success'); }
  H()?.refresh?.();
  changed(); saveMsg = dirty() ? '' : `Saved automatically at ${new Date().toTimeString().slice(0, 5)}`; renderDetails(); syncRibbon();
  return true;
}
// the ribbon can ask while the left pane is collapsed: open it, show both buttons, and let Cancel go back to the opener
function ask(p) {
  pending = { ...p, from: document.activeElement };
  if ($('#lpane')?.classList.contains('collapsed')) $('#lcollapse')?.click();
  select(nodeMap.get(sel)?.n?.res ? 'solinfo' : sel);   // a result node puts the results panel over Details
  $('#feadetails [data-confirm="yes"]')?.focus({ preventScroll: true });
  $('#feadetails .fea-confirm')?.scrollIntoView({ block: 'nearest' });
}
// one click starts a solve (no confirm). A click the page refuses says why, in a toast and in the Activity log (solve/refused)
function askSolve(mode) {
  const why = (mode === 'mesh' ? meshWhy() : solveWhy()) || (busy() ? 'A solve is running.' : '');
  if (why) { refuse(why); return; }
  solve(mode);
}
function refuse(why) {
  toast(why);
  post(`/api/parts/${encodeURIComponent(part())}/solve/refused`, { reason: why }).catch(() => {});
}
document.addEventListener('click', (e) => { if (!e.target.closest?.('[data-step-retry]')) return; post(`/api/parts/${encodeURIComponent(part())}/export-step`, {}).then(() => { toast('Building the 3D model'); H()?.refresh?.(); }).catch((x) => toast(x.message, 'error')); });
// a Solve placed next to an out-of-date notice (part.js renderResults): same one-click Solve and block reason as the ribbon Solve
document.addEventListener('click', (e) => { if (e.target.closest?.('[data-go-setup]')) { select('analysis', { focus: true }); return; } if (e.target.closest?.('[data-go-solinfo]')) { select('solinfo', { focus: true }); return; } if (e.target.closest?.('[data-save-retry]')) { saveRetries = 0; save({}); return; } if (e.target.closest?.('[data-solve-now]')) askSolve('full'); if (e.target.closest?.('[data-solve-coarse]')) askSolve('coarse'); });
// the not-proven verdict: one click sets a smaller Element size (the mesh's size ÷ 1.5), saves it and starts the full solve
let refineTry = null;   // { part, from, size, t }: the last Refine mesh click, read by failInfo
document.addEventListener('click', (e) => {
  if (!e.target.closest?.('[data-refine-mesh]') || !draft) return;
  const cur = Number(draft?.mesh?.size_mm) || 5;
  refineTry = { part: part(), from: cur, size: +(cur / 1.5).toPrecision(3), t: Date.now() };   // failInfo names the next size if this solve fails
  draft.mesh = { ...(draft.mesh || {}), size_mm: refineTry.size };
  const why = solveWhy(); if (why) { refuse(why); return; }
  solve('full');
});
// the failure in plain words plus the part id, for pasting into the user's own AI
async function copyForAi(btn) {
  const s = bundle?.solve; if (!s) return;
  const f = failInfo(s);
  // the lead uses the same words as the console (fea-model.js): a refused run is not a failed solve
  const head = M.solveErrWord(s) === M.REFUSED_WORD ? `${M.REFUSED_WORD} for part "${part()}".` : `The FEA solve failed for part "${part()}".`;
  const text = `${head} ${f.why} ${f.next}${f.m ? `\nSolver message: ${f.m}` : ''}`;
  try { await navigator.clipboard.writeText(text); copied(btn); }
  catch { toast('Could not copy. Select the solver message below and copy it by hand.', 'error'); }
}
async function solve(mode) {
  { const a = document.activeElement; if (a?.matches?.('input,select,textarea') && !a.closest('dialog')) a.dispatchEvent(new Event('change', { bubbles: true })); }   // every run first takes the field still being edited, then saves it
  let meshPayload = null;
  if (mode === 'mesh') {
    // Build mesh needs only the model, material and mesh settings: an unfinished bolt, support or load must not block it with a 422
    const val = draft ? validate(draft) : [];
    const nonMeshGap = val.some((x) => (x.incomplete && /^conn\//.test(x.nodeId)) || (x.level === 'error' && !x.incomplete && !String(x.nodeId).startsWith('mesh')));
    const sent = draft ? M.toEngine(draft) : {}, nLoads = [...(sent.loads || []), ...(sent.steps || []).flatMap((x) => x?.loads || [])].length;
    const zeroOnly = nLoads > 0 && !(sent.connections || []).some((c) => c.type === 'bolt') && val.filter((x) => /^Load is zero/.test(x.msg)).length >= nLoads;
    if (nonMeshGap || zeroOnly) {
      meshPayload = { mode, mesh: draft?.mesh, material: draft?.material, mating_parts: draft?.mating_parts, shell: draft?.shell, regions: draft?.regions };
    } else if ((dirty() || !saved) && !(await save())) return;
  } else if ((dirty() || !saved) && !(await save())) return;   // the server refuses a run with no saved setup (409): a part never saved is saved first, the same rule as an edit
  try {
    await post(`/api/parts/${encodeURIComponent(part())}/solve`, meshPayload || { mode }); saveMsg = ''; toast(mode === 'coarse' ? 'Quick solve started' : mode === 'mesh' ? 'Building the mesh' : 'Solve started', 'success');
    await H()?.refresh?.(); select(mode === 'mesh' ? 'mesh' : 'solinfo');   // a mesh build stays on Mesh: its counts and the drawn mesh arrive there
    // focus stays in the Solve group: on Stop (now enabled), never on <body>
    const f = document.activeElement;
    if (!f || f === document.body) [$('#fea-stop-btn'), $('#fea-solve-btn')].find((x) => x?.isConnected && !x.disabled)?.focus();
  }
  catch (e) { toast(e.message, 'error'); }
}

/* ---------- details ---------- */
const optList = (o) => (o || []).map((x) => (typeof x === 'object' ? x : { value: x, label: x }));
// a picked face is not saved until Apply, so the button names what it will apply
// with no click needed (nothing picked, or the saved faces picked) the button is hidden, so nothing looks like it waits for one; saved faces get an Applied note instead
// mating-part patches picked in the 3D view (part.js pickMate) apply as one body-tagged region; they need one body
function applyMate(mate, cur) {
  const val = M.mateScope(mate), bodies = [...new Set(mate.map((x) => x.body))];
  const done = !!val && JSON.stringify(val) === JSON.stringify(cur);
  const what = mate.length === 1 ? 'mating face' : `${mate.length} mating faces`;
  return {
    hidden: done, disabled: !val, textContent: val ? `Apply ${what}` : 'Apply',
    title: val ? `Use the ${what} of ${bodies[0]} selected in the 3D view` : 'Mating faces from different bodies cannot be applied together: pick faces of one body',
    note: done ? `✓ ${what} applied` : '', val,
  };
}
// after a face is applied: when exactly ONE other item (support, load or bolt) still needs a face, select it, arm its pick and say so in the 3D status line
function pickNext(done) {
  if (!/^(bc|load|conn)\/|^step\/\d+\/load\//.test(sel)) return;
  if (M.needsFace(draft, ctx()).includes(sel)) return;   // this item still needs a face (a bolt's second face)
  const next = M.nextFaceItem(draft, sel, ctx());
  if (!next) return;
  const was = done ? H()?.faceLabel?.(done) || `Face ${done}` : 'Face';
  select(next);
  H()?.setPickNote?.(`${was} applied. Next: click a face for ${nodeMap.get(next)?.n.label || 'the next item'}.`);
}
// the scope check on one pick: a message naming the conflict, or null
const curvedOf = (f) => { const x = (H()?.faceList?.() || []).find((g) => g.id === Number(f)); return typeof x?.curved === 'boolean' ? x.curved : null; };
const conflictOf = (key, ids, chosen = key) => M.pickConflict(draft, sel, key, ids, undefined, curvedOf, chosen);   // chosen: the row the user is working in (null: none yet)
const badFaces = (key, ids) => ids.filter((f) => conflictOf(key, [f]));
function applyState(ids, saved, mate = [], cur = null) {
  if (mate.length && !ids.filter((f) => Number(f) >= 0).length) return applyMate(mate, cur);
  ids = ids.filter((f) => f !== null && f !== '' && Number.isInteger(Number(f)) && Number(f) >= 0); // never "Apply Face null"
  const done = saved.length > 0 && (!ids.length || (ids.length === saved.length && ids.every((f) => saved.includes(f))));
  const what = ids.length === 1 ? `Face ${ids[0]}` : `${ids.length} faces`;
  return {
    hidden: done || !ids.length,
    disabled: !ids.length,
    textContent: ids.length ? `Apply ${what}` : 'Apply',
    title: ids.length ? 'Use the faces selected in the 3D view' : 'Click faces on the model in the 3D view first',
    note: done ? `✓ ${saved.length === 1 ? `Face ${saved[0]}` : `${saved.length} faces`} applied` : '',
  };
}
// one short line for a help text: its first sentence, cut at 70 characters; the whole text is the hover tooltip
// Details text wraps and is never cut mid-sentence: a hint is its first whole sentence (the full text is in the tooltip)
const shortLine = (t) => String(t).split(/(?<=[.!?])\s/)[0].replace(/[.:]$/, '');
const hintHtml = (t, extra = '') => `<span class="fdg-hint"${extra} title="${esc(t)}">${esc(shortLine(t))}</span>`;
// 'Face 6 · Part' per picked face; where the face is stays in the tooltip
// a warning under the face list is read where it stands, so it is never cut
const warnHtml = (t) => `<span class="fdg-hint" role="status">${esc(t)}</span>`;
const faceText = (f) => H()?.faceLabel?.(f) || `Face ${f}`;   // the one name of a face (part.js faceList, fea-model faceLabel)
const faceItem = (f) => `<span class="fdg-item" title="${esc(H()?.faceWhere?.(f) || '')}">${esc(faceText(f))}</span>`;
// 'Face 6' alone says nothing: describe the saved and the picked faces under the Geometry row
const faceLines = (ids) => ids.slice(0, 6).map(faceItem).join('') + (ids.length > 6 ? `<span class="fdg-item">and ${ids.length - 6} more</span>` : '') + endHint(ids);
// under the Geometry checklist each picked face is already named there, so only the hint is repeated
const faceNotes = (ids, listed, key) => (listed ? endHint(ids) : faceLines(ids)) + boltHint(ids, key) + heldHint(ids);
// a load on a face a support already holds pushes straight into the support, so the part never carries it: name it and say to pick another face
function heldHint(ids) {
  if (!['force', 'pressure', 'moment', 'remote_force', 'bearing', 'bearing_load'].includes(nodeMap.get(sel)?.n.icon) && !/^(load\/|step\/\d+\/load\/)/.test(sel || '')) return '';
  const held = new Set((draft?.bcs || []).filter((b) => !b.suppressed && !b.cyl && !b.coupling && [...(b.dofs || [])].sort().join() === '1,2,3').flatMap((b) => facesOf(b.region)));
  const both = ids.filter((f) => held.has(f));
  return both.length ? warnHtml(`Face ${both.join(', ')} ${both.length > 1 ? 'are' : 'is'} also held fixed by a support: a load on a held face goes straight into the support and the part carries none of it. Tick or click another face for this load.`) : '';
}
// the engine takes any two different faces for a bolt (the spring runs between their centres); a Thread usually grips the hole wall or the face at its far end, so a flat pick is named to check (UX-238)
function boltHint(ids, key) {
  if (key !== 'thread') return '';   // the Head sits on a flat seat face or a hole wall: either is a valid pick
  const flat = (H()?.faceList?.() || []).filter((f) => ids.includes(f.id) && f.curved === false).map((f) => f.id);
  return flat.length ? warnHtml(`Face ${flat.join(', ')} ${flat.length > 1 ? 'are' : 'is'} flat: a bolt Thread normally grips the hole wall or the face at the hole's far end. Check this is that face, or click the hole's wall.`) : '';
}
// a click on a long part usually lands on a side face: say so on a Fixed Support, and name the end faces
function endHint(ids) {
  if (!ids.length || nodeMap.get(sel)?.n.icon !== 'fixed') return '';
  // a bore is a curved face, a pin or bolt seat: a valid hold, so no advice to swap it for an end face
  const picked = (H()?.faceList?.() || []).filter((f) => ids.includes(f.id));
  if (picked.length && picked.every((f) => f.curved === true))
    return warnHtml('A curved face holds the part like a pin or bolt through a bore: it holds only what is picked.');
  // an end face that carries a load is never offered as the face to hold
  const loaded = new Set([...(draft?.loads || []), ...(draft?.steps || []).flatMap((x) => x?.loads || [])].flatMap((l) => facesOf(l?.region)));
  const ends = (H()?.faceList?.() || []).filter((f) => f.end != null);
  if (!ends.length || ends.some((f) => ids.includes(f.id))) return '';
  const free = ends.filter((f) => !loaded.has(f.id));
  if (!free.length) return '';
  const names = free.map((f) => `Face ${f.id} (${f.end})`).join(' or ');
  return warnHtml(`The support holds only what is picked. If you meant to hold an end of the part instead, that is ${names}.`);
}
const withPicked = (saved) => [...new Set([...saved, ...(H()?.selection?.() || [])])];
// the last Geometry change on this item, put back by one Undo click (UX-053)
let faceUndo = null;
const setFaceUndo = (key, t, before) => { faceUndo = { node: sel, key, t, before }; };
const savedFaces = (btn) => (btn.closest('td')?.querySelector('[data-faces]')?.dataset.faces || '').split(',').filter(Boolean).map(Number);
// pick by name, so a face does not need a hit in the 3D view; the ticks always show the saved Geometry, and a tick saves at once
// a hole's wall reads 'Hole Ø 8 mm' (UX-238); other faces keep their name
const holeName = (f) => f.short || f.name || f.where;   // same words as the 3D status line and the summary (faceList.short)
function facePicker(label, on, holesFirst) {
  let list = H()?.faceList?.() || [];
  if (holesFirst) { const holes = new Set((H()?.holes?.() || []).map((h) => h.id)); list = [...list].sort((a, b) => holes.has(b.id) - holes.has(a.id)); }
  if (!list.length) return '';
  // whole text on screen (it wraps): a cut help line never finishes its instruction
  return '<span class="fdg-hint">Point at or Tab to a row to light that face on the model. A face ticked here is saved at once. A face clicked in the 3D view is confirmed with the Apply bar.</span>' + `<span class="fdg-faces" role="group" data-pickface aria-label="${label}: pick faces from a list">${list.map((f) => `<label><input type="checkbox" value="${f.id}"${on.includes(f.id) ? ' checked' : ''}><span class="fdg-name">${esc(holeName(f))}</span> <span class="fdg-num">Face ${f.id}</span></label>`).join('')}</span>`
    + (window.__sample ? warnHtml('These are faces of the sample bar. For your own part, use “Replace with your STEP file” at the top.') : '');
}
// an empty Geometry row's warning says how to fill it, with both routes: it is the first thing read on a new load or support
const fixHint = (m) => (ctx().facesCount && m.msg.startsWith('No geometry selected') ? '. Click a face in the 3D view, or tick it in the Geometry list.' : '');
// a Fixed Support just added has had no chance to get a face yet: show the next step, not a fault
const detMsg = (m) => (ctx().facesCount && m.msg.startsWith('No geometry selected') && nodeMap.get(sel)?.n.icon === 'fixed'
  ? ['', 'Next: click the face to hold in the 3D view, or tick it in the Geometry list below.']
  : [m.level, (m.level === 'error' && !m.incomplete ? 'Error: ' : 'Needs attention: ') + m.msg + fixHint(m)]);
// the text the user typed for a number stays while the value is unchanged and its unit is the same (2.0 stays 2.0, in every unit system it reads the same);
// anything else shows the one canonical form (UX-921, UX-510)
const typedTxt = new Map();
let briefTimer = 0;
function shownNum(key, v, u, sig) {
  const e = typedTxt.get(sel + '|' + key);
  if (e && e.u === u.u && v != null && Math.abs(num(e.text) / u.k - v) <= 1e-9 * Math.max(1, Math.abs(v))) return e.text;
  return fmt(v, u.k, sig);
}
// a converted number keeps 6 significant figures, so a value pushed or converted (499.99998 lbf) reads as the 500 typed; unconverted keeps 7
const sigFor = (u) => (u.k !== 1 ? DISPLAY_SIG : 7);   // a converted value shows DISPLAY_SIG figures (0.0975437 lb/in³ reads 0.09754); unconverted keeps 7
function editor(r, id) {
  const k = esc(r.key), ro = r.readonly ? ' disabled' : '', lab = esc(r.label);
  const u = unitOf(r.unit), suf = u.u ? `<span class="fdg-u">${esc(u.u)}</span>` : '';
  switch (r.type) {
    case 'num': case 'int': {
      // a converted value shows 4 significant figures (72.95 ksi, not 72.95398); the stored value keeps full precision until edited
      const v = r.type === 'int' ? (typeof r.value === 'number' ? fmt(r.value, 1, 21) : r.value) : shownNum(r.key, r.value, u, sigFor(u));
      return `<input id="${id}" type="text" inputmode="${r.type === 'int' ? 'numeric' : 'decimal'}" data-k="${k}" data-t="${r.type}" value="${esc(v)}" aria-label="${lab}"${r.placeholder ? ` placeholder="${esc(r.placeholder)}"` : ''}${ro}>${suf}`;
    }
    case 'vec3': {
      const v = r.value || [];
      // a result vector is text that wraps: fixed-width inputs cut "-6000" to "-60("
      // solver round-off (-1.4e-9 next to -5000) reads as 0, as the report prints it
      // the unit is in the row's name (renderDetails), so it cannot be missed
      const big = Math.max(...v.map((x) => Math.abs(Number(x)) || 0)), cl = (x) => (Math.abs(x) < big * 1e-6 ? 0 : x);
      // one number format per row: every component takes the same decimals (64,030.0 / -2,024.0 / -124.9, never separators on two of three)
      const shown = v.map((x) => cl(Number(x)) * (u.k || 1)), sg = r.sig, decs = Number.isFinite(sg) && shown.every((n) => Number.isFinite(n) && (n === 0 || Math.abs(n) >= 1e-3)) ? Math.min(6, Math.max(...shown.map((n) => (String(Number(n.toPrecision(sg))).split('.')[1] || '').length))) : null;
      const rowFmt = (i) => (decs != null ? shown[i].toLocaleString('en-US', { minimumFractionDigits: decs, maximumFractionDigits: decs }) : fmtRo(cl(v[i]), u.k, r.sig ?? (u.k !== 1 && typeof v[i] === 'number' ? Math.min(DISPLAY_SIG, sigOf(v[i])) : undefined)));
      if (r.readonly) return '<span class="fdg-vec fdg-vec-ro">' + ['X', 'Y', 'Z'].map((a, i) => `<span class="fdg-ax"><b>${a}</b>${esc(rowFmt(i))}</span>`).join('') + '</span>'
        + (r.key === 'at' && r.value ? ' <button type="button" class="sm" data-peak title="Pin this point on the 3D model, to see which edge or corner it is">Show on model</button>' : '');
      // each component carries its axis letter
      // each box also shows its unit (a force reads "N"), so a typed value never looks unitless
      return '<span class="fdg-vec">' + ['X', 'Y', 'Z'].map((a, i) => `<label class="fdg-ax"><b>${a}</b><input type="text" inputmode="decimal" data-k="${k}" data-t="vec3" data-ax="${i}" value="${esc(shownNum(`${r.key}.${i}`, v[i], u, r.sig ?? sigFor(u)))}" aria-label="${lab} ${a}" title="${a}"${ro}>${u.u ? `<span class="fdg-u">${esc(u.u)}</span>` : ''}</label>`).join('') + '</span>';
    }
    case 'select': {
      const os = optList(r.options);
      if (r.key === 'direction') return M.dirSelectHtml(`id="${id}" data-k="${k}" data-t="select" aria-label="${lab}"${ro}`, r.value, [], [['custom', 'Custom components']]);   // the same control the New part form uses
      return `<select id="${id}" data-k="${k}" data-t="select" aria-label="${lab}"${ro}>` + os.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(r.value ?? '') ? ' selected' : ''}>${esc(o.label)}</option>`).join('') + '</select>';
    }
    case 'bool': return `<input id="${id}" type="checkbox" data-k="${k}" data-t="bool"${r.value ? ' checked' : ''} aria-label="${lab}"${ro}>`;
    case 'dofs': {
      const os = optList(r.options), v = Array.isArray(r.value) ? r.value : [];
      return '<span class="fdg-dofs">' + os.map((o, i) => `<label><input type="checkbox" data-k="${k}" data-t="dofs" data-ax="${i}"${v.includes(o.value) ? ' checked' : ''}${ro}>${esc(o.label)}</label>`).join('') + '</span>';
    }
    case 'faces': case 'scope': {
      const sc = r.type === 'faces' ? facesOf(r.value).map(faceText).join('\n') : M.scopeText(r.value, draft);
      const saved = facesOf(r.value), cur0 = typeof r.value === 'string' ? draft?.regions?.[r.value] : r.value, ap = applyState((firstKey ??= k, ownsSel(k)) ? H()?.selection?.() || [] : [], saved, H()?.mateSelection?.() || [], cur0);
      if (ap.note && r.key === 'thread' && boltHint(saved, r.key)) ap.note = '⚠ saved, but a flat face: check it is the hole\'s far end, or pick the hole wall';
      const undo = faceUndo && faceUndo.node === sel && faceUndo.key === r.key;
      let h = `<span class="fdg-scope" title="${esc(sc)}">${sc ? sc.split('\n').map((x) => `<span class="fdg-item">${esc(x)}</span>`).join('') : 'No selection'}</span><button type="button" class="sm" data-apply="${k}" data-t="${r.type}" data-cur="${esc(JSON.stringify(cur0 ?? null))}"${ap.hidden ? ' hidden' : ''}${ap.disabled ? ' disabled' : ''} title="${ap.title}">${ap.textContent}</button><span class="fdg-applied" role="status"${ap.hidden ? '' : ' hidden'}>${ap.note}</span>`
        + (undo ? `<button type="button" class="sm" data-face-undo="${k}" title="Put back the Geometry before this change">Undo</button>` : '');
      if (r.type === 'scope' && r.options?.length) {
        h += `<select data-k="${k}" data-t="nsel" aria-label="${lab} named selection"><option value="">Named Selection…</option>` + r.options.map((o) => `<option${o === r.value ? ' selected' : ''}>${esc(o)}</option>`).join('') + '</select>';
      }
      // a scope on a mating part's region: the pick list holds the Part's faces only, so it is not offered there
      const rv = typeof r.value === 'string' ? draft?.regions?.[r.value] : r.value, body = rv && typeof rv === 'object' ? rv.body : null;
      if (body && body !== 'PART') return h + `<p class="fea-plain" title="Click a face of that mating part in the 3D view, then Apply, or choose a Named Selection.">${esc(typeof r.value === 'string' ? r.value : 'Region')} on ${body === '*' ? 'every body' : esc(body)}</p><span data-faces="" hidden></span>`;
      const picker = facePicker(lab, saved, r.key === 'thread');
      return h + picker + `<span data-faces="${esc(saved.join(','))}" data-key="${esc(r.key)}"${picker ? ' data-listed="1"' : ''}>${faceNotes(withPicked(saved), !!picker, r.key)}</span>`;
    }
    // a hole found in the mesh: its size, and a button that adds a bolt through it (part.js addFromHole)
    case 'hole': {
      // size and preload are chosen here, before the bolt exists (UX-259): the fitting sizes, the default preload for the picked size
      const sizes = M.BOLT_SIZES.filter(([m]) => r.value.size && m <= +r.value.size.slice(1)).map(([m]) => `M${m}`), fk = unitOf('force');
      if (!r.value.size) return `<span class="fdg-ro">Ø ${esc(r.value.d_txt)}</span> <button type="button" class="sm" data-add-hole="${r.value.id}" disabled title="No bolt fits this hole">Add bolt</button>`;
      return `<span class="fdg-ro">Ø ${esc(r.value.d_txt)}</span> <span class="fdg-hole" data-hole="${r.value.id}"><select data-hole-size aria-label="Bolt size for face ${r.value.id}">${sizes.map((z) => `<option${z === r.value.size ? ' selected' : ''}>${z}</option>`).join('')}</select> <input type="text" inputmode="decimal" data-hole-pre value="${esc(fmt(M.boltPreloadFor(r.value.size), fk.k, 4))}" aria-label="Preload for face ${r.value.id}" title="Preload: the clamping force the bolt is tightened to. The default is 75% of the proof load of a class 8.8 bolt of this size; change it to your torque spec."><span class="fdg-u">${esc(fk.u)}</span></span> <button type="button" class="sm" data-add-hole="${r.value.id}">Add bolt</button>${hintHtml(`The default size is the largest metric bolt that fits the Ø ${r.value.d_txt} hole (${r.value.size}), and the preload is 75% of its class 8.8 proof load. A smaller bolt takes less preload: pick the size and tightening force you will use before adding.`)}`;
    }
    // a shown label (Probes) reads plain words; the stored value (engine ids) stays in the title
    case 'text': return `<input id="${id}" type="text" data-k="${k}" data-t="text" value="${esc(r.shown ?? r.value)}" aria-label="${lab}"${r.placeholder ? ` placeholder="${esc(r.placeholder)}"` : ''}${r.suggest ? ` list="${id}-dl"` : ''}${r.shown != null ? ` title="${esc(r.value)}"` : ''}${ro}>${r.suggest ? `<datalist id="${id}-dl">${r.suggest.map((o) => `<option value="${esc(o)}"></option>`).join('')}</datalist>` : ''}`;   // suggest: the same presets the New part form offers, free text still allowed
    default: {
      const v = typeof r.value === 'number' ? fmtRo(r.value, u.k, r.sig ?? (u.k !== 1 ? Math.min(DISPLAY_SIG, sigOf(r.value)) : undefined)) : r.value;
      return `<span class="fdg-ro">${esc(v)}</span>${suf ? ' ' + suf : ''}`; // "13.04 MPa", not "13.04MPa"
    }
  }
}
// a failed solve in plain words: the reason, the next step, the face to look at, and the solver's own message
function failInfo(s) {
  const m = s.msg || '', bug = /^Engine error|\[engine\] unexpected failure/i.test(m) || /Traceback \(most recent call last\)|\b(Type|Key|Index|Attribute|Name|UnboundLocal|ZeroDivision)Error\b/.test(m), mesh = !bug && /mesh|self-intersect/i.test(m.replace(/^Solver or mesher failed:/i, '')), face = (m.match(/surface (\d+)/) || [])[1];
  // any other error quotes the solver's own first error line, so the box names a cause
  const lines = m.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), first = (lines.find((l) => /error|fail|cannot|could not|not found|missing|invalid/i.test(l)) || lines[0] || '').replace(/[.:\s]+$/, '');
  // an engine crash is our bug: no geometry or setup advice for it
  if (bug) return { m, face: null, bug: true, why: 'The engine stopped with an internal error, a bug on our side: your geometry and setup are not the cause.', next: 'Solving again gives the same error until it is fixed; Copy for ' + AI_NAME + ' to report it.' };
  // over the account's node limit is a mesh-size choice: no CAD-face advice (fea-model.js nodeLimit, the home row's words too)
  const lim = M.nodeLimit(s);
  // a solve started by Refine mesh (its size ÷ 1.5) that failed: the next setting to try is named, never just "change the mesh"
  const rt = refineTry && refineTry.part === part() && Date.parse(s.at || '') >= refineTry.t - 1000 ? refineTry : null;
  const tryMm = rt && (lim ? +((rt.size + rt.from) / 2).toPrecision(3) : +(rt.size / 1.5).toPrecision(3));   // a node-limit refusal: halfway back to the size before; a mesher or other failure: one step smaller
  if (lim) return { m, face: null, limit: true, lead: lim.lead, why: lim.why, next: rt ? `Refining to ${rt.size} mm is over the node limit. Next, try Element size ${tryMm} mm, then solve again.` : lim.next };
  const why = mesh ? `The mesher could not build a mesh${face ? `: face ${face} crosses itself` : ''}.` : first ? `The solver reported: "${first.length > 160 ? first.slice(0, 157) + '…' : first}".` : 'The solver stopped without a message.'; // "face" everywhere (the engine says "surface")
  // a server or infrastructure failure is not a setup fault: no setup repair is offered for it (the message names the server, not a setting)
  const infra = !mesh && /restart|killed|timed? ?out|out of memory|memory|connection|infrastructure|network|crash|shut ?down/i.test(m);
  const next = rt ? `Refining to ${rt.size} mm did not solve. Next, try Element size ${tryMm} mm, then solve again.${mesh ? ` If the mesher fails on face ${face || 'the same face'} again, fix that face in CAD.` : ''}`
    : mesh ? `Ask ${AI_NAME} to fix${face ? ` face ${face}` : ' the faces'} (Copy for ${AI_NAME}).` : infra ? 'Nothing in your setup caused this: solve again.' : 'Fix the setup item the message names, then solve again; if it names nothing in the setup, Copy for ' + AI_NAME + '.';
  const noAi = mesh ? `No AI yet? Fix${face ? ` face ${face}` : ' the faces'} in your CAD. The console can't upload a STEP yet, so ${AI_NAME} loads the new one when it connects.` : '';
  return { m, face, mesh, why, next, noAi };
}
// the agent's fix for a low SF: its cause and the advice after ';' in its status message, else a generic next step
function suggestion() { return joinSentences(suggestionItems()); }
function suggestionItems() {
  // only a status set at the report gate or later is about the result; an analysis-gate message ("Submitting ... run") is progress, never a suggestion
  const st = bundle?.status || {}, tip = ['report', 'optimize', 'done'].includes(st.gate) ? String(st.msg || '').split(';').slice(1).join(';').trim() : '';
  const t = [st.cause, tip && `${AI_NAME_CAP}'s suggestion: ${tip[0].toUpperCase()}${tip.slice(1)}.`].filter(Boolean).join(' ');
  return t ? [t] : M.failAdviceList(results(), bundle?.dfm, bundle?.setup);  // what failed decides the advice; its copy lives in fea-model.js; several remedies are a list
}
// a solve's start or end in ms: the model stores seconds, ms or an ISO string
const atMs = (v) => (typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : v == null ? NaN : Date.parse(v));
const fmtDur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
const fix2 = (x) => (typeof x === 'number' ? String(+x.toFixed(2)) : '?');
// top-of-Details lead blocks: a running solve, a failed solve (reason, next step, the face to look at), or a safety factor below the required one
function leadHtml() {
  const s = bundle?.solve, st = bundle?.status, sf = results()?.sf;
  if (busy() && queueState() !== 'stopped-in-queue') {
    const r = rstat();   // the one long explanation of the run lives here; the other places show r.short
    const val = r.state === 'running' ? (r.pct != null ? ` value="${r.pct}"` : r.est && !r.over ? ` value="${Math.min(95, Math.round((r.elapsedS / r.est) * 100))}"` : '') : '';
    return `<div class="fea-prog" role="status"><span>${esc(r.long)}</span><progress aria-label="${esc(r.word)}" max="100"${val}></progress></div>`;
  }
  // the report's two stresses disagree: the SF is not trusted, so no design change is suggested until a re-run
  const cons = bundle?.consistency;
  if (cons?.ok === false) {
    // the Details line's number: convert once from the stored MPa, round once to 4 significant figures, thousands separated (part.js fmt)
    const st = (mpa) => (typeof mpa === 'number' ? window.feaHost.fmtU(mpa, 'stress') : '?');
    return `<div class="fea-below fea-incons" role="alert"><p class="fea-lead">Inconsistent run: verdict stress ${esc(st(cons.verdict_mpa))} vs results ${esc(st(cons.results_mpa))}. Re-run before changing the design.</p>` +
      (noteTimer && holdLabel === 'Re-run request' ? '<button type="button" class="sm primary" data-rerun="1" data-holding="Re-run request">Sending… · Undo</button>' : rqNote() || sentNote.has(`${part()}|Re-run request`) ? `<button type="button" class="sm primary" data-rerun="1" aria-disabled="true">Re-run requested</button>${rqNote() ? ` <button type="button" class="sm" data-rerun-withdraw="${esc(rqNote().id)}">Withdraw</button>` : ''}` : `<button type="button" class="sm primary" data-rerun="1">Ask ${AI_NAME} to re-run</button>`) + `</div>`;
  }
  if (sf && sf.pass === false && typeof sf.value === 'number' && typeof sf.required === 'number') {
    const sugg = suggestionItems();
    return `<div class="fea-below" role="alert"><p class="fea-lead">Below SF ${esc(+sf.value.toFixed(2))} / ${esc(sf.required)} required</p>${sugg.length > 1 ? `<ul class="fea-why">${sugg.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="fea-why">${esc(sugg[0] || '')}</p>`}` +
      `<button type="button" class="sm primary" data-change-req="1">Send as change request</button></div>`;
  }
  if (s?.state === 'failed') {
    const f = failInfo(s), { m, face, mesh, why, next, noAi } = f, off = solveWhy(), gaps = solveWhy(true);
    // a mesh failure is repeated by the server's block text, so the reason is worded once here (the same geometry fix is the Next step)
    const offText = mesh && !gaps && off ? `Solving again fails the same way until ${face ? `face ${face}` : 'the faces'} changes.` : off;
    return `<div class="fea-fail" role="alert"><p class="fea-lead">${esc(f.lead || (rstat().last?.state === 'failed' ? rstat().last.lead : 'Solve failed.'))} ${esc(why)}</p>${mesh ? '<p class="fea-why">A geometry problem; mesh settings can\'t fix it.</p>' : ''}<p class="fea-why">Next: ${esc(next)}</p>${noAi ? `<p class="fea-why">${esc(noAi)}</p>` : ''}` +
      // results still on screen belong to an earlier run: say which
      (results() ? `<p class="fea-why">Showing the last good run${bundle?.results_at ? `, ${esc(new Date(bundle.results_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}` : ''}: this solve changed no results.</p>` : '') +
      `<div class="fea-acts">${face ? `<button type="button" class="sm primary" data-fail-face="${esc(face)}">Highlight face ${esc(face)}</button>` : ''}` +
      (sel !== 'solinfo' ? '<button type="button" class="sm" data-go-solinfo="1">Show Solution Information</button>' : '') +
      `<button type="button" class="sm" data-fail-again="1"${offText ? ` disabled title="${esc(offText)}" aria-describedby="fea-fail-why"` : ''}>${esc(M.ACTIONS.full)} again</button>` +
      `<button type="button" class="sm" data-copy-ai="1">Copy for ${AI_NAME}</button></div>` +
      (offText ? `<p class="fea-why fea-blocked" id="fea-fail-why">${esc(offText)}</p>` : '') +
      `<details class="fea-raw"><summary>Show solver message</summary><small>${esc(m)}</small></details></div>`;
  }
  if (st?.state === 'failed' && st.msg) return `<div class="fea-fail" role="alert"><p class="fea-lead">${esc(st.msg)}</p>${st.cause ? `<p class="fea-why">${esc(st.cause)}</p>` : ''}</div>`;
  return '';
}
// Solution and every node under it keep the solve's lead (failure reason, low SF) at the top of Details
const inSolution = (id) => { for (let p = id; p; p = nodeMap.get(p)?.parent) if (p === 'solution') return true; return false; };
// what the brief asks for, next to the empty list that should hold it
const briefSays = (k) => (bundle?.brief?.[k] ? ` Your brief says: ${esc(String(bundle.brief[k]).replace(/\.$/, ''))}.` : '');
// the box being typed in (fields.js marks it): any redraw of the Details, whoever asks for it (a save finishing, a status change), puts its text and caret back
let redrawing = false;
// A field the user is in but has not typed in yet (Tab just landed there) also keeps focus: any kind, number, vec3, text or select.
function typedFocus() {
  const a = document.activeElement;
  if (!a || !a.dataset?.k || !a.closest?.('#feadetails')) return null;
  const f = { k: a.dataset.k, ax: a.dataset.ax };
  if (a.dataset.typing === '1' && ['num', 'int', 'vec3', 'text'].includes(a.dataset.t)) Object.assign(f, { value: a.value, s0: a.selectionStart, s1: a.selectionEnd });
  return f;
}
let shownSel = null;   // the item Details last drew: a different item opens at its first row, the same item keeps where the user scrolled
function renderDetails(focus) {
  redrawing = false;
  focus = focus || typedFocus();
  firstKey = null;
  const el = $('#feadetails'); if (!el || !draft) return;
  const d = M.details(draft, sel, ctx());
  if (!d) { el.innerHTML = ''; return; }
  // an empty Supports or Loads table says why it is empty and what unlocks adding (UX-250)
  const emptyNote = ['supports', 'loads'].includes(sel) && addLock(sel === 'loads' ? 'force' : 'fixed')
    ? `<p class="fea-note" role="status">${agent() ? '' + AI_NAME_CAP + ' is working on this part: adding is off until it finishes.' : frame() ? esc(addLock('fixed')) : noModel() ? (asking() ? `Adding is locked until the 3D model exists. ${window.__canStep !== false ? 'Build it yourself (no AI needed): <button type="button" class="sm primary" data-step-upload>Upload STEP file</button> <button type="button" class="sm" data-step-block>Make a block by size</button> Or answer the open CAD review question in ' + AI_NAME + ' chat.' : 'Answer the open CAD review question in ' + AI_NAME + ' chat (Review CAD jumps to it).'}` : NO_MODEL) : ''}</p>` : '';
  // while the error block is up it lists every error once, so the per-node list keeps only what it does not list (warnings)
  // Static Structural (the analysis node) lists every open issue under it, each with a Select button
  const underAn = (id) => { for (let p = id; p; p = nodeMap.get(p)?.parent) if (p === 'analysis') return true; return false; };
  const own = (x) => (sel === 'analysis' ? x.nodeId === sel || underAn(x.nodeId) : x.nodeId === sel);
  // an error tied to one input of this node shows under that input (aria-invalid), not only in the list
  const fieldErr = new Map(validate(draft).filter((x) => x.nodeId === sel && x.field && x.level === 'error').map((x) => [x.field, x.msg]));
  const v = validate(draft).filter((x) => own(x) && !(showErrs && isBlock(x)) && !(x.nodeId === sel && fieldErr.has(x.field)));
  // a row whose value differs from the saved setup is marked "changed, unsaved" (left accent bar, announced through its input)
  const savedVal = new Map(saved ? (M.details(saved, sel, ctx())?.groups || []).flatMap((g) => g.rows).map((r) => [r.key, JSON.stringify(r.value)]) : []);
  // a load's numbers come before its face list, so X/Y/Z are not below a long list
  const item = /(^|\/)load\/\d+$/.test(sel) ? M.getItem(draft, sel) : null;
  const shownGroups = item ? [...d.groups].sort((a, b) => (a.title === 'Scope') - (b.title === 'Scope')) : d.groups;
  const newLoad = item && !item.region && item.vector?.every((x) => !x) ? '<p class="fea-note">Type the force and pick the face, in either order: it saves once both are in.</p>' : '';
  const groups = shownGroups.map((g) => {
    const off = collapsedGrp.has(g.title);
    return `<tbody><tr class="fdg-grp"><th colspan="2"><button type="button" data-grp="${esc(g.title)}" aria-expanded="${!off}"><span aria-hidden="true">${off ? '+' : '−'}</span> ${esc(g.title)}</button></th></tr>` +
      g.rows.map((r) => {
        const id = 'fdg-' + (++uid), fe = fieldErr.get(r.key), vu = r.type === 'vec3' ? unitOf(r.unit).u : '';
        if (vu) r = { ...r, label: `${r.label} (${vu})` };   // a vector's unit sits in its name, so it cannot be missed
        const edited = dirty() && savedVal.has(r.key) && savedVal.get(r.key) !== JSON.stringify(r.value);   // a row is marked only while the setup really holds an unsaved edit (the one rule dirty(): else the mark could stay for ever)
        const desc = [fe ? `${id}-err` : '', edited ? `${id}-chg` : ''].filter(Boolean).join(' ');
        const ed = fe || edited ? editor(r, id).replace(/<(input|select|textarea)\b/g, `<$1${fe ? ' aria-invalid="true"' : ''} aria-describedby="${desc}"`) : editor(r, id);
        const tr = `<tr class="fdg-row${r.warn ? ' fdg-warn' : ''}${edited ? ' fdg-edited' : ''}"${r.warn ? ` title="${esc(r.warn)}"` : ''}${off && !fe ? ' hidden' : ''}>`;
        // a face list takes both columns: its label gets a row of its own above it
        const wide = ed.includes('data-pickface'), span = wide ? ' colspan="2"' : '';
        return `${tr}<th scope="row"${span}><label for="${id}">${esc(r.label)}</label></th>${wide ? `</tr>${tr}` : ''}<td${span}>${ed}${fe ? `<small class="fdg-err" id="${id}-err">${esc(fe)}</small>` : ''}${edited ? `<small class="fdg-chg" id="${id}-chg">${esc(changeTag())}</small>` : ''}${r.hint ? `<small class="fdg-hint" title="${esc(r.hint)}">${esc(shortLine(r.hint))}</small>` : ''}</td></tr>`;
      }).join('') + '</tbody>';
  }).join('');
  const all = showErrs ? blockingErrs(draft) : [];
  if (showErrs && !all.length) showErrs = false;
  const errsHtml = all.length ? `<ul class="fea-msgs err fea-errs" role="alert"><li class="fea-errh">${all.length} error${all.length > 1 ? 's stop' : ' stops'} saving</li>${all.map((m) => `<li><span>${esc(m.msg)}</span> ${m.unsuppress ? `<button type="button" class="sm fea-jump" data-unsup="${esc(m.unsuppress)}">Unsuppress ${esc(nodeMap.get(m.unsuppress)?.n.label || 'support')}</button>` : m.msg.startsWith(M.noSupportWhy({})) ? '<button type="button" class="sm fea-jump" data-tool="fixed">Select Fixed Support tools</button>' : m.nodeId === sel && m.field ? `<button type="button" class="sm fea-jump" data-gofield="${esc(m.field)}">Go to field</button>` : `<button type="button" class="sm fea-jump" data-jump="${esc(m.nodeId)}">Select ${esc(nodeMap.get(m.nodeId)?.n.label || m.nodeId)}</button>`}</li>`).join('')}</ul>` : '';
  // Solve lives on the ribbon only (one trigger); Details keeps its own actions for this node (delete, stop ...)
  // the Results lead (#reslead) is the one live region for this message; the Details copy is plain text so it is announced once
  const lead = inSolution(sel) ? leadHtml().replace(/ role="(alert|status)"/, '') : '';
  const no = solveWhy(), isSolve = (a) => a.id === 'solve' || a.id === 'solve-coarse', solNode = sel === 'solution' || sel === 'solinfo';
  if (pending?.type === 'solve' && no) pending = null;
  const [ask, yes, tone] = !pending ? [] : pending.type === 'delete' ? [`Delete ${d.title}?`, 'Delete', 'danger']
    : [pending.mode === 'coarse' ? 'Start a quick solve on a coarse mesh?' : 'Start the full check? It refines the mesh by itself if the result has not converged (up to 2 more passes).', 'Solve', 'primary'];
  const conf = pending ? `<div class="fea-confirm${tone === 'primary' ? ' ask' : ''}" role="alertdialog" aria-label="Confirm"><span>${esc(ask)}</span><button type="button" class="sm ${tone}" data-confirm="yes">${yes}</button><button type="button" class="sm" data-confirm="no">Cancel</button>${pending.type === 'solve' && ctx().canSwap ? '<button type="button" class="sm" data-act="swap-step">Replace with your STEP file</button><button type="button" class="sm" data-act="make-block">Make a block by size</button>' : ''}</div>` : '';
  const held = el.contains(document.activeElement) ? document.activeElement.dataset.confirm : '';   // a poll redraw keeps focus in the box
  // each open reason is listed once: the setup gaps already in the lists above are skipped, the rest (no 3D model, the server) follow as notes
  const listed = new Set([...all, ...v].map((x) => gapText(x.msg).replace(/[.!?]$/, '')));
  // the ribbon line (#fea-solvestat, the live region) already shows the first reason: Details repeats it only on Static Structural,
  // where "+N more" leads and every reason is listed
  const openWhy = no && !(busy() && lead) && !lead.includes('fea-blocked') ? solveReasons().filter((r) => !listed.has(r.replace(/[.!?]$/, '')) && sel === 'analysis' && r !== FRAME_SOLVE) : [];   // a frame's Solve note is information, not a warning // another node's Details shows only its own problems
  const sup = draft ? M.suppressedNote(draft) : '';   // a suppressed support or load: say what is left holding the part (Static Structural only)
  // every support suppressed: say so on every selection (the Viewer tab suppresses from the item itself), with its Unsuppress
  const supI = (draft?.bcs || []).findIndex((b) => b.suppressed), supOff = supI >= 0 ? `bc/${supI}` : '';
  const supAll = supOff && M.noSupportWhy(draft) ? M.noSupportWhy(draft) : '';
  // the check also names a material still on its default
  // Materials itself says the shown preset is only the default until one is chosen, as the tree's "not set" does
  const matRow = (sel === 'analysis' || sel === 'material') && ctx().matUnset ? `<li class="warn">Needs attention: Material not set (using ${esc(draft?.material?.name || 'Structural Steel')}${sel === 'material' ? ' as the default until you choose one and Save' : ''}).${sel === 'analysis' ? ' <button type="button" class="sm fea-jump" data-jump="material">Select Materials</button>' : ''}</li>` : '';
  const supLine = supAll && !v.some((m) => m.msg.startsWith(supAll)) && !all.some((m) => m.msg.startsWith(supAll)) ? `<p class="fea-msgs warn" role="status">Needs attention: ${esc(supAll)}. Unsuppress it or add another Fixed Support. <button type="button" class="sm fea-jump" data-unsup="${esc(supOff)}">Unsuppress ${esc(nodeMap.get(supOff)?.n.label || 'support')}</button></p>` : '';
  // one Unsuppress per suppressed item: when the error list or the support line already names it, the bare action is the same control and is dropped
  const named = errsHtml.includes(`data-unsup="${sel}"`) || supLine.includes(`data-unsup="${sel}"`);
  const acts = M.detailActions(d.actions).filter((a) => !isSolve(a) && !(named && a.id === 'suppress' && a.label === 'Unsuppress')).map((a) => `<button type="button" class="sm${a.id === 'delete' ? ' danger' : ''}" data-act="${esc(a.id)}"${a.id === 'build-mesh' && meshWhy() ? ` aria-disabled="true" title="${esc(meshWhy())}"` : a.hint ? ` title="${esc(a.hint)}"` : ''}${a.id === 'stop' && !busy() ? ' disabled' : ''}>${esc(a.label)}</button>${a.hint ? `<small class="fdg-hint">${esc(shortLine(a.hint))}</small>` : ''}`).join('');
  // a redraw keeps the face list itself (same elements, so a tick leaves nothing stale), where the user scrolled it, with focus on its tick box
  const lists = $$('[data-pickface]', el);
  const scrolled = $$('[data-pickface]', el).map((x) => x.scrollTop), tick = el.contains(document.activeElement) && document.activeElement.closest('[data-pickface]') ? document.activeElement.value : '';
  // the next step of a hand setup, offered where the user already is: a support, the next face, then the run
  const canEdit = !noModel() && !agent() && !frame();
  const faceless = canEdit ? validate(draft).filter((x) => x.msg.startsWith('No geometry selected')) : [];
  const nextFace = /^(bc|load)\/|^step\/\d+\/load\//.test(sel) && !faceless.some((x) => x.nodeId === sel) ? faceless.find((x) => /(^|\/)(bc|load)\//.test(x.nodeId)) : null;
  const offer = (x, what) => `<p class="fea-note">Next: pick the face for ${what}. <button type="button" class="sm fea-jump" data-jump="${esc(x.nodeId)}">Select ${esc(nodeMap.get(x.nodeId)?.n.label || x.nodeId)}</button></p>`;
  // results with no saved setup: say why Supports or Loads is empty, not only that it is
  const lost = ['supports', 'loads'].includes(sel) && M.unsavedRun(draft, sel, ctx()) ? ' The setup behind the earlier results is not saved with this part.' : '';
  // any other page still offers the item that waits for a face (a load from the New part form has none), when it has no next step of its own
  const waiting = faceless.find((x) => /(^|\/)load\//.test(x.nodeId)) || faceless.find((x) => /(^|\/)bc\//.test(x.nodeId));
  let nextStep = nextFace ? offer(nextFace, 'another item')
    : canEdit && /^bc\//.test(sel) && !(draft.loads || []).length && !draft.steps?.length ? '<p class="fea-note">Next: the load. <button type="button" class="sm primary" data-add-kind="force">Add Force</button> (also under Loads in the Setup ribbon)</p>'
    : canEdit && ['analysis', 'supports'].includes(sel) && M.noSupportWhy(draft).startsWith('No supports') ? `<p class="fea-note">A part needs a support.${lost}${briefSays('supports')} Click the face to hold on the model, then add it. <button type="button" class="sm primary" data-add-kind="fixed">Add Fixed Support</button></p>`
    : canEdit && sel === 'loads' && !(draft.loads || []).length && !draft.steps?.length ? `<p class="fea-note">No load yet.${lost}${briefSays('load_cases')} Add it, then click the face the push lands on in the model. <button type="button" class="sm primary" data-add-kind="force">Add Force</button> <button type="button" class="sm" data-add-kind="pressure">Add Pressure</button></p>`
    : sel === 'mesh' && canEdit && !busy() && !results() && !bundle?.mesh ? '<p class="fea-note">No mesh yet. Build mesh meshes the part on its own: element and node counts show here and the mesh is drawn on the model while Mesh is selected. A solve builds the same mesh if you skip this. <button type="button" class="sm primary" data-act="build-mesh">' + esc(M.buildMeshAction(ctx()).label) + '</button></p>'
    : sel === 'mesh' && canEdit && results()?.converged === false ? `<p class="fea-note">The last solve did not converge on this mesh, so its safety factor is not proven. ${esc(M.notProvenNext(results()))}</p>`
    : sel === 'geometry' && noModel() && window.__stepExp?.state === 'failed' ? `<p class="fea-note" role="alert">${esc(window.__stepExp.msg || 'The 3D model did not build.')} <button type="button" class="sm primary" data-step-retry>Retry build</button></p>`   // a failed build is kept after a reload, with its reason
    : sel === 'geometry' && stepBuilding() ? '<p class="fea-note" role="status">Building the 3D model from your STEP file…</p>'
    : sel === 'geometry' && M.stepPreparing(bundle, viewerFaces(), window.__stepExp) ? `<p class="fea-note" role="status">${M.BUILD_WORD.preparing}… the part's numbers are ready; the 3D view shows when the picture is written.</p>`
    : sel === 'geometry' && noModel() && !agent() && window.__canStep !== false ? '<p class="fea-note">No 3D model yet. <button type="button" class="sm primary" data-step-upload>Upload STEP file</button> <button type="button" class="sm" data-step-block>Make a block by size</button></p>'
    : sel === 'geometry' && noModel() && !agent() && window.__canStep === false ? '<p class="fea-note">No 3D model yet, and this part takes no upload: its CAD is written by ' + AI_NAME + ' (cad/part.py), so an uploaded STEP file would be rebuilt over. Ask ' + AI_NAME + ' to build or fix the CAD; loads and supports unlock when the model exists.</p>'
    : !solNode && !busy() && !agent() && !no && !pending && (results() || ['done', 'failed', 'stopped'].includes(bundle?.solve?.state)) && (solveDirty() || savedStale()) ? '<p class="fea-note">The setup changed since the last run. <button type="button" class="sm primary" data-solve-now>Full check</button></p>' : '';
  if (!nextStep && waiting && waiting.nodeId !== sel && !/^(bc|load)\/|\/load\//.test(sel)) nextStep = offer(waiting, 'the item still missing one');
  const push = canEdit && item ? pushInto(item) : null;
  const pushHtml = push ? `<p class="fea-note"><button type="button" class="sm" data-push${push.size ? '' : ' disabled'}>Push into Face ${push.faces.join(', ')}</button> ${push.size ? esc(pushWords(push)) : 'Type the size of the force in any box first.'}</p>` : '';
  // ONE "Needs attention" box: every warning of this item is a line inside it (a new Force is both faceless and zero: one box, not two), so the fields start higher
  // a new load's own note ("Type the force and pick the face") already says the load is zero, so the zero warning is not repeated
  const NA = 'Needs attention: ';
  const jump = (id, lab) => ` <button type="button" class="sm fea-jump" data-jump="${esc(id)}">Select ${esc(lab || nodeMap.get(id)?.n.label || id)}</button>`;
  const lines = [
    ...v.filter((m) => !(newLoad && m.msg.startsWith('Load is zero'))).map((m) => { const [cls, text] = detMsg({ ...m, msg: gapText(m.msg) }); return { cls, text, tail: (sel === 'analysis' && m.nodeId !== sel ? jump(m.nodeId) : '') + (m.other ? jump(m.other) : '') }; }),
    ...(agent() ? [] : openWhy.map((r) => ({ cls: 'warn', text: NA + r, tail: '' }))),
    ...(matRow ? [{ cls: 'warn', text: '', tail: '', raw: matRow.replace(/^<li class="warn">|<\/li>$/g, '') }] : []),
  ];
  const isNA = (l) => l.cls === 'warn' && (l.raw != null || l.text.startsWith(NA));
  const na = lines.filter(isNA), rest = lines.filter((l) => !isNA(l));
  const line = (l) => `<li class="${esc(l.cls)}">${esc(l.text)}${l.tail}</li>`;
  const naBody = na.map((l) => (l.raw != null ? l.raw.replace(/^Needs attention: /, '') : esc(l.text.slice(NA.length)) + l.tail));
  const msgBox = rest.length || na.length ? `<ul class="fea-msgs" role="status">${rest.map(line).join('')}${na.length ? `<li class="warn fea-one">${NA.trim()} ${naBody.length > 1 ? naBody.map((x) => `<span class="fea-ml">${x}</span>`).join('') : naBody[0]}</li>` : ''}</ul>` : '';
  if (sel !== shownSel) { shownSel = sel; const pane = el.closest('.pbody'); if (pane) pane.scrollTop = 0; }
  redrawing = true;   // replacing the box someone is typing in makes the browser fire a change for it: that value is already in the draft, so the redraw must not answer it with another save and redraw
  el.innerHTML = `<div class="fea-det">
    <div class="fea-title">Details of ${/["“”]/.test(d.title) ? esc(d.title) : `&ldquo;${esc(d.title)}&rdquo;`}</div>
    ${lead}
    ${errsHtml}
    ${d.plain ? `<p class="fea-plain" title="${esc(d.plain)}">${esc(shortLine(d.plain))}</p>` : ''}
    ${d.actionsFirst && acts ? `<div class="fea-acts">${acts}</div>` : ''}
    ${sel === 'analysis' && sup ? `<p class="fea-plain">${esc(sup)}</p>` : ''}
    ${supLine}
    ${sel === 'analysis' && frame() && !agent() ? `<p class="fea-plain">${esc(FRAME_SOLVE)}</p>` : ''}
    ${msgBox}
    ${agent() ? `<p class="fea-note" role="status">${AI_NAME_CAP} is working on this part. Save, ${M.ACTIONS.full} and ${M.ACTIONS.quick} are off until it finishes.</p>` : ''}
    ${busy() && solNode && !lead ? `<p class="fea-note" id="fea-prog">${esc(progress())}</p>` : ''}
    ${emptyNote}${newLoad}
    <table class="fdg">${groups}</table>
    ${pushHtml}
    ${srvErrors.length ? `<ul class="fea-msgs err" role="alert">${srvErrors.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>${srvRetry ? '<p class="fea-note"><button type="button" class="sm" data-save-retry>Retry</button></p>' : ''}` : ''}
    ${nextStep}${conf}<div class="fea-acts">${d.actionsFirst ? '' : acts}</div></div>`;
  redrawing = false;
  if (held) $(`#feadetails [data-confirm="${held}"]`)?.focus({ preventScroll: true });
  $$('[data-pickface]', el).forEach((x, i) => {
    const old = lists[i];
    if (old && old.textContent === x.textContent) {   // same faces: keep the old list, take the new ticks
      const now = $$('input', x);
      $$('input', old).forEach((c, j) => { c.checked = now[j].checked; });
      old.setAttribute('aria-label', x.getAttribute('aria-label'));
      x.replaceWith(old);
      x = old;
    }
    x.scrollTop = scrolled[i] || 0;
  });
  if (tick) $(`#feadetails [data-pickface] input[value="${tick}"]`)?.focus({ preventScroll: true });
  for (const v of $$('.fdg-ro', el)) if (/^(PASS|FAIL)$/.test(v.textContent.trim())) v.innerHTML = `<span class="badge ${v.textContent.trim() === 'PASS' ? 'b-pass' : 'b-failed'}">${v.textContent.trim() === 'PASS' ? 'Pass' : 'Fail'}</span>`;   // one pass style in every table
  syncApplyBar();
  if (focus?.k) {
    const f = $(`#feadetails [data-k="${CSS.escape(focus.k)}"]${focus.ax != null && focus.ax !== '' ? `[data-ax="${focus.ax}"]` : ''}`);
    if (f) {
      // mark typing and restore value BEFORE focus() so fields.js focusin does not call select() or trap the next mouseup
      if (focus.value != null) { f.value = focus.value; f.dataset.typing = '1'; }
      else if (focus.typing) { f.dataset.typing = '1'; }
      f.focus({ preventScroll: true });
      if (focus.value != null && focus.s0 != null) { try { f.setSelectionRange(focus.s0, focus.s1); } catch { /* not a text input */ } }   // the text being typed is not reformatted under the caret
    }
  }
}
// the Apply bar over the model: the same confirm as the Details button, where the face was clicked
const pendingApply = () => $$('#feadetails [data-apply]').find((b) => !b.hidden && !b.disabled);
function syncApplyBar() {
  const bar = $('#applybar'); if (!bar) return;
  const b = pendingApply();
  bar.hidden = !b;
  if (b) bar.textContent = `${b.textContent} to ${nodeMap.get(sel)?.n.label || 'this item'}`;
}
$('#applybar')?.addEventListener('click', () => pendingApply()?.click());
// a force on flat faces that all point one way can be aimed into them without sign arithmetic
function pushInto(it) {
  if (!['force', 'distributed'].includes(it.type) || it.defineBy === 'vector') return null;
  const faces = facesOf(it.region), ns = faces.map((f) => H()?.faceNormal?.(f));
  if (!faces.length || !ns.every((n) => n && n[0] * ns[0][0] + n[1] * ns[0][1] + n[2] * ns[0][2] > 0.999)) return null;
  const size = Math.hypot(...(it.vector || []).map((x) => x || 0)), len = Math.hypot(...ns[0]);
  return { faces, size, vector: ns[0].map((x) => +(-x / len * size).toPrecision(12) || 0) };   // full precision: 500 lbf pushed reads 500 lbf, not 499.9998
}
// what the Push button will do, in words and in numbers, before it is pressed: the force presses into the part, against the outward normal of the face
function pushWords(p) {
  const u = unitOf('force'), v = p.vector, i = v.reduce((m, x, j) => (Math.abs(x) > Math.abs(v[m]) ? j : m), 0);
  const dir = `${v[i] < 0 ? '-' : '+'}${'XYZ'[i]}`, comp = v.map((x, j) => `${'XYZ'[j]} ${fmt(x, u.k || 1, 4)}`).join(', ');
  return `Points the force into the part, along ${dir}, not away from it: sets ${comp} ${u.u}.`;
}
// a face row ticks from its box or its words, never from the blank space in the row or the cell around it
$('#feadetails')?.addEventListener('click', (e) => { if (e.target.matches?.('[data-pickface] label')) e.preventDefault(); });
$('#feadetails')?.addEventListener('click', (e) => {
  if (e.target.closest('[data-peak]')) return void H()?.showPeak?.();
  if (!e.target.closest('[data-push]')) return;
  const p = pushInto(M.getItem(draft, sel));
  if (p?.size) commit(M.setProp(draft, sel, 'vector', p.vector));
});
const num = (s) => { s = s.replace(/,/g, ''); return s.trim() === '' || isNaN(+s) ? NaN : +s; };
function rowOf(k) { return M.details(draft, sel, ctx()).groups.flatMap((g) => g.rows).find((r) => r.key === k); }
// Typed values reach the draft on every keystroke ('input', no re-render), so Ctrl+S or a click elsewhere never loses one;
// 'change' (Enter/blur/select) re-renders AFTER focus has moved on, so the next field a user clicked keeps its focus.
const LIVE = new Set(['num', 'int', 'vec3', 'text']);
$('#feadetails')?.addEventListener('input', (e) => { const t = e.target; // a load case's name is live too (the outline follows the typing); other names are ids, so they wait for Enter or blur
  if (LIVE.has(t.dataset?.t) && t.dataset.k !== 'json' && (t.dataset.k !== 'name' || /^step\/\d+$/.test(sel))) edit(t, true); });
$('#feadetails')?.addEventListener('change', (e) => { if (!redrawing) edit(e.target, false); });
// Esc in a number, text or vector field puts back its saved value (one axis for an X/Y/Z box); the field keeps focus
$('#feadetails')?.addEventListener('keydown', (e) => {
  const t = e.target, k = t.dataset?.k;
  // Enter in a number field commits the typed value now (the mesh size included), instead of waiting for the field to lose focus
  if (e.key === 'Enter' && k && ['num', 'int'].includes(t.dataset.t)) { e.preventDefault(); edit(t, false); flushSave(); return; }
  if (e.key === 'Enter' && k && ['vec3', 'text'].includes(t.dataset.t)) setTimeout(flushSave, 0);   // after the change event has moved the value into the draft
  if (e.key !== 'Escape' || !k || !['num', 'int', 'text', 'vec3'].includes(t.dataset.t) || !saved) return;
  const sr = M.details(saved, sel, ctx())?.groups.flatMap((g) => g.rows).find((r) => r.key === k);
  if (!sr || sr.value === undefined) return;
  e.preventDefault(); e.stopPropagation();
  let val = sr.value;
  if (t.dataset.t === 'vec3' && t.dataset.ax !== undefined && t.dataset.ax !== '') {
    const cur = rowOf(k)?.value || [], ax = +t.dataset.ax;
    val = [0, 1, 2].map((i) => (i === ax ? sr.value?.[i] ?? null : cur[i] ?? null));
  }
  t.blur(); // the typed value would commit on blur (change) after the revert and undo it
  draft = M.setProp(draft, sel, k, val);
  changed(); renderDetails({ k, ax: t.dataset.ax });
});
function edit(t, live) {
  const k = t.dataset.k; if (!k) return;
  const row = rowOf(k); if (!row) return;
  const u = unitOf(row.unit); let val;
  const root = $('#feadetails');
  // a value that cannot be read keeps the saved one: say so under the row (announced, linked by aria-describedby), not only a red tint
  const td = t.closest('td'), mid = 'fdg-bad-' + k.replace(/\W/g, '_');
  const bad = (msg) => {
    t.setAttribute('aria-invalid', 'true');
    if (live || !td) return;   // no announcement on every keystroke; the change (Tab, Enter) gets it
    let m = document.getElementById(mid);
    if (!m) { m = document.createElement('small'); m.className = 'fdg-err'; m.id = mid; m.setAttribute('role', 'alert'); td.append(m); }
    m.textContent = `${msg} The saved value is kept until you do.`;
    t.setAttribute('aria-describedby', [...new Set([...(t.getAttribute('aria-describedby') || '').split(' ').filter(Boolean), mid])].join(' '));
  };
  t.removeAttribute('aria-invalid');
  document.getElementById(mid)?.remove();
  if (t.getAttribute('aria-describedby')?.includes(mid)) t.setAttribute('aria-describedby', t.getAttribute('aria-describedby').replace(mid, '').trim());
  if (t.dataset.t === 'num' || t.dataset.t === 'int') {
    const n = num(t.value);
    if (k === 'convergence.tol_pct' && t.value.trim() === '') val = undefined;   // blank = engine default (key removed)
    else if (isNaN(n) || (t.dataset.t === 'int' && !Number.isInteger(n))) return void bad(t.dataset.t === 'int' && !isNaN(n) ? 'Enter a whole number.' : 'Enter a number.');
    else { val = t.dataset.t === 'int' ? n : n / u.k; if (!live && t.dataset.t === 'num') typedTxt.set(`${sel}|${k}`, { text: t.value.trim(), u: u.u }); }
  } else if (t.dataset.t === 'vec3') {
    const ins = $$(`[data-k="${CSS.escape(k)}"][data-t="vec3"]`, root), old = row.value || [];
    val = [];
    for (let i = 0; i < 3; i++) {
      const s = ins[i].value.trim();
      if (s === '' && old[i] == null) { val.push(null); continue; }
      const n = num(s); if (isNaN(n)) return void bad(`Enter a number for ${'XYZ'[i]} (0 for none).`);
      val.push(n / u.k);
      if (!live) typedTxt.set(`${sel}|${k}.${i}`, { text: s, u: u.u });
    }
  } else if (t.dataset.t === 'bool') val = t.checked;
  else if (t.dataset.t === 'dofs') {
    const os = optList(row.options), c = $$(`[data-k="${CSS.escape(k)}"][data-t="dofs"]`, root).map((x) => x.checked);
    val = os.filter((_, i) => c[i]).map((o) => o.value);
  } else if (t.dataset.t === 'nsel') { if (!t.value) return; val = t.value; }
  else val = t.value;
  if (k.startsWith('brief.')) {   // Part details edits to the brief save on their own (a short pause while typing, at once on Enter or blur); the setup is not touched
    clearTimeout(briefTimer);
    if (live) { briefTimer = setTimeout(() => saveBrief(k, val, bad), 700); return; }
    return void saveBrief(k, val, bad);
  }
  // a name another probe or named selection already has is refused out loud, never silently reverted
  if (k === 'name' && /^(probe|ns)\//.test(sel)) {
    const isP = sel.startsWith('probe/'), cur = sel.split('/').slice(1).join('/'), names = (isP ? draft?.probes : draft?.regions) || {};
    if (!String(val || '').trim()) return void bad('Enter a name.');
    if (val !== cur && Object.hasOwn(names, val)) { const m = `“${val}” is already used by another ${isP ? `probe${val === 'vm_max' ? ' (the built-in Verdict stress probe)' : ''}` : 'named selection'}. Pick another name.`; toast(m, 'error'); return void bad(m); }  // a toast too, so a re-render cannot hide the refusal
  }
  if (sel === 'material' && k === 'preset' && val !== 'custom' && !saved?.material) matPicked = true;
  const next = M.setProp(draft, sel, k, val, part_bbox());
  if (J(next) !== J(draft)) sel = M.renamedId(sel, k, val); // renaming a named selection or probe changes its node id
  if (live) {   // the typed value is in the draft at once; the status lines, warnings and Push button around it follow it now, not after Tab
    draft = next; changed();
    const ax = t.dataset.ax, af = { k, ax, value: t.value, s0: t.selectionStart, s1: t.selectionEnd };
    renderDetails(af);
    return;
  }
  draft = next; changed(); showScope();
  afterPointer(() => { const a = document.activeElement; renderDetails(a?.closest?.('#feadetails') ? { k: a.dataset.k, ax: a.dataset.ax, typing: a.dataset.typing === '1' } : null); });
}
// brief.json edits (process, required SF, extra analyses) go to POST /brief; the server keeps the other brief keys
function saveBrief(k, val, bad) {
  const cur = (bundle?.brief?.analyses || []).filter((x) => ['fatigue', 'modal', 'buckle'].includes(x)), body = {};   // the server takes only these three: a stored static or topology entry would 422 the save
  if (k === 'brief.process') body.process = val ?? '';
  else if (k === 'brief.sf_required') body.sf_required = val ?? '';
  else { const a = k.slice('brief.analyses.'.length); body.analyses = [...cur.filter((x) => x !== a), ...(val ? [a] : [])]; }
  post(`/api/parts/${encodeURIComponent(part())}/brief`, body).then(() => { toast('Saved to the brief', 'success'); H()?.refresh?.(); }).catch((e) => bad(e.message));
}
// A field edit commits on blur, which comes between mousedown and mouseup of the next click; re-rendering then replaces the control
// under the pointer and the click is lost. So the re-render waits for the pointer to come up.
var ptrDown = false, ptrLater = [];   // var: renderTree reads them and may run before this line
addEventListener('pointerdown', () => { ptrDown = true; }, true);
addEventListener('pointerup', () => { ptrDown = false; for (const f of ptrLater.splice(0)) setTimeout(f, 0); }, true);
addEventListener('pointercancel', () => { ptrDown = false; }, true);
function afterPointer(f) { if (!ptrDown) setTimeout(f, 0); else if (!ptrLater.includes(f)) ptrLater.push(f); }
const part_bbox = () => bundle?.props?.bbox;
// the lead's buttons (Details and the results pane share one lead)
// the console's pending re-run request (a Note), if any: it can be withdrawn like any pending Note
const rqNote = () => (bundle?.notes || []).find((n) => n.status === 'pending' && /^Re-run request from the console:/.test(n.text || ''));
function leadClick(t) {
  // during the Undo hold every copy reads "Sending… · Undo": a click on it undoes, like the toast's Undo
  if (t.dataset.holding && noteUndo) { const l = t.dataset.holding; noteUndo(); toast(`${l} cancelled`); return true; }
  if (t.dataset.rerunWithdraw) { sentNote.delete(`${part()}|Re-run request`); window.fea.withdrawNote(t.dataset.rerunWithdraw); return true; }
  if (t.getAttribute('aria-disabled') === 'true') return true;   // a request already sent (kept focusable, so focus stays here)
  if (t.dataset.failFace) { H()?.setSelection?.([+t.dataset.failFace]); failHi = +t.dataset.failFace; showScope(); H()?.lookAtFace?.(failHi); toast(`Face ${t.dataset.failFace} is highlighted in the 3D view`); }
  else if (t.dataset.failAgain) askSolve('full');
  else if (t.dataset.copyAi) copyForAi(t);
  else if (t.dataset.changeReq) {
    const sf = results()?.sf;
    sendNoteLater(t, 'Change request', `Change request from the console: static safety factor ${Number.isFinite(sf?.value) ? +sf.value.toFixed(2) : sf?.value} is below the required ${sf?.required}. ${suggestion()}`);
  } else if (t.dataset.rerun) {
    // inert while a request waits (Undo hold) or after it was sent: the Details copy and the Results copy are separate buttons
    if (noteTimer || sentNote.has(`${part()}|Re-run request`)) return true;
    const c = bundle?.consistency;
    sendNoteLater(t, 'Re-run request', `Re-run request from the console: the two stresses of the last run disagree (verdict ${fix2(c?.verdict_mpa)} MPa, results ${fix2(c?.results_mpa)} MPa). Please re-run the analysis.`);
  } else return false;
  return true;
}
// a note to the agent waits UNDO_MS with an Undo toast (same hold and wording as part.js holdUndo); Undo or Esc cancels it before it is sent
let noteTimer = null, noteUndo = null, holdLabel = '';
function sendNoteLater(btn, label, text) {
  noteUndo?.();
  // aria-disabled, not disabled: the button keeps focus while the note waits and after it is sent
  // a tree refresh while the note waits replaces the button, so Undo focuses the live one (found by its data- attribute)
  // the same request can have a copy in #reslead and one in #feadetails: every copy holds, sends and reads "requested" together
  const keyAttr = [...btn.attributes].find((a) => a.name.startsWith('data-'))?.name;
  const all = () => [...new Set([btn, ...(keyAttr ? document.querySelectorAll(`[${keyAttr}]`) : [])])];
  const orig = btn.textContent;
  // while it waits, every copy says so and offers the undo itself (no copy keeps inviting a second request)
  const hold = (on) => (holdLabel = on ? label : '', all()).forEach((b) => { if (on) { b.dataset.holding = label; b.textContent = 'Sending… · Undo'; } else { delete b.dataset.holding; b.textContent = orig; } });
  hold(true);
  const live = () => (btn.isConnected ? btn : keyAttr && document.querySelector(`[${keyAttr}]`));
  const undo = () => { clearTimeout(noteTimer); noteTimer = null; noteUndo = null; hold(false); live()?.focus(); };
  noteUndo = undo;
  noteTimer = setTimeout(() => {
    noteTimer = null; noteUndo = null; holdLabel = ''; all().forEach((b) => { delete b.dataset.holding; b.textContent = 'Sending…'; b.setAttribute('aria-disabled', 'true'); });
    post(`/api/parts/${encodeURIComponent(part())}/notes`, { text })
      .then(async () => {
        // with no AI connected the note waits for one: say so, and keep the request marked as requested (no second send)
        const ai = await H().api('/api/ai').catch(() => null);
        sentNote.add(`${part()}|${label}`);
        toast(ai?.last_request ? `${label} sent to ${AI_NAME}` : `${label} saved. ${AI_NAME_CAP} picks it up when it connects`, 'success');
        all().forEach((b) => { b.textContent = `${label.replace(/ request$/, '')} requested`; b.setAttribute('aria-disabled', 'true'); }); H()?.refresh?.();
        setTimeout(() => { if (document.activeElement === document.body) live()?.focus(); }, 300);
      })
      .catch((err) => { all().forEach((b) => { b.removeAttribute('aria-disabled'); b.textContent = orig; }); toast(err.message, 'error'); });
  }, UNDO_MS);
  kbToast(`Sending "${label}" in ${UNDO_MS / 1000} s. Undo with the button or Esc.`,{ kind: 'info', ms: UNDO_MS,action: { label: 'Undo', fn: () => { if (noteUndo) { noteUndo(); toast(`${label} cancelled`); } } } });
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && noteUndo) { noteUndo(); toast('Cancelled'); } });
$('#reslead')?.addEventListener('click', (e) => { const t = e.target.closest('button'); if (t) leadClick(t); });
// a unit switch re-renders the lead and Details, so alert numbers follow the display units
$('#units')?.addEventListener('change', () => { const L = $('#reslead'); if (L) { L.innerHTML = L.dataset.h = leadHtml(); } renderDetails(); });
$('#feadetails')?.addEventListener('click', (e) => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.dataset.jump) { pending = null; select(t.dataset.jump); return; }
  if (t.dataset.addKind) return void insert(t.dataset.addKind);
  if (t.dataset.gofield) { $(`#feadetails [data-k="${CSS.escape(t.dataset.gofield)}"]`)?.focus(); return; }
  if (t.dataset.unsup) { draft = M.setSuppressed(draft, t.dataset.unsup, false).setup; changed(); showErrs = blockingErrs(draft).length > 0; renderDetails(); return; }
  if (t.dataset.tool) { $('#t-rb-setup')?.click(); $(`#p-rb-setup [data-insert="${t.dataset.tool}"]`)?.focus(); return; }
  if (t.dataset.grp) { collapsedGrp.has(t.dataset.grp) ? collapsedGrp.delete(t.dataset.grp) : collapsedGrp.add(t.dataset.grp); renderDetails(); }
  else if (t.dataset.apply) {
    editKey = t.dataset.apply;
    const ids = H()?.selection?.() || [], mate = H()?.mateSelection?.() || [];
    if (!ids.length && mate.length) { const v = M.mateScope(mate); if (!v) return; return void commit(M.setProp(draft, sel, t.dataset.apply, v)); }
    if (!ids.length) return;
    const bad = badFaces(t.dataset.apply, ids);
    if (bad.length) { H()?.setSelection?.(ids.filter((f) => !bad.includes(f))); H()?.setPickMsg?.(conflictOf(t.dataset.apply, bad)); return; }   // blocked: one short message naming the conflict
    const had = savedFaces(t);
    setFaceUndo(t.dataset.apply, t.dataset.t, had);
    commit(M.setProp(draft, sel, t.dataset.apply, t.dataset.t === 'faces' ? ids : { faces: ids }));
    const itNow = M.getItem(draft, sel);
    if (itNow?.type === 'bolt' && t.dataset.apply === 'thread' && !facesOf(itNow.head).length) {
      // the hole is applied: now move to Head side so a flat seat face click in 3D is accepted directly
      editKey = 'head';
      H()?.setSelection?.([]);
      renderDetails();
      H()?.setPickNote?.('Threaded hole applied. Next: click the Head side face (flat seat or hole wall), then Apply.');
    } else if (!had.length) pickNext(ids[ids.length - 1]);
  } else if (t.dataset.addHole) {
    const box = t.parentElement.querySelector('[data-hole]'), size = box?.querySelector('[data-hole-size]')?.value, pre = parseFloat(box?.querySelector('[data-hole-pre]')?.value) / (unitOf('force').k || 1);
    holeOpts = size ? { size, preload_N: pre > 0 ? Math.round(pre) : undefined } : null;
    try { H()?.addHole?.(+t.dataset.addHole, 'bolt'); } finally { holeOpts = null; }
  } else if (t.dataset.faceUndo) {
    const u = faceUndo; if (!u || u.node !== sel) return;
    faceUndo = null;
    // only this row's own change goes back: faces picked in the viewer and still waiting for Apply stay picked
    const saved = facesOf(M.getItem(draft, sel)?.[u.key]);
    const pend = (H()?.selection?.() || []).filter((f) => !saved.includes(f) && !u.before.includes(f));
    H()?.setSelection?.([...u.before, ...pend]);
    commit(M.setProp(draft, sel, u.key, u.t === 'faces' ? u.before : { faces: u.before }));
    toast('Geometry put back');
  } else if (leadClick(t)) return;
  else if (t.dataset.act) act(t.dataset.act);
  else if (t.dataset.confirm) {
    const p = pending; if (!p) return;
    const ok = t.dataset.confirm === 'yes';
    if (ok && p.type === 'delete') return doDelete();
    pending = null;
    renderDetails();
    if (ok) { if (p.type === 'solve') solve(p.mode); return; }
    if (p.from?.isConnected && p.from !== document.body) p.from.focus();
  }
});

/* ---------- ribbon ---------- */
// probe values (quick solve only: the full run has them in the tree) and the reaction force magnitude
function extra(r) {
  const lv = r.levels?.fine || r.levels?.coarse, out = [];
  const val = (v, kind) => { const u = unitOf(kind); return fmt(v, u.k, 4) + (u.u ? ' ' + u.u : ''); };
  if (r.coarseOnly) for (const [k, v] of Object.entries(lv?.probes || {})) out.push(`${{ vm_max: 'Max stress', umax: 'Max deflection' }[k] || k} ${val(v, { U: 'len', S: 'stress' }[draft?.probes?.[k]?.field])}`);
  const eq = lv?.equilibrium, ek = M.eqStep(eq, r), rf = eq?.[ek]?.reaction_force;
  // with several load steps or cases the reaction belongs to one of them: name it, so it is not read as the total of all loads
  if (rf && Math.hypot(...rf) > 0) out.push('reaction ' + val(Math.hypot(...rf), 'force') + (Object.keys(eq || {}).length > 1 ? ` (${ek} only${r.coarseOnly ? ', coarse mesh' : ''})` : r.coarseOnly ? ' (coarse mesh: the Full check value can differ)' : ''));
  // a buckling check that was ticked reports its factor here, or says it returned none
  // with a static main analysis the buckling run is an extra analysis in the bundle (analyses.buckle), not a level of the main result
  const xl = r.analysis === 'buckle' ? null : bundle?.analyses?.buckle?.levels, xlv = xl?.fine || xl?.coarse || (xl ? xl[Object.keys(xl).pop()] : null);
  const bp = Object.entries(xlv?.probes || {}).filter(([k, v]) => /^bf\d+$/i.test(k) && v > 0).map(([, v]) => v).sort((x, y) => x - y)[0];
  const bk = M.governingBuckle(lv) || M.governingBuckle(xlv) || (Number.isFinite(bp) ? { factor: bp } : null);
  if (bk) out.push(`buckling factor ${bk.factor.toFixed(2)}`);
  else if (!r.coarseOnly && (bundle?.brief?.analyses || []).includes('buckle')) out.push('buckling ticked, but no buckling factor came back (see Solution Information)');
  return out;
}
// the server's finished-run message, without what the status line already says (the not-proven line and its stop reason, the mesh, the safety factor)
function unsaid(msg, r) {
  const m = /Solved, but a check failed: /.exec(msg);
  if (!m) return msg;
  return msg.slice(m.index + m[0].length).split('; ').filter((x) => !(r.converged === false && x.startsWith('mesh not converged')) && !(r.sf?.pass === false && x.startsWith('safety factor '))).join('; ');
}
function syncRibbon() {
  const off = agent() || busy(), why = agent() ? '' + AI_NAME_CAP + ' is working on this part.' : busy() ? 'A solve is running.' : '';
  // aria-disabled, not disabled: the button stays focusable and clicking it shows the reason in #fea-solvestat
  const set = (id, dis, title, reason = why) => { const b = $('#' + id); if (b) { b.setAttribute('aria-disabled', String(!!dis)); b.title = dis && reason ? reason : title; } };
  const no = solveWhy(), cost = '';
  // a tooltip names the first reason only (the status line and Details list them all)
  const rsn = no ? solveReasons() : [], no1 = rsn.length > 1 ? `${rsn[0]} (${rsn.length - 1} more in Details)` : no;
  set('fea-undo-btn', off || !undoSaves.length, undoSaves.length ? 'Undo: restore the previous saved setup (Ctrl+Z)' : 'Nothing to undo yet: edits save as you make them');
  const sample = ctx().sample ? 'Solves the SAMPLE BAR, not your part. ' : '';
  const extras = (bundle?.brief?.analyses || []).filter((x) => ['fatigue', 'modal', 'buckle'].includes(x)).map((x) => ({ buckle: 'buckling' }[x] || x));
  set('fea-solve-btn', !!no || busy(), sample + `Save, then solve on a coarse and a fine mesh. If it has not converged, the Full check refines the mesh by itself (up to 2 more passes). Checks: static${extras.map((x) => ' + ' + x).join('')}` + cost, no1 || why);
  set('fea-coarse-btn', !!no || busy(), sample + 'Save and solve on the coarse mesh only: faster first look, no mesh check' + cost, no1 || why);
  // one click starts the solve: no confirm, so no ellipsis; the time estimate sits in the label
  // with a current result there is nothing to solve: Full check stays usable but is no longer the highlighted next step
  $('#fea-solve-btn')?.classList.toggle('rb-current', !busy() && !!results() && !dirty() && !savedStale() && !H()?.stale?.() && !bundle?.consistency);
  const fullSpan = $('#fea-solve-btn > span'), quick = $('#fea-coarse-btn > span');
  const fullT = modeLabel('full', 'Full check'), quickT = modeLabel('coarse', 'Quick look');
  if (fullSpan && fullSpan.textContent !== fullT) fullSpan.textContent = fullT;
  if (quick && quick.textContent !== quickT) quick.textContent = quickT;
  { const mb = M.buildMeshAction(ctx()); set('fea-mesh-btn', !!meshWhy(), mb.hint, meshWhy()); const sp = $('#fea-mesh-btn > span'); if (sp && sp.textContent !== mb.label) sp.textContent = mb.label; }
  set('fea-stop-btn', !busy(), RS.stopTitle(rstat()));
  { const sl = $('#fea-stop-btn > span'), w = RS.stopLabel(rstat()); if (sl && sl.textContent !== w) sl.textContent = w; }
  const s = bundle?.solve; let t = '';
  const ms = (v) => { if (typeof v === 'number' && v < 1e12) v *= 1000; const d = v ? new Date(v) : null; return d && !isNaN(d) ? d : null; };
  // whole minutes only: the status line is a live region, seconds would be read out every tick
  if (busy() && queueState() !== 'stopped-in-queue') { saveMsg = ''; t = rstat().short; }   // the short label; the long explanation is in Details
  else if (saveMsg) t = saveMsg;   // Save's own outcome stays until the next edit, so a refused or saved Save is never silent
  else if (dirty()) t = 'Unsaved changes';
  else if (!['done', 'failed', 'stopped'].includes(s?.state) && rstat().last) t = rstat().last.text;   // a mesh build that ended (built, failed or stopped) with no solve before it: said in words, never left to the warning count
  else if (s?.state === 'done' || s?.state === 'failed' || s?.state === 'stopped') {
    const a = ms(s.at), z = ms(s.end), r = results() || {}, n = (v, d = 2) => (typeof v === 'number' ? v.toFixed(d) : null);
    // the result came from a later agent run (submit_job): its own time, or none when unknown; never the older console solve's
    const tot = a && z ? Math.max(1, Math.round((z - a) / 1000)) : 0, qd = s.queued_s >= 1 && tot > s.queued_s ? s.queued_s : 0;   // a queue wait is named, never counted as solve time
    const took = s.agent_run ? (s.run_took_s > 0 ? ` in ${s.run_took_s} s` : '') : tot ? ` in ${tot - qd} s${qd ? ` (after a ${qd >= 120 ? `${Math.round(qd / 60)} min` : `${qd} s`} wait: solves run one at a time, so it was queued behind another part's run)` : ''}` : '';
    const ML = rstat().last;   // a mesh build is a run of its own kind (runstatus.js): its end is said as a mesh build, apart from the last solve
    if (s.state === 'done' && r.prevFull) t = `Solved (quick)${took} · coarse only: no fine-mesh or convergence numbers; the results shown are from the previous full run`;
    else if (s.state === 'done') t = (bundle?.consistency ? 'Untrusted, re-run needed: ' : savedStale() || H()?.stale?.() ? 'Out of date: ' : '') + [ctx().sample && 'YOUR PART NOT CHECKED, this is the sample bar', `${M.notProven(r, bundle?.dfm) && !bundle?.consistency ? notProvenLine(r.mesh_passes?.stop) : 'Solved'}${s.agent_run ? ' (run by ' + AI_NAME + ')' : s.mode ? ' (' + (s.mode === 'coarse' ? 'quick' : s.mode) + ')' : ''}${took}`, !ctx().sample && n(r.sf?.value) && `Safety factor ${n(r.sf.value, 1)}${n(r.sf.required) ? ` (required ${n(r.sf.required, 1).replace(/\.0$/, '')}: ${M.notProven(r, bundle?.dfm) ? 'estimate, not proven' : r.sf.pass === false ? 'FAIL' : r.converged === false ? 'estimate, not proven' : r.sf.pass ? 'PASS' : 'not judged'})` : r.sf.pass === false && !bundle?.consistency ? ' FAIL' : ''}`, n(r.fatigue?.n_min) && `fatigue SF ${n(r.fatigue.n_min)}`, r.converged != null && (r.converged ? 'converged' : `mesh not converged${typeof r.change_pct?.verdict === 'number' ? ` (stress changed ${r.change_pct.verdict > 0 ? '+' : ''}${r.change_pct.verdict.toFixed(0)} % coarse to fine)` : ''}`), ...extra(r)].filter(Boolean).join(' · ') + (s.msg && !s.agent_run && unsaid(s.msg, r) ? ` · ${unsaid(s.msg, r)}` : '');
    else if (s.state === 'stopped') t = ML?.state === 'stopped' ? ML.text : 'Solve stopped';
    else { const f = failInfo(s); t = `${ML?.state === 'failed' ? ML.lead : f.lead || 'Solve failed.'} ${f.why} ${f.next}`; }   // a failed mesh build is a mesh build, not a solve
    if (ML?.state === 'built') t = `${ML.text}${t ? ` · Last solve: ${t}` : ''}`;   // a mesh built after the last solve is said first; the last solve keeps its own words
  }
  // undecided setup at the setup gate: nothing saved yet, or no supports and loads. Lead the eye to the tools that fill it; the rest stay clickable,
  // just quieter. Other gates (CAD review, analysis ...) get no emphasis: the loop is not asking for supports and loads then.
  const bar = $('#p-rb-setup');
  if (bar) {
    const und =bundle?.status?.gate === 'setup' && !!draft && (saved === null || !((draft.bcs || []).length && (draft.loads || []).length || (draft.steps || []).length));
    bar.classList.toggle('fea-undecided', und);
    for (const b of $$('[data-insert]', bar)) {
      const k = b.dataset.insert, lab = M.INSERTS.find((i) => i.kind === k)?.label;
      b.classList.toggle('rb-key', M.INSERTS.some((i) => i.kind === k && (i.group === 'Supports' || i.group === 'Loads')));
      if (k === 'step') { const sp = b.querySelector('span'); if (sp) sp.textContent = M.ACTIONS.addCase; }   // the ribbon button says what it does
      if (lab && M.PLAIN[k]) b.title = (k === 'step' ? M.ACTIONS.addCase : 'Insert ' + lab) + ': ' + M.PLAIN[k];
      // face-scoped tools need faces: off with the reason until the model exists (load steps and mating parts need none)
      const lock = addLock(k);
      b.disabled = !!lock;
      if (lock) b.title = frame() || agent() ? lock : `${lock} ${b.title || ''}`.trim();
    }
  }
  // why Solve is off is said here in words, not only in its tooltip; open warnings (a duplicate support) follow, unless a solve is running
  const warns = draft && !busy() ? validate(draft).filter((x) => x.level === 'warn' && x.msg !== no).map((x) => x.msg) : [];
  // the ribbon line says one thing so it never truncates: why Solve is off when it is, else the last solve and the warning count.
  // Static Structural Details and the tooltip carry the full text
  // a suppressed support or load while Solve is on: the line names what is left holding the part (the Details line says the same)
  const sup = draft && !busy() && !no ? M.suppressedNote(draft) : '';
  let full = no && !busy() ? `${M.RUN_OFF}: ${no}${t ? ' · ' + t : ''}` : [t, sup].filter(Boolean).join(' · ');
  if (warns.length) full = `${full ? full + ' · ' : ''}Warning: ${warns.join('; ')}`;
  // more reasons than the line holds: a real button (click, tap, Enter) opens Static Structural Details, which lists every one
  let more = 0;
  if (no && !busy()) { const rs = solveReasons(); more = rs.length - 1; const one = (rs.find((r) => /^No 3D model/.test(r)) || rs[0]).split(/(?<=\.)\s/)[0]; const short = /No 3D model/.test(one) ? (stepBuilding() ? RS.buildText(window.__stepExp).replace(/^B/, 'b') : (window.__canStep ? 'no 3D model yet. Upload a STEP file or make a block in the 3D view' : 'no 3D model yet')) : one.replace(/^(Solve|Full check and Quick look) (is|are) off:?\s*/i, '').replace(/\.$/, ''); t = saveMsg.includes(short) ? `${M.RUN_OFF}. ${saveMsg}` : (saveMsg ? `${saveMsg} · ` : '') + (rstat().last?.state === 'built' ? `${rstat().last.text} (shown in the 3D view). ` : '') + `${M.RUN_OFF}: ${short}`; }   // Save's outcome is never hidden
  else if (warns.length) t = `${t ? t + ' · ' : ''}${warns.length} warning${warns.length > 1 ? 's' : ''}, see Static Structural`;
  if (sup) t = t ? `${t} · ${sup}` : sup;
  if (!t && ctx().sample) t = full = 'The model is the sample bar, not your part.';   // said before any solve click
  let hintOnly = false;   // the run-mode hint is for choosing a first run: a solved part shows none
  hintOnly = !t && !no && !busy() && s?.state !== 'done' && !results(); if (hintOnly) t = full = 'Full check: two meshes, tests that the answer holds. Quick look: one mesh, faster, not proven.';
  // CAD review open: setup stays editable; one line says when the edits take effect, and Review CAD jumps to the question (only when this revision has a model)
  const cadRev = window.__gate === 'cad_review' && asking() && !busy();   // a queued or running solve is underway: the review note would contradict it
  // with no model yet the lock is named in words (the Review CAD button beside it jumps to the question), not left to a tooltip (UX-250)
  if (cadRev) t = (noModel() ? 'Supports and loads stay locked until you answer the CAD review question.' : (/^(Unsaved|Not saved)/.test(t) ? 'The CAD review question is still open in ' + AI_NAME + ' chat.' : 'Edits save now; the CAD review question is still open in ' + AI_NAME + ' chat.')) + (t ? ' ' + t : '');
  $('#fea-reviewcad')?.classList.toggle('hide', !(cadRev && !window.__noCad));
  const st = $('#fea-solvestat');
  // why the support/load tools are off is visible text, not only their tooltip
  const tHtml = esc(t).replace(/Safety factor [\d.]+ \(required [^)]*estimate, not proven\)/, (m) => `<span class="muted">${m}</span>`);   // an unproven safety factor is greyed like the header tile
  // a finished solve's result line reads in the neutral text colour (fea.css .is-result), not the amber of a warning
  if (st) st.classList.toggle('is-hint', hintOnly && t === full);
  if (st) st.classList.toggle('is-result', s?.state === 'done' && !no && !busy() && !dirty() && !saveMsg && !!t);
  // one line: the no-model reason already names supports and loads, so no second line is added
  if (st) { st.innerHTML = (t ? `<span class="fs-t">${tHtml}</span>` : '') + (t && more ? ' ' : '') + (more ? `<button type="button" class="linkbtn" data-allwhy>See all ${more + 1} reasons</button>` : ''); st.title = no && !busy() ? `${M.RUN_OFF}: ${no1}` : full; }
  // an unproven or failed result has one next step: the Safety Factor details, which say why and hold the buttons
  const r = results();
  $('#fea-nextstep')?.classList.toggle('hide', !(s?.state === 'done' && !busy() && !dirty() && !no && !ctx().sample && (r?.converged === false || r?.sf?.pass === false)));
}
// the next step shows its steps in place, as a short numbered list under the button (each one a real control where it names an action)
$('#fea-nextstep')?.addEventListener('click', () => {
  const box = $('#fea-nextlist'); if (!box) return select('criteria', { focus: true });
  const open = box.hidden;
  if (open) { box.innerHTML = stepsHtml(M.verdictOf(results(), { dfm: bundle?.dfm, setup: bundle?.setup, canSolve: true }).steps) || '<p class="muted">No further steps: open Safety Factor in the tree for the details.</p>'; }
  box.hidden = !open; $('#fea-nextstep').setAttribute('aria-expanded', String(open));
  if (open) box.scrollIntoView?.({ block: 'nearest' });
});
// the exclude-zone and show-peak buttons in this list are handled by part.js
$('#fea-solvestat')?.addEventListener('click', (e) => { if (e.target.closest('[data-allwhy]')) select('analysis', { focus: true }); });
$('#p-rb-setup')?.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  // a Solve the page refuses still answers the click: askSolve says why and logs it (the button stays focusable)
  if (b.id === 'fea-solve-btn') return askSolve('full');
  if (b.id === 'fea-coarse-btn') return askSolve('coarse');
  if (b.id === 'fea-mesh-btn') return askSolve('mesh');
  if (b.getAttribute('aria-disabled') === 'true') return;
  if (b.dataset.insert) insert(b.dataset.insert);
  else if (b.id === 'fea-undo-btn') undoSave();
  else if (b.id === 'fea-stop-btn') act('stop');
});

/* ---------- wiring ---------- */
addEventListener('fea:bundle', (e) => onBundle(e.detail));
addEventListener('fea:fields', () => { if (draft) renderTree(); });
$('#units')?.addEventListener('change', () => renderDetails());
// what the 3D view draws as the setup: the draft when it has unsaved edits, and a load whose faces are picked but not yet applied already draws
// its arrow on them (the arrow shows where the force goes before Push or Apply is pressed; Apply then keeps what was shown)
function previewDraft() {
  const it = draft && sel && /^(step\/\d+\/)?load\/\d+$/.test(sel) ? M.getItem(draft, sel) : null, ids = it ? (H()?.selection?.() || []) : [];
  if (it && ids.length && ids.join() !== facesOf(it.region).join() && !conflictOf('region', ids)) return M.setProp(draft, sel, 'region', { faces: ids });
  return dirty() ? draft : null;
}
addEventListener('fea:selection', (e) => {
  queueMicrotask(() => H()?.setPreviewSetup?.(previewDraft()));
  const ids = e.detail?.ids || [];
  $$('#feadetails [data-faces]').forEach((s) => {
    const saved = s.dataset.faces ? s.dataset.faces.split(',').map(Number) : [];
    const b = s.parentElement.querySelector('[data-apply]'); if (b) { const ap = applyState(ownsSel(b.dataset.apply) ? ids : [], saved, e.detail?.mate || [], (() => { try { return JSON.parse(b.dataset.cur); } catch { return null; } })()); Object.assign(b, ap); b.nextElementSibling.hidden = !ap.hidden; b.nextElementSibling.textContent = ap.note; if (!ap.hidden) b.scrollIntoView({ block: 'nearest' }); }
    s.innerHTML = faceNotes(withPicked(saved), s.dataset.listed === '1', s.dataset.key);
  });
  syncApplyBar();
});
// a stored draft is restored on the next visit, so only warn when it could not be stored
addEventListener('beforeunload', (e) => { if (dirty() && !persist()) { e.preventDefault(); e.returnValue = ''; } });
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); if (!agent() && !busy()) save(); }
  // Ctrl+Z steps back through saved setups, unless a field, menu or the page's own text has the keys
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !e.target.isContentEditable && $('#p-l-fea') && !$('#p-l-fea').hidden) { e.preventDefault(); undoSave(); }
});
$('#feadetails')?.addEventListener('change', (e) => {
  if (!e.target.closest('[data-pickface]')) return;
  // edit the saved Geometry, not the 3D selection (which may be empty or left over from another item)
  const cell = e.target.closest('td'), b = cell.querySelector('[data-apply]'), f = +e.target.value;
  const old = cell.querySelector('[data-faces]').dataset.faces.split(',').filter(Boolean).map(Number);
  const ids = e.target.checked ? [...old, f] : old.filter((x) => x !== f);
  const no = e.target.checked ? conflictOf(b.dataset.apply, [f]) : null;
  if (no) { e.target.checked = false; H()?.setPickMsg?.(no); return; }   // the same scope check as a 3D click
  // a face ticked here and a face clicked in the 3D view are the same pending pick: the tick replaces an unconfirmed click (and its Apply bar)
  const pend = [];
  editKey = b.dataset.apply;
  setFaceUndo(b.dataset.apply, b.dataset.t, old);
  commit(M.setProp(draft, sel, b.dataset.apply, b.dataset.t === 'faces' ? ids : { faces: ids }));   // commit first: the selection event then compares with the new faces, not a stale "Apply Face N"
  H().setSelection([...ids, ...pend]);
  flushSave();
  if (!old.length && ids.length) pickNext(f);
});
// the list row under the pointer or keyboard focus lights its face in the 3D view
const rowFace = (e) => e.target.closest?.('[data-pickface] label')?.querySelector('input')?.value ?? (e.target.closest?.('[data-push]') ? (facesOf(M.getItem(draft, sel)?.region)[0] ?? undefined) : undefined);
$('#feadetails')?.addEventListener('pointerover', (e) => { const v = rowFace(e); if (v != null) H()?.previewFace?.(+v); });
$('#feadetails')?.addEventListener('pointerout', (e) => { if (rowFace(e) != null) H()?.previewFace?.(null); });
$('#feadetails')?.addEventListener('focusin', (e) => { const v = rowFace(e); if (v != null) H()?.previewFace?.(+v); });
$('#feadetails')?.addEventListener('focusout', (e) => { if (rowFace(e) != null) H()?.previewFace?.(null); });
window.fea = {
  // the scope check for a face clicked in the 3D view (part.js): a message naming the conflict, or null
  pickCheck: (fid) => { const k = editKey ?? defaultScopeKey(); return draft && k && $('#feadetails [data-apply]') ? conflictOf(k, [fid], editKey) : null; },
  saveSeq: () => saveSeq,
  insertFromFaces: (kind, ids) => insert(kind, ids), select: (id) => select(id), dirty, save,
  // a bolt or pin from a clicked hole (plan from part.js holePlan): adds it to the draft like insert does
  addFastener: (plan) => { const r = M.addFastener(draft, holeOpts ? { ...plan, ...holeOpts, preload_N: holeOpts.preload_N ?? M.boltPreloadFor(holeOpts.size) } : plan); draft = r.setup; changed(); select(r.nodeId); return r.nodeId; },
  // the draft has at least one support and one load (saved or not), so Results can say what is left before Solve
  ready: () => { const on = (x) => x && x.region != null && !x.suppressed; return !!draft && (draft.bcs || []).some(on) && [...(draft.loads || []), ...(draft.steps || []).flatMap((x) => x?.loads || [])].some(on); },
  // the outline items the unsaved draft changes, named for the leave dialog ("Fixed Support suppressed")
  changes: () => {
    if (!dirty()) return [];
    let base = {}; try { base = JSON.parse(baseJson) || {}; } catch { /* no saved setup */ }
    const at = (s, id) => { try { return M.getItem(s, id); } catch { return undefined; } };
    const ch = [...nodeMap.keys()].filter((id) => K(at(draft, id)) !== K(at(base, id)));
    // one edit names one item: a step whose load changed is not listed again ("push changed, Force changed")
    return ch.filter((id) => !ch.some((o) => o.startsWith(id + '/'))).map((id) => {
      const a = at(draft, id), b = at(base, id), pid = id.replace(/\/[^/]+\/[^/]+$/, ''), par = pid !== id && nodeMap.get(pid)?.n.label;
      const l = nodeMap.get(id).n.label + (par ? ` (${par})` : '');
      if (!a) return `${l} deleted`;
      if (!b) return `${l} added`;
      if (!!a.suppressed !== !!b.suppressed) return `${l} ${a.suppressed ? 'suppressed' : 'unsuppressed'}`;
      // each changed field with its old and new value: "Force (push): X 2000 → 3000 N"
      const rows = (s) => new Map((M.details(s, id, ctx())?.groups || []).flatMap((g) => g.rows).map((r) => [r.key, r]));
      const rb = rows(base), f = (x, u) => (typeof x === 'number' ? fmt(x, u.k, 4) : Array.isArray(x) ? x.join(', ') : String(x ?? '–'));
      const diffs = [...rows(draft).values()].filter((r) => rb.has(r.key) && K(r.value) !== K(rb.get(r.key).value)).map((r) => {
        const u = unitOf(r.unit), o = rb.get(r.key).value, unit = u.u ? ` ${u.u}` : '';
        if (r.type === 'vec3') return ['X', 'Y', 'Z'].map((ax, i) => (K(r.value?.[i]) !== K(o?.[i]) ? `${ax} ${f(o?.[i], u)} → ${f(r.value?.[i], u)}${unit}` : '')).filter(Boolean).join(', ');
        return `${r.label} ${f(o, u)} → ${f(r.value, u)}${unit}`;
      });
      return diffs.length ? `${l}: ${diffs.join('; ')}` : `${l} changed`;
    });
  },
  // the notes list (part.js) calls this for a note the user withdraws; the server drops it from the agent's queue
  withdrawNote: (id) => post(`/api/parts/${encodeURIComponent(part())}/notes/${encodeURIComponent(id)}/withdraw`, {}).then(() => { toast('Note withdrawn', 'success'); H()?.refresh?.(); }).catch((err) => toast(err.message, 'error')),
  // part.js Results card: one run-cost label and one blocked rule with the ribbon
  fixFirst: () => !frame() && (noModel() || setupGaps().length > 0),
  firstGap: () => (frame() ? '' : noModel() ? 'No 3D model yet' : setupGaps()[0] || ''),   // what the header "Setup incomplete" button names
  current: () => (active && nodeMap.has(sel) ? { id: sel, label: nodeMap.get(sel).n.label } : null),
};
// the Preset list is the server's material library, fetched once; the built-in six stay if it fails
fetch('/api/materials', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).then((list) => {
  M.setMaterialLibrary(list);
  if (active && draft) { renderTree(); renderDetails(); }   // already drawn: the Preset options and Z row follow the library
}).catch(() => { /* offline: the built-in presets stay */ });
if (window.__feaBundle) onBundle(window.__feaBundle);
