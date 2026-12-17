"""Regression checks for the round-20 e2e findings (engine, MCP, pictures and console server side). Run natively with pixi: pixi run python tests/test_r20_findings.py.
F1 the plausibility heading says which flags fail; F2 a mode carried by a few nodes is flagged local and its picture marks the peak;
F3 a static run that judged nothing reads SF NOT COMPUTED everywhere; F6 the node-limit advice names thin walls; F8 job_results gives one verdict with DFM;
F11 mesh_inverted words fit a buckle run; F12 mode 1 pictures are named fine-mode-1-umag.png."""
import ast, os, sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rd = lambda *p: open(os.path.join(HERE, *p), encoding="utf-8").read()
src, msrc, ssrc, psrc = rd("engine.py"), rd("mcp_server.py"), rd("console", "server.py"), rd("pics.py")
fails = 0


def check(name, ok, info=""):
    global fails
    print(f"{name}: {'PASS' if ok else 'FAIL ' + str(info)[:600]}"); fails += not ok


def seg(text, name):  # one top-level def or assignment of a module, as source
    for n in ast.parse(text).body:
        if isinstance(n, ast.FunctionDef) and n.name == name: return ast.get_source_segment(text, n)
        if isinstance(n, ast.Assign) and any(getattr(t, "id", None) == name for t in n.targets): return ast.get_source_segment(text, n)
    raise KeyError(name)


import numpy as np
ns = {"np": np}
for k in ("WARN_ONLY", "mode_spread", "lowest_buckle", "plausibility"): exec(seg(src, k), ns)
pl, spread = ns["plausibility"], ns["mode_spread"]

# the inverted-mesh warning names what the run reports
b = pl(100.0, inv=(2000, 100000), an="buckle", bfs=[155.38])
check("F11: buckle mesh_inverted words", any(f["code"] == "mesh_inverted" and "buckling factors" in f["msg"] and "stress" not in f["msg"] for f in b), b)
s = pl(100.0, inv=(2000, 100000))
check("F11: static mesh_inverted keeps the stress words", any("stress there is less reliable" in f["msg"] for f in s), s)

# a mode on one node is local; a mode over the part is not
blk_local = np.zeros((20000, 4)); blk_local[:, 0] = np.arange(1, 20001); blk_local[13295, 1:4] = [0, 0, 1.0]; blk_local[13296, 1:4] = [0, 0.3, 0]
blk_glob = np.zeros((20000, 4)); blk_glob[:, 0] = np.arange(1, 20001); blk_glob[:, 3] = np.linspace(0, 1, 20000)
sp = spread([blk_local, blk_glob])
check("F2: mode_spread counts and finds the peak node", sp[0] == (2, 20000, 13296) and sp[1][0] > 15000, sp)
f2 = pl(100.0, an="buckle", bfs=[155.38, 161.9], spread=sp)
loc = [f for f in f2 if f["code"] == "mode_local"]
check("F2: local mode flagged with its mode and factor, global one not", len(loc) == 1 and loc[0]["mode"] == 1 and "bf1 155.38" in loc[0]["msg"] and "node 13296" in loc[0]["msg"], f2)
check("F2: mode_local only warns", "mode_local" in ns["WARN_ONLY"] and "mode_local" in ssrc.split("WARN_ONLY = ")[1].split("\n")[0])
check("F2: engine reads the last N mode blocks of the frd", 'viz.read_frd(path("fea", tag, "job.frd")).get("DISP", [])[-N_:]' in src and "mode_spread(mb_)" in src and "an=AN, spread=spr_" in src)

# the heading names the warn-only codes and each line says FAILS or WARNING
check("F1: plausibility heading matches the rule", "a FAILS flag on the fine level fails the overall result; a WARNING" in src and "'FAILS' if t_ == 'fine' and f_['code'] not in WARN_ONLY else 'WARNING'" in src
      and 'if f_["code"] not in WARN_ONLY]' in src and "a flagged fine level fails the overall result, except free_body" not in src)

# SF NOT COMPUTED in the engine report, the console verdict line and job_results
check("F3: engine writes SF NOT COMPUTED for a static run that judged nothing", 'nosf = ok and SU.get("analysis", "static") == "static" and not sf and not fat and not fdl and not [c for c in checks if c["pass"] is not None]' in src and "**SF NOT COMPUTED**" in src)
sys.path.insert(0, os.path.join(HERE, "console"))
try:
    import server as S
    R = {"analysis": "static", "pass": True, "converged": True, "mesh_checked": False, "levels": {"fine": {"probes": {}}}}
    check("F3: sf_missing on a static run with no SF", S.sf_missing(R) and not S.sf_missing({**R, "sf": {"value": 2.0}}) and not S.sf_missing({**R, "analysis": "modal"}) and S.sf_missing({"sf_missing": True}))
    import tempfile, json, pathlib
    d = pathlib.Path(tempfile.mkdtemp()); (d / "results.json").write_text(json.dumps(R))
    vl = S.verdict_line(d)
    check("F3: list_parts / START_HERE line reads SF NOT COMPUTED, not PASS", vl.startswith("SF NOT COMPUTED") and "nothing checked against a limit" in vl, vl)
    check("F12: START_HERE ranks mode 1 first among mode pictures", sorted(["pics/fine-mode-2-umag.png", "pics/fine-mode-1-umag.png"], key=S.pic_rank)[0] == "pics/fine-mode-1-umag.png")
except ImportError as e:
    print(f"console server not importable here ({e}); source checks only")
check("F3: job_results first line and submit note", 'word = "SF NOT COMPUTED" if nosf' in msrc and "reads 'SF NOT COMPUTED', not PASS" in msrc)

# one verdict with a DFM failure: first line and the trimmed engine report agree with report.html
check("F8: job_results rewrites the engine Overall when DFM failed", 'console.report_md(pd, R)' in msrc and 'f"Overall: **FAIL** ({why}; the FEA itself passed)"' in ssrc and 'f"{dwhy}; the FEA itself passed; "' in msrc)

# the node-limit refusal names thin walls and mesh.local
check("F6: refusal names thin walls", "On a thin-walled part a size above the wall thickness leaves under 2 elements across the wall" in src and "keep mesh.local on the thin-wall faces" in src)

# F2 / F12 pictures: mode 1 named like the others, the peak circled
check("F12: mode 1 picture name", "base = f\"{tag}-mode-{vz['mode']}\"" in psrc)
check("F2: mode picture marks its peak", "def mode_peak" in psrc and "Peak circled" in psrc and "LOCAL MODE" in psrc)
print("ALL PASS" if not fails else f"{fails} FAILED"); sys.exit(1 if fails else 0)
