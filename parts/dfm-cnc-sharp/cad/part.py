from build123d import *
# 6 mm deep 30 x 20 pocket with sharp vertical corners (limit max(1, 6/3) = 2 mm) and r 1.5 fillets on a second pocket: 4 sharp + 4 small inside_corner_r
cut = fillet(Box(12, 12, 10).edges().filter_by(Axis.Z), 1.5)
part = Box(80, 40, 15) - Pos(-15, 0, 7.5) * Box(30, 20, 12) - Pos(20, 0, 7.5) * cut
