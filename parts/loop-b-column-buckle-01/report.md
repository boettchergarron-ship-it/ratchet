<!-- engine:begin -->
## Analysis (engine)

Buckle, C3D10. Mesh 2.5 mm coarse, 1.67 mm fine. Coarse 22297 nodes, fine 67155 nodes. Overall: **PASS**.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| bf1 | 20.504 | 20.56 | -0.27% | 3% | Euler fixed-free pi^2 E I_min/(4 L^2)/1000 N, I_min = b*h^3/12, Roark 8th ed. Table 10.1 case 1 | PASS |

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| bf1 | 20.504 | 20.504 | +0.00% | Converged |

![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| bf1 | 20.504 | 20.504 |
| bf2 | 81.054 | 81.056 |
| bf3 | 181.72 | 181.71 |
| bf4 | 489.9 | 489.87 |
<!-- engine:end -->
