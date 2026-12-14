from build123d import *
# two 8 x 20 slots 2 mm apart (limit 3 mm): one min_web violation
with BuildPart() as p:
    Box(100, 60, 6)
    with BuildSketch(Plane.XY.offset(3)):
        with Locations((-5, 0), (5, 0)): SlotOverall(20, 8, rotation=90)
    extrude(amount=-6, mode=Mode.SUBTRACT)
part = p.part
