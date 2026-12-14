from build123d import Cylinder, Rot
part = Rot(0, 90, 0) * (Cylinder(44.45, 12) - Cylinder(35, 12))  # ring OD 88.9, ID 70, 12 long along x (x -6..6)
