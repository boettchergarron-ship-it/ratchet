"""Round-32 e2e findings, host side (numpy + matplotlib). Run from the repository folder: python tests/test_r32_findings.py
F3: a frame node no member uses is refused (one ERROR line), not solved; F7: the frame picture's annotation sits under the plot, and the
colour-bar label is padded clear of the tick numbers. F6 (recon measures the written STEP) is checked by source here; test_recon.py runs it."""
import json, os, sys
APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, APP)
import frame as F
BAD = []
def check(name, ok, info=""):
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f": {info}"))
    if not ok: BAD.append(name)

S = json.load(open(os.path.join(APP, "parts", "frame-truss", "setup.json")))
M, errs = F.parse(S)
check("F3: truss parses clean", M is not None and not errs, errs)
S["frame"]["nodes"]["E"] = [9, 9, 9]
M, errs = F.parse(S)
check("F3: unused node refused", M is None and any("node E is in no member" in e for e in errs), errs)
check("F3: one line for it", sum("node E" in e for e in errs) == 1, errs)
src = open(os.path.join(APP, "frame.py"), encoding="utf-8").read()
check("F7: annotation under the plot (axes coords), not at the member", "ax.text2D(.5, -.04, f\"lowest yield SF:" in src)
check("F7: colour-bar label padded", "labelpad=10" in src)
check("F6: recon re-measures the written STEP", "vs = export.volume_of(built_sol[0])" in open(os.path.join(APP, "recon.py"), encoding="utf-8").read())
print("ALL PASS" if not BAD else f"{len(BAD)} FAILED"); sys.exit(1 if BAD else 0)
