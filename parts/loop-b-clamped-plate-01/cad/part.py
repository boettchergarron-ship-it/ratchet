from build123d import Box, Cylinder, Pos
# quarter of a clamped circular plate: disc radius a=50 mm, thickness h=5 mm, x>=0, y>=0, z 0..5
part = (Pos(0, 0, 2.5) * Cylinder(50, 5)) & (Pos(25, 25, 2.5) * Box(50, 50, 5))
