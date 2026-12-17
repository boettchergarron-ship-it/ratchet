"""R20d, proved in a real browser: a part without a model, the New part form, Get it made, examples.
UX-1019 (no model: nothing tells the person to do what is off), UX-122 + UX-1025 (Get it made without a model; one title per panel),
UX-1018 (footer error follows the fields), UX-025 + UX-051 (the two create paths: clicks counted), UX-125 (title in words),
UX-1036 (the zip note is the zip's own answer), UX-450 (an example row's words come from its stage).
Run: python -m pytest -q tests/test_r20d_browser.py   (anaconda python with playwright + chromium; the console runs in the pixi environment)
R20D_APP=<another checkout's app folder> runs the same test against that code (the "before" run of the report)."""
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_run_kinds_live as K  # noqa: E402
from test_run_kinds_live import Console, sync_playwright  # noqa: E402

pytestmark = K.pytestmark
CODE = Path(os.environ.get("R20D_APP") or K.APP)
STEP = (CODE / "console" / "static" / "sample-block.step").read_bytes()
FIX = CODE / "console" / "fixtures"


class Con(Console):
    def start(self):
        self.parts.mkdir(parents=True, exist_ok=True)
        shutil.copytree(FIX / "demo-part", self.parts / "demo-part")
        self.log = open(self.tmp / "console.log", "wb")
        self.proc = subprocess.Popen([K.PIXI_PY, str(CODE / "console" / "server.py")], cwd=CODE, env=self.env, stdout=self.log, stderr=subprocess.STDOUT)
        for _ in range(80):
            try:
                urllib.request.urlopen(self.url("/healthz"), timeout=1).read()
                return self
            except OSError:
                time.sleep(0.5)
        raise RuntimeError("console did not start")

    def make_nomodel(self, part="nomodel"):
        b = "xx"
        fields = dict(title="No model part", part=part, material="6061-T6", process="cnc_3axis", objective="Minimum mass", load_cases="")
        body = "".join(f'--{b}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n' for k, v in fields.items()) + f"--{b}--\r\n"
        req = urllib.request.Request(self.url("/api/parts"), data=body.encode(), headers={"Content-Type": f"multipart/form-data; boundary={b}"}, method="POST")
        urllib.request.urlopen(req).read()


@pytest.fixture(scope="module")
def con(tmp_path_factory):
    c = Con(tmp_path_factory.mktemp("r20d")).start()
    c.make_nomodel()
    try:
        yield c
    finally:
        c.stop()


@pytest.fixture(scope="module")
def br():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


def page(br, con, path="/", w=1440):
    pg = br.new_context(viewport={"width": w, "height": 900}).new_page()
    pg.goto(con.url(path))
    return pg


def parts(con):
    return {p["part"] for p in con.api("/api/parts")[1]}


def test_block_path_clicks(br, con):
    """UX-025: before, New part + the block radio (+ a Title when empty) + Create part; after, one click and the part exists."""
    pg = page(br, con)
    pg.wait_for_selector("#parts li[data-part]")
    before = parts(con)
    clicks = 0
    if pg.query_selector("#blockbtn"):
        pg.click("#blockbtn"); clicks += 1
    else:
        pg.click("#newpartbtn"); clicks += 1
        pg.click("label[for=src-block], #src-block", force=True); clicks += 1
        if not pg.input_value("#title").strip():
            pg.fill("#title", "Block 100x30x10"); clicks += 1
        pg.click("#go"); clicks += 1
    pg.wait_for_url("**/part.html?p=*", timeout=15000)
    made = parts(con) - before
    print("BLOCK clicks:", clicks, made)
    assert len(made) == 1
    assert clicks == 1, f"making a block took {clicks} actions"
    pid = next(iter(made))
    assert pid.startswith("block-"), pid   # the id is words and digits, not the size's multiplication signs dropped
    assert con.api(f"/api/parts/{pid}")[1]["props"], "the block has its model"


def test_step_path_clicks_and_title_words(br, con):
    """UX-051 + UX-125: before, button + file + Create part; after, button + file. Title 'Brake pedal', id 'brake-pedal'."""
    pg = page(br, con)
    pg.wait_for_selector("#parts li[data-part]")
    before = parts(con)
    clicks = 0
    with pg.expect_file_chooser() as fc:
        pg.click("#stepbtn"); clicks += 1
    fc.value.set_files({"name": "brake-pedal.step", "mimeType": "application/step", "buffer": STEP}); clicks += 1
    pg.wait_for_timeout(1500)
    if "part.html" not in pg.url:
        assert pg.input_value("#title") == "Brake pedal", pg.input_value("#title")   # the title is words on the old code too
        pg.click("#go"); clicks += 1
    pg.wait_for_url("**/part.html?p=*", timeout=15000)
    made = parts(con) - before
    print("STEP clicks:", clicks, made)
    assert made == {"brake-pedal"}, made
    assert next(p for p in con.api("/api/parts")[1] if p["part"] == "brake-pedal")["title"] == "Brake pedal"
    assert clicks == 2, f"a STEP file took {clicks} actions"


def test_footer_error_follows_the_fields(br, con):
    """UX-1018: after a failed Create, fixing the listed fields updates, then removes, the red footer line."""
    pg = page(br, con)
    pg.wait_for_selector("#parts li[data-part]")
    pg.click("#newpartbtn")
    pg.click("#go")
    foot = lambda: pg.inner_text("#e-_").strip()
    assert "Part model" in foot() and "Title" in foot(), foot()
    pg.fill("#title", "Some bracket")
    pg.wait_for_timeout(100)
    assert "Title" not in foot() and "Part model" in foot(), foot()
    pg.set_input_files("#part_model", {"name": "x.step", "mimeType": "application/step", "buffer": STEP})
    pg.wait_for_timeout(100)
    assert foot() == "", foot()


def test_no_model_part_says_add_a_model(br, con):
    """UX-1019 + UX-122: every visible sentence of a part with no model says to add one; Get it made offers no shops or quote."""
    pg = page(br, con, "/part.html?p=nomodel")
    pg.wait_for_selector("#pid", state="attached")
    pg.wait_for_timeout(2500)
    text = pg.evaluate("() => document.body.innerText")
    bad = [l for l in text.splitlines() if __import__('re').search(r"press (the )?Full check|add (a )?supports? and loads?|set up the part", l, __import__('re').I) and '3D model' not in l]
    print("NO-MODEL instructions:", bad)
    assert not bad, bad
    assert "3D model" in text
    make = pg.evaluate("() => { const e = document.getElementById('makecard'); return e ? e.innerText : ''; }")
    print("MAKE:", make[:200].replace("\n", " / "))
    assert not __import__('re').search(r"send as|Quantity|Run the check first|Xometry", make), make
    assert "no 3d model" in make.lower(), make


def test_get_it_made_title_once_while_open(br, con):
    """UX-1025: the open panel is named once (the header button is the control that opens it)."""
    pg = page(br, con, "/part.html?p=demo-part")
    pg.wait_for_selector("#getmade")
    pg.wait_for_timeout(1500)
    pg.click("#getmade")
    pg.wait_for_timeout(500)
    n = pg.evaluate("""() => [...document.querySelectorAll('body *')].filter((e) => e.id !== 'getmade' && !e.children.length && /^\\s*Get it made\\s*$/.test(e.textContent)
      && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden' && !(e.getBoundingClientRect().width <= 1 && e.getBoundingClientRect().height <= 1)).map((e) => e.tagName + '#' + e.id)""")
    print("TITLES:", n)
    assert len(n) == 1, n


def test_zip_note_is_the_zips_own_answer(br, con):
    """UX-1036: the page says 'no written report' only when the zip has none (here a load edit leaves report.md in the zip)."""
    import io, zipfile
    su = json.loads((con.parts / "demo-part" / "setup.json").read_text(encoding="utf-8"))
    su["loads"][0]["vector"] = [0, 0, -150]
    assert con.api("/api/parts/demo-part/setup", {"setup": su})[0] == 200
    z = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(con.url("/api/parts/demo-part/deliverable.zip")).read()))
    has = any(n.endswith("/report.md") for n in z.namelist())
    pg = page(br, con, "/part.html?p=demo-part")
    pg.wait_for_selector("#pid", state="attached")
    pg.wait_for_timeout(2500)
    says_none = "No written report" in pg.evaluate("() => document.body.innerText")
    print("ZIP has report:", has, "page says none:", says_none)
    assert has and not says_none


def test_example_row_words_follow_its_stage(br, con):
    """UX-450: a Done-stage example never reads 'brief only' (its words and its stage come from one state)."""
    f = con.parts / "demo-part" / "status.json"
    orig = f.read_text(encoding="utf-8")
    try:
        for state in ("done", "waiting", "paused", "new", "idle"):
            st = json.loads(orig); st["state"] = state
            f.write_text(json.dumps(st), encoding="utf-8")
            pg = page(br, con)
            pg.wait_for_selector("#parts li[data-part=demo-part]")
            row = pg.inner_text("#parts li[data-part=demo-part]").replace("\n", " / ")
            print(state, "->", row)
            if "Stage 9 of 9" in row or "9/9" in row:
                assert "brief only" not in row, row
    finally:
        f.write_text(orig, encoding="utf-8")
