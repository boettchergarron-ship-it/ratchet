// Pure model for the Mechanical-style part page: setup.json <-> Outline tree + Details rows.
// Canonical units (mm, N, MPa, N*mm, tonne/mm3). Every change returns a NEW setup (structuredClone).
// Setup keys the model does not know (optimize, checks, topology, ...) pass through untouched.
// UI-only key: a force-like item may carry `defineBy:'vector'`; run toEngine() before sending to the engine.

const clone = (x) => structuredClone(x);
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
const sig2 = (x) => Number(Number(x).toPrecision(2));
const num = (x) => typeof x === 'number' && Number.isFinite(x);
const cnt = (n) => (num(n) ? n.toLocaleString('en-US') : String(n)); // node and element counts with thousands separators, as the feed and report
const uniq = (base, names) => { let n = 1; while (names.includes(`${base} ${n}`)) n++; return `${base} ${n}`; };
// an unknown region name says how to make one and lists the Named Selections there are
import { userWhy } from './runstatus.js';
import { notProven as notProvenLine, NOT_PROVEN_PLAIN, peakZone, regionName, GLOSS, joinSentences } from './status.js';   // the one first line of an unproven result (status.js); status.js imports probePhrase back: used only inside functions, so the cycle is safe
import { AI_NAME, AI_NAME_CAP } from './names.js';
export const unknownRegion = (x, regs) => { const have = Object.keys(regs || {}); return `Unknown region "${x}": make it first under Model > Named Selections (right-click > Named Selection)${have.length ? `; existing: ${have.join(', ')}` : '; this setup has none yet'}`; };
const renameKey = (o, a, b) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === a ? b : k, v]));
const toList = (v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v);

// One stage rule for the home row, the part page and the report: the loop stage is the agent's gate only.
// A console save or solve never moves it; its outcome shows in the Results pill and the home row note instead.
// One frame rule for every page: a tube frame or truss (MCP solve_frame) has no STEP file, faces or mesh.
// Its model is the setup's nodes and members, so it never asks for an upload and never reads "no 3D model".
// a frame result (beam elements, no mesh) names its SF "Yield SF" on every surface (header, Results, report; the MCP says
// "lowest yield safety factor"); a solid result keeps its own name (solid: 'FEA SF' in the header, 'Static SF' in Results and the report)
export const sfName = (r, solid) => (r?.analysis === 'frame' ? 'Yield SF' : solid);
export const isFrame = (b) => !!b && (b.frame === true || b.setup?.analysis === 'frame' || b.results?.analysis === 'frame' || b.brief?.objective === 'frame analysis');
export const hasModel = (b) => !!b && !!(b.props || b.faces?.length || isFrame(b));
// THE test of "this part has a 3D model" (every page and message asks this one): the bundle says so, or the viewer has face ids on screen
export const has3D = (b, viewerFaces = 0) => viewerFaces > 0 || hasModel(b);
// THE test of "the 3D model is being built" (UX-1037; the status line, Details, the viewer and the header all ask this one): a build is running and the part has no model yet.
// The build record is written last, so a model that exists (props saved) ends the building text at once, whatever the record still says.
// The ONE build state (UX-1037): 'building' (a build runs, no model yet), 'preparing' (the model's properties exist but the build is still writing its
// 3D picture: the viewer has nothing to draw yet, and that is NOT "no model") or 'ready'. The Geometry item, the status line, the viewer and Details all read it.
export const buildState = (b, viewerFaces = 0, rec = b?.step_export) => (rec?.state !== 'running' || viewerFaces > 0 ? 'ready' : hasModel(b) ? 'preparing' : 'building');
export const BUILD_WORD = { building: 'Building the 3D model', preparing: 'Preparing the 3D picture' };
export const stepBuilding = (b, viewerFaces = 0, rec = b?.step_export) => buildState(b, viewerFaces, rec) === 'building';
export const stepPreparing = (b, viewerFaces = 0, rec = b?.step_export) => buildState(b, viewerFaces, rec) === 'preparing';
const ctxHas3D = (ctx) => ctx.hasModel ?? (ctx.facesCount === undefined || has3D({ props: ctx.props }, ctx.facesCount));   // a tree context names the answer (fea.js ctx) or gives the parts of it
// the colours of the 3D view's loads, one place: the arrow, the face tint of a load, and the body they sit on.
// Contrast of the arrow against the TINTED face (blend of tint over body at tint alpha) must stay >= 3 (non-text WCAG): test_r19g.mjs checks it.
export const LOAD_PALETTE = { arrow: 0x7f1d1d, tint: 0xf87171, tintSel: 0.45, tintNote: 0.14, body: 0x9ca3af, css: '#f87171' };   // css: the tint as the tree's scope colour for a Load
const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = (h) => 0.2126 * lin((h >> 16) & 255) + 0.7152 * lin((h >> 8) & 255) + 0.0722 * lin(h & 255);
export const blendHex = (top, a, under) => {
  const ch = (s) => Math.round(((top >> s) & 255) * a + ((under >> s) & 255) * (1 - a));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};
export const contrast = (x, y) => { const [a, b] = [lum(x), lum(y)].sort((p, q) => q - p); return (a + 0.05) / (b + 0.05); };
// a frame's margins: yield SF and the lower of the two buckling factors; the governing one is the lowest
export function frameMargins(r) {
  if (r?.analysis !== 'frame') return null;
  const b = r.buckling || {}, bk = [b.global?.value, b.member?.value].filter(num), buck = bk.length ? Math.min(...bk) : null, sf = num(r.sf?.value) ? r.sf.value : null;
  const all = [sf, buck].filter(num);
  return { sf, buck, buckReq: b.required ?? null, buckPass: b.pass ?? null, gov: all.length ? Math.min(...all) : null, by: buck != null && (sf == null || buck < sf) ? 'buckling' : 'yield' };
}

// a frame's governing member: the member the yield SF sits in and its von Mises stress at that step (the card names the member, not a verdict probe)
export function frameSfMember(r) {
  if (r?.analysis !== 'frame' || !r.sf?.member) return null;
  const vm = (r.members || []).find((m) => m.name === r.sf.member)?.steps?.[r.sf.step]?.vm_MPa;
  return { member: String(r.sf.member), mpa: num(vm) ? vm : null };
}

// ALL and every region without a body mean the Part only once the setup has mating parts
const hasMating = (s) => Array.isArray(s?.mating_parts) && s.mating_parts.length > 0;

// the vm_max probe's name when criteria.exclude leaves regions out of the SF: the region the probe is on, and "all regions" only when that region is ALL
export function vmPeakName(setup) {
  const reg = setup?.probes?.vm_max?.region;
  if (typeof reg !== 'string' || !reg) return 'Peak von Mises (probe region not in setup)';
  return `Peak von Mises (${reg.toUpperCase() === 'ALL' ? (hasMating(setup) ? 'part only' : 'all regions') : regionName(reg, setup)})`;   // ALL is the Part only (CONTRACT.md: a region without body means the Part)
}

// One sentence per outline-item state: the outline note and the Details panel both read it, so they never differ ("load case", never "step")
export const STATE_TEXT = {
  emptyCase: (name) => `"${name}" has no load: add one or delete the load case`,
  caseNoFace: (name) => `"${name}" has a load with no face: pick its face`,
  noFace: (what) => `${what}: pick its face`,
  // a load or support made from the brief's text: size and direction are known, only the face is missing
  briefNoFace: (what, from) => `${what}: ${from}, pick its face`,
  // the Mesh row before the first save: what the default means, in words
  defaultMesh: (size) => `Default mesh: pieces about ${size} mm. Used as is when you save; change it in Details.`,
};

// A load direction ('-Z', '+X') as the X, Y, Z components the part page's Force card asks for: the form and the page say the same thing
export const dirComponents = (dir) => { const m = /^([+-])([XYZ])$/.exec(String(dir || '').replace('−', '-')); return m ? ['X', 'Y', 'Z'].map((a) => `${a} ${a === m[2] ? (m[1] === '-' ? '−F' : 'F') : 0}`).join(', ') : ''; };

// One name per action, used by buttons, messages and tooltips (a message never says "Solve" when the button says "Full check")
export const ACTIONS = { full: 'Full check', quick: 'Quick look', mesh: 'Build mesh', addCase: 'Add load case', addLoad: 'Add another load (same load case)', copy: 'Copy details' };
export const RUN_OFF = `${ACTIONS.full} and ${ACTIONS.quick} are off`;
export const READY_WORD = `No AI connected: set up the part and press ${ACTIONS.full} here`;
// ONE answer to "what can this part do now": every next-step sentence and every panel reads it, so nothing tells the person to do what is off.
// Without a 3D model the Setup tools, the check and ordering are all off and the one next step is to add a model.
export const addModelDo = (canStep) => (canStep === false ? 'this part has no 3D model yet' : 'add a 3D model first: upload a STEP file or make a block by size in the 3D view');
export const canDo = (b, viewerFaces = 0, canStep) => {
  const model = has3D(b, viewerFaces);
  return { model, setup: model, check: model, order: model,
    // the sentence for "what to do next by hand", with no leading capital and no end stop
    next: model ? `add supports and loads in the Setup tab, then press ${ACTIONS.full}` : addModelDo(canStep),
    ready: model ? READY_WORD : `No AI connected: ${addModelDo(canStep)}` };
};

// a name is shown once in a title: 'Fixed Support "Fixed Support"' reads 'Fixed Support', 'Fixed Support "Fixed Support 1"' reads 'Fixed Support 1'
export const titled = (base, name, ...also) => (!name ? base : [base, ...also].some((b) => String(name).toLowerCase().includes(String(b).toLowerCase())) ? String(name) : `${base} "${name}"`);

// Raw numbers in report text: 4 significant figures at most, whole numbers from 1000 up, 1 decimal from 100; a tiny value reads in scientific notation (7.85e-9, not 0.000000007850)
export const tidy = (s) => s.replace(/-?\d+\.\d+(?:e[-+]?\d+)?%?|-?\d+e[-+]?\d+%?/gi, (t) => {
  const x = parseFloat(t);
  if (x !== 0 && Math.abs(x) < 1e-4 && !t.endsWith('%')) return (+x.toPrecision(4)).toExponential();
  const dt = /e/i.test(t) ? Infinity : (t.replace('%', '').split('.')[1] || '').length;
  // 4 significant figures at most, never padded past the digits written: "0.1" stays 0.1, not 0.1000
  const d = Math.min(dt, x === 0 || t.endsWith('%') ? 2 : Math.max(0, 3 - Math.floor(Math.log10(Math.abs(x)))));
  // a written decimal ending in 5 rounds up (16.715 reads 16.72, as the part page rounds the raw 16.7154); binary 16.715 is 16.71499.., so nudge by a few ulps first
  const xu = x * (1 + 4 * Number.EPSILON), n = Math.abs(x) >= 1000 ? Math.round(xu).toLocaleString('en-US') : xu.toFixed(Math.abs(x) >= 100 ? 1 : d);
  return (/^-0(\.0*)?$/.test(n) ? n.slice(1) : n) + (t.endsWith('%') ? '%' : '');
});

// a number at exactly sig significant digits, trailing zeros kept (6.59957e-5 at 4 reads 0.00006600), thousands separated;
// null for 0, tiny (< 1e-6) or huge values, which keep the caller's plain format
export const sigText = (x, sig) => {
  const n = Number(Number(x).toPrecision(sig));
  if (!Number.isFinite(n) || !n || Math.abs(n) >= 1e21 || Math.abs(n) < 1e-6) return null;
  return n.toLocaleString('en-US', { minimumSignificantDigits: sig, maximumSignificantDigits: sig });
};

// one rule (part page, report page, server change_gate) for an answer that sends the part back to work: 'change' at any gate,
// or at Report an option that asks for a rerun or redo (not an optimise option, not an accept-as-is one); REDO names the step that redoes it
export const REDO = { cad_review: 'cad', report: 'analysis' };
export const OPT_RE = /topolog|optimi|lighten|size it|sizing/i;
// an option that runs the Optimize step, by its action id (mcp_server.py action_id): 'optimise' always runs it ("Optimise again, vf 0.3");
// 'accept_optimise' ("Accept and optimise") runs it only before any optimisation has run (optDone); a declined one ("Accept, no optimisation") never does
export const isOpt = (id, optDone = false) => id === 'optimise' || (id === 'accept_optimise' && !optDone);
export const isRedo = (o) => o === 'change' || (/rerun|re-run|change|redo/i.test(o) && !OPT_RE.test(o) && !/accept|approve|as is|\bno\b|without/i.test(o));
export const redoGate = (gate, ans) => (ans === 'change' || (gate === 'report' && isRedo(String(ans ?? '')))) ? (REDO[gate] || gate) : null;

// a run refused at the account's node limit is a mesh-size choice, never a geometry fault. One reading for the part page
// (failInfo, the Mesh tree item) and the home row; null for any other message
// s: a solve record. The server sets code 'node_limit' and limit {level, nodes, cap, size_mm} from the engine's NODE_LIMIT fields
export function nodeLimit(s) {
  if (s?.code !== 'node_limit' || !s.limit) return null;
  const { level, nodes, cap, size_mm: sz, lo_mm: lo } = s.limit, n = (v) => Number(v).toLocaleString('en-US');
  // a refusal before any solve, not a failed solve: its own lead word on every surface
  return { nodes, cap, size: sz ?? null, lead: `${REFUSED_WORD} (mesh over the node limit).`, short: `Mesh too fine: ${n(nodes)} ${level} nodes, over the ${n(cap)} node limit`,
    why: `The ${level} mesh has ${n(nodes)} nodes, over the node limit of ${n(cap)}. Nothing was solved.`,
    // the engine's size range (lo_mm .. size_mm), the words job_status gives; never "or more": much coarser than a thin wall inverts elements
    next: `Set a coarser mesh (Mesh > Element size${sz ? ` ${sz} mm` : ''}${sz && lo && lo < sz ? `; any size from ${lo} to ${sz} mm will likely run` : ''}), then solve again.` };
}
// the one word for a run that ended without a result: a node-limit refusal is "Run refused" (before any solve), never a solve error.
// The part page's top bar and Loop steps, the report page and the home row read it
export const REFUSED_WORD = 'Run refused before any solve';
export const solveErrWord = (sv) => (nodeLimit(sv) ? REFUSED_WORD : 'Solve error');
// / a criterion row (SF, buckling, fatigue, print-layer; solid or frame) reads result failed from its own stored pass flag
export const critState = (pass, state) => (state === 'solved' && pass === false ? 'resfail' : state);
// a view of a previous revision's result is named so; the CAD view is the shape itself, never stale
export const viewLabel = (id, label, stale) => (id !== 'cad' && stale ? `${label} (previous rev.)` : label);
// whether a finished loop step's result failed (the red ✕ 'Finished, result failed'), from the part bundle b.
// The verdict the header shows decides (FEA result, fatigue, DFM). Analysis judges the static verdict an optimisation kept (static_results);
// with no optimisation the part's DFM fail fails Analysis, after one the rebuilt part's DFM belongs to Optimize; Done carries the final verdict.
export function stepFailed(b, g) {
  const resFailed = (r) => !!r && (r.pass === false || r.fatigue?.pass === false), optRan = !!(b?.size || b?.topo), dfmFail = b?.dfm?.pass === false;
  if (g === 'analysis') return resFailed(b?.static_results ?? b?.results) || (!optRan && dfmFail);
  if (g === 'optimize') return dfmFail || resFailed(b?.results);
  if (g === 'done') return resFailed(b?.results) || dfmFail;
  return false;
}
// an optimise run's confirming solve passed after the static Analysis result failed: the step says its failed result was
// superseded by the Optimize run (that result is no longer shown anywhere), not a bare red ✕ beside a passing header
export function stepSuperseded(b, g) {
  const failed = (r) => !!r && (r.pass === false || r.fatigue?.pass === false);
  return g === 'analysis' && !!(b?.size || b?.topo) && failed(b?.static_results) && !!b?.results && !failed(b.results) && b?.dfm?.pass !== false;
}
// the setup material differs from the brief's. Library keys (server: materials.resolve, the rule the MCP uses to map "steel"
// to A36) decide when both names are in the library; otherwise the setup name's grade tokens must appear in the brief's text
export function materialDiff(briefMat, setupMat, keys) {
  const sm = String((setupMat && typeof setupMat === 'object' ? setupMat.name : setupMat) || '');
  const bm = String((briefMat && typeof briefMat === 'object' ? briefMat.name : briefMat) || '').toLowerCase();
  if (!sm || !bm) return '';
  if (keys?.brief && keys?.setup) return keys.brief === keys.setup ? '' : sm;
  const smKeys = sm.toLowerCase().match(/[a-z]*\d[\w-]*/g) || [sm.toLowerCase()];
  return smKeys.some((k) => bm.includes(k)) ? '' : sm;
}
export function stageOf(gate) {
  return gate || 'brief';
}

// One mesh rule for the part page and the report: the engine's change_pct when it ran convergence probes;
// otherwise the verdict stress change between the last two levels, and the mesh is "Not checked" (converged null), never "Converged".
export function meshCheck(r) {
  // judged = the changes the verdict compares with the limit; pct may also hold the verdict stress change, shown only
  if (typeof r?.change_pct === 'number') return { pct: { change: r.change_pct }, judged: { change: r.change_pct }, probed: true, converged: r.converged ?? null };
  // the verdict stress: with criteria.exclude the vm_max probe is the peak over the whole part (excluded regions too), so the change
  // shown is the engine's per-level criteria stress (levels.<tag>.stress, key "verdict"), the stress the SF uses; none in older results
  const L = Object.values(r?.levels || {}), ex = !!r?.sf?.exclude?.length, vk = ex ? 'verdict' : 'vm_max';
  const at = (l) => (ex ? l?.stress : l?.probes?.vm_max), a = at(L[L.length - 2]), b = at(L[L.length - 1]);
  const vm = a > 0 && typeof b === 'number' ? { [vk]: ((b - a) / a) * 100 } : {};
  const c = Object.entries(r?.change_pct || {}).filter(([, x]) => typeof x === 'number');
  // the verdict stress change is listed beside the probes, so "largest change" never leaves it out
  if (c.length) return { pct: { ...vm, ...Object.fromEntries(c) }, judged: Object.fromEntries(c), probed: true, converged: r.converged ?? null };
  return { pct: vm, judged: {}, probed: false, converged: null };
}

export const SF_DEFAULT = 1.5;  // the preset required safety factor on yield
// What to change, from what actually failed: one rule for the part page's Results alert and the report's "What to change".
// A governing peak in a connection region is likely singular (job_results says so too); a mesh that did not converge needs a finer
// mesh, not a thicker part. A failed DFM check adds its Hard Rule line (dfm: the part's dfm.json).
// '' when nothing failed. Full sentences, each ending with a period.
export function dfmAdvice(dfm) {
  if (dfm?.pass !== false) return '';
  const n = (dfm.violations || []).length;
  return `Fix the ${n ? `${n} DFM Hard Rule ${n === 1 ? 'violation' : 'violations'}` : 'DFM Hard Rule failure'}${dfm.process ? ` for ${dfm.process}` : ''} (see Manufacturability).`;
}
// another global refine does not fit the engine's node limit (result mesh.max_nodes, the account's MAX_NODES): the next fine level
// has about fine x (fine / coarse) nodes, the growth of the last refine; the Refine button goes away then
// How to exclude the zone that holds the peak, for the advice text: the button exists (See what to do next) only when the result names the zone
export const EXCL_HOW = (r) => (singRegion(r?.sf?.at) || typeof r?.sf?.at?.support === 'string' ? 'use the "Exclude this zone and re-evaluate" button under See what to do next' : 'add its region under Excluded regions in the Safety Factor settings');
export const refineStalled = (r) => {
  const cap = r?.mesh?.max_nodes, fine = r?.levels?.fine?.nodes, coarse = r?.levels?.coarse?.nodes;
  return !!(cap && fine && coarse && fine * (fine / coarse) > cap);
};
// "refine the mesh" is the default; near the node limit refine locally instead; a stress concentration is named only as what to check when refining stops helping
export function refineAdvice(r) {
  const cap = r?.mesh?.max_nodes, fine = r?.levels?.fine?.nodes, mp = r?.mesh_passes;
  // the Full check already refined the mesh by itself (mesh_passes): never tell the user to repeat that by hand. Say only what the engine's stop asks for.
  if (mp?.stop === 'singular') return `refining will not settle this peak: it is likely a stress concentration (a sharp inside corner, a point load, a fixed-support edge or a bolt seat). Round it with a fillet, spread the load or support over a face, exclude that zone (${EXCL_HOW(r)}), or check that stress with a hand calc.`;
  if (mp?.stop === 'node_limit') return 'the Full check refined as far as the node limit allows, so refine only where the result changes: add Face Sizing entries (under Mesh in the Setup tree) with a smaller Element size on the thin walls or around the peak, then solve again. Until then, read the fine-level numbers as approximate.';
  if (mp?.stop === 'pass_cap' || mp?.stop === 'stalled') return `the Full check already refined the mesh by itself (${mp.run ?? '?'} of ${mp.max ?? '?'} passes). Start another Full check with a smaller Element size, and solve again.`;
  if (refineStalled(r)) return `another global refine would go past the node limit of ${cap.toLocaleString('en-US')} nodes per level (the fine level already has ${fine.toLocaleString('en-US')}), so refine only where the result changes: add Face Sizing entries (under Mesh in the Setup tree) with a smaller Element size on the thin walls or around the peak, keep or raise the global Element size, and solve again. If the stress keeps rising there, look for a stress concentration (a sharp inside corner, a point load, a fixed-support edge): round it with a fillet, spread the load or support over a face, or exclude that zone (${EXCL_HOW(r)}). Until then, read the fine-level numbers as approximate.`;
  return `refine the mesh (a smaller Element size or a larger Fine-level refinement) and solve again. If the stress keeps rising after a refine, look for a stress concentration (a sharp inside corner, a point load, a fixed-support edge): round it with a fillet, spread the load or support over a face, or exclude that zone (${EXCL_HOW(r)}).`;
}
// the Results alert's one next step for a not-proven mesh, in refineAdvice's words, capitalised
export const notProvenNext = (r) => { const t = refineAdvice(r); return t.charAt(0).toUpperCase() + t.slice(1); };
// the region of a connection that holds the governing peak, as criteria.exclude takes it (a region name, or the inline
// region as JSON); the connection's own name (M8) is not a region. null for results from before the engine recorded it.
export function singRegion(at) {
  const g = at?.connection_region;
  return typeof g === 'string' && g ? g : g && typeof g === 'object' ? JSON.stringify(g) : null;
}
// the run's own coarse-to-fine change of the verdict stress, so the advice never claims the peak grows when it fell
const verdictChange = (r) => { const x = r?.change_pct?.verdict; return Number.isFinite(x) ? `; in this run it changed ${x > 0 ? '+' : ''}${x.toFixed(1)} % from coarse to fine` : ''; };
// an unconverged verdict stress within 3 mm of an excluded region (support zone, bolt seat) is likely its singularity spilling
// past the exclusion: refining alone will not settle it. setup gives the regions; '' when there is none or the point is farther.
function nearExcluded(r, setup) {
  // the engine measures the gap to the excluded region's own nodes (sf.at.near_excluded), so a faces region (BORE = faces [6]) counts;
  // the geometric estimate from setup.regions is the fallback for results from before the engine recorded it
  const at = r?.sf?.at, xyz = at?.xyz, ex = r?.sf?.exclude || setup?.criteria?.exclude || [], regs = setup?.regions || {}, ne = at?.near_excluded;
  if (!xyz || !ex.length) return '';
  // the "near" limit is the engine's limit_mm (two mesh sizes at that level); a result without one gets no advice, never a fixed mm guess
  const n = ne && Number.isFinite(ne.gap_mm) ? [typeof ne.region === 'string' ? ne.region : JSON.stringify(ne.region), ne.gap_mm, ne.name, ne.limit_mm]
    : nearestRegion(Object.fromEntries(ex.filter((k) => typeof k === 'string' && regs[k]).map((k) => [k, regs[k]])), xyz);
  return !n || !Number.isFinite(n[3]) || n[1] > n[3] ? null : n;
}
// only a verdict stress that ROSE from coarse to fine is a singularity spilling past the zone (widen it, refining will not help).
// One that fell sits on the zone's edge nodes, which move with the mesh (a node-based exclusion-boundary effect): refining there settles it,
// and widening the zone would only move the peak to the new edge. The region keeps its own name (PIVOT_ZONE: criteria.exclude takes it).
const rising = (r) => !(Number.isFinite(r?.change_pct?.verdict) && r.change_pct.verdict < 0);
export function nearExcludedAdvice(r, setup) {
  const n = nearExcluded(r, setup); if (!n) return '';
  const where = `The verdict stress sits ${n[1] <= 0.05 ? 'at the edge of' : `${+n[1].toFixed(1)} mm from`} the excluded region ${n[2] || regionName(n[0], setup)}`;
  if (!rising(r)) return `${where} and fell ${Math.abs(r.change_pct.verdict).toFixed(1)} % from coarse to fine: it is read on the nodes just outside ${regionName(n[0], setup)}, which move as the mesh changes (an exclusion-boundary effect, not a growing singularity). Widening that region only moves the peak to its new edge: refine the mesh there (a local mesh box around it with a smaller size_mm) and solve again, or check that stress with a hand calc.`;
  return `${where}: a peak that close to a support or bolt seat is likely its singularity, which grows as the mesh refines (+${r.change_pct?.verdict?.toFixed?.(1) ?? '?'} % here), so a finer mesh will not settle it. Widen ${n[0]} (or exclude the faces around it) in criteria.exclude, or check that stress with a hand calc, then solve again.`;
}
// a modal result's natural frequencies from its finest level, sorted by mode number ([['f1', 835.2], ...]); [] for other runs.
// The part header, its Results pane and the report all read this, so they name the same lowest mode.
export function modalFreqs(r) {
  const L = Object.values(r?.levels || {}), p = L[L.length - 1]?.probes || {};
  return Object.entries(p).filter(([k, v]) => /^f\d+$/.test(k) && Number.isFinite(v)).sort((a, b) => +a[0].slice(1) - +b[0].slice(1));
}
export const lowestFreq = (r) => { const m = modalFreqs(r); return m.length ? m.reduce((a, x) => (x[1] < a[1] ? x : a)) : null; };
// the advice as a list of single sentences (the part page and the report show them as a list); failAdvice joins them
export const failAdvice = (r, dfm = null, setup = null) => joinSentences(failAdviceList(r, dfm, setup));
export function failAdviceList(r, dfm = null, setup = null) {
  if (!r) return dfmAdvice(dfm) ? [dfmAdvice(dfm)] : [];
  const sf = r.sf, con = sf?.at?.connection, reg = singRegion(sf?.at), out = [];
  if (sf?.pass === false && con) out.push(`The governing peak sits in connection ${con}${reg ? ` (region ${reg})` : ''}: a peak at a bolted, glued or pinned joint is often singular, not a real failure point${verdictChange(r)}. ${reg ? `Add ${reg} to criteria.exclude` : `Add the region of ${con} that holds the peak (its head, thread, a or b region) to criteria.exclude`}, or check that peak with a finer mesh, then solve again.`);
  // the bolt preload step governs (no external load in it): the clamp at the bolt seat sets the SF, not the part's section
  else if (sf?.pass === false && sf?.at?.step === 'preload') out.push('The governing stress is in the bolt preload step, with no external load: the bolt clamp at its seat sets the safety factor. Lower the preload, spread the clamp with a washer or a larger seat, or thicken the material under the bolt head and nut, then solve again.');
  else if (sf?.pass === false || r.fatigue?.pass === false || r.fdm?.pass === false) out.push('Thicken the weakest section or choose a stronger material, then solve again.');
  if (r.converged === false) {
    const j = Object.entries(meshCheck(r).judged).filter(([, x]) => Number.isFinite(x));
    const [k, x] = j.length ? j.reduce((a, b) => (Math.abs(b[1]) > Math.abs(a[1]) ? b : a)) : [];
    const nx = nearExcludedAdvice(r, setup), sing = nx && rising(r);  // a rising peak at the zone gets the widen advice only, never 'refine' beside 'refining will not help'
    out.push(`The mesh did not converge${k ? ` (${k === 'verdict' ? 'verdict stress' : k === 'change' ? 'largest change' : k === 'lowest_bf' ? 'lowest positive buckling factor' : probeLabel(k, setup?.probes?.[k], setup).toLowerCase()} changed ${x > 0 ? '+' : ''}${x.toFixed(2)} % from coarse to fine)` : ''}.`);
    if (!sing) out.push(notProvenNext(r));
    if (nx) out.push(nx);
  }
  // a failed buckling factor is a stiffness problem: yield strength does not raise it
  if (r.buckling?.pass === false) out.push(`The buckling factor is below the required value${r.analysis === 'frame' && Number.isFinite(r.buckling.global?.value) && (!Number.isFinite(r.buckling.member?.value) || r.buckling.global.value < r.buckling.member.value) ? ' and the whole frame buckles before any single member does: brace it (add a member or a support at the node that sways)' : ': brace it'} or make it stiffer (a larger section second moment of area, a shorter span, or a material with a higher Young's modulus E), then solve again. A higher-strength material does not raise a buckling factor.`);
  // a verification check that missed its target says the model or the target is off, not that the part is weak
  const bad = (r.checks || []).filter((c) => c?.pass === false);
  if (bad.length) out.push(`${bad.length === 1 ? 'A verification check' : `${bad.length} verification checks`} missed ${bad.length === 1 ? 'its target' : 'their targets'} (${bad.map((c) => `${c.probe}: FEA ${g3(c.fea)} vs target ${g3(c.target)}${Number.isFinite(c.err_pct) ? `, ${c.err_pct > 0 ? '+' : ''}${c.err_pct.toFixed(1)} %` : ''}${Number.isFinite(c.tol_pct) ? ` of ${c.tol_pct} % allowed` : ''}`).join('; ')}): review the check's target and its source (the hand calc), and the setup's loads, supports and probe location, then solve again.`);
  if (!out.length && r.pass === false && !dfmAdvice(dfm)) out.push('Thicken the weakest section or choose a stronger material, then solve again.');
  const d = dfmAdvice(dfm); if (d) out.push(d);
  return out.flatMap((t) => t.split(/(?<=[.!?]) (?=[A-Z])/));   // one sentence per item
}

// the governing buckling factor of a level, {mode, factor}, is the engine's lowest POSITIVE factor (engine.py lowest_buckle,
// stored as levels.<tag>.buckle); the console only reads it, so the header, tooltip and report name the same mode. null when the level has none.
export const governingBuckle = (lv) => (Number.isFinite(lv?.buckle?.factor) ? lv.buckle : null);
// the required buckling factor of a setup, one rule for the tree, the part header and the report (null when none is set): a
// buckle run takes criteria.buckle_required only (engine.validate); a frame without one is judged against sf_required (frame.py)
export const bucklingReq = (setup, frame = setup?.analysis === 'frame') => setup?.criteria?.buckle_required ?? (frame ? setup?.criteria?.sf_required : null) ?? null;
// A static run with no safety factor, no fatigue and no analytical checks has nothing behind a Pass: it reads "SF not computed".
// A hand-calc check whose setup changed since it was computed has pass null ("not comparable"): it is shown, but it never fails or backs a verdict.
export const judgedChecks = (r) => (r?.checks || []).filter((c) => c && c.pass != null);
export const sfMissing = (r) => !!r && (r.sf_missing === true || (r.analysis === 'static' && !Number.isFinite(r.sf?.value) && !r.fatigue && !r.fdm && !judgedChecks(r).length)); // the engine's own flag too
// a benchmark judged only by analytical checks: no SF is required, so its Pass means "matches analytical targets"
export const noSfReq = (r) => !!r && !r.sf && !r.fatigue && !!judgedChecks(r).length;
// a setup without its probes: what a solve depends on (probes are post-processing)
export const solveKeys = (s) => { const n = normalize(s); if (n && typeof n === 'object') delete n.probes; return n; };
// the report's "Overall:" line, one builder for report.html and the part page's Report group
// dfm: the part's dfm.json; a failed DFM check fails the whole result, as the part header and job_results say
export const dfmWhy = (dfm) => { if (dfm?.pass !== false) return ''; const n = (dfm.violations || []).length; return `DFM: ${n} Hard Rule ${n === 1 ? 'violation' : 'violations'}${dfm.process ? ` for ${dfm.process}` : ''}`; };
// distance from a point to a box, a cylinder (a solid zone with inside: true, else its curved surface) or a plane region;
// Infinity for kinds it cannot measure. nearestRegion names the zone a verdict point sits beside (only boxes were
// measured, so a cylinder zone the point touched lost to a box 2 mm away)
export function regionGap(g, xyz, tol = 0.5) {
  if (!g || !xyz) return Infinity;
  // a compound zone (NUT_SEAT = plane z=0 AND inside a cylinder) was unmeasured, so a plane 8 mm away won the label.
  // and: the point must meet every part, so the largest gap is the (lower-bound) gap; or: the nearest part; not: unmeasured
  if (Array.isArray(g.and)) return g.and.length ? Math.max(...g.and.map((x) => regionGap(x, xyz, tol))) : Infinity;
  if (Array.isArray(g.or)) return g.or.length ? Math.min(...g.or.map((x) => regionGap(x, xyz, tol))) : Infinity;
  if (g.box) return Math.hypot(...Object.entries(g.box).filter(([k, rg]) => 'xyz'.includes(k) && Array.isArray(rg)).map(([k, rg]) => { const v = xyz['xyz'.indexOf(k)]; return Math.max(0, rg[0] - tol - v, v - rg[1] - tol); }));
  const c = g.cylinder, a = 'xyz'.indexOf(c?.axis ?? g.plane?.axis);
  if (c && a >= 0 && Array.isArray(c.center) && c.radius > 0) { const [u, w] = [0, 1, 2].filter((i) => i !== a), d = Math.hypot(xyz[u] - c.center[u], xyz[w] - c.center[w]); return c.inside ? Math.max(0, d - c.radius - tol) : Math.max(0, Math.abs(d - c.radius) - tol); }
  if (g.plane && a >= 0 && typeof g.plane.at === 'number') return Math.max(0, Math.abs(xyz[a] - g.plane.at) - tol);
  return Infinity;
}
// the verdict point is on the Part (criteria cover the Part only), so a mating part's region (body SHAFT ...) never names it
// the regions the model uses by name (bcs, loads, step loads, probes, criteria.exclude, connections), so a helper region that only
// builds another one (a box inside an "and") is never named as the place of a result
export const usedRegions = (s) => {
  const used = new Set(), add = (r) => { if (typeof r === 'string') used.add(r); };
  (s?.bcs || []).forEach((b) => add(b?.region));
  [...(s?.loads || []), ...(s?.steps || []).flatMap((st) => st?.loads || [])].forEach((l) => add(l?.region));
  Object.values(s?.probes || {}).forEach((p) => add(p?.region));
  (s?.criteria?.exclude || []).forEach(add);
  (s?.connections || []).forEach((c) => ['a', 'b', 'head', 'thread'].forEach((k) => add(c?.[k])));
  (s?.topology?.keep || []).forEach(add);   // / a region the topology keeps is used too (CONTRACT.md)
  return Object.fromEntries(Object.entries(s?.regions || {}).filter(([n]) => used.has(n)));
};
export const nearestRegion = (regions, xyz, tol = 0.5) => Object.entries(regions || {}).filter(([, g]) => [undefined, 'PART', '*'].includes(g?.body)).map(([n, g]) => [n, regionGap(g, xyz, tol)]).filter(([, d]) => Number.isFinite(d)).sort((a, b) => a[1] - b[1])[0] || null;
// every failed check behind a FAIL, in one list: the report's Overall line and summary name them all, as list_parts does
const g3 = (x) => (Number.isFinite(Number(x)) ? String(Number(Number(x).toPrecision(3))) : String(x));
// a solve waiting for another part's run (the engine queue) is queued, not solving: the part header, the Results panel and the
// Details progress all use these words, with the time it has waited (s)
const durS = (n) => { n = Math.max(0, Math.round(n)); return n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60} s`; };
// the wait from the run holding the queue (the server's queue_info): how long it has held it, and the run time limit that bounds it
export const queueAhead = (q) => (q && Number.isFinite(q.limit_min) ? ` ${Number.isFinite(q.head_min) && (q.part || q.head_min >= 1) ? `${q.part ? `Part ${q.part}` : 'The run ahead'} has held the queue for ${q.head_min} min; a` : 'A'} run is stopped at its ${q.limit_min} min time limit.${q.outside ? ' The run ahead is not one of the parts listed here (another program or session on this PC), so it cannot be stopped from this console; Stop cancels only this part\'s wait.' : ''}` : '');
// the server's queue_state ("queued", "stopped-in-queue", "started") says whether a run is waiting or has begun; stored
// statuses without it fall back to the solve's queued flag. A solve not yet started is never "Solving"
export { queueStateOf, runPhase } from './runstatus.js';
import { runPhase, stopLabel } from './runstatus.js';
export const waitText = (sec, q) => `Now waiting in the queue: another part's run must finish first.${Number.isFinite(sec) ? ` Waiting for ${durS(sec)}.` : ''}${queueAhead(q)}`;
export const NO_ESTIMATE = 'No time estimate: this part has no earlier run of this kind.';
export const queuedText = (sec, q, exp) => `Queued behind another part's run for ${durS(sec)}: this solve starts when that run ends.${queueAhead(q)}${exp > 0 ? ` Once it starts, a solve like this takes about ${durS(exp)}.` : exp === 0 ? ` ${NO_ESTIMATE}` : ''} Results appear here when it finishes.`;
export function failReasons(r, dfm = null) {
  if (!r) return [];
  const w = [];
  if (r.sf?.pass === false) w.push(`SF ${g3(r.sf.value)} below ${g3(r.sf.required)}`);
  if (r.fdm?.pass === false) w.push(`layer SF ${g3(r.fdm.n_min)} below ${g3(r.fdm.required)} (across print layers)`);
  if (r.fatigue?.pass === false) w.push(`fatigue SF ${g3(r.fatigue.n_min)} below ${g3(r.fatigue.required)}`);
  if (r.converged === false) w.push('mesh not converged');
  if ((r.checks || []).some((c) => c.pass === false)) w.push('analytical check failed');
  const d = dfmWhy(dfm); if (d) w.push(d);
  return w;
}
// An unconverged mesh is solved, not proven: neither pass nor fail. A DFM Hard Rule violation is a fail whatever the mesh.
export const notProven = (r, dfm = null) => r?.converged === false && dfm?.pass !== false;

// ONE verdict for every surface (header chip, part summary tile, outline tree, Details panel, report banner and text, legend).
// state: none | untrusted | sample | outofdate | nosf | notproven | fail | pass. A surface may shorten the words, never re-decide the state.
//   old: '' for current results, else whose they are ("previous setup", "earlier revision"): the state is outofdate and `was` keeps the old result.
export const VERDICT_WORD = { pass: 'Pass', fail: 'Fail', notproven: 'Not proven', outofdate: 'Out of date', untrusted: 'Untrusted', sample: 'Not checked', nosf: 'SF not computed', none: '' };
const g3v = (x) => (Number.isFinite(x) ? String(+Number(x).toPrecision(3)) : '?');
// Plain next steps, in console words (no AI tool names, no setup keys). Each step: { id, text, button?: { attr, label } }.
export const STEP_EXCLUDE = 'Exclude this zone and re-evaluate';
export function nextSteps(r, o = {}) {
  if (!r) return [];
  const { dfm = null, setup = null, canSolve = true } = o, out = [], mp = r.mesh_passes, np = notProven(r, dfm), zone = peakZone(r, setup);
  if (zone && (np || r.sf?.pass === false)) out.push({ id: 'exclude', text: `The highest stress sits at ${zone.label.replace(/^(?:singular point|peak) at /, 'the ')}, where it grows as the mesh gets finer, so it may not be a real failure point. Leave it out of the check and run again.`, button: canSolve ? { attr: 'data-exclude-zone', label: STEP_EXCLUDE } : null });
  if (np) {
    if (mp?.stop === 'singular' && !zone) out.push({ id: 'round', text: 'Refining will not settle this peak: it is a sharp corner, a point load or a held edge. Round the corner, or spread the load or support over a larger face, then run the Full check again.' });
    else if (mp?.stop === 'node_limit' || refineStalled(r)) out.push({ id: 'local', text: 'The check refined as far as this computer allows. In the Setup tree, open Mesh and add a Face Sizing entry with a smaller Element size on the face with the highest stress, then run the Full check again.' });
    else if (!zone || mp?.stop !== 'singular') out.push({ id: 'refine', text: 'Run the Full check again with a smaller Element size.', button: canSolve ? { attr: 'data-refine-mesh', label: 'Refine mesh and re-solve' } : null });
  } else if (r.sf?.pass === false || r.fatigue?.pass === false || r.fdm?.pass === false) out.push({ id: 'strengthen', text: 'Thicken the weakest section or choose a stronger material, then run again.' });
  const d = dfmAdvice(dfm); if (d) out.push({ id: 'dfm', text: d });
  if (np || r.sf?.pass === false) out.push({ id: 'show', text: 'See where the highest stress is on the model.', button: { attr: 'data-showpeak', label: 'Show on model' } });
  return out;
}
export function verdictOf(r, o = {}) {
  const { dfm = null, setup = null, old = '', untrusted = false, sample = false, canSolve = true } = o;
  const none = { state: 'none', word: '', headline: '', plain: '', reason: '', next: '', steps: [], estimate: false, was: null };
  if (!r) return none;
  const fat = r.fatigue, fatFail = !!fat && (fat.pass === false || (fat.n_min != null && fat.required != null && fat.n_min < fat.required));
  const fails = failReasons(r, dfm); if (fatFail && !fails.some((w) => /^fatigue/.test(w))) fails.push('fatigue');
  const sf = Number.isFinite(r.sf?.value) ? r.sf : null;
  const num = sf ? `safety factor ${g3v(sf.value)}${Number.isFinite(sf.required) ? ` against ${g3v(sf.required)} required` : ''}` : '';
  const np = notProven(r, dfm);
  const base = untrusted ? 'untrusted' : sample ? 'sample' : np ? 'notproven' : (r.pass === false || dfm?.pass === false || fatFail) ? 'fail' : r.pass === true && sfMissing(r) ? 'nosf' : r.pass === true ? 'pass' : 'none';
  const state = old && base !== 'untrusted' && base !== 'none' ? 'outofdate' : base;
  const steps = untrusted || sample || old ? [] : nextSteps(r, { dfm, setup, canSolve });
  const v = { state, was: old ? (base === 'notproven' ? 'notproven' : base) : null, word: VERDICT_WORD[state], estimate: np, steps, reason: fails.join('; '), next: steps.map((s) => s.text).join(' ') };
  if (state === 'untrusted') return { ...v, headline: 'Untrusted: re-run needed', plain: 'The two stresses of the last run disagree, so this run gives no verdict.' };
  if (state === 'sample') return { ...v, headline: 'Your part: not checked', plain: 'Only the sample bar was solved, not your part.' };
  if (state === 'outofdate') return { ...v, headline: `Out of date (was ${VERDICT_WORD[v.was]}): these results are for the ${old}`, plain: `Press ${ACTIONS.full} again to get a verdict for the current setup. The numbers shown are the earlier ones.` };
  if (state === 'nosf') return { ...v, headline: 'SF not computed', plain: 'The run finished, but nothing checks the result against a limit (no safety factor, fatigue or checks).' };
  if (state === 'notproven') {
    const lean = sf && Number.isFinite(sf.required) ? (sf.value >= sf.required ? 'it would pass' : 'it would fail') : '';
    return { ...v, headline: notProvenLine(mp0(r)), plain: `This is not yet a yes or a no: the stress had not settled when the check ended, so the ${sf ? `safety factor ${g3v(sf.value)}${Number.isFinite(sf.required) ? ` (${g3v(sf.required)} required)` : ''}` : 'result'} is only an estimate.${lean ? ` If it held, ${lean}.` : ''}` };
  }
  if (state === 'fail') return { ...v, headline: `Fail${fails.length ? `: ${fails.join('; ')}` : ''}`, plain: sf && Number.isFinite(sf.required) ? `Safety factor ${g3v(sf.value)} is ${sf.value >= sf.required ? 'at or above' : 'below'} the ${g3v(sf.required)} required.` : '' };
  if (state === 'pass') return { ...v, headline: `Pass${num ? `: ${num}` : ''}`, plain: '' };
  return none;
}
const mp0 = (r) => r?.mesh_passes?.stop;
export function overallLine(r, untrusted, old = '', dfm = null) {
  const fails = untrusted ? [] : failReasons(r, dfm), dw = untrusted ? '' : (dfmWhy(dfm) || !r.pass ? fails.join('; ') : ''), noSf = !untrusted && !dw && r.pass && sfMissing(r);
  return `Overall${old ? ` (${old})` : ''}: **${untrusted ? 'UNTRUSTED (re-run needed)' : noSf ? 'SF NOT COMPUTED' : notProven(r, dfm) ? notProvenLine(r.mesh_passes?.stop) : `${old ? 'was ' : ''}${r.pass && !dw ? 'PASS' : 'FAIL'}`}**${dw ? ` (${dw})` : ''}${noSf ? ' (the run finished, but nothing checks the result against a limit: no safety factor, fatigue or checks)' : ''}${!untrusted && notProven(r, dfm) && r.mesh_passes?.stop_reason ? `\n${r.mesh_passes.stop_reason}` : ''}`;
}

// the one display name of a material: a library key or short name ('7075-T6') reads as the library name everywhere ('Aluminum 7075-T6')
export const materialDisplay = (name) => {
  const k = String(name ?? '').trim().toLowerCase();
  const hit = k && Object.entries(MATERIALS).find(([key, m]) => [key, m.name, m.lib].some((x) => String(x).toLowerCase() === k));
  return hit ? hit[1].name : name;
};
export const MATERIALS = {
  // lib: the materials.py key (or alias) a chip inserts, so the setup resolves to the library entry
  structural_steel: { name: 'Structural Steel (A36)', lib: 'steel', E_MPa: 200000, nu: 0.26, yield_MPa: 250, Sut_MPa: 400, density_t_mm3: 7.85e-9 },   // the library's steel entry (materials.py A36), so a setup naming A36 reads as this preset
  al_6061_t6: { name: 'Aluminum 6061-T6', lib: '6061-T6', E_MPa: 68900, nu: 0.33, yield_MPa: 276, Sut_MPa: 310, density_t_mm3: 2.70e-9 },
  al_7075_t6: { name: 'Aluminum 7075-T6', lib: '7075-T6', E_MPa: 71700, nu: 0.33, yield_MPa: 503, Sut_MPa: 572, density_t_mm3: 2.81e-9 },
  ss_304: { name: 'Stainless Steel 304', lib: '304', E_MPa: 193000, nu: 0.29, yield_MPa: 205, Sut_MPa: 515, density_t_mm3: 8.0e-9 },   // numbers = materials.py (the library wins)
  steel_4130: { name: 'Steel 4130 (normalized)', lib: '4130', E_MPa: 205000, nu: 0.29, yield_MPa: 460, Sut_MPa: 560, density_t_mm3: 7.85e-9 },
  ti_6al_4v: { name: 'Titanium Ti-6Al-4V', lib: 'Ti-6Al-4V', E_MPa: 114000, nu: 0.34, yield_MPa: 910, Sut_MPa: 1000, density_t_mm3: 4.42e-9 },
};
const MAT_KEYS = ['E_MPa', 'nu', 'yield_MPa', 'density_t_mm3'];
const matOf = (p) => ({ name: p.name, E_MPa: p.E_MPa, nu: p.nu, yield_MPa: p.yield_MPa, density_t_mm3: p.density_t_mm3 });
// the server's material library (GET /api/materials), set by fea.js; null until it lands, so the built-ins list
let matLib = null;
export function setMaterialLibrary(list) {
  const ok = Array.isArray(list) ? list.filter((e) => e && typeof e.key === 'string' && e.key) : [];
  matLib = ok.length ? ok : null;
}
// the one Preset list: the library entries when loaded, else the built-ins. value = key, label = name (or key)
export function presets() {
  // the library's short names ('6061-T6', 'A36') read as the New part form's ('Aluminum 6061-T6'): the built-in entry for the same material names it
  if (matLib) return matLib.map((e) => ({ ...e, label: e.family ? e.family.charAt(0).toUpperCase() + e.family.slice(1) : e.name || e.key }));  // the New part form's label: the library's longest alias, first letter capitalised
  return Object.entries(MATERIALS).map(([key, v]) => ({ ...v, key, label: v.name }));
}
// the setup material a picked preset writes: its numbers, plus Sut and Z strength when it has them
const presetMat = (p) => {
  const m = matOf({ ...p, name: p.label || p.name || p.key });   // the Name field reads as the list entry that was picked
  if (Number.isFinite(p.Sut_MPa)) m.Sut_MPa = p.Sut_MPa;
  if (Number.isFinite(p.z_strength_MPa)) m.z_strength_MPa = p.z_strength_MPa;
  return m;
};
// a preset matches within 1 % per property (a brief's E 69000 is still Aluminum 6061-T6's 68900)
const nearNum = (a, b) => typeof b === 'number' && Math.abs(a - b) <= Math.abs(a) * 0.01;
// the current preset: the entry named like the setup and with its numbers, else the first with its numbers, else custom
const presetOf = (m) => {
  const ps = presets(), nm = String(m.name ?? '').trim().toLowerCase();
  const numsOk = (p) => MAT_KEYS.every((f) => nearNum(p[f], m[f]));
  const byName = ps.find((p) => numsOk(p) && nm && [p.label, p.name, p.key].some((x) => String(x ?? '').trim().toLowerCase() === nm));
  return (byName || ps.find(numsOk))?.key ?? 'custom';
};

export const INSERTS = [
  ['fixed', 'Fixed Support', 'Supports'], ['displacement', 'Displacement', 'Supports'], ['cylindrical', 'Cylindrical Support', 'Supports'],
  ['remote_disp', 'Remote Displacement', 'Supports'],
  ['force', 'Force', 'Loads'], ['pressure', 'Pressure', 'Loads'], ['bearing', 'Bearing Load', 'Loads'], ['remote_force', 'Remote Force', 'Loads'],
  ['moment', 'Moment', 'Loads'], ['rotational', 'Rotational Velocity', 'Loads'],
  ['bonded', 'Bonded', 'Connections'], ['contact', 'Contact', 'Connections'], ['bolt', 'Bolt Pretension', 'Connections'], ['pin', 'Pin / Spring', 'Connections'],
  ['face_sizing', 'Face Sizing', 'Mesh'], ['mating_part', 'Mating Part', 'Geometry'], ['named_selection', 'Named Selection', 'Model'], ['probe', 'Probe', 'Solution', true], ['step', 'Load case', 'Loads'],
].map(([kind, label, group, unscoped = false]) => ({ kind, label, group, unscoped }));   // unscoped: a new item starts with no faces (its Scope asks), never with the faces picked for another item
const LABEL = Object.fromEntries(INSERTS.map((i) => [i.kind, i.label]));
export const startsUnscoped = (kind) => !!INSERTS.find((i) => i.kind === kind)?.unscoped;
// an id's sequence number ("q-012" -> 12): ids order by number, not by text ("q-1000" comes after "q-999")
export const seqOf = (id) => Number(String(id ?? '').match(/(\d+)\D*$/)?.[1] ?? 0);
// the newest answered Question by answer time ('at'), then by number: the rule the server uses for Reopen
export const newestAnswerId = (qs) => qs.filter((x) => x.answer).reduce((m, x) => (!m || String(x.answer?.at || '') > String(m.answer?.at || '') || (String(x.answer?.at || '') === String(m.answer?.at || '') && seqOf(x.id) > seqOf(m.id)) ? x : m), null)?.id;
// why an answered Question is locked. Order: the part is done; later Questions were open when it was answered;
// it is no longer the newest answer (only the newest reopens); the agent asked its next Question after it; it moved past the next gate
const tmOf = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);
// / the one wording of the newest-answer rule, used by the locked-answer reason and the locked card (part.js)
export const REOPEN_NEWEST = 'Only the newest answer can be reopened';
export const lockReasonOf = (q, qs, gate) => {
  if (gate === 'done') return '' + AI_NAME + ' marked the part done';
  const later = qs.filter((x) => seqOf(x.id) > seqOf(q.id)), at = tmOf(q.answer?.at);
  if (later.some((x) => !x.answer && at && tmOf(x.created) && tmOf(x.created) <= at)) return 'later Questions were already open when you answered, and an answer reopens only while no later Question is open';
  if (newestAnswerId(qs) !== q.id) return REOPEN_NEWEST.toLowerCase();
  if (later.some((x) => !at || !tmOf(x.created) || tmOf(x.created) > at)) return '' + AI_NAME + ' asked its next question';
  return '' + AI_NAME + ' moved past the next gate';
};
// a support's name: the saved one, else its kind's label (the Details Name field shows the same)
const bcName = (b) => b.name || LABEL[bcKind(b)];
// Plain-word line for each tool: shown as the ribbon tooltip and under the Details title.
export const PLAIN = {
  fixed: 'Holds faces fully still, like faces bolted or clamped to a frame',
  displacement: 'Moves or holds a face by a set distance in chosen directions',
  cylindrical: 'Holds a hole or shaft in radial, tangential or axial directions',
  remote_disp: 'Hold a face as if attached to a point',
  force: 'A push or pull of a set size, spread over the faces you pick',
  pressure: 'Fluid or gas pressure pushing on faces',
  bearing: 'Pin or shaft pushing on a hole',
  remote_force: 'A force applied at a point away from the part, carried in through faces',
  moment: 'A twist applied through faces',
  rotational: 'Spin the part about an axis at a set speed',
  bonded: 'Two bodies glued together, never separating',
  contact: 'Two bodies press on each other and can open or slide',
  bolt: 'A preloaded bolt clamping bodies together',
  pin: 'A pin through aligned holes carrying shear',
  face_sizing: 'Finer mesh on chosen faces',
  mating_part: 'Another body the part touches, loaded from its own STEP file',
  named_selection: 'A saved group of faces',
  probe: 'Reads one value (stress, displacement) at a place',
  step: 'A stage of the load history',
};
// says only which faces; how to choose them (3D click vs list, Apply) is explained once, in fea.js facePicker
const SCOPE_HINT = Object.fromEntries(Object.entries({
  fixed: 'the faces bolted or clamped to the frame',
  displacement: 'the faces that are held or moved',
  cylindrical: 'the hole or shaft faces',
  remote_disp: 'the faces that stay attached to the reference point',
  force: 'the faces the push or pull acts on,',
  pressure: 'the faces the pressure acts on,',
  bearing: 'the hole faces the pin or shaft pushes on,',
  remote_force: 'the faces that carry the force into the part',
  moment: 'the faces that carry the twist into the part',
  rotational: 'the body that spins',
}).map(([k, what]) => [k, `Choose ${what.replace(/,$/, '')}.`]));
const emptyScope = (r) => r == null || r === '' || (Array.isArray(r) ? !r.length : Array.isArray(r.faces) && !r.faces.length && Object.keys(r).length <= 1);
const scopeHint = (k, r, ctx) => (emptyScope(r) && SCOPE_HINT[k]
  ? { hint: !ctxHas3D(ctx) ? 'No 3D model yet: upload a STEP file first.' : SCOPE_HINT[k] } : {});

// ---------- defaults ----------
const PRESET_RE = [[/7075/, 'al_7075_t6'], [/6061|alumin/i, 'al_6061_t6'], [/\b304\b/, 'ss_304'], [/4130/, 'steel_4130'], [/ti.?6al|titanium/i, 'ti_6al_4v'], [/steel/i, 'structural_steel']];
export const briefPreset = (brief) => {
  const t = String(brief?.material?.name ?? brief?.material ?? '');
  const hit = PRESET_RE.find(([re]) => re.test(t));
  return hit ? MATERIALS[hit[1]] : MATERIALS.structural_steel;
};

export function defaultSetup(ctx = {}) {
  const bb = ctx.props?.bbox;
  const size = bb ? sig2(Math.hypot(...bb[1].map((v, i) => v - bb[0][i])) / 30) || 5 : 5;
  const material = matOf(briefPreset(ctx.brief));
  // mating STEPs attached in the New part form are in the setup from the start, with the part's material (inputs/<name>.step)
  const mating = [...new Set((Array.isArray(ctx.brief?.mating_parts) ? ctx.brief.mating_parts : []).map((f) => String(f).split('/').pop()).filter((f) => /\.(step|stp)$/i.test(f)))]
    .map((f) => ({ name: f.replace(/\.(step|stp)$/i, ''), step: `inputs/${f}`, material: { name: material.name, E_MPa: material.E_MPa, nu: material.nu, density_t_mm3: material.density_t_mm3 } }));
  return normalize({
    analysis: 'static', material, mesh: { size_mm: size, refine: 1.5 }, ...(mating.length ? { mating_parts: mating } : {}),
    criteria: { stress_probe: 'vm_max', sf_required: ctx.brief?.sf_required ?? 1.5 },
    // the loads typed in the New part form show in the tree from the start; they only need faces
    bcs: [], loads: briefForces(ctx.brief?.load_cases).map((vector) => ({ type: 'distributed', region: null, vector })),
  });
}

export function normalize(setup) {
  const s = clone(setup || {});
  s.analysis ??= 'static';
  s.material ??= matOf(MATERIALS.structural_steel);
  s.mesh ??= {};
  s.mesh.size_mm ??= 5; s.mesh.refine ??= 1.5;
  s.regions ??= {}; s.bcs ??= [];
  if (!s.steps) s.loads ??= [];
  s.steps?.forEach((st, i) => { if (!String(st.name ?? '').trim()) st.name = uniq('Load case', s.steps.map((x) => x.name)); });   // every load case has the name the outline and results show
  const noProbes = !s.probes; // default probes only for a setup that has none: a probe the user deleted must stay deleted after a reload
  s.probes ??= {};
  if (s.analysis === 'static') {
    if (noProbes) {
      s.probes.vm_max = { region: 'ALL', field: 'S', comp: 'mises', reduce: 'max' };
      s.probes.umax = { region: 'ALL', field: 'U', comp: 'umag', reduce: 'max' };
      s.convergence ??= { probes: ['vm_max', 'umax'], tol_pct: 5 }; // the safety factor's stress is mesh-checked too
      if (s.material.yield_MPa > 0) s.criteria ??= { stress_probe: 'vm_max', sf_required: 1.5 }; // only for a fresh setup: a saved one without criteria must not gain one
    }
  }
  return s;
}

// a suppressed item stays in the draft and the tree but never reaches the engine, the checks or the saved setup
const live = (a) => (a || []).filter((x) => !x.suppressed);
// a support or face load still waiting for its face (remote, cylindrical and rotational ones are scoped otherwise) never reaches the engine (it rejects a scope-less one; the draft keeps it in ui)
const scoped = (a) => live(a).filter((x) => x.coupling || x.cyl || x.type === 'remote' || x.type === 'centrifugal' || !(x.region == null || (isObj(x.region) && x.region.faces && !x.region.faces.length)));
export function toEngine(setup) {
  const s = clone(setup);
  if (s.bcs) s.bcs = scoped(s.bcs);
  if (s.loads) s.loads = scoped(s.loads);
  if (s.connections) s.connections = live(s.connections);
  for (const st of s.steps || []) if (st.loads) st.loads = scoped(st.loads);
  for (const { item } of loadRefs(s)) delete item.defineBy;
  return s;
}

// ---------- item kinds / lookup ----------
const isZero = (v) => !v || v.every((x) => !x);
const bcKind = (b) => (b.coupling ? 'remote_disp' : b.cyl ? 'cylindrical' : [...(b.dofs || [])].sort().join() === '1,2,3' ? 'fixed' : 'displacement');
const loadKind = (l) => ({ distributed: 'force', force: 'force', pressure: 'pressure', bearing: 'bearing', centrifugal: 'rotational' }[l.type]
  ?? (l.type === 'remote' ? (isZero(l.force) && !isZero(l.moment) ? 'moment' : 'remote_force') : l.type));
// a force from the New part form still waiting for its face: its size and direction, so the label can say it carried over
const fromForm = (it, loadCases) => {
  const v = it.type === 'distributed' && !it.region && briefForces(loadCases).find((b) => String(b) === String(it.vector));
  return v ? v.flatMap((c, i) => (c ? [`${Math.abs(c)} N ${c < 0 ? '−' : '+'}${'XYZ'[i]}`] : [])).join(', ') : '';
};
// a force lying in the plane of every face it is on shears them: legitimate, but often a load typed in global axes landing on a face it was not meant to push
const shearNote = (it, s, ctx) => {
  const v = it.vector || [], r = typeof it.region === 'string' ? s.regions?.[it.region] : it.region, faces = r?.faces || [];
  const m = Math.hypot(...v), normals = faces.map((f) => ctx.faceNormal?.(f));
  if (!m || !faces.length || !normals.every((n) => n && Math.abs(n[0] * v[0] + n[1] * v[1] + n[2] * v[2]) < 0.1 * m)) return '';
  const one = faces.length === 1, n = normals[0], i = [0, 1, 2].find((a) => Math.abs(n[a]) > 0.99);
  return `Check the direction: this force runs along the ${one ? 'face' : 'faces'} (shear), it does not push into or pull off ${one ? 'it' : 'them'}.${one && i != null ? ` Face ${faces[0]} points ${n[i] < 0 ? '−' : '+'}${'XYZ'[i]}.` : ''}`;
};
const labelOf = (it, kind, loadCases) => {
  const from = fromForm(it, loadCases);
  if (from) return STATE_TEXT.briefNoFace(LABEL[kind], from);
  const base = kind === 'force' && it.type === 'force' ? 'Force (rigid)' : kind === 'force' && it.type === 'distributed' ? 'Force' : LABEL[kind];   // a distributed load is not a force
  return titled(base, it.name, LABEL[kind]);
};
const loadRefs = (s) => (s.steps
  ? s.steps.flatMap((st, j) => (st.loads || []).map((item, i) => ({ id: `step/${j}/load/${i}`, item, step: j, i })))
  : (s.loads || []).map((item, i) => ({ id: `load/${i}`, item, step: null, i })));
const vk = (l) => (l.type === 'bearing' || l.type === 'remote' ? 'force' : 'vector');

export function getItem(s, id) {
  const p = id.split('/');
  switch (p[0]) {
    case 'bc': return s.bcs?.[p[1]];
    case 'load': return s.loads?.[p[1]];
    case 'step': return p[2] === 'load' ? s.steps?.[p[1]]?.loads?.[p[3]] : s.steps?.[p[1]];
    case 'conn': return s.connections?.[p[1]];
    case 'probe': return s.probes?.[p.slice(1).join('/')];
    case 'mesh': return p[1] === 'local' ? s.mesh?.local?.[p[2]] : undefined;
    case 'geometry': return p[1] === 'mp' ? s.mating_parts?.[p[2]] : undefined;
    case 'ns': return s.regions?.[p.slice(1).join('/')];
    default: return undefined;
  }
}
// [array, index] for array-held items
function slot(s, id) {
  const p = id.split('/');
  const a = p[0] === 'bc' ? s.bcs : p[0] === 'load' ? s.loads : p[0] === 'conn' ? s.connections
    : p[0] === 'step' ? (p[2] === 'load' ? s.steps?.[p[1]]?.loads : s.steps)
      : id.startsWith('mesh/local/') ? s.mesh?.local : id.startsWith('geometry/mp/') ? s.mating_parts : null;
  const i = Number(p[p.length - 1]);
  const idx = p[0] === 'step' && p[2] !== 'load' ? Number(p[1]) : i;
  return a && a[idx] ? [a, idx] : null;
}

// rewrite every region-name reference in place (fn(name) -> name)
function mapRefs(s, fn) {
  const w = (r) => (typeof r === 'string' ? fn(r)
    : isObj(r) ? Object.fromEntries(Object.entries(r).map(([k, v]) => [k, ['and', 'or', 'not'].includes(k) ? v.map(w) : v])) : r);
  for (const k in s.regions || {}) s.regions[k] = w(s.regions[k]);
  for (const b of s.bcs || []) if ('region' in b) b.region = w(b.region);
  for (const { item } of loadRefs(s)) if ('region' in item) item.region = w(item.region);
  for (const c of s.connections || []) for (const k of ['a', 'b', 'head', 'thread']) if (k in c) c[k] = w(c[k]);
  for (const p of Object.values(s.probes || {})) if ('region' in p) p.region = w(p.region);
  if (s.criteria?.exclude) s.criteria.exclude = s.criteria.exclude.map(w);
  if (s.topology?.keep) s.topology.keep = s.topology.keep.map(w);
}

// ---------- scope text ----------
// the excluded regions of a run's SF as words: the engine's exclude_names, else names and inline regions as scope text (an inline region is a dict)
export function exNames(sf, setup) {
  return sf?.exclude_names?.map((x) => regionName(x, setup)) || (sf?.exclude || []).map((x) => (typeof x === 'string' ? regionName(x, setup) : scopeText(x)));
}

export function scopeText(r, setup) {
  if (r == null) return 'No selection';
  if (typeof r === 'string') return r === 'ALL' ? (hasMating(setup) ? 'Part only (mating parts not included)' : 'All bodies') : `Named Selection: ${r}`;
  if (r.faces) return !r.faces.length ? 'No selection' : r.faces.length === 1 ? `Face ${r.faces[0]}` : `${r.faces.length} Faces`;
  if (r.plane) return `Plane ${r.plane.axis} = ${r.plane.at}`;
  if (r.cylinder) return `Cylinder ${r.cylinder.axis}, r ${r.cylinder.radius}`;
  if (r.point) return `Point (${r.point.join(', ')})`;
  if (r.box) return 'Box';
  if (r.ellipse) return 'Ellipse';
  const k = ['and', 'or', 'not'].find((x) => r[x]);
  return k ? `${k.toUpperCase()} of ${r[k].length}` : 'Region';
}

// a probe's display name: the engine key (vm_max, push_root_vm) stays in its Details Name field, the tree and result rows read plain words
const PROBE_NAMES = { vm_max: 'Verdict stress', umax: 'Max displacement', tip_uz: 'Tip deflection', lowest_bf: 'Lowest positive buckling factor' };
const COMP_WORD = { mises: 'von Mises', umag: 'displacement', ux: 'X displacement', uy: 'Y displacement', uz: 'Z displacement', s1: 'max principal stress', s3: 'min principal stress', sxx: 'XX stress', syy: 'YY stress', szz: 'ZZ stress', sxy: 'XY stress', syz: 'YZ stress', szx: 'ZX stress' };
const RED_WORD = { max: 'Max', min: 'Min', mean: 'Average', maxabs: 'Max absolute', value: 'Value of' };
// an inserted probe (probe_N) keeps its number in the label, so two probes of one kind never read the same
// with criteria.exclude set, vm_max is the whole-region peak (excluded zones in), not the verdict stress: name it so
// the reduce word never repeats the component's first word: "max" + "max principal stress" reads "Peak max principal stress",
// not "Max max principal stress". Shared by the tree label and the Activity log sentence (probeLabel, probePhrase).
const probeReduce = (p) => {
  const red = RED_WORD[p.reduce] || 'Value of';
  return red.split(' ')[0].toLowerCase() === COMP_WORD[p.comp].split(' ')[0].toLowerCase() ? 'Peak' : red;
};
export const probeLabel = (n, p, setup) => (n === 'vm_max' && setup?.criteria?.exclude?.length ? vmPeakName(setup) : PROBE_NAMES[n]) || (isObj(p) && COMP_WORD[p.comp]
  ? `${/^probe_\d+$/.test(n) ? `Probe ${n.slice(6)} · ` : `${n} · `}${probeReduce(p)} ${COMP_WORD[p.comp]}${typeof p.region === 'string' && p.region !== 'ALL' ? ` · ${p.region}` : ''}` : n);

// a defined probe in a sentence (Activity log): "max von Mises in SHAFT_ALL"; null when the probe has no known component
export const probePhrase = (p) => (isObj(p) && COMP_WORD[p.comp] ? `${probeReduce(p).toLowerCase()} ${COMP_WORD[p.comp]}${typeof p.region === 'string' && p.region !== 'ALL' ? ` in ${p.region}` : ''}` : null);

// ---------- validate ----------
const COMPS ={ U: ['ux', 'uy', 'uz', 'umag'], S: ['sxx', 'syy', 'szz', 'sxy', 'syz', 'szx', 'mises', 's1', 's3'] };
const REDUCE = ['mean', 'max', 'min', 'maxabs', 'value'];

// a static setup with no Force, Pressure or load step would solve to zero load: name it, and the run buttons stay off until it is fixed
export function noLoadWhy(s) {
  return (s.analysis || 'static') === 'static' && !loadRefs(s).some((r) => !r.item.suppressed) ? 'No load defined: add a Force or Pressure before solving' : '';
}
// no unsuppressed support = rigid-body motion: the solve cannot start
export function noSupportWhy(s) {
  if (live(s.bcs).length) return '';
  // suppressed, not missing: lead with that cause
  const n = (s.bcs || []).filter((b) => b.suppressed).length;
  return n ? `${n > 1 ? 'Every support is' : 'The only support is'} suppressed, so nothing holds the part` : 'No supports: add a Fixed Support';
}
// "1 of 2 supports suppressed (Fixed Support): Displacement still holds the part" (loads: "... still applies"); '' when none is suppressed or none is left
export function suppressedNote(s) {
  const part = (arr, noun, label, verb) => {
    const off = arr.filter((x) => x.suppressed), on = arr.filter((x) => !x.suppressed);
    if (!off.length || !on.length) return '';
    return `${off.length} of ${arr.length} ${noun} suppressed (${off.map(label).join(', ')}): ${on.map(label).join(' and ')} ${verb[on.length > 1 ? 1 : 0]}`;
  };
  const sup = part(s.bcs || [], 'supports', (b) => labelOf(b, bcKind(b)), ['still holds the part', 'still hold the part']);
  return sup || part(loadRefs(s).map((r) => r.item), 'loads', (l) => labelOf(l, loadKind(l)), ['still applies', 'still apply']);
}
export function setSuppressed(setup, id, on) {
  const s = clone(setup), it = getItem(s, id);
  if (!it) return { setup: s };
  if (on) it.suppressed = true; else delete it.suppressed;
  return { setup: s };
}
export const canSuppress = (id) => /^(bc\/\d+|load\/\d+|step\/\d+\/load\/\d+|conn\/\d+)$/.test(id);
function validateFrame(s) {   // a frame (solve_frame) setup: the frame solver checks it fully; the Outline flags what is missing
  const out = [], fr = s.frame || {}, E = (nodeId, msg) => out.push({ nodeId, msg, level: 'error' });
  const nodes = isObj(fr.nodes) ? fr.nodes : {};
  if (!Object.keys(nodes).length || !(fr.members || []).length) E('frame', 'The frame has no nodes or members yet');
  if (!(fr.supports || []).length) E('analysis', 'No supports: the frame is not held');
  const loads = fr.steps ? fr.steps.flatMap((x) => x.loads || []) : fr.loads || [];
  if (!loads.length && !(fr.gravity || []).some((x) => x)) E('analysis', 'No loads: give a load or gravity');
  return out;
}
// where the material shown came from: the New part form's choice while it is unchanged, else what was set here since (UX-299)
export function matSaysFrom(s, ctx = {}) {
  const n = String(s.material?.name || ''), b = String(ctx.brief?.material || ''), norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const same = norm(b) && (norm(b).includes(norm(n)) || norm(n).includes(norm(b)));
  return same ? `${n} is the material set for this part (from the New part form or default). It is saved with your first edit or when you press Full check.`
    : `${n} is the material set on this page (the part brief had ${b || 'nothing'}). It is saved with your next edit or when you press Full check.`;
}
export function validate(setup, ctx = {}) {   // ctx: what the 3D view knows (the holes found in it); a check of the setup against the geometry runs here, with every other check, whenever either side changes
  const s = setup, out = [];
  if (s?.analysis === 'frame') return validateFrame(s);
  const E = (nodeId, msg, extra) => out.push({ nodeId, msg, level: 'error', ...extra });
  const Wn = (nodeId, msg) => out.push({ nodeId, msg, level: 'warn' });
  // advisory: said, never a Solve blocker (submit_job and the engine accept it with a warning: one rule for MCP, engine and console)
  const Adv = (nodeId, msg) => out.push({ nodeId, msg, level: 'warn', advisory: true });
  const an = s.analysis || 'static', stat = an === 'static', regs = s.regions || {};
  const stepNames = (s.steps || []).map((x) => x.name);
  const reg = (id, r, what = 'Geometry') => {
    if (r == null || (isObj(r) && r.faces && !r.faces.length)) E(id, `No geometry selected (${what})`, { incomplete: true });
    else if (typeof r === 'string' && r !== 'ALL' && !(r in regs)) E(id, unknownRegion(r, regs));
  };
  const m = s.material || {};
  // field: the Details row key, so the error shows under that input (aria-invalid) when its node is open
  if (!(m.E_MPa > 0)) E('material', 'Young\'s modulus must be > 0', { field: 'material.E_MPa' });
  if (!(m.nu >= 0 && m.nu < 0.5)) E('material', 'Poisson\'s ratio must be at least 0 and below 0.5', { field: 'material.nu' });
  if (m.yield_MPa != null && !(m.yield_MPa > 0)) E('material', 'Yield strength must be > 0', { field: 'material.yield_MPa' });
  if (an === 'modal' && !(m.density_t_mm3 > 0)) E('material', 'Modal analysis needs a density', { field: 'material.density_t_mm3' });
  if (!['static', 'modal', 'buckle'].includes(an)) E('analysis', `Unknown analysis "${an}"`);
  if (an === 'modal' && !(s.modes > 0)) E('analysis', 'Number of modes must be > 0');
  if (an === 'buckle' && !(s.buckle > 0)) E('analysis', 'Number of buckling modes must be > 0');
  const me = s.mesh || {};
  if (!(me.size_mm > 0)) E('mesh', 'Element size must be > 0');
  if (me.refine != null && !(me.refine > 1)) E('mesh', 'Refinement factor must be > 1');
  if (me.curvature_pts > 0 && me.curvature_pts < 16) Wn('mesh', 'curvature_pts between 1 and 15 gives the same mesh on both levels (use 0 or >= 16)');
  (me.local || []).forEach((l, i) => {
    if (!l.faces?.length && !l.box) E(`mesh/local/${i}`, 'No geometry selected (Face Sizing)', { incomplete: true });
    if (!(l.size_mm > 0)) E(`mesh/local/${i}`, 'Element size must be > 0');
  });
  if (noSupportWhy(s)) {
    // every support is suppressed (not missing): say so and offer Unsuppress on the first one
    const off = (s.bcs || []).findIndex((b) => b.suppressed);
    if (off >= 0) E('analysis', `${noSupportWhy(s)}. Unsuppress it or add another Fixed Support`, { incomplete: true, unsuppress: `bc/${off}` });
    else E('analysis', 'No supports: the part is not held. Pick the faces it is bolted or clamped to and add a Fixed Support', { incomplete: true });
  }
  (s.bcs || []).forEach((b, i) => {
    if (b.suppressed) return;
    const id = `bc/${i}`;
    reg(id, b.region, STATE_TEXT.noFace(b.name || 'Support'));
    const dofs = b.dofs || [];
    if (!dofs.length || dofs.some((d) => !Number.isInteger(d) || d < 1 || d > (b.coupling ? 6 : 3))) E(id, 'Invalid degrees of freedom');
    if (b.coupling && b.cyl) E(id, 'Cylindrical system cannot be combined with a remote displacement');
    if (b.coupling && !stat) E(id, 'Remote Displacement needs a static analysis');
  });
  // a second Fixed Support on a face that already has one is usually a mis-click: warn and name the first one (its Select button jumps there)
  const fixedAt = {};
  (s.bcs || []).forEach((b, i) => {
    const faces = b.suppressed || bcKind(b) !== 'fixed' ? [] : isObj(b.region) ? b.region.faces || [] : typeof b.region === 'string' ? regs[b.region]?.faces || [] : [];
    for (const f of faces) {
      if (fixedAt[f] != null) { out.push({ nodeId: `bc/${i}`, msg: `Face ${f} already has a Fixed Support`, level: 'warn', other: `bc/${fixedAt[f]}` }); break; }
      fixedAt[f] = i;
    }
  });
  const lr = loadRefs(s).filter((r) => !r.item.suppressed);
  if (s.steps && (s.loads || []).length) E('settings', 'Use either loads or load cases, not both');
  if (s.steps && !stat) E('settings', 'Load cases need a static analysis');
  if (stepNames.some((n, i) => !n || stepNames.indexOf(n) !== i)) E('settings', 'Load case names must be unique and not empty');
  if (an === 'buckle' && !lr.length) E('analysis', 'Buckling needs at least one load');
  // a zero load in a step the fatigue tool reads as its rest state is deliberate (unloaded reference), not a missing input
  const restStep = (st) => st != null && (s.fatigue?.steps || []).includes(s.steps?.[st]?.name);
  // an empty load case would solve with nothing on the part: it is a gap until it has a load or is deleted
  (s.steps || []).forEach((x, j) => { if (!(x.loads || []).length && !restStep(j)) Wn(`step/${j}`, STATE_TEXT.emptyCase(x.name)); });
  for (const { id, item: l, step } of lr) {
    if (l.type === 'centrifugal') {
      if (!stat) E(id, 'Rotational Velocity needs a static analysis');
      if (!(num(l.rpm) || num(l.omega_rad_s))) E(id, 'Rotational speed missing');
      if (!(m.density_t_mm3 > 0)) E(id, 'Rotational Velocity needs a material density');
      continue;
    }
    reg(id, l.region, STATE_TEXT.noFace(`${(s.steps || []).length > 1 && step != null && s.steps[step] ? `${s.steps[step].name}, ` : ''}${l.name || 'Load'}`));
    if (l.type === 'remote' && !stat) E(id, 'Remote loads need a static analysis');
    if (an === 'modal') Wn(id, 'Loads are ignored in a modal analysis');
    if (l.type === 'pressure' ? !l.p_MPa : isZero(l[vk(l)]) && !(l.type === 'remote' && !isZero(l.moment))) { if (!restStep(step)) Wn(id, 'Load is zero: enter a value in any X, Y or Z box (a minus sign reverses the direction). For several load cases, use Analysis Settings > Add load case'); }
  }
  const nl = noLoadWhy(s); if (nl) Wn('analysis', nl);
  const names = (arr) => arr.map((x) => x.name);
  const dup = (arr) => names(arr).some((n, i) => names(arr).indexOf(n) !== i);
  const conns = s.connections || [];
  if (dup(conns)) E('connections', 'Connection names must be unique');
  if (dup(s.mating_parts || [])) E('geometry', 'Mating Part names must be unique');
  conns.forEach((c, i) => {
    if (c.suppressed) return;
    const id = `conn/${i}`;
    if (c.type !== 'bonded' && !stat) E(id, `${c.type} needs a static analysis (only Bonded is allowed here)`);
    if (c.type === 'bolt') {
      // an unset face names the bolt and the face (the solve is blocked by it), not a generic geometry message (UX-172)
      for (const [k, f] of [['head', 'Head'], ['thread', 'Thread']]) {
        if (c[k] == null || (isObj(c[k]) && c[k].faces && !c[k].faces.length)) E(id, `${c.name || 'Bolt'} needs its ${f} face picked: select it in the outline under Connections and use the face pick list or click the face in the viewer`, { incomplete: true });
        else reg(id, c[k], f);
      }
      const fit = boltHoleFit(c, s, ctx);   // the bolt's diameter against the hole its faces belong to (UX-354): one rule, the Diameter row and Needs attention both read it
      if (fit.bad) Adv(id, fit.text);
      // the same face under both rows is not a bolt: the head presses one face, the thread grips another
      const hf = c.head?.faces, tf = c.thread?.faces;
      if (hf?.length && tf?.length && hf.some((f) => tf.includes(f))) E(id, `${c.name || 'Bolt'}: Head and Thread share a face. Pick a different face for one of them (the head's seat face, the thread's hole wall or far end)`);
      if (!(c.d_mm > 0)) E(id, 'Bolt diameter missing');
      if (!num(c.preload_N)) E(id, 'Preload missing');
    } else { reg(id, c.a, 'Scope A'); reg(id, c.b, 'Scope B'); }
    if (c.type === 'pin' && !(c.dofs || []).length) E(id, 'Pin needs at least one DOF');
  });
  // a load on a face that a support already holds in X, Y and Z goes straight into the support
  const faces = (r) => (typeof r === 'string' ? regs[r]?.faces : r?.faces) || [];
  const held = new Set((s.bcs || []).filter((b) => !b.coupling && b.dofs?.length === 3).flatMap((b) => faces(b.region)));
  for (const { id, item: l } of lr) {
    if (faces(l.region).some((f) => held.has(f))) Wn(id, `${l.name || 'A load'} is on a face that a support also holds fixed: the force on that face does nothing. Remove that face from the load.`);
  }
  const probes = s.probes || {};
  const defined =(p) => p in probes || (an === 'modal' && /^f\d+$/.test(p)) || (an === 'buckle' && /^bf\d+$/.test(p));
  for (const [n, p] of Object.entries(probes)) {
    const id = `probe/${n}`;
    if (p.field === 'F' || p.field === 'BF') {
      if (stat) E(id, 'Frequency/buckling probes need a modal/buckle analysis');
      if (!(p.mode > 0)) E(id, 'Mode number missing');
      continue;
    }
    if (!stat) E(id, 'Only mode probes are allowed in modal/buckle');
    if (!COMPS[p.field]) E(id, 'Field must be U or S');
    else if (!COMPS[p.field].includes(p.comp)) E(id, 'Invalid component');
    if (!REDUCE.includes(p.reduce)) E(id, 'Invalid reduction');
    reg(id, p.region, 'Scope');
    // a probe that measures exactly what an earlier one does (same scope, field, component, reduction and step) adds nothing:
    // say so (advisory, never a Solve blocker), with a jump to the probe it repeats
    const same = p.region != null && Object.entries(probes).find(([m, q]) => m !== n && q.field === p.field && JSON.stringify([q.region, q.comp, q.reduce, q.step ?? '']) === JSON.stringify([p.region, p.comp, p.reduce, p.step ?? '']));
    // the verdict is the probe criteria.stress_probe names (its role), not a probe whose key happens to be vm_max
    const sameVerdict = !!same && s.criteria?.stress_probe === same[0];
    if (same && Object.keys(probes).indexOf(same[0]) < Object.keys(probes).indexOf(n)) out.push({ nodeId: id, msg: `Measures the same as probe ${same[0]}${sameVerdict ? ' (the Verdict stress)' : ''}: change its Scope, Component or Reduce, or delete it`, level: 'warn', advisory: true, verdict: sameVerdict, other: `probe/${same[0]}` });
    if (p.step && !stepNames.includes(p.step) && !(p.step === 'preload' && conns.some((c) => c.type === 'bolt'))) E(id, `Unknown load case "${p.step}"`);
  }
  for (const p of s.convergence?.probes || []) if (!defined(p)) E('convergence', `Probe "${p}" is not defined`);
  if (s.convergence && 'tol_pct' in s.convergence && !(s.convergence.tol_pct > 0)) E('convergence', 'Tolerance must be > 0');
  for (const c of s.checks || []) if (!defined(c.probe)) E('analysis', `Check probe "${c.probe}" is not defined`);
  // a buckle run's criteria is {buckle_required} only (engine.validate's rule)
  if (s.criteria && an === 'buckle') {
    const extra = Object.keys(s.criteria).filter((k) => k !== 'buckle_required');
    if (extra.length) E('criteria', `Criteria for a buckling analysis take only buckle_required (got ${extra.join(', ')})`);
    if (!(typeof s.criteria.buckle_required === 'number' && s.criteria.buckle_required > 0)) E('criteria', 'Required buckling factor must be a number > 0');
  } else if (s.criteria) {
    const c = s.criteria;
    if (!stat) E('criteria', 'Safety factor needs a static analysis');
    if (m.yield_MPa == null) E('criteria', 'Safety factor needs a material yield strength');
    if (!defined(c.stress_probe)) E('criteria', `Stress probe "${c.stress_probe ?? ''}" is not defined`);
    else if (stat && s.convergence && !(s.convergence.probes || []).includes(c.stress_probe)) Adv('criteria', `The safety factor is not mesh-checked: its stress probe "${probeLabel(c.stress_probe, s.probes?.[c.stress_probe], s)}" is not one of the Convergence probes. Add it to Convergence to check it.`); // said before the solve, not only in the results
    for (const x of c.exclude || []) if (typeof x === 'string' && !(x in regs)) E('criteria', unknownRegion(x, regs));
  }
  if (s.fatigue) {
    const f = s.fatigue, st = f.steps ?? stepNames;
    if (!stat) E('fatigue', 'Fatigue needs a static analysis');
    if (st.length < 2) E('fatigue', 'Fatigue needs at least 2 load cases');
    for (const n of st) if (!stepNames.includes(n)) E('fatigue', `Unknown load case "${n}"`);
    if (!(f.Sf_MPa > 0) || !(f.Sut_MPa > 0)) E('fatigue', 'Sf and Sut must be > 0');
  }
  for (const [n, r] of Object.entries(regs)) {
    const refs = [];
    const walk = (x) => { if (typeof x === 'string') refs.push(x); else if (isObj(x)) for (const k of ['and', 'or', 'not']) (x[k] || []).forEach(walk); };
    walk(r);
    for (const x of refs) if (x !== 'ALL' && !(x in regs)) E(`ns/${n}`, unknownRegion(x, regs));
    if (isObj(r) && r.faces && !r.faces.length) Wn(`ns/${n}`, 'Named Selection has no faces');
    if (isObj(r) && r.body && r.body !== '*' && !(s.mating_parts || []).some((m) => m.name === r.body)) E(`ns/${n}`, `Unknown body "${r.body}"`);
  }
  return out;
}

// ---------- rows ----------
const R = (key, label, type, value, x = {}) => ({ key, label, type, value, ...x });
const O = (arr) => arr.map((v) => (Array.isArray(v) ? { value: v[0], label: v[1] } : { value: v, label: String(v) }));
const DIRS = { '+X': [1, 0, 0], '-X': [-1, 0, 0], '+Y': [0, 1, 0], '-Y': [0, -1, 0], '+Z': [0, 0, 1], '-Z': [0, 0, -1] };
// the load direction is asked one way everywhere (UX-998): the New part form and the part page's Force card build their select from this list and this builder
export const LOAD_DIRS = [['-Z', '−Z (down)'], ['+Z', '+Z (up)'], ['-X', '−X'], ['+X', '+X'], ['-Y', '−Y'], ['+Y', '+Y']];
export const dirChoices = (lead = [], tail = []) => [...lead, ...LOAD_DIRS.map(([v, l]) => [v, `${l} · ${dirComponents(v)}`]), ...tail].map(([value, label]) => ({ value, label }));
const escA = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const dirSelectHtml = (attrs, value, lead = [], tail = []) => `<select ${attrs}>` + dirChoices(lead, tail).map((o) => `<option value="${escA(o.value)}"${String(o.value) === String(value ?? '') ? ' selected' : ''}>${escA(o.label)}</option>`).join('') + '</select>';
const mag = (v) => Math.hypot(...(v || [0, 0, 0]));
const dirOf = (v) => {
  const m = mag(v);
  return Object.keys(DIRS).find((k) => DIRS[k].every((u, i) => Math.abs(v[i] - u * m) <= 1e-9 * m)) ?? 'custom';
};
const DOF3 = [[1, 'X'], [2, 'Y'], [3, 'Z']], DOF6 = [...DOF3, [4, 'RotX'], [5, 'RotY'], [6, 'RotZ']];
// the bolt's diameter against the round hole its Head or Thread face belongs to: both numbers, never one alone (UX-306, UX-959)
const lenTxt = (mm, ctx) => ctx.lenText?.(mm) ?? `${+Number(mm).toPrecision(4)} mm`;
export function boltHoleFit(it, s, ctx = {}) {
  const fc = (r) => (typeof r === 'string' ? s.regions?.[r]?.faces : r?.faces) || [];
  // a bolt added from a hole (or made in the JSON) names its ends by geometry (a plane and a cylinder about the hole's axis), not by face ids: the hole is then the one on that axis
  const onAxis = (r, hs) => { const reg = typeof r === 'string' ? s.regions?.[r] : r, cyl = [reg, ...(reg?.and || [])].map((x) => x?.cylinder).find(Boolean);
    return cyl && hs.find((h) => h.axis === cyl.axis && Array.isArray(h.center) && Array.isArray(cyl.center) && [0, 1, 2].every((i) => i === { x: 0, y: 1, z: 2 }[cyl.axis] || Math.abs(h.center[i] - cyl.center[i]) <= Math.max(0.1, 0.05 * h.d_mm))); };
  const holes = ctx.holes || [], hole = holes.find((h) => fc(it.thread).includes(h.id)) || holes.find((h) => fc(it.head).includes(h.id)) || onAxis(it.thread, holes) || onAxis(it.head, holes);   // the thread face is the hole's own wall, so it decides first
  if (!hole || !(it.d_mm > 0) || !(hole.d_mm > 0)) return { hole: null, bad: false, text: '' };
  const b = lenTxt(it.d_mm, ctx), h = hole.d_txt || lenTxt(hole.d_mm, ctx);
  if (hole.d_mm < it.d_mm) return { hole, bad: true, text: `Bolt Ø ${b} does not fit the picked hole (Ø ${h}, Face ${hole.id}): the hole is smaller than the bolt.` };
  if (hole.d_mm > it.d_mm * 1.3) return { hole, bad: true, text: `Bolt Ø ${b} is much smaller than the picked hole (Ø ${h}, Face ${hole.id}): it would rattle. Pick a larger bolt or another hole.` };
  return { hole, bad: false, text: `Bolt Ø ${b} in the picked hole Ø ${h} (Face ${hole.id}): it fits.` };
}
const scopeRow = (key, label, val, s, extra = {}) => R(key, label, 'scope', val ?? null, { options: Object.keys(s.regions || {}), ...extra });
// Add load case makes a NEW, separate case: it says so, so it is not mistaken for "add a load to the current case" (UX-903)
// one control per action on a screen: Details lists only the actions the ribbon does not already show for the item (the ribbon's Load case button adds a load case)
export const RIBBON_ACTIONS = new Set(['add-step']);
export const detailActions = (acts) => (acts || []).filter((a) => !RIBBON_ACTIONS.has(a.id));
const ADD_CASE = { id: 'add-step', label: ACTIONS.addCase, hint: 'Makes a new, separate load case (a second set of loads). To put another load in the current case, use Force under Loads.' };
// the brief's requirements, editable on the part page (UX-777, UX-478): saved to the brief, like material and process on the Materials page
const requirementsGroup = (ctx) => GR('Requirements (from the brief)', [R('brief.sf_required', 'Required safety factor (ratio, no unit)', 'num', ctx.brief?.sf_required ?? null, { hint: 'The safety factor the part must reach. Saved with the brief; 1 or more, default 1.5. Material and process are on the Materials page.' })]);
const GR = (t, rows) => ({ title: t, rows });
const ITEM_ACTIONS = [{ id: 'duplicate', label: 'Duplicate' }, { id: 'delete', label: 'Delete' }];
// names of the connections that touch a body (a connection's regions name the body they sit on)
const connNames = (s, body) => (s.connections || []).filter((c) => ['a', 'b', 'head', 'thread'].some((k) => c?.[k] && s.regions?.[c[k]]?.body === body)).map((c) => c.name || 'unnamed').join(', ');

function vecRows(it, key, label) {
  const v = it[key] || [0, 0, 0], by = it.defineBy === 'vector' ? 'vector' : 'components';
  return [R('defineBy', 'Define By', 'select', by, { options: O(['components', 'vector']), hint: by === 'vector' ? 'Give one size, then pick the direction it points.' : 'Give the X, Y and Z parts of the force.' }),
    ...(by === 'vector'
      ? [R('magnitude', 'Magnitude', 'num', mag(v), { unit: 'force' }), R('direction', 'Direction', 'select', dirOf(v), { options: dirChoices([], [['custom', 'Custom components']]) })]
      : [R('vector', label, 'vec3', v, { unit: 'force', hint: 'Negative values point toward −X, −Y or −Z.' })])];
}

// Client copy of the engine's region test (engine.py rg()), for the 3D highlight: (x, y, z) => inside the region.
// ponytail: tested on viewer vertices, not FE nodes; "body" is ignored (the viewer shows the one Part); "faces" and "point"
// inside and/or/not select nothing; tolerance floor 1e-4 mm for float32 vertices. Exact version = server side on mesh nodes.
export function regionPred(spec, regions = {}, diag = 0, depth = 0) {
  const none = () => false, AX = { x: 0, y: 1, z: 2 };
  if (depth > 8) return none;
  if (typeof spec === 'string') return spec === 'ALL' ? () => true : regionPred(regions[spec], regions, diag, depth + 1);
  if (!spec || typeof spec !== 'object') return none;
  const k = Object.keys(spec).find((x) => x !== 'tol' && x !== 'body'), v = spec[k], t = spec.tol, tl = Math.max(t ?? 1e-6 * diag, 1e-4);
  if (k === 'plane') return (p) => Math.abs(p[AX[v.axis]] - v.at) <= tl;
  if (k === 'cylinder' || k === 'ellipse') {
    const a = AX[v.axis], [u, w] = [0, 1, 2].filter((i) => i !== a), c = k === 'cylinder' ? v.center : [...v.center, 0];
    const [cu, cw] = k === 'cylinder' ? [c[u], c[w]] : [c[0], c[1]];
    if (k === 'cylinder') return (p) => { const d = Math.hypot(p[u] - cu, p[w] - cw); return v.inside ? d <= v.radius + tl : Math.abs(d - v.radius) <= Math.max(t ?? 2e-3 * v.radius, 1e-4); };
    return (p) => Math.abs(((p[u] - cu) / v.a) ** 2 + ((p[w] - cw) / v.b) ** 2 - 1) <= (t ?? 1e-4);
  }
  if (k === 'box') return (p) => Object.entries(v).every(([ax, [lo, hi]]) => p[AX[ax]] >= lo - tl && p[AX[ax]] <= hi + tl);
  if (k === 'and' || k === 'or' || k === 'not') {
    const ps = (v || []).map((s) => regionPred(s, regions, diag, depth + 1));
    return k === 'and' ? (p) => ps.every((f) => f(p)) : k === 'or' ? (p) => ps.some((f) => f(p)) : (p) => !ps.some((f) => f(p));
  }
  return none;
}

const fmt = (x) => (x == null ? '' : String(x));

// the equilibrium step to report: the one the verdict used (sf.at.step), else the most loaded one; the last step can be an unloaded rest step
export function eqStep(eqs, r) {
  const ks = Object.keys(eqs || {}), mag = (k) => Math.hypot(...(eqs[k]?.applied_force || [0]));
  return ks.includes(r?.sf?.at?.step) ? r.sf.at.step : ks.reduce((a, b) => (mag(b) >= mag(a) ? b : a), ks[0]); // ties: the last step
}

// numbers of the last solve (results.json) for the node; empty when there are none yet
// numbers stay numbers (unit kind + 4 significant figures, shown in the display units); words stay text
// what a coarse-to-fine change means for the reader: within the setup's tolerance (the engine's default when none is set) or not
const changeHint = (chg, tol = 2) => (typeof chg !== 'number' ? undefined
  : Math.abs(chg) < tol ? `Within the ${tol} % limit: settled, nothing to do.` : `Over the ${tol} % limit: not settled, see Convergence.`);
function outRows(s, id, r, geom, sample) {
  // a sample bar pass is no verdict on the user's part; a fail stays FAIL
  const verdict = (p) => (p == null ? null : !p ? 'FAIL' : sample ? 'Your part: not checked' : r?.coarseOnly ? 'Not proven: quick solve on the coarse mesh only' : r?.converged === false ? notProvenLine(r.mesh_passes?.stop) : 'PASS');   // a pass on a mesh that has not converged is not a verdict (header and report say Not proven)
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const SF_ = (k, l, v) => (num(v) == null ? null : R('out.' + k, l, 'readonly', v, { sig: 3 })); // safety factors: 3 significant figures, as header, home and report show them
  const R_ = (k, l, v, unit, hint) => (v == null ? null : R('out.' + k, l, 'readonly', v, { ...(typeof v === 'string' ? {} : { unit, sig: 4 }), ...(hint ? { hint } : {}) }));
  const V_ = (k, l, a, unit) => (Array.isArray(a) && a.length === 3 ? R('out.' + k, l, 'vec3', a, { unit, sig: 4, readonly: true }) : null);
  const lv = r?.levels || {}, f = r?.fatigue, sf = r?.sf, p = id.split('/');
  const PF = (k) => ({ U: 'len', S: 'stress' }[s.probes?.[k]?.field]);
  const eqs = lv.fine?.equilibrium || lv.coarse?.equilibrium, ek = eqStep(eqs, r), eq = eqs?.[ek];
  const conns = (lv.fine || lv.coarse)?.connections || {}, tagK = eqs && Object.keys(eqs).length > 1 ? ` (${ek})` : '';
  // the reaction moment about the held nodes' centroid (the moment the supports carry), with that point; an older run recorded it
  // about the origin only, and the row says so. An all-zero reaction on a loaded part means the run did not record it: never a measured 0
  const reactRows = (q, tl, tg, Rr, Vv) => {
    const zero = (v) => Array.isArray(v) && v.every((x) => !Number(x)), atP = Array.isArray(q?.reaction_moment_at_point) && Array.isArray(q?.reaction_point);
    const lm = `Reaction moment${tl}${tg}, about ${atP ? "the supports' centroid" : 'the origin (0, 0, 0)'}`;
    const rf = zero(q?.reaction_force) ? Rr('rf', `Reaction force${tl}${tg}`, 'not recorded for this run') : Vv('rf', `Reaction force${tl}${tg}`, q?.reaction_force, 'force');
    if (rf && !zero(q?.reaction_force)) rf.hint = 'What the support pushes back with: opposite in sign to the load.';
    return [rf,
      zero(q?.reaction_moment) && zero(q?.reaction_force) ? Rr('rm', lm, 'not recorded for this run') : Vv('rm', lm, atP ? q.reaction_moment_at_point : q?.reaction_moment, 'moment'),
      atP ? Vv('rp', "Supports' centroid (moment taken about)", q.reaction_point, 'len') : null];
  };
  let rows = [];
  if (p[0] === 'probe') {
    const k = p.slice(1).join('/');
    rows = [R_('coarse', 'Coarse mesh', num(lv.coarse?.probes?.[k]), PF(k)), R_('fine', 'Fine mesh', num(lv.fine?.probes?.[k]), PF(k)), R_('chg', 'Change coarse to fine %', num(r.change_pct?.[k]), undefined, changeHint(r.change_pct?.[k], s.convergence?.tol_pct))];
  } else if (p[0] === 'bc' && p.length === 2) {
    // a support's Details shows the reaction of the last solve; the run records one total for all supports, so with several it says so
    const onB = (s.bcs || []).filter((b) => !b.suppressed), on = onB.length, tl = on > 1 ? ', all supports together' : on === 1 ? ` at ${bcName(onB[0])}` : '';
    rows = reactRows(eq, tl, tagK, R_, V_);
  } else if (id === 'result/sf' || id === 'criteria') {
    rows = sf ? [R_('yours', 'Your part safety factor', sample ? 'Not checked' : null), SF_('sf', 'Safety factor (ratio, no unit)', sample ? null : sf.value), R_('req', 'Required', sample ? null : num(sf.required)), R_('pass', 'Result', verdict(sf.pass)), R_('str', 'Verdict stress', num(sf.stress_MPa), 'stress', 'The highest stress found in the part (von Mises, left out the zones you excluded). The safety factor is the material yield strength divided by this number.'), V_('at', 'Verdict stress at', sf.at?.xyz, 'len')] : [];
  } else if (id === 'result/fatigue_n' || id === 'fatigue') {
    rows = f ? [SF_('n', 'Minimum fatigue factor (ratio, no unit)', f.n_min), R_('req', 'Required', num(f.required)), R_('pass', 'Result', verdict(f.pass)), R_('sa', 'Alternating stress', num(f.sa_MPa), 'stress'), R_('sm', 'Mean stress', num(f.sm_MPa), 'stress'), V_('at', 'Worst point', f.xyz, 'len')] : [];
  } else if (id === 'convergence') {
    // per level: nodes, elements and each probe's value, then the change and the limit it is judged against
    // change_pct key "verdict": the engine judged the verdict stress (criteria.exclude left out), read from levels.<tag>.stress
    const pn = (k) => (k === 'verdict' ? 'Verdict stress' : probeLabel(k, s.probes?.[k], s)), pv = (L, k) => (k === 'verdict' ? lv[L]?.stress : k === 'lowest_bf' ? lv[L]?.buckle?.factor : lv[L]?.probes?.[k]);
    const tol = num(s.convergence?.tol_pct), lvl = (L, n) => [R_(`n${L}`, `${n} mesh: nodes`, lv[L]?.nodes == null ? null : cnt(lv[L].nodes)), R_(`e${L}`, `${n} mesh: elements`, lv[L]?.elements == null ? null : cnt(lv[L].elements)),
      R_(`q${L}`, `${n} mesh: worst element quality (1 = regular, 0 = flat, under 0 = inverted)`, lv[L]?.mesh_quality?.quality_min ?? null),
      R_(`w${L}`, `${n} mesh: elements through thinnest DFM wall`, lv[L]?.mesh_quality?.wall_elements == null ? null : lv[L].mesh_quality.thin_wall ? `${lv[L].mesh_quality.wall_elements} (thin: under 3)` : lv[L].mesh_quality.wall_elements),
      ...Object.keys(r.change_pct || {}).map((k) => R_(`${L}_${k}`, `${n} mesh: ${pn(k)}`, num(pv(L, k)), k === 'verdict' ? 'stress' : PF(k)))];
    rows = r.coarseOnly ? [] : [R_('conv', 'Converged', r.converged ? 'yes' : 'no'), ...lvl('coarse', 'Coarse'), ...lvl('fine', 'Fine'),
      ...Object.entries(r.change_pct || {}).map(([k, v]) => R_('c' + k, `Change in ${pn(k)} %`, num(v) == null ? null : Math.round(v * 100) / 100)),
      R_('tol', 'Limit %', tol),
      r.converged === false ? R_('fix', 'To converge', 'The answer still changes when the model is cut into finer pieces. Make the pieces smaller (Mesh > Element size), or make them smaller only at the spot with the highest stress (add a Face Sizing there). If a finer mesh still fails, the peak sits at a sharp inside corner or a tiny contact: round the corner (add a fillet) or spread the force over a bigger face.') : null];
  } else if (id === 'solution' || id === 'solinfo') {
    rows = [R_('nc', 'Nodes, coarse mesh', lv.coarse?.nodes == null ? null : cnt(lv.coarse.nodes)), R_('nf', 'Nodes, fine mesh', lv.fine?.nodes == null ? null : cnt(lv.fine.nodes)), R_('yours', 'Your part safety factor', sample && sf ? 'Not checked' : null), SF_('sf', 'Safety factor (ratio, no unit)', sample ? null : sf?.value), R_('req', 'Required safety factor', sample ? null : num(sf?.required)), R_('geom', 'Safety factor is for', sf && !sample ? geom : null), SF_('fat', 'Fatigue factor (ratio, no unit)', f?.n_min),
      R_('conv', 'Converged', r.converged == null ? null : r.converged ? 'yes' : 'no'), R_('pass', 'Overall', r.pass == null ? null : r.pass && sfMissing(r) ? 'SF not computed' : verdict(r.pass || (r.converged === false && !failReasons(r).some((w) => w !== 'mesh not converged')))),   // overallLine's rule
      ...((onB) => Object.keys(eqs || {}).length > 1 ? Object.keys(eqs).sort((x, y) => (x === ek ? -1 : y === ek ? 1 : 0)).flatMap((k) => k === ek ? reactRows(eq, onB.length === 1 ? ` at ${bcName(onB[0])}` : onB.length > 1 ? ', all supports together' : '', tagK, R_, V_) : reactRows(eqs[k], onB.length === 1 ? ` at ${bcName(onB[0])}` : onB.length > 1 ? ', all supports together' : '', ` (${k})`, (kk, l, v) => R_(kk + '_' + k, l, v), (kk, l, v, u) => V_(kk + '_' + k, l, v, u))) : reactRows(eq, onB.length === 1 ? ` at ${bcName(onB[0])}` : onB.length > 1 ? ', all supports together' : '', tagK, R_, V_))((s.bcs || []).filter((b) => !b.suppressed)),   // every load case gets its own reaction row   // the support's name labels its reaction
      // per-connection forces (the report's Connection table), same step as the reaction
      ...Object.entries(conns).map(([n, c]) => V_('cf_' + n, `${n[0].toUpperCase() + n.slice(1)} force${tagK}`, c?.[ek]?.force, 'force'))];
    // a quick solve that wrote no coarse numbers leaves the last full run on screen: no fine-mesh count or convergence claimed for it
    if (r.prevFull) rows = [R_('mesh', 'Mesh', 'quick solve (coarse only): no fine-mesh or convergence numbers; rows below are from the previous full run'), ...rows.filter((x) => x && !['out.nf', 'out.conv'].includes(x.key))];
  }
  if (r?.coarseOnly && rows.length) rows.unshift(R_('mesh', 'Mesh', 'coarse only (quick solve)'));
  rows = rows.filter(Boolean);
  return rows.length ? [{ title: 'Last solve', rows }] : [];
}

// the sample bar stands in for the user's part
const swapActions = (ctx) => (ctx.canSwap ? [{ id: 'swap-step', label: 'Replace with your STEP file' }, { id: 'make-block', label: 'Make a block by size' }] : []);

// a frame's Outline: Model > Frame (nodes, members), Materials, Frame analysis > supports, loads, Solution (yield SF, buckling).
// Read-only: the AI sets a frame up with solve_frame, and the console's Solve runs solid parts only.
function frameTree(s, ctx) {
  const set = s.analysis === 'frame', fr = set ? s.frame || {} : {}, st = {}, why = {};
  if (set) for (const i of validate(s, ctx)) { st[i.nodeId] = 'error'; (why[i.nodeId] ||= []).push(i.msg); }
  const sol = ctx.solve?.state === 'running' ? runPhase(ctx.solve) : ctx.results?.analysis === 'frame' ? (ctx.stale ? 'stale' : 'solved') : 'notsolved';
  const N = (id, label, icon, children, x = {}) => ({ id, label, icon, state: st[id] || (set ? 'ok' : 'empty'), ...(why[id] ? { msg: why[id].join('; ') } : {}), ...(children ? { children } : {}), ...x });
  const steps = fr.steps || [{ name: 'static', loads: fr.loads || [] }];
  const loads = steps.flatMap((x, j) => (x.loads || []).map((l, i) => N(`frame/load/${j}/${i}`, `Load at node ${l.node}${fr.steps ? ` (${x.name})` : ''}`, 'force')));
  const sups = (fr.supports || []).map((x, i) => N(`frame/support/${i}`, `Support at node ${x.node}`, 'fixed'));
  // a frame's result items open their own Details (frameDetails: SF, member, stress); the solid part's Results pane (res) has no frame view
  // a solved criterion that fails its requirement carries the red cross, not the green check of a passing one
  const fr_ = ctx.results?.analysis === 'frame' ? ctx.results : null, cpass = { criteria: fr_?.sf?.pass, buckling: fr_?.buckling?.pass };
  const cr = s.criteria || {}, Rn = (id, label) => N(id, label, 'criteria', undefined, { state: critState(cpass[id], sol), solve: true });
  const solution = N('solution', 'Solution', 'solution', [N('solinfo', 'Solution Information', 'info', undefined, { state: sol, solve: true }),
    Rn('criteria', `Yield Safety Factor${ctx.results ? ` (≥${cr.sf_required ?? '?'})` : ''}`), Rn('buckling', `Buckling${ctx.results ? ` (≥${bucklingReq(s, true) ?? '?'})` : ''}`)], { state: sol, solve: true });   // a threshold only from a solved run, never the unsolved default
  // Supports and Loads are each a dropdown under the frame's Analysis; a group reads error when something in it does
  const grp = (id, label, icon, items) => { const e = items.filter((c) => c.state === 'error' && c.msg); return N(id, label, icon, items, e.length ? { state: 'error', msg: e.map((c) => c.msg).join('; ') } : {}); };
  // Supports and Loads sit under the frame's Analysis Settings, so collapsing it hides both
  const sg = grp('supports', 'Supports', 'fixed', sups), lg = grp('loads', 'Loads', 'force', loads);
  const settings = N('settings', 'Analysis Settings', 'settings', [sg, lg]);
  const kids = [settings, solution], bad = [sg, lg, solution].filter((c) => c.state === 'error' && c.msg);
  const analysis = N('analysis', 'Frame (beam elements)', 'analysis', kids, st.analysis || bad.length ? { state: 'error', msg: [...(why.analysis || []), ...bad.map((c) => c.msg)].join('; ') } : {});
  const nn = Object.keys(isObj(fr.nodes) ? fr.nodes : {}).length, nm = (fr.members || []).length;
  return [N('model', 'Model', 'model', [N('frame', set ? `Frame · ${nn} nodes, ${nm} members` : 'Frame · not set up yet', 'geometry'),
    N('material', s.material?.name && set ? `Materials · ${s.material.name}` : 'Materials', 'material', [N('material/part', `Part · ${s.material?.name || 'not set'}`, 'body')]), analysis])];
}
function frameForces(r) {
  if (!r) return [];
  const G = (t, rows) => ({ title: t, rows: rows.filter((x) => x.value != null && x.value !== '') }), reac = r.reactions || {}, steps = Object.keys(reac);
  const sn = r.sf?.step || steps[0], many = steps.length > 1, V3 = (k, l, v, unit) => R(k, l, 'vec3', v, { unit, readonly: true });
  return [G(`Member axial forces${many && sn ? ` (step ${sn})` : ''}, + tension`, (r.members || []).slice(0, 60).map((m) => R(`out.N.${m.name}`, `Member ${m.name}`, 'readonly', m.steps?.[sn]?.a?.N, { unit: 'force' }))),
    G('Reactions at the held nodes', steps.flatMap((st) => Object.entries(reac[st] || {}).flatMap(([n, v]) => [V3(`out.RF.${st}.${n}`, `Force at ${n}${many ? ` (${st})` : ''}`, (v || []).slice(0, 3), 'force'),
      V3(`out.RM.${st}.${n}`, `Moment at ${n}${many ? ` (${st})` : ''}`, (v || []).slice(3, 6), 'moment')])))];
}
function frameDetails(s, id, ctx) {
  const set = s.analysis === 'frame', fr = set ? s.frame || {} : {}, r = ctx.results?.analysis === 'frame' ? ctx.results : null, m = set ? s.material || {} : {};
  const G = (t, rows) => ({ title: t, rows: rows.filter((x) => x.value != null && x.value !== '') }), RO = (k, l, v, x) => R(k, l, 'readonly', v, x), V3 = (k, l, v, unit) => R(k, l, 'vec3', v, { unit, readonly: true });
  const res = (title, groups) => ({ title, groups: groups.filter((g) => g.rows.length), actions: [] });
  const how = '' + AI_NAME_CAP + ' sets this frame up and solves it with beam elements (no STEP file or mesh). Change it by asking ' + AI_NAME + '; the console shows it read-only.';
  const nodes = isObj(fr.nodes) ? fr.nodes : {}, dofW = (d) => (d || []).map((k) => ['x', 'y', 'z', 'rx', 'ry', 'rz'][k - 1]).join(', ');
  const verdict = (p) => (p == null ? null : p ? 'Pass' : 'Fail'), fm = frameMargins(r);
  if (!set) return { title: id === 'model' ? 'Model' : 'Frame', groups: [], actions: [], plain: `${how} No frame setup is saved yet.` };
  if (id === 'model') return { ...res('Model', [G('Definition', [RO('analysis', 'Analysis', 'Frame (beam elements)')])]), plain: how };
  if (id === 'frame') return { ...res('Frame', [G('Statistics', [RO('nodes', 'Nodes', Object.keys(nodes).length), RO('members', 'Members', (fr.members || []).length),
      RO('sections', 'Sections', Object.entries(fr.sections || {}).map(([k, v]) => `${k}: ${Object.keys(v || {}).join(' ')}`).join('; ')),
      RO('mass', 'Mass', r?.mass_kg, { unit: 'mass' })]),
    // each section size is its own length row, so the Display units switch converts and labels it (frame.py keys all end _mm)
    G('Sections', Object.entries(fr.sections || {}).flatMap(([k, v]) => Object.entries(v || {}).flatMap(([t, d]) => Object.entries(d || {}).map(([a, b]) =>
      RO(`section.${k}.${a}`, `${k} ${t} ${a.replace(/_mm$/, '').replace(/^od$/, 'outer diameter').replace(/^d$/, 'diameter').replace(/^w$/, 'width').replace(/^h$/, 'height')}`, b, { unit: 'len' }))))),
    G('Nodes', Object.entries(nodes).slice(0, 60).map(([k, v]) => V3(`node.${k}`, `Node ${k}`, v, 'len'))),
    G('Members', (fr.members || []).slice(0, 60).map((x) => RO(`member.${x.name}`, `Member ${x.name}`, `${x.a} to ${x.b} · ${x.section}${x.pin_a || x.pin_b ? ' · pinned end' : ''}`)))]), plain: how };
  if (id === 'material') return res(`Material${m.name ? ` · ${m.name}` : ''}`, [G('Properties', [RO('material.name', 'Name', m.name), RO('material.E_MPa', 'Young\'s modulus', m.E_MPa, { unit: 'mod' }), RO('material.nu', 'Poisson\'s ratio', m.nu),
    RO('material.yield_MPa', 'Yield strength', m.yield_MPa, { unit: 'stress' }), RO('material.density_t_mm3', 'Density', m.density_t_mm3, { unit: 'dens' })])]);
  const sp = /^frame\/support\/(\d+)$/.exec(id), lp = /^frame\/load\/(\d+)\/(\d+)$/.exec(id);
  if (sp) { const x = (fr.supports || [])[+sp[1]] || {}; return res(`Support at node ${x.node}`, [G('Definition', [RO('node', 'Node', x.node), V3('at', 'Position', nodes[x.node], 'len'), RO('dofs', 'Held', (x.dofs || []).length === 6 ? 'all 6 dofs (clamped)' : dofW(x.dofs))])]); }
  if (lp) {
    const stp = (fr.steps || [{ name: 'static', loads: fr.loads || [] }])[+lp[1]] || {}, x = (stp.loads || [])[+lp[2]] || {};
    return res(`Load at node ${x.node}`, [G('Definition', [RO('node', 'Node', x.node), V3('at', 'Position', nodes[x.node], 'len'), V3('force', 'Force', x.force, 'force'), V3('moment', 'Moment', x.moment, 'moment'), RO('step', 'Load case', fr.steps ? stp.name : null)])]);
  }
  if (id === 'analysis') return { ...res('Frame (beam elements)', [G('Definition', [RO('type', 'Analysis', 'Frame: linear, small displacement, Euler-Bernoulli beams'), RO('sup', 'Supports', (fr.supports || []).length),
    RO('loads', 'Loads', (fr.steps ? fr.steps.flatMap((x) => x.loads || []) : fr.loads || []).length), V3('gravity', 'Gravity', fr.gravity, null)])]), plain: how };
  const sf = r?.sf || {}, bk = r?.buckling || {}, cr = s.criteria || {};
  if (id === 'settings') return res('Analysis Settings', []);
  if (id === 'criteria') return res('Yield Safety Factor', [G('Definition', [RO('req', 'Required', cr.sf_required)]), G('Results', [RO('out.sf', 'Lowest yield safety factor', sf.value), RO('out.member', 'In member', sf.member), RO('out.vm', 'Von Mises stress in that member', frameSfMember(r)?.mpa, { unit: 'stress' }), RO('out.step', 'Load case', sf.step), RO('out.pass', 'Result', verdict(sf.pass))])]);
  if (id === 'buckling') return res('Buckling', [G('Definition', [RO('req', 'Required', bucklingReq(s, true) ?? undefined)]), G('Results', [RO('out.global', 'Whole frame (load factor)', bk.global?.value), RO('out.member', 'Weakest member (Euler)', bk.member ? `${bk.member.value}${bk.member.member ? ` in ${bk.member.member}` : ''}` : null), RO('out.pass', 'Result', verdict(bk.pass))])]);
  if (id === 'solution' || id === 'solinfo') return res(id === 'solution' ? 'Solution' : 'Solution Information', [G('Results', [RO('out.pass', 'Result', verdict(r?.pass)),
    RO('out.gov', 'Governing margin', fm?.gov != null ? `${Number(fm.gov.toPrecision(4))} (${fm.by})` : null), RO('out.mass', 'Mass', r?.mass_kg, { unit: 'mass' }), RO('out.eq', 'Worst equilibrium residual (%)', r?.equilibrium_max_pct),
    RO('out.disp', 'Largest displacement', r?.max_disp?.value, { unit: 'len' }), RO('out.dispat', 'Largest displacement at', r?.max_disp ? `node ${r.max_disp.node}${r.max_disp.step ? `, step ${r.max_disp.step}` : ''}` : null)]),
    // the member forces and the reactions on the part page too, not only in the report (step: the one the yield SF names)
    ...frameForces(r)]);
  return res(id, []);
}

// a Materials row edits its body's material: the part's is the Materials node, a mating part's is that part's geometry node
const canonMat = (id) => id === 'material/part' ? 'material' : id.startsWith('material/mp/') ? `geometry/mp/${id.slice(12)}` : id;
// how many elements the set size puts around each hole size, so a bore can be judged before any solve
function holeMesh(me, holes = []) {
  const G = (title, rows) => ({ title, rows: rows.filter((x) => x.value != null && x.value !== '') });   // UX-900: G was only defined inside other functions, so Mesh Details threw a ReferenceError on a part with holes
  if (!(me.size_mm > 0)) return [];
  const by = new Map(holes.filter((h) => h.d_mm > 0).map((h) => [h.d_txt, h.d_mm]));
  if (!by.size) return [];
  return [G('Around the holes (from the settings)', [...by].map(([txt, d], i) => R(`holemesh${i}`, `Elements around a Ø ${txt} hole`, 'readonly', `about ${Math.max(Math.round(Math.PI * d / me.size_mm), me.curvature_pts >= 16 ? me.curvature_pts : 0)}`)))];
}
export function details(s, id0, ctx = {}) {
  const id = canonMat(id0);
  if (s?.analysis === 'frame' || ctx.frame) return frameDetails(s, id, ctx);   // a frame's own Details, never the solid part's STEP and face rows
  const d = detailsOf(s, id, ctx);
  if (canSuppress(id) && d.actions?.length) d.actions = [{ id: 'suppress', label: getItem(s, id)?.suppressed ? 'Unsuppress' : 'Suppress' }, ...d.actions];
  // every Solution node on the sample bar says it is not the user's part, and leads with the way to their own safety factor
  if (ctx.sample && /^(solution$|solinfo$|criteria$|fatigue$|convergence$|result\/|probe\/)/.test(id)) {
    const how = ctx.canSwap ? ' For your part’s safety factor: replace the bar with your STEP file (or make a block by size, no STEP file needed), add supports and loads, then press Full check.' : '';
    const swap = swapActions(ctx);
    Object.assign(d, { plain: 'The model is the sample bar, not your part: a solve here does not check your design.' + how, actions: [...swap, ...d.actions], actionsFirst: swap.length > 0 });
  }
  // results from an older setup (agent revision, or unsaved edits since the solve) say so in the title, as the tree does
  // a new geometry revision says "previous revision"; a setup edit on the same geometry says "previous setup", also on the verdict itself
  const old = ctx.stale || ctx.dirty, tag = ctx.setupOld ? 'previous setup' : 'previous revision';
  // numbers solved on the sample bar say so, so a PASS never reads as a verdict on the user's part
  const note = [ctx.sample && 'sample bar, not your part', old && tag].filter(Boolean).join(', ');
  if (ctx.results) d.groups = [...d.groups, ...outRows(s, id, ctx.results, ctx.sample ? 'sample bar, not your part' : old ? tag : `built geometry${ctx.rev != null ? `, Rev ${ctx.rev}` : ''}`, ctx.sample)
    .map((g) => (note ? { ...g, title: `${g.title} (${note})`, rows: old ? g.rows.map((r) => (r.key === 'out.pass' && r.value ? { ...r, value: `${r.value} (${tag})` } : r)) : g.rows } : g))
    // an inconsistent run: one verdict word everywhere, never PASS/FAIL
    .map((g) => (ctx.untrusted && !old ? { ...g, rows: g.rows.map((r) => (r.key === 'out.pass' && r.value ? { ...r, value: 'Untrusted (re-run needed)' } : r)) } : g))];
  return d;
}

// the first required field of a just-added item that is still empty, as its Details row key (null: none to type); the console focuses it (UX-385)
export function firstEmptyField(s, id) {
  const it = getItem(s, id); if (!it) return null;
  if (/(^|\/)load\/\d+$/.test(id)) {
    if (it.type === 'centrifugal') return num(it.rpm) || num(it.omega_rad_s) ? null : 'rpm';
    if (it.type === 'pressure') return it.p_MPa ? null : 'p_MPa';
    return isZero(it[vk(it)]) ? vk(it) : null;
  }
  if (id.startsWith('mesh/local/')) return it.size_mm > 0 ? null : 'size_mm';
  if (it.type === 'bolt') return it.preload_N > 0 ? null : 'preload_N';
  return null;
}
// before any solve: a rough element count from the part's volume and the Element size (a tetrahedron of edge h has about 0.1179 h³), so a size change can be judged without a run
export function meshEstimate(me, ctx = {}) {
  const v = ctx.props?.volume_mm3, h = me?.size_mm;
  if (ctx.results || ctx.mesh || !(v > 0) || !(h > 0)) return [];
  const n = v / (0.1179 * h ** 3), r = n >= 1e4 ? Math.round(n / 1e3) * 1e3 : Math.round(n / 100) * 100;
  return [{ title: 'Mesh size check (estimate, before any solve)', rows: [R('mesh.estimate', 'About this many elements', 'readonly', `about ${r.toLocaleString('en-US')}`, { hint: 'A rough count from the part volume and the Element size. The solve gives the real element and node counts.' })] }];
}
// element and node counts of the last solve's fine (else coarse) mesh: one group, or [] when no mesh has been solved yet
function meshCount(ctx = {}) {
  const L = ctx.results?.levels || {}, lv = L.fine || L.coarse || Object.values(L)[0];
  if (lv && lv.elements != null) return [{ title: 'Mesh stats (last solve)', rows: [R('mesh.elements', 'Elements', 'readonly', lv.elements), R('mesh.nodes', 'Nodes', 'readonly', lv.nodes ?? null)] }];
  const m = ctx.mesh;   // a mesh built alone (Build mesh): the same counts and quality facts as a solve gives, before any solve
  if (!m || m.elements == null) return [];
  const q = m.mesh_quality || {}, rows = [R('mesh.elements', 'Elements', 'readonly', m.elements), R('mesh.nodes', 'Nodes', 'readonly', m.nodes ?? null)];
  if (q.quality_min != null) rows.push(R('mesh.q_min', 'Worst element quality (1 = regular, 0 = flat, under 0 = inverted)', 'readonly', q.quality_min));
  if (q.quality_mean != null) rows.push(R('mesh.q_mean', 'Average element quality', 'readonly', q.quality_mean));
  if (q.wall_elements != null) rows.push(R('mesh.wall', 'Elements through the thinnest wall', 'readonly', `${q.wall_elements}${q.thin_wall ? ' (thin: under 3)' : ''}`));
  if (m.inverted) rows.push(R('mesh.inverted', 'Curved elements straightened (were inverted)', 'readonly', m.inverted));
  return [{ title: 'Mesh stats (built mesh, nothing solved)', rows }];
}
// the mesh settings that shape the mesh: a built mesh is out of date when these change (the same four values the engine meshes from)
export const meshKeyOf = (me) => JSON.stringify([me?.size_mm ?? null, me?.curvature_pts ?? 0, me?.local ?? [], me?.split_planes ?? []]);
// the one Build mesh action (Mesh Details and the Mesh ribbon tab): label and state from the run status, the same states a solve shows
export function buildMeshAction(ctx = {}) {
  const run = ctx.solve?.mode === 'mesh' ? ctx.solve : ctx.meshRun || null;
  const built = !!ctx.mesh && !ctx.meshStale;
  const label = run?.state === 'running' ? 'Building mesh…' : run && ['failed', 'stopped'].includes(run.state) ? 'Retry build mesh' : ctx.mesh && ctx.meshStale ? 'Rebuild mesh' : 'Build mesh';
  const hint = built ? 'The mesh is built and current. A solve reuses it.' : 'Meshes the part with no solve and shows it with its counts and quality. Same queue and Stop as a solve. A later solve reuses this mesh while the mesh settings stay the same.';
  return { id: 'build-mesh', label, hint };
}
const meshActions = (ctx) => [buildMeshAction(ctx)];

// a part that has results but no saved setup: what was run is not stored here, so an empty Supports or Loads list is unknown, not "never set up"
export const unsavedRun = (s, id, ctx) => !!ctx.results && ctx.savedSetup === null && !ctx.dirty
  && !(id === 'supports' ? (s.bcs || []).length : (s.loads || []).length || (s.steps || []).length);
function detailsOf(s, id, ctx = {}) {
  const p = id.split('/'), title = (t) => t;
  const G = (t, rows) => ({ title: t, rows });
  const res = (t, groups = [], actions = []) => ({ title: title(t), groups, actions });
  // the extra analyses the New part form offers, added or removed after creation (saved with the brief); shown on Static Structural and Analysis Settings
  const anGroup = () => { const ex = ctx.brief?.analyses || []; return G('Analyses', [R('brief.analyses.modal', 'Vibration (modal)', 'bool', ex.includes('modal'), { hint: 'First 6 natural frequencies, same supports, no loads. No settings.' }), R('brief.analyses.buckle', 'Buckling', 'bool', ex.includes('buckle'), { hint: 'First 3 buckling factors of your loads. No settings.' })]); };
  const it = getItem(s, id);
  if (id === 'model') return res('Model', [G('Definition', [R('analysis', 'Analysis', 'readonly', ANALYSIS_LABEL[s.analysis || 'static'])])]);
  if (id === 'geometry') return res('Geometry', [], swapActions(ctx));
  if (id === 'geometry/part') {
    const bb = ctx.props?.bbox, vol = ctx.props?.volume_mm3, dens = s.material?.density_t_mm3;
    const rows = [];
    if (bb) rows.push(R('size', 'Bounding box', 'vec3', bb[1].map((v, i) => v - bb[0][i]), { unit: 'len', readonly: true }));
    if (vol != null) rows.push(R('volume', 'Volume', 'readonly', vol, { unit: 'vol' }));
    if (vol != null && dens) rows.push(R('mass', 'Mass', 'readonly', vol * dens * 1000, { unit: 'mass', sig: 4 }));
    return res('Part', [G('Statistics', rows)], [...swapActions(ctx), { id: 'rebuild-faces', label: 'Rebuild geometry' }]);
  }
  if (p[0] === 'geometry' && p[1] === 'up') return { title: p[2], groups: [G('Definition', [R('name', 'Name', 'readonly', p[2]), R('step', 'STEP file', 'readonly', `inputs/${p[2]}.step`), R('use', 'In the setup', 'readonly', 'Not yet. Add it as a mating part with its material and connections.')])], actions: [{ id: 'add-mating', label: 'Add as mating part' }] };
  if (p[0] === 'geometry' && p[1] === 'mp' && it) {
    return res(it.name, [G('Definition', [R('name', 'Name', 'text', it.name), R('step', 'STEP file', 'text', it.step), R('mesh_scale', 'Mesh scale', 'num', it.mesh_scale ?? 1)]),
      G('Properties', [R('material.name', 'Material', 'text', it.material?.name), R('material.E_MPa', 'Young\'s modulus', 'num', it.material?.E_MPa, { unit: 'mod' }),
        R('material.nu', 'Poisson\'s ratio', 'num', it.material?.nu), R('material.density_t_mm3', 'Density', 'num', it.material?.density_t_mm3, { unit: 'dens' })]),
      G('Connection', [R('conn', 'Connected by', 'readonly', connNames(s, it.name) || 'No connection yet')])], ITEM_ACTIONS);
  }
  if (id === 'material') {
    const m = s.material || {};
    const cur0 = presetOf(m);
    // nothing chosen yet: the Preset reads "Not chosen", so picking any preset (the default one too) is a change that clears "not set"
    const cur = ctx.matUnset ? '' : cur0;
    const none = ctx.matUnset ? [{ value: '', label: `Not chosen (default ${presets().find((p) => p.key === cur0)?.label || m.name || 'Structural Steel'})` }] : [];
    // the layer strength shows for a printed material, or once the setup has an FDM block
    const zRows = m.z_strength_MPa != null || s.fdm ? [R('material.z_strength_MPa', 'Z (layer) strength', 'num', m.z_strength_MPa, { unit: 'stress' })] : [];
    return res('Material', [G('Definition', [R('preset', 'Preset', 'select', cur, { options: [...none, ...presets().map((p) => ({ value: p.key, label: p.label })), { value: 'custom', label: 'Custom' }] }),
      R('material.name', 'Name', 'text', m.name)]),
    G('Properties', [R('material.E_MPa', 'Young\'s modulus', 'num', m.E_MPa, { unit: 'mod' }), R('material.nu', 'Poisson\'s ratio', 'num', m.nu),
      R('material.yield_MPa', 'Yield strength', 'num', m.yield_MPa, { unit: 'stress' }), R('material.density_t_mm3', 'Density', 'num', m.density_t_mm3, { unit: 'dens', hint: 'Shown in the same family as the part mass: g with g/cm³ (mm·MPa·N), lb with lb/in³ (inch units).' }), ...zRows]),
    // the brief's process and required SF sit by the material; saved to brief.json (not the setup)
    G('Manufacture', [R('brief.process', 'Process', 'text', ctx.brief?.process ?? '', { suggest: ['CNC milled', 'Lathe turned', 'Mill-turn (lathe + CNC)', 'Waterjet / laser cut', 'Sheet metal', '3D printed (SLS PA12)', '3D printed (DMLS metal)'] }), R('brief.sf_required', 'Required safety factor (ratio, no unit)', 'num', ctx.brief?.sf_required ?? null, { hint: 'Saved with the brief. 1 or more; default 1.5. Also under Analysis Settings.' })])]);
  }
  if (id === 'ns') return res('Named Selections', [G('Statistics', [R('count', 'Count', 'readonly', Object.keys(s.regions || {}).length)])]);
  if (p[0] === 'ns' && it) {
    const n = p.slice(1).join('/'), kind = nsKind(it);
    const def = [R('name', 'Name', 'text', n), kind in NS_KINDS || kind === 'faces' ? R('kind', 'Type', 'select', kind, { options: O(['faces', ...Object.keys(NS_KINDS)]) }) : R('kind', 'Type', 'readonly', kind)];
    const mps = (s.mating_parts || []).map((m) => m.name);
    if (mps.length && isObj(it)) def.push(R('body', 'Body', 'select', it.body ?? '', { options: O([['', 'Part'], ...mps, ['*', 'All bodies']]) }));
    if (kind === 'faces') def.push(R('faces', 'Faces', 'faces', it.faces));
    else {
      if (kind === 'and') it.and.forEach((c, i) => def.push(R(`g.and.${i}.kind`, `Combine (AND) part ${i + 1}`, 'select', nsKind(c), { options: O(LEAF) }), ...geomRows(c, `and.${i}.`)));
      else def.push(...geomRows(it, ''));
      def.push(R('json', 'Definition (JSON)', 'text', JSON.stringify(it)));
    }
    return res(n, [G('Definition', def)], ITEM_ACTIONS);
  }
  if (id === 'connections') return res('Connections', [G('Statistics', [R('count', 'Connections in the setup', 'readonly', (s.connections || []).length), ...((ctx.holes || []).length ? [R('holes', 'Holes detected, no bolt yet: add one below', 'readonly', ctx.holes.length, { hint: 'Add a bolt from the list below, or click the hole\'s round wall in the 3D view. The size is the largest metric bolt that fits the hole; the preload is 75 % of the proof load of a class 8.8 bolt of that size. Change either before Add bolt.' })] : [])]),
    // the round holes the mesh shows: each gets an Add bolt button (the 3D click on a hole still works too) (UX-039)
    ...((ctx.holes || []).length ? [G('Detected holes', ctx.holes.map((h) => R('hole' + h.id, `Hole, Face ${h.id}`, 'hole', h)))] : [])],
    [...(ctx.facesCount && !ctx.frame ? [{ id: 'add-bolt', label: 'Add bolt' }] : []), { id: 'add-mating-part', label: 'Add mating part (STEP)' }]);   // a mating part by hand, not only from the New part form (UX-175, UX-148)
  if (p[0] === 'conn' && it) {
    const sc = [], pr = [R('name', 'Name', 'text', it.name)], adv = [];
    if (it.type === 'bolt') {
      // short form: size from the hole, preload (torque shown from it), head side flip; the raw seat scoping sits under Advanced
      const size = boltSizeFor(it.d_mm);
      pr.unshift(R('size', 'Size', 'readonly', size ?? 'Custom'));
      const fit = boltHoleFit(it, s, ctx);
      pr.push(R('d_mm', 'Diameter', 'num', it.d_mm, { unit: 'len', hint: fit.text || ('The bolt shank, a little smaller than its hole (M8 = 8 mm in an 8.4 mm hole).' + ((ctx.holes || []).length ? ' A bolt added from Detected holes (under Connections) takes the hole size for you.' : ' Type the size that fits your hole.')), ...(fit.bad ? { warn: fit.text } : {}) }),
        ...(fit.hole ? [R('hole_d', 'Hole you picked', 'readonly', `Ø ${fit.hole.d_txt} (Face ${fit.hole.id})`)] : []),
        R('preload_N', 'Preload (tightening force)', 'num', it.preload_N, { unit: 'force', hint: `How hard the bolt is tightened (the force along the bolt).${boltPreloadFor(boltSizeFor(it.d_mm)) ? ` Typical for ${boltSizeFor(it.d_mm)}: about ${ctx.forceText?.(boltPreloadFor(boltSizeFor(it.d_mm))) ?? `${boltPreloadFor(boltSizeFor(it.d_mm))} N`} (75 % of the proof load of a class 8.8 bolt).` : ' Typical: 50 to 75 % of the bolt proof load.'}` }),
        R('torque_Nm', 'Wrench torque for this preload, N·m (about 0.2 × force × diameter)', 'readonly', num(it.preload_N) && num(it.d_mm) ? Math.round(0.2 * it.preload_N * it.d_mm / 100) / 10 : null));
      // the head and thread faces sit in Properties with the hole list: a bolt needs them before anything else (UX-142, UX-173)
      pr.push(scopeRow('head', 'Head side (face under the bolt head)', it.head, s, { hint: 'Head side: the face the bolt head presses on, usually the flat seat (the hole wall on the head side also works). It must differ from the threaded hole.' }), scopeRow('thread', 'Threaded hole (face the thread grips)', it.thread, s, { hint: 'Threaded hole: the hole wall, or the face at the hole\'s far end, where the thread grips. It must differ from the head side.' }));
      adv.push(R('E_MPa', 'Bolt modulus', 'num', it.E_MPa, { unit: 'stress' }));
    } else {
      // a pin or spring's two faces sit in Properties, not Advanced: they are the first thing it needs (UX-071)
      (it.type === 'pin' ? pr : adv).push(scopeRow('a', 'Scope A', it.a, s), scopeRow('b', 'Scope B', it.b, s));
      if (it.type === 'bonded') pr.push(R('tol_mm', 'Tolerance', 'num', it.tol_mm, { unit: 'len' }));
      if (it.type === 'contact') pr.push(R('friction', 'Friction coefficient', 'num', it.friction ?? 0), R('stiffness', 'Normal stiffness (blank = auto)', 'num', it.stiffness ?? null));
      if (it.type === 'pin') pr.push(R('dofs', 'Tied DOFs', 'dofs', it.dofs || [], { options: O(DOF3) }), R('k_N_per_mm', 'Stiffness N/mm (blank = rigid)', 'num', it.k_N_per_mm ?? null));
    }
    const acts = it.type === 'bolt' ? [{ id: 'flip', label: 'Flip head side' }, ...ITEM_ACTIONS] : ITEM_ACTIONS;
    return { ...res(labelConn(it), [G('Properties', pr), G('Definition', [R('type', 'Type', 'readonly', it.type)]), G('Advanced', adv)], acts), ...(it.type === 'bolt' ? { plain: 'A bolt clamps two faces together: you set its size, how hard it is tightened (preload), the face under its head and the hole it threads into.' } : {}) };
  }
  if (id === 'mesh') {
    const me = s.mesh || {};
    return res('Mesh', [G('Sizing', [R('mesh.size_mm', 'Element size', 'num', me.size_mm, { unit: 'len', hint: 'The size of the mesh pieces in the first solve. The Full check then makes a finer mesh to compare against and, when the two do not agree, refines by itself (up to 2 more passes), so its later meshes are smaller than this. Quick look uses this size only.' }), R('mesh.refine', 'Finer mesh for the check pass (divide the size by, default 1.5)', 'num', me.refine ?? 1.5, { hint: 'The finer second solve uses pieces this many times smaller than the Element size. Example: 1.5 turns 4 mm into 2.67 mm.' }),
      ...(me.size_mm > 0 && (me.refine ?? 1.5) > 1 ? [R('mesh.fine_size', 'Element size in the check pass', 'readonly', me.size_mm / (me.refine ?? 1.5), { unit: 'len', sig: 3 })] : []),
      R('mesh.curvature_pts', 'Points around a full circle (0 = use the element size)', 'int', me.curvature_pts ?? 0, { hint: 'The default, 0, leaves curved faces to the element size. Otherwise give the mesh points around a full circle: 16 or more.' }), R('convergence.tol_pct', 'Accept the mesh if the answer changes less than (%)', 'num', s.convergence?.tol_pct ?? null, { hint: 'How much the answer may change, in percent, between the coarse and the finer mesh before the result counts as settled (converged).' })])].concat(holeMesh(me, ctx.holes), meshCount(ctx), meshEstimate(me, ctx)), meshActions(ctx));
  }
  if (id.startsWith('mesh/local/') && it) {
    return res('Face Sizing', [G('Scope', [R('faces', 'Geometry', 'faces', it.faces || [])]), G('Definition', [R('size_mm', 'Element size', 'num', it.size_mm, { unit: 'len' })])], ITEM_ACTIONS);
  }
  if (id === 'analysis') {
    const an = s.analysis || 'static';
    // a static setup has one analysis control: the Vibration and Buckling checkboxes; a setup already on modal or buckle keeps its type select so it can go back
    const rows = [R('analysis', 'Analysis type', 'select', an, { options: O([['static', 'Static Structural'], ['modal', 'Modal'], ['buckle', 'Eigenvalue Buckling']]) })];
    if (an === 'modal') rows.push(R('modes', 'Number of modes', 'int', s.modes ?? 6));
    if (an === 'buckle') rows.push(R('buckle', 'Number of buckling modes', 'int', s.buckle ?? 1));
    return res(ANALYSIS_LABEL[an], [...(an === 'static' ? [] : [G('Definition', rows)]), requirementsGroup(ctx), anGroup()], an === 'static' ? [ADD_CASE] : []);
  }
  if (id === 'settings') {
    // the load cases are the setup's load steps: each name is editable here (renames the step), Add load case adds one
    const st = s.steps || [];
    return res('Analysis Settings', [st.length ? G('Load cases', [R('loadcase.count', 'Load cases', 'readonly', `${st.length}`), ...st.map((x, j) => R(`loadcase.${j}`, `Name of load case ${j + 1}`, 'text', x.name))]) : G('Definition', [R('steps', 'Load cases', 'readonly', '1 (all loads act together)')]), requirementsGroup(ctx), anGroup()],
      (s.analysis || 'static') === 'static' ? [ADD_CASE] : []);
  }
  if (p[0] === 'step' && p.length === 2 && it) return res(it.name, [G('Definition', [R('name', 'Load case name', 'text', it.name, { hint: 'Loads you add while this load case is selected go to it. Select another load case in the tree to add loads to that one.' })])], (s.analysis || 'static') === 'static' ? [ADD_CASE, ...ITEM_ACTIONS] : ITEM_ACTIONS);
  if (p[0] === 'bc' && it) {
    const k = bcKind(it), scope = it.region == null ? '' : typeof it.region === 'string' ? it.region : scopeText(it.region), df = [R('name', 'Name (labels its reaction in the results)', 'text', it.name || LABEL[k] + (scope ? ' · ' + scope : ''))], sc = [G('Scope', [scopeRow('scope', 'Geometry', it.region, s, scopeHint(k, it.region, ctx))])];
    if (k === 'cylindrical') {
      df.push(R('cyl.axis', 'Axis', 'select', it.cyl.axis, { options: O(['x', 'y', 'z']) }), R('cyl.center', 'Center', 'vec3', it.cyl.center, { unit: 'len' }),
        R('dofs', 'Fixed', 'dofs', it.dofs || [], { options: O([[1, 'Radial'], [2, 'Tangential'], [3, 'Axial']]) }));
    } else if (k === 'remote_disp') {
      df.push(R('coupling', 'Coupling', 'select', it.coupling, { options: O(['distributing', 'kinematic']) }), R('at', 'Reference point', 'vec3', it.at ?? [0, 0, 0], { unit: 'len' }),
        R('dofs', 'Fixed DOFs', 'dofs', it.dofs || [], { options: O(DOF6) }));
    } else if (k === 'displacement') df.push(R('dofs', 'Fixed DOFs', 'dofs', it.dofs || [], { options: O(DOF3) }));
    return { ...res(labelOf(it, k), [...sc, G('Definition', df)], ITEM_ACTIONS), plain: PLAIN[k] };
  }
  if ((p[0] === 'load' || (p[0] === 'step' && p[2] === 'load')) && it) {
    const k = loadKind(it);
    if (k === 'rotational') {
      const rpm = it.rpm ?? (it.omega_rad_s != null ? it.omega_rad_s * 60 / (2 * Math.PI) : null);
      return res(labelOf(it, k), [G('Definition', [R('rpm', 'Speed (rpm)', 'num', rpm), R('axis', 'Axis', 'vec3', it.axis ?? [0, 0, 1]), R('center', 'Center', 'vec3', it.center ?? [0, 0, 0], { unit: 'len' })])], ITEM_ACTIONS);
    }
    const def = it.type === 'remote' ? [R('name', 'Name (labels its reaction in the results)', 'text', it.name ?? '')] : [];
    // the value boxes come first (X/Y/Z are what is typed next), then Define By, then Behavior (UX-918)
    const beh = [];
    if (k === 'force') beh.push(R('behavior', 'Behavior', 'select', it.type === 'force' ? 'rigid' : 'deformable', { options: O(['deformable', 'rigid']), hint: 'Deformable faces can flex under the load; rigid ones keep their shape.' }));
    if (k === 'pressure') def.push(R('p_MPa', 'Magnitude', 'num', it.p_MPa ?? 0, { unit: 'stress' }));
    else { const vr = vecRows(it, vk(it), k === 'moment' ? 'Force' : 'Components'); def.push(...vr.filter((x) => x.key !== 'defineBy'), ...vr.filter((x) => x.key === 'defineBy')); }
    def.push(...beh);
    if (it.type === 'remote') {
      def.push(R('moment', 'Moment', 'vec3', it.moment || [0, 0, 0], { unit: 'moment' }), R('at', 'Reference point', 'vec3', it.at ?? [0, 0, 0], { unit: 'len' }),
        R('coupling', 'Coupling', 'select', it.coupling ?? 'distributing', { options: O(['distributing', 'kinematic']) }));
    }
    const from = fromForm(it, ctx.loadCases);
    const shear = k === 'force' ? shearNote(it, s, ctx) : '';
    const hint = shear ? { hint: shear } : from ? { hint: `Your ${from} load: size and direction were copied from the brief. Only the face is missing: click the loaded face on the model or tick it in the list.` } : scopeHint(k, it.region, ctx);
    const groups = [G('Scope', [scopeRow('scope', 'Geometry', it.region, s, hint)]), G('Definition', def)];
    if (p[0] === 'step') groups.push(G('Options', [R('stepName', 'Load case', 'readonly', s.steps[p[1]].name, { hint: 'The load case this load belongs to. New loads go to the load case selected in the tree.' })]));
    return { ...res(labelOf(it, k, ctx.loadCases), groups, ITEM_ACTIONS), plain: PLAIN[k] };
  }
  if (id === 'solution' || id === 'solinfo') {
    const sv = ctx.solve || {};
    const none = ctx.signedOff ? 'signed off, no results saved here' : 'not solved';
    // a queued or running job (a console solve or the agent's submit_job / optimize_topology) says so, with since when
    const since = sv.at && !isNaN(Date.parse(sv.at)) ? ` since ${new Date(sv.at).toTimeString().slice(0, 5)}` : '';
    const rows = [R('state', 'State', 'readonly', sv.state === 'running' && sv.queued ? `Queued${since}` : sv.state === 'running' && sv.starting ? `Starting${since}` : sv.state === 'running' && sv.by === 'agent' ? `Running (${AI_NAME}'s run${since})` : sv.state === 'running' ? `Running${since}` : sv.state === 'failed' && nodeLimit(sv) ? 'refused before any solve (mesh over the node limit)' : sv.state === 'failed' ? 'failed, see Message' : sv.state ?? (ctx.results ? (ctx.stale ? 'solved (previous revision)' : ctx.untrusted ? 'solved, untrusted (re-run needed)' : ctx.sample ? 'sample bar solved, not your part' : 'solved') : none))];
    for (const [k, l] of [['mode', 'Mode'], ['started', 'Started'], ['ended', 'Ended'], ['message', 'Message'], ['msg', 'Message']]) if (sv[k] != null && !(k === 'message' && sv.msg != null)) rows.push(R(k, l, 'readonly', k === 'mode' ? ({ full: 'Full check', coarse: 'Quick look' }[sv[k]] || fmt(sv[k])) : fmt(sv[k])));   // the solve record's reason is msg; shown here, not only in the Activity log
    // Solve lives only on the ribbon, so each solve action has one button; a signed-off part has no solve to run here
    if (!(ctx.signedOff && !ctx.results) && sv.state !== 'running' && !ctx.results) rows.push(R('howto', 'To solve', 'readonly', 'Press Full check in the Setup toolbar above. It refines the mesh by itself if the result has not converged (up to 2 more passes).'));
    const act = sv.state === 'running' && sv.by !== 'agent' ? [{ id: 'stop', label: stopLabel({ state: runPhase(ctx.solve) }) }] : [];
    return res(id === 'solution' ? 'Solution' : 'Solution Information', [G('Statistics', rows)], act);
  }
  if (p[0] === 'result') {
    const f = (ctx.fields || []).find((x) => x.value === p.slice(1).join('/'));
    return res(f?.label ?? p[1], [G('Definition', [R('field', 'Result', 'readonly', f?.label ?? p[1])])]);
  }
  if (p[0] === 'probe' && it) {
    const mode = it.field === 'F' || it.field === 'BF', an = s.analysis || 'static';
    const rows = [R('name', 'Name', 'text', p.slice(1).join('/'))];
    rows.push(R('field', 'Field', 'select', it.field, { options: O(an === 'static' ? [['U', 'Displacement'], ['S', 'Stress']] : ['F', 'BF']) }));
    if (mode) rows.push(R('mode', 'Mode', 'int', it.mode ?? 1));
    else {
      rows.push(scopeRow('region', 'Scope', it.region, s, { options: ['ALL', ...Object.keys(s.regions || {})] }),
        R('comp', 'Component', 'select', it.comp, { options: O((COMPS[it.field] || []).map((k) => [k, COMP_WORD[k] || k])) }), R('reduce', 'Reduce', 'select', it.reduce, { hint: 'How the values over the scoped faces become one number, for example the highest.', options: O(REDUCE.map((k) => [k, RED_WORD[k]])) }));
      const bolt = (s.connections || []).some((c) => c.type === 'bolt'); // a bolt adds the preload step before the load steps
      if (s.steps || bolt) rows.push(R('step', 'Load case', 'select', it.step ?? '', { options: O([['', 'Last load case'], ...(bolt ? [['preload', 'Preload (bolt)']] : []), ...(s.steps || []).map((x) => x.name)]) }));
    }
    return res(probeLabel(p.slice(1).join('/'), it, s), [G('Definition', rows)], ITEM_ACTIONS);
  }
  // virtual nodes: the node stays, the definition goes. A solved part's result nodes have no definition to add or remove (that would only dirty the setup)
  const defActs = (k) => (ctx.results ? [] : [s[k] ? { id: 'delete', label: 'Remove' } : { id: 'add-def', label: 'Add definition' }]);
  if (id === 'criteria') {
    const c = s.criteria || {};
    // with criteria.exclude the SF's stress probe gives the verdict stress outside the excluded regions: one label for it, naming them
    const exl = (c.exclude || []).map((x) => (typeof x === 'string' ? regionName(x, s) : 'a region')).join(', '), spl = (k) => (k === c.stress_probe && exl ? `Verdict stress (outside ${exl})` : probeLabel(k, s.probes[k], s));
    return res('Safety Factor', [G('Definition', [R('criteria.stress_probe', 'Stress probe', 'select', c.stress_probe ?? '', { options: O(Object.keys(s.probes || {}).filter((k) => s.probes[k]?.field !== 'U' || k === c.stress_probe).map((k) => [k, spl(k)])) }), // stress probes only (a displacement is no safety-factor stress)
      // a solved run with no SF and none required: say so instead of an empty field
      c.sf_required == null && ctx.results && !ctx.results.sf ? R('criteria.sf_required', 'Required safety factor (ratio, no unit)', 'readonly', noSfReq(ctx.results) ? 'None: no SF requirement for this benchmark (Pass = matches analytical targets)' : 'None set: this run computed no SF')
        : R('criteria.sf_required', 'Required safety factor (ratio, no unit)', 'num', c.sf_required ?? null, { hint: `Pass if yield strength ÷ peak stress is at least this. Empty = ${ctx.sfBrief != null ? `${ctx.sfBrief} (brief)` : '1.5'}` }),
      R('criteria.exclude', 'Excluded regions (comma separated)', 'text', (c.exclude || []).map((x) => (typeof x === 'string' ? x : scopeText(x))).join(', '), { hint: `Type the name of a Named Selection to ignore, for example ${Object.keys(s.regions || {})[0] || 'force_spot'}; separate several with commas. Use it for fixed-support edges and point-load spots, where the number is not real and keeps rising with a finer mesh (stress on a face that carries a pressure or a spread load is real). Leave empty to judge the whole part.` })])], defActs('criteria'));
  }
  if (id === 'fatigue') {
    const f = s.fatigue || {};
    return res('Fatigue Tool', [G('Definition', [R('fatigue.steps', 'Load cases of one cycle (comma separated)', 'text', (f.steps ?? (s.steps || []).map((x) => x.name)).join(', ')),
      R('fatigue.Sf_MPa', 'Fatigue strength Sf', 'num', f.Sf_MPa ?? null, { unit: 'stress' }), R('fatigue.Sut_MPa', 'Ultimate strength Sut', 'num', f.Sut_MPa ?? null, { unit: 'stress' }),
      R('fatigue.sf_required', 'Required factor', 'num', f.sf_required ?? null)])], defActs('fatigue'));
  }
  if (id === 'convergence') {
    const c = s.convergence || {};
    // blank fields show the stored default and the probes the solve measured, so they never read as empty
    const lv = ctx.results?.levels, measured = Object.keys((lv?.fine || lv?.coarse)?.probes || {});
    // the value stays the engine ids; the field shows their plain labels (shown) and the save maps labels back to ids
    const ids = c.probes?.length ? c.probes : measured;
    // the last solve compared the verdict stress (outside the excluded regions) in place of the stress probe: say so here, as job_results does
    const vsf = ctx.results?.sf, vSub = !!(vsf?.probe && ctx.results?.change_pct && 'verdict' in ctx.results.change_pct && ids.includes(vsf.probe));
    const exl = vSub ? exNames(vsf, s).join(', ') : '';
    const subHint = vSub ? { hint: `Last solve: ${probeLabel(vsf.probe, s.probes?.[vsf.probe], s)} was replaced by Verdict stress${exl ? ` (outside ${exl})` : ''} in the convergence check, so the rows compare the verdict stress.` } : {};
    return res('Convergence', [G('Definition', [R('convergence.probes', 'Probes (comma separated)', 'text', ids.join(', '), { shown: ids.map((n) => probeLabel(n, s.probes?.[n], s)).join(', '), placeholder: 'default: Verdict stress', ...subHint }), R('convergence.tol_pct', 'Tolerance %', 'num', c.tol_pct ?? 5, { placeholder: 'default: 5' })])], defActs('convergence'));
  }
  return res(id);
}

// starting definitions when a Named Selection is switched to a geometric kind (then edited in the JSON row)
// box starts as the whole-part bounding box (a zero-size box selects nothing)
const rd = (v) => Math.round(v * 1e6) / 1e6 + 0; // + 0 turns -0 into 0; // bbox float noise (-3e-15, 8.000000000000004) never reaches the user
const NS_KINDS = { box: (bb) => (bb ? { x: [rd(bb[0][0]), rd(bb[1][0])], y: [rd(bb[0][1]), rd(bb[1][1])], z: [rd(bb[0][2]), rd(bb[1][2])] } : { x: [0, 10], y: [0, 10], z: [0, 10] }),
  plane: () => ({ axis: 'x', at: 0 }), cylinder: () => ({ center: [0, 0, 0], axis: 'z', radius: 1, inside: true }),
  and: () => [{ plane: { axis: 'z', at: 0 } }, { cylinder: { center: [0, 0, 0], axis: 'z', radius: 1, inside: true } }] };
const LEAF = ['plane', 'box', 'cylinder'];
// editable numbers of one plane/box/cylinder piece; keys 'g.<path>' reach setGeom
function geomRows(n, pf) {
  const k = nsKind(n), g = (x) => `g.${pf}${x}`, AX = O(['x', 'y', 'z']);
  if (k === 'plane') return [R(g('plane.axis'), 'Plane axis', 'select', n.plane.axis, { options: AX }), R(g('plane.at'), 'Plane position', 'num', n.plane.at, { unit: 'len' })];
  if (k === 'box') return [0, 1].map((i) => R(g(`box.${i ? 'max' : 'min'}`), `Box ${i ? 'max' : 'min'}`, 'vec3', ['x', 'y', 'z'].map((a) => n.box[a]?.[i]), { unit: 'len' }));
  if (k === 'cylinder') {
    const c = n.cylinder;
    return [R(g('cylinder.center'), 'Cylinder center', 'vec3', c.center, { unit: 'len' }), R(g('cylinder.axis'), 'Cylinder axis', 'select', c.axis, { options: AX }),
      R(g('cylinder.radius'), 'Cylinder radius', 'num', c.radius, { unit: 'len' }), R(g('cylinder.inside'), 'Inside the radius', 'bool', c.inside !== false)];
  }
  return [];
}
// set one value inside a region object; path like 'and.1.plane.at'; 'kind' swaps a piece, box.min/box.max set the corners
function setGeom(r, path, v, bbox) {
  const k = path.split('.'), last = k.pop();
  let c = r;
  for (const q of k.slice(0, last === 'kind' ? -1 : undefined)) { c = c?.[q]; }
  if (c == null) return;
  if (last === 'kind') { if (NS_KINDS[v]) c[k.at(-1)] = { [v]: NS_KINDS[v](bbox) }; }
  else if (k.at(-1) === 'box' && (last === 'min' || last === 'max')) {
    const i = last === 'min' ? 0 : 1;
    ['x', 'y', 'z'].forEach((a, j) => {
      if (v[j] == null) return;
      const p = (c[a] ??= [v[j], v[j]]); p[i] = v[j];
      if (p[1 - i] == null) p[1 - i] = v[j];
    });
  } else c[last] = v;
}
const nsKind = (it) => (typeof it === 'string' ? 'alias' : Object.keys(it).find((k) => k !== 'tol' && k !== 'body') ?? 'region');

const ANALYSIS_LABEL = { static: 'Static Structural', modal: 'Modal', buckle: 'Eigenvalue Buckling', frame: 'Frame (beam elements)' };
const labelConn = (c) => titled(LABEL[c.type] ?? c.type, c.name);

// ---------- tree ----------
export function buildTree(s, ctx = {}) {
  if (s?.analysis === 'frame' || ctx.frame) return frameTree(s, ctx);   // a frame part shows its nodes, members, supports and loads
  const st = {}, why = {};
  const issues = validate(s, ctx);   // the same inputs as every other caller (the geometry's holes too), so the dot, Needs attention and Details agree
  for (const i of issues) {
    if (st[i.nodeId] !== 'error') st[i.nodeId] = i.level === 'error' && !i.incomplete ? 'error' : 'warn';
    (why[i.nodeId] ||= []).push(i.msg);
  }
  // a warning on a Fixed Support, Load or other input (a duplicate support) also marks Static Structural "?", so it is not read as ready
  for (const i of issues) if (i.level === 'warn' && i.nodeId.startsWith('bc/') && st.analysis !== 'error') { st.analysis = 'warn'; if (!(why.analysis ||= []).includes(i.msg)) why.analysis.push(i.msg); }
  // 'empty' = nothing real behind the node yet. With no saved setup (savedSetup === null) the draft only holds defaults, which are not decisions.
  const fresh = ctx.savedSetup === null && !ctx.results, dflt = fresh ? 'empty' : 'ok';
  const an = s.analysis || 'static', stat = an === 'static';
  const sol = ctx.solve?.state === 'running' ? runPhase(ctx.solve) : ctx.solve?.state === 'failed' ? 'failed'
    // only results can go out of date: an edit on a never-solved part leaves its result rows at "Not solved"
    // probes are post-processing: adding one leaves the solve current, so the comparison leaves them out
    : (ctx.results || ctx.solve?.state === 'done') && ((ctx.solveDirty ?? ctx.dirty) || ctx.stale || (ctx.savedSetup && JSON.stringify(solveKeys(ctx.savedSetup)) !== JSON.stringify(solveKeys(s)))) ? 'stale'
      // an inconsistent run (its two stresses disagree) gives no verdict: no result node claims Solved
      // a solved sample bar is not a solved part
      : ctx.results ? (ctx.untrusted ? 'untrusted' : ctx.sample ? 'sample' : 'solved') : 'empty';
  // items the user inserted (supports, loads, selections, connections, local sizing) are real data: 'ok' unless validate says otherwise
  const N = (id, label, icon, children, x = {}) => ({ id, label, icon, state: st[id] || 'ok', ...(why[id] ? { msg: why[id].join('; ') } : {}), ...(children ? { children } : {}), ...x });
  const D = (id, label, icon, children, x = {}) => N(id, label, icon, children, { state: st[id] || dflt, ...x });   // setup-wide nodes: defaults until saved
  const E_ = (cond, id, label, icon, children, x = {}) => N(id, label, icon, children, { state: st[id] || (cond ? 'ok' : 'empty'), ...x });   // optional lists: empty until something is in them
  // icon = the item's kind (fixed, force, bolt ...): one drawn icon per kind in part.html's sprite
  const noGeo = !ctxHas3D(ctx), G_ = noGeo ? { state: ctx.building ? 'building' : 'warn', msg: ctx.building ? `Building the 3D model… ${ACTIONS.full} and ${ACTIONS.quick} turn on when it is ready.` : 'No 3D model yet. Upload a STEP file.' } : ctx.preparing ? { state: 'preparing', msg: `${BUILD_WORD.preparing}… the part's numbers are ready; the 3D view shows when the picture is written.` } : {};
  // a mesh exists once a solve has built one; a saved mesh size that differs from the built one makes it stale
  const meshOnly = !!ctx.mesh && !ctx.results && ctx.solve?.state !== 'done';   // built by Build mesh, never solved
  const meshBuilt = !!ctx.results || ctx.solve?.state === 'done' || !!ctx.mesh;
  const meshStale = meshBuilt && !!ctx.savedSetup && (meshOnly ? meshKeyOf(ctx.mesh.mesh) !== meshKeyOf(s.mesh) : JSON.stringify(ctx.savedSetup.mesh ?? null) !== JSON.stringify(s.mesh ?? null));
  // no 3D model yet: a support or load has no faces to sit on, so it waits for geometry instead of a check mark
  const sup = (it, id) => (it.suppressed ? { state: 'suppressed' } : noGeo && !st[id] ? { state: 'nogeo' } : {});
  const loadNode = ({ id, item }) => { const k = loadKind(item); return N(id, labelOf(item, k, ctx.loadCases), LABEL[k] ? k : 'force', undefined, sup(item, id)); };
  // N, not D: solver defaults are valid, nothing here is required before solving
  const bcs = (s.bcs || []).map((b, i) => N(`bc/${i}`, labelOf(b, bcKind(b)), bcKind(b), undefined, sup(b, `bc/${i}`)));
  const loads = s.steps ? [] : loadRefs(s).map(loadNode);
  // Supports and Loads are each a dropdown under Analysis; a group shows the worst state of what it holds
  const grp = (id, label, icon, kids) => {
    const w = kids.some((c) => c.state === 'error') ? 'error' : kids.some((c) => c.state === 'warn') ? 'warn' : null;
    return E_(kids.length > 0, id, label, icon, kids, w ? { state: w, msg: kids.filter((c) => c.state === w && c.msg).map((c) => c.msg).join('; ') } : {});
  };
  const supports = grp('supports', 'Supports', 'fixed', bcs);
  const loadGrp = s.steps ? null : grp('loads', 'Loads', 'force', loads);
  for (const g of [supports, loadGrp]) if (g && unsavedRun(s, g.id, ctx)) Object.assign(g, { state: 'unsaved' });
  // Supports sit under Analysis Settings beside the load steps (stepped) or the Loads group (unstepped), so collapsing Settings hides both
  const settings = N('settings', 'Analysis Settings', 'settings', s.steps ? [...s.steps.map((x, j) => N(`step/${j}`, x.name, 'step',
    loadRefs(s).filter((r) => r.step === j).map(loadNode), (x.loads || []).some((l) => l.region) ? {} : { state: 'warn', msg: (x.loads || []).length ? STATE_TEXT.caseNoFace(x.name) : STATE_TEXT.emptyCase(x.name) })), supports] : [supports, ...(loadGrp ? [loadGrp] : [])]);
  // never solved: result and probe nodes say "Not solved", not a check mark on a setup that has no results
  // anything listed under Solution is an output (solve: true): it follows the solve, so nothing reads Complete before one
  const rs = sol === 'empty' ? 'notsolved' : sol;
  // a rerun that gave no result while the earlier one was put back (kept_prev): Solution Information carries the failure,
  // the rows under it follow the kept result the viewer and Results panel show
  const kept = sol === 'failed' && !!ctx.keptPrev && !!ctx.results;
  const rowSol = kept ? (ctx.stale ? 'stale' : ctx.untrusted ? 'untrusted' : ctx.sample ? 'sample' : 'solved') : sol, rr = rowSol === 'empty' ? 'notsolved' : rowSol;
  const sols = [N('solinfo', 'Solution Information', 'info', undefined, { state: rs, solve: true, ...(kept ? { msg: 'The last run gave no result; the earlier result is kept and shown' } : {}) }),
    ...(ctx.fields || []).map((f) => N(`result/${f.value}`, f.label, 'result', undefined, { res: true, field: f.value, state: rr, solve: true })),
    // a probe the solved run has no value for (inserted since) waits for the next solve; only that row is pending
    // a probe of a field the viewer has (umag, ux, mises ...) carries that field, so selecting it colours the model by it
    ...Object.keys(s.probes || {}).map((n) => D(`probe/${n}`, probeLabel(n, s.probes[n], s), 'probe', undefined, { solve: true, ...((ctx.fields || []).some((f) => f.value === s.probes[n]?.comp) ? { field: s.probes[n].comp } : {}), ...(rr === 'notsolved' && !st[`probe/${n}`] ? { state: rr }
      : (rr === 'solved' || rr === 'untrusted' || rr === 'sample') && ctx.results?.levels && !Object.values(ctx.results.levels).some((l) => l?.probes && n in l.probes) ? { state: 'noteval' } : {}) }))];
  // the threshold shows only once there are results (as the frame criteria node does), never a preset before the first solve
  // a required SF nobody chose (no brief value, still the 1.5 preset) is flagged for review before the solve; the label keeps
  // no threshold before results
  const sfDef = !ctx.sample && ctx.sfBrief == null && (s.criteria?.sf_required ?? SF_DEFAULT) === SF_DEFAULT;
  if (stat && (s.criteria || s.material?.yield_MPa > 0)) sols.push(D('criteria', ctx.sample ? 'Safety Factor: your part not checked' : `Safety Factor${ctx.results ? ` (≥${s.criteria?.sf_required ?? ctx.sfBrief ?? '?'})` : ''}`, 'criteria', undefined,
    { solve: true, ...(sfDef && !st.criteria && !ctx.results ? { state: 'warn', msg: `Required safety factor is the default ${SF_DEFAULT}: check it matches what was decided (a setup Question or the brief) and set it in Details` } : {}) }));
  const fatReq = !!s.fatigue || (ctx.brief?.analyses || []).includes('fatigue') || !!ctx.results?.fatigue;
  if (fatReq) sols.push(N('fatigue', 'Fatigue Tool', 'fatigue', undefined, { solve: true }));
  else if (stat && (s.steps || []).length >= 2) sols.push(N('fatigue', 'Fatigue Tool (not requested)', 'fatigue', undefined, { solve: true, state: 'na', msg: 'Not requested: tick Fatigue in Analysis Settings or add a fatigue setup here to include it in the solve' }));
  // a buckle part's required buckling factor and a print-layer check are criterion rows too, so they can read result failed
  if (an === 'buckle' && bucklingReq(s) != null) sols.push(N('buckling', `Buckling (≥${bucklingReq(s)})`, 'criteria', undefined, { solve: true }));
  if (s.fdm || ctx.results?.fdm) sols.push(N('fdm', 'Print-layer Factor', 'criteria', undefined, { solve: true }));
  if (s.convergence || stat) sols.push(D('convergence', 'Convergence', 'convergence', undefined, { solve: true }));
  // a run whose mesh levels disagree is not converged: the Convergence item says so instead of a check mark
  const cvNode = sols.find((c) => c.id === 'convergence');
  if (cvNode && ctx.results?.converged === false && cvNode.state !== 'error' && sol !== 'running' && sol !== 'queued' && sol !== 'starting') {   // a rerun in progress shows Queued / Solving, not the old run's verdict
  cvNode.state = 'error'; cvNode.msg = 'Not converged: the mesh levels disagree (see Convergence)'; }
  // a failed solve has no results: nothing under it may claim to be complete
  if (!kept && sol === 'failed') for (const c of sols) if (c.id !== 'solinfo' && c.state !== 'error' && c.state !== 'warn') c.state = 'na';
  // results from an older setup, or none yet: no result node under Solution keeps a check mark
  // and with current results every result node reads Solved, as the result fields do
  // while a solve runs or waits in the queue, nothing under Solution reads Complete either: each row follows the solve
  if (['stale', 'empty', 'solved', 'untrusted', 'sample', 'running', 'queued', 'starting'].includes(rowSol)) for (const c of sols) if (c.id !== 'solinfo' && c.state === 'ok') c.state = rr;
  // the Safety Factor and Convergence rows describe the result shown (a kept one included), not the setup typed since:
  // no SF in it reads "not computed" with no threshold, no convergence probes reads "not checked", and the threshold is the result's own
  const R_ = ctx.results;
  if (R_ && ['solved', 'untrusted', 'stale'].includes(rowSol) && !ctx.sample) {
    const crN = sols.find((c) => c.id === 'criteria');
    if (crN && crN.state !== 'error' && crN.state !== 'warn') {
      if (!Number.isFinite(R_.sf?.value)) Object.assign(crN, { label: 'Safety Factor: not computed', state: 'na', msg: 'Not computed: the result shown has no safety factor (its setup had no criteria)' });
      else if (R_.sf?.required != null) crN.label = `Safety Factor (≥${R_.sf.required})`;
    }
    // / every criterion row reads result failed from its own stored pass flag (SF, buckling, fatigue, print-layer)
    if (rowSol === 'solved') for (const [id, pass] of [['criteria', R_.sf?.pass], ['buckling', R_.buckling?.pass], ['fatigue', R_.fatigue?.pass], ['fdm', R_.fdm?.pass]]) {
      const c = sols.find((x) => x.id === id);
      if (c && !(id === 'criteria' && R_.converged === false)) c.state = critState(pass, c.state);   // an unproven safety factor is not a failed one: the unproven row below says so
    }
    // an unconverged mesh makes the safety factor not proven: its row warns instead of a green Solved, and says what to change
    const crU = sols.find((c) => c.id === 'criteria');
    if (rowSol === 'solved' && R_.converged === false && crU && (crU.state === 'ok' || crU.state === 'solved')) Object.assign(crU, { state: 'warn', unproven: true, msg: `${notProvenLine(R_.mesh_passes?.stop)}. ${NOT_PROVEN_PLAIN} ${notProvenNext(R_)}` });
    if (cvNode && cvNode.state !== 'error' && R_.mesh_checked === false) Object.assign(cvNode, { state: 'na', msg: R_.mesh_note ? R_.mesh_note.replace(/^./, (c) => c.toUpperCase()) : 'Not checked: the result shown has no convergence probes' });   // the engine's mesh_note: one wording for the mesh
  }
  const solution = N('solution', 'Solution', 'solution', sols, { res: true, state: rr, solve: true, ...(kept ? { msg: 'Earlier result kept: the last run gave no result (see Solution Information)' } : {}) });   // never solved reads "Not solved", not "Not set up"
  // a warning or error anywhere under the analysis (a duplicate support, a missing load) shows on the analysis node too
  const kids = [settings, solution];
  const rolled = [...kids, supports, ...(loadGrp ? [loadGrp] : [])];   // the groups under Settings still roll their warnings up to the analysis node
  const worst = rolled.some((c) => c.state === 'error') ? 'error' : rolled.some((c) => c.state === 'warn') ? 'warn' : null;
  const subMsg = rolled.filter((c) => (c.state === 'warn' || c.state === 'error') && c.msg).map((c) => c.msg).join('; ');
  const analysis = E_(!!(s.bcs || []).length && (!stat || !!loadRefs(s).length), 'analysis', ANALYSIS_LABEL[an] ?? an, 'analysis', kids,
    worst ? { state: worst === 'error' || st.analysis === 'error' ? 'error' : 'warn', msg: [...(why.analysis || []), subMsg].filter(Boolean).join('; ') } : {});
  // no 3D model: parents roll up from their children, so Model and the analysis never read Complete over "Waiting for geometry"
  if (noGeo && analysis.state === 'ok') analysis.state = 'nogeo';
  // Materials is a dropdown with one row per body: the part, then each mating part, each with its own material
  const matRows = [N('material/part', `${ctx.sample ? 'Sample bar' : 'Part'} · ${ctx.matUnset || !s.material?.name ? 'not set' : s.material.name}`, 'body', undefined, fresh && s.material?.name && !st.material ? (ctx.brief?.material ? { state: 'ok', msg: matSaysFrom(s, ctx) } : { state: 'preset' }) : {}),
    ...(s.mating_parts || []).map((m, i) => N(`material/mp/${i}`, `${m.name} · ${m.material?.name || 'not set'}`, 'body'))];
  const tree = [D('model', 'Model', 'model', [
    N('geometry', 'Geometry', 'geometry', [N('geometry/part', ctx.sample ? 'Sample bar (not your design)' : 'Part', 'body', undefined, G_), ...(s.mating_parts || []).map((m, i) => N(`geometry/mp/${i}`, m.name, 'body')),
      // uploaded mating parts the setup does not use yet show from the upload on, marked as not in the setup
      ...(ctx.matingUploads || []).filter((n) => !(s.mating_parts || []).some((m) => m.name === n)).map((n) => N(`geometry/up/${n}`, `${n} · uploaded, not in the setup yet: select it, then Add as mating part`, 'body', undefined, { state: 'empty' }))], G_),
    // nothing chose the material yet (no brief material, no saved setup): the default is named as a default, not as a choice
    // a named material in a never-saved setup is a preset, not "Not set up"
    // an unset material shows no invented default name (the solver default is not a choice the user made)
    D('material', s.material?.name ? `Materials · ${ctx.matUnset ? 'not set' : s.material.name}${ctx.matUnset || (fresh && ctx.brief?.material) ? '' : ctx.dirty && JSON.stringify(s.material) !== JSON.stringify(ctx.savedSetup?.material) ? ' · unsaved' : ''}` : 'Materials', 'material', matRows, fresh && s.material?.name && !st.material ? (ctx.brief?.material ? { state: 'ok', msg: matSaysFrom(s, ctx) } : { state: 'preset' }) : {}),
    E_(Object.keys(s.regions || {}).length > 0, 'ns', 'Named Selections', 'ns', Object.keys(s.regions || {}).map((n) => N(`ns/${n}`, regionName(n, s), 'ns'))),
    grp('connections', 'Connections', 'connection', (s.connections || []).map((c, i) => N(`conn/${i}`, labelConn(c), LABEL[c.type] ? c.type : 'connection', undefined, sup(c, `conn/${i}`)))),
    // the mesher failed on the last solve: Mesh is a failure, not a check mark
    // before the first save Mesh shows the default sizes the solve will use, not "Not set up"
    D('mesh', fresh && !noGeo && s.mesh?.size_mm > 0 ? `Mesh · default ${s.mesh.size_mm} mm` : 'Mesh', 'mesh', (s.mesh?.local || []).map((l, i) => N(`mesh/local/${i}`, 'Face Sizing', 'mesh')),
      ctx.solve?.state === 'running' ? { state: runPhase(ctx.solve), msg: { queued: 'Queued: the mesh is built when this run starts', starting: 'Starting: the mesh is built when the engine answers' }[runPhase(ctx.solve)] || 'Building: this run is meshing the part' }   // never "Not built yet" while it is being built
      : ctx.meshRun?.state === 'failed' ? { state: 'error', msg: `Mesh build failed${userWhy(ctx.meshRun.msg) ? `: ${userWhy(ctx.meshRun.msg)}` : ''}` }
      : ctx.solve?.state === 'failed' && nodeLimit(ctx.solve) ? { state: 'error', msg: nodeLimit(ctx.solve).why }   // a size choice, not a mesher fault
      : ctx.solve?.state === 'failed' && /\[mesh\]/.test(ctx.solve.msg || '') ? { state: 'error', msg: 'The mesher failed.' }
        : fresh && !noGeo && !st.mesh && s.mesh?.size_mm > 0 ? { state: 'preset', msg: STATE_TEXT.defaultMesh(s.mesh.size_mm) }
        // no mesh exists until a solve builds one: Not built, never Complete (UX-134)
        : !noGeo && !meshBuilt && !fresh ? { state: 'notbuilt', msg: 'Not built yet: Build mesh (Mesh ribbon or Details) meshes the part and draws the mesh in the 3D view, with no solve' }
        // the saved mesh size changed after the last build: the mesh is out of date (UX-154, UX-155)
        : meshStale ? { state: 'stale', msg: 'Stale: the mesh settings changed since the last mesh. Build mesh or solve to rebuild it.' } : G_), // no geometry yet: nothing to mesh, so Mesh carries Geometry's not-ready mark, never a check
    analysis], noGeo && !st.model ? { state: 'nogeo' } : {})];
  // Model is the parent of Geometry, Materials, Connections, Mesh and the analysis: it never reads "Not set up" while every child reads Complete
  // (the setup-wide status the server returns can lag a few seconds behind the model build)
  if (tree[0]?.id === 'model' && tree[0].state === 'empty' && !noGeo) {
    const geo = (tree[0].children || []).find((c) => c.id === 'geometry');
    if (geo?.state === 'ok') tree[0].state = 'ok';   // the model is what Geometry is: built and Complete
  }
  // a node-limit refusal is not a failed solve: Solution and Solution Information read "Run refused", and the setup stays valid
  // (only the mesh size was over the limit, which Mesh marks), so its inputs are not marked rejected
  const refused = sol === 'failed' && !!nodeLimit(ctx.solve);
  if (refused) { sols[0].state = 'refused'; if (!kept) solution.state = 'refused'; }
  // the last solve refused this setup (exit 5): what it holds is not a valid setup, so no input reads Complete (Solution keeps its own failed marks)
  if (ctx.solve?.rejected && sol === 'failed' && !refused) markRejected(tree);
  // a finished part (signed off, or results with no setup file saved beside them) has no input left "to do"
  if (!noGeo && (ctx.signedOff || (ctx.results && ctx.savedSetup === null && !ctx.dirty))) clearTodo(tree);
  return tree;
}

function clearTodo(nodes) {
  for (const n of nodes) {
    if (n.id === 'solution') continue;
    if (n.state === 'warn') n.state = 'ok';   // the note (msg) stays readable in Details
    clearTodo(n.children || []);
  }
}

// a node that reads Complete (ok or preset) under a refused setup becomes an error; Solution and its results are left as they are
function markRejected(nodes) {
  for (const n of nodes) {
    if (n.id === 'solution') continue;
    if (n.children) markRejected(n.children);
    if (n.state === 'ok' || n.state === 'preset') { n.state = 'error'; n.msg = 'The last solve rejected this setup (exit 5). Fix it, then solve again.'; }
  }
}

// ---------- edits ----------
function setPath(o, path, v) {
  const k = path.split('.');
  let c = o;
  for (const q of k.slice(0, -1)) { if (!isObj(c[q])) c[q] = {}; c = c[q]; }
  if (v === undefined) delete c[k.at(-1)]; else c[k.at(-1)] = v;
}
const PFX = { material: 'material.', mesh: 'mesh.', criteria: 'criteria.', fatigue: 'fatigue.', convergence: 'convergence.' };

function setVector(it, vecKey, key, v) {
  const cur = it[vecKey] || [0, 0, 0], m = mag(cur);
  if (key === 'magnitude') {
    const d = m ? cur.map((x) => x / m) : DIRS['-Z'];
    it[vecKey] = d.map((x) => x * Math.abs(v) || 0);
  } else if (key === 'direction' && DIRS[v]) it[vecKey] = DIRS[v].map((x) => x * m || 0);
}

function setItem(s, id, it, key, v) {
  if (key === 'scope') key = 'region';
  if (key === 'vector') it[vk(it)] = v;
  else if (key === 'magnitude' || key === 'direction') setVector(it, vk(it), key, v);
  else if (key === 'defineBy') { if (v === 'vector') it.defineBy = 'vector'; else delete it.defineBy; }
  else if (key === 'behavior') it.type = v === 'rigid' ? 'force' : 'distributed';
  else if (key === 'rpm') { it.rpm = v; delete it.omega_rad_s; }
  else if (key === 'dofs') it.dofs = [...new Set(v)].sort((a, b) => a - b);
  else if (key === 'name' && !v) delete it.name;
  else setPath(it, key, v);
}

export function setProp(setup, id0, key, value, bbox) {
  const id = canonMat(id0), s = clone(setup), p = id.split('/');
  const full = key.includes('.') ? key : (PFX[id] || '') + key;
  if (id === 'material' && key === 'preset') {
    const pick = presets().find((x) => x.key === value);
    if (pick) {
      const next = { ...s.material, ...presetMat(pick) };
      if (!Number.isFinite(pick.z_strength_MPa)) delete next.z_strength_MPa;   // a metal after a printed material drops its layer strength
      s.material = next;
    }
    return s;
  }
  if (id === 'settings' && /^loadcase\.\d+$/.test(key)) return setProp(s, `step/${key.split('.')[1]}`, 'name', value, bbox);   // a load case is a load step: the step rename applies
  if (id === 'analysis' && key === 'analysis') {
    s.analysis = value;
    if (value === 'modal') s.modes ??= 6;
    if (value === 'buckle') s.buckle ??= 1;
    return s;
  }
  if (PFX[id] || id === 'analysis') {
    if (/(^|\.)(exclude|probes|steps)$/.test(full)) value = toList(value);
    // a convergence probe typed as its label ("Verdict stress") saves as its engine id (vm_max); an id typed as-is stays
    if (full === 'convergence.probes') value = value.map((x) => (x in (s.probes || {}) ? x : Object.keys(s.probes || {}).find((n) => probeLabel(n, s.probes[n], s) === x) ?? x));
    setPath(s, full, value);
    return s;
  }
  const it = getItem(s, id);
  if (!it) return s;
  if (p[0] === 'ns') {
    const n = p.slice(1).join('/');
    if (key === 'name') {
      if (!value || value === n || value in s.regions) return s;
      s.regions = renameKey(s.regions, n, value);
      mapRefs(s, (x) => (x === n ? value : x));
    } else if (key === 'faces') s.regions[n] = Array.isArray(value) ? { faces: value } : value;
    else if (key === 'kind') {
      if (nsKind(it) !== value) { s.regions[n] = value === 'faces' ? { faces: [] } : { [value]: NS_KINDS[value](bbox) }; if (isObj(it) && it.body) s.regions[n].body = it.body; }
    } else if (key === 'body') { if (isObj(it)) { if (value) it.body = value; else delete it.body; } }
    else if (key.startsWith('g.')) setGeom(it, key.slice(2), value, bbox);
    else if (key === 'json') { try { const j = JSON.parse(value); if (isObj(j) || typeof j === 'string') s.regions[n] = j; } catch { /* keep old */ } }
    return s;
  }
  if (p[0] === 'probe') {
    const n = p.slice(1).join('/');
    if (key === 'name') {
      if (!value || value === n || value in s.probes) return s;
      s.probes = renameKey(s.probes, n, value);
      if (s.convergence?.probes) s.convergence.probes = s.convergence.probes.map((x) => (x === n ? value : x));
      if (s.criteria?.stress_probe === n) s.criteria.stress_probe = value;
      for (const c of s.checks || []) if (c.probe === n) c.probe = value;
    } else if (key === 'field') {
      const keep = it.step ? { step: it.step } : {};
      if (value !== 'F' && value !== 'BF' && it.region !== undefined) keep.region = it.region; // an unscoped probe (region null) stays unscoped; a new field keeps the probe's scope (it reset to ALL, silently averaging the whole part)
      s.probes[n] = v2probe(value, keep);
    } else if (key === 'step' && !value) delete it.step;
    else setPath(it, key, value);
    return s;
  }
  if (p[0] === 'step' && p.length === 2) {
    if (key === 'name') {
      const old = it.name;
      if (!value || (s.steps || []).some((x) => x.name === value)) return s;
      it.name = value;
      for (const pr of Object.values(s.probes || {})) if (pr.step === old) pr.step = value;
      if (s.fatigue?.steps) s.fatigue.steps = s.fatigue.steps.map((x) => (x === old ? value : x));
    }
    return s;
  }
  if (p[0] === 'geometry' && key === 'name') {
    if (!value || (s.mating_parts || []).some((m) => m.name === value)) return s;
    for (const r of Object.values(s.regions || {})) if (isObj(r) && r.body === it.name) r.body = value;
  }
  if (p[0] === 'conn' && key === 'name' && (s.connections || []).some((c, i) => c.name === value && i !== Number(p[1]))) return s;
  if (p[0] === 'conn' && key === 'stiffness' && value === undefined) value = null;
  setItem(s, id, it, key, value);
  return s;
}
const v2probe = (field, keep) => (field === 'F' || field === 'BF' ? { field, mode: 1, ...keep }
  : { region: 'ALL', field, comp: field === 'U' ? 'umag' : 'mises', reduce: 'max', ...keep });

// id a node gets after setProp(id, key, value) renames it
export function renamedId(id, key, value) {
  if (key !== 'name' || !value) return id;
  const p = id.split('/');
  return p[0] === 'ns' || p[0] === 'probe' ? `${p[0]}/${value}` : id;
}

// the New part form folds its load rows into brief.load_cases as "50 N along -Z; …" (older briefs add " at tip hole"): read them back as vectors in N
export function briefForces(text) {
  return [...String(text ?? '').matchAll(/(?:^|; )([\d.]+(?:e[+-]?\d+)?) (N|lbf) along ([+-])([XYZ])(?= at |;|$)/g)].map(([, f, u, sign, axis]) => {
    const v = [0, 0, 0];
    v['XYZ'.indexOf(axis)] = (sign === '-' ? -1 : 1) * Number((f * (u === 'lbf' ? 4.448222 : 1)).toPrecision(6));
    return v;
  });
}

export function insert(setup, kind, opts = {}) {
  const s = clone(setup);
  let faces = opts.faces || [];
  s.mesh ??= {}; s.bcs ??= []; s.regions ??= {};
  const reg = () => (faces.length ? { faces: [...faces] } : null);
  // the nth force added starts from the nth load typed in the brief; with none left it starts at 0 and the Load is zero warning asks for a value,
  // never a made-up 100 N the user did not enter
  const force = () => {
    const used = [...(s.loads || []), ...(s.steps || []).flatMap((st) => st.loads || [])].filter((l) => (l.vector || l.force)?.some((c) => +c)).length;
    return briefForces(opts.loadCases)[used] ?? [0, 0, 0];
  };
  // a new support is saved with its name (Fixed Support, then Fixed Support 1 ...), so its reaction in the results carries it
  const bc = (x) => { const used = s.bcs.map((b) => b.name).filter(Boolean); s.bcs.push({ name: used.includes(LABEL[kind]) ? uniq(LABEL[kind], used) : LABEL[kind], region: reg(), ...x }); return { setup: s, nodeId: `bc/${s.bcs.length - 1}` }; };
  const load = (x) => {
    if (s.steps) {
      const m = /^step\/(\d+)/.exec(opts.nodeId || '');
      // the selected item's load case, else the load case the user last selected in the tree (UX-967), else the last one
      const j = m && s.steps[m[1]] ? Number(m[1]) : s.steps[opts.step] ? Number(opts.step) : s.steps.length - 1;
      const ls = (s.steps[j].loads ??= []);
      // the empty row a new step starts with is filled by the first load added to it
      if (ls.length === 1 && !ls[0].region) ls[0] = x; else ls.push(x);
      return { setup: s, nodeId: `step/${j}/load/${ls.length - 1}` };
    }
    (s.loads ??= []).push(x);
    return { setup: s, nodeId: `load/${s.loads.length - 1}` };
  };
  const conn = (type, x) => {
    const c = (s.connections ??= []);
    c.push({ name: uniq(LABEL[type], c.map((y) => y.name)), type, ...x });
    return { setup: s, nodeId: `conn/${c.length - 1}` };
  };
  // a second Fixed Support on faces that are already fixed adds nothing: pick the existing one instead
  if (kind === 'fixed' && faces.length) {
    const i = s.bcs.findIndex((b) => !b.suppressed && bcKind(b) === 'fixed' && faces.every((f) => (isObj(b.region) ? b.region.faces || [] : typeof b.region === 'string' ? s.regions[b.region]?.faces || [] : []).includes(f)));
    if (i >= 0) return { setup: s, nodeId: `bc/${i}`, existing: true };
  }
  // a load on faces a Fixed Support holds does nothing: the face still picked from adding that support is not carried into a new load
  if (['force', 'pressure', 'bearing', 'remote_force', 'moment'].includes(kind) && faces.length) {
    const held = new Set(s.bcs.filter((b) => !b.suppressed && bcKind(b) === 'fixed').flatMap((b) => (isObj(b.region) ? b.region.faces || [] : typeof b.region === 'string' ? s.regions[b.region]?.faces || [] : [])));
    if (faces.every((f) => held.has(f))) faces = [];
  }
  switch (kind) {
    case 'fixed': return bc({ dofs: [1, 2, 3] });
    case 'displacement': return bc({ dofs: [3] });
    case 'cylindrical': return bc({ dofs: [1], cyl: { axis: 'z', center: [0, 0, 0] } });
    case 'remote_disp': return bc({ dofs: [1, 2, 3, 4, 5, 6], coupling: 'distributing', at: [0, 0, 0] });
    case 'force': {
      // a force still waiting for faces (from the brief) takes the picked ones instead of a second force being added
      const i = (s.loads || []).findIndex((l) => l.type === 'distributed' && !l.region);
      if (i < 0) return load({ type: 'distributed', region: reg(), vector: force() });
      s.loads[i].region = reg();
      return { setup: s, nodeId: `load/${i}` };
    }
    case 'pressure': return load({ type: 'pressure', region: reg(), p_MPa: 1 });
    case 'bearing': return load({ type: 'bearing', region: reg(), force: force() });
    case 'remote_force': return load({ type: 'remote', region: reg(), force: force(), moment: [0, 0, 0], at: [0, 0, 0], coupling: 'distributing' });
    case 'moment': return load({ type: 'remote', region: reg(), force: [0, 0, 0], moment: [0, 0, 1000], at: [0, 0, 0], coupling: 'distributing' });
    case 'rotational': return load({ type: 'centrifugal', rpm: 1000, axis: [0, 0, 1], center: [0, 0, 0] });
    case 'bonded': return conn('bonded', { a: reg(), b: null, tol_mm: 0.05 });
    case 'contact': return conn('contact', { a: reg(), b: null, friction: 0.2, stiffness: null });
    case 'bolt': return conn('bolt', { head: reg(), thread: null, d_mm: 8, preload_N: boltPreloadFor('M8'), E_MPa: 200000 });
    case 'pin': return conn('pin', { a: reg(), b: null, dofs: [1, 2, 3], k_N_per_mm: null });
    case 'face_sizing': {
      (s.mesh.local ??= []).push({ faces: [...faces], size_mm: sig2((s.mesh.size_mm || 5) / 3) });
      return { setup: s, nodeId: `mesh/local/${s.mesh.local.length - 1}` };
    }
    case 'mating_part': {
      const mp = (s.mating_parts ??= []), m = s.material || {};
      // opts.mating: the STEP name the console uploaded for this part (inputs/<name>.step); none: the placeholder row
      const stem = opts.mating || '';
      const taken = mp.map((x) => x.name);
      mp.push({ name: stem && !taken.includes(stem) ? stem : uniq(stem || 'Mating Part', taken), step: stem ? `inputs/${stem}.step` : 'inputs/mating.step', material: { name: m.name, E_MPa: m.E_MPa, nu: m.nu, density_t_mm3: m.density_t_mm3 } });
      return { setup: s, nodeId: `geometry/mp/${mp.length - 1}` };
    }
    case 'named_selection': {
      let n = Object.keys(s.regions).length + 1;
      while (`NS_${n}` in s.regions) n++;
      s.regions[`NS_${n}`] = { faces: [...faces] };
      return { setup: s, nodeId: `ns/NS_${n}` };
    }
    case 'probe': {
      const an = s.analysis || 'static';
      // the next free number from 1, and a static probe scoped to the picked faces (none picked: the Scope asks for them),
      // never a copy of the Verdict stress probe over the whole part
      let n = 1; s.probes ??= {};
      while (`probe_${n}` in s.probes) n++;
      s.probes[`probe_${n}`] = v2probe(an === 'static' ? 'S' : an === 'modal' ? 'F' : 'BF', an === 'static' ? { region: reg() } : {});
      return { setup: s, nodeId: `probe/probe_${n}` };
    }
    case 'step': {
      // the first Add load case wraps the loads already there into Load case 1 (they are not new); with no load there is nothing to wrap, so one click adds one case
      if (!s.steps && (s.loads || []).length) {
        s.steps = [{ name: 'Load case 1', loads: s.loads }]; delete s.loads;
      } else if (!s.steps) { s.steps = []; delete s.loads; }
      // a new load case starts empty: the user adds its load (nothing is pre-filled)
      s.steps.push({ name: uniq('Load case', s.steps.map((x) => x.name)), loads: [] });
      return { setup: s, nodeId: `step/${s.steps.length - 1}` };
    }
    default: return { setup: s, nodeId: opts.nodeId };
  }
}

export function remove(setup, id) {
  const s = clone(setup), p = id.split('/');
  if (p[0] === 'ns') {
    const n = p.slice(1).join('/');
    delete s.regions[n];
    let used = false;
    mapRefs(s, (x) => { if (x === n) used = true; return x; });
    return used ? { error: `Named Selection "${n}" is still used by another item` } : { setup: s };
  }
  if (p[0] === 'probe') {
    const n = p.slice(1).join('/');
    delete s.probes[n];
    if (s.convergence?.probes) s.convergence.probes = s.convergence.probes.filter((x) => x !== n);
    if (s.criteria?.stress_probe === n) delete s.criteria.stress_probe;
    if (s.checks) s.checks = s.checks.filter((c) => c.probe !== n);
    return { setup: s };
  }
  if (id === 'criteria' || id === 'fatigue' || id === 'convergence') { delete s[id]; return { setup: s }; }
  const sl = slot(s, id);
  if (!sl) return { error: 'This item cannot be deleted' };
  const [arr, i] = sl, gone = arr[i];
  arr.splice(i, 1);
  if (p[0] === 'conn' && (gone.type === 'bolt' || gone.type === 'pin')) { // a fastener's own regions go with it (unless another item still uses one)
    for (const n of [gone.head, gone.thread, gone.a, gone.b]) {
      if (typeof n !== 'string' || !s.regions?.[n]) continue;
      let used = false;
      mapRefs(s, (x) => { if (x === n) used = true; return x; });
      if (!used) delete s.regions[n];
    }
  }
  if (p[0] === 'step' && p.length === 2) {
    for (const pr of Object.values(s.probes || {})) if (pr.step === gone.name) delete pr.step;
    if (s.fatigue?.steps) s.fatigue.steps = s.fatigue.steps.filter((x) => x !== gone.name);
    if (!s.steps.length) { delete s.steps; s.loads = []; }
  }
  return { setup: s };
}

// bring back a criteria / fatigue / convergence definition that was removed
export function addDef(setup, id) {
  const s = clone(setup);
  if (id === 'criteria') s.criteria = { stress_probe: Object.keys(s.probes || {})[0] ?? '', sf_required: 1.5 };
  else if (id === 'fatigue') s.fatigue = {};
  else if (id === 'convergence') s.convergence = { probes: [], tol_pct: 5 };
  else return { setup: s };
  return { setup: s, nodeId: id };
}

export function duplicate(setup, id) {
  const s = clone(setup), p = id.split('/');
  if (p[0] === 'ns' || p[0] === 'probe') {
    const bag = p[0] === 'ns' ? s.regions : s.probes, n = p.slice(1).join('/');
    let k = `${n}_copy`; while (k in bag) k += '_copy';
    bag[k] = clone(bag[n]);
    return { setup: s, nodeId: `${p[0]}/${k}` };
  }
  const sl = slot(s, id);
  if (!sl) return { setup: s, nodeId: id };
  const [arr, i] = sl, c = clone(arr[i]);
  if (p[0] === 'conn') c.name = uniq(LABEL[c.type] ?? 'Connection', arr.map((x) => x.name));
  else if (p[0] === 'step' && p.length === 2) c.name = uniq('Load case', arr.map((x) => x.name));
  else if (c.name) c.name += ' copy';
  arr.splice(i + 1, 0, c);
  p[p.length - 1] = String(i + 1);
  if (p[0] === 'step' && p.length === 2) p[1] = String(i + 1);
  return { setup: s, nodeId: p.join('/') };
}

// radius of the least-squares circle (Kasa fit) through a face's vertices projected on the plane (u, w) normal to its axis; null when degenerate
export function circleFitR(fids, tris, verts, fid, u, w) {
  const seen = new Set(), P = [];
  for (let t = 0; t < fids.length; t++) {
    if (fids[t] !== fid) continue;
    for (let k = 0; k < 3; k++) {
      const vi = tris[t * 3 + k]; if (seen.has(vi)) continue; seen.add(vi);
      const x = verts[vi * 3], y = verts[vi * 3 + 1], z = verts[vi * 3 + 2];
      P.push([x * u[0] + y * u[1] + z * u[2], x * w[0] + y * w[1] + z * w[2]]);
    }
  }
  if (P.length < 3) return null;
  const m = P.reduce((a, p) => [a[0] + p[0] / P.length, a[1] + p[1] / P.length], [0, 0]);   // centred, for conditioning
  let Sxx = 0, Sxy = 0, Syy = 0, Sx = 0, Sy = 0, Bx = 0, By = 0, B = 0;
  for (const [x0, y0] of P) { const x = x0 - m[0], y = y0 - m[1], q = x * x + y * y; Sxx += x * x; Sxy += x * y; Syy += y * y; Sx += x; Sy += y; Bx += q * x; By += q * y; B += q; }
  // x^2 + y^2 + D x + E y + F = 0 in least squares: [Sxx Sxy Sx; Sxy Syy Sy; Sx Sy n] [D E F] = -[Bx By B]
  const A = [[Sxx, Sxy, Sx, -Bx], [Sxy, Syy, Sy, -By], [Sx, Sy, P.length, -B]];
  for (let i = 0; i < 3; i++) {
    let p = i; for (let r = i + 1; r < 3; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let r = 0; r < 3; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let c = i; c < 4; c++) A[r][c] -= f * A[i][c]; }
  }
  const [D, E, F] = [0, 1, 2].map((i) => A[i][3] / A[i][i]), r2 = (D * D + E * E) / 4 - F;
  return r2 > 0 && Number.isFinite(r2) ? Math.sqrt(r2) : null;
}

// Fasteners from a clicked hole. Sizes are ISO coarse; As is the tensile stress area (mm^2).
export const BOLT_SIZES = [[3, 5.03], [4, 8.78], [5, 14.2], [6, 20.1], [8, 36.6], [10, 58], [12, 84.3], [16, 157], [20, 245], [24, 353], [30, 561], [36, 817]];
// the size a hole takes: the largest M size whose nominal diameter fits in the hole (8.4 -> M8, 9 -> M8); null when none fits
export function boltSizeFor(dMm) {
  const hit = BOLT_SIZES.filter(([m]) => m <= dMm + 1e-9);
  return hit.length ? `M${hit[hit.length - 1][0]}` : null;
}
// default preload: 75 % of a 600 MPa proof load (class 8.8), rounded to 100 N (M8 -> 16500 N)
export function boltPreloadFor(size) {
  const row = BOLT_SIZES.find(([m]) => `M${m}` === size);
  return row ? Math.round((0.75 * 600 * row[1]) / 100) * 100 : null;
}
// preload from a tightening torque with nut factor K (0.2 for dry steel): F = T / (K d)
export const boltPreloadFromTorque = (torqueNm, dMm, K = 0.2) => Math.round((torqueNm * 1000) / (K * dMm) / 100) * 100;
// one outer face: a plane at `at` on `axis`, inside a cylinder of `radius` about the hole axis, on `body` (omitted for PART)
export function seatRegion(axis, at, center, radius, body) {
  const r = { and: [{ plane: { axis, at } }, { cylinder: { center, axis, radius, inside: true } }] };
  if (body && body !== 'PART') r.body = body;
  return r;
}
// Hole from a clicked cylindrical face (mesh face id fid). Returns { ok, axis, center, d_mm, grip_mm, size, ends: [{ at, body }, { at, body }] }
// where ends are the outer flats at the high and low end of the hole, found across every body on that axis (ends[0] = high side).
// Coordinates are the undeformed mesh; bodies come from data.tri_body (-1 or missing = PART) and data.bodies.
export function holeFromMesh(data, fid) {
  const cyl = [];
  for (let t = 0; t < data.triangles.length / 3; t++) if (data.face_ids[t] === fid) cyl.push(t);
  if (!cyl.length) return { ok: false, error: 'No face picked: click the round wall of a hole.' };
  return holeFromTris(data, cyl);
}
// Hole from a clicked triangle on a mating body (mating faces have no face id): the curved triangles joined to it
// by shared corners, on the same body, form the wall. Flat triangles (normal along an axis) are not walls.
export function holeFromTriangle(data, seed) {
  const { vertices: VX, triangles: TR, tri_body: TB = [] } = data;
  const nT = TR.length / 3;
  const P = (v) => [VX[v * 3], VX[v * 3 + 1], VX[v * 3 + 2]];
  const tri = (t) => [TR[t * 3], TR[t * 3 + 1], TR[t * 3 + 2]];
  const nrm = (t) => { const [a, b, c] = tri(t).map(P); const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(...n) || 1; return n.map((x) => x / l); };
  if (!(seed >= 0 && seed < nT)) return { ok: false, error: 'No face picked: click the round wall of a hole.' };
  const body = TB[seed];
  const byVert = new Map();
  // corners are joined by position, not index: a mesh can repeat a corner where two faces meet
  const key = (v) => P(v).map((x) => x.toFixed(4)).join(',');
  for (let t = 0; t < nT; t++) for (const v of tri(t)) { const k = key(v); if (!byVert.has(k)) byVert.set(k, []); byVert.get(k).push(t); }
  // Wall facets have normals square to the hole axis, and a facet facing along a coordinate axis still counts. So try each axis the
  // clicked facet is square to, grow over same-body facets square to it, and keep the largest set that is a full round wall.
  const ns = nrm(seed);
  let best = null, bestN = 0;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(ns[k]) > 0.2) continue;
    const seen = new Set([seed]), queue = [seed], cyl = [];
    while (queue.length) {
      const t = queue.pop(); cyl.push(t);
      for (const v of tri(t)) for (const u of byVert.get(key(v)) || []) if (!seen.has(u) && TB[u] === body && Math.abs(nrm(u)[k]) < 0.2) { seen.add(u); queue.push(u); }
    }
    const h = holeFromTris(data, cyl);
    if (h.ok && cyl.length > bestN) { best = h; bestN = cyl.length; }
  }
  return best || { ok: false, error: 'Not a hole: click the round wall of a hole, not a flat face.' };
}
function holeFromTris(data, cyl) {
  const { vertices: VX, triangles: TR, tri_body: TB = [], bodies = [] } = data;
  const nT = TR.length / 3;
  const P = (v) => [VX[v * 3], VX[v * 3 + 1], VX[v * 3 + 2]];
  const tri = (t) => [TR[t * 3], TR[t * 3 + 1], TR[t * 3 + 2]];
  const bodyName = (t) => (TB[t] >= 0 && bodies[TB[t]] ? bodies[TB[t]] : 'PART');
  const fail = (error) => ({ ok: false, error });
  // the wall normals have no part along the hole axis, so the axis is the coordinate with the smallest squared normal sum
  const nsq = [0, 0, 0];
  for (const t of cyl) {
    const [a, b, c] = tri(t).map(P);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) nsq[k] += (n[k] / l) ** 2;
  }
  const k = nsq.indexOf(Math.min(...nsq));
  const p = (k + 1) % 3, q = (k + 2) % 3;
  const cv = [...new Set(cyl.flatMap(tri))].map(P);
  const mid = (i) => { const xs = cv.map((v) => v[i]); return (Math.min(...xs) + Math.max(...xs)) / 2; };
  const cp = mid(p), cq = mid(q);
  const rad = (v) => Math.hypot(v[p] - cp, v[q] - cq);
  const rs = cv.map(rad), R = rs.reduce((s, x) => s + x, 0) / rs.length;
  const tol = 0.02 * R + 0.01;
  if (Math.max(...rs) - Math.min(...rs) > 2 * tol) return fail('Not a hole: the clicked face is not a full round wall. Click a hole wall.');
  const onRim = (v) => Math.abs(rad(v) - R) <= tol;
  // wall triangles: every corner on the rim circle, on any body, same axis and centre
  const walls = [];
  for (let t = 0; t < nT; t++) if (tri(t).every((v) => onRim(P(v)))) walls.push(t);
  const axial = (t) => tri(t).map((v) => P(v)[k]);
  const hi = Math.max(...walls.flatMap(axial)), lo = Math.min(...walls.flatMap(axial));
  if (!(hi - lo > 1e-3)) return fail('No coaxial hole found through the bodies on this axis.');
  // outer flat at a given axial level: a ring of triangles at one level, all corners outside the rim, touching it
  const flatAt = (E) => {
    for (let t = 0; t < nT; t++) {
      const vs = tri(t).map((v) => P(v));
      if (!vs.every((v) => Math.abs(v[k] - E) <= 1e-3)) continue;
      if (!vs.every((v) => rad(v) >= R - tol)) continue;
      if (vs.some(onRim)) return bodyName(t);
    }
    return null;
  };
  const bodyHi = flatAt(hi), bodyLo = flatAt(lo);
  if (bodyHi == null || bodyLo == null) return fail('No flat face at one end of this hole: the head or nut has nothing to sit on.');
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const center = [0, 0, 0];
  center[p] = r3(cp); center[q] = r3(cq); center[k] = r3(lo);
  const d = r3(2 * R), size = boltSizeFor(d);
  return { ok: true, axis: 'xyz'[k], center, d_mm: d, grip_mm: r3(hi - lo), size, ends: [{ at: r3(hi), body: bodyHi }, { at: r3(lo), body: bodyLo }] };
}

// Flips a bolt's head side: the head and thread seat names swap, so the same schema fields hold the other way round.
export function flipBoltHead(setup, id) {
  const s = clone(setup), it = getItem(s, id);
  if (!it || it.type !== 'bolt') return { setup: s };
  [it.head, it.thread] = [it.thread, it.head];
  return { setup: s };
}

// Adds a bolt or pin from a hole plan (derived from the clicked hole in part.js) to a setup.
// plan = { kind: 'bolt'|'pin', size, d_mm, axis: 'x'|'y'|'z', center: [x,y,z] on the hole axis,
//          ends: [{ at, body }, { at, body }] (outer faces, head side first), flip, preload_N }
// flip swaps the head side. Output uses only the existing schema: bolt {head, thread, d_mm, preload_N, E_MPa}, pin {a, b, dofs, k_N_per_mm}.
export function addFastener(setup, plan) {
  const s = clone(setup);
  s.regions ??= {}; s.connections ??= [];
  const ends = plan.flip ? [plan.ends[1], plan.ends[0]] : plan.ends;
  const base = plan.kind === 'bolt' ? plan.size : 'PIN';
  const ai = { x: 0, y: 1, z: 2 }[plan.axis];
  const names = [];
  const regName = (suffix) => { let k = 1, n = `${base}_${suffix}`; while (s.regions[n] || names.includes(n)) n = `${base}_${suffix} ${++k}`; names.push(n); return n; };
  const made = ends.map((e, i) => {
    const n = regName(plan.kind === 'bolt' ? (i === 0 ? 'HEAD' : 'NUT') : `END${i + 1}`);
    const center = plan.center.map((c, j) => (j === ai ? e.at : c));
    s.regions[n] = seatRegion(plan.axis, e.at, center, +(0.8 * plan.d_mm).toFixed(2), e.body);
    return n;
  });
  // a bolt is named for its size (M8) and a pin after the Pin label; a second one gets the numbered name
  // a name may not hold "/" (the server rejects it), so the pin is named "Pin" here, not its menu label
  const taken = s.connections.map((y) => y.name), want = plan.kind === 'bolt' ? plan.size : 'Pin';
  const name = taken.includes(want) ? uniq(want, taken) : want;
  s.connections.push(plan.kind === 'bolt'
    ? { name, type: 'bolt', head: made[0], thread: made[1], d_mm: plan.d_mm, preload_N: plan.preload_N ?? boltPreloadFor(plan.size), E_MPa: 200000 }
    : { name, type: 'pin', a: made[0], b: made[1], dofs: [1, 2, 3], k_N_per_mm: null });
  return { setup: s, nodeId: `conn/${s.connections.length - 1}` };
}

// A mating-part face has no CAD face id, so a click on one picks a patch: the triangles joined to the clicked one on the same body
// that lie in the same plane (flat) or on the same round wall (curved). The patch is written in the existing region schema, tagged
// with the body: a flat face is plane + box, a round wall is cylinder + box along its axis.
// Returns { ok, body, tris, region, label } or { ok: false, error }.
export function mateFaceOf(data, seed) {
  const { vertices: VX, triangles: TR, tri_body: TB = [], bodies = [] } = data;
  const nT = TR.length / 3;
  if (!(seed >= 0 && seed < nT) || !(TB[seed] >= 0)) return { ok: false, error: 'Not a mating part face.' };
  const body = TB[seed], name = bodies[body] ?? 'PART';
  const P = (v) => [VX[v * 3], VX[v * 3 + 1], VX[v * 3 + 2]];
  const tri = (t) => [TR[t * 3], TR[t * 3 + 1], TR[t * 3 + 2]];
  const nrm = (t) => {
    const [a, b, c] = tri(t).map(P), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n) || 1;
    return n.map((x) => x / l);
  };
  const key = (v) => P(v).map((x) => x.toFixed(4)).join(',');
  const byVert = new Map();
  for (let t = 0; t < nT; t++) if (TB[t] === body) for (const v of tri(t)) { const k = key(v); if (!byVert.has(k)) byVert.set(k, []); byVert.get(k).push(t); }
  const grow = (ok) => {
    const seen = new Set([seed]), queue = [seed], out = [];
    while (queue.length) { const t = queue.pop(); out.push(t); for (const v of tri(t)) for (const u of byVert.get(key(v)) || []) if (!seen.has(u) && ok(u)) { seen.add(u); queue.push(u); } }
    return out;
  };
  const r3 = (x) => Math.round(x * 1000) / 1000, AXN = 'xyz';
  const range = (tris, i) => { const xs = tris.flatMap((t) => tri(t).map((v) => P(v)[i])); return [r3(Math.min(...xs)), r3(Math.max(...xs))]; };
  const n0 = nrm(seed), ai = n0.findIndex((x) => Math.abs(x) > 0.95);
  if (ai >= 0) {
    const at = P(tri(seed)[0])[ai];
    const tris = grow((u) => Math.abs(nrm(u)[ai] * Math.sign(n0[ai]) - 1) < 0.02 && tri(u).every((v) => Math.abs(P(v)[ai] - at) <= 1e-3));
    const box = {}; [0, 1, 2].filter((i) => i !== ai).forEach((i) => { box[AXN[i]] = range(tris, i); });
    return { ok: true, body: name, tris, label: `${name}: flat face at ${AXN[ai]} = ${r3(at)}`, region: { and: [{ plane: { axis: AXN[ai], at: r3(at) } }, { box }], body: name } };
  }
  const curved = (t) => Math.max(...nrm(t).map(Math.abs)) < 0.95;
  if (!curved(seed)) return { ok: false, error: 'This face is slanted: it cannot be written as a plane. Use a box region instead.' };
  const tris = grow(curved);
  const nsq = [0, 0, 0]; for (const t of tris) nrm(t).forEach((x, i) => { nsq[i] += x * x; });
  const k = nsq.indexOf(Math.min(...nsq)), p = (k + 1) % 3, q = (k + 2) % 3;
  const cv = [...new Set(tris.flatMap(tri))].map(P), mid = (i) => { const xs = cv.map((v) => v[i]); return (Math.min(...xs) + Math.max(...xs)) / 2; };
  const cp = mid(p), cq = mid(q), rs = cv.map((v) => Math.hypot(v[p] - cp, v[q] - cq)), R = rs.reduce((s, x) => s + x, 0) / rs.length;
  if (Math.max(...rs) - Math.min(...rs) > 0.04 * R + 0.02) return { ok: false, error: 'This round face is not a plain cylinder wall: pick a flat face or a hole wall.' };
  const center = [0, 0, 0]; center[p] = r3(cp); center[q] = r3(cq); center[k] = r3(mid(k));
  return { ok: true, body: name, tris, label: `${name}: round wall r ${r3(R)}`, region: { and: [{ cylinder: { center, axis: AXN[k], radius: r3(R) } }, { box: { [AXN[k]]: range(tris, k) } }], body: name } };
}

// One scope value from the mating patches picked in the 3D view (all on one body): a single patch is its region, several are an "or" tagged with the body.
export function mateScope(patches) {
  const bodies = [...new Set(patches.map((x) => x.body))];
  if (!patches.length || bodies.length > 1) return null;
  if (patches.length === 1) return patches[0].region;
  return { or: patches.map((x) => { const { body, ...r } = x.region; return r; }), body: bodies[0] };
}

// ---------- picking faces in the 3D view (S4) ----------
// ONE name for a face, used by the pick list, the 3D status line, the Apply bar and the face summary:
// `Face 12 · Hole Ø 8 mm`. `hole` is the hole's size text (a round hole wall), `name` the plain description (faceName).
export function faceShort({ hole, name, end } = {}) {
  const what = hole ? `Hole Ø ${hole}` : name || 'Part';
  return `${what}${end && !String(what).includes(end) ? ` (${end})` : ''}`;
}
export const faceLabel = (f = {}) => `Face ${f.id} · ${faceShort(f)}`;
// faces of a region as the engine reads it (a named selection or an inline { faces })
const regFaces = (s, r) => ((typeof r === 'string' ? s?.regions?.[r]?.faces : isObj(r) ? r.faces : null) || []).map(Number);
const isLoadId = (id) => /^load\/|^step\/\d+\/load\//.test(id || '');
// The scope check run on EVERY pick (3D click, list tick, Apply). Returns a short message naming the conflict, or null.
// The same face on a support and a load, or on both sides of a bolt or pin, is refused. `key` is the Geometry row being edited.
// What each pick tool accepts, said once: a bolt goes through a hole, so a click for a bolt takes the round wall of a hole; its Head row,
// once the user works in that row, takes any face (the flat seat under the head, as the row's hint says); every other tool takes any face.
// `key` is the Geometry row the user chose (null or undefined: no row chosen yet, the click is the bolt's hole).
// `curved(f)` answers true (round), false (flat) or null (unknown: then the pick is not refused on its shape).
export const pickAccepts = (setup, nodeId, key) => (/^conn\//.test(nodeId || '') && getItem(setup, nodeId)?.type === 'bolt' && key !== 'head' ? { kind: 'hole', what: 'the round wall of a hole' } : { kind: 'face', what: 'any face' });
export function pickConflict(setup, nodeId, key, ids, name = (f) => `Face ${f}`, curved = () => null, chosen = key) {
  const s = setup; if (!s || !nodeId) return null;
  const it = getItem(s, nodeId); if (!it) return null;
  const want = (ids || []).map(Number).filter((f) => Number.isInteger(f) && f >= 0);
  if (!want.length) return null;
  const hit = (faces) => want.filter((f) => faces.includes(f));
  const nm = (fs) => fs.map(name).join(', ');
  const live = (x) => x && !x.suppressed;
  if (isLoadId(nodeId)) {
    const held = (s.bcs || []).filter((b) => live(b) && bcKind(b) === 'fixed').flatMap((b) => regFaces(s, b.region));
    const bad = hit(held);
    if (bad.length) return `${nm(bad)} ${bad.length > 1 ? 'are' : 'is'} already held by a Fixed Support. Pick another face for this load.`;
  } else if (nodeId.startsWith('bc/') && bcKind(it) === 'fixed') {
    const loaded = loadRefs(s).filter((r) => live(r.item)).flatMap((r) => regFaces(s, r.item.region));
    const bad = hit(loaded);
    if (bad.length) return `${nm(bad)} ${bad.length > 1 ? 'carry' : 'carries'} a load. Pick another face to hold.`;
  } else if (nodeId.startsWith('conn/')) {
    const flat = pickAccepts(s, nodeId, chosen).kind === 'hole' ? want.filter((f) => curved(f) === false) : [];
    if (flat.length) return `${nm(flat)} ${flat.length > 1 ? 'are' : 'is'} flat, not the round wall of a hole. Click the round wall of the hole the bolt goes through.`;
    const pair = { head: 'thread', thread: 'head', a: 'b', b: 'a' }[key];
    const cap = (k) => ({ head: 'Head', thread: 'Thread', a: 'Scope A', b: 'Scope B' })[k];
    const bad = pair ? hit(regFaces(s, it[pair])) : [];
    if (bad.length) return `${nm(bad)} ${bad.length > 1 ? 'are' : 'is'} already the ${cap(pair)} of ${it.name || (it.type === 'bolt' ? 'this bolt' : 'this connection')}. Pick a different face for the ${cap(key)}.`;
  }
  return null;
}
// the setup items that still need a face (support, load or bolt face), in tree order, from the same check Solve uses
export function needsFace(setup, ctx = {}) {
  const ids = [];
  for (const m of validate(setup, ctx)) if (m.incomplete && /^(bc|load|conn)\/|^step\/\d+\/load\//.test(m.nodeId) && !ids.includes(m.nodeId)) ids.push(m.nodeId);
  return ids;
}
// after a pick is applied: the item to arm next, only when exactly ONE other item still needs a face (else null)
export function nextFaceItem(setup, current, ctx = {}) {
  const left = needsFace(setup, ctx).filter((id) => id !== current);
  return left.length === 1 ? left[0] : null;
}
