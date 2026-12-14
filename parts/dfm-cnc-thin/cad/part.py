from build123d import *
# 40 x 30 x 20 block, 10 mm deep pocket (corners r 4 >= depth/3) that leaves a 0.5 mm wall at +X: min_wall violation
cut = Box(34.5, 20, 12)
cut = fillet(cut.edges().filter_by(Axis.Z), 4)
part = Box(40, 30, 20) - Pos(2.25, 0, 6) * cut
