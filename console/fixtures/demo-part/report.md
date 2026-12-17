<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 1 mm coarse, 0.667 mm fine. Coarse 8407 nodes, fine 25694 nodes. Overall: **PASS**.

Material: 6061-T6 (E 68900 MPa, nu 0.33, yield 276 MPa).
Supports: ROOT held in x, y, z.
Loads: force on TIP, vector [0, 0, -200] N.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| tip_uz | -0.075095 | -0.0743 | +1.07% | 10% | FL^3/3EI | PASS |

| Convergence (limit 5%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| tip_uz | -0.075000356 | -0.075095034 | +0.13% | Converged |
| verdict stress (outside ZONE) | 82.881039 | 83.630958 | +0.90% | Converged |

Safety factor 3.30 = yield 276 / criteria stress vm_max 83.6 MPa @ step static (regions excluded: ZONE) at node 4037 [2.002, 0.947, 0.0], required 1.5: PASS.

![fine-sf](pics/fine-sf.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| tip_uz | -0.075000356 | -0.075095034 |
| vm_max | 82.881039 | 83.752937 |

| Equilibrium (fine) | Applied force (N) | Reactions + applied force (N) | Residual | Applied moment (N mm, origin) | Reactions + applied moment (N mm) | Residual |
|---|---|---|---|---|---|---|
| static | [0.0, 0.0, -200.0] | [8.203e-06, 3.5575e-07, -1.01e-07] | 4.11e-06% of applied force 200 N | [-1000.0, 4000.0, 0.0] | [-2.99467e-06, 4.21899e-06, -3.85849e-05] | 8.5e-07% of 4583 N mm, the larger of applied moment 4123 N mm and 200 N x model size 22.9 mm |
<!-- engine:end -->
