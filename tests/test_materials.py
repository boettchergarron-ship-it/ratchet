"""Checks materials.py: fill rules and a complete, sourced library. Usage: python tests/test_materials.py"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the app folder (materials.py)
import materials as M

F = ("name", "E_MPa", "nu", "yield_MPa", "Sut_MPa", "density_t_mm3", "source", "verified")
assert len(M.MATERIALS) >= 20
for k, v in M.MATERIALS.items():
    assert all(f in v for f in F) and v["source"].strip() and v["E_MPa"] > 0 and 0 < v["nu"] < 0.5 and v["yield_MPa"] > 0 and v["Sut_MPa"] >= v["yield_MPa"], k
    assert (not v["verified"]) == bool(v.get("assumed")), k  # unverified entries say which number
    assert 1e-10 < v["density_t_mm3"] < 2e-8, k
    assert ("z_strength_MPa" in v) == k.endswith("-print"), k  # only printed materials carry a layer strength
m = M.fill("6061 t6"); assert m["E_MPa"] == 68900 and m["yield_MPa"] == 276 and "source" not in m and "verified" not in m
m = M.fill({"name": "6061-T6", "yield_MPa": 100}); assert m["yield_MPa"] == 100 and m["E_MPa"] == 68900 and m["Sut_MPa"] == 310  # user wins, rest filled
old = {"name": "steel", "E_MPa": 200000, "nu": 0.3, "yield_MPa": 350, "density_t_mm3": 7.85e-9}
assert M.fill(old) == {**old, "Sut_MPa": 400} and M.fill(old) is not old  # the steel alias fills the one missing field (Sut from A36); the user's numbers win
old2 = {"name": "6061-T6", "E_MPa": 1, "nu": .3, "yield_MPa": 2, "density_t_mm3": 3, "Sut_MPa": 4}; assert M.fill(old2) == old2
assert M.fill({"name": "mystery", "E_MPa": 5}) == {"name": "mystery", "E_MPa": 5}  # unknown name with its own E is a custom material
try: M.fill("unobtainium"); raise SystemExit("no ValueError")
except ValueError as e: assert "6061-T6" in str(e) and "PETG-print" in str(e)
assert M.fill("petg print")["z_strength_MPa"] == 19.0
s = M.fill("steel"); assert (s["name"], s["E_MPa"], s["nu"], s["yield_MPa"], s["Sut_MPa"], s["density_t_mm3"]) == ("steel", 200000, 0.26, 250, 400, 7.85e-9)  # alias = A36 values
assert M.fill("Steel")["E_MPa"] == 200000 and M.fill({"name": "steel", "yield_MPa": 300})["yield_MPa"] == 300 and M.fill({"name": "steel"})["nu"] == 0.26
assert "steel" not in M.MATERIALS and "A36" in M.MATERIALS  # the alias is a lookup name only; the library keeps one A36 row
CONSOLE = {"Structural Steel (A36)": "A36", "Aluminum 6061-T6": "6061-T6", "Aluminum 7075-T6": "7075-T6", "Stainless Steel 304": "304", "Steel 4130 (normalized)": "4130", "Titanium Ti-6Al-4V": "Ti-6Al-4V"}  # fea-model.js preset labels -> lib key
for label, key in CONSOLE.items():
    assert M.resolve(label) == key and M.resolve(label.upper()) == key and M.resolve(label.lower()) == key, label
    m = M.fill({"name": label}); assert m["name"] == label and m["E_MPa"] == M.MATERIALS[key]["E_MPa"] and m["yield_MPa"] == M.MATERIALS[key]["yield_MPa"], label
    assert M.fill(label)["density_t_mm3"] == M.MATERIALS[key]["density_t_mm3"] and M.echo(label) == f"{label} -> {key}", label
assert M.fill({"name": "Structural Steel (A36)"})["Sut_MPa"] == 400 and M.fill("structural steel a36")["nu"] == 0.26 and M.resolve("Structural Steel") is None  # a partial label is not an alias
assert M.resolve("  STEEL ") == "A36" and M.resolve("st eel") == "A36" and M.resolve("Steel\t") == "A36" and M.resolve("unobtainium") is None and M.resolve(None) is None
assert M.echo("steel") == "steel -> A36" and M.echo(" Steel") == " Steel -> A36" and M.echo("A36") is None and M.echo("6061 t6") == "6061 t6 -> 6061-T6" and M.echo("mystery") is None
t = M.table().splitlines(); n_alias = sum(len(v.get("aliases", ())) for v in M.MATERIALS.values())
assert len(t) == len(M.MATERIALS) + n_alias and all("http" in l or "datasheet" in l.lower() for l in t[:len(M.MATERIALS)])
assert any(l.startswith("steel:") and "A36" in l and "alias" in l for l in t[len(M.MATERIALS):]) and not any(l.startswith("steel:") for l in t[:len(M.MATERIALS)])
# the console's built-in presets (fea-model.js MATERIALS) carry copies of library numbers; each must equal materials.py (the library wins)
import pathlib, re
_JS = (pathlib.Path(__file__).parents[1] / "console" / "static" / "fea-model.js").read_text(encoding="utf-8")
_rows = re.findall(r"^\s*(\w+): \{ name: '[^']*', lib: '([^']+)', E_MPa: ([\d.e+-]+), nu: ([\d.e+-]+), yield_MPa: ([\d.e+-]+), Sut_MPa: ([\d.e+-]+), density_t_mm3: ([\d.e+-]+) ", _JS, re.M)
assert len(_rows) == 6, f"fea-model.js MATERIALS: parsed {len(_rows)} of 6 preset rows"
for key, lib, E, nu, y, sut, rho in _rows:
    lk = M.resolve(lib)
    assert lk is not None, f"fea-model.js preset {key}: lib {lib!r} is not a materials.py name"
    got = {"E_MPa": float(E), "nu": float(nu), "yield_MPa": float(y), "Sut_MPa": float(sut), "density_t_mm3": float(rho)}
    diff = {f: (got[f], M.MATERIALS[lk][f]) for f in got if got[f] != M.MATERIALS[lk][f]}
    assert not diff, f"fea-model.js preset {key} differs from materials.py {lk} (console, library): {diff}"
print("materials OK:", len(M.MATERIALS), "entries,", sum(v["verified"] for v in M.MATERIALS.values()), "verified; console presets match library:", len(_rows))
