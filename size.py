"""Size optimizer: setup.json "optimize" block -> coarse engine runs, response surfaces, lightest feasible design, full confirm run.
Usage: python size.py <part_dir>   Exit: 0 confirmed, 1 nothing confirmed (or no sensitivity: part.py ignores the params), 2 tool failure, 5 invalid optimize block."""
import sys, os, json, subprocess, datetime, shutil
import oskit  # first: puts the environment's DLL folders on PATH, or numpy's BLAS/LAPACK dies (oskit.fix_dll_path)
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from contract import splice_report

APP = os.path.dirname(os.path.abspath(__file__))
SKIP = {"part.step", "part.new.step", "props.new.json", "faces.json", "props.json", "params.json"}  # engine outputs and the file we write
FLOOR = 1.03  # surrogate margin wanted so the true coarse margin lands above 1

# --- search: pure, evaluate(x) -> (mass, margins) or None (infeasible run); margins m >= 1 pass
def feats(U, quad):
    c = [np.ones(len(U)), *U.T]
    if quad: c += [U[:, i] * U[:, j] for i in range(U.shape[1]) for j in range(i, U.shape[1])]
    return np.stack(c, 1)
def fit(U, y, c):  # least squares in [0, 1] coordinates, quadratic once there are more points than terms; points near c count more
    k = U.shape[1]; quad = len(U) > 1 + k + k * (k + 1) // 2; s = 1 / (1 + (np.linalg.norm(U - c, axis=1) / 0.15) ** 2)
    w = np.linalg.lstsq(feats(U, quad) * s[:, None], y * s, rcond=None)[0]
    return lambda V: feats(V, quad) @ w
def propose(U, mass, M, req, rng):  # next point: least predicted mass with every predicted margin >= req
    ok = (M >= 1).all(1); b = U[ok][mass[ok].argmin()] if ok.any() else U[M.min(1).argmax()]
    C = np.vstack([rng.random((4000, U.shape[1])), np.clip(b + 0.05 * rng.standard_normal((1000, U.shape[1])), 0, 1)])
    pm = fit(U, np.log(mass), b)(C)
    pg = np.stack([fit(U, np.log(np.maximum(M[:, i], 1e-6)), b)(C) for i in range(M.shape[1])], 1) - np.log(req)
    g = (pg >= 0).all(1)
    return C[np.nonzero(g)[0][pm[g].argmin()]] if g.any() else C[pg.min(1).argmax()]
def arrays(hist, lo, hi):  # hist [(x, result|None)] -> normalised points, mass, margins of the runs that produced a result
    g = [(x, r) for x, r in hist if r]
    return (np.array([(x - lo) / (hi - lo) for x, _ in g]), np.array([r[0] for _, r in g]), np.array([r[1] for _, r in g]))
def search(evaluate, bounds, baseline, runs, seed=0, req=None, hist=None):
    lo, hi = np.array(bounds, float).T; k = len(lo); rng = np.random.default_rng(seed); hist = [] if hist is None else hist
    ev = lambda u: hist.append((lo + u * (hi - lo), evaluate(lo + u * (hi - lo))))
    ev((np.array(baseline, float) - lo) / (hi - lo))
    n0 = max(k + 2, runs // 2)
    L = np.stack([(rng.permutation(n0) + rng.random(n0)) / n0 for _ in range(k)], 1)  # Latin hypercube
    for u in L[:max(0, runs - len(hist))]: ev(u)
    while len(hist) < runs:
        if sum(1 for _, r in hist if r) < 2: break
        U, mass, M = arrays(hist, lo, hi)
        u = propose(U, mass, M, np.full(M.shape[1], FLOOR) if req is None else req, rng)
        d = np.linalg.norm(np.array([(x - lo) / (hi - lo) for x, _ in hist]) - u, axis=1)
        if any(dd < 0.01 and r and (r[1] >= 1).all() for dd, (_, r) in zip(d, hist)) or (d < 0.01).sum() > 2: break  # nothing new to learn
        ev(u)
    return hist

# --- engine plumbing
def margin(v, kind, req):
    if v is None: return 1e-6
    if kind == "min": return v / req if v > 0 else 1e-6
    return req / v if v > 0 else 1e6

def why(d):  # one-line reason an engine run failed: the last line of the last message in its log.jsonl
    try: m = json.loads([l for l in open(os.path.join(d, "log.jsonl"), encoding="utf-8").read().splitlines() if l.strip()][-1])["msg"]
    except (OSError, ValueError, IndexError, KeyError): return "no log"
    return m.split(" | ")[-1].strip()[:240]

def run_engine(d, *mode):
    try: return subprocess.run([sys.executable, "engine.py", d, *mode], cwd=APP, capture_output=True, text=True, timeout=1800, encoding="utf-8", errors="replace").returncode
    except subprocess.TimeoutExpired: return 2

def stage(P, dst, setup, params):  # candidate folder: setup, brief, cad/ sources, inputs/, params.json
    shutil.rmtree(dst, ignore_errors=True); os.makedirs(os.path.join(dst, "cad"))
    shutil.copy(os.path.join(P, setup), os.path.join(dst, "setup.json"))
    if os.path.exists(os.path.join(P, "brief.json")): shutil.copy(os.path.join(P, "brief.json"), dst)
    for f in os.listdir(os.path.join(P, "cad")):
        if f not in SKIP and os.path.isfile(os.path.join(P, "cad", f)): shutil.copy(os.path.join(P, "cad", f), os.path.join(dst, "cad"))
    if os.path.isdir(os.path.join(P, "inputs")): shutil.copytree(os.path.join(P, "inputs"), os.path.join(dst, "inputs"))
    if params is not None: json.dump(params, open(os.path.join(dst, "cad", "params.json"), "w", encoding="utf-8"), indent=2)  # None: part.py's own defaults

def main(P):
    def log(msg):
        with open(os.path.join(P, "log.jsonl"), "a", encoding="utf-8") as f: f.write(json.dumps({"t": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "step": "optimize", "msg": msg}) + "\n")
        print(f"[optimize] {msg}", flush=True)
    def die(code, msg): log(msg); sys.exit(code)
    J = lambda f: json.load(open(os.path.join(P, f), encoding="utf-8"))
    try: S = J("setup.json")
    except (OSError, ValueError): die(5, "setup.json missing or not valid JSON")
    O = S.get("optimize")
    if not isinstance(O, dict): die(5, "setup.json has no optimize block")
    # --- validate and build the constraint list
    def bad(m): die(5, "invalid optimize block: " + m)
    pr = O.get("params")
    if not isinstance(pr, dict) or not pr: bad("params missing")
    for n, v in pr.items():
        if not (isinstance(v, list) and len(v) == 2 and all(isinstance(a, (int, float)) for a in v) and v[0] < v[1]): bad(f"param {n!r} needs [lo, hi] with lo < hi")
    if O.get("objective", "mass") != "mass": bad("objective must be mass")
    names = list(pr); lo, hi = np.array([pr[n] for n in names], float).T
    cons, setups = [], {}  # setups: stem -> setup file name, for limits on other setups
    if S.get("criteria"): cons.append({"name": "sf", "kind": "min", "required": S["criteria"]["sf_required"], "source": "criteria.sf_required", "stem": None})
    if S.get("fatigue"): cons.append({"name": "fatigue_n", "kind": "min", "required": S["fatigue"].get("sf_required", 1.0), "source": "fatigue.sf_required", "stem": None})
    for l in O.get("limits", []):
        f = l.get("setup"); T = S
        if f:
            if not os.path.isfile(os.path.join(P, f)): bad(f"unknown setup file {f!r}")
            try: T = J(f)
            except ValueError: bad(f"{f} is not valid JSON")
        N = T.get("buckle" if T.get("analysis") == "buckle" else "modes", 0) if T.get("analysis") in ("buckle", "modal") else 0
        ok = set(T.get("probes", {})) | {f"{'bf' if T.get('analysis') == 'buckle' else 'f'}{k}" for k in range(1, N + 1)}
        if l.get("probe") not in ok: bad(f"unknown probe {l.get('probe')!r} in limits" + (f" of {f}" if f else ""))
        stem = os.path.splitext(f)[0] if f else None
        if f: setups[stem] = f
        ks = [k for k in ("min", "max") if k in l]
        if not ks: bad(f"limit on {l.get('probe')} needs min or max")
        cons += [{"name": f"{stem}:{l.get('probe')}" if f else l["probe"], "kind": k, "required": l[k], "source": "limits", "stem": stem, "probe": l["probe"]} for k in ks]
    if not cons: bad("no constraint (no criteria, fatigue block or limits)")
    runs_n, conf_n = int(O.get("runs", 12)), int(O.get("confirm", 2))
    p0 = os.path.join(P, "cad", "params.json"); orig = open(p0, encoding="utf-8").read() if os.path.exists(p0) else None
    cur = json.loads(orig) if orig else {}
    base = [float(cur.get(n, (a + b) / 2)) for n, a, b in zip(names, lo, hi)]
    base_params = dict(zip(names, base))

    def values(lv, Lx):  # constraint name -> value from a level.json-like dict (Lx: stem -> dict of its probes)
        out = {}
        for c in cons:
            if c["name"] == "sf": out["sf"] = lv.get("sf")
            elif c["name"] == "fatigue_n": out["fatigue_n"] = (lv.get("fatigue") or {}).get("n_min")
            else: out[c["name"]] = (Lx[c["stem"]] if c["stem"] else lv["probes"]).get(c["probe"])
        return out
    marg = lambda vals: {c["name"]: margin(vals[c["name"]], c["kind"], c["required"]) for c in cons}
    runs = []
    def coarse(rid, pa):  # coarse engine run of the main setup and every extra setup -> run record
        d = os.path.join(P, "optimize", "size", rid); stage(P, d, "setup.json", pa); rc = run_engine(d, "coarse"); Lx = {}; bad = d
        for stem, f in setups.items():
            if rc: break
            dx = f"{d}-{stem}"; stage(P, dx, f, pa); rc = run_engine(dx, "coarse"); bad = dx
            if not rc: Lx[stem] = json.load(open(os.path.join(dx, "fea", "coarse", "level.json"), encoding="utf-8"))["probes"]
        if rc == 5:
            w = why(bad); hint = f" (the regions in setup.json are fixed coordinates: if one of {', '.join(names)} moves the feature this region sits on, write its coordinates as \"=expr\" in the params, see CONTRACT.md)" if "no nodes" in w or "nearest node" in w else ""
            die(5, f"{rid} {pa}: engine rejected the setup (exit 5): {w}{hint}; see optimize/size/{rid}/log.jsonl")
        r = {"id": rid, "params": pa, "mass_kg": None, "values": {}, "margins": {}, "feasible": False, "rc": rc, "level": "coarse"}
        if rc: r["reason"] = why(bad); return r
        lv = json.load(open(os.path.join(d, "fea", "coarse", "level.json"), encoding="utf-8")); r["mass_kg"] = lv["mass_kg"]
        for dd in [d] + [f"{d}-{s_}" for s_ in setups]:  # drop the heavy files; level.json, viz and logs stay for inspection
            shutil.rmtree(os.path.join(dd, "mesh"), ignore_errors=True)
            if os.path.exists(os.path.join(dd, "fea", "coarse", "job.frd")): os.remove(os.path.join(dd, "fea", "coarse", "job.frd"))
        r["values"] = values(lv, Lx); r["margins"] = marg(r["values"]); r["feasible"] = all(m >= 1 for m in r["margins"].values())
        return r
    def evaluate(x):
        rid = f"r{len(runs) + 1:02d}"; pa = {n: round(float(v), 4) for n, v in zip(names, x)}
        r = coarse(rid, pa); runs.append(r); rc = r["rc"]
        if rc: log(f"{rid} {pa}: engine exit {rc}, infeasible: {r['reason']}"); return None
        log(f"{rid} {pa}: mass {r['mass_kg']:.4g} kg, margins " + " ".join(f"{k} {v:.3f}" for k, v in r["margins"].items()) + (" feasible" if r["feasible"] else " infeasible"))
        return r["mass_kg"], np.array([r["margins"][c["name"]] for c in cons])
    log(f"start: {len(names)} param(s), {len(cons)} constraint(s), {runs_n} coarse runs")
    if runs_n <= max(len(names) + 2, runs_n // 2) + 1: log(f"WARNING: {runs_n} coarse runs is too few for {len(names)} param(s): the space-filling start uses them all, so 0 surrogate refinement iterations will run; use at least {max(len(names) + 2, runs_n // 2) + 2} runs")
    d0 = None
    if orig is None:  # no cad/params.json: the current design is part.py's own defaults, not the midpoint the search starts from
        d0 = coarse("r00-defaults", None)
        log("baseline: part.py defaults (no cad/params.json)" + (f": mass {d0['mass_kg']:.4g} kg" if not d0["rc"] else f": engine exit {d0['rc']}, baseline unknown"))
    hist = search(evaluate, [pr[n] for n in names], base, runs_n)
    if not any(r["rc"] == 0 for r in runs): die(2, "no coarse run completed; see optimize/size/r01/log.jsonl")
    b0 = (d0 if not d0["rc"] else None) if d0 else runs[0] if runs[0]["rc"] == 0 else None
    fv = lambda v: "n/a" if v is None else f"{v:.4g}"
    def fails(r):  # the constraints a run misses, e.g. "fatigue_n 0.96 < 1.0"
        return ", ".join(f"{c['name']} {fv(r['values'].get(c['name']))} {'<' if c['kind'] == 'min' else '>'} {c['required']}" for c in cons if r["margins"].get(c["name"], 1) < 1)
    b_inf = f"baseline infeasible: {fails(b0)}" if b0 and not b0["feasible"] else None
    if b_inf: log(b_inf + " (coarse): any mass change below is the cost of becoming feasible, not a regression")
    out = {"status": "no feasible run", "objective": "mass", "params": pr, "constraints": [{k: c[k] for k in ("name", "kind", "required", "source")} for c in cons],
           "baseline": {"params": base_params if orig is not None else None, "source": "cad/params.json" if orig is not None else "part.py defaults",
                        "mass_kg": b0 and b0["mass_kg"], "margins": b0 and b0["margins"], "values": b0 and b0["values"],
                        "feasible": b0 and b0["feasible"], "infeasible_reason": b_inf}, "runs": runs, "best": None, "confirm_attempts": []}
    rng = np.random.default_rng(1); req = np.full(len(cons), FLOOR)
    best = min((r for r in runs if r["feasible"]), key=lambda r: r["mass_kg"], default=None)
    ok_ = [r for r in runs if r["rc"] == 0]
    same = lambda a: np.allclose(np.array(a, float), float(a[0]), rtol=1e-6, atol=0, equal_nan=True)
    if len({tuple(r["params"].values()) for r in ok_}) > 1 and same([r["mass_kg"] or np.nan for r in ok_]) and all(same([np.nan if r["values"].get(c["name"]) is None else r["values"][c["name"]] for r in ok_]) for c in cons):
        log(f"no sensitivity: {len(ok_)} runs with different {', '.join(names)} gave the same mass and constraint values; cad/part.py does not read these params from cad/params.json")
        out["status"] = "no sensitivity"; best = None
    for a in range(conf_n if best else 0):
        # --- confirm: full engine on the part folder with the candidate's params, and on each extra setup
        pa = best["params"]; json.dump({**cur, **pa}, open(p0, "w", encoding="utf-8"), indent=2); log(f"confirm {a + 1}: {best['id']} {pa}")
        rcs = [run_engine(P)]; Lx = {}
        for stem, f in setups.items():
            dx = os.path.join(P, "optimize", "size", f"confirm-{stem}"); stage(P, dx, f, pa); rcs.append(run_engine(dx))
            if rcs[-1] in (0, 1): Lx[stem] = json.load(open(os.path.join(dx, "results.json"), encoding="utf-8"))["levels"]["fine"]["probes"]
        rc = next((c for c in rcs if c not in (0, 1)), 0)  # a signal kill (-9 OOM) is a failure too
        if rc == 5: die(5, "engine rejected the setup in the confirm run (exit 5)")
        at = {"attempt": a + 1, "run": best["id"], "params": pa, "rc": rc, "pass": False}
        if rc in (0, 1):
            R = J("results.json"); fvd = {"probes": R["levels"]["fine"]["probes"], "sf": (R.get("sf") or {}).get("value"), "fatigue": R.get("fatigue")}
            at["values"] = values(fvd, Lx); at["margins"] = marg(at["values"]); at["pass"] = all(m >= 1 for m in at["margins"].values())
            at["converged"] = R["converged"]; at["mass_kg"] = J(os.path.join("cad", "props.json"))["mass_kg"]
            log(f"confirm {a + 1} fine margins " + " ".join(f"{k} {v:.3f}" for k, v in at["margins"].items()) + (" PASS" if at["pass"] else " FAIL"))
        else: log(f"confirm {a + 1}: engine exit {rc}")
        out["confirm_attempts"].append(at)
        if at["pass"]:
            bm = b0 and b0["mass_kg"]
            out["best"] = {"params": pa, "mass_kg": at["mass_kg"], "mass_change_pct": bm and 100 * (at["mass_kg"] / bm - 1), "baseline_feasible": b0 and b0["feasible"], "values": at["values"], "margins": at["margins"], "converged": at["converged"], "level": "fine"}
            out["status"] = "confirmed"
            for stem in setups:  # stage the confirmed extra analyses in analyses/<name>/, so the console and the zip show them
                dst = os.path.join(P, "analyses", stem[6:] if stem.startswith("setup-") else stem); shutil.rmtree(dst, ignore_errors=True)
                shutil.copytree(os.path.join(P, "optimize", "size", f"confirm-{stem}"), dst)
            break
        out["status"] = "confirm failed"
        if a + 1 < conf_n and "margins" in at:  # calibrate: raise the surrogate requirement by the coarse/fine margin ratio, re-pick
            for i, c in enumerate(cons):
                if at["margins"][c["name"]] < best["margins"][c["name"]]: req[i] = max(req[i], 1.01 * best["margins"][c["name"]] / at["margins"][c["name"]])  # coarse margin that gives fine 1.01
            u = propose(*arrays(hist, lo, hi), req, rng); res = evaluate(lo + u * (hi - lo)); hist.append((lo + u * (hi - lo), res))
            best = runs[-1] if runs[-1]["feasible"] else None
            if not best: break
        else: break
    if out["status"] == "confirm failed":  # put the part back as it was and make results.json match it
        if orig is None: os.remove(p0)
        else: open(p0, "w", encoding="utf-8").write(orig)
        rc = run_engine(P)
        if rc not in (0, 1): out["results_stale"] = True; log(f"no confirmed design: original params restored, but the restore engine run failed (exit {rc}): results.json is stale (from a candidate run), re-run engine.py")
        else: log("no confirmed design: original params restored")
    json.dump(out, open(os.path.join(P, "optimize", "size.json"), "w", encoding="utf-8"), indent=2)
    # --- report block
    bs, f = out["best"], fv
    t = ["## Size optimization (size.py)", "", f"Status: **{out['status']}**. Minimise mass over " + ", ".join(f"{n} in [{a}, {b}]" for n, (a, b) in pr.items()) + f". {len(runs)} coarse runs, {len(out['confirm_attempts'])} confirm attempt(s)." + (f" Fine run {'converged' if bs['converged'] else '**Unconverged**'}." if bs else ""), ""]
    if bs and b0:
        t += [f"**{b_inf}** (coarse run): the mass change below is the cost of becoming feasible, not a regression." if b_inf else "", "", "| | Baseline (coarse" + (", infeasible" if b_inf else "") + ") | Best (fine) | Required |", "|---|---|---|---|"] + [f"| {n} (param) | {f'{base_params[n]:.4g}' if orig is not None else 'part.py default'} | {bs['params'][n]:.4g} | |" for n in names]
        t += [f"| mass (kg) | {f(b0['mass_kg'])} | {f(bs['mass_kg'])} ({bs['mass_change_pct']:+.1f}%) | |"]
        t += [f"| {c['name']} | {f(b0['values'].get(c['name']))} | {f(bs['values'].get(c['name']))} | {'>=' if c['kind'] == 'min' else '<='} {c['required']} |" for c in cons] + [""]
    for at in out["confirm_attempts"]:  # what the fine confirm runs found (the coarse table's "Feasible" is the coarse verdict only)
        t += [f"Confirm {at['attempt']} (run {at['run']}, " + ", ".join(f"{k} {v:.4g}" for k, v in at["params"].items()) + "): " + (f"engine exit {at['rc']}" if at["rc"] not in (0, 1) else "fine " + ", ".join(f"{k} {f(at['values'].get(k))} (margin {m:.3f})" for k, m in at["margins"].items()) + (" PASS" if at["pass"] else " FAIL: " + ", ".join(k for k, m in at["margins"].items() if m < 1) + " below required")) + "."]
    if out["status"] == "confirm failed": t += ["", "No candidate passed the fine confirm run, so the original params were restored."]
    t += [""]
    if out.get("results_stale"): t += ["**Stale results:** the engine run that restores the original params failed, so results.json does not match cad/params.json. Re-run engine.py.", ""]
    t += ["| Run | " + " | ".join(names) + " | mass (kg) | " + " | ".join(c["name"] for c in cons) + " | Feasible (coarse) |", "|---" * (len(names) + len(cons) + 3) + "|"]
    t += [f"| {r['id']} | " + " | ".join(f"{r['params'][n]:.4g}" for n in names) + f" | {f(r['mass_kg'])} | " + " | ".join(f(r["values"].get(c["name"])) for c in cons) + f" | {'yes' if r['feasible'] else 'no' if not r['rc'] else 'failed'} |" for r in runs]
    splice_report(os.path.join(P, "report.md"), "size", "\n".join(t))
    log(f"{out['status']}" + (f": {bs['params']} mass {bs['mass_kg']:.4g} kg ({bs['mass_change_pct']:+.1f}% vs {'infeasible ' if b_inf else ''}baseline)" if bs and bs["mass_change_pct"] is not None else ""))
    sys.exit(0 if out["status"] == "confirmed" else 1)  # "no sensitivity" exits 1: nothing was optimized

if __name__ == "__main__":
    for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8", errors="replace")  # UTF-8 stdout whatever the Windows code page
    try: main(os.path.abspath(sys.argv[1]))
    except SystemExit: raise
    except Exception:
        import traceback; print("[optimize] unexpected failure: " + " | ".join(traceback.format_exc().strip().splitlines()[-4:])); sys.exit(2)
