from build123d import *
# 1 mm hole in a 7 mm plate (limit max(1.5, 0.2 t) = 1.5 mm): one min_hole_d violation
part = Box(100, 60, 7) - Cylinder(0.5, 10)
