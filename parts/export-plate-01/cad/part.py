# export.py benchmark: 120 x 80 x 6 plate, R8 corners, centre hole; a circle + slot + spline cutout patterned 4x about Z;
# an 8 mm blind cut (through the 6 mm plate, so the part stays a 2D profile) at (45, -25) mirrored about YZ. Built here independently of cad/features.json, which must match it.
from build123d import *

plate = extrude(RectangleRounded(120, 80, 8), 6) - Cylinder(6, 6, align=(Align.CENTER, Align.CENTER, Align.MIN))
blob = Face(Wire([Edge.make_spline([(27, -14), (25.5, -11.5), (22.5, -11.8), (21, -14), (22.5, -16.3), (25.8, -16.5)], periodic=True)]))
cut = extrude(Pos(25, 0) * Circle(4) + Pos(14, 14) * SlotCenterToCenter(8, 4) + blob, 10, both=True)
for k in range(4):
    plate -= Rot(0, 0, 90 * k) * cut
hole = Pos(45, -25, -2) * Cylinder(3, 8, align=(Align.CENTER, Align.CENTER, Align.MIN))
part = plate - hole - mirror(hole, Plane.YZ)
