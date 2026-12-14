<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 2.5 mm coarse, 1.67 mm fine. Coarse 22297 nodes, fine 67155 nodes. Overall: **PASS**.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| mid_uz | -1.2588 | -1.25 | +0.71% | 3% | 5 w L^4/(384 E I), w = p b, I = b h^3/12, Roark 8th ed. Table 11.3 | PASS |
| sig_mid | 300.12 | 300 | +0.04% | 5% | w L^2/8 x (h/2)/I, bottom fibre tension, Roark 8th ed. Table 11.3 | PASS |

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| mid_uz | -1.2587 | -1.2588 | +0.01% | Converged |
| sig_mid | 300.12 | 300.12 | -0.00% | Converged |

![fine-sf](pics/fine-sf.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| mid_uz | -1.2587 | -1.2588 |
| sig_mid | 300.12 | 300.12 |
| vm_max | 315.75 | 472.37 |
<!-- engine:end -->
