# NAFEMS LE10: quarter elliptic annulus, z in [-300, 300]. The engine splits it at z=0 (setup mesh.split_planes).
from build123d import Pos, Align, Ellipse, Rectangle, extrude
part = Pos(0, 0, -300) * extrude((Ellipse(3250, 2750) - Ellipse(2000, 1000)) & Rectangle(4000, 4000, align=(Align.MIN, Align.MIN)), 600)
