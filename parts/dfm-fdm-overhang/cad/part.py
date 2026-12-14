from build123d import *
# XZ profile extruded 10 mm in Y; the ledge underside is 60 deg from vertical (limit 45): overhang violation
part = extrude(Plane.XZ * Polygon((0, 0), (10, 0), (10, 10), (18.66, 15), (18.66, 20), (0, 20), align=None), amount=10)
