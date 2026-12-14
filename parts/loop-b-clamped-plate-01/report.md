<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 2.0 mm coarse, 1.33 mm fine. Coarse 11267 nodes, fine 34413 nodes. Overall: **PASS**.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| center_uz | -0.17677 | -0.1784 | -0.91% | 3% | w0 = q a^4/(64 D) + q a^2/(4 k G h) (bending 0.1706 + Mindlin/Roark shear deflection 0.0078, k=5/6), clamped circular plate, Roark 8th ed. Table 11.2 case 10b + sec. 11.3 shear | PASS |
| sig_center | 194.67 | 195 | -0.17% | 5% | sigma_center = 6 M_c/h^2, M_c = q a^2 (1+nu)/16, clamped circular plate, Roark 8th ed. Table 11.2 case 10b | PASS |

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| center_uz | -0.17647 | -0.17677 | +0.17% | Converged |
| sig_center | 194.53 | 194.67 | +0.08% | Converged |

![fine-sf](pics/fine-sf.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| center_uz | -0.17647 | -0.17677 |
| sig_center | 194.53 | 194.67 |
| vm_max | 265.33 | 284.75 |
<!-- engine:end -->
