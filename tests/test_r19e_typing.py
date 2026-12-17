"""UX R19e: typing into a field (UX-993, 385, 354, 025), real key events at human speed in Chromium.
Run: python -m pytest -q tests/test_r19e_typing.py   (needs playwright + chromium; skipped without them)
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import sync_playwright  # noqa: E402

APP = Path(__file__).resolve().parents[1]
FIXTURES = APP / "console" / "fixtures"
SAMPLE = APP / "console" / "sample-block"


import itertools
_N = itertools.count()


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


@pytest.fixture(scope="module")
def site():
    tmp = Path(tempfile.mkdtemp(prefix="r19e-"))
    parts = tmp / "parts"
    shutil.copytree(FIXTURES, parts)
    shutil.copytree(parts / "front-upright", parts / "ready-part")
    shutil.copytree(SAMPLE, parts / "ready-part", dirs_exist_ok=True)
    b = json.loads((parts / "ready-part" / "brief.json").read_text(encoding="utf-8"))
    b["part"] = "ready-part"
    (parts / "ready-part" / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    port = free_port()
    env = dict(os.environ, PARTS_DIR=str(parts), PORT=str(port), HOST="127.0.0.1")
    proc = subprocess.Popen([sys.executable, "console/server.py"], cwd=APP, env=env, stdout=open(tmp / "server.log", "wb"), stderr=subprocess.STDOUT)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(base + "/healthz", timeout=2).status == 200:
                    break
            except OSError:
                time.sleep(0.3)
        else:
            raise RuntimeError("console did not start")
        with sync_playwright() as pw:
            br = pw.chromium.launch(headless=True)
            yield base, br, parts
            br.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def part_page(site, part="ready-part", w=1440):
    base, br, parts = site
    fresh = f"{part}-{next(_N)}"   # every test starts from a part that has no load yet
    shutil.copytree(parts / part, parts / fresh)
    b = json.loads((parts / fresh / "brief.json").read_text(encoding="utf-8"))
    b["part"] = fresh
    (parts / fresh / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    pg = br.new_context(viewport={"width": w, "height": 900}).new_page()
    pg.goto(f"{base}/part.html?p={fresh}")
    pg.wait_for_selector("#t-rb-setup")
    pg.wait_for_timeout(1500)
    return pg


def human_type(pg, text, gap=300):
    for ch in text:
        pg.keyboard.press(ch)
        pg.wait_for_timeout(gap)   # a slow typist: longer than the save pause, so every keystroke sees a settled page


def new_force(pg):
    pg.click("#t-rb-setup")
    pg.click('[data-insert="force"]')
    pg.wait_for_function("() => document.activeElement && document.activeElement.dataset && document.activeElement.dataset.k === 'vector'")
    pg.wait_for_timeout(600)


STATE = "() => { const a = document.activeElement; return { k: a.dataset && a.dataset.k, ax: a.dataset && a.dataset.ax, v: a.value, c: a.selectionStart, xyz: [...document.querySelectorAll('#feadetails [data-t=vec3]')].map((i) => i.value) }; }"


@pytest.mark.parametrize("gap", [250, 1000, 1600])   # inside the save pause, and a second or more apart: the report typed 2, 0, 0 a second apart
def test_force_x_takes_every_keystroke_in_order(site, gap):
    pg = part_page(site)
    new_force(pg)
    first = pg.evaluate(STATE)
    assert first["k"] == "vector" and first["ax"] == "0"   # UX-385: the box that shows the focus ring is the one that gets the keys
    for n, ch in enumerate("200", 1):
        pg.keyboard.press(ch)
        pg.wait_for_timeout(gap)
        st = pg.evaluate(STATE)
        assert (st["k"], st["ax"]) == ("vector", "0"), f"focus left the X box after key {n}"
        assert st["v"] == "200"[:n] and st["c"] == n, f"after key {n}: {st}"
    assert pg.evaluate(STATE)["xyz"] == ["200", "0", "0"]


def test_tab_moves_on_and_each_box_keeps_its_own_text(site):
    pg = part_page(site)
    new_force(pg)
    human_type(pg, "5", 700)
    pg.keyboard.press("Tab")
    pg.wait_for_timeout(700)
    st = pg.evaluate(STATE)
    assert (st["k"], st["ax"]) == ("vector", "1"), st   # Tab lands in Y with its content selected
    human_type(pg, "30", 700)
    assert pg.evaluate(STATE)["xyz"] == ["5", "30", "0"]


def test_caret_stays_where_it_was_put(site):
    pg = part_page(site)
    new_force(pg)
    human_type(pg, "13", 500)
    pg.keyboard.press("ArrowLeft")
    pg.wait_for_timeout(500)
    human_type(pg, "2", 1200)   # past an autosave redraw
    st = pg.evaluate(STATE)
    assert st["v"] == "123" and st["c"] == 2, st
    human_type(pg, "4", 500)
    assert pg.evaluate(STATE)["v"] == "1243"


def test_focus_selects_content_for_clicks_tab_and_code(site):
    pg = part_page(site)
    new_force(pg)
    sel = "() => { const a = document.activeElement; return [a.selectionStart, a.selectionEnd, a.value.length]; }"
    assert pg.evaluate(sel) == [0, 1, 1]   # the programmatic focus took the whole "0"
    human_type(pg, "75", 300)
    pg.click('#feadetails [data-ax="1"]')
    assert pg.evaluate(sel) == [0, 1, 1]   # a click selects it too
    pg.evaluate("() => document.querySelector('#feadetails [data-ax=\"0\"]').focus()")
    assert pg.evaluate(sel) == [0, 2, 2]   # code-driven focus
    pg.click('#feadetails [data-ax="0"]')   # a second click puts the caret down
    pg.keyboard.press("End")
    assert pg.evaluate(sel)[0] == 2


def test_new_part_form_typing_and_create_stays_in_view(site):
    base, br, _ = site
    for w, h in ((1280, 720), (1920, 900)):
        pg = br.new_context(viewport={"width": w, "height": h}).new_page()
        pg.goto(base + "/")
        pg.wait_for_selector("#newpartbtn")
        pg.click("#newpartbtn")
        pg.click("#src-block") if pg.query_selector("#src-block") else pg.check('input[name="model_src"][value="block"]')
        pg.wait_for_timeout(300)
        pg.focus("#blk_l")
        human_type(pg, "120", 400)
        assert pg.input_value("#blk_l") == "120"
        # the primary action is in the window whatever the scroll (top of the form, the end of it)
        form_end = pg.evaluate("() => document.getElementById('intake').getBoundingClientRect().bottom + scrollY")
        for y in (0, 400, form_end - h // 2, form_end - 200):   # every place the form is on screen, down to its last lines
            pg.evaluate("(y) => window.scrollTo(0, y)", y)
            pg.wait_for_timeout(150)
            box = pg.evaluate("() => { const r = document.getElementById('go').getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; }")
            assert box[0] >= 0 and box[1] <= box[2], f"Create part is out of view at {w}x{h}, scroll {y}: {box}"
        pg.context.close()


# UX R21d: Tab out of every editable Details field kind must land on the next control and keep it across an autosave redraw.
# A redraw without a typed-in box (Tab had just landed, nothing typed yet) used to drop focus to the page: it hit once in a few runs.
KEY = "(a) => (a && a.dataset && a.dataset.k ? `${a.dataset.k}/${a.dataset.ax ?? ''}` : a ? `${a.tagName}:${(a.textContent || a.id || '').slice(0, 20)}` : 'none')"
FIELDS = "() => [...document.querySelectorAll('#feadetails [data-k]')].filter((e) => !e.disabled && e.offsetParent && ['num', 'int', 'vec3', 'text', 'select'].includes(e.dataset.t)).map((e) => ({ k: e.dataset.k, ax: e.dataset.ax ?? null, t: e.dataset.t }))"
WHERE = "(sel) => { const a = document.activeElement; return { in: !!(a && a.closest && a.closest('#feadetails')), key: (a && a.dataset && a.dataset.k) ? a.dataset.k + '/' + (a.dataset.ax ?? '') : (a ? a.tagName + ':' + (a.textContent || a.id || '').slice(0, 20) : 'none'), v: a ? a.value : null }; }"


@pytest.mark.parametrize("insert", ["force", "cylindrical"])   # force: vec3 boxes; cylindrical: text, select and vec3
def test_tab_from_every_field_kind_keeps_focus_and_text_across_autosave(site, insert):
    pg = part_page(site)
    pg.click("#t-rb-setup")
    btn = pg.query_selector(f'[data-insert="{insert}"]')
    if not btn or btn.is_disabled():
        pytest.skip(f"{insert} cannot be added on this part")
    btn.click()
    pg.wait_for_timeout(900)
    fields = pg.evaluate(FIELDS)
    assert fields, "no editable field in Details"
    seen = set()
    for f in fields[:-1]:
        sel = f'#feadetails [data-k="{f["k"]}"]' + (f'[data-ax="{f["ax"]}"]' if f["ax"] is not None else "")
        pg.focus(sel)
        if f["t"] != "select":
            pg.keyboard.press("7")
            pg.wait_for_timeout(200)
        pg.keyboard.press("Tab")
        pg.wait_for_timeout(150)
        landed = pg.evaluate(WHERE, None)
        assert landed["in"], f"Tab left Details from {f}: {landed}"
        pg.wait_for_timeout(1400)   # an autosave and its redraw come in this window
        after = pg.evaluate(WHERE, None)
        assert after["in"] and after["key"] == landed["key"], f"after {f}: focus was {landed['key']}, then {after}"
        assert after["v"] == landed["v"], f"after {f}: the box lost its text {landed['v']!r} -> {after['v']!r}"
        if f["t"] != "select":
            assert "7" in pg.evaluate("(s) => document.querySelector(s).value", sel), f"{f} lost the typed 7"
        seen.add(f["t"])
    assert len(seen) >= (3 if insert == "cylindrical" else 1), seen
