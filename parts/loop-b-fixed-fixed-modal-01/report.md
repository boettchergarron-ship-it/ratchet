<!-- engine:begin -->
## Analysis (engine)

Modal, C3D10. Mesh 2.5 mm coarse, 1.67 mm fine. Coarse 44442 nodes, fine 133420 nodes. Overall: **PASS**.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| f1 | 324.37 | 324.28 | +0.03% | 3% | Euler-Bernoulli fixed-fixed weak-axis bending (I_y=b h^3/12=1666.67) f1=(4.73004^2/2pi)*sqrt(E I/(rho A L^4)), Roark 8th ed. Table 8.2 | PASS |
| f2 | 639.7 | 648.56 | -1.37% | 3% | Euler-Bernoulli fixed-fixed strong-axis bending (I_z=b^3 h/12=6666.67) f2=(4.73004^2/2pi)*sqrt(E I/(rho A L^4)), Roark 8th ed. Table 8.2 | PASS |

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| f1 | 324.43 | 324.37 | -0.02% | Converged |
| f2 | 639.8 | 639.7 | -0.01% | Converged |

![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| f1 | 324.43 | 324.37 |
| f2 | 639.8 | 639.7 |
<!-- engine:end -->
