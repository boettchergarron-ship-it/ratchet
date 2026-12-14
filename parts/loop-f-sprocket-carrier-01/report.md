<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 4.0 mm coarse, 2.5 mm fine. Coarse 32829 nodes, fine 107493 nodes. Overall: **PASS**.

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| vm_max | 177.93 | 180.31 | +1.33% | Converged |

Safety factor 2.79 = yield 503 / vm_max 180.3 MPa (regions excluded: ROOTZONE, TIP) at node 13902 [24.602, 11.603, 4.518], required 1.5: PASS.

Fatigue (stress history over push, rest, Goodman, Sf 159.0 / Sut 572.0 MPa): n_min 1.488 at node 16639 [0.469, 12.272, 40.492] (sa 83.64 MPa, sm 83.64 MPa), required 1.2: PASS.

| Spot | Node | xyz (mm) | n | sa (MPa) | sm (MPa) |
|---|---|---|---|---|---|
| 1 | 16639 | [0.469, 12.272, 40.492] | 1.488 | 83.64 | 83.64 |
| 2 | 13894 | [0.398, 12.397, 4.518] | 1.511 | 82.32 | 82.32 |
| 3 | 7 | [0.0, 12.0, 31.5] | 1.685 | 73.83 | 73.83 |
| 4 | 13942 | [0.497, 11.686, 13.489] | 1.695 | 73.41 | 73.41 |
| 5 | 13902 | [24.602, 11.603, 4.518] | 1.764 | 90.15 | 0.0 |

![fine-sf](pics/fine-sf.png)
![fine-fatigue_n](pics/fine-fatigue_n.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Step | vm_max | root_vm |
|---|---|---|
| push | 180.31 | 94.328 |
| rest | 0 | 0 |

| Probe | Coarse | Fine |
|---|---|---|
| vm_max | 177.93 | 180.31 |
| root_vm | 88.085 | 94.328 |

| Equilibrium (fine) | Applied force (N) | Reactions + applied force (N) | Residual | Applied moment (N mm, origin) | Reactions + applied moment (N mm) | Residual |
|---|---|---|---|---|---|---|
| push | [3000.0, 0.0, 0.0] | [-6.3313e-05, 0.000176997, -1.2447e-05] | 6.28e-06% | [0.0, 66811.5, -285000.0] | [-0.00357946, -0.000770054, 0.00308263] | 1.48e-06% |
| rest | [0.0, 0.0, 0.0] | [0.0, 0.0, 0.0] | n/a | [0.0, 0.0, 0.0] | [0.0, 0.0, 0.0] | n/a |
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

IR rebuild (build123d from cad/features.json) vs analysed cad/part.step: volume 91413.4 mm3 (+0.0000 %), bbox within 0.0000 mm: **match**. Volumes are from a 0.01 mm triangulation.

| File | Bytes | Re-import volume (mm3) | d volume % | d bbox (mm) | Match |
|---|---|---|---|---|---|
| part.step | 57068 | 91413.4 | +0.0000 | 0.0000 | yes |
| part.iges | 53055 | 91413.4 | +0.0000 | 0.0000 | yes |
| part.brep | 9489 | 91413.4 | +0.0000 | 0.0000 | yes |
| part.stl | 103284 | 91413.4 | -0.0000 | 0.0000 | yes |
| part.3mf | 27016 | 91413.4 | +0.0000 | 0.0000 | yes |

Native rebuilds: .
<!-- export:end -->
