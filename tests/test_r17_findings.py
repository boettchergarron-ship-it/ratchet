"""Regression checks for the round-17 e2e findings (engine and MCP side). Run natively with pixi: pixi run python tests/test_r17_findings.py (engine check mode
imports build123d/gmsh). F1 runs engine.py in check mode on a setup from stdin; F9 execs model_lines; F2/F4/F5 check the shared code path."""
import json, os, re, subprocess, sys, tempfile
from pathlib import Path

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(HERE, "console"))
src = open(os.path.join(HERE, "engine.py"), encoding="utf-8").read()
msrc = open(os.path.join(HERE, "mcp_server.py"), encoding="utf-8").read()
ssrc = open(os.path.join(HERE, "console", "server.py"), encoding="utf-8").read()
fails = 0


def check(name, ok, info=""):
    global fails
    print(f"{name}: {'PASS' if ok else 'FAIL ' + str(info)[:600]}"); fails += not ok


def engine_check(setup):
    d = tempfile.mkdtemp()
    p = subprocess.run([sys.executable, os.path.join(HERE, "engine.py"), d, "check"], input=json.dumps(setup), capture_output=True, text=True, timeout=120)
    return p.returncode, p.stdout + p.stderr


base = {"material": {"name": "a", "E_MPa": 70000, "nu": 0.33, "yield_MPa": 276}, "mesh": {"size_mm": 3},
        "regions": {"PUSH": {"faces": [2]}, "PIVOT": {"faces": [6]}}, "bcs": [{"region": "PIVOT", "dofs": [1, 2, 3]}],
        "probes": {"vm_max": {"region": "ALL", "field": "S", "comp": "mises", "reduce": "max"}}}

# a force load with "force" and no "vector" names the load and what it needs, not "KeyError 'vector'"
rc, out = engine_check({**base, "loads": [{"type": "force", "region": "PUSH", "force": -5000}]})
check("F1 missing vector names the load", rc == 5 and 'loads[0] (force on "PUSH"): unknown key "force"; a force load takes' in out and "vector" in out and "KeyError" not in out, out)  # the one-table wording names the allowed keys
rc, out = engine_check({**base, "loads": [{"type": "pressure", "region": "PUSH"}]})
check("F1 missing p_MPa names the load", rc == 5 and 'loads[0] (pressure on "PUSH"): needs "p_MPa"' in out and "KeyError" not in out, out)
rc, out = engine_check({**base, "loads": [{"type": "force", "region": "PUSH", "vector": [0, 0, -5000]}]})
check("F1 a good force load still passes the check", "vector" not in out and "KeyError" not in out, out)

# a self-balanced load (net force ~1e-12 N) is judged against its gross force, not the round-off net (pressure and centrifugal pass it to ea)
check("F2 gross load scale", "if sf_ < 1e-3 * gF_: sf_ = gF_" in src and 'abs(l["p_MPa"]) * float(np.linalg.norm(Fc, axis=1).sum())' in src and "ea(st, Fc_, np.zeros(3), Mc_, g_c)" in src)
# the arithmetic of the reported case: residual 1e-8 N against a 20 MPa bore load (gross ~ 2e4 N) is round-off, far under 1%
import numpy as np
Fa, dF, gF = np.array([1e-12, 0, 0]), np.array([1e-8, 0, 0]), 2e4
sf_ = np.linalg.norm(Fa); sf_ = gF if sf_ < 1e-3 * gF else sf_
check("F2 residual % of the gross load is tiny", 100 * np.linalg.norm(dF) / sf_ < 1e-6)

# no convergence probes reads "not checked", never "Converged" / "mesh converged: True"
check("F4 engine log", '"no convergence probes: not checked"' in src and '"mesh_checked": bool(ch)' in src)
check("F4 job_results line", "not checked (no convergence probes" in msrc)
# the engine sets mesh_note (test_engine checks it); the console only relays it: a PASS with that note reads "mesh not checked" in the verdict line
import server as CS
_pd17 = Path(tempfile.mkdtemp(prefix="r17-")); _shown17 = CS.shown_results
CS.shown_results = lambda pd: {"pass": True, "sf": {"value": 3.0, "pass": True}, "sf_required": 1.5, "mesh_note": "mesh not checked (no convergence probes)"}
try: vl17 = CS.verdict_line(_pd17)
finally: CS.shown_results = _shown17
check("F4 list_parts verdict", "mesh not checked (no convergence probes)" in vl17, vl17)

# an empty box region says it touches no material, with the nearest node, and the span has no -3.3e-15
check("F5 empty box hint", "touches no material" in src and "the nearest node is" in src and "round(float(X[:, i].min()), 4) + 0:g" in src)

# the report's model lines name a face region as "Face 6", not raw JSON
ns = {"json": json}
exec(re.search(r"def rlabel.*?\n(?=\S)", src, re.S).group(0), ns)
exec(re.search(r"LOAD_KEYS = .*?\n(?=\n\ndef level_loads)", src, re.S).group(0), ns)  # model_lines reads the one key table
exec(re.search(r"def model_lines.*?\n    return o\n", src, re.S).group(0), ns)
o = " ".join(ns["model_lines"]({"material": {"name": "6061", "E_MPa": 69000, "nu": 0.33, "yield_MPa": 276}, "bcs": [{"region": {"faces": [6]}, "dofs": [1, 2, 3]}],
                                "loads": [{"type": "distributed", "region": {"faces": [2]}, "vector": [0, 0, -1000]}]}))
check("F9 plain face words", "Supports: Face 6 held in x, y, z." in o and "Loads: distributed on Face 2, vector [0, 0, -1000] N." in o and '{"faces"' not in o, o)

print("FAILED" if fails else "ALL PASS"); sys.exit(1 if fails else 0)
