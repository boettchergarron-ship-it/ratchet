"""R21c, proved in a real browser: one verdict chip and one table-header font (UX-1022), one build state for four places (UX-1037).
Run: python -m pytest -q tests/test_r21c_browser.py   (anaconda python with playwright + chromium; the console runs in the pixi environment)
"""
import json
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_run_kinds_live as K  # noqa: E402
from test_r20d_browser import Con  # noqa: E402
from test_run_kinds_live import sync_playwright  # noqa: E402

pytestmark = K.pytestmark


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


VERDICT_PROBE = """() => {
  const out = [], re = /^(was )?(pass|fail)$/i;
  for (const e of document.querySelectorAll('body *')) {
    if (e.children.length || !e.offsetParent) continue;
    const t = e.textContent.trim(); if (!re.test(t)) continue;
    const cs = getComputedStyle(e), box = e.closest('.badge') || e;
    out.push({ text: t, cls: box.className, tag: box.tagName, font: cs.fontFamily, border: getComputedStyle(box).borderTopColor, color: cs.color, where: (e.closest('table,section,div[id]') || {}).id || '' });
  }
  return out; }"""
TH_PROBE = "() => [...document.querySelectorAll('th')].filter((e) => e.offsetParent).map((e) => ({ text: e.textContent.trim().slice(0, 20), font: getComputedStyle(e).fontFamily }))"


def pages(br, con):
    for url, sel in (("/report.html?p=demo-part", "#verdict:not([hidden])"), ("/part.html?p=demo-part", "#featree")):
        pg = br.new_context(viewport={"width": 1440, "height": 900}).new_page()
        pg.goto(con.url(url))
        pg.wait_for_selector(sel, timeout=20000)
        pg.wait_for_timeout(1500)
        yield url, pg


def test_one_verdict_chip_and_one_table_header_font(br, con):
    seen, fonts = [], set()
    for url, pg in pages(br, con):
        if "part.html" in url:
            for tab in ("#t-rb-results", "#t-rb-report", "#t-rb-setup"):
                if pg.query_selector(tab):
                    pg.click(tab); pg.wait_for_timeout(700)
                    seen += [dict(v, url=url, tab=tab) for v in pg.evaluate(VERDICT_PROBE)]
                    fonts |= {(url, t["font"]) for t in pg.evaluate(TH_PROBE)}
        else:
            seen += [dict(v, url=url) for v in pg.evaluate(VERDICT_PROBE)]
            fonts |= {(url, t["font"]) for t in pg.evaluate(TH_PROBE)}
    for s in seen: print(s)
    print("TH FONTS:", fonts)
    assert seen, "no verdict word found on either page"
    assert all(s["tag"] == "SPAN" and "badge" in s["cls"] for s in seen), [s for s in seen if "badge" not in s["cls"]]
    for word in ("pass", "fail"):
        sty = {(s["cls"].replace("badge ", ""), s["font"], s["border"]) for s in seen if s["text"].lower().endswith(word)}
        assert len(sty) <= 1, (word, sty)
    assert len({f for _, f in fonts}) == 1, fonts


def build_places(pg):
    """The four places that say whether the 3D model exists, read at once."""
    return pg.evaluate("""() => {
      const q = (s) => document.querySelector(s);
      const geo = [...document.querySelectorAll('#featree .tn[data-fea^="geometry"]')].map((e) => (e.innerText + ' ' + [...e.parentElement.querySelectorAll('.tst')].map((t) => t.ariaLabel || t.title || '').join(' ') + ' ' + (e.title || ''))).join(' | ');
      const status = (q('#fea-solvestat') || {}).innerText + ' ' + ((q('#fea-solvestat') || {}).title || '');
      const viewer = [q('#vmsg') && q('#vmsg').innerText, (q('#t-rb-section') || {}).title, (q('#view') || {}).innerText].join(' | ');
      const det = (q('#fea-details') || q('#feadetails') || q('#feaprops') || {}).innerText || '';
      return { geo, status, viewer, det }; }""")


def test_one_build_state_reads_the_same_in_four_places(br, con):
    states = {}
    for name in ("building", "preparing", "ready"):
        pg = br.new_context(viewport={"width": 1440, "height": 900}).new_page()
        import re as _re
        def h(route, _req=None, name=name):
            resp = route.fetch()
            d = resp.json()
            if name != "ready":
                d["step_export"] = {"state": "running", "t0": 0}
                for k in ("viz", "extra_viz", "faces", "pics", "results", "earlier"): d.pop(k, None)
                d["viz"] = []; d["extra_viz"] = []
                if name == "building": d.pop("props", None); d["faces"] = []
                d["solve"] = {"state": "none"}
                d.get("status", {}).pop("state", None)
            route.fulfill(response=resp, body=json.dumps(d), content_type="application/json")
        pg.route(_re.compile(r".*/api/parts/demo-part$"), h)
        pg.goto(con.url("/part.html?p=demo-part"))
        pg.wait_for_selector("#featree .tn", timeout=20000)
        pg.wait_for_timeout(2500)
        pg.click('#featree .tn[data-fea="geometry"]')
        pg.wait_for_timeout(800)
        states[name] = build_places(pg)
        print(name, states[name])
    for name, word in (("building", "Building the 3D model"), ("preparing", "Preparing the 3D picture")):
        for place, text in states[name].items():
            if place == "det" and not text.strip(): continue
            assert word.lower() in text.lower(), (name, place, text[:300])
            assert "No 3D model" not in text, (name, place, text[:300])
    for place, text in states["ready"].items():
        assert not re.search(r"Building the 3D|Preparing the 3D|No 3D model", text), ("ready", place, text[:300])
