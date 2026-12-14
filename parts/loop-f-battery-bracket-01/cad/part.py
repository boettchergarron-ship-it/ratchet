from build123d import Box, Cylinder, Pos, Rot, Align
part = Box(14, 80, 50, align=(Align.MIN, Align.MIN, Align.MIN)) - Pos(7, 65, 25) * Rot(0, 90, 0) * Cylinder(7, 30)
