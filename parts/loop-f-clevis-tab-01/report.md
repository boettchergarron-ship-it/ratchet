<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 2.0 mm coarse, 1.54 mm fine. Coarse 105480 nodes, fine 224517 nodes. Overall: **PASS**.

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| vm_max | 199.29 | 200.8 | +0.76% | Converged |

Safety factor 2.29 = yield 460 / vm_max 200.8 MPa (regions excluded: none), required 1.5: PASS.

Fatigue (stress history over push, rest, Goodman, Sf 240.0 / Sut 670.0 MPa): n_min 1.762 at node 32371 [-0.741, -20.211, 15.986] (sa 100.3 MPa, sm 100.3 MPa), required 1.2: PASS.

| Spot | Node | xyz (mm) | n | sa (MPa) | sm (MPa) |
|---|---|---|---|---|---|
| 1 | 32371 | [-0.741, -20.211, 15.986] | 1.762 | 100.3 | 100.3 |
| 2 | 32378 | [3.138, -20.19, 16.085] | 1.826 | 96.77 | 96.77 |
| 3 | 32339 | [-3.875, -20.323, 15.508] | 1.869 | 94.54 | 94.54 |
| 4 | 32349 | [6.119, -20.581, 14.669] | 1.954 | 90.44 | 90.44 |
| 5 | 851 | [-3.621, -20.0, 18.58] | 1.987 | 88.95 | 88.95 |

![fine-sf](pics/fine-sf.png)
![fine-fatigue_n](pics/fine-fatigue_n.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Step | vm_max | root_vm | bore_vm |
|---|---|---|---|
| push | 200.8 | 200.8 | 110.37 |
| rest | 0 | 0 | 0 |

| Probe | Coarse | Fine |
|---|---|---|
| vm_max | 199.29 | 200.8 |
| root_vm | 199.29 | 200.8 |
| bore_vm | 108.42 | 110.37 |

| Connection | Step | Result |
|---|---|---|
| tie | push | force [0.0001, -5000.0, 0.0], moment [374954.7442, 0.0014, -275000.2685] |
| tie | rest | force [0.0, 0.0, 0.0], moment [0.0, 0.0, 0.0] |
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

IR rebuild (build123d from cad/features.json) vs analysed cad/part.step: volume 100328 mm3 (+0.0026 %), bbox within 0.0049 mm: **match**. Volumes are from a 0.01 mm triangulation.

| File | Bytes | Re-import volume (mm3) | d volume % | d bbox (mm) | Match |
|---|---|---|---|---|---|
| part.step | 65051 | 100325 | +0.0000 | 0.0000 | yes |
| part.iges | 61317 | 100325 | -0.0000 | 0.0000 | yes |
| part.brep | 21354 | 100325 | -0.0000 | 0.0000 | yes |
| part.stl | 444484 | 100311 | -0.0143 | 0.0028 | yes |
| part.3mf | 130003 | 100311 | -0.0143 | 0.0028 | yes |

Native rebuilds: .
<!-- export:end -->
