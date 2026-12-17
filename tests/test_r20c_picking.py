"""R20c: picking and setup actions, proved with real clicks on the 3D view and the Details lists (UX-142, 333, 808, 1034, 1030, 935).

One part with a round side hole (dfm-cnc-sidehole) is built for real; every step below is a mouse click or a key press on the page.
  UX-142   a Bolt asks for the round wall of a hole: a click on a flat face is refused with a one-line reason and selects nothing
  UX-333   a click on the blank space of the Head side cell ticks no face
  UX-808   a face ticked in the list replaces an unconfirmed 3D pick (no stale Apply bar); Escape clears a pending pick even from a ticked box
  UX-1034  a face the armed tool would refuse says so while the pointer is over it, and a second click on another face picks it
  UX-1030  the Push button names the direction in words and numbers
  UX-935   one click on Add load case adds one load case
Run: python -m pytest -q tests/test_r20c_picking.py   (anaconda python with playwright + chromium; the console runs in the pixi environment)
"""
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_r19l_browser import PLATE, PlateConsole  # noqa: E402
from test_run_kinds_live import pytestmark, sync_playwright  # noqa: E402,F401


@pytest.fixture()
def con(tmp_path):
    c = PlateConsole(tmp_path).start()
    try:
        c.build(PLATE)
        yield c
    finally:
        c.stop()


@pytest.fixture()
def pg(con):
    with sync_playwright() as p:
        b = p.chromium.launch()
        page = b.new_page(viewport={"width": 1600, "height": 950})
        page.goto(con.url(f"/part.html?p={PLATE}"))
        page.wait_for_selector("#featree")
        page.click("#t-rb-setup")
        page.wait_for_function("() => document.querySelector('#p-rb-setup [data-insert=\"bolt\"]') && !document.querySelector('#p-rb-setup [data-insert=\"bolt\"]').disabled", timeout=60000)
        page.wait_for_timeout(1500)
        yield page
        b.close()


def txt(pg, sel):
    return pg.evaluate("(s) => { const e = document.querySelector(s); return e ? e.innerText.replace(/\\s+/g, ' ').trim() : null; }", sel)


def prompt(pg):
    return txt(pg, "#selprompt") or ""


def face_points(pg):
    """Where each face of the model is on screen, found the way a person does: moving the pointer over the model and reading what the status line names."""
    box = pg.locator("#canvas").bounding_box()
    out = {}
    for xi in range(24):
        for yi in range(16):
            x, y = box["x"] + box["width"] * (0.05 + 0.9 * xi / 23), box["y"] + box["height"] * (0.05 + 0.9 * yi / 15)
            pg.mouse.move(x, y)
            pg.wait_for_timeout(25)
            m = re.match(r"Face (\d+)", prompt(pg))
            if m:
                out.setdefault(int(m.group(1)), (x, y, prompt(pg)))
    return out


def pick_by(points, pat):
    return next((f, x, y) for f, (x, y, t) in points.items() if re.search(pat, t))


def apply_bar(pg):
    return pg.evaluate("() => { const b = [...document.querySelectorAll('#feadetails [data-apply]')].find((e) => e.offsetParent !== null); return b ? b.innerText.trim() : null; }")


def scope_text(pg):
    return pg.evaluate("() => [...document.querySelectorAll('#feadetails .fdg-scope')].map((e) => e.innerText.trim()).join(' / ')")


def test_bolt_refuses_a_flat_face_and_takes_the_hole_wall(pg):
    pts = face_points(pg)
    flat, fx, fy = pick_by(pts, r"Flat face")
    hole, hx, hy = pick_by(pts, r"Hole")
    pg.click('#p-rb-setup [data-insert="bolt"]')
    pg.wait_for_timeout(600)
    assert "round wall of a hole" in prompt(pg)
    pg.mouse.move(fx, fy)
    pg.wait_for_timeout(200)
    assert re.search(r"flat.*round wall of a hole", prompt(pg)), prompt(pg)   # said before the click
    pg.mouse.click(fx, fy)
    pg.wait_for_timeout(400)
    msg = prompt(pg)
    print("FLAT:", msg)
    assert re.search(rf"Face {flat} is flat, not the round wall of a hole", msg), msg
    assert apply_bar(pg) in (None, "Apply"), apply_bar(pg)   # nothing was selected: no Apply bar for it
    assert pg.evaluate("() => /no face selected/.test(document.querySelector('#canvas canvas, #canvas').getAttribute('aria-label') || document.querySelector('canvas').getAttribute('aria-label'))")
    pg.mouse.click(hx, hy)
    pg.wait_for_timeout(400)
    assert apply_bar(pg) == f"Apply Face {hole}", apply_bar(pg)   # the hole wall is picked, and still waits for Apply


def test_blank_space_of_the_head_cell_ticks_no_face(pg):
    pg.click('#p-rb-setup [data-insert="bolt"]')
    pg.wait_for_selector("#feadetails [data-pickface]")
    cell = pg.locator("#feadetails tr:has(.fdg-scope) td").first
    cell.scroll_into_view_if_needed()
    bb = cell.bounding_box()
    # a point of the cell that holds no face name and no checkbox: the row's blank end (the Head row takes any face, so a
    # click on a name would rightly tick it; the point is checked, not assumed)
    x, y = bb["x"] + bb["width"] - 6, bb["y"] + bb["height"] / 2
    assert pg.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && !e.closest('.fdg-name, input'); }", [x, y]), "the test point is not blank"
    pg.mouse.click(x, y)
    pg.wait_for_timeout(500)
    assert pg.locator("#feadetails [data-pickface] input:checked").count() == 0, scope_text(pg)
    assert "No selection" in scope_text(pg)
    row = pg.locator("#feadetails [data-pickface] label").first
    row.scroll_into_view_if_needed()
    # the blank part of a row, found on the page (the row's middle can lie on the face's name, and the Head row takes any face)
    pt = pg.evaluate("""() => { const el = document.querySelector('#feadetails [data-pickface] label'); const r = el.getBoundingClientRect(), y = r.top + r.height / 2;
      for (let x = r.right - 3; x > r.left; x -= 4) { const e = document.elementFromPoint(x, y); if (e && el.contains(e) && !e.closest('.fdg-name, input')) return [x, y]; }
      return null; }""")
    assert pt, "the first row has no blank part to click"
    pg.mouse.click(pt[0], pt[1])
    pg.wait_for_timeout(300)
    assert pg.locator("#feadetails [data-pickface] input:checked").count() == 0
    pg.locator("#feadetails [data-pickface] label:has-text(\"Hole\") .fdg-name").first.click()   # the face's own words are the user's pick
    pg.wait_for_timeout(500)
    assert pg.locator("#feadetails [data-pickface] input:checked").count() == 1


def test_list_tick_replaces_a_pending_3d_pick_and_escape_clears_one(pg):
    pts = face_points(pg)
    a, ax, ay = pick_by(pts, r"facing \+Z")
    b, bx, by = pick_by(pts, r"facing \+X")
    pg.click('#p-rb-setup [data-insert="fixed"]')
    pg.wait_for_timeout(500)
    pg.mouse.click(ax, ay)
    pg.wait_for_timeout(400)
    assert apply_bar(pg) == f"Apply Face {a}"
    pg.locator(f'#feadetails [data-pickface] input[value="{b}"]').click()   # the user ticks another face in the list
    pg.wait_for_timeout(700)
    print("AFTER TICK:", scope_text(pg), "| bar:", apply_bar(pg), "| prompt:", prompt(pg))
    assert f"Face {b}" in scope_text(pg)
    assert apply_bar(pg) is None, f"a stale {apply_bar(pg)!r} bar stayed over the saved face"
    assert pg.evaluate("() => /no face selected|Face \\d+/.test(document.querySelector('canvas').getAttribute('aria-label'))")
    assert not re.search(rf"Face {a}\b", pg.evaluate("() => document.querySelector('canvas').getAttribute('aria-label')")), "the replaced pick is still selected in 3D"
    # Escape clears an unconfirmed pick even while a ticked box has the focus
    pg.mouse.click(ax, ay)
    pg.wait_for_timeout(300)
    assert apply_bar(pg) == f"Apply Face {a}"
    pg.locator(f'#feadetails [data-pickface] input[value="{b}"]').focus()
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)
    assert apply_bar(pg) is None, apply_bar(pg)


def test_held_face_says_so_before_the_click_and_another_face_is_picked_next(pg):
    pts = face_points(pg)
    held, hx, hy = pick_by(pts, r"facing \+X")
    free, fx, fy = pick_by(pts, r"facing \+Z")
    pg.click('#p-rb-setup [data-insert="fixed"]')
    pg.wait_for_timeout(500)
    pg.locator(f'#feadetails [data-pickface] input[value="{held}"]').click()
    pg.wait_for_timeout(600)
    pg.click('#p-rb-setup [data-insert="force"]')
    pg.wait_for_timeout(600)
    pg.mouse.move(hx, hy)
    pg.wait_for_timeout(300)
    hover = prompt(pg)
    print("HOVER HELD:", hover)
    assert re.search(rf"Face {held}.*already held by a Fixed Support", hover), hover
    pg.mouse.click(hx, hy)
    pg.wait_for_timeout(300)
    assert re.search(r"Pick another face", prompt(pg)), prompt(pg)
    assert apply_bar(pg) in (None, "Apply")
    pg.mouse.click(fx, fy)   # no turn of the view: another visible face is picked
    pg.wait_for_timeout(400)
    assert apply_bar(pg) == f"Apply Face {free}", apply_bar(pg)


def test_push_button_names_the_direction(pg):
    pts = face_points(pg)
    face, x, y = pick_by(pts, r"facing \+X")
    pg.click('#p-rb-setup [data-insert="force"]')
    pg.wait_for_timeout(600)
    pg.locator(f'#feadetails [data-pickface] input[value="{face}"]').click()
    pg.wait_for_timeout(500)
    pg.locator('#feadetails [data-t="vec3"][data-ax="0"]').first.fill("500")
    pg.keyboard.press("Enter")
    pg.wait_for_timeout(700)
    if not pg.locator("#feadetails [data-push]").count():
        print("NO PUSH:", txt(pg, "#feadetails")[:900])
    note = pg.locator("#feadetails [data-push]").locator("xpath=..").inner_text(timeout=3000)
    print("PUSH:", note)
    assert re.search(r"Push into Face", note)
    assert re.search(r"into the part", note) and re.search(r"[-+]X", note) and re.search(r"X -?500.*Y .*Z ", note), note


def test_add_load_case_adds_one(pg):
    cases = lambda: pg.locator('#featree .tn').evaluate_all("els => els.filter((e) => /^step\\/\\d+$/.test(e.dataset.fea || '')).length")
    before = cases()
    pg.click('#p-rb-setup [data-insert="step"]')
    pg.wait_for_timeout(800)
    after = cases()
    assert after - before == 1, (before, after)
