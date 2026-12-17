"""R18a: the server reports the facts of a running solve (this pass, each finished pass, when the solver last wrote output) from the
part's own log and files. Run: python -m pytest -q console/test_r18a.py"""
import json
import os
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
TMP = Path(tempfile.mkdtemp(prefix="console-r18a-"))
os.environ["PARTS_DIR"] = str(TMP / "parts")
os.environ["RATCHET_NO_UPDATE_CHECK"] = "1"
(TMP / "parts").mkdir(parents=True)
import server  # noqa: E402


def test_run_facts_pass_done_took_and_last_output():
    pd = TMP / "parts" / "p1"; (pd / "fea" / "fine").mkdir(parents=True)
    t = time.time() - 1000
    ev = lambda **k: json.dumps({"t": "x", "step": "mesh", "msg": "m", **k})
    (pd / "log.jsonl").write_text("\n".join([
        ev(ev="pass-start", n=1, of=3, mesh_mm=2.4, at=t + 5),   # before this run's start: another run's, ignored
        ev(ev="pass-start", n=1, of=3, mesh_mm=2.4, at=t + 10),
        ev(ev="pass-done", n=1, of=3, mesh_mm=2.4, nodes=61234, at=t + 410),
        ev(ev="pass-start", n=2, of=3, mesh_mm=1.6, at=t + 411),
        "not json",
    ]) + "\n", encoding="utf-8")
    out = pd / "fea" / "fine" / "ccx.stdout.tmp"; out.write_text("x"); os.utime(out, (t + 900, t + 900)); os.utime(pd / "log.jsonl", (t + 411, t + 411))
    f = server.run_facts(pd, t + 6)
    assert f["passes"] == [{"n": 1, "of": 3, "mesh_mm": 2.4, "nodes": 61234, "took_s": 400}]
    assert f["pass"] == {"n": 2, "of": 3, "mesh_mm": 1.6, "at": t + 411}
    assert abs(f["output_at"] - (t + 900)) < 1
    assert server.run_facts(pd, t + 2000)["output_at"] is None   # nothing written since this run began


def test_run_facts_without_files_claims_nothing():
    f = server.run_facts(TMP / "parts" / "none", time.time())
    assert f == {"pass": None, "passes": [], "output_at": None}
