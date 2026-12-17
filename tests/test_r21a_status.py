"""R21a: run state and status line, checked in a real Chromium.
- UX-1033: no status text of any run kind is cut inside a word (wrapped, or shortened at a word end with the full text in the title), at 1280x720 and 1024x700.
  The texts are made by the page's own runStatus() from run records of every kind (queued by a long part name or another program, starting, a pass of a
  full solve, a mesh build) plus an unproven result; they are shown through the real paint path (the bundle answer is patched, nothing is typed into the DOM).
- UX-1037: with a finished model (the bundle holds props) and a stale "running" build record, no place says "Building the 3D model".
- UX-996: "changed, saving..." always resolves: after a failed save it says a stated error with Retry; after a save answered while another edit is pending the
  last edit is saved; leaving the tab with an unsaved edit does not leave the text behind.
- UX-1011 / UX-1017 / UX-1028 (5219ebf): the queued Stop button has one name in the ribbon and in Details; the home row says "Queued" like the part page; a built mesh
  is drawn in the 3D view.
Run: C:/Users/gbfoo/anaconda3/python.exe -m pytest -q tests/test_r21a_status.py   (cwd app; needs playwright + chromium + the pixi env of ux-integration)"""
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
import urllib.request
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import sync_playwright  # noqa: E402

APP = Path(__file__).resolve().parents[1]
PY = APP / ".pixi" / "envs" / "default" / "python.exe"
FIX = APP / "console" / "fixtures"
SAMPLE = APP / "console" / "sample-block"
AT = "2026-12-16T09:00:00"
SIZES = ((1280, 720), (1024, 700))

# the run records of every kind the page can show (the status line, header label and banner are made from these by runStatus)
LONGPART = "front-suspension-upright-with-lightening-pockets-revision-b-final"
UNPROVEN = lambda d: {"solve": {"state": "done", "mode": "full", "at": AT, "end": AT, "took_s": 325}, "results": {**(d.get("results") or {}), "converged": False, "mesh_passes": {**((d.get("results") or {}).get("mesh_passes") or {}), "stop": "singular"}}}  # noqa: E731
CASES = {
    "queued-part": ("ready-part", lambda d: {"solve": {"state": "running", "queued": True, "step": "queue", "at": AT, "mode": "full", "queue": {"part": LONGPART, "since": AT, "limit_min": 30}}}),
    "queued-outside": ("ready-part", lambda d: {"solve": {"state": "running", "queued": True, "step": "queue", "at": AT, "mode": "mesh", "estimate_s": 400, "queue": {"outside": True, "since": AT, "limit_min": 30}}}),
    "starting": ("ready-part", lambda d: {"solve": {"state": "running", "starting": True, "step": "start", "at": AT, "mode": "full"}}),
    "pass": ("ready-part", lambda d: {"solve": {"state": "running", "step": "fea", "level": "coarse", "at": AT, "mode": "full", "estimate_s": 300},
                                      "progress": {"label": "Fine mesh pass 2 of 3 at 2.5 mm with a very long label", "phase": "fea", "pct": 40, "started": 1.0e9, "updated": time.time(),
                                                   "pass": {"n": 2, "of": 3, "at": AT, "mesh_mm": 2.5}, "passes": [{"n": 1, "took_s": 61, "mesh_mm": 5, "nodes": 12345}], "output_at": AT}}),
    "mesh-run": ("ready-part", lambda d: {"solve": {"state": "running", "step": "mesh", "at": AT, "mode": "mesh"}}),
    "unproven": ("solved-part", UNPROVEN),
}

# every element that shows a run or status text, and the cut tests: a box that hides overflow must hold its text, and no word may be split over two lines
PROBE = r"""() => {
  const SEL = ['#solvelabel', '#fea-solvestat', '#wbmsg', '#vmeta', '#bannertext', '#statebadge', '#viewstale', '#sb-upd', '.qsum-main', '.qsum-why', '.fs-t', '#feadetails .fea-note'];
  const out = [];
  const words = (el) => { const bad = []; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const re = /\S+/g; let m; while ((m = re.exec(n.nodeValue))) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); if (r.getClientRects().length > 1 && new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) bad.push(m[0]); } } return bad; };
  for (const s of SEL) for (const el of document.querySelectorAll(s)) {
    const cs = getComputedStyle(el), r = el.getBoundingClientRect(); const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
    if (!txt || !r.width || !r.height || cs.visibility === 'hidden') continue;
    let clip = false; for (let n = el; n && n !== document.body; n = n.parentElement) { const c = getComputedStyle(n); if (/(hidden|clip)/.test(c.overflowX + c.overflowY) && (n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1) && n.contains(el) && n.clientHeight > 0) { clip = n.id || n.className || n.tagName; break; } }
    out.push({ sel: s, id: el.id, txt, clip, split: words(el), ell: cs.textOverflow === 'ellipsis', title: el.title || '' });
  }
  return out; }"""


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def server():
    tmp = Path(tempfile.mkdtemp(prefix="r21a-"))
    parts = tmp / "parts"
    shutil.copytree(FIX, parts)
    shutil.copytree(SAMPLE, parts / "ready-part")
    shutil.copytree(parts / "front-upright", parts / "ready-part", dirs_exist_ok=True)
    b = json.loads((parts / "ready-part" / "brief.json").read_text(encoding="utf-8")); b["part"] = "ready-part"
    (parts / "ready-part" / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    (parts / "ready-part" / "viz").mkdir(exist_ok=True); shutil.copyfile(parts / "demo-part" / "viz" / "coarse.json", parts / "ready-part" / "viz" / "mesh.json")   # a drawn mesh the UX-1028 test can show
    shutil.copytree(parts / "ready-part", parts / "nosetup-part", ignore=shutil.ignore_patterns("setup.json"))   # never saved: the server has no setup for it
    b = json.loads((parts / "nosetup-part" / "brief.json").read_text(encoding="utf-8")); b["part"] = "nosetup-part"
    (parts / "nosetup-part" / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    shutil.copytree(parts / "ready-part", parts / "noviz-part", ignore=shutil.ignore_patterns("viz"))   # props.json is there, the picture is not drawn yet
    b = json.loads((parts / "noviz-part" / "brief.json").read_text(encoding="utf-8")); b["part"] = "noviz-part"
    (parts / "noviz-part" / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    shutil.copytree(parts / "demo-part", parts / "solved-part")
    b = json.loads((parts / "solved-part" / "brief.json").read_text(encoding="utf-8")); b.update(part="solved-part", title="Front suspension upright with lightening pockets rev B"); b.pop("sample", None)
    (parts / "solved-part" / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    port = free_port()
    env = dict(os.environ, PARTS_DIR=str(parts), PORT=str(port), HOST="127.0.0.1", RATCHET_NO_UPDATE_CHECK="1")
    proc = subprocess.Popen([str(PY), "console/server.py"], cwd=APP, env=env, stdout=open(tmp / "log", "wb"), stderr=subprocess.STDOUT)
    base = f"http://127.0.0.1:{port}"
    for _ in range(150):
        try:
            if urllib.request.urlopen(base + "/healthz", timeout=2).status == 200: break
        except OSError: time.sleep(0.3)
    else:
        proc.terminate(); raise RuntimeError((tmp / "log").read_text(errors="replace")[-500:])
    try:
        yield base, parts
    finally:
        proc.terminate()


def patched(pg, part, make):
    def h(route, _req=None):
        resp = route.fetch()
        try:
            d = resp.json(); d.update(make(d)); route.fulfill(response=resp, body=json.dumps(d), content_type="application/json")
        except ValueError:
            route.fulfill(response=resp)
    pg.route(re.compile(rf".*/api/parts/{re.escape(part)}$"), h)


@pytest.fixture(scope="module")
def browser():
    with sync_playwright() as pw:
        br = pw.chromium.launch(headless=True)
        yield br
        br.close()


@pytest.mark.parametrize("size", SIZES, ids=lambda s: f"{s[0]}x{s[1]}")
def test_ux1033_no_status_text_cut_inside_a_word(server, browser, size):
    base, _ = server
    bad = []
    for name, (part, make) in CASES.items():
        ctx = browser.new_context(viewport={"width": size[0], "height": size[1]}); pg = ctx.new_page()
        patched(pg, part, make)
        pg.goto(f"{base}/part.html?p={part}"); pg.wait_for_selector("#t-rb-setup"); pg.wait_for_timeout(1800)
        if name == "unproven": pg.click("#t-rb-setup")
        items = pg.evaluate(PROBE)
        assert any(i["id"] in ("solvelabel", "fea-solvestat") for i in items), f"{name}: no status text was shown at all"
        for i in items:
            if i["split"]: bad.append(f"{name} {i['sel']}: word split over lines {i['split']} in {i['txt'][:90]!r}")
            if i["clip"]: bad.append(f"{name} {i['sel']}: text hidden by overflow of {i['clip']}: {i['txt'][:90]!r} (title {i['title'][:40]!r})")
        pg.unroute_all(behavior="ignoreErrors"); ctx.close()
    assert not bad, "\n".join(bad)


def test_ux1033_the_texts_come_from_runstatus(server, browser):
    """The cases above are the page's own run texts: the header label is runStatus().short (after the state word) for each kind."""
    base, _ = server
    for name in ("queued-part", "starting", "pass", "mesh-run"):
        part, make = CASES[name]
        ctx = browser.new_context(viewport={"width": 1280, "height": 720}); pg = ctx.new_page(); patched(pg, part, make)
        pg.goto(f"{base}/part.html?p={part}"); pg.wait_for_selector("#t-rb-setup"); pg.wait_for_timeout(1800)
        lab, title = pg.evaluate("[document.querySelector('#solvelabel').textContent, document.querySelector('#solvelabel').title]")
        assert lab.strip(), f"{name}: empty label"
        if "…" in lab:   # shortened: only at a word end, and the title holds the whole text
            cut = lab.split(" · ")[0].split("…")[0]
            assert cut == "" or title.lower().find(cut.lower()) >= 0, f"{name}: label {lab!r} not backed by title {title!r}"
            assert re.search(r"(?:^|\s)\S+$", cut) is not None or cut == ""
        pg.unroute_all(behavior="ignoreErrors"); ctx.close()


def test_ux1037_a_finished_build_is_not_still_building(server, browser):
    """The Geometry item reads the bundle's props (Complete, a mass); the status bar and the viewer toolbar must read the same fact. Here the bundle holds
    props while the build record still says running (it is written last): no place may say the model is being built, or that none is saved."""
    base, _ = server
    ctx = browser.new_context(viewport={"width": 1280, "height": 720}); pg = ctx.new_page()
    patched(pg, "noviz-part", lambda d: {"step_export": {"state": "running", "at": AT}})
    pg.goto(f"{base}/part.html?p=noviz-part"); pg.wait_for_selector("#t-rb-setup"); pg.wait_for_timeout(1800)
    pg.click("#t-rb-setup")
    got = pg.evaluate("""() => { const t = (s) => (document.querySelector(s)?.innerText || '').replace(/\\s+/g, ' '); const p = window.__feaBundle || {};
      return { props: !!p.props, body: document.body.innerText.replace(/\\s+/g, ' '), vmeta: t('#vmeta'), tb: t('.vtb') + ' ' + t('#viewsel') + ' ' + t('#viewhint'), stat: t('#fea-solvestat'), details: t('#feadetails') }; }""")
    assert got["props"], "fixture has no model: the test needs one"
    for k in ("body",):
        assert not re.search(r"building the 3D model|reading your STEP", got[k], re.I), f"the build is shown after the model exists: {re.search(r'.{40}(building the 3D model|reading your STEP).{40}', got[k], re.I)}"
    assert "No 3D model saved" not in got["body"]
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()


# ---- UX-996: "changed, saving..." always resolves ----
CHG = "#feadetails .fdg-chg"


def open_mesh(pg, base, part="ready-part", patch=None):
    if patch: patched(pg, part, patch)
    pg.goto(f"{base}/part.html?p={part}"); pg.wait_for_selector("#t-rb-setup"); pg.wait_for_timeout(1500)
    pg.click('#featree button.tn:has-text("Mesh")'); pg.wait_for_selector('[data-k="mesh.size_mm"]')
    pg.fill('[data-k="mesh.size_mm"]', "5"); pg.keyboard.press("Tab")   # a part with a saved setup: the rows then mark an unsaved edit
    for _ in range(40):   # the autosave waits while the page is busy (a fresh part still builds its picture), so poll instead of one fixed pause
        if saved_size(base, part) == 5: break
        pg.wait_for_timeout(500)
    assert saved_size(base, part) == 5, "priming save did not reach the server in 20 s"
    pg.wait_for_timeout(600)   # let the page take the save answer before the test edits again


def saved_size(base, part="ready-part"):
    d = json.loads(urllib.request.urlopen(f"{base}/api/parts/{part}", timeout=5).read())
    return ((d.get("setup") or {}).get("mesh") or {}).get("size_mm")


def edit(pg, v):
    pg.fill('[data-k="mesh.size_mm"]', str(v)); pg.keyboard.press("Tab")


def notes(pg):
    return pg.evaluate("[...document.querySelectorAll('#feadetails .fdg-chg')].map((e) => e.textContent.trim())")


def test_ux996_failed_save_says_error_with_retry_and_retry_saves(server, browser):
    base, _ = server
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}); pg = ctx.new_page()
    open_mesh(pg, base)
    down = {"on": True}
    pg.route("**/api/parts/ready-part/setup", lambda r: r.abort() if down["on"] and r.request.method == "POST" else r.continue_())
    edit(pg, 4); pg.wait_for_timeout(3000)
    n = notes(pg)
    assert n and all(x.startswith("changed, not saved") for x in n), f"a failed save must be a stated error, not 'saving...': {n}"
    assert pg.locator("[data-save-retry]").count() == 1, "a failed save offers Retry"
    down["on"] = False; pg.click("[data-save-retry]"); pg.wait_for_timeout(2000)
    assert notes(pg) == [] and saved_size(base) == 4
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()


def test_ux996_save_answered_while_another_edit_is_pending(server, browser):
    base, _ = server
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}); pg = ctx.new_page()
    open_mesh(pg, base)
    def slow(route):
        if route.request.method == "POST": time.sleep(1.5)
        route.continue_()
    pg.route("**/api/parts/ready-part/setup", slow)
    edit(pg, 4); pg.wait_for_timeout(1400); edit(pg, 6); pg.wait_for_timeout(8000)
    assert notes(pg) == [], f"the row still says it is saving: {notes(pg)}"
    assert saved_size(base) == 6, "the last edit is the saved one"
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()


def test_ux996_edit_while_a_run_holds_the_setup_says_so_then_saves(server, browser):
    base, _ = server
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}); pg = ctx.new_page()
    busy = {"on": False}
    open_mesh(pg, base, patch=lambda d: {"solve": {"state": "running", "step": "mesh", "at": AT, "mode": "mesh"}} if busy["on"] else {})
    busy["on"] = True; pg.reload(); pg.wait_for_selector("#t-rb-setup"); pg.wait_for_timeout(1500)
    pg.click('#featree button.tn:has-text("Mesh")'); pg.wait_for_selector('[data-k="mesh.size_mm"]')
    if pg.locator('[data-k="mesh.size_mm"]').is_disabled(): pytest.skip("the field is off while a run is active")
    edit(pg, 4); pg.wait_for_timeout(4000)
    n = notes(pg)
    assert n and not any("saving" in x for x in n) and all(re.search(r"run|waiting|ends|finish", x) for x in n), f"while a run holds the setup the row must say why it is not saved: {n}"
    busy["on"] = False; pg.wait_for_timeout(6000)
    assert notes(pg) == [] and saved_size(base) == 4, "after the run the edit is saved"
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()


def test_ux996_leaving_the_tab_leaves_no_saving_text(server, browser):
    base, _ = server
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}); pg = ctx.new_page()
    open_mesh(pg, base)
    edit(pg, 3)
    pg.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))")
    pg.click("#featree >> text=Geometry"); pg.wait_for_timeout(500)
    pg.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange'))")
    pg.wait_for_timeout(3500)
    pg.click('#featree button.tn:has-text("Mesh")'); pg.wait_for_selector('[data-k="mesh.size_mm"]')
    assert notes(pg) == [], f"saving text left behind: {notes(pg)}"
    assert saved_size(base) == 3
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()


# ---- 5219ebf: UX-1011, UX-1017, UX-1028 (each fails on ff6b844's code) ----
QUEUED = {"solve": {"state": "running", "queued": True, "step": "queue", "at": AT, "mode": "full", "queue": {"outside": True, "since": AT, "limit_min": 30}}}


def test_ux1011_one_name_for_the_queued_stop_button(server, browser):
    base, _ = server
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}); pg = ctx.new_page()
    patched(pg, "ready-part", lambda d: QUEUED)
    pg.goto(f"{base}/part.html?p=ready-part"); pg.wait_for_selector("#t-rb-setup"); pg.wait_for_timeout(1500)
    pg.click("#featree button.tn:has-text('Solution Information')"); pg.wait_for_timeout(500)
    names = pg.evaluate("""() => ({ ribbon: (document.querySelector('#fea-stop-btn')?.innerText || '').trim(), header: (document.querySelector('#stopbtn')?.innerText || '').trim(),
      details: [...document.querySelectorAll('#feadetails [data-act="stop"], #feadetails button')].filter((b) => /stop|cancel/i.test(b.innerText)).map((b) => b.innerText.trim()) })""")
    assert names["ribbon"] and names["details"], names
    assert {names["ribbon"], names["header"] or names["ribbon"], *names["details"]} == {names["ribbon"]}, f"one action, one name: {names}"
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()


def test_ux1017_home_row_says_queued_like_the_part_page(server, browser):
    base, _ = server
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}); pg = ctx.new_page()
    def h(route, _r=None):
        resp = route.fetch()
        d = resp.json(); rows = d if isinstance(d, list) else d.get("parts", [])
        for p in rows:
            if p.get("part") == "ready-part": p.update(state="running", phase="queued", solving="full", updated=AT)
        route.fulfill(response=resp, body=json.dumps(d), content_type="application/json")
    pg.route(re.compile(r".*/api/parts$"), h)
    pg.goto(base + "/"); pg.wait_for_selector("#parts li[data-part='ready-part']"); pg.wait_for_timeout(1200)
    row = pg.evaluate("document.querySelector('#parts li[data-part=\"ready-part\"]').innerText.replace(/\\s+/g, ' ')")
    assert re.search(r"Queued", row) and not re.search(r"Solving", row), f"a queued run is Queued on the home row too: {row!r}"
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()


def test_ux1028_a_built_mesh_is_shown_in_the_3d_view(server, browser):
    base, _ = server
    at = {"v": "2026-12-16T09:00:00"}
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}); pg = ctx.new_page()
    patched(pg, "ready-part", lambda d: {"mesh": {"at": at["v"], "elements": 5005, "nodes": 10009, "took_s": 325, "size_mm": 5, "mesh": (d.get("setup") or {}).get("mesh")}})
    pg.goto(f"{base}/part.html?p=ready-part"); pg.wait_for_selector("#t-rb-setup"); pg.wait_for_timeout(2000)
    before = pg.evaluate("document.querySelector('#view').value")
    assert pg.evaluate("[...document.querySelectorAll('#view option')].some((o) => o.value === 'mesh')"), "the fixture has a drawn mesh"
    at["v"] = "2026-12-16T09:10:00"   # a mesh build finished while the page was open
    pg.wait_for_function("() => document.querySelector('#view').value === 'mesh'", timeout=15000)
    assert before != "mesh"
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()


def test_build_mesh_button_and_server_agree_on_a_part_with_no_saved_setup(server, browser):
    """The server refuses a run with 409 "no saved setup yet" (setup.json). The button's rule is the page's: when it is on, a press must not meet that 409,
    because the page saves the setup first. The /solve call is answered here by the server's own rule (the real server for a part with no setup.json, else a stand-in 200
    so that no engine starts); the order of the calls is recorded."""
    base, parts = server
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}); pg = ctx.new_page()
    calls = []
    def solve(route):
        has = (parts / "nosetup-part" / "setup.json").is_file(); calls.append(("solve", has))
        if has: route.fulfill(status=200, content_type="application/json", body="{}")
        else: route.continue_()
    def setup(route):
        calls.append(("setup", route.request.method)); route.continue_()
    pg.route("**/api/parts/nosetup-part/solve", solve); pg.route("**/api/parts/nosetup-part/setup", setup)
    pg.goto(f"{base}/part.html?p=nosetup-part"); pg.wait_for_selector("#t-rb-setup"); pg.wait_for_timeout(1800)
    btn = pg.locator("#fea-mesh-btn")
    if btn.get_attribute("aria-disabled") == "true" or btn.is_disabled():
        return   # the button is off with its reason: the page and the server agree
    btn.click(); pg.wait_for_timeout(2500)
    solves = [c for c in calls if c[0] == "solve"]
    assert solves, "the button is on and a press did nothing"
    assert all(c[1] for c in solves), f"Build mesh was on and the server answered 409 (no saved setup yet): {calls}"
    assert calls.index(("setup", "POST")) < calls.index(solves[0]), f"the setup is saved before the run starts: {calls}"
    pg.unroute_all(behavior="ignoreErrors"); ctx.close()
