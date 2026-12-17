"""R19i: the run kinds seen live. A real console on a free port with a scratch data folder, a small block part, a real browser.

Drives Build mesh queued behind a held engine lock (it names what it waits for, counts, and Stop cancels the wait), a size change right
before Build mesh (the run uses the new size), and one forced failure of each kind (a mesh that cannot be built, a worker ended by PID,
a STEP build that times out). While each run goes, every place that shows the run state (header pill, status line, Outline rows, Details
alert, Stop button) is read every 0.5 s and the test fails when two of them name different states.
Run: python -m pytest -q tests/test_run_kinds_live.py   (anaconda python with playwright + chromium; the console runs in the pixi environment; skipped without them)
"""
import json
import os
import re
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
PIXI_PY = next((p for p in (os.environ.get("RATCHET_PIXI_PY"), *(str(r / "app" / ".pixi" / "envs" / "default" / "python.exe") for r in APP.parents[:6])) if p and Path(p).is_file()), None)
if PIXI_PY is None:
    PIXI_PY = next((str(p) for p in Path(APP.parents[2]).glob("*/*/app/.pixi/envs/default/python.exe")), None)
pytestmark = pytest.mark.skipif(not PIXI_PY, reason="the pixi environment (gmsh, build123d, ccx) is needed for real mesh builds")

PART = "kinds-block"
STATE_WORDS = (  # what each place's text says, in one vocabulary
    ("failed", re.compile(r"\bfailed\b|^error\b|\berror:|\bcould not\b|timed out|took too long", re.I)),
    ("stopped", re.compile(r"\bstopped\b|\bcancelled\b", re.I)),
    ("queued", re.compile(r"\bqueued\b|\bwaiting for\b", re.I)),
    ("running", re.compile(r"\brunning\b|\bmeshing\b|\bsolving\b|\bbuilding\b|\bchecking\b|\bstarting\b|\bsolver output\b", re.I)),
)

PLACES = """() => {
  const vis = (e) => e && (e.offsetParent !== null || getComputedStyle(e).position === 'fixed');
  const txt = (e) => (e && vis(e) ? e.innerText.replace(/\\s+/g, ' ').trim() : '');
  const rows = [...document.querySelectorAll('#featree .tn[data-fea]')].filter(vis).map((e) => ({ name: e.dataset.fea, state: (e.parentElement.querySelector('.tst') || {}).ariaLabel || '' }));
  return {
    pill: txt(document.getElementById('statebadge')), line: txt(document.getElementById('fea-solvestat')),
    stop: { label: txt(document.querySelector('#fea-stop-btn > span')), off: document.getElementById('fea-stop-btn')?.getAttribute('aria-disabled') },
    alert: txt(document.querySelector('.fea-fail')), view: txt(document.getElementById('vmsg')), details: txt(document.getElementById('feadetails')), rows,
    runAttr: document.body.dataset.run || '',
  };
}"""


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def classify(text):
    for name, rx in STATE_WORDS:
        if rx.search(text or ""):
            return name
    return None


def states_of(snap):
    """{place: state} for every place that speaks of a run now. The Outline rows only count where they name a run state."""
    out = {}
    if snap["pill"]:
        out["pill"] = classify(snap["pill"])
    if snap["line"]:
        out["line"] = classify(snap["line"])
    if snap["alert"]:
        out["alert"] = classify(snap["alert"])
    for r in snap["rows"]:
        if r["state"] and classify(r["state"]) in ("running", "queued", "failed", "stopped"):
            out["row " + r["name"]] = classify(r["state"])
    if snap["stop"]["off"] == "false":
        out["stop"] = "queued" if snap["stop"]["label"].startswith("Cancel") else "running"
    return {k: v for k, v in out.items() if v}


def disagree(snap):
    """A running or queued place beside a failed or stopped one is two places naming two states. Returns the pairs, or []."""
    st = states_of(snap)
    live = {k for k, v in st.items() if v in ("running", "queued")}
    dead = {k for k, v in st.items() if v in ("failed", "stopped")}
    return [(snap, st)] if live and dead else []


class Console:
    def __init__(self, tmp, **env):
        self.tmp, self.port = Path(tmp), free_port()
        self.parts = self.tmp / "parts"
        envdir = Path(PIXI_PY).parent  # what `pixi run` adds to PATH: without Library/bin the numpy of the environment crashes on a missing MKL dll
        path = os.pathsep.join(str(envdir / d) for d in ("", "Library/mingw-w64/bin", "Library/usr/bin", "Library/bin", "Scripts", "bin")) + os.pathsep + os.environ.get("PATH", "")
        self.env = {**os.environ, "PATH": path, "PARTS_DIR": str(self.parts), "RATCHET_HOME": str(self.tmp / "home"), "ENGINE_LOCK": str(self.tmp / "engine.lock"),
                    "PORT": str(self.port), "RATCHET_NO_UPDATE_CHECK": "1", "PYTHONIOENCODING": "utf-8", **env}
        self.proc = None

    def start(self):
        self.parts.mkdir(parents=True, exist_ok=True)
        self.log = None
        pd = self.parts / PART
        shutil.copytree(APP / "parts" / "cantilever-01", pd, ignore=shutil.ignore_patterns("mesh", "fea", "viz", "export", "pics", "optimize", "analyses", ".mcp", ".console", "results.json", "report.md"))
        su = json.loads((pd / "setup.json").read_text(encoding="utf-8"))
        su["mesh"]["size_mm"] = 6
        (pd / "setup.json").write_text(json.dumps(su), encoding="utf-8")
        self.log = open(self.tmp / "console.log", "wb")
        self.proc = subprocess.Popen([PIXI_PY, str(APP / "console" / "server.py")], cwd=APP, env=self.env, stdout=self.log, stderr=subprocess.STDOUT)
        for _ in range(60):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{self.port}/healthz", timeout=1).read()
                return self
            except OSError:
                time.sleep(0.5)
        raise RuntimeError("console did not start")

    def build_model(self):
        """The part has only its CAD source: build its STEP and 3D view the way the page's own Build button does (a real build)."""
        code, rec = self.api(f"/api/parts/{PART}/export-step", {})
        assert code == 200, rec
        for _ in range(120):
            r = self.record("step-export.json")
            if r and r["state"] != "running":
                assert r["state"] == "done", r
                return
            time.sleep(0.5)
        raise AssertionError("the STEP build did not end")

    def stop(self):
        if self.proc and self.proc.poll() is None:  # the console and the engine runs it started (this process tree only, by PID)
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(self.proc.pid)], capture_output=True)
            self.proc.wait(10)
        self.log.close()

    def url(self, path=""):
        return f"http://127.0.0.1:{self.port}{path}"

    def api(self, path, body=None):
        req = urllib.request.Request(self.url(path), data=json.dumps(body).encode() if body is not None else None, headers={"Content-Type": "application/json"}, method="POST" if body is not None else "GET")
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def record(self, name):
        f = self.parts / PART / ".console" / name
        return json.loads(f.read_text(encoding="utf-8")) if f.is_file() else None


@pytest.fixture()
def con(tmp_path):
    c = Console(tmp_path).start()
    try:
        yield c
    finally:
        c.stop()


@pytest.fixture()
def page(con):
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 1600, "height": 950})
        pg.goto(con.url(f"/part.html?p={PART}"))
        pg.wait_for_selector("#fea-mesh-btn")
        pg.click("#t-rb-setup")
        pg.wait_for_timeout(800)
        yield pg
        b.close()


def watch(pg, seconds, until=None, every=0.5):
    """Snapshots of every place each `every` s until `until(snap)` or the time is up. Returns (snaps, disagreements)."""
    snaps, bad, t0 = [], [], time.time()
    while time.time() - t0 < seconds:
        s = pg.evaluate(PLACES)
        s["t"] = round(time.time() - t0, 1)
        snaps.append(s)
        bad += disagree(s)
        if until and until(s):
            break
        pg.wait_for_timeout(int(every * 1000))
    return snaps, bad


def hold_lock(con):
    """Takes the engine lock as another program would: a run that starts now waits for it."""
    sys.path.insert(0, str(APP))
    os.environ["ENGINE_LOCK"] = str(con.tmp / "engine.lock")
    import oskit
    f = oskit.open_lock(oskit.lock_path())
    assert oskit.try_lock(f)
    Path(str(con.tmp / "engine.lock") + ".run").write_text(str(time.time()), encoding="utf-8")
    return f


def set_mesh(con, mm):
    su = json.loads((con.parts / PART / "setup.json").read_text(encoding="utf-8"))
    su["mesh"]["size_mm"] = mm
    (con.parts / PART / "setup.json").write_text(json.dumps(su), encoding="utf-8")


def reopen(con, page):
    page.goto(con.url(f"/part.html?p={PART}"))
    page.wait_for_selector("#fea-mesh-btn")
    page.click("#t-rb-setup")
    page.wait_for_timeout(800)


def row(snap, name):
    return next((r["state"] for r in snap["rows"] if r["name"] == name), "")


def say(snaps):
    last = None
    for s in snaps:
        key = re.sub(r"\d+ s|\d+ min", "N", json.dumps({k: v for k, v in s.items() if k not in ("t", "rows", "details")}, sort_keys=True) + row(s, "mesh"))
        if key != last:
            print(s["t"], "|", s["pill"], "|", s["line"][:150], "|", s["stop"]["label"], s["stop"]["off"], "| ALERT:", s["alert"][:100], "| MESH ROW:", row(s, "mesh")[:90])
            last = key


def worker_pids(con):
    """The engine processes of this console's part (the worker the run started), found by their command line."""
    import psutil
    return [p for p in psutil.process_iter(["cmdline"]) if p.info["cmdline"] and "engine.py" in " ".join(p.info["cmdline"]) and str(con.parts / PART) in " ".join(p.info["cmdline"])]


def assert_one_state(snap, want, why_in=("line", "alert")):
    """Every place that speaks of the run names `want`; the header pill and the status line are among them."""
    st = states_of(snap)
    assert st.get("pill") == want and st.get("line") == want, (want, snap["pill"], snap["line"], st)
    assert set(st.values()) == {want}, (want, st, snap["pill"], snap["line"], snap["alert"][:200])


def test_queued_mesh_build_names_its_wait_counts_and_stops(con, page):
    con.build_model()
    reopen(con, page)
    lock = hold_lock(con)   # another program holds the engine
    try:
        page.click("#fea-mesh-btn")
        snaps, bad = watch(page, 6, until=lambda s: s["t"] > 3.5 and s["line"].startswith("Queued"))
        say(snaps)
        s = snaps[-1]
        assert re.match(r"Queued, waiting for another program on this PC · \d+ s", s["line"]), s["line"]
        assert s["stop"]["label"] == "Cancel my wait" and s["stop"]["off"] == "false"
        assert s["pill"] == "Queued", s["pill"]
        assert "Queued" in row(s, "mesh"), row(s, "mesh")   # the Mesh row never says "Not built yet" or "Solving" for a waiting build
        n1 = int(re.search(r"· (\d+) s", snaps[0]["line"] or s["line"]).group(1)) if "Queued" in snaps[0]["line"] else 0
        assert int(re.search(r"· (\d+) s", s["line"]).group(1)) >= n1 + 2   # the wait is counted
        code, err = con.api(f"/api/parts/{PART}/solve", {"mode": "coarse"})
        assert code == 409, (code, err)   # a second run while one waits is refused, not stacked
        page.click("#fea-stop-btn")
        snaps2, bad2 = watch(page, 10, until=lambda s: s["stop"]["off"] == "true")
        say(snaps2)
        assert con.record("meshrun.json")["state"] == "stopped", con.record("meshrun.json")
        s = snaps2[-1]
        assert not [k for k, v in states_of(s).items() if v in ("running", "queued", "failed")], states_of(s)   # a stopped wait is stopped, in every place
        assert not bad and not bad2
    finally:
        lock.close()


def test_element_size_typed_just_before_build_mesh_is_used(con, page):
    con.build_model()
    reopen(con, page)
    page.click('#featree .tn[data-fea="mesh"]')
    f = page.locator('#feadetails [data-k="mesh.size_mm"]')
    f.wait_for()
    f.fill("4")   # typed and not committed: Build mesh follows at once
    page.click("#fea-mesh-btn")
    snaps, bad = watch(page, 80, until=lambda s: s["t"] > 3 and s["stop"]["off"] == "true")
    say(snaps)
    mj = con.record("mesh.json")
    assert mj and mj["size_mm"] == 4, mj
    assert json.loads((con.parts / PART / "setup.json").read_text(encoding="utf-8"))["mesh"]["size_mm"] == 4
    assert not bad


def check_failed_everywhere(con, page, snaps, bad, mesh=True, seen_running=True, retry=True):
    say(snaps)
    assert not bad, bad[:1]
    run = [s for s in snaps if s["stop"]["off"] == "false"]
    assert run or not seen_running, "the run was never seen running"
    for s in run:   # while it ran: one state in every place
        assert set(states_of(s).values()) <= {"running", "queued"}, states_of(s)
    for reload in (False, True):
        if reload:
            reopen(con, page)
        page.wait_for_timeout(1500)
        s = page.evaluate(PLACES)
        if mesh:
            page.click('#featree .tn[data-fea="mesh"]')
            page.wait_for_timeout(500)
            s = page.evaluate(PLACES)
        assert_one_state(s, "failed")
        assert "failed" in s["line"].lower() and len(re.sub(r"^.*?failed:?", "", s["line"], flags=re.I).strip()) > 10, s["line"]   # one reason
        assert not re.search(r"\.py\b|\.json\b|\[\w+\]|Traceback", s["line"] + s["alert"] + row(s, "mesh")), (s["line"], s["alert"])
        if retry:
            assert page.locator("#fea-mesh-btn").get_attribute("aria-disabled") == "false"   # retry is there


def test_failed_mesh_build_names_one_state_and_reason_after_reload(con, page):
    con.build_model()
    set_mesh(con, -1)   # the page refuses this size itself, so the run is started the way an AI client would
    reopen(con, page)
    code, rec = con.api(f"/api/parts/{PART}/solve", {"mode": "mesh"})
    assert code == 200, rec
    snaps, bad = watch(page, 40, until=lambda s: s["t"] > 2 and s["stop"]["off"] == "true" and s["pill"].startswith("Mesh build failed"))
    s = snaps[-1]
    assert s["pill"].startswith("Mesh build failed"), s["pill"]
    page.reload(); page.wait_for_selector("#fea-mesh-btn")
    page.wait_for_timeout(1500)
    check_failed_everywhere(con, page, snaps, bad, seen_running=False, retry=False)   # the setup stays refused until the size is fixed; the run of 2 s can be shorter than the page's poll
    assert "mesh.size_mm must be > 0" in page.evaluate(PLACES)["line"]


def test_worker_ended_by_pid_is_one_failed_state(con, page):
    con.build_model()
    reopen(con, page)
    page.click("#fea-mesh-btn")
    snaps, bad = [], []
    t0 = time.time()
    while time.time() - t0 < 30 and not worker_pids(con):
        page.wait_for_timeout(300)
    assert worker_pids(con), "no worker started"
    for p in worker_pids(con):
        p.kill()   # this worker only, by PID
    more, bad2 = watch(page, 40, until=lambda s: s["stop"]["off"] == "true" and s["t"] > 2)
    s = more[-1]
    assert con.record("meshrun.json")["state"] == "failed", con.record("meshrun.json")
    check_failed_everywhere(con, page, more, bad2)
    assert "exit code" not in (s["line"] + s["alert"] + row(s, "mesh")), s["line"]   # a sentence, not an exit code
    assert "ended unexpectedly" in s["line"], s["line"]


def test_step_build_timeout_is_one_failed_state_with_retry(tmp_path):
    c = Console(tmp_path, CAD_TIMEOUT_S="3").start()
    try:
        (c.parts / PART / "cad" / "part.py").write_text("import time\ntime.sleep(60)\n", encoding="utf-8")
        with sync_playwright() as p:
            b = p.chromium.launch()
            pg = b.new_page(viewport={"width": 1600, "height": 950})
            pg.goto(c.url(f"/part.html?p={PART}"))
            pg.wait_for_selector("#fea-mesh-btn")
            code, rec = c.api(f"/api/parts/{PART}/export-step", {})
            assert code == 200, rec
            snaps, bad = watch(pg, 90, until=lambda s: s["t"] > 2 and "took too long" in (s["view"] + s["pill"] + s["line"] + s["details"]) and "Building" not in s["view"])
            say(snaps)
            assert c.record("step-export.json")["state"] == "failed", c.record("step-export.json")
            for reload in (False, True):
                if reload:
                    pg.reload(); pg.wait_for_selector("#fea-mesh-btn"); pg.wait_for_timeout(2000)
                pg.click('#featree .tn[data-fea="geometry"]'); pg.wait_for_timeout(600)
                s = pg.evaluate(PLACES)
                texts = " | ".join([s["pill"], s["line"], s["view"], s["details"]])
                print("STEP", reload, "|", texts[:600])
                assert not re.search(r"Building the 3D model", texts), texts      # not still "building" anywhere
                assert re.search(r"took too long|timed out", s["details"] + s["view"], re.I), texts
                assert not re.search(r"part\.py|Traceback|\[cad\]", s["details"]), texts
                assert re.search(r"Retry", s["details"] + s["view"], re.I), texts
            b.close()
    finally:
        c.stop()
