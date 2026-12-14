# SOLIDWORKS (SolidPilot) rebuild: Export benchmark: plate with boss (STEP-import base)

- `feature_graph.json` is SolidPilot's Feature Graph IR (meters): submit it with SolidPilot's `submit_feature_graph` / `rebuild_from_ir` on a PC with SOLIDWORKS and the SolidPilot connector, then export STEP and compare the volume.
- Sketches use the origin plane with the same normal (`ref.datum` + `offset`) and carry the IR's `frame`, so SolidPilot maps the sketch coordinates itself; an IR normal opposite the origin plane's normal sets `reversed` on one-sided extrudes.
- A through-all cut to both sides is written as `mid_plane` with a depth of twice the part diagonal (SolidPilot has no through-all-both).
- SolidPilot's IR has no STEP-import node. Workaround: open `base.step` in SOLIDWORKS (File > Open, as a part), save it, then run the graph on that open part: it holds only the features after the base.
- sketch sk1: a closed spline is written open with its first point repeated (SolidPilot splines have no periodic flag), so it has a corner at that point
- The base body is `base.step` (a STEP import), so the rebuild starts from it.
- Analysed volume 57249.0 mm3: a correct rebuild matches it within 0.1 %.
