<!-- engine:begin -->
## Analysis (engine)

Static, C3D10. Mesh 5 mm coarse, 3.33 mm fine. Coarse 13778 nodes, fine 42921 nodes. Overall: **PASS**.

| Check | FEA | Target | Error | Limit | Source | Result |
|---|---|---|---|---|---|---|
| tau_surface | 127.37 | 127.3 | +0.06% | 5% | tau_max = 2T/(pi r^3), Roark solid shaft in pure torsion | PASS |

| Convergence (limit 2%) | Coarse | Fine | Change | Result |
|---|---|---|---|---|
| tau_surface | 127.93 | 127.37 | -0.43% | Converged |

![fine-sf](pics/fine-sf.png)
![fine-mises](pics/fine-mises.png)
![fine-umag](pics/fine-umag.png)

| Probe | Coarse | Fine |
|---|---|---|
| tau_surface | 127.93 | 127.37 |
| vm_max | 221.9 | 221.05 |

| Connection | Step | Result |
|---|---|---|
| torque | static | u [-0.0, -0.0, 0.0], rot [0.0166, 0.0, -0.0], force [0, 0, 0], moment [200000, 0, 0] |
| ROOT | static | force [0.0, 0.0, -0.0001], moment [-200000.0001, -0.0001, 0.0] |
<!-- engine:end -->
