# run in the Docker image: python make.py  -> upper.step (upper plate, z 10..20, same hole)
from build123d import Box, Cylinder, Align, Pos, export_step
p = Pos(0, 0, 10) * Box(40, 40, 10, align=(Align.MIN, Align.MIN, Align.MIN)) - Pos(20, 20, 10) * Cylinder(4.5, 10, align=(Align.CENTER, Align.CENTER, Align.MIN))
export_step(p, "upper.step")
