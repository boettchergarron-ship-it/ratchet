// Printable report page: report.md plus the verdict numbers from results.json.
// The header, the verdict sentences and the Pass/Fail marks all come from the one results.json record.
import { md } from './md.js';
import { reportSource, unitRows, verdict, wasWord, f1, f2, rq } from './report-text.js';
import { $, esc, sent, engineWords, revStale, CHANGE_WORD, namesStep, resultUnproven, notProven, stopOf, meshPassLine, stopReasonOf, singularAt } from './status.js';
import { READY_WORD, frameMargins, stageOf, redoGate, meshCheck, sfMissing, overallLine, dfmWhy, failAdvice, failAdviceList, lowestFreq, dfmAdvice, failReasons, tidy, vmPeakName, exNames, governingBuckle, bucklingReq, solveErrWord, sfName, notProven as isNotProven, verdictOf, VERDICT_WORD, has3D, queueStateOf } from './fea-model.js';
import { runStatus } from './runstatus.js';
import { AI_NAME_CAP } from './names.js';
const q = new URLSearchParams(location.search);
const P = q.get('part') || q.get('p');
// the console's one empty-state box (home.css .empty-state, as the parts list): icon, title, one sentence, the way back
const emptyState = (title, sub, enc) => `<div class="empty-state"><svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4 34 12v16L20 36 6 28V12z"/><path d="M6 12l14 8 14-8M20 20v16"/></svg><p class="es-title">${esc(title)}</p><p class="es-sub">${sub}</p><a class="btn" href="part.html?p=${enc}">Back to the part</a></div>`;
// FAIL only when the value is below the required value; null when either is missing
const meets = (v, req) => (Number.isFinite(v) && Number.isFinite(req) ? v >= req : null);
// the part header's status words (part.js tick: the statebadge pill). Same inputs, same strings, so the subtitle never disagrees with the header
const GLABEL = { brief: 'Requirements', concepts: 'Concepts', cad: 'CAD', cad_review: 'CAD review', setup: 'FEA inputs', analysis: 'Analysis', optimize: 'Optimize', report: 'Report', done: 'Done' };
function headerStatus(b, aiLinked) {
  const st = b.status || {}, qs = b.questions || [], state = st.state || '';
  const open = qs.filter((q) => !q.answer && q.blocking !== false).length;
  const answeredNow = !open && state === 'waiting';
  const lastAns = qs.filter((q) => q.answer && q.step === st.gate).sort((x, y) => String(y.answer.at || '').localeCompare(String(x.answer.at || '')))[0];
  const changeGate = answeredNow && lastAns ? redoGate(st.gate, lastAns.answer?.answer) : null;
  const stg = stageOf(st.gate, b);
  const gname = GLABEL[stg] || sent(stg);
  const sv = b.solve || {};
  const solving = sv.state === 'running';
  const qs0 = solving ? queueStateOf(st, sv) : '';
  const svQ = solving && qs0 === 'queued', svStart = solving && qs0 === 'starting';
  const svEnd = Date.parse(sv.end || '');
  const solveDone = !solving && (sv.state === 'done' || sv.state === 'failed') && (!st.updated || svEnd > Date.parse(st.updated));
  const inconsRun = !!b.consistency;
  let stShort = open ? 'waiting' : answeredNow ? 'running' : solving ? (svQ ? 'queued' : 'solving') : solveDone ? sv.state : (state || 'new');
  if (inconsRun && !['waiting', 'running', 'solving', 'queued'].includes(stShort)) stShort = 'failed';
  const rqPend = (b.notes || []).some((n) => n.status === 'pending' && /^Re-run request from the console:/.test(n.text || ''));
  const failWord = inconsRun ? (rqPend ? 'Re-run requested' : 'Re-run needed') : b.results?.sf?.pass === false ? 'Below SF' : solveErrWord(sv);   // part.js rule
  // a finished solve whose verdict fails reads as the failure (static, DFM, fatigue, layer, buckling), never as a plain Done beside FAIL (UX-130)
  const r0 = b.results, verdictFail = stShort === 'done' && !inconsRun && !!r0 && verdictOf(r0, { dfm: b.dfm }).state === 'fail';
  const agentOn = (stShort === 'running' || (stShort === 'done' && st.gate !== 'done')) && !!st.agent && !answeredNow;
  const stWord = stShort === 'failed' ? failWord : verdictFail ? (r0.sf?.pass === false ? 'Below SF' : 'Fail')
    : agentOn ? `${AI_NAME_CAP} working` : sent(stShort); // part.js rule (a finished job before set_status reads working there too)
  const aiPaused = !aiLinked && !open && !solving && !changeGate && (answeredNow || stShort === 'running' || stShort === 'new');
  const noAiChange = !aiLinked && !!changeGate && !open && !solving;
  const noModelDone = stShort === 'done' && st.gate !== 'done' && !has3D(b);
  // part.js rules: a console solve or its finished run names the run, not the workflow gate; an unconverged mesh is solved, not proven
  const direct = !open && !changeGate && !answeredNow && (stShort === 'solving' || svQ || (solveDone && stShort === sv.state));
  const pill = aiPaused ? READY_WORD
    : noModelDone ? `Paused · ${gname} · no 3D model`
    : direct ? stWord
    : gname && namesStep(stShort, b) ? `${open ? 'Waiting on you' : changeGate ? CHANGE_WORD : answeredNow ? 'Answered' : stWord} · ${changeGate ? GLABEL[changeGate] : gname}` : stWord;
  const unver = pill === stWord && stShort === 'done' && !!r0 && r0.pass !== false && sfMissing(r0);
  const unprov = !aiPaused && !noModelDone && !open && !changeGate && !answeredNow && resultUnproven(stShort, agentOn && !verdictFail, b);
  const quick = sv.mode === 'coarse' && sv.state === 'done' && !!b.coarse;
  const noRes = pill === stWord && stShort === 'done' && solveDone && !r0 && !quick;
  const oldRes = pill === stWord && stShort === 'done' && !!r0 && !!b.setup_stale;
  const doneWord = oldRes ? 'Done · out of date' : noRes ? 'Done · no result' : '';
  const mr = runStatus({ solve: sv, status: st, progress: b.progress, mesh: b.mesh, meshRun: b.mesh_run }), mlast = !solving && !open && !changeGate && !answeredNow && ['failed', 'stopped'].includes(mr.last?.state) ? mr.last : null;
  const meshWord = svStart && !open && !changeGate && !answeredNow ? 'Starting' : solving && mr.kind === 'mesh' && !svQ && !open && !changeGate && !answeredNow ? 'Meshing' : mlast ? mlast.lead.replace(/\.$/, '') : '';
  return meshWord || (noAiChange ? `${pill} · AI not connected` : doneWord || (unprov ? 'Done · not proven' : unver ? 'Done · unverified' : pill));
}

$('print').addEventListener('click', () => print());
// the console may show inch units; the report never does, and says so where the user is looking
try { if ((localStorage.getItem('loop-units') || 'si') !== 'si') $('unitnote').innerHTML = '<b>Values in mm · MPa · N, not the inch units you chose in the console.</b> The report is always SI: it is the deliverable, so the unit choice does not change it.'; } catch { /* storage blocked */ }
if (!P) { $('body').textContent = 'No part named in the link. Open a part and use its Report button.'; $('print').disabled = true; }
else {
  const enc = encodeURIComponent(P);
  $('back').href = `part.html?p=${enc}`;
  $('zip').href = `/api/parts/${enc}/deliverable.zip`;
  // the AI connector's last request decides "waiting for your AI" (part.js reads /api/ai the same way); none = not connected
  const aiP = fetch('/api/ai').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  fetch(`/api/parts/${enc}`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then(async (b) => {
    const aiLinked = !!(await aiP)?.last_request;
    const name = b.brief?.name || b.brief?.title || P;
    document.title = `Report · ${name}`;
    $('ttl').textContent = name;
    // an inconsistent run is not trusted: its warning leads the page, its cards say Untrusted, and the status line says so
    // the header words come from the part as it is now; an edited setup's earlier results are shown below them, marked out of date
    const sub0 = `${P} · ${headerStatus(b, aiLinked)}`;
    if (b.earlier) b = { ...b, ...b.earlier, setup_stale: true };
    const c = b.consistency;
    const warn = c ? `<div class="rp-empty rp-warn" role="alert"><b>Re-run needed.</b> The safety factor uses ${f1(c.verdict_mpa)} MPa, but the same results record shows a finest-mesh peak von Mises of ${f1(c.results_mpa)} MPa${c.sf_from_results != null ? ` (safety factor ${f2(c.sf_from_results)} from it)` : ''}. No verdict until a re-run: every result below reads UNTRUSTED. <a class="btn" href="part.html?p=${enc}">Re-run analysis</a></div>` : '';
    $('warn').innerHTML = warn;
    $('warn').hidden = !warn;
    // the saved material differs from the one the stored results used: the report is out of date and says so (the Pass marks too)
    // any saved setup not solved yet (setup_stale: loads, supports, mesh) makes the report out of date too; the material case names both materials
    // results of an earlier geometry revision (same rule as the part page): the report is out of date too
    const revOld = !c && revStale(b.status, b.results, b.geom_newer);
    const stale = revOld || (!!(b.material_stale || b.setup_stale) && !c);
    const ym = b.results?.sf?.yield_MPa, sm = b.setup?.material;
    const why = revOld ? 'Results are from an earlier revision; this geometry is not analysed.'
      : b.material_stale ? `Results use ${ym != null ? `yield ${f1(ym)} MPa` : 'an earlier material'}; setup uses ${esc(sm?.name || 'a different material')}${sm?.yield_MPa != null ? ` (yield ${f1(sm.yield_MPa)} MPa)` : ''}.` : 'The setup changed after these results were computed.';
    // the out-of-date reason is said once, inside the verdict banner below (no second dashed box)
    $('stale').innerHTML = ''; $('stale').hidden = true;
    const oldWord = revOld ? 'earlier revision' : stale ? 'previous setup' : '';
    // the status words are the part header's; the warnings above say why the report is out of date or untrusted
    $('sub').textContent = sub0;
    const r = b.results;
    const v = r ? verdict(r, !!c, oldWord, b.dfm) : {};
    // the one verdict (fea-model.js verdictOf): banner, Overall row, badges and the closing sentences all read it
    const vd = verdictOf(r, { dfm: b.dfm, setup: b.setup, old: oldWord, untrusted: !!c, canSolve: false });
    document.body.dataset.nosf = r && sfMissing(r) ? '1' : '';   // md.js figure captions: no yield ÷ stress ratio without saying it is not the SF
    const rows = [];
    if (r?.sf) rows.push([sfName(r, 'Static SF'), `${f2(r.sf.value)} / ${rq(r.sf.required)} req`, meets(r.sf.value, r.sf.required)]);
    else if (sfMissing(r)) rows.push([sfName(r, 'Static SF'), 'SF not computed']);
    { const fm = frameMargins(r); if (fm?.buck != null) rows.push(['Buckling factor', `${f2(fm.buck)}${fm.buckReq != null ? ` / ${rq(fm.buckReq)} req` : ''}${fm.by === 'buckling' ? ' (governs)' : ''}`, fm.buckPass]); }   // a frame's buckling factor, as the part page header
    // a solid buckling run: its governing (lowest positive) factor, as the part header shows it
    { const gb = r?.analysis === 'buckle' ? governingBuckle(r.levels?.fine) : null, bq = bucklingReq(b.setup); if (gb) rows.push(['Buckling factor (lowest positive)', bq != null ? `${f2(gb.factor)} (mode ${gb.mode}) / ${rq(bq)} req` : `${f1(gb.factor)} (mode ${gb.mode}); not judged against a required value`, meets(gb.factor, bq)]); }
    if (r?.sf?.stress_MPa != null) rows.push(['Verdict stress (outside excluded zones)', `${f1(r.sf.stress_MPa)} MPa`]);
    if (r?.fatigue) rows.push(['Fatigue SF', `${f2(r.fatigue.n_min)} / ${rq(r.fatigue.required)} req`, meets(r.fatigue.n_min, r.fatigue.required)]);
    if (b.dfm) rows.push(['DFM (manufacturability)', dfmWhy(b.dfm) || 'no Hard Rule violations', b.dfm.pass !== false, true]);
    // no Overall row: the verdict banner below the header says it once, with the failed checks and the safety factor (one verdict per screen)
    if (r?.fdm?.n_min != null) rows.push(['Layer SF (across print layers)', `${f2(r.fdm.n_min)} / ${rq(r.fdm.required)} req`, meets(r.fdm.n_min, r.fdm.required)]);
    // the modal result's lowest natural frequency: the same probe as the table, named in lower case (f1), never "F1"
    const lf = lowestFreq(r);   // one rule with the part page header
    if (lf) { const [mk, mv] = lf; rows.push(['Lowest frequency', `${f2(mv)} Hz (${mk})`]); }
    // the mesh row follows the part page's rule: no convergence probes = "Not checked", with the verdict stress change
    const mc = r ? meshCheck(r) : null, mch = mc && Object.values(mc.probed ? mc.judged : mc.pct);
    if (mch?.length) { const top = mch.reduce((a, x) => (Math.abs(x) > Math.abs(a) ? x : a)); rows.push(['Mesh change coarse→fine', mc.probed ? `${top.toFixed(2)} % (${((k) => engineWords(k || '').replace(/_/g, ' '))(Object.keys(mc.judged).find((k) => mc.judged[k] === top))}, largest judged)` : `${(r.mesh_note || 'mesh not checked').replace(/^mesh /, '').replace(/^./, (c) => c.toUpperCase())} · verdict stress ${top > 0 ? '+' : ''}${top.toFixed(1)} %`, mc.probed ? mc.converged : null, true]); }
    // the verdict banner leads the headline: red for a fail or an untrusted run, green for a pass; the figures below are the detail
    const vfail = r && !c ? failReasons(r, b.dfm) : [];
    // the banner states the result (verdict and safety factor); the mesh refinement note goes under Analysis, except on a not-proven result where it explains the stop
    const sfNum = Number.isFinite(r?.sf?.value) ? `safety factor ${f2(r.sf.value)}${Number.isFinite(r.sf.required) ? `, required ${rq(r.sf.required)}` : ''}` : '';
    const vb = !r ? null
      : vd.state === 'untrusted' ? ['UNTRUSTED: re-run needed', 'rp-verdict-fail']
      : vd.state === 'outofdate' ? [`OUT OF DATE (last result: ${VERDICT_WORD[vd.was]})`, 'rp-verdict-warn']
      : vd.state === 'notproven' ? [`${vd.headline}${vfail.length ? `: ${vfail.join('; ')}` : ''}`, 'rp-verdict-warn']
      : vd.state === 'fail' ? [`FAIL${vfail.length ? `: ${vfail.join('; ')}` : ''}`, 'rp-verdict-fail']
      : vd.state === 'nosf' ? ['SF NOT COMPUTED: nothing checked against a limit', 'rp-verdict-warn']
      : vd.state === 'pass' ? [`PASS${sfNum ? ` · ${sfNum}` : ''}`, 'rp-verdict-pass'] : null;
    // under the first line: the engine's refinement (passes, element sizes), why it stopped, and a singular peak at a connection (the part page has the button that excludes it)
    const sing = r && !c ? singularAt(r, b.setup) : null, np = vd.state === 'notproven';
    const notes = vb && r && !c && np ? [vd.plain, meshPassLine(r), stopReasonOf(r), sing?.label && sing.label[0].toUpperCase() + sing.label.slice(1)].filter(Boolean).map((t) => `<small>${esc(sent(engineWords(t)))}</small>`).join('') : '';
    $('verdict').className = `rp-verdict${vb ? ` ${vb[1]}` : ''}`;
    $('verdict').innerHTML = vb ? `${esc(vb[0])}${notes}${vd.state === 'outofdate' ? `<small>${esc(why)} Re-run to rely on it; the numbers below are earlier ones.</small>` : ''}` : '';
    $('verdict').hidden = !vb;
    // the zip says what it holds, from the server's own list (zip_report): without a report.md the button says there is no written report in it, and where the results are
    if (b.zip_report === false) $('zip').title = `Holds the part's files, setup and results. No written report is in it: this page is the summary.`;
    // a pass read off an unconverged mesh is not one; rows flagged `own` (DFM, mesh check) do not depend on the solved result
    const unsure = (own) => r?.converged === false && !own;
    if (rows.length) {
      $('sum').innerHTML = rows.map(([k, val, ok, own]) => `<div><dt>${esc(k)}</dt><dd>${esc(val)}${ok == null || (stale && !c) ? '' : c ? ' <span class="badge">Untrusted</span>' : ` <span class="badge${!ok ? ' b-failed' : unsure(own) ? ' b-waiting' : ' b-pass'}">${!ok ? (k.startsWith('Mesh') ? 'Not converged' : 'Fail') : unsure(own) ? 'Not proven' : 'Pass'}</span>`}</dd></div>`).join('');
      $('sum').hidden = false;
    }
    if (b.report) {
      let src = unitRows(reportSource(b, !!c, oldWord, !!notes), b.setup?.probes);   // what the banner says is not said again below; every probe row names its unit
      // the agent's suggestion: its "What to change" section, written outside the engine block
      const fix = src.match(/^#{1,6}\s*What to change\s*\n([\s\S]*?)(?=^#{1,6}\s|(?![\s\S]))/mi);
      src = fix ? src.replace(fix[0], '') : src;
      const failing = (r ? verdictOf(r, { dfm: b.dfm }).state === 'fail' : b.status?.state === 'failed');   // the one verdict rule
      if (fix && fix[1].trim()) {
        $('fix').hidden = false;
        $('fixbody').innerHTML = md(fix[1].trim(), `/parts/${enc}/files/`);
      } else if (failing && !b.consistency && !(notes && r?.mesh_passes?.stop === 'singular' && failReasons(r, b.dfm).join() === 'mesh not converged')) {
        // (a singular stop with nothing else failing: the banner's stop reason already says what to change)
        // an inconsistent run is not a verdict to act on, so no generic "thicken" action (the re-run warning above covers it)
        // the advice follows what failed (singular connection peak, mesh not converged), as the part page's Results alert
        const nextList = failAdviceList(r, b.dfm, b.setup);
        if (!nextList.length) nextList.push('Thicken the weakest section or choose a stronger material.');
        $('fix').hidden = false;
        $('fixbody').innerHTML = `${b.status?.cause ? `<p>${esc(b.status.cause)}</p>` : ''}${nextList.length > 1 ? `<ul>${nextList.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : `<p>${esc(nextList[0])}</p>`}`;
      } else {
        $('fix').hidden = true;
      }
      // table Pass/Fail cells (md.js badges from yes/no) read as past results too
      // the report itself as a file: the verdict line, the numbers and the text shown below (the pictures are in the zip)
      { const lines = [`# Report: ${name}`, '', vb ? `**${vb[0]}**` : '', '', ...rows.map(([k, val]) => `- ${k}: ${val}`), '', src];
        const dl = $('dlrep'); dl.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown' })); dl.download = `${P}-report.md`; dl.classList.remove('hide'); dl.removeAttribute('aria-disabled'); }
      const html = md(src, `/parts/${enc}/files/`);
      $('body').innerHTML = oldWord ? html.replace(/<span class="badge b-(?:pass|failed)">(Pass|Fail)<\/span>/g, (m, w) => `<span class="badge">${wasWord(w)}</span>`) : html;
    } else {
      // a check needs a 3D model (Setup tools stay off without one), so never ask for a run that cannot happen
      const model = b.cad_step || b.frame || b.faces?.length || b.viz?.length;
      const need = model ? 'Run a Full check to create the report.' : `This part has no 3D model, so no check can run${b.can_upload_step ? ' until you upload a STEP file on the part page' : ''}.`;
      // no written report yet: a results report from the solve itself (verdict, SF, max stress, max deflection); the summary table above lists the rest
      const lv = r?.levels?.fine || r?.levels?.coarse, pv = (x) => (x && typeof x === 'object' ? x.value : x), umax = pv(lv?.probes?.umax);
      const verdict = !r ? '' : vd.state === 'untrusted' ? 'UNTRUSTED (re-run needed)' : vd.state === 'sample' ? 'YOUR PART: NOT CHECKED' : vd.state === 'nosf' ? 'SF NOT COMPUTED' : vd.state === 'notproven' ? `${vd.headline} (safety factor ${f2(r.sf?.value)} is an estimate: the mesh did not converge)` : vd.state === 'outofdate' ? `Out of date (was ${VERDICT_WORD[vd.was]})` : vd.state === 'fail' ? 'FAIL' : 'PASS';
      $('body').innerHTML = r ? `<div class="rp-empty"><b>Results report</b> <p><b>Verdict:</b> ${esc(verdict)}</p>${r.sf?.value != null ? `<p><b>Safety factor:</b> ${f2(r.sf.value)}</p>` : ''}${r.sf?.stress_MPa != null ? `<p><b>Max stress:</b> ${f1(r.sf.stress_MPa)} MPa</p>` : ''}${umax != null ? `<p><b>Max deflection:</b> ${f2(umax)}</p>` : ''}<p>No written report yet. The numbers above come from the last solve. <a href="part.html?p=${enc}">Back to the part</a></p></div>`
        : emptyState(b.status?.gate === 'done' ? 'Signed off, but no solve results are stored with this part' : 'Nothing to report yet',
            `${b.results_off ? `The stored results are not for the saved setup (${esc(b.results_off)}), so they are not shown. ` : ''}${b.status?.gate === 'done' ? `${esc(String(b.status.msg || '').replace(/^Signed off:?\s*/i, '').replace(/([^.!?])$/, '$1.'))} ` : ''}${need} Print / save PDF turns on once there is a report.${b.solve?.mode === 'coarse' && b.coarse?.sf != null ? ` The quick look (safety factor ${f2(b.coarse.sf)}) is not a report.` : ''}`, enc);
      // the zip always holds the part, its setup and the notes, so this page keeps the download even before a report exists (the tooltip says what is inside)
      $('zip').classList.remove('hide');
      { const dl = $('dlrep'); dl.classList.remove('hide'); dl.setAttribute('aria-disabled', 'true'); dl.title = 'Available after a completed check: there is no report to save yet.'; }
      if (!r) { $('zip').title = `There are no current results. The zip holds the part's files, setup and notes. ${need}`; $('print').disabled = true; $('print').title = `Nothing to print yet. ${need}`; }
    }
    // the status words follow the part as it moves on (the part header polls too), so the two pages never show different states
    const subTick = async () => {
      if (document.hidden) return;
      try {
        const [nb, ai] = await Promise.all([fetch(`/api/parts/${enc}`).then((x) => (x.ok ? x.json() : null)), fetch('/api/ai').then((x) => (x.ok ? x.json() : null)).catch(() => null)]);
        if (nb) $('sub').textContent = `${P} · ${headerStatus(nb, !!ai?.last_request)}`;
      } catch { /* offline: keep the last words */ }
    };
    setInterval(subTick, 10000); document.addEventListener('visibilitychange', subTick);
  }).catch((s) => { $('body').innerHTML = `<div class="rp-empty"><b>Could not load this part${s === 404 ? ': it does not exist' : ''}.</b> <a href="/">All parts</a></div>`; });
}
