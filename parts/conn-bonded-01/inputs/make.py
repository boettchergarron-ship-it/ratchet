# run in the Docker image: python make.py  -> block.step (right half of the cantilever, x 50..100)
from build123d import Box, Align, Pos, export_step
export_step(Pos(50, 0, 0) * Box(50, 20, 10, align=(Align.MIN, Align.MIN, Align.MIN)), "block.step")
