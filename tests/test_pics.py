"""Self-check: python tests/test_pics.py (numpy + matplotlib; run with pixi run python). No FEA: a synthetic viz JSON."""
import json, os, shutil, tempfile
import numpy as np
import sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # the app folder (pics.py)
import pics


def ext(v, node, step, xyz=(0, 0, 0)):
    return {"value": v, "node": node, "xyz": list(xyz), "step": step}


def synth():
    V = [0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]  # one tet, 4 faces
    T = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]
    f = {"mises": [40, 50, 60, 70], "sf": [7.5, 6, 5, 4.3], "umag": [0, .1, .1, .1], "fatigue_n": [2.5, 2.5, 2.5, 1.9]}
    # extremes deliberately differ from the drawn corner range: a midside node (7) decides them
    x = {"mises": {"max": ext(200.0, 7, "s2", (5, 0, 0)), "min": ext(40.0, 2, "s2")},
         "sf": {"max": ext(10.0, 9, "s2"), "min": ext(1.5, 7, "s2", (5, 0, 0))},
         "umag": {"max": ext(0.1, 3, "s2"), "min": ext(0.0, 1, "s2")},
         "fatigue_n": {"max": ext(10.0, 4, None), "min": ext(1.4, 7, None)}}
    return {"tag": "fine", "vertices": V, "triangles": T, "face_ids": [1, 2, 3, 4], "fields": f, "excluded": [0], "step": "s2", "extremes": x}


def test_pics_numbers_come_from_viz_extremes():
    vz, d = synth(), tempfile.mkdtemp(prefix="pics-")
    try:
        os.makedirs(os.path.join(d, "viz"))
        json.dump(vz, open(os.path.join(d, "viz", "fine.json"), "w"))
        done = pics.run(d, "fine")
        assert sorted(done) == ["fine-fatigue_n.png", "fine-mises.png", "fine-sf.png", "fine-umag.png"], done
        for n in done: assert os.path.getsize(os.path.join(d, "pics", n)) > 1000, n
        for fld, e in vz["extremes"].items():
            lab = pics.labels(vz, fld)
            assert lab["min"] == e["min"] and lab["max"] == e["max"]
            assert f"min {e['min']['value']:.4g}" in lab["suptitle"] and "node" not in lab["suptitle"] and "mesh" not in lab["suptitle"], lab["suptitle"]  # short title: no node numbers (W2a)
            if fld in ("sf", "fatigue_n"):  # capped at 10 in viz.py
                assert ", shown up to 10" in lab["suptitle"], lab["suptitle"]
            else:
                assert f"max {e['max']['value']:.4g}" in lab["suptitle"], lab["suptitle"]
        sf = pics.labels(vz, "sf")
        assert sf["lo"] == 1.5 and abs(sf["hi"] - 10.0) < 1e-9 and "clipped" not in sf["suptitle"], sf  # the bar runs to the cap of 10 (top tick "10+"); the top colour is light moss, so no black SF plot (tests/test_sf_ramp.py)
        assert "step s2" in pics.labels(vz, "mises")["suptitle"] and "step" not in pics.labels(vz, "fatigue_n")["suptitle"]
        m = pics.labels(vz, "mises")
        assert m["lo"] == 40.0 and m["hi"] == 200.0 and "clipped" not in m["suptitle"], m
        import copy  # SF 10 or more at every node (all capped): no "min 10 (node 1)", which reads as the safety factor
        vc = copy.deepcopy(vz); vc["extremes"]["sf"]["min"].update(value=10.0, node=1); vc["extremes"]["sf"]["max"].update(value=10.0)
        t_ = pics.labels(vc, "sf")["suptitle"]
        assert "10 or more everywhere (capped at 10)" in t_ and "min 10" not in t_ and "node" not in t_, t_
        print("pics_numbers_come_from_viz_extremes: PASS")
    finally:
        shutil.rmtree(d, ignore_errors=True)


def test_excluded_and_nan_nodes_render():  # a NaN node inside an excluded zone must not leave a white (no colour) sliver: pics.run still writes every field
    vz, d = synth(), tempfile.mkdtemp(prefix="pics-")
    try:
        vz["fields"]["mises"] = [float("nan"), 50, 60, 70]; vz["fields"]["sf"] = [float("nan"), 6, 5, 4.3]
        os.makedirs(os.path.join(d, "viz"))
        json.dump(vz, open(os.path.join(d, "viz", "fine.json"), "w"))
        done = pics.run(d, "fine")
        for n in done: assert os.path.getsize(os.path.join(d, "pics", n)) > 1000, n
        print("excluded_and_nan_nodes_render: PASS")
    finally:
        shutil.rmtree(d, ignore_errors=True)


def test_inspect_labels_only_visible_faces():  # hand-worked: tet O(0,0,0) X(10,0,0) Y(0,10,0) Z(0,0,10); faces 1=z0 bottom, 2=y0, 3=x0, 4=slanted
    V = np.array([[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]], float)
    T = np.array([[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]])  # outward normals: -z, -y, -x, (1,1,1)
    fid = np.array([1, 2, 3, 4])
    for az, want in ((-50, {2, 4}), (130, {3, 4})):  # eye dir at -50 deg: (+x -y +z) sees -y, slanted; at 130 deg: (-x +y +z) sees -x, slanted
        xy, order, facing, z_tri, basis = pics.view(V, T, az)
        got = pics.visible_face_ids(V, xy, order, z_tri, basis, T, fid)
        assert got == want, (az, got, want)
    png = pics.face_label_picture({"vertices": V.ravel().tolist(), "triangles": T.ravel().tolist(), "face_ids": fid.tolist()},
                                  [{"id": i, "centroid": c} for i, c in ((1, [3.3, 3.3, 0]), (2, [3.3, 0, 3.3]), (3, [0, 3.3, 3.3]), (4, [5, 5, 5]))])
    assert png[:8] == b"\x89PNG\r\n\x1a\n", png[:8]
    print("inspect_labels_only_visible_faces: PASS")


def test_hidden_face_gets_no_label_anchor():  # hand-worked: wall face 5 at x=10 (y,z in [-20,40]) hides triangle face 6 at x=0 (around y=5,z=5) at az -50
    V = np.array([[10, -20, -20], [10, 40, -20], [10, 40, 40], [10, -20, 40], [0, 5, 5], [0, 6, 5], [0, 5, 6]], float)
    T = np.array([[0, 1, 2], [0, 2, 3], [4, 5, 6]])
    fid = np.array([5, 5, 6])
    xy, order, facing, z_tri, basis = pics.view(V, T, -50)
    anchors = pics.visible_face_anchors(V, xy, order, z_tri, basis, T, fid)
    assert set(anchors) == {5}, anchors  # face 6 is behind the wall: no label anchor at its projected centroid
    cen = [xy[t].mean(0) for t in (0, 1)]
    ax_, ay_ = anchors[5]
    assert any(abs(ax_ - cx) < 1e-9 and abs(ay_ - cy) < 1e-9 for cx, cy in cen), (anchors[5], cen)  # anchor is a visible triangle centroid of face 5
    print("hidden_face_gets_no_label_anchor: PASS")


def test_modal_mode_shapes_each_get_pictures():  # modes 2 and up come from viz/fine--mode-N.json; each gets its own umag picture, after mode 1 (fine-umag)
    vz, d = synth(), tempfile.mkdtemp(prefix="pics-")
    try:
        os.makedirs(os.path.join(d, "viz"))
        for m in (1, 2, 3):
            v = {**vz, "mode": m, "fields": {"umag": vz["fields"]["umag"]}, "extremes": {"umag": vz["extremes"]["umag"]}}
            json.dump(v, open(os.path.join(d, "viz", "fine.json" if m == 1 else f"fine--mode-{m}.json"), "w"))
        done = pics.run(d, "fine")
        assert done == ["fine-mode-1-umag.png", "fine-mode-2-umag.png", "fine-mode-3-umag.png"], done  # no double dash; mode 1 named like the others
        for n in done: assert os.path.getsize(os.path.join(d, "pics", n)) > 1000, n
        print("modal_mode_shapes_each_get_pictures: PASS")
    finally:
        shutil.rmtree(d, ignore_errors=True)


def test_collapsed_range_gets_one_value_label():  # every SF node capped at 10, or min == max: the bar is labelled with the one value, no 0..1 offset scale
    import copy, matplotlib.pyplot as plt
    vz = synth()
    vc = copy.deepcopy(vz); vc["extremes"]["sf"]["min"].update(value=10.0, node=1); vc["extremes"]["sf"]["max"].update(value=10.0)
    vc["fields"]["sf"] = [10.0] * 4
    assert pics.labels(vc, "sf")["single"] == "10 or more" and pics.labels(vz, "sf")["single"] is None
    vm = copy.deepcopy(vz); vm["extremes"]["mises"]["min"].update(value=120.0); vm["extremes"]["mises"]["max"].update(value=120.0)
    assert pics.labels(vm, "mises")["single"] == "120", pics.labels(vm, "mises")
    figs, real_close = [], plt.close
    pics.plt.close = lambda f: figs.append(f)  # keep the figure to read its colour bar ticks
    try:
        pics.render(vc, "sf", os.path.join(tempfile.mkdtemp(prefix="pics-"), "sf.png"), pics.shared(vc))
        pics.render(vm, "mises", os.path.join(tempfile.mkdtemp(prefix="pics-"), "m.png"), pics.shared(vm))
    finally:
        pics.plt.close = real_close
    for fig, want in zip(figs, ("10 or more", "120")):
        fig.canvas.draw()
        cax = fig.axes[-1]
        texts = [t.get_text() for t in cax.yaxis.get_majorticklabels()]
        assert texts == [want], (texts, want)
        assert cax.yaxis.get_offset_text().get_text() == "", cax.yaxis.get_offset_text().get_text()
        real_close(fig)
    print("collapsed_range_gets_one_value_label: PASS")


test_pics_numbers_come_from_viz_extremes()
test_excluded_and_nan_nodes_render()
test_inspect_labels_only_visible_faces()
test_hidden_face_gets_no_label_anchor()
test_modal_mode_shapes_each_get_pictures()
def _render_figure(vz, field):  # the render's figure, kept open (pics.render closes it through plt.close)
    import matplotlib.pyplot as plt
    figs, real_close = [], plt.close
    pics.plt.close = lambda f: figs.append(f)
    try:
        pics.render(vz, field, os.path.join(tempfile.mkdtemp(prefix="pics-"), f"{field}.png"), pics.shared(vz))
    finally:
        pics.plt.close = real_close
    figs[0].canvas.draw()
    return figs[0]


def _grey_faces(fig):  # faces drawn in GREY (r = g = b before shading): viridis and the Ratchet ramp are never grey
    from matplotlib.collections import PolyCollection
    pc = [c for c in fig.axes[0].collections if isinstance(c, PolyCollection)][0]
    fc = pc.get_facecolors()
    return int(np.sum((np.abs(fc[:, 0] - fc[:, 1]) < 1e-6) & (np.abs(fc[:, 1] - fc[:, 2]) < 1e-6)))


def test_deflection_keeps_criteria_excluded_nodes():  # criteria.exclude is a stress/SF rule; deflection greys only mating-body nodes (excluded_umag)
    vz = synth()  # node 0 is a criteria.exclude node; viz.py writes excluded_umag without it
    vz["excluded_umag"] = []
    assert "grey = excluded" not in pics.labels(vz, "umag")["suptitle"], pics.labels(vz, "umag")["suptitle"]
    assert "grey = excluded" in pics.labels(vz, "sf")["suptitle"], pics.labels(vz, "sf")["suptitle"]
    sh = pics.shared(vz)
    assert sh["ex"][0] and not sh["ex_u"][0]  # node 0 is greyed in SF, not in deflection
    assert _grey_faces(_render_figure(vz, "umag")) == 0
    assert _grey_faces(_render_figure(vz, "sf")) >= 1
    vz["excluded_umag"] = [2]  # a mating-body node is still greyed in deflection
    assert pics.shared(vz)["ex_u"][2] and _grey_faces(_render_figure(vz, "umag")) >= 1
    print("deflection_keeps_criteria_excluded_nodes: PASS")


def test_capped_sf_draws_cap_colour_at_bar_top():  # every node at the SF cap (10 or more): the part is the top of the bar and the '10 or more' tick sits there
    import copy
    vc = copy.deepcopy(synth()); vc["extremes"]["sf"]["min"].update(value=10.0, node=1); vc["extremes"]["sf"]["max"].update(value=10.0)
    vc["fields"]["sf"] = [10.0] * 4; vc["excluded"] = []
    fig = _render_figure(vc, "sf")
    cax = fig.axes[-1]
    assert pics.labels(vc, "sf")["single"] == "10 or more"
    lo_, hi_ = cax.get_ylim()
    assert abs(hi_ - 10.0) < 1e-9 and lo_ < 10.0 - 0.5, (lo_, hi_)  # value 10 is the top of the bar
    ticks = [(t, tl.get_text()) for t, tl in zip(cax.yaxis.get_majorticklocs(), cax.yaxis.get_majorticklabels())]
    assert any(abs(t - 10.0) < 1e-9 and txt == "10 or more" for t, txt in ticks), ticks
    assert _grey_faces(fig) == 0  # the whole part is coloured (in the cap colour), none greyed
    print("capped_sf_draws_cap_colour_at_bar_top: PASS")


def _cube_vz():  # a 10 mm cube, stress 1..8 at its corners, the max at a point on face 1 (z = 0.3)
    V = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]]
    T = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]
    return {"vertices": [c for v in V for c in v], "triangles": [i for t in T for i in t], "tag": "fine", "face_ids": [1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6],
            "fields": {"mises": [1.0, 2, 3, 4, 5, 6, 7, 8]}, "excluded": [], "step": "static",
            "extremes": {"mises": {"min": {"value": 1.0, "node": 0, "xyz": V[0]}, "max": {"value": 179.0, "node": 8237, "xyz": [5, 5, 0.3]}}}}


def test_plot_font_title_and_label_placement():  # W2a / UX-726: page font, short title without node numbers, one value label that sits outside the part
    assert pics.matplotlib.rcParams["font.family"][0] == "Barlow", pics.matplotlib.rcParams["font.family"]  # the console page's font (app/fonts/barlow-400.ttf), not DejaVu
    vz, grabbed, real = _cube_vz(), [], pics.plt.close
    pics.plt.close = lambda fig: grabbed.append(fig)
    try: pics.render(vz, "mises", os.path.join(tempfile.mkdtemp(prefix="w2a-"), "m.png"), pics.shared(vz))
    finally: pics.plt.close = real
    fig = grabbed[0]
    title = fig._suptitle.get_text()
    assert "node" not in title.lower() and "8237" not in title and "mesh" not in title and "max 179" in title, title
    notes = [(ax, t) for ax in fig.axes for t in ax.texts if hasattr(t, "xyann")]
    assert len(notes) == 1, [t.get_text() for _, t in notes]  # the value is written once, not once per view
    ax, t = notes[0]
    assert t.get_text() == "max 179" and "hidden" not in t.get_text()
    ys = np.concatenate([np.asarray(c.get_paths()[i].vertices)[:, 1] for c in ax.collections if type(c).__name__ == "PolyCollection" for i in range(len(c.get_paths()))])
    y0, y1 = ys.min(), ys.max()  # the part's extent on screen (data units)
    assert t.xyann[1] > y1 or t.xyann[1] < y0, (t.xyann, y0, y1)  # the label's anchor is outside the part's outline, so it does not cover the model
    print("plot_font_title_and_label_placement: PASS")


test_plot_font_title_and_label_placement()

def test_title_is_one_short_line_and_the_rest_is_the_caption():  # W4: "Safety factor, min 3.3" on top; the range, grey note and circled spot sit under the picture
    vz = _cube_vz()
    lab = pics.labels(vz, "mises")
    assert lab["head"] == "von Mises stress, max 179 MPa", lab["head"]
    assert "\n" not in lab["head"] and len(lab["head"]) <= 40 and "step" not in lab["head"] and "grey" not in lab["head"] and "up to" not in lab["head"]
    sf = {**vz, "fields": {**vz["fields"], "sf": [1.5, 6, 5, 4, 10, 10, 10, 10]}, "extremes": {**vz["extremes"], "sf": {"min": {"value": 1.5, "node": 0, "xyz": [0, 0, 0]}, "max": {"value": 10.0, "node": 4, "xyz": [0, 0, 10]}}}, "excluded": [7]}
    ls = pics.labels(sf, "sf")
    assert ls["head"] == "Safety factor, min 1.5", ls["head"]
    assert ls["caption"] == "Min 1.5, shown up to 10 (grey = excluded)", ls["caption"]
    grabbed, real = [], pics.plt.close
    pics.plt.close = lambda fig: grabbed.append(fig)
    try: pics.render(sf, "sf", os.path.join(tempfile.mkdtemp(prefix="w4-"), "s.png"), pics.shared(sf))
    finally: pics.plt.close = real
    fig = grabbed[0]
    assert fig._suptitle.get_text() == "Safety factor, min 1.5", fig._suptitle.get_text()  # one line on the picture
    cap = fig.texts[-1].get_text()
    assert "shown up to 10" in cap and "grey = excluded" in cap and "circled" in cap, cap  # and the rest is the caption under it
    print("title_one_short_line: PASS")


test_title_is_one_short_line_and_the_rest_is_the_caption()

test_collapsed_range_gets_one_value_label()
test_deflection_keeps_criteria_excluded_nodes()
test_capped_sf_draws_cap_colour_at_bar_top()
print("test_pics OK")


def test_every_picture_text_lands_on_the_report_type_scale():  # R19m / UX-984: at the size the report shows a picture, none of its text is above the body text
    import re, struct, matplotlib.figure, matplotlib.text
    js = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "console", "static", "md.js"), encoding="utf-8").read()
    density = float(re.search(r"export const PIC_DENSITY = ([\d.]+);", js).group(1))  # the report shows a picture at 1/density of its pixels
    body_px = 13.0  # the smallest body text that shows a picture (part page report tab); the report page's is 14
    seen = []
    orig = matplotlib.figure.Figure.savefig
    def spy(self, fname, *a, **k):
        if isinstance(fname, str): seen.append((self.dpi, [(t.get_text(), t.get_fontsize()) for t in self.findobj(matplotlib.text.Text) if t.get_text().strip() and t.get_visible()]))
        return orig(self, fname, *a, **k)
    matplotlib.figure.Figure.savefig = spy
    vz, d = synth(), tempfile.mkdtemp(prefix="pics-")
    try:
        sh = pics.shared(vz); done = []  # in this process: the worker processes of pics.run would not carry the spy
        for fld in ("sf", "fatigue_n", "mises", "umag"):
            done.append(f"{fld}.png"); pics.render(vz, fld, os.path.join(d, f"{fld}.png"), sh)
        assert len(seen) == 4, seen
        for dpi, texts in seen:
            for t, pt in texts:
                assert pt * dpi / 72 / density <= body_px + 0.01, f"picture text {t[:30]!r} is {pt * dpi / 72 / density:.1f} px at display size, above the {body_px:g} px body text"
        for n in done:
            b = open(os.path.join(d, n), "rb").read(); w, h = struct.unpack(">II", b[16:24])
            assert w / density <= 720 and h / density <= 400, f"{n} shows at {w / density:.0f} x {h / density:.0f} px: a card, not a figure"
    finally:
        matplotlib.figure.Figure.savefig = orig; shutil.rmtree(d, ignore_errors=True)
