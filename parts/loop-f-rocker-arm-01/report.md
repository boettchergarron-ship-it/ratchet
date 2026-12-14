<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 3.0 mm coarse, 1.88 mm fine. Coarse 15587 nodes, fine 51349 nodes. Overall: **PASS**.

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| vm_max | 267 | 268.56 | +0.58% | Converged |

Safety factor 1.71 = yield 460 / vm_max 268.6 MPa (regions excluded: none) at node 7568 [4.799, 42.223, 39.613], required 1.5: PASS.

Fatigue (stress history over push, rest, Goodman, Sf 240.0 / Sut 670.0 MPa): n_min 1.787 at node 7568 [4.799, 42.223, 39.613] (sa 134.28 MPa, sm 0.0 MPa), required 1.2: PASS.

| Spot | Node | xyz (mm) | n | sa (MPa) | sm (MPa) |
|---|---|---|---|---|---|
| 1 | 7568 | [4.799, 42.223, 39.613] | 1.787 | 134.28 | 0.0 |
| 2 | 12338 | [4.692, 14.577, 14.119] | 1.793 | 98.55 | 98.55 |
| 3 | 7640 | [0.8, 42.582, 39.322] | 1.810 | 132.6 | 0.0 |
| 4 | 12122 | [0.804, 14.51, 14.181] | 1.813 | 97.47 | 97.47 |
| 5 | 7818 | [3.201, 45.283, 37.519] | 1.816 | 132.18 | 0.0 |

![fine-sf](pics/fine-sf.png)
![fine-fatigue_n](pics/fine-fatigue_n.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Step | vm_max | push_root_vm | damp_root_vm |
|---|---|---|---|
| push | 268.56 | 142.17 | 115.75 |
| rest | 0 | 0 | 0 |

| Probe | Coarse | Fine |
|---|---|---|
| vm_max | 267 | 268.56 |
| push_root_vm | 141.46 | 142.17 |
| damp_root_vm | 115.63 | 115.75 |

| Connection | Step | Result |
|---|---|---|
| pivot | push | force [-0.0, -5999.9996, -5000.0001], moment [0.0007, 0.0052, 0.0003] |
| pivot | rest | force [0.0, 0.0, 0.0], moment [0.0, 0.0, 0.0] |
| damper | push | force [-0.0, 5999.9996, -0.0], moment [-0.0, 0.0, 0.0] |
| damper | rest | force [0.0, 0.0, 0.0], moment [0.0, 0.0, 0.0] |

| Equilibrium (fine) | Applied force (N) | Reactions + applied force (N) | Residual | Applied moment (N mm, origin) | Reactions + applied moment (N mm) | Residual |
|---|---|---|---|---|---|---|
| push | [0.0, 0.0, 5000.0] | [-6.23562e-10, 1.1e-05, -6.1001e-05] | 1.24e-06% | [400000.0, -20000.0, 0.0] | [0.00158003, 0.000408676, 0.000358363] | 2.77e-07% |
| rest | [0.0, 0.0, 0.0] | [0.0, 0.0, 0.0] | n/a | [0.0, 0.0, 0.0] | [0.0, 0.0, 0.0] | n/a |
<!-- engine:end -->
<!-- dfm:begin -->
## DFM (cnc_3axis, steel aisi 4130 normalized, e 205 gpa, nu 0.29, yield 460 mpa, sut 670 mpa, density 7.85 g/cc): clean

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

IR rebuild (build123d from cad/features.json) vs analysed cad/part.step: volume 28584.8 mm3 (-0.0000 %), bbox within 0.0000 mm: **match**. Volumes are from a 0.01 mm triangulation.

| File | Bytes | Re-import volume (mm3) | d volume % | d bbox (mm) | Match |
|---|---|---|---|---|---|
| part.step | 44789 | 28584.8 | +0.0000 | 0.0000 | yes |
| part.iges | 47385 | 28584.8 | +0.0000 | 0.0000 | yes |
| part.brep | 8575 | 28584.8 | +0.0000 | 0.0000 | yes |
| part.stl | 140284 | 28585.1 | +0.0007 | 0.0000 | yes |
| part.3mf | 39208 | 28585.1 | +0.0007 | 0.0000 | yes |
| part.dxf | 17000 | 1 outer + 4 cutout loops, area 3573.08 mm2 | -0.0008 (area) | 0.0000 | yes |

Native rebuilds: .
<!-- export:end -->
