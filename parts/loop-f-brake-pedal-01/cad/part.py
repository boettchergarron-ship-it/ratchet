from build123d import Box, Cylinder, Pos, Rot, Align
part = Box(18, 90, 40, align=(Align.MIN, Align.MIN, Align.MIN)) - Pos(9, 76, 20) * Rot(0, 90, 0) * Cylinder(5, 30)
