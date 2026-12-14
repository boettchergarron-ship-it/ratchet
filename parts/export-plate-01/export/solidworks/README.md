# SOLIDWORKS (SolidPilot) rebuild: Export benchmark: patterned plate (sketch base)

- `feature_graph.json` is SolidPilot's Feature Graph IR (meters): submit it with SolidPilot's `submit_feature_graph` / `rebuild_from_ir` on a PC with SOLIDWORKS and the SolidPilot connector, then export STEP and compare the volume.
- Sketches use the origin plane with the same normal (`ref.datum` + `offset`) and carry the IR's `frame`, so SolidPilot maps the sketch coordinates itself; an IR normal opposite the origin plane's normal sets `reversed` on one-sided extrudes.
- A through-all cut to both sides is written as `mid_plane` with a depth of twice the part diagonal (SolidPilot has no through-all-both).
- sketch sk1: a closed spline is written open with its first point repeated (SolidPilot splines have no periodic flag), so it has a corner at that point
- Analysed volume 53347.2 mm3: a correct rebuild matches it within 0.1 %.
