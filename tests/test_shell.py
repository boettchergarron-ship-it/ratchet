"""Shell element (S6) benchmarks: runs parts/shell-*/ through engine.py natively, one at a time, each in a fresh temp copy.
Strip, plates: the checks inside each setup.json (beam / plate theory) must pass. Bent L-bracket: shell tip_ux within 5% of the solid tet10 run.
Usage (from the repository folder): pixi run python tests/test_shell.py [part ...]   Exit 1 on any failure."""
import json, os, shutil, subprocess, sys, tempfile, time
import testkit

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = 0

def run(part):
    tmp = tempfile.mkdtemp(prefix="shell-")
    try:
        shutil.copytree(os.path.join(APP, "parts", part), os.path.join(tmp, part))
        t = time.time()
        r = testkit.run("engine.py", os.path.join(tmp, part))
        p = os.path.join(tmp, part, "results.json")
        return r, (json.load(open(p)) if os.path.exists(p) else None), time.time() - t
    finally: shutil.rmtree(tmp, ignore_errors=True)

def cond(label, ok, note=""):
    global fails
    fails += not ok; print(f"  {label}: {note} {'PASS' if ok else 'FAIL'}")

def checks(res):  # the analytic checks written in the part's setup.json
    for c in res["checks"]: cond(c["probe"], c["pass"], f"{c['fea']:.6g} vs {c['target']:.6g} ({c['err_pct']:+.2f}%, limit {c['tol_pct']}%, {c['source']})")

def bracket(res):  # shell vs the same STEP solved with tet10
    global solid
    sh = res["levels"]["fine"]["probes"]["tip_ux"]; so = solid["levels"]["fine"]["probes"]["tip_ux"]; err = 100 * (sh / so - 1)
    cond("tip_ux shell vs solid", abs(err) <= 5, f"{sh:.5g} vs {so:.5g} ({err:+.2f}%, limit 5%)")
    print(f"  nodes shell {res['levels']['coarse']['nodes']}/{res['levels']['fine']['nodes']}, solid {solid['levels']['coarse']['nodes']}/{solid['levels']['fine']['nodes']} (coarse/fine)")

solid = None
PARTS = ["shell-strip-01", "shell-plate-ss-01", "shell-disc-01", "shell-lbracket-01"]
want = sys.argv[1:] or PARTS
if "shell-lbracket-01" in want:
    r, solid, dt = run("shell-lbracket-solid-01"); print(f"shell-lbracket-solid-01: exit {r.returncode} {dt:.0f} s")
    if solid is None: print(r.stdout[-800:], r.stderr[-400:]); fails += 1; want.remove("shell-lbracket-01")
for part in want:
    r, res, dt = run(part); print(f"{part}: exit {r.returncode} {dt:.0f} s")
    if res is None: print(r.stdout[-800:], r.stderr[-400:]); fails += 1; continue
    cond("engine exit 0", r.returncode == 0, f"exit {r.returncode}")
    try: (bracket if part == "shell-lbracket-01" else checks)(res)
    except (KeyError, TypeError, IndexError) as ex: print(f"  FAIL: results.json lacks {ex!r}"); fails += 1
sys.exit(1 if fails else 0)
