<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 3.0 mm coarse, 1.5 mm fine. Coarse 29514 nodes, fine 197824 nodes. Overall: **PASS**.

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| vm_max | 74.368 | 74.503 | +0.18% | Converged |

Safety factor 6.75 = yield 503 / vm_max 74.5 MPa (regions excluded: ROOTZONE, TIP), required 1.5: PASS.

Fatigue (stress history over push, pull, Goodman, Sf 159.0 / Sut 572.0 MPa): n_min 2.134 at node 27983 [18.0, 6.478, 36.994] (sa 74.5 MPa, sm 0.0 MPa), required 1.2: PASS.

| Spot | Node | xyz (mm) | n | sa (MPa) | sm (MPa) |
|---|---|---|---|---|---|
| 1 | 27983 | [18.0, 6.478, 36.994] | 2.134 | 74.5 | 0.0 |
| 2 | 4344 | [0.0, 6.012, 37.358] | 2.134 | 74.49 | 0.0 |
| 3 | 28080 | [18.0, 6.285, 3.17] | 2.142 | 74.24 | 0.0 |
| 4 | 8794 | [0.0, 6.105, 3.468] | 2.146 | 74.11 | 0.0 |
| 5 | 7629 | [0.0, 8.101, 35.021] | 2.164 | 73.49 | 0.0 |

![fine-sf](pics/fine-sf.png)
![fine-fatigue_n](pics/fine-fatigue_n.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Step | vm_max |
|---|---|
| push | 74.503 |
| pull | 74.503 |

| Probe | Coarse | Fine |
|---|---|---|
| vm_max | 74.368 | 74.503 |
<!-- engine:end -->
<!-- dfm:begin -->
## DFM (cnc_3axis, aluminium 7075-t6, e 71.7 gpa, nu 0.33, yield 503 mpa, density 2.81 g/cc): clean

Advisory Notes (do not block):
- Setups: aim for 1-2 workholding orientations; group features by approach direction.
- Tolerances: +/-0.1 mm is standard; only mating or bearing features need tighter.
- Surface finish: as-machined Ra 3.2 um is standard (Marin factor 'machined').
- Deep pockets: depth over 4 x cutter diameter is slow.
- Thin walls under 3 mm chatter; tall thin walls are slow.
- Stock: snap dimensions to standard plate and bar sizes.
- Fillets: use one inside corner radius throughout; floor-to-wall fillets need a bull-nose or ball cutter.
- Machinability: 6061 and free-machining steels are cheap; stainless and titanium are slow.
- Not checked: blind hole bottoms (118 deg drill point), internal threads (<= 3 d engagement, >= M2); pocket depth only where a vertical wall faces another part of the Part.
<!-- dfm:end -->

<!-- export:begin -->
## Export

IR rebuild (build123d from cad/features.json) vs analysed cad/part.step: volume 63386.9 mm3 (+0.0000 %), bbox within 0.0000 mm: **match**. Volumes are from a 0.01 mm triangulation.

| File | Bytes | Re-import volume (mm3) | d volume % | d bbox (mm) | Match |
|---|---|---|---|---|---|
| part.step | 19077 | 63386.9 | +0.0000 | 0.0000 | yes |
| part.iges | 17820 | 63386.9 | +0.0000 | 0.0000 | yes |
| part.brep | 2862 | 63386.9 | +0.0000 | 0.0000 | yes |
| part.stl | 26084 | 63386.9 | +0.0000 | 0.0000 | yes |
| part.3mf | 7917 | 63386.9 | +0.0000 | 0.0000 | yes |
| part.dxf | 16088 | 1 outer + 1 cutout loops, area 3521.45 mm2 | -0.0013 (area) | 0.0000 | yes |

Native rebuilds: .
<!-- export:end -->
