from build123d import *
# r 2 cutout corners (limit 0.5), 6 mm holes, webs >= 7 mm: clean
with BuildPart() as p:
    Box(100, 60, 6)
    with BuildSketch(Plane.XY.offset(3)):
        RectangleRounded(30, 20, 2)
        with Locations((35, 20), (35, -20), (-35, 20), (-35, -20)): Circle(3)
    extrude(amount=-6, mode=Mode.SUBTRACT)
part = p.part
