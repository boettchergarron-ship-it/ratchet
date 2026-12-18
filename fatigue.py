"""Stress-history fatigue on the static load steps of a solved level (port of the frozen local history_fatigue.py).
Per node, over the steps of one cycle: sa = half the largest von Mises of the difference of two states; sm = von Mises of the
midpoint of that pair, signed by its largest-magnitude principal stress, 0 when compressive; n = 1/(sa/Sf + sm/Sut) (Goodman).
Usage: python fatigue.py <part_dir> [tag]   (also called by engine.py). Writes fea/<tag>/fatigue.json = {node id: n}; returns the results.json block."""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from viz import mises, principal_stresses, read_inp, read_frd
from connections import step_names

CAP = 100.0  # n above this is stored as 100 (a node with no stress has n = inf)


def criterion(t, sf, sut):
    """t[step, node, 6] over one cycle -> (n, sa, sm) per node."""
    if len(t) < 2: raise ValueError("a cycle needs at least 2 load steps")
    rng, mid = np.zeros(t.shape[1]), t[0].copy()
    for i in range(len(t) - 1):
        for j in range(i + 1, len(t)):
            r = mises(t[i] - t[j]); up = r > rng
            rng[up] = r[up]; mid[up] = (t[i][up] + t[j][up]) / 2
    p = principal_stresses(mid)
    sm = np.where(p[:, 2] >= -p[:, 0] - 1e-6, mises(mid), 0.0)  # a tie (pure shear) counts as tension
    sa = rng / 2
    with np.errstate(divide="ignore"): return 1 / (sa / sf + sm / sut), sa, sm


def load_stress_steps(pd, tag, names, use=None, preloaded=None):
    """Load aligned nodal stress tensor history t[step, node, 6] and excluded mask for a solved level."""
    if preloaded is not None:
        ids, xyz, S, out = preloaded["ids"], preloaded["xyz"], preloaded["S"], preloaded["excluded"]
        want = len(names) if use is not None else max(len(names), 1)
        if len(S) != want: raise ValueError(f"job.frd has {len(S)} STRESS blocks for {len(names)} steps")
        if out.all(): raise ValueError("every node is excluded")
        rows = [S[names.index(nm)] for nm in use] if use is not None else S
        return ids, xyz, np.stack(rows), out
    ids, xyz, *_ = read_inp(f"{pd}/mesh/part-{tag}.inp")
    S = read_frd(f"{pd}/fea/{tag}/job.frd")["STRESS"]
    want = len(names) if use is not None else max(len(names), 1)
    if len(S) != want: raise ValueError(f"job.frd has {len(S)} STRESS blocks for {len(names)} steps")
    keep = np.isin(ids, S[0][:, 0].astype(np.int64)); ids, xyz = ids[keep], xyz[keep]  # rigid-body ref nodes have no stress
    blocks = [S[names.index(nm)] for nm in use] if use is not None else S
    rows = []
    for b in blocks:
        o = np.argsort(b[:, 0], kind="stable"); bi = b[o, 0].astype(np.int64); k = np.minimum(np.searchsorted(bi, ids), len(bi) - 1)
        if (bi[k] != ids).any(): raise KeyError(int(ids[bi[k] != ids][0]))
        rows.append(b[o[k], 1:7])
    ex = f"{pd}/fea/{tag}/excluded.json"
    out = np.isin(ids, json.load(open(ex, encoding="utf-8"))) if os.path.exists(ex) else np.zeros(len(ids), bool)
    if out.all(): raise ValueError("every node is excluded")
    return ids, xyz, np.stack(rows), out


def spots(n, xyz, keep, count, apart):
    """Lowest-n nodes at least `apart` mm from each other, so each row is a different hot spot."""
    picked = []
    for i in np.argsort(n):
        if keep[i] and all(np.linalg.norm(xyz[i] - xyz[j]) >= apart for j in picked):
            picked.append(i)
            if len(picked) == count: break
    return picked


def run(pd, tag, setup, size, preloaded=None, raw_out=None):
    fc = setup["fatigue"]; sf, sut = float(fc["Sf_MPa"]), float(fc["Sut_MPa"])
    names = step_names(setup)  # a bolt adds the first step `preload`
    use = fc.get("steps") or [n for n in names if n != "preload"]
    if not names or not set(use) <= set(names) or len(use) < 2: raise ValueError(f"fatigue needs >= 2 named static steps from {names}, got {use}")
    ids, xyz, t, out = load_stress_steps(pd, tag, names, use, preloaded=preloaded)
    n, sa, sm = criterion(t, sf, sut)
    n_cap = np.minimum(n, CAP)
    if raw_out is not None: raw_out["fatigue"] = (ids, n_cap)
    open(f"{pd}/fea/{tag}/fatigue.json", "w", encoding="utf-8").write(json.dumps({str(i): float(f"{v:.4g}") for i, v in zip(ids.tolist(), n_cap.tolist())}, separators=(",", ":")))
    sp = spots(n, xyz, ~out, 5, 2 * size)
    row = lambda i: {"node": int(ids[i]), "xyz": [round(float(x), 3) for x in xyz[i]], "n": round(float(n[i]), 4), "sa_MPa": round(float(sa[i]), 2), "sm_MPa": round(float(sm[i]), 2)}
    w = row(sp[0]); req = fc.get("sf_required", 1.0)
    return {"n_min": w["n"], "node": w["node"], "xyz": w["xyz"], "sa_MPa": w["sa_MPa"], "sm_MPa": w["sm_MPa"], "Sf_MPa": sf, "Sut_MPa": sut,
            "steps": use, "required": req, "pass": w["n"] >= req, "spots": [row(i) for i in sp]}


if __name__ == "__main__":
    pd, tag = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "fine")
    su = json.load(open(f"{pd}/setup.json", encoding="utf-8")); m = su["mesh"]
    r = run(pd, tag, su, m["size_mm"] / m.get("refine", 1.5) if tag == "fine" else m["size_mm"])
    print(json.dumps({k: r[k] for k in ("n_min", "node", "xyz", "sa_MPa", "sm_MPa", "required", "pass")}))
