// Ansys-Mechanical-style FEA setup: Outline tree, Details grid, Insert menu, Save/Solve.
// Model logic lives in fea-model.js; the host (part.js) exposes window.feaHost.
import * as M from './fea-model.js';
import { toast as kbToast, clearNotices, UNDO_MS } from './kb.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const H = () => window.feaHost;
const J = (o) => JSON.stringify(o);
const toast = (m, kind = 'info') => H()?.toast?.(m, { kind });

let bundle = null, saved = null, draft = null, baseJson = '', sel = 'model', tree = [], active = false;
let failHi = null;             // face named by a mesher failure, filled in the accent colour after "Highlight face N"
let pending = null;            // the confirm box in Details: {type:'delete'|'revert', id} or {type:'solve', mode}
let showErrs = false;          // a refused Save lists every validation error (live) until they are fixed
let srvErrors = [];            // messages from a rejected save
let saveMsg = '';              // the last Save outcome ('Saved at 14:05' or 'Not saved: ...'), shown in the status line until the draft changes
let sig = '', restored = false, uid = 0, building = null;   // building: `at` of the running STEP/faces build
const closed = new Set(), collapsedGrp = new Set();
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
const STEP = { queue: 'waiting for another run to finish', start: 'starting the solver', cad: 'building the geometry', faces: 'building the geometry', setup: 'checking the setup', mesh: 'meshing', fea: 'solving', results: 'reading the results', viz: 'drawing the result pictures' };
const stepText = (s) => (STEP[s?.step] ? STEP[s.step] + (s.level ? `, ${s.level} mesh` : '') : 'starting');
const dur = (n) => (n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60} s`);
// the server's queue_state ("queued", "stopped-in-queue", "started") says whether a run is waiting or has begun; a solve not yet started is never "Solving"
const queueState = () => M.queueStateOf(bundle?.status, bundle?.solve);
function progress() {
  const s = bundle?.solve, el = Math.round((Date.now() - new Date(s?.at).getTime()) / 1000), last = s?.took?.[s.mode];
  if (queueState() === 'queued') return M.waitText(el, s.queue);   // queued, not running
  return `Now ${stepText(s)}.${isNaN(el) ? '' : ` Running for ${dur(Math.max(0, el))}.`} ${last ? `The last solve of this kind took ${dur(last)}.` : 'A solve usually takes 1 to 20 min, longer with a finer mesh.'}`;
}
setInterval(() => { if (!busy()) return; const p = $('#fea-prog'); if (p) p.textContent = progress(); syncRibbon(); }, 1000);   // not a live region: it would be read out every second
const agent = () => !!bundle?.agent_running;
const asking = () => (bundle?.questions || []).some((q) => !q.answer && q.blocking !== false);
// why Solve is off, '' when it is allowed (Save stays on while a question waits)
// the server's block reason ("nothing has changed since the mesher failed") describes the saved setup, so it lapses once the draft is edited
// setup gaps outrank server limits: a missing support or load is what the user can fix, so it is named first and the server limit follows
// every tree "Needs attention" item (incomplete or warning, e.g. "No geometry selected (Geometry)") outranks the server limit
const setupGaps = () => (draft ? M.validate(draft).filter((x) => (x.level === 'warn' && !x.advisory) || x.incomplete).map((x) => gapText(x.msg)) : []);
// with no 3D model yet, a missing load names the brief's load it will become
const gapText = (msg) => {
  const lc = String(bundle?.brief?.load_cases || '').trim();
  return lc && noModel() && /^No load defined/.test(msg) ? `No load yet: your brief's load (${lc.length > 60 ? lc.slice(0, 59) + '…' : lc}) becomes a Force once the CAD step builds the model` : msg;
};
// Save is refused only by a finished error: an incomplete setup (no supports yet, no geometry) is a gap that blocks Solve, not Save
const isBlock = (x) => x.level === 'error' && !x.incomplete;
const blockingErrs = (d) => M.validate(d).filter(isBlock);
const sentNote = new Set();   // "part|label" of the requests this page has sent: a re-run request shows as requested
// no 3D model (no face ids) yet: supports and loads have nothing to sit on, so that is the first reason everywhere
// (the same "no geometry" rule as the Outline: no face ids AND no model properties; a solved part without face ids still has a model)
const noModel = () => !!bundle && !(H()?.faces?.()?.length || bundle.faces?.length) && !M.hasModel(bundle);
// a frame (solve_frame) has no faces: the AI sets it up and solves it, and Solve here runs solid parts only
const frame = () => M.isFrame(bundle);
const FRAME_SOLVE = 'This is a frame: your AI solves it with solve_frame (beam elements). Ask your AI to change or re-run it; Solve here runs solid parts only.';
const NO_MODEL = 'No 3D model yet: the CAD step builds it, then you pick faces for supports and loads.';
const NO_MODEL_TIP = 'Needs the 3D model: the CAD step builds it';
// the reasons Solve is off, one entry each: Details lists them once and the ribbon counts them ("+N more reasons")
// noServer: the setup gaps only (the failed-solve panel words the server's mesh limit itself)
const solveReasons = (noServer) => {
  if (agent()) return ['The agent is working on this part.'];
  if (busy()) return ['A solve is running.'];
  if (asking()) return ['Solve is off until you answer the open question.'];
  if (frame()) return [FRAME_SOLVE];
  const server = (!noServer && !dirty() && bundle?.solve?.blocked) || '';
  const rs = [document.body.classList.contains('nodata') ? NODATA : noModel() ? NO_MODEL : '', ...setupGaps().map((g) => (/[.!?]$/.test(g) ? g : g + '.')), server].filter(Boolean);
  // the reason the latest edit caused leads (e.g. "the only support is suppressed" after Suppress); reasons present on load keep their order
  const seq = gapInit ? ++gapSeq : 0; if (draft) gapInit = true;   // reasons known once the setup has loaded are the "on load" set
  [...gapSeen.keys()].forEach((r) => { if (!rs.includes(r)) gapSeen.delete(r); });   // a reason that goes and comes back counts as new
  rs.forEach((r) => { if (!gapSeen.has(r)) gapSeen.set(r, seq); });
  return rs.map((r, i) => [r, i]).sort((a, b) => gapSeen.get(b[0]) - gapSeen.get(a[0]) || a[1] - b[1]).map(([r]) => r);
};
const gapSeen = new Map(); let gapSeq = 0, gapInit = false;   // first-seen order of each Solve-off reason on this page
const solveWhy = (noServer) => solveReasons(noServer).join(' ');
// no 3D model saved at all (part.js sets body.nodata): the way to get one
const NODATA = 'No 3D model is saved for this part, so Solve is off. Use Upload STEP file in the 3D view or in Results (no STEP file? Use Make a block by size, beside it); Solve turns on once the model is built.';

/* ---------- units ---------- */
function unitOf(u) {
  if (!u) return { k: 1, u: '' };
  // the model stores tonne/mm³ and mm³; density shows in g/cm³ (as the setup form does), volume as stored with mm·MPa·N
  if (u === 'dens' || u === 'vol') {
    const ips = (H()?.unitSys?.() || 'si') !== 'si';
    if (u === 'dens') return ips ? { k: 1e9 * 0.036127292, u: 'lb/in³' } : { k: 1e9, u: 'g/cm³' };
    return ips ? { k: 1 / 25.4 ** 3, u: 'in³' } : { k: 1, u: 'mm³' };
  }
  return H()?.units?.()?.[u] || { k: 1, u: '' };
}
// the significant digits a stored number carries (1412.55 -> 6): a value shown in other units keeps that precision, never 7 made-up digits
const sigOf = (v) => { const m = String(Math.abs(Number(v))).split('e')[0].replace('.', '').replace(/^0+/, ''); return Math.max(1, Math.min(7, m.length || 1)); };
const fmt = (v, k, sig = 7) => { if (v == null || v === '' || isNaN(v)) return ''; const n = Number((v * k).toPrecision(sig)) || 0; /* || 0: never "-0" */ return Math.abs(n) >= 1e3 && Math.abs(n) < 1e21 ? n.toLocaleString('en-US', { maximumFractionDigits: 20 }) : String(n); }; // 4+ digit numbers get thousands separators everywhere; num() reads them back   // sig 4: result rows
// a read-only value shown in other units keeps its significant digits, trailing zeros included (6.600e-5 reads 0.00006600 in, not 0.000066)
const fmtRo = (v, k, sig) => (k === 1 || !sig || v == null || v === '' || isNaN(v) ? null : M.sigText(v * k, sig)) ?? fmt(v, k, sig);

/* ---------- state ---------- */
const ctx = () => ({
  props: bundle?.props, sample: !!bundle?.sample_geometry, canSwap: !!(bundle?.sample_geometry && bundle.can_upload_step), sfBrief: bundle?.brief?.sf_required, loadCases: bundle?.brief?.load_cases, solve: solveRec(), results: results(),
  fields: H()?.fields?.() || [], dirty: dirty(), solveDirty: solveDirty(), savedSetup: saved,
  facesCount: H()?.faces?.()?.length ?? bundle?.faces?.length ?? 0, faceNormal: (id) => H()?.faceNormal?.(id), frame: frame(), matingUploads: bundle?.mating_uploads,
  stale: !!H()?.stale?.() || savedStale(), setupOld: !H()?.stale?.() && (solveDirty() || savedStale()), rev: bundle?.status?.revision ?? bundle?.status?.rev, signedOff: bundle?.status?.gate === 'done',
  untrusted: !!bundle?.consistency, keptPrev: !!bundle?.kept_prev,
  matUnset: !!bundle && !bundle.brief?.material && !saved?.material && !dirty(),
});
const lsKey = () => 'fea-draft:' + part();
// true when the next visit brings the edits back (stored here, or nothing to keep)
function persist() {
  try { dirty() ? localStorage.setItem(lsKey(), J(draft)) : localStorage.removeItem(lsKey()); return true; } catch { return false; }
}
// the header draft bar: visible on every tab and at phone width whenever unsaved setup edits exist (also ones restored from an earlier visit)
let fromVisit = false;
const dirtyBar = () => `<div class="fea-dirty" role="status" data-focus-home="#featree [aria-current=&quot;true&quot;], #featree button.tn[tabindex=&quot;0&quot;]"><span>Unsaved changes</span><button type="button" class="sm primary" data-save="1"${agent() || busy() ? ' disabled' : ''}>Save</button><button type="button" class="sm" data-revert-bar="1">Discard</button></div>`;
// a number typed into Details (live, before Tab or Enter) shows the Details Save bar at once, without a redraw that would take the field's focus
function syncDetailsBar() {
  const det = $('#feadetails .fea-det'); if (!det || det.querySelector('.fea-confirm')) return;
  const cur = det.querySelector('.fea-dirty');
  if (!dirty()) { cur?.remove(); return; }
  if (!cur) det.querySelector(':scope > .fea-acts:last-child')?.insertAdjacentHTML('beforebegin', dirtyBar());
}
function syncDraftBar() {
  syncDetailsBar();
  const bar = $('#draftbar'); if (!bar) return;
  const on = dirty(); if (!on) fromVisit = false;
  bar.hidden = !on;
  if (!on) return;
  // narrow headers keep "Unsaved" (the bar's title has the full sentence) so the part title keeps its room
  $('#draftl').innerHTML = `Unsaved<span class="dl-x"> edits${fromVisit ? '<span class="dl-v"> (last visit)</span>' : ''}</span>`;
  bar.title = fromVisit ? 'Setup edits you made on an earlier visit and did not save. The results shown are for the saved setup.' : 'Setup edits not saved yet. The results shown are for the saved setup.';
  $('#draftsave').disabled = agent() || busy();
}
// Discard acts at once and offers Undo (Esc too), so it needs no confirm box
function discard() {
  const prev = draft;
  draft = M.normalize(saved || M.defaultSetup({ props: bundle.props, brief: bundle.brief }));
  matPicked = false; pending = null; changed(); renderDetails();
  // count the changed values (leaf paths that differ) so the toast says what Undo brings back
  const leaves = (o, p = '') => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => leaves(v, `${p}/${k}`)) : [[p, JSON.stringify(o)]]);
  const a = new Map(leaves(prev)), b2 = new Map(leaves(draft));
  const n = new Set([...a.keys(), ...b2.keys()].filter((k) => a.get(k) !== b2.get(k))).size;
  const t = kbToast(n ? `Discarded ${n} unsaved change${n > 1 ? 's' : ''} to the setup.` : 'Unsaved setup edits discarded.', { kind: 'info', ms: UNDO_MS,action: { label: 'Undo', fn: () => { draft = prev; changed(); renderDetails(); } } });
  // the Discard button just hid with the draft bar: focus Undo, and when the toast goes, the outline tree (never the page's first link)
  t.querySelector('button')?.focus();
  new MutationObserver((_, o) => { if (!t.isConnected) { o.disconnect(); setTimeout(treeFocus, 0); } }).observe(t.parentNode, { childList: true });
  const undoK = (e) => { if (e.key === 'Escape' && t.isConnected) { t.remove(); draft = prev; changed(); renderDetails(); } };
  addEventListener('keydown', undoK, { once: true });
}
// a control that hid after use (the draft bar's Save or Discard) hands focus to the outline's current item, never the page's first link
function treeFocus() { if (!document.activeElement || document.activeElement === document.body) ($('#featree button.tn[tabindex="0"]') || $('#featree button.tn'))?.focus(); }
$('#draftsave')?.addEventListener('click', async () => { await save(); treeFocus(); });
$('#draftdiscard')?.addEventListener('click', discard);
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
        if (s && K(JSON.parse(s)) !== baseJson) { draft = M.normalize(JSON.parse(s)); fromVisit = true; }
      } catch {}
    }
  } else if (!dirty()) take(b);
  // the Solution tree's "Out of date" reads the page's live-run flag too: a run that finishes flips it, so the tree must re-render
  const s = J([b.setup, b.solve, solveRec(), b.results, b.agent_running, asking(), b.faces?.length, dirty(), b.setup_stale, !!H()?.stale?.()]);
  const changed = s !== sig; sig = s;
  if (changed || !$('#featree').firstChild) { renderTree(); if (!$('#feadetails').contains(document.activeElement) || !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) renderDetails(); } // a focused button (Rebuild, Solve) must not freeze the pane
  // a finished solve writes new results: the viewer and the results panel reload with them
  const nowBusy = busy();
  if (wasBusy && !nowBusy) { H()?.refresh?.(); const t0 = atMs(b.solve?.at); if (Number.isFinite(t0)) rememberSolve((atMs(b.solve?.end) || Date.now()) - t0); }
  wasBusy = nowBusy;
  // the same lead tops the always-visible Details (results) pane, so a failure or a low SF shows on load without a click
  const L = $('#reslead'); if (L) { const h = leadHtml(); if (L.dataset.h !== h) { L.innerHTML = h; L.dataset.h = h; } }
  // phones: the failed-solve lead is repeated right under the header, as a jump to Details (part.css shows it at <= 600 px only)
  const mf = $('#mobfail'), fl = L?.querySelector('.fea-fail .fea-lead');
  if (mf) { mf.hidden = !fl; if (fl) mf.textContent = `${fl.textContent.trim()} See why`; }
  syncRibbon();
  H()?.setPreviewSetup?.(dirty() ? draft : null);
  H()?.setSetupStale?.(oldKind());
  syncDraftBar();
}
const oldKind = () => (solveDirty() ? 'draft' : savedStale() ? 'saved' : '');
let wasBusy = false;

/* ---------- tree ---------- */
const STATE = { empty: 'Not set up', preset: 'Preset, not saved: Save the setup to use it', nogeo: 'Waiting for geometry: no 3D model saved yet', ok: 'Complete', warn: 'Input missing or needs attention', error: 'Error', solved: 'Solved', resfail: 'Solved, result failed: below the required value', sample: 'Sample bar solved, not your part', untrusted: 'Untrusted: the two stresses of the last run disagree, re-run needed', running: 'Solving', queued: 'Queued behind another part\'s run: it starts when that run ends', stale: 'Out of date, solve again', failed: 'Solve failed', refused: 'Run refused before any solve: the mesh is over the node limit (see Mesh)', na: 'Not available', notsolved: 'Not solved', noteval: 'Not evaluated: added after the last solve, the next solve evaluates it', suppressed: 'Suppressed: left out of the solve and the saved setup' };
// plain-word hover text for tree nodes (insert kinds use M.PLAIN), for users who do not know the Ansys terms
const GLOSS = {
  model: 'Everything the solver needs: geometry, material, mesh and the analysis', geometry: 'The part and any mating parts, as imported from CAD',
  material: 'Stiffness, density and strength the solver uses', ns: 'Named groups of faces. Supports and loads point at them.',
  connections: 'How touching bodies are joined: bonded, contact, bolt or pin', mesh: 'Splits the part into small elements. Finer is more accurate but slower.',
  analysis: 'The load case: supports, loads and solve settings', settings: 'Solver settings and load steps', solution: 'What the solve produces: stresses, deflections and checks',
  solinfo: 'Solver log and run status', criteria: 'Strength margin: yield stress divided by peak stress', fatigue: 'Life under repeated loading',
  convergence: 'Whether a finer mesh still changes the answer', 'probe/vm_max': 'Verdict stress: the peak von Mises stress (MPa) outside excluded zones, compared with yield',
  'probe/umax': 'Largest displacement anywhere on the part (mm)',
};
function flat(ns, out = new Map(), parent = null) { for (const n of ns) { out.set(n.id, { n, parent }); if (n.children) flat(n.children, out, n.id); } return out; }
let nodeMap = new Map();
function nodeHtml(n, depth = 1) {
  // a support row names the faces it holds, so "Complete" does not leave you guessing which
  const held = /^(bc|load)\/|^step\/\d+\/load\//.test(n.id) ? (M.details(draft, n.id, ctx())?.groups || []).flatMap((x) => x.rows).filter((r) => r.type === 'scope' || r.type === 'faces').flatMap((r) => facesOf(r.value)) : [];
  const on = !held.length ? '' : held.length === 1 ? `Face ${held[0]}` : `${held.length} faces`;
  // results out of date while Solve is blocked: never "solve again"
  const why = (n.state === 'stale' && (noModel() || setupGaps().length) ? 'Out of date · fix the setup first (see Static Structural)' : n.solve && n.state === 'empty' ? 'Not solved yet' : STATE[n.state] || n.state) + (n.msg && (n.state === 'warn' || n.state === 'error') ? ': ' + n.msg : '');
  const st = n.state ? `<b class="tst tst-${n.state === 'notsolved' || n.state === 'noteval' ? 'na' : n.state}" role="img" aria-label="${esc(why)}" title="${esc(why)}"></b>` : '';
  const g = GLOSS[n.id] || M.PLAIN[n.icon];
  const exp = n.children?.length ? ` aria-expanded="${closed.has(n.id) ? 'false' : 'true'}"` : '';
  const btn = `<button type="button" class="tn" role="treeitem" tabindex="-1" aria-level="${depth}"${exp} data-fea="${esc(n.id)}"${n.res ? ' data-res' : ''}${g ? ` title="${esc(g)}"` : ''}><svg class="ti ti-${esc(n.icon || 'info')}" aria-hidden="true"><use href="#i-${esc(n.icon || 'info')}"/></svg><span>${esc(n.label)}${n.state === 'suppressed' ? ' (suppressed)' : ''}${on ? ` (${esc(on)})` : ''}</span>${st}</button>`;
  if (!n.children?.length) return btn;
  // the disclosure is its own summary: a button inside summary is a nested interactive control (axe)
  return `<details role="group"${closed.has(n.id) ? '' : ' open'} data-fid="${esc(n.id)}"><summary class="tn-caret" tabindex="-1" aria-label="Show or hide ${esc(n.label)}"></summary><div class="tn-row">${btn}</div>${n.children.map((c) => nodeHtml(c, depth + 1)).join('')}</details>`;
}
function renderTree() {
  if (!draft) return;
  tree = M.buildTree(draft, ctx());
  const prev = nodeMap;
  nodeMap = flat(tree);
  // the selected node left the tree (Discard or Undo removed it): select its nearest remaining parent, so Details never shows a dead id
  if (prev.has(sel) && !nodeMap.has(sel)) { let p = prev.get(sel).parent; while (p && !nodeMap.has(p)) p = prev.get(p)?.parent; sel = p || tree[0]?.id || 'model'; }
  // unchanged HTML is left alone: replacing the buttons between mousedown and mouseup (a blur-triggered edit) swallows the click
  const h = tree.map((n) => nodeHtml(n)).join(''), el = $('#featree');
  if (el.dataset.h !== h) { el.innerHTML = h; el.dataset.h = h; }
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
function select(id, { focus = false } = {}) {
  if (!nodeMap.has(id)) id = 'model';
  // a 3D pick made for another item is not this item's: picking another tree node drops it, so Details and the 3D badge
  // describe only the item's own Geometry (its saved faces stay highlighted by showScope)
  if (id !== sel) { failHi = null; clearNotices(); H()?.setSelection?.([]); }   // the failed-face highlight and item notices last until another tree node is picked
  for (let p = nodeMap.get(id)?.parent; p; p = nodeMap.get(p)?.parent) closed.delete(p);   // open the branch so the node is on screen
  sel = id; active = true;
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
$('#featree')?.addEventListener('click', (e) => { const b = e.target.closest('[data-fea]'); if (b) { pending = null; select(b.dataset.fea); } });
$('#featree')?.addEventListener('focusin', (e) => { const b = e.target.closest?.('button.tn'); if (b) roving(b); });
$('#featree')?.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.fid) { d.open ? closed.delete(d.dataset.fid) : closed.add(d.dataset.fid); d.querySelector(':scope > .tn-row > .tn')?.setAttribute('aria-expanded', String(d.open)); } }, true);
$('#featree')?.addEventListener('keydown', (e) => {
  const b = e.target.closest('[data-fea]'); if (!b) return;
  const vis = $$('#featree button.tn').filter((x) => x.offsetParent);
  const i = vis.indexOf(b), id = b.dataset.fea, det = b.closest('.tn-row')?.parentElement;
  if (e.key === 'ArrowDown') vis[i + 1]?.focus();
  else if (e.key === 'ArrowUp') vis[i - 1]?.focus();
  else if (e.key === 'Home') vis[0]?.focus();
  else if (e.key === 'End') vis[vis.length - 1]?.focus();
  else if (e.key === 'ArrowLeft') { if (det?.open) det.open = false; else $(`#featree [data-fea="${CSS.escape(nodeMap.get(id)?.parent || '')}"]`)?.focus(); }
  else if (e.key === 'ArrowRight') { if (det) { if (!det.open) det.open = true; else vis[i + 1]?.focus(); } }   // a leaf has nothing to open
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
    items.push(`<button type="button" role="menuitem" tabindex="-1" data-mi="insert:${esc(it.kind)}">${esc(it.label)}</button>`);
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
function changed() { saveMsg = ''; persist(); renderTree(); syncRibbon(); H()?.setPreviewSetup?.(dirty() ? draft : null); H()?.setSetupStale?.(oldKind()); syncDraftBar(); }
function commit(next) {
  draft = next;
  const a = document.activeElement;
  const f = a?.closest?.('#feadetails') ? { k: a.dataset.k, ax: a.dataset.ax } : null;
  changed(); renderDetails(f); showScope();
}
// the faces a tree item is scoped to (its Scope / Faces rows)
const scopeFaces = (id) => (id ? (M.details(draft, id, ctx())?.groups || []).flatMap((g) => g.rows).filter((r) => r.type === 'scope' || r.type === 'faces').flatMap((r) => facesOf(r.value)) : []);
function insert(kind, ids) {
  let faces = ids ?? H()?.selection?.() ?? [];
  // faces still picked for the selected item (a Force on face 5) are that item's, not a new probe's
  if (M.startsUnscoped(kind) && ids == null && faces.length && J([...scopeFaces(sel)].sort()) === J([...faces].sort())) faces = [];
  const wasPlain = kind === 'step' && !draft.steps && (draft.loads || []).length;
  const r = M.insert(draft, kind, { faces, nodeId: sel, loadCases: bundle?.brief?.load_cases });
  draft = r.setup; changed(); select(r.nodeId);
  if (r.existing) toast(`Face${faces.length > 1 ? 's' : ''} ${faces.join(', ')} already ${faces.length > 1 ? 'have' : 'has'} a Fixed Support: selected it instead of adding a second one.`, 'info');
  else if (wasPlain) toast('Load steps on: the existing loads moved into Step 1, and a new step was added.');
  if (kind === 'named_selection' && faces.length) toast(`Named Selection made from the ${faces.length} face${faces.length > 1 ? 's' : ''} selected in the 3D view. Change its Type for a box, plane or cylinder.`);
  else if (!ctx().facesCount && kind !== 'mating_part') toast(document.body.classList.contains('nodata') ? `${r.nodeId.startsWith('bc/') ? 'Support' : 'Item'} added, but it applies to no faces yet: it is waiting for a 3D model. Upload a STEP file (or make a block by size in the 3D view), then pick its faces.` : NO_MODEL, 'info');
  else if (!faces.length && !['probe', 'step', 'mating_part'].includes(kind)) toast('Click a face on the model in the 3D view to fill Geometry, or tick it in the list under Details.', 'info');
}
function facesOf(v) {
  if (Array.isArray(v) && v.every((x) => Number.isInteger(x))) return v;
  if (v && typeof v === 'object' && Array.isArray(v.faces)) return v.faces;
  if (typeof v === 'string') { const r = draft?.regions?.[v]; if (r?.faces) return r.faces; }
  return [];
}
const COLOR = { bc: '#3b82f6', load: '#ef4444', conn: '#a855f7', mesh: '#14b8a6', ns: '#eab308' };
function showScope() {
  if (failHi != null) return H()?.showScope?.([failHi], getComputedStyle(document.body).getPropertyValue('--accent-solid').trim() || '#e85d04');
  if (!draft) return;
  const d = M.details(draft, sel, ctx());
  const vals = (d?.groups || []).flatMap((g) => g.rows).filter((r) => r.type === 'scope' || r.type === 'faces').map((r) => r.value);
  if (sel.startsWith('ns/')) vals.push(sel.slice(3));   // a Named Selection node shows its own region
  const ids = vals.flatMap(facesOf), bb = bundle?.props?.bbox, diag = bb ? Math.hypot(...bb[1].map((x, i) => x - bb[0][i])) : 0;
  // geometric regions (plane, box, cylinder, and/or/not): highlight the triangles inside them, as the engine selects nodes
  const preds = vals.filter((v) => v && v !== 'ALL' && !facesOf(v).length && (typeof v === 'string' ? draft.regions?.[v] : typeof v === 'object' && !Array.isArray(v))).map((v) => M.regionPred(v, draft.regions, diag));
  const p = sel.split('/'), k = p.includes('load') ? 'load' : p[0];
  H()?.showScope?.(ids, COLOR[k] || '#3b82f6', preds.length ? (q) => preds.some((f) => f(q)) : null);
}
function act(id) {
  if (id === 'duplicate') { const r = M.duplicate(draft, sel); draft = r.setup; changed(); select(r.nodeId); }
  else if (id === 'suppress') { draft = M.setSuppressed(draft, sel, !M.getItem(draft, sel)?.suppressed).setup; changed(); showErrs = blockingErrs(draft).length > 0; renderDetails(); }
  else if (id === 'delete') askDelete();
  else if (id === 'add-def') { draft = M.addDef(draft, sel).setup; changed(); renderDetails(); }
  else if (id === 'add-step') insert('step');
  else if (id === 'rebuild-faces') post(`/api/parts/${encodeURIComponent(part())}/export-step`, {}).then((r) => { building = r?.at ?? true; toast('Building geometry…'); H()?.refresh?.(); }).catch((e) => toast(e.message, 'error'));
  else if (id === 'swap-step') document.getElementById('swapstep').click();   // same confirm and file picker as the header button
  else if (id === 'make-block') document.getElementById('fea-block-btn').click();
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
async function save() {
  if (!dirty() && saved) { toast('Nothing to save'); return true; }
  const errs = blockingErrs(draft);
  if (errs.length) { showErrs = true; saveMsg = `Not saved: ${errs[0].msg}`; select(errs[0].nodeId); renderDetails(); syncRibbon(); toast(`Cannot save: ${errs.length} error${errs.length > 1 ? 's' : ''}. ${errs[0].msg}${errs.length > 1 ? ' (all listed in Details; click one to jump)' : ''}`, 'error'); return false; }
  // one toast per save: a setup without a load saves with the warning in the same line, so two toasts never stack on each other
  const noLoad = !(draft.loads || []).length && !(draft.steps || []).length;
  try {
    const r = await fetch(`/api/parts/${encodeURIComponent(part())}/setup`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: J({ setup: M.toEngine(draft), check_only: false, ...(K(M.toEngine(draft)) !== K(draft) ? { ui: draft } : {}) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      srvErrors = (j.errors || [j.error || 'Save failed (' + r.status + ')']).map((x) => (typeof x === 'string' ? x : x.msg || x.message || J(x)));
      saveMsg = `Not saved: ${srvErrors[0]}`; syncRibbon();
      select('solinfo'); toast(srvErrors[0], 'error'); return false;
    }
  } catch (e) { saveMsg = `Not saved: ${e.message}`; syncRibbon(); toast(e.message, 'error'); return false; }
  srvErrors = []; showErrs = false; saved = draft; baseJson = K(draft); matPicked = false; persist();
  if (noLoad) toast('Setup saved. No load is set: the solve would have nothing pushing on the part.', 'info'); else toast('Setup saved', 'success');
  H()?.refresh?.();
  changed(); saveMsg = `Saved at ${new Date().toTimeString().slice(0, 5)}`; renderDetails(); syncRibbon();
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
// a solve spends a run, so a small confirm opens at the button that asked: Cancel is focused, Esc or a click elsewhere cancels
let solvePop = null;
function closeSolvePop() {
  if (!solvePop) return;
  removeEventListener('pointerdown', solvePop.off, true); removeEventListener('keydown', solvePop.esc, true);
  solvePop.pop.remove(); solvePop = null;
}
function askSolve(mode, from = document.activeElement) {
  if (solveWhy()) return;
  closeSolvePop();
  if (!from || from === document.body || !from.isConnected) from = $('#fea-solve-btn');
  const pop = document.createElement('div');
  pop.className = 'fea-confirm ask solvepop'; pop.setAttribute('role', 'alertdialog'); pop.setAttribute('aria-label', 'Confirm solve');
  // what is wrong with this run goes first: a solve of the sample bar does not check the user's part
  const pre = ctx().sample ? 'This solves the SAMPLE BAR, not your part: the result will not describe your design. ' : '';
  pop.innerHTML = `<span>${esc(pre + `${dirty() ? 'Save the setup and start' : 'Start'} ${mode === 'coarse' ? 'a quick solve on a coarse mesh' : 'the full solve'}?`)}</span><button type="button" class="sm primary" data-y>Solve</button><button type="button" class="sm" data-n>Cancel</button>`;
  document.body.append(pop);
  const r = from?.getBoundingClientRect();
  if (r?.width) { pop.style.top = `${Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8)}px`; pop.style.left = `${Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8))}px`; }
  const done = (ok) => { closeSolvePop(); if (ok) solve(mode); else if (from?.isConnected) from.focus(); };
  pop.querySelector('[data-y]').onclick = () => done(true);
  pop.querySelector('[data-n]').onclick = () => done(false);
  solvePop = { pop, off: (e) => { if (!pop.contains(e.target)) done(false); }, esc: (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(false); } } };
  addEventListener('pointerdown', solvePop.off, true); addEventListener('keydown', solvePop.esc, true);
  pop.querySelector('[data-n]').focus();   // a run takes minutes of this PC: Enter cancels, the run needs a deliberate click or Tab
}
// a Solve placed next to an out-of-date notice (part.js renderResults): same confirm and block reason as the ribbon Solve
document.addEventListener('click', (e) => { if (e.target.closest?.('[data-go-setup]')) { select('analysis', { focus: true }); return; } if (e.target.closest?.('[data-go-solinfo]')) { select('solinfo', { focus: true }); return; } const b = e.target.closest?.('[data-solve-now]'); if (!b) return; const why = solveWhy(); if (why) toast(why); else askSolve('full', b); });
// the failure in plain words plus the part id, for pasting into the user's own AI
async function copyForAi() {
  const s = bundle?.solve; if (!s) return;
  const f = failInfo(s);
  // the lead uses the same words as the console (fea-model.js): a refused run is not a failed solve
  const head = M.solveErrWord(s) === M.REFUSED_WORD ? `${M.REFUSED_WORD} for part "${part()}".` : `The FEA solve failed for part "${part()}".`;
  const text = `${head} ${f.why} ${f.next}${f.m ? `\nSolver message: ${f.m}` : ''}`;
  try { await navigator.clipboard.writeText(text); toast('Copied the failure for your AI', 'success'); }
  catch { toast('Could not copy. Select the solver message below and copy it by hand.', 'error'); }
}
async function solve(mode) {
  if (dirty() && !(await save())) return;
  try {
    await post(`/api/parts/${encodeURIComponent(part())}/solve`, { mode }); saveMsg = ''; toast(mode === 'coarse' ? 'Quick solve started' : 'Solve started', 'success');
    await H()?.refresh?.(); select('solinfo');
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
function applyState(ids, saved) {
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
// 'Face 6' alone says nothing: describe the saved and the picked faces under the Geometry row
const faceLines = (ids) => ids.slice(0, 6).map((f) => [f, H()?.faceWhere?.(f)]).filter(([, w]) => w).map(([f, w]) => `<span class="fdg-hint">Face ${esc(f)}: ${esc(w)}</span>`).join('') + (ids.length > 6 ? `<span class="fdg-hint">and ${ids.length - 6} more</span>` : '') + endHint(ids);
// under the Geometry checklist each picked face is already named there, so only the hint is repeated
const faceNotes = (ids, listed) => (listed ? endHint(ids) : faceLines(ids));
// a click on a long part usually lands on a side face: say so on a Fixed Support, and name the end faces
function endHint(ids) {
  if (!ids.length || nodeMap.get(sel)?.n.icon !== 'fixed') return '';
  // a bore is a curved face, a pin or bolt seat: a valid hold, so no advice to swap it for an end face
  const picked = (H()?.faceList?.() || []).filter((f) => ids.includes(f.id));
  if (picked.length && picked.every((f) => f.curved === true))
    return '<span class="fdg-hint" role="status">A curved face holds the part like a pin or bolt through a bore: it holds only what is picked.</span>';
  // an end face that carries a load is never offered as the face to hold
  const loaded = new Set([...(draft?.loads || []), ...(draft?.steps || []).flatMap((x) => x?.loads || [])].flatMap((l) => facesOf(l?.region)));
  const ends = (H()?.faceList?.() || []).filter((f) => f.end != null);
  if (!ends.length || ends.some((f) => ids.includes(f.id))) return '';
  const free = ends.filter((f) => !loaded.has(f.id));
  if (!free.length) return '';
  const names = free.map((f) => `Face ${f.id} (${f.end})`).join(' or ');
  return `<span class="fdg-hint" role="status">${ids.length > 1 ? 'None of these is an end face' : 'This is not an end face'}: the support holds only what is picked. To hold the part by one end, pick ${esc(names)} instead.</span>`;
}
const withPicked = (saved) => [...new Set([...saved, ...(H()?.selection?.() || [])])];
// pick by name, so a face does not need a hit in the 3D view; the ticks always show the saved Geometry, and a tick saves at once
function facePicker(label, on) {
  const list = H()?.faceList?.() || [];
  if (!list.length) return '';
  return `<span class="fdg-hint">Pick faces one of two ways:</span><span class="fdg-hint">• Tick them in this list. Each tick applies at once.</span><span class="fdg-hint">• Or click in the 3D view. The first face applies at once. If you change the picked faces after that (Ctrl-click adds one), press Apply.</span><span class="fdg-faces" role="group" data-pickface aria-label="${label}: pick faces from a list">${list.map((f) => `<label><input type="checkbox" value="${f.id}"${on.includes(f.id) ? ' checked' : ''}>Face ${f.id}: ${esc(f.where)}</label>`).join('')}</span>`
    + (window.__sample ? '<span class="fdg-hint">These are faces of the sample bar. For your own part, use “Replace with your STEP file” at the top.</span>' : '');
}
// an empty Geometry row's warning says how to fill it, with both routes: it is the first thing read on a new load or support
const fixHint = (m) => (ctx().facesCount && m.msg.startsWith('No geometry selected') ? '. Click a face on the model in the 3D view, or tick it in the Geometry list below: the first face applies at once.' : '');
// a Fixed Support just added has had no chance to get a face yet: show the next step, not a fault
const detMsg = (m) => (ctx().facesCount && m.msg.startsWith('No geometry selected') && nodeMap.get(sel)?.n.icon === 'fixed'
  ? ['', 'Next step: pick the face to hold. Click it on the model in the 3D view, or tick it in the Geometry list below: it applies at once.']
  : [m.level, (m.level === 'error' && !m.incomplete ? 'Error: ' : 'Needs attention: ') + m.msg + fixHint(m)]);
function editor(r, id) {
  const k = esc(r.key), ro = r.readonly ? ' disabled' : '', lab = esc(r.label);
  const u = unitOf(r.unit), suf = u.u ? `<span class="fdg-u">${esc(u.u)}</span>` : '';
  switch (r.type) {
    case 'num': case 'int': {
      // a converted value shows 4 significant figures (72.95 ksi, not 72.95398); the stored value keeps full precision until edited
      const v = r.type === 'int' ? (typeof r.value === 'number' ? fmt(r.value, 1, 21) : r.value) : fmt(r.value, u.k, u.k !== 1 ? 4 : 7);
      return `<input id="${id}" type="text" inputmode="${r.type === 'int' ? 'numeric' : 'decimal'}" data-k="${k}" data-t="${r.type}" value="${esc(v)}" aria-label="${lab}"${r.placeholder ? ` placeholder="${esc(r.placeholder)}"` : ''}${ro}>${suf}`;
    }
    case 'vec3': {
      const v = r.value || [];
      // a result vector is text that wraps: fixed-width inputs cut "-6000" to "-60("
      // solver round-off (-1.4e-9 next to -5000) reads as 0, as the report prints it
      // the unit is in the row's name (renderDetails), so it cannot be missed
      const big = Math.max(...v.map((x) => Math.abs(Number(x)) || 0)), cl = (x) => (Math.abs(x) < big * 1e-6 ? 0 : x);
      if (r.readonly) return '<span class="fdg-vec fdg-vec-ro">' + ['X', 'Y', 'Z'].map((a, i) => `<span class="fdg-ax"><b>${a}</b>${esc(fmtRo(cl(v[i]), u.k, r.sig ?? (u.k !== 1 && typeof v[i] === 'number' ? sigOf(v[i]) : undefined)))}</span>`).join('') + '</span>';
      // each component carries its axis letter
      return '<span class="fdg-vec">' + ['X', 'Y', 'Z'].map((a, i) => `<label class="fdg-ax"><b>${a}</b><input type="text" inputmode="decimal" data-k="${k}" data-t="vec3" data-ax="${i}" value="${esc(fmt(v[i], u.k, r.sig))}" aria-label="${lab} ${a}" title="${a}"${ro}></label>`).join('') + '</span>';
    }
    case 'select': {
      const os = optList(r.options);
      return `<select id="${id}" data-k="${k}" data-t="select" aria-label="${lab}"${ro}>` + os.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(r.value ?? '') ? ' selected' : ''}>${esc(o.label)}</option>`).join('') + '</select>';
    }
    case 'bool': return `<input id="${id}" type="checkbox" data-k="${k}" data-t="bool"${r.value ? ' checked' : ''} aria-label="${lab}"${ro}>`;
    case 'dofs': {
      const os = optList(r.options), v = Array.isArray(r.value) ? r.value : [];
      return '<span class="fdg-dofs">' + os.map((o, i) => `<label><input type="checkbox" data-k="${k}" data-t="dofs" data-ax="${i}"${v.includes(o.value) ? ' checked' : ''}${ro}>${esc(o.label)}</label>`).join('') + '</span>';
    }
    case 'faces': case 'scope': {
      const sc = r.type === 'faces' ? facesOf(r.value).map((f) => 'Face ' + f).join(', ') : M.scopeText(r.value, draft);
      const saved = facesOf(r.value), ap = applyState(H()?.selection?.() || [], saved);
      let h = `<span class="fdg-scope" title="${esc(sc)}">${esc(sc || 'No selection')}</span><button type="button" class="sm" data-apply="${k}" data-t="${r.type}"${ap.hidden ? ' hidden' : ''}${ap.disabled ? ' disabled' : ''} title="${ap.title}">${ap.textContent}</button><span class="fdg-applied" role="status"${ap.hidden ? '' : ' hidden'}>${ap.note}</span>`;
      if (r.type === 'scope' && r.options?.length) {
        h += `<select data-k="${k}" data-t="nsel" aria-label="${lab} named selection"><option value="">Named Selection…</option>` + r.options.map((o) => `<option${o === r.value ? ' selected' : ''}>${esc(o)}</option>`).join('') + '</select>';
      }
      // a scope on a mating part's region: the pick list holds the Part's faces only, so it is not offered there
      const rv = typeof r.value === 'string' ? draft?.regions?.[r.value] : r.value, body = rv && typeof rv === 'object' ? rv.body : null;
      if (body && body !== 'PART') return h + `<p class="fea-plain">${esc(typeof r.value === 'string' ? r.value : 'This region')} is on ${body === '*' ? 'every body' : `mating part ${esc(body)}`}. The face list here covers the Part only, so faces are not picked here: choose a Named Selection, or ask your AI (inspect_part with body=${esc(body === '*' ? 'NAME' : body)} lists its faces).</p>`;
      const picker = facePicker(lab, saved);
      return h + picker + `<span data-faces="${esc(saved.join(','))}"${picker ? ' data-listed="1"' : ''}>${faceNotes(withPicked(saved), !!picker)}</span>`;
    }
    // a shown label (Probes) reads plain words; the stored value (engine ids) stays in the title
    case 'text': return `<input id="${id}" type="text" data-k="${k}" data-t="text" value="${esc(r.shown ?? r.value)}" aria-label="${lab}"${r.placeholder ? ` placeholder="${esc(r.placeholder)}"` : ''}${r.shown != null ? ` title="${esc(r.value)}"` : ''}${ro}>`;
    default: {
      const v = typeof r.value === 'number' ? fmtRo(r.value, u.k, r.sig ?? (u.k !== 1 ? sigOf(r.value) : undefined)) : r.value;
      return `<span class="fdg-ro">${esc(v)}</span>${suf ? ' ' + suf : ''}`; // "13.04 MPa", not "13.04MPa"
    }
  }
}
// a failed solve in plain words: the reason, the next step, the face to look at, and the solver's own message
function failInfo(s) {
  const m = s.msg || '', bug = /^Engine error|\[engine\] unexpected failure/i.test(m), mesh = !bug && /mesh|self-intersect/i.test(m), face = (m.match(/surface (\d+)/) || [])[1];
  // any other error quotes the solver's own first error line, so the box names a cause
  const lines = m.split(/\r?\n/).map((l) => l.trim()).filter(Boolean), first = (lines.find((l) => /error|fail|cannot|could not|not found|missing|invalid/i.test(l)) || lines[0] || '').replace(/[.:\s]+$/, '');
  // an engine crash is our bug: no geometry or setup advice for it
  if (bug) return { m, face: null, bug: true, why: 'The engine stopped with an internal error, a bug on our side: your geometry and setup are not the cause.', next: 'Solving again gives the same error until it is fixed; Copy for your AI to report it.' };
  // over the account's node limit is a mesh-size choice: no CAD-face advice (fea-model.js nodeLimit, the home row's words too)
  const lim = M.nodeLimit(s);
  if (lim) return { m, face: null, limit: true, lead: lim.lead, why: lim.why, next: lim.next };
  const why = mesh ? `The mesher could not build a mesh${face ? `: face ${face} crosses itself` : ''}.` : first ? `The solver reported: "${first.length > 160 ? first.slice(0, 157) + '…' : first}".` : 'The solver stopped without a message.'; // "face" everywhere (the engine says "surface")
  // a server or infrastructure failure is not a setup fault: no setup repair is offered for it (the message names the server, not a setting)
  const infra = !mesh && /restart|killed|timed? ?out|out of memory|memory|connection|infrastructure|network|crash|shut ?down/i.test(m);
  const next = mesh ? `Ask your AI to fix${face ? ` face ${face}` : ' the faces'} (Copy for your AI).` : infra ? 'Nothing in your setup caused this: solve again.' : 'Fix the setup item the message names, then solve again; if it names nothing in the setup, Copy for your AI.';
  const noAi = mesh ? `No AI yet? Fix${face ? ` face ${face}` : ' the faces'} in your CAD. The console can't upload a STEP yet, so your AI loads the new one when it connects.` : '';
  return { m, face, mesh, why, next, noAi };
}
// the agent's fix for a low SF: its cause and the advice after ';' in its status message, else a generic next step
function suggestion() {
  // only a status set at the report gate or later is about the result; an analysis-gate message ("Submitting ... run") is progress, never a suggestion
  const st = bundle?.status || {}, tip = ['report', 'optimize', 'done'].includes(st.gate) ? String(st.msg || '').split(';').slice(1).join(';').trim() : '';
  const t = [st.cause, tip && `Agent's suggestion: ${tip[0].toUpperCase()}${tip.slice(1)}.`].filter(Boolean).join(' ');
  return t || M.failAdvice(results(), bundle?.dfm, bundle?.setup);  // what failed decides the advice; its copy lives in fea-model.js
}
// a solve's start or end in ms: the model stores seconds, ms or an ISO string
const atMs = (v) => (typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : v == null ? NaN : Date.parse(v));
// this part's last solve durations (s), kept per browser: they give the progress bar its estimate
const DUR = () => 'fea-solve-secs:' + part();
function solveSecs() { try { return JSON.parse(localStorage.getItem(DUR()) || '[]').filter((x) => x > 0).slice(-5); } catch { return []; } }
function rememberSolve(ms) { try { if (ms > 0) localStorage.setItem(DUR(), JSON.stringify([...solveSecs(), Math.round(ms / 1000)].slice(-5))); } catch {} }
const fmtDur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
const fix2 = (x) => (typeof x === 'number' ? String(+x.toFixed(2)) : '?');
// top-of-Details lead blocks: a running solve, a failed solve (reason, next step, the face to look at), or a safety factor below the required one
function leadHtml() {
  const s = bundle?.solve, st = bundle?.status, sf = results()?.sf;
  if (busy() && queueState() !== 'stopped-in-queue') {
    const t0 = atMs(s?.at), a = Number.isFinite(t0) ? new Date(t0) : null, el = Date.now() - t0, ok = Number.isFinite(el);
    // one estimate with the header bar: the server's (bundle.solve.estimate_s), else the mean of this part's last solves, else none.
    // part.js updates this text and bar every poll tick, so both read the same elapsed time; the bar stops at 95 % until the run ends
    const hist = solveSecs(), est = (Number(s?.estimate_s) > 0 ? Number(s.estimate_s) : hist.length ? hist.reduce((x, y) => x + y, 0) / hist.length : 0) * 1000;
    if (queueState() === 'queued') return `<div class="fea-prog" role="status"><span>${esc(M.queuedText(ok ? el / 1000 : 0, s?.queue || st?.queue))}</span><progress aria-label="Queued" max="100"></progress></div>`;   // waiting for another part's run, not solving
    return `<div class="fea-prog" role="status"><span>Solving${a ? ` (started ${a.toTimeString().slice(0, 5)})` : ''}${ok ? `, ${fmtDur(el)}${est ? (el > est ? `, taking longer than the usual ${fmtDur(est)}` : ` of about ${fmtDur(est)}`) : ''}` : ''}. Results appear here when it finishes.</span><progress aria-label="Solving" max="100"${ok && est && el <= est ?` value="${Math.min(95, Math.round((el / est) * 100))}"` : ''}></progress></div>`;
  }
  // the report's two stresses disagree: the SF is not trusted, so no design change is suggested until a re-run
  const cons = bundle?.consistency;
  if (cons?.ok === false) {
    // the Details line's number: convert once from the stored MPa, round once to 4 significant figures, thousands separated (part.js fmt)
    const st = (mpa) => (typeof mpa === 'number' ? window.feaHost.fmtU(mpa, 'stress') : '?');
    return `<div class="fea-below fea-incons" role="alert"><p class="fea-lead">Inconsistent run: verdict stress ${esc(st(cons.verdict_mpa))} vs results ${esc(st(cons.results_mpa))}. Re-run before changing the design.</p>` +
      (noteTimer && holdLabel === 'Re-run request' ? '<button type="button" class="sm primary" data-rerun="1" data-holding="Re-run request">Sending… · Undo</button>' : rqNote() || sentNote.has(`${part()}|Re-run request`) ? `<button type="button" class="sm primary" data-rerun="1" aria-disabled="true">Re-run requested</button>${rqNote() ? ` <button type="button" class="sm" data-rerun-withdraw="${esc(rqNote().id)}">Withdraw</button>` : ''}` : `<button type="button" class="sm primary" data-rerun="1">Ask agent to re-run</button>`) + `</div>`;
  }
  if (sf && sf.pass === false && typeof sf.value === 'number' && typeof sf.required === 'number') {
    const sugg = suggestion();
    return `<div class="fea-below" role="alert"><p class="fea-lead">Below SF ${esc(+sf.value.toFixed(2))} / ${esc(sf.required)} required</p><p class="fea-why">${esc(sugg)}</p>` +
      `<button type="button" class="sm primary" data-change-req="1">Send as change request</button></div>`;
  }
  if (s?.state === 'failed') {
    const f = failInfo(s), { m, face, mesh, why, next, noAi } = f, off = solveWhy(), gaps = solveWhy(true);
    // a mesh failure is repeated by the server's block text, so the reason is worded once here (the same geometry fix is the Next step)
    const offText = mesh && !gaps && off ? `Solving again fails the same way until ${face ? `face ${face}` : 'the faces'} changes.` : off;
    return `<div class="fea-fail" role="alert"><p class="fea-lead">${esc(f.lead || 'Solve failed.')} ${esc(why)}</p>${mesh ? '<p class="fea-why">A geometry problem; mesh settings can\'t fix it.</p>' : ''}<p class="fea-why">Next: ${esc(next)}</p>${noAi ? `<p class="fea-why">${esc(noAi)}</p>` : ''}` +
      // results still on screen belong to an earlier run: say which
      (results() ? `<p class="fea-why">Showing the last good run${bundle?.results_at ? `, ${esc(new Date(bundle.results_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}` : ''}: this solve changed no results.</p>` : '') +
      `<div class="fea-acts">${face ? `<button type="button" class="sm primary" data-fail-face="${esc(face)}">Highlight face ${esc(face)}</button>` : ''}` +
      (sel !== 'solinfo' ? '<button type="button" class="sm" data-go-solinfo="1">Show Solution Information</button>' : '') +
      `<button type="button" class="sm" data-fail-again="1"${offText ? ` disabled title="${esc(offText)}" aria-describedby="fea-fail-why"` : ''}>Solve again</button>` +
      `<button type="button" class="sm" data-copy-ai="1">Copy for your AI</button></div>` +
      (offText ? `<p class="fea-why fea-blocked" id="fea-fail-why">${esc(offText)}</p>` : '') +
      `<details class="fea-raw"><summary>Show solver message</summary><small>${esc(m)}</small></details></div>`;
  }
  if (st?.state === 'failed' && st.msg) return `<div class="fea-fail" role="alert"><p class="fea-lead">${esc(st.msg)}</p>${st.cause ? `<p class="fea-why">${esc(st.cause)}</p>` : ''}</div>`;
  return '';
}
// Solution and every node under it keep the solve's lead (failure reason, low SF) at the top of Details
const inSolution = (id) => { for (let p = id; p; p = nodeMap.get(p)?.parent) if (p === 'solution') return true; return false; };
function renderDetails(focus) {
  const el = $('#feadetails'); if (!el || !draft) return;
  const d = M.details(draft, sel, ctx());
  if (!d) { el.innerHTML = ''; return; }
  // while the error block is up it lists every error once, so the per-node list keeps only what it does not list (warnings)
  // Static Structural (the analysis node) lists every open issue under it, each with a Select button
  const underAn = (id) => { for (let p = id; p; p = nodeMap.get(p)?.parent) if (p === 'analysis') return true; return false; };
  const own = (x) => (sel === 'analysis' ? x.nodeId === sel || underAn(x.nodeId) : x.nodeId === sel);
  // an error tied to one input of this node shows under that input (aria-invalid), not only in the list
  const fieldErr = new Map(M.validate(draft).filter((x) => x.nodeId === sel && x.field && x.level === 'error').map((x) => [x.field, x.msg]));
  const v = M.validate(draft).filter((x) => own(x) && !(showErrs && isBlock(x)) && !(x.nodeId === sel && fieldErr.has(x.field)));
  // a row whose value differs from the saved setup is marked "changed, unsaved" (left accent bar, announced through its input)
  const savedVal = new Map(saved ? (M.details(saved, sel, ctx())?.groups || []).flatMap((g) => g.rows).map((r) => [r.key, JSON.stringify(r.value)]) : []);
  const groups = d.groups.map((g) => {
    const off = collapsedGrp.has(g.title);
    return `<tbody><tr class="fdg-grp"><th colspan="2"><button type="button" data-grp="${esc(g.title)}" aria-expanded="${!off}"><span aria-hidden="true">${off ? '+' : '−'}</span> ${esc(g.title)}</button></th></tr>` +
      g.rows.map((r) => {
        const id = 'fdg-' + (++uid), fe = fieldErr.get(r.key), vu = r.type === 'vec3' ? unitOf(r.unit).u : '';
        if (vu) r = { ...r, label: `${r.label} (${vu})` };   // a vector's unit sits in its name, so it cannot be missed
        const edited = savedVal.has(r.key) && savedVal.get(r.key) !== JSON.stringify(r.value);
        const desc = [fe ? `${id}-err` : '', edited ? `${id}-chg` : ''].filter(Boolean).join(' ');
        const ed = fe || edited ? editor(r, id).replace(/<(input|select|textarea)\b/g, `<$1${fe ? ' aria-invalid="true"' : ''} aria-describedby="${desc}"`) : editor(r, id);
        return `<tr class="fdg-row${r.warn ? ' fdg-warn' : ''}${edited ? ' fdg-edited' : ''}"${r.warn ? ` title="${esc(r.warn)}"` : ''}${off && !fe ? ' hidden' : ''}><th scope="row"><label for="${id}">${esc(r.label)}</label></th><td>${ed}${fe ? `<small class="fdg-err" id="${id}-err">${esc(fe)}</small>` : ''}${edited ? `<small class="fdg-chg" id="${id}-chg">changed, unsaved</small>` : ''}${r.hint ? `<small class="fdg-hint">${esc(r.hint)}</small>` : ''}</td></tr>`;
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
  const [ask, yes, tone] = !pending ? [] : pending.type === 'delete' ? [`Delete ${d.title}?`, 'Delete', 'danger'] : pending.type === 'revert' ? ['Discard all unsaved changes?', 'Revert', 'danger']
    : [`${dirty() ? 'Save the setup and start' : 'Start'} ${pending.mode === 'coarse' ? 'a quick solve on a coarse mesh' : 'the full solve'}?`, 'Solve', 'primary'];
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
  const acts = (d.actions || []).filter((a) => !isSolve(a) && !(named && a.id === 'suppress' && a.label === 'Unsuppress')).map((a) => `<button type="button" class="sm${a.id === 'delete' ? ' danger' : ''}" data-act="${esc(a.id)}"${a.id === 'stop' && !busy() ? ' disabled' : ''}>${esc(a.label)}</button>`).join('');
  // a redraw keeps the face list itself (same elements, so a tick leaves nothing stale), where the user scrolled it, with focus on its tick box
  const lists = $$('[data-pickface]', el);
  const scrolled = $$('[data-pickface]', el).map((x) => x.scrollTop), tick = el.contains(document.activeElement) && document.activeElement.closest('[data-pickface]') ? document.activeElement.value : '';
  el.innerHTML = `<div class="fea-det">
    <div class="fea-title">Details of ${/["“”]/.test(d.title) ? esc(d.title) : `&ldquo;${esc(d.title)}&rdquo;`}</div>
    ${lead}
    ${errsHtml}
    ${d.plain ? `<p class="fea-plain">${esc(d.plain)}</p>` : ''}
    ${d.actionsFirst && acts ? `<div class="fea-acts">${acts}</div>` : ''}
    ${sel === 'analysis' && sup ? `<p class="fea-plain">${esc(sup)}</p>` : ''}
    ${supLine}
    ${sel === 'analysis' && frame() && !agent() ? `<p class="fea-plain">${esc(FRAME_SOLVE)}</p>` : ''}
    ${v.length || (!agent() && openWhy.length) || matRow ? `<ul class="fea-msgs" role="status">${v.map((m) => [m, detMsg({ ...m, msg: gapText(m.msg) })]).map(([m, [cls, text]]) => `<li class="${esc(cls)}">${esc(text)}${sel === 'analysis' && m.nodeId !== sel ? ` <button type="button" class="sm fea-jump" data-jump="${esc(m.nodeId)}">Select ${esc(nodeMap.get(m.nodeId)?.n.label || m.nodeId)}</button>` : ''}${m.other ?` <button type="button" class="sm fea-jump" data-jump="${esc(m.other)}">Select ${esc(nodeMap.get(m.other)?.n.label || m.other)}</button>` : ''}</li>`).join('')}${agent() ? '' : openWhy.map((r) => `<li class="warn">Needs attention: ${esc(r)}</li>`).join('')}${matRow}</ul>` : ''}
    ${agent() ? '<p class="fea-note" role="status">The agent is working on this part. Save and Solve are off until it finishes.</p>' : ''}
    ${busy() && solNode ? `<p class="fea-note" id="fea-prog">${esc(progress())}</p>` : ''}
    <table class="fdg">${groups}</table>
    ${srvErrors.length && sel === 'solinfo' ? `<ul class="fea-msgs err" role="alert">${srvErrors.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
    ${dirty() && !pending ? dirtyBar() : ''}
    ${conf}<div class="fea-acts">${d.actionsFirst ? '' : acts}</div></div>`;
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
  if (focus?.k)$(`#feadetails [data-k="${CSS.escape(focus.k)}"]${focus.ax != null && focus.ax !== '' ? `[data-ax="${focus.ax}"]` : ''}`)?.focus();
}
const num = (s) => { s = s.replace(/,/g, ''); return s.trim() === '' || isNaN(+s) ? NaN : +s; };
function rowOf(k) { return M.details(draft, sel, ctx()).groups.flatMap((g) => g.rows).find((r) => r.key === k); }
// Typed values reach the draft on every keystroke ('input', no re-render), so Ctrl+S or a click elsewhere never loses one;
// 'change' (Enter/blur/select) re-renders AFTER focus has moved on, so the next field a user clicked keeps its focus.
const LIVE = new Set(['num', 'int', 'vec3', 'text']);
$('#feadetails')?.addEventListener('input', (e) => { const t = e.target; if (LIVE.has(t.dataset?.t) && !['name', 'json'].includes(t.dataset.k)) edit(t, true); });
$('#feadetails')?.addEventListener('change', (e) => edit(e.target, false));
// Esc in a number, text or vector field puts back its saved value (one axis for an X/Y/Z box); the field keeps focus
$('#feadetails')?.addEventListener('keydown', (e) => {
  const t = e.target, k = t.dataset?.k;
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
    else val = t.dataset.t === 'int' ? n : n / u.k;
  } else if (t.dataset.t === 'vec3') {
    const ins = $$(`[data-k="${CSS.escape(k)}"][data-t="vec3"]`, root), old = row.value || [];
    val = [];
    for (let i = 0; i < 3; i++) {
      const s = ins[i].value.trim();
      if (s === '' && old[i] == null) { val.push(null); continue; }
      const n = num(s); if (isNaN(n)) return void bad(`Enter a number for ${'XYZ'[i]} (0 for none).`);
      val.push(n / u.k);
    }
  } else if (t.dataset.t === 'bool') val = t.checked;
  else if (t.dataset.t === 'dofs') {
    const os = optList(row.options), c = $$(`[data-k="${CSS.escape(k)}"][data-t="dofs"]`, root).map((x) => x.checked);
    val = os.filter((_, i) => c[i]).map((o) => o.value);
  } else if (t.dataset.t === 'nsel') { if (!t.value) return; val = t.value; }
  else val = t.value;
  // a name another probe or named selection already has is refused out loud, never silently reverted
  if (k === 'name' && /^(probe|ns)\//.test(sel)) {
    const isP = sel.startsWith('probe/'), cur = sel.split('/').slice(1).join('/'), names = (isP ? draft?.probes : draft?.regions) || {};
    if (!String(val || '').trim()) return void bad('Enter a name.');
    if (val !== cur && Object.hasOwn(names, val)) { const m = `“${val}” is already used by another ${isP ? `probe${val === 'vm_max' ? ' (the built-in Verdict stress probe)' : ''}` : 'named selection'}. Pick another name.`; toast(m, 'error'); return void bad(m); }  // a toast too, so a re-render cannot hide the refusal
  }
  if (sel === 'material' && k === 'preset' && val !== 'custom' && !saved?.material) matPicked = true;
  const next = M.setProp(draft, sel, k, val, part_bbox());
  if (J(next) !== J(draft)) sel = M.renamedId(sel, k, val); // renaming a named selection or probe changes its node id
  if (live) { draft = next; changed(); return; }
  draft = next; changed(); showScope();
  afterPointer(() => { const a = document.activeElement; renderDetails(a?.closest?.('#feadetails') ? { k: a.dataset.k, ax: a.dataset.ax } : null); });
}
// A field edit commits on blur, which comes between mousedown and mouseup of the next click; re-rendering then replaces the control
// under the pointer and the click is lost. So the re-render waits for the pointer to come up.
let ptrDown = false, ptrLater = null;
addEventListener('pointerdown', () => { ptrDown = true; }, true);
addEventListener('pointerup', () => { ptrDown = false; if (ptrLater) { const f = ptrLater; ptrLater = null; setTimeout(f, 0); } }, true);
addEventListener('pointercancel', () => { ptrDown = false; }, true);
function afterPointer(f) { if (ptrDown) ptrLater = f; else setTimeout(f, 0); }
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
  else if (t.dataset.copyAi) copyForAi();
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
        toast(ai?.last_request ? `${label} sent to the agent` : `${label} saved. Your AI picks it up when it connects`, 'success');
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
  if (t.dataset.gofield) { $(`#feadetails [data-k="${CSS.escape(t.dataset.gofield)}"]`)?.focus(); return; }
  if (t.dataset.unsup) { draft = M.setSuppressed(draft, t.dataset.unsup, false).setup; changed(); showErrs = blockingErrs(draft).length > 0; renderDetails(); return; }
  if (t.dataset.save) return void save();
  if (t.dataset.revertBar) return discard(); // one Discard everywhere (header, Details, ribbon): acts at once, 8 s Undo
  if (t.dataset.tool) { $('#t-rb-setup')?.click(); $(`#p-rb-setup [data-insert="${t.dataset.tool}"]`)?.focus(); return; }
  if (t.dataset.grp) { collapsedGrp.has(t.dataset.grp) ? collapsedGrp.delete(t.dataset.grp) : collapsedGrp.add(t.dataset.grp); renderDetails(); }
  else if (t.dataset.apply) {
    const ids = H()?.selection?.() || []; if (!ids.length) return;
    commit(M.setProp(draft, sel, t.dataset.apply, t.dataset.t === 'faces' ? ids : { faces: ids }));
  } else if (leadClick(t)) return;
  else if (t.dataset.act) act(t.dataset.act);
  else if (t.dataset.confirm) {
    const p = pending; if (!p) return;
    const ok = t.dataset.confirm === 'yes';
    if (ok && p.type === 'delete') return doDelete();
    pending = null;
    if (ok && p.type === 'revert') {
      draft = M.normalize(saved || M.defaultSetup({ props: bundle.props, brief: bundle.brief }));
      changed(); renderDetails(); return toast('Reverted to the saved setup');
    }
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
  if (r.coarseOnly) for (const [k, v] of Object.entries(lv?.probes || {})) out.push(`${k} ${val(v, { U: 'len', S: 'stress' }[draft?.probes?.[k]?.field])}`);
  const eq = lv?.equilibrium, rf = eq?.[M.eqStep(eq, r)]?.reaction_force;
  if (rf && Math.hypot(...rf) > 0) out.push('reaction ' + val(Math.hypot(...rf), 'force'));
  return out;
}
function syncRibbon() {
  const off = agent() || busy(), why = agent() ? 'The agent is working on this part.' : busy() ? 'A solve is running.' : '';
  // aria-disabled, not disabled: the button stays focusable and clicking it shows the reason in #fea-solvestat
  const set = (id, dis, title, reason = why) => { const b = $('#' + id); if (b) { b.setAttribute('aria-disabled', String(!!dis)); b.title = dis && reason ? reason : title; } };
  const no = solveWhy(), cost = '';
  set('fea-save-btn', off, 'Save the setup (Ctrl+S)');
  set('fea-solve-btn', !!no, 'Save and solve on a coarse and a fine mesh, to check the result holds as the mesh gets finer' + cost, no);
  set('fea-coarse-btn', !!no, 'Save and solve on the coarse mesh only: faster first look, no mesh check' + cost, no);
  // the ellipsis says the button asks before it starts
  const fullSpan = $('#fea-solve-btn > span'), quick = $('#fea-coarse-btn > span');
  const fullT = `Full solve · ${ctx().sample ? 'sample bar only' : 'final check'}${cost}…`, quickT = `Quick solve · first look only${cost}…`;
  if (fullSpan && fullSpan.textContent !== fullT) fullSpan.textContent = fullT;
  if (quick && quick.textContent !== quickT) quick.textContent = quickT;
  set('fea-stop-btn', !busy(), 'Stop the running solve');
  set('fea-revert-btn', !dirty(), 'Discard unsaved changes');
  const s = bundle?.solve; let t = '';
  const ms = (v) => { if (typeof v === 'number' && v < 1e12) v *= 1000; const d = v ? new Date(v) : null; return d && !isNaN(d) ? d : null; };
  // whole minutes only: the status line is a live region, seconds would be read out every tick
  if (busy() && queueState() === 'queued') { saveMsg = ''; t = 'Queued behind another part\'s run: it starts when that run ends.'; }
  else if (busy() && queueState() !== 'stopped-in-queue') { saveMsg = ''; const d = ms(s.at), min = d ? Math.floor((Date.now() - d) / 60000) : 0; t = `Solving: ${stepText(s)}…` + (d ? ` (started ${d.toTimeString().slice(0, 5)}, ${min < 1 ? 'under 1' : min} min so far)` : ''); }
  else if (saveMsg) t = saveMsg;   // Save's own outcome stays until the next edit, so a refused or saved Save is never silent
  else if (dirty()) t = 'Unsaved changes';
  else if (s?.state === 'done' || s?.state === 'failed' || s?.state === 'stopped') {
    const a = ms(s.at), z = ms(s.end), r = results() || {}, n = (v, d = 2) => (typeof v === 'number' ? v.toFixed(d) : null);
    // the result came from a later agent run (submit_job): its own time, or none when unknown; never the older console solve's
    const tot = a && z ? Math.max(1, Math.round((z - a) / 1000)) : 0, qd = s.queued_s >= 1 && tot > s.queued_s ? s.queued_s : 0;   // a queue wait is named, never counted as solve time
    const took = s.agent_run ? (s.run_took_s > 0 ? ` in ${s.run_took_s} s` : '') : tot ? ` in ${tot - qd} s${qd ? ` (plus ${qd >= 120 ? `${Math.round(qd / 60)} min` : `${qd} s`} queued behind another part's run)` : ''}` : '';
    if (s.state === 'done' && r.prevFull) t = `Solved (quick)${took} · coarse only: no fine-mesh or convergence numbers; the results shown are from the previous full run`;
    else if (s.state === 'done') t = (bundle?.consistency ? 'Untrusted, re-run needed: ' : savedStale() || H()?.stale?.() ? 'Out of date: ' : '') + [ctx().sample && 'YOUR PART NOT CHECKED, this is the sample bar', `Solved${s.agent_run ? ' (agent run)' : s.mode ? ' (' + (s.mode === 'coarse' ? 'quick' : s.mode) + ')' : ''}${took}`, !ctx().sample && n(r.sf?.value) && `SF ${n(r.sf.value)}${r.sf.pass === false && !bundle?.consistency ? ' FAIL' : ''}`, n(r.fatigue?.n_min) && `fatigue SF ${n(r.fatigue.n_min)}`, r.converged != null && (r.converged ? 'converged' : 'not converged'), ...extra(r)].filter(Boolean).join(' · ') + (s.msg && !s.agent_run ? ` · ${s.msg}` : '');
    else if (s.state === 'stopped') t = 'Solve stopped';
    else { const f = failInfo(s); t = `${f.lead || 'Solve failed.'} ${f.why} ${f.next}`; }   // the reason and the next step, never a bare failure
  }
  // undecided setup at the setup gate: nothing saved yet, or no supports and loads. Lead the eye to the tools that fill it; the rest stay clickable,
  // just quieter. Other gates (CAD review, analysis ...) get no emphasis: the loop is not asking for supports and loads then.
  const bar = $('#p-rb-setup');
  if (bar) {
    const acts = $('.fea-nomodel-acts', bar); if (acts) acts.hidden = !window.__canStep || window.__stepExp?.state === 'running';
    const und =bundle?.status?.gate === 'setup' && !!draft && (saved === null || !((draft.bcs || []).length && (draft.loads || []).length || (draft.steps || []).length));
    bar.classList.toggle('fea-undecided', und);
    for (const b of $$('[data-insert]', bar)) {
      const k = b.dataset.insert, lab = M.INSERTS.find((i) => i.kind === k)?.label;
      b.classList.toggle('rb-key', M.INSERTS.some((i) => i.kind === k && (i.group === 'Supports' || i.group === 'Loads')));
      if (lab && M.PLAIN[k]) b.title = 'Insert ' + lab + ': ' + M.PLAIN[k];
      // face-scoped tools need faces: off with the reason until the model exists (load steps and mating parts need none)
      const nm = (noModel() && !['step', 'mating_part'].includes(k)) || frame();
      b.disabled = nm;
      if (nm) b.title = frame() ? 'A frame is set up by your AI (solve_frame): ask your AI to add supports or loads' : `${NO_MODEL_TIP}. ${b.title || ''}`.trim();
    }
  }
  // why Solve is off is said here in words, not only in its tooltip; open warnings (a duplicate support) follow, unless a solve is running
  const warns = draft && !busy() ? M.validate(draft).filter((x) => x.level === 'warn' && x.msg !== no).map((x) => x.msg) : [];
  // the ribbon line says one thing so it never truncates: why Solve is off when it is, else the last solve and the warning count.
  // Static Structural Details and the tooltip carry the full text
  // a suppressed support or load while Solve is on: the line names what is left holding the part (the Details line says the same)
  const sup = draft && !busy() && !no ? M.suppressedNote(draft) : '';
  let full = no && !busy() ? `Solve is off: ${no}${t ? ' · ' + t : ''}` : [t, sup].filter(Boolean).join(' · ');
  if (warns.length) full = `${full ? full + ' · ' : ''}Warning: ${warns.join('; ')}`;
  // more reasons than the line holds: a real button (click, tap, Enter) opens Static Structural Details, which lists every one
  let more = 0;
  if (no && !busy()) { const rs = solveReasons(); more = rs.length - 1; const one = rs[0].split(/(?<=\.)\s/)[0]; t = (saveMsg ? `${saveMsg} · ` : '') + (/^Solve is off/.test(one) ? one : `Solve is off: ${one}`); }   // Save's outcome is never hidden
  else if (warns.length) t = `${t ? t + ' · ' : ''}${warns.length} warning${warns.length > 1 ? 's' : ''}, see Static Structural`;
  if (sup) t = t ? `${t} · ${sup}` : sup;
  if (!t && ctx().sample) t = full = 'The model is the sample bar, not your part.';   // said before any solve click
  const st = $('#fea-solvestat');
  // the open question is a real link to its card, and why the support/load tools are off is visible text, not only their tooltip
  const tHtml = esc(t).replace('answer the open question', 'answer <button type="button" class="linkbtn fs-q" data-goto="t-l-q" data-focusq>the open question</button>');
  // ... unless the line already says so (the no-model reason names supports and loads): the status stays within its band
  const nmLine = noModel() && !/supports and loads/i.test(t) ? '<span class="fs-nm">Supports and loads need the 3D model (built at CAD).</span>' : '';
  if (st) { st.innerHTML = (t ? `<span class="fs-t">${tHtml}</span>` : '') + nmLine + (more ?`<button type="button" class="linkbtn" data-allwhy>See all ${more + 1} reasons (Static Structural)</button>` : ''); st.title = full; }
}
$('#p-rb-setup')?.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.getAttribute('aria-disabled') === 'true') return;
  if (b.dataset.insert) insert(b.dataset.insert);
  else if (b.hasAttribute('data-allwhy')) select('analysis', { focus: true });
  else if (b.id === 'fea-save-btn') save();
  else if (b.id === 'fea-solve-btn') askSolve('full');
  else if (b.id === 'fea-coarse-btn') askSolve('coarse');
  else if (b.id === 'fea-stop-btn') act('stop');
  else if (b.id === 'fea-revert-btn') discard();
});

/* ---------- wiring ---------- */
addEventListener('fea:bundle', (e) => onBundle(e.detail));
addEventListener('fea:fields', () => { if (draft) renderTree(); });
$('#units')?.addEventListener('change', () => renderDetails());
addEventListener('fea:selection', (e) => {
  const ids = e.detail?.ids || [];
  $$('#feadetails [data-faces]').forEach((s) => {
    const saved = s.dataset.faces ? s.dataset.faces.split(',').map(Number) : [];
    const b = s.parentElement.querySelector('[data-apply]'); if (b) { const ap = applyState(ids, saved); Object.assign(b, ap); b.nextElementSibling.hidden = !ap.hidden; b.nextElementSibling.textContent = ap.note; }
    s.innerHTML = faceNotes(withPicked(saved), s.dataset.listed === '1');
  });
});
// a stored draft is restored on the next visit, so only warn when it could not be stored
addEventListener('beforeunload', (e) => { if (dirty() && !persist()) { e.preventDefault(); e.returnValue = ''; } });
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && e.target.tagName !== 'TEXTAREA') { e.preventDefault(); if (!agent() && !busy()) save(); }
});
$('#feadetails')?.addEventListener('change', (e) => {
  if (!e.target.closest('[data-pickface]')) return;
  // edit the saved Geometry, not the 3D selection (which may be empty or left over from another item)
  const cell = e.target.closest('td'), b = cell.querySelector('[data-apply]'), f = +e.target.value;
  const old = cell.querySelector('[data-faces]').dataset.faces.split(',').filter(Boolean).map(Number);
  const ids = e.target.checked ? [...old, f] : old.filter((x) => x !== f);
  H().setSelection(ids);
  commit(M.setProp(draft, sel, b.dataset.apply, b.dataset.t === 'faces' ? ids : { faces: ids }));
});
window.fea = {
  // a face clicked or ticked while Scope is still empty needs no Apply; changing a saved Scope still does
  picked: () => { const b = $('#feadetails [data-apply]'); if (b?.offsetParent && b.parentElement.querySelector('.fdg-scope').textContent === 'No selection') b.click(); },
  insertFromFaces: (kind, ids) => insert(kind, ids), select: (id) => select(id), dirty, save,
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
  current: () => (active && nodeMap.has(sel) ? { id: sel, label: nodeMap.get(sel).n.label } : null),
};
// the Preset list is the server's material library, fetched once; the built-in six stay if it fails
fetch('/api/materials', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).then((list) => {
  M.setMaterialLibrary(list);
  if (active && draft) { renderTree(); renderDetails(); }   // already drawn: the Preset options and Z row follow the library
}).catch(() => { /* offline: the built-in presets stay */ });
if (window.__feaBundle) onBundle(window.__feaBundle);
