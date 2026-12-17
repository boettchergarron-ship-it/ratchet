// The run status: ONE object (state, stage, started time, queue blocker, elapsed) and ONE clock for a queued or running solve.
// The header pill and bar, the status line, the viewer banner, the Details alert and the State row all render from runStatus():
// the short label is `short`, the one long explanation is `long` (Details only). Elapsed runs from the run's own submit time, so it
// keeps counting through the queue wait and into the run and never resets.
export const NO_ESTIMATE = 'No time estimate: this part has no earlier run of this kind.';
import { count } from './numfmt.js';
export const dur = (n) => { n = Math.max(0, Math.round(n)); return n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60} s`; };
// THE elapsed time: every duration the part page shows for a run (queue wait, this pass, whole run, STEP build) is this, from a start time and the clock's now
export const since = (startMs, now = Date.now()) => dur(Math.max(0, Math.floor((now - startMs) / 1000)));
// the one tick: paint() runs every second and when the tab comes back (a hidden tab's timers are slowed down; the text is then caught up at once). `env` lets a test fake the timer.
export function startClock(paint, env = globalThis) {
  const go = () => { try { paint(); } catch { /* a paint error must not stop the clock */ } };
  const id = env.setInterval(go, 1000);
  env.document?.addEventListener?.('visibilitychange', go); env.addEventListener?.('focus', go); env.addEventListener?.('pageshow', go);
  return () => env.clearInterval(id);
}
const STEP = { queue: 'waiting for another run to finish', start: 'starting the solver', cad: 'building the geometry', faces: 'building the geometry', setup: 'checking the setup', mesh: 'meshing', fea: 'solving', results: 'reading the results', viz: 'drawing the result pictures' };
export const stepText = (s) => (STEP[s?.step] ? STEP[s.step] + (s.level && s.level !== 'mesh' ? `, ${s.level} mesh` : '') + (s.level === 'coarse' && s.mode !== 'coarse' && ['results', 'viz'].includes(s.step) ? ' (the fine mesh follows)' : '') : 'starting');
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
const ms = (v) => { if (typeof v === 'number') return v < 1e12 ? v * 1000 : v; const t = v == null ? NaN : Date.parse(v); return t; };
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
// the server's queue_state ("queued", "stopped-in-queue", "started") says whether a run is waiting or has begun
export const queueStateOf = (status, solve) => status?.queue_state || (solve?.queued ? 'queued' : solve?.starting ? 'starting' : 'started');
// the three phases of a run that is active: Starting (pressed, the engine has not answered yet), Queued (it waits for the engine), Running. One word each, every place uses it
// a parts-list row (server summary: state + phase) in the same words: the home chips, counts and filters call this, never p.state directly
export const rowPhase = (p) => (p?.state === 'running' || p?.state === 'queued') ? runPhase({ state: 'running' }, { queue_state: p.phase === 'starting' ? 'starting' : p.phase === 'queued' || p.state === 'queued' ? 'queued' : 'started' }) : null;
export const runPhase = (solve, status) => { const q = queueStateOf(status, solve); return solve?.state !== 'running' ? null : q === 'queued' ? 'queued' : q === 'starting' ? 'starting' : 'running'; };
// when this page first saw the active run: the clock's last resort when the server gave no start time
let seen = null;
// who holds the engine: a named part, another program on this PC, or an unknown run; and since when
export function blockerOf(q, now = Date.now()) {
  const since = Number.isFinite(ms(q?.since)) ? ms(q.since) : Number.isFinite(q?.head_min) ? now - q.head_min * 60000 : NaN;
  const who = q?.part ? `part ${q.part}` : q?.outside ? 'another program on this PC' : 'another run on this PC';
  return { who, since: Number.isFinite(since) ? since : null, limit: q?.limit_min };
}
// A mesh build is a run of its own kind in this one object (kind 'mesh'): running or queued it is the active run; ended it is `last`, said apart from the last solve
// (a mesh build has its own record, `meshRun` = bundle.mesh_run: a built, failed or stopped build never replaces the last solve's record, results.json or verdict).
const plural = (n, w) => `${count(n)} ${w}${Number(n) === 1 ? '' : 's'}`;
// A failure reason for the user: the engine's tags and file names (`[cad] part.py failed`) become a sentence ("The 3D model build failed.").
export function userWhy(msg) {
  let t = String(msg || '').replace(/^\s*(Solver or mesher failed|The solver exited with code \d+|Run failed|exit \d+)\s*:?\s*/i, '');
  t = t.replace(/\[\w+\]\s*(?:read|material)\b[^|]*\|?/gi, '|');   // the engine's progress lines ("[setup] read part", "[setup] material steel -> A36") are not a reason, even after a lead-in
  t = t.split('|').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/^\[\w+\]\s*/, '')).join('; ').replace(/:\s*;\s*/g, ': ');
  t = t.replace(/\bengine ended with unexpected exit code \d+/gi, 'the solver ended unexpectedly: it was stopped from outside or crashed');   // the worker was ended (another program, the PC) or died: no exit code for the user
  t = t.replace(/\b(invalid )(?:setup|brief)\.json\b/gi, '$1setup').replace(/\b(?:setup|brief)\.json\b/gi, 'the setup').replace(/\b[\w.-]+\.(?:py|step|stp)\b/gi, 'the 3D model build').replace(/\b[\w.-]+\.(?:jsonl?|out)\b/gi, 'a run file').replace(/(the 3D model build)(?:\s+the 3D model build)+/g, '$1');
  t = t.replace(/\s+/g, ' ').trim();
  return t ? cap(t).replace(/[.;]*$/, '.') : '';
}
export function meshLast(solve, mesh, meshRun) {
  const sv = solve || {}, mr = meshRun || {};
  if (mr.state === 'failed') { const why = userWhy(mr.msg); return { kind: 'mesh', state: 'failed', lead: 'Mesh build failed.', why, text: `Mesh build failed${why ? `: ${why.replace(/\.$/, '')}` : ''}` }; }
  if (mr.state === 'stopped') return { kind: 'mesh', state: 'stopped', lead: 'Mesh build stopped.', text: 'Mesh build stopped' };
  const at = ms(mesh?.at), end = ms(sv.end);
  if (!mesh || !Number.isFinite(at) || (Number.isFinite(end) && end >= at) || sv.state === 'running') return null;
  const took = (mesh.took_s > 0 ? ` in ${dur(mesh.took_s)}` : '') + (mesh.queued_s > 0 ? `, after waiting ${dur(mesh.queued_s)} in the queue` : '');   // build time and queue wait are two numbers
  return { kind: 'mesh', state: 'built', text: `Mesh built: ${plural(mesh.elements, 'element')}, ${plural(mesh.nodes, 'node')}${took}. Nothing was solved` };
}
export function runStatus({ solve, status, progress, mesh, meshRun, now = Date.now() } = {}) {
  const sv = solve || {}, qs = queueStateOf(status, sv), kind = sv.mode === 'mesh' ? 'mesh' : 'solve';
  if (sv.state !== 'running' || qs === 'stopped-in-queue') { seen = null; return { kind, state: qs === 'stopped-in-queue' && sv.state === 'running' ? 'stopped' : 'none', active: false, short: '', long: '', elapsedS: 0, last: meshLast(sv, mesh, meshRun) }; }
  if (seen == null) seen = now;
  const queued = qs === 'queued', starting = qs === 'starting', p = progress && progress.phase !== 'queued' ? progress : null;
  const starts = [ms(sv.at), ms(progress?.started)].filter(Number.isFinite);
  const startMs = starts.length ? Math.min(...starts) : seen;
  const elapsedS = Math.max(0, Math.floor((now - startMs) / 1000));
  // facts of this run (the engine's own log and files, never a forecast): the pass it is on, each finished pass, and when the solver last wrote output
  const pa = !queued && progress?.pass && Number.isFinite(ms(progress.pass.at)) ? progress.pass : null;
  const passes = !queued && Array.isArray(progress?.passes) ? progress.passes : [];
  const outMs = !queued ? ms(progress?.output_at) : NaN, outS = Number.isFinite(outMs) ? Math.max(0, Math.floor((now - outMs) / 1000)) : null;
  const passS = pa ? Math.max(0, Math.floor((now - ms(pa.at)) / 1000)) : null;
  const est = Number(sv.estimate_s) > 0 ? Math.round(Number(sv.estimate_s)) : 0;
  const generic = !p?.label || /^Starting the run$/i.test(p.label);
  const stage0 = queued ? 'Queued' : cap(generic ? (kind === 'mesh' ? 'building the mesh' : stepText(sv)) : kind === 'mesh' ? p.label.replace(/^mesh mesh: /i, '') : p.label);   // the engine names a mesh-only run's level "mesh": no "Mesh mesh:"
  const stage = pa ? stage0.replace(/\s*\(pass \d+ of \d+[^)]*\)/, '') : stage0;   // the pass is said once, with its own clock
  const upd = ms(progress?.updated), quietS = !queued && Number.isFinite(upd) && progress?.phase !== 'done' ? Math.floor((now - upd) / 1000) : 0;
  const pct = !queued && p && Number.isFinite(Number(p.pct)) && Number(p.pct) > 0 ? Math.round(Number(p.pct)) : null;
  const o = { kind, state: queued ? 'queued' : starting ? 'starting' : 'running', active: true, stage, startMs, startedAt: hhmm(startMs), elapsedS, est, pct, queue: null };
  const passTxt = pa ? ` · pass ${pa.n} of ${pa.of} for ${dur(passS)}` : '';
  const outTxt = outS == null ? '' : outS >= 120 ? ` · no solver output for ${dur(outS)}` : ` · solver output ${dur(outS)} ago`;
  const doneTxt = passes.map((x) => `pass ${x.n} took ${dur(x.took_s)} at ${Number(x.mesh_mm).toPrecision(2)} mm${Number.isFinite(x.nodes) ? ` (${count(x.nodes)} mesh points)` : ''}`).join('; ');
  Object.assign(o, { pass: pa, passS, passes, outS });
  const qb = queued ? blockerOf(sv.queue || status?.queue, now) : null;   // a queued run of any kind says what it waits for, in the short label too
  if (starting) { o.short = `Starting · ${dur(elapsedS)}`; o.word = 'Starting'; o.long = `Starting: your run was sent, and the engine has not answered yet (it is either queued behind another run or about to run). This line changes as soon as it does.`; o.over = false; o.quietS = 0; return o; }
  o.short = queued ? `Queued, waiting for ${qb.who} · ${dur(elapsedS)}` : `${stage}${passTxt} · ${dur(elapsedS)}${outTxt}`;
  o.word = queued ? 'Queued' : 'Running';
  const over = est && elapsedS > est;
  if (queued) {
    const b = blockerOf(sv.queue || status?.queue, now); o.queue = b;
    o.long = `Waiting for ${b.who}${b.since ? `, running since ${hhmm(b.since)}` : ''}. Your run starts when it ends. Stop cancels only your wait, not that run.${b.limit ? ` A run is stopped at its ${b.limit} min limit.` : ''}${est ? ` Once it starts, a run like this takes about ${dur(est)}.` : ''}`;
  } else {
    o.long = `${stage}, started ${hhmm(startMs)}, ${dur(elapsedS)}${est ? (over ? `, taking longer than the usual ${dur(est)}` : ` of about ${dur(est)}`) : ''}. ${est ? '' : `${NO_ESTIMATE} `}${pa ? `Now on pass ${pa.n} of ${pa.of} (element size ${Number(pa.mesh_mm).toPrecision(2)} mm), running ${dur(passS)}. ` : ''}${doneTxt ? `Finished: ${doneTxt}. ` : ''}${outS == null ? '' : outS >= 120 ? `The solver has written no output for ${dur(outS)}: a large pass can be quiet for a long time, but if this is not expected, Stop it. ` : `Last solver output ${dur(outS)} ago. `}${quietS >= 90 ? `No progress reported for ${dur(quietS)}. ` : ''}${kind === 'mesh' ? 'The mesh and its counts appear here when it is built; nothing is solved.' : 'Results appear here when it finishes.'}`;
  }
  o.over = !!over; o.quietS = quietS;
  return o;
}
// the STEP build ("Building the 3D model"): no duration is promised (no earlier run to base one on, settled); the elapsed time comes from the build's own start time
export function buildText(sx, now = Date.now()) {
  const t = ms(sx?.at);
  return `Building the 3D model from your STEP file${Number.isFinite(t) ? ` · ${since(t, now)}` : ''}`;
}
// the Stop button: while queued it cancels only this run's wait (the run holding the engine is not touched)
// the header shows the state word (badge) and then this label: the label never says the word again ("Starting  Starting · 3 s" -> "Starting for 3 s")
export function afterWord(word, short) {
  const w = String(word || '').trim(), t = String(short || '');
  if (!w || !t.toLowerCase().startsWith(w.toLowerCase())) return t;
  const rest = t.slice(w.length).replace(/^[\s,·:]+/, '');
  return /^\d/.test(rest) ? `for ${rest}` : rest;
}
// A label that does not fit its box is shortened at a word end, never inside a word (UX-1033; the full text goes in the title): the duration stays,
// the side facts (solver output, pass) go first from the end, then the first part loses its last words and ends with an ellipsis. `fits(text)` measures.
const TIME_SEG = /^(?:for )?\d+ (?:min(?: \d+ s)?|s)$/;
export function fitLabel(full, fits) {
  const t = String(full || ''); if (!t || fits(t)) return t;
  const segs = t.split(' · ');
  const keep = (a) => a.join(' · ');
  for (let i = segs.length - 1; i > 0 && !fits(keep(segs)); i--) if (!TIME_SEG.test(segs[i])) segs.splice(i, 1);
  if (fits(keep(segs))) return keep(segs);
  const rest = segs.slice(1), words = segs[0].split(' ');
  while (words.length > 1) { words.pop(); const c = keep([words.join(' ').replace(/[,;:]$/, '') + '…', ...rest]); if (fits(c)) return c; }
  return keep([words[0] + '…', ...rest]);
}
export const stopLabel = (r) => (r?.state === 'queued' ? 'Cancel my wait' : 'Stop');
export const stopTitle = (r) => (r?.state === 'queued' ? 'Cancel this run\'s wait. The run holding the engine keeps going; your setup is kept.' : 'Stop the running solve');
