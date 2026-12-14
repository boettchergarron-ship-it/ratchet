# cad/part.py written by recon.py 2026-11-27T02:16:24+00:00: the topology layout of fea/topo/density.json rebuilt as a profile_2d Part with the
# DFM limits of process "profile_2d" built into the geometry. The design domain script moved to cad/domain.py (cad/domain.step).
# Geometry data lives in cad/recon.npz. Knobs (cad/params.json, size.py can drive them):
#   iso          density level of the cut contour (lower keeps more material)
#   web_mm       minimum web between cutouts and to keep/bc/load regions and the edge (never below the DFM min_web_mm)
#   corner_r_mm  radius of every cutout corner, i.e. every concave material corner (never below the DFM inside_corner_r_mm)
# Each run also writes cad/features.json (the Feature IR of exactly this geometry) and updates ../recon.json.
import json, os, sys
P = {"iso": 0.5, "web_mm": 3.0, "corner_r_mm": 0.5}  # defaults = the current design
if os.path.exists("params.json"): P.update(json.load(open("params.json")))
sys.path.insert(0, os.environ.get("DESIGNLOOP_APP", '/work'))
from recon import build
part = build(P)
