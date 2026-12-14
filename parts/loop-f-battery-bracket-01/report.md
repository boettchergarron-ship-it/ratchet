<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 3.0 mm coarse, 1.5 mm fine. Coarse 22440 nodes, fine 155810 nodes. Overall: **PASS**.

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| vm_max | 63.571 | 63.8 | +0.36% | Converged |

Safety factor 4.33 = yield 276 / vm_max 63.8 MPa (regions excluded: ROOTZONE, TIP), required 1.5: PASS.

Fatigue (stress history over push, pull, Goodman, Sf 130.0 / Sut 310.0 MPa): n_min 2.038 at node 32529 [14.0, 6.306, 3.129] (sa 63.8 MPa, sm 0.0 MPa), required 1.2: PASS.

| Spot | Node | xyz (mm) | n | sa (MPa) | sm (MPa) |
|---|---|---|---|---|---|
| 1 | 32529 | [14.0, 6.306, 3.129] | 2.038 | 63.8 | 0.0 |
| 2 | 11224 | [0.0, 6.306, 3.129] | 2.039 | 63.77 | 0.0 |
| 3 | 30187 | [14.0, 6.273, 46.233] | 2.040 | 63.73 | 0.0 |
| 4 | 8882 | [0.0, 6.273, 46.233] | 2.040 | 63.73 | 0.0 |
| 5 | 29416 | [14.0, 6.936, 6.069] | 2.066 | 62.92 | 0.0 |

![fine-sf](pics/fine-sf.png)
![fine-fatigue_n](pics/fine-fatigue_n.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Step | vm_max |
|---|---|
| push | 63.8 |
| pull | 63.8 |

| Probe | Coarse | Fine |
|---|---|---|
| vm_max | 63.571 | 63.8 |
<!-- engine:end -->
<!-- dfm:begin -->
## DFM (cnc_3axis, aluminium 6061-t6, e 69 gpa, nu 0.33, yield 276 mpa): clean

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

IR rebuild (build123d from cad/features.json) vs analysed cad/part.step: volume 53845.8 mm3 (-0.0000 %), bbox within 0.0000 mm: **match**. Volumes are from a 0.01 mm triangulation.

| File | Bytes | Re-import volume (mm3) | d volume % | d bbox (mm) | Match |
|---|---|---|---|---|---|
| part.step | 19077 | 53845.8 | +0.0000 | 0.0000 | yes |
| part.iges | 17820 | 53845.8 | +0.0000 | 0.0000 | yes |
| part.brep | 2862 | 53845.8 | -0.0000 | 0.0000 | yes |
| part.stl | 26084 | 53845.8 | +0.0000 | 0.0000 | yes |
| part.3mf | 7749 | 53845.8 | +0.0000 | 0.0000 | yes |
| part.dxf | 16090 | 1 outer + 1 cutout loops, area 3846.03 mm2 | -0.0024 (area) | 0.0000 | yes |

Native rebuilds: .
<!-- export:end -->
