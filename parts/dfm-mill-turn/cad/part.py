from build123d import *
import math
# turned hub: through bore with an internal relief chamber (undercut, unreachable along the axis: fails cnc_3axis, fine as turned) and 4 milled axial holes: clean under mill_turn
body = Cylinder(30, 40) - Cylinder(10, 100) - Cylinder(16, 10)
for i in range(4): body -= Pos(22 * math.cos(i * math.pi / 2), 22 * math.sin(i * math.pi / 2), 0) * Cylinder(2.5, 100)
part = body
