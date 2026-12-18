"""Connections for engine.py: surfaces, distributing couplings written as *EQUATION, rigid (kinematic) couplings, ties, penalty contact,
preloaded bolts, pins/bushings, and the reading of their results from job.dat. Verified keywords (CalculiX 2.20): *EQUATION (first term =
dependent dof; it must carry no SPC and no other MPC), *RIGID BODY with REF/ROT NODE (BCs and RF on both work), *TIE with element-face
surfaces, *SURFACE INTERACTION + LINEAR *SURFACE BEHAVIOR + *FRICTION + *CONTACT PAIR, *SECTION PRINT SOF/SOM/SOAREA (net force, normal and shear through a surface), SPRINGA / SPRING2 (the *SPRING
constant needs a decimal point), *BOUNDARY, FIXED. ccx's own *DISTRIBUTING makes the reference node dependent (BCs on it are ignored), so a
distributing coupling is a weighted-average *EQUATION: translations hold the area-weighted mean displacement, rotations the least-squares rigid
rotation of the region about `at`. Reactions of such a coupling = sum of the RF of the region nodes. Units mm, N, MPa."""
import re, math
from collections import Counter
import oskit  # first: puts the environment's DLL folders on PATH, or numpy's BLAS/LAPACK dies (oskit.fix_dll_path)
import numpy as np

FACES = ((0, 1, 2), (0, 3, 1), (1, 3, 2), (2, 3, 0))  # C3D10 face k = 1..4 by corner nodes (same as engine.py)
OPP = (3, 2, 0, 1)  # corner opposite to face k
MID = {(0, 1): 4, (1, 2): 5, (0, 2): 6, (0, 3): 7, (2, 3): 8, (1, 3): 9}
FMID = np.array([[MID[tuple(sorted((f[i], f[j])))] for i, j in ((0, 1), (1, 2), (0, 2))] for f in FACES])  # 3 midside columns per C3D10 face
PRE = "preload"
f6 = lambda x: f"{x:.8e}"  # *SPRING and friends need a decimal point in every number


def step_names(su):  # step names as the job writes them: a bolt adds a first step `preload` (static only)
    n = [s["name"] for s in su.get("steps", [])]
    if su.get("analysis", "static") == "static" and any(c.get("type") == "bolt" for c in su.get("connections", [])): n = [PRE] + (n or ["static"])
    return n


def _unique_faces_3(F):  # boundary face indices (faces appearing once): bit-packed int64 when node ids fit in 21 bits, else axis=0
    Fs = np.sort(F, axis=1).astype(np.int64)
    if len(Fs) and Fs.max() < (1 << 21):
        _, ix, c = np.unique((Fs[:, 0] << 42) | (Fs[:, 1] << 21) | Fs[:, 2], return_index=True, return_counts=True)
    else:
        _, ix, c = np.unique(Fs, axis=0, return_index=True, return_counts=True)
    return ix[c == 1]


class Conn:
    def __init__(self, used, X, conn, row, bf=None):
        self.used, self.X, self.conn, self.row = used, X, conn, row
        self.nid = int(used.max()) + 1; self.extra, self.lines, self.sel, self.sets = [], [], [], {}  # extra nodes, model lines, spring element blocks, new NSETs
        self.notes = []  # messages for the engine log
        self.eqsq = 0  # sum of (terms per equation)^2, for the engine's memory estimate
        self.blocked, self.dep = set(), set()  # (node, dof) pairs that cannot be the dependent dof of an equation
        self.near, self.ecnt = set(), None  # nodes of every element that touches the dependent node of a big equation; elements per node (built on first use)
        self.held, self.gnd = set(), set()  # (node, dof) held by a bc; nodes that are both held and an equation term (their MPC force goes to ground, not into RF)
        self.bc, self.fixed, self.pre, self.rem, self.items, self.ties, self.eid = [], [], [], {}, [], [], len(conn)
        if bf is not None:
            self.bel, self.bk, self.bc3 = bf
        else:
            n = len(conn); F = np.concatenate([conn[:, list(f)] for f in FACES])
            ix = _unique_faces_3(F)  # boundary faces: element, face, corner and midside ids
            self.bel, self.bk, self.bc3 = ix % n, ix // n, F[ix]
        self.bm3 = conn[self.bel[:, None], FMID[self.bk]]

    def new(self, xyz):
        self.extra.append((self.nid, np.asarray(xyz, float))); self.nid += 1; return self.nid - 1

    def block(self, m, dofs=(1, 2, 3)): self.blocked |= {(int(n), d) for n in self.used[m] for d in dofs}

    def faces(self, m): return np.nonzero(m[self.row(self.bc3)].all(1))[0]  # boundary faces with all 3 corners in the node mask

    def area(self, i):
        p = self.X[self.row(self.bc3[i])]; return 0.5 * np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1)

    def surface(self, name, m, s=None):  # element-face *SURFACE of the boundary faces in region mask m (or the face indices s); returns the face indices
        if s is None: s = self.faces(m)
        if not len(s): raise ValueError(f"no boundary element faces in the region for surface {name}")
        self.lines += [f"*SURFACE, NAME={name}, TYPE=ELEMENT"] + [f"{e+1}, S{k+1}" for e, k in zip(self.bel[s], self.bk[s])]
        return s

    def weights(self, m):  # (node ids, weights summing to 1, centroid): consistent tri6 nodal areas (midsides A/3) on boundary faces with >=2 midsides in m (counts partial faces cut by a region boundary, skips perpendicular walls sharing 1 edge), else equal weights
        im = m[self.row(self.bm3)]; s = np.nonzero(im.sum(1) >= 2)[0]; w = {}
        for ms, ok, A in zip(self.bm3[s], im[s], self.area(s)):
            for nd, k in zip(ms, ok):
                if k: nd = int(nd); w[nd] = w.get(nd, 0.0) + A / 3
        if len(w) < 3: w = {int(n): 1.0 for n in self.used[m]}
        ids = np.array(sorted(w)); wt = np.array([w[i] for i in ids]); wt /= wt.sum()
        return ids, wt, (wt[:, None] * self.X[self.row(ids)]).sum(0)

    def terms(self, ids, wt, at, dof):  # [(node, dof, coef)] of the weighted mean displacement (1-3) or LS rigid rotation about `at` (4-6)
        Xi = self.X[self.row(ids)]; c = (wt[:, None] * Xi).sum(0); d = np.asarray(at, float) - c  # rotation is taken about the centroid c; the translation of `at` is mean(u) + theta x (at - c), so a force at `at` = force at c + moment (at-c) x F
        if dof <= 3:
            acc = {(int(n), dof): float(w) for n, w in zip(ids, wt)}
            for k, s in ((dof % 3, d[(dof + 1) % 3]), ((dof + 1) % 3, -d[dof % 3])):  # (theta x d)_j = theta_{j+1} d_{j+2} - theta_{j+2} d_{j+1}, 0-based j = dof-1
                if s != 0:
                    for n, j, cf in self.terms(ids, wt, c, k + 4): acc[(n, j)] = acc.get((n, j), 0.0) + s * cf
            return [(n, j, cf) for (n, j), cf in acc.items()]
        r = Xi - c; I = sum(w * (r_ @ r_ * np.eye(3) - np.outer(r_, r_)) for w, r_ in zip(wt, r)); Iv = np.linalg.pinv(I, rcond=1e-9)
        out = []
        for n, w, r_ in zip(ids, wt, r):
            C = Iv @ np.array([[0, -r_[2], r_[1]], [r_[2], 0, -r_[0]], [-r_[1], r_[0], 0]]) * w
            out += [(int(n), j + 1, float(C[dof - 4, j])) for j in range(3) if abs(C[dof - 4, j]) > 1e-12 * max(abs(C).max(), 1e-300)]
        return out

    def equation(self, tm, ref=(), label=""):  # ref terms (e.g. a reference node dof) come first and become dependent; else the biggest free term does
        tm = list(tm); top = list(ref)
        if not top:
            ok = [t for t in sorted(tm, key=lambda t: -abs(t[2])) if (t[0], t[1]) not in self.blocked and (t[0], t[1]) not in self.dep]
            if not ok: raise ValueError(f"no free dependent dof for coupling equation{f' ({label})' if label else ''} (every node already has an SPC or tie/other constraint)")
            pick = ok[0]
            if len(tm) >= 300:  # big equation: ccx assembly time grows with (dependent dofs in one element)^2 x terms^2, so each big equation gets its own node, in elements no other one uses
                if self.ecnt is None: self.ecnt = Counter(self.conn.ravel().tolist())
                far = [t for t in ok if abs(t[2]) >= 0.9 * abs(ok[0][2]) and t[0] not in self.near]
                if far: pick = min(far, key=lambda t: self.ecnt[t[0]])  # fewest elements; ties keep the larger coefficient
                self.near |= set(self.conn[np.any(self.conn == pick[0], axis=1)].ravel().tolist())
            top = [pick]; tm.remove(pick)
        self.dep.add((top[0][0], top[0][1])); tm = top + tm; self.eqsq += len(tm) ** 2  # an n-term equation fills an n x n dense block in the solver matrix
        self.gnd |= {n for n, d, _ in tm if (n, d) in self.held}
        self.lines += ["*EQUATION", str(len(tm))] + [", ".join(f"{n}, {d}, {c:.9g}" for n, d, c in tm[i:i+4]) for i in range(0, len(tm), 4)]

    def rigid(self, name, m, at):  # kinematic coupling = rigid body; ref node = translations, rot node = rotations (dofs 1-3 of that node)
        R, Q = self.new(at), self.new(at); self.sets[f"RB_{name}"] = self.used[m]; self.block(m, (1, 2, 3))
        self.lines.append(f"*RIGID BODY, NSET=RB_{name}, REF NODE={R}, ROT NODE={Q}"); return R, Q

    def support(self, name, m, dofs, at, kind):  # bc with coupling: hold the mean (distributing) or rigid (kinematic) dofs 1-6 of a region at zero
        ids, wt, c = self.weights(m); at = c if at is None else np.array(at, float)
        if kind == "kinematic":
            R, Q = self.rigid(name, m, at); self.bc += [f"{R if d <= 3 else Q}, {d if d <= 3 else d - 3}, {d if d <= 3 else d - 3}" for d in dofs]; ns = f"RBN_{name}"; self.sets[ns] = np.array([R, Q])
            self.items.append(dict(name=name, type="support", kind=kind, nset=ns, R=R, Q=Q, at=at))
        else:
            for d in dofs: self.equation(self.terms(ids, wt, at, d), label=f"support {name!r} dof {d}")
            self.sets[f"SUP_{name}"] = ids; self.items.append(dict(name=name, type="support", kind=kind, nset=f"SUP_{name}", ids=ids, at=at))
        return at

    def remote(self, name, m, at, kind, dofs):  # reference nodes R (translations) and Q (rotations, as dofs 1-3) for remote loads; equations come in finish()
        if name not in self.rem:
            ids, wt, c = self.weights(m); at = c if at is None else np.array(at, float)
            r = dict(m=m, ids=ids, wt=wt, at=at, kind=kind, dofs=set())
            if kind == "kinematic": r["R"], r["Q"] = self.rigid(name, m, at)
            else: r["R"], r["Q"] = self.new(at), self.new(at)
            self.rem[name] = r; self.sets[f"RM_{name}"] = np.array([r["R"], r["Q"]])
            self.items.append(dict(name=name, type="remote", nset=f"RM_{name}", R=r["R"], Q=r["Q"]))
        r = self.rem[name]
        at2 = r["at"] if at is None else np.array(at, float)  # a name reused in a later step must mean the same reference point, region and coupling: the reference nodes are built once per name
        if kind != r["kind"] or not np.allclose(at2, r["at"], atol=1e-6) or not (m == r["m"]).all():
            raise ValueError(f"remote load {name!r} is used again with a different 'at', region or coupling; the reference node is made once per name, so give each position its own load name")
        r["dofs"] |= set(dofs); return r

    def finish(self):  # equations of the distributing remote-load couplings
        for name, r in self.rem.items():
            if r["kind"] == "kinematic": continue
            for d in sorted(r["dofs"]):
                self.equation(self.terms(r["ids"], r["wt"], r["at"], d), ref=[((r["R"] if d <= 3 else r["Q"]), d if d <= 3 else d - 3, -1.0)], label=f"remote {name!r} dof {d}")

    def mean_normal(self, s):  # unit area-weighted mean OUTWARD normal of boundary faces s
        v = (self.fnorm(s) * self.area(s)[:, None]).sum(0)
        return v / np.linalg.norm(v)

    def sides(self, ma, mb, name="", ra="a", rb="b"):  # (slave, master) = (finer, coarser) by mean boundary face area
        fa, fb = self.faces(ma), self.faces(mb)
        bad = [f"{k} ({r!r})" if isinstance(r, str) and r != k else k for k, r, f in (("a", ra, fa), ("b", rb, fb)) if not len(f)]
        if bad: raise ValueError(f"{f'connection {name!r}: ' if name else 'connection '}region {', '.join(bad)} has no boundary element faces")
        return (ma, mb) if self.area(fa).mean() <= self.area(fb).mean() else (mb, ma)

    def fnorm(self, f):  # unit OUTWARD normals of boundary faces f
        p = self.X[self.row(self.bc3[f])]; pd = self.X[self.row(self.conn[self.bel[f], np.array(OPP)[self.bk[f]]])]
        v = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); v = np.where(((pd - p[:, 0]) * v).sum(1)[:, None] > 0, -v, v)
        return v / np.maximum(np.linalg.norm(v, axis=1), 1e-300)[:, None]

    def ring(self, fm, cos=0.866):  # fm plus the boundary faces that share a node with it and face within ~30 degrees of the master face there (same body: node ids are disjoint; no wrapping onto a perpendicular wall)
        cr, nm = self.row(self.bc3), self.fnorm(np.arange(len(self.bc3))); acc = np.zeros((len(self.X), 3)); hit = np.zeros(len(self.X), bool)
        np.add.at(acc, cr[fm].ravel(), np.repeat(nm[fm], 3, axis=0)); hit[cr[fm]] = True
        acc /= np.maximum(np.linalg.norm(acc, axis=1), 1e-300)[:, None]
        ok = (hit[cr] & ((acc[cr] * nm[:, None]).sum(2) > cos)).any(1); ok[fm] = True
        return np.nonzero(ok)[0]

    def cover(self, ids, fm, k=12):  # per node of ids: (distance to the master faces fm, projects inside a face, distance to the nearest face vertex); each tri6 face is 4 linear triangles on its corner and midside nodes
        r = lambda a: self.X[self.row(a)]; c, m = self.bc3[fm], self.bm3[fm]
        A, B, C, AB, BC, AC = r(c[:, 0]), r(c[:, 1]), r(c[:, 2]), r(m[:, 0]), r(m[:, 1]), r(m[:, 2])
        T = np.concatenate([np.stack(t, 1) for t in ((A, AB, AC), (AB, B, BC), (AC, BC, C), (AB, BC, AC))]); v0 = T[:, 0]; e1, e2 = T[:, 1] - v0, T[:, 2] - v0
        n = np.cross(e1, e2); nn = np.linalg.norm(n, axis=1); good = nn > 1e-12; n = n / np.where(good, nn, 1)[:, None]
        d11, d12, d22 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1); den = np.where(good, d11 * d22 - d12 ** 2, 1.0); cen = T.mean(1)
        def calc(p, near):
            w = p[:, None] - v0[near]; a1, a2 = (w * e1[near]).sum(2), (w * e2[near]).sum(2)
            u, v = (d22[near] * a1 - d12[near] * a2) / den[near], (d11[near] * a2 - d12[near] * a1) / den[near]
            ins = good[near] & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6)
            dv = np.full(len(p), np.inf)  # distance to the nearest triangle edge (not vertex): a node just past a flush master edge, on a chordal sag, is still on the master
            for a_, b_ in ((0, 1), (1, 2), (2, 0)):
                a, ab = T[near, a_], T[near, b_] - T[near, a_]; t = ((p[:, None] - a) * ab).sum(2) / np.maximum((ab * ab).sum(2), 1e-300)
                dv = np.minimum(dv, np.linalg.norm(p[:, None] - a - t.clip(0, 1)[..., None] * ab, axis=2).min(1))
            return np.where(ins, np.abs((w * n[near]).sum(2)), np.inf).min(1).clip(max=dv), ins.any(1), dv
        P = r(ids); d, ins, dv = np.zeros(len(P)), np.zeros(len(P), bool), np.zeros(len(P))
        from scipy.spatial import cKDTree  # lazy: 0.4 s of import most parts never need
        near_all = cKDTree(cen).query(P, k=min(k, len(cen)), workers=-1)[1].reshape(len(P), -1)  # k nearest triangles per node
        for i in range(0, len(P), 64): d[i:i + 64], ins[i:i + 64], dv[i:i + 64] = calc(P[i:i + 64], near_all[i:i + 64])
        for j in np.nonzero(~ins)[0]: d[j], ins[j], dv[j] = (x[0] for x in calc(P[j:j + 1], np.arange(len(T))[None]))  # a node dropped from a tie must be outside EVERY face, not only the k nearest
        return d, ins, dv

    def tie(self, name, ma, mb, tol, ra="a", rb="b"):
        s, M = self.sides(ma, mb, name, ra, rb); fs = self.faces(s); fm0 = self.faces(M)
        ids = np.unique(np.concatenate([self.bc3[fs].ravel(), self.bm3[fs].ravel()]))  # the nodes ccx ties: all nodes of the slave faces
        fm = self.ring(fm0); d, ins, dv = self.cover(ids, fm)  # master faces + one element ring: at the edge of a region the master surface must not stop at the slave perimeter
        if not ins.all(): fm = self.ring(fm); d, ins, dv = self.cover(ids, fm)  # slave nodes still uncovered: one more ring
        h = float(np.sqrt(2 * self.area(fm0).mean() / 0.866)); cap = 0.05 * h; ok = ins & (d <= cap); need = float(d[ok].max()) if ok.any() else 0.0  # curved interface meshed with chordal faces: coincident slave nodes sit up to the face sag off the master
        if need > tol: self.notes.append(f"bonded tie {name!r}: tol_mm raised {tol:g} -> {min(cap, 1.5 * need):.3g} (slave nodes sit up to {need:.3g} mm off the master faces: chordal faces of a curved interface, or nodes at the edge of the master region)"); tol = min(cap, 1.5 * need)
        out = ~ins & (dv > tol)  # beyond the master body's surface: they touch nothing (a node that projects inside a face but is farther than tol stays, so ccx still warns about a real gap)
        keep = ids[~out]
        if not len(keep): raise ValueError(f"connection {name!r}: no slave node of region {ra!r} lies on the master faces of region {rb!r}; the regions do not touch")
        sn = {int(n) for n in keep}
        for n2, s2, _ in self.ties:  # two ties on one slave node make ccx stop with "zero coefficient on the dependent side", naming no connection
            if sn & s2: raise ValueError(f"connection {name!r}: {len(sn & s2)} slave node(s) are also slave nodes of bonded tie {n2!r}; make the two regions disjoint (e.g. trim a shared rim)")
        self.surface(f"{name}_M", M, fm)
        if out.any(): self.lines += [f"*SURFACE, NAME={name}_S, TYPE=NODE"] + [str(int(n)) for n in keep]
        else: self.surface(f"{name}_S", s)
        self.notes.append(f"bonded tie {name!r}: master surface extended by {len(fm) - len(fm0)} face(s) (one element ring), {int(out.sum())} of {len(ids)} slave node(s) left out as outside the master footprint")
        self.blocked |= {(int(n), d_) for n in keep for d_ in (1, 2, 3)}
        self.ties.append((name, sn, tol))
        self.lines += [f"*TIE, NAME={name}, POSITION TOLERANCE={tol:g}, ADJUST=NO", f"{name}_S, {name}_M"]

    def contact(self, name, ma, mb, K, mu, lam, ba=None, bb=None, ra="a", rb="b", adjust=True):
        s, M = self.sides(ma, mb, name, ra, rb); sw = s is not ma; fs = self.surface(f"{name}_S", s); self.surface(f"{name}_M", M)
        fm = self.faces(M); adj = ""
        if adjust:  # CAD-coincident curved faces (a pin in a same-radius seat): tet10 facets leave gaps and overlaps of the chordal sag, which ccx takes as real clearance or as an interference fit, so the load path changes with the mesh (loop-18). Start those nodes exactly in touch.
            r = lambda a: self.X[self.row(a)]; c, m = self.bc3[fm], self.bm3[fm]
            sag = float(max(np.linalg.norm(r(m[:, k]) - 0.5 * (r(c[:, i]) + r(c[:, j])), axis=1).max() for k, (i, j) in enumerate(((0, 1), (1, 2), (0, 2)))))  # midside node off its chord: 0 on a flat master, so flat faces and their designed gaps are never touched
            ids = np.unique(np.concatenate([self.bc3[fs].ravel(), self.bm3[fs].ravel()])); d, ins, _ = self.cover(ids, fm)
            T = min(0.3 * sag, 0.05 * float(np.sqrt(2 * self.area(fm).mean() / 0.866))); near = ins & (d <= T) & (T > 1e-9)  # ponytail: one threshold from the master sag (the 4-triangle face form is off by about sag/4); a designed clearance below it is closed too, "adjust": false keeps it
            if near.any() and d[near].max() > 1e-6:
                self.sets[f"CA_{name}"] = ids[near]; adj = f", ADJUST=CA_{name}"
                self.notes.append(f"contact {name!r}: {int(near.sum())} of {len(ids)} slave node(s) moved onto the master faces at the start (up to {d[near].max():.3g} mm, threshold {T:.3g} mm = mesh faceting of a curved interface); set \"adjust\": false to keep a designed clearance or interference smaller than that")
        self.lines += [f"*SURFACE INTERACTION, NAME=SI_{name}", "*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR", f6(K)] + ([ "*FRICTION", f"{mu:g}, {f6(lam)}"] if mu else []) + \
                      [f"*CONTACT PAIR, INTERACTION=SI_{name}, TYPE=NODE TO SURFACE{adj}", f"{name}_S, {name}_M"]  # node-to-surface: ~50x fewer contact elements than surface-to-surface, 30% faster on the coupler, stresses above 250 MPa within 0.2%
        it = dict(name=name, type="contact", surf=f"{name}_S", n_out=self.mean_normal(fs), fm=fm, mu=mu)
        it["mids"], it["wn"] = self.bm3[fs], self.fnorm(fs) * (self.area(fs) / 3)[:, None]  # per slave face: its 3 midside nodes and outward normal x A/3 (consistent tri6 nodal area), to weight the normal by the contact pressure of CSTR
        it["A"] = self.area(fs)  # per slave face, for patches()
        if ba is not None and bb is not None: it.update(sb=bb if sw else ba, mb=ba if sw else bb)
        self.items.append(it)

    def bolt(self, name, mh, mt, d, E, P):  # axial spring head-ref H to thread-ref T; preload by an extra node p: C = H + a u_p, force P on p in step `preload`
        ih, wh, ah = self.weights(mh); it, wt, at = self.weights(mt)
        dv = ah - at; a = dv / np.linalg.norm(dv); u = np.eye(3)[np.argmax(abs(dv))] * np.sign(dv[np.argmax(abs(dv))])
        if a @ u > 0.966: a = u  # axis snapped to the nearest global axis when within 15 degrees: seat centroids of an uneven mesh can sit off the bolt axis by a fraction of a mm
        L = float(dv @ a); at = ah - a * L; k = E * math.pi / 4 * (0.9 * d) ** 2 / L  # stress area of a thread with d_mm major diameter; the reference nodes only locate the spring line, so T is put straight below H
        H, T, C, p = self.new(ah), self.new(at), self.new(ah), self.new(ah)
        for dof in (1, 2, 3):
            self.equation(self.terms(ih, wh, ah, dof), ref=[(H, dof, -1.0)]); self.equation(self.terms(it, wt, at, dof), ref=[(T, dof, -1.0)])
            self.equation([], ref=[(C, dof, 1.0), (H, dof, -1.0)] + ([(p, 1, -float(a[dof - 1]))] if abs(a[dof - 1]) > 1e-12 else []))
        self.eid += 1; self.sel.append(("SPRINGA", name, [(self.eid, C, T)])); self.lines += [f"*SPRING, ELSET={name}", f6(k)]
        self.sets[f"BN_{name}"] = np.array([C, T]); self.fixed.append(p); self.pre.append(f"{p}, 1, {P:g}")
        self.items.append(dict(name=name, type="bolt", C=C, T=T, a=a, k=k, P=P, nset=f"BN_{name}", L=L))

    def pin(self, name, ma, mb, dofs, k):  # tie global translations `dofs` of the two regions: by equation (rigid pin) or springs of k N/mm (bushing)
        ia, wa, ca = self.weights(ma); ib, wb, cb = self.weights(mb); m = (ca + cb) / 2  # both sides act at one point: forces at two offset centroids (coarse or offset regions) would make a couple the tie never carries
        if k is None:
            for d in dofs: self.equation(self.terms(ia, wa, m, d) + [(n, d_, -c) for n, d_, c in self.terms(ib, wb, m, d)], label=f"pin {name!r} dof {d}")
            self.sets[f"PN_{name}"] = ia; self.items.append(dict(name=name, type="pin", kind="eq", nset=f"PN_{name}", ids=ia))
        else:
            A, B = self.new(m), self.new(m)
            for d in dofs:
                self.equation(self.terms(ia, wa, m, d), ref=[(A, d, -1.0)]); self.equation(self.terms(ib, wb, m, d), ref=[(B, d, -1.0)])
                self.eid += 1; self.sel.append(("SPRING2", f"{name}_{d}", [(self.eid, A, B)])); self.lines += [f"*SPRING, ELSET={name}_{d}", f"{d}, {d}", f6(k)]
            self.sets[f"PN_{name}"] = np.array([A]); self.items.append(dict(name=name, type="pin", kind="spring", nset=f"PN_{name}"))

    def print_sets(self, typ=("bolt", "pin", "support")):  # NODE PRINT sets a result needs: RF of bolts, pins, supports; U (typ=("remote",)) of the reference nodes of remote loads
        return list(dict.fromkeys(it["nset"] for it in self.items if it["type"] in typ))


def read_dat(p):  # {("forces"|"displacements", SET): [(time, {node: [values]})], ("section", SURFACE): [(time, [numeric lines])]}
    out, cur = {}, None
    for l in open(p, encoding="utf-8"):
        m = re.match(r"\s*(forces|displacements) \(.*\) for set (\S+) and time\s+(\S+)", l)
        if m: cur = {}; out.setdefault((m.group(1), m.group(2).upper()), []).append((float(m.group(3)), cur)); continue
        m = re.match(r"\s*total force \(fx,fy,fz\) for set (\S+) and time\s+(\S+)", l)  # NODE PRINT, TOTALS=ONLY
        if m: cur = []; out.setdefault(("total", m.group(1).upper()), []).append((float(m.group(2)), cur)); continue
        m = re.match(r"\s*contact stress \(.*\) for all contact elements and time\s+(\S+)", l)  # *CONTACT PRINT, CSTR: one row per slave node: node, pressure, 2 tangential stresses
        if m: cur = {}; out.setdefault(("cstr", ""), []).append((float(m.group(1)), cur)); continue
        m = re.match(r"\s*statistics for surface set (\S+) and time\s+(\S+)", l)  # *SECTION PRINT: force lines in the order total force + moment, centre + mean normal, moment about centre, area + normal + shear + ...
        if m: cur = []; out.setdefault(("section", m.group(1).upper()), []).append((float(m.group(2)), cur)); continue
        x = l.split()
        if not x: continue
        if isinstance(cur, list):
            try: cur.append([float(v) for v in x]); continue
            except ValueError:
                if l.strip().startswith(("total surface force", "center of gravity", "moment about the center", "area, normal force")): continue  # sub-headers of a section block
        if not x[0].isdigit(): cur = None; continue
        if isinstance(cur, dict): cur[int(x[0])] = [float(v) for v in x[1:]]
    return out


def eff_normal(it, cs):  # unit outward slave normal weighted by where the contact pressure is (sum over slave faces of p_mid A/3 n_face), None without pressures; the whole-surface mean normal changes with how much of a curved surface is meshed
    if not cs: return None
    P = np.array([[cs.get(int(n), [0.0])[0] for n in r] for r in it["mids"]]); v = (it["wn"] * np.maximum(P, 0).sum(1)[:, None]).sum(0); nv = np.linalg.norm(v)  # ponytail: corner nodes carry no weight (consistent tri6 areas); a pair sharing slave node ids with another pair would read that pair's pressure
    return v / nv if nv > 0 else None


def patches(cx, dat, steps):  # per contact pair, how well the slave mesh resolves the area that carries pressure: ratio = area of the slave faces with all 3 midside nodes in contact / area of those with any. Near 1 = many elements across the patch; near 0 = one or two rows of nodes, where the mesh sets the direction of the contact force (loop-18 stop pin: 5.5 kN coarse, 8.3 kN fine). Worst step among those with >= 10% of the pair's largest force; box = bounds of the midside nodes in contact in the steps under 0.5 (else the worst step), h = edge length of the faces there
    out = []
    for it in cx.items:
        if it["type"] != "contact": continue
        st = []
        for k, sn in enumerate(steps, 1):
            b = [d for t, d in dat.get(("cstr", ""), []) if k - 1 < t <= k + 1e-9]
            p = np.maximum([[b[-1].get(int(n), [0.0])[0] for n in r] for r in it["mids"]], 0) if b else np.zeros((0, 3))  # ponytail: midside nodes only, like eff_normal (corner nodes of a tri6 carry no consistent area)
            if p.size and p.max() > 0: a = p > 0.05 * p.max(); st.append((float((p.sum(1) * it["A"]).sum()), sn, a))
        st = [(float(it["A"][a.all(1)].sum() / it["A"][a.any(1)].sum()), sn, a) for f, sn, a in st if f >= 0.1 * max(s[0] for s in st)]
        if not st: continue
        r, sn, a = min(st, key=lambda s: s[0]); a = np.any([a_ for q, _, a_ in st if q < 0.5] or [a], axis=0)
        pts = cx.X[cx.row(it["mids"][a])]
        out.append({"name": it["name"], "ratio": r, "step": sn, "h": float(np.sqrt(2 * it["A"][a.any(1)].mean() / 0.866)), "box": [[float(v) for v in pts.min(0)], [float(v) for v in pts.max(0)]]})
    return out


def split(F, n, mu):  # (normal_N compression positive, shear_N) of the net contact force F against unit outward normal n; frictionless contact carries no shear, so all of |F| is normal
    Fn = float(F @ n); return (-math.copysign(float(np.linalg.norm(F)), Fn), 0.0) if not mu else (-Fn, float(np.linalg.norm(F - Fn * n)))


def collect(cx, dat, steps, X, row):  # {connection name: {step: {...}}} from the print blocks of every step (the last block with time in (k-1, k])
    def blk(key, k):
        b = [d for t, d in dat.get(key, []) if k - 1 < t <= k + 1e-9]; return b[-1] if b else None
    out = {}
    for it in cx.items:
        o = out.setdefault(it["name"], {})
        for k, sn in enumerate(steps, 1):
            if it["type"] == "contact":
                fb = it.get("fb"); t = blk(("total", f"BODY_{fb}".upper()), k) if fb else None; ne = eff_normal(it, blk(("cstr", ""), k)); mu = it.get("mu")
                if t:  # free body: in ccx, RF is internal nodal force fn (solid + contact) = applied + SPC + MPC; solid forces sum to 0 on fb, so total RF of BODY_fb is -F_contact directly (do not add applied loads)
                    F = -np.array(t[0][:3], float); n = (it["n_out"] if ne is None else ne) if fb == it["sb"] else (cx.mean_normal(it["fm"]) if ne is None else -ne); nN, sh = split(F, n, mu)  # master side: its outward normal is the slave's, reversed
                    o[sn] = {"normal_N": nN, "shear_N": sh, "force": [float(v) for v in F], "on_body": fb, "method": "equilibrium"}
                    continue
                b = blk(("section", it["surf"].upper()), k)  # fallback: *SECTION PRINT of the slave surface (stress based, off by several % where the pressure is very uneven)
                if b and len(b) >= 4:
                    nN, sh = (-b[3][1], b[3][2]) if ne is None else split(np.array(b[0][:3], float), ne, mu)  # same pressure-weighted normal as the free-body path (its force is the total surface force on the slave body)
                    o[sn] = {"normal_N": nN, "shear_N": sh, "force": b[0][:3], "method": "section"}
                continue
            if it["type"] == "remote":  # displacement and rotation (rad) of the reference point
                ub = blk(("displacements", it["nset"].upper()), k)
                if ub: o[sn] = {"u": ub[it["R"]], "rot": ub[it["Q"]]}
                continue
            rf = blk(("forces", it["nset"].upper()), k)
            if rf is None: continue
            if it["type"] == "bolt":
                F = np.array(rf[it["C"]], float); ax = float(F @ it["a"])  # the spring is axial, but with NLGEOM (contact runs) a tilted bolt carries a lateral part too
                o[sn] = {"axial_N": ax, "shear_N": float(np.linalg.norm(F - ax * np.asarray(it["a"], float)))}
            elif it["type"] == "pin":
                F = np.sum(list(rf.values()), axis=0) if it["kind"] == "eq" else -np.array(rf[min(rf)])  # force on region a from the pin
                o[sn] = {"force": [float(v) for v in F]}
            elif it["kind"] == "kinematic": o[sn] = {"force": rf[it["R"]], "moment": rf[it["Q"]]}
            else:
                ids = np.array(list(rf)); f = np.array([rf[i] for i in ids]); r = X[row(ids)] - it["at"]
                o[sn] = {"force": [float(v) for v in f.sum(0)], "moment": [float(v) for v in np.cross(r, f).sum(0)]}
    return out
