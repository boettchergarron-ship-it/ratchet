import { sig4 } from './numfmt.js';
import { probePhrase, singRegion } from './fea-model.js';
import { AI_NAME, AI_NAME_CAP } from './names.js';
// Small helpers every page script shares: one copy, imported where needed.
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sent = (s) => { s = String(s ?? '').replace(/_/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
// Shared by the parts list and the part page: one rule for "running but silent".
export const STALL_MS = 45 * 60e3;
// one status for an answer that sent the part back to the step that redoes it (server change_gate, part page changeGate).
// The home row and the part page both read this word, so they never say "Agent working" where the other says "Changes requested".
export const CHANGE_WORD = 'Changes requested';
export const changeStatus = (redoGate, stepLabel) => (redoGate ? `${CHANGE_WORD} · ${stepLabel}` : '');
// Question short titles (server QUESTION_TITLE too): one name per Question in card, toast, Feed and home Recent activity
export const QTITLE = { brief: 'Confirm the brief', concepts: 'Pick a concept to build', cad_review: 'Check the CAD geometry', setup: 'Approve the FEA inputs', report: 'Sign off the final report' };
// One rule for the part page and the report: stored results belong to an earlier geometry revision while the loop has not
// finished the Analysis step of this one (a done analysis, or one that failed on the SF verdict, owns them).
const LOOP = ['brief', 'concepts', 'cad', 'cad_review', 'setup', 'analysis', 'optimize', 'report', 'done'];
// results of an earlier geometry revision. geomNewer: the server's bundle.geom_newer (the uploaded STEP or the CAD script is newer than the results; a frame never is).
// At the setup and analysis gates a known geomNewer decides (a frame solved once, then set_status(analysis), is current);
// unknown, or at an earlier gate (the agent is reworking the CAD), the gate rule stands.
export const revStale = (st, r, geomNewer) => {
  if (!r || !st?.gate) return false;
  const g = LOOP.indexOf(st.gate);
  if (g > LOOP.indexOf('analysis')) return false;
  if (typeof geomNewer === 'boolean' && g >= LOOP.indexOf('setup')) return geomNewer;
  if (geomNewer === false && st.results_current) return false;   // solved after the status was last set, on this geometry
  return !(st.gate === 'analysis' && (st.state === 'done' || (st.state === 'failed' && r.pass === false)));
};
const ageTxt = (ms) => ms < 3600e3 ? `${Math.round(ms / 60e3)} min` : ms < 48 * 3600e3 ? `${Math.round(ms / 3600e3)} h` : `${Math.round(ms / 86400e3)} d`;
// a log line in user words: the engine file a solve ran on (kept in the log for the time estimate) and note ids stay out
// engine lines that name files or part ids read as plain events; the raw line stays in the feed row's title
const PLAIN_LOG = [
  [/^You withdrew Note n-\d+$/, 'You withdrew a note'],
  [/^read \S+$/, 'Read the part files'],
  [/^Writing cad\/part\.py$/, 'Writing the CAD script'],
  [/^Running engine faces$/, 'Listing the CAD faces'],
  [/^Viz (\w+) written$/, (_, l) => l === 'cad' ? 'CAD preview ready' : `${l[0].toUpperCase()}${l.slice(1)} mesh preview ready`],
  [/^Saved pics\/([\w-]+)\.png$/, (_, n) => `Saved the “${n.replace(/[_-]/g, ' ')}” picture`],
  [/^cad\/part\.step (?:written|measured): (\d+) solid\(s\).*$/, (_, n) => `CAD model built: ${n} solid${n === '1' ? '' : 's'}`],
  [/^cad\/part\.step written; meshing starts.*$/, 'CAD file written; meshing it'],
  [/^STEP built from cad\/part\.py$/, 'STEP file built from the CAD script'],
  [/^(\d+) faces -> cad\/faces\.json$/, '$1 CAD faces listed'],
  [/^Engine: (\d+) faces found$/, '$1 CAD faces found'],
  [/^(\d+) triangles -> viz\/cad\.json$/, (_, n) => `CAD preview ready (${(+n).toLocaleString('en-US')} triangles)`],
  [/^export\/ written: (\d+) files.*$/, 'Export package written: $1 files'],
  // the upload is logged as "over MCP" with its byte count for both the browser upload page and a curl PUT, which the server cannot tell apart,
  // so the feed does not name the upload page ("via the upload page" was wrong for a curl PUT)
  [/^(STEP (?:uploaded|imported from .+?))(?: over MCP| in the console)? \(\d+ bytes\)$/, '$1'],
  [/^STEP uploaded (?:over MCP )?\(\d+ bytes\) as mating part (\w+)$/, 'STEP uploaded as mating part $1'],
  [/^Mating STEP uploaded in the console: (.+?) \(\d+ bytes\)$/, 'STEP uploaded as mating part $1'],
  [/^setup\.json saved from the console/, 'Setup saved from the console'],
  [/ -> dfm\.json$/, ''],
  [/cad\/part\.step/g, 'the STEP file'],
  // solver lines: mesh level first, engine keys (vm_max, push_root_vm, n_min, ccx, C3D10) as words, 4 significant figures
  [/^\[(coarse|fine)\] ccx done$/, (_, l) => `${cap(l)} mesh solve done`],
  // the solver's kill line carries its advice (mesh.size_mm ...): the plain event reads here, the raw line stays in the row's title
  // the engine writes "ccx was killed": match both spellings, this rule runs before ccx becomes "solver"
  [/^\[(coarse|fine)\] (?:ccx|solver) was killed[\s\S]*$/, (s, l) => {
    const need = s.match(/Estimated (\S+ GB)/), free = s.match(/vs (\S+ GB) available/);
    // the engine's estimate can sit below the free figure (the solver's peak was higher): show the pair only when it explains the kill
    const fit = need && free && parseFloat(need[1]) > parseFloat(free[1]);
    return `${cap(l)} mesh ran out of memory${fit ? ` (${need[1]} needed, ${free[1]} free)` : ''}`;
  }],
  [/^\[(coarse|fine)\] (\d+) nodes, (\d+) \w+ elements.*$/, (_, l, n, e) => `${cap(l)} mesh: ${(+n).toLocaleString('en-US')} nodes, ${(+e).toLocaleString('en-US')} elements`],
  [/^\[(coarse|fine)\] connections: (.*); \d+ model lines$/, (_, l, c) => `${cap(l)} mesh: connections ${c}`],
  [/^\[(coarse|fine)\] ((?:\w+=\S+\s*)+)$/, (_, l, kv) => `${cap(l)} mesh: ${pairs(kv)}`],
  [/^coarse only: (.*?)(?: SF (\S+))?$/, (_, kv, sf) => `Quick look: ${pairs(kv)}${sf ? `, safety factor ${sig(sf)}` : ''}`],
  // no probes = nothing was compared, so the mesh is not checked (fea-model.js meshCheck), never "converged"
  [/^coarse->fine no convergence probes (Converged|Unconverged)$/, () => 'Coarse to fine mesh: not checked (no convergence probes ran)'],
  [/^coarse->fine no convergence probes: not checked/, () => 'Coarse to fine mesh: not checked (no convergence probes ran)'],
  [/^coarse->fine (.*) (Converged|Unconverged)$/, (_, kv, c) => `Coarse to fine mesh: ${[...kv.matchAll(/(\w+) ([+-]\S+)/g)].map(([, k, v]) => `${key(k)} ${v}`).join(', ') || kv} · ${c === 'Converged' ? 'converged' : 'not converged'}`],
  [/^(\w+) (\S+) vs (\S+): ([+-]\S+) (PASS|FAIL)$/, (_, k, v, ref, d, p) => `${cap(key(k))} ${sig(v)}${unit(k)} vs expected ${sig(ref)}${unit(k)} (${d}): ${p}`],
  // the engine's full SF line: the criteria stress is the verdict stress, outside the excluded zones when criteria.exclude names any
  [/^SF (\S+) \(required (\S+), criteria stress \w+(?: outside ([^)]+?))? (\S+) MPa( @ step \S+)?\) (PASS|FAIL)$/, (_, s, r, o, v, at, p) => `Safety factor ${s} (required ${r}, verdict stress${o ? ` (outside ${o})` : ''} ${sig(v)} MPa${at || ''}): ${p}`],
  [/^SF (\S+) \(required (\S+), (\w+) (\S+)\) (PASS|FAIL)$/, (_, s, r, k, v, p) => `Safety factor ${s} (required ${r}, ${key(k)} ${sig(v)}${unit(k)}): ${p}`],
  [/^fatigue n_min (\S+) at node (\d+) \(required (\S+)\) (PASS|FAIL)$/, 'Fatigue safety factor $1 (required $3): $4'],
  [/^fdm layer n_min (\S+) at node (\d+) \(required (\S+)\) (PASS|FAIL)$/, 'Layer safety factor (across the print layers) $1 (required $3): $4'],
  [/\b(vm_max|n_min|umax|\w+_vm)\b/g, (k) => key(k)],
  [/\bccx\b/g, 'solver'],
  // mesher lines: "[mesh] gmsh could not mesh the model (surface 5 self-intersects)" reads as the mesher and a CAD face
  [/^(Solver or mesher failed: )?\[(mesh|coarse|fine)\] gmsh could not mesh the model \(surface (\d+) ([^)]*)\)$/, (_, f, l, n, why) => `${f ? 'Mesher failed: ' : l === 'mesh' ? '' : `${cap(l)} mesh: `}could not mesh the model, face ${n} ${why}`],
  [/\bgmsh\b/g, 'mesher'],
];
// engine keys in plain words, for the report's tables and sentences too
// node ids are dropped: "at node 27983" / "(node 5)" mean nothing to the user
// vmLabel: what vm_max is called. It is the verdict stress only when no region is excluded from the safety factor; with criteria.exclude the SF uses the peak outside those regions, so vm_max is just the peak over the part
// Two rules for the part header pill and the report's status line (part.js tick, report.js headerStatus).
// A finished result names no loop step when none was ever recorded: "Done", not the default "Done · Brief".
export const namesStep = (stShort, b) => b.status?.gate !== 'done' && !(stShort === 'done' && !b.status?.gate && !!b.results);
// A finished, current result on an unconverged mesh reads "Solved, not proven" whatever step the part was left at.
// the one first line of an unconverged result, on every surface (part tile, chip, Results, report); its number stays, shown greyed as an estimate
export const NOT_PROVEN = 'Not proven yet: refine the mesh';
// First line of a solved result that is not proven. stop = results.mesh_passes.stop: why the engine's own refinement ended
// (pass_cap, node_limit, singular, stalled), or null when it did not refine. The engine's stop_reason goes on the next line.
export const NOT_PROVEN_BY = { node_limit: 'Not proven yet: node limit reached', singular: 'Not proven yet: the peak keeps growing as the mesh gets finer', stalled: 'Not proven yet: result still changing' };
export const notProven = (stop) => NOT_PROVEN_BY[stop] || NOT_PROVEN;
// the plain answer to "does it pass?" for an unproven result, before any mesh wording
export const NOT_PROVEN_PLAIN = 'This is not yet a yes or a no: the stress had not settled when the check ended, so the safety factor is only an estimate.';
// ---- one place for the words around a result (R19c) ----
// Terms a reader may not know, each explained ONCE here; title text and help read this table, never their own copy.
export const GLOSS = {
  'Verdict stress': 'The highest von Mises stress outside any excluded zone. The safety factor compares it with the yield strength.',
  'Max displacement': 'The largest movement of any point of the part, in mm.',
  'von Mises': 'One number that sums up the stress at a point, so it can be compared with the yield strength.',
  'fine mesh': 'The finest of the meshes the check used. The answer is read from it.',
};
// html for text that names a glossary term: the term carries its explanation as a title
export const glossed = (label) => (GLOSS[label] ? `<abbr class="gloss" title="${esc(GLOSS[label])}">${esc(label)}</abbr>` : esc(label));
// The one name of a selection (a key of setup.regions) for a person: its faces ("Face 1", "Faces 1, 2 and 3") or the box it covers
// ("the region x 2 to 20 mm"). A key the setup does not define (ALL, an inline region text) is returned as it is. Never the raw key.
export function regionName(key, setup, faceName = (id) => `Face ${id}`) {
  const r = typeof key === 'string' ? setup?.regions?.[key] : null;
  if (!r || typeof r !== 'object') return key;
  const ids = (Array.isArray(r.faces) ? r.faces : []).map((f) => faceName(f).replace(/^Face (\d+).*$/, '$1'));
  if (ids.length) return `${ids.length === 1 ? 'Face' : 'Faces'} ${ids.length > 1 ? `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}` : ids[0]}`;
  const b = r.box && typeof r.box === 'object' ? Object.entries(r.box).filter(([a, v]) => 'xyz'.includes(a) && Array.isArray(v) && v.length === 2) : [];
  if (b.length) return `the region ${b.map(([a, v]) => `${a} ${sig4(v[0])} to ${sig4(v[1])} mm`).join(' and ')}`;
  return 'a marked region';
}
// every key of setup.regions that a sentence names reads as regionName (the engine's report text and the part page share this)
export function nameRegions(text, setup) {
  const keys = Object.keys(setup?.regions || {}).filter((k) => /^[A-Za-z0-9_]{2,}$/.test(k)).sort((a, b) => b.length - a.length);
  if (!keys.length) return text;
  return String(text).replace(new RegExp(`(?<![\\w.])(${keys.join('|')})(?![\\w])`, 'g'), (m, k) => regionName(k, setup));
}
// A formula as readable maths: "FL^3/3EI" -> "F L³ / (3 E I)", "P L^3/(3EI)" -> "P L³ / (3 E I)". Text with no such term is returned unchanged.
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
export function mathText(s) {
  const sp = (w) => (/^\d*[A-Z]{2,4}$/.test(w) ? w.replace(/(?<=[A-Z\d])(?=[A-Z])/g, ' ') : w);
  return String(s ?? '').replace(/([A-Za-z0-9]+)\^(\d+)/g, (m, b, e) => `${sp(b)}${[...e].map((d) => SUP[d]).join('')}`)
    .replace(/ ?\/ ?\(?(\d*[A-Z]{2,4})\)?(?![\w(])/g, (m, w) => ` / (${sp(w)})`);
}
// Lines of one result block: each line is its own block and ends in a space, so no sentence runs into the next however the text is read.
export const lineBlock = (parts) => parts.filter(Boolean).map((p) => `<span class="vl">${p}</span> `).join('');
// Setup data keeps shouting identifiers (BOSSES, PIVOT_ZONE): shown to a person as words, "Bosses", "Pivot zone". Mixed-case text is left as it is.
export const plainToken = (t) => (typeof t === 'string' && /^[A-Z][A-Z0-9_]*$/.test(t) && /[A-Z]{2}/.test(t) ? t.toLowerCase().replace(/_+/g, ' ').replace(/^./, (c) => c.toUpperCase()) : t);
// The one way to join sentences (R20e): each part is trimmed, ends in a full stop (or ! ? : keeps its own mark) and is followed by one space, so two sentences never run together.
export const joinSentences = (parts) => parts.filter((p) => p != null && String(p).trim()).map((p) => { const t = String(p).trim(); return /[.!?]$/.test(t) ? t : `${t}.`; }).join(' ');
// results.mesh_passes.stop of a result, null when the engine did not refine
export const stopOf = (r) => r?.mesh_passes?.stop ?? null;
// One line under the first line of an unproven result: how far the engine's own refinement got ("Refined by the engine: 2 of 3 passes, element size 4 mm, then 2.67 mm."). '' when it did not refine.
export function meshPassLine(r) {
  const m = r?.mesh_passes, ps = Array.isArray(m?.passes) ? m.passes : [];
  if (!m || !(m.run >= 1)) return '';
  const sz = ps.map((p) => Number(p?.fine_mm)).filter((x) => x > 0).map((x) => `${+x.toPrecision(3)} mm`);
  const set = Number(m.start_size_mm);
  const own = set > 0 && Number(ps[0]?.fine_mm) < set ? ` These are the finer mesh of each pass, smaller than your Element size of ${+set.toPrecision(3)} mm.` : '';
  return `Refined by the engine: ${m.run}${m.max ? ` of ${m.max}` : ''} ${m.run === 1 ? 'pass' : 'passes'}${sz.length ? `, element size ${sz.join(', then ')}` : ''}.${own}`;
}
// the engine's own words for why refining ended, unchanged ('' when proven or not given)
export const stopReasonOf = (r) => (r?.mesh_passes?.proven ? '' : String(r?.mesh_passes?.stop_reason || ''));
// Q3: the governing peak sits in a connection's own region (a singular point: refining makes it grow). null when it does not, when the region is already excluded, or when nothing is at stake.
// The kind comes from the connection's own type; region = what criteria.exclude takes (a name, or the inline region as JSON).
export function singularAt(r, setup) {
  const sf = r?.sf, at = sf?.at, con = at?.connection, reg = singRegion(at);
  if (!con || !reg || !(sf.pass === false || r.converged === false || stopOf(r) === 'singular')) return null;
  const key = (x) => (typeof x === 'string' ? x : JSON.stringify(x));
  if ([...(setup?.criteria?.exclude || []), ...(sf.exclude || [])].some((x) => key(x) === reg)) return null;
  const c = (setup?.connections || []).find((x) => x?.name === con), t = c?.type;
  const kind = t === 'bolt' ? (c.thread != null && key(c.thread) === reg ? 'bolt thread' : 'bolt head') : t === 'bonded' ? 'bonded joint' : t || 'connection';
  return { name: con, kind, region: reg, raw: at.connection_region, label: `singular point at ${kind} ${con}` };
}
// The zone that holds the governing peak and that the one "Exclude this zone and re-evaluate" button leaves out of the check:
// a connection's region (singularAt) or, failing that, the support region the peak sits on (the engine marks it in sf.at.support).
// raw = what criteria.exclude takes. null when the result names no zone, the zone is already excluded, or nothing is at stake.
export function peakZone(r, setup) {
  const s = singularAt(r, setup); if (s) return s;
  const sf = r?.sf, sup = sf?.at?.support;
  if (typeof sup !== 'string' || !sup || !(sf.pass === false || r.converged === false || stopOf(r) === 'singular')) return null;
  if ([...(setup?.criteria?.exclude || []), ...(sf.exclude || [])].includes(sup)) return null;
  return { name: sup, kind: 'support', region: sup, raw: sup, label: `peak at support ${sup}` };
}
// The next-steps list (fea-model.js nextSteps) as html: one renderer for the Details panel and the "See what to do next" list.
// The first step that has a button gets the one primary button.
export const stepsHtml = (steps) => {
  let prim = false;
  return steps.length ? `<ol class="nextsteps">${steps.map((s) => { const p = s.button && !prim ? (prim = true) : false; return `<li>${esc(s.text)}${s.button ? ` <button type="button" class="sm${p ? ' primary' : ''}" ${s.button.attr}="1">${esc(s.button.label)}</button>` : ''}</li>`; }).join('')}</ol>` : '';
};
export const resultUnproven = (stShort, agentWorking, b) => stShort === 'done' && !agentWorking && !b.consistency && b.results?.converged === false && !revStale(b.status, b.results, b.geom_newer);
export const engineWords = (s, vmLabel) => String(s).replace(/(Layer strength \([^)]*\)): n_min\b/g, '$1: layer safety factor').replace(/\bfdm layer n_min\b/g, 'layer safety factor').replace(/\b\d{4,}(?= (?:nodes|elements|triangles|boundary triangles|faces)\b)/g, (n) => (+n).toLocaleString('en-US')).replace(/\s*\(node \d+\)|,? at node \d+/g, '').replace(/\b(vm_max|n_min|umax|tip_uz|\w+_vm)\b/g, (k) => (k === 'vm_max' && vmLabel ? vmLabel : key(k))).replace(/\bC3D10\b/g, '10-node tetrahedra').replace(/\bccx\b/g, 'solver').replace(/\bAnalysis \(engine\)/g, 'Analysis');
function cap(s) { return s[0].toUpperCase() + s.slice(1); }
// a decimal that ends in 5 (16.715, the engine's 5 figures) rounds up, as the part page rounds the raw 16.7154; binary 16.715 is 16.71499.. and toPrecision alone gave 16.71
function sig(v) { const x = Number(v); return Number.isFinite(x) ? (+(x * (1 + 4 * Number.EPSILON)).toPrecision(4)).toLocaleString('en-US', { maximumFractionDigits: 20 }) : v; }
// what a vm_max log key is called: logText sets it for one call (the peak over the whole part when the SF leaves regions out)
let VM = 'verdict stress';
function key(k) {
  const pp = k !== 'vm_max' && Object.prototype.hasOwnProperty.call(PROBES || {}, k) ? probePhrase(PROBES[k]) : null;   // a setup probe reads as what it is
  return pp ? pp : k === 'vm_max' ? VM : k === 'verdict' ? 'verdict stress' : k === 'tip_uz' ? 'tip deflection' : k === 'umax' ? 'max displacement' : k === 'n_min' ? 'fatigue safety factor'
    : /^\w+_vm$/.test(k) ? `von Mises at ${k.slice(0, -3).replace(/_/g, ' ')}` : /^f\d+$/.test(k) ? `mode ${k.slice(1)} frequency`
      : /^bf\d+$/.test(k) ? `buckling factor ${k.slice(2)}` : k.replace(/_/g, ' ');
}
// a probe's own field (setup.probes, given to logText) decides its unit; the name is only a guess for keys the setup does not define ("top_syy" is a stress)
let PROBES = {};
function unit(k) { const f = PROBES?.[k]?.field; return f === 'S' ? ' MPa' : f === 'U' ? ' mm' : /vm|^sig/.test(k) ? ' MPa' : /^f\d+$/.test(k) ? ' Hz' : /^u|_u[xyz]$/.test(k) ? ' mm' : ''; }
// a multi-step run logs "vm_max=178.2@static": the value of that step, said as "(step static)"
function pairs(kv) { return kv.trim().split(/\s+/).map((p) => { const [k, w] = p.split('='), [v, st] = String(w).split('@'); return `${key(k)} ${sig(v)}${unit(k)}${st ? (st.includes(',') ? ` (steps ${st.split(',').join(' and ')}, equal)` : ` (step ${st})`) : ''}`; }).join(', '); }
export const logText = (m, vmLabel = '', probes = null) => { VM = vmLabel || 'verdict stress'; PROBES = probes || {}; try { return logText0(m); } finally { VM = 'verdict stress'; PROBES = {}; } };
// the note, then the reply; quoted words are shown verbatim, never run through the engine-word rules
// item 6: the note sentence from the structured event (ev) and its note {id, text, reply}; the string entry reads the message into the same fields
const NOTE_EV = new Set(['note-added', 'note-applied', 'note-rejected']);
export const noteText = (ev, note) => {
  const q = (t) => `“${t}”`;
  if (ev === 'note-added') return `You added a note: ${q(note?.text)}`;
  return `${AI_NAME_CAP} ${ev === 'note-applied' ? 'applied' : 'rejected'} your note: ${q(note?.text)}${note?.reply ? ` · its reply: ${q(note.reply)}` : ''}`;
};
// a log line object ({msg, ev, note}): a note line with its structured fields reads from them, any other line from its message text
export const logLine = (l, vmLabel = '', probes = null, setup = null) => (NOTE_EV.has(l?.ev) && l.note ? noteText(l.ev, l.note) : nameRegions(logText(l?.msg, vmLabel, probes), setup));   // a selection key in a log line reads as its faces, like everywhere else
const logText0 = (m) => {
  const raw = String(m || '').replace(/, engine \S+$/, '');
  const add = raw.match(/^You added Note n-\d+: ([\s\S]*)$/);
  if (add) return noteText('note-added', { text: add[1] });
  const ag = raw.match(/^Agent (applied|rejected) Note n-\d+: ([\s\S]*?)(?: \| reply: ([\s\S]*))?$/);
  if (ag) return noteText(ag[1] === 'applied' ? 'note-applied' : 'note-rejected', { text: ag[2], reply: ag[3] });
  return PLAIN_LOG.reduce((s, [re, to]) => s.replace(re, to), raw);
};
// null when not stalled, else { label, title } with the real age ("No update for 25 h")
// solving: a console solve is running on this PC. It needs no report from the agent, so it is never stalled, however long it takes
export function stall(state, updated, now = Date.now(), solving = false) {
  const t = Date.parse(updated || '');
  if (solving || state !== 'running' || isNaN(t) || now - t <= STALL_MS) return null;
  const a = ageTxt(now - t);
  return { label: `No update for ${a}`, age: a, title: `Running, but ${AI_NAME} has not reported for ${a}. Check the Activity log, or ask ${AI_NAME} to continue the job.` };
}

// Activity log runs. A run opens at "solve started" (console) or "... job submitted over MCP" (agent) and closes at its own finish,
// stop or failure line, which is filed inside that run; a closing line with no start in the history (an older run) opens a run of
// its own, so the numbers cover the whole history. An agent run from before MCP submits were logged starts at the engine's
// "setup read" line. The engine's "read" lines inside a console solve or an MCP job (a topology job reads several times, a
// refused mesh reads again) belong to that job: one submit is one run.
// every end message the server writes for a console solve (server.py solve work())
// a stopped job ends its run in the queue too ("job stopped by user (Stop job)", "the job stopped without a result"), so it never reads "(queued)" after the stop
export const RUN_END = /^(solve (finished|stopped)|(console |the )?job stopped|Run failed|Solver or mesher|Solved, but|Run refused|The solver|The run finished)/i;
const isHead = (l) => /^solve started/i.test(l.msg) || /job submitted over MCP/i.test(l.msg);
export const isRunStart = (l) => isHead(l) || (l.step === 'setup' && /^read /i.test(l.msg));
// rows: log lines {t, step, msg} oldest first -> runNo[i] (run of rows[i], 0 = before any run), runStart[n],
// gap[i] (a line between a run's end and the next start), and the state after the last row (run, open, soloOpen)
export function runGroups(rows) {
  const runNo = [], runStart = [], runBegan = [], runQueued = [], gap = [];
  let run = 0, open = false, soloOpen = false;
  for (const l of rows) {
    gap.push(run > 0 && !open && !isRunStart(l) && !RUN_END.test(l.msg));
    if (isRunStart(l)) {
      // a head line always opens a run; an engine "read" line opens one only outside a console solve or MCP job
      if (isHead(l) || !(open && soloOpen)) { runStart[++run] = l.t; soloOpen = isHead(l); }
      open = true;
    } else if (RUN_END.test(l.msg)) { if (!open) runStart[++run] = l.t; open = false; }
    // a run that waited in the queue: runBegan[n] is when its turn came (the queue's "our turn" line), runStart[n] when it was submitted
    // item 5: the queue's structured ev ("queue-turn", "queue-wait") decides; the message text only reads a stored line with no ev
    const turn = l.ev === 'queue-turn' || (l.ev == null && /^our turn/i.test(l.msg || ''));
    if (run > 0 && open && l.step === 'queue' && turn && runBegan[run] == null) runBegan[run] = l.t;
    // a run still waiting in the queue (a "waiting" line, no "our turn" yet) has been submitted, not started
    const wait = l.ev === 'queue-wait' || (l.ev == null && /^waiting/i.test(l.msg || ''));
    if (run > 0 && open && l.step === 'queue' && wait && runBegan[run] == null) runQueued[run] = true;
    runNo.push(run);
  }
  return { runNo, runStart, runBegan, runQueued, gap, run, open, soloOpen };
}

// The 3D view's data file is rewritten by a solve under the same name (viz/fine.json again), so the shown view is stale when the server's stamp of that file
// differs from the stamp it was loaded at: the legend's top and the pins then come from the old run, not the verdict's. One test for the first view after a solve and a reload.
export const vizStale = (loadedStamp, nowStamp) => loadedStamp != null && nowStamp != null && loadedStamp !== nowStamp;
