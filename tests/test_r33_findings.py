"""Regression checks for the round-33 e2e findings. Run: python tests/test_r33_findings.py (host).
F1 a local mode names where it is (xyz, CAD faces) and a ready mesh.local entry; F2 a static setup whose every load is zero is refused by the
engine's validate (every caller: MCP and console); F5 the node-limit refusal turns the thin-wall advice into the measured wall or a CAD fix;
F6 list_parts' verdict carries the local-mode caveat; F7 the user answers Questions in the AI chat (the console shows them read-only); F8 a negative pressure gets a note."""
import ast, json, os, sys, tempfile
from pathlib import Path
import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE); sys.path.insert(0, os.path.join(HERE, "console"))
rd = lambda *p: open(os.path.join(HERE, *p), encoding="utf-8").read()
src, msrc = rd("engine.py"), rd("mcp_server.py")
fails = 0


def check(name, ok, info=""):
    global fails
    print(f"{name}: {'PASS' if ok else 'FAIL ' + str(info)[:600]}"); fails += not ok


def seg(text, name):
    for n in ast.parse(text).body:
        if isinstance(n, ast.FunctionDef) and n.name == name: return ast.get_source_segment(text, n)
    raise KeyError(name)


tmp = Path(tempfile.mkdtemp(prefix="r33-"))
import viz  # engine.mode_where uses viz.clusters
ns = {"viz": viz, "np": np, "json": json, "path": lambda *a: os.path.join(str(tmp), *a)}
for k in ("mode_spread", "mode_where", "mode_wheres", "plausibility", "dfm_thinnest", "thin_note"): exec(seg(src, k), ns)

# a mode carried by 3 nodes near (10, 0, 0) on CAD face 83
used = np.arange(1, 2001); X = np.column_stack([np.linspace(0, 100, 2000), np.zeros(2000), np.zeros(2000)])
blk = [[int(n), 0.0, 0.0, 0.0] for n in used]
for n, u in ((200, 1.0), (201, 0.8), (202, 0.5)): blk[n - 1][3] = u
fn = {83: {199, 200, 201, 202}, 84: {202, 203}, 7: set(range(1000, 1100))}
w = ns["mode_where"](blk, X, used, fn, 3.0)
check("F1: where names the xyz of the peak", w.startswith("at (9.955, 0, 0) mm"), w)
check("F1: where names the CAD faces", "on CAD faces 83, 84" in w, w)
check("F1: where gives a ready mesh.local box and faces form", '"box": {"x": [' in w and '"faces": [83, 84], "size_mm": 1.0' in w, w)
sp = ns["mode_spread"]([np.array(blk)])
f = ns["plausibility"](100.0, bfs=[155.38], an="buckle", spread=sp, where=[w])
m = [x for x in f if x["code"] == "mode_local"][0]["msg"]
check("F1: mode_local msg carries the location and the mesh.local entry", "at (9.955, 0, 0) mm on CAD faces 83, 84" in m and "add mesh.local [{" in m and "mesh.local on those faces" not in m, m)
f0 = ns["plausibility"](100.0, bfs=[155.38], an="buckle", spread=sp)
check("F1: without a location the old words stay", "mesh.local on those faces" in f0[0]["msg"], f0)
blk_all = [[int(n), 0.0, 0.0, 1.0] for n in used]  # a global mode: every node moves
wl = ns["mode_wheres"]([blk, blk_all], ns["mode_spread"]([np.array(blk), np.array(blk_all)]), X, used, fn, {"mesh": {"size_mm": 3.0}})
check("F1: mode_wheres locates the local mode only", wl[0].startswith("at (9.955, 0, 0) mm") and wl[1] == "", wl)

# thin-wall advice from dfm.json
check("F5: no DFM check -> CAD fix named", "thicken or remove it in CAD" in ns["thin_note"](1.2))
(tmp / "dfm.json").write_text(json.dumps({"violations": [{"rule": "min_wall", "value": 0.098, "where": {"point": [1, 2, 3]}}, {"rule": "min_wall", "value": 0.9}]}))
t5 = ns["thin_note"](1.2)
check("F5: sliver named with its thickness and a CAD fix", "wall of 0.098 mm at [1, 2, 3] mm" in t5 and "no local size there fits this limit" in t5, t5)
(tmp / "dfm.json").write_text(json.dumps({"violations": [{"rule": "min_wall", "value": 0.8}]}))
check("F5: a wall that fits gets a local size", "about 0.4 mm" in ns["thin_note"](1.2))
check("F5: refusal keeps the size advice the console parses", "raise mesh.size_mm to {suggest(ms, rf):.1f} mm" in src and "{thin_note(ms)}" in src)

# the engine's validate refuses an all-zero static load set (run engine check from the host would need the CAD libs: check the rule's source and logic)
zs = seg(src, "validate")
check("F2: validate has the zero-load rule", "every load is zero (" in zs and 'AN in ("static", "buckle")' in zs)
zdef = zs[zs.index("        def zero_(l):"):zs.index("        if AN in (\"static\", \"buckle\") and loads and all(")]
zns = {}; exec("\n".join(l[8:] for l in zdef.splitlines()), zns); z = zns["zero_"]
check("F2: zero force / pressure / remote are zero", z({"type": "force", "vector": [0, 0, 0]}) and z({"type": "pressure", "p_MPa": 0}) and z({"type": "remote"}))
check("F2: a real load is not zero", not z({"type": "force", "vector": [0, -1, 0]}) and not z({"type": "pressure", "p_MPa": -5}) and not z({"type": "remote", "moment": [0, 0, 5]}))

# list_parts' verdict line carries the local-mode caveat
import server as S
pd = tmp / "bk"; pd.mkdir()
(pd / "results.json").write_text(json.dumps({"analysis": "buckle", "pass": True, "converged": True, "levels": {"fine": {"buckle": {"mode": 1, "factor": 155.38},
    "plausibility": [{"code": "mode_local", "mode": 1, "msg": "x"}]}}}))
vl = S.verdict_line(pd)
check("F6: verdict says local mode", "buckling factor 155.38 (mode 1, local mode, likely a mesh artefact)" in vl, vl)
(pd / "results.json").write_text(json.dumps({"analysis": "buckle", "pass": True, "converged": True, "levels": {"fine": {"buckle": {"mode": 1, "factor": 155.38}, "plausibility": []}}}))
check("F6: no caveat without the flag", "(mode 1)" in S.verdict_line(pd), S.verdict_line(pd))

# F7, F8 (MCP)
check("F7: Questions are answered in the AI chat, read-only in the console", "The user answers Questions in the AI chat" in msrc and "the console shows them read-only" in msrc)
nn = {}; exec(seg(msrc, "neg_pressure_note"), nn); npn = nn["neg_pressure_note"]
check("F8: negative pressure noted", "loads[0] (p_MPa -5) is a negative pressure" in npn({"loads": [{"type": "pressure", "region": "PR", "p_MPa": -5}]}))
check("F8: positive pressure silent", npn({"loads": [{"type": "pressure", "region": "PR", "p_MPa": 5}]}) == "")
check("F8: submit_job appends the note", "+ neg_pressure_note(S)" in msrc)

print("test_r33_findings:", "OK" if not fails else f"{fails} FAILED")
sys.exit(1 if fails else 0)
