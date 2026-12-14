"""DFM: the manufacturing process and its Hard Rule numbers (the only place they live), and a geometry checker for cad/part.step.
The numbers below are shop defaults and this file is their only source (brief.json "dfm": {key: value} overrides any key).
Library: dfm.process(brief) -> key, dfm.limits(brief, setup=None, thickness_mm=None) -> flat dict in mm/deg.
CLI: python dfm.py <part_dir>   writes dfm.json, the dfm block of report.md, log.jsonl (step "dfm").
Exit: 0 clean, 1 a Hard Rule is violated, 2 tool failure, 5 invalid input."""
import sys, os, re, json, math, datetime, traceback, tempfile
try: import numpy as np
except ImportError: np = None
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from contract import splice_report

PROCESSES = ("profile_2d", "cnc_3axis", "turning", "mill_turn", "sheet_metal", "am_fdm", "am_sla", "am_sls", "am_metal")

# One table of Hard Rules. *_ratio keys multiply the plate/sheet thickness t.
TABLE = {
    "cnc_3axis": {"min_wall_mm": 0.8, "min_wall_plastic_mm": 1.5, "min_hole_d_mm": 1.0, "inside_corner_r_mm": 1.0, "corner_r_depth_ratio": 1 / 3,
                  "max_pocket_depth_ratio": 6, "max_hole_depth_ratio": 10, "min_slot_mm": 1.0, "min_thread": "M2", "max_thread_engagement_ratio": 3,
                  "drill_point_deg": 118, "setup_dirs": [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]},  # a 3-axis shop refixtures: all six axis-aligned setups
    "mill_turn": {"min_wall_mm": 0.8, "min_wall_plastic_mm": 1.5, "min_hole_d_mm": 1.0, "inside_corner_r_mm": 1.0, "corner_r_depth_ratio": 1 / 3,
                  "max_pocket_depth_ratio": 6, "max_hole_depth_ratio": 10, "min_slot_mm": 1.0, "min_thread": "M2", "max_thread_engagement_ratio": 3,
                  "drill_point_deg": 118},  # setup_dirs: the turning axis, both ways (derived by the checker unless brief dfm sets it)
    "turning": {"min_wall_mm": 0.8, "min_wall_plastic_mm": 1.5, "min_hole_d_mm": 1.0, "inside_corner_r_mm": 0.0, "max_hole_depth_ratio": 10,
                "min_slot_mm": 1.0, "min_thread": "M2", "max_thread_engagement_ratio": 3, "drill_point_deg": 118},
    "profile_2d": {"min_web_mm": 3.0, "thick_plate_mm": 10.0, "web_thick_ratio": 0.3, "min_hole_d_mm": 1.5, "min_hole_d_ratio": 0.2, "min_slot_mm": 2.0,
                   "kerf_mm": 1.0, "inside_corner_r_mm": 0.5, "finish_cutter_r_mm": 3.175, "laser_edge_milloff_mm": 0.5},
    "sheet_metal": {"bend_r_ratio": 1.0, "bend_r_ratio_hard": 2.0, "min_flange_ratio": 4.0, "hole_to_bend_ratio": 2.5, "min_hole_d_ratio": 1.0,
                    "min_web_ratio": 2.0, "relief_w_ratio": 1.0, "min_slot_ratio": 1.0, "max_notch_len_ratio": 5, "inside_corner_r_mm": 0.0},
    "am_fdm": {"min_wall_mm": 0.8, "min_wall_structural_mm": 1.2, "max_overhang_deg": 45, "max_bridge_mm": 10, "min_hole_d_mm": 2.0, "z_strength_factor": 0.5},
    "am_sla": {"min_wall_mm": 0.5, "min_wall_unsupported_mm": 1.0, "max_overhang_deg": 30, "max_bridge_mm": 5, "min_hole_d_mm": 0.5, "drain_hole_d_mm": 3.5,
               "z_strength_factor": 0.9},
    "am_sls": {"min_wall_mm": 0.7, "max_overhang_deg": None, "max_bridge_mm": None, "min_hole_d_mm": 1.5, "drain_hole_d_mm": 3.5, "z_strength_factor": 0.8},
    "am_metal": {"min_wall_mm": 0.4, "max_overhang_deg": 45, "max_bridge_mm": 2, "min_hole_d_mm": 1.0, "drain_hole_d_mm": 2.0, "z_strength_factor": 0.9},
}
AM_COMMON = {"knife_edge_deg": 30, "build_dir": [0, 0, 1], "supports": False, "inside_corner_r_mm": 0.0}

ADVISORIES = {  # Advisory Notes, one line each
    "cnc": ["Setups: aim for 1-2 workholding orientations; group features by approach direction.",
            "Tolerances: +/-0.1 mm is standard; only mating or bearing features need tighter.",
            "Surface finish: as-machined Ra 3.2 um is standard (Marin factor 'machined'); Ra < 1.6 um costs more.",
            "Deep pockets: depth over 4 x cutter diameter is slow.", "Thin walls under 3 mm chatter; tall thin walls are slow.",
            "Stock: snap dimensions to standard plate and bar sizes.",
            "Fillets: use one inside corner radius throughout; sharp floor corners are fine with a flat end mill, while floor-to-wall fillets need a bull-nose or ball cutter.",
            "Text and engraving costs time; prefer a label.",
            "Machinability: 6061 and free-machining steels are cheap; stainless and titanium are slow."],
    "sheet_metal": ["Use one inside bend radius on every bend.", "K-factor 0.44 for the flat pattern unless the shop gives its own.",
                    "Tolerance across bends is +/-0.5 mm; avoid tight tolerances on features linked through bends.",
                    "Bend across the rolling direction, especially with hard tempers.",
                    "Use standard gauges.", "Prefer PEM hardware over tapped thin sheet; hems and countersinks add operations.",
                    "Welds and joins add cost and distortion; prefer one-piece bends."],
    "profile_2d": ["Kerf 0.8-1.4 mm and taper up to 0.1-0.25 mm per side: ream or mill bores, bolt holes and fits.",
                   "As-cut waterjet edges are striated: mill-finish fatigue-critical edges (Marin 'machined') or use a rougher surface factor.",
                   "Laser is fine and cheaper for steel and 5xxx/6xxx aluminium in thin plate (0.1-0.3 mm kerf, nearly sharp inside corners).",
                   "Tell the shop which edges are fatigue-critical so pierce points and lead-ins go elsewhere.",
                   "Profile tolerance about +/-0.1-0.2 mm under 25 mm plate; mill the critical fits.",
                   "Mill finishing is one more setup: leave 0.5-1 mm per side on milled edges and use one fillet radius throughout."],
    "am": ["Orientation sets strength, supports, finish and time: keep the main tensile path in the layer plane (normal to the build direction; the XY plane for the default +z build).",
           "Tolerances: FDM +/-0.2 mm, SLA/SLS/metal +/-0.1 mm; machine mating faces on metal prints (leave 0.5 mm).",
           "Use heat-set inserts or captive nuts in polymers, not printed threads (avoid tapered NPT threads in resin).",
           "Bolt clamp on resin creeps (especially above 40-50 C): use compression limiters.",
           "Ream printed bores for slip fits; prefer radial (bore) O-ring seals on resin and add lead-in chamfers.",
           "FDM infill under 100% weakens the part in ways FEA does not see: 4+ perimeters or solid near loads.",
           "Supports cost material and post-processing and scar the surface.", "Large flat areas warp (FDM, metal): rib or split.",
           "Topology-optimized shapes suit printing best; re-model with smooth lofts and fillets rather than faceted surfaces.",
           "Derate the Z (across-layer) allowable in the Hand Calc: FEA here is isotropic."],
}

def _txt(brief): return " ".join(str(brief.get(k, "")) for k in ("process", "description")).lower()

def _plastic(mat):
    return bool(re.search(r"\b(abs|nylon|pa ?\d+|pla|petg?|pp|polypropylene|delrin|acetal|pom|peek|pei|ultem|uhmw(?:pe)?|hdpe|ldpe|pc|polycarbonate|acrylic|pmma|ptfe|pvc|pvdf|resin|plastic|tpu|asa)\b", mat))

def _metal(mat):
    return bool(re.search(r"steel|stainless|alumin|titan|ti[\s-]?6|inconel|alsi|17-4|\b30[124]l?\b|\b316l?\b|\ba356\b|\bc360\b|copper|brass|bronze|nickel|magnesium|\bmetal\b|\b\d{4}\b", mat)) and not _plastic(mat)

def process(brief):
    if not isinstance(brief, dict): raise ValueError("brief must be a JSON object")
    k = brief.get("process_key")
    if k:
        if k not in PROCESSES: raise ValueError(f"process_key {k!r} is not one of {', '.join(PROCESSES)}")
        return k
    p, mat = str(brief.get("process", "")).lower(), str(brief.get("material", "")).lower()
    if re.search(r"lpbf|dmls|\bslm\b|direct metal laser|selective laser melt|electron beam melt|\bebm\b|metal (3d )?print|metal am|powder bed fusion", p): return "am_metal"
    if re.search(r"3d[- ]?print\w*|\bprint(?:ed|ing)?\b|additive|laser[- ]?(?:sinter|melt)", p) and _metal(p + " " + mat) and not re.search(r"\b(fdm|fff|sla|msla|dlp|sls|mjf)\b", p):
        return "am_metal"
    if re.search(r"\bsls\b|selective laser sinter|laser[- ]?sinter|\bmjf\b|multi ?jet fusion", p): return "am_sls"
    if re.search(r"\bm?sla\b|\bdlp\b|stereolith|resin", p): return "am_sla"
    if re.search(r"\bfdm\b|\bfff\b|filament", p): return "am_fdm"
    if re.search(r"3d.?print|\bprint(ed|ing)?\b|additive", p): return "am_metal" if _metal(mat) else "am_fdm"
    if re.search(r"sheet|brake|\bbent\b|\bbend", p): return "sheet_metal"
    if re.search(r"water ?jet|laser|plasma|profile[- ]?cut|2d[- ]?profile", p): return "profile_2d"
    if re.search(r"mill[- ]?turn|turn(?:ed|ing)?[- /]*(?:and|&|\+)?[- ]*mill|mill(?:ed|ing)?[- /]*(?:and|&|\+)?[- ]*turn|\blathe\b.*\b(?:mill|live[- ]?tool)|live[- ]?tool", p): return "mill_turn"
    if re.search(r"\blathe\b|\bturn(ed|ing)?\b", p): return "turning"
    return "cnc_3axis"  # CNC / mill / machined, and the default when the process is not recognised

def limits(brief, setup=None, thickness_mm=None):
    """Hard Rule numbers for this brief. thickness_mm (measured, e.g. by dfm.py) wins over the brief text; brief "dfm" overrides everything."""
    if not isinstance(brief, dict): raise ValueError("brief must be a JSON object")
    if setup is not None and not isinstance(setup, dict): raise ValueError("setup must be a JSON object")
    raw_o = brief.get("dfm")
    if raw_o is not None and not isinstance(raw_o, dict): raise ValueError("brief.dfm must be a JSON object")
    o = {k: v for k, v in (raw_o or {}).items() if k not in ("process", "process_key")}
    for k, v in o.items():
        if k.endswith(("_mm", "_ratio", "_deg")) or k in ("z_strength_factor", "max_bridge_mm"):
            if v is None:
                if k not in ("max_overhang_deg", "max_bridge_mm", "thickness_mm"):
                    raise ValueError(f"brief.dfm.{k} cannot be null")
            elif isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0:
                raise ValueError(f"brief.dfm.{k} must be a non-negative finite number, got {v!r}")
    if "thickness_mm" in o and o["thickness_mm"] is not None and o["thickness_mm"] <= 0:
        raise ValueError(f"brief.dfm.thickness_mm must be > 0, got {o['thickness_mm']!r}")
    pk = process(brief)
    mat = str(brief.get("material") or ((setup or {}).get("material") or {}).get("name") or "").lower()
    t = o.get("thickness_mm", thickness_mm)
    if t is None:  # "flat 7.2 mm plate", "6.35 mm 6061-T6 plate", "plate 10 mm thick"
        m = re.search(r"(\d+(?:\.\d+)?)\s*mm\s+(?:thick\s+)?(?:[\w-]+\s+){0,3}?(?:plate|sheet)|(?:plate|sheet)[\s,:-]+(\d+(?:\.\d+)?)\s*mm", _txt(brief))
        t = float(m.group(1) or m.group(2)) if m else None
    T = dict(TABLE[pk])
    for k in list(T):
        if k in o: T[k] = o[k]
    L = {"process": pk, "material": mat or None, "thickness_mm": t}
    hard_al = bool(re.search(r"\b(?:(?:aa|al)?[27]\d{3}(?:t\d|\b)|[27]xxx\b)", mat)) and not (_plastic(mat) or re.search(r"steel|stainless|duplex|inconel|brass|bronze|copper", mat))
    if pk in ("cnc_3axis", "turning", "mill_turn"):
        pl = T.pop("min_wall_plastic_mm")
        if _plastic(mat) and "min_wall_mm" not in o: T["min_wall_mm"] = pl
        L["min_web_mm"] = o.get("min_web_mm", T["min_wall_mm"])
    elif pk == "profile_2d":
        p_str = str(brief.get("process", "")).lower()
        mill = o.get("mill_finish", bool(re.search(r"(?<!no )(?<!without )\b(?:mill(?:ed|ing|[- ]?finish)?|cnc|machin\w*)\b", p_str)))
        cut_r = T["finish_cutter_r_mm"]
        web = T["min_web_mm"] if t is None or t <= T["thick_plate_mm"] else max(T["min_web_mm"], T["web_thick_ratio"] * t)  # ponytail: thick-plate web is a placeholder until the shop says
        if "min_web_mm" in o: web = o["min_web_mm"]
        L.update(mill_finish=mill, finish_cutter_r_mm=cut_r, min_web_mm=web, min_wall_mm=o.get("min_wall_mm", web),
                 min_hole_d_mm=o.get("min_hole_d_mm", max(T["min_hole_d_mm"], T["min_hole_d_ratio"] * t) if t else T["min_hole_d_mm"]),
                 min_slot_mm=o.get("min_slot_mm", max(T["min_slot_mm"], 2 * cut_r) if mill else T["min_slot_mm"]),
                 inside_corner_r_mm=o.get("inside_corner_r_mm", cut_r if mill else T["inside_corner_r_mm"]), kerf_mm=T["kerf_mm"],
                 laser=bool(re.search(r"laser", p_str)), waterjet=bool(re.search(r"water ?jet", p_str)),
                 laser_edge_rule=hard_al, laser_edge_milloff_mm=T["laser_edge_milloff_mm"])
        T = {}
    elif pk == "sheet_metal":
        annealed = bool(re.search(r"(?:\b|-)o\b|anneal", mat))
        hard = (hard_al and not annealed) or bool(re.search(r"(?:\b|-)t[5-9]\d*\b|(?:\b|-|\d{4})h[1-3][4-9]\b|(?:full|half).?hard|spring", mat))
        br = T["bend_r_ratio_hard" if hard else "bend_r_ratio"]
        f = lambda r: r * t if t else None
        bend_r = o.get("bend_r_mm", f(br))
        h2b_extra = o.get("hole_to_bend_extra_mm", f(T["hole_to_bend_ratio"]))
        L.update(min_wall_mm=o.get("min_wall_mm", t), min_web_mm=o.get("min_web_mm", f(T["min_web_ratio"])),
                 min_hole_d_mm=o.get("min_hole_d_mm", f(T["min_hole_d_ratio"])), min_slot_mm=o.get("min_slot_mm", f(T["min_slot_ratio"])),
                 inside_corner_r_mm=T["inside_corner_r_mm"], hard_temper=hard, bend_r_mm=bend_r,
                 min_flange_mm=o.get("min_flange_mm", f(T["min_flange_ratio"])), hole_to_bend_extra_mm=h2b_extra,
                 relief_w_mm=o.get("relief_w_mm", f(T["relief_w_ratio"])), max_notch_len_ratio=T["max_notch_len_ratio"])
        L["hole_to_bend_mm"] = o.get("hole_to_bend_mm", h2b_extra + bend_r if (h2b_extra is not None and bend_r is not None) else None)
        L["relief_depth_mm"] = o.get("relief_depth_mm", t + bend_r if (t is not None and bend_r is not None) else None)
        T = {}
    else:  # am_*
        T = {**AM_COMMON, **T}
        for k in list(T):
            if k in o: T[k] = o[k]
        sfd = (setup or {}).get("fdm") if isinstance((setup or {}).get("fdm"), dict) else {}
        if "build_dir" in o: L["build_dir_source"] = "check_dfm build_dir" if "build_dir" in (brief.get("dfm_by_check") or []) else "the brief's dfm.build_dir"  # the real source
        elif sfd.get("build_dir"): T["build_dir"] = list(sfd["build_dir"]); L["build_dir_source"] = "the setup's fdm.build_dir"  # one print orientation for the layer check and the overhang check
        else: L["build_dir_source"] = "the default (+z)"
        if pk == "am_sla" and not T.get("supports") and "min_wall_mm" not in o:
            T["min_wall_mm"] = T["min_wall_unsupported_mm"]
        L["min_web_mm"] = o.get("min_web_mm", T["min_wall_mm"])
        L["min_slot_mm"] = o.get("min_slot_mm", T["min_hole_d_mm"])
    L.update(T)
    L.update(o)
    return L

# ---------------- checker: python dfm.py <part_dir> (needs numpy, scipy, shapely, build123d/OCP: run it with pixi run)
P = ""
def path(*a): return os.path.join(P, *a)
def log(msg):
    with open(path("log.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"t": datetime.datetime.now().astimezone().isoformat(timespec="seconds"), "step": "dfm", "msg": msg}) + "\n")
    print(f"[dfm] {msg}", flush=True)

def _atomic_write(p, text):
    d = os.path.dirname(os.path.abspath(p)) or "."
    fd, tmp = tempfile.mkstemp(prefix=".dfm-", dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f: f.write(text)
        os.replace(tmp, p)
    except Exception:
        try: os.unlink(tmp)
        except OSError: pass
        raise

def sym_cut(setup, V):  # (V without the violations on a symmetry cut plane, those violations, the planes): a bc holding only the plane-normal dof on a plane region marks a half model (loop-20: a bore cut in half reads as a tight inside corner)
    if not isinstance(setup, dict): return list(V), [], []
    regions = setup.get("regions") if isinstance(setup.get("regions"), dict) else {}
    def resolve_plane(ref, seen=()):  # returns plane dict only if ref is an unbounded plane (or 1-item "and" wrapping one)
        if isinstance(ref, str):
            if ref in seen or ref not in regions: return None
            return resolve_plane(regions[ref], seen + (ref,))
        if not isinstance(ref, dict): return None
        if isinstance(ref.get("plane"), dict) and "and" not in ref and "or" not in ref: return ref["plane"]
        if isinstance(ref.get("and"), list) and len(ref["and"]) == 1: return resolve_plane(ref["and"][0], seen)
        return None
    sym = []
    SHELL_SYM = {1: {1, 5, 6}, 2: {2, 4, 6}, 3: {3, 4, 5}}
    for b_ in (setup.get("bcs") or []):
        if not isinstance(b_, dict) or b_.get("cyl") or b_.get("coupling") or b_.get("value", 0) not in (0, 0.0, None): continue
        dofs = b_.get("dofs")
        if not isinstance(dofs, list) or not dofs or not all(isinstance(d, int) and not isinstance(d, bool) for d in dofs): continue
        if len(dofs) == 1 and 1 <= dofs[0] <= 3: ax_i = dofs[0] - 1
        elif len(dofs) == 3 and set(dofs) in SHELL_SYM.values(): ax_i = next(k - 1 for k, s in SHELL_SYM.items() if set(dofs) == s)
        else: continue
        pl = resolve_plane(b_.get("region"))
        if not isinstance(pl, dict): continue
        ax = pl.get("axis")
        at = pl.get("at")
        if ax in ("x", "y", "z") and "xyz".index(ax) == ax_i and isinstance(at, (int, float)) and not isinstance(at, bool) and math.isfinite(at):
            pair = (ax_i, float(at))
            if pair not in sym: sym.append(pair)
    # Exclude opposing parallel pairs on the same axis (e.g. Z0/Z1 axial stops on both ends of a cylinder): a half-model has one cut plane per axis
    ax_counts = {}
    for k_, _ in sym: ax_counts[k_] = ax_counts.get(k_, 0) + 1
    sym = [(k_, at_) for k_, at_ in sym if ax_counts[k_] == 1]
    kept, cut = [], []
    for v in V:
        w = v.get("where") if isinstance(v, dict) else None
        pt = w.get("point") if isinstance(w, dict) else None
        on_cut = isinstance(pt, (list, tuple)) and len(pt) == 3 and any(abs(pt[k_] - at_) < 0.05 for k_, at_ in sym)
        (cut if on_cut else kept).append(v)
    return kept, cut, sym

def die(code, msg):
    try: log(msg)
    except OSError: print(f"[dfm] {msg}", file=sys.stderr, flush=True)
    sys.exit(code)
def _vec(d): return np.array([d.X(), d.Y(), d.Z()], float)

FIX = {
    "min_wall": "thicken the wall to at least {limit} mm (or remove it)",
    "min_web": "move the cutouts apart (or shrink them) so the web is at least {limit} mm",
    "min_hole_d": "open the hole to at least {limit} mm, or drill it after cutting / leave it out",
    "min_slot": "widen the slot to at least {limit} mm or close it",
    "inside_corner_r": "round this inside corner to r >= {limit} mm (the rule is depth/3 of the wall it sits at the bottom of; a deep wall needs a shorter wall, a bigger tool-reach corner, or a relief)",
    "through_features": "make every cut straight through the plate, or move this face to a CNC setup (then process cnc_3axis applies)",
    "laser_7xxx_2xxx": "waterjet the profile, or mill the laser-cut edges off by >= {limit} mm",
    "reachable": "open this face to a setup direction (add a setup_dirs entry in brief dfm) or remove the undercut",
    "hole_depth": "shorten the hole to <= {limit} x d, open it up, or plan gun drilling",
    "pocket_depth": "widen the gap or make the pocket shallower: depth <= {limit} x the gap width",
    "revolution": "make this a surface of revolution about the turning axis, or plan a mill op (process cnc_3axis or mill_turn)",
    "overhang": "reorient the part, keep down-facing faces within {limit} deg of vertical (chamfer, teardrop holes), or allow supports (am_* processes: check_dfm supports=true; otherwise the user sets dfm supports: true in the console brief)",
    "knife_edge": "trim the tip back to the minimum wall and blend the end",
    "uniform_thickness": "make the part one sheet thickness ({limit} mm)",
    "bend_r": "open the inside bend radius to >= {limit} mm",
}
NOT_CHECKED = {
    "cnc_3axis": "Not checked: blind hole bottoms (118 deg drill point), internal threads (<= 3 d engagement, >= M2), standard T-slot/dovetail undercut exceptions; pocket depth only where a vertical wall faces another part of the Part.",
    "mill_turn": "Not checked: turned features a tool cannot reach (internal undercuts are accepted if revolved about the turning axis), blind hole bottoms, threads; milled faces are reached along the turning axis only unless brief dfm sets setup_dirs.",
    "turning": "Not checked: internal features a boring bar cannot reach, blind hole bottoms (118 deg drill point), threads.",
    "profile_2d": "Not checked: thin necks inside one loop (only loop-to-loop webs are measured) and slots narrow over only part of their length.",
    "sheet_metal": "Not checked: flange length >= 4t, hole-to-edge / hole-to-hole web >= 2t, hole/slot to bend distance, bend relief, notch and tab width/length. Bends are taken as concave partial cylinders longer than 1.2t.",
    "am": "Not checked: bridges, drain/escape holes in hollow sections, removable/reachable supports (metal).",
}

def unit(v):
    v = np.asarray(v, float); n = float(np.linalg.norm(v))
    return v / n if n > 1e-15 else np.zeros_like(v)

class Geo:  # the solid, its tessellation (outward triangles tagged by face) and point classification
    def __init__(s, solid):
        from OCP.BRep import BRep_Tool
        from OCP.TopLoc import TopLoc_Location
        from OCP.TopAbs import TopAbs_REVERSED
        s.solid, s.faces = solid, solid.faces()
        bb = solid.bounding_box(); s.diag = math.dist(tuple(bb.min), tuple(bb.max))
        s.defl = max(0.005, 2e-5 * s.diag)
        solid.mesh(s.defl, 0.05)
        V, T, F, off = [], [], [], 0
        for i, f in enumerate(s.faces):
            loc = TopLoc_Location(); poly = BRep_Tool.Triangulation_s(f.wrapped, loc)
            if poly is None or poly.NbTriangles() == 0 or poly.NbNodes() == 0: continue
            tr = loc.Transformation()
            V += [(q.X(), q.Y(), q.Z()) for q in (poly.Node(j).Transformed(tr) for j in range(1, poly.NbNodes() + 1))]
            t = np.array([(x.Value(1), x.Value(2), x.Value(3)) for x in poly.Triangles()], dtype=np.int64) - 1 + off
            T.append(t[:, [0, 2, 1]] if f.wrapped.Orientation() == TopAbs_REVERSED else t); F += [i] * len(t); off += poly.NbNodes()
        if not T: raise ValueError("solid has no triangulated faces")
        s.V, s.T, s.FI = np.array(V, float), np.concatenate(T), np.array(F, dtype=np.int64)
        s.tri = s.V[s.T]; c = np.cross(s.tri[:, 1] - s.tri[:, 0], s.tri[:, 2] - s.tri[:, 0])
        s.area = np.linalg.norm(c, axis=1) / 2; s.nrm = c / np.maximum(2 * s.area, 1e-30)[:, None]; s.cen = s.tri.mean(1)
        s.flipped = False
        ref = s.V.mean(0)  # shift by centroid to avoid cancellation far from origin or sign flip if a sliver face was skipped
        if ((s.cen - ref) * s.nrm * s.area[:, None]).sum() < 0:
            s.nrm = -s.nrm; s.T = s.T[:, [0, 2, 1]]; s.tri = s.V[s.T]; s.flipped = True  # volume must come out positive

    def inside(s, P):  # points (n, 3) inside the solid: 2 of 3 rays leave through the tessellation at their first hit (OCC's classifier is O(faces) per point: minutes on a faceted mesh_3d part)
        P, votes = np.atleast_2d(np.asarray(P, float)), 0
        for d in ((0.31, 0.53, 0.79), (-0.71, 0.29, 0.64), (0.45, -0.83, 0.33)):
            d = unit(d); _, h = s.ray(P, np.tile(d, (len(P), 1))); votes = votes + ((h >= 0) & (s.nrm[np.maximum(h, 0)] @ d > 0))
        return votes >= 2

    def fcen(s, i):  # area-weighted centroid of face i's triangles (safe fallback if face has no triangles/area)
        m = s.FI == i
        if m.any():
            a_sum = float(s.area[m].sum())
            if a_sum > 1e-18: return (s.cen[m] * s.area[m, None]).sum(0) / a_sum
        return s.V.mean(0)

    def samples(s, n_total=4000):  # random points on every face, area-weighted: (points, outward normals, face index, weight mm2)
        tot_a = float(s.area.sum())
        if tot_a <= 1e-18:
            return np.zeros((0, 3)), np.zeros((0, 3)), np.zeros(0, dtype=np.int64), np.zeros(0)
        rng = np.random.default_rng(0); sp = math.sqrt(tot_a / n_total); out = [[], [], [], []]
        for i in np.unique(s.FI):
            ix = np.flatnonzero(s.FI == i); A = s.area[ix]; a_sum = float(A.sum())
            if a_sum <= 1e-18: continue
            n = int(np.clip(round(a_sum / sp ** 2), 3, 1000))
            k = rng.choice(ix, n, p=A / a_sum); r1 = np.sqrt(rng.random(n)); r2 = rng.random(n)
            b = np.stack([1 - r1, r1 * (1 - r2), r1 * r2], 1)
            out[0].append((s.tri[k] * b[:, :, None]).sum(1)); out[1].append(s.nrm[k]); out[2].append(np.full(n, i, dtype=np.int64)); out[3].append(np.full(n, a_sum / n))
        if not out[0]:
            return np.zeros((0, 3)), np.zeros((0, 3)), np.zeros(0, dtype=np.int64), np.zeros(0)
        return [np.concatenate(o) for o in out]

    def _grid(s):  # uniform grid over the mesh bbox; each triangle registered in every cell its bbox (padded by c/4) touches, as a CSR list
        lo, hi = s.V.min(0) - 1e-6, s.V.max(0) + 1e-6; c = max(float((hi - lo).max() / 48), 1e-6); n = np.maximum(1, np.ceil((hi - lo) / c).astype(int)); pad = c / 4
        a = np.clip(((s.tri.min(1) - pad - lo) // c).astype(int), 0, n - 1); b = np.clip(((s.tri.max(1) + pad - lo) // c).astype(int), 0, n - 1); sp = b - a + 1
        cnt = sp.prod(1); ti = np.repeat(np.arange(len(a)), cnt); k = np.arange(cnt.sum()) - np.repeat(np.cumsum(cnt) - cnt, cnt)
        sx, sy = sp[ti, 0], sp[ti, 1]; cx, cy, cz = a[ti, 0] + k % sx, a[ti, 1] + k // sx % sy, a[ti, 2] + k // (sx * sy)
        cid = (cx * n[1] + cy) * n[2] + cz; o = np.argsort(cid, kind="stable")
        s._g = (lo, hi, c, n, ti[o], np.concatenate([[0], np.cumsum(np.bincount(cid, minlength=int(n.prod())))]))

    def ray(s, O, D):  # first hit along each ray (Moller-Trumbore on the tessellation, candidates from a marched uniform grid): (distance or inf, hit triangle or -1)
        if not hasattr(s, "_g"): s._grid()
        O, D = np.atleast_2d(np.asarray(O, float)), np.atleast_2d(np.asarray(D, float))
        if len(O) == 0: return np.zeros(0, float), np.zeros(0, dtype=np.int64)
        lo, hi, c, n, tid, ptr = s._g; h = c / 2; KB = 16; ncells = int(n.prod())
        v0 = s.tri[:, 0]; e1 = s.tri[:, 1] - v0; e2 = s.tri[:, 2] - v0
        dist, hit = np.full(len(O), np.inf), np.full(len(O), -1, dtype=np.int64)
        dlen = np.linalg.norm(D, axis=1); good_d = dlen > 1e-12
        Dn = np.where(good_d[:, None], D / np.maximum(dlen, 1e-12)[:, None], 0.0)
        with np.errstate(divide="ignore", invalid="ignore"):
            iv = 1 / Dn; ta, tb = (lo - O) * iv, (hi - O) * iv; tin = np.nanmax(np.minimum(ta, tb), 1); tout = np.nanmin(np.maximum(ta, tb), 1)
            tin = np.maximum(tin, 0); live = np.flatnonzero(good_d & np.isfinite(tin) & np.isfinite(tout) & (tout > tin))
            for a0 in range(0, len(live), 1024):
                r = live[a0:a0 + 1024]; t0 = tin[r]; k0 = 0
                while len(r):
                    ks = k0 + np.arange(KB); tt = t0[:, None] + ks[None] * h; ok = tt <= tout[r][:, None] + h
                    P = O[r][:, None, :] + tt[..., None] * Dn[r][:, None, :]; ci = np.clip(((P - lo) // c).astype(int), 0, n - 1)
                    cid = (ci[..., 0] * n[1] + ci[..., 1]) * n[2] + ci[..., 2]
                    ri, ki = np.nonzero(ok); cc = cid[ri, ki]
                    # Deduplicate (ray, cell) before expanding cell triangles to avoid OOM on dense cells
                    rc = np.unique(ri.astype(np.int64) * ncells + cc); ri, cc = rc // ncells, rc % ncells
                    cnt = ptr[cc + 1] - ptr[cc]; nz = cnt > 0; ri, cc, cnt = ri[nz], cc[nz], cnt[nz]
                    if len(ri):
                        # Process in bounded candidate chunks so dense cells cannot blow up memory
                        csum = np.cumsum(cnt); idx0 = 0
                        while idx0 < len(ri):
                            base = csum[idx0 - 1] if idx0 > 0 else 0
                            idx1 = int(np.searchsorted(csum, base + 1_500_000, side="right"))
                            if idx1 <= idx0: idx1 = idx0 + 1
                            ri_s, cc_s, cnt_s = ri[idx0:idx1], cc[idx0:idx1], cnt[idx0:idx1]
                            q = np.repeat(ri_s, cnt_s); tr = tid[np.repeat(ptr[cc_s], cnt_s) + np.arange(cnt_s.sum()) - np.repeat(np.cumsum(cnt_s) - cnt_s, cnt_s)]
                            u_ = np.unique(q.astype(np.int64) * len(v0) + tr); q, tr = u_ // len(v0), u_ % len(v0)
                            o, d = O[r][q], Dn[r][q]; p = np.cross(d, e2[tr]); det = (e1[tr] * p).sum(-1); inv = 1 / det; w = o - v0[tr]
                            u = (w * p).sum(-1) * inv; qq = np.cross(w, e1[tr]); v = (d * qq).sum(-1) * inv; t = (e2[tr] * qq).sum(-1) * inv
                            g = (np.abs(det) > 1e-12) & (u >= -1e-9) & (v >= -1e-9) & (u + v <= 1 + 1e-9) & (t > 1e-5); q, tr, t = q[g], tr[g], t[g]
                            if len(t):
                                od = np.lexsort((t, q)); q, tr, t = q[od], tr[od], t[od]; f = np.r_[True, q[1:] != q[:-1]]
                                better = t[f] < dist[r[q[f]]]; dist[r[q[f]][better]] = t[f][better]; hit[r[q[f]][better]] = tr[f][better]
                            idx0 = idx1
                    k0 += KB; cov = t0 + (k0 - 1) * h + h / 2
                    keep = (dist[r] > cov) & (cov < tout[r]); r, t0 = r[keep], t0[keep]
        hit_m = hit >= 0
        if hit_m.any(): dist[hit_m] /= dlen[hit_m]
        return dist, hit

    def cylinders(s):  # cylindrical faces grouped by (axis line, radius, concave) and split into axially contiguous clusters
        from OCP.BRepAdaptor import BRepAdaptor_Surface
        from OCP.GeomAbs import GeomAbs_Cylinder
        groups = []  # tolerance-grouped (no rounding-cliff dict keys)
        for i, f in enumerate(s.faces):
            sf = BRepAdaptor_Surface(f.wrapped)
            m = s.FI == i
            if sf.GetType() != GeomAbs_Cylinder or not m.any(): continue
            c = sf.Cylinder(); a = c.Axis(); d = unit(_vec(a.Direction())); o = _vec(a.Location())
            k_sig = next((j for j in range(3) if abs(d[j]) > 1e-3), 0)  # deterministic sign canonicalization (no 45-deg tie flip)
            if d[k_sig] < 0: d = -d
            o = o - (o @ d) * d; rad = s.cen[m] - o; rad -= (rad @ d)[:, None] * d
            cc = bool(((s.nrm[m] * rad).sum(1) * s.area[m]).sum() < 0)  # outward normal points at the axis: concave (hole, fillet)
            pz = s.V[np.unique(s.T[m])] @ d; r = float(c.Radius())
            item = (float(pz.min()), float(pz.max()), i, d, o, r, cc)
            placed = False
            for gd, go, gr, gcc, items in groups:
                if gcc == cc and abs(r - gr) < 1e-3 and abs(d @ gd) > 1 - 1e-5 and np.linalg.norm(o - go) < 1e-2:
                    items.append(item); placed = True; break
            if not placed: groups.append((d, o, r, cc, [item]))
        out = []
        for gd, go, gr, gcc, items in groups:
            items.sort(key=lambda x: x[0])
            clusters = []
            for lo, hi, fi, d, o, r, cc in items:
                if clusters and lo <= clusters[-1]["hi"] + 1e-2:
                    cl = clusters[-1]; cl["hi"] = max(cl["hi"], hi); cl["faces"].append(fi)
                else:
                    clusters.append({"d": gd, "o": go, "r": gr, "concave": gcc, "faces": [fi], "lo": lo, "hi": hi})
            e = np.eye(3)[np.argmin(abs(gd))]; u1 = unit(np.cross(gd, e)); u2 = np.cross(gd, u1)
            for g in clusters:
                g["len"] = g["hi"] - g["lo"]
                g["pt"] = g["o"] + g["d"] * (g["hi"] + g["lo"]) / 2
                cm = np.isin(s.FI, g["faces"]); tris = s.tri[cm]
                tz = tris @ g["d"]; tlo, thi = tz.min(1), tz.max(1)
                # True angular coverage at axial slices: avoids summing spans across stacked partial fillets
                full = False
                for frac in (0.5, 0.25, 0.75):
                    zs = g["lo"] + frac * g["len"]
                    sm = (tlo <= zs + 1e-3) & (thi >= zs - 1e-3)
                    if not sm.any(): continue
                    rel = tris[sm] - g["o"]
                    ang = np.arctan2(rel @ u2, rel @ u1) % (2 * math.pi)  # (K, 3)
                    # Build angular intervals [a0, a1] for each triangle (wrapping around 0/2pi if span > pi)
                    ivs = []
                    for row in ang:
                        rs = np.sort(row)
                        gaps = np.array([rs[1] - rs[0], rs[2] - rs[1], rs[0] + 2 * math.pi - rs[2]])
                        bi = int(np.argmax(gaps))
                        if gaps[bi] < math.pi: ivs.append((0.0, 2 * math.pi)); break
                        a0 = rs[(bi + 1) % 3]; a1 = rs[bi]
                        if a0 <= a1: ivs.append((a0, a1))
                        else: ivs.append((a0, 2 * math.pi)); ivs.append((0.0, a1))
                    ivs.sort(); merged = []
                    for a0, a1 in ivs:
                        if merged and a0 <= merged[-1][1] + 0.05: merged[-1] = (merged[-1][0], max(merged[-1][1], a1))
                        else: merged.append((a0, a1))
                    cov = sum(b - a for a, b in merged)
                    if cov >= 2 * math.pi - 0.17: full = True; break
                g["full"] = full
                # Surface air-side probe point for open_along (avoids axis centerline sitting inside solid walls)
                mc = s.cen[cm]; mid_k = int(np.argmin(np.abs(mc @ g["d"] - (g["hi"] + g["lo"]) / 2)))
                g["surf_pt"] = mc[mid_k] + s.nrm[cm][mid_k] * min(0.05, 0.25 * g["r"])
                out.append(g)
        return out

    def _face_index_map(s):
        if not hasattr(s, "_fmap"):
            from OCP.collections import IndexedMap_TopoDS_Shape_TopTools_ShapeMapHasher as FMap
            fm = FMap()
            for f in s.faces: fm.Add(f.wrapped)
            s._fmap = fm
        return s._fmap

    def adj_faces(s):  # set of sorted face-index pairs sharing an edge
        if not hasattr(s, "_adj"):
            from OCP.TopExp import TopExp
            from OCP.collections import IndexedDataMap_TopoDS_Shape_List_TopoDS_Shape_TopTools_ShapeMapHasher as EMap
            from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE
            mp = EMap(); TopExp.MapShapesAndAncestors_s(s.solid.wrapped, TopAbs_EDGE, TopAbs_FACE, mp)
            fm = s._face_index_map(); adj = set()
            for k in range(1, mp.Extent() + 1):
                fl = list(mp.FindFromIndex(k))
                if len(fl) == 2 and not fl[0].IsSame(fl[1]):
                    i1, i2 = fm.FindIndex(fl[0]) - 1, fm.FindIndex(fl[1]) - 1
                    if i1 >= 0 and i2 >= 0 and i1 != i2: adj.add((min(i1, i2), max(i1, i2)))
            s._adj = adj
        return s._adj

    def edges(s):  # sharp edges between two faces: (concave?, angle deg, midpoint, unit tangent, length, air dir, n1, n2, f1, f2)
        from OCP.TopExp import TopExp
        from OCP.collections import IndexedDataMap_TopoDS_Shape_List_TopoDS_Shape_TopTools_ShapeMapHasher as EMap
        from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE
        from OCP.TopoDS import TopoDS
        from OCP.BRepAdaptor import BRepAdaptor_Curve
        from OCP.GCPnts import GCPnts_AbscissaPoint
        from OCP.GeomAbs import GeomAbs_Line
        from OCP.gp import gp_Pnt, gp_Vec
        from build123d import Face, Vector
        mp = EMap(); TopExp.MapShapesAndAncestors_s(s.solid.wrapped, TopAbs_EDGE, TopAbs_FACE, mp)
        fm = s._face_index_map(); flip = -1.0 if s.flipped else 1.0; out = []
        for k in range(1, mp.Extent() + 1):
            fl = list(mp.FindFromIndex(k))
            if len(fl) != 2 or fl[0].IsSame(fl[1]): continue
            c = BRepAdaptor_Curve(TopoDS.Edge(mp.FindKey(k)))
            u0, u1 = c.FirstParameter(), c.LastParameter()
            p, v = gp_Pnt(), gp_Vec(); c.D1((u0 + u1) / 2, p, v)
            if v.Magnitude() < 1e-12: continue
            n1, n2 = (flip * np.array(tuple(Face(TopoDS.Face(x)).normal_at(Vector(p.X(), p.Y(), p.Z())))) for x in fl)
            if np.linalg.norm(n1 - n2) < 0.087: continue  # tangent (within 5 deg): a smooth blend, not an edge
            pt, u = np.array([p.X(), p.Y(), p.Z()]), unit(n1 - n2)
            ln = float(GCPnts_AbscissaPoint.Length_s(c))
            if c.GetType() == GeomAbs_Line:
                tg = unit([v.X(), v.Y(), v.Z()])
            else:
                # Detect degree-1 / straight B-spline edges exported from STEP
                qs = np.array([_vec(c.Value(float(uu))) for uu in np.linspace(u0, u1, 5)])
                chord = qs[-1] - qs[0]; clen = float(np.linalg.norm(chord))
                if clen > 1e-4 and abs(clen - ln) < 1e-3 * max(ln, 1.0):
                    cd = chord / clen; dev = np.linalg.norm(np.cross(qs - qs[0], cd), axis=1).max()
                    tg = cd if dev < 1e-4 * max(clen, 1.0) else np.zeros(3)
                else:
                    tg = np.zeros(3)  # curved edge has no single tool axis
            air = unit(n1 + n2)  # safe zero vector on 180-deg fold; points into air otherwise
            f1, f2 = fm.FindIndex(fl[0]) - 1, fm.FindIndex(fl[1]) - 1
            out.append([None, math.degrees(math.acos(np.clip(n1 @ n2, -1, 1))), pt, tg, ln, air, n1, n2, f1, f2, u])
        if not out: return []
        pt, u, e = np.array([o[2] for o in out]), np.array([o[10] for o in out]), max(0.02, 2.0 * s.defl)
        A, B = s.inside(pt + e * u), s.inside(pt - e * u)
        return [(bool(a), *o[1:10]) for o, a, b in zip(out, A, B) if a == b]  # a != b: ambiguous at this scale

def V_(rule, value, limit, pt, **kw):
    return {"rule": rule, "value": round(float(value), 3), "limit": round(float(limit), 3), "where": {"point": [round(float(x), 3) for x in pt]},
            "fix": FIX[rule].format(limit=round(float(limit), 3)), **kw}

def wall_check(G, L, S):  # ray straight inward from samples on every face; worst sample per face (filters acute-corner grazing into edge-adjacent faces)
    p, n, fi, w = S
    if len(p) == 0: return []
    t, h = G.ray(p - 1e-5 * n, -n)
    adj = G.adj_faces()
    lim = L["min_wall_mm"] - 1e-3
    # Collect thin hits per face, separating opposite-wall hits from non-parallel edge-adjacent corner grazing
    non_adj = {}
    adj_hits = {}
    for k in np.flatnonzero((h >= 0) & (t < lim)):
        hk = int(h[k]); f_src = int(fi[k]); f_hit = int(G.FI[hk])
        ndot = float(n[k] @ G.nrm[hk])
        if ndot > 0: continue  # back-face hit artifact
        is_adj_wedge = (min(f_src, f_hit), max(f_src, f_hit)) in adj
        if is_adj_wedge:
            adj_hits.setdefault(f_src, []).append((float(t[k]), p[k] - n[k] * t[k] / 2, float(w[k])))
        else:
            if f_src not in non_adj or t[k] < non_adj[f_src][0]:
                non_adj[f_src] = (float(t[k]), p[k] - n[k] * t[k] / 2)
    out = dict(non_adj)
    for f_src, hits in adj_hits.items():
        if f_src in out: continue
        face_w = float(w[fi == f_src].sum())
        if face_w > 0 and sum(x[2] for x in hits) / face_w >= 0.10:
            best = min(hits, key=lambda x: x[0])
            out[f_src] = (best[0], best[1])
    return [V_("min_wall", v, L["min_wall_mm"], q) for v, q in out.values()]

CHATTER_WALL_MM = 3.0  # the "Thin walls under 3 mm chatter" advisory (ADVISORIES["cnc"]), measured


def chatter_note(G, L, S, V):
    """The thinnest wall that passes the min_wall Hard Rule but is under CHATTER_WALL_MM, as an advisory naming its thickness and place
    (a 0.9 mm web on an 18 mm deep cut read only as the generic "thin walls chatter" line). [] when none, or when a wall already fails."""
    if CHATTER_WALL_MM <= L["min_wall_mm"] or any(v["rule"] == "min_wall" for v in V): return []
    thin = wall_check(G, {**L, "min_wall_mm": CHATTER_WALL_MM}, S)
    if not thin: return []
    w = min(thin, key=lambda v: v["value"])
    return [f"Thin wall: {w['value']:.2f} mm at ({', '.join(format(x, 'g') for x in w['where']['point'])}) passes the {L['min_wall_mm']:g} mm Hard Rule but is under {CHATTER_WALL_MM:g} mm, "
            f"so it will chatter and need light finishing passes ({len(thin)} face(s) under {CHATTER_WALL_MM:g} mm). Thicken it to {CHATTER_WALL_MM:g} mm if the part allows; a tall thin wall is slow and may need support while it is cut."]


def hole_check(G, L, cyl, depth=True):
    out = []
    for g in cyl:
        if not (g["concave"] and g["full"]): continue
        if 2 * g["r"] < L["min_hole_d_mm"] - 1e-3: out.append(V_("min_hole_d", 2 * g["r"], L["min_hole_d_mm"], g["pt"]))
        if depth and L.get("max_hole_depth_ratio") and g["len"] > L["max_hole_depth_ratio"] * 2 * g["r"] + 1e-3:
            out.append(V_("hole_depth", g["len"] / (2 * g["r"]), L["max_hole_depth_ratio"], g["pt"]))
    return out

def check_profile(G, L, adv):
    import shapely
    from shapely.geometry import Polygon
    from scipy.spatial import cKDTree
    from OCP.BRepAdaptor import BRepAdaptor_CompCurve, BRepAdaptor_Surface
    from OCP.BRepTools import BRepTools
    from OCP.GCPnts import GCPnts_UniformAbscissa
    from OCP.GeomAbs import GeomAbs_Cylinder, GeomAbs_Plane, GeomAbs_SurfaceOfExtrusion
    from OCP.gp import gp_Pnt, gp_Vec
    from build123d import GeomType, Face, Plane
    pl = [i for i, f in enumerate(G.faces) if f.geom_type == GeomType.PLANE]
    if not pl: return [], None
    # Group co-directional planar faces by total area (handles split plate faces and thick narrow bars)
    plane_groups = []
    for i in pl:
        ni = unit(tuple(G.faces[i].normal_at())); ai = float(G.faces[i].area)
        if np.linalg.norm(ni) < 0.5: continue
        placed = False
        for g in plane_groups:
            if abs(ni @ g[0]) > 0.999: g[1] += ai; placed = True; break
        if not placed: plane_groups.append([ni, ai])
    if not plane_groups: return [], None
    a = max(plane_groups, key=lambda g: g[1])[0]
    pr = G.V @ a; lo, hi = pr.min(), pr.max()
    L.update(limits(L["_brief"], L["_setup"], thickness_mm=round(float(hi - lo), 4)))

    def is_vertical_wall(face):  # analytic surface check: curved extruded walls (e.g. periodic splines) have tilted tessellation chords
        sf = BRepAdaptor_Surface(face.wrapped)
        t = sf.GetType()
        if t == GeomAbs_SurfaceOfExtrusion: return abs(_vec(sf.Direction()) @ a) > 0.9998
        if t == GeomAbs_Cylinder: return abs(_vec(sf.Cylinder().Axis().Direction()) @ a) > 0.9998
        if t == GeomAbs_Plane: return abs(_vec(sf.Plane().Axis().Direction()) @ a) < 0.0175
        u0, u1, v0, v1 = BRepTools.UVBounds_s(face.wrapped)
        dots = []
        for uu in np.linspace(u0, u1, 13):
            for vv in np.linspace(v0, v1, 5):
                p, du, dv = gp_Pnt(), gp_Vec(), gp_Vec()
                sf.D1(float(uu), float(vv), p, du, dv)
                nv = du.Crossed(dv)
                if nv.Magnitude() > 1e-12: dots.append(abs((_vec(nv) / nv.Magnitude()) @ a))
        return bool(dots) and max(dots) < 0.0175

    out = []
    milled = []
    for i in np.unique(G.FI):  # through features: plate faces at either level, or walls parallel to the thickness axis
        m = G.FI == i; c = G.nrm[m] @ a; z = G.V[np.unique(G.T[m])] @ a
        if np.all(abs(c) > 0.9998) and (np.all(abs(z - lo) < 0.01) or np.all(abs(z - hi) < 0.01)): continue
        if np.all(abs(c) < 0.0175) or is_vertical_wall(G.faces[i]): continue
        dep = float(min(abs(z - lo).max(), abs(z - hi).max()))  # how deep the face reaches from the nearer plate face
        if L["mill_finish"] and (np.all(c > -0.0175) or np.all(c < 0.0175)):
            # Verify ray visibility from the plate side this face points toward (rejects internal undercut roofs)
            sd = a if np.all(c > -0.0175) else -a
            t_vis, _ = G.ray(G.cen[m] + 0.02 * G.nrm[m], np.tile(sd, (int(m.sum()), 1)))
            if np.mean(np.isinf(t_vis)) > 0.95:
                milled.append((dep, G.fcen(i))); continue  # seen from one plate side: a CNC-setup feature
        out.append(V_("through_features", dep, 0, G.fcen(i), unit="mm deep from the plate face"))
    if milled:
        d, q = max(milled, key=lambda x: x[0])
        adv.append(f"{len(milled)} faces are not through-cuts (chamfers, steps; up to {d:.3g} mm deep, e.g. at {', '.join(f'{x:.4g}' for x in q)}): "
                   "they belong to the CNC setup from that plate side, where the CNC rules apply (checked here only that each is visible from one side).")
    e = np.eye(3)[np.argmin(abs(a))]; U = unit(np.cross(a, e)); W = np.cross(a, U)
    bb = G.solid.bounding_box(); cen = 0.5 * (np.array(tuple(bb.min), float) + np.array(tuple(bb.max), float))
    o = cen + a * ((lo + hi) / 2 - cen @ a)
    to3 = lambda q: o + q[0] * U + q[1] * W
    h = 0.1; rings = []  # (2D points, circle radius or None, exterior?, section face index) of the mid-thickness section
    cut = G.solid.intersect(Face.make_rect(4 * G.diag, 4 * G.diag, Plane(origin=tuple(o), x_dir=tuple(U), z_dir=tuple(a))))
    for fidx, f in enumerate(cut.faces()):
        for w, ext in [(f.outer_wire(), True)] + [(w, False) for w in f.inner_wires()]:
            c = BRepAdaptor_CompCurve(w.wrapped); n = max(8, int(math.ceil(w.length / h)))
            ua = GCPnts_UniformAbscissa(c, n + 1, -1.0)
            if not ua.IsDone() or ua.NbPoints() < 4: continue
            q3 = np.array([(x.X(), x.Y(), x.Z()) for x in (c.Value(ua.Parameter(j)) for j in range(1, ua.NbPoints()))])
            q = np.stack([(q3 - o) @ U, (q3 - o) @ W], 1)
            area = 0.5 * np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1])
            if (area > 0) != ext: q = q[::-1]  # material on the left: exterior CCW, cutouts CW
            ed = w.edges(); circ = None
            if all(x.geom_type == GeomType.CIRCLE for x in ed) and len({(round(x.radius, 4), tuple(np.round(tuple(x.arc_center), 3))) for x in ed}) == 1: circ = ed[0].radius
            rings.append((q, circ, ext, fidx))
    lim = L["inside_corner_r_mm"]
    for q, circ, ext, _ in rings:
        if circ is not None:
            if not ext and 2 * circ < L["min_hole_d_mm"] - 1e-3: out.append(V_("min_hole_d", 2 * circ, L["min_hole_d_mm"], to3(q.mean(0))))
            continue
        if lim > 0:  # concave corners: circumradius of each point and its neighbours, right turns only + isolated shallow kinks
            p0, p2 = np.roll(q, 1, 0), np.roll(q, -1, 0); d1, d2 = q - p0, p2 - q
            cr = d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]
            dt = d1[:, 0] * d2[:, 0] + d1[:, 1] * d2[:, 1]
            turn = np.arctan2(-cr, dt)  # positive on right (concave) turns
            R = np.linalg.norm(d1, axis=1) * np.linalg.norm(d2, axis=1) * np.linalg.norm(p2 - p0, axis=1) / np.maximum(2 * abs(cr), 1e-300)
            kink = (turn > 0.05) & (np.abs(np.roll(turn, 1)) < 0.01) & (np.abs(np.roll(turn, -1)) < 0.01)
            R = np.where(kink, 0.0, R)
            bad = ((cr < 0) & (R < lim - 0.01)) | kink
            st = np.flatnonzero(bad & ~np.roll(bad, 1)) if not bad.all() else [0]
            for k in st:
                run = []
                while bad[k % len(q)] and len(run) < len(q): run.append(k % len(q)); k += 1
                j = run[int(np.argmin(R[run]))]; out.append(V_("inside_corner_r", R[j] if R[j] > 2 * h else 0.0, lim, to3(q[j])))
        if not ext:
            poly = Polygon(q)
            if poly.is_valid and poly.area > 1e-9:
                mic = shapely.maximum_inscribed_circle(poly, 0.002); wd = 2 * shapely.length(mic)
                if wd < L["min_slot_mm"] - 1e-3: out.append(V_("min_slot", wd, L["min_slot_mm"], to3(np.array(mic.coords[0]))))
    trees = [cKDTree(q) for q, _, _, _ in rings]
    for i in range(len(rings)):
        for j in range(i + 1, len(rings)):
            if rings[i][3] != rings[j][3]: continue  # only measure webs within the same solid section face (not air gaps between islands)
            d, k = trees[j].query(rings[i][0], distance_upper_bound=L["min_web_mm"] - 1e-3)
            if np.isfinite(d).any():
                m = int(np.argmin(d)); out.append(V_("min_web", d[m], L["min_web_mm"], to3((rings[i][0][m] + rings[j][0][k[m]]) / 2)))
    if L.get("laser_edge_rule") and L.get("laser"):
        if L.get("waterjet") or L.get("mill_finish"):
            adv.append(f"Laser on 7xxx/2xxx aluminium: not on a fatigue-critical edge. Waterjet those edges or mill the laser-cut edge off (>= {L['laser_edge_milloff_mm']} mm).")
        else: out.append(V_("laser_7xxx_2xxx", 0, L["laser_edge_milloff_mm"], G.fcen(pl[0])))
    L["thickness_axis"] = [round(float(x), 6) for x in a]
    return out, len(rings)

def check_cnc(G, L, S, cyl, skip=()):  # skip: face indices turned on a lathe (mill_turn), not milled
    out = wall_check(G, L, S) + hole_check(G, L, cyl)
    p, n, fi, w = S; D = [unit(d) for d in L["setup_dirs"] if np.linalg.norm(d) > 1e-12]
    if not D or len(p) == 0: return out
    D_arr = np.array(D); skip_set = set(skip)
    reach = np.zeros((len(p), len(D)), bool)
    for j, d in enumerate(D):
        ok = np.flatnonzero(n @ d > -1e-3); t, _ = G.ray(p[ok] + 0.02 * n[ok], np.tile(d, (len(ok), 1))); reach[ok[~np.isfinite(t)], j] = True
    no = ~reach.any(1) & ~np.isin(fi, list(skip_set))
    for i in np.unique(fi[no]):
        m = fi == i; frac = w[m & no].sum() / w[m].sum()
        if frac > 0.02: out.append(V_("reachable", 100 * frac, 0, p[m & no][0], unit="% of the face unreachable"))
    hole_fi = {f_ for c in cyl if c["concave"] and c["full"] for f_ in c["faces"]}  # holes are checked by hole_check (up to 10d), not pocket_depth (6x)
    # Couple reach & verticality on the SAME setup direction j, and measure local pocket depth from bounding face tops
    vert = reach & (np.abs(n @ D_arr.T) < 0.05)
    wl = np.flatnonzero(vert.any(1) & ~np.isin(fi, list(hole_fi | skip_set)))
    if len(wl):
        ftop = {}
        for f_i in np.unique(G.FI):
            fm = G.FI == f_i; ftop[int(f_i)] = (G.V[np.unique(G.T[fm])] @ D_arr.T).max(0)
        g, gh = G.ray(p[wl] + 1e-5 * n[wl], n[wl]); worst = {}
        for k, gk, hk in zip(wl, g, gh):
            if not np.isfinite(gk) or hk < 0: continue
            if float(n[k] @ G.nrm[hk]) > -0.5: continue  # require opposing wall (skip grazing adjacent walls/chamfers)
            f_src, f_hit = int(fi[k]), int(G.FI[hk])
            dep = min(max(0.0, min(float(ftop[f_src][j]), float(ftop[f_hit][j])) - float(p[k] @ D[j])) for j in range(len(D)) if vert[k, j])
            r = dep / gk
            if gk < L["min_slot_mm"] - 1e-3 and gk < worst.get(("min_slot", f_src), (np.inf,))[0]: worst[("min_slot", f_src)] = (gk, L["min_slot_mm"], p[k] + n[k] * gk / 2)
            if r > L["max_pocket_depth_ratio"] and r > worst.get(("pocket_depth", f_src), (0,))[0]: worst[("pocket_depth", f_src)] = (r, L["max_pocket_depth_ratio"], p[k] + n[k] * gk / 2)
        out += [V_(rule, *v) for (rule, _), v in worst.items()]
    lim = lambda h: max(L["inside_corner_r_mm"], L["corner_r_depth_ratio"] * h)
    def open_one(pt, d): return bool(np.isinf(G.ray(pt[None], np.asarray(d, float)[None])[0][0]))
    def eff_depth(pt, ax, h):  # returns effective tool depth (h/2 only for an unsplit full-through wall open from both +ax and -ax in D; preserves split-face invariance), or None if blocked both ways
        op = any((ax @ d) > 0.98 for d in D) and open_one(pt, ax)
        on = any((ax @ d) < -0.98 for d in D) and open_one(pt, -ax)
        if not (op or on): return None
        if op and on:
            pz = G.V @ ax
            if h >= float(pz.max() - pz.min()) - 0.1: return h / 2
        return h
    for cc, ang, pt, tg, ln, air, n1, n2, f1, f2 in G.edges():
        if not cc or (f1 in skip_set and f2 in skip_set) or np.linalg.norm(tg) < 0.5: continue
        if max(abs(tg @ d) for d in D) <= 0.98: continue
        probe = pt + 0.05 * air
        # Sharp floor-to-wall corner cut cleanly by a flat end mill approaching along a setup d parallel to one face and perp to the other
        if any(((n1 @ d > 0.98 and abs(n2 @ d) < 0.05) or (n2 @ d > 0.98 and abs(n1 @ d) < 0.05)) and open_one(probe, d) for d in D): continue
        eh = eff_depth(probe, tg, ln)
        if eh is not None: out.append(V_("inside_corner_r", 0, lim(eh), pt))
    for c in cyl:
        if not (c["concave"] and not c["full"]) or set(c["faces"]).issubset(skip_set): continue
        if max(abs(c["d"] @ d) for d in D) <= 0.98: continue
        eh = eff_depth(c["surf_pt"], c["d"], c["len"])
        if eh is not None and c["r"] < lim(eh) - 1e-3:
            out.append(V_("inside_corner_r", c["r"], lim(eh), c["pt"]))
    out += curved_walls(G, D, lim, eff_depth, skip=skip_set)
    return out

def curved_walls(G, D, lim, eff_depth, skip=()):  # concave corners of extruded non-circular walls (periodic splines of profile_2d cutouts): worst profile curvature radius per face
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from OCP.BRepClass import BRepClass_FaceClassifier
    from OCP.BRepTools import BRepTools
    from OCP.GeomAbs import GeomAbs_SurfaceOfExtrusion
    from OCP.TopAbs import TopAbs_OUT, TopAbs_REVERSED
    from OCP.gp import gp_Pnt, gp_Pnt2d, gp_Vec
    out = []; flip = -1 if G.flipped else 1
    for i, f in enumerate(G.faces):
        if i in skip: continue
        sf = BRepAdaptor_Surface(f.wrapped)
        if sf.GetType() != GeomAbs_SurfaceOfExtrusion: continue
        e = unit(_vec(sf.Direction())); d = next((d for d in D if abs(e @ d) > 0.98), None); m = G.FI == i
        if d is None or not m.any(): continue
        pz = G.V[np.unique(G.T[m])] @ d; h = float(pz.max() - pz.min()); u0, u1, v0, v1 = BRepTools.UVBounds_s(f.wrapped)
        sg = (-1 if f.wrapped.Orientation() == TopAbs_REVERSED else 1) * flip
        fcls = BRepClass_FaceClassifier(); vm = float((v0 + v1) / 2); worst = None
        for uu in np.linspace(u0, u1, 800):
            fcls.Perform(f.wrapped, gp_Pnt2d(float(uu), vm), 1e-4)
            if fcls.State() == TopAbs_OUT: continue  # skip trimmed-away UV regions
            p, du, dv, duu = gp_Pnt(), gp_Vec(), gp_Vec(), gp_Vec(); sf.D2(float(uu), vm, p, du, dv, duu, gp_Vec(), gp_Vec())
            a, b, nn = _vec(du), _vec(duu), _vec(du.Crossed(dv))
            if np.linalg.norm(nn) < 1e-12 or np.linalg.norm(a) < 1e-12: continue
            kv = np.cross(np.cross(a, b), a) / np.linalg.norm(a) ** 4  # curvature vector of the profile curve: points at its centre
            n_out = sg * nn / np.linalg.norm(nn)
            if n_out @ kv > 1e-9 and (worst is None or 1 / np.linalg.norm(kv) < worst[0]): worst = (1 / np.linalg.norm(kv), _vec(p), n_out)
        if worst:
            eh = eff_depth(worst[1] + 0.05 * worst[2], d, h)
            if eh is not None and worst[0] < lim(eh) - 1e-3: out.append(V_("inside_corner_r", worst[0], lim(eh), worst[1]))
    return out

def revolved(G):  # (turning axis origin, dir, indices of faces that are surfaces of revolution about it, indices that are not), or None without any axis face
    from OCP.BRepAdaptor import BRepAdaptor_Surface
    from OCP.GeomAbs import GeomAbs_Plane, GeomAbs_Cylinder, GeomAbs_Cone, GeomAbs_Sphere, GeomAbs_Torus, GeomAbs_SurfaceOfRevolution
    from build123d import GeomType
    def axis(sf):
        t = sf.GetType(); g = {GeomAbs_Cylinder: sf.Cylinder, GeomAbs_Cone: sf.Cone, GeomAbs_Torus: sf.Torus}.get(t)
        a = g().Axis() if g else sf.AxeOfRevolution() if t == GeomAbs_SurfaceOfRevolution else None
        return (_vec(a.Location()), unit(_vec(a.Direction()))) if a else None
    S_ = [BRepAdaptor_Surface(f.wrapped) for f in G.faces]; ax = [axis(s) for s in S_]
    # Group coaxial axis faces and pick the axis with largest TOTAL area (handles stepped shafts)
    groups = []
    for i, a_i in enumerate(ax):
        if a_i is None or not (G.FI == i).any(): continue
        oi, di = a_i; ai = float(G.faces[i].area)
        placed = False
        for g in groups:
            if abs(di @ g[1]) > 0.9999 and np.linalg.norm(np.cross(oi - g[0], g[1])) < 1e-3:
                g[2] += ai; placed = True; break
        if not placed: groups.append([oi, di, ai])
    if not groups: return None
    o, d, _ = max(groups, key=lambda g: g[2]); good, bad = set(), set()
    online = lambda q: np.linalg.norm(np.cross(q - o, d)) < 1e-3
    def coaxial_outer_wire(face):  # turned end/groove face has a coaxial circular outer arc (rejects off-axis milled pocket/counterbore floors perp to d)
        ow = face.outer_wire()
        if ow is None: return False
        ed = ow.edges()
        return any(e.geom_type == GeomType.CIRCLE and online(np.array(tuple(e.arc_center), float)) for e in ed)
    for i, s in enumerate(S_):
        t = s.GetType()
        if t == GeomAbs_Plane: ok = abs(_vec(s.Plane().Axis().Direction()) @ d) > 0.9999 and coaxial_outer_wire(G.faces[i])
        elif t == GeomAbs_Sphere: ok = online(_vec(s.Sphere().Location()))
        elif ax[i] is not None: ok = abs(ax[i][1] @ d) > 0.9999 and online(ax[i][0])
        else: ok = False
        if (G.FI == i).any(): (good if ok else bad).add(i)
    return o, d, good, bad

def check_turning(G, L, S, cyl):
    out = wall_check(G, L, S) + hole_check(G, L, cyl); r = revolved(G)
    if r is None: return out + [V_("revolution", 1, 0, G.fcen(0))]
    o, d, _, bad = r
    out += [V_("revolution", 1, 0, G.fcen(i)) for i in sorted(bad)]
    L["turning_axis"] = {"origin": [round(float(x), 4) for x in o], "dir": [round(float(x), 6) for x in d]}
    return out

def check_mill_turn(G, L, S, cyl):  # revolved faces are turned (any undercut, no reach test); every other face must be milled from the turning axis, both ways
    r = revolved(G)
    if r is None:
        if "setup_dirs" not in L: L["setup_dirs"] = [list(d) for d in TABLE["cnc_3axis"]["setup_dirs"]]
        return check_cnc(G, L, S, cyl)
    o, d, good, _ = r
    L["turning_axis"] = {"origin": [round(float(x), 4) for x in o], "dir": [round(float(x), 6) for x in d]}
    if "setup_dirs" not in (L["_brief"].get("dfm") or {}): L["setup_dirs"] = [[round(float(x), 6) for x in d], [round(-float(x), 6) for x in d]]
    return check_cnc(G, L, S, cyl, skip=good)

def check_am(G, L, S, cyl):
    out = wall_check(G, L, S) + hole_check(G, L, cyl, depth=False)
    b = unit(L["build_dir"]); lim = L.get("max_overhang_deg")
    if lim is not None and not L.get("supports") and np.linalg.norm(b) > 0.5:
        z = G.V @ b; plate = np.all(abs(G.tri @ b - z.min()) < 1e-3, axis=1)
        ang = np.degrees(np.arcsin(np.clip(-(G.nrm @ b), 0, 1))); bad = (ang > lim + 0.5) & ~plate
        for i in np.unique(G.FI[bad]):
            m = bad & (G.FI == i); area = float(G.area[m].sum())
            if area < 0.05: continue  # ignore micro-sliver tessellation artifacts
            k = np.flatnonzero(m)[np.argmax(ang[m])]
            out.append(V_("overhang", ang[k], lim, G.cen[k], area_mm2=round(area, 2)))
    for cc, ang, pt, _, _, _, _, _, _, _ in G.edges():
        if not cc and 180 - ang < L["knife_edge_deg"]: out.append(V_("knife_edge", 180 - ang, L["knife_edge_deg"], pt, unit="deg"))
    return out

def check_sheet(G, L, S, cyl):
    p, n, fi, w = S
    if len(p) == 0: return [V_("uniform_thickness", 0, 0, G.fcen(0))]
    t, h = G.ray(p - 1e-5 * n, -n)
    ok = np.isfinite(t) & (h >= 0) & (np.einsum("ij,ij->i", n, G.nrm[np.maximum(h, 0)]) < -0.995)  # opposite, parallel face (tol > 0.05 rad mesh deflection)
    if not ok.any(): return [V_("uniform_thickness", 0, 0, G.fcen(0))]
    o = np.argsort(t[ok]); cw = np.cumsum(w[ok][o]); t0 = float(t[ok][o][np.searchsorted(cw, cw[-1] / 2)])  # area-weighted median
    L.update(limits(L["_brief"], L["_setup"], thickness_mm=round(t0, 4))); out = []
    big = G.area.sum() * 0.05
    for i in np.unique(fi):
        m = (fi == i) & ok
        if not m.any() or G.area[G.FI == i].sum() < big: continue
        # Exclude sheet cut-edge faces (planar strips or closed cylindrical rims whose minor extent equals sheet thickness t0)
        fm = G.FI == i; pts = G.V[np.unique(G.T[fm])]
        if len(pts) >= 3:
            nf = unit((G.nrm[fm] * G.area[fm, None]).sum(0))
            tol_t = t0 + max(0.05, 0.05 * t0)
            if np.linalg.norm(nf) > 0.5:
                e = np.eye(3)[np.argmin(abs(nf))]; u1 = unit(np.cross(nf, e)); u2 = np.cross(nf, u1)
                q2 = np.stack([(pts - pts.mean(0)) @ u1, (pts - pts.mean(0)) @ u2], 1)
                _, _, vt = np.linalg.svd(q2, full_matrices=False)
                if float(np.ptp(q2 @ vt.T, axis=0).min()) <= tol_t: continue
            else:
                q3 = pts - pts.mean(0)
                _, _, vt = np.linalg.svd(q3, full_matrices=False)
                mn = float(np.ptp(q3 @ vt.T, axis=0).min())
                if 0.2 * t0 <= mn <= tol_t: continue
        if abs(np.median(t[m]) - t0) > max(0.02, 0.02 * t0):
            out.append(V_("uniform_thickness", np.median(t[m]), t0, p[m][0]))
    out += hole_check(G, L, cyl, depth=False)
    for c in cyl:
        if c["concave"] and not c["full"] and c["len"] > 1.2 * t0 and c["r"] < L["bend_r_mm"] - 1e-3: out.append(V_("bend_r", c["r"], L["bend_r_mm"], c["pt"]))
    return out

def write_block(txt):
    splice_report(path("report.md"), "dfm", txt)

def _validate_limits(L):
    for k in ("min_wall_mm", "min_web_mm", "min_hole_d_mm", "min_slot_mm", "inside_corner_r_mm", "corner_r_depth_ratio",
              "max_pocket_depth_ratio", "max_hole_depth_ratio", "thickness_mm", "bend_r_mm", "max_overhang_deg", "knife_edge_deg"):
        v = L.get(k)
        if v is None: continue
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or v < 0:
            raise ValueError(f"brief.dfm.{k} must be a non-negative finite number, got {v!r}")
    if "setup_dirs" in L:
        sd = L["setup_dirs"]
        if not isinstance(sd, list) or not sd or any(not isinstance(d, (list, tuple)) or len(d) != 3 or any(isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x) for x in d) or sum(x * x for x in d) < 1e-12 for d in sd):
            raise ValueError("brief.dfm.setup_dirs must be a non-empty list of non-zero [x, y, z] vectors")
    if "build_dir" in L:
        bd = L["build_dir"]
        if not isinstance(bd, (list, tuple)) or len(bd) != 3 or any(isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x) for x in bd) or sum(x * x for x in bd) < 1e-12:
            raise ValueError("brief.dfm.build_dir must be a non-zero [x, y, z] vector")

MACHINABILITY = [  # (material pattern, the CNC machinability note for it): the note names the part's own material
    (r"stainless|\b30[34]l?\b|\b316l?\b|17-4", "Machinability: stainless steel cuts slowly and work-hardens; keep cuts continuous and expect a higher machining cost than carbon steel or aluminium."),
    (r"titan|ti[\s-]?6", "Machinability: titanium cuts slowly and needs rigid setups and sharp tools; expect several times the machining cost of aluminium."),
    (r"inconel|nickel", "Machinability: nickel alloys are among the slowest to machine; expect a high machining cost."),
    (r"alumin|\b[1-7]0[0-9]{2}-t\d|\b(?:2024|5052|5083|6061|6063|6082|7075)\b|\ba356\b|\balsi", "Machinability: aluminium machines fast and cheaply; 6061 and 7075 are the usual stock."),
    (r"brass|bronze|copper|\bc360\b", "Machinability: brass (C360) machines fastest of the common metals; copper is gummy and slower."),
    (r"magnesium", "Machinability: magnesium machines fast but its chips are a fire hazard; the shop needs to handle it."),
    (r"steel|\ba36\b|\b1[01]\d\d\b|\b4[13]\d\d\b", "Machinability: carbon and alloy steel machine at roughly a third of aluminium's speed; free-machining grades (12L14, 1215) cut faster and cost less."),
]
def machinability(mat, name=None):  # the machinability note for the part's material, named in it; the general note, labelled so, when the material is not known
    m = str(mat or "").lower(); lab = str(name or mat or "").strip()
    named = lambda note: note.replace("Machinability:", f"Machinability ({lab}):", 1) if lab else note
    if _plastic(m): return named("Machinability: plastics cut fast but move with heat and clamping; hold tolerances looser than on metal.")
    for pat, note in MACHINABILITY:
        if re.search(pat, m): return named(note)
    return "Machinability (general, material not known): 6061 and free-machining steels are cheap; stainless and titanium are slow."

def check_part(solid, L, brief, setup):  # the one measurement of a built Part: dfm.py's checker for the process (recon calls it on the Part it builds, so the two agree)
    if np is None: raise RuntimeError("numpy is required for the DFM check")
    G = Geo(solid); pk = L["process"]; adv = list(ADVISORIES["cnc" if pk in ("cnc_3axis", "turning", "mill_turn") else "am" if pk.startswith("am_") else pk])
    L["_brief"], L["_setup"] = brief, setup
    sm = (setup or {}).get("material") if isinstance(setup, dict) else None
    mat = f"{sm.get('name', '') if isinstance(sm, dict) else ''} {(brief or {}).get('material', '') if isinstance(brief, dict) else ''}"
    name = next((str(x).strip() for x in ((sm or {}).get("name") if isinstance(sm, dict) else None, (brief or {}).get("material") if isinstance(brief, dict) else None) if x and str(x).strip()), None)
    adv = [machinability(mat, name) if a.startswith("Machinability:") else a for a in adv]
    if pk == "profile_2d":
        V, nl = check_profile(G, L, adv)
        if nl is None: die(5, "profile_2d: no planar face to take the plate from")
    else:
        S, cyl = G.samples(), G.cylinders()
        V = {"cnc_3axis": check_cnc, "turning": check_turning, "mill_turn": check_mill_turn, "sheet_metal": check_sheet}.get(pk, check_am)(G, L, S, cyl)
        if pk in ("cnc_3axis", "turning", "mill_turn"): adv += chatter_note(G, L, S, V)
    adv.append(NOT_CHECKED["am" if pk.startswith("am_") else pk])
    L.pop("_brief", None); L.pop("_setup", None)
    V, cut, sym = sym_cut(setup or {}, V)
    if cut: adv.append(f"{len(cut)} violation(s) ({', '.join(sorted({v['rule'] for v in cut}))}) lie on a symmetry cut plane of this half model ({', '.join('xyz'[k_] + '=' + format(at_, 'g') for k_, at_ in sym)}); the mirrored half completes those features (a bore cut in half is a hole), so they are not counted: check them on the full part. First at {cut[0]['where']['point']}.")
    return V, adv

def main():
    global P, np
    for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8", errors="replace")  # UTF-8 stdout whatever the Windows code page
    if len(sys.argv) < 2 or not os.path.isdir(sys.argv[1]): print("usage: python dfm.py <part_dir>"); sys.exit(5)
    P = os.path.abspath(sys.argv[1])
    try:
        with open(path("brief.json"), encoding="utf-8") as f: brief = json.load(f)
    except (OSError, ValueError): die(5, "brief.json missing or not valid JSON")
    try:
        if os.path.exists(path("setup.json")):
            with open(path("setup.json"), encoding="utf-8") as f: setup = json.load(f)
        else: setup = None
    except (OSError, ValueError): die(5, "setup.json unreadable or not valid JSON")
    if not os.path.exists(path("cad", "part.step")): die(5, "cad/part.step missing: run the engine first (python engine.py <part_dir> faces)")
    try:
        L = limits(brief, setup)
        _validate_limits(L)
    except (ValueError, TypeError) as ex: die(5, str(ex))
    if np is None: import numpy as np
    from build123d import import_step
    try:
        sol = import_step(path("cad", "part.step")).solids()
        if len(sol) != 1: die(5, f"cad/part.step has {len(sol)} solids; DFM checks one Part")
        V, adv = check_part(sol[0], L, brief, setup)
    except SystemExit: raise
    except Exception: die(2, "dfm check failed: " + " | ".join(traceback.format_exc().strip().splitlines()[-4:]))
    ok = not V
    ov = brief.get("dfm") or {}  # what the report/UI should state: the brief overrides applied, and the defaults behind the keys that drive reach and corner limits
    settings = {"overrides": ov, "set_by_check_dfm": sorted(set(brief.get("dfm_by_check") or []) & set(ov)), "defaults_used": {k: L[k] for k in ("setup_dirs", "inside_corner_r_mm", "corner_r_depth_ratio") if k in L and k not in ov}}
    _atomic_write(path("dfm.json"), json.dumps({"process": L["process"], "limits": L, "settings": settings, "pass": ok, "violations": V, "advisories": adv}, indent=1, allow_nan=False))
    cnt = {}
    for v in V: cnt[v["rule"]] = cnt.get(v["rule"], 0) + 1
    summ = "clean" if ok else f"{len(V)} Hard Rule violation(s): " + ", ".join(f"{k} x{c}" for k, c in cnt.items())
    head = L["process"] + (f", {L['material']}" if L.get("material") else "") + (f", t {L['thickness_mm']:.4g} mm" if L.get("thickness_mm") else "")
    lines = [f"## DFM ({head}): {summ}"]
    by_chk = set(brief.get("dfm_by_check") or [])  # keys the agent set with check_dfm (build_dir, supports) are not brief overrides
    if ov_b := {k: v for k, v in ov.items() if k not in by_chk}: lines.append("Brief overrides applied: " + ", ".join(f"{k}={json.dumps(v)}" for k, v in ov_b.items()))
    if ov_c := {k: v for k, v in ov.items() if k in by_chk}: lines.append("Set by check_dfm: " + ", ".join(f"{k} {json.dumps(v)}" for k, v in ov_c.items()))
    if V:  # repeated features (a pattern of teeth or pockets) share one row; dfm.json keeps every point
        rows = {}
        for v in V: rows.setdefault((v["rule"], round(v["value"], 3), v["limit"]), []).append(v)  # 3 decimals, as dfm.json and check_dfm (0.098, not 0.1)
        lines += ["", "| Rule | Value | Limit | Count | Where (mm, first) | Fix |", "|---|---|---|---|---|---|"]
        lines += [f"| {r} | {val:g} | {lim:g} | {len(vs)} | {', '.join(f'{x:g}' for x in vs[0]['where']['point'])} | {vs[0]['fix']} |" for (r, val, lim), vs in list(rows.items())[:30]]
        if len(rows) > 30: lines.append(f"\n{len(rows) - 30} more rows in dfm.json.")
    lines += ["", "Advisory Notes (do not block):"] + [f"- {a}" for a in adv]
    write_block("\n".join(lines))
    log(f"{L['process']}: {summ} -> dfm.json")
    sys.exit(0 if ok else 1)

if __name__ == "__main__": main()
