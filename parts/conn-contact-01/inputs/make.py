# run in the Docker image: python make.py  -> upper.step (z 10..20)
from build123d import Box, Align, Pos, export_step
export_step(Pos(0, 0, 10) * Box(20, 20, 10, align=(Align.MIN, Align.MIN, Align.MIN)), "upper.step")
