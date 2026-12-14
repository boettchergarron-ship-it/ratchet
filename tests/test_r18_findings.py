"""Regression checks for the round-18 e2e findings (engine and MCP side). Run natively with pixi: pixi run python tests/test_r18_findings.py.
F2 execs model_lines on a cyl bc; F4 checks the equilibrium rows name the reference of each residual %."""
import json, os, re, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(HERE, "engine.py"), encoding="utf-8").read()
msrc = open(os.path.join(HERE, "mcp_server.py"), encoding="utf-8").read()
fails = 0


def check(name, ok, info=""):
    global fails
    print(f"{name}: {'PASS' if ok else 'FAIL ' + str(info)[:600]}"); fails += not ok


# a cyl bc reads radial / tangential / axial with its axis, never global x, z
ns = {"json": json}
exec(re.search(r"def rlabel.*?\n(?=\S)", src, re.S).group(0), ns)
exec(re.search(r"LOAD_KEYS = .*?\n(?=\n\ndef level_loads)", src, re.S).group(0), ns)  # the key table model_lines reads
exec(re.search(r"def model_lines.*?\n    return o\n", src, re.S).group(0), ns)
o = " ".join(ns["model_lines"]({"material": {"name": "6061", "E_MPa": 69000, "nu": 0.33, "yield_MPa": 276},
                                "bcs": [{"region": "PIVOT", "dofs": [1, 3], "cyl": {"axis": "x", "center": [4, 20, 20]}}, {"region": "FIX", "dofs": [1, 2, 3]}]}))
check("F2 cyl bc in words", "PIVOT held radial, axial (cylindrical about x through [4, 20, 20])" in o and "FIX held in x, y, z" in o and "held in x, z" not in o, o)

# each residual % names its reference (|F|, |M| or F x model size), in the report table and in job_results
check("F4 engine stores the references", '"force_residual_ref"' in src and '"moment_residual_ref"' in src and "x model size" in src)
check("F4 report table prints them", "rf_(e['moment_residual_pct'], e.get('moment_residual_ref'))" in src and "rf_(e['force_residual_pct'], e.get('force_residual_ref'))" in src)
check("F4 job_results prints them", "e.get('moment_residual_ref')" in msrc)
diag, sf_, Ma = 60.0, 1000.0, 25000.0  # the round-18 bolted joint: |M| 25000 < 1000 N x 60 mm, so the reference is F x size
sm_ = max(Ma, sf_ * diag); check("F4 bolted-joint reference recomputes", abs(100 * 102.55 / sm_ - 0.171) < 0.001, 100 * 102.55 / sm_)

print("FAILED" if fails else "ALL PASS"); sys.exit(1 if fails else 0)
