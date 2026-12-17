"""Part page layout (UX S6): the header and the ribbon stay ONE row in every state at 1280, 1440 and 1920 px.

Loads console/static/part.html in a real Chromium (Playwright) for six states (no model, building, ready, queued, solving, results)
and fails on: a wrapped or overflowing header, a ribbon that changes height or wraps, a Setup tool that is missing or clipped,
a clipped state word in the Outline, two overlapping controls, a hinted Barlow file (the lowercase i loses its dot), an
Outline helper that points at a tab, or empty states that do not share one pattern.
Run: python -m pytest -q tests/test_part_layout.py   (needs playwright + chromium; skipped without them)
"""
import json
import os
import shutil
import socket
import struct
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
STATIC = APP / "console" / "static"
FIXTURES = APP / "console" / "fixtures"
SAMPLE = APP / "console" / "sample-block"
WIDTHS = (1280, 1440, 1920)

# the page asks /api/parts/<p>; these patches put a fixture part into each state without running a solve
STATES = {
    "nomodel": ("front-upright", {}),
    "building": ("front-upright", {"step_export": {"state": "running", "at": "2026-12-16T09:00:00"}}),
    "ready": ("ready-part", {}),
    "queued": ("ready-part", {"solve": {"state": "running", "queued": True, "step": "queue", "at": "2026-12-16T09:00:00", "msg": "Waiting", "queue": {"limit_min": 30}}}),
    "solving": ("ready-part", {"solve": {"state": "running", "step": "fea", "level": "coarse", "at": "2026-12-16T09:00:00", "mode": "full", "msg": "Solving"}}),
    "results": ("demo-part", {}),
    # a solved part of the user's own (not the bundled example) with a long title: the header carries every control
    "solved": ("solved-part", {}),
    # a solved part re-running in the queue (UX-1053): both queued label and previous Results/SF sit in the header at once
    "queued_solved": ("demo-part", {"setup_old": True, "solve": {"state": "running", "queued": True, "step": "queue", "at": "2026-12-16T09:00:00", "mode": "full", "msg": "Waiting", "queue": {"outside": True, "limit_min": 30}}}),
}

MEASURE = """() => {
  const vis = (e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed';
  const box = (e) => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  const hd = document.querySelector('header.top');
  const hdKids = [...hd.querySelectorAll(':scope > *, :scope > .top-id > *, :scope > .top-meta *')].filter((e) => vis(e) && e.getBoundingClientRect().width > 0 && !e.classList.contains('sr-only') && !e.closest('.menu, .jobs-pop'));
  const ctl = (root, sel) => [...root.querySelectorAll(sel)].filter((e) => vis(e) && e.getBoundingClientRect().width > 0).map((e) => ({ id: e.id || e.dataset.insert || e.className || e.tagName, ...box(e) }));
  const rib = document.querySelector('#viewer .ribbon'), body = document.querySelector('#viewer .ribbon-body'), tabs = document.querySelector('#viewer .ribbon-tabs');
  const panel = document.querySelector('#viewer .rpanel:not([hidden])');
  const groups = [...panel.querySelectorAll('.rgroup')].filter(vis).map(box);
  const leaves = [...document.querySelectorAll('.otree .ot-item > span, .otree .ot-state, header.top .badge, header.top button, #viewer .rb > span')].filter((e) => vis(e) && e.getBoundingClientRect().width > 0);
  const cut = leaves.filter((e) => { const cs = getComputedStyle(e); return e.scrollWidth > e.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && cs.overflowX !== 'visible'; }).map((e) => e.textContent.trim().slice(0, 30));
  const states = [...document.querySelectorAll('.otree .ot-state')].filter(vis).map((e) => ({ t: e.textContent.trim(), full: e.scrollWidth <= e.clientWidth + 1 }));
  const setupTools = [...document.querySelectorAll('#p-rb-setup .rb[data-insert], #p-rb-setup .rb[id]')].map((e) => ({ id: e.dataset.insert || e.id, pri: +e.dataset.pri || 0, shown: vis(e) && !e.classList.contains('hide') && !e.classList.contains('rb-ovf'), ovf: e.classList.contains('rb-ovf'), hide: e.classList.contains('hide') }));
  return { hdBox: box(hd), hdKids: hdKids.map((e) => ({ id: e.id || e.className, ...box(e) })), hdScroll: [hd.scrollWidth, hd.clientWidth], hdCtl: ctl(hd, 'button, select, a, .badge'),
    ribBox: (() => { const sl = document.querySelector('#viewer .fea-solveline'), b = box(rib); return { ...b, h: b.h - (sl && vis(sl) ? sl.getBoundingClientRect().height : 0) }; })(),   // the tools bar: the solve status line under it is text and may take two lines
    solveLine: (() => { const e = document.querySelector('#viewer .fea-solveline'); return e && vis(e) ? { ...box(e), scroll: document.querySelector('#fea-solvestat').scrollHeight, client: document.querySelector('#fea-solvestat').clientHeight } : null; })(), tabsBox: box(tabs), bodyBox: box(body), bodyScroll: [body.scrollWidth, body.clientWidth], groups, ribCtl: ctl(panel, '.rb, select, .rfield'), more: box(document.getElementById('rbmore')),
    fileFilled: (() => { const f = document.getElementById('filebtn'), c = getComputedStyle(f).backgroundColor; return c !== 'rgba(0, 0, 0, 0)' && !f.matches(':hover'); })(),
    hintAny: (() => { const st = document.querySelector('#viewer #fea-solvestat.is-hint, #viewer .fea-solveline .is-hint'); return !!(st && vis(st)); })(),
    hintShown: (() => { const sl = document.querySelector('#viewer .fea-solveline'), st = document.getElementById('fea-solvestat'); return !!(sl && vis(sl) && st.classList.contains('is-hint') && !document.querySelector('#p-rb-setup:not([hidden]) #fea-solve-btn')); })(),
    cut, states, setupTools, doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth],
    hints: [...document.querySelectorAll('.otree .hint')].map((e) => e.textContent) };
}"""


PANEL = r"""(root) => {
  const R = document.querySelector(root), pr = R.getBoundingClientRect();
  const vis = (e) => e.offsetParent !== null && e.getBoundingClientRect().width > 0 && !e.closest('[hidden], .sr-only, .hide');
  const all = [...R.querySelectorAll('*')].filter(vis);
  const name = (e) => (e.id || e.className || e.tagName).toString().slice(0, 40) + ':' + (e.textContent || '').trim().slice(0, 24);
  const off = all.filter((e) => { const cs = getComputedStyle(e); const clip = e.closest('.tablewrap, pre, textarea, .scroll'); return !clip && e.getBoundingClientRect().right > pr.right + 1 && cs.position !== 'fixed'; }).map(name);
  const wide = [...R.querySelectorAll('table')].filter(vis).filter((t) => { const w = t.closest('.tablewrap') || t.parentElement; return t.scrollWidth > w.clientWidth + 1 || w.scrollWidth > w.clientWidth + 1; }).map(name);
  const broken = [];
  const walker = document.createTreeWalker(R, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    if (!n.parentElement || !vis(n.parentElement) || /^(SCRIPT|STYLE)$/.test(n.parentElement.tagName)) continue;
    const re = /\S+/g; let m;
    while ((m = re.exec(n.data))) {
      if (/[-\/\u2013\u00b7]/.test(m[0])) continue;   // a hyphen or slash is a place the browser may break
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
      const lines = new Set([...r.getClientRects()].map((q) => Math.round(q.top / 4)));
      if (lines.size > 1) broken.push(m[0]);
    }
  }
  const lead = [...document.querySelectorAll('#lbody, #rbody')].flatMap((r) => [...r.querySelectorAll('*')]).filter(vis).filter((e) => e.childNodes.length && [...e.childNodes].some((c) => c.nodeType === 3 && /^\s*\u00b7/.test(c.data) && c.previousSibling && c.previousSibling.getBoundingClientRect && c.previousSibling.getBoundingClientRect().right > 0 && (() => { const q = document.createRange(); q.selectNodeContents(c); return q.getBoundingClientRect().top > c.previousSibling.getBoundingClientRect().bottom - 2; })())).map(name);
  const cols = all.filter((e) => getComputedStyle(e).columnCount !== 'auto' || (getComputedStyle(e).display === 'flex' && getComputedStyle(e).flexDirection === 'row' && [...e.childNodes].filter((c) => c.nodeType === 3 && c.data.trim()).length > 1)).map(name);
  const sig = (e) => { const c = getComputedStyle(e); return [c.borderTopWidth, c.borderTopColor, c.borderRadius, c.backgroundColor, c.boxShadow].join('|'); };
  const btn = new Set([...document.querySelectorAll('button.btn, button.sm')].filter(vis).map(sig));
  const fake = all.filter((e) => !e.closest('button, a, summary, label, [role=button], [role=tab]') && !/^(INPUT|SELECT|TEXTAREA|BUTTON|A|SUMMARY)$/.test(e.tagName) && e.children.length === 0 && e.textContent.trim() && getComputedStyle(e).borderTopWidth !== '0px' && getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && btn.has(sig(e))).map(name);
  const warn = [...R.querySelectorAll('.make-warn')].filter(vis).filter((w) => { const b = w.querySelector('button'); if (!b) return false; const br = b.getBoundingClientRect(); return [...w.querySelectorAll('p, span, b')].some((t) => !t.contains(b) && !b.contains(t) && t.getBoundingClientRect().height > 24 && t.getBoundingClientRect().bottom > br.top && t.getBoundingClientRect().top < br.bottom); }).map(name);
  return { off, wide, broken, lead, cols, fake, warn };
}"""


PANELS_OUT = {}


def panels(pg):
    """Measure Details (#lbody) for every model-tree item and the right pane for every tab of a solved part."""
    res = {}
    for i in range(min(pg.locator("#featree button.tn").count(), 14)):
        b = pg.locator("#featree button.tn").nth(i)
        if not b.is_visible():
            continue
        b.click()
        pg.wait_for_timeout(200)
        res[f"details:{b.inner_text().strip()[:20]}"] = pg.evaluate(PANEL, "#lbody")
    for t in pg.locator("#rpane [role=tab]").all():
        if t.is_visible() and t.get_attribute("aria-disabled") != "true":
            t.click()
            pg.wait_for_timeout(200)
            res[f"right:{t.inner_text().strip()[:20]}"] = pg.evaluate(PANEL, "#rbody")
    return res


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def measured():
    """{(state, width, tab): measurement} for every state, width and ribbon tab."""
    tmp = Path(tempfile.mkdtemp(prefix="part-layout-"))
    parts = tmp / "parts"
    shutil.copytree(FIXTURES, parts)
    shutil.copytree(parts / "front-upright", parts / "ready-part")
    shutil.copytree(SAMPLE, parts / "ready-part", dirs_exist_ok=True)
    b = json.loads((parts / "ready-part" / "brief.json").read_text(encoding="utf-8"))
    b["part"] = "ready-part"
    (parts / "ready-part" / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    shutil.copytree(parts / "demo-part", parts / "solved-part")
    b = json.loads((parts / "solved-part" / "brief.json").read_text(encoding="utf-8"))
    b.update(part="solved-part", title="Front suspension upright with lightening pockets rev B")
    b.pop("sample", None)
    (parts / "solved-part" / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    port = free_port()
    env = dict(os.environ, PARTS_DIR=str(parts), PORT=str(port), HOST="127.0.0.1")
    log = open(tmp / "server.log", "wb")
    proc = subprocess.Popen([sys.executable, "console/server.py"], cwd=APP, env=env, stdout=log, stderr=subprocess.STDOUT)
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(base + "/healthz", timeout=2).status == 200:
                    break
            except OSError:
                time.sleep(0.3)
        else:
            raise RuntimeError("console did not start: " + (tmp / "server.log").read_text(errors="replace")[-500:])
        out = {}
        with sync_playwright() as pw:
            br = pw.chromium.launch(headless=True)
            for st, (part, patch) in STATES.items():
                for w in WIDTHS:
                    ctx = br.new_context(viewport={"width": w, "height": 900})
                    pg = ctx.new_page()

                    def patch_api(route, _req=None, patch=patch):
                        resp = route.fetch()
                        try:
                            d = resp.json()
                            d.update(patch)
                            route.fulfill(response=resp, body=json.dumps(d), content_type="application/json")
                        except ValueError:
                            route.fulfill(response=resp)
                    if patch:
                        pg.route(f"**/api/parts/{part}", patch_api)
                    pg.goto(f"{base}/part.html?p={part}")
                    pg.wait_for_selector("#t-rb-setup")
                    pg.wait_for_timeout(1500)
                    for tab in ("setup", "results", "section", "display", "inspect"):
                        btn = pg.locator(f"#t-rb-{tab}")
                        if btn.get_attribute("aria-disabled") != "true":
                            btn.click()
                            pg.wait_for_timeout(250)
                        out[(st, w, tab)] = pg.evaluate(MEASURE)
                    if st == "solved":
                        PANELS_OUT[w] = panels(pg)
                    pg.unroute_all(behavior='ignoreErrors')
                    ctx.close()
            br.close()
        yield out
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def _name(k):
    return f"{k[0]}@{k[1]}/{k[2]}"


def test_header_is_one_row_in_every_state(measured):
    for k, m in measured.items():
        assert m["hdBox"]["h"] == 64, f"{_name(k)}: header is {m['hdBox']['h']} px tall"
        assert m["hdScroll"][0] <= m["hdScroll"][1] + 1, f"{_name(k)}: header overflows {m['hdScroll']}"
        # every direct item sits on one centre line (±6 px for the two-line title)
        mids = [(e["t"] + e["b"]) / 2 for e in m["hdKids"] if 10 < e["h"] < 40]
        assert max(mids) - min(mids) <= 12, f"{_name(k)}: header items on different rows {[(e['id'], round(e['t']), round(e['b'])) for e in m['hdKids'] if e['h'] < 40]}"
        assert m["doc"][0] <= m["doc"][1], f"{_name(k)}: page scrolls sideways"


def test_ribbon_is_one_row_and_one_height(measured):
    heights = {round(m["ribBox"]["h"]) for m in measured.values()}
    assert len(heights) == 1, f"ribbon height changes with state/tab/width: {sorted((round(m['ribBox']['h']), _name(k)) for k, m in measured.items() if round(m['ribBox']['h']) != 132)}"
    for k, m in measured.items():
        sl = m["solveLine"]
        if sl:
            assert sl["scroll"] <= sl["client"] + 1, f"{_name(k)}: the solve status line is cut ({sl['scroll']} > {sl['client']})"
    tab_h = {round(m["tabsBox"]["h"]) for m in measured.values()}
    assert len(tab_h) == 1, f"ribbon tab row height changes: {sorted(tab_h)}"
    for k, m in measured.items():
        tops = {round(g["t"]) for g in m["groups"]}
        assert len(tops) == 1, f"{_name(k)}: ribbon groups on several rows {sorted(tops)}"
        assert m["bodyScroll"][0] <= m["bodyScroll"][1] + 1, f"{_name(k)}: ribbon content is wider than the ribbon {m['bodyScroll']}"
        for c in m["ribCtl"]:
            assert c["r"] <= m["bodyBox"]["r"] + 1, f"{_name(k)}: {c['id']} runs past the ribbon edge"


def test_setup_tools_keep_their_place_in_every_state(measured):
    """Mating Part, Load case and the Solve buttons stay in the Setup ribbon in every state (never moved away once a model exists)."""
    for k, m in measured.items():
        if k[2] != "setup":
            continue
        shown = {t["id"] for t in m["setupTools"] if t["shown"]}
        for need in ("mating_part", "step", "force", "fixed", "fea-solve-btn", "fea-coarse-btn"):
            assert need in shown, f"{_name(k)}: {need} is not in the Setup ribbon (shown: {sorted(shown)})"
    # tools fold into Tools in one fixed order (data-pri, highest number first), in every state: a tool never folds while a
    # tool of a higher number still shows
    for k, m in measured.items():
        if k[2] != "setup":
            continue
        shown = [t for t in m["setupTools"] if t["shown"]]
        folded = [t for t in m["setupTools"] if t["ovf"]]
        if shown and folded:
            assert min(t["pri"] for t in folded) >= max(t["pri"] for t in shown), (
                f"{_name(k)}: folded {[t['id'] for t in folded]} while {[t['id'] for t in shown if t['pri'] > min(f['pri'] for f in folded)]} still show")


def test_no_clipped_text_and_no_overlapping_controls(measured):
    for k, m in measured.items():
        assert not m["cut"], f"{_name(k)}: text cut without an ellipsis: {m['cut']}"
        for s in m["states"]:
            assert s["full"], f"{_name(k)}: state word {s['t']!r} is truncated"
        ctl = m["hdCtl"] + m["ribCtl"]
        for i, a in enumerate(ctl):
            for b in ctl[i + 1:]:
                w = min(a["r"], b["r"]) - max(a["l"], b["l"]); h = min(a["b"], b["b"]) - max(a["t"], b["t"])
                if w > 2 and h > 2:
                    contains = (a["l"] <= b["l"] and a["r"] >= b["r"] and a["t"] <= b["t"] and a["b"] >= b["b"]) or (b["l"] <= a["l"] and b["r"] >= a["r"] and b["t"] <= a["t"] and b["b"] >= a["b"])
                    assert contains, f"{_name(k)}: {a['id']} overlaps {b['id']}"


def test_outline_helpers_point_at_nothing_that_is_missing(measured):
    for k, m in measured.items():
        for h in m["hints"]:
            assert " tab" not in h.lower(), f"{_name(k)}: outline helper points at a tab: {h!r}"


def test_outline_keeps_model_tree_in_view():
    """Loop steps, Questions and Notes start closed (Questions opens while one is open), so Loads and Supports are one click away."""
    html = (STATIC / "part.html").read_text(encoding="utf-8")
    for k in ("steps", "q", "notes"):
        assert 'role="group" hidden' in html.split(f'id="ok-{k}"')[1][:60], f"ok-{k} starts open"
        assert f'aria-expanded="false" aria-controls="ok-{k}"' in html, f"the caret of ok-{k} says open"


def test_empty_states_share_one_pattern():
    js = (STATIC / "part.js").read_text(encoding="utf-8")
    assert js.count("function renderQuestions") == 1 and "emptyState('q'" in js and "emptyState('note'" in js
    assert "None yet.</span>'; return" not in js, "Questions still has its own plain-text empty state"
    assert '<p>No notes yet.</p>' not in js, "Notes still has its own empty-state markup"


def _woff2_tags(path):
    """Table tags of a WOFF2 file, read from its (uncompressed) table directory."""
    known = [t.replace("_", " ") for t in (
        "cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH PCLT "
        "VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar "
        "fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill").split()]
    d = path.read_bytes()
    assert d[:4] == b"wOF2"
    n = struct.unpack(">H", d[12:14])[0]
    pos, tags = 48, []

    def base128():
        nonlocal pos
        v = 0
        while True:
            c = d[pos]; pos += 1
            v = (v << 7) | (c & 0x7F)
            if not c & 0x80:
                return v
    for _ in range(n):
        flags = d[pos]; pos += 1
        idx, version = flags & 0x3F, flags >> 6
        if idx == 63:
            tag = d[pos:pos + 4].decode("latin1"); pos += 4
        else:
            tag = known[idx]
        base128()   # origLength
        if (tag in ("glyf", "loca") and version == 0) or (tag not in ("glyf", "loca") and version != 0):
            base128()   # transformLength
        tags.append(tag)
    return tags


@pytest.mark.parametrize("name", ["barlow-400", "barlow-500", "barlow-600", "barlow-semi-condensed-500", "barlow-semi-condensed-600", "barlow-semi-condensed-700"])
def test_barlow_files_carry_no_hinting(name):
    """Hinting snaps the dot of a lowercase i onto its stem in medium-weight control text ('ArchIve'): the font files ship unhinted."""
    tags = _woff2_tags(STATIC / f"{name}.woff2")
    assert "glyf" in tags
    for t in ("fpgm", "prep", "cvt "):
        assert t not in tags, f"{name}.woff2 still carries hinting table {t!r}"


def test_header_controls_are_all_on_screen_for_a_solved_part(measured):
    """Every header control (Download all files, More ...) lies inside the window and shows its whole text."""
    for k, m in measured.items():
        if k[0] != "solved" or k[2] != "setup":
            continue
        for c in m["hdCtl"]:
            assert c["r"] <= k[1] + 1, f"{_name(k)}: header control {c['id']!r} ends at x={c['r']:.0f}, past the {k[1]} px window"
        assert any(c["id"] == "morebtn" for c in m["hdCtl"]), f"{_name(k)}: More is not in the header"


def test_every_panel_of_a_solved_part_fits_and_reads(measured):
    """Details of every tree item and every right-pane tab: nothing past the panel edge, tables fit, no word or number broken
    mid-token, no banner split into columns with a stray separator, read-only values are not styled like buttons."""
    seen = 0
    for w, m in PANELS_OUT.items():
        for panel, r in m.items():
            seen += 1
            where = f"solved@{w} {panel}"
            assert not r["off"], f"{where}: runs past the panel edge: {r['off'][:4]}"
            assert not r["wide"], f"{where}: table wider than its panel: {r['wide'][:3]}"
            assert not r["broken"], f"{where}: words or numbers broken across lines: {r['broken'][:6]}"
            assert not r["lead"], f"{where}: a line starts with a stray separator: {r['lead'][:3]}"
            assert not r["cols"], f"{where}: text split into columns: {r['cols'][:3]}"
            assert not r["fake"], f"{where}: read-only values styled like buttons: {r['fake'][:4]}"
            assert not r["warn"], f"{where}: a paragraph and a button share a row in a warning: {r['warn'][:3]}"
    assert seen > 6, f"only {seen} panels were measured"


def test_tab_buttons_look_alike_and_the_run_hint_stays_on_the_setup_tab(measured):
    for k, m in measured.items():
        if k[0] != "solved" or k[2] == "setup":
            continue
        assert not m["fileFilled"], f"{_name(k)}: File button has a fill like a selected tab"
        assert not m["hintShown"], f"{_name(k)}: the run hint shows under a tab with no run buttons"


def test_viewer_hint_is_absent_on_a_solved_part_on_every_tab(measured):
    """R19f/R19g rule: the run-mode hint (Full check / Quick look) is for choosing a first run, so a solved part shows it on no tab, Setup included."""
    seen = 0
    for k, m in measured.items():
        if k[0] != "solved":
            continue
        seen += 1
        assert not m["hintAny"], f"{_name(k)}: the run hint shows over the 3D view of a solved part"
    assert seen >= 3, f"only {seen} solved tabs were measured"


REPORT = r"""() => {
  const px = (e) => parseFloat(getComputedStyle(e).fontSize);
  const body = document.getElementById('body'), vis = (e) => e.getBoundingClientRect().width > 0;
  const p = body.querySelector('p');
  return { vh: innerHeight, bodyPx: px(p), h: [...body.querySelectorAll('h3, h4, h5')].filter(vis).map((e) => ({ t: e.textContent.trim(), px: px(e), tag: e.tagName })),
    h1: px(document.querySelector('.rp h1')),
    caps: [...body.querySelectorAll('.rampnote, figcaption, .repcap')].filter(vis).map((e) => px(e)),
    imgs: [...body.querySelectorAll('img.repimg')].filter(vis).map((e) => ({ src: e.getAttribute('src'), w: e.getBoundingClientRect().width, h: e.getBoundingClientRect().height, nw: e.naturalWidth, nh: e.naturalHeight })),
    doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth] };
}"""
CONSOLE_SCALE = (12, 13, 14, 16, 18, 20, 24, 28)


def test_report_page_has_one_type_scale_and_figures_that_fit():
    """R19m / UX-984, at 1280/1440/1920: a heading per section (never one 'Analysis' over everything), headings, body and captions on the
    console's size scale (section heading > body >= caption), every picture (old pictures on disk too) shown at 1/PIC_DENSITY of its pixels so
    its drawn text lands at pics.FIG_PT * 96/72 px, below the body text, and no figure taller than the viewport."""
    import re
    density = float(re.search(r"export const PIC_DENSITY = ([\d.]+);", (STATIC / "md.js").read_text(encoding="utf-8")).group(1))
    tmp = Path(tempfile.mkdtemp(prefix="report-layout-"))
    parts = tmp / "parts"
    shutil.copytree(FIXTURES, parts)
    port = free_port()
    proc = subprocess.Popen([sys.executable, "console/server.py"], cwd=APP, env=dict(os.environ, PARTS_DIR=str(parts), PORT=str(port), HOST="127.0.0.1"), stdout=open(tmp / "s.log", "wb"), stderr=subprocess.STDOUT)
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
            for w in WIDTHS:
                pg = br.new_context(viewport={"width": w, "height": 900}).new_page()
                pg.goto(f"{base}/report.html?p=demo-part")
                pg.wait_for_selector("#body h3, #body h4")
                pg.wait_for_function("[...document.querySelectorAll('#body img.repimg')].every((i) => i.complete && i.dataset.sized)")
                m = pg.evaluate(REPORT)
                where = f"report@{w}"
                names = [h["t"] for h in m["h"]]
                assert len(m["h"]) >= 4 and "Analysis" not in names, f"{where}: sections must have their own headings, got {names}"
                assert {"Checks", "Convergence", "Result plots", "Equilibrium"} <= set(names), f"{where}: {names}"
                for h in m["h"]:
                    assert h["px"] in CONSOLE_SCALE and h["px"] >= m["bodyPx"] and h["px"] < m["h1"], f"{where}: heading {h} is off the scale (body {m['bodyPx']}, h1 {m['h1']})"
                assert max(h["px"] for h in m["h"]) > m["bodyPx"], f"{where}: section headings are not larger than the body text"
                assert all(c <= m["bodyPx"] for c in m["caps"]), f"{where}: a caption is larger than the body text: {m['caps']}"
                assert len(m["imgs"]) >= 3, f"{where}: pictures missing"
                for i in m["imgs"]:
                    assert i["h"] <= m["vh"], f"{where}: figure {i['src']} is {i['h']:.0f} px tall in a {m['vh']} px viewport"
                    # R20b: sibling plots share the widest one's width, so a picture may be up to 2 percent off 1/density
                    assert abs(i["w"] - i["nw"] / density) < max(1.5, 0.02 * i["w"]), f"{where}: {i['src']} shows {i['w']:.0f} px wide, not 1/{density:g} of its {i['nw']} px (its drawn text would be off the type scale)"
                assert m["doc"][0] <= m["doc"][1], f"{where}: the page scrolls sideways"
            br.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


# ---------------------------------------------------------------- R20b: nothing scrolls, clips or misaligns (UX-1012, 1013, 1014, 1015, 1016, 1020, 1022, 1023, 1024, 1027, 975, 429)
@pytest.fixture(scope="module")
def rig():
    """One console with the fixture parts plus a ready part (sample block) and a solved part of the user's own; yields (base, browser)."""
    tmp = Path(tempfile.mkdtemp(prefix="r20b-"))
    parts = tmp / "parts"
    shutil.copytree(FIXTURES, parts)
    shutil.copytree(parts / "front-upright", parts / "ready-part")
    shutil.copytree(SAMPLE, parts / "ready-part", dirs_exist_ok=True)
    for nm, src in (("ready-part", "ready-part"), ("solved-part", None)):
        if src is None:
            shutil.copytree(parts / "demo-part", parts / nm)
        b = json.loads((parts / nm / "brief.json").read_text(encoding="utf-8"))
        b["part"] = nm
        if src is None:
            b.pop("sample", None)
        (parts / nm / "brief.json").write_text(json.dumps(b), encoding="utf-8")
    port = free_port()
    proc = subprocess.Popen([sys.executable, "console/server.py"], cwd=APP, env=dict(os.environ, PARTS_DIR=str(parts), PORT=str(port), HOST="127.0.0.1"), stdout=open(tmp / "s.log", "wb"), stderr=subprocess.STDOUT)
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
            yield base, br
            br.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def _page(rig, url, w, h=900):
    base, br = rig
    pg = br.new_context(viewport={"width": w, "height": h}).new_page()
    pg.goto(base + url)
    pg.wait_for_timeout(1800)
    return pg


SHELL_SCROLL = "() => [scrollX, scrollY, document.scrollingElement.scrollTop, document.body.scrollTop, ...[...document.querySelectorAll('header.top, main, .shell, #viewer')].map((e) => e.scrollTop + e.scrollLeft)].reduce((a, b) => a + Math.abs(b), 0)"


@pytest.mark.parametrize("w", WIDTHS)
def test_app_shell_never_scrolls_when_focus_moves(rig, w):
    """UX-1012: Tab through Get it made (and every control of the page) and the window, the body and the shell stay at 0: only a panel scrolls."""
    for url in ("/part.html?p=demo-part", "/part.html?p=front-upright", "/part.html?p=ready-part"):   # the home page is an ordinary scrolling document, not the fixed app shell
        pg = _page(rig, url, w)
        if "demo-part" in url:
            pg.click("#getmade")
            pg.wait_for_timeout(500)
        for i in range(70):
            pg.keyboard.press("Tab")
            assert pg.evaluate(SHELL_SCROLL) == 0, f"{url}@{w}: the app shell scrolled after Tab {i + 1} (focus on {pg.evaluate('document.activeElement.outerHTML.slice(0, 70)')})"
        pg.context.close()


@pytest.mark.parametrize("w", WIDTHS)
def test_outline_gets_half_the_left_column_and_details_opens_at_its_first_row(rig, w):
    """UX-1014 / 1015: the Outline is at least half the left column on a new, set-up, solved and example part; a pane starts at its first row when another item is opened."""
    for part in ("front-upright", "ready-part", "solved-part", "demo-part"):
        pg = _page(rig, f"/part.html?p={part}", w)
        m = pg.evaluate("() => ({ lp: document.getElementById('lpane').getBoundingClientRect().height, ot: document.getElementById('otree').getBoundingClientRect().height })")
        assert m["ot"] >= m["lp"] / 2 - 1, f"{part}@{w}: the Outline is {m['ot']:.0f} px of a {m['lp']:.0f} px column (under half)"
        if part == "demo-part":
            pg.locator("#featree button.tn", has_text="Solution").first.click()
            pg.wait_for_timeout(300)
            pg.evaluate("() => { const l = document.getElementById('lbody'); l.scrollTop = l.scrollHeight; }")
            if pg.evaluate("() => document.getElementById('lbody').scrollHeight > document.getElementById('lbody').clientHeight + 2"):
                assert pg.evaluate("document.getElementById('lbody').scrollTop") > 0, f"{part}@{w}: Details did not scroll"
            pg.locator("#featree button.tn", has_text="Loads").first.click()
            pg.wait_for_timeout(300)
            assert pg.evaluate("document.getElementById('lbody').scrollTop") == 0, f"{part}@{w}: Details opened scrolled past its first row"
        pg.context.close()


@pytest.mark.parametrize("w", WIDTHS)
def test_no_ribbon_label_is_cut_and_pass_box_is_plain_text(rig, w):
    """UX-1013 / 975: every Setup button label shows all its words (no two-line clamp cutting a third line); the PASS box is one block of wrapping text."""
    for part in ("front-upright", "ready-part", "demo-part"):
        pg = _page(rig, f"/part.html?p={part}", w)
        pg.click("#t-rb-setup")
        pg.wait_for_timeout(300)
        cut = pg.evaluate("() => [...document.querySelectorAll('#p-rb-setup .rb > span')].filter((s) => s.offsetParent && s.scrollHeight > s.clientHeight + 1).map((s) => s.textContent)")
        assert not cut, f"{part}@{w}: ribbon labels cut: {cut}"
        if part == "demo-part":
            pg.locator("#featree button.tn", has_text="Solution").first.click()
            pg.wait_for_timeout(300)
            v = pg.evaluate("() => [...document.querySelectorAll('.verdict.pass')].filter((e) => e.offsetParent).map((e) => ({ d: getComputedStyle(e).display, c: getComputedStyle(e).columnCount, h: e.getBoundingClientRect().height, t: e.textContent }))")
            assert v and all(x["d"] == "block" and x["c"] == "auto" and x["h"] <= 64 for x in v), f"{part}@{w}: the PASS box is not one block of text: {v}"
        pg.context.close()


@pytest.mark.parametrize("w", WIDTHS)
def test_report_figures_share_one_width_and_tables_one_style(rig, w):
    """UX-1016 / 1022 / 1023: sibling plots are one width; every table header is one font; PASS in a table is the same pill as elsewhere."""
    pg = _page(rig, "/report.html?p=demo-part", w)
    pg.wait_for_function("[...document.querySelectorAll('#body img.repimg')].every((i) => i.complete && i.dataset.sized)")
    m = pg.evaluate("""() => ({ w: [...document.querySelectorAll('#body img.repimg')].map((i) => Math.round(i.getBoundingClientRect().width)),
      th: [...new Set([...document.querySelectorAll('#body th')].map((t) => getComputedStyle(t).fontFamily))],
      bare: [...document.querySelectorAll('#body td')].filter((t) => /^(PASS|FAIL)$/i.test(t.textContent.trim()) && !t.querySelector('.badge')).length })""")
    assert len(m["w"]) >= 3 and max(m["w"]) - min(m["w"]) <= 1, f"report@{w}: plots are {m['w']} px wide"
    assert len(m["th"]) == 1, f"report@{w}: table headers use {m['th']}"
    assert m["bare"] == 0, f"report@{w}: a PASS/FAIL cell is plain text"
    pg.context.close()
    pg = _page(rig, "/part.html?p=demo-part", w)
    for item in ("Solution", "Convergence", "Safety Factor"):
        pg.locator("#featree button.tn", has_text=item).first.click()
        pg.wait_for_timeout(250)
        d = pg.evaluate("""() => ({ th: [...new Set([...document.querySelectorAll('#lbody th')].filter((t) => t.offsetParent).map((t) => getComputedStyle(t).fontFamily))],
          bare: [...document.querySelectorAll('#lbody .fdg-ro, #lbody td')].filter((t) => t.offsetParent && /^(PASS|FAIL)$/.test(t.textContent.trim())).length })""")
        assert len(d["th"]) <= 1 and d["bare"] == 0, f"details {item}@{w}: {d}"
    pg.context.close()


@pytest.mark.parametrize("w", WIDTHS)
def test_make_pictures_have_titles_and_fill_their_box_and_help_links_look_like_links(rig, w):
    """UX-1024 / 1027: Get it made pictures are captioned in words (no file name) and fill their box (no letterbox); the STEP help disclosure is link-styled."""
    pg = _page(rig, "/part.html?p=demo-part", w)
    pg.click("#getmade")
    pg.wait_for_timeout(500)
    f = pg.evaluate("() => [...document.querySelectorAll('#picgrid figure')].map((g) => [g.querySelector('figcaption').textContent, getComputedStyle(g.querySelector('img')).objectFit, g.querySelector('img').alt])")
    assert len(f) >= 3 and all(not c[0].lower().endswith(".png") and "-" not in c[0] and c[1] == "cover" and not c[2].lower().endswith(".png") for c in f), f"pictures@{w}: {f}"
    pg.context.close()
    pg = _page(rig, "/part.html?p=front-upright", w)
    s = pg.evaluate("() => { const e = document.querySelector('.step-how > summary'), c = getComputedStyle(e); return [c.textDecorationLine, c.color, getComputedStyle(document.body).color]; }")
    assert s[0] == "underline" and s[1] != s[2], f"'How to export STEP' does not look like a link: {s}"
    pg.context.close()


@pytest.mark.parametrize("w", WIDTHS)
def test_dialogs_fit_and_put_the_first_thing_first(rig, w):
    """UX-429 / 1020: Help fits the viewport with Start here as its first section, on screen; the block dialog has its fields in one row and one button row."""
    for url in ("/", "/part.html?p=demo-part"):
        pg = _page(rig, url, w)
        pg.locator("#helpbtn, button:has-text('Help')").first.click()
        pg.wait_for_timeout(400)
        m = pg.evaluate("""() => { const d = document.getElementById('loophelp'), dr = d.getBoundingClientRect(), s = [...d.querySelectorAll('.lh-start, .lh-sec')].filter((e) => e.offsetParent);
          const st = d.querySelector('.lh-start').getBoundingClientRect(); return { vh: innerHeight, top: dr.top, bottom: dr.bottom, first: s[0].classList.contains('lh-start'), sb: st.bottom, st: st.top }; }""")
        assert m["top"] >= 0 and m["bottom"] <= m["vh"] and m["first"] and m["sb"] <= m["bottom"] and m["st"] >= m["top"], f"help {url}@{w}: {m}"
        pg.context.close()
    pg = _page(rig, "/part.html?p=front-upright", w)
    pg.evaluate("() => { const b = document.createElement('button'); b.dataset.stepBlock = ''; document.body.appendChild(b); b.click(); }")
    pg.wait_for_timeout(400)
    m = pg.evaluate("""() => { const d = document.getElementById('blockdlg'), r = (e) => e.getBoundingClientRect(), L = [...d.querySelectorAll('label')].map(r), B = [...d.querySelectorAll('button')].map(r);
      return { tops: L.map((x) => Math.round(x.top)), gaps: L.slice(1).map((x, i) => x.left - L[i].right), btops: B.map((x) => Math.round(x.top)), bright: Math.max(...B.map((x) => x.right)), lright: Math.max(...L.map((x) => x.right)), h: r(d).height }; }""")
    assert len(set(m["tops"])) == 1 and all(g <= 16 for g in m["gaps"]), f"block dialog@{w}: sizes not in one tight row: {m}"
    assert len(set(m["btops"])) == 1 and abs(m["bright"] - m["lright"]) <= 2, f"block dialog@{w}: buttons not one right-aligned row: {m}"
    pg.context.close()
