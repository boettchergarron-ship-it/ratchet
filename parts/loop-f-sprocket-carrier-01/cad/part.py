from build123d import Box, Cylinder, Pos, Rot, Align, Axis, fillet
T = 25  # plate thickness along x
part = Box(T, 95, 45, align=(Align.MIN, Align.MIN, Align.MIN))
pocket = Box(10, 34, 27, align=(Align.CENTER, Align.CENTER, Align.CENTER))
pocket = fillet(pocket.edges().filter_by(Axis.X), 5)  # r5 inside corners for a 10 mm end mill
part = part - Pos(T - 5, 45, 22.5) * pocket  # pocket x 15..25
part = part - Pos(T / 2, 80, 22.5) * Rot(0, 90, 0) * Cylinder(6.5, 40)
part = part - Pos(T / 2, 12, 9) * Rot(0, 90, 0) * Cylinder(4.5, 40)
part = part - Pos(T / 2, 12, 36) * Rot(0, 90, 0) * Cylinder(4.5, 40)
