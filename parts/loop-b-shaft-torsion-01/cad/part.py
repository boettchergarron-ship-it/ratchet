from build123d import Cylinder, Pos, Rot
part = Pos(50, 0, 0) * Rot(0, 90, 0) * Cylinder(10, 100)  # shaft along +x, x 0..100
