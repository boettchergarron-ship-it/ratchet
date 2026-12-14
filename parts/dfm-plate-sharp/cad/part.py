from build123d import *
# 100 x 60 x 6 plate with a 30 x 20 rectangular cutout left sharp (as-cut limit r 0.5): 4 inside_corner_r violations
part = Box(100, 60, 6) - Box(30, 20, 10)
