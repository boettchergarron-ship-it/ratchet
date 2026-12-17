"""R21b, proved in a real browser: report page (UX-1022 one verdict, plots without blank bands), zip note, picking behind a held face, load arrow before Apply.
Run: python -m pytest -q tests/test_r21b_browser.py   (anaconda python with playwright + chromium; the console runs in the pixi environment)
"""
import json
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_run_kinds_live as K  # noqa: E402
from test_r19l_browser import PLATE, PlateConsole  # noqa: E402
from test_r20c_picking import apply_bar, face_points, pick_by, prompt  # noqa: E402,F401
from test_r20d_browser import Con  # noqa: E402
from test_run_kinds_live import sync_playwright  # noqa: E402

pytestmark = K.pytestmark
APP = K.APP


@pytest.fixture()
def con(tmp_path):
    c = Con(tmp_path).start()
    try:
        yield c
    finally:
        c.stop()


@pytest.fixture()
def br():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


def report_page(br, con, w=1440):
    pg = br.new_context(viewport={"width": w, "height": 900}).new_page()
    pg.goto(con.url("/report.html?p=demo-part"))
    pg.wait_for_selector("#verdict:not([hidden])", timeout=20000)
    pg.wait_for_timeout(1200)
    return pg


def test_verdict_is_shown_once_not_as_a_banner_plus_an_overall_card(br, con):
    """UX-1022: the banner carries the verdict, so the summary has no 'Overall' row repeating it (a pass and a fail)."""
    for passed in (True, False):
        f = con.parts / "demo-part" / "results.json"
        r = json.loads(f.read_text(encoding="utf-8"))
        r["pass"] = passed
        if not passed and r.get("sf"): r["sf"]["value"] = 0.5
        f.write_text(json.dumps(r), encoding="utf-8")
        pg = report_page(br, con)
        banner = pg.inner_text("#verdict")
        dts = pg.evaluate("() => [...document.querySelectorAll('#sum dt')].map((e) => e.textContent.trim())")
        print(passed, "BANNER:", banner[:80].replace("\n", " "), "DT:", dts)
        assert re.search(r"PASS|FAIL", banner), banner
        assert "Overall" not in dts, dts


def test_plots_have_no_wide_blank_bands(br, con):
    """UX-1016 leftover: a result picture drawn now has a small share of blank rows between its first and last drawn row."""
    pd = con.parts / "demo-part"
    script = ("import sys; sys.path.insert(0, sys.argv[1]); import pics; print(pics._run_tag(sys.argv[2], 'fine', ('sf',)))")
    out = subprocess.run([K.PIXI_PY, "-c", script, str(APP), str(pd)], capture_output=True, text=True, env=con.env, timeout=150)
    assert "fine-sf.png" in out.stdout, out.stdout + out.stderr
    pg = report_page(br, con)
    pg.wait_for_selector("img.repimg", timeout=15000)
    share = pg.evaluate("""async () => {
      const im = [...document.querySelectorAll('img.repimg')].find((i) => /fine-sf/.test(i.src)); if (!im) return -1;
      await im.decode().catch(() => 0);
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data, ink = [];
      for (let y = 0; y < c.height; y++) { let on = false; for (let k = 0; k < c.width; k++) { const i = (y * c.width + k) * 4; if (d[i] < 245 || d[i + 1] < 245 || d[i + 2] < 245) { on = true; break; } } ink.push(on); }
      const a = ink.indexOf(true), b = ink.lastIndexOf(true); return ink.slice(a, b).filter((v) => !v).length / c.height; }""")
    print("BLANK SHARE:", share)
    assert 0 <= share < 0.25, share


def test_zip_without_a_report_says_so_on_the_report_page(br, con):
    """The zip button's tooltip says what the zip holds: with no report.md in it, the report page says there is no written report."""
    pd = con.parts / "demo-part"
    (pd / "report.md").unlink()
    import io, zipfile
    z = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(con.url("/api/parts/demo-part/deliverable.zip")).read()))
    assert not any(n.endswith("/report.md") for n in z.namelist())
    pg = br.new_context(viewport={"width": 1440, "height": 900}).new_page()
    pg.goto(con.url("/report.html?p=demo-part"))
    pg.wait_for_timeout(3000)
    title = pg.get_attribute("#zip", "title") or ""
    print("ZIP TITLE:", title)
    assert re.search(r"no written report", title, re.I), title


@pytest.fixture()
def plate(tmp_path):
    c = PlateConsole(tmp_path).start()
    try:
        c.build(PLATE)
        with sync_playwright() as p:
            b = p.chromium.launch()
            page = b.new_page(viewport={"width": 1600, "height": 950})
            page.goto(c.url(f"/part.html?p={PLATE}"))
            page.wait_for_selector("#featree")
            page.click("#t-rb-setup")
            page.wait_for_function("() => document.querySelector('#p-rb-setup [data-insert=\"bolt\"]') && !document.querySelector('#p-rb-setup [data-insert=\"bolt\"]').disabled", timeout=60000)
            page.wait_for_timeout(1500)
            yield page
            b.close()
    finally:
        c.stop()


def test_second_click_on_a_held_face_picks_the_free_face_behind_it(plate):
    """UX-1034 leftover: the click on a held face is refused and says another click takes the face behind it; that click picks it."""
    pg = plate
    pts = face_points(pg)
    held, hx, hy = pick_by(pts, r"facing \+X")
    pg.click('#p-rb-setup [data-insert="fixed"]')
    pg.wait_for_timeout(500)
    pg.locator(f'#feadetails [data-pickface] input[value="{held}"]').click()
    pg.wait_for_timeout(600)
    pg.click('#p-rb-setup [data-insert="force"]')
    pg.wait_for_timeout(600)
    pg.mouse.click(hx, hy)
    pg.wait_for_timeout(400)
    first = prompt(pg)
    print("FIRST:", first)
    assert "Pick another face" in first and "again" in first, first
    pg.mouse.click(hx, hy)
    pg.wait_for_timeout(500)
    bar = apply_bar(pg)
    print("SECOND bar:", bar)
    assert bar and re.fullmatch(r"Apply Face \d+", bar) and bar != f"Apply Face {held}", bar


def test_load_arrow_is_drawn_on_a_picked_face_before_apply(plate):
    """UX-1030 leftover: a Force with a picked but not applied face already shows its arrow on that face."""
    pg = plate
    pts = face_points(pg)
    face, x, y = pick_by(pts, r"facing \+Z")
    pg.click('#p-rb-setup [data-insert="force"]')
    pg.wait_for_timeout(600)
    assert pg.evaluate("() => window.feaHost.loadArrows()") == []
    pg.mouse.click(x, y)
    pg.wait_for_timeout(700)
    assert apply_bar(pg) == f"Apply Face {face}", apply_bar(pg)
    arrows = pg.evaluate("() => window.feaHost.loadArrows()")
    print("ARROWS:", arrows)
    assert arrows == [face], arrows
