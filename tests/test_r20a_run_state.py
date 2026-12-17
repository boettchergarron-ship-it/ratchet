"""R20a: the run state is one thing in every place (header, ribbon, Details, home row, status line, viewer), sampled in a real browser every 250 ms
from the click to 5 s after the end of a queued mesh build. Fails on any disagreement, doubled word, stale label, clipped status line, a mesh time
that includes the queue wait, or a built mesh that is not shown. Engine: a stand-in (r20a_kit.STUB) so no real solve or mesher runs.
Run: C:/Users/gbfoo/anaconda3/python.exe -m pytest -q tests/test_r20a_run_state.py   (needs playwright + chromium + the pixi env)"""
import re
import time

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import sync_playwright  # noqa: E402

import r20a_kit as k  # noqa: E402

EXTRA = """() => { const q = (s) => document.querySelector(s); const st = q('#fea-solvestat');
  return { clip: st ? st.scrollWidth - st.clientWidth : 0, view: (q('#view') || {}).value, views: [...document.querySelectorAll('#view option')].map((o) => o.value),
    toolbar: [...document.querySelectorAll('#view option:checked, #viewhint, .vtb, #vmeta')].map((e) => e.innerText).join(' '), pctx: document.body.innerText.length }; }"""


@pytest.fixture(scope="module")
def run():
    proc, url, tmp = k.start_stub_console("r20a", queue_s=4, run_s=3)
    try:
        with sync_playwright() as pw:
            br = pw.chromium.launch(headless=True)
            ctx = br.new_context(viewport={"width": 1440, "height": 900}); pg = ctx.new_page()
            pg.goto(url + "/"); pg.wait_for_selector("#emptynew"); pg.click("#emptynew")
            pg.set_input_files("#part_model", str(k.APP / "console" / "static" / "sample-block.step")); pg.click("#go"); pg.wait_for_url("**/part.html*")
            home = ctx.new_page(); home.goto(url + "/")
            pre = []  # the STEP build: from the first paint until a model exists
            t0 = time.time()
            while time.time() - t0 < 25:
                s = pg.evaluate(k.SAMPLE); pre.append(s)
                if s["vmeta"] and time.time() - t0 > 4: break
                pg.wait_for_timeout(250)
            pg.wait_for_timeout(1500)
            pg.click('button:has-text("Mesh ·")'); pg.fill('[data-k="mesh.size_mm"]', "5"); pg.keyboard.press("Tab"); pg.wait_for_timeout(1500)
            pg.click('#feadetails [data-act="build-mesh"] >> nth=0')
            samples, t0, end, seen = [], time.time(), None, False
            while time.time() - t0 < 40:
                s = pg.evaluate(k.SAMPLE); s.update(pg.evaluate(EXTRA))
                s["home"] = home.evaluate("(document.querySelector('[data-part=sample-block]')||{innerText:''}).innerText.replace(/\\s+/g,' ')")
                s["at"] = time.time() - t0; samples.append(s)
                seen = seen or s["bar"]   # the run has been seen; its end is the first sample after that with no bar
                if end is None and seen and not s["bar"]: end = s["at"]
                if end is not None and s["at"] > end + 5: break
                pg.wait_for_timeout(250)
            yield {"pre": pre, "samples": samples, "end": end}
    finally:
        proc.terminate()


ACTIVE = re.compile(r"meshing|queued|starting|running|solving|building the mesh", re.I)


def test_no_doubled_word_in_header_or_status(run):
    for s in run["samples"]:
        for txt in (f"{s['badge']} {s['solvelabel'] if s['bar'] else ''}", s["status"] or ""):
            m = re.search(r"\b(\w{3,})\W{0,3}\1\b", txt, re.I)
            assert not m, f"doubled word {m.group(0)!r} in {txt!r} at {s['at']:.1f}s"


def test_one_name_for_one_action(run):
    q = [s for s in run["samples"] if re.search(r"queued", s["badge"] or "", re.I) and s["bar"]]
    assert q, "never saw the queued state"
    for s in q:
        names = {s["ribStop"]} | {d for d in s["details"] if re.search(r"stop|cancel", d, re.I)}
        assert len(names) == 1, f"the same action is named {names} while queued"


def test_every_place_flips_together(run):
    ss, end = run["samples"], run["end"]
    assert end, "the run never ended"
    for s in ss:
        flags = {"badge": bool(ACTIVE.search(s["badge"] or "")), "bar": s["bar"], "ribbon": s["ribMesh"] == "Building mesh…",
                 "details": any("Building mesh" in d for d in s["details"]), "status": bool(ACTIVE.search(s["status"] or ""))}
        if s["at"] < 1.2 or abs(s["at"] - end) < 1.0: continue   # one poll of grace at the edges
        assert len(set(flags.values())) == 1, f"places disagree at {s['at']:.1f}s: {flags}"
    last = ss[-1]
    assert not any(ACTIVE.search(last[k_] or "") for k_ in ("badge", "status")) and last["ribMesh"] == "Build mesh" and not last["saving"], f"stale after the end: {last['badge']!r} {last['status']!r} {last['ribMesh']!r}"
    assert not any("Building" in d for d in last["details"]) and len(set(d for d in last["details"] if "mesh" in d.lower())) == 1, f"Details buttons after the end: {last['details']}"


def test_home_row_says_the_same_phase(run):
    for s in run["samples"]:
        if re.search(r"queued", s["badge"] or "", re.I) and s["at"] > 1.5 and s["at"] < run["end"] - 2:
            assert not re.search(r"solving", s["home"], re.I), f"home row says solving while the part page is queued: {s['home'][:140]!r}"
    run_ = [s for s in run["samples"] if s["bar"] and re.search(r"meshing", s["badge"] or "", re.I) and s["at"] > 8 and s["at"] < run["end"] - 1.5]
    for s in run_:
        assert not re.search(r"solving", s["home"], re.I), f"home row says solving for a mesh build: {s['home'][:140]!r}"


def test_mesh_time_does_not_count_the_queue_wait(run):
    done = [s for s in run["samples"] if re.search(r"mesh built", s["status"] or "", re.I)]
    assert done, "no 'Mesh built' status line seen"
    t = done[-1]["status"]; m = re.search(r"in (\d+) s", t)
    assert m and int(m.group(1)) <= 5, f"the build time includes the queue wait: {t!r}"
    assert re.search(r"waited|waiting|queue", t, re.I), f"the wait is not named apart: {t!r}"


def test_a_built_mesh_is_shown_in_the_3d_view(run):
    last = run["samples"][-1]
    assert "mesh" in last["views"], f"no mesh view listed: {last['views']}"
    assert last["view"] == "mesh", f"the 3D view still shows {last['view']!r} after the mesh was built"


def test_status_line_is_never_cut_off(run):
    for s in run["samples"] + run["pre"]:
        assert s.get("clip", 0) <= 1, f"status line clipped by {s['clip']} px: {s['status']!r}"


def test_step_build_ends_the_building_message(run):
    done = [s for s in run["pre"] if s["vmeta"]]
    assert done, "the 3D model never appeared"
    for s in done[1:]:
        assert not re.search(r"building the 3D model", (s["status"] or "") + " " + (s["wb"] or ""), re.I), f"still building after the model exists: {s['status']!r} {s['wb']!r}"
        assert "No 3D model" not in (s["viewer"] or ""), s["viewer"]
