"""Connection benchmarks (analytic targets only): runs parts/conn-*/ through engine.py natively, each in a fresh temp copy, and checks
results.json against closed forms. Usage (from the repository folder): pixi run python tests/test_connections.py [conn-bonded-01 conn-shaft-01 conn-contact-01 conn-bolt-01 conn-bearing-01 smoke-pin-k smoke-kin]"""
import json, math, os, shutil, subprocess, sys, tempfile
import testkit

APP = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fails = 0

def run(part):
    tmp = tempfile.mkdtemp(prefix="conn-")
    try:
        base, edit = SMOKE.get(part, (part, None))
        shutil.copytree(os.path.join(APP, "parts", base), os.path.join(tmp, part))
        if edit:
            p = os.path.join(tmp, part, "setup.json"); su = json.load(open(p)); edit(su); json.dump(su, open(p, "w"))
        r = testkit.run("engine.py", os.path.join(tmp, part))
        res = json.load(open(os.path.join(tmp, part, "results.json"))) if os.path.exists(os.path.join(tmp, part, "results.json")) else None
        return r, res
    finally: shutil.rmtree(tmp, ignore_errors=True)

def chk(label, v, target, tol_pct):
    global fails
    err = 100 * (v / target - 1); ok = abs(err) <= tol_pct; fails += not ok
    print(f"  {label}: {v:.6g} vs {target:.6g} ({err:+.3f}%, limit {tol_pct}%) {'PASS' if ok else 'FAIL'}")

def cond(label, ok, note=""):
    global fails
    fails += not ok; print(f"  {label}: {note} {'PASS' if ok else 'FAIL'}")

def bonded(res):  # cantilever split at mid-length and tied: tip deflection F L^3 / 3 E I
    chk("tip_uz", res["levels"]["fine"]["probes"]["tip_uz"], -500 * 100**3 / (3 * 200000 * 20 * 10**3 / 12), 3)

def shaft(res):  # F/2 at each bearing, torque reaction T, twist T L / (G J)
    c = res["levels"]["fine"]["connections"]; G = 200000 / 2.6; J = math.pi * 10**4 / 2
    chk("bearing1 reaction z", c["bearing1"]["bend"]["force"][2], 500, 1); chk("bearing2 reaction z", c["bearing2"]["bend"]["force"][2], 500, 1)
    chk("torque reaction Mx (opposes T)", -c["torque_reaction"]["torque"]["moment"][0], 1e5, 1)
    chk("twist (rot x of the x=200 coupling)", c["torque_load"]["torque"]["rot"][0], 1e5 * 200 / (G * J), 5)

def contact(res):  # top displacement p (h1/E1 + h2/E2), contact force p A
    chk("top_uz", res["levels"]["fine"]["probes"]["top_uz"], -10 * (10 / 200000 + 10 / 70000), 2)
    chk("contact normal force", res["levels"]["fine"]["connections"]["INTERFACE"]["static"]["normal_N"], 10 * 400, 1)

def bolt(res):  # preload P, separating 0.3 P, shear 0.5 mu P
    c, st, P, mu = res["levels"]["fine"]["connections"], res["levels"]["fine"]["steps"], 10000, 0.2; b, p = c["M8"], c["PLATES"]
    chk("preload: bolt axial", b["preload"]["axial_N"], P, 1); chk("preload: plate contact force", p["preload"]["normal_N"], P, 2)
    F = 0.3 * P; ax, nn = b["separate"]["axial_N"], p["separate"]["normal_N"]
    cond("separate: bolt axial between P and P + F", P * 0.995 <= ax <= (P + F) * 1.005, f"{ax:.6g}"); cond("separate: joint closed", nn > 0, f"contact {nn:.6g}")
    chk("separate: bolt - contact = F", ax - nn, F, 2)
    slip = st["shear"]["slip_upper"] - st["shear"]["slip_lower"]; el = st["shear"]["end_ux"]  # elastic scale: the end deflection of the sheared upper plate (the lower plate is fixed at x = 0)
    cond("shear: stick (relative displacement of the plates near the bolt < 10% of the elastic end deflection)", abs(slip) < 0.1 * abs(el), f"slip {slip:.3g} mm, end deflection {el:.3g} mm")
    cond("shear: bolt axial stays near P", abs(b["shear"]["axial_N"] / P - 1) < 0.05, f"{b['shear']['axial_N']:.6g}")
    chk("shear: contact shear_N = 1000", p["shear"]["shear_N"], 1000, 2)

def pin_k(res):  # bushing between the two blocks of conn-contact-01: pin force p A, and the top moves p (h1/E1 + h2/E2) + p A / k further
    chk("bushing force z (on the lower block)", res["levels"]["fine"]["connections"]["BUSH"]["static"]["force"][2], -4000, 1)
    chk("top_uz", res["levels"]["fine"]["probes"]["top_uz"], -(10 * (10 / 200000 + 10 / 70000) + 4000 / 1e5), 1)

def kin(res):  # conn-shaft-01 with kinematic (rigid) couplings at both ends: torque reaction T, twist T L / (G J)
    c = res["levels"]["fine"]["connections"]; G = 200000 / 2.6; J = math.pi * 10**4 / 2
    chk("torque reaction Mx", -c["torque_reaction"]["torque"]["moment"][0], 1e5, 1); chk("twist", c["torque_load"]["torque"]["rot"][0], 1e5 * 200 / (G * J), 5)

def _pin_k(s):
    s["connections"] = [{"name": "BUSH", "type": "pin", "a": "LOWER_FACE", "b": "UPPER_FACE", "dofs": [1, 2, 3], "k_N_per_mm": 1e5}]; del s["checks"]
def _kin(s):
    s["bcs"][2] = {"name": "torque_reaction", "region": "END0", "dofs": [4], "coupling": "kinematic"}; s["steps"][1]["loads"][0]["coupling"] = "kinematic"
def _off(s):  # remote force + moment applied at a point off the region centroid (y = 10, My = 2e4): reactions must balance exactly
    s["steps"][0]["loads"][0].update(at=[100, 10, 0], moment=[0, 20000, 0]); del s["steps"][1]
def off(res):  # applied: Fz -1000 at (100,10,0), My 2e4; bearings at x = 20 (z1) and x = 180 (z2); Mx reaction on END0 = +ry*1000
    c = res["levels"]["fine"]["connections"]; z1, z2 = c["bearing1"]["bend"]["force"][2], c["bearing2"]["bend"]["force"][2]
    chk("sum Fz reactions", z1 + z2, 1000, 0.5); chk("My balance 20 z1 + 180 z2", 20 * z1 + 180 * z2, 120000, 1)
    chk("torque reaction Mx", c["torque_reaction"]["bend"]["moment"][0], 10000, 1)
    cond("sum Fy, Fx reactions ~ 0", abs(c["bearing1"]["bend"]["force"][1] + c["bearing2"]["bend"]["force"][1]) < 5 and abs(c["bearing1"]["bend"]["force"][0]) < 5, "")
def bearing(res):  # OD bearing load F on a ring: surface radial stress at the loaded centreline -F/(D L), support reaction F
    f = res["levels"]["fine"]
    chk("syy at the loaded centreline", f["probes"]["syy_top"], -10000 / (88.9 * 12), 5)
    chk("support reaction y", next(iter(f["connections"]["hold"].values()))["force"][1], 10000, 0.5)

def _fb_load(s):  # force UPPER finer so equilibrium contact free body is UPPER, which carries distributed +3000 N and rigid-body force +1000 N
    s["mating_parts"][0]["mesh_scale"] = 0.8
def fb_load(res):
    c = res["levels"]["fine"]["connections"]; p = c["PLATES"]
    cond("fb_load uses on_body=UPPER", p["preload"].get("on_body") == "UPPER", f"on_body={p['preload'].get('on_body')}")
    bolt(res)

SMOKE = {"smoke-off": ("conn-shaft-01", _off), "smoke-pin-k": ("conn-contact-01", _pin_k), "smoke-kin": ("conn-shaft-01", _kin), "smoke-fb-load": ("conn-bolt-01", _fb_load)}  # derived setups, not stored in parts/
CASES = {"conn-bonded-01": bonded, "conn-shaft-01": shaft, "conn-contact-01": contact, "conn-bolt-01": bolt, "conn-bearing-01": bearing, "smoke-pin-k": pin_k, "smoke-kin": kin, "smoke-off": off, "smoke-fb-load": fb_load}
def pin_couple():  # no solver: a pin tie between node groups with offset centroids must put no net force or moment on the model (constraint force lam * c on each term)
    sys.path.insert(0, APP); import numpy as np, connections
    X = np.random.default_rng(1).uniform(-5, 5, (10, 3)); X[7:] += [0, 30, 4]; ids = np.arange(1, 11); row = lambda n: np.asarray(n) - 1
    cx = connections.Conn(ids, X, np.arange(1, 11)[None], row); ma, mb = np.isin(ids, [1, 5, 6]), np.isin(ids, [8, 9, 10])  # < 3 corners each: equal weights, no faces
    for k in (None, 1e5):
        cx.lines = []; cx.pin("P", ma, mb, [1, 2, 3], k); eqs, i = [], 0
        while i < len(cx.lines):
            if cx.lines[i] != "*EQUATION": i += 1; continue
            n = int(cx.lines[i + 1]); r_ = -(-n // 4); eqs.append(np.array([float(x) for l in cx.lines[i + 2:i + 2 + r_] for x in l.split(",")]).reshape(-1, 3)); i += 2 + r_
        ext = {int(a): X[row(int(a))] if int(a) <= 10 else cx.extra[int(a) - 11][1] for e in eqs for a in e[:, 0]}  # reference nodes A, B sit where pin() put them
        F, M = np.zeros(3), np.zeros(3)
        for e in eqs if k is None else []:
            for n, d, c in e: f = c * np.eye(3)[int(d) - 1]; F += f; M += np.cross(ext[int(n)], f)
        if k is not None: M = np.cross(ext[int(eqs[0][0, 0])] - ext[int(eqs[1][0, 0])], [1, 0, 0])  # spring A-B carries a force only: A and B must coincide
        cond(f"pin tie (k={k}) carries no spurious couple", np.linalg.norm(F) < 1e-6 and np.linalg.norm(M) < 1e-6, f"F {F.round(9)}, M {M.round(6)}")

def tet_body(pts, tris, apex, off=0):  # tri6 surface triangles + one interior apex -> C3D10 tets
    import numpy as np
    P, em = [list(p) for p in pts] + [list(apex)], {}; ap = len(pts) + 1
    def md(u, v):
        k = (min(u, v), max(u, v))
        if k not in em: em[k] = len(P) + 1; P.append((0.5 * (np.array(P[u - 1]) + np.array(P[v - 1]))).tolist())
        return em[k]
    return P, [[a+1+off, b+1+off, c+1+off, ap+off, md(a+1, b+1)+off, md(b+1, c+1)+off, md(a+1, c+1)+off, md(a+1, ap)+off, md(c+1, ap)+off, md(b+1, ap)+off] for a, b, c in tris]

def weights_partial():  # no solver: partial faces cut by a region boundary must count without pulling in perpendicular adjacent walls
    sys.path.insert(0, APP); import numpy as np, connections
    def mk(pts, tris):
        P, tets = tet_body(pts, tris, [0.0, 0.0, -999.0])
        X = np.array(P, float); u = np.arange(1, len(X) + 1, dtype=np.int64)
        return connections.Conn(u, X, np.array(tets, dtype=np.int64), lambda a: np.searchsorted(u, a)), X
    # 1) coarse 4-band strip y in [-15, 15], split at y=+-0.5 (true arm 15.5; all-3-corners only drops the inner band and gives 22.5)
    pts = [[x, y, 0.0] for y in (-15.0, -7.5, 0.0, 7.5, 15.0) for x in (0.0, 10.0, 20.0)]
    tris = [t for j in range(4) for i in range(2) for t in ((j*3+i, j*3+i+1, (j+1)*3+i+1), (j*3+i, (j+1)*3+i+1, (j+1)*3+i))]
    cx, X = mk(pts, tris); z0 = np.abs(X[:, 2]) < 1e-6
    mL, mR = z0 & (X[:, 1] >= -15.1) & (X[:, 1] <= -0.5), z0 & (X[:, 1] >= 0.5) & (X[:, 1] <= 15.1)
    iL, _, cL = cx.weights(mL); iR, _, cR = cx.weights(mR); arm = cR[1] - cL[1]
    cond("weights partial faces reduce coarse centroid bias", abs(arm - 15.5) < 1.5 and mL[cx.row(iL)].all() and mR[cx.row(iR)].all(), f"arm {arm:.2f} vs 15.50")
    # 2) flat face z=0 [0,40]x[0,20] with asymmetric perpendicular walls (height 30 at x=0, height 5 at x=40): centroid x must stay 20.0
    pts2 = [[x, y, 0.0] for x in (0.0, 10.0, 20.0, 30.0, 40.0) for y in (0.0, 10.0, 20.0)] + [[0.0, y, 30.0] for y in (0.0, 10.0, 20.0)] + [[40.0, y, 5.0] for y in (0.0, 10.0, 20.0)]
    tris2 = [t for ix in range(4) for iy in range(2) for t in ((ix*3+iy, (ix+1)*3+iy, (ix+1)*3+iy+1), (ix*3+iy, (ix+1)*3+iy+1, ix*3+iy+1))]
    tris2 += [t for iy in range(2) for t in ((iy, iy+1, 15+iy+1), (iy, 15+iy+1, 15+iy), (12+iy, 12+iy+1, 18+iy+1), (12+iy, 18+iy+1, 18+iy))]
    cx2, X2 = mk(pts2, tris2); _, _, c2 = cx2.weights(np.abs(X2[:, 2]) < 1e-6)
    cond("weights ignores perpendicular adjacent walls", abs(c2[0] - 20.0) < 1e-9, f"x {c2[0]:.6f} vs 20.0")

def contact_swap():  # no solver: contact normal_N must stay positive in compression even when sides() swaps a and b (b finer than a)
    sys.path.insert(0, APP); import numpy as np, connections
    pA, tA = tet_body([[0, 0, 0], [10, 0, 0], [0, 10, 0]], [(0, 1, 2)], [0, 0, 10], 0)
    pB, tB = tet_body([[0, 0, 0], [5, 0, 0], [10, 0, 0], [0, 10, 0]], [(0, 1, 3), (1, 2, 3)], [0, 0, -10], len(pA))
    X = np.array(pA + pB, float); u = np.arange(1, len(X) + 1, dtype=np.int64)
    cx = connections.Conn(u, X, np.array(tA + tB, dtype=np.int64), lambda a: np.searchsorted(u, a))
    ma = (u <= len(pA)) & (np.abs(X[:, 2]) < 1e-6); mb = (u > len(pA)) & (np.abs(X[:, 2]) < 1e-6)  # B is finer (area 25 vs 50), so sides(ma, mb) swaps
    cx.contact("SW", ma, mb, 1e5, 0.0, 1e3, "A", "B")
    it = cx.items[-1]; cond("contact swap tracks slave/master bodies", it["sb"] == "B" and it["mb"] == "A", f"sb={it['sb']} mb={it['mb']}")
    dat = {("total", "BODY_A"): [(1.0, [[0.0, 0.0, -1000.0]])], ("total", "BODY_B"): [(1.0, [[0.0, 0.0, 1000.0]])]}
    for fb in ("A", "B"):
        it["fb"] = fb; r = connections.collect(cx, dat, ["static"], X, cx.row)["SW"]["static"]
        cond(f"contact swapped normal_N > 0 on free body {fb} (no appl double-count)", abs(r["normal_N"] - 1000.0) < 1e-6, f"normal_N={r['normal_N']:.3f}")
    dat = {("total", "BODY_A"): [(1.0, [[-500.0, 0.0, -1000.0]])], ("total", "BODY_B"): [(1.0, [[500.0, 0.0, 1000.0]])]}  # tilted force on a frictionless pair: all of it is normal, no mesh-dependent shear (loop-21)
    for fb in ("A", "B"):
        it["fb"] = fb; r = connections.collect(cx, dat, ["static"], X, cx.row)["SW"]["static"]
        cond(f"frictionless contact reports no shear on free body {fb}", abs(abs(r["normal_N"]) - 1118.034) < 1e-3 and r["shear_N"] == 0.0, f"normal_N={r['normal_N']:.3f} shear_N={r['shear_N']:.3f}")

def error_names():  # no solver: sides() and equation() ValueError messages must name the connection/support/pin and region/dof
    sys.path.insert(0, APP); import numpy as np, connections
    X = np.array([[0,0,0],[10,0,0],[0,10,0],[0,0,10],[5,0,0],[5,5,0],[0,5,0],[0,0,5],[0,5,5],[5,0,5]], float)
    u = np.arange(1, 11, dtype=np.int64); conn = np.arange(1, 11, dtype=np.int64)[None]
    cx = connections.Conn(u, X, conn, lambda a: np.searchsorted(u, a))
    m_ok = np.abs(X[:, 2]) < 1e-6; m_empty = np.zeros(len(u), bool)
    for label, fn, want in (
        ("tie empty side a", lambda: cx.tie("PL_COV_BOND", m_empty, m_ok, 0.05, "PL_FACE", "COV_FACE"), ("PL_COV_BOND", "a", "PL_FACE")),
        ("contact empty side b", lambda: cx.contact("C1", m_ok, m_empty, 1e5, 0.0, 1e3, "A", "B", "FA", "FB"), ("C1", "b", "FB")),
    ):
        try: fn(); msg = ""
        except ValueError as ex: msg = str(ex)
        cond(f"sides error names ({label})", all(w in msg for w in want), msg)
    cx.block(m_ok, (1, 2, 3))
    for label, fn, want in (
        ("support blocked", lambda: cx.support("BRG_A", m_ok, [1, 2], None, "distributing"), ("BRG_A", "dof 1")),
        ("pin blocked", lambda: cx.pin("PIN_Z", m_ok, m_ok, [3], None), ("PIN_Z", "dof 3")),
    ):
        try: fn(); msg = ""
        except ValueError as ex: msg = str(ex)
        cond(f"equation error names ({label})", all(w in msg for w in want), msg)
    cx2 = connections.Conn(u, X, conn, lambda a: np.searchsorted(u, a)); cx2.tie("T_ONE", m_ok, m_ok, 0.05)
    try: cx2.tie("T_TWO", m_ok, m_ok, 0.05); msg = ""
    except ValueError as ex: msg = str(ex)
    cond("two ties on one slave node name both", "T_ONE" in msg and "T_TWO" in msg, msg)
    cx3 = connections.Conn(u, X, conn, lambda a: np.searchsorted(u, a)); cx3.remote("BUCKET", m_ok, [0, 0, 0], "distributing", range(1, 7)); cx3.remote("BUCKET", m_ok, [0, 0, 0], "distributing", range(1, 7))
    try: cx3.remote("BUCKET", m_ok, [0, 50, 0], "distributing", range(1, 7)); msg = ""
    except ValueError as ex: msg = str(ex)
    cond("remote name reused with another 'at' is refused (loop-15)", "BUCKET" in msg and "'at'" in msg, msg)

def eqsq_dense():  # no solver: a distributing support on n nodes writes n-term equations; Conn.eqsq feeds engine's memory estimate
    sys.path.insert(0, APP); import numpy as np, connections
    X = np.array([[i, j, 0] for i in range(6) for j in range(6)], float)
    u = np.arange(1, 37, dtype=np.int64); conn = u[None]
    cx = connections.Conn(u, X, conn, lambda a: np.searchsorted(u, a))
    for d in (1, 2, 3): cx.equation([(int(n), d, 1.0 / 36) for n in u])
    cond("eqsq counts squared equation terms (3 eq of 36 terms)", cx.eqsq == 3 * 36 ** 2, f"eqsq={cx.eqsq}")

def dep_spread():  # no solver: big equations (>= 300 terms) put their dependent dofs on nodes in different elements (ccx assembly time); if no such node is left the old pick is kept
    sys.path.insert(0, APP); import numpy as np, connections
    u = np.arange(1, 401, dtype=np.int64); X = np.array([[i, 0, 0] for i in range(400)], float); row = lambda a: np.searchsorted(u, a)
    cx = connections.Conn(u, X, u.reshape(40, 10), row)
    for d in (1, 2, 3): cx.equation([(int(n), d, 1.0 / 400) for n in u])
    cond("big equations use dependent nodes in different elements", len({(n - 1) // 10 for n, _ in cx.dep}) == 3, f"dep={sorted(cx.dep)}")
    cx = connections.Conn(u, X, u[None], row)  # one element holds every node: nothing is far, the largest free term is used
    for d in (1, 2, 3): cx.equation([(int(n), d, 1.0 / 400) for n in u])
    cond("big equations fall back to the largest free term", sorted(cx.dep) == [(1, 1), (1, 2), (1, 3)], f"dep={sorted(cx.dep)}")

def contact_curved():  # no solver: pressure on a small patch of a curved slave surface; the normal/shear split must follow the patch, not the whole-surface mean normal (loop-21 roller on a lobe)
    sys.path.insert(0, APP); import numpy as np, connections, tempfile
    def arc(n_th, n_z, off):  # cylinder R=40 about the z axis, theta -60..60 deg; surface tris + one apex on the axis -> C3D10 tets (tri6 midsides at chord midpoints)
        th = np.radians(np.linspace(-60, 60, n_th + 1)); zs = np.linspace(0, 10, n_z + 1)
        pts = [[40 * math.cos(t), 40 * math.sin(t), z] for z in zs for t in th]; nx = n_th + 1
        tris = [t for j in range(n_z) for i in range(n_th) for t in ((j*nx+i, j*nx+i+1, (j+1)*nx+i+1), (j*nx+i, (j+1)*nx+i+1, (j+1)*nx+i))]
        P, em = [list(p) for p in pts] + [[0.0, 0.0, 5.0]], {}; ap = len(pts) + 1
        def md(u, v):
            k = (min(u, v), max(u, v))
            if k not in em: em[k] = len(P) + 1; P.append((0.5 * (np.array(P[u - 1]) + np.array(P[v - 1]))).tolist())
            return em[k]
        return P, [[a+1+off, b+1+off, c+1+off, ap+off, md(a+1, b+1)+off, md(b+1, c+1)+off, md(a+1, c+1)+off, md(a+1, ap)+off, md(b+1, ap)+off, md(c+1, ap)+off] for a, b, c in tris]
    pS, tS = arc(24, 2, 0); pM, tM = arc(12, 1, len(pS))
    X = np.array(pS + pM, float); u = np.arange(1, len(X) + 1, dtype=np.int64); r = np.hypot(X[:, 0], X[:, 1])
    cx = connections.Conn(u, X, np.array(tS + tM, dtype=np.int64), lambda a: np.searchsorted(u, a))
    ms, mm = (u <= len(pS)) & (r > 30), (u > len(pS)) & (r > 30)
    cx.contact("CV", ms, mm, 1e5, 0.2, 1e3, "S", "M"); it = cx.items[-1]; n_whole = it["n_out"]
    X2 = X.copy(); X2[r > 30, :2] *= (40 / r[r > 30])[:, None]  # midside nodes on the true cylinder, as gmsh places them: coincident radii, but the slave nodes sit up to the facet sag off the master faces (loop-18 stop pin in its seat)
    mk = lambda: connections.Conn(u, X2, np.array(tS + tM, dtype=np.int64), lambda a: np.searchsorted(u, a)); c2, c3 = mk(), mk()
    c2.contact("CV", ms, mm, 1e5, 0.0, 1e3, "S", "M"); c3.contact("CV", ms, mm, 1e5, 0.0, 1e3, "S", "M", adjust=False); pair = lambda c: next(l for l in c.lines if l.startswith("*CONTACT PAIR"))
    cond("contact on coincident curved faces starts the slave nodes in touch (ADJUST node set)", pair(c2).endswith("ADJUST=CA_CV") and 0 < len(c2.sets["CA_CV"]) <= int(ms.sum()) and any("CV" in n for n in c2.notes), f"{pair(c2)} n={len(c2.sets.get('CA_CV', []))}")
    cond("contact adjust is off for flat facets and with adjust=False", "ADJUST" not in pair(cx) and "ADJUST" not in pair(c3) and "CA_CV" not in c3.sets, f"{pair(cx)} | {pair(c3)}")
    th = np.degrees(np.arctan2(X[:, 1], X[:, 0])); patch = (u <= len(pS)) & (r > 30) & (th >= 10 - 1e-6) & (th <= 30 + 1e-6)  # pressure 10 MPa on theta 10..30 deg, centred at 20 deg
    cs = {int(n): [10.0 if patch[i] else 0.0, 0.0, 0.0] for i, n in enumerate(u) if u[i] <= len(pS)}
    n20 = np.array([math.cos(math.radians(20)), math.sin(math.radians(20)), 0.0]); mag = 1000.0
    dat = {("total", "BODY_S"): [(1.0, [list(mag * n20)])], ("cstr", ""): [(1.0, cs)]}  # RF total = -F; F = -mag n20 is the compressive force of the patch on the slave body
    it["fb"] = "S"; r1 = connections.collect(cx, dat, ["static"], X, cx.row)["CV"]["static"]; ne = connections.eff_normal(it, cs)
    del dat[("cstr", "")]; r0 = connections.collect(cx, dat, ["static"], X, cx.row)["CV"]["static"]  # no pressures: the old whole-surface mean normal
    cond(f"contact curved: pressure-weighted split leaves shear {r1['shear_N']:.2f} N of {mag:g} (whole-surface mean normal {r0['shear_N']:.1f} N); n_eff {np.degrees(np.arctan2(ne[1], ne[0])):.2f} deg vs patch 20, mean {np.degrees(np.arctan2(*n_whole[1::-1])):.2f}",
         r1["shear_N"] < 0.01 * mag and abs(r1["normal_N"] - mag) < 0.01 * mag and r0["shear_N"] > 0.2 * mag, f"normal_N {r1['normal_N']:.2f}")
    txt = " contact stress (slave node,press,tang1,tang2) for all contact elements and time 0.1000000E+01\n\n         2  5.109734E+00 -1.268107E-07  3.222013E-08\n         4  3.152041E+01  1.249058E-06  1.622537E+00\n\n total force (fx,fy,fz) for set BODY_PART and time  0.1000000E+01\n\n       -2.015640E+02 -2.015425E+02  4.000015E+03\n"  # copied from a ccx 2.20 job.dat (conn-contact-01 coarse, friction 0.2)
    f = tempfile.NamedTemporaryFile("w", suffix=".dat", delete=False); f.write(txt); f.close(); d = connections.read_dat(f.name); os.unlink(f.name)
    cond("read_dat parses the *CONTACT PRINT CSTR block", d[("cstr", "")][0][1] == {2: [5.109734, -1.268107e-07, 3.222013e-08], 4: [31.52041, 1.249058e-06, 1.622537]} and d[("total", "BODY_PART")][0][1][0][2] == 4000.015, str(d.get(("cstr", ""))))

def tie_ring():  # no solver: a plate tied onto a larger floor whose master mask stops short of the slave perimeter, and a plate overhanging the floor edge (loop-22 TRAYBOND)
    sys.path.insert(0, APP); import numpy as np, connections
    def grid(x0, x1, y0, y1, h, z):
        xs, ys = np.arange(x0, x1 + 1e-9, h), np.arange(y0, y1 + 1e-9, h); nx = len(xs)
        pts = [[x, y, z] for y in ys for x in xs]; tris = [t for j in range(len(ys) - 1) for i in range(nx - 1) for t in ((j*nx+i, j*nx+i+1, (j+1)*nx+i+1), (j*nx+i, (j+1)*nx+i+1, (j+1)*nx+i))]
        return pts, tris, [(x0 + x1) / 2, (y0 + y1) / 2]
    def run_case(label, slave, zs, mask_half, expect_in_floor):
        fp, ft, _ = grid(-20, 20, -20, 20, 5.0, 0.0); pF, tF = tet_body(fp, ft, [0, 0, -10], 0)  # floor 40 x 40, cells 5
        sp, st, c = slave; pS, tS = tet_body([[x, y, zs] for x, y, _ in sp], st, [c[0], c[1], zs + 10], len(pF))
        X = np.array(pF + pS, float); u = np.arange(1, len(X) + 1, dtype=np.int64); conn = np.array(tF + tS, dtype=np.int64)
        mF = (u <= len(pF)) & (np.abs(X[:, 2]) < 1e-6) & (np.abs(X[:, 0]) <= mask_half) & (np.abs(X[:, 1]) <= mask_half)  # master region = a patch only
        mS = (u > len(pF)) & (np.abs(X[:, 2] - zs) < 1e-6)
        cx = connections.Conn(u, X, conn, lambda a: np.searchsorted(u, a)); sw = cx.sides(mS, mF)
        s, M = sw; fs = cx.faces(s); ids = np.unique(np.concatenate([cx.bc3[fs].ravel(), cx.bm3[fs].ravel()]))
        before = int((~cx.cover(ids, cx.faces(M))[1]).sum())  # slave nodes with no master face under them before the ring
        cx.tie("TR", mS, mF, 0.05, "plate", "floor"); name, sn, tol = cx.ties[-1]; keep = np.array(sorted(sn))
        P = X[cx.row(keep)]; inside = (np.abs(P[:, 0]) <= 20 + 1e-9) & (np.abs(P[:, 1]) <= 20 + 1e-9) & (np.abs(P[:, 2]) <= tol + 1e-9)  # every kept node is over the real floor surface within tol
        cond(f"tie ring {label}: kept slave nodes all project onto the floor within tol ({before} uncovered before the ring, {len(ids) - len(keep)} left out, {len(keep)} kept)",
             inside.all() == expect_in_floor and len(ids) - len(keep) == int((np.maximum(abs(X[cx.row(ids), 0]), abs(X[cx.row(ids), 1])) > 20.05).sum()) and any("one element ring" in n for n in cx.notes), f"notes={cx.notes}")
    run_case("patch master mask", grid(-7.5, 7.5, -7.5, 7.5, 2.5, 0.0), 0.0, 5.0, True)  # slave plate wider than the 10 x 10 master patch: ring covers it
    run_case("overhanging plate", grid(-25, -10, -5, 5, 2.5, 0.0), 0.0, 20.0, True)  # x = -25 .. -20 is off the floor: those nodes must be left out, none else
    run_case("lifted plate keeps real gaps", grid(-7.5, 7.5, -7.5, 7.5, 2.5, 1.0), 1.0, 5.0, False)  # 1 mm above the floor: projects inside, farther than tol, so it stays and ccx still warns

def tie_gap():  # no solver: slave nodes 0.04 off the master facets (chordal curved interface) must raise tol_mm so ccx ties them (loop-18)
    sys.path.insert(0, APP); import numpy as np, connections
    pA, tA = tet_body([[0, 0, 0], [10, 0, 0], [0, 10, 0]], [(0, 1, 2)], [0, 0, 10], 0)
    pB, tB = tet_body([[0, 0, .04], [5, 0, .04], [10, 0, .04], [0, 10, .04]], [(0, 1, 3), (1, 2, 3)], [0, 0, -10], len(pA))
    X = np.array(pA + pB, float); u = np.arange(1, len(X) + 1, dtype=np.int64)
    cx = connections.Conn(u, X, np.array(tA + tB, dtype=np.int64), lambda a: np.searchsorted(u, a))
    ma = (u <= len(pA)) & (np.abs(X[:, 2]) < 1e-6); mb = (u > len(pA)) & (np.abs(X[:, 2] - .04) < 1e-6)
    cx.tie("TG", ma, mb, 0.01, "A", "B"); tol = cx.ties[-1][2]
    cond("tie raises tol_mm to cover a 0.04 mm slave-master gap", 0.04 <= tol <= 0.06 and any("TG" in n for n in cx.notes), f"tol={tol:g} notes={cx.notes}")
    cx2 = connections.Conn(u, X, np.array(tA + tB, dtype=np.int64), lambda a: np.searchsorted(u, a)); cx2.tie("TG", ma, mb, 0.2, "A", "B")
    cond("tie keeps a tol_mm that already covers the gap", cx2.ties[-1][2] == 0.2 and not any("raised" in n for n in cx2.notes), f"tol={cx2.ties[-1][2]:g}")

def patch_ratio():  # no solver: connections.patches on 4 slave faces in a row (midside ids 1..12): pressure on every midside = resolved (1), on one midside per face = a single node row (0); a light step (< 10% of the largest force) is not judged
    sys.path.insert(0, APP); import types, numpy as np, connections
    it = dict(name="C", type="contact", mids=np.arange(1, 13).reshape(4, 3), A=np.ones(4)); Xp = np.c_[np.arange(12.0), np.zeros(12), np.zeros(12)]
    cx = types.SimpleNamespace(items=[it], X=Xp, row=lambda a: np.asarray(a) - 1)
    full, row1 = {n: [1.0] for n in range(1, 13)}, {n: [1.0] for n in (1, 4, 7, 10)}
    p = connections.patches(cx, {("cstr", ""): [(1.0, full)]}, ["s"])[0]; cond("contact patch with every midside node in contact has ratio 1", p["ratio"] == 1.0, p)
    p = connections.patches(cx, {("cstr", ""): [(1.0, row1)]}, ["s"])[0]; cond("contact patch of one node row has ratio 0 and the box of those nodes", p["ratio"] == 0.0 and p["box"] == [[0, 0, 0], [9, 0, 0]], p)
    p = connections.patches(cx, {("cstr", ""): [(1.0, full), (2.0, {1: [0.01]})]}, ["a", "b"])[0]; cond("a step with under 10% of the largest contact force is not judged", p["ratio"] == 1.0 and p["step"] == "a", p)
if not sys.argv[1:]: pin_couple(); weights_partial(); contact_swap(); tie_gap(); tie_ring(); contact_curved(); patch_ratio(); error_names(); eqsq_dense(); dep_spread()
# conn-bearing-01 runs past the 60 min run limit on the stock CalculiX 2.24 (SPOOLES) solver, so it is skipped unless
# RATCHET_TEST_SLOW=1 (or it is named on the command line); re-enable it once the fast solver ships
SLOW = set() if os.environ.get("RATCHET_TEST_SLOW") else {"conn-bearing-01"}
for part in sys.argv[1:] or [c for c in CASES if c not in SLOW]:
    r, res = run(part)
    print(f"{part}: exit {r.returncode}")
    if res is None: print(r.stdout[-800:], r.stderr[-400:]); fails += 1; continue
    try: CASES[part](res)
    except (KeyError, TypeError, IndexError) as ex: print(f"  FAIL: results.json lacks {ex!r}"); fails += 1
sys.exit(1 if fails else 0)
