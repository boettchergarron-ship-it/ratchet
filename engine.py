"""Deterministic engine: cad/part.py + setup.json -> CAD, mesh, two-level CalculiX static, probes, convergence, checks, SF, results.json, report.md.
Usage: python engine.py <part_dir> [faces|coarse|check]   Exit: 0 pass, 1 check/SF/convergence failed, 2 tool failure, 5 invalid setup.json or part.py missing."""
import sys, os, re, json, subprocess, datetime, time, math, traceback, hashlib, pickle, threading, tempfile, shutil, ast, queue as queue_mod
def _crash(et, ev, tb):  # an exception nobody caught (import time, main thread, worker thread) is a tool failure: exit 2 (a failure on our side), never Python's default 1 (= solved, a check failed)
    try: traceback.print_exception(et, ev, tb); sys.stdout.flush(); sys.stderr.flush()
    finally: os._exit(2)
if __name__ == "__main__":
    for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8", errors="replace")  # region, load and material names reach a redirected stdout: UTF-8 whatever the Windows code page (the console and job_status read it as UTF-8)
    sys.excepthook = _crash
    threading.excepthook = lambda a: None if a.exc_type is SystemExit else _crash(a.exc_type, a.exc_value, a.exc_traceback)
from concurrent.futures import ThreadPoolExecutor, as_completed
import oskit  # first: puts the environment's DLL folders on PATH, or numpy's BLAS/LAPACK dies (oskit.fix_dll_path)
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import connections, viz, oskit
import contract
from contract import QUEUE_WAIT_MSG, QUEUE_TURN_MSG, RUN_LIMIT_S, RunLimitHit, ccx_exe, splice_report

P = sys.argv[1].rstrip("/\\")
AX = {"x": 0, "y": 1, "z": 2}
FACES = ((0, 1, 2), (0, 3, 1), (1, 3, 2), (2, 3, 0))  # C3D10 face k = 1..4 by corner nodes; opposite corners 3, 2, 0, 1
OPP = (3, 2, 0, 1)
MID = {(0, 1): 4, (1, 2): 5, (0, 2): 6, (0, 3): 7, (2, 3): 8, (1, 3): 9}  # gmsh tet10 midside column per corner edge (before the C3D10 swap)

def _build_dn_flat():  # precomputed tet10 shape-function derivatives at all 15 Jacobian sample points: (10, 45)
    a, b = 0.5854101966, 0.1381966011  # the 4 integration points CalculiX uses for C3D10, plus corners, edge midpoints and centroid
    pts = [np.eye(4)[i] for i in range(4)] + [(np.eye(4)[i] + np.eye(4)[j]) / 2 for i, j in MID] + [np.full(4, .25)] + [np.roll([a, b, b, b], i) for i in range(4)]
    dL = np.array([[-1, -1, -1], [1, 0, 0], [0, 1, 0], [0, 0, 1]], float)  # dL_i / d(xi, eta, zeta)
    out = np.zeros((len(pts), 10, 3))
    for pi, L in enumerate(pts):
        for i in range(4): out[pi, i] = (4 * L[i] - 1) * dL[i]
        for (i, j), k in MID.items(): out[pi, k] = 4 * (L[j] * dL[i] + L[i] * dL[j])
    return out.transpose(1, 0, 2).reshape(10, -1).copy(), len(pts)

_DN_FLAT, _N_JPTS = _build_dn_flat()

def _det3(J):  # explicit 3x3 determinant (~5x faster than np.linalg.det)
    return (J[..., 0, 0] * (J[..., 1, 1] * J[..., 2, 2] - J[..., 1, 2] * J[..., 2, 1])
          - J[..., 0, 1] * (J[..., 1, 0] * J[..., 2, 2] - J[..., 1, 2] * J[..., 2, 0])
          + J[..., 0, 2] * (J[..., 1, 0] * J[..., 2, 1] - J[..., 1, 1] * J[..., 2, 0]))

def inverted(P):  # P: (elements, 10, 3) in gmsh tet10 order -> bool per element: nonpositive or degenerate Jacobian anywhere it is sampled (CalculiX C3D10 requires strictly positive det(J))
    vol6 = np.einsum("ij,ij->i", np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), P[:, 3] - P[:, 0])
    l2 = np.maximum.reduce([((P[:, j] - P[:, i]) ** 2).sum(1) for i in range(4) for j in range(i + 1, 4)])
    bad = vol6 <= 1e-6 * l2 * np.sqrt(l2)  # catches negative-volume, zero-volume, and coplanar sliver tets (%.9g rounding in .inp flips slivers nonpositive)
    # A straight-sided tet10 has constant Jacobian (= vol6) everywhere; only curved elements (midside off straight edge) can invert internally
    curved = np.zeros(len(P), bool)
    for (i, j), k in MID.items():
        diff = P[:, k] - 0.5 * (P[:, i] + P[:, j])
        curved |= (diff * diff).sum(1) > 1e-18 * ((P[:, j] - P[:, i]) ** 2).sum(1)
    ci = np.nonzero(curved & ~bad)[0]
    if len(ci):
        Pc = np.ascontiguousarray(P[ci].transpose(0, 2, 1))
        J = (Pc @ _DN_FLAT).reshape(len(ci), 3, _N_JPTS, 3).transpose(0, 2, 1, 3)
        bad[ci] = (_det3(J) <= 0).any(axis=1)
    return bad
KINDS = {"plane", "cylinder", "ellipse", "point", "box", "faces", "and", "or", "not"}
COMPS = {"U": ("ux", "uy", "uz", "umag"), "S": ("sxx", "syy", "szz", "sxy", "syz", "szx", "mises", "s1", "s3")}
REDUCE = ("mean", "max", "min", "maxabs", "value")
BS = 1e-3  # buckle step load scale: ccx 2.20 silently drops buckling factors below 1, so the step carries loads x BS and the factors are scaled back
def path(*a): return os.path.join(P, *a)
BAD_NAME = re.compile(r"[\x00-\x1f\x7f,/\\=]")  # what can inject: a control character (newline, CR, tab, NUL) adds deck lines, a comma splits a keyword line, = starts a parameter, / and \ leave a folder
def name_ok(n): return isinstance(n, str) and bool(n.strip()) and len(n) <= 80 and not BAD_NAME.search(n)  # spaces, parentheses and the like are fine: names go to the deck as written and CalculiX drops blanks and upper-cases them itself
def name_clash(S):  # CalculiX reads 'Fixed Support', 'FixedSupport' and 'fixed support' as one name: two names of one kind that are equal after removing blanks and upper-casing would merge their sets, materials or connections
    mps = [x.get("name") for x in S.get("mating_parts") or [] if isinstance(x, dict)]
    kinds = {"region": list(S.get("regions") or {}), "body": ["PART"] + mps, "connection": [x.get("name") for x in S.get("connections") or [] if isinstance(x, dict)], "bc": [x.get("name") for x in S.get("bcs") or [] if isinstance(x, dict)],
             "load": [x.get("name") for x in S.get("loads") or [] if isinstance(x, dict)] + [l.get("name") for s_ in S.get("steps") or [] if isinstance(s_, dict) for l in s_.get("loads") or [] if isinstance(l, dict)]}
    out = []
    for k, ns in kinds.items():
        seen = {}
        for n in dict.fromkeys(n for n in ns if isinstance(n, str) and n.strip()): seen.setdefault("".join(n.split()).upper(), []).append(n)
        out += [f"{k} names {' and '.join(map(repr, g))} are the same name to CalculiX (blanks and case are ignored): rename one" for g in seen.values() if len(g) > 1]
    return out
def safe_rel(p):  # a setup file path (mating part step) that stays inside the part folder, symlinks included
    if not isinstance(p, str) or not p or "\x00" in p or "\n" in p or os.path.isabs(p) or re.match(r"[A-Za-z]:|[\\/]", p): return False
    root = os.path.realpath(P); return os.path.commonpath([root, os.path.realpath(os.path.join(root, p))]) == root and os.path.realpath(os.path.join(root, p)) != root
def rlabel(r):  # a region for people: its name, or a short text for an inline region ("Face 6", "Faces 2, 3"), never a dict in a sentence
    if isinstance(r, str): return r
    if isinstance(r, dict):
        b = f" of {r['body']}" if r.get("body") and r["body"] != "PART" else ""
        if isinstance(r.get("faces"), list): return ("Face " if len(r["faces"]) == 1 else "Faces ") + ", ".join(str(f) for f in r["faces"]) + b
        k = next((k for k in r if k != "body"), None)
        return f"inline {k} region{b}" if k else "an inline region"
    return str(r)
GLOCK, MEM = threading.Lock(), threading.Condition()  # gmsh is not thread-safe; MEM guards the RAM budget for concurrent ccx runs
CPU = os.cpu_count() or 1; THREADS = CPU
def _cores():  # physical cores: ccx gains nothing from hyper-threads (contact deck on 8 cores / 16 threads: 163 s with 8 threads, 213 s with 16; two runs at once: 236 s with 4 each, 252 s with 8 each), and every assembly thread holds its own copy of the matrix
    try:
        import psutil; return max(1, min(CPU, int(psutil.cpu_count(logical=False) or CPU)))
    except Exception: return CPU
CORES = _cores()
def _cgroup_mem():  # (limit, used) from Linux cgroup v2 or v1 when container memory is capped, else (None, None)
    for lim_p, cur_p in (("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory.current"),
                         ("/sys/fs/cgroup/memory/memory.limit_in_bytes", "/sys/fs/cgroup/memory/memory.usage_in_bytes")):
        try:
            raw = open(lim_p, encoding="utf-8").read().strip()
            if raw.isdigit():
                lim = int(raw)
                if 0 < lim < (1 << 60):
                    cur = int(open(cur_p, encoding="utf-8").read().strip())
                    return lim, cur
        except (OSError, ValueError): pass
    return None, None
def _vm(field):  # this computer's RAM from psutil (Windows, macOS, Linux): "available" or "total" bytes, None when psutil cannot say
    try:
        import psutil; return int(getattr(psutil.virtual_memory(), field))
    except Exception: return None
def mem_free():  # bytes still free for ccx: the OS figure (a Linux cgroup cap lowers it), None when unknown
    host = _vm("available")
    lim, cur = _cgroup_mem()
    cg = max(lim - cur, 0) if lim is not None else None
    return min(v for v in (host, cg) if v is not None) if (host is not None or cg is not None) else None
def mem_total():
    host = _vm("total")
    lim, _ = _cgroup_mem()
    return min(v for v in (host, lim) if v is not None) if (host is not None or lim is not None) else None
ABORT, PROCS = threading.Event(), set()  # a level that fails sets ABORT; the other level stops at its next mesh/solve and its running ccx is killed
def abort():
    ABORT.set()
    with MEM: MEM.notify_all()  # wake a level waiting for RAM so it sees ABORT
    for p_ in list(PROCS): p_.kill()
GMSH_PROCS = []  # gmsh worker processes (mesh_workers): killed by stop_now, so a stopped run leaves no mesher behind
def stop_now(ex):  # a level failed (node cap, OOM, ccx error, bad setup): end the whole run at once. The other level may be deep in a gmsh mesh that its thread would hold the exit for, so its ccx and gmsh workers are killed and the process exits (the queue lock goes with it)
    abort()
    for p_ in GMSH_PROCS:
        try: oskit.kill_tree(p_.pid)
        except Exception: pass
    if isinstance(ex, SystemExit): code = ex.code if isinstance(ex.code, int) else 2  # die() already logged
    else: traceback.print_exception(type(ex), ex, ex.__traceback__); code = 2  # a crash is a tool failure (2), never 1 (solved, a check failed)
    sys.stdout.flush(); sys.stderr.flush(); os._exit(code)
def check_abort(tag):
    if ABORT.is_set(): die(2, "fea", f"[{tag}] stopped: the other mesh level failed")
SOLVED = {}  # per level, the node count its ccx already finished in this run (a buckle rescale solves it again: no second memory warning)
BUDGET, RUN, PEAK = [0.8 * (mem_free() or 0)], [0], [0]  # RAM left for ccx jobs, ccx jobs running, largest ccx resident size seen (bytes, for the next run's estimate)
NODES, MESHED = {}, {"coarse": threading.Event(), "fine": threading.Event()}  # node count of each level once meshed (with mating parts); MESHED[tag] is set when it is known
INV = {}  # {level: [curved tet10 inverted and straightened, tet10 elements]} of each level's meshing (plausibility mesh_inverted)
QUAL = {}  # {level: [per-tet10 shape quality arrays]} of each level's meshing (tet_quality; the level's mesh_quality)
def tet_quality(C):  # C (n, 4, 3): the corner nodes of n tet10 elements. 1 for a regular tet, 0 when flat, negative when inverted; 0 for a degenerate element
    Ed = C[:, :, None, :] - C[:, None, :, :]; sl6 = (Ed ** 2).sum(axis=(1, 2, 3)) / 2  # sum of the six squared edges (each pair counted twice in the full sum)
    vol = np.einsum("ij,ij->i", C[:, 1] - C[:, 0], np.cross(C[:, 2] - C[:, 0], C[:, 3] - C[:, 0])) / 6
    den = np.sqrt(sl6 / 6) ** 3
    return np.divide(6 * np.sqrt(2) * vol, den, out=np.zeros_like(vol), where=den > 0)
def dfm_thinnest():  # the thinnest wall the DFM check reports (its min_wall violation in dfm.json), or None. DFM lists only walls under its limit
    try: V = [v for v in (json.load(open(path("dfm.json"), encoding="utf-8")).get("violations") or []) if v.get("rule") == "min_wall" and isinstance(v.get("value"), (int, float))]
    except (OSError, ValueError, TypeError, AttributeError): V = []
    return min(V, key=lambda v: v["value"]) if V else None
def mesh_quality(tag, size):  # a level's mesh_quality output: tet10 shape quality (min and mean over its elements), and the thinnest DFM wall in element sizes (thin_wall under 3)
    q = np.concatenate(QUAL.get(tag) or [np.zeros(0)])
    d = {"elements": int(q.size), "quality_min": round(float(q.min()), 3) if q.size else None, "quality_mean": round(float(q.mean()), 3) if q.size else None}
    w = dfm_thinnest()
    if w is not None: d.update(wall_mm=w["value"], wall_elements=round(w["value"] / size, 2), thin_wall=w["value"] / size < 3)
    return d
FULL = [False]  # a two-level run: the coarse level waits for the fine node count before its ccx when the fine level may be over the node cap
# ponytail: one RAM estimate per job (40 kB/node, 45 with contact; two levels run in parallel only when both fit the budget, else they queue); splitting linear load steps into parallel jobs would help on machines with RAM to spare
def jwrite(p, d):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    json.dump(d, open(p, "w", encoding="utf-8"), indent=2)
CHECK = sys.argv[2:3] == ["check"]  # check mode: validate a setup from stdin, print only, write nothing
# P1 progress: jobs.py gives this run its share of the job's progress as RATCHET_PROGRESS_SPAN="<job part dir>|lo,hi,step,steps" (popped here, so the
# gmsh workers and ccx do not inherit it). Each level reports its own fraction; the run's pct is the mean over its levels, mapped into lo..hi.
_SPAN = os.environ.pop("RATCHET_PROGRESS_SPAN", None)
PROG = None if not _SPAN or CHECK else (_SPAN.rsplit("|", 1)[0], *(int(x) for x in _SPAN.rsplit("|", 1)[1].split(",")))
LEVEL_FRAC, PROG_LOCK = {}, threading.Lock()
MESH_FRAC = {1: 0.1, 2: 0.2, 3: 0.3}  # gmsh's 1D, 2D, 3D meshing; the solve takes 0.3 to 0.9, post-processing 0.95
CCX_PHASES = (("number of equations", 0.1), ("Decascading", 0.2), ("Determining the structure", 0.3), ("Factoring", 0.5), ("Calculating", 0.8), ("Job finished", 1.0))  # ccx's stdout lines, in the order it prints them
PASS = [1, 1, None]  # [this mesh pass, most passes the run may take, fine element size mm of this pass]: set by main(); the progress label names them once a run may take more than one pass
LEVEL_TEXT = {}  # tag: that level's latest words
def progress(tag, frac, label, phase):  # tag: the level (coarse, fine); frac: 0-1 of that level's work
    if PROG is None: return
    LEVEL_TEXT[tag] = label
    if tag == "coarse" and "fine" in LEVEL_FRAC: label = LEVEL_TEXT["fine"]  # both meshes solve at once: once the finer one reports, its words stay
    d, lo, hi, st, n = PROG
    if PASS[1] > 1 and PASS[2]: label += f" (pass {PASS[0]} of {PASS[1]}, element size {PASS[2]:.3g} mm; each pass re-meshes finer to check the result has settled)"  # e.g. "Solving the stresses at 46,142 mesh points (pass 2 of 3, element size 1.6 mm)"
    with PROG_LOCK:
        LEVEL_FRAC[tag] = max(LEVEL_FRAC.get(tag, 0.0), min(frac, 1.0))
        f = sum(LEVEL_FRAC.values()) / len(LEVEL_FRAC)
        if PASS[0] > 1: f = 0.9 + 0.09 * f  # a later pass is a surprise on top of a run that was nearly done: the percent (which never drops) creeps from 90 to 99 instead of restarting
        contract.write_progress(d, lo + (hi - lo) * f, label, phase, st, n)
def solve_progress(tag, out_f, nodes):  # reads ccx's phase lines from its stdout file (ccx buffers its output, so phases can show late)
    try: txt = open(out_f, encoding="utf-8", errors="replace").read()
    except OSError: return
    frac = max([f for s, f in CCX_PHASES if s in txt] or [0.0])
    progress(tag, 0.3 + 0.6 * frac, f"Solving the stresses at {nodes:,} mesh points", "solve")
def log(step, msg, **extra):  # extra: structured fields for the log.jsonl line (ev, note); the message and the printed line do not change
    if CHECK: print("ERROR: " + msg.removeprefix("invalid setup.json: "), flush=True); return
    os.makedirs(P, exist_ok=True)
    with open(path("log.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"t": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "step": step, "msg": msg, **extra}) + "\n")
    print(f"[{step}] {msg}", flush=True)
def die(code, step, msg): log(step, msg); sys.exit(code)
# RUN_LIMIT_S and the kill path are in contract.py (shared with topo.py)
T0 = [time.time()]  # when this run got the queue (queue() resets it)
def queue():  # one engine run at a time on the server, so two parts cannot both fill the RAM; held until the process exits
    # ponytail: one lock file (oskit.lock_path, topo.py takes the same one), per-RAM scheduling across parts if several parts run at once
    T0[0] = time.time()
    if os.environ.get("ENGINE_LOCK_HELD"): return None  # jobs.py, our parent, already holds the lock for this job (wait_turn)
    lk = oskit.lock_path(); f = oskit.open_lock(lk)
    if not oskit.try_lock(f): log("queue", QUEUE_WAIT_MSG, ev="queue-wait"); oskit.lock(f); log("queue", QUEUE_TURN_MSG, ev="queue-turn")
    T0[0] = time.time()
    try: open(lk + ".run", "w", encoding="utf-8").write(str(T0[0]))  # when the run holding the queue started (console.queue_info, the queued runs' estimate); no part or account in it
    except OSError: pass
    return f

DENS = {"6061": 2.70e-9, "6082": 2.70e-9, "7075": 2.81e-9, "2024": 2.78e-9, "5052": 2.68e-9, "ti-6al-4v": 4.43e-9, "ti6al4v": 4.43e-9, "304": 8.00e-9, "316": 8.00e-9, "4130": 7.85e-9, "4340": 7.85e-9, "1018": 7.87e-9, "1045": 7.85e-9, "a36": 7.85e-9, "steel": 7.85e-9, "aluminum": 2.70e-9, "aluminium": 2.70e-9}  # t/mm3, standard grades (ponytail: extend as briefs need)
def brief_rho(P):  # density of the brief's named standard material, else None
    try: m = str(json.load(open(os.path.join(P, "brief.json"), encoding="utf-8")).get("material", "")).lower()
    except (OSError, ValueError): return None
    return next((v for k, v in DENS.items() if k in m), None)

# --- CAD: run part.py in a subprocess, export STEP
CAD_CHILD = """import sys, runpy, json, types, os
sys.path.insert(0, sys.argv[4])
def real():  # build123d imports sklearn (1.1 s) for one rarely used mesh function: stand in for it until something asks for the real one
    for k in ('sklearn', 'sklearn.cluster'): sys.modules.pop(k, None)
    import sklearn.cluster; return sklearn.cluster
sk, skc = types.ModuleType('sklearn'), types.ModuleType('sklearn.cluster')
sk.__path__ = []; skc.DBSCAN = lambda *a, **k: real().DBSCAN(*a, **k); skc.__getattr__ = lambda n: getattr(real(), n)
sys.modules['sklearn'], sys.modules['sklearn.cluster'] = sk, skc
import export
from build123d import export_step
import time; t0 = time.time()
p = runpy.run_path(sys.argv[1])['part']
export_step(p, sys.argv[2])
from build123d import import_step
q = import_step(sys.argv[2])  # props come from the STEP just written (the file every export and the mass shown use), not from the in-memory part; read before @@STEP@@, when the parent renames the file away
print('@@STEP@@', flush=True)  # the engine can start meshing now; the props below finish while it does
b = q.bounding_box()
vq = export.volume_of(q)
with open(sys.argv[3], 'w') as f: json.dump({'solids': len(q.solids()), 'volume_mm3': vq, 'bbox': [[b.min.X, b.min.Y, b.min.Z], [b.max.X, b.max.Y, b.max.Z]]}, f)
# a recon part.py rewrites ../recon.json with its in-memory volume; this run's file takes the written STEP's volume (props.json), so one mass everywhere
rj = os.path.join(os.path.dirname(os.path.abspath(sys.argv[1])), '..', 'recon.json')
try:
    if os.path.getmtime(rj) >= t0 - 0.5:
        R = json.load(open(rj)); v0 = R.get('volume_mm3')
        if v0 and vq > 0:
            k = vq / v0; R.update(volume_mm3=vq, **{n: R[n] * k for n in ('volume_fraction', 'mass_kg') if isinstance(R.get(n), (int, float))}); json.dump(R, open(rj, 'w'), indent=1)
except (OSError, ValueError): pass
os._exit(0)  # no interpreter teardown
"""
def cad(rho=None):  # returns finish(): joins the child and writes props.json; cad/part.step is in place as soon as the child has exported it, so meshing overlaps the volume and bbox
    src, step, tmp_src_dir = path("cad", "part.py"), path("cad", "part.step"), None
    if not os.path.exists(src):
        if not os.path.exists(step): die(5, "cad", "cad/part.py missing")
        # a part saved with only its STEP file is analysed from that STEP (the stand-in script lives outside the part, so the part stays STEP-only)
        tmp_src_dir = tempfile.mkdtemp(prefix="ratchet-cad-")
        src = os.path.join(tmp_src_dir, "part.py")
        with open(src, "w", encoding="utf-8") as f: f.write(f"from build123d import import_step\npart = import_step({os.path.abspath(step)!r})\n")
    tmp, tmpj = path("cad", "part.new.step"), path("cad", "props.new.json")  # a failed part.py leaves the last good STEP and props in place
    for f_ in (tmp, tmpj):
        if os.path.exists(f_): os.remove(f_)
    err, to, out = tempfile.TemporaryFile("w+"), [], []
    pr = subprocess.Popen([sys.executable, "-c", CAD_CHILD, os.path.abspath(src), os.path.abspath(tmp), os.path.abspath(tmpj), os.path.dirname(os.path.abspath(__file__))], cwd=path("cad"), stdout=subprocess.PIPE, stderr=err, text=True, encoding="utf-8", errors="replace")
    CAD_LIMIT_S = float(os.environ.get("CAD_TIMEOUT_S") or 120)  # the CAD step's own limit (a test sets it short)
    tm = threading.Timer(CAD_LIMIT_S, lambda: (to.append(1), pr.kill())); tm.daemon = True; tm.start()
    def _clean_tmp():
        if tmp_src_dir: shutil.rmtree(tmp_src_dir, ignore_errors=True)
    def bad():
        tm.cancel(); pr.kill(); pr.wait(); _clean_tmp()
        for f_ in (tmp, tmpj):
            if os.path.exists(f_): os.remove(f_)
        if to: die(2, "cad", f"part.py timed out after {CAD_LIMIT_S:g} s")
        err.seek(0); die(2, "cad", "part.py failed" + (" (last good cad/part.step kept)" if os.path.exists(step) else "") + ": " + " | ".join((err.read() or "".join(out)).strip().splitlines()[-6:]))
    for ln in pr.stdout:
        if ln.strip() == "@@STEP@@": break
        out.append(ln)
    else: bad()
    if not os.path.exists(tmp): bad()
    os.replace(tmp, step)
    log("cad", "cad/part.step written; meshing starts while its volume is measured")  # the CAD line comes before the mesh lines that overlap the measurement
    def finish():
        pr.stdout.read(); pr.wait(); tm.cancel(); _clean_tmp()
        if pr.returncode or not os.path.exists(tmpj): bad()
        os.replace(tmpj, path("cad", "props.json"))
        pj = json.load(open(path("cad", "props.json"), encoding="utf-8")); pj["mass_kg"] = rho * pj["volume_mm3"] * 1000 if rho else None
        jwrite(path("cad", "props.json"), pj)
        log("cad", f"cad/part.step measured: {pj['solids']} solid(s), volume {pj['volume_mm3']:.6g} mm3, mass " + (f"{pj['mass_kg']:.4g} kg" if rho else "n/a"))
    return finish

def load(split, step=None):  # the one import+split used by both `faces` and the full run, so face ids match
    return viz.load_step(step or path("cad", "part.step"), split)

def surface_kind(g, t, pm):
    """'SurfaceOfExtrusion' when the face is straight along one fixed direction (zero minimum curvature, same direction at every sample), else 'Freeform'."""
    try:
        dirs = []
        for fu in (0.2, 0.5, 0.8):
            for fv in (0.2, 0.5, 0.8):
                k = g.model.getPrincipalCurvatures(t, [pm[0][0] + fu * (pm[1][0] - pm[0][0]), pm[0][1] + fv * (pm[1][1] - pm[0][1])])
                kmax, kmin = sorted((abs(k[0][0]), abs(k[1][0])), reverse=True)
                if kmin > 1e-6 * max(kmax, 1e-3): return "Freeform"
                d = list(k[3][:3]) if abs(k[1][0]) <= abs(k[0][0]) else list(k[2][:3]); n_ = math.hypot(*d)
                if n_ < 1e-12: return "Freeform"
                dirs.append([x / n_ for x in d])
        return "SurfaceOfExtrusion" if all(abs(sum(a * b for a, b in zip(dirs[0], d))) > 0.999 for d in dirs) else "Freeform"
    except Exception: return "Freeform"


def cyl_axis(g, t, pm, f):
    """A CAD cylinder's axis (a point on it nearest the face's area centroid, and its direction) and how much of the circle the face spans
    (sweep_deg: 180 = one half of a split hole), so no list passes the area centroid (off the axis by 2r/pi for a half) as the hole's centre."""
    r, mid = f["radius"], [(a + b) / 2 for a, b in zip(*pm)]
    k = g.model.getPrincipalCurvatures(t, mid)
    a = list(k[3][:3]) if abs(k[1][0]) <= abs(k[0][0]) else list(k[2][:3]); na = math.hypot(*a)
    if na < 1e-12: return {}
    a = [x / na for x in a]; P = list(g.model.getValue(2, t, mid)); n = list(g.model.getNormal(t, mid)); nn = math.hypot(*n); n = [x / nn for x in n]
    dot = lambda u, v: sum(x * y for x, y in zip(u, v))
    def off(C, Q):  # distance from Q to the line through C along a
        d = [q - c for q, c in zip(Q, C)]; t_ = dot(d, a); return math.dist(d, [t_ * x for x in a])
    qs = [list(g.model.getValue(2, t, [pm[0][0] + fu * (pm[1][0] - pm[0][0]), mid[1]])) for fu in (0.1, 0.9)]
    C = min(([p + s_ * r * m for p, m in zip(P, n)] for s_ in (1, -1)), key=lambda C_: sum(abs(off(C_, q) - r) for q in qs))
    if any(abs(off(C, q) - r) > 1e-3 * max(r, 1) for q in qs): return {}  # the samples do not sit on one circle: no axis to report
    c0 = f["centroid"]; t0 = dot([x - y for x, y in zip(c0, C)], a); ap = [C[i] + t0 * a[i] for i in range(3)]
    sw = None
    du, dv = pm[1][0] - pm[0][0], pm[1][1] - pm[0][1]  # an OCC cylinder: u is the angle, v the length along the axis
    if 0 < du <= 2 * math.pi + 1e-6 and dv > 0 and abs(r * du * abs(dv) - f["area_mm2"]) <= 0.02 * f["area_mm2"]: sw = math.degrees(du)
    rd = lambda v: [0.0 if abs(x) < 1e-9 else round(x, 6) for x in v]
    return {"axis_point": rd(ap), "axis_dir": rd(a), **({"sweep_deg": round(sw, 3)} if sw else {})}


def precise_faces(out, step):
    """gmsh's face area and centroid are OCC's default GProp integral, which drifts on planar faces bounded by splines (the two caps of
    one extruded profile came out 0.3 % apart). Re-measure each face with the adaptive integral (eps 1e-7), matched to the gmsh face by its
    default-integral area and centroid (the same numbers); an unmatched face keeps the gmsh values."""
    from build123d import import_step
    from OCP.GProp import GProp_GProps
    from OCP.BRepGProp import BRepGProp
    occ = []
    for f in import_step(step).faces():
        g0, g1 = GProp_GProps(), GProp_GProps(); BRepGProp.SurfaceProperties_s(f.wrapped, g0); BRepGProp.SurfaceProperties_s(f.wrapped, g1, 1e-7)
        c0, c1 = g0.CentreOfMass(), g1.CentreOfMass(); occ.append((g0.Mass(), (c0.X(), c0.Y(), c0.Z()), g1.Mass(), [c1.X(), c1.Y(), c1.Z()]))
    for f in out:
        hit = [o for o in occ if abs(o[0] - f["area_mm2"]) <= 1e-6 * max(f["area_mm2"], 1e-9) and math.dist(o[1], f["centroid"]) <= 1e-6 * max(1.0, max(map(abs, f["centroid"])))]
        if len(hit) == 1 and hit[0][2] > 0 and abs(hit[0][2] / f["area_mm2"] - 1) < 0.05:
            f["area_mm2"], f["centroid"] = hit[0][2], [0.0 if abs(c_) < 1e-9 else c_ for c_ in hit[0][3]]


def faces_json(split):
    g = load(split); out = []
    for _, t in g.model.getEntities(2):
        typ = g.model.getType(2, t); pm = g.model.getParametrizationBounds(2, t)
        n = [round(x, 6) for x in g.model.getNormal(t, [(a+b)/2 for a, b in zip(*pm)])] if typ == "Plane" else None  # not guaranteed outward
        bb = g.model.getBoundingBox(2, t)
        out.append({"id": t, "type": typ, "area_mm2": g.model.occ.getMass(2, t), "centroid": [0.0 if abs(c_) < 1e-9 else c_ for c_ in g.model.occ.getCenterOfMass(2, t)], "normal": n, "bbox": list(bb)})
        if typ == "Unknown":  # gmsh has no name for an extruded curve (a profile wall cut by a spline): name it from its curvature
            out[-1]["type"] = surface_kind(g, t, pm)
        if typ == "Cylinder":  # the CAD radius (1 / the larger principal curvature), so no view has to fit it from a mesh
            try:
                k = g.model.getPrincipalCurvatures(t, [(a+b)/2 for a, b in zip(*pm)]); kmax = max(abs(k[0][0]), abs(k[1][0]))
                if kmax > 1e-12: out[-1]["radius"] = round(1 / kmax, 6); out[-1].update(cyl_axis(g, t, pm, out[-1]))
            except Exception: pass
    try:  # geometry-only viz/cad.json (same format as viz/<tag>.json, fields {}) so the console can show the model before any FEA
        g.option.setNumber("General.NumThreads", THREADS); g.option.setNumber("Mesh.MaxNumThreads2D", THREADS)
        bb = g.model.getBoundingBox(-1, -1); g.option.setNumber("Mesh.MeshSizeMax", math.dist(bb[:3], bb[3:]) / 60); g.option.setNumber("Mesh.MeshSizeFromCurvature", 12); g.model.mesh.generate(2)
        P, tr, fd = viz.extract_surface(g); tr = viz.orient_surface(P, tr, fd); tri = tr.ravel().tolist()
        used = sorted(set(tri)); vm = {o: i for i, o in enumerate(used)}
        os.makedirs(path("viz"), exist_ok=True)
        json.dump({"tag": "cad", "units": "mm, MPa", "vertices": [round(float(x), 4) for x in P[used].ravel()], "triangles": [vm[i] for i in tri], "face_ids": fd.tolist(), "fields": {}, "ranges": {}, "excluded": []}, open(path("viz", "cad.json"), "w", encoding="utf-8"), separators=(",", ":"))
        log("faces", f"{len(fd)} triangles -> viz/cad.json")
    except Exception as ex_: log("faces", f"viz/cad.json failed: {ex_}")  # never fatal, like viz
    g.finalize()
    try: precise_faces(out, path("cad", "part.step"))
    except Exception as ex_: log("faces", f"precise face areas skipped: {ex_}")  # never fatal: the gmsh values stay
    jwrite(path("cad", "faces.json"), out)
    log("faces", f"{len(out)} faces -> cad/faces.json")

# --- setup validation (exit 5)
MESH_ONLY = [False]  # Build mesh (mode mesh): only what the mesh depends on is read and checked; loads, supports and connections are not needed to mesh

def validate(S):
    e, R = [], S.get("regions", {})
    try: FACES = json.load(open(path("cad", "faces.json"), encoding="utf-8")); FIDS = {f["id"] for f in FACES}  # known after inspect_part: unknown face ids and planes off the part are refused here, before a run is queued
    except (OSError, ValueError, TypeError, KeyError): FIDS = FACES = None
    try: BB = json.load(open(path("cad", "props.json"), encoding="utf-8"))["bbox"]
    except (OSError, ValueError, TypeError, KeyError): BB = None
    def rchk(spec, stack=(), body=None):
        nm = f"region {stack[-1]}" if stack else "a selected region"
        if spec is None: return e.append("no face selected yet; pick the face in the 3D view")
        if isinstance(spec, str):
            if spec == "ALL": return
            if spec not in R: return e.append(f"unknown region {spec!r} (defined regions: {', '.join(sorted(R)) or 'none'}, or ALL)")
            if spec in stack: return e.append(f"region cycle at {spec!r}")
            return rchk(R[spec], stack + (spec,), body)
        if not isinstance(spec, dict): return e.append(f"{nm}: must be a region name or an object such as {{\"plane\": {{\"axis\": \"x\", \"at\": 0}}}}, got {spec!r}")
        body = spec.get("body", body)
        ks = [k for k in spec if k not in ("tol", "body")]
        if len(ks) != 1 or ks[0] not in KINDS: return e.append(f"{nm}: unknown kind {', '.join(ks) or '(none)'}; use one of {', '.join(sorted(KINDS))}")
        k, v = ks[0], spec[ks[0]]
        part = body in (None, "PART")
        if k in ("and", "or", "not"):
            if not v: e.append(f"{nm}: empty {k} list")
            for s_ in v: rchk(s_, stack, body)
        elif k == "faces":
            if not v: e.append(f"{nm}: empty faces list")
            if part and FIDS and (bad := [i for i in v if i not in FIDS]): e.append(f"{nm}: unknown face id(s) {bad}; the part's face ids are {min(FIDS)}..{max(FIDS)} (inspect_part lists them)")
        elif k == "point":
            if len(v) != 3: e.append(f"{nm}: point needs [x, y, z]")
        elif k == "box":
            if not v or any(a not in AX for a in v): e.append(f"{nm}: box needs x/y/z ranges")
        else:
            need = {"plane": ("axis", "at"), "cylinder": ("center", "axis", "radius"), "ellipse": ("center", "axis", "a", "b")}[k]
            miss = [n for n in need if n not in v]
            if miss: e.append(f"{nm}: {k} missing {miss}")
            elif v["axis"] not in AX: e.append(f"{nm}: {k} axis must be x, y or z")
            elif k == "plane" and part and BB and isinstance(v["at"], (int, float)):
                i = AX[v["axis"]]; lo, hi = BB[0][i], BB[1][i]; tl = spec.get("tol") or 1e-6 * math.dist(BB[0], BB[1])
                if not lo - tl <= v["at"] <= hi + tl: e.append(f"{nm}: plane {v['axis']}={v['at']:g} is outside the part ({v['axis']} {round(lo, 6) + 0:g} to {round(hi, 6) + 0:g}), so it has no nodes")  # CAD round-off (-3.3e-15) reads as 0
    try:
        m, mh = S.get("material", {}), S.get("mesh", {})
        mat_ok = True  # an unknown material name is the one problem; its E/nu/density lines would only repeat it
        try:
            import materials
            if "material" in S:
                nm_ = m if isinstance(m, str) else m.get("name") if isinstance(m, dict) else None
                if (ech_ := materials.echo(nm_)) and not CHECK: log("setup", f"material {ech_}")  # the name the user gave and the library entry it became
                m = S["material"] = materials.fill(m)  # a name alone gets the library numbers; the user's numbers win
        except ValueError as x: e.append(str(x)); mat_ok = False
        AN = S.get("analysis", "static"); N_ = S.get({"modal": "modes", "buckle": "buckle"}.get(AN, ""), 0)
        if AN not in ("static", "modal", "buckle"): e.append("analysis must be static, modal or buckle")
        if AN != "static" and not (isinstance(N_, int) and N_ >= 1): e.append(f"{AN} needs {'modes' if AN == 'modal' else 'buckle'} >= 1 (integer)")
        if mat_ok and AN == "modal" and not m.get("density_t_mm3", 0) > 0: e.append("modal needs material.density_t_mm3 > 0")
        steps = S.get("steps"); sn = [s.get("name") for s in steps or []]
        if steps is not None and (AN != "static" or S.get("loads") or not steps or not all(sn) or len(set(sn)) != len(sn)): e.append("steps need static analysis, no top-level loads, and unique names")
        sh = S.get("shell")
        if sh is not None:  # ponytail: static shells only; every feature not verified on S6 is refused here
            fs_ = sh.get("faces") if isinstance(sh, dict) else None
            if not (fs_ == "all" or isinstance(fs_, list) and fs_ and all(isinstance(f, int) for f in fs_)) or not isinstance(sh.get("thickness_mm"), (int, float)) or not sh["thickness_mm"] > 0: e.append('shell needs faces: [ids] or "all", and thickness_mm > 0')
            for k_ in ("mating_parts", "connections", "fatigue", "topology", "steps", "optimize"):
                if S.get(k_): e.append(f"shell does not support {k_}")
            if AN != "static": e.append(f"shell does not support {AN} analysis")
            if mh.get("local"): e.append("shell does not support mesh.local")
            for l in S.get("loads", []):
                if l["type"] in ("bearing", "remote", "centrifugal"): e.append(f"shell does not support {l['type']} loads")
            for b in S.get("bcs", []):
                if b.get("coupling") or "cyl" in b: e.append("shell does not support bc coupling or cyl")
        isn = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)
        if mat_ok and not all(isn(m.get(k)) for k in ("E_MPa", "nu")): e.append("material needs numeric E_MPa and nu (e.g. steel E_MPa 200000, nu 0.3)")  # one line for a missing material, not its range lines too
        else:
            if mat_ok and not m["E_MPa"] > 0: e.append("material.E_MPa must be > 0")
            if mat_ok and not 0 <= m["nu"] < 0.5: e.append("material.nu must be in [0, 0.5)")
        if "size_mm" not in mh: e.append('mesh.size_mm is missing: add "mesh": {"size_mm": <element size in mm>} (the console\'s default is the bounding-box diagonal / 30)')
        elif not mh.get("size_mm", 0) > 0: e.append("mesh.size_mm must be > 0")
        if not mh.get("refine", 1.5) > 1: e.append("mesh.refine must be > 1")
        if "auto_passes" in mh and not (isinstance(mh["auto_passes"], int) and not isinstance(mh["auto_passes"], bool) and 0 <= mh["auto_passes"] <= 4): e.append("mesh.auto_passes must be a whole number from 0 to 4 (extra mesh passes the engine may add on its own when the result is not converged; default 2, 0 = never)")
        if mh.get("curvature_pts", 0) < 0: e.append("mesh.curvature_pts must be >= 0")
        for r in mh.get("local", []):
            fs, bx, sz = r.get("faces"), r.get("box"), r.get("size_mm"); num = lambda v: isinstance(v, (int, float))
            okf = isinstance(fs, list) and bool(fs) and all(isinstance(f, int) for f in fs)
            okb = isinstance(bx, dict) and bool(bx) and all(k in ("x", "y", "z") and isinstance(v, list) and len(v) == 2 and all(map(num, v)) and v[0] < v[1] for k, v in bx.items())
            if not (okf != okb and num(sz) and sz > 0): e.append(f"bad mesh.local entry {r} (need faces: [ids] or box: {{axis: [min, max]}}, and size_mm > 0)")
        for s in mh.get("split_planes", []):
            if s.get("axis") not in AX or "at" not in s: e.append(f"bad split plane {s}")
        mps, cn = S.get("mating_parts", []), S.get("connections", []); bn = {"PART", "*"} | {mp.get("name") for mp in mps}
        for n_ in list(R) + [x_.get("name") for x_ in (*mps, *cn, *S.get("bcs", []), *S.get("loads", []), *[l_ for s_ in S.get("steps") or [] if isinstance(s_, dict) for l_ in s_.get("loads", [])]) if isinstance(x_, dict) and x_.get("name") is not None]:  # these names are written into the CalculiX deck (NSET, ELSET, SURFACE, MATERIAL, TIE names) or a mesh path: a newline, comma, space or slash could add deck lines or leave the part folder
            if not name_ok(n_): e.append(f"name {n_!r} is not allowed: a name is 1 to 80 characters with no control character (newline, tab), comma, = , / or \\")
        e += name_clash(S)
        for mp in mps:
            mm = mp.get("material", {})
            if not mp.get("name") or mp["name"] in ("PART", "*", "EALL") or not mp.get("step"): e.append(f"mating part needs a unique name and a step file: {mp}")
            elif not safe_rel(mp["step"]): e.append(f"mating part {mp['name']}: step {mp['step']!r} must be a file inside the part folder (no absolute path, no ..)")
            elif not os.path.exists(path(mp["step"])): e.append(f"mating part {mp['name']}: {mp['step']} not found")
            if not mm.get("E_MPa", 0) > 0 or not 0 <= mm.get("nu", -1) < 0.5 or (AN == "modal" and not mm.get("density_t_mm3", 0) > 0): e.append(f"mating part {mp.get('name')}: material needs E_MPa > 0, nu in [0, 0.5)" + (", density_t_mm3 > 0 for modal" if AN == "modal" else ""))
            if not mp.get("mesh_scale", 1.0) > 0: e.append(f"mating part {mp.get('name')}: mesh_scale must be > 0")
        if len({mp.get("name") for mp in mps}) != len(mps): e.append("mating part names must be unique")
        def bchk(spec, where):  # body modifiers name a known body, at any depth; where names the region or connection that holds it
            if isinstance(spec, dict):
                if spec.get("body", "PART") not in bn: e.append(f"unknown body {spec['body']!r} in {where} (bodies: {', '.join(sorted(bn))})")
                for k_, v_ in spec.items():
                    if k_ in ("and", "or", "not"): [bchk(x, where) for x in v_]
        for n, spec in R.items(): bchk(spec, f"region {n}")
        for n, spec in R.items(): rchk(n)
        cnn = [c.get("name") for c in cn]
        if cn and (AN != "static" and any(c.get("type") != "bonded" for c in cn)): e.append("contact, bolt and pin connections need static analysis")
        if len(set(cnn)) != len(cnn) or not all(cnn): e.append("connections need unique names")
        for c in cn:
            ty = c.get("type"); rk = {"bonded": ("a", "b"), "contact": ("a", "b"), "bolt": ("head", "thread"), "pin": ("a", "b")}.get(ty)
            if not rk: e.append(f"connection {c.get('name')}: unknown type {ty!r}"); continue
            for k_ in rk:
                if k_ not in c: e.append(f"connection {c['name']}: missing {k_!r}")
                else:
                    n0_ = len(e); rchk(c[k_]); e[n0_:] = [f"connection {c['name']} {k_}: {x}" for x in e[n0_:]]  # name the connection side, not the raw region
                    bchk(c[k_], f"connection {c['name']} {k_}")
            if ty == "bolt":
                miss_ = [k_ for k_ in ("d_mm", "preload_N") if k_ not in c]
                if miss_: e.append(f"bolt {c['name']}: {' and '.join(miss_)} missing")
                elif not (c["d_mm"] > 0 and c["preload_N"] > 0 and c.get("E_MPa", 1) > 0): e.append(f"bolt {c['name']}: d_mm and preload_N must be > 0")
            if ty == "contact" and (not c.get("friction", 0) >= 0 or not (c.get("stiffness") is None or c["stiffness"] > 0)): e.append(f"contact {c['name']}: friction >= 0 and stiffness > 0")
            if ty == "pin" and (not c.get("dofs") or not set(c["dofs"]) <= {1, 2, 3} or not (c.get("k_N_per_mm") is None or c["k_N_per_mm"] > 0)): e.append(f"pin {c['name']}: dofs must be a subset of 1..3 and k_N_per_mm null or > 0")
            if ty == "bonded" and not c.get("tol_mm", 1) > 0: e.append(f"bonded {c['name']}: tol_mm must be > 0")
        if not S.get("bcs") and not MESH_ONLY[0]: e.append("no bcs (rigid body motion)")  # Build mesh meshes the part before any support or load exists
        def offface(spec, seen=()):  # a support region that is one plane lying on no CAD face cuts through the solid: it holds only the nodes that happen to sit on it (a line), a singular support
            if isinstance(spec, str) and spec in R and spec not in seen: return offface(R[spec], seen + (spec,))
            pl = spec.get("plane") if isinstance(spec, dict) and set(spec) <= {"plane", "tol", "body"} and spec.get("body") in (None, "PART") else None
            if not (isinstance(pl, dict) and pl.get("axis") in AX and isinstance(pl.get("at"), (int, float)) and FACES and BB): return None
            i = AX[pl["axis"]]; tl = max(spec.get("tol") or 0, 1e-3 * math.dist(BB[0], BB[1]))
            if not BB[0][i] - tl <= pl["at"] <= BB[1][i] + tl: return None  # a plane that misses the part has no nodes; the region check says so
            bbs =[f.get("bbox") for f in FACES if isinstance(f, dict) and isinstance(f.get("bbox"), list) and len(f["bbox"]) == 6]
            if len(bbs) < len(FACES) or any(abs(b_[i] - pl["at"]) <= tl and abs(b_[i + 3] - pl["at"]) <= tl for b_ in bbs): return None
            return f"plane {pl['axis']}={pl['at']:g}"
        for b in S.get("bcs", []):
            rchk(b["region"])
            if bad_b_ := [k for k in b if k not in BC_KEYS]: e.append(f"bc {b.get('name') or json.dumps(b['region'])}: unknown key {', '.join(map(json.dumps, bad_b_))}; a bc takes {', '.join(sorted(BC_KEYS))}")  # one key table (BC_KEYS), any other key is refused
            if (pw_ := offface(b["region"])): e.append(f"bc {b.get('name') or rlabel(b['region']) if not isinstance(b['region'], str) else b['region']}: {pw_} lies on no CAD face of the part (it cuts through the solid), so it holds only the mesh nodes that happen to sit on that plane, a line of nodes: a singular support whose stress grows without bound as the mesh refines. Hold a face instead (\"faces\": [ids] from inspect_part), or put the plane on a flat face")
            if b.get("coupling") not in (None, "distributing", "kinematic"): e.append(f"bc coupling must be distributing or kinematic, got {b['coupling']!r}")
            ok = {1, 2, 3, 4, 5, 6} if b.get("coupling") or sh else {1, 2, 3}
            if not b["dofs"] or not set(b["dofs"]) <= ok: e.append(f"bc dofs {b['dofs']} not in {'1..6' if b.get('coupling') else '1..3 (add a coupling for rotations)'}")
            if b.get("coupling") and ("cyl" in b or AN != "static"): e.append("coupling bcs cannot use cyl and need static analysis")
            if "cyl" in b and (b["cyl"].get("axis") not in AX or len(b["cyl"].get("center", [])) != 3): e.append(f"bc cyl needs axis x|y|z and a 3D center, got {b['cyl']}")
        loads = S.get("loads", []) + [l for s in steps or [] for l in s.get("loads", [])]
        if AN == "buckle" and not loads and not MESH_ONLY[0]: e.append("buckle needs loads")
        lab_ = [f"loads[{i}]" for i in range(len(S.get("loads", [])))] + [f"steps[{j}] loads[{i}]" for j, s in enumerate(steps or []) for i in range(len(s.get("loads", [])))]
        LKEYS = {"force": "vector", "distributed": "vector", "pressure": "p_MPa", "bearing": "force"}  # the one value key each load type needs (CONTRACT.md)
        for lb_, l in zip(lab_, loads):  # a missing key names the load and what it needs, not a raw KeyError
            wh_ = f"{lb_} ({l.get('type', '?')}{' on ' + json.dumps(l['region']) if 'region' in l else ''})" if isinstance(l, dict) else lb_
            if not isinstance(l, dict) or "type" not in l: e.append(f"{wh_}: needs \"type\" (force, pressure, distributed, remote, bearing or centrifugal)"); continue
            if l["type"] != "centrifugal" and "region" not in l: e.append(f"{wh_}: needs \"region\" (a region name or a region object)"); continue
            if l["type"] in LOAD_KEYS and (bad_l := [k for k in l if k not in LOAD_KEYS[l["type"]] | LOAD_COMMON]): e.append(f"{wh_}: unknown key {', '.join(map(json.dumps, bad_l))}; a {l['type']} load takes {', '.join(sorted(LOAD_KEYS[l['type']] | LOAD_COMMON))}")  # the one key table (LOAD_KEYS) names what each load type reads
            if (vk_ := LKEYS.get(l["type"])) and vk_ not in l:
                e.append(f"{wh_}: needs {json.dumps(vk_)}: " + ("a pressure in MPa (positive pushes into the surface)" if vk_ == "p_MPa" else "[Fx, Fy, Fz] in N")); continue
            if l["type"] != "centrifugal": rchk(l["region"])
            if l["type"] == "centrifugal":  # body load on every element (or one body): rotation about an axis, ccx *DLOAD CENTRIF
                ax_, ct_ = l.get("axis"), l.get("center", [0, 0, 0]); isn = lambda v, n: isinstance(v, list) and len(v) == n and all(isinstance(x, (int, float)) for x in v)
                if ("omega_rad_s" in l) == ("rpm" in l) or not isinstance(l.get("omega_rad_s", l.get("rpm")), (int, float)): e.append("centrifugal load needs exactly one of omega_rad_s or rpm (a number)")
                if not isn(ax_, 3) or not any(ax_) or not isn(ct_, 3): e.append("centrifugal load needs axis of 3 numbers (not all 0) and center of 3 numbers")
                if l.get("body", "PART") not in bn - {"*"}: e.append(f"centrifugal body {l['body']!r} is not PART or a mating part")
                if AN != "static": e.append("centrifugal loads need static analysis")
                mt = {"PART": m, **{mp.get("name"): mp.get("material", {}) for mp in mps}}  # no "body" = every body
                if not all(mt[b].get("density_t_mm3", 0) > 0 for b in ([l["body"]] if "body" in l else mt) if b in mt): e.append("centrifugal needs density_t_mm3 > 0 on the material of every loaded body")
            elif l["type"] == "remote":
                if len(l.get("force", [0, 0, 0])) != 3 or len(l.get("moment", [0, 0, 0])) != 3 or len(l.get("at", [0, 0, 0])) != 3 or l.get("coupling", "distributing") not in ("distributing", "kinematic"): e.append("remote load needs force/moment/at of 3 numbers and coupling distributing or kinematic")
                if AN != "static": e.append("remote loads need static analysis")
            elif l["type"] == "bearing" and len(l.get("force", [])) != 3: e.append("bearing load needs force of 3 numbers")
            elif l["type"] in ("force", "distributed") and not (isinstance(l["vector"], list) and len(l["vector"]) == 3 and all(isinstance(x, (int, float)) for x in l["vector"])): e.append(f"{wh_}: vector needs 3 numbers [Fx, Fy, Fz] in N")
            elif l["type"] == "pressure" and "p_MPa" not in l: e.append("pressure needs p_MPa")
            elif l["type"] not in ("force", "pressure", "distributed", "remote", "bearing", "centrifugal"): e.append(f"unknown load type {l['type']!r}; use one of force, pressure, distributed, remote, bearing, centrifugal")  # the valid types, as the unknown-region-kind message lists its kinds
        def zero_(l):  # a load whose every value is 0 (force [0, 0, 0], p_MPa 0, rpm 0 ...)
            vs = {"force": [l.get("vector")], "distributed": [l.get("vector")], "pressure": [[l.get("p_MPa")]], "bearing": [l.get("force")], "remote": [l.get("force", [0, 0, 0]), l.get("moment", [0, 0, 0])], "centrifugal": [[l.get("omega_rad_s", l.get("rpm"))]]}.get(l.get("type"))
            return vs is not None and all(isinstance(v, list) and v and all(isinstance(x, (int, float)) and x == 0 for x in v) for v in vs)
        if AN in ("static", "buckle") and loads and all(isinstance(l, dict) and zero_(l) for l in loads) and not any(isinstance(c, dict) and c.get("type") == "bolt" for c in cn):
            zl_ = ", ".join(f"{lb_} {l.get('type')}" for lb_, l in zip(lab_, loads))
            e.append(f"every load is zero ({zl_}): the run would solve an unloaded part and judge nothing; enter each load's value (vector in N, p_MPa in MPa)")  # the console's 'Load is zero' check, for every caller (MCP and console)
        pr = S.get("probes", {}); pn = set(pr) | {f"{'f' if AN == 'modal' else 'bf'}{k}" for k in range(1, (N_ if AN != "static" else 0) + 1)}
        for n, p in pr.items():
            if p.get("field") in ("F", "BF"):
                if {"F": "modal", "BF": "buckle"}[p["field"]] != AN or not 1 <= p.get("mode", 0) <= N_: e.append(f"probe {n}: bad F/BF field or mode for {AN}")
                continue
            if AN != "static": e.append(f"probe {n}: only F/BF probes in {AN}"); continue
            rchk(p["region"])
            if p["field"] not in COMPS or p["comp"] not in COMPS[p["field"]]: e.append(f"probe {n}: bad field/comp")
            if p["reduce"] not in REDUCE: e.append(f"probe {n}: bad reduce")
            if "step" in p and p["step"] not in sn + ([connections.PRE] if any(c.get("type") == "bolt" for c in cn) else []): e.append(f"probe {n}: unknown step {p['step']!r}")
        cv, cr = S.get("convergence", {}), S.get("criteria")
        e += [f"convergence probe {n!r} not in probes" for n in cv.get("probes", []) if n not in pn]
        for c in S.get("checks", []):
            if c["probe"] not in pn: e.append(f"check probe {c['probe']!r} not in probes")
            if not c.get("target") or not c.get("tol_pct", 0) > 0: e.append(f"check {c['probe']}: needs nonzero target and tol_pct > 0")
        # a buckle run takes criteria.buckle_required (the lowest positive buckling factor must reach it), as a frame does
        if cr and AN == "buckle":
            if set(cr) - {"buckle_required"}: e.append(f"criteria for a buckle analysis take only buckle_required (got {', '.join(sorted(set(cr) - {'buckle_required'}))})")
            if not (isinstance(cr.get("buckle_required"), (int, float)) and not isinstance(cr.get("buckle_required"), bool) and cr["buckle_required"] > 0): e.append("criteria.buckle_required must be a number > 0")
        elif cr and AN != "static": e.append("criteria only apply to static and buckle analyses (buckle: criteria.buckle_required)")
        elif cr:
            if cr["stress_probe"] not in pr: e.append(f"criteria stress_probe {cr['stress_probe']!r} not in probes")
            if not m.get("yield_MPa", 0) > 0: e.append("criteria needs material.yield_MPa > 0")
            if not cr.get("sf_required", 0) > 0: e.append("criteria.sf_required must be > 0")
            for r in cr.get("exclude", []):
                rchk(r)
                # the verdict stress covers the Part only (every Mating Part node is left out already), so a mating-part region here changes nothing
                r_, seen_ = r, set()
                while isinstance(r_, str) and r_ in R and r_ not in seen_: seen_.add(r_); r_ = R[r_]
                if isinstance(r_, dict) and r_.get("body") not in (None, "PART", "*"):
                    e.append(f"criteria.exclude {rlabel(r)}: it is on mating part {r_['body']}, but criteria cover the Part only (mating parts are never in the safety factor), so excluding it changes nothing; remove it from criteria.exclude")
        fa = S.get("fatigue")
        if fa and AN != "static": e.append("fatigue only applies to static analysis")
        elif fa:
            fs = fa.get("steps") or sn
            if len(sn) < 2 or len(fs) < 2 or not set(fs) <= set(sn): e.append(f"fatigue needs >= 2 of the setup steps {sn}, got {fs}")
            if not fa.get("Sf_MPa", 0) > 0 or not fa.get("Sut_MPa", 0) > 0: e.append("fatigue needs Sf_MPa > 0 and Sut_MPa > 0")
            if not fa.get("sf_required", 1) > 0: e.append("fatigue.sf_required must be > 0")
        fd = S.get("fdm")
        if fd and AN != "static": e.append("fdm only applies to static analysis")
        elif fd:
            import fdm
            try: fdm.params(S)
            except ValueError as x: e.append(str(x))
        for r in (S.get("topology") or {}).get("keep", []): rchk(r)
    except KeyError as ex: e.append(f"malformed setup: a required key {ex} is missing (see the setup reference in get_workflow)")
    except (TypeError, AttributeError) as ex: e.append(f"malformed setup: {type(ex).__name__} {ex}")
    for x in dict.fromkeys(e): log("setup", f"invalid setup.json: {x}")  # a load listed in several steps reports once
    if e: sys.exit(5)

def eq_comp_pct(Ma, dM, scale=0.0):  # per-component moment residual in % of that applied component (None where the applied component is under 5% of |Ma|, or |Ma| is numerical noise under 1e-4 of scale = max(|Ma|, |Fa| * model diagonal)): the norm metric hides a residual in one weak component
    n = np.linalg.norm(Ma)
    return [float(100 * abs(d) / abs(m)) if n > 1e-4 * scale and n > 0 and abs(m) >= 0.05 * n else None for m, d in zip(Ma, dM)]


def curv_pts(cp, rf=1.0):  # Gmsh MeshSizeFromCurvature is an integer (elements per 2*pi); scale fine by rf and bump by at least +1 so floats like 1*1.3 never truncate back to coarse
    if not cp: return 0
    base = max(int(round(cp)), 1)
    return base if rf == 1.0 or base < 16 else max(int(round(base * rf)), base + 1)  # Gmsh floors 1..16 at 16 per circle and 2 meshed coarser than 1 (loop-04): below 16 keep the value, size_mm refines


def peak_rss(pid):  # samples a running ccx's memory (peak working set on Windows, resident size elsewhere) into PEAK, which prev_peak() hands to the next run's estimate
    try:
        import psutil; p = psutil.Process(pid)
        while p.is_running() and p.status() != psutil.STATUS_ZOMBIE:
            mi = p.memory_info(); PEAK[0] = max(PEAK[0], getattr(mi, "peak_wset", 0), mi.rss); time.sleep(0.25)
    except Exception: pass
def ccx_progress(sta):  # the newest row of CalculiX's job.sta ("STEP INC ATT ITRS TOT TIME STEP TIME INC TIME") in words, or ''
    try: rows = [r.split() for r in open(sta, errors="replace", encoding="utf-8").read().splitlines() if re.match(r"\s*\d+\s+\d+\s+\d+", r)]
    except OSError: return ""
    if not rows or len(rows[-1]) < 6: return ""
    st, inc, stt = rows[-1][0], rows[-1][1], rows[-1][5]
    try: f_ = float(stt)
    except ValueError: return f"step {st}, increment {inc}"
    return f"step {st}, increment {inc}" + (f", {100 * f_:.0f}% of the step" if 0 <= f_ <= 1 else f", step time {f_:g}")
def ccx_errors(txt, limit=600):  # extract CalculiX *ERROR multi-line blocks and convergence failure lines from ccx output
    out, cur, ind = [], [], None
    for l in txt.splitlines():
        s = l.strip(); sp = len(l) - len(l.lstrip())
        if cur and s and sp >= ind and not s.startswith("*") and not re.match(r"(STEP|Job|Using|increment|iteration)\b|.*(no convergence|diverge|too many)", s): cur.append(s); continue  # CalculiX C errors indent continuations like the *ERROR line, Fortran ones deeper
        if cur: out.append(" ".join(cur)); cur, ind = [], None
        if s.startswith("*ERROR"): cur, ind = [s], sp
        elif any(w in l for w in ("ERROR", "no convergence", "diverge", "too many")): out.append(s)
    if cur: out.append(" ".join(cur))
    return " | ".join(dict.fromkeys(out))[:limit]


def ccx_untied(txt):  # unique slave node ids from CalculiX '*WARNING in gentiedmpc: no tied MPC' blocks; "DOF n of node N is not active" (that dof is held by an SPC, the node is still tied in the others) is not an untied node
    txt = re.sub(r"DOF\s+\d+\s+of node\s+\d+\s+is not active", "", txt)
    return sorted({int(m) for m in re.findall(r"\*WARNING in gentiedmpc:[^\n]*?(?:\n[^\n*]*)?\bnode\s+(\d+)", txt)})


def lowest_buckle(bfs):  # the one answer to "which buckling factor governs": {"mode": k, "factor": b} for the lowest factor >= 0.01 (bf1 = index 0), None when no positive factor. A negative factor is the buckling mode of the REVERSED load and a factor near zero a rigid-body mode, so neither governs
    pos = [(k + 1, b) for k, b in enumerate(bfs or []) if b is not None and b >= 0.01]
    if not pos: return None
    k, b = min(pos, key=lambda x: x[1]); return {"mode": k, "factor": b}

WARN_ONLY = ("mode_local", "free_body", "contact_open", "buckle_reversed", "mesh_inverted")  # plausibility codes that only name a risk: every other flag on the fine level fails the overall result (the report heading names them)

def mode_spread(blocks):  # for each mode shape block (rows [node, ux, uy, uz]): (nodes moving over 10% of the mode's peak, all nodes, peak node). A mode that only a handful of nodes carry is local: usually a mesh artefact (an inverted or sliver element on a thin wall), not the part's mode
    out = []
    for b in blocks:
        u = np.linalg.norm(np.asarray(b, float)[:, 1:4], axis=1)
        out.append((int((u > 0.1 * u.max()).sum()) if u.size and u.max() > 0 else 0, int(u.size), int(b[int(np.argmax(u)), 0]) if u.size else None))
    return out

def mode_where(b, X, used, fn, size, local=None):  # where a local mode sits, in terms the user can act on: the peak node's xyz, the CAD faces (inspect_part ids) its moving nodes lie on, and a ready mesh.local entry (a box around the moving nodes, and the faces form)
    b = np.asarray(b, float)
    u = np.linalg.norm(b[:, 1:4], axis=1) if b.size else np.zeros(0)
    if not u.size or u.max() <= 0: return ""
    mv = b[u > 0.1 * u.max(), 0].astype(np.int64); pk = int(b[int(np.argmax(u)), 0])
    r_ = np.clip(np.searchsorted(used, mv), 0, len(used) - 1); r_ = r_[used[r_] == mv]
    if not len(r_): return ""
    P = X[r_]; pr = min(int(np.searchsorted(used, pk)), len(used) - 1); c = X[pr] if used[pr] == pk else P.mean(0)
    ms = {int(x) for x in mv}
    fc = sorted(((len(ms & set(ns)), t) for t, ns in (fn or {}).items() if isinstance(t, (int, np.integer))), reverse=True)
    fc = sorted(int(t) for n, t in fc[:4] if n)
    # a user mesh.local already covering the spot (its box holds the peak, or its faces are the mode's) sets the size there, so the
    # advice refines from it, and says the mode stayed after that refinement (likely a CAD sliver or thin wall, not a mesh-size matter)
    def covers(l):
        bx = l.get("box") if isinstance(l, dict) else None
        if isinstance(bx, dict) and all(isinstance(bx.get(a), (list, tuple)) and len(bx[a]) == 2 for a in "xyz"):
            return all(min(bx[a]) - 1e-6 <= c[i] <= max(bx[a]) + 1e-6 for i, a in enumerate("xyz"))
        return isinstance(l, dict) and isinstance(l.get("faces"), list) and bool(set(fc) & {f_ for f_ in l["faces"] if isinstance(f_, int)})
    have = [float(l["size_mm"]) for l in local or [] if isinstance(l, dict) and not l.get("auto") and isinstance(l.get("size_mm"), (int, float)) and l["size_mm"] > 0 and covers(l)]
    h0 = min([size] + have)
    s = max(round(h0 / 3, 2), 0.05); pad = max(h0, 1e-3)
    sp_ = viz.clusters(P, int(np.argmin(np.linalg.norm(P - c, axis=1))), 2 * size)  # one small box per spot the mode moves, not one box over all of them
    box = [{a: [round(float(P[ix, i].min() - pad), 2), round(float(P[ix, i].max() + pad), 2)] for i, a in enumerate("xyz")} for ix in sp_]
    loc = json.dumps([{"box": bx, "size_mm": s} for bx in box]) + (f" or [{{\"faces\": {fc}, \"size_mm\": {s}}}]" if fc else "")
    at_ = f"at ({c[0]:.4g}, {c[1]:.4g}, {c[2]:.4g}) mm" + (f" on CAD face{'s' if len(fc) > 1 else ''} {', '.join(map(str, fc))}" if fc else "")
    if h0 < size - 1e-9:
        return at_ + f"; a mesh.local of {h0:g} mm is already there and the mode stayed, so it is most likely a CAD sliver or thin wall, not a mesh size matter: fix it in CAD, or to check, add mesh.local {loc} (a third of that size); a factor that keeps falling as the mesh refines there is the artefact, not the part"
    return at_ + f"; add mesh.local {loc} there, or fix a sliver or thin wall in CAD"

def mode_wheres(mb, spr, X, used, fn, SU):  # mode_where for each local mode (blocks with 0 < nodes <= the local limit), "" for the rest
    return [mode_where(b_, X, used, fn, SU["mesh"]["size_mm"], (SU.get("mesh") or {}).get("local")) if 0 < n_ <= max(50, 0.001 * t_) else "" for b_, (n_, t_, _) in zip(mb, spr)]


def plausibility(diag, umax=None, bf1=None, free=(), contacts=None, load=0.0, stress=None, yld=None, bfs=None, inv=None, an="static", spread=None, where=None, peaks=None, near=None, freqs=None):  # freqs = modal frequencies f1..fN in Hz; where: per mode, mode_where text that locates a local mode # end-of-level sanity of a result (pure function of numbers): [{code, msg}] for each way a finished run can be nonsense; contacts = {name: [normal force per step]}, load = largest applied force (or moment / diag); bfs = buckling factors bf1..bfN (bf1 alone also works)
    f = []
    if free: f += [{"code": "free_body", "msg": f"body {n_} has no support, bonded tie or bolt to a held body; it is held only by contact pairs or pins, so it can drift or spin until contact closes and ccx may stop with no convergence (add a support, a zero-gap fit or a weak spring)"} for n_ in free]
    if umax is not None and umax > diag: f.append({"code": "displacement", "msg": f"largest displacement {umax:.4g} mm exceeds the model size {diag:.4g} mm: a body has moved away (a contact that never closed, a weak spring, or a free body), so the stresses and contact forces mean nothing"})
    bl = [(k + 1, b) for k, b in enumerate(bfs if bfs is not None else [] if bf1 is None else [bf1]) if b is not None]
    rig = [(k, b) for k, b in bl if abs(b) < 0.01]; pos = [(k, b) for k, b in bl if b >= 0.01]; neg = [(k, b) for k, b in bl if b <= -0.01]
    # a factor near zero (either sign) is a rigid-body mode; a negative factor is a buckling mode of the REVERSED load, never a rigid-body mode
    if rig: f.append({"code": "buckle_rigid", "msg": f"buckling load factor bf{rig[0][0]} {rig[0][1]:.4g} is near zero: this is a rigid-body or free-body mode (a part with no support, or a mating part with no connection), not a buckling load (a flagged level fails the overall result)"})
    elif pos and min(b for _, b in pos) < 1:
        k, b = min(pos, key=lambda x: x[1]); f.append({"code": "buckle", "msg": f"lowest positive buckling load factor bf{k} {b:.4g} is below 1: the part buckles under the applied load (a flagged level fails the overall result)"})
    if neg and not rig and max(b for _, b in neg) > -1:
        k, b = max(neg, key=lambda x: x[1]); f.append({"code": "buckle_reversed", "msg": f"buckling load factor bf{k} {b:.4g} is negative and above -1: the part buckles only if the load is reversed, at {abs(b):.4g} times the applied load (a risk note: it does not fail the result; check the load can never reverse)"})
    fq = [(k + 1, v) for k, v in enumerate(freqs or []) if v is not None]
    # a modal frequency near zero is a rigid-body mode (the supports leave the part free to move): under 1e-3 of the highest extracted frequency plus a 0.01 Hz floor (the floor also catches a run where every mode is rigid); a NaN or negative one (a negative eigenvalue) is the same
    if fq:
        fmax_ = max([v for _, v in fq if np.isfinite(v)] or [0.0]); thr_ = 1e-3 * fmax_ + 0.01
        rg_ = [(k, v) for k, v in fq if not np.isfinite(v) or v < thr_]
        if rg_: f.append({"code": "modal_rigid", "msg": f"modal frequency f{rg_[0][0]} {rg_[0][1]:.4g} Hz is near zero: the part can move freely as a rigid body (no support, or a mating part with no connection), so this is not a vibration mode: add or fix supports (a flagged level fails the overall result)"})
    if load > 0:
        for n_, v_ in (contacts or {}).items():
            if v_ and max(abs(x) for x in v_) < 1e-4 * load: f.append({"code": "contact_open", "msg": f"contact {n_} carries no normal force in any step (largest {max(abs(x) for x in v_):.3g} N for an applied load of {load:.3g} N): it never closed (fine for a stop or overload pair; if it should carry load, the gap or the load is wrong)"})
    if stress is not None and yld and stress < 1e-4 * yld: f.append({"code": "no_load_path", "msg": f"governing stress {stress:.3g} MPa is under 1e-4 of the yield {yld:g} MPa: the applied load is not reaching the part (a contact that never closed, a body held by nothing, or a load on the wrong region)"})
    if inv and inv[1] and inv[0] > 0.01 * inv[1]: f.append({"code": "mesh_inverted", "msg": f"{inv[0]} of {inv[1]} curved tet10 elements ({100 * inv[0] / inv[1]:.1f}%) were inverted and their midside nodes set straight: a thin wall (or small fillets on curved faces) makes the mesh too coarse for its curved faces, so " + {"buckle": "the buckling factors and mode shapes there are less reliable", "modal": "the frequencies and mode shapes there are less reliable"}.get(an, "the stress there is less reliable")})  # > 1% of the elements; words for what the run reports
    pre_ = "bf" if an == "buckle" else "f"
    for k, (n_, tot_, nd_) in enumerate(spread or []):  # a mode carried by a few nodes (at most 50, or 0.1% of the nodes on a big mesh)
        if tot_ and 0 < n_ <= max(50, 0.001 * tot_):
            v_ = (bfs or [])[k] if an == "buckle" and k < len(bfs or []) else None
            w_ = (where or [])[k] if k < len(where or []) else ""
            f.append({"code": "mode_local", "mode": k + 1, "node": nd_, "msg": f"mode {k + 1}{f' ({pre_}{k + 1} {v_:.5g})' if v_ is not None else ''} is local: only {n_} of {tot_} nodes move more than 10% of its peak (node {nd_}{', ' + w_.split(';')[0] if w_ else ''}). A mode confined to a few nodes is usually a mesh artefact (an inverted or sliver element, a thin wall meshed too coarsely), not a mode of the part: refine the mesh there ({w_.split('; ', 1)[1] if w_ and '; ' in w_ else 'mesh.local on those faces'}) before trusting {pre_}{k + 1}"})
    # a mode that peaks where a local mode peaks (within `near` mm, two mesh sizes) is driven by the same spot: flag it too, so no
    # factor is trusted that the same artefact carries. peaks = per mode the peak node's xyz (None when unknown)
    lm_ = {x["mode"] for x in f if x["code"] == "mode_local"}
    if lm_ and peaks and near:
        for k, pk in enumerate(peaks):
            if k + 1 in lm_ or pk is None: continue
            m_ = next((m for m in sorted(lm_) if m - 1 < len(peaks) and peaks[m - 1] is not None and math.dist(pk, peaks[m - 1]) <= near), None)
            if m_ is None: continue
            v_ = (bfs or [])[k] if an == "buckle" and k < len(bfs or []) else None
            w_ = (where or [])[m_ - 1] if m_ - 1 < len(where or []) else ""
            f.append({"code": "mode_local", "mode": k + 1, "node": spread[k][2] if k < len(spread or []) else None, "msg": f"mode {k + 1}{f' ({pre_}{k + 1} {v_:.5g})' if v_ is not None else ''} peaks at the same spot as local mode {m_} ({math.dist(pk, peaks[m_ - 1]):.2g} mm apart{', ' + w_.split(';')[0] if w_ else ''}): the same mesh artefact drives it, so it is not yet a mode of the part either; refine the mesh there ({w_.split('; ', 1)[1] if w_ and '; ' in w_ else 'mesh.local on those faces'}) before trusting {pre_}{k + 1}"})
    return f


def tri6(P):  # P (n, 6, 3): face nodes 1 2 3 then midsides 12 23 31 -> per face the area vector and the moment about the origin of the unit-normal traction, on the curved face (degree-4 Gauss rule, exact for the quadratic map)
    a, b = 0.091576213509771, 0.445948490915965; W = np.array([0.109951743655322] * 3 + [0.223381589678011] * 3) / 2
    F, M = np.zeros((len(P), 3)), np.zeros((len(P), 3))
    for w, (l2, l3) in zip(W, [(a, a), (a, 1 - 2 * a), (1 - 2 * a, a), (b, b), (b, 1 - 2 * b), (1 - 2 * b, b)]):
        l1 = 1 - l2 - l3; dl = np.array([[-1, -1], [1, 0], [0, 1]], float)
        Nn = [l1 * (2 * l1 - 1), l2 * (2 * l2 - 1), l3 * (2 * l3 - 1), 4 * l1 * l2, 4 * l2 * l3, 4 * l3 * l1]
        d = [(4 * l1 - 1) * dl[0], (4 * l2 - 1) * dl[1], (4 * l3 - 1) * dl[2], 4 * (l2 * dl[0] + l1 * dl[1]), 4 * (l3 * dl[1] + l2 * dl[2]), 4 * (l1 * dl[2] + l3 * dl[0])]
        xs, xt = sum(P[:, k] * d[k][0] for k in range(6)), sum(P[:, k] * d[k][1] for k in range(6)); x = sum(P[:, k] * Nn[k] for k in range(6)); n_ = np.cross(xs, xt)
        F += w * n_; M += w * np.cross(x, n_)
    return F, M
def safe_eval(src, ns):  # a setup "=expr" string is customer input: only numbers, names from ns, + - * / ** %, unary +/- and calls of ns functions on such values (no eval: attribute access, subscripts, lambdas, comprehensions, strings are all refused)
    BIN = {ast.Add: lambda a, b: a + b, ast.Sub: lambda a, b: a - b, ast.Mult: lambda a, b: a * b, ast.Div: lambda a, b: a / b, ast.Pow: lambda a, b: a ** b, ast.Mod: lambda a, b: a % b}
    def ev(n):  # every number is a float, so ** and math.factorial cannot build a huge int that hangs the server
        if isinstance(n, ast.Expression): return ev(n.body)
        if isinstance(n, ast.Constant) and type(n.value) in (int, float): return float(n.value)
        if isinstance(n, ast.Name) and n.id in ns and isinstance(ns[n.id], (int, float)): return float(ns[n.id])
        if isinstance(n, ast.BinOp) and type(n.op) in BIN: return BIN[type(n.op)](ev(n.left), ev(n.right))
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, (ast.UAdd, ast.USub)): return +ev(n.operand) if isinstance(n.op, ast.UAdd) else -ev(n.operand)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in ns and callable(ns[n.func.id]) and not n.keywords and not any(isinstance(a, ast.Starred) for a in n.args): return float(ns[n.func.id](*[ev(a) for a in n.args]))
        raise ValueError(f"{type(n).__name__} is not allowed (only numbers, names, + - * / ** %, unary +/- and math functions)")
    return ev(ast.parse(src.strip(), mode="eval"))
def exprs(S):  # numbers given as "=expr" (cad/params.json names, math functions) become floats, so regions, loads and bcs follow the parameters that move a feature
    ns = {k: v for k, v in vars(math).items() if not k.startswith("_")}
    for f in ("domain-params.json", "params.json"):  # after recon.py, cad/params.json holds only the recon knobs; the domain's own params moved to domain-params.json
        try: ns.update({k: v for k, v in json.load(open(path("cad", f), encoding="utf-8")).items() if isinstance(v, (int, float))})
        except (OSError, ValueError): pass
    def w(x):
        if isinstance(x, str) and x.startswith("="):
            try: return safe_eval(x[1:], ns)
            except Exception as ex: die(5, "setup", f"invalid setup.json: cannot evaluate {x!r} ({type(ex).__name__}: {ex}); names come from cad/params.json: {sorted(k for k in ns if k not in vars(math))}")
        return [w(v) for v in x] if isinstance(x, list) else {k: w(v) for k, v in x.items()} if isinstance(x, dict) else x
    for k in ("regions", "loads", "bcs", "steps", "connections", "topology"):
        if k in S: S[k] = w(S[k])
def ranges(d):
    out = []
    for x in sorted(set(d)):
        if out and x == out[-1][1] + 1: out[-1][1] = x
        else: out.append([x, x])
    return out

def dat_table(tag, head, col):  # column `col` of each row under `head` in job.dat whose first token is the mode number
    out, on = [], False
    for l in open(path("fea", tag, "job.dat"), encoding="utf-8"):
        if head in l: on = True; continue
        x = l.split()
        if on and x and x[0].isdigit(): out.append(float(x[col]))
        elif on and out and x: break
    return out

def fieldval(S, U, f, c):
    if f == "U": return np.linalg.norm(U, axis=1) if c == "umag" else U[:, "xyz".index(c[1])]
    if c in COMPS["S"][:6]: return S[:, COMPS["S"].index(c)]
    if c == "mises": return viz.mises(S)
    w = viz.principal_stresses(S)
    return w[:, 2] if c == "s1" else w[:, 0]

def reduce(v, how, name):
    if how == "value":
        if len(v) != 1: die(5, "probe", f"probe {name}: reduce value needs a single-node region, got {len(v)} nodes")
        return float(v[0])
    return float({"mean": np.mean, "max": np.max, "min": np.min, "maxabs": lambda x: np.abs(x).max()}[how](v))

# --- one body: gmsh tet10 mesh -> node ids, xyz, connectivity (gmsh tet10 order), CAD face-id maps
WORK = None  # idle gmsh worker pipes (parent ends); None = mesh in this process under GLOCK
def mesh_workers(lock, n=2):  # gmsh is not thread-safe, so each level meshes in its own process (started now so the import overlaps CAD; the default 2D/3D algorithms are serial, so the mesh is the same). A worker is this script run as `engine.py <part> gmshworker` (spawn-style: works on Windows, macOS and Linux) and talks over a localhost connection that only this run's key opens
    global WORK
    if CHECK: return
    from multiprocessing.connection import Listener
    key = os.urandom(16); ls = Listener(("127.0.0.1", 0), authkey=key); WORK = queue_mod.Queue()
    env = dict(os.environ, RATCHET_GMSH_PORT=str(ls.address[1]), RATCHET_GMSH_KEY=key.hex())
    for _ in range(n): GMSH_PROCS.append(subprocess.Popen([sys.executable, os.path.abspath(__file__), P, "gmshworker"], env=env, stdin=subprocess.DEVNULL, **oskit.new_group()))
    def accept():
        try:
            for _ in range(n): WORK.put(ls.accept())
        except Exception: pass  # a worker that never connects is seen by meshbody (all workers gone)
        finally: ls.close()
    threading.Thread(target=accept, daemon=True).start()
def gmsh_worker():  # the `gmshworker` mode: serve mesh jobs for the parent run until its connection closes
    from multiprocessing.connection import Client
    c = Client(("127.0.0.1", int(os.environ["RATCHET_GMSH_PORT"])), authkey=bytes.fromhex(os.environ["RATCHET_GMSH_KEY"]))
    import gmsh  # noqa: F401 - pay the import while CAD runs
    try:
        while True:
            try: job = c.recv()
            except (EOFError, OSError): return
            try: r = ("ok", meshgmsh(*job, prog=lambda d: c.send(("prog", d))))
            except SystemExit as ex: r = ("exit", ex.code)  # die() already logged
            c.send(r)
    finally: os._exit(0)
def meshgmsh(stepf, split, size, curv, tag, local, nthreads=None, algo3d=1, prog=None):  # the gmsh session itself; prog(dim) is called as each gmsh dimension is meshed
    import os as _os
    g = load(split, stepf)
    try:
        _nt = max(1, int(nthreads or _os.cpu_count() or 1))
        if curv: g.option.setNumber("Mesh.MeshSizeFromCurvature", int(curv))
        g.option.setNumber("Mesh.MeshSizeMin", min([size / 20 if curv else size] + [s for _, s in local])); g.option.setNumber("Mesh.MeshSizeMax", size)  # a min of `size` would clamp away the curvature refinement
        if local:  # mesh.local: element size s on and near the listed faces (Distance + Threshold fields, smallest wins)
            pc_ = {}  # mesh.local faces are inspect_part (CAD) ids; after mesh.split_planes each one is several gmsh pieces (viz.cad_id)
            for _, t in g.model.getEntities(2): pc_.setdefault(viz.cad_id(g, t), []).append(t)
            bad = sorted({f for fs, _ in local if not isinstance(fs, dict) for f in fs} - set(pc_))
            if bad: die(5, "setup", f"[{tag}] mesh.local: unknown face id(s) {bad}")
            local = [(fs if isinstance(fs, dict) else [t for f in fs for t in pc_[f]], s) for fs, s in local]
            F, th = g.model.mesh.field, []
            for fs, s in local:
                if isinstance(fs, dict):  # a box in model coordinates: every body gets it (a contact zone spans the Part and its Mating Parts)
                    t = F.add("Box"); th.append(t)
                    for k, v in [("VIn", s), ("VOut", size), ("Thickness", 2 * size)] + [(f"{a.upper()}{m}", fs.get(a, (-1e9, 1e9))[i]) for a in "xyz" for i, m in enumerate(("Min", "Max"))]: F.setNumber(t, k, v)
                    continue
                d = F.add("Distance"); F.setNumbers(d, "SurfacesList", fs); t = F.add("Threshold"); F.setNumber(t, "InField", d)
                for k, v in (("SizeMin", s), ("SizeMax", size), ("DistMin", 0), ("DistMax", 2 * size)): F.setNumber(t, k, v)
                th.append(t)
            mn = F.add("Min"); F.setNumbers(mn, "FieldsList", th); F.setAsBackgroundMesh(mn)
        try:
            if algo3d == 10:  # opt-in parallel HXT 3D (RATCHET_GMSH_HXT=1); both coarse and fine use the same algorithm per run
                for _k in ("General.NumThreads", "Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"): g.option.setNumber(_k, _nt)
                g.option.setNumber("Mesh.Algorithm3D", 10)
                _fallback = False
                try:
                    for dim_ in (1, 2, 3):
                        g.model.mesh.generate(dim_)
                        if prog: prog(dim_)
                    # HXT can leave coplanar/near-zero sliver tets on thin flat plates; check linear tet4 quality before order-2
                    _tn, _tx, _ = g.model.mesh.getNodes(); _en4 = g.model.mesh.getElementsByType(4)[1]
                    if len(_en4):
                        _c4 = np.array(_en4, dtype=np.int64).reshape(-1, 4); _tn = np.array(_tn, dtype=np.int64); _s4 = np.argsort(_tn)
                        _P4 = np.array(_tx).reshape(-1, 3)[_s4[np.searchsorted(_tn[_s4], _c4)]]
                        _v6 = np.einsum("ij,ij->i", np.cross(_P4[:, 1] - _P4[:, 0], _P4[:, 2] - _P4[:, 0]), _P4[:, 3] - _P4[:, 0])
                        _l2 = np.maximum.reduce([((_P4[:, j] - _P4[:, i]) ** 2).sum(1) for i in range(4) for j in range(i + 1, 4)])
                        if (_v6 <= 1e-5 * _l2 * np.sqrt(_l2)).any(): _fallback = True
                except Exception:
                    _fallback = True
                if _fallback:
                    g.model.mesh.clear(); g.option.setNumber("Mesh.Algorithm3D", 1); g.model.mesh.generate(3)  # fallback to Delaunay if HXT fails or leaves sliver/inverted tets
            else:  # deterministic serial Delaunay (default: repeatable meshes and symmetric BESO layouts)
                g.option.setNumber("General.NumThreads", 1)
                for _k in ("Mesh.MaxNumThreads1D", "Mesh.MaxNumThreads2D", "Mesh.MaxNumThreads3D"): g.option.setNumber(_k, 1)
                g.option.setNumber("Mesh.Algorithm3D", 1)
                for dim_ in (1, 2, 3):  # the same mesh as generate(3): gmsh meshes the lower dimensions first; each step is reported
                    g.model.mesh.generate(dim_)
                    if prog: prog(dim_)
            g.model.mesh.setOrder(2)
        except Exception as ex: die(2, "mesh", f"[{tag}] gmsh could not mesh the model (bodies incl. mating parts): {str(ex).splitlines()[0][:150]}. The element size is probably too coarse for the thin or curved features (or a mating-part mesh_scale is too large): lower mesh.size_mm or mesh_scale and run again")
        tags, xyz, _ = g.model.mesh.getNodes()
        et, en = g.model.mesh.getElementsByType(11)
        fid, fn = {}, {}
        for _, t in g.model.getEntities(2):
            c = viz.cad_id(g, t); cid_ = -1 if c is None else c
            tri_e = np.array(g.model.mesh.getElementsByType(9, t)[1], dtype=np.int64).reshape(-1, 6)[:, :3]
            if len(tri_e):
                for r in np.sort(tri_e, axis=1).tolist(): fid[tuple(r)] = cid_  # CAD face ids, so a faces region loads every split piece
            if c is not None: fn.setdefault(c, set()).update(g.model.mesh.getNodes(2, t, True, False)[0].astype(np.int64).tolist())  # inspect_part face ids, split pieces merged
    finally: g.finalize()
    return tags, xyz, et, en, fid, fn
def mesh_prog(tag, d):  # P1: a gmsh dimension of the level (tag: coarse, fine or a mating part's fine/<name>) is meshed
    key = tag.split("/")[0]
    progress(key, MESH_FRAC[d], f"{key.capitalize()} mesh: building the mesh, step {d} of 3", "mesh")
def mesh_key(stepf, split, size, curv, local, algo3d=1):  # what the gmsh result depends on: the STEP file, the split planes, the size, the curvature points and the local sizing
    b_ = open(stepf or path("cad", "part.step"), "rb").read(); h = hashlib.sha1(b_[b_.find(b"DATA;") + 1:])  # the STEP header carries the export time, so only its DATA section counts
    h.update(json.dumps([split, size, curv, list(local)] + ([algo3d] if algo3d != 1 else []), sort_keys=True, default=str).encode())
    return h.hexdigest()[:20]
def load_mesh(f):
    try:
        with open(f, "rb") as fh: return pickle.load(fh)
    except (OSError, EOFError, pickle.UnpicklingError, ValueError): return None
def save_mesh(f, v):  # the newest meshes of this part stay (24 covers multi-body coarse+fine runs); written to a temp name and renamed, so a stopped run never leaves half a file
    try:
        d = os.path.dirname(f); os.makedirs(d, exist_ok=True)
        existing = []
        for n in os.listdir(d):
            if n.endswith(".tmp"): continue
            p_ = os.path.join(d, n)
            try: existing.append((os.path.getmtime(p_), p_))
            except OSError: pass
        for _, old in sorted(existing)[:-24]:
            try: os.remove(old)
            except OSError: pass
        tmp = f"{f}.{os.getpid()}.{threading.get_ident()}.tmp"
        with open(tmp, "wb") as fh: pickle.dump(v, fh, protocol=4)
        os.replace(tmp, f)
    except OSError: pass
def meshbody(stepf, split, size, curv, tag, local=(), algo3d=1):
    check_abort(tag)
    ck = path("fea", "meshcache", mesh_key(stepf, split, size, curv, local, algo3d) + ".pkl"); hit = load_mesh(ck)  # the one mesh path: a Build mesh run and a later solve of the same shape and mesh setup share the gmsh result
    if hit: tags, xyz, et, en, fid, fn = hit; log("mesh", f"[{tag}] reused the mesh built earlier (same shape and mesh setup)")
    elif WORK is None:
        with GLOCK: tags, xyz, et, en, fid, fn = meshgmsh(stepf, split, size, curv, tag, local, THREADS, algo3d, prog=lambda d: mesh_prog(tag, d))  # one gmsh session at a time (the two levels mesh in turn, then solve together)
    else:
        while True:  # a worker connects once its imports are done; none left alive means none will
            try: w = WORK.get(timeout=1); break
            except queue_mod.Empty:
                if all(p_.poll() is not None for p_ in GMSH_PROCS): die(2, "mesh", f"[{tag}] the gmsh worker processes did not start")
                check_abort(tag)
        try:
            w.send((stepf, split, size, curv, tag, local, THREADS, algo3d))
            while True:  # the worker reports each gmsh dimension as ("prog", dim) before its result
                k, v = w.recv()
                if k != "prog": break
                mesh_prog(tag, v)
        except (EOFError, OSError): die(2, "mesh", f"[{tag}] the gmsh process died (out of memory?)")
        WORK.put(w)
        if k == "exit": sys.exit(v)
        tags, xyz, et, en, fid, fn = v
    if not hit and len(et): save_mesh(ck, (tags, xyz, et, en, fid, fn))
    if not len(et): die(2, "mesh", f"[{tag}] gmsh produced no tet10 elements")
    conn = np.array(en, dtype=np.int64).reshape(-1, 10)
    used = np.unique(conn); tags = np.array(tags, dtype=np.int64); srt = np.argsort(tags)
    X = np.array(xyz).reshape(-1, 3)[srt[np.searchsorted(tags[srt], used)]]
    row = lambda a: np.searchsorted(used, a)
    rc = row(conn)
    nbad, cand = set(), None
    for _ in range(6):  # midside nodes bent onto small fillets can invert a tet: put them back on the straight edges, and repeat
        if cand is None:
            bad = np.nonzero(inverted(X[rc]))[0]
        else:
            bad = cand[np.nonzero(inverted(X[rc[cand]]))[0]] if len(cand) else np.empty(0, np.int64)
        if not len(bad): break
        nbad |= set(bad.tolist())
        ch_n = np.zeros(len(X), bool)
        for (i, j), k in MID.items():
            mk = rc[bad, k]; X[mk] = (X[rc[bad, i]] + X[rc[bad, j]]) / 2; ch_n[mk] = True
        cand = np.nonzero(ch_n[rc[:, 4:]].any(1))[0]  # only tets sharing a straightened midside can tip over
    INV.setdefault(tag.split("/")[0], [0, 0]); INV[tag.split("/")[0]][0] += len(nbad); INV[tag.split("/")[0]][1] += len(conn)  # the level's share of inverted curved tets
    QUAL.setdefault(tag.split("/")[0], []).append(tet_quality(X[row(conn[:, :4])]))  # corner nodes of each tet10 (after the midside straightening)
    if nbad: log("mesh", f"[{tag if '/' in tag else tag + '/part'}] {len(nbad)} curved tet10 inverted (mesh too coarse for curved faces or small fillets): their midside nodes set straight; {100 * len(nbad) / len(conn):.2f}% of {len(conn)} elements, " + ("over the 1% at which the report lists a plausibility warning" if len(nbad) > 0.01 * len(conn) else "under the 1% at which the report lists a plausibility warning"))  # every level: the share and the threshold
    if len(bad): die(2, "mesh", f"[{tag}] {len(bad)} tet10 still inverted after straightening")
    q_seam = np.ascontiguousarray(np.round(X / 1e-6).astype(np.int64))
    _, first, inv = np.unique(q_seam.view(np.dtype((np.void, q_seam.dtype.itemsize * 3))).ravel(), return_index=True, return_inverse=True)
    nd = len(used) - len(first)
    if nd > max(10, 1e-4 * len(used)): die(2, "mesh", f"[{tag}] non-conformal mesh: {nd} distinct node ids share coordinates")
    if nd:  # a few unsewn CAD seam points: merge them (node merge), keeping the first id at each location
        conn = used[first][inv.ravel()][rc]; old = used; used = np.unique(conn); X = X[np.searchsorted(old, used)]
        log("mesh", f"[{tag}] merged {nd} coincident node(s) from an unsewn CAD seam")
    return used, X, conn, fid, fn

# --- shell: the picked CAD faces (one skin of a constant-thickness sheet) meshed as tri6 -> S6 elements, wound so the +normal points into the material
def meshshell(split, size, curv, tag, sh):  # ponytail: no mesh.local faces/inversion check/seam merge, add when a shell part needs them
    check_abort(tag)
    with GLOCK:
        g = load(split)
        try:
            ents, vols = [t for _, t in g.model.getEntities(2)], [t for _, t in g.model.getEntities(3)]
            fs = sh["faces"]
            if fs == "all":
                if vols: die(5, "setup", f'[{tag}] shell faces "all" needs a surface body (this STEP has a solid: pick the faces of one skin)')
                fs = ents
            bad = sorted(set(fs) - set(ents))
            if bad: die(5, "setup", f"[{tag}] shell: unknown face ids {bad}")
            if curv: g.option.setNumber("Mesh.MeshSizeFromCurvature", int(curv))
            g.option.setNumber("General.NumThreads", THREADS); g.option.setNumber("Mesh.MaxNumThreads2D", THREADS)
            g.option.setNumber("Mesh.MeshSizeMin", size / 20 if curv else size); g.option.setNumber("Mesh.MeshSizeMax", size)
            try: g.model.mesh.generate(2); g.model.mesh.setOrder(2)
            except Exception as ex: die(2, "mesh", f"[{tag}] gmsh could not mesh the shell faces: {str(ex).splitlines()[0][:150]}")
            tags, xyz, _ = g.model.mesh.getNodes(); xyz = np.array(xyz).reshape(-1, 3); ix = {int(t): i for i, t in enumerate(tags)}
            E, fid, fn = [], {}, {}
            for t in dict.fromkeys(fs):
                en = np.array(g.model.mesh.getElementsByType(9, t)[1], dtype=np.int64).reshape(-1, 6)
                if not len(en): die(2, "mesh", f"[{tag}] shell face {t} has no triangles")
                if vols:  # winding from the solid: the +normal must point into the material (isInside of a point t/4 along it), one test per face
                    p = xyz[[ix[int(n)] for n in en[0, :3]]]; nv = np.cross(p[1] - p[0], p[2] - p[0]); q = p.mean(0) + nv / np.linalg.norm(nv) * sh["thickness_mm"] / 4
                    if not any(g.model.isInside(3, v, list(q)) for v in vols): en = en[:, [0, 2, 1, 5, 4, 3]]
                for r in en[:, :3]: fid[tuple(sorted(map(int, r)))] = t
                fn[t] = {int(x) for x in en.ravel()}; E.append(en)
        finally: g.finalize()
    conn = np.vstack(E); used = np.unique(conn); X = xyz[[ix[int(n)] for n in used]]
    return used, X, conn, fid, fn, -0.5 if vols else 0.0  # a surface body is its own mid-surface: orientation is the CAD's (ponytail: pressure unsupported there, see validate)

# --- one mesh level: bodies (Part + Mating Parts), .inp, surface, CalculiX, probes
def lfaces(m, X, R4, BF):  # outer-surface tet faces with all 3 corner nodes in mask m, per face index: k, (a, b, c), element ids, corners p0 p1 p2, outward area vectors
    M = m[R4]
    for k, (a, b, c) in enumerate(FACES, 1):
        sel = np.nonzero(M[:, a] & M[:, b] & M[:, c] & BF[:, k - 1])[0]
        p0, p1, p2 = X[R4[sel, a]], X[R4[sel, b]], X[R4[sel, c]]; v_ = 0.5 * np.cross(p1 - p0, p2 - p0)
        yield k, (a, b, c), sel, p0, p1, p2, np.where(((X[R4[sel, OPP[k - 1]]] - p0) * v_).sum(1)[:, None] > 0, -v_, v_)

def level_regions(SU, tag, size, curv, split):  # mesh the part and its Mating Parts, build the region masks and the plain bcs, then the shared state Z
    from types import SimpleNamespace
    loc = [(r.get("box") or r["faces"], r["size_mm"] * size / SU["mesh"]["size_mm"]) for r in SU["mesh"].get("local", [])]  # the fine level scales them like the global size
    sh = SU.get("shell"); algo3d = 10 if os.environ.get("RATCHET_GMSH_HXT") == "1" and not SU.get("topology") else 1
    if sh: used, X, conn, fid, fn, off = meshshell(split, size, curv, tag, sh)
    else: used, X, conn, fid, fn = meshbody(None, split, size, curv, tag, loc, algo3d=algo3d)
    brow, bel, mats = {"PART": (0, len(used))}, {"PART": (0, len(conn))}, [("PART", SU["material"])]
    fnb = {"PART": fn}  # face id -> node ids, per body: a faces region with "body": NAME uses that mating part's own face ids
    for mp in SU.get("mating_parts", []):  # each Mating Part meshed on its own (non-conformal interfaces), node ids stacked above the previous body
        u2, X2, c2, _, fn2 = meshbody(path(mp["step"]), [], size * mp.get("mesh_scale", 1.0), curv, f"{tag}/{mp['name']}", [l for l in loc if isinstance(l[0], dict)], algo3d=algo3d); off = int(used.max())
        fnb[mp["name"]] = {t: {x + off for x in ns} for t, ns in fn2.items()}  # its inspect_part(body=NAME) face ids (same import, no split), in the stacked node ids
        brow[mp["name"]] = (len(used), len(used) + len(u2)); bel[mp["name"]] = (len(conn), len(conn) + len(c2)); mats.append((mp["name"], mp["material"]))
        used, X, conn = np.concatenate([used, u2 + off]), np.vstack([X, X2]), np.vstack([conn, c2 + off])
    cap_check(tag, len(used), SU)  # before any loads, deck or solve: an over-limit level ends the run now
    row = lambda a: np.searchsorted(used, a)
    diag = float(np.linalg.norm(X.max(0) - X.min(0))); tol0 = 1e-6 * diag
    cache = {}
    def bmask(b):  # nodes of body b ("*" = all bodies)
        if b == "*": return np.ones(len(used), bool)
        m = np.zeros(len(used), bool); m[brow[b][0]:brow[b][1]] = True; return m
    bodyof = lambda m_: next(n_ for n_, (r0, r1) in brow.items() if r0 <= int(np.argmax(m_)) < r1)
    def rm(spec, body=None):  # a region means nodes of the Part unless it (or the region that contains it) says "body": name or "*"
        if isinstance(spec, dict): body = spec.get("body", body)
        if len(brow) == 1: return rg(spec, body)
        b = body or "PART"  # a named region brings its own body, else the inherited one
        return rg(spec, b) if isinstance(spec, str) and spec != "ALL" else rg(spec, b) & bmask(b)
    def rg(spec, body):
        if isinstance(spec, str):
            if spec == "ALL": return np.ones(len(used), bool)
            if (spec, body) not in cache: cache[(spec, body)] = rm(SU["regions"][spec], body)
            return cache[(spec, body)]
        k = next(k for k in spec if k not in ("tol", "body")); v = spec[k]; t = spec.get("tol"); tl = tol0 if t is None else t
        if k == "plane": return abs(X[:, AX[v["axis"]]] - v["at"]) <= tl
        if k in ("cylinder", "ellipse"):
            a = AX[v["axis"]]; u, w = [i for i in range(3) if i != a]; c = v["center"] if k == "cylinder" else [*v["center"], 0]
            cu, cw = (c[u], c[w]) if k == "cylinder" else (c[0], c[1])
            du, dw = X[:, u] - cu, X[:, w] - cw
            if k == "cylinder" and v.get("inside"): return np.hypot(du, dw) <= v["radius"] + tl  # solid zone, e.g. a Support Zone around a bolt
            if k == "cylinder": return abs(np.hypot(du, dw) - v["radius"]) <= (2e-3 * v["radius"] if t is None else t)  # relative tolerance on the curved surface
            return abs((du / v["a"])**2 + (dw / v["b"])**2 - 1) <= (1e-4 if t is None else t)
        if k == "point":
            d = np.linalg.norm(X - np.array(v, float), axis=1)
            if len(brow) > 1: d = np.where(bmask(body or "PART"), d, np.inf)  # nearest node of the body
            i = int(d.argmin())
            if d[i] > 1e-3 * diag: die(5, "setup", f"[{tag}] point {v} is {d[i]:.3g} mm from the nearest node (limit {1e-3*diag:.3g})")
            m = np.zeros(len(used), bool); m[i] = True; return m
        if k == "box":
            m = np.ones(len(used), bool)
            for a, (lo, hi) in v.items(): m &= (X[:, AX[a]] >= lo - tl) & (X[:, AX[a]] <= hi + tl)
            return m
        if k == "faces":
            fb = fnb.get(body or "PART", fn)
            bad = [i for i in v if i not in fb]
            if bad: die(5, "setup", f"faces region uses unknown face ids {bad} on {'body ' + body if body and body != 'PART' else 'the part'} (its ids are 1..{max(fb) if fb else 0}; inspect_part{'(part_id, body=' + repr(body) + ')' if body and body != 'PART' else ''} lists them)")
            return np.isin(used, np.array(sorted(set().union(*(fb[i] for i in v)))))
        ms = [rm(s, body) for s in v]
        return np.logical_and.reduce(ms) if k == "and" else np.logical_or.reduce(ms) if k == "or" else ~np.logical_or.reduce(ms)

    sets, bc, extra, rb, linfo, tr = {}, [], [], [], [], []
    def why_empty(spec):  # which condition leaves the region empty, or where the material lies (as the plane pre-check says)
        span = "the part's nodes span " + ", ".join(f"{a} {round(float(X[:, i].min()), 4) + 0:g} to {round(float(X[:, i].max()), 4) + 0:g}" for i, a in enumerate("xyz"))  # CAD round-off (-3.3e-15) reads as 0
        sp_ = (SU.get("regions") or {}).get(spec) if isinstance(spec, str) else spec; bx_ = sp_.get("box") if isinstance(sp_, dict) else None
        if isinstance(bx_, dict) and bx_ and all(a in "xyz" and isinstance(v, list) and len(v) == 2 for a, v in bx_.items()):  # a box inside the bounding box can still miss the material (a notch, a hole)
            lo_, hi_ = np.full(3, -np.inf), np.full(3, np.inf)
            for a, (v0, v1) in bx_.items(): lo_["xyz".index(a)], hi_["xyz".index(a)] = min(v0, v1), max(v0, v1)
            dn_ = np.linalg.norm(np.maximum(0, np.maximum(lo_ - X, X - hi_)), axis=1); k_ = int(dn_.argmin())
            inb_ = all(lo_[i] <= X[:, i].max() and hi_[i] >= X[:, i].min() for i in range(3))
            return (f"the box {json.dumps(bx_)} {'overlaps the bounding box but touches no material (an empty notch or hole)' if inb_ else 'lies outside the part'}; "
                    f"the nearest node is {dn_[k_]:.3g} mm away at [{', '.join(f'{c:.4g}' for c in X[k_])}]: widen the box to reach it, or use faces from inspect_part; {span}")
        pl_ = sp_.get("plane") if isinstance(sp_, dict) else None
        if isinstance(pl_, dict) and pl_.get("axis") in AX and isinstance(pl_.get("at"), (int, float)) and X[:, AX[pl_["axis"]]].min() <= pl_["at"] <= X[:, AX[pl_["axis"]]].max():  # a plane inside the span that no node lies on: the cause and the fix
            i_ = AX[pl_["axis"]]; d_ = np.abs(X[:, i_] - pl_["at"]); k_ = int(d_.argmin()); tl_ = sp_.get("tol"); tl_ = tol0 if tl_ is None else tl_
            return (f"no mesh node lies on the plane {pl_['axis']}={pl_['at']:g} (within tol {tl_:.3g} mm): a plane region only picks nodes on a flat CAD face or edge at exactly that coordinate, "
                    f"and the nearest node is {d_[k_]:.3g} mm away at {pl_['axis']}={X[k_, i_]:.6g}. Use the face ids from inspect_part, a thin box band around the coordinate, "
                    f"or set the region's \"tol\" (mm) wide enough to reach the nodes you mean; to put mesh nodes exactly on that plane add mesh.split_planes [{{\"axis\": \"{pl_['axis']}\", \"at\": {pl_['at']:g}}}] (face ids from inspect_part keep working with it); {span}")
        if isinstance(spec, dict) and len(spec) == 1 and next(iter(spec)) in ("and", "or") and isinstance(spec[next(iter(spec))], list):
            op = next(iter(spec)); cnt = [(json.dumps(c, separators=(", ", ": ")), int(rm(c).sum())) for c in spec[op]]
            return f"no node meets every condition ({'; '.join(f'{c} holds {n} nodes' for c, n in cnt)}); {span}" if op == "and" else f"no node meets any condition ({'; '.join(f'{c} holds {n} nodes' for c, n in cnt)}); {span}"
        return span
    def nset(spec, hint):
        m = rm(spec); name = spec if isinstance(spec, str) else hint
        if not m.any(): die(5, "setup", f"[{tag}] region {name} has no nodes: {why_empty(spec)}")
        sets[name] = used[m]; return name, m
    for n_, p_ in SU.get("probes", {}).items():  # a probe region with no nodes is exit 5 here, not a numpy error in level_post
        if "region" not in p_ or p_.get("field") in ("F", "BF"): continue
        if not rm(p_["region"]).any(): die(5, "setup", (f"[{tag}] region {p_['region']} has no nodes" if isinstance(p_["region"], str) else f"[{tag}] probe {n_} region has no nodes") + f": {why_empty(p_['region'])}")  # the cause and the fix, as nset gives
    return SimpleNamespace(sh=sh, off=off if sh else 0, used=used, X=X, conn=conn, fid=fid, fn=fn, brow=brow, bel=bel, mats=mats, row=row, diag=diag, tol0=tol0, bmask=bmask, bodyof=bodyof, rm=rm, sets=sets, bc=bc, extra=extra, rb=rb, linfo=linfo, tr=tr, nset=nset, size=size)

# the one table of the keys each load and bc type reads. validate refuses any other key (naming these), model_lines echoes only these.
LOAD_KEYS = {"force": {"vector"}, "distributed": {"vector"}, "pressure": {"p_MPa"}, "bearing": {"force"}, "remote": {"force", "moment", "at", "coupling"},
             "centrifugal": {"omega_rad_s", "rpm", "axis", "center", "body"}}  # per load type, the keys the solver reads (engine.py load code)
LOAD_COMMON = {"type", "region", "name"}  # every load takes these
BC_KEYS = {"region", "dofs", "coupling", "at", "cyl", "name"}  # every bc reads these (at: the reference point of a coupling bc)


def level_loads(SU, tag, Z):
    used, X, conn, row, brow, bel, mats, nset, sets, bc, extra, rb, linfo, tr = Z.used, Z.X, Z.conn, Z.row, Z.brow, Z.bel, Z.mats, Z.nset, Z.sets, Z.bc, Z.extra, Z.rb, Z.linfo, Z.tr
    sh = Z.sh
    if sh:
        R4 = row(conn[:, :3]); BF = None; Z.bf = None
    else:
        R4 = row(conn[:, :4]); n_el = len(conn)
        fk_ = np.sort(np.concatenate([R4[:, list(f)] for f in FACES]), 1).astype(np.int64)
        if len(fk_) and len(used) < (1 << 21):
            _, ix_bf, inv_, cnt_ = np.unique((fk_[:, 0] << 42) | (fk_[:, 1] << 21) | fk_[:, 2], return_index=True, return_inverse=True, return_counts=True)
        else:
            _, ix_bf, inv_, cnt_ = np.unique(fk_, axis=0, return_index=True, return_inverse=True, return_counts=True)
        BF = (cnt_[inv_.ravel()] == 1).reshape(len(FACES), -1).T  # BF[e, k-1]: face k of element e is on the outer surface (interior faces, shared by 2 tets, never take loads)
        bf_ix = ix_bf[cnt_ == 1]
        Fo_all = np.concatenate([conn[:, list(f)] for f in FACES])
        Z.bf = (bf_ix % n_el, bf_ix // n_el, Fo_all[bf_ix], bf_ix)
    cn = SU.get("connections", []); cbc = [(i, b) for i, b in enumerate(SU["bcs"]) if "coupling" in b]
    cx = connections.Conn(used, X, conn, row, bf=Z.bf[:3] if Z.bf is not None else None) if cn or cbc or any(l["type"] == "remote" for st_ in (SU.get("steps") or [{"loads": SU.get("loads", [])}]) for l in st_["loads"]) else None
    rfm, cyl_ = np.zeros((len(used), 3), bool), False  # rfm: dofs held by plain bcs, whose reactions close the equilibrium check (a free dof of a held node carries applied load, not reaction)
    for i, b in enumerate(SU["bcs"]):
        if "coupling" in b: continue
        nm, m_ = nset(b["region"], f"BC{i}"); cyl_ |= "cyl" in b; rfm[np.ix_(m_, [d_ - 1 for d_ in b["dofs"] if d_ <= 3])] = True; bc += [f"{nm}, {a}, {z}" for a, z in ranges(b["dofs"])]
        if cx: cx.blocked |= {(int(n_), d_) for n_ in used[m_] for d_ in b["dofs"]}; cx.held |= {(int(n_), d_) for n_ in used[m_] for d_ in b["dofs"]}
        if "cyl" in b:  # cylindrical system on these nodes: dof 1 radial, 2 tangential, 3 axial (a radial-only support = dofs [1])
            c = np.array(b["cyl"]["center"], float); e_ = np.eye(3)[AX[b["cyl"]["axis"]]]
            tr += [f"*TRANSFORM, NSET={nm}, TYPE=C", ", ".join(f"{v:.9g}" for v in [*c, *(c + 100 * e_)])]
    for i_, k_ in enumerate((SU.get("topology") or {}).get("keep", [])): nset(k_, f"KEEP{i_}")  # an *NSET per topology keep region, for topo.py
    nid = int(used.max()) + 1; MIDx = {(0, 1): 3, (1, 2): 4, (0, 2): 5} if sh else MID  # tri6 midside columns
    if sh:  # an S6 is its own single load face: P1 acts along its +normal, which meshshell points into the material (inward, the pressure convention); lfaces yields the outward vector
        if Z.off == 0 and any(l["type"] == "pressure" for l in SU.get("loads", [])): die(5, "setup", f"[{tag}] shell pressure needs a solid STEP (a surface body has no inward side): use a distributed load")
        def LF(m):
            sel = np.nonzero(m[R4].all(1))[0]; p0, p1, p2 = X[R4[sel, 0]], X[R4[sel, 1]], X[R4[sel, 2]]; yield 1, (0, 1, 2), sel, p0, p1, p2, -0.5 * np.cross(p1 - p0, p2 - p0)
    else:
        LF = lambda m: lfaces(m, X, R4, BF)
    def cadf(spec, body=None, depth=0):  # the Part's CAD face ids a pure faces region names (through named regions), else None
        if isinstance(spec, str): return cadf(SU["regions"][spec], body, depth + 1) if spec in (SU.get("regions") or {}) and depth < 20 else None
        if not isinstance(spec, dict) or "faces" not in spec or (spec.get("body", body) or "PART") != "PART": return None
        return {int(x) for x in spec["faces"]}
    def LFc(m, spec):  # LF, but a faces region loads only the element faces meshed on its CAD faces. A mesh face of a narrow
        cf = cadf(spec)   # neighbour face whose 3 corners all sit on the region's edges is in the node mask too (7% extra area on the jacket)
        for k, abc, sel, p0, p1, p2, v_ in LF(m):
            if cf is not None and len(sel):
                keep = np.fromiter((Z.fid.get(tuple(sorted(int(n_) for n_ in conn[e, list(abc)])), -1) in cf for e in sel), bool, len(sel))
                if keep.any(): sel, p0, p1, p2, v_ = sel[keep], p0[keep], p1[keep], p2[keep], v_[keep]
            yield k, abc, sel, p0, p1, p2, v_
    def rcen(m):  # area-weighted centroid of the region's outer faces (the "region centroid" get_workflow names); node mean if it has no whole face
        A_, S_ = 0.0, np.zeros(3)
        for _k, _abc, _sel, p0, p1, p2, v_ in LF(m):
            a_ = np.linalg.norm(v_, axis=1); A_ += float(a_.sum()); S_ += (a_[:, None] * (p0 + p1 + p2) / 3).sum(0)
        return S_ / A_ if A_ > 0 else X[m].mean(0)
    rbc = {}  # the force rigid body's reference point per region
    def newn(c):  # a reference node; with connections the ids come from the one counter in cx
        nonlocal nid
        if cx: return cx.new(c)
        extra.append((nid, c)); nid += 1; return nid - 1
    AN = SU.get("analysis", "static"); stp = SU.get("steps") or [{"name": "static", "loads": SU.get("loads", [])}]
    if AN == "modal": stp = [{"name": "modal", "loads": []}]
    bolted = AN == "static" and any(c["type"] == "bolt" for c in cn)
    if AN == "static" and rfm.any() and not cyl_: sets["EQ_RF"] = used[rfm.any(1)]  # cyl bcs report reactions in their local system: no equilibrium check then
    elif AN == "static" and cyl_: log("mesh", f"[{tag}] note: a cyl bc reports reactions in its local system, so the equilibrium check is skipped for this model")
    eq, eqg = {}, {}  # step -> [applied force, applied moment about the origin]; step -> gross applied force (sum of |F|), the scale of a self-balanced load
    def ea(st, F, pt, Mo=(0, 0, 0), g=None):  # g: gross force of a load summed before ea (pressure, centrifugal), else |F|
        e_ = eq.setdefault(st["name"], [np.zeros(3), np.zeros(3)]); F = np.asarray(F, float); e_[0] += F; e_[1] += np.cross(pt, F) + np.asarray(Mo, float)
        eqg[st["name"]] = eqg.get(st["name"], 0.0) + (float(np.linalg.norm(F)) if g is None else float(g))
    def eaN(st, acc):  # nodal forces {(node, dof): value}
        for (n_, d_), v in acc.items(): f_ = np.zeros(3); f_[d_ - 1] = v; ea(st, f_, X[row(n_)])
    if bolted: stp = [{"name": connections.PRE, "loads": []}] + stp  # bolts: the preload step comes first
    rbs, sl, remo = {}, [], {}  # remo: applied remote loads per connection name and step  # rigid body per force region; (CLOAD, DLOAD) lines per step
    for si, st in enumerate(stp):
        cl, dl = [], []
        for i, l in enumerate(st["loads"]):
            nm, m = nset(l["region"], f"LD{si}_{i}") if l["type"] != "centrifugal" else (None, None); ex_ = {"step": st["name"]} if SU.get("steps") else {}
            if l["type"] == "centrifugal":  # body force rho w^2 r_perp: ccx *DLOAD CENTRIF takes w^2 and the axis; the applied force and moment come from a 4-point rule per tet (exact for the quadratic r x f)
                w_ = l["omega_rad_s"] if "omega_rad_s" in l else l["rpm"] * np.pi / 30; ax_ = np.array(l["axis"], float); ax_ /= np.linalg.norm(ax_); c_ = np.array(l.get("center", [0, 0, 0]), float)
                dl.append(f"{l['body'] if l.get('body') and len(brow) > 1 else 'EALL'}, CENTRIF, {w_ * w_:.9g}, " + ", ".join(f"{v:.9g}" for v in (*c_, *ax_)))  # the body's elset exists only in a multi-body model
                rho_ = np.zeros(len(conn))
                for n_, m_ in mats: rho_[bel[n_][0]:bel[n_][1]] = m_.get("density_t_mm3", 0.0)
                if l.get("body"): rho_[:bel[l["body"]][0]] = 0; rho_[bel[l["body"]][1]:] = 0
                Pt = X[row(conn[:, :4])]; Vt = np.abs(np.einsum("ni,ni->n", Pt[:, 1] - Pt[:, 0], np.cross(Pt[:, 2] - Pt[:, 0], Pt[:, 3] - Pt[:, 0]))) / 6; Fc_, Mc_, g_c = np.zeros(3), np.zeros(3), 0.0
                for q_ in np.where(np.eye(4) > 0, .5854101966, .1381966011):  # barycentric points of the 4-point rule
                    pq_ = np.einsum("j,njk->nk", q_, Pt); r_ = pq_ - c_; f_ = (rho_ * Vt / 4 * w_ * w_)[:, None] * (r_ - (r_ @ ax_)[:, None] * ax_); Fc_ += f_.sum(0); Mc_ += np.cross(pq_, f_).sum(0); g_c += float(np.linalg.norm(f_, axis=1).sum())
                ea(st, Fc_, np.zeros(3), Mc_, g_c)
                linfo.append({"type": "centrifugal", "omega_rad_s": float(w_), "axis": [float(v) for v in ax_], "center": [float(v) for v in c_], "body": l.get("body", "*"), "mass_t": float((rho_ * Vt).sum()), **ex_})
            elif l["type"] == "force":  # rigid body at the region centroid shares the force over the quadratic faces
                if nm not in rbs:
                    c = rcen(m); rbs[nm] = newn(c); newn(c); rbc[nm] = c
                    rb.append(f"*RIGID BODY, NSET={nm}, REF NODE={rbs[nm]}, ROT NODE={rbs[nm]+1}")
                    if cx: cx.block(m)
                cl += [f"{rbs[nm]}, {d+1}, {f}" for d, f in enumerate(l["vector"]) if f]
                ea(st, l["vector"], rbc[nm])
                linfo.append({"type": "force", "region": nm, "nodes": int(m.sum()), "vector": l["vector"], **ex_})
            elif l["type"] == "distributed":  # uniform traction, deformable (no rigid body): face share by area, all on the
                fa = []                       # 3 midside nodes (consistent loads of a tri6 under uniform traction: corners 0, midsides 1/3)
                for k, (a, b, c), sel, p0, p1, p2, v_ in LFc(m, l["region"]):
                    A = np.linalg.norm(v_, axis=1)
                    fa += [(conn[e, MIDx[tuple(sorted(pq))]], ar) for e, ar in zip(sel, A) for pq in ((a, b), (b, c), (a, c))]
                if not fa: die(5, "setup", f"[{tag}] distributed load region {nm} has no element faces with all 3 corner nodes inside")
                tot, acc = sum(ar for _, ar in fa) / 3, {}
                for n_, ar in fa:
                    for d_, f in enumerate(l["vector"]): acc[(int(n_), d_ + 1)] = acc.get((int(n_), d_ + 1), 0.0) + f * ar / 3 / tot
                cl += [f"{n_}, {d_}, {v:.9g}" for (n_, d_), v in acc.items() if v]; eaN(st, acc)
                linfo.append({"type": "distributed", "region": nm, "faces": len(fa) // 3, "area_mm2": tot, "vector": l["vector"], **ex_})
            elif l["type"] == "remote" and not any(l.get("force", [0, 0, 0])) and not any(l.get("moment", [0, 0, 0])):  # zero remote load = none (a case where this load is absent)
                linfo.append({"type": "remote", "region": nm, "force": [0, 0, 0], "moment": [0, 0, 0], "at": l.get("at"), "skipped": "zero", **ex_})
            elif l["type"] == "remote":  # force + moment at a reference point, spread over the region (distributing) or through a rigid body (kinematic)
                f_, mo = l.get("force", [0, 0, 0]), l.get("moment", [0, 0, 0])
                try: r_ = cx.remote(l.get("name", nm), m, l.get("at"), l.get("coupling", "distributing"), range(1, 7))  # all six dofs coupled so u/rot report every component (a zero force component is still a displacement)
                except ValueError as ex_: die(5, "setup", f"[{tag}] {ex_}")
                cl += [f"{r_['R']}, {d+1}, {v:.9g}" for d, v in enumerate(f_) if v] + [f"{r_['Q']}, {d+1}, {v:.9g}" for d, v in enumerate(mo) if v]
                remo.setdefault(l.get("name", nm), {})[st["name"]] = {"force": list(f_), "moment": list(mo), "at": [round(float(x), 6) for x in r_["at"]]}
                ea(st, f_, r_["at"], mo)
                linfo.append({"type": "remote", "region": nm, "force": f_, "moment": mo, "at": [round(float(x), 6) for x in r_["at"]], "coupling": r_["kind"], **ex_})
            elif l["type"] == "bearing" and not np.any(l["force"]):  # zero bearing load (e.g. fatigue "rest" step) = no load; no direction to pick faces by
                linfo.append({"type": "bearing", "region": nm, "faces": 0, "force": l["force"], **ex_})
            elif l["type"] == "bearing":  # Ansys Bearing Load: on faces whose outward normal n opposes the force direction d, traction (F / A_proj) |n.d| d per unit area, A_proj = sum A |n.d| (normal p cos^2 + shear p sin cos)
                F_ = np.array(l["force"], float); Fh = F_ / np.linalg.norm(F_); fa = []
                for k, (a, b, c), sel, p0, p1, p2, v_ in LFc(m, l["region"]):  # v_: outward area vector
                    A_ = np.linalg.norm(v_, axis=1); n_ = v_ / A_[:, None]; w_ = np.maximum(0.0, -(n_ @ Fh))  # contact side: outward normal against the force
                    fa += [(conn[e, MIDx[tuple(sorted(pq))]], Fh * w_[i] * A_[i] / 3, w_[i] * A_[i]) for i, e in enumerate(sel) for pq in ((a, b), (b, c), (a, c)) if w_[i] > 0]
                if not fa: die(5, "setup", f"[{tag}] bearing load region {nm} has no loaded faces")
                sc, acc = np.linalg.norm(F_) / (sum(w2 for _, _, w2 in fa) / 3), {}
                for n_, fv, _ in fa:
                    for d_ in range(3): acc[(int(n_), d_ + 1)] = acc.get((int(n_), d_ + 1), 0.0) + sc * fv[d_]
                cl += [f"{n_}, {d_}, {v:.9g}" for (n_, d_), v in acc.items() if v]; eaN(st, acc)
                linfo.append({"type": "bearing", "region": nm, "faces": len(fa) // 3, "force": l["force"], **ex_})
            else:
                n, area = 0, 0.0
                for k, (a, b, c), sel, p0, p1, p2, v_ in LFc(m, l["region"]):
                    dl += [f"{e+1}, P{k}, {l['p_MPa']}" for e in sel]; n += len(sel)
                    v_ = -v_  # inward area vector
                    if len(sel):
                        md = lambda i_, j_: X[row(conn[sel, MIDx[(min(i_, j_), max(i_, j_))]])]
                        Fc, Mc = tri6(np.stack([p0, p1, p2, md(a, b), md(b, c), md(a, c)], 1)); sg = np.sign((Fc * v_).sum(1))[:, None]  # curved faces: the straight facets of the check would be off by O(h^2)
                        ea(st, l["p_MPa"] * (sg * Fc).sum(0), np.zeros(3), l["p_MPa"] * (sg * Mc).sum(0), abs(l["p_MPa"]) * float(np.linalg.norm(Fc, axis=1).sum())); area += float(np.linalg.norm(Fc, axis=1).sum())  # same curved integration as the force, so area x p = |F| on a flat face
                if not n: die(5, "setup", f"[{tag}] pressure region {nm} has no element faces with all 3 corner nodes inside")
                log("mesh", f"[{tag}] pressure on {nm}" + (f" (step {st['name']})" if SU.get("steps") else "") + f": {n} faces, area {area:.4g} mm2")  # one line per step that loads it
                linfo.append({"type": "pressure", "region": nm, "faces": n, "area_mm2": area, **ex_})
        sl.append((cl, dl))
    Z.cn, Z.cbc, Z.cx, Z.rfm, Z.AN, Z.stp, Z.bolted, Z.eq, Z.rbs, Z.sl, Z.remo, Z.eqg = cn, cbc, cx, rfm, AN, stp, bolted, eq, rbs, sl, remo, eqg
    Z.eq_skip = "a cyl bc reports its reactions in its local system, so the equilibrium check is skipped for this model" if AN == "static" and cyl_ else None  # no partial sum (support/coupling reactions only) is reported as a residual

def level_connections(SU, tag, Z):
    used, mats, brow, bmask, bodyof, rm, nset, sets, extra, bc, cn, cbc, cx, rfm, AN, bolted, sl, diag = Z.used, Z.mats, Z.brow, Z.bmask, Z.bodyof, Z.rm, Z.nset, Z.sets, Z.extra, Z.bc, Z.cn, Z.cbc, Z.cx, Z.rfm, Z.AN, Z.bolted, Z.sl, Z.diag
    free, nl = [], False  # nl: contact makes the steps nonlinear
    if cx:
        def creg(c_, k):
            m_ = rm(c_[k])
            if not m_.any(): die(5, "setup", f"[{tag}] connection {c_['name']}: region {c_[k]!r} has no nodes")
            return m_
        hsz0 = lambda n_: SU["mesh"]["size_mm"] * next((mp.get("mesh_scale", 1.0) for mp in SU.get("mating_parts", []) if mp["name"] == n_), 1.0)  # coarse size on both levels: a 1/h penalty made the fine contact 1.5x stiffer and it diverged where coarse converged (loop-21)
        try:
            for i, b in cbc: nm, m_ = nset(b["region"], f"BC{i}"); cx.support(b.get("name", nm), m_, b["dofs"], b.get("at"), b["coupling"])
            for c_ in cn:
                t_, nm = c_["type"], c_["name"]
                if t_ == "bonded": cx.tie(nm, creg(c_, "a"), creg(c_, "b"), c_.get("tol_mm", 0.05), c_["a"], c_["b"])
                elif t_ == "contact":  # penalty slope default 30 E/h (E of the softer body, h the smaller coarse-level mesh size of the two bodies, the same on both levels): a node spring ~10x the element under it (Abaqus-like); 100 E/h (~30x) threw a 23 kN residual when one node closed and loop-23 diverged; 5 E/h converged but its overclosure p h/(5 E) cost 7% on the 2-element stacked-block benchmark (error ~0.37/c there)
                    ma, mb = creg(c_, "a"), creg(c_, "b"); ba, bb = bodyof(ma), bodyof(mb); Em = lambda n_: dict(mats)[n_]["E_MPa"]
                    K = c_.get("stiffness") or 30 * min(Em(ba), Em(bb)) / min(hsz0(ba), hsz0(bb)); mu = c_.get("friction", 0.0)
                    cx.contact(nm, ma, mb, K, mu, 0.01 * K, ba, bb, c_["a"], c_["b"], c_.get("adjust", True)); nl = True
                elif t_ == "bolt": cx.bolt(nm, creg(c_, "head"), creg(c_, "thread"), c_["d_mm"], c_.get("E_MPa", 200000.0), c_["preload_N"])
                elif t_ == "pin": cx.pin(nm, creg(c_, "a"), creg(c_, "b"), c_["dofs"], c_.get("k_N_per_mm"))
            if AN in ("static", "buckle") and len(brow) > 1:  # loop-15/17/18/20 (a buckle run solves a free body to garbage factors instead of stopping): a body reached only by contact pairs or pins has a free rigid-body mode until contact closes, and ccx then diverges with no cause named
                anch = {n_ for n_, (r0, r1) in brow.items() if rfm[r0:r1].any()} | {bodyof(nset(b["region"], f"BC{i}")[1]) for i, b in cbc}; link = lambda c_, k: bodyof(creg(c_, k))
                pinpts = {}  # body pair -> the points where a pin ties all three translations (each pin acts at one point, connections.pin)
                for c_ in cn:
                    if c_["type"] == "pin" and set(c_["dofs"]) == {1, 2, 3}:
                        ma_, mb_ = creg(c_, "a"), creg(c_, "b")
                        pinpts.setdefault((link(c_, "a"), link(c_, "b")), []).append((Z.X[ma_].mean(0) + Z.X[mb_].mean(0)) / 2)
                # three or more such pins at non-collinear points hold all six rigid-body modes, like a bonded tie
                held_pins = {k_ for k_, p_ in pinpts.items() if k_[0] != k_[1] and len(p_) >= 3 and np.linalg.matrix_rank(np.array(p_) - np.mean(p_, 0), tol=1e-3 * diag) >= 2}
                for _ in brow:  # a bonded tie, a bolt, three non-collinear pins or a body-attached remote support passes the anchor on
                    for c_ in cn:
                        pr = (link(c_, "a"), link(c_, "b")) if c_["type"] == "bonded" or (c_["type"] == "pin" and (link(c_, "a"), link(c_, "b")) in held_pins) else (link(c_, "head"), link(c_, "thread")) if c_["type"] == "bolt" else None
                        if pr and (pr[0] in anch) != (pr[1] in anch): anch |= set(pr)
                free = [n_ for n_ in brow if n_ not in anch]
                for fb_ in free:  # a free body whose only links are contact pairs that start apart can never be held: ccx cuts back until it gives up
                    lk_ = [c_ for c_ in cn if c_["type"] in ("contact", "pin") if fb_ in (link(c_, "a"), link(c_, "b"))]  # type first: a bolt has head/thread, not a/b
                    if lk_ and all(c_["type"] == "contact" for c_ in lk_):
                        from scipy.spatial import cKDTree
                        gp_ = [(c_["name"], float(cKDTree(Z.X[creg(c_, "b")]).query(Z.X[creg(c_, "a")])[0].min())) for c_ in lk_]
                        if min(g_ for _, g_ in gp_) > 0.1:
                            die(5, "setup", f"[{tag}] body {fb_} has no support, bonded tie, bolt or pins to a held body and its contact region(s) start apart: " + ", ".join(f"{n_} a/b {g_:.3g} mm apart" for n_, g_ in gp_)
                                + ". The contact can never close under load, so the solve cannot converge. Pick faces that touch (inspect_part lists each body's faces), add a support, or use a bonded, bolt or pin connection")
                for f_ in plausibility(diag, free=free): log("fea", f"[{tag}] WARNING: {f_['msg']}")  # logged now (before ccx runs); the end-of-level list repeats the flag without logging it again
            for n_ in cx.notes: log("fea", f"[{tag}] {n_}")
            cx.finish()
        except ValueError as ex_: die(5, "setup", f"[{tag}] {ex_}")
        cts = [it for it in cx.items if it["type"] == "contact"]  # free body of a contact: the slave body (else the master) if it has no other contact pair
        for it in cts:
            for b_ in (it["sb"], it["mb"]):
                if sum(b_ in (o["sb"], o["mb"]) for o in cts) == 1: it["fb"] = b_; break
        # node sets of both bodies of every contact: the slave side (so the free body) follows each level's mesh, and the [mesh] line
        # lists the same BODY_ sets at every level; only the free body's set gets a *NODE PRINT
        for b_ in dict.fromkeys(b2 for it in cts for b2 in (it["sb"], it["mb"])): sets[f"BODY_{b_}"] = used[bmask(b_)]
        extra += cx.extra; sets.update(cx.sets); bc += cx.bc
        if bolted: sl[0] = (cx.pre, [])
        log("mesh", f"[{tag}] connections: " + ", ".join([f"{c_['name']} ({c_['type']})" for c_ in cn] + [f"{i_['name']} ({i_['type']})" for i_ in cx.items if i_["type"] in ("remote", "support")]) + f"; {len(cx.lines)} model lines")
        if cx.gnd and "EQ_RF" in sets: log("mesh", f"[{tag}] warning: {len(cx.gnd)} bc-held nodes are also in connection or coupling regions; the force they carry to ground is missing from the reactions, so the equilibrium check shows a residual. Trim those regions off the support")
    Z.nl, Z.free = nl, free

def level_deck(SU, tag, Z):
    used, X, conn, row, fid, brow, bel, mats, sets, extra, tr, bc, rb, cx, AN, stp, sl, rbs, nl, bolted = Z.used, Z.X, Z.conn, Z.row, Z.fid, Z.brow, Z.bel, Z.mats, Z.sets, Z.extra, Z.tr, Z.bc, Z.rb, Z.cx, Z.AN, Z.stp, Z.sl, Z.rbs, Z.nl, Z.bolted
    os.makedirs(path("mesh"), exist_ok=True)
    cc = conn.copy()
    if not Z.sh: cc[:, [8, 9]] = cc[:, [9, 8]]  # gmsh tet10 vs C3D10 midside order
    with open(path("mesh", f"part-{tag}.inp"), "w", encoding="utf-8") as f:
        f.write("*NODE\n")
        f.write("".join(["%d, %.9g, %.9g, %.9g\n" % (n, *c) for n, c in zip(used.tolist(), X.tolist())]))  # same text as the f-string, 3x faster
        for n, c in extra: f.write(f"{n}, {c[0]:.9g}, {c[1]:.9g}, {c[2]:.9g}\n")
        f.write(f"*ELEMENT, TYPE={'S6' if Z.sh else 'C3D10'}, ELSET=EALL\n")  # S6 takes the gmsh tri6 order as is
        f.write("".join([("%d, %d, %d, %d, %d, %d, %d\n" if Z.sh else "%d, %d, %d, %d, %d, %d, %d, %d, %d,\n%d, %d\n") % tuple(r) for r in np.column_stack([np.arange(1, len(cc) + 1), cc]).tolist()]))
        if len(brow) > 1:
            for nm, (e0, e1) in bel.items(): f.write(f"*ELSET, ELSET={nm}, GENERATE\n{e0+1}, {e1}\n")
        if cx:
            for typ, nm, els in cx.sel:  # spring elements (bolts, bushings) in later *ELEMENT blocks: the first block stays the C3D10 one
                f.write(f"*ELEMENT, TYPE={typ}, ELSET={nm}\n" + "".join(f"{e}, {a}, {b}\n" for e, a, b in els))
        for name, ns in sets.items():
            f.write(f"*NSET, NSET={name}\n")
            for i in range(0, len(ns), 8): f.write(", ".join(map(str, ns[i:i+8])) + ",\n")
    # boundary triangles: tet faces that appear once, outward oriented, with the CAD face they lie on
    if Z.sh: T = conn[:, :3]  # shell: the elements are the surface (winding = the +normal side, into the material)
    else:
        if getattr(Z, "bf", None) is not None:
            bf_el, bf_k, T, _ = Z.bf; T = T.copy()
            Op_ix = conn[bf_el, np.array(OPP)[bf_k]]
        else:
            Fo = np.concatenate([conn[:, list(f)] for f in FACES]); Op = np.concatenate([conn[:, o] for o in OPP])
            Fs = np.sort(Fo, axis=1).astype(np.int64)
            if Fs.max() < 1 << 21: _, ix, cnt = np.unique((Fs[:, 0] << 42) | (Fs[:, 1] << 21) | Fs[:, 2], return_index=True, return_counts=True)  # one packed int64 key per face: same order and first indices as unique(axis=0), without the structured sort
            else: _, ix, cnt = np.unique(Fs, axis=0, return_index=True, return_counts=True)
            ix = ix[cnt == 1]; T = Fo[ix]; Op_ix = Op[ix]
        p0, p1, p2, pd = X[row(T[:, 0])], X[row(T[:, 1])], X[row(T[:, 2])], X[row(Op_ix)]
        fl = (np.cross(p1 - p0, p2 - p0) * (pd - p0)).sum(1) > 0; T[fl, 1], T[fl, 2] = T[fl, 2].copy(), T[fl, 1].copy()
    tr_ = [[*t, fid.get(tuple(sorted(t)), -1)] for t in T.tolist()]
    Z.cc, Z.surf_tris = cc, np.array(tr_, dtype=np.int64).reshape(-1, 4) if tr_ else np.empty((0, 4), np.int64)
    with open(path("mesh", f"surface-{tag}.json"), "w", encoding="utf-8") as f: f.write('{\n  "tris": [\n' + ",\n".join(["    [\n      %d,\n      %d,\n      %d,\n      %d\n    ]" % tuple(t) for t in tr_]) + "\n  ]\n}" if tr_ else '{\n  "tris": []\n}')  # json.dump(indent=2) byte for byte, minus its pure-Python encoder
    log("mesh", f"[{tag}] {len(used)} nodes, {len(conn)} {'S6' if Z.sh else 'C3D10'} elements, {len(T)} boundary triangles, " + " ".join(f"{k}={len(v)}" for k, v in sets.items()))

    d = path("fea", tag); os.makedirs(d, exist_ok=True)
    for stale_ in ("fatigue.json", "fdm.json"):  # node ids of an earlier mesh; viz.py would map them onto this one (fdm.json)
        if os.path.exists(os.path.join(d, stale_)): os.remove(os.path.join(d, stale_))
    if os.path.exists(path("fea", tag, "job.frd")): os.remove(path("fea", tag, "job.frd"))
    aC, aD = any(c for c, _ in sl), any(d_ for _, d_ in sl); new = ", OP=NEW" if len(sl) > 1 else ""
    def loadlines(cl, dl):  # OP=NEW replaces the previous step's loads; a zero load stands in for "none"
        return [*([f"*CLOAD{new}", *(cl or [f"{next(iter(rbs.values()), int(used[0]))}, 1, 0"])] if aC else []), *([f"*DLOAD{new}", *(dl or ["1, P1, 0"])] if aD else [])]
    if AN == "modal": body = ["*STEP", "*FREQUENCY", str(SU["modes"]), "*NODE FILE", "U", "*END STEP"]
    elif AN == "buckle":
        sc = lambda ls: [", ".join([*x.split(", ")[:2], f"{float(x.split(', ')[2]) * Z.bs:.9g}"]) for x in ls]
        body = ["*STEP", "*BUCKLE", str(SU["buckle"]), *loadlines(sc(sl[0][0]), sc(sl[0][1])), "*NODE FILE", "U", "*END STEP"]  # ccx 2.20: loads go inside the single *BUCKLE step (a preceding *STATIC step gives garbage factors)
    else:
        pr = [f"*NODE PRINT, NSET={n_}, FREQUENCY=1000\nU" for n_ in cx.print_sets(("remote",))] + [f"*NODE PRINT, NSET={n_}, FREQUENCY=1000\nRF" for n_ in cx.print_sets()] + [f"*SECTION PRINT, SURFACE={it['surf']}, NAME=SP_{it['name']}\nSOF, SOM, SOAREA" for it in cx.items if it["type"] == "contact"] + (["*CONTACT PRINT, FREQUENCY=1000\nCSTR"] if any(it["type"] == "contact" for it in cx.items) else []) +[f"*NODE PRINT, NSET=BODY_{b_}, TOTALS=ONLY, FREQUENCY=1000\nRF" for b_ in dict.fromkeys(it["fb"] for it in cx.items if it.get("fb"))] if cx else []  # last increment of every step only
        if "EQ_RF" in sets: pr = pr + ["*NODE PRINT, NSET=EQ_RF, FREQUENCY=1000\nRF"]
        fq = ", FREQUENCY=1000" if cx else ""  # only the last increment of a step goes to the frd (one block per step, as without contact)
        body = [x for k_, (cl, dl) in enumerate(sl) for x in [("*STEP, INC=200" if nl else "*STEP"), "*STATIC", *(["0.1, 1., 1e-5, 0.5"] if nl else []), *(["*BOUNDARY, FIXED", *map("{}, 1, 1".format, cx.fixed)] if bolted and k_ == 1 else []),  # nonlinear steps start at 0.1 of the step and grow to at most 0.5 (min 1e-5): one full increment jumped a weak-spring cam 600 mm (loop-21) and diverged on loop-23's keyed shaft; max 1.0 diverged there too
                                                              *loadlines(cl, dl), *pr, "*NODE FILE" + fq, "U", "*EL FILE" + fq, "S", "*END STEP"]]
    mat = lambda n_, m_: ["*MATERIAL, NAME=" + ("MAT" if n_ == "PART" else "MAT_" + n_), "*ELASTIC", f"{m_['E_MPa']:.8g}, {m_['nu']:.8g}", *(["*DENSITY", f"{m_['density_t_mm3']:.8g}"] if m_.get("density_t_mm3") and (AN == "modal" or any(l_["type"] == "centrifugal" for st_ in stp for l_ in st_["loads"])) else [])]
    open(path("fea", tag, "job.inp"), "w", encoding="utf-8").write("\n".join([f"*INCLUDE, INPUT=../../mesh/part-{tag}.inp", *[x for n_, m_ in mats for x in mat(n_, m_)],
        *([f"*SHELL SECTION, ELSET=EALL, MATERIAL=MAT{', OFFSET=' + str(Z.off) if Z.off else ''}\n{Z.sh['thickness_mm']:.9g}"] if Z.sh else ["*SOLID SECTION, ELSET=EALL, MATERIAL=MAT"] if len(mats) == 1 else [f"*SOLID SECTION, ELSET={n_}, MATERIAL=" + ("MAT" if n_ == "PART" else "MAT_" + n_) for n_, _ in mats]),
        *(cx.lines if cx else []), *tr, "*BOUNDARY", *bc, *rb, *body, ""]))

def fit_size(ms, rf, limit, prev=None, margin=1.15):  # mesh.size_mm (rounded UP to 0.1 mm, always above ms) at which the FINE level, the one with the most nodes, holds under `limit` nodes with 15% margin, so one resubmit fits. Node count ~ h^-p: p from the two levels' counts when both are meshed (thin walls make it well under 3), else 2 (errs coarse when scaling down from an over-limit count); an unknown fine count is the coarse count x rf^p, the same p (rf^3 with p 2 doubled the advice).
    # prev = (fine element size, fine nodes) of an earlier finished run of this part: a measured point, so p comes from it and this run's count, and the size scales from the run that fitted (3.7 mm advised where 2.5 mm had run with 48% of the limit)
    nc, nf = NODES.get("coarse"), NODES.get("fine")
    p = min(3.0, max(1.5, math.log(nf / nc) / math.log(rf))) if nc and nf and nf > nc and rf > 1 else 2.0
    h, n = (ms / rf, nf) if nf else (ms, nc)  # this run's measured point: element size, nodes
    if prev and n and prev[0] > 0 and prev[1] > 0 and abs(math.log(prev[0] / h)) > 0.05 and (n > prev[1]) == (h < prev[0]):
        p = min(3.0, max(1.5, math.log(n / prev[1]) / math.log(prev[0] / h)))
        s = rf * prev[0] * (margin * prev[1] / limit) ** (1 / p)
    else:
        if not nf: nf = (nc or limit) * rf ** p
        s = ms * (margin * nf / limit) ** (1 / p)
    if margin <= 1: return s  # the estimated edge itself (cap_edge), unrounded
    return math.ceil(max(s, 1.05 * ms) * 10 - 1e-9) / 10
def prev_fine():  # (fine element size mm, fine nodes, size_mm) of this part's last finished run, set aside by submit_job, or None (results from older versions carry no mesh)
    for f_ in (path(".mcp", "prev-results.json"), path("results.json")):
        try:
            r_ = json.load(open(f_, encoding="utf-8")); m_ = r_.get("mesh") or {}; n_ = (r_.get("levels") or {}).get("fine", {}).get("nodes")
            if m_.get("size_mm") and n_: return (m_["size_mm"] / (m_.get("refine") or 1.5), int(n_), m_["size_mm"])
        except (OSError, ValueError, AttributeError, TypeError): pass
    return None
def prev_result():  # the last finished run of this part as {h: fine element size mm, nodes, size, stress: verdict stress MPa, umax, setup: hash of its setup apart from mesh}, from .mcp/prev-results.json (set aside at launch) or results.json; None when there is none
    for f_ in (path(".mcp", "prev-results.json"), path("results.json")):
        try:
            r_ = json.load(open(f_, encoding="utf-8")); m_ = r_.get("mesh") or {}; lf_ = (r_.get("levels") or {}).get("fine") or {}
            if m_.get("size_mm") and lf_.get("stress") is not None:
                return {"h": m_["size_mm"] / (m_.get("refine") or 1.5), "nodes": lf_.get("nodes"), "size": m_["size_mm"], "stress": lf_["stress"], "umax": (lf_.get("probes") or {}).get("u_max"), "setup": r_.get("setup_hash")}
        except (OSError, ValueError, AttributeError, TypeError): pass
    return None
def geom_sig():  # the shape a run solved, as cad/props.json's volume and bbox (4 significant figures): a rebuilt part (optimize_topology) differs, a re-export of the same STEP does not
    try: pj = dict(json.load(open(path("cad", "props.json"), encoding="utf-8")))
    except (OSError, ValueError, TypeError): return None
    r4 = lambda x: float(f"{x:.4g}") if isinstance(x, (int, float)) else None
    bb = pj.get("bbox") if isinstance(pj.get("bbox"), list) else []
    return [r4(pj.get("volume_mm3")), [r4(c_) for b_ in bb if isinstance(b_, list) for c_ in b_]]
def mesh_sens(h, s, u, prev):  # None, or the reason the run is not converged: the fine element size is within 15% of the previous run's, but its verdict stress or u_max differs by more than 10%, so the mesh is not resolved whatever the coarse-to-fine change says
    if not prev or abs(h / prev["h"] - 1) > 0.15: return None
    a_, b_ = [], []
    if s and prev.get("stress") and abs(s / prev["stress"] - 1) > 0.10: a_.append(f"{prev['stress']:.3g} MPa"); b_.append(f"{s:.3g} MPa")
    if u and prev.get("umax") and abs(u / prev["umax"] - 1) > 0.10: a_.append(f"u_max {prev['umax']:.3g} mm"); b_.append(f"u_max {u:.3g} mm")
    if not a_: return None
    return f"mesh sensitive: fine {prev['h']:.3g} mm gave {', '.join(a_)}, fine {h:.3g} mm gives {', '.join(b_)}"
def next_pass_nodes(co, fi, rf):  # fine-level nodes the next pass would mesh: nodes ~ h^-p with p from this pass's two levels (clamped 1.5..3), +15% margin
    nc, nf = co.get("nodes") or 0, fi.get("nodes") or 0
    p = min(max(math.log(nf / nc) / math.log(rf), 1.5), 3.0) if nc and nf > nc else 2.0
    return int(nf * rf ** p * 1.15)
def no_next_pass(npass, npass_max, ms, rf, co, fi, ch, tolc, prev, sk):  # (code, words) when the run must end unproven after this pass, else None. code: singular, stalled, pass_cap, node_limit
    h = ms / rf
    if ch:
        wk = max(ch, key=lambda k: abs(ch[k])); mag = abs(ch[wk])
        if prev and prev["worst"] == wk and mag >= 0.8 * prev["mag"]:  # a converging result loses at least a third of its change per refinement (rf 1.5, order 1 or more); one that does not is not an h-convergent value
            if wk == sk: return "singular", f"the peak stress keeps growing as the mesh is refined ({wk} changed {prev['mag']:.2f}%, then {mag:.1f}%): it is a singular point (a sharp corner, a support edge or a bolt head), which refining cannot fix. Round the corner or spread the load, or exclude that zone (the Exclude this zone button), then solve again"
            return "stalled", f"{wk} still changed {mag:.2f}% after the last refinement (it changed {prev['mag']:.2f}% before): it is not settling as the mesh is refined, so more passes would not prove it"
    if npass >= npass_max: return "pass_cap", f"the result still changed {max((abs(c) for c in ch.values()), default=0):.2f}% (limit {tolc}%) after {npass} passes, the last at element size {h:.3g} mm. Refine by hand (mesh.size_mm or mesh.local) or take the number as an estimate"
    cap, nxt = int(os.environ.get("MAX_NODES") or 0), next_pass_nodes(co, fi, rf)
    if cap and nxt > cap: return "node_limit", f"the next pass (element size {h / rf:.3g} mm) would need about {nxt:,} nodes, over the node limit of {cap:,}"
    tot = mem_total(); per = (PEAK[0] / fi["nodes"]) if PEAK[0] and fi.get("nodes") else 40e3
    if tot and nxt * per > 0.9 * tot: return "node_limit", f"the next pass (element size {h / rf:.3g} mm) would need about {nxt:,} nodes, more than this computer's memory holds"
    return None
def sizes(ms, rf):  # (size for the node cap, size for the machine's RAM): the RAM one never asks for a coarser mesh than a size that already ran on this part (the 40 kB/node estimate is conservative, and that run proved it fits)
    cap, total, pv = int(os.environ.get("MAX_NODES") or 0), mem_total(), prev_fine()
    sc = fit_size(ms, rf, cap, pv and pv[:2]) if cap else None
    sr = fit_size(ms, rf, total / 40e3, pv and pv[:2]) if total else None
    if sr: sr = math.ceil(sr * 2 - 1e-9) / 2  # the RAM size rounds up to 0.5 mm
    if sr and pv: sr = min(sr, max(pv[2], ms))  # never coarser than a size that already ran on this part, nor than the current one
    return sc, sr
def ram_capped(ms, rf):  # True when the RAM size is only the size that already ran here (the estimate alone wants a coarser mesh), so no message claims it fits the estimate
    total, pv = mem_total(), prev_fine()
    if not (total and pv): return False
    s0 = math.ceil(fit_size(ms, rf, total / 40e3, pv[:2]) * 2 - 1e-9) / 2
    return s0 > sizes(ms, rf)[1] + 1e-9
def memsafe(ms, rf):  # the one memory-safe mesh.size_mm, shared by the memory warning and the node-limit refusal (it names the RAM size, so both messages of a run say the same number)
    return sizes(ms, rf)[1] or ms
def mem_at_risk(need, total, pv, n):  # the memory warning fires when the estimate exceeds the machine's total RAM, unless a run of at least n fine nodes already finished (pv = prev_fine())
    return bool(total) and need > total and not (bool(pv) and n <= pv[1])
def coarser_advice(sg, ms, pv):  # the memory warning's fix: a bigger mesh.size_mm when the RAM size is coarser than the current one, else the other knobs
    return f"raise mesh.size_mm to {sg:.1f} mm (or lower mesh.curvature_pts)" if sg > ms + 1e-9 else f"coarsen mesh.local sizes or lower mesh.curvature_pts (a coarser mesh.size_mm is not suggested: {pv[2] if pv else ms:g} mm already ran on this part)"
def prev_peak():  # bytes per fine-level node that ccx really used on this part's last finished run (results.json mesh.ccx_peak_bytes), or None
    for f_ in (path(".mcp", "prev-results.json"), path("results.json")):
        try:
            r_ = json.load(open(f_, encoding="utf-8")); pk = (r_.get("mesh") or {}).get("ccx_peak_bytes"); n_ = (r_.get("levels") or {}).get("fine", {}).get("nodes")
            if pk and n_: return pk / n_
        except (OSError, ValueError, AttributeError, TypeError): pass
    return None
def suggest(ms, rf):  # the one size every message of a run names: enough for the node cap and for the machine's RAM (ccx estimate), whichever needs the coarser mesh
    l_ = [x for x in sizes(ms, rf) if x]
    return max(l_) if l_ else math.ceil(13 * ms) / 10
def cap_edge(ms, rf):  # the size the node-count estimate puts AT the node limit (no margin), so the refusal never calls its margin size "the smallest"
    cap = int(os.environ.get("MAX_NODES") or 0); pv = prev_fine()
    return fit_size(ms, rf, cap, pv and pv[:2], margin=1.0) if cap else None
def capfit(sc, ms, rf):  # the node-limit size explained: it carries a 15% margin over an estimate, so a finer size near the estimated edge may fit too
    e = cap_edge(ms, rf)
    return f"{sc:.1f} mm keeps the fine level, which has the most nodes, under the node limit with a 15% margin" + (f" (node counts are estimated from this run: the limit itself falls near {e:.1f} mm, so a size down to that may fit too)" if e and e < sc - 0.05 else "")
def capwhy(ms, rf):  # why the node-limit refusal names its size: the node limit alone, or this server's memory too
    sc, sr = sizes(ms, rf)[0], memsafe(ms, rf)
    if sc and sr and sr > sc and ram_capped(ms, rf): return f"use {sr:.1f} mm, the size that already ran on this part: {capfit(sc, ms, rf)}; this server's memory estimate is above its RAM even at that size, but that run finished"  # one size to use, the other explained
    if sc and sr and sr > sc: return f"use {sr:.1f} mm: {capfit(sc, ms, rf)}, but only {sr:.1f} mm also keeps it within this server's memory estimate" + (", and that size already ran on this part" if prev_fine() and abs(prev_fine()[2] - sr) < 1e-9 else "" if prev_peak() else f". That estimate is a conservative bound (40 kB per node, not yet measured on this part; ccx often needs much less), so {sr:.1f} mm is the safe choice and any size from {sc:.1f} to {sr:.1f} mm will likely run too")  # one size to use; an unmeasured estimate is called a bound, and the finer sizes are not ruled out
    return capfit(sc, ms, rf) if sc else "keeps the fine level, which has the most nodes, under the limit with margin"
def local_line(SU, rf):  # local sizing in the report's mesh line, so two runs that differ only there read apart
    lo = [f"{l['size_mm']:g} mm coarse / {l['size_mm'] / rf:.3g} mm fine on " + (f"faces {', '.join(map(str, l['faces']))}" if l.get("faces") else "a box")
          for l in (SU.get("mesh") or {}).get("local") or [] if isinstance(l, dict) and isinstance(l.get("size_mm"), (int, float)) and not l.get("auto")]
    na = sum(1 for l in (SU.get("mesh") or {}).get("local") or [] if isinstance(l, dict) and l.get("auto"))
    lo += [f"{na} automatic refinement box{'es' if na > 1 else ''}"] if na else []
    return f"; local sizing {'; '.join(lo)}" if lo else ""
def model_lines(SU):  # what the result rests on, in the written report (the deliverable): material, supports, loads, mating parts
    w_ = lambda v: v if isinstance(v, str) else rlabel(v) if isinstance(v, dict) and isinstance(v.get("faces"), list) else json.dumps(v, separators=(", ", ": "))  # a face region reads "Face 6", not JSON
    m_ = SU.get("material") or {}
    mat_extra = f", density {m_['density_t_mm3']:g} t/mm3" if SU.get("analysis") == "modal" and m_.get("density_t_mm3") else (f", yield {m_['yield_MPa']} MPa" if m_.get("yield_MPa") else "")  # a modal run rests on density, not yield
    o = [f"Material: {m_.get('name') or 'unnamed'} (E {m_.get('E_MPa')} MPa, nu {m_.get('nu')}" + mat_extra + ")."]
    dw = lambda d: ", ".join("xyz"[k - 1] if k <= 3 else "r" + "xyz"[k - 4] for k in d if isinstance(k, int) and 1 <= k <= 6)
    cw = lambda d: ", ".join(("radial", "tangential", "axial")[k - 1] for k in d if isinstance(k, int) and 1 <= k <= 3)  # a cyl bc: dof 1 radial, 2 tangential, 3 axial
    cyl_ = lambda c: f"cylindrical about {c.get('axis')} through {w_(c.get('center'))}" if isinstance(c, dict) else w_(c)
    bcs = [f"{(b.get('name') + ' on ') if b.get('name') else ''}{w_(b.get('region'))}" + (f" held {cw(b['dofs'])}" if b.get("dofs") and b.get("cyl") else f" held in {dw(b['dofs'])}" if b.get("dofs") else "")
           + (f" ({cyl_(b['cyl'])})" if b.get("cyl") else "") + "".join(f", {k} {w_(v)}" for k, v in b.items() if k in BC_KEYS and k not in ("name", "region", "dofs", "cyl")) for b in SU.get("bcs") or []]
    if bcs: o.append("Supports: " + "; ".join(bcs) + ".")
    ld = lambda l, st=None: (f"[{st}] " if st else "") + f"{l.get('type', 'load')}{(' ' + l['name']) if l.get('name') else ''} on {w_(l.get('region')) if 'region' in l else 'every element'}" + "".join(f", {k} {w_(v)}{' N' if k == 'force' or (k == 'vector' and l.get('type') in ('force', 'distributed', 'remote', 'bearing')) else ' N mm' if k == 'moment' else ''}" for k, v in l.items() if k in LOAD_KEYS.get(l.get("type"), ()))  # echo only the keys this load type reads, never an unread key such as "magnitude"
    lds = [ld(l) for l in SU.get("loads") or []] + [ld(l, st.get("name")) for st in SU.get("steps") or [] for l in st.get("loads") or []]
    if lds: o.append("Loads: " + "; ".join(lds) + ".")
    mps = [f"{mp.get('name')} ({(mp.get('material') or {}).get('name') or 'material E ' + str((mp.get('material') or {}).get('E_MPa'))})" for mp in SU.get("mating_parts") or []]
    if mps: o.append("Mating parts: " + ", ".join(mps) + ".")
    return o
def thin_note(ms):  # the node-limit refusal's thin-wall advice made concrete: the thinnest wall the DFM check measured (dfm.json), and whether half of it can fit any node limit
    w = dfm_thinnest()
    if w is None: return ". A wall far thinner than the rest (a sliver) cannot be meshed under this limit at all: thicken or remove it in CAD (the DFM check finds the thinnest wall and where it is)"
    t = w["value"]; pt = (w.get("where") or {}).get("point")
    at = f" at {[round(x, 1) for x in pt]} mm" if pt else ""
    if t / 2 < ms / 10: return f". The DFM check measured a wall of {t:g} mm{at}: half of it ({t / 2:.3g} mm) is under a tenth of mesh.size_mm, so no local size there fits this limit; thicken or remove that sliver in CAD, then solve again"
    return f". The DFM check measured the thinnest wall at {t:g} mm{at}: put mesh.local there (a box around that point) at about {t / 2:.3g} mm"

def cap_check(tag, n, SU):
    NODES[tag] = n
    cap = int(os.environ.get("MAX_NODES") or 0)  # node cap per mesh level (MAX_NODES); unset or 0 = no cap
    ms, rf = SU["mesh"]["size_mm"], SU["mesh"].get("refine", 1.5)
    if cap and n > cap: die(5, "mesh", f"[{tag}] NODE_LIMIT level={tag} nodes={n} cap={cap} size_mm={suggest(ms, rf):.1f} lo_mm={(sizes(ms, rf)[0] or suggest(ms, rf)):.1f}: the {tag} mesh at mesh.size_mm {ms:g} mm has {n} nodes, over the node limit of {cap} (checked right after meshing, before any solve): raise mesh.size_mm to {suggest(ms, rf):.1f} mm ({capwhy(ms, rf)}), or lower mesh.refine or mesh.curvature_pts. On a thin-walled part a size above the wall thickness leaves under 2 elements across the wall and curved tet10 elements invert: then coarsen the rest but keep mesh.local on the thin-wall faces at about half the wall thickness, if that still fits the limit{thin_note(ms)}")  # no agent tool named (the console Activity log shows this line too); NODE_LIMIT fields: the console reads them (server.py), not the words
    if tag in MESHED: MESHED[tag].set()
def ccx_wait(pr_, tag, out_f, nodes, tick_):
    """Waits for ccx. Each second its phases are read into the progress file (solve_progress); each minute tick_() runs. Past RUN_LIMIT_S
    since T0 it is killed, reaped, and RunLimitHit raised (the rule of contract.wait_limited, which reads pipes this cannot)."""
    last = time.time()
    while True:
        try: pr_.wait(timeout=1); return
        except subprocess.TimeoutExpired: pass
        if time.time() - T0[0] >= RUN_LIMIT_S: pr_.kill(); pr_.wait(); raise RunLimitHit()
        solve_progress(tag, out_f, nodes)
        if time.time() - last >= 60: last = time.time(); tick_()
def ccx_output(out_f, err_f):  # ccx's stdout and stderr text; the two files are removed
    texts = []
    for f in (out_f, err_f):
        try: texts.append(open(f, encoding="utf-8", errors="replace").read())
        except OSError: texts.append("")
        try: os.remove(f)
        except OSError: pass
    return texts[0], texts[1]
def level_solve(tag, size, Z, rf=1.5):
    used, cx = Z.used, Z.cx
    d = path("fea", tag)
    cap, ms = int(os.environ.get("MAX_NODES") or 0), size * rf if tag == "fine" else size
    if tag == "coarse" and FULL[0] and cap and len(used) * rf ** 3 > 0.8 * cap and not MESHED["fine"].is_set():  # the fine level may be over the cap: wait for its count before spending a coarse solve
        log("mesh", f"[{tag}] waiting for the fine mesh node count before solving (the fine level may be over the limit of {cap} nodes)")
        while not MESHED["fine"].wait(1): check_abort(tag)
    dq = 50 * cx.eqsq if cx else 0  # dense coupling blocks: loop-03's 2507-node 6-dof distributing support (2 x 7521-term + 2 x 2507-term equations, eqsq 1.26e8) was OOM-killed at 40k nodes with 7.0 GB free while the per-node part is 1.8 GB, so >= 41 B per eqsq
    per = 45e3 if cx and any(it["type"] == "contact" for it in cx.items) else 40e3  # bytes per node
    need = per * len(used) + dq  # 40 kB/node: C3D10 + PARDISO factor of an upright (109k nodes was OOM-killed at 5.3 GB with both levels running; 17 kB/node undercounted 2.3x); contact (unsymmetric, per-thread stiffness copies): 3.9 GB peak for the coupler's 83k nodes on both levels; wait for RAM if another level's ccx is running, run anyway when nothing else is
    gb = lambda b: f"{b / 1e9:.1f} GB" if b else "unknown"
    avail, total = mem_free(), mem_total()
    # calibrated by what ccx really used on this part's last finished run (peak per fine node, x1.5 margin): the formula alone overestimated 10x for the coupler
    bp, est = prev_peak(), need
    if bp: need = min(need, 1.5 * bp * len(used))
    cal = f"; this part's last run used {bp / 1e3:.0f} kB per node, so the estimate is 1.5 x that" if bp and need < est else ""
    pv = prev_fine()  # a run this size or smaller already finished on this part, so no warning
    warned = False  # a warned level that finishes says what ccx really used, so the rough estimate is not left standing
    if SOLVED.get(tag, 0) < len(used) and mem_at_risk(need, total, pv, len(used)):  # not again for a level whose ccx just finished at this size; at risk, not refused: the tier node cap (500k, ~20 GB at 40 kB/node) can exceed a smaller machine, and runs near the estimate have finished. Only against the machine's total: RAM held by the other level is waited for below, so a low "free" figure is no risk of its own
        parts = f"{gb(need)} for {len(used)} nodes" + (f" ({cal[2:]})" if cal else f" = {gb(per * len(used))} for the nodes ({per / 1e3:.0f} kB per node, conservative: thin-walled parts often need much less) + {gb(dq)} for distributing couplings (dense equations)" if dq else f" ({per / 1e3:.0f} kB per node, conservative: thin-walled parts often need much less)")
        sg = memsafe(ms, rf)  # the RAM size only: the node cap's size is not a memory need; the same number the refusal names
        coarser = coarser_advice(sg, ms, pv)
        # the cause comes first, so a cut-off line still names it: a coarser mesh barely shrinks dense coupling equations
        warned = True
        # only the dense-coupling term (a bound from one OOM case, measured far lower on other parts) puts it over: a note, not an out-of-memory warning
        if dq and not cal and per * len(used) <= total: log("fea", f"[{tag}] memory note: distributing couplings add dense equations of uncertain memory cost (at most {gb(dq)} on top of the {gb(per * len(used))} estimated for {len(used)} nodes; the machine has {gb(total)}). Most such runs fit, and the setup needs no change; only if ccx is killed, use \"kinematic\" or a smaller coupling region.")
        else: log("fea", f"[{tag}] WARNING: may run out of memory: " + (f"distributing couplings on large regions may take up to {gb(dq)} (dense equations; a coarser mesh barely cuts this): if ccx is killed, use \"kinematic\" or a smaller region. " if dq > 0.3 * need and not cal else "")
            + f"Estimate for ccx{'' if cal else ' (a rough upper bound: no run of this part has measured it yet, and many runs need much less)'} {parts}; the machine has {gb(total)} in total ({gb(avail)} free now)." + ("" if dq > 0.3 * need and not cal else f" If ccx is killed, {coarser}."))
    check_abort(tag)
    with MEM:  # a second ccx starts only when the budget and the RAM free right now both cover it
        MEM.wait_for(lambda: ABORT.is_set() or not RUN[0] or (BUDGET[0] >= need and (mem_free() or need) >= need))
        BUDGET[0] -= need; RUN[0] += 1
    env = dict(os.environ, **{k: os.environ.get(k, str(max(1, THREADS * CORES // CPU))) for k in ("OMP_NUM_THREADS", "CCX_NPROC_EQUATION_SOLVER", "CCX_NPROC_STIFFNESS")})  # every physical core (half of them per level when both levels run) unless the caller set them
    try:
        check_abort(tag)
        out_f, err_f = os.path.join(d, "ccx.stdout.tmp"), os.path.join(d, "ccx.stderr.tmp")  # files, not pipes: the phases ccx prints are read while it runs (ccx_wait)
        with open(out_f, "w", encoding="utf-8", errors="replace") as fo, open(err_f, "w", encoding="utf-8", errors="replace") as fe:
            pr_ = subprocess.Popen([ccx_exe(), "-i", "job"], cwd=d, stdout=fo, stderr=fe, env=env)
        PROCS.add(pr_); threading.Thread(target=peak_rss, args=(pr_.pid,), daemon=True).start()
        log("fea", f"[{tag}] ccx started ({len(used)} nodes)")  # a long solve shows it is alive (job_status, console feed)
        progress(tag, 0.3, f"Solving the stresses at {len(used):,} mesh points", "solve")
        try:
            t_, last_ = time.time(), None
            def tick_():
                nonlocal last_
                pg_ = ccx_progress(os.path.join(d, "job.sta")); mn_ = round((time.time() - t_) / 60)
                log("fea", f"[{tag}] ccx solving, {mn_} min so far" + (f": {pg_}" if pg_ and pg_ != last_ else ""))
                last_ = pg_ or last_
            try: ccx_wait(pr_, tag, out_f, len(used), tick_)  # kills ccx at RUN_LIMIT_S (contract.wait_limited's rule)
            except RunLimitHit:
                pg_ = ccx_progress(os.path.join(d, "job.sta")); mn_ = round((time.time() - t_) / 60)
                lim_ = f"{RUN_LIMIT_S / 60:g}"
                die(2, "fea", f"ERROR: [{tag}] stopped at the {lim_} min run time limit: ccx had solved for {mn_} min" + (f" ({pg_})" if pg_ else "") + f" and had not finished. "
                    f"One run holds the queue at a time, so a run is stopped after {lim_} min. To make it faster: a coarser mesh (raise mesh.size_mm, now {size:g} mm), "
                    "fewer contact or bolt connections (each makes the solve nonlinear, in many increments; bonded solves in one), or friction 0; then submit again")
        finally: PROCS.discard(pr_)
        so, se = ccx_output(out_f, err_f)
        r = subprocess.CompletedProcess(pr_.args, pr_.returncode, so, se)
    finally:
        with MEM: BUDGET[0] += need; RUN[0] -= 1; MEM.notify_all()
    open(path("fea", tag, "ccx.log"), "w", encoding="utf-8").write(r.stdout + r.stderr)
    check_abort(tag)
    if r.returncode in (-9, 137, 3221225495, -1073741801):  # SIGKILL (Linux, macOS) or Windows STATUS_NO_MEMORY
        sg = f"{suggest(ms, rf):.1f} mm"  # the same size the other messages of this run name
        die(2, "fea", f"[{tag}] out of memory: ccx was killed (rc={r.returncode}, SIGKILL) at {len(used)} nodes (estimated {gb(need)} for this level vs {gb(avail)} available, {gb(total)} total at start; the other level may have been running too). "
            + (f"Distributing couplings on large regions take {gb(dq)} of that (dense equations, not cut much by a coarser mesh): use \"kinematic\" or a smaller support/remote-load region, then rerun; see fea/{tag}/ccx.log" if dq > 0.3 * need else
            f"Use a coarser mesh: raise mesh.size_mm (try {sg}), lower mesh.curvature_pts or mesh.refine, then rerun; see fea/{tag}/ccx.log"))
    if r.returncode != 0 or not os.path.exists(path("fea", tag, "job.frd")):
        msg = ccx_errors(r.stdout + r.stderr)
        if re.search(r"no convergence|diverge|too many", msg):  # loop-15/17/18: the bare divergence lines name no cause
            msg += " | Likely causes: a body that is free to move or spin until a contact closes (held only by contact pairs with an open gap, or by translation-only pins/springs: add a rotation constraint, a zero-gap fit or a weak spring), or frictional contact between coincident surfaces (try friction 0 or a different stiffness)"
        if (nu_ := len(ccx_untied(r.stdout + r.stderr))): msg += f" | {nu_} bonded tie slave node(s) were left untied (tol_mm too small, a master region that does not reach one element past the slave region so its perimeter nodes have no opposite face, or a region box cutting master faces)"
        die(2, "fea", f"ccx FAILED rc={r.returncode}{': ' + msg if msg else ''}; see fea/{tag}/ccx.log")
    SOLVED[tag] = max(SOLVED.get(tag, 0), len(used))
    log("fea", f"[{tag}] ccx done" + (f" (ccx peak {gb(PEAK[0])}, under the {gb(need)} estimate: the memory warning above was an over-estimate, nothing to change)" if warned and 0 < PEAK[0] < need else ""))
    return r

def level_post(SU, tag, Z, r):
    used, X, conn, row, rm, bmask, sets, cx, AN, stp, linfo, eq, remo, bolted, diag, rfm, free = Z.used, Z.X, Z.conn, Z.row, Z.rm, Z.bmask, Z.sets, Z.cx, Z.AN, Z.stp, Z.linfo, Z.eq, Z.remo, Z.bolted, Z.diag, Z.rfm, Z.free
    cres, um_, dat0, spr_, whr_ = {}, None, None, None, None
    untied, tie_warns = ccx_untied(r.stdout + r.stderr), []
    if untied:
        us = set(untied)
        if cx:
            for nm_, sn_, tol_ in cx.ties:
                n_ = len(us & sn_)
                if n_: tie_warns.append(f"{nm_} ({n_}/{len(sn_)} slave nodes untied, tol_mm={tol_:g})")
        if not tie_warns: tie_warns.append(f"{len(untied)} slave node(s) untied")
        log("fea", f"[{tag}] WARNING: CalculiX gentiedmpc left {len(untied)} bonded tie slave node(s) untied: " + ", ".join(tie_warns) + f". Causes: tol_mm too small on a curved or coarse interface, a master region that does not reach one element past the slave region (perimeter slave nodes have no opposite face), or a region box that cuts away master faces (see fea/{tag}/ccx.log)")
    all_ids = np.concatenate([used, np.array([n for n, _ in Z.extra], np.int64)]) if Z.extra else used
    all_X = np.vstack([X, np.array([c for _, c in Z.extra], float)]) if Z.extra else X
    body_ranges = [(nm, e0 + 1, e1) for nm, (e0, e1) in Z.bel.items()] if len(Z.brow) > 1 else []
    vpre = {"mesh": (all_ids, all_X, Z.cc, body_ranges), "surf": Z.surf_tris, "setup": SU}
    if not Z.sh and getattr(Z, "bf", None) is not None: vpre["bf_ix"] = np.array([0, 1, 3, 2], np.int64)[Z.bf[1]] * len(Z.cc) + Z.bf[0]  # map engine FACES order -> viz TET_FACES order
    if AN != "static":
        N_ = SU["modes" if AN == "modal" else "buckle"]
        vals = dat_table(tag, "E I G E N V A L U E" if AN == "modal" else "B U C K L I N G", 3 if AN == "modal" else 1)  # modal: CYCLES/TIME column, Hz
        if len(vals) < N_: die(2, "results", f"[{tag}] job.dat has {len(vals)} of {N_} {AN} results; see fea/{tag}/ccx.log")
        if AN == "buckle": vals = [v * Z.bs for v in vals]
        pre = "f" if AN == "modal" else "bf"; probes = {f"{pre}{k+1}": vals[k] for k in range(N_)}
        probes.update({n: vals[p["mode"] - 1] for n, p in SU.get("probes", {}).items()})
        ex_list = [int(n) for n in used[~bmask("PART")]]
        jwrite(path("fea", tag, "excluded.json"), ex_list)
        vpre["excluded"] = ex_list
        out = {"nodes": len(used), "elements": len(conn), "probes": probes, "loads": linfo}
        try:
            mb_ = viz.read_frd(path("fea", tag, "job.frd")).get("DISP", [])[-N_:]; spr_ = mode_spread(mb_)  # the last N_ blocks are the modes (a buckle frd starts with its preload block)
            whr_ = mode_wheres(mb_, spr_, X, used, Z.fn, SU)  # locate each local mode (xyz, CAD faces, a mesh.local entry)
            pi_ = [min(int(np.searchsorted(used, pk_)), len(used) - 1) if pk_ is not None else None for _, _, pk_ in spr_]
            pks_ = [[float(c_) for c_ in X[i_]] if i_ is not None and used[i_] == pk_ else None for i_, (_, _, pk_) in zip(pi_, spr_)]  # each mode's peak xyz
        except Exception as ex_: spr_ = whr_ = pks_ = None; log("fea", f"[{tag}] mode shapes not checked for local modes: {ex_}")
    else:
        B = viz.read_frd(path("fea", tag, "job.frd")); Sb, Ub = B.get("STRESS", []), B.get("DISP", [])
        if len(Sb) != len(stp) or len(Ub) != len(stp): die(2, "results", f"[{tag}] job.frd has {len(Sb)} STRESS / {len(Ub)} DISP blocks for {len(stp)} step(s)")
        if Z.sh:
            try: Sb, Ub = viz.shell_blocks(path("fea", tag, "job.frd"), Sb, Ub, used, X)
            except ValueError as ex_: die(2, "results", f"[{tag}] {ex_}")
        vpre["frd"] = {"STRESS": Sb, "DISP": Ub}
        def at(b, k):  # the block's first k values for every node of `used`, in that order
            b = b[np.argsort(b[:, 0])]; r = np.minimum(np.searchsorted(b[:, 0], used), len(b) - 1)
            if (b[r, 0] != used).any(): die(2, "results", f"[{tag}] job.frd has no result for node {int(used[b[r, 0] != used][0])}")
            return b[r, 1:1 + k]
        SA = [(at(sb, 6), at(ub, 3)) for sb, ub in zip(Sb, Ub)]
        um_ = max(float(np.linalg.norm(u_, axis=1).max()) for _, u_ in SA)
        ex = np.zeros(len(used), bool)
        for s_ in (SU.get("criteria") or {}).get("exclude", []): ex |= rm(s_)
        ex_mask_all = ex | ~bmask("PART")
        ex_list = [int(n) for n in used[ex_mask_all]]
        jwrite(path("fea", tag, "excluded.json"), ex_list)  # criteria excludes, plus every Mating Part node
        vpre["excluded"] = ex_list
        pv = lambda p, a, msk, n: reduce(fieldval(*a, p["field"], p["comp"])[msk], p["reduce"], n)
        per = {st["name"]: {n: pv(p, a, rm(p["region"]), n) for n, p in SU.get("probes", {}).items()} for st, a in zip(stp, SA)}
        probes = {n: per[p.get("step", stp[-1]["name"])][n] for n, p in SU.get("probes", {}).items()}
        out = {"nodes": len(used), "elements": len(conn), "probes": probes, "loads": linfo, "_pre": {"ids": used, "xyz": X, "S": [s_ for s_, _ in SA], "excluded": ex_mask_all}, "_viz": vpre}
        if SU.get("steps") or bolted: out["steps"] = per
        if cx:
            dat0 = connections.read_dat(path("fea", tag, "job.dat")); cres = connections.collect(cx, dat0, [st["name"] for st in stp], X, row)
            pt_ = connections.patches(cx, dat0, [st["name"] for st in stp])
            if pt_: out["contact_patches"] = pt_
            for k_, v_ in remo.items():  # remote loads: the applied force and moment per step, next to the reference point motion; only the steps that name the load
                if k_ in cres: cres[k_] = {sn_: r_ for sn_, r_ in cres[k_].items() if sn_ in v_}
                for sn_, r_ in v_.items(): cres.setdefault(k_, {}).setdefault(sn_, {}).update(r_)
            if cres: out["connections"] = cres
        if Z.eq_skip: out["equilibrium_note"] = Z.eq_skip
        elif "EQ_RF" in sets or (cx and any(it["type"] == "support" for it in cx.items)):  # equilibrium: reactions of the held nodes and supports + applied loads, per step (force, and moment about the origin)
            dat_, eqr = dat0 if dat0 is not None else connections.read_dat(path("fea", tag, "job.dat")), {}
            for k_, st in enumerate(stp, 1):
                Fr, Mr = np.zeros(3), np.zeros(3); b_ = [d_ for t_, d_ in dat_.get(("forces", "EQ_RF"), []) if k_ - 1 < t_ <= k_ + 1e-9]; hp_ = []  # hp_: the held points, for the moment about the supports
                if b_ and b_[-1]: ids_ = np.array(list(b_[-1])); f_ = np.array(list(b_[-1].values())); f_ = f_ * rfm[row(ids_)]; Fr += f_.sum(0); Mr += np.cross(X[row(ids_)], f_).sum(0); hp_ += list(X[row(ids_)])
                for it in (cx.items if cx else []):
                    r_ = (cres.get(it["name"]) or {}).get(st["name"]) if it["type"] == "support" else None
                    if r_: Fr += r_["force"]; Mr += np.array(r_["moment"]) + np.cross(it["at"], r_["force"]); hp_.append(np.asarray(it["at"], float))
                Fa, Ma = eq.get(st["name"], [np.zeros(3), np.zeros(3)]); dF, dM = Fr + Fa, Mr + Ma
                sf_ = np.linalg.norm(Fa); gF_ = Z.eqg.get(st["name"], 0.0)
                fref_ = f"of applied force {sf_:.4g} N"  # no "|" in a markdown table cell
                if sf_ < 1e-3 * gF_: sf_ = gF_; fref_ = f"of the gross load {gF_:.4g} N"  # a self-balanced load (pressure all round a bore) nets ~1e-12 N: judge the residual against the gross load, not round-off
                sm_ = max(np.linalg.norm(Ma), sf_ * diag); g_ = lambda v: [float(f"{x:.6g}") for x in v]
                # the reader can recompute the % from the named reference; one definition for every run (the larger of the two), always named whole
                mref_ = f"of {sm_:.4g} N mm, the larger of applied moment {np.linalg.norm(Ma):.4g} N mm and {sf_:.4g} N x model size {diag:.3g} mm"
                c_ = np.mean(hp_, axis=0) if hp_ else None  # the reaction moment about the held nodes' centroid too (M_c = M_o - c x F), the moment the supports carry; reaction_moment stays about the origin
                eqr[st["name"]] = {"applied_force": g_(Fa), "applied_moment": g_(Ma), "reaction_force": g_(Fr), "reaction_moment": g_(Mr), **({"reaction_point": g_(c_), "reaction_moment_at_point": g_(Mr - np.cross(c_, Fr))} if c_ is not None else {}), "force_residual": g_(dF), "moment_residual": g_(dM),
                                   "force_residual_pct": float(100 * np.linalg.norm(dF) / sf_) if sf_ > 0 else None, "moment_residual_pct": float(100 * np.linalg.norm(dM) / sm_) if sm_ > 0 else None, "moment_component_pct": eq_comp_pct(Ma, dM, sm_),
                                   "force_residual_ref": fref_ if sf_ > 0 else None, "moment_residual_ref": mref_ if sm_ > 0 else None}
            if eqr and cx and cx.gnd: out["equilibrium_note"] = f"{len(cx.gnd)} bc-held nodes are also coupling-equation terms: the force through them is not in reaction_force"
            if eqr: out["equilibrium"] = eqr
        if cr_ := SU.get("criteria"):
            p = SU["probes"][cr_["stress_probe"]]; msk = rm(p["region"]) & ~ex
            if not msk.any(): die(5, "setup", f"[{tag}] criteria exclude leaves no nodes for {cr_['stress_probe']}")
            sv_ = [pv(p, a, msk, cr_["stress_probe"]) for a in SA]; out["stress"] = max(sv_)  # worst step
            if p["reduce"] in ("max", "maxabs"):  # where the governing stress sits (the node of the worst step's extreme)
                fv_ = fieldval(*SA[int(np.argmax(sv_))], p["field"], p["comp"]); fv_ = np.where(msk, np.abs(fv_) if p["reduce"] == "maxabs" else fv_, -np.inf); k_ = int(np.argmax(fv_))
                out["stress_at"] = {"node": int(used[k_]), "xyz": [round(float(c_), 3) + 0.0 for c_ in X[k_]], "step": stp[int(np.argmax(sv_))]["name"] if len(stp) == len(SA) else None}
                # a peak inside a connection or coupling region is likely a singularity (contact edge, bolt seat, support corner)
                sing_, sreg_ = next(((c_["name"], c_[k2]) for c_ in SU.get("connections", []) for k2 in ("a", "b", "head", "thread") if k2 in c_ and rm(c_[k2])[k_]), None) or next(((b.get("name", f"BC{i}"), b["region"]) for i, b in enumerate(SU["bcs"]) if "coupling" in b and rm(b["region"])[k_]), None) or (None, None)
                out["stress_at"]["connection"] = sing_
                out["stress_at"]["connection_region"] = sreg_  # the region (name or inline dict) criteria.exclude accepts; the connection name is not a region
                # a peak on a held face (a plain support region) is often a support singularity: name the region
                out["stress_at"]["support"] = None if sing_ else next((rlabel(b["region"]) for b in SU["bcs"] if "coupling" not in b and b.get("region") and rm(b["region"])[k_]), None)
                out["stress_at"]["faces"] = sorted(int(f_) for f_, ns_ in (Z.fn or {}).items() if int(used[k_]) in ns_)  # the CAD faces the peak node lies on ([] = inside the solid): the console names a face only from this
                # the nearest criteria.exclude region to the verdict point, measured to its nodes (any region kind, faces too), so the
                # console and job_results can say a peak just outside an excluded support or seat is likely its singularity spilling over
                nx_ = [(x_, float(np.linalg.norm(X[m_] - X[k_], axis=1).min())) for x_ in cr_.get("exclude", []) for m_ in [rm(x_)] if m_.any()]
                if nx_: x_, d_ = min(nx_, key=lambda t_: t_[1]); out["stress_at"]["near_excluded"] = {"region": x_, "name": rlabel(x_), "gap_mm": round(d_, 3)}
                if "near_excluded" in out["stress_at"]: out["stress_at"]["near_excluded"]["limit_mm"] = round(2 * Z.size, 3)  # item 2: "near" = within two mesh sizes of this level, not a fixed mm (a peak one element off an excluded edge is its singularity's spill-over)
                if sing_: log("fea", f"[{tag}] WARNING: governing {cr_['stress_probe']} peak at node {int(used[k_])} sits in connection/coupling {sing_} (region {rlabel(sreg_)}): a peak at a joint is often singular; check how it changes with mesh refinement, or add region {sreg_ if isinstance(sreg_, str) else json.dumps(sreg_)} to criteria.exclude")
    if Z.sh and SU["material"].get("density_t_mm3"): out["mass_kg"] = SU["material"]["density_t_mm3"] * Z.sh["thickness_mm"] * float(np.linalg.norm(tri6(X[row(conn)])[0], axis=1).sum()) * 1000  # shell: area x t x density (the STEP volume is not the shell)
    if tie_warns: out["tie_warnings"] = tie_warns
    cn_ = {n_: [r_["normal_N"] for r_ in ss_.values() if "normal_N" in r_] for n_, ss_ in (out.get("connections") or {}).items() if any("normal_N" in r_ for r_ in ss_.values())}
    ld_ = max([float(np.linalg.norm(a_)) + float(np.linalg.norm(b_)) / diag for a_, b_ in eq.values()] or [0.0])
    if AN == "buckle": out["buckle"] = lowest_buckle([probes[f"bf{k}"] for k in range(1, N_ + 1)])
    out["plausibility"] = plausibility(diag, umax=um_, bfs=[probes[f"bf{k}"] for k in range(1, N_ + 1)] if AN == "buckle" else None, freqs=[probes[f"f{k}"] for k in range(1, N_ + 1)] if AN == "modal" else None, free=free, contacts=cn_, load=ld_, stress=out.get("stress"), yld=SU["material"].get("yield_MPa"), inv=INV.get(tag), an=AN, spread=spr_, where=whr_, peaks=pks_ if AN in ("modal", "buckle") else None, near=2 * Z.size)
    out["mesh_quality"] = mesh_quality(tag, Z.size)
    for f_ in out["plausibility"]:
        if f_["code"] != "free_body": log("fea", f"[{tag}] WARNING: {f_['msg']}")
    # a multi-step run (steps, bolt preload) names each probe's step (a probe without "step" reads the last one), so the log never passes a last-step value off as the peak
    # a probe without "step" names every step that gives the same value (a fully reversed load: "@pos,neg"), as the report does
    stl_ = lambda k, v: SU["probes"][k]["step"] if "step" in SU["probes"][k] else ",".join(n_ for n_, pp_ in out["steps"].items() if k in pp_ and f"{pp_[k]:.5g}" == f"{v:.5g}") or stp[-1]["name"]
    log("results", f"[{tag}] " + " ".join(f"{k}={v:.5g}" + (f"@{stl_(k, v)}" if "steps" in out and k in SU.get("probes", {}) else "") for k, v in probes.items()))
    if not (tag == "fine" and (SU.get("fatigue") or SU.get("fdm"))): run_viz(tag, True, vpre)  # a fatigue or fdm run redoes the fine viz once its json exists (main), so this one would be thrown away
    else: _VIZ_PRE[tag] = vpre
    return out

VIZ_THREADS, _VIZ_PRE = [], {}
def run_viz(tag, bg=False, preloaded=None):  # viz/<tag>.json in-process when preloaded (skips subprocess + re-parsing .inp/.frd), else subprocess; never fatal. bg: in a thread that main joins (join_viz) before it needs the file
    if preloaded is None: preloaded = _VIZ_PRE.pop(tag, None)
    def go():
        if preloaded is not None:
            try: viz.main(P, tag, preloaded=preloaded)
            except Exception as e_: log("viz", f"[{tag}] viz.py failed: {e_}")
            return
        vz = os.path.join(os.path.dirname(os.path.abspath(__file__)), "viz.py")
        if os.path.exists(vz):
            try:
                v = subprocess.run([sys.executable, vz, P, tag], capture_output=True, text=True, timeout=300, encoding="utf-8", errors="replace")
                if v.returncode: log("viz", f"[{tag}] viz.py failed rc={v.returncode}: " + " | ".join((v.stderr or v.stdout).strip().splitlines()[-3:]))
            except Exception as e_: log("viz", f"[{tag}] viz.py failed: {e_}")
    if not bg: return go()
    th = threading.Thread(target=go); th.start(); VIZ_THREADS.append(th)

def join_viz():
    while VIZ_THREADS: VIZ_THREADS.pop().join()

def contact_boxes(pt, rf, nmax=5e4):  # mesh.local box entries for the contact patches the fine level leaves under-resolved (ratio < 0.5, connections.patches): 4x finer than the slave faces there, inside the bounds of the nodes in contact padded by one edge (where a patch seen by one or two node rows can really be; half an edge left the knee stop hole half refined, vm_root +5.29% vs +2.16% with the whole hole boxed)
    out = []
    for p in pt:
        if p["ratio"] >= 0.5: continue
        lo, hi = (np.array(v) + s_ * p["h"] for v, s_ in zip(p["box"], (-1, 1)))
        s = max(p["h"] / 4, (12 * float(np.prod(hi - lo)) / nmax) ** (1 / 3))  # ponytail: at most about nmax more fine nodes per box (12 tet10 nodes per h^3, box taken as full of solid); a patch too large for that gets a coarser box, or none, and needs mesh.size_mm instead
        if s < p["h"] / 1.5: out.append({"box": {a: [round(float(l), 3), round(float(u), 3)] for a, l, u in zip("xyz", lo, hi)}, "size_mm": round(s * rf, 3), "auto": p["name"]})
    return out


def level_build(SU, tag, size, curv, split):  # everything up to the solve: mesh, regions, loads, connections, the deck files (mesh/part-<tag>.inp); a mesh-only run stops after meshing/regions
    Z = level_regions(SU, tag, size, curv, split)
    Z.bs = BS
    if not MESH_ONLY[0]:
        level_loads(SU, tag, Z); level_connections(SU, tag, Z); level_deck(SU, tag, Z)
    return Z

def level(SU, tag, size, curv, split):
    Z = level_build(SU, tag, size, curv, split)
    r = level_solve(tag, size, Z, SU["mesh"].get("refine", 1.5))
    if Z.AN == "buckle": r = buckle_rescale(SU, tag, size, Z, r)
    progress(tag, 0.95, "Reading the results", "results")
    return level_post(SU, tag, Z, r)

BUCKLE_OK = {}  # the load scale a buckle level found in ccx's accurate range (buckle_rescale)


def buckle_rescale(SU, tag, size, Z, r):  # ccx 2.20 shifts its buckling eigensolver at 1, and factors far from 1 come back wrong. On
    # the jacket, the step load x 1e-3 gave ccx factors near 3.5e5, four identical mode shapes and bf 350, where the true lowest is 143 (load
    # scaled so ccx's factor was 1.4 or 5.0: both 142.8 with distinct shapes; at 15 already 2% off). So while the lowest positive factor ccx
    # printed is outside 1..8, the step load is rescaled to put it near 3 and ccx runs again (at most 4 times). viz.py reads the scale from
    # fea/<tag>/buckle_scale.json.
    # when every true factor at the scaled load is below 1, ccx drops them and returns factors stuck at its shift (0.996, 0.9997,
    # 1.001 on the jacket at x 264.6, where the true lowest was 0.51): that is an overshoot too, so the load drops 10x instead of 3x, and the
    # loop does not end on a factor parked at the shift
    # the levels run side by side; the first to land in range shares its load scale (BUCKLE_OK), and the other level's next
    # solve uses it: the two meshes' factors differ by a few %, so it lands in range too, where the 10x steps after an overshoot
    # (x4132, x413, x41) cost the fine level 3 extra full solves
    N_ = SU["buckle"]
    for _ in range(4):
        raw = dat_table(tag, "B U C K L I N G", 1); pos = [v for v in raw if v > 0]
        shift = bool(pos) and Z.bs != BS and abs(min(pos) - 1.0) <= 0.02
        if (len(raw) < N_ or shift) and Z.bs != BS: nb = Z.bs / 10.0  # a rescale overshot: ccx drops factors below 1
        elif not pos or 1.0 <= min(pos) <= 8.0:
            if pos: BUCKLE_OK.setdefault("scale", Z.bs)
            break
        else: nb = min(pos) * Z.bs / 3.0
        ok_, tried_ = BUCKLE_OK.get("scale"), getattr(Z, "tried", (BS,))
        Z.bs = ok_ if ok_ and ok_ not in tried_ else nb; Z.tried = (*tried_, Z.bs)
        log("fea", f"[{tag}] buckling factors came back outside the eigensolver's accurate range; solving again with the step load x {Z.bs:.4g} (factors are scaled back to the real load)")
        level_deck(SU, tag, Z); r = level_solve(tag, size, Z, SU["mesh"].get("refine", 1.5))
    else:
        raw = dat_table(tag, "B U C K L I N G", 1); pos = [v for v in raw if v > 0]
        if pos and not (1.0 <= min(pos) <= 8.0 and abs(min(pos) - 1.0) > 0.02): log("fea", f"[{tag}] WARNING: after 4 rescales ccx's lowest factor is still {min(pos):.4g} at the load x {Z.bs:.4g}, outside its accurate range: treat this level's buckling factors as unreliable")
    jwrite(path("fea", tag, "buckle_scale.json"), {"scale": Z.bs})
    return r

def write_report(txt):
    splice_report(path("report.md"), "engine", txt)

def main():
    mode = sys.argv[2] if len(sys.argv) > 2 else "full"
    if mode == "gmshworker": return gmsh_worker()  # a mesh worker of another engine run (mesh_workers)
    if mode == "check":  # setup JSON on stdin -> OK (exit 0) or ERROR: lines (exit 5); no CAD, mesh, queue or log.jsonl
        try: SU = json.load(sys.stdin)
        except ValueError as ex: die(5, "setup", f"not valid JSON ({ex})")
        if not isinstance(SU, dict): die(5, "setup", "setup must be a JSON object")
        exprs(SU); validate(SU); print("OK"); return
    if mode not in ("full", "faces", "coarse", "mesh"): die(5, "setup", f"unknown mode {mode!r}: use faces, coarse, mesh, check or nothing")
    faces = mode == "faces"
    sp = path("setup.json")
    if faces:  # setup is optional here (CAD Review runs before Setup); only the density matters
        try: S0 = json.load(open(sp, encoding="utf-8")) if os.path.exists(sp) else {}; split = S0.get("mesh", {}).get("split_planes", []); rho = S0.get("material", {}).get("density_t_mm3") or brief_rho(P)
        except (ValueError, AttributeError): die(5, "setup", "setup.json is not valid JSON")
        cad(rho)(); return faces_json([])  # the CAD faces as inspect_part numbers them; a split only changes the mesh (pieces map back, viz.cad_ids)
    try: SU = json.load(open(sp, encoding="utf-8"))
    except FileNotFoundError: die(5, "setup", "setup.json missing")
    except ValueError as ex: die(5, "setup", f"invalid setup.json: not valid JSON ({ex})")
    if mode == "mesh": MESH_ONLY[0] = True; SU = {k: v for k, v in SU.items() if k in ("material", "mesh", "mating_parts", "shell", "regions")}; SU["analysis"] = "static"; SU.setdefault("bcs", []); SU.setdefault("loads", [])  # the mesh depends on the model, mesh settings, mating parts and a shell: nothing else (modal/buckle keys are not needed to mesh)
    exprs(SU); validate(SU)
    if not any(os.path.exists(path("cad", n)) for n in ("part.py", "part.step")): die(5, "cad", "cad/part.py missing")
    mh = SU["mesh"]; ms, rf, cp = mh["size_mm"], mh.get("refine", 1.5), mh.get("curvature_pts", 0); split = mh.get("split_planes", [])
    log("setup", f"read {os.path.basename(os.path.abspath(P))}")
    if 0 < cp < 16: log("setup", f"WARNING: mesh.curvature_pts {cp}: Gmsh puts at least 16 segments on every circle for curvature_pts 1..16, so circles in bodies small enough to be governed by that get the same mesh on coarse and fine (no convergence check there); use 0 (size_mm and mesh.local govern) or >= 16")
    lock = queue()  # noqa: F841 - held for the rest of the run
    if mode == "full":  # pictures of an earlier run must not come back with this one (the report lists what pics.py writes now); cleared only once the queue is ours, so a job cancelled while queued leaves the last result whole
        if os.path.isdir(path("pics")):  # set aside, not deleted: jobs.keep_prev puts them back when this run is refused or fails on our side and writes no result; a topology job set them aside already (jobs.set_aside_pics), so no pics/ leaves its prev-pics alone
            shutil.rmtree(path(".mcp", "prev-pics"), ignore_errors=True); os.makedirs(path(".mcp"), exist_ok=True); os.replace(path("pics"), path(".mcp", "prev-pics"))
    mesh_workers(lock); fin = cad(SU["material"].get("density_t_mm3") or brief_rho(P))
    if mode == "mesh":  # Build mesh: the coarse-size mesh of the model, drawn (viz/mesh.json, its own view: it never replaces the Quick look drawing) and counted (fea/mesh/mesh.json), nothing solved; a later solve reuses it (meshbody)
        Z = level_build(SU, "mesh", ms, curv_pts(cp), split)
        cc_ = Z.conn.copy()
        if not Z.sh: cc_[:, [8, 9]] = cc_[:, [9, 8]]
        br_ = [(nm, e0 + 1, e1) for nm, (e0, e1) in Z.bel.items()] if len(Z.brow) > 1 else []
        run_viz("mesh", preloaded={"mesh": (Z.used, Z.X, cc_, br_), "setup": SU}); fin(); mq = mesh_quality("mesh", ms); inv_ = INV.get("mesh") or [0, 0]
        jwrite(path("fea", "mesh", "mesh.json"), {"elements": int(len(Z.conn)), "nodes": int(len(Z.used)), "size_mm": ms, "mesh_quality": mq, "inverted": int(inv_[0]), "mesh": json.loads(json.dumps(mh, default=str))})
        log("mesh", f"built: {len(Z.conn)} elements, {len(Z.used)} nodes (nothing solved)"); return
    if mode == "coarse":  # screening run for optimizers: coarse level only, no convergence, no results.json or report
        co = level(SU, "coarse", ms, curv_pts(cp), split); join_viz(); fin(); y = SU["material"].get("yield_MPa"); st = co.get("stress")
        lv = {k: co[k] for k in ("nodes", "elements", "probes", "steps", "stress", "connections", "equilibrium", "equilibrium_note", "tie_warnings", "plausibility") if k in co}
        lv.update(sf=y / st if y and st else None, mass_kg=co.get("mass_kg", json.load(open(path("cad", "props.json"), encoding="utf-8")).get("mass_kg")))
        if SU.get("fatigue"):
            import fatigue
            try: lv["fatigue"] = fatigue.run(P, "coarse", SU, ms, preloaded=co.get("_pre"))
            except Exception as ex_: die(2, "fatigue", f"fatigue failed: {ex_}")
        if SU.get("fdm"):
            import fdm
            try: lv["fdm"] = fdm.run(P, "coarse", SU, ms, preloaded=co.get("_pre"))
            except Exception as ex_: die(2, "fdm", f"fdm failed: {ex_}")
        jwrite(path("fea", "coarse", "level.json"), lv)
        log("check", "coarse only: " + " ".join(f"{k}={v:.5g}" for k, v in co["probes"].items()) + (f" SF {lv['sf']:.3f}" if lv["sf"] else "")); return
    global THREADS; THREADS = max(1, CPU // 2); FULL[0] = True  # both levels at once when RAM allows (a 1/4-3/4 split was no faster per fine iteration)
    auto, passes, stop, prev_p, first, ms0 = [], [], None, None, True, ms
    npass_max = 1 + mh.get("auto_passes", 2)  # Full check: while the result is not converged the engine refines the whole mesh by itself (size_mm / refine each pass), up to auto_passes more passes, until the node limit, or until it sees that refining cannot prove the value
    sh_ = hashlib.sha1(json.dumps({**{k: v for k, v in SU.items() if k != "mesh"}, "_geom": geom_sig()}, sort_keys=True, default=str).encode()).hexdigest()[:12]  # the setup apart from the mesh, and the geometry: a previous run with another setup, or of another shape (the part rebuilt by optimize_topology), is no mesh check
    pr_ = prev_result()  # only a run of the same setup apart from mesh counts as a mesh check (a load or material change moves the stress on its own)
    crx0_ = SU.get("criteria") or {}
    sk_ = "verdict" if crx0_.get("exclude") else crx0_.get("stress_probe")  # the key of the stress probe in the change table
    for npass in range(1, npass_max + 1):
        PASS[:] = [npass, npass_max, ms / rf]
        log("mesh", f"pass {npass} of {npass_max} starts at element size {ms / rf:.3g} mm", ev="pass-start", n=npass, of=npass_max, mesh_mm=ms / rf, at=time.time())  # the console reads these two events: which pass is running, how long each finished pass took
        if npass > 1:  # a finer pass meshes and solves both levels again from nothing
            LEVEL_FRAC.clear(); QUAL.clear(); INV.clear(); NODES.clear()
            for e_ in MESHED.values(): e_.clear()
        nrnd = 2 if npass == 1 else 1  # the contact box round (above) only in the first pass
        for rnd in range(nrnd):  # round 2 runs only when the probes did not converge and a contact patch is under-resolved: the engine adds a mesh.local box there itself (contact_boxes) and solves both levels again. One round only: on the knee a third round (a second, finer box) cost 2x and moved no probe, and the patch ratio of a line contact stays under 0.5 on every mesh, so it cannot say when to stop
            with ThreadPoolExecutor(2) as ex_:
                fu = {t: ex_.submit(level, SU, t, s, c, split) for t, s, c in (("coarse", ms, curv_pts(cp)), ("fine", ms / rf, curv_pts(cp, rf)))}
                if first:
                    try: fin()
                    except BaseException as ex_: stop_now(ex_)
                for f in as_completed(fu.values()):  # the first level to fail (node cap, OOM, ccx error, bad setup) ends the whole run at once: no next level, queue freed
                    if f.exception() is not None: stop_now(f.exception())
                L = {t: f.result() for t, f in fu.items()}
            co, fi = L["coarse"], L["fine"]
            cv = SU.get("convergence", {}); tolc = cv.get("tol_pct", 2)
            # with criteria.exclude the criteria stress probe is judged by the verdict stress (levels.<tag>.stress, excluded regions left out), key "verdict":
            # its raw peak includes the excluded singularity, which never converges and is not what the SF uses
            crx_ = SU.get("criteria") or {}; jk_ = lambda n: "verdict" if crx_.get("exclude") and n == crx_.get("stress_probe") and "stress" in fi and "stress" in co else n
            pv_ = lambda lv, n: lv["stress"] if n == "verdict" else ((lv.get("buckle") or {}).get("factor") or 0.0) if n == "lowest_bf" else lv["probes"][n]  # lowest_bf: a buckle run's lowest positive factor, not a probe
            if SU.get("analysis") == "buckle":  # judged on the lowest positive factor of each level (the mode the part buckles in); index-matched bf probes compare different modes (coarse bf3 with fine bf2)
                lf_, lc_ = fi.get("buckle"), co.get("buckle"); ch = {"lowest_bf": 100 * (lf_["factor"] / lc_["factor"] - 1) if lf_ and lc_ else 0.0 if not lf_ and not lc_ else float("inf")}
            else: ch = {k: (100 * (pv_(fi, k) / pv_(co, k) - 1) if pv_(co, k) else 0.0 if not pv_(fi, k) else float("inf")) for k in dict.fromkeys(jk_(n) for n in cv.get("probes", []))}
            conv = all(abs(c) < tolc for c in ch.values())
            add = [] if conv or rnd == nrnd - 1 or mh.get("auto_refine", True) is False else contact_boxes(fi.get("contact_patches", []), rf)
            if not add: break
            join_viz()  # round 2 writes the same viz files
            mh.setdefault("local", []).extend(add); auto += add
            log("mesh", "coarse->fine " + " ".join(f"{n} {c:+.2f}%" for n, c in ch.items()) + " Unconverged, and the mesh does not resolve the contact patch of " + ", ".join(f"{p['name']} (ratio {p['ratio']:.2f}, step {p['step']})" for p in fi["contact_patches"] if p["ratio"] < 0.5) + f": solving again with the mesh refined there. To skip this first pass next time, add to mesh.local: {json.dumps(add)}")
        ms_ = mesh_sens(ms / rf, fi.get("stress"), (fi.get("probes") or {}).get("u_max"), pr_ if pr_ and pr_.get("setup") == sh_ else None)  # no stress (modal, buckle, no criteria): nothing to compare
        if ms_: conv = False; log("mesh", ms_)  # not converged: the coarse-to-fine change can agree while two runs of the same fine size disagree
        first = False
        wk_ = max(ch, key=lambda k: abs(ch[k])) if ch else None
        this_ = {"pass": npass, "coarse_mm": ms, "fine_mm": ms / rf, "coarse_nodes": co["nodes"], "fine_nodes": fi["nodes"], "change_pct": ch, "converged": conv}
        passes.append(this_)
        log("mesh", f"pass {npass} of {npass_max} done: {co['nodes']:,} and {fi['nodes']:,} mesh points", ev="pass-done", n=npass, of=npass_max, mesh_mm=ms / rf, nodes=fi["nodes"], at=time.time())
        if conv or npass_max == 1: break
        stop = no_next_pass(npass, npass_max, ms, rf, co, fi, ch, tolc, prev_p, sk_)
        log("mesh", f"pass {npass} of {npass_max} (element size {ms / rf:.3g} mm, coarse {ms:.3g} mm): not converged" + (f", worst change {wk_} {ch[wk_]:+.2f}% (limit {tolc}%)" if wk_ else "") + (f". Stopping: {stop[1]}" if stop else f". Refining: next pass at element size {ms / rf ** 2:.3g} mm"), ev="pass", n=npass, of=npass_max, fine_mm=ms / rf, converged=False, **({"stop": stop[0]} if stop else {}))
        if stop: break
        prev_p = {"worst": wk_, "mag": abs(ch[wk_]) if ch else 0.0}
        join_viz(); ms /= rf; mh["size_mm"] = ms  # the finer level of this pass is the coarse level of the next, and the next fine is one more step finer
    go_ = path("viz", ".go"); pp = None  # pics.py starts now and waits for go_ (it needs the viz json), so its numpy/matplotlib import overlaps fatigue and the fine viz
    try:
        os.makedirs(path("viz"), exist_ok=True)
        if os.path.exists(go_): os.remove(go_)
        pp = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "pics.py"), P, "fine", "--wait"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace")
    except Exception as e_: log("pics", f"pics.py failed to start: {e_}")
    checks = []
    for c in SU.get("checks", []):
        v = fi["probes"][c["probe"]]; tgt, st = contract.judge_check(c, SU)  # a target computed for other loads is recomputed or not compared, never a Fail
        if st == "not_comparable": checks.append({"probe": c["probe"], "fea": v, "target": c["target"], "err_pct": None, "tol_pct": c["tol_pct"], "pass": None, "source": c.get("source", ""), "note": "not comparable: the setup changed since the hand calculation"}); continue
        err = 100 * (v / tgt - 1)
        checks.append({"probe": c["probe"], "fea": v, "target": tgt, "err_pct": err, "tol_pct": c["tol_pct"], "pass": abs(err) <= c["tol_pct"], "source": c.get("source", ""), **({"note": "target recomputed for the changed load"} if st == "recomputed" else {})})
    cr, sf, bkr = SU.get("criteria"), None, None
    if cr and SU.get("analysis") == "buckle":  # the governing (lowest positive) factor of the fine level against the agreed factor
        lb_ = fi.get("buckle") or {}; v_ = lb_.get("factor")
        bkr = {"value": v_, "mode": lb_.get("mode"), "required": cr["buckle_required"], "pass": v_ is not None and v_ >= cr["buckle_required"]}
    elif cr:
        v = fi["stress"]; y = SU["material"]["yield_MPa"]; s = y / v if v > 0 else None
        conv_p = cr["stress_probe"] in cv.get("probes", [])  # the stress probe is also checked for mesh convergence; if not, the SF is not mesh-verified
        if not conv_p: log("check", f"WARNING: criteria stress_probe {cr['stress_probe']} is not in convergence.probes, so the safety factor is not checked for mesh convergence (add it to convergence.probes)")
        sf = {"value": s, "required": cr["sf_required"], "pass": s is None or s >= cr["sf_required"], "probe": cr["stress_probe"], "stress_MPa": v, "yield_MPa": y, "exclude": cr.get("exclude", []), "exclude_names": [rlabel(x) for x in cr.get("exclude", [])], "at": fi.get("stress_at"), "convergence_probe": conv_p}
    fat, fdl, raw_viz = None, None, {}
    if SU.get("fatigue"):
        import fatigue
        try: fat = fatigue.run(P, "fine", SU, ms / rf, preloaded=fi.get("_pre"), raw_out=raw_viz)
        except Exception as ex_: die(2, "fatigue", f"fatigue failed: {ex_}")
    if SU.get("fdm"):
        import fdm
        try: fdl = fdm.run(P, "fine", SU, ms / rf, preloaded=fi.get("_pre"), raw_out=raw_viz)
        except Exception as ex_: die(2, "fdm", f"fdm failed: {ex_}")
    if SU.get("fatigue") or SU.get("fdm"):
        if "fine" in _VIZ_PRE: _VIZ_PRE["fine"].update(raw_viz)
        run_viz("fine")  # after both writers, so the fine viz gets fatigue_n and fdm_n (level_post skips it)
    ok =conv and all(c["pass"] is not False for c in checks) and (sf is None or sf["pass"]) and (bkr is None or bkr["pass"]) and (fat is None or fat["pass"]) and (fdl is None or fdl["pass"]) and not [f_ for f_ in fi.get("plausibility", []) if f_["code"] not in WARN_ONLY]  # a flagged fine level is never a PASS; free_body, contact_open and buckle_reversed only name a risk (a zero-gap keyed shaft converges fine, a stop pair may never close), and a load that really misses the part shows as displacement, no_load_path or bf1
    res = {"analysis": SU.get("analysis", "static"), "pass": ok, "converged": conv, "mesh_checked": bool(ch), "mesh_note": None if ch else "mesh not checked (no convergence probes)", "levels": {t: {k: v[k] for k in ("nodes", "elements", "probes", "stress", "steps", "connections", "contact_patches", "equilibrium", "equilibrium_note", "tie_warnings", "plausibility", "buckle", "mesh_quality") if k in v} for t, v in L.items()},
           "change_pct": ch, "checks": checks, "sf": sf, "loads": fi["loads"],
           "mesh": {"size_mm": SU["mesh"]["size_mm"], "refine": SU["mesh"].get("refine", 1.5), **({"ccx_peak_bytes": PEAK[0]} if PEAK[0] else {}), **({"max_nodes": int(os.environ["MAX_NODES"])} if (os.environ.get("MAX_NODES") or "0").isdigit() and int(os.environ.get("MAX_NODES") or 0) > 0 else {})}}  # the sizes the levels used: the node-limit advice of a later run scales from this run
    if bkr: res["buckling"] = bkr
    if fat: res["fatigue"] = fat
    if fdl: res["fdm"] = fdl
    if auto: res["auto_refine"] = auto
    res["mesh_passes"] = {"auto": npass_max > 1, "max": npass_max, "run": len(passes), "start_size_mm": ms0, "final_fine_mm": ms / rf, "proven": conv, "stop": stop[0] if stop else None, "stop_reason": stop[1] if stop else None, "passes": passes}  # Full check refinement: one row per pass; stop is set only when the run ends unproven after refining (pass_cap, node_limit, singular, stalled)
    res["setup_hash"] = sh_
    try: res["volume_mm3"] = float(json.load(open(path("cad", "props.json"), encoding="utf-8"))["volume_mm3"])  # the volume of the geometry this result solved: a kept result's mass never takes a rebuilt part's volume
    except (OSError, ValueError, KeyError, TypeError): pass
    if ms_: res["mesh_sensitive"] = ms_
    nosf = ok and SU.get("analysis", "static") == "static" and not sf and not fat and not fdl and not [c for c in checks if c["pass"] is not None]  # a static run with no SF, fatigue, layer or analytical check judged nothing: never a bare PASS (the console's sfMissing rule)
    if nosf: res["sf_missing"] = True
    pf = lambda x: "PASS" if x else "FAIL"
    ovw = "**SF NOT COMPUTED** (the run finished, but nothing checks the result against a limit: no safety factor, fatigue or checks)" if nosf else f"**{pf(ok)}**"
    t = ["## Analysis (engine)", "", f"{SU.get('analysis', 'static').capitalize()}, {'S6 shell' if SU.get('shell') else 'C3D10'}. Mesh {ms} mm coarse, {ms/rf:.3g} mm fine{local_line(SU, rf)}. Coarse {co['nodes']} nodes, fine {fi['nodes']} nodes. Overall: {ovw}.", "", *model_lines(SU), ""]
    if auto: t += [f"Mesh refined by the engine at under-resolved contact ({', '.join(sorted({a['auto'] for a in auto}))}); add to `mesh.local` to skip the first pass: `{json.dumps(auto)}`", ""]
    if checks:
        t += ["| Check | FEA | Target | Error | Limit | Source | Result |", "|---|---|---|---|---|---|---|"]
        t += [f"| {c['probe']} | {c['fea']:.5g} | {c['target']:.5g} | {'n/a' if c['err_pct'] is None else format(c['err_pct'], '+.2f') + '%'} | {c['tol_pct']}% | {c['source']}{' (' + c['note'] + ')' if c.get('note') else ''} | {'NOT COMPARABLE' if c['pass'] is None else pf(c['pass'])} |" for c in checks] + [""]
    if ch:
        t += [f"| Convergence (limit {tolc}%) | Coarse | Fine | Change | Result |", "|---|---|---|---|---|"]
        t += [f"| {'verdict stress (outside ' + ', '.join(map(rlabel, crx_['exclude'])) + ')' if n == 'verdict' else 'lowest positive buckling factor' if n == 'lowest_bf' else n} | {pv_(co, n):.8g} | {pv_(fi, n):.8g} | {c:+.2f}% | {'Converged' if abs(c) < tolc and not ms_ else 'Unconverged'} |" for n, c in ch.items()] + [""]
    if ms_: t += [f"Convergence failed: {ms_}.", ""]
    if len(passes) > 1: t += [f"Mesh refined by the engine: {len(passes)} passes, element size {passes[0]['fine_mm']:.3g} mm, then " + ", ".join(f"{q['fine_mm']:.3g} mm" for q in passes[1:]) + (": converged." if conv else f". Not proven: {stop[1]}." if stop else "."), ""]
    elif stop: t += [f"Not proven: {stop[1]}.", ""]
    if sf:
        t += [f"Safety factor {('%.2f' % sf['value']) if sf['value'] else 'n/a'} = yield {sf['yield_MPa']} / criteria stress {sf['probe']} {sf['stress_MPa']:.1f} MPa{(' @ step %s' % sf['at']['step']) if sf.get('at') and sf['at'].get('step') else ''} (regions excluded: {', '.join(map(rlabel, sf['exclude'])) or 'none'}){(' at node %d %s' % (sf['at']['node'], sf['at']['xyz'])) if sf.get('at') else ''}{(', likely singular: in connection/coupling region ' + sf['at']['connection']) if sf.get('at') and sf['at'].get('connection') else ''}{(', on support region ' + sf['at']['support'] + ' (a peak at a held face is often a support singularity)') if sf.get('at') and sf['at'].get('support') else ''}{'' if sf.get('convergence_probe', True) else ', NOT mesh-checked: stress probe is not in convergence.probes'}, required {sf['required']}: {pf(sf['pass'])}.", ""]
    if bkr: t += [f"Buckling factor {('%.4g' % bkr['value']) if bkr['value'] is not None else 'n/a (no positive factor)'}{(' (mode %s)' % bkr['mode']) if bkr.get('mode') else ''}, required {bkr['required']}: {pf(bkr['pass'])}.", ""]
    if fdl:
        t += [f"Layer strength (build direction {fdl['build_dir']}, Z {fdl['z_strength_MPa']} MPa, shear {fdl['shear_strength_MPa']} MPa): n_min {fdl['n_min']:.3f} at node {fdl['node']} {fdl['xyz']} (normal {fdl['sn_MPa']} MPa, shear {fdl['tau_MPa']} MPa), required {fdl['required']}: {pf(fdl['pass'])}. Build along x {fdl['by_axis']['x']:.3f}, y {fdl['by_axis']['y']:.3f}, z {fdl['by_axis']['z']:.3f}.", ""]
    pl_ = [(t_, f_) for t_, lv_ in (("coarse", co), ("fine", fi)) for f_ in lv_.get("plausibility", [])]
    if pl_: t += [f"Plausibility (a FAILS flag on the fine level fails the overall result; a WARNING ({', '.join(WARN_ONLY)}, or any coarse-level flag) only names a risk):", ""] + [f"- {'FAILS' if t_ == 'fine' and f_['code'] not in WARN_ONLY else 'WARNING'} ({t_}, {f_['code']}): {f_['msg']}" for t_, f_ in pl_] + [""]  # the heading matches what fails
    if fat:
        t += [f"Fatigue (stress history over {', '.join(fat['steps'])}, Goodman, Sf {fat['Sf_MPa']} / Sut {fat['Sut_MPa']} MPa): n_min {fat['n_min']:.3f} at node {fat['node']} {fat['xyz']} (sa {fat['sa_MPa']} MPa, sm {fat['sm_MPa']} MPa), required {fat['required']}: {pf(fat['pass'])}.", "",
              "| Spot | Node | xyz (mm) | n | sa (MPa) | sm (MPa) |", "|---|---|---|---|---|---|"] + [f"| {k+1} | {s_['node']} | {s_['xyz']} | {s_['n']:.3f} | {s_['sa_MPa']} | {s_['sm_MPa']} |" for k, s_ in enumerate(fat["spots"])] + [""]
    join_viz()
    try:  # report pictures from viz/fine.json (pics.py); never fatal, like viz
        open(go_, "w", encoding="utf-8").close(); so_, se_ = pp.communicate(timeout=600); os.remove(go_)
        pics = so_.split() if not pp.returncode else []
        if pp.returncode: log("pics", "pics.py failed: " + " | ".join((se_ or so_).strip().splitlines()[-3:]))
    except Exception as e_:
        pics = []; log("pics", f"pics.py failed: {e_}")
        try: pp.kill()
        except Exception: pass
    t += [f"![{n[:-4]}](pics/{n})" for n in pics] + ([""] if pics else [])
    if "steps" in fi:
        t += ["| Step | " + " | ".join(fi["probes"]) + " |", "|---" * (len(fi["probes"]) + 1) + "|"] + [f"| {k} | " + " | ".join(f"{x:.8g}" for x in v.values()) + " |" for k, v in fi["steps"].items()] + [""]  # full digits, rounded once by the reader (45.3147 -> 45.31, never 45.315 -> 45.32)
    if "steps" in fi:  # multi-step: name the step each probe is read at (no "step" = the last one, CONTRACT.md)
        ps_ = SU.get("probes", {}); last_ = list(fi["steps"])[-1]
        t += ["| Probe | Step | Coarse | Fine |", "|---|---|---|---|"] + [f"| {n} | {ps_.get(n, {}).get('step', last_)} | {co['probes'][n]:.8g} | {v:.8g} |" for n, v in fi["probes"].items()]
    else: t += ["| Probe | Coarse | Fine |", "|---|---|---|"] + [f"| {n} | {co['probes'][n]:.8g} | {v:.8g} |" for n, v in fi["probes"].items()]
    if fi.get("connections"):  # connection forces of the fine level, every step
        t += ["", "| Connection | Step | Result |", "|---|---|---|"] + [f"| {n} | {sn} | " + ", ".join(f"{k} {[round(x, 4) for x in v] if isinstance(v, list) else v if isinstance(v, str) else round(v, 4)}" for k, v in r.items()) + " |" for n, ss in fi["connections"].items() for sn, r in ss.items()]
    if fi.get("equilibrium"):  # global equilibrium of the fine level: reactions + applied loads (force N, moment N mm about the origin)
        pc_ = lambda v: "n/a" if v is None else f"{v:.3g}%"
        rf_ = lambda v, ref: pc_(v) + (f" {ref}".replace("|", "\\|") if v is not None and ref else "")  # each % names what it is a share of
        t += ["", "| Equilibrium (fine) | Applied force (N) | Reactions + applied force (N) | Residual | Applied moment (N mm, origin) | Reactions + applied moment (N mm) | Residual |", "|---|---|---|---|---|---|---|"]
        t += [f"| {sn} | {e['applied_force']} | {e['force_residual']} | {rf_(e['force_residual_pct'], e.get('force_residual_ref'))} | {e['applied_moment']} | {e['moment_residual']} | {rf_(e['moment_residual_pct'], e.get('moment_residual_ref'))} |" for sn, e in fi["equilibrium"].items()]
        for sn, e in fi["equilibrium"].items():
            bad_ = [f"{'xyz'[i]} {c:.1f}%" for i, c in enumerate(e.get("moment_component_pct") or []) if c is not None and c > 5]
            if bad_: t += ["", f"WARNING: step {sn} moment residual per component exceeds 5% of the applied component ({', '.join(bad_)}), although the norm metric reads {pc_(e['moment_residual_pct'])}."]
        if fi.get("equilibrium_note"): t +=["", f"Note: {fi['equilibrium_note']}."]
    elif fi.get("equilibrium_note"): t += ["", f"Equilibrium: {fi['equilibrium_note']}."]
    for t_, lv_ in (("coarse", co), ("fine", fi)):
        if lv_.get("tie_warnings"): t += ["", f"WARNING ({t_}): CalculiX gentiedmpc left bonded tie slave nodes untied: {'; '.join(lv_['tie_warnings'])}. Causes: tol_mm too small on a curved or coarse interface, a master region that does not reach one element past the slave region (perimeter slave nodes have no opposite face), or a region box that cuts away master faces."]
    jwrite(path("results.json"), res)  # written only once the report is built: a crash in the report step leaves no result of a failed run
    write_report("\n".join(t))
    log("check", "coarse->fine " + (" ".join(f"{n} {c:+.2f}%" for n, c in ch.items()) + f" {'Converged' if conv else 'Unconverged'}" if ch else "no convergence probes: not checked" + ("" if conv else " (Unconverged: " + (ms_ or "see the mesh lines") + ")")))  # no probes is "not checked", never "Converged"
    if stop: log("check", f"Not proven yet: refining stopped after {len(passes)} pass{'es' if len(passes) != 1 else ''} ({stop[0]}): {stop[1]}", ev="refine-stop", stop=stop[0], passes=len(passes))
    for c in checks: log("check", f"{c['probe']} {c['fea']:.5g} vs {c['target']}: " + ("not comparable, the setup changed since the hand calculation" if c["pass"] is None else f"{c['err_pct']:+.2f}% {pf(c['pass'])}"))
    if fat: log("check", f"fatigue n_min {fat['n_min']:.3f} at node {fat['node']} (required {fat['required']}) {pf(fat['pass'])}")
    if fdl: log("check", f"fdm layer n_min {fdl['n_min']:.3f} at node {fdl['node']} (required {fdl['required']}) {pf(fdl['pass'])}")
    if sf: log("check", f"SF {sf['value'] and round(sf['value'], 2)} (required {sf['required']}, criteria stress {sf['probe']}{(' outside ' + ', '.join(map(rlabel, sf['exclude']))) if sf.get('exclude') else ''} {sf['stress_MPa']:.1f} MPa{(' @ step %s' % sf['at']['step']) if sf.get('at') and sf['at'].get('step') else ''}) {pf(sf['pass'])}")
    sys.exit(0 if ok else 1)

try: main()
except SystemExit: raise
except BaseException: die(2, "engine", "unexpected failure: " + " | ".join(traceback.format_exc().strip().splitlines()[-4:]))
