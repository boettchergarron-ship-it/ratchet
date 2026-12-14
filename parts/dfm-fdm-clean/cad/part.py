from build123d import *
# same ledge at 30 deg from vertical: clean
part = extrude(Plane.XZ * Polygon((0, 0), (10, 0), (10, 10), (12.887, 15), (12.887, 20), (0, 20), align=None), amount=10)
