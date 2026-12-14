from build123d import Box, Cylinder, Pos, Rot, Align, Axis, fillet
# Bell-crank rocker, plate in the y-z plane, thickness T along x.
# Pivot P (y20,z20), pushrod A (y80,z20), damper D (y20,z70); arm width 30, r15 bosses.
T = 8
A0 = (Align.MIN, Align.MIN, Align.MIN)
part = Pos(0, 20, 5) * Box(T, 60, 30, align=A0) + Pos(0, 5, 20) * Box(T, 30, 50, align=A0)
for y, z in [(20, 20), (80, 20), (20, 70)]:
    part = part + Pos(T / 2, y, z) * Rot(0, 90, 0) * Cylinder(15, T)
inner = part.edges().filter_by(Axis.X).filter_by(lambda e: abs(e.center().Y - 35) < 1e-3 and abs(e.center().Z - 35) < 1e-3)
part = fillet(inner, 20)  # r20 inside corner between the two arms
for y, z, r in [(20, 20, 8), (80, 20, 5), (20, 70, 5), (52, 20, 6)]:
    part = part - Pos(T / 2, y, z) * Rot(0, 90, 0) * Cylinder(r, 40)
