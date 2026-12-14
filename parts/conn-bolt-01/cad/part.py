from build123d import Box, Cylinder, Align, Pos
part = Box(40, 40, 10, align=(Align.MIN, Align.MIN, Align.MIN)) - Pos(20, 20, 0) * Cylinder(4.5, 10, align=(Align.CENTER, Align.CENTER, Align.MIN))  # lower plate, z 0..10, 9 mm hole
