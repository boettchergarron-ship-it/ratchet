from build123d import Cylinder, Pos, Rot
part = Pos(100, 0, 0) * Rot(0, 90, 0) * Cylinder(10, 200)  # shaft along +x, x 0..200
