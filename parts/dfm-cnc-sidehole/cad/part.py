from build123d import *
# 6 mm hole along X through a 50 x 40 x 20 block: its faces cannot be seen from +Z or -Z: reachable violation
part = Box(50, 40, 20) - Cylinder(3, 60, rotation=(0, 90, 0))
