"""BESO topology optimisation (soft kill, Huang and Xie 2010): compliance minimisation at a target volume fraction.
cad/part.py is the design domain; setup.json "topology": {volume_fraction, keep, filter_mm, er, max_iter, penalty, xmin}.
Usage: python topo.py <part_dir> [check]   Exit: 0 converged, 1 stopped at max_iter, 2 tool failure, 5 invalid topology block / setup / max_iter too low.
check: validate the topology block and max_iter only (no optimisation, nothing logged): exit 0 when max_iter >= the minimum this layout needs, else 5 with the minimum on stdout."""
import math, sys, os, re, json, subprocess, datetime, time, traceback
import oskit  # first: puts the environment's DLL folders on PATH, or numpy's BLAS/LAPACK dies (oskit.fix_dll_path)
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
import viz
import contract
import oskit

CCX = contract.ccx_exe()  # same lookup as engine.py: RATCHET_CCX, else the user's own MKL build, else ccx on PATH
THREADS = os.cpu_count() or 1
CCX_ENV = dict(os.environ, **{k: os.environ.get(k, str(THREADS)) for k in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "CCX_NPROC_EQUATION_SOLVER", "CCX_NPROC_STRESS", "CCX_NPROC_RESULTS")})

if __name__ == "__main__":
    for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8", errors="replace")  # user names reach a redirected stdout: UTF-8 whatever the Windows code page
P = os.path.abspath(sys.argv[1])
CHECK =len(sys.argv) > 2 and sys.argv[2] == "check"
HERE = os.path.dirname(os.path.abspath(__file__))
def path(*a): return os.path.join(P, *a)
def jwrite(p, d, **kw):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    json.dump(d, open(p, "w", encoding="utf-8"), **kw)
def log(msg):
    if not CHECK:
        with open(path("log.jsonl"), "a", encoding="utf-8") as f:
            f.write(json.dumps({"t": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "step": "topology", "msg": msg}) + "\n")
    print(f"[topology] {msg}", flush=True)
def die(code, msg): log(msg); sys.exit(code)

def read_sets(p):  # every *NSET of the mesh file: {name: node ids}
    txt = open(p, encoding="utf-8").read()
    return {m.group(1): np.array([int(t) for t in re.split(r"[,\s]+", m.group(2).strip()) if t]) for m in re.finditer(r"^\*NSET, NSET=([^\n,]+)\n(.*?)(?=^\*|\Z)", txt, re.S | re.M)}

def read_else(p, steps, n):  # job.dat: blocks headed "internal energy (element, energy) ..." -> (steps, n) array, row = element id - 1
    out, blk = [], None
    for l in open(p, encoding="utf-8"):
        if "internal energy" in l: blk = np.full(n, np.nan); out.append(blk)
        elif blk is not None and (x := l.split()) and len(x) == 2 and x[0].isdigit(): blk[int(x[0]) - 1] = float(x[1])
    if len(out) != steps or any(np.isnan(b).any() for b in out): die(2, f"job.dat has {len(out)} ELSE block(s) for {steps} step(s) (or missing elements); see fea/topo/ccx.log")
    return np.array(out)

def boundary(ids, xyz, tets):  # tet faces used once, outward: (triangles as node ids, normals)
    F = np.concatenate([tets[:, f] for f in ([0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3])]); O = np.concatenate([tets[:, o] for o in (3, 2, 1, 0)])
    Fs = np.sort(F, axis=1).astype(np.int64)
    if len(Fs) and Fs.max() < (1 << 21): _, ix, cnt = np.unique((Fs[:, 0] << 42) | (Fs[:, 1] << 21) | Fs[:, 2], return_index=True, return_counts=True)
    else: _, ix, cnt = np.unique(Fs, axis=0, return_index=True, return_counts=True)
    T, O = F[ix[cnt == 1]], O[ix[cnt == 1]]; r = lambda a: xyz[np.searchsorted(ids, a)]
    a, b, c, d = r(T[:, 0]), r(T[:, 1]), r(T[:, 2]), r(O)
    fl = np.einsum("ij,ij->i", np.cross(b - a, c - a), d - a) > 0; T[fl] = T[fl][:, [0, 2, 1]]
    return T

def write_block(txt):
    contract.splice_report(path("report.md"), "topo", txt)

def main():
    try: S = json.load(open(path("setup.json"), encoding="utf-8"))
    except (OSError, ValueError): die(5, "setup.json missing or not valid JSON")
    T = S.get("topology")
    if not isinstance(T, dict): die(5, "setup.json has no topology block")
    vf = T.get("volume_fraction")
    if not isinstance(vf, (int, float)) or not 0 < vf < 1: die(5, f"topology.volume_fraction must be in (0, 1), got {vf!r}")
    if S.get("analysis", "static") != "static": die(5, "topology needs a static analysis")
    mesh = S.get("mesh", {})
    if not isinstance(mesh, dict): die(5, f"setup.json mesh must be an object, got {mesh!r}")
    ms = mesh.get("size_mm", 0)
    if not isinstance(ms, (int, float)) or isinstance(ms, bool): die(5, f"setup.json mesh.size_mm must be a number, got {ms!r}")
    er, mi, pen, xmin = T.get("er", 0.02), T.get("max_iter", 120), T.get("penalty", 3), T.get("xmin", 0.01)
    rad = T.get("filter_mm", 2 * ms); keep = T.get("keep", [])  # filter 2 x mesh: 3 x gave a 6% less stiff layout on the cantilever benchmark
    cyc = T.get("cyclic"); ext = T.get("extrude"); mir = T.get("mirror")
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool)  # a string or null here is an invalid block (exit 5), not a crash
    if not (all(num(v) for v in (rad, er, mi, pen, xmin)) and rad > 0 and 0 < er < 1 and mi >= 1 and pen >= 1 and 0 < xmin < 1): die(5, "topology: need filter_mm > 0, 0 < er < 1, max_iter >= 1, penalty >= 1, 0 < xmin < 1")
    if cyc is not None:
        if not isinstance(cyc, dict) or cyc.get("axis") not in ("x", "y", "z") or not isinstance(cyc.get("n"), int) or cyc["n"] < 2:
            die(5, f"topology.cyclic must be {{axis: x|y|z, n: int>=2, center?: [x,y,z]}}, got {cyc!r}")
    if ext is not None and ext not in ("x", "y", "z"):
        die(5, f"topology.extrude must be 'x', 'y', or 'z', got {ext!r}")
    mirs = ([mir] if isinstance(mir, dict) else list(mir)) if mir is not None else []
    for mp in mirs:
        if not isinstance(mp, dict) or mp.get("axis") not in ("x", "y", "z") or not isinstance(mp.get("at", 0), (int, float)):
            die(5, f"topology.mirror entries must be {{axis: x|y|z, at?: number}}, got {mp!r}")
    if not keep:
        log("WARNING: topology.keep is empty — only BC and load face elements are preserved; add hub/rim/mounting regions to topology.keep")
    if not (CHECK and os.path.exists(path("mesh", "part-coarse.inp"))):  # check reuses the coarse mesh of the static setup (same mesh size, same regions)
        r = subprocess.Popen([sys.executable, os.path.join(HERE, "engine.py"), P, "coarse"], cwd=HERE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
        out = []
        for ln in r.stdout:  # the engine's [queue] lines reach this job's log, so job_status and the console read a wait for the engine as queued
            out.append(ln)
            if ln.startswith(contract.QUEUE_MARK): print(ln, end="", flush=True)
        if rc := r.wait(): die(5 if rc == 5 else 2, f"engine coarse failed rc={rc}: " + " | ".join("".join(out).strip().splitlines()[-3:]))

    QT0 = time.time()
    if not CHECK:
        # the engine's queue (engine.py queue()): our ccx loop waits for another part's run to finish
        if not os.environ.get("ENGINE_LOCK_HELD"):  # jobs.py, our parent, holds the lock for this job
            lk = oskit.open_lock()
            if not oskit.try_lock(lk):  # the same [queue] lines as engine.py queue(), so job_status says queued (not running) while it waits
                print(f"{contract.QUEUE_MARK} {contract.QUEUE_WAIT_MSG}", flush=True); oskit.lock(lk); print(f"{contract.QUEUE_MARK} {contract.QUEUE_TURN_MSG}", flush=True)
        QT0 = time.time()  # the run time limit counts from the queue grant, as engine.py T0 does (contract.wait_limited)
    ids, xyz, tets, *_ = viz.read_inp(path("mesh", "part-coarse.inp")); n = len(tets)
    row = lambda a: np.searchsorted(ids, a)
    X4 = xyz[row(tets)]; ctr = X4.mean(1)
    V = np.abs(np.einsum("ij,ij->i", np.cross(X4[:, 1] - X4[:, 0], X4[:, 2] - X4[:, 0]), X4[:, 3] - X4[:, 0])) / 6
    sets = read_sets(path("mesh", "part-coarse.inp"))
    keep_set_names = {k if isinstance(k, str) else f"KEEP{i}" for i, k in enumerate(keep)}
    bc_nodes = [v for nm, v in sets.items() if nm not in keep_set_names]
    kp_nodes = [v for nm, v in sets.items() if nm in keep_set_names]
    kept = np.isin(tets, np.unique(np.concatenate(bc_nodes))).any(1) if bc_nodes else np.zeros(n, bool)
    if kp_nodes:  # bulk/face keep regions: >=3 corner nodes inside avoids bloating a coarse boundary by a full element layer
        kept |= np.isin(tets, np.unique(np.concatenate(kp_nodes))).sum(1) >= 3
    tree = cKDTree(ctr)
    # Manufacturing & symmetry projections (cyclic symmetry for rotating parts, mirror planes, 2D plate extrusion)
    cyc_idx, mir_idx, ext_idx = [], [], []
    if cyc is not None:
        ax = "xyz".index(cyc["axis"]); u, w = [i for i in range(3) if i != ax]
        nc = int(cyc["n"]); c0 = np.array(cyc.get("center", [0.0, 0.0, 0.0]), float)
        du, dw = ctr[:, u] - c0[u], ctr[:, w] - c0[w]
        rr, sec = np.hypot(du, dw), 2 * np.pi / nc
        phi = np.mod(np.arctan2(dw, du), sec)
        for k_ in range(nc):
            ang = phi + k_ * sec
            q = ctr.copy(); q[:, u] = c0[u] + rr * np.cos(ang); q[:, w] = c0[w] + rr * np.sin(ang)
            cyc_idx.append(tree.query(q, k=1)[1])
        kept = np.logical_or.reduce([kept[ix] for ix in cyc_idx])
    for mp in mirs:
        ma, at = "xyz".index(mp["axis"]), float(mp.get("at", 0.0))
        q = ctr.copy(); q[:, ma] = 2 * at - q[:, ma]
        ix = tree.query(q, k=1)[1]; mir_idx.append(ix)
        kept = kept | kept[ix]
    if ext is not None:
        ea = "xyz".index(ext); lo, hi = float(ctr[:, ea].min()), float(ctr[:, ea].max())
        nsl = max(5, min(25, int(round((hi - lo) / max(0.35 * ms, 0.5))) + 1)) if hi > lo else 1
        for sv in np.linspace(lo, hi, nsl):
            q = ctr.copy(); q[:, ea] = sv
            ext_idx.append(tree.query(q, k=1)[1])
        kept = np.logical_or.reduce([kept[ix] for ix in ext_idx])
    def project(f):
        if cyc_idx: f = np.mean([f[ix] for ix in cyc_idx], axis=0)
        for ix in mir_idx: f = 0.5 * (f + f[ix])
        if ext_idx: f = np.mean([f[ix] for ix in ext_idx], axis=0)
        return f
    Vt, Vk0 = V.sum(), V[kept].sum(); free = np.nonzero(~kept)[0]
    if ext is not None and hi > lo:  # a prismatic domain has the same volume in every slab along the extrude axis; if not, the extruded layout cannot match the domain
        sv_ = np.bincount(np.minimum(((ctr[:, ea] - lo) / (hi - lo) * 8).astype(int), 7), weights=V, minlength=8)
        if sv_.min() < 0.6 * sv_.max(): log(f"WARNING: topology.extrude {ext!r} on a non-prismatic domain (volume per slab along {ext.upper()}: {sv_.min():.4g} to {sv_.max():.4g} mm3): the extruded layout is averaged over slabs that differ, and recon.py may refuse it")
    if Vk0 >= vf * Vt: die(5, f"kept volume {Vk0:.4g} mm3 ({Vk0 / Vt:.1%}) >= target volume {vf * Vt:.4g} mm3 ({vf:.1%}); shrink the bc/load/keep regions or raise volume_fraction")
    need_it = math.ceil(math.log((vf * Vt - Vk0) / (Vt - Vk0)) / math.log(1 - er)) + 10  # volume steps down by (1-er) of the removable part each iteration, then 10 more iterations to judge convergence
    req_it = need_it  # the stop rule is convergence (below); max_iter is only a safety cap, so the minimum is the volume's own step count, with no tuned headroom
    if CHECK:
        print(f"max_iter {mi} is below the {req_it} this layout needs (volume_fraction {vf}, er {er}, kept {Vk0 / Vt:.1%}): use topology.max_iter >= {req_it} (or raise er)", flush=True)
        sys.exit(0 if mi >= req_it else 5)
    if mi < req_it: log(f"WARNING: max_iter {mi} is too low for er {er} and volume_fraction {vf}: the volume needs about {need_it - 10} iterations to reach the target plus 10 to judge convergence and the compliance to settle; use max_iter >= {req_it} (or raise er) or the run ends unconverged")
    # filter weights w_ij = max(0, r - d_ij) over FREE centroids only (prevents BC/load stress singularities in kept zones from bleeding into the design space)
    nf = len(free); tf = cKDTree(ctr[free])
    d = tf.sparse_distance_matrix(tf, rad, output_type="ndarray"); d = d[d["i"] != d["j"]]
    Wf = coo_matrix((np.r_[rad - d["v"], np.full(nf, rad)], (np.r_[d["i"], np.arange(nf)], np.r_[d["j"], np.arange(nf)])), shape=(nf, nf)).tocsr()
    Vf = V[free]; WVf = Wf @ Vf
    # deck: coarse job.inp with the single solid section replaced by design.inp; ELSE per element, no frd output except on the final run
    m_ = S.get("material")
    if not isinstance(m_, dict) or not num(m_.get("E_MPa")) or not num(m_.get("nu")): die(5, f"setup.json material must have numeric E_MPa and nu, got {m_!r}")
    os.makedirs(path("fea", "topo"), exist_ok=True)
    base = open(path("fea", "coarse", "job.inp"), encoding="utf-8").read().split("\n"); nst = sum(l.startswith("*STEP") for l in base)
    def solve(x, final=False):
        body, skip = [], False
        for l in base:
            if skip: skip = False; continue
            if l.startswith(("*NODE FILE", "*EL FILE", "*NODE PRINT")): skip = True; continue
            if l.startswith("*SOLID SECTION, ELSET=EALL"): l = "*INCLUDE, INPUT=design.inp"
            if l.startswith("*END STEP"): body += ["*EL PRINT, ELSET=EALL", "ELSE"] + (["*NODE FILE", "U"] if final else [])
            body.append(l)
        sets_ = [(nm, np.nonzero(sel)[0] + 1, mt) for nm, sel, mt in (("SOLID", x > .5, "MAT"), ("VOID", x <= .5, "VOID")) if sel.any()]
        des = ["*MATERIAL, NAME=VOID", "*ELASTIC", f"{m_['E_MPa'] * xmin ** pen:.9g}, {m_['nu']}"]
        for nm, e, mt in sets_: des += [f"*ELSET, ELSET={nm}"] + [", ".join(map(str, e[i:i + 16])) for i in range(0, len(e), 16)]
        des += [f"*SOLID SECTION, ELSET={nm}, MATERIAL={mt}" for nm, _, mt in sets_]
        open(path("fea", "topo", "design.inp"), "w", encoding="utf-8").write("\n".join(des) + "\n"); open(path("fea", "topo", "job.inp"), "w", encoding="utf-8").write("\n".join(body))
        for f in ("job.dat", "job.frd"):
            if os.path.exists(path("fea", "topo", f)): os.remove(path("fea", "topo", f))
        pr_ = subprocess.Popen([CCX, "-i", "job"], cwd=path("fea", "topo"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=CCX_ENV, encoding="utf-8", errors="replace")
        try: so_, se_ = contract.wait_limited(pr_, QT0)  # the same run time limit and kill as engine.py
        except contract.RunLimitHit:
            die(2, f"ERROR: ccx stopped at the {contract.RUN_LIMIT_S / 60:g} min run time limit and had not finished. "
                f"Set RUN_TIME_LIMIT_MIN higher, or use a coarser mesh or fewer contacts, then submit again")
        c = subprocess.CompletedProcess(pr_.args, pr_.returncode, so_, se_)
        open(path("fea", "topo", "ccx.log"), "w", encoding="utf-8").write(c.stdout + c.stderr)
        if c.returncode or not os.path.exists(path("fea", "topo", "job.dat")): die(2, f"ccx FAILED rc={c.returncode}; see fea/topo/ccx.log")
        return read_else(path("fea", "topo", "job.dat"), nst, n)

    cparts = ([f"cyclic {cyc['n']}x around {cyc['axis'].upper()}"] if cyc else []) + ([f"extrude {ext.upper()}"] if ext else []) + [f"mirror {m['axis'].upper()}={m.get('at', 0):g}" for m in mirs]
    ctext = ", ".join(cparts) if cparts else "none"
    log(f"start: {n} elements, {int(kept.sum())} kept ({Vk0 / Vt:.1%} vol), target volume fraction {vf}, filter {rad:g} mm, er {er}, max_iter {mi}, penalty {pen}, constraints: {ctext}")
    x = np.ones(n); Vk = Vt; prev = None; hist, Cs, conv = [], [], False
    for it in range(mi):
        E = solve(x); C = 2 * E.sum(); Cs.append(C); vnow = V[x > .5].sum() / Vt
        hist.append({"it": it, "vf": vnow, "compliance": C})
        if it % 5 == 0: log(f"iter {it}: vf {vnow:.4f} compliance {C:.6g}")
        if len(Cs) >= 10 and all(h["vf"] <= vf * 1.005 for h in hist[-10:]) and abs(np.mean(Cs[-5:]) - np.mean(Cs[-10:-5])) / np.mean(Cs[-5:]) < 0.005: conv = True; break
        a = E.sum(0) / np.where(x > .5, 1, xmin) / V
        af = np.zeros(n); af[free] = (Wf @ (Vf * a[free])) / WVf
        af = project(af)
        if prev is not None: af = (af + prev) / 2
        prev = af
        Vk = max(vf * Vt, Vk0 + (Vk - Vk0) * (1 - er))
        o = free[np.argsort(-af[free])]; k = int(np.argmin(abs(np.r_[Vk0, Vk0 + np.cumsum(V[o])] - Vk)))  # k highest-alpha free elements, closest to Vk
        x = np.full(n, xmin); x[kept] = 1; x[o[:k]] = 1
    E = solve(x, final=True); Cf = 2 * E.sum(); vfin = V[x > .5].sum() / Vt; sol = x > .5
    C0 = hist[0]["compliance"]; rho = m_.get("density_t_mm3")
    keep_names = [k if isinstance(k, str) else f"KEEP{i}" for i, k in enumerate(keep)]
    out = {"volume_fraction_target": vf, "volume_fraction": vfin, "kept_volume_fraction": float(Vk0 / Vt), "iterations": len(hist), "converged": conv, "compliance0": C0, "compliance": Cf, "compliance_ratio": Cf / C0,
           "elements": n, "solid_elements": int(sol.sum()), "kept_elements": int(kept.sum()), "mass_kg": rho * V[sol].sum() * 1000 if rho else None,
           "domain_mass_kg": rho * Vt * 1000 if rho else None, "filter_mm": rad, "keep": keep_names, "cyclic": cyc, "extrude": ext, "mirror": mir, "history": hist}
    jwrite(path("fea", "topo", "topo.json"), out, indent=2); jwrite(path("fea", "topo", "density.json"), sol.astype(int).tolist())
    # surface of the solid set -> cad/topo.stl and viz/topo.json
    Tr = boundary(ids, xyz, tets[sol]); p = xyz[row(Tr)]; nrm = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-30)
    with open(path("cad", "topo.stl"), "w", encoding="utf-8") as f:
        f.write("solid topo\n")
        for q, nv in zip(p, nrm): f.write(f"facet normal {nv[0]:.6g} {nv[1]:.6g} {nv[2]:.6g}\n outer loop\n" + "".join(f"  vertex {v[0]:.6g} {v[1]:.6g} {v[2]:.6g}\n" for v in q) + " endloop\nendfacet\n")
        f.write("endsolid topo\n")
    used = np.unique(Tr); vm = np.full(int(ids.max()) + 1, -1); vm[used] = np.arange(len(used))
    D = viz.read_frd(path("fea", "topo", "job.frd")).get("DISP", []); fields = {}
    if D:
        r_ = np.full(len(vm), -1); r_[D[-1][:, 0].astype(np.int64)] = np.arange(len(D[-1]))
        fields["umag"] = [float(f"{u:.4g}") for u in np.linalg.norm(D[-1][r_[used], 1:4], axis=1)]
    jwrite(path("viz", "topo.json"), {"tag": "topo", "units": "mm, MPa", "vertices": np.round(xyz[row(used)], 4).ravel().tolist(), "triangles": vm[Tr].ravel().tolist(),
           "face_ids": [-1] * len(Tr), "fields": fields, "ranges": {k: [min(v), max(v)] for k, v in fields.items()}, "excluded": []}, separators=(",", ":"))
    mk = lambda v: f"{v:.4g} kg" if v is not None else "n/a"
    write_block("\n".join(["## Topology optimisation (BESO)", "", f"Target volume fraction {vf}, reached {vfin:.4f}. Layout mass {mk(out['mass_kg'])} of a meshed domain {mk(out['domain_mass_kg'])} (from the tet mesh volume, which differs slightly from the CAD volume). "
        f"Compliance {Cf:.5g} vs {C0:.5g} for the full domain (ratio {Cf / C0:.3f}). {len(hist)} iterations, {'converged' if conv else 'stopped at max_iter (not converged)'}. "
        f"Filter {rad:g} mm, {int(kept.sum())} of {n} elements kept solid ({Vk0 / Vt:.1%} vol: {', '.join(keep_names) or 'bc and load regions only'}), constraints: {ctext}.", "", "| Iteration | Volume fraction | Compliance |", "|---|---|---|",
        *[f"| {h['it']} | {h['vf']:.4f} | {h['compliance']:.5g} |" for h in hist if h["it"] % 5 == 0 or h is hist[-1]], f"| final | {vfin:.4f} | {Cf:.5g} |", "",
        "Topology gives a layout, not a Part: re-model cad/part.py from cad/topo.stl, then run the full engine (and size.py) on it."]))
    log(f"end: vf {vfin:.4f}, compliance ratio {Cf / C0:.3f}, {len(hist)} iterations, {'converged' if conv else 'NOT converged'}, {int(sol.sum())} solid elements")
    sys.exit(0 if conv else 1)

try: main()
except SystemExit: raise
except Exception: die(2, "unexpected failure: " + " | ".join(traceback.format_exc().strip().splitlines()[-4:]))
