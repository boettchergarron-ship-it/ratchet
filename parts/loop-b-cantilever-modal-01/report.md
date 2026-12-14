<!-- engine:begin -->
## Analysis (engine)

Modal, C3D10. Mesh 2.5 mm coarse, 1.67 mm fine. Coarse 16822 nodes, fine 50143 nodes. Overall: **PASS**.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| f1 | 363.28 | 362.39 | +0.25% | 3% | Euler-Bernoulli weak-axis bending (I_y=b h^3/12=1666.67) f1=(1.8751^2/2pi) sqrt(E I/(rho A L^4)), Roark 8th ed. Table 8.2 | PASS |
| f2 | 717.67 | 724.78 | -0.98% | 3% | Euler-Bernoulli strong-axis bending (I_z=h b^3/12=6666.67) f2=(1.8751^2/2pi) sqrt(E I/(rho A L^4)), Roark 8th ed. Table 8.2 | PASS |

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| f1 | 363.37 | 363.28 | -0.02% | Converged |
| f2 | 717.82 | 717.67 | -0.02% | Converged |

![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| f1 | 363.37 | 363.28 |
| f2 | 717.82 | 717.67 |
<!-- engine:end -->
