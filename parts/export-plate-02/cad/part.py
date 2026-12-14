# export.py benchmark, STEP-import base: domain.step (plate + boss) minus the plate-01 cutout patterned 4x about Z
# and a through-all bore down the boss. Built here independently of cad/features.json, which must match it.
from build123d import *

part = import_step("domain.step")
blob = Face(Wire([Edge.make_spline([(27, -14), (25.5, -11.5), (22.5, -11.8), (21, -14), (22.5, -16.3), (25.8, -16.5)], periodic=True)]))
cut = extrude(Pos(25, 0) * Circle(4) + Pos(14, 14) * SlotCenterToCenter(8, 4) + blob, 10, both=True)
for k in range(4):
    part -= Rot(0, 0, 90 * k) * cut
part -= Cylinder(6, 30)
