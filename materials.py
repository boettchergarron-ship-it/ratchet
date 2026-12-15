"""Sourced material library. Units: mm, N, MPa, tonne/mm3 (steel 7.85e-9).
Metals and moulded plastics: typical or minimum datasheet values. Printed (FDM) values vary a lot with printer, nozzle, speed,
temperature, infill and moisture: they are the maker's test coupons, not a guarantee for your part. Printed entries give the in-plane
(XY) E, yield and Sut, and z_strength_MPa = the tensile stress at break of an upright (Z) coupon, the layer-bond strength fdm.py checks.
Plastics yield = Sut when the sheet gives only the peak stress. `verified` False = at least one number is not confirmed in the cited
source; `assumed` names it (a typical value, not a measured one). A user's own numbers always win in fill().
Usage: fill(material) takes a dict or a name; table() is the plain-text list for an AI client."""
import re

_A, _M = "https://www.azom.com/article.aspx?ArticleID=", "UltiMaker TDS, https://um-support-files.ultimaker.com/materials/2.85mm/tds/"


def _m(name, E, nu, y, sut, rho, src, z=None, assumed=(), aliases=()):
    d = {"name": name, "E_MPa": E, "nu": nu, "yield_MPa": y, "Sut_MPa": sut, "density_t_mm3": rho, "source": src, "verified": not assumed}
    if z is not None: d["z_strength_MPa"] = z
    if assumed: d["assumed"] = list(assumed)
    if aliases: d["aliases"] = list(aliases)  # generic names that resolve to this entry (matched like the key: case and spaces ignored)
    return d


MATERIALS = {k: _m(k, *v) for k, v in {
    "6061-T6": (68900, 0.33, 276, 310, 2.70e-9, _A + "6636 (AZoM, Aluminium 6061)", None, (), ["Aluminum 6061-T6"]),
    "7075-T6": (71700, 0.33, 503, 572, 2.81e-9, "MatWeb 7075-T6 datasheet (AA typical, 1.6 mm), https://www.anchorharvey.com/wp-content/uploads/2026/04/anchorharvey-aluminum7075-datasheet.pdf", None, (), ["Aluminum 7075-T6"]),
    "5052-H32": (70300, 0.33, 193, 228, 2.68e-9, "E: https://americansteelandaluminum.com/resources/materials/5052-aluminum/ ; yield, Sut (228-262): https://www.rapid-protos.com/5052-aluminum-sheet-5052-h32/ ; nu, density: " + _A + "6626"),
    "A36": (200000, 0.26, 250, 400, 7.85e-9, _A + "6117 (AZoM, ASTM A36; Sut is the 400-550 minimum)", None, (), ["steel", "Structural Steel (A36)"]),
    "1018": (205000, 0.29, 370, 440, 7.87e-9, _A + "6115 and 9138 (AZoM, AISI 1018 cold drawn)"),
    "4130": (205000, 0.29, 460, 560, 7.85e-9, _A + "6742 (AZoM, AISI 4130; the page gives no heat-treat condition, normalized assumed)", None, ["E_MPa (mid of 190-210 GPa)", "nu (mid of 0.27-0.30)", "heat-treat condition"], ["Steel 4130 (normalized)"]),
    "304": (193000, 0.29, 205, 515, 8.00e-9, _A + "965 (AZoM, grade 304 annealed; yield and Sut are the spec minimums)", None, ["nu"], ["Stainless Steel 304"]),
    "Ti-6Al-4V": (114000, 0.34, 910, 1000, 4.42e-9, _A + "1547 (AZoM, U.S. Titanium Ti6Al4V Grade 5, typical)", None, ["nu"], ["Titanium Ti-6Al-4V"]),
    "brass-360": (117000, 0.34, 124, 338, 8.49e-9, _A + "6391 (AZoM, UNS C36000 free-cutting brass; yield and Sut are the lowest of the temper range)"),
    "ABS": (2760, 0.35, 48, 48, 1.05e-9, "SABIC Cycolac MG37EPX datasheet rev 2019 (ISO 527, 5 mm/min), https://plastore.it/cgi2018/file818/1193_abs%20cycolac%20mg37ep.pdf", None, ["nu"]),
    "PC": (2350, 0.38, 62, 62, 1.20e-9, "SABIC Lexan 141R datasheet (E ISO 527, yield ASTM D638), https://www.sabic.com/en/products/documents/lexan-resin_141r_americas_technical_data_sheet/en", None, ["nu"]),
    "nylon66": (3100, 0.37, 82, 82, 1.14e-9, "DuPont Zytel 101L NC010, dry as moulded (conditioned: E 1400, yield 55), https://plastore.it/cgi2018/file818/2091_pa%2066%20zytel%20101L.pdf"),
    "acetal": (3100, 0.37, 71, 71, 1.42e-9, "DuPont Delrin 500P NC010 (ISO 527), https://www.picoplast.nl/uploads/Delrin%20500P%20NC010%20-%20MDS%20-%20EN.pdf"),
    "HDPE": (1000, 0.40, 25, 25, 0.947e-9, "Direct Plastics HDPE data sheet (injection moulded), https://www.directplastics.co.uk/pub/pdf/datasheets/HDPE%20Data%20Sheet.pdf", None, ["nu", "Sut_MPa (set to yield)"]),
    "acrylic": (3103, 0.37, 70, 70, 1.19e-9, "Plexiglas V825 PMMA (E 450 ksi, strength 10200 psi, ASTM D638), https://hongrunplastics.com/public/uploads/images/20251010/V825.pdf", None, ["nu"]),
    "PLA-print": (3250, 0.35, 52.5, 52.5, 1.24e-9, "UltiMaker PLA TDS (XY flat; Z up break 33.1), https://pdf.directindustry.com/pdf/ultimaker/pla/196653-744526.html", 33.1, ["nu"]),
    "PETG-print": (1939, 0.35, 46.2, 46.2, 1.27e-9, _M + "PETG/Ultimaker-PETG-TDS-v1.00.pdf (XY flat; Z up break 19.0)", 19.0, ["nu"]),
    "ABS-print": (1962, 0.35, 38.1, 38.1, 1.10e-9, _M + "ABS/Ultimaker-ABS-TDS-v1.00.pdf (XY flat; Z up break 19.0)", 19.0, ["nu"]),
    "ASA-print": (1600, 0.35, 42, 42, 1.07e-9, "Prusament ASA TDS 2024 (horizontal; z = interlayer adhesion 11 MPa), https://storage.googleapis.com/prusa3d-content-prod-14e8-wordpress-prusament-prod/2024/05/39e4d757-tds_prusament-asa_2024_cs.pdf", 11, ["nu"]),
    "PA12-print": (1510, 0.35, 49.3, 49.3, 1.01e-9, "Stratasys FDM Nylon 12 data sheet (on edge XZ; upright ZX yield 41.8; sheet density 1.01), https://prod-cms.stratasys.com/siteassets/materials/materials-catalog/fdm-materials/nylon-12/mds_fdm_nylon-12_0921a.pdf", 41.8, ["nu"]),
    "PA-CF-print": (3886, 0.35, 52.4, 52.4, 1.03e-9, "UltiMaker Nylon CF TDS (non-annealed, XY flat; Z up break 40.9), https://ultimaker.com/wp-content/uploads/2025/03/Nylon_CF_Slide-TDS-English-v1.00.pdf", 40.9, ["nu"]),
}.items()}

# full names for the entries above that list none, so a picker shows one naming style (a name is also accepted by resolve)
for _k, _n in {"5052-H32": "Aluminum 5052-H32", "1018": "Steel 1018 (cold drawn)", "brass-360": "Brass 360 (free-cutting)", "ABS": "ABS plastic (molded)", "PC": "Polycarbonate (PC)",
               "nylon66": "Nylon 66 (PA66)", "acetal": "Acetal (Delrin POM)", "HDPE": "HDPE plastic", "acrylic": "Acrylic (PMMA)", "PLA-print": "PLA (3D printed)",
               "PETG-print": "PETG (3D printed)", "ABS-print": "ABS (3D printed)", "ASA-print": "ASA (3D printed)", "PA12-print": "Nylon PA12 (3D printed)", "PA-CF-print": "Carbon-fiber nylon (3D printed)"}.items():
    MATERIALS[_k].setdefault("aliases", []).append(_n)

_F = ("E_MPa", "nu", "yield_MPa", "density_t_mm3", "Sut_MPa", "z_strength_MPa")  # copied into the setup; name, source, verified stay in the library
_key = lambda s: re.sub(r"[^a-z0-9]", "", str(s).lower())
_KEYS = {_key(n): k for k, v in MATERIALS.items() for n in (k, *v.get("aliases", ()))}  # a key or an alias listed in its entry


def resolve(name):
    """The library key a material name (or an alias such as "steel") stands for, else None."""
    return _KEYS.get(_key(name)) if isinstance(name, str) else None


def echo(name):
    """The line that shows what a name resolved to, e.g. "steel -> A36"; None when the name is unknown or already the key."""
    k = resolve(name)
    return f"{name} -> {k}" if k and name != k else None


def fill(material):
    """A name string or a dict -> a setup material dict. A dict whose name is a library key gets missing fields filled; its own numbers win."""
    m = {"name": material} if isinstance(material, str) else dict(material)
    k = _KEYS.get(_key(m.get("name", "")))
    if k is None:
        if m.get("name") is not None and "E_MPa" not in m: raise ValueError(f"unknown material {m['name']!r} and no E_MPa; known: {', '.join(MATERIALS)}")
        return m
    return {**{f: MATERIALS[k][f] for f in _F if f in MATERIALS[k]}, **m}


def table():
    """The library as plain text, one line per material."""
    return "\n".join(f"{k}: E {v['E_MPa']} MPa, nu {v['nu']}, yield {v['yield_MPa']} MPa, Sut {v['Sut_MPa']} MPa, density {v['density_t_mm3']} t/mm3"
                     + (f", Z (layer) strength {v['z_strength_MPa']} MPa" if "z_strength_MPa" in v else "")
                     + f" | {'verified' if v['verified'] else 'NOT fully verified: assumed ' + ', '.join(v['assumed'])} | {v['source']}" for k, v in MATERIALS.items()) + "".join(f"\n{a}: same as {k} (alias)" for k, v in MATERIALS.items() for a in v.get("aliases", ()))
