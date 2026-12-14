<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 2.5 mm coarse, 1.67 mm fine. Coarse 22297 nodes, fine 67155 nodes. Overall: **PASS**.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| mid_uz | -0.25178 | -0.25 | +0.71% | 3% | P L^3/(48 E I), I = b h^3/12, Roark 8th ed. Table 11.3 case 8 | PASS |
| sig_mid | 73.856 | 75 | -1.53% | 5% | 3 P L/(2 b h^2) tension at bottom fibre, Roark 8th ed. Table 11.3 case 8 | PASS |

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| mid_uz | -0.25189 | -0.25178 | -0.05% | Converged |
| sig_mid | 73.973 | 73.856 | -0.16% | Converged |

![fine-sf](pics/fine-sf.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| mid_uz | -0.25189 | -0.25178 |
| sig_mid | 73.973 | 73.856 |
| vm_max | 75.52 | 74.78 |
<!-- engine:end -->
