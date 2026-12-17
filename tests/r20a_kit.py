"""Shared helpers of the R20a browser tests: a console from this worktree on a free port with a scratch parts folder, and one sampler that reads
every place that shows the run state (header, ribbon, Details, home row, status line, viewer toolbar) in one evaluate call."""
import json, os, shutil, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
PIXI_PY = APP / ".pixi" / "envs" / "default" / "python.exe"

# every place that states the run, read at one instant
SAMPLE = """() => {
  const t = (s) => { const e = document.querySelector(s); return e ? (e.innerText || e.textContent || '').replace(/\\s+/g, ' ').trim() : null; };
  const all = (s) => [...document.querySelectorAll(s)].map((e) => (e.innerText || e.textContent || '').replace(/\\s+/g, ' ').trim());
  return { t: Date.now(), badge: t('#statebadge'), solvelabel: t('#solvelabel'), bar: !!document.querySelector('#solvebar:not([hidden])'),
    ribMesh: t('#fea-mesh-btn'), ribStop: t('#fea-stop-btn'), stopbtn: t('#stopbtn'), status: t('#fea-solvestat'), vmeta: t('#vmeta'), wb: t('#wbmsg'),
    body: document.body.dataset.run || '', details: all('#feadetails [data-act="build-mesh"], #feadetails [data-act="stop"]'), prog: all('#feadetails .fea-prog span'), saving: /saving/i.test(t('#feadetails') || ''), stepText: t('#feadetails .fea-note'),
    viewer: (document.querySelector('#viewsel, #vview, select[id*=view]')||{}).value + ' / ' + all('#viewsel option, #vview option, select[id*=view] option').join('|'), meshBtn: (document.querySelector('#fea-mesh-btn')||{}).outerHTML.slice(0,0) + [(document.querySelector('#fea-mesh-btn')||{}).disabled, (document.querySelector('#fea-mesh-btn')||{}).title].join('|') };
}"""


def start_console(tag, parts=()):
    tmp = Path(tempfile.mkdtemp(prefix=f"{tag}-"))
    (tmp / "parts").mkdir()
    for name in parts:
        shutil.copytree(APP / "parts" / name, tmp / "parts" / name, ignore=shutil.ignore_patterns("mesh", "fea", "viz", "export", "pics", "optimize", "analyses", ".mcp", ".console"))
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
    env = dict(os.environ, PARTS_DIR=str(tmp / "parts"), PORT=str(port), HOST="127.0.0.1", RATCHET_NO_UPDATE_CHECK="1")
    proc = subprocess.Popen([str(PIXI_PY), "console/server.py"], cwd=APP, env=env, stdout=open(tmp / "log", "wb"), stderr=subprocess.STDOUT)
    url = f"http://127.0.0.1:{port}"
    for _ in range(150):
        try:
            if urllib.request.urlopen(url + "/healthz", timeout=2).status == 200: return proc, url, tmp
        except OSError: time.sleep(0.3)
    proc.terminate(); raise RuntimeError("console did not start: " + (tmp / "log").read_text(errors="replace")[-500:])


STUB = '''import json, os, sys, time
from datetime import datetime
from pathlib import Path
sys.path.insert(0, {app!r})
import contract
pd, mode = Path(sys.argv[1]), (sys.argv[2] if len(sys.argv) > 2 else "full")
q, r = float(os.environ.get("STUB_QUEUE_S", "4")), float(os.environ.get("STUB_RUN_S", "3"))
def note(msg, ev):
    with open(pd / "log.jsonl", "a", encoding="utf-8") as f:
        f.write(json.dumps({{"t": datetime.now().astimezone().isoformat(timespec="seconds"), "step": "queue", "msg": msg, "ev": ev}}) + "\\n")
if q:
    print(f"{{contract.QUEUE_MARK}} {{contract.QUEUE_WAIT_MSG}}", flush=True); note(contract.QUEUE_WAIT_MSG, "queue-wait"); time.sleep(q)
    print(f"{{contract.QUEUE_MARK}} {{contract.QUEUE_TURN_MSG}}", flush=True); note(contract.QUEUE_TURN_MSG, "queue-turn")
contract.write_progress(pd, 0, "Starting the run", "mesh", reset=True)
time.sleep(r)
if mode == "mesh":
    (pd / "fea" / "mesh").mkdir(parents=True, exist_ok=True); (pd / "viz").mkdir(exist_ok=True)
    (pd / "fea" / "mesh" / "mesh.json").write_text(json.dumps({{"elements": 4724, "nodes": 9000, "size_mm": 5, "mesh": json.loads((pd / "setup.json").read_text()).get("mesh")}}))
    (pd / "viz" / "mesh.json").write_bytes(Path({viz!r}).read_bytes())
'''


def start_stub_console(tag, queue_s=4, run_s=3):
    """A console whose engine is a stand-in: it waits queue_s in the queue, runs run_s, and for a mesh build stores a mesh and its drawing."""
    tmp = Path(tempfile.mkdtemp(prefix=f"{tag}-")); (tmp / "parts").mkdir()
    stub = tmp / "stub_engine.py"
    stub.write_text(STUB.format(app=str(APP), viz=str(APP / "console" / "fixtures" / "demo-part" / "viz" / "coarse.json")), encoding="utf-8")
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]
    env = dict(os.environ, PARTS_DIR=str(tmp / "parts"), PORT=str(port), HOST="127.0.0.1", RATCHET_NO_UPDATE_CHECK="1", SOLVE_ENGINE=str(stub), STUB_QUEUE_S=str(queue_s), STUB_RUN_S=str(run_s))
    proc = subprocess.Popen([str(PIXI_PY), "console/server.py"], cwd=APP, env=env, stdout=open(tmp / "log", "wb"), stderr=subprocess.STDOUT)
    url = f"http://127.0.0.1:{port}"
    for _ in range(150):
        try:
            if urllib.request.urlopen(url + "/healthz", timeout=2).status == 200: return proc, url, tmp
        except OSError: time.sleep(0.3)
    proc.terminate(); raise RuntimeError("console did not start: " + (tmp / "log").read_text(errors="replace")[-500:])
