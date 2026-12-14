# Design domain for export-plate-02: the R8 plate with a 30 mm boss on top (not an extrusion, so the IR imports it).
from build123d import *

part = extrude(RectangleRounded(120, 80, 8), 6) + Cylinder(15, 6, align=(Align.CENTER, Align.CENTER, Align.MIN)).moved(Location((0, 0, 6)))
