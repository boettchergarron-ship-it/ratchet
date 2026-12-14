from build123d import *
# 6 mm deep pocket with r 3 corners (limit max(1, 6/3) = 2), a 6 mm through hole 2 mm from the edge: clean
with BuildPart() as p:
    Box(50, 40, 15)
    with BuildSketch(Plane.XY.offset(7.5)):
        RectangleRounded(30, 20, 3)
    extrude(amount=-6, mode=Mode.SUBTRACT)
part = p.part - Pos(20, 14, 0) * Cylinder(3, 20)
