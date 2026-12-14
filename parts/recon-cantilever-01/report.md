<!-- topo:begin -->
## Topology optimisation (BESO)

Target volume fraction 0.5, reached 0.5001. Mass 0.05025 kg of a domain 0.1005 kg. Compliance 81.718 vs 48.241 for the full domain (ratio 1.694). 46 iterations, converged. Filter 4 mm, 267 of 9139 elements kept solid (2.8% vol: LOADBOX), constraints: extrude Z.

| Iteration | Volume fraction | Compliance |
|---|---|---|
| 0 | 1.0000 | 48.241 |
| 5 | 0.9066 | 49.983 |
| 10 | 0.8222 | 52.863 |
| 15 | 0.7458 | 56.833 |
| 20 | 0.6769 | 61.655 |
| 25 | 0.6146 | 67.903 |
| 30 | 0.5582 | 73.776 |
| 35 | 0.5073 | 83.179 |
| 40 | 0.5000 | 82.163 |
| 45 | 0.5001 | 81.718 |
| final | 0.5001 | 81.718 |

Topology gives a layout, not a Part: re-model cad/part.py from cad/topo.stl, then run the full engine (and size.py) on it.
<!-- topo:end -->

<!-- recon:begin -->
## Recon (topology layout to Part)

Mode profile_2d, process profile_2d. DFM limits from dfm.py: web 3.0 mm, inside corner radius 0.5 mm, slot 2.0 mm, hole 1.5 mm. Params {'iso': 0.5, 'web_mm': 3.0, 'corner_r_mm': 0.5}.

Base body: native sketch + extrude (the mid-thickness section reproduces the domain within 0.1%). 6 cutout(s) from 6 seed loop(s). Volume fraction 0.5277 of the domain (topology layout 0.5001), mass 0.05303 kg, 1 solid(s).

Measured on the final cutouts: min_web_mm 3.064, min_corner_r_mm 1.041, min_hole_d_mm 5.648, notches 2.

| DFM rule | Limit | How | Measured |
|---|---|---|---|
| inside_corner_r_mm | 0.5 | opening of every cutout by 1 mm: all cutout corners (concave material corners) rounded | 1.041 |
| min_slot_mm | 2.0 | the same opening removes any cutout narrower than 2 mm |  |
| min_web_mm | 3.0 | cutouts kept 3 mm clear of keep/bc/load elements; material thinner than 3 mm: 1 bridge(s) and 1 pinch point(s) thickened (load path), 4 dangling sliver(s) cut away; 2 cutout(s) open through the domain edge where the layout is void there | 3.064 |
| min_hole_d_mm | 1.5 | cutouts with a smaller inscribed circle dropped | 5.648 |

cad/part.py rebuilds this from cad/recon.npz and cad/params.json and writes cad/features.json each run. Next: full engine run, then size.py on iso / web_mm / corner_r_mm.
<!-- recon:end -->
<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 2 mm coarse, 1.33 mm fine. Coarse 11371 nodes, fine 31319 nodes. Overall: **PASS**.

![fine-sf](pics/fine-sf.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| tip_uy | -0.075991 | -0.07607 |
<!-- engine:end -->
