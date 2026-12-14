from build123d import *
# L bracket from 2 mm sheet, inside bend r 1 (6061-T6 needs 2t = 4): bend_r violation; plus a 1 mm hole (needs >= t = 2)
part = Box(42, 20, 32, align=Align.MIN) - Pos(2, 0, 2) * Box(42, 20, 32, align=Align.MIN)
at = lambda x, z: [e for e in part.edges().filter_by(Axis.Y) if abs(e.center().X - x) < 1e-6 and abs(e.center().Z - z) < 1e-6]
part = fillet(at(2, 2), 1); part = fillet(at(0, 0), 3)
part = part - Pos(20, 10, 1) * Cylinder(0.5, 5)
