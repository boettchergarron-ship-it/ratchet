"""Report pictures: viz/<tag>.json -> pics/<tag>-<field>.png, two isometric views per field (matplotlib, headless).
Usage: python pics.py <part_dir> [tag]   (the engine runs it after the fine level; a failure is logged, never fatal).
Every printed number comes from the viz JSON `extremes` block (viz.py is the single source). Prints the written file names, one per line. Vertices in `excluded` (criteria.exclude zones, Accepted Singularities, mating bodies) are grey and
left out of the stress and SF colour range; the deflection picture greys only `excluded_umag` (mating bodies), so its min sits at the support. When `mesh_vertices`/`mesh_edges` are present, draws the smooth CAD part with the FEA
mesh overlaid as an occluded wireframe."""
import glob, io, json, os, re, sys, time, traceback, textwrap
import oskit  # first: puts the environment's DLL folders on PATH, or numpy's BLAS/LAPACK dies (oskit.fix_dll_path)
import numpy as np
import matplotlib
import viz  # clusters: one rule for the local-mode spot (engine.mode_where, the zoom panel)
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.collections import LineCollection, PolyCollection
from matplotlib.colors import LinearSegmentedColormap, Normalize
from matplotlib.figure import Figure
from matplotlib import font_manager
from matplotlib.path import Path

# the picture's words in the report page's own font: Barlow, shipped as app/fonts/*.ttf (the page's woff2 files cannot be read by matplotlib);
# a machine where they are missing falls back to a system sans
for _f in ("barlow-400.ttf",):
    try: font_manager.fontManager.addfont(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts", _f))
    except (OSError, RuntimeError, ValueError): pass
_HAVE = {f.name for f in font_manager.fontManager.ttflist}
matplotlib.rcParams["font.family"] = [n for n in ("Barlow", "Segoe UI", "Helvetica Neue", "Arial", "Liberation Sans") if n in _HAVE] + ["DejaVu Sans"]

# Ratchet Inferno on paper = light-theme --stress-ramp: same direction as the dark theme (peak = hot gold), without the cream end that vanishes on white
RATCHET_INFERNO_PAPER = LinearSegmentedColormap.from_list("ratchet_inferno_paper", ["#3A0C45", "#6E1550", "#A8233F", "#DA3D1E", "#FF6B1A", "#FF9A2E", "#FFC95A"])
# field -> (title, colormap, low end is bad). sf and fatigue_n are capped at 10 in viz.py
# SF fields run the ramp reversed, as the console viewer does (part.js rampRev): the lowest, critical SF gets the hot end
SF_RAMP = json.loads(re.search(r"export const SF_RAMP = (\{.*?\});", open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "console", "static", "sf-ramp.js"), encoding="utf-8").read(), re.S).group(1))  # the one SF ramp, shared with the viewer
SF_CMAP = LinearSegmentedColormap.from_list("ratchet_sf", SF_RAMP["stops"])  # low SF = hot end; the cap and above = moss
# the one type scale of every picture the app draws for the report: the report shows a picture at 1/DENSITY of its pixels (md.js PIC_DENSITY,
# one CSS px = DPI/96 px), so a text of N pt lands at N * 96/72 CSS px there. The smallest body text that shows a picture is 13 px (the part page): no picture text is above FIG_PT (9.75 pt = 13 px)
DPI = 192
DENSITY = DPI // 96
FIG_PT = 9.75  # titles, view titles, colour bar, labels
CAP_PT = 9      # the caption under a picture
FIG_IN = (7.0, 3.4)  # a picture is about 670 CSS px wide at 1/DENSITY

FIELDS = {"sf": ("Static safety factor", SF_CMAP, True), "fatigue_n": ("Fatigue safety factor", SF_CMAP, True),
          "mises": ("von Mises stress (MPa)", RATCHET_INFERNO_PAPER, False), "umag": ("Deflection (mm)", "viridis", False),
          "fdm_n": ("FDM layer safety factor", SF_CMAP, True)}  # rendered when the run has an fdm block (viz.py fields, only then)
GREY = np.array([0.72, 0.72, 0.72, 1.0])
# the one-line title of each picture: the quantity in two or three words and its headline value ("Safety factor, min 3.3"); the colour bar
# carries the full name and unit. Everything else (the range, the grey zones, the circled spot) is the caption under the picture.
HEAD = {"sf": "Safety factor", "fatigue_n": "Fatigue safety factor", "fdm_n": "FDM layer safety factor", "mises": "von Mises stress", "umag": "Deflection"}
UNIT = {"mises": " MPa", "umag": " mm"}


def smooth_normals(V, T, fid, tb):
    """Per-triangle smooth shading normals: smoothed within each CAD face (or within 35 deg crease when fid < 0)."""
    P = V[T]
    fn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
    fn_len = np.linalg.norm(fn, axis=1, keepdims=True)
    un = fn / np.maximum(fn_len, 1e-30)
    out = un.copy()
    has_fid = fid >= 0
    if has_fid.any():
        ti = np.nonzero(has_fid)[0]
        ft = T[ti]
        # Group corner contributions by (body, face_id, vertex_id) so sharp CAD edges stay crisp
        keys = np.stack([
            np.repeat(tb[ti], 3),
            np.repeat(fid[ti], 3),
            ft.ravel(),
        ], axis=1)
        _, inv = np.unique(keys, axis=0, return_inverse=True)
        vn = np.zeros((int(inv.max()) + 1, 3), float)
        np.add.at(vn, inv, np.repeat(fn[ti], 3, axis=0))
        vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-30)
        tn = vn[inv].reshape(-1, 3, 3).mean(axis=1)
        out[ti] = tn / np.maximum(np.linalg.norm(tn, axis=1, keepdims=True), 1e-30)
    if (~has_fid).any():
        # Mating parts (fid == -1): crease-angle smoothing (35 deg) per body
        ti = np.nonzero(~has_fid)[0]
        cos_lim = np.cos(np.radians(35.0))
        for bi in np.unique(tb[ti]):
            bt = ti[tb[ti] == bi]
            ft = T[bt]
            v_flat = ft.ravel()
            t_flat = np.repeat(np.arange(len(bt)), 3)
            c_flat = np.tile(np.arange(3), len(bt))
            ord_ = np.argsort(v_flat)
            vs, ts, cs = v_flat[ord_], t_flat[ord_], c_flat[ord_]
            starts = np.r_[0, np.nonzero(np.diff(vs))[0] + 1, len(vs)]
            u_b = un[bt]; fn_b = fn[bt]
            acc = np.zeros((len(bt), 3, 3), float)
            for s0, s1 in zip(starts[:-1], starts[1:]):
                inc = ts[s0:s1]
                dots = u_b[inc] @ u_b[inc].T  # (k, k)
                sm = (dots >= cos_lim) @ fn_b[inc]  # (k, 3)
                sm /= np.maximum(np.linalg.norm(sm, axis=1, keepdims=True), 1e-30)
                acc[inc, cs[s0:s1]] = sm
            tn = acc.mean(axis=1)
            out[bt] = tn / np.maximum(np.linalg.norm(tn, axis=1, keepdims=True), 1e-30)
    return out


def view(V, T, az, normals=None, el=35.264):
    """Screen xy, depth order (far first), facing, and camera basis (r, u, d) for an isometric eye at azimuth az (el < 0: from below)."""
    a, e = np.radians(az), np.radians(el)
    d = np.array([np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)])  # towards the eye
    r = np.cross([0, 0, 1], d); r /= np.linalg.norm(r); u = np.cross(d, r)
    P = V[T]  # (tris, 3, 3)
    if normals is None:
        n = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0])
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-30
    else:
        n = normals
    z_tri = P.mean(1) @ d
    return np.stack([P @ r, P @ u], -1), np.argsort(z_tri), np.abs(n @ d), z_tri, (r, u, d)


def _depth_map(V, xy, order, z_tri, d):
    """Rasterize a 24-bit depth map of the smooth CAD triangles via Agg: (z_near, pix, z_min, z_span, z_buf). z_near[py, px] is the
    nearest normalised depth ((z - z_min) / z_span, -1 = empty) after a 3x3 min filter (wireframe); z_buf is the same map unfiltered
    (exact, for face visibility); pix(points (..., 2)) -> (px, py) pixel indices."""
    z_all = V @ d
    z_min, z_max = float(z_all.min()), float(z_all.max())
    z_span = max(z_max - z_min, 1e-12)
    x0, x1 = float(xy[..., 0].min()), float(xy[..., 0].max())
    y0, y1 = float(xy[..., 1].min()), float(xy[..., 1].max())
    dx, dy = max(x1 - x0, 1e-9), max(y1 - y0, 1e-9)
    pad = 0.02 * max(dx, dy)
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad
    dx, dy = x1 - x0, y1 - y0
    if dx >= dy:
        W, H = 720, max(64, int(round(720 * dy / dx)))
    else:
        H, W = 720, max(64, int(round(720 * dx / dy)))
    d24 = np.clip(np.round(((z_tri - z_min) / z_span) * 16777214.0) + 1.0, 1, 16777215).astype(np.int32)
    rgb = np.stack([(d24 >> 16) & 255, (d24 >> 8) & 255, d24 & 255], axis=1) / 255.0
    fig_z = Figure(figsize=(W / 100.0, H / 100.0), dpi=100)
    canvas = FigureCanvasAgg(fig_z)
    ax_z = fig_z.add_axes([0.0, 0.0, 1.0, 1.0])
    ax_z.set_xlim(x0, x1); ax_z.set_ylim(y0, y1); ax_z.axis("off")
    fig_z.patch.set_alpha(0.0); ax_z.patch.set_alpha(0.0)
    ax_z.add_collection(PolyCollection(xy[order], facecolors=rgb[order], edgecolors="none", antialiaseds=False))
    canvas.draw()
    buf = np.asarray(canvas.buffer_rgba())
    bh, bw = buf.shape[:2]
    enc = (buf[..., 0].astype(np.int32) << 16) | (buf[..., 1].astype(np.int32) << 8) | buf[..., 2].astype(np.int32)
    z_buf = np.where((buf[..., 3] > 0) & (enc > 0), (enc - 1) / 16777214.0, -1.0)
    # 3x3 minimum filter so wireframe segments sitting right on silhouette edges stay visible
    zp = np.pad(z_buf, 1, mode="constant", constant_values=-1.0)
    z_near = np.minimum.reduce([
        zp[0:bh, 0:bw], zp[0:bh, 1:bw + 1], zp[0:bh, 2:bw + 2],
        zp[1:bh + 1, 0:bw], zp[1:bh + 1, 1:bw + 1], zp[1:bh + 1, 2:bw + 2],
        zp[2:bh + 2, 0:bw], zp[2:bh + 2, 1:bw + 1], zp[2:bh + 2, 2:bw + 2],
    ])
    def pix(p):
        px = np.clip(np.round((p[..., 0] - x0) / dx * (bw - 1)).astype(np.int32), 0, bw - 1)
        py = np.clip(np.round((y1 - p[..., 1]) / dy * (bh - 1)).astype(np.int32), 0, bh - 1)
        return px, py
    return z_near, pix, z_min, z_span, z_buf


def visible_wire_segments(V, xy, order, z_tri, basis, MV, ME):
    """Return the FEA wireframe 2D segments visible against the CAD surface depth buffer (_depth_map)."""
    r, u, d = basis
    z_near, pix, z_min, z_span, _ = _depth_map(V, xy, order, z_tri, d)
    S_pos = MV[ME]  # (E, 2, 3)
    s_xy = np.stack([S_pos @ r, S_pos @ u], -1)  # (E, 2, 2)
    s_z = (S_pos @ d - z_min) / z_span  # (E, 2)
    # Test midpoint visibility against the CAD surface depth buffer
    m_xy = 0.5 * (s_xy[:, 0] + s_xy[:, 1])
    m_z = 0.5 * (s_z[:, 0] + s_z[:, 1])
    px, py = pix(m_xy)
    vis = m_z >= (z_near[py, px] - 0.014)
    return s_xy[vis]


def visible_face_anchors(V, xy, order, z_tri, basis, T, fid):
    """{face id: (x, y) screen anchor} for each face with a visible triangle. A triangle is visible when its centroid is nearest
    the eye in the unfiltered depth buffer (_depth_map), so a face hidden behind another one gets no entry. The anchor is the
    visible centroid nearest the mean of the face's visible centroids (a point on the visible part of the face)."""
    z_near, pix, z_min, z_span, z_buf = _depth_map(V, xy, order, z_tri, basis[2])
    cxy = xy.mean(1)
    px, py = pix(cxy)
    ok = (z_tri - z_min) / z_span >= (z_buf[py, px] - 0.014)
    anchors = {}
    for f in np.unique(fid[ok]):
        c = cxy[ok & (fid == f)]
        anchors[int(f)] = tuple(c[np.argmin(((c - c.mean(0)) ** 2).sum(1))])
    return anchors


def visible_face_ids(V, xy, order, z_tri, basis, T, fid):
    """Face ids with at least one visible triangle (see visible_face_anchors)."""
    return set(visible_face_anchors(V, xy, order, z_tri, basis, T, fid))


def face_label_picture(vz, labelled):
    """Inspect picture (PNG bytes): CAD faces by face id, each id drawn only in the views where that face is visible, at a point
    on its visible part. vz: the cad.json dict (vertices, triangles, face_ids); labelled: rows with "id" (and "centroid", mm)."""
    V = np.asarray(vz["vertices"], float).reshape(-1, 3); T = np.asarray(vz["triangles"], int).reshape(-1, 3)
    fid = np.asarray(vz["face_ids"], np.int64)
    col = plt.get_cmap("tab20")(fid % 20)
    fig, axes = plt.subplots(1, 2, figsize=(13, 6), dpi=80)
    for ax, az in zip(axes, (-50, 130)):
        xy, order, facing, z_tri, basis = view(V, T, az)
        c = col.copy(); c[:, :3] *= (0.55 + 0.45 * facing)[:, None]
        ax.add_collection(PolyCollection(xy[order], facecolors=c[order], edgecolors="none", antialiaseds=False))
        anchors = visible_face_anchors(V, xy, order, z_tri, basis, T, fid)
        for f in labelled:
            if f["id"] in anchors:
                x, y = anchors[f["id"]]
                ax.text(x, y, str(f["id"]), fontsize=8, ha="center", va="center", bbox=dict(boxstyle="round,pad=0.15", fc="white", ec="none", alpha=0.85))
        ax.autoscale_view(); ax.set_aspect("equal"); ax.axis("off")
    fig.suptitle("Face ids (two isometric views, mm)", fontsize=FIG_PT); buf = io.BytesIO(); fig.savefig(buf, format="png"); plt.close(fig)
    return buf.getvalue()


def _grey_ids(vz, field):
    """The vertices a field's picture greys: deflection only the mating bodies (viz.py excluded_umag); stress and SF the full excluded list."""
    return vz.get("excluded_umag", vz.get("excluded")) if field == "umag" else vz.get("excluded")


def labels(vz, field):
    """Every number the picture prints, all from viz.py's `extremes` block (never recomputed here):
    {"title" (the colour bar's name), "lo", "hi" (colour bar limits), "min", "max" (the extremes), "suptitle" (the whole text: the title line, then the caption),
    "head" (the one short title line), "caption" (what goes under the picture: range, step, grey zones)}."""
    title, cmap, low_bad = FIELDS[field]
    if vz.get("mode"): title = f"Mode {vz['mode']} shape (normalised)"
    info = field == "sf" and vz.get("sf_info_only")  # no criteria = no judged SF; the field is yield / von Mises, for information only
    if info: title = "Yield / von Mises ratio"
    e = vz["extremes"][field]
    lo, mx = e["min"]["value"], e["max"]["value"]
    cap = float(SF_RAMP["cap"])
    cap_s = f"{cap:g}"
    hi = mx if mx > lo else lo + 1e-9  # the full range (SF fields capped at SF_RAMP["cap"] by viz.py): the same colour range as the console legend (was clipped at 3 x min)
    if low_bad and mx >= cap: hi = max(hi, cap)  # the bar runs to the cap: moss at the top, and the top tick says "{cap}+"
    st = e["max"].get("step")
    # short caption, no node numbers (a node is a mesh detail a reader cannot use; the circled spot says where): "min 1.84, shown up to 10"
    maxtxt = f"shown up to {cap_s}" if low_bad and mx >= cap else f"max {mx:.4g}"
    # every node capped (the real minimum is cap or more): no "min 10", which reads as the SF
    tm = e.get("min_uncapped") if low_bad and lo >= cap else None  # viz.py keeps the real minimum when every node is capped
    mintxt = (f"min {tm['value']:.4g} (capped at {cap_s} on the plot)" if tm else f"{cap_s} or more everywhere (capped at {cap_s})") if low_bad and lo >= cap else f"min {lo:.4g}"
    if low_bad and lo >= cap: maxtxt = ""
    # one value (min == max, or every SF node capped at cap): the colour bar is labelled with that value alone, never a 0..1 scale with an offset
    single = None if mx > lo else (f"{cap_s} or more" if low_bad and lo >= cap else f"{lo:.4g}")
    extra = "; ".join(x for x in ((f"step {st}" if st else ""), ("grey = excluded" if _grey_ids(vz, field) else "")) if x)  # a step file's picture says which step; grey zones are explained once
    sup = (f"{title} (information only: no criteria set): {mintxt}" if info else f"{title}: {mintxt}") + (f", {maxtxt}" if maxtxt else "") + (f" ({extra})" if extra else "")
    # the one-line title: a short name and the headline value only; the range note ("shown up to 10"), the step and the grey-zone note are the caption
    headval = f"{cap_s} or more" if low_bad and lo >= cap else f"min {(tm['value'] if tm else lo):.4g}" if low_bad else f"max {mx:.4g}{UNIT.get(field, '')}"
    name = f"Mode {vz['mode']} shape (normalised)" if vz.get("mode") else "Yield / von Mises ratio" if info else HEAD.get(field, title)
    caption = ("information only: no criteria set; " if info else "") + mintxt + (f", {maxtxt}" if maxtxt else "") + (f" ({extra})" if extra else "")
    return {"title": title, "lo": lo, "hi": hi, "min": e["min"], "max": e["max"], "suptitle": sup, "single": single, "head": f"{name}, {headval}", "caption": caption[0].upper() + caption[1:]}


def face_outlines(V, T, fid):
    """Edges (vertex index pairs) where one CAD face meets another, or the surface ends: the part's shape, apart from the mesh."""
    _, first, weld = np.unique(np.round(V, 6), axis=0, return_index=True, return_inverse=True)  # faces may carry their own copy of a shared vertex
    E = np.sort(weld.reshape(-1)[T][:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2), axis=1); f = np.repeat(fid, 3)
    u, inv, n = np.unique(E, axis=0, return_inverse=True, return_counts=True); inv = inv.reshape(-1)
    lo = np.full(len(u), np.iinfo(np.int64).max); hi = np.full(len(u), np.iinfo(np.int64).min)
    np.minimum.at(lo, inv, f); np.maximum.at(hi, inv, f)
    return first[u[(lo != hi) | (n == 1)]]


def _view_cache_entry(xy, po, segs, edge=0.0, out_=None):
    """Build reusable PolyCollection paths, padded view bounds, and pre-rasterized wireframe/outline RGBA layer once per view."""
    pts = xy[po]
    ppaths = [Path._create_closed(p) for p in pts]
    q = pts.reshape(-1, 2)
    if len(q):
        x0, y0 = float(q[:, 0].min()), float(q[:, 1].min())
        x1, y1 = float(q[:, 0].max()), float(q[:, 1].max())
        mx, my = float(q[:, 0].mean()), float(q[:, 1].mean())
    else:
        x0, x1, y0, y1, mx, my = 0.0, 1.0, 0.0, 1.0, 0.5, 0.5
    dx, dy = max(x1 - x0, 1e-9), max(y1 - y0, 1e-9)
    pad_x, pad_y = 0.05 * dx, 0.05 * dy
    ext_ = (x0 - pad_x, x1 + pad_x, y0 - pad_y, y1 + pad_y)
    wire_img = None
    has_s = segs is not None and len(segs)
    has_o = out_ is not None and len(out_)
    if has_s or has_o:
        ex0, ex1, ey0, ey1 = ext_
        edx, edy = max(ex1 - ex0, 1e-9), max(ey1 - ey0, 1e-9)
        W, H = (600, max(64, int(round(600 * edy / edx)))) if edx >= edy else (max(64, int(round(600 * edx / edy))), 600)
        fw = Figure(figsize=(W / float(DPI), H / float(DPI)), dpi=DPI)
        cw = FigureCanvasAgg(fw)
        aw = fw.add_axes([0.0, 0.0, 1.0, 1.0])
        aw.set_xlim(ex0, ex1); aw.set_ylim(ey0, ey1); aw.axis("off")
        fw.patch.set_alpha(0.0); aw.patch.set_alpha(0.0)
        if has_s:
            px_edge = edge * 550 / max(dx, dy, 1e-9)
            aw.add_collection(LineCollection(segs, colors=[(0.02, 0.03, 0.05, float(np.clip(px_edge / 50, 0.1, 0.7)))],
                                             linewidths=float(np.clip(px_edge / 40, 0.2, 0.6)), antialiaseds=True))
        if has_o:
            aw.add_collection(LineCollection(out_, colors=[(1.0, 1.0, 1.0, 0.55)], linewidths=0.7, antialiaseds=True))
        cw.draw()
        wire_img = np.asarray(cw.buffer_rgba()).copy()
    return {"ppaths": ppaths, "lims": (x0, x1, y0, y1), "mean": (mx, my), "ext": ext_, "wire_img": wire_img}


def shared(vz):
    """Everything the pictures of every field have in common (geometry, normals, both views, the visible wireframe): worked out once, not per field."""
    V = np.asarray(vz["vertices"], float).reshape(-1, 3); T = np.asarray(vz["triangles"], int).reshape(-1, 3)
    ex = np.zeros(len(V), bool); ex[vz.get("excluded") or []] = True
    ex_u = np.zeros(len(V), bool); ex_u[_grey_ids(vz, "umag") or []] = True
    fid = np.asarray(vz.get("face_ids", np.full(len(T), -1)), np.int64)
    tb = np.asarray(vz.get("tri_body", np.zeros(len(T), np.int64)), np.int64)
    has_wire = bool(vz.get("mesh_vertices") and vz.get("mesh_edges"))
    MV = np.asarray(vz["mesh_vertices"], float).reshape(-1, 3) if has_wire else None
    ME = np.asarray(vz["mesh_edges"], np.int64).reshape(-1, 2) if has_wire else None
    normals = smooth_normals(V, T, fid, tb) if has_wire else None
    # Multi-body: the analysed PART is opaque, mating bodies are faint context so they cannot hide it or its peak
    pb = vz["bodies"].index("PART") if "PART" in (vz.get("bodies") or []) else 0
    mate = (tb != pb) & (not vz.get("mode"))  # modal: a mode can live in the mating bodies, so colour them all by it
    if vz.get("mode"): ex[np.unique(T[tb != pb])] = False; ex_u[np.unique(T[tb != pb])] = False  # mating bodies are excluded from stress/SF, never from a mode shape
    if has_wire and "mesh_edge_body" in vz:  # wireframe on PART only: the mates' mesh would bury them in black
        ME = ME[np.asarray(vz["mesh_edge_body"], np.int64) == pb]
    outline = face_outlines(V, T, fid) if vz.get("face_ids") is not None else None
    lines = {}  # per view direction: the visible face outlines
    vcache = {}
    def mk(az, el=35.264):
        xy, order, facing, z_tri, basis = view(V, T, az, normals, el)
        po = order[~mate[order]]
        if outline is not None and len(outline): lines[(basis[0].tobytes(), basis[1].tobytes())] = visible_wire_segments(V, xy, po, z_tri, basis, V, outline)
        return (xy, order, facing, po, visible_wire_segments(V, xy, po, z_tri, basis, MV, ME) if has_wire else None, basis)
    views = [mk(-50), mk(130)]
    # a view from below, used in place of the second view when the governing point is hidden from both top views
    below = {}
    def alt(az, el):  # any other eye direction, built once
        if (az, el) not in below: below[(az, el)] = mk(az, el)
        return below[(az, el)]
    def under(): return alt(130, -35.264)
    edge = float(np.median(np.linalg.norm(MV[ME[:, 0]] - MV[ME[:, 1]], axis=1))) if has_wire and len(ME) else 0.0
    def vdata(v):
        k_ = id(v)
        if k_ not in vcache:
            out_ = lines.get((v[5][0].tobytes(), v[5][1].tobytes()))
            vcache[k_] = _view_cache_entry(v[0], v[3], v[4], edge, out_)
        return vcache[k_]
    return dict(edge=edge, lines=lines, V=V, T=T, ex=ex, ex_u=ex_u, mate=mate, views=views, under=under, alt=alt, vdata=vdata, fid=fid if vz.get("face_ids") is not None else None)


# eye directions tried in turn when the governing point is hidden from both top views: from below first, then
# around the part at several heights, so a point inside a bore or a pocket is shown from a direction that looks into it
ALT_VIEWS = [(130, -35.264), (-50, -35.264)] + [(az, el) for el in (10, -10, 60, -60, 80, -80) for az in range(-50, 310, 45)]


def mode_peak(vz, field, f):
    """A mode shape picture's peak: {xyz, n, of, local}. n = surface points moving over 10% of the peak; few of them = a local mode. None for other pictures."""
    if not vz.get("mode") or field != "umag": return None
    xyz = ((vz.get("extremes") or {}).get("umag") or {}).get("max", {}).get("xyz")
    if not xyz or not len(f): return None
    sp = vz.get("spread") or {}
    if sp.get("of"):  # the node count viz.py stores by the engine's mode_local rule, so the title and the engine log agree
        n, of = int(sp["n"]), int(sp["of"])
        return {"xyz": np.asarray(xyz, float), "n": n, "of": of, "unit": "nodes", "local": 0 < n <= max(50, 0.001 * of)}
    a = np.abs(np.asarray(f, float)); n = int((a > 0.1 * a.max()).sum()) if a.max() > 0 else 0
    return {"xyz": np.asarray(xyz, float), "n": n, "of": int(a.size), "unit": "surface points", "local": 0 < n <= max(20, 0.002 * a.size)}


def governing_mark(vz, field, f, V=None, T=None):
    """The picture's governing point: a mode shape's peak (mode_peak), else the min of an SF / fatigue field (also when the display
    is capped at 10: the label names the real minimum), else the max of a stress or deflection field. {xyz, word, n, of, local} or None."""
    pk = mode_peak(vz, field, f)
    if pk or vz.get("mode"): return pk and {**pk, "word": "peak"}
    e = (vz.get("extremes") or {}).get(field) or {}; low_bad = FIELDS[field][2]
    m = ((e.get("min_uncapped") or e.get("min")) if low_bad else e.get("max")) or {}  # the real SF minimum when the display is capped
    if not m.get("xyz"): return None
    v = m.get("value"); vs = f" {float(v):.4g}" if isinstance(v, (int, float)) else ""
    if not low_bad and isinstance(v, (int, float)) and v == 0 and (e.get("min") or {}).get("value") == 0: return None  # a field that is 0 everywhere (an unloaded step) has no peak to circle
    p = np.asarray(m["xyz"], float); word = f"{'min' if low_bad else 'max'}{vs} (node {m.get('node')})"
    sub = surface_point(vz, p, V, T)  # an interior node is circled where it lies under the surface, and said to be below it, not "far side"
    where = f"{sub[1]:.2g} mm below {f'Face {sub[2]}' if sub[2] >= 0 else 'the surface'}" if sub else ""
    if sub: p = sub[0]; word += f" ({where})"
    return {"xyz": p, "word": word, "where": where, "local": False}


def surface_point(vz, p, V=None, T=None):
    """(point on the surface right above p, depth mm, CAD face id or -1) when p is an interior node, else None.
    The pictures draw only the surface: an interior peak is marked at the closest surface point, so the view that shows that face shows it."""
    if V is None: V = np.asarray(vz.get("vertices") or [], float).reshape(-1, 3)
    if T is None: T = np.asarray(vz.get("triangles") or [], int).reshape(-1, 3)
    if not len(T): return None
    tol = 1e-4 * max(float(np.ptp(V, axis=0).max()), 1e-9)
    if float(np.linalg.norm(V - p, axis=1).min()) <= tol: return None  # a surface node
    P = V[T]; c = P.mean(1); dc = np.linalg.norm(c - p, axis=1); rad = np.linalg.norm(P - c[:, None, :], axis=2).max(1)
    # every triangle that can hold the closest point: the nearest centroid's own closest distance bounds the search, so a fine or a coarse mesh needs no fixed count
    bound = float(np.linalg.norm(_closest_on_tri(p, *P[int(np.argmin(dc))]) - p))
    near = np.flatnonzero(dc - rad <= bound)
    best = None
    for i in near:
        q = _closest_on_tri(p, *P[i]); dd = float(np.linalg.norm(q - p))
        if best is None or dd < best[1]: best = (q, dd, int(i))
    q, dd, i = best
    if dd <= tol: return None
    fid = vz.get("face_ids"); f_ = int(fid[i]) if fid is not None and i < len(fid) else -1
    return q, dd, f_


def _closest_on_tri(p, a, b, c):
    """Closest point to p on triangle abc (Ericson, Real-Time Collision Detection 5.1.5)."""
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = ab @ ap, ac @ ap
    if d1 <= 0 and d2 <= 0: return a
    bp = p - b; d3, d4 = ab @ bp, ac @ bp
    if d3 >= 0 and d4 <= d3: return b
    vc = d1 * d4 - d3 * d2
    if vc <= 0 and d1 >= 0 and d3 <= 0: return a + d1 / (d1 - d3) * ab
    cp = p - c; d5, d6 = ab @ cp, ac @ cp
    if d6 >= 0 and d5 <= d6: return c
    vb = d5 * d2 - d1 * d6
    if vb <= 0 and d2 >= 0 and d6 <= 0: return a + d2 / (d2 - d6) * ac
    va = d3 * d6 - d5 * d4
    if va <= 0 and (d4 - d3) >= 0 and (d5 - d6) >= 0: return b + (d4 - d3) / ((d4 - d3) + (d5 - d6)) * (c - b)
    den = 1.0 / (va + vb + vc); v_, w_ = vb * den, vc * den
    return a + ab * v_ + ac * w_


def _hidden(V, T, tris, basis, p, fid=None):
    """True when a triangle of `tris` covers screen point p nearer the eye: the point sits on the far side in this view.
    fid (face id per triangle): a triangle of p's own CAD face within its own longest edge of p does not hide it: a node on a curved
    face sits off the flat facets by the chord error, so on a concave fillet a neighbouring facet of the same face passes in front.
    Only a facet nearer by under half its own height counts as chord error: the far side of a closed face (a pin, a sphere) stays hidden."""
    r, u, d = basis; P = V[T[tris]]; xy = np.stack([P @ r, P @ u], -1); z = P @ d
    q = np.array([p @ r, p @ u]); a, b, c = xy[:, 0], xy[:, 1], xy[:, 2]
    v0, v1, v2 = b - a, c - a, q - a
    den = v0[:, 0] * v1[:, 1] - v1[:, 0] * v0[:, 1]; ok = np.abs(den) > 1e-12
    den = np.where(ok, den, 1.0)
    s = (v2[:, 0] * v1[:, 1] - v1[:, 0] * v2[:, 1]) / den; t = (v0[:, 0] * v2[:, 1] - v2[:, 0] * v0[:, 1]) / den
    inside = ok & (s >= -1e-9) & (t >= -1e-9) & (s + t <= 1 + 1e-9)
    zq = z[:, 0] + s * (z[:, 1] - z[:, 0]) + t * (z[:, 2] - z[:, 0])
    tol = 1e-3 * max(float(np.ptp(V @ d)), 1e-9)
    cover = inside & (zq > float(p @ d) + tol)
    if fid is not None and cover.any():
        fid = np.asarray(fid); own = fid[int(np.argmin(np.linalg.norm(V[T].mean(1) - p, axis=1)))]  # p's face: the face of the facet nearest it
        if own >= 0:
            Pt = V[T[tris]]; L = np.linalg.norm(Pt - np.roll(Pt, 1, axis=1), axis=2).max(1)
            h = np.linalg.norm(np.cross(Pt[:, 1] - Pt[:, 0], Pt[:, 2] - Pt[:, 0]), axis=1) / np.maximum(L, 1e-12)  # facet height: a chord sits off its arc by well under half of it
            cover &= ~((fid[tris] == own) & (np.linalg.norm(Pt.mean(1) - p, axis=1) <= L) & (zq - float(p @ d) <= 0.5 * h))
    return bool(cover.any())


def render(vz, field, out, sh):
    T, mate, views = sh["T"], sh["mate"], sh["views"]
    ex = sh["ex_u"] if field == "umag" else sh["ex"]
    f = np.asarray(vz["fields"][field], float)
    lab = labels(vz, field); title, cmap = lab["title"], FIELDS[field][1]
    if lab["single"] == "10 or more": norm = Normalize(lab["lo"] - 1.0, lab["lo"], clip=True)  # every node at the cap: the cap colour is the top of the bar, where the '10 or more' tick sits
    elif lab["single"] is not None: norm = Normalize(lab["lo"] - 0.5, lab["lo"] + 0.5, clip=True)  # one value sits mid-bar; the bar carries only its label
    else: norm = Normalize(lab["lo"], lab["hi"] if lab["hi"] > lab["lo"] else lab["lo"] + 1, clip=True)
    tri_f = f[T].mean(1)
    tri_ex = ex[T].any(1) | ~np.isfinite(tri_f)  # any triangle touching an excluded node is grey: no coloured sliver inside an excluded zone
    fig, axes = plt.subplots(1, 2, figsize=FIG_IN, dpi=DPI)  # shown at 1/DENSITY in the report: FIG_PT text reads at the page's 14 px there, never above it
    V = sh["V"] if "V" in sh else np.asarray(vz["vertices"], float).reshape(-1, 3)
    pk = governing_mark(vz, field, f, V, T)  # / the governing point (mode peak, SF minimum, stress maximum) is circled in both views
    hid = [_hidden(V, T, v[3], v[5], pk["xyz"], sh.get("fid")) for v in views] if pk else []
    swap = None
    # a local mode's right view is the zoom on its peak: when the peak is on the far side there, that view turns too (the zoom would show only the 0 colour)
    zoom = bool(pk and vz.get("mode") and pk.get("local"))
    if hid and (all(hid) or (zoom and hid[-1])) and "under" in sh:  # / hidden from both top views: the second view turns to the first direction that shows it
        for az_, el_ in (ALT_VIEWS if "alt" in sh else [(130, -35.264)]):
            v_ = sh["alt"](az_, el_) if "alt" in sh else sh["under"]()
            if not _hidden(V, T, v_[3], v_[5], pk["xyz"], sh.get("fid")): swap = (v_, el_); break
        if swap: views = [views[0], swap[0]]; hid = [hid[0], False]
    side = "" if not swap else "seen from below" if swap[1] < 0 else "seen from another side"
    said = False
    vdata = sh.get("vdata")
    cmap_obj = plt.get_cmap(cmap)
    c_base = cmap_obj(norm(np.where(tri_ex, lab["lo"], tri_f))); c_base[tri_ex] = GREY
    for vi, (ax, v_) in enumerate(zip(axes, views)):
        xy, order, facing, po, segs, basis = v_
        if swap and vi == 1: ax.set_title(side, fontsize=FIG_PT)
        c = c_base.copy()
        c[:, :3] *= (0.65 + 0.35 * facing)[:, None]  # Lambert shading, two-sided
        c[:, :3] += (1.0 - c[:, :3]) * (0.16 * facing ** 4)[:, None]  # a soft highlight: a dark, one-colour face still shows which way it turns
        vd = vdata(v_) if vdata else None
        if vd is not None:
            pc = PolyCollection([], facecolors=c[po], edgecolors="none", antialiaseds=False)
            pc._paths = vd["ppaths"]
            ax.add_collection(pc, autolim=False)
            qx0, qx1, qy0, qy1 = vd["lims"]
            ax.update_datalim([(qx0, qy0), (qx1, qy1)])
        else:
            ax.add_collection(PolyCollection(xy[po], facecolors=c[po], edgecolors="none", antialiaseds=False))
        if mate.any():
            mo = order[mate[order]]
            cm = np.tile(np.array([0.72, 0.72, 0.72, 0.15]), (len(mo), 1))
            ax.add_collection(PolyCollection(xy[mo], facecolors=cm, edgecolors="none", antialiaseds=False))
        out_ = sh.get("lines", {}).get((basis[0].tobytes(), basis[1].tobytes()))
        if vd is not None and vd["wire_img"] is not None and not (zoom and vi == 1):
            ax.imshow(vd["wire_img"], extent=vd["ext"], interpolation="bilinear", zorder=3)
        else:
            if segs is not None and len(segs):
                # a fine mesh at picture size would be solid black: the lines thin and fade as the edges get short (~550 px across a view)
                px_edge = sh.get("edge", 0.0) * 550 / max(float(np.ptp(xy[po].reshape(-1, 2), axis=0).max()), 1e-9)
                ax.add_collection(LineCollection(segs, colors=[(0.02, 0.03, 0.05, float(np.clip(px_edge / 50, 0.1, 0.7)))],
                                                 linewidths=float(np.clip(px_edge / 40, 0.2, 0.6)), antialiaseds=True))
            if out_ is not None and len(out_):
                ax.add_collection(LineCollection(out_, colors=[(1.0, 1.0, 1.0, 0.55)], linewidths=0.7, antialiaseds=True))
        if pk:
            px, py = float(np.dot(pk["xyz"], basis[0])), float(np.dot(pk["xyz"], basis[1]))
            h = hid[vi]  # behind the part in this view: dashed circle, and the label says so
            ax.plot([px], [py], marker="o", ms=16, mfc="none", mec="#e8175d", mew=2.5, ls="none", zorder=5, alpha=0.6 if h else 1.0)
            ax.plot([px], [py], marker="+", ms=12, color="#e8175d", mew=2, zorder=5, alpha=0.6 if h else 1.0)
            # the value label sits OUTSIDE the part (above or below it, on the side nearer the marker) on a leader line, so it never covers the model.
            # A marker behind the part in this view gets no label (it is dashed); the value is written once, beside the first view that shows the spot
            if vd is not None:
                qx0, qx1, qy0, qy1 = vd["lims"]
            else:
                q = xy[po].reshape(-1, 2); (qx0, qy0), (qx1, qy1) = q.min(0), q.max(0)
            span = max(qx1 - qx0, qy1 - qy0, 1e-9)
            if not h and not said:
                said = True  # the value is written once per picture, beside the first view that shows the spot (two labels would run into each other)
                up = py > (qy0 + qy1) / 2; ly = qy1 + 0.22 * span if up else qy0 - 0.22 * span
                ax.annotate(pk["word"].split(" (")[0], (px, py), xytext=(min(max(px, qx0), qx1), ly), textcoords="data", ha="center", va="bottom" if up else "top",
                            color="#e8175d", fontsize=FIG_PT, zorder=6, arrowprops=dict(arrowstyle="-", color="#e8175d", lw=1.0, shrinkA=2, shrinkB=9),
                            bbox=dict(boxstyle="round,pad=0.25", fc="white", ec="#e8175d", lw=0.8))
                ax.update_datalim([(qx0, min(qy0, ly - 0.15 * span)), (qx1, max(qy1, ly + 0.15 * span))])
        if mate.any():  # frame on PART: long mating parts would shrink it to a blob; the faint mates are clipped to the frame
            x0, x1, y0, y1 = vd["lims"] if vd is not None else (lambda q: (float(q[:, 0].min()), float(q[:, 0].max()), float(q[:, 1].min()), float(q[:, 1].max())))(xy[po].reshape(-1, 2))
            g = 0.08 * max(x1 - x0, y1 - y0)
            ax.set_xlim(x0 - g, x1 + g); ax.set_ylim(y0 - g, y1 + g)
        else:
            ax.autoscale_view()
        ax.set_aspect("equal"); ax.axis("off")
    if pk and vz.get("mode") and pk.get("local"):  # a local mode moves a few nodes, a dot at part scale: the right view zooms in on the moving points so the shape shows in colour
        a_ = np.abs(f); mv_ = V[a_ > 0.1 * a_.max()] if a_.size and a_.max() > 0 else pk["xyz"][None, :]
        mv_ = mv_[viz.clusters(mv_, int(np.argmin(np.linalg.norm(mv_ - pk["xyz"], axis=1))), 0.03 * float(np.ptp(V, axis=0).max()), 1)[0]]  # zoom on the peak's spot, not on every spot the mode moves
        r_, u_ = views[1][5][0], views[1][5][1]; X_, Y_ = mv_ @ r_, mv_ @ u_
        q_ = views[1][0][views[1][3]].reshape(-1, 2); g_ = max(float(np.ptp(X_)), float(np.ptp(Y_)), 0.04 * float(np.ptp(q_, axis=0).max()))
        cx_, cy_ = (X_.min() + X_.max()) / 2, (Y_.min() + Y_.max()) / 2
        axes[1].set_xlim(cx_ - 1.5 * g_, cx_ + 1.5 * g_); axes[1].set_ylim(cy_ - 1.5 * g_, cy_ + 1.5 * g_)
        axes[1].set_title((side + "; " if side else "") + "zoomed in on the peak (local mode)", fontsize=FIG_PT)
    sm = plt.cm.ScalarMappable(norm=norm, cmap=cmap)
    cb = fig.colorbar(sm, ax=axes, shrink=0.8, label=title)
    cb.ax.tick_params(labelsize=FIG_PT); cb.ax.yaxis.label.set_size(FIG_PT)  # the bar's ticks and title read at the page's size
    # the figure is as tall as the views need (equal aspect inside a fixed 3.4 in box left bands of white above and below a wide part): the axes
    # keep their width (the colour bar's share is a fraction of the width), the height follows the drawn aspect, never taller than FIG_IN
    asp = max((abs(np.subtract(*ax.get_ylim()[::-1])) / max(abs(np.subtract(*ax.get_xlim()[::-1])), 1e-9) for ax in axes), default=1.0)
    w_ax = min(ax.get_position().width for ax in axes) * FIG_IN[0]
    fig.set_size_inches(FIG_IN[0], float(np.clip(w_ax * asp / (fig.subplotpars.top - fig.subplotpars.bottom), 2.2, FIG_IN[1])))
    if lab["single"] is not None: cb.set_ticks([lab["lo"]]); cb.set_ticklabels([lab["single"]])  # the one value, as text: no matplotlib offset
    elif FIELDS[field][2] and lab["max"]["value"] >= SF_RAMP["cap"]:  # SF at the display cap: the top tick is the cap with a plus
        top = float(SF_RAMP["cap"]); tk = [t for t in cb.get_ticks() if lab["lo"] <= t < top - 0.06 * (top - lab["lo"])]
        cb.set_ticks(tk + [top]); cb.set_ticklabels([f"{t:g}" for t in tk] + [f"{top:g}+"])
    if pk and not vz.get("mode"): lab["caption"] += f"\n{pk['word'].split(' ')[0].capitalize()} circled" + (f" ({pk['where']})" if pk.get("where") else "") + ("; it is on the far side in both views (hidden by the part)" if hid and all(hid) else f"; {side.replace('seen from', 'seen in the view from')} (right)" if swap else "")
    note = lab["caption"] + (f"\nPeak circled{'; LOCAL MODE: only ' + str(pk['n']) + ' of ' + str(pk['of']) + ' ' + pk.get('unit', 'surface points') + ' move over 10% of the peak (often a mesh artefact)' if pk['local'] else ''}" if pk and vz.get("mode") else "")
    fig.suptitle(lab["head"], fontsize=FIG_PT, y=0.98, va="bottom")  # one short line, clear of the view titles
    fig.text(0.5, 0.0, "\n".join(textwrap.fill(x, 80) for x in note.split("\n")), ha="center", va="top", fontsize=CAP_PT, color="#3a3f47")  # the caption sits under the picture
    fig.savefig(out, bbox_inches="tight", pad_inches=0.15, pil_kwargs={"compress_level": 1}); plt.close(fig)  # cropped to the drawing: no large empty margins


def _job(fd):  # module level so a forked worker process can be handed it; _CTX is inherited through fork
    vz, d, tag, sh = _CTX
    render(vz, fd, os.path.join(d, f"{tag}-{fd}.png"), sh)


def _geom_key(vz):  # geometry signature shared across steps/modes of the same mesh level
    v_, t_, me_ = vz.get("vertices") or (), vz.get("triangles") or (), vz.get("mesh_edges") or ()
    return (len(v_), len(t_), len(me_), bool(vz.get("mode")), tuple(v_[:6]), tuple(vz.get("excluded") or ()), tuple(_grey_ids(vz, "umag") or ()))


def run(pd, tag="fine"):
    """The tag's pictures, then one set per modal mode (viz/<tag>--mode-N.json, written by viz.py for modes 2 and up), in mode order,
    then a deflection picture for each other load step (viz/<tag>--<step>.json, written for a multi-step run). Each step picture is labelled with its step."""
    modes = sorted(glob.glob(os.path.join(pd, "viz", f"{tag}--mode-*.json")), key=lambda p: int(p.rsplit("--mode-", 1)[1][:-5]))
    steps = sorted(p for p in glob.glob(os.path.join(pd, "viz", f"{tag}--*.json")) if "--mode-" not in os.path.basename(p))
    sh_cache = {}
    return ([n for t_ in [tag] + [os.path.basename(p)[:-5] for p in modes] for n in _run_tag(pd, t_, sh_cache=sh_cache)]
            + [n for t_ in [os.path.basename(p)[:-5] for p in steps] for n in _run_tag(pd, t_, ("umag",), sh_cache=sh_cache)])


def _run_tag(pd, tag, fields=tuple(FIELDS), sh_cache=None):
    vz = json.load(open(os.path.join(pd, "viz", f"{tag}.json"), encoding="utf-8"))
    os.makedirs(os.path.join(pd, "pics"), exist_ok=True)
    todo = [fd for fd in fields if fd in vz.get("fields", {}) and len(vz["fields"][fd]) and fd in (vz.get("extremes") or {})]  # no extremes = every node excluded: nothing to label
    if not todo: return []
    try: vz["sf_info_only"] = not (json.load(open(os.path.join(pd, "setup.json"), encoding="utf-8")) or {}).get("criteria")  # the engine judges an SF only with criteria
    except (OSError, ValueError, AttributeError): pass
    base = tag.replace("--", "-")  # picture names: fine-mode-1-umag.png, fine-mode-2-umag.png, fine-rev-umag.png (no double dash)
    if vz.get("mode") and "--" not in tag: base = f"{tag}-mode-{vz['mode']}"  # mode 1 is named like the other modes, not fine-umag.png
    gk = _geom_key(vz) if sh_cache is not None else None
    if sh_cache is not None and gk in sh_cache:
        sh = sh_cache[gk]
    else:
        sh = shared(vz)
        if sh_cache is not None: sh_cache[gk] = sh
    # Pre-warm primary view caches once before forking (or in-process rendering) so wireframe rasterization happens once
    for v_ in sh["views"]: sh["vdata"](v_)
    global _CTX; _CTX = (vz, os.path.join(pd, "pics"), base, sh)
    if hasattr(os, "fork") and len(todo) > 1:  # POSIX: forked workers inherit precomputed shared arrays, paths and wireframe images via COW
        pids = []
        for fd in todo:
            if (pid := os.fork()) == 0:
                try: _job(fd); os._exit(0)
                except BaseException: traceback.print_exc(); os._exit(1)
            pids.append(pid)
        if any(os.waitpid(pid, 0)[1] for pid in pids): raise RuntimeError("a picture process failed")
    else:  # Windows (spawn would re-import matplotlib, re-pickle vz and recompute shared() per worker, ~3-5x slower than in-process with cached paths/wireframe)
        for fd in todo: _job(fd)
    return [f"{base}-{fd}.png" for fd in todo]


if __name__ == "__main__":
    for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8", errors="replace")  # UTF-8 stdout whatever the Windows code page
    if "--wait" in sys.argv:  # started early by the engine to pay the imports while viz.py still runs; go on when the engine drops viz/.go (gives up after 10 min)
        sys.argv.remove("--wait"); go = os.path.join(sys.argv[1], "viz", ".go")
        ppid = os.getppid()
        for _ in range(6000):
            if os.path.exists(go): break
            if os.getppid() != ppid: sys.exit(1)  # the engine died: nobody will come
            time.sleep(0.1)
    print("\n".join(run(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else "fine")))
