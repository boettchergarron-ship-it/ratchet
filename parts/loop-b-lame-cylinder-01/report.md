<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 3 mm coarse, 2 mm fine. Coarse 3820 nodes, fine 10184 nodes. Overall: **PASS**.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| hoop_bore | 166.77 | 166.67 | +0.06% | 5% | Lame thick cylinder: sigma_theta(a) = p (b^2 + a^2)/(b^2 - a^2), Roark 8th ed. Table 13.5 case 1 | PASS |

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| hoop_bore | 166.97 | 166.77 | -0.12% | Converged |

![fine-sf](pics/fine-sf.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| hoop_bore | 166.97 | 166.77 |
| vm_max | 231.89 | 231.67 |
<!-- engine:end -->
