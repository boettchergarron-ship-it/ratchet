"""R18d (UX-968): from an empty Parts page, a STEP file starts a part in fewer clicks (R20d: drop 1 action, button 2, and the part is created with no Create click).
Run: python -m pytest -q tests/test_r18d_step_browser.py   (needs playwright + chromium; skipped without them)"""
import os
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
STEP = (APP / "console" / "static" / "sample-block.step").read_bytes()


@pytest.fixture(scope="module")
def base():
    tmp = Path(tempfile.mkdtemp(prefix="r18d-"))
    (tmp / "parts").mkdir()
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = dict(os.environ, PARTS_DIR=str(tmp / "parts"), PORT=str(port), HOST="127.0.0.1")
    py = os.environ.get("R18D_PY", sys.executable)
    proc = subprocess.Popen([py, "console/server.py"], cwd=APP, env=env, stdout=open(tmp / "log", "wb"), stderr=subprocess.STDOUT)
    url = f"http://127.0.0.1:{port}"
    try:
        for _ in range(100):
            try:
                if urllib.request.urlopen(url + "/healthz", timeout=2).status == 200:
                    break
            except OSError:
                time.sleep(0.3)
        else:
            raise RuntimeError("console did not start: " + (tmp / "log").read_text(errors="replace")[-400:])
        yield url
    finally:
        proc.terminate()
        proc.wait(timeout=10)


DROP = """([name, bytes]) => {
  const f = new File([new Uint8Array(bytes)], name);
  const dt = new DataTransfer(); dt.items.add(f);
  document.querySelector('.parts-card').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
}"""


def page(br, base):
    pg = br.new_context(viewport={"width": 1440, "height": 900}).new_page()
    pg.goto(base + "/")
    pg.wait_for_selector("#stepbtn")
    return pg


def test_drop_and_button_attach_and_wrong_type_errors(base):
    with sync_playwright() as pw:
        br = pw.chromium.launch(headless=True)
        # wrong type: the form's own error line, nothing attached (nothing is created, so the list stays empty for the next check)
        pg2 = page(br, base)
        pg2.evaluate(DROP, ["part.stl", [1, 2, 3]])
        assert pg2.eval_on_selector("#newpart", "d => d.open")
        assert pg2.eval_on_selector("#part_model", "i => i.files.length") == 0
        assert "STEP file" in pg2.inner_text("#e-part_model")
        # R20d: a STEP file chosen with the button names the part and creates it at once (the form had everything it needs)
        pg3 = page(br, base)
        pg3.wait_for_selector("#emptystep")
        with pg3.expect_file_chooser() as fc:
            pg3.click("#emptystep")
        fc.value.set_files({"name": "bracket.stp", "mimeType": "application/step", "buffer": STEP})
        pg3.wait_for_url("**/part.html?p=bracket", timeout=15000)
        # a file dropped on the Parts page does the same
        pg = page(br, base)
        pg.evaluate(DROP, ["clevis-tab.step", list(STEP)])
        pg.wait_for_url("**/part.html?p=clevis-tab", timeout=15000)
        pg4 = page(br, base)
        with pg4.expect_file_chooser() as fc:
            pg4.click("#stepbtn")
        fc.value.set_files({"name": "arm.step", "mimeType": "application/step", "buffer": STEP})
        pg4.wait_for_url("**/part.html?p=arm", timeout=15000)
        br.close()
