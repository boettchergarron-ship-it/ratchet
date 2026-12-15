// Printable report page: report.md plus the verdict numbers from results.json.
// The header, the verdict sentences and the Pass/Fail marks all come from the one results.json record.
import { md } from './md.js';
import { reportSource, verdict, f1, f2, rq } from './report-text.js';
import { $, esc, sent, engineWords, revStale, CHANGE_WORD, namesStep, resultUnproven, notProven, stopOf, meshPassLine, stopReasonOf, singularAt } from './status.js';
import { frameMargins, stageOf, redoGate, meshCheck, sfMissing, overallLine, dfmWhy, failAdvice, lowestFreq, dfmAdvice, failReasons, tidy, vmPeakName, exNames, governingBuckle, bucklingReq, solveErrWord, sfName, notProven as isNotProven } from './fea-model.js';
const q = new URLSearchParams(location.search);
const P = q.get('part') || q.get('p');
// FAIL only when the value is below the required value; null when either is missing
const meets = (v, req) => (Number.isFinite(v) && Number.isFinite(req) ? v >= req : null);
// the part header's status words (part.js tick: the statebadge pill). Same inputs, same strings, so the subtitle never disagrees with the header
const GLABEL = { brief: 'Brief', concepts: 'Concepts', cad: 'CAD', cad_review: 'CAD review', setup: 'FEA inputs', analysis: 'Analysis', optimize: 'Optimize', report: 'Report', done: 'Done' };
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
  const svEnd = Date.parse(sv.end || '');
  const solveDone = !solving && (sv.state === 'done' || sv.state === 'failed') && (!st.updated || svEnd > Date.parse(st.updated));
  const stShort = open ? 'waiting' : answeredNow ? 'running' : solving ? 'solving' : solveDone ? sv.state : (state || 'new');
  const inconsRun = !!b.consistency;
  const rqPend = (b.notes || []).some((n) => n.status === 'pending' && /^Re-run request from the console:/.test(n.text || ''));
  const failWord = inconsRun ? (rqPend ? 'Re-run requested' : 'Re-run needed') : b.results?.sf?.pass === false ? 'Below SF' : solveErrWord(sv);   // part.js rule
  // a finished solve whose verdict fails reads as the failure, never as a plain Done beside FAIL (UX-130)
  const r0 = b.results, verdictFail = !inconsRun && !!r0 && (r0.pass === false || b.dfm?.pass === false);
  const agentOn = (stShort === 'running' || (stShort === 'done' && st.gate !== 'done')) && !!st.agent && !answeredNow;
  const stWord = stShort === 'failed' ? failWord : stShort === 'done' && verdictFail ? (r0.sf?.pass === false ? 'Below SF' : 'Fail')
    : agentOn ? 'Agent working' : sent(stShort); // part.js rule (a finished job before set_status reads Agent working there too)
  const aiPaused = !aiLinked && !open && !solving && !changeGate && (answeredNow || stShort === 'running' || stShort === 'new');
  const noAiChange = !aiLinked && !!changeGate && !open && !solving;
  // part.js rules: a console solve or its finished run names the run, not the workflow gate; an unconverged mesh is solved, not proven
  const direct = !open && !changeGate && !answeredNow && (stShort === 'solving' || (solveDone && stShort === sv.state));
  const unprov = !open && !changeGate && !answeredNow && resultUnproven(stShort, agentOn && !(stShort === 'done' && verdictFail), b);
  const pill = aiPaused ? 'No AI connected: set up and Solve here'
    : unprov ? notProven(stopOf(b.results))
    : direct ? stWord
    : gname && namesStep(stShort, b) ? `${open ? 'Waiting on you' : changeGate ? CHANGE_WORD : answeredNow ? 'Answered' : stWord} · ${changeGate ? GLABEL[changeGate] : gname}` : stWord;
  return noAiChange ? `${pill} · AI not connected` : pill;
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
    const why = revOld ? 'These results are for an earlier revision; this geometry has not been analysed.'
      : b.material_stale ? `These results use ${ym != null ? `yield ${f1(ym)} MPa` : 'an earlier material'}; the saved setup uses ${esc(sm?.name || 'a different material')}${sm?.yield_MPa != null ? ` (yield ${f1(sm.yield_MPa)} MPa)` : ''}.` : 'The setup was changed and saved after these results were computed.';
    $('stale').innerHTML = stale ? `<div class="rp-empty rp-warn" role="alert"><b>Out of date.</b> ${why} Re-run the analysis before you rely on this report.</div>` : '';
    $('stale').hidden = !stale;
    const oldWord = revOld ? 'earlier revision' : stale ? 'previous setup' : '';
    // the status words are the part header's; the warnings above say why the report is out of date or untrusted
    $('sub').textContent = `${P} · ${headerStatus(b, aiLinked)}`;
    const r = b.results;
    const v = r ? verdict(r, !!c, oldWord, b.dfm) : {};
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
    { const fw = failReasons(r, b.dfm); if (r && !c && (r.pass === false || b.dfm?.pass === false) && fw.length) rows.unshift(['Overall', `${isNotProven(r, b.dfm) ? notProven(stopOf(r)) : 'FAIL'} (${fw.join('; ')})`]); else if (r && !c && r.pass === true && b.dfm?.pass !== false) rows.unshift(['Overall', sfMissing(r) ? 'SF NOT COMPUTED (nothing checked against a limit)' : isNotProven(r, b.dfm) ? notProven(stopOf(r)) : `${oldWord ? 'was ' : ''}PASS${oldWord ? ` (${oldWord})` : ''}`]); }   // every report leads with its verdict, a pass too // the summary leads with the verdict, every failed check named
    if (r?.fdm?.n_min != null) rows.push(['Layer SF (across print layers)', `${f2(r.fdm.n_min)} / ${rq(r.fdm.required)} req`, meets(r.fdm.n_min, r.fdm.required)]);
    // the modal result's lowest natural frequency: the same probe as the table, named in lower case (f1), never "F1"
    const lf = lowestFreq(r);   // one rule with the part page header
    if (lf) { const [mk, mv] = lf; rows.push(['Lowest frequency', `${f2(mv)} Hz (${mk})`]); }
    // the mesh row follows the part page's rule: no convergence probes = "Not checked", with the verdict stress change
    const mc = r ? meshCheck(r) : null, mch = mc && Object.values(mc.probed ? mc.judged : mc.pct);
    if (mch?.length) { const top = mch.reduce((a, x) => (Math.abs(x) > Math.abs(a) ? x : a)); rows.push(['Mesh change coarse→fine', mc.probed ? `${top.toFixed(2)} % (${((k) => engineWords(k || '').replace(/_/g, ' '))(Object.keys(mc.judged).find((k) => mc.judged[k] === top))}, largest judged)` : `${(r.mesh_note || 'mesh not checked').replace(/^mesh /, '').replace(/^./, (c) => c.toUpperCase())} · verdict stress ${top > 0 ? '+' : ''}${top.toFixed(1)} %`, mc.probed ? mc.converged : null, true]); }
    // the verdict banner leads the headline: red for a fail or an untrusted run, green for a pass; the figures below are the detail
    const vfail = r && !c ? failReasons(r, b.dfm) : [];
    const vb = !r ? null
      : c ? ['UNTRUSTED: re-run needed', 'rp-verdict-fail']
      : isNotProven(r, b.dfm) ? [`${notProven(stopOf(r))}${vfail.length ? `: ${vfail.join('; ')}` : ''}`, 'rp-verdict-warn']
      : (r.pass === false || b.dfm?.pass === false) ? [`FAIL${vfail.length ? `: ${vfail.join('; ')}` : ''}`, 'rp-verdict-fail']
      : sfMissing(r) ? ['SF NOT COMPUTED: nothing checked against a limit', 'rp-verdict-warn']
      : r.pass === true ? ['PASS', 'rp-verdict-pass'] : null;
    // under the first line: the engine's refinement (passes, element sizes), why it stopped, and a singular peak at a connection (the part page has the button that excludes it)
    const sing = r && !c ? singularAt(r, b.setup) : null, notes = vb && r && !c ? [meshPassLine(r), stopReasonOf(r), sing?.label && sing.label[0].toUpperCase() + sing.label.slice(1)].filter(Boolean).map((t) => `<small>${esc(t)}</small>`).join('') : '';
    $('verdict').className = `rp-verdict${vb ? ` ${vb[1]}` : ''}`;
    $('verdict').innerHTML = vb ? `${esc(vb[0])}${notes}${oldWord ? `<small>These results are out of date (${esc(oldWord)}).</small>` : ''}` : '';
    $('verdict').hidden = !vb;
    // a pass read off an unconverged mesh is not one; rows flagged `own` (DFM, mesh check) do not depend on the solved result
    const unsure = (own) => r?.converged === false && !own;
    if (rows.length) {
      $('sum').innerHTML = rows.map(([k, val, ok, own]) => `<div><dt>${esc(k)}</dt><dd>${esc(val)}${ok == null ? '' : c ? ' <span class="badge">Untrusted</span>' : ` <span class="badge${stale ? '' : !ok ? ' b-failed' : unsure(own) ? ' b-waiting' : ' b-pass'}">${stale ? `was ${ok ? 'Pass' : 'Fail'} (${oldWord})` : !ok ? (k.startsWith('Mesh') ? 'Not converged' : 'Fail') : unsure(own) ? 'Not proven' : 'Pass'}</span>`}</dd></div>`).join('');
      $('sum').hidden = false;
    }
    if (b.report) {
      let src = reportSource(b, !!c, oldWord);
      // the agent's suggestion: its "What to change" section, written outside the engine block
      const fix = src.match(/^#{1,6}\s*What to change\s*\n([\s\S]*?)(?=^#{1,6}\s|(?![\s\S]))/mi);
      src = fix ? src.replace(fix[0], '') : src;
      const failing = (r ? r.pass === false : b.status?.state === 'failed') || b.dfm?.pass === false;   // a DFM fail alone is a failed result too
      const msg = b.status?.msg || '';
      const advice = '';   // never a cut piece of the agent's set_status message; the engine's own advice (failAdvice) is used
      if (fix && fix[1].trim()) {
        $('fix').hidden = false;
        $('fixbody').innerHTML = md(fix[1].trim(), `/parts/${enc}/files/`);
      } else if (failing && !b.consistency) {
        // an inconsistent run is not a verdict to act on, so no generic "thicken" action (the re-run warning above covers it)
        // the advice follows what failed (singular connection peak, mesh not converged), as the part page's Results alert
        // a failed DFM check adds its Hard Rule line to the advice, whichever text the advice came from
        const dfmLine = dfmAdvice(b.dfm);
        const next = [advice ? `${advice.charAt(0).toUpperCase() + advice.slice(1)}.` : failAdvice(r, b.dfm, b.setup) || 'Thicken the weakest section or choose a stronger material.', advice ? dfmLine : ''].filter(Boolean).join(' ');
        $('fix').hidden = false;
        $('fixbody').innerHTML = `${b.status?.cause ? `<p>${esc(b.status.cause)}</p>` : ''}<p>${esc(next)}</p>`;
      } else {
        $('fix').hidden = true;
      }
      // table Pass/Fail cells (md.js badges from yes/no) read as past results too
      const html = md(src, `/parts/${enc}/files/`);
      $('body').innerHTML = oldWord ? html.replace(/<span class="badge b-(?:pass|failed)">(Pass|Fail)<\/span>/g, (m, w) => `<span class="badge">was ${w} (${oldWord})</span>`) : html;
    } else {
      // no written report yet: a results report from the solve itself (verdict, SF, max stress, max deflection); the summary table above lists the rest
      const lv = r?.levels?.fine || r?.levels?.coarse, pv = (x) => (x && typeof x === 'object' ? x.value : x), umax = pv(lv?.probes?.umax);
      const verdict = !r ? '' : r.converged === false ? `${notProven(stopOf(r))} (safety factor ${f2(r.sf?.value)} is an estimate: the mesh did not converge)` : (r.pass === false || b.dfm?.pass === false) ? 'FAIL' : 'PASS';
      $('body').innerHTML = r ? `<div class="rp-empty"><b>Results report</b> <p><b>Verdict:</b> ${esc(verdict)}</p>${r.sf?.value != null ? `<p><b>Safety factor:</b> ${f2(r.sf.value)}</p>` : ''}${r.sf?.stress_MPa != null ? `<p><b>Max stress:</b> ${f1(r.sf.stress_MPa)} MPa</p>` : ''}${umax != null ? `<p><b>Max deflection:</b> ${f2(umax)}</p>` : ''}<p>No written report yet. The numbers above come from the last solve. <a href="part.html?p=${enc}">Back to the part</a></p></div>`
        : `<div class="rp-empty">${b.status?.gate === 'done' ? `<b>Signed off, but no solve results are stored with this part.</b> ${esc(String(b.status.msg || '').replace(/^Signed off:?\s*/i, '').replace(/([^.!?])$/, '$1.'))}` : '<b>Nothing to report yet.</b>'} Run a Full check to create the report.${b.solve?.mode === 'coarse' && b.coarse?.sf != null ? ` The quick look (safety factor ${f2(b.coarse.sf)}) is not a report.` : ''} <a href="part.html?p=${enc}">Back to the part</a></div>`;
      // part.js rule for the same button: no analysis has run and the part is not done = nothing to download, so the zip is hidden
      $('zip').classList.toggle('hide', !r && b.status?.state !== 'done');
      if (!r) { $('zip').title = 'No results yet, so the zip holds only the part, its setup and your notes. Run a Full check to add the results and report.'; $('print').disabled = true; $('print').title = 'Nothing to print yet: run a Full check first'; }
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
