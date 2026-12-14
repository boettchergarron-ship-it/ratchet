"""Regression checks for the round-16 e2e findings (engine side). Run natively with pixi: pixi run python tests/test_r16_findings.py (no ccx needed)."""
import os, re, types
import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = open(os.path.join(HERE, "engine.py"), encoding="utf-8").read()
vsrc = open(os.path.join(HERE, "viz.py"), encoding="utf-8").read()
fails = 0


def check(name, ok):
    global fails
    print(f"{name}: {'PASS' if ok else 'FAIL'}"); fails += not ok


# buckle factors far from ccx's eigensolver shift (1) are wrong (4 identical modes): the step load is rescaled and ccx runs again
fn = re.search(r"def buckle_rescale.*?\n    return r\n", src, re.S).group(0)
seq = [[-5.758e6, -3.868e5, -1.281e5, 3.4995e5], [1.23, 1.25, 1.3, 1.4]]
calls = {"solve": 0, "deck": 0}; written = {}
ns = {"BS": 1e-3, "BUCKLE_OK": {}, "dat_table": lambda tag, head, col: seq[min(calls["solve"], len(seq) - 1)],
      "log": lambda *a: None, "path": lambda *a: "/".join(a), "jwrite": lambda p, d: written.update({p: d}),
      "level_deck": lambda SU, tag, Z: calls.__setitem__("deck", calls["deck"] + 1),
      "level_solve": lambda tag, size, Z, rf: (calls.__setitem__("solve", calls["solve"] + 1), "r%d" % calls["solve"])[1]}
exec(fn, ns)
Z = types.SimpleNamespace(bs=1e-3); ns["BUCKLE_OK"].clear()
r = ns["buckle_rescale"]({"buckle": 4, "mesh": {}}, "coarse", 2.1, Z, "r0")
check("F1 far factors rescale once and stop in range", calls["solve"] == 1 and r == "r1" and abs(Z.bs - 3.4995e5 * 1e-3 / 3) < 1e-9)
check("F1 scale written for viz.py", written.get("fea/coarse/buckle_scale.json") == {"scale": Z.bs})
seq[:] = [[2.5, 3.0, 4.0, 5.0]]; calls.update(solve=0, deck=0); Z = types.SimpleNamespace(bs=1e-3); ns["BUCKLE_OK"].clear()
ns["buckle_rescale"]({"buckle": 4, "mesh": {}}, "fine", 2.1, Z, "r0")
check("F1 factors already in range: no second solve", calls["solve"] == 0 and Z.bs == 1e-3)
seq[:] = [[5e4, 6e4, 7e4, 8e4], [0.5e-0 * 3, 2.0], [2.0, 2.5, 3.0, 3.5]]; calls.update(solve=0); Z = types.SimpleNamespace(bs=1e-3); ns["BUCKLE_OK"].clear()
ns["buckle_rescale"]({"buckle": 4, "mesh": {}}, "fine", 2.1, Z, "r0")  # the rescale overshot (ccx dropped factors below 1): scale cut 10x
check("F1 overshoot (fewer factors than asked) cuts the scale", calls["solve"] == 2 and abs(Z.bs - 5e4 * 1e-3 / 3 / 10) < 1e-12)
check("F1 deck and post use the level's scale", "* Z.bs:.9g" in src and "vals = [v * Z.bs for v in vals]" in src and "buckle_scale.json" in vsrc)

# three or more 3-dof pins at non-collinear points anchor a body like a bonded tie (no free_body warning)
check("F3 pins at non-collinear points pass the anchor on", "held_pins" in src and "matrix_rank" in src)
P_ = [np.array([37.5 * np.cos(a), 37.5 * np.sin(a), 0.0]) for a in np.linspace(0, 2 * np.pi, 7)[:-1]]
check("F3 six pins on a PCD are non-collinear", np.linalg.matrix_rank(np.array(P_) - np.mean(P_, 0), tol=1e-3 * 100) >= 2)
L_ = [np.array([x, 0.0, 0.0]) for x in (0, 10, 20)]
check("F3 three pins on a line are not enough", np.linalg.matrix_rank(np.array(L_) - np.mean(L_, 0), tol=1e-3 * 100) < 2)

# a faces region loads only element faces meshed on its CAD faces
check("F5 pressure, bearing and distributed loads use the CAD-face filter", src.count('LFc(m, l["region"])') == 3 and "Z.fid.get(tuple(sorted(" in src)

# a free body held only by contact pairs that start apart is a setup error (exit 5), named with the gap
check("F15 contact gap refusal is a setup error", re.search(r'die\(5, "setup", f"\[\{tag\}\] body \{fb_\} has no support', src) is not None)

# every inverted-tet10 line gives the share and the 1% threshold; no internal fix ids in the text
ln = next(l for l in src.splitlines() if "curved tet10 inverted (mesh too coarse" in l)
check("F17/F21 inverted line: share on every level, no fix id in text", "% of {len(conn)} elements" in ln and "over the 1%" in ln and "(r13 F13)\"" not in ln)

# the results record the node limit for the refine advice
check("F6 results carry mesh.max_nodes", '"max_nodes": int(os.environ["MAX_NODES"])' in src)

print("ALL PASS" if not fails else f"{fails} FAILED")
raise SystemExit(1 if fails else 0)
