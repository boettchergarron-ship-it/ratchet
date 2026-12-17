"""R19l: browser proof for model-level fixes, and the first second of a run.

1. A bolt wider than its picked hole warns (R19e tested the model only): pick a hole on a real part in the browser, set a bolt larger than
   the hole, see the warning in the Needs attention box, the Outline dot and the Details panel; a smaller bolt clears all three.
2. Home with one queued part shows the compact pipeline (UX-983) and the filter row fits at 1280, 1440 and 1920 px (UX-991).
3. The first second of a run: from the click until the engine has answered, every place says "Starting" (or "Queued"), never "Running",
   "Solving" or "Meshing". The engine lock is held by this test, so the run can only be starting or queued, never running.
Run: python -m pytest -q tests/test_r19l_browser.py   (anaconda python with playwright + chromium; the console runs in the pixi environment)
"""
import json
import re
import shutil
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_run_kinds_live as K  # noqa: E402  (the console harness of the run-kinds test: one place that starts a console)
from test_run_kinds_live import APP, Console, PLACES, hold_lock, sync_playwright  # noqa: E402

pytestmark = K.pytestmark
PLATE = "r19l-plate"


class PlateConsole(Console):
    """The same console on a scratch data folder, holding the part with a round hole (dfm-cnc-sidehole): its STEP and faces are built for real."""
    def start(self):
        self.parts.mkdir(parents=True, exist_ok=True)
        shutil.copytree(APP / "parts" / "dfm-cnc-sidehole", self.parts / PLATE, ignore=shutil.ignore_patterns("mesh", "fea", "viz", "export", "pics", ".mcp", ".console", "results.json"))
        shutil.copytree(APP / "parts" / "cantilever-01", self.parts / K.PART, ignore=shutil.ignore_patterns("mesh", "fea", "viz", "export", "pics", "optimize", "analyses", ".mcp", ".console", "results.json", "report.md"))
        return self._boot()

    def _boot(self):
        parts = self.parts
        for d in list(parts.iterdir()):
            d.mkdir(exist_ok=True)
        import subprocess, urllib.request
        self.log = open(self.tmp / "console.log", "wb")
        self.proc = subprocess.Popen([K.PIXI_PY, str(APP / "console" / "server.py")], cwd=APP, env=self.env, stdout=self.log, stderr=subprocess.STDOUT)
        for _ in range(60):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{self.port}/healthz", timeout=1).read()
                return self
            except OSError:
                time.sleep(0.5)
        raise RuntimeError("console did not start")

    def build(self, part):
        code, rec = self.api(f"/api/parts/{part}/export-step", {})
        assert code == 200, rec
        f = self.parts / part / ".console" / "step-export.json"
        for _ in range(160):
            if f.is_file():
                r = json.loads(f.read_text(encoding="utf-8"))
                if r["state"] != "running":
                    assert r["state"] == "done", r
                    return
            time.sleep(0.5)
        raise AssertionError("the STEP build did not end")


@pytest.fixture()
def con(tmp_path):
    c = PlateConsole(tmp_path).start()
    try:
        yield c
    finally:
        c.stop()


@pytest.fixture()
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


def attention(pg):
    return pg.evaluate("""() => {
      const t = (e) => (e ? e.innerText.replace(/\\s+/g, ' ').trim() : '');
      const dot = document.querySelector('#featree .tn[data-fea^="conn/"]');
      const lab = dot && (dot.parentElement.querySelector('.tst') || {});
      return { box: t(document.querySelector('#feadetails .fea-msgs, #feadetails .warn')), details: t(document.getElementById('feadetails')),
               dot: lab ? (lab.getAttribute('aria-label') || '') + ' ' + lab.className : '' };
    }""")


def test_bolt_wider_than_its_hole_warns_in_the_browser_and_clears(con, browser):
    con.build(PLATE)
    pg = browser.new_page(viewport={"width": 1600, "height": 950})
    pg.goto(con.url(f"/part.html?p={PLATE}"))
    pg.wait_for_selector("#featree")
    pg.click("#t-rb-setup")
    pg.wait_for_function("() => document.querySelector('#featree .tn[data-fea=\"connections\"]')", timeout=60000)
    pg.click('#featree .tn[data-fea="connections"]')
    pg.wait_for_selector("[data-add-hole]", timeout=60000)   # the hole the 3D view found
    hole_txt = pg.locator("[data-add-hole]").locator("xpath=..").inner_text()
    d_hole = float(re.search(r"Ø\s*(\d+(?:\.\d+)?)", hole_txt).group(1))
    pg.click("[data-add-hole]")
    pg.wait_for_selector('#featree .tn[data-fea^="conn/"]')
    pg.wait_for_selector('#feadetails [data-k="d_mm"]')
    f = pg.locator('#feadetails [data-k="d_mm"]')
    f.fill(str(round(d_hole + 6, 1)))
    f.press("Enter")
    pg.wait_for_timeout(600)
    a = attention(pg)
    print("WIDE:", d_hole)
    assert re.search(r"does not fit the picked hole", a["details"]), a["details"][:600]
    assert re.search(r"Needs attention", a["details"]) and re.search(r"does not fit the picked hole", a["box"]), a["box"]   # the Needs attention box
    assert re.search(r"does not fit|warn|attention|Needs", a["dot"], re.I), a["dot"]   # the Outline dot of the bolt names it too
    g = round(d_hole - 0.4, 1)   # a bolt that fits: all three clear
    f = pg.locator('#feadetails [data-k="d_mm"]')
    f.fill(str(g))
    f.press("Enter")
    pg.wait_for_timeout(600)
    a2 = attention(pg)
    print("FITS:", g, a2)
    assert "does not fit the picked hole" not in a2["details"] and "does not fit the picked hole" not in a2["box"], a2["details"][:600]
    assert "does not fit" not in a2["dot"], a2["dot"]


def home_state(pg):
    return pg.evaluate("""() => {
      const r = (e) => { const b = e && e.getBoundingClientRect(); return b ? { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height } : null; };
      const vis = (e) => e && e.offsetParent !== null;
      const pills = [...document.querySelectorAll('#parts li[data-part] .badge, #parts li[data-part] [class*="pill"], #parts li[data-part] .st')].filter(vis).map((e) => ({ t: e.innerText.trim(), c: e.className }));
      return { few: document.getElementById('home').classList.contains('few'), band: r(document.querySelector('.band')), pipe: r(document.querySelector('.pipe')),
        shownStages: [...document.querySelectorAll('.pipe .pn')].filter(vis).length, rows: [...document.querySelectorAll('#parts li[data-part]')].length, pills,
        chips: [...document.querySelectorAll('#stats .chip')].map((c) => c.dataset.f + ':' + c.innerText.replace(/\\s+/g, ' ')),
        sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
    }""")


def note_fits(pg):
    """The filter row (the filtered strip, or the empty-view row): its parts stay inside it, do not overlap, and the button sits clear of the line above."""
    return pg.evaluate("""() => {
      const out = [];
      for (const sel of ['#filtnote', '#parts li.nomatch']) {
        const n = document.querySelector(sel); if (!n || n.offsetParent === null) continue;
        const nb = n.getBoundingClientRect(), kids = [...n.children].filter((k) => k.offsetParent !== null).map((k) => k.getBoundingClientRect());
        const prev = n.previousElementSibling, pb = prev ? prev.getBoundingClientRect() : null;
        const btn = n.querySelector('button'), bb = btn && btn.getBoundingClientRect();
        out.push({ sel, w: nb.width, kids: kids.map((k) => [Math.round(k.left - nb.left), Math.round(k.right - nb.left)]),
          inside: kids.every((k) => k.left >= nb.left - 1 && k.right <= nb.right + 1), overlap: kids.some((a, i) => kids.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)),
          gapAbove: bb && pb ? Math.round(bb.top - pb.bottom) : null, btnRight: bb ? Math.round(nb.right - bb.right) : null, btnLeft: bb ? Math.round(bb.left - nb.left) : null,
          topPad: bb ? Math.round(bb.top - nb.top) : null });
      }
      return out;
    }""")


@pytest.mark.parametrize("width", [1280, 1440, 1920])
def test_home_with_one_queued_part_is_compact_and_the_filter_row_fits(con, browser, width):
    con.build(K.PART)
    lock = hold_lock(con)   # another program holds the engine: the part's run waits
    try:
        code, rec = con.api(f"/api/parts/{K.PART}/solve", {"mode": "mesh"})
        assert code == 200, (code, rec)
        pg = browser.new_page(viewport={"width": width, "height": 900})
        pg.goto(con.url("/"))
        pg.wait_for_selector("#parts li[data-part]")
        pg.wait_for_function("() => /Queued|Starting/.test(document.querySelector('#parts li[data-part]').innerText)", timeout=20000)
        s = home_state(pg)
        print(width, "HOME:", json.dumps(s)[:900])
        assert s["rows"] == 2 or s["rows"] == 1, s
        if s["rows"] < 3:
            assert s["few"], "fewer than 3 parts: the compact pipeline"
            assert s["shownStages"] <= 3, f"the pipeline shows only stages that hold a part, got {s['shownStages']}"
            assert s["band"]["h"] < 190, f"the pipeline card is {s['band']['h']} px tall: not compact"
        assert s["sw"] <= s["cw"], "the home page scrolls sideways"
        # a filter with matches
        chip = pg.evaluate("() => { const c = [...document.querySelectorAll('#stats .chip')].find((c) => c.dataset.f !== 'all' && /\\b[1-9]\\d*\\b/.test(c.innerText)); return c ? c.dataset.f : ''; }")
        assert chip, s["chips"]
        pg.click(f'#stats .chip[data-f="{chip}"]')
        pg.wait_for_timeout(300)
        n = note_fits(pg)
        print(width, "FILTER", chip, n)
        assert n, "the filtered strip is not shown"
        for x in n:
            assert x["inside"] and not x["overlap"], x
            assert x["gapAbove"] is None or x["gapAbove"] >= 4, x   # the button does not touch the line above
        pg.click(f'#stats .chip[data-f="{chip}"]')   # the same chip again clears the filter
        # a filter with none: the empty-view row, "Show all" next to its text, not at the far right
        pg.click('#stats .chip[data-f="waiting"]')   # no part is waiting on you: the empty-view row
        pg.wait_for_timeout(400)
        n = note_fits(pg)
        print(width, "EMPTY", n)
        for x in n:
            assert x["inside"] and not x["overlap"], x
            if x["sel"] == "#parts li.nomatch" and x["btnRight"] is not None:
                assert x["btnRight"] > x["w"] * 0.25, f"Show all sits at the far right: {x}"
        pg.close()
    finally:
        lock.close()


def test_first_second_of_a_run_is_starting_or_queued_never_running(con, browser):
    con.build(K.PART)
    pg = browser.new_page(viewport={"width": 1600, "height": 950})
    pg.goto(con.url(f"/part.html?p={K.PART}"))
    pg.wait_for_selector("#fea-mesh-btn")
    pg.click("#t-rb-setup")
    pg.wait_for_timeout(800)
    lock = hold_lock(con)
    try:
        pg.evaluate("""() => { window.__snaps = []; const go = () => { const t = (e) => (e && e.offsetParent !== null ? e.innerText.replace(/\\s+/g, ' ').trim() : '');
          const rows = [...document.querySelectorAll('#featree .tn[data-fea="mesh"]')].map((e) => ((e.parentElement.querySelector('.tst') || {}).ariaLabel || ''));
          window.__snaps.push({ at: performance.now(), pill: t(document.getElementById('statebadge')), line: t(document.getElementById('fea-solvestat')), rows, alert: t(document.querySelector('.fea-prog')) }); };
          window.__t = setInterval(go, 40); }""")
        pg.click("#fea-mesh-btn")
        pg.wait_for_timeout(4500)
        snaps = pg.evaluate("() => { clearInterval(window.__t); return window.__snaps; }")
        live = [s for s in snaps if s["line"] or re.search(r"Start|Queue|Solving|Meshing|Running", s["pill"])]
        seq = []
        for s in live:
            both = s["line"] + " | " + s["pill"]
            w = "Starting" if "Starting" in both else "Queued" if "Queued" in both else "Running" if re.search(r"\b(Solving|Meshing|Running|Building mesh)\b", both + " " + " ".join(s["rows"])) else None
            if w is None:
                continue
            if not seq or seq[-1] != w:
                seq.append(w)
            if w == "Running":
                print("RUNNING SNAP", s)
        print("SEQUENCE", seq)
        assert seq and "Running" not in seq, f"the run read as running before the engine answered: {seq}"
        assert seq[-1] == "Queued", seq   # the engine lock is held: it ends up queued
        for s in live:
            bad = [x for x in (s["pill"], s["line"], s["alert"], *s["rows"]) if re.search(r"\b(Solving|Meshing|Running|Building mesh)\b", x or "")]
            assert not bad, (s, bad)
        con.api(f"/api/parts/{K.PART}/solve/stop", {})
    finally:
        lock.close()
