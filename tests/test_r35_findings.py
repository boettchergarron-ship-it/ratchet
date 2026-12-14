"""Regression checks for the round-35 e2e findings. Run: python tests/test_r35_findings.py (no engine run)
F1 a previous run of another shape (the part rebuilt by optimize_topology) is no mesh-sensitivity reference: the setup hash carries the
geometry (cad/props.json volume and bbox); F4 get_notes says a console Note arrives ~8 s after Send; F5 a modal or buckle result gets no
stress-singularity caveat."""
import ast, json, os, sys, tempfile

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
rd = lambda *p: open(os.path.join(HERE, *p), encoding="utf-8").read()
src, msrc = rd("engine.py"), rd("mcp_server.py")
fails = 0


def check(name, ok, info=""):
    global fails
    print(f"{name}: {'PASS' if ok else 'FAIL ' + str(info)[:600]}"); fails += not ok


def seg(text, name):
    for n in ast.parse(text).body:
        if isinstance(n, (ast.FunctionDef, ast.Assign)) and getattr(n, "name", None) == name or isinstance(n, ast.Assign) and any(getattr(t, "id", None) == name for t in n.targets):
            return ast.get_source_segment(text, n)
    raise KeyError(name)


# geom_sig follows the shape; the setup hash includes it
d = tempfile.mkdtemp(prefix="r35-"); os.makedirs(os.path.join(d, "cad"))
ns = {"json": json, "path": lambda *p: os.path.join(d, *p)}; exec(seg(src, "geom_sig"), ns)
check("F1: no props.json -> None", ns["geom_sig"]() is None)
w = lambda v: json.dump({"solids": 1, "volume_mm3": v, "bbox": [[0, 0, 0], [60.00001, 120, 18]]}, open(os.path.join(d, "cad", "props.json"), "w"))
w(63386.9); a = ns["geom_sig"](); w(63386.91); b = ns["geom_sig"](); w(25817.5); c = ns["geom_sig"]()
check("F1: same shape, same signature (4 significant figures)", a == b, (a, b))
check("F1: rebuilt (topology) shape, other signature", a != c, (a, c))
check("F1: setup hash carries the geometry", '"_geom": geom_sig()' in src and "pr_.get(\"setup\") == sh_" in src)

# get_notes names the Undo delay
check("F4: get_notes docstring names the ~8 s delay", "reaches get_notes about 8 s after the user clicks Send note" in msrc)

# per-analysis caveat
ns2 = {}; exec(seg(msrc, "DISCLAIMER"), ns2); exec(seg(msrc, "DISCLAIMERS"), ns2)
pick = lambda an: ns2["DISCLAIMERS"].get(an, ns2["DISCLAIMER"])
check("F5: modal caveat has no stress-singularity sentence", "singularit" not in pick("modal") and "frequenc" in pick("modal"), pick("modal"))
check("F5: buckle caveat has no stress-singularity sentence", "singularit" not in pick("buckle"), pick("buckle"))
check("F5: static keeps the singularity caveat", "singularities" in pick("static"))
check("F5: job_results uses the per-analysis caveat", 'o.append(DISCLAIMERS.get(R.get("analysis"), DISCLAIMER))' in msrc)

print("FAILED" if fails else "ALL PASS"); sys.exit(1 if fails else 0)
