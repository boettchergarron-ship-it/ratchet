from build123d import *
# stepped shaft with an 8 mm bore (80/8 = 10 d, at the limit) and a flat cut on the 20 mm diameter: revolution violation
shaft = Cylinder(10, 60) + Pos(0, 0, 40) * Cylinder(6, 20) - Cylinder(4, 100)
part = shaft - Pos(0, 13, 0) * Box(30, 10, 10)
