"""Extra analyses after a full solve (jobs.extra_setup, jobs.extra_analyses). Run from the repository folder: pixi run python tests/test_extra_analyses.py
Hand-worked cases: a ticked modal checkbox stages analyses/modal/ with analysis modal and 6 modes (the setup's steps, probes, criteria, fatigue and optimize
left out); a ticked buckle keeps the static loads with 3 buckle modes; a shell has no such analysis; fatigue is not an Analyses checkbox, so nothing runs
for it; a failed engine run is noted and the main result stays as it is."""
import json, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE / "console"))
import contract  # noqa: E402
import jobs  # noqa: E402
import size  # noqa: E402

fails, n = [], [0]
def check(name, ok):
    n[0] += 1
    print(("PASS " if ok else "FAIL ") + name)
    if not ok: fails.append(name)

S = {"analysis": "static", "material": {"E_MPa": 200000, "nu": 0.3, "density_t_mm3": 7.85e-9, "yield_MPa": 500}, "mesh": {"size_mm": 2},
     "loads": [{"type": "force", "F": [0, 0, -100]}], "steps": [{"name": "a", "loads": []}], "probes": {"p": {}}, "convergence": {"probes": ["p"]}, "checks": [{"probe": "p", "target": 1}], "criteria": {"exclude": []},
     "optimize": {}, "fatigue": {}, "fdm": {}}
m = jobs.extra_setup(S, "modal")
check("modal setup: analysis modal with 6 modes", m["analysis"] == "modal" and m["modes"] == 6)
check("modal setup: steps, probes, convergence, checks, criteria, fatigue, optimize left out; loads empty", not {"steps", "probes", "convergence", "checks", "fatigue", "optimize", "fdm"} & set(m) and m["loads"] == [] and m["criteria"] == {})
check("modal setup keeps the material and mesh", m["material"] == S["material"] and m["mesh"] == S["mesh"])
b = jobs.extra_setup(S, "buckle")
check("buckle setup: 3 buckle modes and the static loads", b["analysis"] == "buckle" and b["buckle"] == 3 and b["loads"] == S["loads"] and "modes" not in b)
check("shell has no modal or buckle analysis", jobs.extra_setup({**S, "shell": {"t": 1}}, "modal") is None)

def run(analyses, rc_engine=0, setup=S):
    pd = Path(tempfile.mkdtemp())
    (pd / "cad").mkdir(); (pd / "cad" / "part.py").write_text("part = None\n", encoding="utf-8")
    (pd / "brief.json").write_text(json.dumps({"process": "mill", "analyses": analyses}), encoding="utf-8")
    (pd / "setup.json").write_text(json.dumps(setup), encoding="utf-8")
    calls, notes = [], []
    orig = size.run_engine
    size.run_engine = lambda d, *mode: (calls.append(Path(d).name), rc_engine)[1]
    try: jobs.extra_analyses(pd, notes.append)
    finally: size.run_engine = orig
    return pd, calls, notes

pd, calls, notes = run(["modal", "buckle", "fatigue"])
check("ticked modal and buckle each run once; fatigue does not", calls == ["modal", "buckle"])
sm = json.loads((pd / "analyses" / "modal" / "setup.json").read_text(encoding="utf-8"))
check("analyses/modal/setup.json is the modal setup, with brief and cad staged", sm["analysis"] == "modal" and sm["modes"] == 6 and (pd / "analyses" / "modal" / "brief.json").is_file() and (pd / "analyses" / "modal" / "cad" / "part.py").is_file())
check("the extra setup is also kept under .mcp", json.loads((pd / ".mcp" / "analysis-buckle.json").read_text(encoding="utf-8"))["buckle"] == 3)
check("a solved extra run is noted", any("Extra analysis modal solved" in x for x in notes) and any("Extra analysis buckle solved" in x for x in notes))
check("no fatigue folder is made", not (pd / "analyses" / "fatigue").exists())

pd2, calls2, notes2 = run(["modal"], rc_engine=5)
check("a refused extra run is noted, not raised", calls2 == ["modal"] and any("did not solve (exit 5)" in x and "main result is unchanged" in x for x in notes2))

pd3, calls3, notes3 = run([])
check("no ticked analyses: nothing runs and nothing is noted", calls3 == [] and notes3 == [])

pd5 = Path(tempfile.mkdtemp()); (pd5 / "cad").mkdir(); (pd5 / "cad" / "part.py").write_text("part = None\n", encoding="utf-8")
for nm in ("modal", "buckle"): (pd5 / "analyses" / nm).mkdir(parents=True); (pd5 / "analyses" / nm / "results.json").write_text("{}", encoding="utf-8")
(pd5 / "analyses" / "modal" / contract.EXTRA_MARK).write_text("console\n", encoding="utf-8")  # a console-run modal (marked); the buckle has no marker: AI-made over MCP
(pd5 / "brief.json").write_text(json.dumps({"process": "mill", "analyses": ["buckle"]}), encoding="utf-8")
(pd5 / "setup.json").write_text(json.dumps(S), encoding="utf-8")
orig5 = size.run_engine
size.run_engine = lambda d, *mode: 0
try: jobs.extra_analyses(pd5, lambda m: None)
finally: size.run_engine = orig5
check("unticked console-run modal: its marked analyses/modal/ folder is removed on the solve", not (pd5 / "analyses" / "modal").exists())
check("ticked buckle: its folder is rerun and marked as console-run", (pd5 / "analyses" / "buckle" / "setup.json").is_file() and (pd5 / "analyses" / "buckle" / contract.EXTRA_MARK).is_file())
pd6 = Path(tempfile.mkdtemp())
(pd6 / "analyses" / "modal").mkdir(parents=True); (pd6 / "analyses" / "modal" / "results.json").write_text("{}", encoding="utf-8")
(pd6 / "analyses" / "buckle").mkdir(parents=True); (pd6 / "analyses" / "buckle" / contract.EXTRA_MARK).write_text("console\n", encoding="utf-8")
(pd6 / "brief.json").write_text(json.dumps({"process": "mill"}), encoding="utf-8")
orig6 = size.run_engine
size.run_engine = lambda d, *mode: 0
try: jobs.extra_analyses(pd6, lambda m: None)
finally: size.run_engine = orig6
check("unmarked (MCP-made) modal is kept when unticked", (pd6 / "analyses" / "modal" / "results.json").is_file())
check("marked buckle with no checkbox is removed", not (pd6 / "analyses" / "buckle").exists())

import server  # noqa: E402
check("marked unticked folder is hidden", not server.shown_analysis(pd5 / "analyses" / "buckle", {"analyses": []}) and server.shown_analysis(pd5 / "analyses" / "buckle", {"analyses": ["buckle"]}))
check("unmarked folder is shown whether or not ticked", server.shown_analysis(pd6 / "analyses" / "modal", {}) and server.shown_analysis(pd6 / "analyses" / "modal", {"analyses": ["buckle"]}))
check("a non-extra folder is always shown", server.shown_analysis(pd6 / "analyses" / "topo", {}))

pd4, calls4, notes4 = run(["modal"], setup={**S, "shell": {"t": 1}})
check("a shell setup skips the modal with a note", calls4 == [] and any("skipped: the setup is a shell" in x for x in notes4))

print(f"{n[0] - len(fails)} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
