"""Tests for size.py. From the repository folder: pixi run python tests/test_size.py  -> runs the synthetic search test and the plate-size-01 FEA test natively.
pixi run python tests/test_size.py --synthetic  (needs numpy only)."""
import json, os, shutil, subprocess, sys, tempfile, time
import testkit

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def synthetic():  # mass = 1 + 2a + b, margin = a*b/6 >= 1 -> optimum a = sqrt(3), b = 2 sqrt(3), mass 1 + 4 sqrt(3)
    import numpy as np, size
    opt, n = 1 + 4 * 3 ** .5, [0]
    def ev(x):
        n[0] += 1; return 1 + 2 * x[0] + x[1], np.array([x[0] * x[1] / 6])
    hist = size.search(ev, [[1, 5], [1, 7]], [3, 4], 14)
    best = min(r[0] for _, r in hist if r and r[1][0] >= 1)
    err = 100 * (best / opt - 1)
    print(f"synthetic: best mass {best:.4f} vs optimum {opt:.4f} ({err:+.2f}%), {n[0]} evaluations  {'PASS' if err < 2 and n[0] <= 15 else 'FAIL'}")
    return err < 2 and n[0] <= 15

def restore_rc():  # stubbed run_engine: a failed or signal-killed (-9 OOM) restore marks results stale; a killed confirm never confirms
    import size
    def case(conf, rest):
        d = tempfile.mkdtemp(prefix="rc-"); calls = []
        try:
            os.makedirs(os.path.join(d, "cad")); open(os.path.join(d, "cad", "part.py"), "w").write("# dummy\n")
            json.dump({"t": 5.0}, open(os.path.join(d, "cad", "params.json"), "w")); json.dump({"mass_kg": 0.5}, open(os.path.join(d, "cad", "props.json"), "w"))
            json.dump({"material": {"yield_MPa": 200.0}, "criteria": {"stress_probe": "vm", "sf_required": 1.5}, "optimize": {"params": {"t": [2.0, 8.0]}, "runs": 4, "confirm": 1}}, open(os.path.join(d, "setup.json"), "w"))
            json.dump({"converged": True, "sf": {"value": 2.0}, "levels": {"fine": {"probes": {}}}}, open(os.path.join(d, "results.json"), "w"))  # stale earlier results
            def fake(t, *mode):
                calls.append(mode)
                if mode == ("coarse",):
                    pf = os.path.join(t, "cad", "params.json"); v = json.load(open(pf))["t"] if os.path.exists(pf) else 5.0
                    os.makedirs(os.path.join(t, "fea", "coarse"), exist_ok=True)
                    json.dump({"mass_kg": 0.1 * v, "sf": 0.5 * v, "probes": {}}, open(os.path.join(t, "fea", "coarse", "level.json"), "w")); return 0
                if calls.count(()) == 1:
                    if conf in (0, 1): json.dump({"converged": True, "sf": {"value": 0.9}, "levels": {"fine": {"probes": {}}}}, open(os.path.join(t, "results.json"), "w"))
                    return conf
                return rest
            o, size.run_engine = size.run_engine, fake
            try: size.main(d)
            except SystemExit: pass
            finally: size.run_engine = o
            sj = json.load(open(os.path.join(d, "optimize", "size.json"))); return sj["status"], bool(sj.get("results_stale"))
        finally: shutil.rmtree(d, ignore_errors=True)
    r = {k: case(*k) for k in ((1, 2), (1, -9), (1, 0), (-9, 2))}
    ok = r[(1, 2)][1] and r[(1, -9)][1] and not r[(1, 0)][1] and r[(-9, 2)][0] != "confirmed"
    print(f"restore exit code checked (stub run_engine): {r} {'PASS' if ok else 'FAIL'}")
    return ok

def pyrun(script, *args):
    return testkit.run(script, *args)

def stage(tmp, name):
    for f in ("brief.json", "setup.json", os.path.join("cad", "part.py")):
        os.makedirs(os.path.dirname(os.path.join(tmp, name, f)), exist_ok=True); shutil.copy(os.path.join(APP, "parts", "plate-size-01", f), os.path.join(tmp, name, f))

def fea():
    tmp = tempfile.mkdtemp(prefix="size-")
    try:
        stage(tmp, "base"); r = pyrun("engine.py", os.path.join(tmp, "base"))  # fine SF of the t = 5 baseline
        sf5 = json.load(open(os.path.join(tmp, "base", "results.json")))["sf"]["value"]
        stage(tmp, "plate-size-01"); t0 = time.time(); r = pyrun("size.py", os.path.join(tmp, "plate-size-01")); wall = time.time() - t0
        P = os.path.join(tmp, "plate-size-01"); print(r.stdout[-1500:] if r.returncode else "")
        S = json.load(open(os.path.join(P, "optimize", "size.json"))); b = S["best"] or {}
        sf, t = b.get("values", {}).get("sf"), b.get("params", {}).get("t")
        tp = 5 * 1.5 / sf5
        # band: the fine SF at one t spreads ~0.5% between runs (measured: t 5.383 gave 1.541 and 1.548) and the SF-vs-t slope is ~2% per 0.08 mm, so a 3% upper band failed on noise; 5% keeps the check on overshoot
        ok = r.returncode == 0 and sf is not None and 1.5 <= sf <= 1.5 * 1.05 and abs(t / tp - 1) < 0.03
        print(f"plate-size-01: exit {r.returncode}  baseline fine SF(5) {sf5:.3f} -> predicted t* {tp:.3f}; found t {t} fine SF {sf and round(sf, 3)} mass {b.get('mass_kg')} kg "
              f"({b.get('mass_change_pct') and round(b['mass_change_pct'], 1)}% vs baseline), {len(S['runs'])} coarse runs, {len(S['confirm_attempts'])} confirm(s), {wall:.0f} s  {'PASS' if ok else 'FAIL'}")
        return ok
    finally: shutil.rmtree(tmp, ignore_errors=True)

if "--synthetic" in sys.argv: sys.exit(0 if synthetic() and restore_rc() else 1)
r = pyrun("tests/test_size.py", "--synthetic")
print(r.stdout.strip() or r.stderr[-800:])
a = r.returncode == 0
sys.exit(0 if fea() and a else 1)
