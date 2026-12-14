import json, os
from build123d import Box, Cylinder, Pos, Align
P = {"t": 5.0}
if os.path.exists("params.json"): P.update(json.load(open("params.json")))
t = P["t"]
part = Box(120, 40, t, align=(Align.MIN, Align.MIN, Align.MIN)) - Pos(60, 20, t / 2) * Cylinder(5, t)
