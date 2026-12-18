"""python viz.py <part_dir> [tag] [--step name] -> <part_dir>/viz/<tag>.json (see CONTRACT.md, Viz)."""
import json, math, os, re, sys, threading
import oskit  # first: puts the environment's DLL folders on PATH, or numpy's BLAS/LAPACK dies (oskit.fix_dll_path)
import numpy as np

AX = {"x": 0, "y": 1, "z": 2}
_GMSH_LOCK = threading.Lock()  # serialize gmsh tessellation if engine.py calls viz.main from worker threads


def clusters(P, start, gap, most=3):
    """The points P (n, 3) split into spots: each spot is the points linked to its first point by steps of at most gap mm. The first
    spot holds P[start] (the peak); then the remaining points, up to `most` spots. A local mode often moves a few nodes at two places far
    apart: one box or zoom around all of them covered half the part. Returns a list of index arrays into P."""
    P = np.asarray(P, float); left = np.ones(len(P), bool); out = []
    while left.any() and len(out) < most:
        s0 = start if not out else int(np.flatnonzero(left)[0])
        inc = np.zeros(len(P), bool); inc[s0] = True; fr = [s0]
        while fr:
            d = np.linalg.norm(P[:, None, :] - P[fr][None, :, :], axis=2).min(1)
            new = left & ~inc & (d <= gap); inc |= new; fr = list(np.flatnonzero(new))
        out.append(np.flatnonzero(inc)); left &= ~inc
    return out
# C3D10 (CalculiX order): corners 0..3; midsides 4=(0,1), 5=(1,2), 6=(0,2), 7=(0,3), 8=(1,3), 9=(2,3)
TET_FACES = (
    ((0, 1, 2), (4, 5, 6), 3),
    ((0, 1, 3), (4, 8, 7), 2),
    ((0, 2, 3), (6, 9, 7), 1),
    ((1, 2, 3), (5, 9, 8), 0),
)


def read_inp(path):
    txt = open(path, encoding="utf-8").read()
    m_nd = re.search(r"^\*NODE[^\n]*\n", txt, re.M)
    i0 = m_nd.end(); i1 = txt.find("\n*", i0)
    nd = np.fromstring(txt[i0:len(txt) if i1 < 0 else i1].replace(",", " "), dtype=np.float64, sep=" ").reshape(-1, 4)
    m_el = re.search(r"^\*ELEMENT[^\n]*\n", txt, re.M)
    sh = "TYPE=S6" in m_el.group(0)
    j0 = m_el.end(); j1 = txt.find("\n*", j0)
    el = np.fromstring(txt[j0:len(txt) if j1 < 0 else j1].replace(",", " "), dtype=np.int64, sep=" ").reshape(-1, 7 if sh else 11)
    bodies = []
    for m in re.finditer(r"^\*ELSET,\s*ELSET=([A-Za-z0-9_.-]+),\s*GENERATE\s*\n\s*(\d+)\s*,\s*(\d+)", txt, re.M):
        bodies.append((m.group(1), int(m.group(2)), int(m.group(3))))
    return nd[:, 0].astype(np.int64), nd[:, 1:], el[:, 1:7 if sh else 11], bodies  # ids, xyz, tet10 (or S6 tri6) nodes, [(name, e0, e1)]


_W10 = np.array([10 ** j for j in range(9, -1, -1)], dtype=np.int64)


def read_frd(path, with_100cl=False):  # {"DISP": [array per block], "STRESS": [...]}: rows [node id, values...], blocks in file order (k-th STRESS block = step k)
    data, out, i = open(path, "rb").read(), {}, 0
    while (i := data.find(b"\n -4  ", i)) >= 0:
        i += 1; name = data[i + 5:data.index(b"\n", i)].split()[0].decode()
        a, e = data.find(b"\n -1", i), data.find(b"\n -3", i)
        if name not in ("DISP", "STRESS") or a < 0 or a > e: continue
        L = data.index(b"\n", a + 1) - a  # data lines are fixed width: L bytes with the newline, 13 + 12 per value
        if (e - a) % L: raise ValueError(f"{path}: uneven {name} data lines")
        blk = np.frombuffer(data, dtype=np.uint8, count=e - a, offset=a + 1).reshape(-1, L); k = (L - 14) // 12
        id_b = blk[:, 3:13]
        is_sp = id_b == 32; is_dig = (id_b >= 48) & (id_b <= 57)
        if (is_sp | is_dig).all():
            ids = np.where(is_dig, id_b - 48, 0).astype(np.int64) @ _W10
        else:
            ids = np.ascontiguousarray(id_b).view("S10").ravel().astype(np.int64)
        vals = np.ascontiguousarray(blk[:, 13:13 + 12 * k]).view("S12").reshape(-1, k).astype(float)
        arr = np.empty((len(ids), 1 + k), dtype=np.float64)
        arr[:, 0] = ids; arr[:, 1:] = vals
        out.setdefault(name, []).append(arr)
    if with_100cl:
        fac = [float(x) for x in re.findall(rb"^\s*100CL\s+\d+\s*(\S+)", data, re.M)]
        return out, fac
    return out


def shell_blocks(frd, Sb, Ub, used, X):  # S6 results sit on the expanded wedge nodes (frd ids bottom, mid, top: a midside has no mid, ids per deck node are not derivable from the deck ids, so match by position)
    # -> per block rows [original id, ...]: U = mean of the two surfaces (mid-surface), S = the surface with the larger mises (the bottom = the skin on a tie within 1%: all six components from one side)
    from scipy.spatial import cKDTree
    d = open(frd, "rb").read(); a = d.index(b"\n -1", d.index(b"\n    2C")); L = d.index(b"\n", a + 1) - a; e = d.index(b"\n -3", a)
    blk = np.frombuffer(d[a + 1:e + 1], "S1").reshape(-1, L); eid = blk[:, 3:13].copy().view("S10").ravel().astype(np.int64)
    P = blk[:, 13:49].copy().view("S12").reshape(-1, 3).astype(float); pos = dict(zip(eid.tolist(), P)); ids = sorted(pos); lo = []; i = 0  # groups: corner = k, k+1, k+2; midside = k, k+2 (no mid id); the bottom is the group's first id
    while i < len(ids): lo.append(ids[i]); i += 3 if ids[i] + 1 in pos else 2
    lo = np.array([k for k in lo if k + 2 in pos]); A, B = np.array([pos[k] for k in lo]), np.array([pos[k + 2] for k in lo]); tol = 1e-4 * (np.abs(X).max() + 1)  # the frd keeps 6 digits
    out = np.full(len(used), -1)
    for Q in (A, B, (A + B) / 2):  # the deck node is the skin end of its pair (offset +-0.5) or the pair's middle (offset 0)
        dist, k = cKDTree(Q).query(X); out = np.where((out < 0) & (dist < tol), lo[k], out)
    if (out < 0).any(): raise ValueError("job.frd lacks the expanded shell nodes")
    def two(b, k):
        b = b[np.argsort(b[:, 0])]; g = lambda i: b[np.minimum(np.searchsorted(b[:, 0], i), len(b) - 1)]; lw, up = g(out), g(out + 2)
        if (lw[:, 0] != out).any() or (up[:, 0] != out + 2).any(): raise ValueError("job.frd lacks the expanded shell nodes")
        return lw[:, 1:1 + k], up[:, 1:1 + k]
    def surf(sb, ub):
        (s0, s1), (u0, u1) = two(sb, 6), two(ub, 3)
        return np.column_stack([used, np.where((mises(s1) > 1.01 * mises(s0))[:, None], s1, s0)]), np.column_stack([used, (u0 + u1) / 2])
    return map(list, zip(*[surf(sb, ub) for sb, ub in zip(Sb, Ub)]))


def mises(s):
    sxx, syy, szz, sxy, syz, szx = np.moveaxis(s[..., :6], -1, 0)
    return np.sqrt(0.5 * ((sxx - syy) ** 2 + (syy - szz) ** 2 + (szz - sxx) ** 2) + 3 * (sxy ** 2 + syz ** 2 + szx ** 2))


def principal_stresses(s):
    """Closed-form principal stresses [s3, s2, s1] (ascending) for symmetric 3x3 stress tensors (..., 6) = [sxx, syy, szz, sxy, syz, szx]."""
    s = np.asarray(s, float)
    sxx, syy, szz, sxy, syz, szx = s[..., 0], s[..., 1], s[..., 2], s[..., 3], s[..., 4], s[..., 5]
    q = (sxx + syy + szz) / 3.0
    a, b, c = sxx - q, syy - q, szz - q
    p = np.sqrt(np.maximum((a * a + b * b + c * c + 2.0 * (sxy * sxy + syz * syz + szx * szx)) / 6.0, 0.0))
    nz = p > 0.0
    inv_p = np.where(nz, 1.0 / np.where(nz, p, 1.0), 0.0)
    b00, b11, b22 = a * inv_p, b * inv_p, c * inv_p
    b01, b02, b12 = sxy * inv_p, szx * inv_p, syz * inv_p
    det_b = (b00 * (b11 * b22 - b12 * b12)
             - b01 * (b01 * b22 - b12 * b02)
             + b02 * (b01 * b12 - b11 * b02))
    phi = np.arccos(np.clip(0.5 * det_b, -1.0, 1.0)) / 3.0
    s1 = q + 2.0 * p * np.cos(phi)
    s3 = q + 2.0 * p * np.cos(phi + 2.0 * np.pi / 3.0)
    return np.stack([s3, 3.0 * q - s1 - s3, s1], axis=-1)


def load_step(step_path, split_planes=()):
    import gmsh
    gmsh.initialize(interruptible=False)
    gmsh.option.setNumber("General.Terminal", 0)
    try:
        occ = gmsh.model.occ
        occ.importShapes(os.path.abspath(step_path))
        occ.synchronize()
        gmsh.dw_cad_id = None  # set per session: the module object outlives it
        for s in split_planes:
            lo, hi = gmsh.model.getBoundingBox(-1, -1)[:3], gmsh.model.getBoundingBox(-1, -1)[3:]
            m, a = 0.1 * math.dist(lo, hi), AX[s["axis"]]
            u, w = [i for i in range(3) if i != a]
            pts = []
            for cu, cw in ((lo[u] - m, lo[w] - m), (hi[u] + m, lo[w] - m), (hi[u] + m, hi[w] + m), (lo[u] - m, hi[w] + m)):
                c = [0, 0, 0]; c[a], c[u], c[w] = s["at"], cu, cw
                pts.append(occ.addPoint(*c))
            sf = occ.addPlaneSurface([occ.addCurveLoop([occ.addLine(pts[i], pts[(i + 1) % 4]) for i in range(4)])])
            occ.fragment(occ.getEntities(3), [(2, sf)])
            occ.synchronize()
            for _, t in gmsh.model.getEntities(2):
                if not len(gmsh.model.getAdjacencies(2, t)[0]):
                    occ.remove([(2, t)], True)
            occ.synchronize()
        if split_planes: gmsh.dw_cad_id = cad_ids(gmsh, step_path)
        return gmsh
    except Exception:
        gmsh.finalize()
        raise


def cad_ids(gmsh, step_path):
    """{face tag after mesh.split_planes: the inspect_part (unsplit CAD) face id it is a piece of, or None for a split plane
    inside the part}. The split renumbers faces; mapping each piece back keeps one face numbering across inspect_part, results and the console.
    A piece lies on its CAD face's surface and inside its bounding box: the CAD STEP is read again into a second model to test that."""
    M, main = {}, gmsh.model.getCurrent()
    new = {}
    for _, t in gmsh.model.getEntities(2):
        if len(gmsh.model.getAdjacencies(2, t)[0]) > 1: M[t] = None; continue
        c = gmsh.model.occ.getCenterOfMass(2, t)
        new[t] = (gmsh.model.getType(2, t), gmsh.model.getBoundingBox(2, t), list(gmsh.model.getClosestPoint(2, t, c)[0]))
    gmsh.model.add("dw-cadref")
    try:
        gmsh.model.occ.importShapes(os.path.abspath(step_path)); gmsh.model.occ.synchronize()
        ref = [(t, gmsh.model.getType(2, t), gmsh.model.getBoundingBox(2, t)) for _, t in gmsh.model.getEntities(2)]
        bb = gmsh.model.getBoundingBox(-1, -1); tol = 1e-4 * max(math.dist(bb[:3], bb[3:]), 1.0)
        for t, (typ, b, p) in new.items():
            cand = [(r, rb) for r, rt, rb in ref if rt == typ and all(rb[i] - tol <= b[i] and b[i + 3] <= rb[i + 3] + tol for i in range(3))] or [(r, rb) for r, _, rb in ref]
            d = lambda r: math.dist(p, gmsh.model.getClosestPoint(2, r, p)[0])
            M[t] = min(cand, key=lambda x: (round(d(x[0]) / tol), math.prod(x[1][i + 3] - x[1][i] + tol for i in range(3))))[0] if cand else t
    finally:
        gmsh.model.remove(); gmsh.model.setCurrent(main)
    return M


def cad_id(gmsh, t):
    """The inspect_part face id of gmsh face t (t itself without a split; None for a split plane inside the part)."""
    m = getattr(gmsh, "dw_cad_id", None)
    return t if m is None else m.get(t, t)


def extract_surface(gmsh):
    nt, nc, _ = gmsh.model.mesh.getNodes()
    P = nc.reshape(-1, 3)
    idx = {int(n): i for i, n in enumerate(nt)}
    tri, fid = [], []
    for _, t in gmsh.model.getEntities(2):
        c = cad_id(gmsh, t)
        if c is None: continue  # a split plane inside the part is not on its surface (it also broke the winding of the faces around it)
        for et, _, en in zip(*gmsh.model.mesh.getElements(2, t)):
            if et != 2: continue
            T = [idx[int(n)] for n in en]
            for a in range(0, len(T), 3):
                tri.append(T[a:a + 3]); fid.append(c)
    return P, np.array(tri, np.int64).reshape(-1, 3), np.array(fid, np.int64)


def orient_surface(V, tr, fd):
    bnd = {}
    for fc in np.unique(fd):
        de = {(int(u), int(v)) for a_, b_, c_ in tr[fd == fc] for u, v in ((a_, b_), (b_, c_), (c_, a_))}
        bnd[fc] = {e for e in de if e[::-1] not in de}
    flip = {}
    for f0 in bnd:
        if f0 in flip: continue
        flip[f0] = False; todo = [f0]; comp = [f0]
        while todo:
            f = todo.pop()
            for f2 in bnd:
                if f2 in flip: continue
                ok = any(e[::-1] in bnd[f2] for e in bnd[f])
                bad = any(e in bnd[f2] for e in bnd[f])
                if ok or bad:
                    flip[f2] = flip[f] ^ (bad and not ok)
                    todo.append(f2); comp.append(f2)
        m = np.isin(fd, comp)
        sg = np.where(np.array([flip[f] for f in fd[m]]), -1.0, 1.0)
        q = tr[m]
        if (sg * np.einsum("ij,ij->i", V[q[:, 0]], np.cross(V[q[:, 1]], V[q[:, 2]]))).sum() < 0:
            for f in comp: flip[f] = not flip[f]
    fl = np.array([flip[f] for f in fd])
    tr[fl] = tr[fl][:, [0, 2, 1]]
    return tr


def tessellate_step(step_path, split_planes=(), keep_face_ids=True, cache=None):
    """Smooth 2D CAD surface mesh from a STEP file -> (V, tri, fid) with consistent outward winding."""
    ck = None
    if cache:
        try:
            from importlib.metadata import version; st = os.stat(step_path)
            ck = json.dumps([st.st_size, st.st_mtime_ns, split_planes, keep_face_ids, version("gmsh"), "cad-ids"], sort_keys=True)  # cad-ids: split pieces carry CAD face ids
            with np.load(cache) as z:
                if str(z["key"]) == ck: return z["V"], z["tr"], z["fd"]
        except Exception: pass
    with _GMSH_LOCK:
        r_ = _tessellate_step(step_path, split_planes, keep_face_ids)
    if cache and ck and r_ is not None:
        try: tmp = f"{cache}.{os.getpid()}.tmp.npz"; np.savez(tmp, key=ck, V=r_[0], tr=r_[1], fd=r_[2]); os.replace(tmp, cache)
        except Exception: pass
    return r_


def _tessellate_step(step_path, split_planes=(), keep_face_ids=True):
    gmsh = load_step(step_path, split_planes)
    try:
        nt_ = os.cpu_count() or 1
        gmsh.option.setNumber("General.NumThreads", nt_)
        gmsh.option.setNumber("Mesh.MaxNumThreads2D", nt_)
        bb = gmsh.model.getBoundingBox(-1, -1)
        diag = max(math.dist(bb[:3], bb[3:]), 1e-6)
        gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 36)
        gmsh.option.setNumber("Mesh.MeshSizeMax", diag / 35.0)
        gmsh.option.setNumber("Mesh.MeshSizeMin", diag / 400.0)
        gmsh.model.mesh.generate(2)
        P, tr, fd = extract_surface(gmsh)
    finally:
        gmsh.finalize()
    if not len(tr):
        return None
    used, inv = np.unique(tr, return_inverse=True)
    V = P[used]
    tr = inv.reshape(-1, 3)
    _, first, w_inv = np.unique(np.round(V / 1e-6).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    if len(first) < len(V):
        V = V[first]
        tr = w_inv.ravel()[tr]
    tr = orient_surface(V, tr, fd)
    if not keep_face_ids:
        fd = np.full(len(tr), -1, np.int64)
    return V, tr, fd


def closest_bary(P, A, B, C):
    """Vectorized closest-point barycentric coords (w0, w1, w2) of P (N,K,3) on triangles (A,B,C) (N,K,3)."""
    ab, ac, ap = B - A, C - A, P - A
    d1 = np.einsum("...i,...i->...", ab, ap)
    d2 = np.einsum("...i,...i->...", ac, ap)
    bp = P - B
    d3 = np.einsum("...i,...i->...", ab, bp)
    d4 = np.einsum("...i,...i->...", ac, bp)
    cp = P - C
    d5 = np.einsum("...i,...i->...", ab, cp)
    d6 = np.einsum("...i,...i->...", ac, cp)
    vc = d1 * d4 - d3 * d2
    vb = d5 * d2 - d1 * d6
    va = d3 * d6 - d5 * d4
    denom = va + vb + vc
    safe = np.where(np.abs(denom) > 1e-30, denom, 1.0)
    v_in = vb / safe
    w_in = vc / safe
    w0, w1, w2 = 1.0 - v_in - w_in, v_in, w_in
    # Edge regions
    m_bc = (va <= 0) & ((d4 - d3) >= 0) & ((d5 - d6) >= 0)
    s_bc = (d4 - d3) + (d5 - d6)
    t_bc = np.where(np.abs(s_bc) > 1e-30, (d4 - d3) / np.where(np.abs(s_bc) > 1e-30, s_bc, 1.0), 0.5)
    w0 = np.where(m_bc, 0.0, w0); w1 = np.where(m_bc, 1.0 - t_bc, w1); w2 = np.where(m_bc, t_bc, w2)
    m_ac = (vb <= 0) & (d2 >= 0) & (d6 <= 0)
    s_ac = d2 - d6
    t_ac = np.where(np.abs(s_ac) > 1e-30, d2 / np.where(np.abs(s_ac) > 1e-30, s_ac, 1.0), 0.5)
    w0 = np.where(m_ac, 1.0 - t_ac, w0); w1 = np.where(m_ac, 0.0, w1); w2 = np.where(m_ac, t_ac, w2)
    m_ab = (vc <= 0) & (d1 >= 0) & (d3 <= 0)
    s_ab = d1 - d3
    t_ab = np.where(np.abs(s_ab) > 1e-30, d1 / np.where(np.abs(s_ab) > 1e-30, s_ab, 1.0), 0.5)
    w0 = np.where(m_ab, 1.0 - t_ab, w0); w1 = np.where(m_ab, t_ab, w1); w2 = np.where(m_ab, 0.0, w2)
    # Vertex regions
    m_c = (d6 >= 0) & (d5 <= d6)
    w0 = np.where(m_c, 0.0, w0); w1 = np.where(m_c, 0.0, w1); w2 = np.where(m_c, 1.0, w2)
    m_b = (d3 >= 0) & (d4 <= d3)
    w0 = np.where(m_b, 0.0, w0); w1 = np.where(m_b, 1.0, w1); w2 = np.where(m_b, 0.0, w2)
    m_a = (d1 <= 0) & (d2 <= 0)
    w0 = np.where(m_a, 1.0, w0); w1 = np.where(m_a, 0.0, w1); w2 = np.where(m_a, 0.0, w2)
    w0, w1, w2 = np.clip(w0, 0.0, 1.0), np.clip(w1, 0.0, 1.0), np.clip(w2, 0.0, 1.0)
    ws = np.maximum(w0 + w1 + w2, 1e-30)
    return w0 / ws, w1 / ws, w2 / ws


def build_transfer(V_dst, xyz, idx, tri6):
    """Map each point in V_dst to the closest sub-triangle of the FEA tri6 boundary surface -> (node_ids (N,3), weights (N,3))."""
    from scipy.spatial import cKDTree
    # Split each quadratic tri6 (c0, c1, c2, m01, m12, m20) into 4 linear sub-triangles so midside nodes participate
    sub = np.concatenate([
        tri6[:, [0, 3, 5]], tri6[:, [3, 1, 4]], tri6[:, [5, 4, 2]], tri6[:, [3, 4, 5]],
    ], axis=0)
    P_sub = xyz[idx[sub]]  # (S, 3, 3)
    cent = P_sub.mean(axis=1)
    k = min(16, len(sub))
    _, cand = cKDTree(cent).query(V_dst, k=k, workers=-1)
    if k == 1:
        cand = cand[:, None]
    A, B, C = P_sub[cand, 0], P_sub[cand, 1], P_sub[cand, 2]
    w0, w1, w2 = closest_bary(V_dst[:, None, :], A, B, C)
    proj = w0[..., None] * A + w1[..., None] * B + w2[..., None] * C
    d2 = np.sum((V_dst[:, None, :] - proj) ** 2, axis=-1)
    best = np.argmin(d2, axis=1)
    ar = np.arange(len(V_dst))
    chosen = sub[cand[ar, best]]
    weights = np.stack([w0[ar, best], w1[ar, best], w2[ar, best]], axis=1)
    return chosen, weights


def build_wireframe(tri6, tri_body, xyz, idx):
    """Build curved FEA element wireframe (2 segments per quadratic edge via midside node) -> (mesh_used_ids, mesh_V, mesh_edges, mesh_edge_body)."""
    edges_a = np.concatenate([tri6[:, 0], tri6[:, 1], tri6[:, 2]])
    edges_b = np.concatenate([tri6[:, 1], tri6[:, 2], tri6[:, 0]])
    edges_m = np.concatenate([tri6[:, 3], tri6[:, 4], tri6[:, 5]])
    eb = np.concatenate([tri_body, tri_body, tri_body])
    lo = np.minimum(edges_a, edges_b)
    hi = np.maximum(edges_a, edges_b)
    # Deduplicate per body (bit-packed int64 when ids fit in 21 bits, ~4x faster than axis=0)
    if len(lo) and hi.max() < (1 << 21) and eb.max() < (1 << 20):
        _, first = np.unique((eb.astype(np.int64) << 42) | (lo.astype(np.int64) << 21) | hi.astype(np.int64), return_index=True)
    else:
        key = np.stack([eb, lo, hi], axis=1)
        _, first = np.unique(key, axis=0, return_index=True)
    ea, eb_, em, ebody = edges_a[first], edges_b[first], edges_m[first], eb[first]
    mesh_used = np.unique(np.concatenate([ea, eb_, em]))
    mvmap = np.full(len(idx), -1, np.int64)
    mvmap[mesh_used] = np.arange(len(mesh_used))
    ia, ib, im = mvmap[ea], mvmap[eb_], mvmap[em]
    segs = np.empty((len(first) * 2, 2), np.int64)
    segs[0::2, 0], segs[0::2, 1] = ia, im
    segs[1::2, 0], segs[1::2, 1] = im, ib
    seg_body = np.repeat(ebody, 2)
    return mesh_used, xyz[idx[mesh_used]], segs, seg_body


def main(pd, tag="fine", step=None, preloaded=None):
    pre = preloaded or {}
    if "mesh" in pre:
        ids, xyz, tets10, body_ranges = pre["mesh"]
    else:
        ids, xyz, tets10, body_ranges = read_inp(f"{pd}/mesh/part-{tag}.inp")
    N = int(ids.max()) + 1
    if N < (1 << 21):
        def key(t):
            s = np.sort(t, axis=1).astype(np.int64)
            return (s[:, 0] << 42) | (s[:, 1] << 21) | s[:, 2]
    else:
        key = lambda t: np.sort(t, axis=1) @ np.array([N * N, N, 1], np.int64)
    # all tet faces with corners, edge midsides, opposite corner and owning element index
    shl = tets10.shape[1] == 6  # S6 shell: each element is one surface triangle (corners, then midsides), already wound as the engine wants; no CAD-surface transfer (display = the FEA surface)
    if shl: F, M, opp, el_idx = tets10[:, :3], tets10[:, 3:], tets10[:, 0], np.arange(1, len(tets10) + 1, dtype=np.int64)
    else:
        F = np.concatenate([tets10[:, list(c)] for c, _, _ in TET_FACES])
        M = np.concatenate([tets10[:, list(m)] for _, m, _ in TET_FACES])
        opp = np.concatenate([tets10[:, o] for _, _, o in TET_FACES])
        el_idx = np.tile(np.arange(1, len(tets10) + 1, dtype=np.int64), 4)
    sj = f"{pd}/mesh/surface-{tag}.json"
    if "surf" in pre or os.path.exists(sj):
        if "surf" in pre:
            T = np.asarray(pre["surf"], np.int64).reshape(-1, 4)
        else:
            T = np.array(json.load(open(sj, encoding="utf-8"))["tris"], np.int64).reshape(-1, 4)
        tri_c, fid_fea = T[:, :3], T[:, 3]
        if "bf_ix" in pre and not shl:
            # match only against the boundary faces (~4-8% of all tet faces) instead of sorting all 4*E faces
            bix = pre["bf_ix"]
            Fb, Mb, ob, eb_ = F[bix], M[bix], opp[bix], el_idx[bix]
            kb = key(Fb)
            order = np.argsort(kb)
            pos = order[np.searchsorted(kb[order], key(tri_c))]
            Fc, Fm, o, tri_el = Fb[pos], Mb[pos], ob[pos], eb_[pos]
        else:
            k = key(F)
            order = np.argsort(k)
            pos = order[np.searchsorted(k[order], key(tri_c))]
            Fc, Fm = F[pos], M[pos]
            o, tri_el = opp[pos], el_idx[pos]
        # Map each directed edge (tri_c[:,i], tri_c[:,j]) to the matching midside from Fm
        tri_m = np.empty_like(tri_c)
        for ei, (ci, cj) in enumerate(((0, 1), (1, 2), (2, 0))):
            p0, p1 = tri_c[:, ci], tri_c[:, cj]
            m0 = ((Fc[:, 0] == p0) & (Fc[:, 1] == p1)) | ((Fc[:, 1] == p0) & (Fc[:, 0] == p1))
            m1 = ((Fc[:, 1] == p0) & (Fc[:, 2] == p1)) | ((Fc[:, 2] == p0) & (Fc[:, 1] == p1))
            tri_m[:, ei] = np.where(m0, Fm[:, 0], np.where(m1, Fm[:, 1], Fm[:, 2]))
    else:
        k = key(F)
        _, first, cnt = np.unique(k, return_index=True, return_counts=True)
        sel = first[cnt == 1]
        tri_c, tri_m, o, fid_fea, tri_el = F[sel], M[sel], opp[sel], np.full(len(sel), -1, np.int64), el_idx[sel]
    idx = np.full(N, -1, np.int64)
    idx[ids] = np.arange(len(ids))
    a, b, c, d = (xyz[idx[x]] for x in (tri_c[:, 0], tri_c[:, 1], tri_c[:, 2], o))
    flip = np.zeros(len(a), bool) if shl else np.einsum("ij,ij->i", np.cross(b - a, c - a), d - a) > 0
    tri_c = np.where(flip[:, None], tri_c[:, [0, 2, 1]], tri_c)
    tri_m = np.where(flip[:, None], tri_m[:, [2, 1, 0]], tri_m)
    tri6_fea = np.concatenate([tri_c, tri_m], axis=1)  # (F, 6): c0, c1, c2, m01, m12, m20
    tb_fea = np.zeros(len(tri6_fea), np.int64)
    if len(body_ranges) > 1:
        for bi, (_, e0, e1) in enumerate(body_ranges):
            tb_fea[(tri_el >= e0) & (tri_el <= e1)] = bi

    # Build FEA mesh wireframe (always from the actual FEA elements, curved through midsides)
    mesh_used, mesh_V, mesh_edges, mesh_edge_body = build_wireframe(tri6_fea, tb_fea, xyz, idx)

    su = pre["setup"] if "setup" in pre else (json.load(open(f"{pd}/setup.json", encoding="utf-8")) if os.path.exists(f"{pd}/setup.json") else {})
    body_names = [nm for nm, _, _ in body_ranges] if len(body_ranges) > 1 else ["PART"]
    step_map = {"PART": os.path.join(pd, "cad", "part.step")}
    for mp in su.get("mating_parts", []):
        if mp.get("name") and mp.get("step"):
            step_map[mp["name"]] = os.path.join(pd, mp["step"])
    split_planes = su.get("mesh", {}).get("split_planes", [])

    cad_ok = False
    if os.path.exists(step_map["PART"]):
        try:
            V_parts, T_parts, fid_parts, tb_parts, map_n_parts, map_w_parts = [], [], [], [], [], []
            v_off = 0
            for bi, bname in enumerate(body_names):
                sf = step_map.get(bname)
                bmask = (tb_fea == bi)
                if not bmask.any():
                    continue
                res = tessellate_step(sf, split_planes if bname == "PART" else (), keep_face_ids=(bname == "PART"), cache=f"{pd}/fea/tess-{re.sub(r'[^A-Za-z0-9_.-]+', '_', bname)}.npz") if (sf and os.path.exists(sf) and not shl) else None
                if res is None:
                    tc_b = tri_c[bmask]
                    u_b = np.unique(tc_b)
                    vm_b = np.full(N, -1, np.int64); vm_b[u_b] = np.arange(len(u_b))
                    Vb = xyz[idx[u_b]]; Tb = vm_b[tc_b]; fdb = fid_fea[bmask]
                    mn = np.stack([u_b, u_b, u_b], axis=1)
                    mw = np.tile(np.array([[1.0, 0.0, 0.0]]), (len(u_b), 1))
                else:
                    Vb, Tb, fdb = res
                    mn, mw = build_transfer(Vb, xyz, idx, tri6_fea[bmask])
                V_parts.append(Vb)
                T_parts.append(Tb + v_off)
                fid_parts.append(fdb)
                tb_parts.append(np.full(len(Tb), bi, np.int64))
                map_n_parts.append(mn)
                map_w_parts.append(mw)
                v_off += len(Vb)
            if V_parts:
                V = np.vstack(V_parts)
                tri = np.vstack(T_parts)
                fid = np.concatenate(fid_parts)
                tb = np.concatenate(tb_parts)
                map_nodes = np.vstack(map_n_parts)
                map_weights = np.vstack(map_w_parts)
                cad_ok = True
        except Exception:
            cad_ok = False

    if not cad_ok:
        used = np.unique(tri_c)
        vmap = np.full(N, -1, np.int64)
        vmap[used] = np.arange(len(used))
        tri = vmap[tri_c]
        V = xyz[idx[used]]
        fid = fid_fea
        tb = tb_fea
        map_nodes = np.stack([used, used, used], axis=1)
        map_weights = np.tile(np.array([[1.0, 0.0, 0.0]]), (len(used), 1))

    body_extra = {}
    if len(body_ranges) > 1:
        body_extra = {
            "bodies": [nm for nm, _, _ in body_ranges],
            "tri_body": tb.tolist(),
            "mesh_edge_body": mesh_edge_body.tolist(),
        }
    wire_base = {
        "mesh_vertices": np.round(mesh_V, 4).ravel().tolist(),
        "mesh_edges": mesh_edges.ravel().tolist(),
    }

    fields, extra = {}, {}
    an = su.get("analysis", "static")
    from connections import step_names  # bolts add a first step `preload`
    names = step_names(su)
    frd = f"{pd}/fea/{tag}/job.frd"
    ex = f"{pd}/fea/{tag}/excluded.json"
    ex_ids = pre["excluded"] if "excluded" in pre else (json.load(open(ex, encoding="utf-8")) if os.path.exists(ex) else [])
    ex_arr = np.asarray(ex_ids, np.int64) if len(ex_ids) else np.empty(0, np.int64)
    gl = lambda a: list(map(float, map("%.4g".__mod__, np.asarray(a).ravel().tolist())))
    # extremes count only solid-element nodes: bolt, pin and remote-load reference nodes sit in *NODE too ("max at node 15136" of a 15131-node mesh)
    solid = np.zeros(N, bool); solid[np.unique(tets10)] = True
    # a mode may live in a mating body, so only Support Zones / singularities stay excluded for modes
    mate_n = np.unique(np.concatenate([tets10[e0 - 1:e1].ravel() for nm_, e0, e1 in body_ranges if nm_ != "PART"] or [np.empty(0, np.int64)])) if len(body_ranges) > 1 else np.empty(0, np.int64)
    mate_ex = ex_arr[np.isin(ex_arr, mate_n)]  # the excluded set's mating-body nodes: deflection leaves these out, criteria.exclude nodes stay in
    def _mask_of(arr):
        m = np.zeros(N, bool)
        if len(arr):
            v = arr[(arr >= 0) & (arr < N)]
            m[v] = True
        return m
    ex_mask, mate_ex_mask, empty_mask = _mask_of(ex_arr), _mask_of(mate_ex), np.zeros(N, bool)
    def blend(arr):
        w = map_weights[..., None] if arr.ndim > 1 else map_weights
        return arr[map_nodes[:, 0]] * w[:, 0] + arr[map_nodes[:, 1]] * w[:, 1] + arr[map_nodes[:, 2]] * w[:, 2]
    extra_files = []
    def ext(nids, vals, step_label, skip=None, raw=None):
        """Single source of result extremes: {"max": {...}, "min": {...}} over every node (corner and midside) not in `skip`
        (default: the excluded set) and present in the mesh; pics.py prints exactly these numbers."""
        nids = np.asarray(nids, np.int64); vals = np.asarray(vals, float)
        sk_m = ex_mask if skip is None else (skip if isinstance(skip, np.ndarray) and skip.dtype == bool and len(skip) == N else _mask_of(np.asarray(skip, np.int64)))
        ok = (nids >= 0) & (nids < N)
        ok[ok] = (idx[nids[ok]] >= 0) & solid[nids[ok]]
        live = ok.copy()
        live[ok] &= ~sk_m[nids[ok]]
        if not live.any(): live = ok  # everything excluded: fall back to all nodes
        if not live.any(): return None
        ii = np.nonzero(live)[0]
        o = {}
        for nm_, j in (("max", ii[np.argmax(vals[ii])]), ("min", ii[np.argmin(vals[ii])])):
            o[nm_] = {"value": float(f"{vals[j]:.9g}"), "node": int(nids[j]), "xyz": [float(f"{c:.6g}") for c in xyz[idx[nids[j]]]], "step": step_label}
        if raw is not None and o["min"]["value"] >= 10.0:  # every live node at the display cap of 10: the real minimum (value, node, place) rides along, so the picture names it
            rw = np.asarray(raw, float); j = ii[np.argmin(rw[ii])]
            o["min_uncapped"] = {"value": float(f"{rw[j]:.9g}"), "node": int(nids[j]), "xyz": [float(f"{c:.6g}") for c in xyz[idx[nids[j]]]], "step": step_label}
        return o
    if "frd" in pre or os.path.exists(frd):
        if "frd" in pre:
            B, fac_100cl = pre["frd"], pre.get("frd_100cl")
        elif an != "static":
            B, fac_100cl = read_frd(frd, with_100cl=True)
        else:
            B, fac_100cl = read_frd(frd), None
        if shl and "frd" not in pre: B["STRESS"], B["DISP"] = shell_blocks(frd, B["STRESS"], B["DISP"], np.unique(tets10), xyz[idx[np.unique(tets10)]])
        _scache = {}  # id(S_blk) -> (vm_all, s1_all): computed once per step, shared by step_vm_max, field_extremes and pack_fields
        def _stress_inv(S_blk):
            key_ = id(S_blk)
            if key_ not in _scache:
                sa_ = S_blk[:, 1:7]
                _scache[key_] = (mises(sa_), principal_stresses(sa_)[:, 2])
            return _scache[key_]
        def interp_at(arr, cols):
            r = np.full(N, -1, np.int64)
            r[arr[:, 0].astype(np.int64)] = np.arange(len(arr))
            vals = arr[:, 1:1 + cols]
            return vals[r[map_nodes[:, 0]]] * map_weights[:, 0:1] + vals[r[map_nodes[:, 1]]] * map_weights[:, 1:2] + vals[r[map_nodes[:, 2]]] * map_weights[:, 2:3]
        def at_nodes(arr, nids, cols):
            r = np.full(N, -1, np.int64)
            r[arr[:, 0].astype(np.int64)] = np.arange(len(arr))
            return arr[r[nids], 1:1 + cols]
        def step_vm_max(S_blk):  # governing-step choice: max von Mises over non-excluded nodes
            if S_blk is None or not len(S_blk): return 0.0
            vm_, _ = _stress_inv(S_blk)
            e_ = ext(S_blk[:, 0], vm_, None)
            return e_["max"]["value"] if e_ else 0.0
        def field_extremes(D_blk, S_blk, step_label, skip=None, skip_u=mate_ex_mask):  # criteria.exclude is a stress/SF rule: deflection skips only skip_u
            out_ = {}
            if D_blk is not None:
                e_ = ext(D_blk[:, 0], np.linalg.norm(D_blk[:, 1:4], axis=1), step_label, skip_u)
                if e_: out_["umag"] = e_
            if S_blk is not None:
                vm_, s1_ = _stress_inv(S_blk)
                e_ = ext(S_blk[:, 0], vm_, step_label, skip)
                if e_: out_["mises"] = e_
                e_ = ext(S_blk[:, 0], s1_, step_label, skip)  # max principal leaves the excluded regions out too, as von Mises and SF do
                if e_: out_["s1"] = e_
                y = su.get("material", {}).get("yield_MPa")
                if y:
                    sf_ = y / np.maximum(vm_, 1e-9)
                    e_ = ext(S_blk[:, 0], np.minimum(sf_, 10.0), step_label, skip, raw=sf_)
                    if e_: out_["sf"] = e_
            return out_
        def pack_fields(D_blk, S_blk, norm=None):  # norm: the scale to divide displacements by (a mode's picture scale), None = as is
            fl, w_extra = {}, {}
            if D_blk is not None:
                u3 = interp_at(D_blk, 3)
                mu3 = at_nodes(D_blk, mesh_used, 3)
                if norm is not None:
                    u3 = u3 / norm
                    mu3 = mu3 / norm
                fl.update(ux=u3[:, 0], uy=u3[:, 1], uz=u3[:, 2], umag=np.linalg.norm(u3, axis=1))
                w_extra["mesh_disp"] = gl(mu3)
            if S_blk is not None:
                vm_all, s1_all = _stress_inv(S_blk)
                vs = interp_at(np.column_stack([S_blk[:, 0], vm_all, s1_all]), 2)
                fl["mises"], fl["s1"] = vs[:, 0], vs[:, 1]
                y = su.get("material", {}).get("yield_MPa")
                if y: fl["sf"] = np.minimum(y / np.maximum(fl["mises"], 1e-9), 10.0)
            return {k_: gl(v_) for k_, v_ in fl.items()}, w_extra
        D, S = B.get("DISP", []), B.get("STRESS", [])
        if an != "static":  # mode shapes normalised to max |u| = 1; buckle's first block is the static preload (factor 0), never a mode
            fac = fac_100cl if fac_100cl is not None else [float(x) for x in re.findall(rb"^\s*100CL\s+\d+\s*(\S+)", open(frd, "rb").read(), re.M)]  # one header per DISP block: frequency (Hz) or buckling factor
            fac = fac if len(fac) == len(D) else [None] * len(D)
            pairs = list(zip(D, fac))
            if an == "buckle":  # drop only the preload block (factor exactly 0); a negative factor is a real mode (the reversed load), so Mode k stays bfk of the probe table
                pairs = [p_ for p_ in pairs if p_[1] != 0] if fac[0] is not None else pairs[1:] if len(pairs) > 1 else pairs
            pairs = [(d_, f_, k + 1) for k, (d_, f_) in enumerate(pairs)]  # (shape, factor, mode number) before any zero shape is dropped
            pairs = [p_ for p_ in pairs if np.abs(p_[0][:, 1:4]).max() > 0]
            nm_ = su.get("buckle" if an == "buckle" else "modes")
            if isinstance(nm_, int) and nm_ > 0: pairs = pairs[:nm_]
            modes = [d_ for d_, _, _ in pairs]
            bsf = f"{pd}/fea/{tag}/buckle_scale.json"  # engine.py scales the buckle step load (1e-3, or its rescale): frd 100CL factors are factor / scale
            bscale = (json.load(open(bsf, encoding="utf-8"))["scale"] if os.path.exists(bsf) else 1e-3) if an == "buckle" else 1.0
            lab = lambda mi: f"Mode {pairs[mi][2]}" + (f" ({'bf' if an == 'buckle' else 'f'} {pairs[mi][1] * bscale:.{4 if an == 'buckle' else 5}g}{'' if an == 'buckle' else ' Hz'})" if pairs[mi][1] is not None else "")  # Hz at 5 significant figures, as the engine log and report
            def mode_sc(d_):  # the picture's scale: the largest |u| over every node, so the legend peak is 1
                return max(np.linalg.norm(d_[:, 1:4], axis=1).max(), 1e-30)
            def mode_ext(d_, mi):
                sc_ = mode_sc(d_)
                return field_extremes(d_[:, :4] / np.array([1.0, sc_, sc_, sc_]), None, lab(mi), skip_u=empty_mask)  # a mode may live in a mating body: nothing is left out
            def mode_spr(d_):  # the engine's mode_local count (engine.mode_spread: every node over 10% of the peak), so the picture title and the engine log name one number
                u_ = np.linalg.norm(d_[:, 1:4], axis=1)
                return {"n": int((u_ > 0.1 * u_.max()).sum()) if u_.size and u_.max() > 0 else 0, "of": int(u_.size)}
            if modes:
                fields, wex = pack_fields(modes[0], None, norm=mode_sc(modes[0]))
                extra.update(mode=pairs[0][2], extremes=mode_ext(modes[0], 0), spread=mode_spr(modes[0]), **wex)
                if len(modes) > 1 and step is None:
                    extra["steps"] = [{"id": tag if mi == 0 else f"{tag}--mode-{mi + 1}", "label": lab(mi)} for mi in range(len(modes))]
                    for mi in range(1, len(modes)):
                        mf, mwex = pack_fields(modes[mi], None, norm=mode_sc(modes[mi]))
                        extra_files.append((f"{tag}--mode-{mi + 1}", mf, {"mode": pairs[mi][2], "steps": extra["steps"], "extremes": mode_ext(modes[mi], mi), "spread": mode_spr(modes[mi]), **mwex}))
        elif names:  # multi-step: requested step, else the one with the largest max von Mises on non-excluded nodes
            k_sel = names.index(step) if step in names else int(np.argmax([step_vm_max(x) for x in S[:len(names)]])) if S else 0
            S_sel = S[k_sel] if k_sel < len(S) else None
            fields, wex = pack_fields(D[k_sel] if k_sel < len(D) else None, S_sel)
            extra.update(step=names[k_sel], extremes=field_extremes(D[k_sel] if k_sel < len(D) else None, S_sel, names[k_sel]), **wex)
            if len(names) > 1 and step is None:
                step_list = []
                for si, sn in enumerate(names):
                    safe = re.sub(r"[^A-Za-z0-9_.-]+", "_", sn)
                    sid = tag if si == k_sel else f"{tag}--{safe}"
                    step_list.append({"id": sid, "label": sn})
                extra["steps"] = step_list
                for si, sn in enumerate(names):
                    if si == k_sel: continue
                    S_si = S[si] if si < len(S) else None
                    sf_, swex = pack_fields(D[si] if si < len(D) else None, S_si)
                    extra_files.append((step_list[si]["id"], sf_, {"step": sn, "steps": step_list, "extremes": field_extremes(D[si] if si < len(D) else None, S_si, sn), **swex}))
        else:
            S_0 = S[0] if S else None
            fields, wex = pack_fields(D[0] if D else None, S_0)
            extra.update(extremes=field_extremes(D[0] if D else None, S_0, None), **wex)
    def _load_node_sf(pre_key, jpath):
        if pre_key in pre:
            fk, raw_v = np.asarray(pre[pre_key][0], np.int64), np.asarray(pre[pre_key][1], float)
            cap_v = np.minimum(raw_v, 10.0)
        elif os.path.exists(jpath):
            d_ = json.load(open(jpath, encoding="utf-8"))
            fk = np.fromiter(map(int, d_.keys()), np.int64, len(d_))
            raw_v = np.fromiter(map(float, d_.values()), float, len(d_))
            cap_v = np.minimum(raw_v, 10.0)
        else:
            return None, None
        arr_ = np.full(N, 10.0, float)
        ok_ = (fk >= 0) & (fk < N)
        arr_[fk[ok_]] = cap_v[ok_]
        return gl(blend(arr_)), (ext(fk, cap_v, None, raw=raw_v) if len(fk) else None)
    fat_n, fe = _load_node_sf("fatigue", f"{pd}/fea/{tag}/fatigue.json")
    if fat_n is not None:  # capped at 10; a whole-history result, so every step's file carries it
        fields["fatigue_n"] = fat_n
        if fe:
            extra.setdefault("extremes", {})["fatigue_n"] = fe
            for _, ef, eex in extra_files:
                ef["fatigue_n"] = fat_n
                eex.setdefault("extremes", {})["fatigue_n"] = fe
    fdm_n, de = _load_node_sf("fdm", f"{pd}/fea/{tag}/fdm.json")  # layer (build-direction) SF from fdm.run, same shape as fatigue.json
    if fdm_n is not None:
        fields["fdm_n"] = fdm_n
        if de:
            extra.setdefault("extremes", {})["fdm_n"] = de
            for _, ef, eex in extra_files:
                ef["fdm_n"] = fdm_n
                eex.setdefault("extremes", {})["fdm_n"] = de
    is_ex = np.zeros(N, float)
    if len(ex_arr):
        valid_ex = ex_arr[(ex_arr >= 0) & (ex_arr < N)]
        is_ex[valid_ex] = 1.0
    excl = np.nonzero(blend(is_ex) >= 0.5)[0].tolist()
    is_u = np.zeros(N, float)  # deflection greys only the mating-body nodes it skipped (pics.py greys stress/SF with "excluded")
    if len(mate_ex): is_u[mate_ex[(mate_ex >= 0) & (mate_ex < N)]] = 1.0
    excl_u = np.nonzero(blend(is_u) >= 0.5)[0].tolist()
    base_out = {"tag": tag, "units": "mm, MPa", "vertices": np.round(V, 4).ravel().tolist(),
                "triangles": tri.ravel().tolist(), "face_ids": fid.tolist(), "excluded": excl, "excluded_umag": excl_u,
                **wire_base, **body_extra}
    def ranges_for(fl, ex):
        # vertex values are blends of FEA nodes, so their min/max stop short of the node peaks job_results reports;
        # stress and SF legends take the node extremes (the same numbers pics.py prints)
        r_ = {k_: [min(v_), max(v_)] for k_, v_ in fl.items()}
        for k_ in ("mises", "s1", "sf", "fatigue_n", "fdm_n"):  # fatigue too: its legend min is results.json fatigue n_min (excluded nodes left out), not a surface blend
            if k_ in r_ and ex and k_ in ex: r_[k_] = [ex[k_]["min"]["value"], ex[k_]["max"]["value"]]
        if "umag" in r_ and ex and "umag" in ex: r_["umag"] = [ex["umag"]["min"]["value"], ex["umag"]["max"]["value"]]  # the Part's node extremes, as the picture and the umax probe; a mode too (legend peak 1)
        return r_
    out = {**base_out, "fields": fields, "ranges": ranges_for(fields, extra.get("extremes")), **extra}
    os.makedirs(f"{pd}/viz", exist_ok=True)
    p = f"{pd}/viz/{tag}.json"
    open(p, "w", encoding="utf-8").write(json.dumps(out, separators=(",", ":")))  # dumps runs the C encoder, dump the Python one (4x slower, same text)
    for sid, ef, eex in extra_files:
        eo = {**base_out, "tag": sid, "fields": ef, "ranges": ranges_for(ef, eex.get("extremes")), **eex}
        open(f"{pd}/viz/{sid}.json", "w", encoding="utf-8").write(json.dumps(eo, separators=(",", ":")))
    print(f"viz {tag}: {len(V)} vertices, {len(tri)} triangles, {len(mesh_edges)} wire segs ({'cad' if cad_ok else 'fea'}), {os.path.getsize(p)} bytes")


if __name__ == "__main__":
    a = sys.argv[1:]
    st = a.pop(a.index("--step") + 1) if "--step" in a else None
    if "--step" in a: a.remove("--step")
    main(a[0], *(a[1:2]), step=st)
