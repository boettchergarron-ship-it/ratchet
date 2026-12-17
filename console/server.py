#!/usr/bin/env python3
"""Ratchet console: the local single-user server. Stdlib only. Run from the repository folder: python console/server.py
Binds 127.0.0.1 only and refuses any request that fails oskit.local_request_ok (a foreign Host or Origin)."""
import base64
import email
import errno
import email.policy
import hashlib
import io
import json
import math
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from contextlib import contextmanager
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # the repository folder: contract.py (queue markers, refusal wording, run limit)
import contract
import oskit
import referrals

AI_NAME = "your AI"   # the one name of the AI helper in user-visible text (static/names.js has the same two constants)
AI_NAME_CAP = "Your AI"
HERE = Path(__file__).resolve().parent
APP_DIR = HERE.parent
STATIC = HERE / "static"
PARTS = Path(os.environ.get("PARTS_DIR") or contract.parts_dir()).resolve()  # contract.parts_dir() already honours PARTS_DIR; kept for tests that set it after import
HOST = "127.0.0.1"  # never configurable: the console is for this PC only
PORT = int(os.environ.get("PORT", "8080"))
VERSION_URL = "https://ratchetdesign.com/version.json"
VERSION_TTL = 3600  # seconds a fetched "latest version" is reused
VERSION_TIMEOUT = 3  # seconds to wait for the site
VERSION_RE = re.compile(r"[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}")  # the only answer accepted from VERSION_URL (fullmatch): x.y.z

STATIC_NAME_RE = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_.-]{0,80}")  # a servable static file name (fullmatch)
PART_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,40}$")
QID_RE = re.compile(r"^q-\d{3,}$")
FILE_RE = re.compile(r"^(viz/[A-Za-z0-9_.-]+\.json|analyses/[A-Za-z0-9_-]+/viz/[A-Za-z0-9_.-]+\.json|pics/[^/]+\.png|cad/part\.step|report\.md|fea/[A-Za-z0-9_-]+/ccx\.log"
                     r"|export/(?:[A-Za-z0-9_-]+/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*)$")
FAVICON = (b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="#2a6df4"/>'
           b'<path d="M4 11V5h3l2 3 2-3h1v6" fill="none" stroke="#fff" stroke-width="1.6"/></svg>')
MAX_UPLOAD = 50 * 1024 * 1024
MAX_BODY = 300 * 1024 * 1024
TEXT_FIELDS = ["title", "description", "material", "process", "objective", "load_cases", "supports"]
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png",
         ".md": "text/markdown; charset=utf-8", ".step": "application/octet-stream", ".woff2": "font/woff2",
         ".log": "text/plain; charset=utf-8"}

def _inline_script_hashes():
    """CSP source list for the inline <script> blocks of the static pages (the part page's importmap, the 404 page's script),
    hashed at start so an edit to one never needs a matching header edit."""
    out = set()
    for f in STATIC.glob("*.html"):
        for body in re.findall(r"<script(?:\s[^>]*)?>(.*?)</script>", f.read_text(encoding="utf-8"), re.S):
            if body.strip():
                out.add("'sha256-" + base64.b64encode(hashlib.sha256(body.encode("utf-8")).digest()).decode() + "'")
    return " ".join(sorted(out))


# every page and its assets come from this server: no third-party script, style, font or request (the console works offline)
CSP = ("default-src 'self'; script-src 'self' " + _inline_script_hashes() + "; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; "
       "frame-ancestors 'none'; form-action 'self'")

LOCK = threading.RLock()  # one global lock for answers/notes/intake/solves; fine for one user
MCP_URL = (os.environ.get("MCP_URL", "").rstrip("/").removesuffix("/mcp") or f"http://127.0.0.1:{os.environ.get('MCP_PORT') or 8081}") + "/mcp"  # the local MCP server's address (ratchet.py sets MCP_URL to its base)
SEEN = PARTS.parent / "mcp_seen.json"  # time of the user's AI's last MCP request: mcp_server.py writes {"last_request": iso}, the console shows it


def ai_last_request():
    """When the user's AI last called the MCP server (ISO time), or None. Reads {"last_request": t}; a bare {name: t} map's newest value also counts."""
    try:
        d = json.loads(SEEN.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(d, dict):
        return None
    ts = [v for v in ([d.get("last_request")] if "last_request" in d else d.values()) if isinstance(v, str) and v]
    return max(ts) if ts else None


def log(*a):
    print(datetime.now().strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True)


def now():
    return datetime.now().astimezone().isoformat(timespec="seconds")  # with the UTC offset, so browsers convert it right


# Windows refuses to read or replace a file while another thread has it open (PermissionError): wait out that moment
# instead of reading nothing or losing the write (a lost solve.json write read as "The server restarted during the solve")
WIN_BUSY = 50 if os.name == "nt" else 1


_MEMO = threading.local()  # one request's file reads (read_memo); the parts list and detail read each file once, not once per helper


@contextmanager
def read_memo():
    """Within this block a file's text is read from disk once per (path, errors). Read-only requests only: a write inside the block is not seen."""
    prev = getattr(_MEMO, "d", None); _MEMO.d = {}
    try: yield
    finally: _MEMO.d = prev


TAIL_BYTES = 128 * 1024


def tail_text(path, n=TAIL_BYTES):
    """The last n bytes of a run's output file as text ("" when unreadable), read once per request (read_memo). A running solve's
    output grows by megabytes; the status reads (newest [step] line, queue lines) need only its end, and the parts list reads
    it for every running or queued part on every poll, so reading it whole made that list take over 30 s while a solve ran."""
    d = getattr(_MEMO, "d", None); key = ("tail", str(path), n)
    if d is not None and key in d: return d[key]
    text = ""
    try:
        with open(path, "rb") as f:
            f.seek(0, 2); size = f.tell(); f.seek(max(0, size - n))
            text = f.read().decode("utf-8", "replace")
    except OSError:
        pass
    if d is not None: d[key] = text
    return text


def read_file(path, errors="strict"):
    """The file's text, or None when it cannot be read (retried while Windows holds it)."""
    d = getattr(_MEMO, "d", None); key = (str(path), errors)
    if d is not None and key in d: return d[key]
    text = None
    for _ in range(WIN_BUSY):
        try:
            text = Path(path).read_text(encoding="utf-8", errors=errors); break
        except PermissionError:
            time.sleep(0.01)
        except (OSError, ValueError):
            break
    if d is not None: d[key] = text
    return text


def rj(path, default=None):
    text = read_file(path)
    if text is None: return default
    try: return json.loads(text)
    except ValueError: return default


def wj(path, obj):
    path = Path(path)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")  # console and MCP server write the same files
    tmp.write_text(json.dumps(obj, indent=1), encoding="utf-8")
    for i in range(WIN_BUSY):
        try:
            return os.replace(tmp, path)
        except PermissionError:
            if i == WIN_BUSY - 1:
                raise
            time.sleep(0.01)


def json_safe(obj):
    """obj with every NaN or infinite float replaced by None, so a response is always valid JSON (a NaN probe in results.json
    would otherwise make the whole parts list unreadable)."""
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if isinstance(obj, dict):
        return {k: json_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [json_safe(v) for v in obj]
    return obj


_VERSION_CACHE = {"at": 0.0, "latest": None}


def latest_version():
    """The newest released version from VERSION_URL, fetched here (the browser never calls out), reused for VERSION_TTL seconds.
    None when the site cannot be reached or answers anything but {"version": "x.y.z"} (a plain dotted number, so the site cannot put
    text in the banner); a failed try is cached too, so an offline PC is not retried on every page load.
    RATCHET_NO_UPDATE_CHECK=1 turns the check off: None, and no request is made."""
    if os.environ.get("RATCHET_NO_UPDATE_CHECK") == "1":
        return None
    with LOCK:
        if time.time() - _VERSION_CACHE["at"] < VERSION_TTL:
            return _VERSION_CACHE["latest"]
    latest = None
    try:
        req = urllib.request.Request(VERSION_URL, headers={"User-Agent": "ratchet-console"})
        with urllib.request.urlopen(req, timeout=VERSION_TIMEOUT) as r:
            v = json.loads(r.read(65536)).get("version")
        latest = v if isinstance(v, str) and VERSION_RE.fullmatch(v) else None
    except (OSError, ValueError, AttributeError):
        latest = None
    with LOCK:
        _VERSION_CACHE.update(at=time.time(), latest=latest)
    return latest


UPDATE_EXIT = 75  # the console exits with this code after an update that ratchet.py can restart (ratchet.py RESTART_EXIT)
UPDATE_LOCK = threading.Lock()  # one update at a time


def git(*args):
    """One git command in this checkout: (returncode, stdout, stderr). update_now() uses only this; tests replace it."""
    try:
        p = subprocess.run(["git", *args], cwd=APP_DIR, capture_output=True, text=True, timeout=300,
                           env=dict(os.environ, GIT_TERMINAL_PROMPT="0"))
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, "", repr(e)
    return p.returncode, p.stdout, p.stderr


def last_line(text):
    """git's last stderr line, the one that says what failed."""
    return next((x.strip() for x in reversed((text or "").splitlines()) if x.strip()), "git failed")


def newer_than(version, latest):
    """True when latest is a strictly newer dotted version than version (the rule of console/static/version.js isNewer)."""
    def parts(v):
        try:
            return tuple(int(x) for x in str(v).strip().removeprefix("v").split("-")[0].split("+")[0].split("."))
        except ValueError:
            return None
    a, b = parts(version), parts(latest)
    if not a or not b:
        return False
    n = max(len(a), len(b))
    return a + (0,) * (n - len(a)) < b + (0,) * (n - len(b))


def job_running():
    """True while a console solve or an MCP run is going (its process is alive): a restart would stop it."""
    if any(_alive(SOLVES, k) for k in list(SOLVES)):
        return True
    import psutil
    for pd in part_dirs():
        j = rj(pd / ".mcp" / "job.json") or {}
        if isinstance(j, dict) and j.get("pid") and not (pd / ".mcp" / "rc").exists() and not j.get("stopped") and not j.get("lost") \
                and psutil.pid_exists(int(j["pid"])):
            return True
    return False


def schedule_restart_exit():
    """Exit with UPDATE_EXIT about 1 s from now, so the reply reaches the browser first."""
    threading.Timer(1.0, os._exit, [UPDATE_EXIT]).start()


def update_now():
    """POST /api/update: move this checkout to the newest release tag. Returns (code, body)."""
    if not UPDATE_LOCK.acquire(blocking=False):
        return 409, {"error": "An update is already running."}
    try:
        if job_running():
            return 409, {"error": "A solve or AI run is going. Let it finish or stop it, then update."}
        code, out, _ = git("rev-parse", "--is-inside-work-tree")
        if code != 0 or out.strip() != "true":
            return 409, {"error": "This Ratchet folder is not a git checkout, so it cannot update itself. Pull the newest release by hand, then restart Ratchet."}
        code, out, err = git("status", "--porcelain", "--untracked-files=no")
        if code != 0:
            return 502, {"error": last_line(err)}
        if out.strip():
            return 409, {"error": "You have changed Ratchet's files. Commit or stash those changes, then update."}
        latest = latest_version()
        if not latest or not newer_than(contract.version(), latest):
            return 409, {"error": "No newer version is available."}
        tag = f"v{latest}"
        code, _, err = git("fetch", "--tags", "origin")
        if code != 0:
            return 502, {"error": last_line(err)}
        code, out, err = git("diff", "--name-only", "HEAD", tag, "--", "pixi.lock")
        if code != 0:
            return 502, {"error": last_line(err)}
        lock_changed = bool(out.strip())
        code, _, err = git("checkout", "--quiet", tag)
        if code != 0:
            return 502, {"error": last_line(err)}
        auto = bool(os.environ.get("RATCHET_LAUNCHER")) and not lock_changed  # ratchet.py starts the servers again; a new pixi.lock needs pixi run start
        if auto:
            schedule_restart_exit()
        return 200, {"updated": True, "version": latest, "restart": "auto" if auto else "manual"}
    finally:
        UPDATE_LOCK.release()


def part_dirs():
    if not PARTS.is_dir():
        return []
    return sorted(p for p in PARTS.iterdir() if p.is_dir() and PART_RE.match(p.name))


def summaries():
    """summary() of every part, 8 at a time: each reads ~17 small files, and on a slow disk (or with solves
    running) one by one took over 10 s for 90 parts. One read_memo shared by the workers (read-only request)."""
    from concurrent.futures import ThreadPoolExecutor
    with read_memo():
        memo = _MEMO.d
        def one(p):
            _MEMO.d = memo
            try: return summary(p)
            finally: _MEMO.d = None
        with ThreadPoolExecutor(8) as ex: return list(ex.map(one, part_dirs()))


def get_questions(pd):
    out = []
    for f in sorted((pd / "questions").glob("q-*.json")):
        q = rj(f)
        if isinstance(q, dict) and "id" in q:
            q["answer"] = rj(pd / "answers" / f"{q['id']}.json")
            out.append(q)
    return out


def open_questions(pd):
    return [q["id"] for q in get_questions(pd) if q["answer"] is None and q.get("blocking", True) is not False]


def waiting_msg(ids):
    """The status line while blocking Questions are open: every one is named, so 4 open read as 4, not as the newest."""
    ids = list(ids or [])
    return f"waiting on the answer to {ids[0]}" if len(ids) == 1 else f"waiting on {len(ids)} answers ({', '.join(ids)})" if ids else "waiting on your answer"


def open_count(pd):
    return len(open_questions(pd))


def change_gate(pd, st):
    """Same rule as part.js changeGate: answered (still "waiting", none open) and the newest answer at this gate asked for
    changes, so the part goes back to the step that redoes it (CAD review is redone at CAD)."""
    gate = st.get("gate", "brief")
    if st.get("state") != "waiting" or open_count(pd):
        return None
    ans = sorted((q["answer"] for q in get_questions(pd) if q["answer"] and q.get("step") == gate), key=lambda a: str(a.get("at", "")))
    return {"cad_review": "cad", "report": "analysis"}.get(gate, gate) if ans and is_redo(gate, ans[-1].get("answer")) else None


def is_redo(gate, a):
    """fea-model.js redoGate: 'change' at any gate, or at Report an option asking for a rerun or redo (not optimise, not accept as is)."""
    a = str(a or "")
    return a == "change" or (gate == "report" and bool(re.search(r"rerun|re-run|change|redo", a, re.I))
                             and not re.search(r"topolog|optimi|lighten|size it|sizing", a, re.I) and not re.search(r"accept|approve|as is|\bno\b|without", a, re.I))


# engine.py cap_check's machine fields ahead of its sentence: read as fields (node_limit), never shown as words
NODE_LIMIT_RE = re.compile(r"NODE_LIMIT level=(\w+) nodes=(\d+) cap=(\d+) size_mm=([\d.]+)(?: lo_mm=([\d.]+))?:\s*")


def node_limit(text):
    """{"code": "node_limit", "limit": {level, nodes, cap, size_mm}} from the engine's node-limit refusal in text, else {}. The console solve
    and the agent's run (submit_job) both set it, so the part page reads one field (fea-model.js nodeLimit), never the words."""
    m_ = NODE_LIMIT_RE.search(text or "")
    return {"code": "node_limit", "limit": {"level": m_[1], "nodes": int(m_[2]), "cap": int(m_[3]), "size_mm": float(m_[4]), **({"lo_mm": float(m_[5])} if m_[5] else {})}} if m_ else {}


def fail_cause(text):
    """Why a run failed, from its output: the last ERROR line, else the last stage line ([export] ..., [recon] ...) that is not the job
    runner's or the queue's own. jobs.py's feed line and the console's Solve error box share it, so both name the cause."""
    ls = [l.strip() for l in (text or "").splitlines() if l.strip()]
    pick = [l for l in ls if "ERROR" in l] or [l for l in ls if re.match(r"\[\w+\] ", l) and not re.match(r"\[(jobs|queue)\] ", l)]
    return clip_words(NODE_LIMIT_RE.sub("", re.sub(r"^(?:\[\w+\]\s*|ERROR:\s*)+", "", pick[-1])), 700) if pick else ""


def clip_words(t, n):
    """t cut to at most n characters at a sentence, clause or word end, with an ellipsis: never mid-word."""
    if len(t) <= n: return t
    h = t[:n]; k = max(h.rfind(". "), h.rfind("; "))
    return (h[:k + 1] if k > n // 2 else h[:h.rfind(" ")] if " " in h else h).rstrip(" ,;:(") + " …"


def mcp_fail_note(pd):
    """The cause line of a failed MCP job for the Solve error box: what failed and whether the earlier result is kept."""
    try: out = (pd / ".mcp" / "engine.out").read_text(encoding="utf-8", errors="replace")
    except OSError: return ""
    c = fail_cause(out)
    if not c: return ""
    refused = setup_refused(pd) or bool(node_limit(out))  # every refusal (exit 5) is named as one, for any cause, not only the node limit
    lead = (contract.refusal(pd) + (" (mesh over the node limit)" if node_limit(out) else "")) if refused else "The run failed"  # a refusal is never called a failed run
    return (f"{lead}: {c.rstrip('.').rstrip(' …')}{' …' if c.endswith('…') else '.'}"
            + (" The previous result is kept." if (pd / ".mcp" / "kept-prev").exists() else ""))


RUN_LIMIT_MIN = float(os.environ.get("RUN_TIME_LIMIT_MIN") or 60)  # engine.py stops a run this long after it gets the queue (it reads the same env)


def queue_info():
    """The run holding the engine queue, for a queued run's wait: {"head_min": minutes it has held the queue,
    "limit_min": RUN_LIMIT_MIN}. jobs.wait_turn and engine.queue write <oskit.lock_path()>.run (a start time only, no part) when a
    run gets the queue; without it only the limit is known. One rule for the MCP job_status text and the console's queued lines."""
    q = {"limit_min": RUN_LIMIT_MIN}
    try: t = float(Path(str(oskit.lock_path()) + ".run").read_text().strip())
    except (OSError, ValueError): return q
    holder = queue_holder(t)
    return {**q, "since": t, "head_min": max(0, int((time.time() - t) // 60)), **({"part": holder} if holder else {"outside": True})}


def _ts(v):
    """Parse an ISO timestamp string to a UTC-comparable float epoch, or None."""
    if not isinstance(v, str) or not v.strip():
        return None
    try:
        dt = datetime.fromisoformat(v)
        return dt.timestamp()
    except (ValueError, OSError, OverflowError):
        return None


def iso_gt(a, b):
    """True when ISO timestamp a is strictly newer than b (parsed when possible; falls back to string compare)."""
    if not a:
        return False
    if not b:
        return True
    ta, tb = _ts(a), _ts(b)
    if ta is not None and tb is not None:
        return ta > tb
    return str(a) > str(b)


def queue_holder(t):
    """The console part whose run holds the queue, named from the lock's start time t: the latest console solve, mesh build, or MCP
    job that started at or before t and is not itself waiting in the queue (or still starting). None when no part matches."""
    best = None
    for pd in (PARTS.iterdir() if PARTS.is_dir() else []):
        for fname in ("solve.json", "meshrun.json"):
            s = rj(pd / ".console" / fname)
            if not isinstance(s, dict) or s.get("state") != "running" or not s.get("at"):
                continue
            try: st = datetime.fromisoformat(s["at"]).timestamp()
            except (ValueError, TypeError): continue
            out = tail_text(pd / ".console" / "solve.out")
            if st <= t + 5 and out.rfind(contract.QUEUE_WAIT) <= out.rfind(contract.QUEUE_TURN) and (best is None or st > best[0]):
                best = (st, pd.name)
    for pd in (PARTS.iterdir() if PARTS.is_dir() else []):  # an AI's job holds the same queue
        j, mj = rj(pd / ".mcp" / "job.json"), mcp_job(pd)
        st = j.get("started") if isinstance(j, dict) else None
        if mj and mj[0] == "running" and worker_answered(pd, pd / ".mcp" / "engine.out") and isinstance(st, (int, float)) and st <= t + 5 and (best is None or st > best[0]):
            best = (st, pd.name)
    return best[1] if best else None


def queue_words(q, ahead=None):
    """The wait of a queued run in words from queue_info() and the number of runs ahead of it (None: unknown). The limit bounds it."""
    lim = q["limit_min"]; h = q.get("head_min")
    head = f"the run holding the queue has run {h} min" if h is not None else "another run holds the queue"
    if h is not None and ahead is not None:
        most = max(1, round(lim - min(h, lim))) + max(0, ahead - 1) * round(lim)
        return f"{head}; a run is stopped at its {lim:g} min time limit, so this one starts within about {most} min at most (usually far sooner)"
    return f"{head}; a run is stopped at its {lim:g} min time limit"


def mcp_job(pd):
    """The job submitted over MCP (submit_job, optimize_topology, solve_frame), read from the part folder the way
    mcp_server.state reads it: (state, finished_at) with state queued | running | done | failed, None when no job was submitted.
    finished_at is "" until the job has an exit code (.mcp/rc)."""
    m = pd / ".mcp"
    job = rj(m / "job.json")
    if not isinstance(job, dict):
        return None
    if job.get("stopped"):  # cancel_job or the console's Stop job
        return "stopped", job.get("stopped_at") or datetime.fromtimestamp((m / "job.json").stat().st_mtime).astimezone().isoformat(timespec="seconds")
    if job.get("lost"):  # the MCP server found its process gone with no exit code (a restart): mcp_server.state marks it
        return "failed", job.get("lost_at") or datetime.fromtimestamp((m / "job.json").stat().st_mtime).astimezone().isoformat(timespec="seconds")
    try:
        rc = int((m / "rc").read_text().strip())
    except (OSError, ValueError):
        rc = None
    if rc is not None:
        at = datetime.fromtimestamp((m / "rc").stat().st_mtime).astimezone().isoformat(timespec="seconds")
        return ("done" if rc in (0, 1) else "failed"), at
    out = tail_text(m / "engine.out")
    return ("queued" if out.rfind(contract.QUEUE_WAIT) > out.rfind(contract.QUEUE_TURN) else "running"), ""


ENGINE_LINE = re.compile(r"^\[(queue|cad|faces|setup|mesh|fea|results|viz)\]", re.M)


def worker_answered(pd, out_file):
    """The one proof that a run's worker is alive and past the queue, read from the run itself, never from a clock: the worker's own
    state write (jobs.py writes .mcp/progress.json when it leaves the queue; every launch clears the last run's file first, so a file is
    this run's), or any line the engine printed to out_file. A run with neither is "Starting". It ends the moment the worker writes progress,
    for every run kind: a console full / coarse / mesh run, an AI job, a topology chain, and a frame job (which has no queue and prints no line)."""
    return (pd / ".mcp" / "progress.json").is_file() or (out_file.is_file() and bool(ENGINE_LINE.search(tail_text(out_file))))


def run_phase(pd):
    """starting | queued | running while the part has a run in flight (a console solve or mesh build, or an AI job), else None. The one
    place that tells the three apart: the status the API serves (queue_state), the parts list (phase) and job_status read it."""
    s = solve_state(pd)
    if isinstance(s, dict) and s.get("state") == "running":
        return "queued" if s.get("queued") else "starting" if s.get("starting") else "running"
    mj = mcp_job(pd)
    if not mj or mj[0] not in ("queued", "running"): return None
    return "queued" if mj[0] == "queued" else "running" if worker_answered(pd, pd / ".mcp" / "engine.out") else "starting"


def queue_of(pd):
    """The engine-queue state of the part's MCP job, as one structured field for the API and job_status: "queued" while it
    waits behind another part's run, "stopped-in-queue" when it was stopped before it got the queue, "started" once it has the queue
    (or never had to wait). None when no job was submitted. Reads the same "[queue] waiting" / "[queue] our turn" lines as mcp_job."""
    mj = mcp_job(pd)
    if not mj: return None
    if mj[0] == "queued": return "queued"
    if mj[0] == "running" and not worker_answered(pd, pd / ".mcp" / "engine.out"): return "starting"  # submitted, the worker has not answered yet
    out = tail_text(pd / ".mcp" / "engine.out")
    if mj[0] == "stopped" and out.rfind(contract.QUEUE_WAIT) > out.rfind(contract.QUEUE_TURN): return "stopped-in-queue"
    return "started"


def setup_refused(pd):
    """The last MCP run was refused before solving (exit 5): setup.json holds the refused setup, not the one the
    results shown came from. rc is cleared when a new run starts, so this is the last run only."""
    try: return int((pd / ".mcp" / "rc").read_text().strip()) == 5
    except (OSError, ValueError): return False


def gate_of(pd, st):
    """The part's gate: the agent's set_status, else "analysis" once an agent job exists (a submit without set_status is
    the Analysis step, not Brief). One rule for the console's Loop steps and list_parts."""
    return st.get("gate") or ("analysis" if mcp_job(pd) else None)


def job_status(pd, st):
    """The status the API serves, with the MCP job's queue_state (queue_of) when a job was submitted."""
    s = job_status_body(pd, st)
    return {**s, "queue_state": q} if isinstance(s, dict) and (q := queue_of(pd)) else s


def job_status_body(pd, st):
    """The status the API serves. The job decides the state while it is queued, running or has just finished: the agent's
    set_status can lag it (a submit does not set one), so the header, loop step, Results, report and parts list agree
    with the job. A part waiting on the user stays waiting; the gate is kept.
    A console solve that has ended wins over a status still running (Brake 8, Bolt 3, Rocker 17)."""
    if not isinstance(st, dict):
        return st
    mj = mcp_job(pd)
    if mj and not st.get("gate"):
        st = {**st, "gate": gate_of(pd, st)}
    if mj and st.get("state") != "waiting":
        state, at = mj
        if state in ("queued", "running"):
            # when the agent's job started, so Solution Information says since when it has waited or run
            js = (rj(pd / ".mcp" / "job.json") or {}).get("started")
            try: jat = datetime.fromtimestamp(js).astimezone().isoformat(timespec="seconds") if isinstance(js, (int, float)) else None
            except (OSError, ValueError, OverflowError): jat = None  # a time Windows cannot localise (tests write started 1)
            return {**st, "state": state, **({"job_started": jat} if jat else {}), **({"queue": queue_info()} if state == "queued" else {})}
        # a run that gave no result with the earlier one kept (kept-prev) is failed, as list_parts and the part header say, even when the agent's
        # status says done at the gate; a newer agent status ("running" at a later gate) still wins below
        # the agent marking the part done (gate done) AFTER that failed run is the agent accepting the kept result: Done wins then
        if state == "failed" and st.get("state") == "done" and (pd / ".mcp" / "kept-prev").exists() and not (st.get("gate") == "done" and iso_gt(st.get("updated"), at)):
            return {**st, "state": "failed", **({"cause": c} if (c := mcp_fail_note(pd)) else {})}
        # an ended job wins only over a status set before it ended: set_status after the job (e.g. report) is the agent at work
        if iso_gt(at, st.get("updated")):
            return {**st, "state": state, "updated": at, **({"cause": "The job was stopped before it finished (Stop job or cancel_job)."} if state == "stopped" else {}),
                    **({"cause": c} if state == "failed" and (c := mcp_fail_note(pd)) else {}),  # the Solve error box names the cause, not the agent's last status
                    # the run is done but the agent, which was at work, has not moved the part on yet: the console says Agent working at this gate, not "Done at X"
                    **({"agent": True} if state == "done" and st.get("state") == "running" else {})}
    if st.get("state") != "running":
        return st
    s = solve_state(pd)
    if not isinstance(s, dict) or s.get("state") not in ("done", "failed"):
        # "running" from set_status / get_answers is the agent working: no solver job is queued or running unless one says so,
        # so the console reads "Agent working" and offers no Stop job for a job that does not exist
        if isinstance(s, dict) and s.get("queued"): return {**st, "state": "queued", "queue": queue_info()}  # a console solve waiting for the engine
        return st if (isinstance(s, dict) and s.get("state") == "running") or (mj and mj[0] in ("queued", "running")) else {**st, "agent": True}
    at = s.get("end") or s.get("at") or ""
    if not at or not iso_gt(at, st.get("updated")):
        return {**st, "agent": True}
    return {**st, "state": s["state"], "updated": at, **({"agent": True} if s["state"] == "done" else {})}


def summary(pd):
    st = job_status(pd, rj(pd / "status.json", {}) or {})
    brief = rj(pd / "brief.json", {}) or {}
    row = {"part": pd.name, "title": brief.get("title", pd.name), "gate": st.get("gate", "brief"),
            "state": st.get("state", "new"), "agent": bool(st.get("agent")), "open_questions": open_count(pd), "change_gate": change_gate(pd, st),
            "updated": st.get("updated") or brief.get("created", ""),
            "archived": (pd / ".console" / "archived").exists(), "needs_rerun": consistency(own_results(pd)) is not None,
            # the console's re-run request is a pending Note: home says "Re-run requested" until the AI answers it
            "rerun_requested": any(n.get("status") == "pending" and str(n.get("text", "")).startswith("Re-run request from the console:") for n in notes_with_status(pd)),
            "phase": run_phase(pd),  # starting | queued | running | None: the one function every count and filter of parts by run state reads
            "by": brief.get("by", ""),  # "user" = New part form, "mcp" = the user's AI
            "sample": bool(brief.get("sample")),  # a seeded example, not the user's own work
            "make": referrals.options(pd),  # where the part can be made: process, files, vendors and the disclosure line
            "kept_prev": (pd / ".mcp" / "kept-prev").exists() and own_results(pd) is not None,
            **verdict_summary(pd), **solve_summary(pd, st, brief)}
    # a console solve that is queued or running with no gate set is the Analysis step (gate_of's rule for an agent job), not Requirements
    if row["state"] in ("queued", "running") and row.get("solving", row["state"] == "queued") and not gate_of(pd, st):
        row["gate"] = "analysis"
    # solved by hand: no agent ever set a gate, so there is no step it stopped at. The finished part sits at Done, not at the Brief default
    if row["state"] == "done" and not gate_of(pd, st):
        row["gate"] = "done"
    return {**row, **detail_fields(pd, row["state"])}


def detail_fields(pd, state):
    """What the parts list reads from a part's detail and log, so /api/parts answers the whole list in one request:
    the answer and re-run times (ans_ats), a failed run's solve message and start (solve_msg, run_at), and a done run's
    model and safety factor (no_model, no_sf). Same rules as the part page and the list's old per-part reads."""
    out = {"ans_ats": [q["answer"]["at"] for q in get_questions(pd) if isinstance(q.get("answer"), dict) and q["answer"].get("at")]
           + [n["at"] for n in notes_with_status(pd) if n.get("status") == "pending" and n.get("at")]}
    if state == "failed":
        s = agent_failed_run(pd, solve_state(pd))   # the agent's newer failed run (a node-limit refusal) is the row's failure, as on the part page
        at = ""
        for l in read_log(pd, 0)["lines"]:
            if not isinstance(l, dict):
                continue
            m = str(l.get("msg") or "")
            if re.match(r"(solve|mesh build) started", m, re.I) or (l.get("step") == "setup" and re.match(r"read ", m, re.I)):
                at = l.get("t") or at  # the newest run start in the feed: the run that failed
        out.update(solve_msg=str(s.get("msg") or "") if isinstance(s, dict) else "", solve_code=(s or {}).get("code") if isinstance(s, dict) else None, solve_limit=(s or {}).get("limit") if isinstance(s, dict) else None, run_at=at)
    if state == "done":
        R = shown_results(pd)
        R = R if isinstance(R, dict) else {}
        sf = R.get("sf") if isinstance(R.get("sf"), dict) else {}
        has_model = bool(rj(pd / "cad" / "props.json") or rj(pd / "cad" / "faces.json") or is_frame(pd) or R.get("analysis") == "frame")
        # sfMissing: a static run with no safety factor, no fatigue and no checks is unverified
        no_sf = R.get("analysis") == "static" and not isinstance(sf.get("value"), (int, float)) and not R.get("fatigue") and not _judged(R)
        out.update(no_model=not has_model, no_sf=bool(no_sf))
    return out


def _judged(R):
    """The analytical checks of a result that were compared (pass null = the setup changed since the hand calc: shown, never judged; fea-model.js judgedChecks)."""
    return [c for c in R.get("checks") or [] if c.get("pass") is not None]


def verdict_summary(pd):
    """The last verdict for the parts list: SF / required and pass, so a design below its SF reads apart from a solve error."""
    R, d = shown_results(pd) or {}, rj(pd / "dfm.json")
    sf = R.get("sf")
    # a failed DFM check (the rebuilt part breaks a manufacturing Hard Rule) is a failed verdict too, apart from the SF
    dv = {"dfm_pass": False, "dfm_n": len(d.get("violations") or [])} if isinstance(d, dict) and d.get("pass") is False else {}
    if dv and (dn := dfm_dir_note(R, d)): dv["dfm_note"] = dn  # checked for another build direction than the result's
    # the other margins the result carries: fatigue n, the FDM layer check and a frame's buckling factor, so every surface can name the lowest
    fa = R.get("fatigue") or {}
    if isinstance(fa.get("n_min"), (int, float)): dv.update(fat_n=fa["n_min"], fat_req=fa.get("required"), fat_pass=fa.get("pass"))
    fd = R.get("fdm") or {}
    if isinstance(fd.get("n_min"), (int, float)): dv.update(layer_n=fd["n_min"], layer_req=fd.get("required"), layer_pass=fd.get("pass"))
    # the engine's overall FAIL (exit 1) is a failed verdict even with no SF behind it: an unconverged mesh, a failed check, a flagged level;
    # a FAIL that only a margin named above explains (the layer check) adds no vague "engine FAIL"
    # a failing SF does not hide the other failing items (an unconverged mesh): the line names every one
    if R.get("pass") is False:
        why, sf_fail = result_fail_why(R), isinstance(sf, dict) and sf.get("pass") is False
        if why != "engine FAIL" or (not sf_fail and dv.get("layer_pass") is not False): dv.update(res_pass=False, res_why=why)
    # the buckling judgement: a frame's or a buckle run's buckling dict is judged against criteria.buckle_required; one clause for both
    bk = R.get("buckling") if R.get("analysis") in ("frame", "buckle") and isinstance(R.get("buckling"), dict) else {}
    bv = [x["value"] for x in (bk.get("global"), bk.get("member")) if isinstance(x, dict) and isinstance(x.get("value"), (int, float))]
    if bv: dv["buckle"] = min(bv)
    if bv or bk.get("required") is not None: dv.update(buckle_req=bk.get("required"), buckle_pass=bk.get("pass"))
    lb_ = ((R.get("levels") or {}).get("fine") or {}).get("buckle") if R.get("analysis") == "buckle" else None  # the governing buckling factor is the lowest positive one, with its mode (engine lowest_buckle)
    if isinstance(lb_, dict) and isinstance(lb_.get("factor"), (int, float)): dv.update(buckle=lb_["factor"], buckle_mode=lb_.get("mode"))
    if "buckle_mode" in dv and any(p_.get("code") == "mode_local" and p_.get("mode") in (None, dv["buckle_mode"]) for p_ in ((R.get("levels") or {}).get("fine") or {}).get("plausibility") or []):
        dv["buckle_local"] = True  # the governing mode is local (engine mode_local), as the console header says
    if not isinstance(sf, dict) or not isinstance(sf.get("value"), (int, float)):
        if R.get("pass") is True and not dv:  # a passing run with no SF (modal, buckling) still has a result line: its first mode
            p_ = ((R.get("levels") or {}).get("fine") or {}).get("probes") or {}
            first = f"f1 {p_['f1']:.5g} Hz" if isinstance(p_.get("f1"), (int, float)) else ""
            dv.update(res_pass=True, res_why=", ".join(x for x in (first, "mesh not checked" if R.get("mesh_checked") is False else "converged" if R.get("converged") else "") if x))
        if sf_missing(R): dv["sf_missing"] = True  # list_parts and START_HERE read "SF NOT COMPUTED", not PASS
        return dv
    if R.get("mesh_note") and R.get("pass") is not False: dv["mesh_note"] = R["mesh_note"]  # a PASS with no convergence probes says so (engine sets mesh_note: one rule)
    if R.get("converged") is False:
        dv["unproven"] = True  # the SF is not reliable: every surface reads "Not proven yet", never Pass or Fail
        dv["unproven_stop"] = (R.get("mesh_passes") or {}).get("stop")  # why the engine's own refinement ended: picks the first line (status.js notProven)
    return {"sf": sf["value"], "sf_req": sf.get("required"), "sf_pass": sf.get("pass"), **dv}


def dfm_dir_note(R, d):
    """When the DFM check (dfm.json) used another print direction than the result's FDM layer check, words that say so:
    the two numbers then belong to different builds. "" when they agree or either has no direction."""
    a = ((R or {}).get("fdm") or {}).get("build_dir")
    b = ((d or {}).get("limits") or {}).get("build_dir") if isinstance(d, dict) else None
    try:
        na, nb = (sum(float(x) ** 2 for x in v) ** 0.5 for v in (a, b))
        same = sum(float(x) * float(y) for x, y in zip(a, b)) / (na * nb) > 0.9999
    except (TypeError, ValueError, ZeroDivisionError):
        return ""
    g = lambda v: "[" + ", ".join(f"{float(x):g}" for x in v) + "]"
    return "" if same else f"current DFM check for build direction {g(b)}; the result was solved for {g(a)}"


WARN_ONLY = ("mode_local", "free_body", "contact_open", "buckle_reversed", "mesh_inverted")  # engine.WARN_ONLY: plausibility codes that never fail a result (the console does not import the engine)


def sf_missing(R):
    """A static result that judged nothing (no SF, fatigue, layer or analytical check) and so reads 'SF NOT COMPUTED', never PASS (fea-model.js sfMissing)."""
    R = R or {}
    return bool(R.get("sf_missing")) or (R.get("pass") is True and (R.get("analysis") or "static") == "static" and not isinstance((R.get("sf") or {}).get("value"), (int, float))
                                          and not R.get("fatigue") and not R.get("fdm") and not _judged(R))


def dfm_why(d):
    """Words for a failed DFM check (dfm.json), '' when it did not fail (fea-model.js dfmWhy, so every surface reads one verdict)."""
    if not isinstance(d, dict) or d.get("pass") is not False: return ""
    n = len(d.get("violations") or [])
    return f"DFM: {n} Hard Rule {'violation' if n == 1 else 'violations'}" + (f" for {d['process']}" if d.get("process") else "")


def report_md(pd, R=None):
    """report.md as every surface gives it (MCP job_results, the deliverable zip): the engine wrote its 'Overall' from the FEA alone,
    so a failed DFM check (check_dfm, often run after the solve) or a result that judged nothing rewrites that verdict, as report.html
    does. '' when there is no report."""
    t = read_file(pd / "report.md", "replace") or ""
    R = R if R is not None else (shown_results(pd) or {})
    why = dfm_why(rj(pd / "dfm.json"))
    if R.get("pass") and why: return t.replace("Overall: **PASS**", f"Overall: **FAIL** ({why}; the FEA itself passed)", 1)
    if not why and sf_missing(R): return t.replace("Overall: **PASS**", "Overall: **SF NOT COMPUTED** (nothing checks the result against a limit)", 1)
    return t


def result_fail_why(R):
    """Short words for why an engine result failed, apart from the SF: 'mesh not converged', 'check failed', 'flagged: buckle_rigid'."""
    fine = (R.get("levels") or {}).get("fine") or {}
    flags = sorted({f.get("code") for f in fine.get("plausibility") or [] if f.get("code") not in WARN_ONLY})
    w = (["mesh not converged"] if R.get("converged") is False else []) + (["check failed"] if any(c.get("pass") is False for c in R.get("checks") or []) else []) \
        + (["fatigue"] if (R.get("fatigue") or {}).get("pass") is False else []) + (["buckling"] if (R.get("buckling") or {}).get("pass") is False else []) \
        + (["flagged: " + ", ".join(flags)] if flags else [])
    return ", ".join(w) or "engine FAIL"


def verdict_line(pd):
    """One line for the last verdict with every margin it rests on: 'FAIL (SF 5.7525 of 1.3 pass, mesh not converged, fatigue n 2.501 of 1.2 pass)'.
    list_parts and the zip's START_HERE.txt both use it, so they never disagree."""
    v = verdict_summary(pd)
    if not v: return ""
    if set(v) <= {"dfm_pass", "dfm_n", "dfm_note"}:  # only a DFM check so far: it reads as a DFM check, not as a failed run result
        return f"no FEA result yet (DFM check FAIL: {v['dfm_n']} violation(s){', ' + v['dfm_note'] if v.get('dfm_note') else ''})"
    f = lambda x: f"{x:.5g}" if isinstance(x, (int, float)) else str(x)
    ok = lambda b: "pass" if b else "FAIL" if b is False else ""
    w = [f"SF {f(v['sf'])} of {v.get('sf_req')} {ok(v.get('sf_pass'))}".rstrip()] if "sf" in v else []
    if "buckle" in v: w.append(f"buckling factor {f(v['buckle'])}" + (f" (mode {v['buckle_mode']}{', local mode, likely a mesh artefact' if v.get('buckle_local') else ''})" if v.get("buckle_mode") else "") + (f" of {v['buckle_req']} {ok(v.get('buckle_pass'))}".rstrip() if v.get("buckle_req") is not None else ""))  # no "of None" when nothing is required
    if v.get("mesh_note"): w.append(v["mesh_note"])
    if v.get("res_pass") is False: w.append(v.get("res_why") or "engine FAIL")  # an unconverged or flagged run
    elif v.get("res_pass") and v.get("res_why"): w.append(v["res_why"])  # a modal or buckling PASS: its first mode
    if "fat_n" in v: w.append(f"fatigue n {f(v['fat_n'])} of {v.get('fat_req')} {ok(v.get('fat_pass'))}".rstrip())
    if "layer_n" in v: w.append(f"layer n {f(v['layer_n'])} of {v.get('layer_req')} {ok(v.get('layer_pass'))}".rstrip())
    if v.get("dfm_pass") is False: w.append(f"DFM FAIL, {v['dfm_n']} violation(s)" + (f" ({v['dfm_note']})" if v.get("dfm_note") else ""))
    bad = v.get("sf_pass") is False or v.get("dfm_pass") is False or v.get("res_pass") is False or v.get("buckle_pass") is False or v.get("fat_pass") is False or v.get("layer_pass") is False
    if v.get("sf_missing") and not bad: w.insert(0, "nothing checked against a limit: no safety factor, fatigue or checks")
    return ("FAIL" if bad else "SF NOT COMPUTED" if v.get("sf_missing") else "PASS") + (f" ({', '.join(dict.fromkeys(w))})" if w else "")


def solve_summary(pd, st, brief):
    """A console solve shows on the parts list: Running while it runs, and Updated moves to its start or end time."""
    s = solve_state(pd)
    if not isinstance(s, dict):
        return {}
    upd = st.get("updated") or brief.get("created", "")
    if s.get("state") == "running":
        # estimate_s: the same figure as the part page's solve timer (solve_with_estimate), so the home row and the page agree
        if s.get("queued"):  # waiting for another part's run (the engine lock): the row says Queued, as job_status does
            return {"state": "queued", "updated": s.get("at") or upd}
        est = solve_estimate(s)
        return {"state": "running", "solving": s.get("mode") or "full", "updated": s.get("at") or upd, **({"estimate_s": est} if est else {})}
    end = s.get("end") or ""
    fresh = bool(end) and str(end) > str(upd)
    out = {"updated": end} if fresh else {}
    # a console solve on a part the agent hasn't started still moves its row off "Not started";
    # a failed solve newer than the saved state reads as a solve error, never as the saved "done" (the part page's rule too)
    if s.get("state") in ("done", "failed") and (st.get("state", "new") == "new" or (s["state"] == "failed" and fresh)):
        out["state"] = s["state"]
        # the agent's own step stays known, so a no-solver attempt on a part waiting for its AI still reads Paused
        out["agent_state"] = st.get("state", "new")
    return out


def notes_with_status(pd):
    """Notes plus the agent's verdict from notes/status.json ({"n-003": {"status": "applied|rejected", "reply": "..."}}); default pending."""
    st = rj(pd / "notes/status.json", {})
    st = st if isinstance(st, dict) else {}
    out = []
    for f in sorted((pd / "notes").glob("n-*.json")):
        n = rj(f)
        if not n:
            continue
        s = st.get(n.get("id")) if isinstance(st.get(n.get("id")), dict) else {}
        n["status"] = s.get("status") if s.get("status") in ("applied", "rejected", "withdrawn") else "pending"
        if s.get("reply"):
            n["reply"] = str(s["reply"])[:2000]
        if s.get("at"):
            n["replied_at"] = s["at"]  # when the agent applied or rejected it (the Note's own "at" is when it was written)
        out.append(n)
    return out


def solve_tol(pd):
    """The setup's coarse-to-fine convergence limit in % (engine.py default 2)."""
    su = rj(pd / "setup.json")
    cv = su.get("convergence") if isinstance(su, dict) else None
    t = cv.get("tol_pct", 2) if isinstance(cv, dict) else 2
    return t if isinstance(t, (int, float)) and not isinstance(t, bool) and t > 0 else 2


NOT_PROVEN_BY = {None: "Not proven yet: refine the mesh", "pass_cap": "Not proven yet: refine the mesh", "node_limit": "Not proven yet: node limit reached",
                 "singular": "Not proven yet: the peak keeps growing as the mesh gets finer", "stalled": "Not proven yet: result still changing"}  # the same four strings as console/static/status.js notProven(stop)


def not_proven(R):
    """First line of a result on an unconverged mesh (results.mesh_passes.stop picks the words), then the engine's own stop_reason; '' when proven or unknown."""
    if not isinstance(R, dict) or R.get("converged") is not False: return ""
    mp = R.get("mesh_passes") if isinstance(R.get("mesh_passes"), dict) else {}
    line = NOT_PROVEN_BY.get(mp.get("stop"), NOT_PROVEN_BY[None])
    return line + (f"\n{mp['stop_reason']}" if isinstance(mp.get("stop_reason"), str) and mp["stop_reason"] else "")


def mesh_passes_line(R):
    """One plain line for the engine's own refinement: passes run and the element size of each, or '' when the run did one pass."""
    mp = (R or {}).get("mesh_passes") if isinstance((R or {}).get("mesh_passes"), dict) else {}
    ps = [q for q in mp.get("passes") or [] if isinstance(q, dict) and isinstance(q.get("fine_mm"), (int, float))]
    if len(ps) < 2: return ""
    line = f"Mesh refined by the engine: {len(ps)} passes, element size " + ", then ".join(f"{q['fine_mm']:.3g} mm" for q in ps) + (" (proven)" if mp.get("proven") else "")
    own = mp.get("start_size_mm")
    return line + (f"; these are the finer mesh of each pass, smaller than your Element size of {own:.3g} mm" if isinstance(own, (int, float)) and ps[0]["fine_mm"] < own else "")


def check_fail_msg(R, tol_pct=2):
    """'Solved, but a check failed: ...' naming every check a finished result failed: a safety factor below the required one, a mesh that
    did not converge (with its coarse-to-fine change against tol_pct), fatigue, print layers, analytical checks, plausibility flags. '' for a pass."""
    if not isinstance(R, dict) or R.get("pass") is not False: return ""
    sf, w = R.get("sf") or {}, []
    if sf.get("pass") is False and _sf_value(sf.get("value")): w.append(f"safety factor {sf['value']:.3g} is below the required {sf.get('required')}")
    if R.get("converged") is False:
        ch = {k: v for k, v in (R.get("change_pct") or {}).items() if isinstance(v, (int, float)) and math.isfinite(v)}
        k = "verdict" if "verdict" in ch else max(ch, key=lambda x: abs(ch[x])) if ch else None
        w.append("mesh not converged" + (f" ({'verdict stress' if k == 'verdict' else k.replace('_', ' ')} {ch[k]:+.2f}% from coarse to fine, over the {tol_pct:g}% limit)" if k and abs(ch[k]) >= tol_pct else ""))
    for key, nm in (("fatigue", "fatigue"), ("fdm", "print-layer")):
        x = R.get(key) or {}
        if x.get("pass") is False: w.append(f"{nm} safety factor {x['n_min']:.3g} is below the required {x.get('required')}" if _sf_value(x.get("n_min")) else f"{nm} check failed")
    w += [x for x in result_fail_why(R).split(", ") if x not in ("mesh not converged", "fatigue", "engine FAIL")]
    return (not_proven(R).replace("\n", ". ") + ". " if R.get("converged") is False else "") + "Solved, but a check failed: " + ("; ".join(w) or "the engine judged the result FAIL")


# A mesh-only build ("Build mesh") has its own record, .console/meshrun.json: written by start_solve and its watcher and stop_solve, read by
# mesh_run_state, cleared by the next solve. It never touches solve.json, so no mesh outcome (built, failed, stopped) changes what the page says about the last solve.
def run_file(pd, mode):
    return pd / ".console" / ("meshrun.json" if mode == "mesh" else "solve.json")


def mesh_run_live(pd):
    mr = rj(run_file(pd, "mesh"))
    return mr if isinstance(mr, dict) and mr.get("state") == "running" and (_alive(SOLVES, pd.name) or SOLVE_WATCH.get(pd.name, threading.Thread()).is_alive()) else None


def mesh_run_state(pd):
    """The last mesh-only build that did not succeed ({state failed|stopped, ...}), else None. A built mesh is bundle.mesh; a running one is solve_state's active run."""
    mr = rj(run_file(pd, "mesh"))
    if not isinstance(mr, dict): return None
    if mr.get("state") == "running" and not mesh_run_live(pd):
        return {**mr, "state": "failed", "end": mr.get("end") or now(), "msg": "The server restarted during the mesh build."}
    return mr if mr.get("state") in ("failed", "stopped") else None


def solve_state(pd):
    s = mesh_run_live(pd) or rj(pd / ".console" / "solve.json")  # a running mesh build is the active run; ended, it is not the solve's record
    # the engine can exit before its watcher thread writes the final state: only a solve with neither a live engine nor a live watcher was cut off by a restart
    if isinstance(s, dict) and s.get("state") == "running" and not _alive(SOLVES, pd.name) and not SOLVE_WATCH.get(pd.name, threading.Thread()).is_alive():
        return {**s, "state": "failed", "msg": "The server restarted during the solve."}
    # a failed or stopped console solve that a later finished run (the agent's submit_job) replaced is history, not the part's state
    if isinstance(s, dict) and s.get("state") in ("failed", "stopped") and s.get("end") and (pd / "results.json").is_file() and own_results(pd) is not None:
        try:
            if (pd / "results.json").stat().st_mtime > datetime.fromisoformat(s["end"]).timestamp():
                return None
        except (ValueError, OSError):
            pass
    # a finished console solve that a later agent run (submit_job) replaced: the Solve line gives that run's time, not the console solve's
    if isinstance(s, dict) and s.get("state") == "done" and s.get("end") and (pd / "results.json").is_file():
        try:
            if (pd / "results.json").stat().st_mtime > datetime.fromisoformat(s["end"]).timestamp() + 2:
                j, rc = rj(pd / ".mcp" / "job.json") or {}, pd / ".mcp" / "rc"
                t0 = j.get("started") if isinstance(j, dict) else None
                took = round(rc.stat().st_mtime - t0) if isinstance(t0, (int, float)) and rc.is_file() and rc.stat().st_mtime >= t0 else None
                # the Message is the newest run's own (a later run's pass clears the console solve's failed check)
                return {**s, "agent_run": True, "run_took_s": took, "msg": check_fail_msg(rj(pd / "results.json"), solve_tol(pd))}
        except (ValueError, OSError):
            pass
    if isinstance(s, dict) and (why := resolve_blocked(pd, s)):
        return {**s, "blocked": why}
    if isinstance(s, dict) and s.get("state") == "running" and s.get("by") != "agent":
        # engine.py prints "[step] [mesh level] ..." as it goes; the newest known step is the progress shown
        out = tail_text(pd / ".console" / "solve.out") if (pd / ".console" / "solve.out").is_file() else ""
        if not worker_answered(pd, pd / ".console" / "solve.out"):
            return {**s, "starting": True}  # the run was pressed but the engine has not answered (queued or running) yet: the first state, "Starting"
        if m := re.findall(r"^\[(queue|cad|faces|setup|mesh|fea|results|viz)\](?: \[(\w+))?", out, re.M):
            # waiting for another part's run (the engine lock): queued, not running, as job_status and list_parts say
            q = out.rfind(contract.QUEUE_WAIT) > out.rfind(contract.QUEUE_TURN) and m[-1][0] == "queue"
            # contract.QUEUE_TURN as the last line means the run has left the queue: the step is "start", not "queue"
            return {**s, "step": "start" if m[-1][0] == "queue" and not q else m[-1][0], "level": m[-1][1], **({"queued": True, "queue": queue_info()} if q else {})}
    return s


def resolve_blocked(pd, s):
    """A mesher failure repeats on the same inputs. When the last solve failed in the mesher and the log shows no geometry
    (STEP upload) or mesh-setting change since, a re-solve would only fail again: refuse it. A save of other setup
    fields (loads, supports, criteria) does not change the mesh, so it does not unlock."""
    if s.get("state") != "failed" or "[mesh]" not in (s.get("msg") or "") or (s.get("msg") or "").startswith(ENGINE_BUG):
        return None  # an engine crash is our bug, not the geometry: it never gets the geometry or mesh wording
    reason = s["msg"].split("[mesh]", 1)[1].split("|")[0].strip()
    geo = GEOM_DEFECT.search(reason)  # bad geometry: only a new STEP can fix it, so a mesh-setting change does not unlock
    try:  # log order, not timestamps: everything after the last recorded mesher failure
        changed = False
        for raw in (pd / "log.jsonl").read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                m = json.loads(raw).get("msg", "")
            except (ValueError, AttributeError):
                continue
            if m.startswith("Solver or mesher failed") and "[mesh]" in m:
                changed = False
            elif "STEP uploaded" in m or ("mesh settings changed" in m and not geo):
                changed = True
        if changed:
            return None
    except OSError:
        return None
    if geo:
        face = re.search(r"(?:surface|face) (\d+)", reason)
        if face:
            return (f"Face {face.group(1)} crosses itself, a geometry problem. Mesh settings can't fix it. Ask {AI_NAME} to fix face "
                    f"{face.group(1)} in CAD and upload the new STEP (Copy for {AI_NAME}).")
        return "The geometry crosses itself, a geometry problem. Mesh settings can't fix it. Ask " + AI_NAME + " to fix it in CAD and upload the new STEP (Copy for " + AI_NAME + ")."
    return (f"The mesher failed: {reason}. Load changes do not affect meshing; change the geometry or mesh settings.")


TIMEOUT_RE = re.compile(r"timed out after \d+(?:\.\d+)? s")
TIMEOUT_MSG = "The 3D model step timed out twice because the PC was busy. Nothing in your setup caused this: solve again in a moment."
ENGINE_BUG = "Engine error, a bug on our side (not your setup or geometry): "
GEOM_DEFECT = re.compile(r"self[- ]?intersect|crosses itself", re.I)


def _sf_value(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def consistency(r):
    """The results record's own safety-factor check, mirrored from report.js stressNote. None when consistent (or nothing
    to check). Otherwise the verdict stress, the finest-mesh vm_max it should match, and the SF the record itself implies."""
    if not isinstance(r, dict):
        return None
    sf = r.get("sf") if isinstance(r.get("sf"), dict) else {}
    stress, yld = sf.get("stress_MPa"), sf.get("yield_MPa")
    fine = (r.get("levels") or {}).get("fine") or {}
    vm = (fine.get("probes") or {}).get("vm_max")
    if not (_sf_value(stress) and _sf_value(vm)) or vm == 0:
        return None
    if abs(stress - vm) / vm * 100 <= 1:
        return None
    probe, step = sf.get("probe") or "vm_max", (sf.get("at") or {}).get("step")
    ref = (fine.get("probes") or {}).get(probe, vm)
    near = lambda v: _sf_value(v) and v != 0 and abs(stress - v) / abs(v) <= 0.01
    if near(ref):
        return None  # the SF used its own probe on the finest mesh (a single-step run has no levels.fine.steps), with or without exclude
    if sf.get("exclude") and _sf_value(ref) and stress <= max(ref, vm) * 1.01:
        return None  # criteria.exclude: the SF uses the peak outside those regions, at or below the probe over the whole part
    if step and near(((fine.get("steps") or {}).get(step) or {}).get(probe)):
        return None  # the SF used the probe at its own step: explained, not a mismatch
    out = {"ok": False, "verdict_mpa": round(stress, 2), "results_mpa": round(vm, 2), "sf_from_results": None}
    if _sf_value(yld) and vm:
        out["sf_from_results"] = round(yld / vm, 2)
    return out


def engine_name():
    """File name of the engine a console solve runs: SOLVE_ENGINE, else jobs.py. Each console start line in log.jsonl names it."""
    return Path(os.environ.get("SOLVE_ENGINE") or APP_DIR / "jobs.py").name


def solve_estimate(s):
    """Seconds this part's last finished console solve of the same kind (s["mode"]: Quick look or Full check) took, from the
    solve record's took[mode] (queue wait left out). None when the part has no such run: no generic or averaged figure."""
    took = s.get("took") if isinstance(s, dict) else None
    n = took.get(s.get("mode") or "full") if isinstance(took, dict) else None
    return n if isinstance(n, (int, float)) and not isinstance(n, bool) and n > 0 else None


def ui_setup(pd):
    """The console's copy of the saved setup with its suppressed items (setup.json leaves them out),
    only while setup.json is still the one saved with it: an agent edit since then drops it."""
    u = rj(pd / ".console" / "setup-ui.json")
    return u.get("ui") if isinstance(u, dict) and u.get("setup") == rj(pd / "setup.json") else None


def agent_failed_run(pd, s):
    """The agent's last run (submit_job, optimize_topology, solve_frame) failed or was refused (exit 2 or 5) after the last console
    solve ended: Solution Information shows that run as failed, with its error line, not "not solved". s is the console solve record."""
    mj = mcp_job(pd)
    if not mj or mj[0] != "failed" or not mj[1]: return s
    if isinstance(s, dict) and (s.get("state") == "running" or not iso_gt(mj[1], s.get("end") or s.get("at"))): return s
    try: rc = int((pd / ".mcp" / "rc").read_text().strip())
    except (OSError, ValueError): rc = None
    msg = mcp_fail_note(pd) or AI_NAME_CAP + "'s run failed; the Activity log has its error lines."
    try: nl_ = node_limit((pd / ".mcp" / "engine.out").read_text(encoding="utf-8", errors="replace")) if rc == 5 else {}
    except OSError: nl_ = {}
    return {"state": "failed", "by": "agent", "end": mj[1], "msg": (f"exit {rc}: " if rc is not None else "") + msg, **({"rc": rc} if rc is not None else {}), **nl_}  # a node-limit refusal reads as one, as a console solve's does


def solve_with_estimate(pd):
    s = agent_failed_run(pd, solve_state(pd))
    if not isinstance(s, dict):
        return s
    est = solve_estimate(s)
    return {**s, **({"estimate_s": est} if est else {})}


def load_vec(L):
    """A load's force vector: setup.json and results.json name it "vector" (force and distributed loads), older files "force"."""
    return L.get("vector") or L.get("force") or [0, 0, 0]


def results_mismatch(pd):
    """Why results.json is not the saved setup.json's (its applied load per step and region differs), else None.
    The engine stamps each load in results.json; a result from another setup or part must never be shown as this one's."""
    r, S = rj(pd / "results.json"), rj(pd / "setup.json")
    if not isinstance(r, dict) or not isinstance(S, dict) or not isinstance(r.get("loads"), list):
        return None
    # a single-step setup (top-level "loads") is one unnamed step; its results carry step None
    steps = S.get("steps") if isinstance(S.get("steps"), list) else [{"name": None, "loads": S.get("loads") if isinstance(S.get("loads"), list) else []}]
    want, got = {}, {}
    # an inline region ({"faces": [...]}) has no name in setup.json; engine.py names it LD<step>_<i>. Both count as one unnamed region
    named = lambda g: g if isinstance(g, str) and not re.fullmatch(r"LD\d+_\d+", g) else None
    for st in steps:
        for L in (st.get("loads") or []) if isinstance(st, dict) else []:
            if not isinstance(L, dict) or L.get("suppressed"):
                continue
            k = (st.get("name"), named(L.get("region")))
            want[k] = [a + b for a, b in zip(want.get(k, [0, 0, 0]), load_vec(L))]
    for L in r["loads"]:
        if not isinstance(L, dict):
            continue
        k = (L.get("step"), named(L.get("region")))
        got[k] = [a + b for a, b in zip(got.get(k, [0, 0, 0]), load_vec(L))]
    for k in set(want) | set(got):
        w, g = want.get(k, [0, 0, 0]), got.get(k, [0, 0, 0])
        if any(abs(a - b) > 1e-6 * max(1.0, abs(a)) for a, b in zip(w, g)):
            return f"the load on {k[1]} at step {k[0]} differs from setup.json"
    return None


def material_mismatch(pd):
    """Why results.json was not computed with the saved material (its verdict yield differs from setup.json's), else None.
    Checked when a solve ends: a stored result for another material must not clear the out-of-date state."""
    r, S = rj(pd / "results.json"), rj(pd / "setup.json")
    y = ((r or {}).get("sf") or {}).get("yield_MPa") if isinstance(r, dict) else None
    m = (S or {}).get("material") if isinstance(S, dict) else None
    w = m.get("yield_MPa") if isinstance(m, dict) else None
    if isinstance(y, (int, float)) and isinstance(w, (int, float)) and abs(y - w) > 1e-6 * max(1.0, abs(w)):
        return f"the material changed (yield {w:g} MPa, stored results use {y:g} MPa)"
    return None


def own_results(pd):
    """results.json when it is this setup's (see results_mismatch), else None: home, part page and report never show another's."""
    return None if results_mismatch(pd) else rj(pd / "results.json")


def set_aside(pd):
    """The last finished result an MCP rerun set aside while it is queued or running (mcp_server.launch moves results.json
    to .mcp/prev-results.json, engine.py moves pics/ to .mcp/prev-pics): it stays the part's result, with its pictures,
    until the run writes its own or puts it back (jobs.keep_prev), so the page, list_parts and the pictures never go blank
    for the length of a rerun. None when no rerun holds one."""
    if (pd / "results.json").exists():
        return None
    mj = mcp_job(pd)
    if not mj or mj[0] not in ("queued", "running"):
        return None
    r = rj(pd / ".mcp" / "prev-results.json")
    return r if isinstance(r, dict) else None


def shown_results(pd):
    """The result every surface shows: this setup's results.json, else the one a running rerun set aside (set_aside)."""
    r = own_results(pd)
    return r if r is not None else set_aside(pd)


def results_at(pd):
    """When the shown results were written: the time of the last results line in log.jsonl, else results.json's file time."""
    at = None
    for raw in (read_file(pd / "log.jsonl", "replace") or "").splitlines():
        try:
            row = json.loads(raw)
        except ValueError:
            continue
        if isinstance(row, dict) and row.get("step") == "results" and row.get("t"):
            at = row["t"]
    return at or datetime.fromtimestamp((pd / "results.json").stat().st_mtime).astimezone().isoformat(timespec="seconds")



def is_frame(pd):
    """A tube frame or truss part (MCP solve_frame): no STEP file, faces or mesh (the same rule as mcp_server.is_frame and fea-model.js isFrame)."""
    return (rj(pd / "setup.json", {}) or {}).get("analysis") == "frame" or (rj(pd / "brief.json", {}) or {}).get("objective") == "frame analysis"


def geom_newer(pd, prev=False, ref=None):
    """The geometry was changed after the shown results were written: True, False, or None when unknown.
    A frame's geometry is its setup (solve_frame writes both), so its results are never of an earlier geometry. A solid part's geometry
    is its sources: the uploaded inputs/part.step and the CAD script cad/part.py with cad/params.json. cad/part.step itself is rebuilt
    from them by every inspect and solve, so its time says nothing. ref: another file the geometry is compared with (the built mesh)."""
    if is_frame(pd): return False
    rf = ref or (pd / ".mcp" / "prev-results.json" if prev else pd / "results.json")
    src = [f for f in (pd / "inputs" / "part.step", pd / "cad" / "part.py", pd / "cad" / "params.json") if f.is_file()]
    if not (rf.is_file() and src): return None
    return max(f.stat().st_mtime for f in src) > rf.stat().st_mtime + 1.0


def shown_analysis(folder, brief):
    """False for a console-run extra analysis (marked contract.EXTRA_MARK) whose checkbox is no longer ticked: it is hidden until the next solve removes it. Any other analyses/<name>/ folder, AI-made over MCP included, is shown."""
    if folder.name not in contract.EXTRA_ANALYSES or not (folder / contract.EXTRA_MARK).is_file(): return True
    return folder.name in ((brief or {}).get("analyses") or [])


def job_live(pd):
    """"queued" or "running" while the part's job is in the engine queue or solving (an MCP job or a console solve), else None."""
    mj = mcp_job(pd)
    if mj and mj[0] in ("queued", "running"): return mj[0]
    s = solve_state(pd)
    if isinstance(s, dict) and s.get("state") == "running": return "queued" if s.get("queued") else "running"
    return None


def run_facts(pd, since):
    """Facts of the run now in the engine, read from the part's own files (nothing forecast): the pass it is on, each finished pass
    (mesh size, mesh points, seconds it took), and when the solver last wrote output (newest ccx file or log line), as epoch seconds."""
    cur, done, t_prev = None, [], since
    try: lines = (pd / "log.jsonl").read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError: lines = []
    for ln in lines[-400:]:
        try: e = json.loads(ln)
        except ValueError: continue
        if not isinstance(e, dict) or not isinstance(e.get("at"), (int, float)) or e["at"] < since - 1: continue
        if e.get("ev") == "pass-start": cur = {"n": e.get("n"), "of": e.get("of"), "mesh_mm": e.get("mesh_mm"), "at": e["at"]}; t_prev = e["at"]
        elif e.get("ev") == "pass-done": done.append({"n": e.get("n"), "of": e.get("of"), "mesh_mm": e.get("mesh_mm"), "nodes": e.get("nodes"), "took_s": max(0, round(e["at"] - t_prev))}); cur = None
    newest = 0.0
    for f in [pd / "log.jsonl", *pd.glob("fea/*/ccx.stdout.tmp"), *pd.glob("fea/*/*.sta")]:
        try: newest = max(newest, f.stat().st_mtime)
        except OSError: pass
    return {"pass": cur, "passes": done, "output_at": newest if newest >= since else None}


def progress_of(pd):
    """P4 "progress": the part's .mcp/progress.json (P1) plus elapsed_s while its job is queued or running, else None.
    Queued: a 0 percent line, "Queued: N job(s) ahead" (N = other parts' runs in the engine now). Running before the engine's first write: 0 percent."""
    live = job_live(pd)
    if not live: return None
    mj = mcp_job(pd)
    mcp_live = bool(mj and mj[0] in ("queued", "running"))
    job = (rj(pd / ".mcp" / "job.json") or {}) if mcp_live else {}
    started = job.get("started") if isinstance(job.get("started"), (int, float)) else None
    if started is None:  # a console solve or mesh build uses its own run record's "at", never a stale MCP job.json or "now"
        try: started = datetime.fromisoformat((solve_state(pd) or {}).get("at")).timestamp()
        except (TypeError, ValueError): started = time.time()
    if live == "queued":
        ahead = sum(1 for d in (PARTS.iterdir() if PARTS.is_dir() else []) if d != pd and d.is_dir() and run_phase(d) == "running")
        qi = queue_info()  # who holds the engine and for how long, so a long wait says what it is waiting for
        hold = f" behind {'part ' + qi['part'] if qi.get('part') else 'another run'}" + (f" (running {qi['head_min']} min)" if qi.get("head_min") is not None else "") if (qi.get("part") or qi.get("head_min") is not None) else ""
        if qi.get("outside"): hold += ", which is not one of the parts listed here (another program or session on this PC)"
        p = {"pct": 0, "label": (f"Queued: {ahead} job(s) ahead" if ahead else "Queued: waiting for the engine") + (hold + ". Stop cancels this run" if hold else ""), "phase": "queued", "step": 0, "steps": 0, "started": started, "updated": started}
    else:
        p = rj(pd / ".mcp" / "progress.json")
        # a progress file left by the previous run (finished, or older than this job) is not this run's progress
        if isinstance(p, dict) and (p.get("phase") == "done" or (isinstance(p.get("updated"), (int, float)) and isinstance(started, (int, float)) and p["updated"] < started - 1)):
            p = None
        if not isinstance(p, dict):
            p = {"pct": 0, "label": "Starting the run", "phase": "mesh", "step": 0, "steps": 0, "started": started, "updated": started}
        started = p.get("started") if isinstance(p.get("started"), (int, float)) else started
    return {**p, **(run_facts(pd, started) if live == "running" else {}), "elapsed_s": max(0, round(time.time() - started))}


def agent_of(pd):
    """P4 "agent": the AI's .mcp/agent.json (P2) plus age_s and working (age_s <= 90), else None."""
    a = rj(pd / ".mcp" / "agent.json")
    if not isinstance(a, dict) or not isinstance(a.get("at"), (int, float)): return None
    age = max(0.0, time.time() - a["at"])
    return {**a, "age_s": round(age), "working": age <= 90}


def bundle(pd):
    pics =sorted(({"name": p.name, "mtime": p.stat().st_mtime} for p in (pd / "pics").glob("*.png")),
                  key=lambda x: -x["mtime"])
    rep = pd / "report.md"
    # a results.json from another setup (a donor's, a stale run) is never shown as this part's, nor its report, pictures or contours
    res = own_results(pd)
    if res is None and results_mismatch(pd):
        pics, rep = [], pd / ".no-report"
    prev = set_aside(pd) if res is None else None
    if prev is not None:  # a rerun is queued or running: the result it set aside is still shown, with its pictures
        res, have = prev, {p["name"] for p in pics}
        pics += sorted(({"name": p.name, "mtime": p.stat().st_mtime} for p in (pd / ".mcp" / "prev-pics").glob("*.png") if p.name not in have), key=lambda x: -x["mtime"])
    brief = rj(pd / "brief.json", {})
    mesh_old = geom_newer(pd, ref=pd / ".console" / "mesh.json") is True  # the model (STEP, CAD script, parameters) changed after the mesh was built: that mesh is of an earlier model, never shown or reused
    b = {"part": pd.name, "brief": brief, "status": job_status(pd, rj(pd / "status.json", {})),
            "progress": progress_of(pd), "agent": agent_of(pd),  # P4: the job's progress while it runs, the AI's last tool call
            # the library keys the brief's and the setup's material names stand for (the MCP maps "steel" to A36 the same way)
            "material_keys": material_keys(brief, rj(pd / "setup.json")),
            "questions": get_questions(pd),
            "notes": notes_with_status(pd),
            "zip": [what.split(":")[0] for _, what in zip_contents([r for _, r in zip_files(pd)], (res or {}).get("analysis"))],
            "zip_report": any(r == "report.md" for _, r in zip_files(pd)),  # the download's own answer: part.js says "no written report" only when the zip has none
            "make": referrals.options(pd),  # where the part can be made: process, files, vendors and the disclosure line
            "handcalc": rj(pd / "handcalc.json"), "results": res,
            # the static verdict an optimise run (topology) replaced in results.json: the Analysis step shows it, Optimize shows results
            "static_results": rj(pd / ".mcp" / "results-static.json"),
            # when the shown results were written: a failed solve names the run it still shows
            "results_at": (datetime.fromtimestamp((pd / ".mcp" / "prev-results.json").stat().st_mtime).astimezone().isoformat(timespec="seconds") if prev is not None else results_at(pd)) if res is not None else None,
            "consistency": consistency(res),
            "coarse": rj(pd / "fea" / "coarse" / "level.json"), "mesh": None if mesh_old else rj(pd / ".console" / "mesh.json"), "mesh_geom_old": mesh_old,
            "size": rj(pd / "optimize" / "size.json"), "topo": rj(pd / "fea" / "topo" / "topo.json"),
            # a console-run extra analysis whose checkbox is unticked is hidden until the next solve removes it (shown_analysis)
            "analyses": {f.parent.name: rj(f) for f in sorted(pd.glob("analyses/*/results.json")) if shown_analysis(f.parent, brief)},
            "faces": rj(pd / "cad" / "faces.json") or [],
            "setup": rj(pd / "setup.json"), "setup_ui": ui_setup(pd), "solve": solve_with_estimate(pd), "mesh_run": mesh_run_state(pd),  # the last failed or stopped mesh build, apart from the solve
            # the last MCP run refused the setup now in setup.json (not solved): the results shown are from the setup before it
            "setup_refused": setup_refused(pd),
            "report": rep.read_text(encoding="utf-8", errors="replace") if rep.is_file() else "",
            "props": rj(pd / "cad" / "props.json"), "cad_step": (pd / "cad" / "part.step").is_file(),
            "cad_src": (pd / "cad" / "part.py").is_file(), "step_export": step_state(pd),
            "can_upload_step": can_upload_step(pd), "sample_geometry": is_sample(pd),
            "dfm": rj(pd / "dfm.json"), "recon": rj(pd / "recon.json"), "export_check": rj(pd / "export" / "check.json"),
            "exports": [{"path": f.relative_to(pd / "export").as_posix(), "bytes": f.stat().st_size}
                        for f in sorted(pd.glob("export/**/*")) if f.is_file()],
            "pics": pics, "viz": [t for t in ("fine", "coarse", "topo", "mesh", "cad") if (pd / "viz" / f"{t}.json").is_file() and not (t == "mesh" and mesh_old)],
            # when each 3D data file was last written: a solve rewrites viz/fine.json under the same name, so the page reloads the view when this changes
            "viz_stamp": {f"{d}{t}": (pd / d / f"{t}.json").stat().st_mtime_ns
                          for d in ["viz/"] + [f"analyses/{a.name}/viz/" for a in sorted((pd / "analyses").glob("*")) if a.is_dir()]
                          for t in ("fine", "coarse", "topo", "mesh", "cad") if (pd / d / f"{t}.json").is_file() and not (t == "mesh" and mesh_old)},
            "extra_viz": [{"id": f"analyses/{a.name}/viz/{t}", "dir": f"analyses/{a.name}/viz/", "tag": t,
                           "label": f"{a.name.capitalize()} ({t})"}
                          for a in sorted(p for p in (pd / "analyses").glob("*") if p.is_dir() and shown_analysis(p, brief))
                          for t in ("fine", "coarse", "topo", "cad") if (a / "viz" / f"{t}.json").is_file()],
            "setup_stale": (pd / ".console" / "setup-unsolved.json").is_file(),
            # the geometry sources are newer than the shown results: they belong to an earlier geometry revision (status.js revStale)
            "geom_newer": geom_newer(pd, prev is not None) if res is not None else None,
            # the saved material differs from the one the stored results used: the report says so (None when they agree)
            "material_stale": material_mismatch(pd),
            # the last run (refused, failed or stopped) wrote no result and the earlier one was put back (jobs.keep_prev): not a solve error over a good result
            "kept_prev": (pd / ".mcp" / "kept-prev").exists() and res is not None,
            # a queued or running MCP rerun set the last result aside (.mcp/prev-results.json): it comes back if the run gives none
            "prev_kept": prev is not None,
            "dfm_note": dfm_dir_note(res, rj(pd / "dfm.json")),
            "frame": is_frame(pd),
            # mating parts uploaded (add_mating_part) but maybe not in setup.json yet: the Geometry tree lists them from the upload on
            "mating_uploads": sorted(f.stem for f in (pd / "inputs").glob("*.step") if f.stem != "part")}
    # results written after the status was last set, on unchanged geometry (a console solve at an earlier gate) are current (status.js revStale)
    if b["results_at"] and b["geom_newer"] is False and b["status"].get("updated") and iso_gt(b["results_at"], b["status"].get("updated")):
        b["status"] = {**b["status"], "results_current": True}
    if res is None and results_mismatch(pd):
        b.update(analyses={}, extra_viz=[], viz=[t for t in b["viz"] if t in ("cad", "mesh")])
        b["results_off"] = results_mismatch(pd)  # the report page says why it shows no current results
        # a console edit of the setup put them out of date: the report page still shows them, marked as the previous setup's
        mk, old, txt = rj(pd / ".console" / "setup-unsolved.json"), rj(pd / "results.json"), pd / "report.md"
        if isinstance(mk, dict) and mk.get("own") and old:
            b["earlier"] = {"results": old, "consistency": consistency(old),
                            "report": txt.read_text(encoding="utf-8", errors="replace") if txt.is_file() else ""}
    return b


DELIVER = ["inputs/*.step", "inputs/*.stp", "cad/part.step", "cad/part.py", "cad/params.json", "cad/props.json", "cad/features.json", "cad/topo.stl", "fea/topo/topo.json", "report.md", "results.json", "brief.json", "setup.json",
           "setup-*.json", "handcalc.json", "concepts.md", "optimize/size.json", "analyses/*/results.json",
           "analyses/*/report.md", "pics/*.png", "recon.json", "dfm.json", "export/*", "export/**/*", "questions/*.json", "answers/*.json", "notes/*.json", "log.jsonl"]


ZIP_ITEMS = [("report.md", "written report"), ("results.json", "solve results: pass or fail, safety factor, probes"),
             ("export/", "CAD exports for your own CAD or printer"), ("cad/", "CAD source and geometry data"),
             ("inputs/", "the STEP files analysed: the part and every mating part (cad/part.py reads inputs/part.step)"),
             ("pics/", "result pictures"), ("analyses/", "extra analyses"), ("brief.json", "what you asked for"),
             ("setup.json", "FEA inputs: material, supports, loads"), ("handcalc.json", "hand calc estimate"),
             ("setup-static.json", "the static setup the optimisation reused (face ids of the uploaded part)"),
             ("concepts.md", "design concepts"), ("optimize/", "sizing optimisation result"),
             ("fea/topo/", "topology optimisation: the element layout, volume fraction and compliance per iteration"),
             ("recon.json", "rebuild of the topology layout as a CAD part: cutouts, volume fraction, measured web, corner radius and hole sizes"),
             ("dfm.json", "manufacturing check (DFM): process, rules checked, violations"),
             ("questions/", "questions the agent asked"), ("answers/", "your answers"), ("notes/", "your notes"),
             ("log.jsonl", "run log")]


def zip_files(pd):
    """The Part files the deliverable zip takes as (file, path in the zip), export/ first (a duplicate STEP keeps its export/ path).
    While a rerun is queued or running, the result it set aside (set_aside) is still the part's shown result, so its results.json and
    pictures (.mcp/prev-results.json, .mcp/prev-pics) go in under their own names."""
    files = [(f, f.relative_to(pd).as_posix()) for pat in DELIVER for f in sorted(pd.glob(pat)) if f.is_file() and not f.is_symlink()]
    if set_aside(pd) is not None:
        have = {r for _, r in files}
        files += [(f, r) for f, r in [(pd / ".mcp" / "prev-results.json", "results.json")] + [(p, f"pics/{p.name}") for p in sorted((pd / ".mcp" / "prev-pics").glob("*.png"))] if r not in have and f.is_file() and not f.is_symlink()]
    return sorted(files, key=lambda x: not x[1].startswith("export/"))


RESULTS_WHAT = {"modal": "solve results: pass or fail, natural frequencies, probes", "buckle": "solve results: pass or fail, buckling factors, probes"}


def zip_contents(names, analysis=None):
    """The ZIP_ITEMS entries that these file names hold, as (path, plain words). After a topology job's rebuild (recon.json: recon.py
    replaced cad/part.py by the rebuilt part) the part analysed is the rebuilt one, so inputs/ is the uploaded design domain, not the
    part analysed; cad/topo.stl is the raw layout. analysis (results.json "analysis"): a modal or buckling result has
    no safety factor, so results.json is described by what it holds."""
    rebuilt = "recon.json" in names
    out, built = [], next((n for n in ("export/part.step", "cad/part.step") if n in names), "cad/part.step")  # a cad/part.step equal to export/part.step is stored once
    for k, what in ZIP_ITEMS:
        if not any(n == k or k.endswith("/") and n.startswith(k) for n in names): continue
        if rebuilt and k == "inputs/":
            what = f"the STEP files uploaded: inputs/part.step is the original design domain the topology job started from (the optimised part analysed is {built}), plus every mating part"
        if rebuilt and k == "cad/":
            what += " of the optimised part" + ("; cad/topo.stl is the raw topology layout (faceted, before the rebuild)" if "cad/topo.stl" in names else "")
        if k == "results.json": what = RESULTS_WHAT.get(analysis, what)
        out.append((k, what))
    return out


def pic_rank(n):
    """The picture the verdict is judged on comes first: the SF picture, then fatigue, stress, frame, mode 1 deflection; other steps and modes last."""
    b = n.rsplit("/", 1)[-1]; rank = ["fine-sf.png", "fine-fatigue_n.png", "fine-mises.png", "frame.png", "fine-umag.png", "fine-mode-1-umag.png"]  # a modal / buckle run's mode 1
    return (rank.index(b) if b in rank else len(rank), "-mode-" in b, b)


def start_here(pd, names):
    """START_HERE.txt for the zip: the result, what to open first, what is inside (only what this zip holds)."""
    o = [f"{pd.name}: deliverable", ""]
    if is_sample(pd):
        o += ["WARNING: made with the sample bar (200 x 20 x 10 mm), not your part. Results do not describe your design.", ""]
    # the verdict names what failed and every margin, as list_parts does (one function: verdict_line); a failed DFM check fails it too
    vl = verdict_line(pd)
    if vl: o.append(f"Result: {vl}")
    # open first: results, never a mating part's input STEP: the exported part, else the part's own STEP
    steps = [n for n in names if n.lower().endswith((".step", ".stp")) and (n.startswith(("export/", "cad/")) or n in ("inputs/part.step", "inputs/part.stp"))]
    first = (["report.md (any text editor)"] if "report.md" in names else []) \
        + sorted((n for n in names if n.startswith("pics/")), key=pic_rank)[:1] \
        + sorted(steps, key=lambda n: (not n.startswith("export/"), not n.startswith("cad/")))[:1]
    if "report.md" not in names:
        o.append("This zip has no written report." + (" The results are in results.json." if "results.json" in names else ""))
    if first:
        o += ["", "Open first:"] + [f"  {i}. {f}" for i, f in enumerate(first, 1)]
    o += ["", "Inside:"] + [f"  {k}: {what}" for k, what in zip_contents(names, (shown_results(pd) or {}).get("analysis"))]
    return "\n".join(o) + "\n"


def zip_name(pd):
    """A zip of sample bar results says so in its file name: a colleague sees the name before anything inside."""
    return f"{pd.name}{'-SAMPLE-BAR-not-your-part' if is_sample(pd) else ''}.zip"


def deliverable(pd):
    """Zip of what the user keeps: the Part, its report and results, and the full Question and answer record."""
    buf = io.BytesIO()
    seen = set()
    names = []
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f, rel in zip_files(pd):
            arc = f"{pd.name}/{rel}"
            # identical STEP copies (part.step vs export/*.step) are stored once; other files keep every path
            # inputs/ always stays: cad/part.py and setup.json mating_parts name those paths
            h = hashlib.sha256(f.read_bytes()).hexdigest() if f.suffix.lower() in (".step", ".stp") and not rel.startswith("inputs/") else arc
            if arc not in seen and h not in seen:
                seen.update((arc, h))
                names.append(rel)
                if rel == "report.md": z.writestr(arc, report_md(pd))  # the report's Overall carries the DFM verdict too
                else: z.write(f, arc)
        z.writestr(f"{pd.name}/START_HERE.txt", start_here(pd, names))
    return buf.getvalue()


def read_log(pd, since):
    try:
        data = (pd / "log.jsonl").read_bytes()
    except OSError:
        data = b""
    lines = data.split(b"\n")[:-1]  # last chunk is empty or a partial line
    out = []
    for raw in lines[since:]:
        try:
            out.append(json.loads(raw))
        except ValueError:
            out.append({"t": "", "step": "", "msg": raw.decode("utf-8", "replace")})
    return {"lines": out, "next": len(lines)}


def append_log(pd, msg, step="console", **extra):  # extra: structured fields (ev, note) written into the line; msg is the text the feed shows
    try:
        with open(pd / "log.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps({"t": now(), "step": step, "msg": msg, **extra}) + "\n")
    except OSError:
        pass


# ---------- multipart (cgi is gone in 3.13) ----------
def parse_multipart(ctype, body):
    msg = email.message_from_bytes(b"Content-Type: " + ctype.encode() + b"\r\nMIME-Version: 1.0\r\n\r\n" + body,
                                   policy=email.policy.default)
    fields, files = {}, []
    for part in msg.iter_parts():
        name = part.get_param("name", header="content-disposition")
        fn = part.get_filename()
        data = part.get_payload(decode=True) or b""
        if fn is not None:
            if fn:
                files.append((name, fn, data))
        elif name:
            fields[name] = data.decode("utf-8", "replace").strip()
    return fields, files


def safe_name(fn):
    return re.sub(r"[^A-Za-z0-9._-]", "_", os.path.basename(fn.replace("\\", "/"))) or "file.step"


def free_part_id(part):
    """The first of <part>-2 .. <part>-99 that no part directory uses (checked against every directory in PARTS)."""
    for n in range(2, 100):
        cand = f"{part[:41 - len(str(n)) - 1].rstrip('-')}-{n}"
        if not (PARTS / cand).exists():
            return cand
    return f"{part[:28].rstrip('-')}-{secrets.token_hex(4)}"


def box_step(data, size):
    """The sample bar stretched to size mm (the same edit as part.js boxStep): every CARTESIAN_POINT scales per axis."""
    text = data.decode("utf-8", errors="replace")
    line = {m[1]: m[2] for m in re.finditer(r"(#\d+) = SURFACE_CURVE\('',(#\d+)", text)}
    text = re.sub(r"(EDGE_CURVE\('',#\d+,#\d+,)(#\d+)", lambda m: m[1] + line.get(m[2], m[2]), text)
    text = re.sub(r"(CARTESIAN_POINT\('',\()([^,()]+),([^,()]+),([^,()]+)\)",
                  lambda m: m[1] + ",".join(f"{float(v) * size[i] / s:.6f}" for i, (v, s) in enumerate(zip(m.groups()[1:4], (200, 20, 10)))) + ")", text)
    return text.encode()


def create_part(fields, files):
    errors = {}
    part = fields.get("part", "")
    if not PART_RE.match(part):
        errors["part"] = "Use 2-41 characters: lowercase letters, digits, hyphens; start with a letter or digit."
    for k in ("title", "objective"):
        if not fields.get(k):
            errors[k] = "Required."
    for k in TEXT_FIELDS:
        if len(fields.get(k, "")) > 20000:
            errors[k] = "Too long."
    sf = None
    if fields.get("sf_required"):
        try:
            sf = float(fields["sf_required"])
            if not (sf >= 1 and math.isfinite(sf)):
                raise ValueError
        except ValueError:
            errors["sf_required"] = "Must be a number of at least 1."
    dfm = {}
    for k in ("inside_corner_r_mm", "corner_r_depth_ratio", "min_wall_mm", "min_hole_d_mm"):
        v = (fields.get("dfm_" + k) or "").strip()
        if v:
            try:
                dfm[k] = float(v)
                if not (dfm[k] > 0 and math.isfinite(dfm[k])):
                    raise ValueError
            except ValueError:
                errors["dfm_" + k] = "Must be a number above 0."
    sd = (fields.get("dfm_setup_dirs") or "").strip()
    if sd:
        dirs = []
        for t in re.split(r"[\s,;]+", sd.lower()):
            m = re.fullmatch(r"([+-]?)([xyz])", t)
            if not m:
                errors["dfm_setup_dirs"] = "Use axis directions like +z, -z, +x."
                break
            dirs.append([(-1 if m[1] == "-" else 1) * int(m[2] == a) for a in "xyz"])
        else:
            dfm["setup_dirs"] = dirs
    if fields.get("sym_kind") in ("cyclic", "mirror") and fields.get("sym_axis") not in ("x", "y", "z"):
        errors["sym_axis"] = "Choose an axis."
    saved = {"mounting_interface": [], "mating_parts": []}
    for name, fn, data in files:
        if name not in saved:
            continue
        if not fn.lower().endswith((".step", ".stp")):
            errors[name] = f"{fn}: only .step or .stp files."
        elif len(data) > MAX_UPLOAD:
            errors[name] = f"{fn}: larger than 50 MB."
        else:
            saved[name].append((safe_name(fn), data))
    if len(saved["mounting_interface"]) > 1:
        errors["mounting_interface"] = "Only one Mounting Interface file."
    # the part model: "block" = "L,W,T" in mm (Block by size), else the uploaded part_model STEP file
    block_size = None
    if (fields.get("block") or "").strip():
        try:
            block_size = [float(v) for v in fields["block"].split(",")]
        except ValueError:
            block_size = []
        if not (len(block_size) == 3 and all(0.5 <= v <= 2000 for v in block_size)):
            block_size = None
            errors["part_model"] = "A block needs a length, width and thickness from 0.5 to 2000 mm."
    model_bytes = next((d for n, _, d in files if n == "part_model" and d), None)
    if model_bytes is not None and block_size is None and "part_model" not in errors:
        if bad := step_error(model_bytes):
            errors["part_model"] = bad[1][0].upper() + bad[1][1:] + "."
    if errors:
        return 400, {"errors": errors}
    with LOCK:
        pd = PARTS / part
        PARTS.mkdir(parents=True, exist_ok=True)
        try:
            pd.mkdir()
        except FileExistsError:
            return 409, {"errors": {"part": f"That id is already in use. Try {free_part_id(part)} instead."}}
        (pd / "inputs").mkdir()
        brief = {"part": part}
        for k in TEXT_FIELDS:
            if fields.get(k):
                brief[k] = fields[k]
        if sf is not None:
            brief["sf_required"] = sf
        an = [a.strip() for a in fields.get("analyses", "").split(",") if a.strip() in ("static", "fatigue", "modal", "buckle", "topology")]
        if an:
            brief["analyses"] = an
        topo_opts = {}
        sk = fields.get("sym_kind", "")
        sa = fields.get("sym_axis", "x")
        if sk == "cyclic" and sa in ("x", "y", "z"):
            try:
                sn = max(2, min(64, int(fields.get("sym_n") or 4)))
            except ValueError:
                sn = 4
            topo_opts["cyclic"] = {"axis": sa, "n": sn, "center": [0, 0, 0]}
        elif sk == "mirror" and sa in ("x", "y", "z"):
            topo_opts["mirror"] = {"axis": sa, "at": 0}
        ex = fields.get("extrude_axis", "")
        if ex in ("x", "y", "z"):
            topo_opts["extrude"] = ex
        pg = fields.get("preserved_geometry", "").strip()
        if pg:
            topo_opts["preserved_geometry"] = pg[:2000]
        if topo_opts:
            brief["topology_options"] = topo_opts
        if dfm:
            brief["dfm"] = dfm
        used = {"part.step"}  # inputs/part.step is the part itself (the AI's upload link writes it), never a supporting file

        def put(name, data):
            while name.lower() in used:
                name = "x" + name
            used.add(name.lower())
            (pd / "inputs" / name).write_bytes(data)
            return "inputs/" + name
        if saved["mounting_interface"]:
            brief["mounting_interface"] = put(*saved["mounting_interface"][0])
        if saved["mating_parts"]:
            brief["mating_parts"] = [put(n, d) for n, d in saved["mating_parts"]]
        brief.update(created=now(), by="user")
        wj(pd / "brief.json", brief)
    if block_size is not None or model_bytes is not None:
        # the same path as a STEP dropped in the console: the block is the sample bar stretched to the sizes
        data = box_step((APP_DIR / "console" / "static" / "sample-block.step").read_bytes(), block_size) if block_size else model_bytes
        status, _ = upload_step(part, data, ",".join(repr(v) for v in block_size) if block_size else "")
        if status >= 400:
            log("part model not stored", part, status)
    log("part created", part)
    return 201, {"part": part}


QUESTION_TITLE = {"brief": "Confirm the brief", "concepts": "Pick a concept to build", "cad_review": "Check the CAD geometry",
                  "setup": "Approve the FEA inputs", "report": "Sign off the final report"}


def add_answer(part, qid, body):
    pd = PARTS / part
    qf = pd / "questions" / f"{qid}.json"
    q = rj(qf)
    if q is None:
        return 404, {"error": "no such question"}
    answer, reason = body.get("answer"), (body.get("reason") or "").strip()
    with LOCK:
        (pd / "answers").mkdir(exist_ok=True)
        af = pd / "answers" / f"{qid}.json"
        if af.exists():
            return 409, {"error": "already answered; reopen the newest answer to change it"}
        if answer not in q.get("options", []):
            return 400, {"error": "answer must be one of: " + ", ".join(q.get("options", []))}
        if answer == "change" and not reason:
            return 400, {"error": "a reason is required when the answer is change"}
        rec = {"id": qid, "answer": answer, "by": "user", "at": now()}
        if reason:
            rec["reason"] = reason
        with open(af, "x", encoding="utf-8") as f:
            json.dump(rec, f, indent=1)
        # the Feed names the question by its title, as the part page does; an approval reads "You approved"
        title = QUESTION_TITLE.get(q.get("step"), str(q.get("text") or "").rstrip("?"))
        append_log(pd, f"You requested changes on {qid}: {reason[:160]}" if answer == "change" else f"You approved “{title}”" if answer == "approve" else f"You answered {qid}: {answer}")
    return 200, {"answer": rec}


def cut_words(text, n):
    """Text cut to n characters at a whole word, with an ellipsis when cut (the Feed line stays readable)."""
    if len(text) <= n:
        return text
    head = text[:n]
    if not text[n].isspace() and " " in head:
        head = head.rsplit(" ", 1)[0]
    return head.rstrip() + "…"


def add_note(part, body):
    text = (body.get("text") or "").strip()
    if not text:
        return 400, {"error": "text required"}
    anchor = body.get("anchor")
    if anchor is not None:
        ok = isinstance(anchor, dict) and (
            isinstance(anchor.get("face"), int) or
            (isinstance(anchor.get("point"), list) and len(anchor["point"]) == 3))
        if not ok:
            return 400, {"error": "anchor must be {face: int} or {point: [x,y,z]}"}
    setup = body.get("setup")
    if setup is not None and (not isinstance(setup, dict) or len(json.dumps(setup)) > 50000):
        return 400, {"error": "setup must be an object (setup.json merge patch)"}
    pd = PARTS / part
    with LOCK:
        (pd / "notes").mkdir(exist_ok=True)
        nums = [int(m.group(1)) for f in (pd / "notes").glob("n-*.json") if (m := re.match(r"n-(\d+)", f.stem))]
        nid = f"n-{max(nums, default=0) + 1:03d}"
        rec = {"id": nid, "text": text[:20000], "anchor": anchor, "stop": bool(body.get("stop")),
               "by": "user", "at": now()}
        if setup is not None:
            rec["setup"] = setup
        wj(pd / f"notes/{nid}.json", rec)
        # a re-run request travels as a Note but is logged in the button's and header's words, never as "a note"
        append_log(pd, "You asked " + AI_NAME + " to re-run the analysis" if text.startswith("Re-run request from the console:")
                   else f"You added Note {nid}: {cut_words(text, 80)}", ev="note-added", note={"id": nid, "text": text[:20000], "reply": None})
    return 200, rec


def withdraw_note(part, note_id):
    """Take back a Note the agent has not yet applied or rejected: its status becomes withdrawn (409 otherwise)."""
    pd = PARTS / part
    if not re.fullmatch(r"n-\d{3,}", note_id):
        return 404, {"error": "no such note"}
    with LOCK:
        note = rj(pd / "notes" / f"{note_id}.json")
        if not note:
            return 404, {"error": "no such note"}
        cur = next((n for n in notes_with_status(pd) if n.get("id") == note_id), {})
        if cur.get("status") != "pending":
            return 409, {"error": f"Note {note_id} is {cur.get('status')}; only a pending Note can be withdrawn."}
        st = rj(pd / "notes/status.json", {})
        st = st if isinstance(st, dict) else {}
        st[note_id] = {"status": "withdrawn"}
        wj(pd / "notes/status.json", st)
        # the feed names the note by what it says, never by its internal id
        txt = str(note.get("text") or "").strip()
        append_log(pd, "You withdrew your re-run request" if txt.startswith("Re-run request from the console:")
                   else f"You withdrew your note: “{txt[:80]}{'…' if len(txt) > 80 else ''}”")
    return 200, {"id": note_id, "status": "withdrawn"}


GATE_ORDER = ["brief", "concepts", "cad", "cad_review", "setup", "analysis", "optimize", "report", "done"]


def reopen_answer(part, qid):
    """Take back the newest answer while the user's AI has not reached another gate: delete the answer and set the
    part waiting on the question again (the AI sees it open on its next get_answers). Older answers stay final (later work already built on them)."""
    pd = PARTS / part
    with LOCK:
        qs = get_questions(pd)
        q = next((x for x in qs if x["id"] == qid), None)
        if q is None or q["answer"] is None:
            return 404, {"error": "no answered question with that id"}
        st = rj(pd / "status.json", {}) or {}
        step = q.get("step", "")
        nxt = GATE_ORDER[GATE_ORDER.index(step) + 1] if step in GATE_ORDER[:-1] else step
        # newest answer by answer time ('at'), not question order; a later open question means the agent has moved on
        newest = max((x for x in qs if x["answer"]), key=lambda x: (str((x["answer"] or {}).get("at", "")), x["id"]))["id"]
        # get_answers moved a redo answer's part back (report -> analysis, redo_from): still the same gate for reopening
        back = st.get("gate") if st.get("redo_from") == step else None
        if newest != qid or any(not x["answer"] and x["id"] > qid for x in qs) or st.get("gate") not in (step, nxt, back) or st.get("gate") == "done":
            return 409, {"error": "the agent has moved past this gate"}
        (pd / "answers" / f"{qid}.json").unlink(missing_ok=True)
        st.update(state="waiting", gate=step or st.get("gate"), waiting_on=[qid], reopened_from={"q": qid, "answer": q["answer"].get("answer") if isinstance(q["answer"], dict) else q["answer"]},
                  msg=f"gate reopened by user: {qid} needs a new answer", updated=now())
        st.pop("cause", None); st.pop("redo_from", None)
        wj(pd / "status.json", st)
        append_log(pd, f"{qid} reopened by user; waiting for a new answer")
    return 200, {"reopened": qid}


def set_archived(part, on):
    f = PARTS / part / ".console" / "archived"
    f.parent.mkdir(exist_ok=True)
    if on:
        f.write_text(now(), encoding="utf-8")
    else:
        f.unlink(missing_ok=True)
    return 200, {"archived": bool(on)}


STEP_JOBS = {}


def build_error(pd, code, tail):
    """The 3D view alert for a failed build. An uploaded STEP part has no code of the user's own to debug, so no traceback."""
    uploaded = can_upload_step(pd)
    if TIMEOUT_RE.search(tail):  # the PC was busy: the file is not at fault, and the build was already tried twice
        return "The 3D model took too long to build because the PC was busy. Nothing is wrong with your file; try again in a moment."
    if "ModuleNotFoundError" in tail:
        return "Ratchet cannot build 3D models right now: its CAD library is not installed. Your part is saved." + (
            " Try a sample bar (not your part) to practice a Full check, or upload again later." if uploaded else "")
    if uploaded:
        return "Your STEP file did not build. Export one solid body as STEP (AP214 or AP242) and upload it again."
    return f"The CAD source did not build (exit {code}): {tail}"


def export_step(part):
    """Build cad/part.step from cad/part.py on this PC (engine.py faces mode: the same CAD step the agent runs),
    so the engineer can check the revision while the agent is parked at a gate. Status goes to .console/step-export.json."""
    pd = PARTS / part
    if not (pd / "cad" / "part.py").is_file():
        return 409, {"error": "This revision has no CAD source (cad/part.py) here, so a STEP file cannot be built here. Check it in SOLIDWORKS and tick the box, or Request changes."}
    with LOCK:
        t = STEP_JOBS.get(part)
        if t and t.is_alive():
            return 409, {"error": "A STEP build is already running for this part."}
        (pd / ".console").mkdir(exist_ok=True)
        rec = {"state": "running", "at": now()}

        def work():
            try:
                for attempt in (1, 2):  # a build step that timed out because the PC was busy is no fault of the file: it runs once more
                    r = subprocess.run([sys.executable, str(APP_DIR / "engine.py"), str(pd), "faces"], cwd=APP_DIR,
                                       capture_output=True, text=True, timeout=300)
                    if r.returncode == 0 or attempt == 2 or not TIMEOUT_RE.search(r.stdout + r.stderr): break
                    append_log(pd, "A build step timed out because the PC was busy; building once more", "cad")
                ok = r.returncode == 0 and (pd / "cad" / "part.step").is_file()
                tail = " | ".join((r.stdout + r.stderr).strip().splitlines()[-3:])[:300]
                res = {"state": "done" if ok else "failed", "at": rec["at"], "end": now(),
                       "msg": "" if ok else build_error(pd, r.returncode, tail)}
                if not ok:
                    log("STEP build failed", part, f"exit {r.returncode}: {tail}")  # the detail stays in the server log; the page and the Activity log say it in words
            except (OSError, subprocess.TimeoutExpired) as e:
                res = {"state": "failed", "at": rec["at"], "end": now(), "msg": "The 3D model took too long to build, so it was stopped. Nothing is wrong with your file; try again in a moment." if isinstance(e, subprocess.TimeoutExpired) else "The 3D model could not be built; try again."}
                log("STEP build could not run", part, repr(e))
            wj(pd / ".console" / "step-export.json", res)
            append_log(pd, "STEP built from cad/part.py" if res["state"] == "done" else res["msg"], "cad")
        t = threading.Thread(target=work, daemon=True)
        STEP_JOBS[part] = t  # registered before the record says running, so step_state never sees it ownerless
        wj(pd / ".console" / "step-export.json", rec)
        t.start()
    return 200, rec


def step_state(pd):
    """The STEP build record. "running" with no live build behind it (the server restarted mid-build) is settled from the
    files, so no page says "Building the 3D model" for ever."""
    f = pd / ".console" / "step-export.json"
    rec, t = rj(f), STEP_JOBS.get(pd.name)
    if not isinstance(rec, dict) or rec.get("state") != "running" or (t and (t.ident is None or t.is_alive())):
        return rec
    rec = rj(f)  # a build that just ended has written its final record
    if rec.get("state") != "running":
        return rec
    ok = (pd / "cad" / "part.step").is_file() and (pd / "cad" / "props.json").is_file()
    return {**rec, "state": "done" if ok else "failed", "msg": "" if ok else "The 3D model build was interrupted. Upload the STEP file again."}


STEP_STUB = 'from build123d import import_step\npart = import_step("../inputs/part.step")\n'  # cad/part.py of an uploaded part


def step_error(data):
    """(status, message) if these bytes are not an acceptable STEP upload, else None."""
    if len(data) > MAX_UPLOAD:
        return 413, "file too large (50 MB max)"
    if not data.strip():
        return 400, f"the file is empty ({len(data)} bytes): export the STEP file again"
    if not data.lstrip(b"\xef\xbb\xbf \r\n\t").startswith(b"ISO-10303-21"):
        return 400, "this is not a STEP file (it must start with ISO-10303-21)"
    if b"END-ISO-10303-21" not in data[-4096:]:  # every complete STEP file ends with this line: a file cut off in export, copy or download does not
        return 400, "this STEP file is incomplete: it does not end with END-ISO-10303-21 (it was probably cut off while exporting or copying); export it again"


def save_step(pd, data, name=""):
    """Store a checked STEP upload as the part (name "") or as a mating part."""
    (pd / "inputs").mkdir(exist_ok=True)
    (pd / "cad").mkdir(exist_ok=True)
    (pd / "inputs" / "part.new").write_bytes(data)
    os.replace(pd / "inputs" / "part.new", pd / "inputs" / (f"{name}.step" if name else "part.step"))
    if not name:
        (pd / "cad" / "part.py").write_text(STEP_STUB)


def upload_mating(part, name, data):
    """STEP picked for a mating part: saved as inputs/<name>.step. A STEP the setup already uses is never overwritten."""
    pd = PARTS / part
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", name) or name == "part":
        return 400, {"error": "A mating part name uses letters, digits, - and _ (40 characters at most)."}
    setup = rj(pd / "setup.json")
    mps = setup.get("mating_parts") if isinstance(setup, dict) else None
    if any(isinstance(m, dict) and m.get("name") == name for m in mps or []):
        return 409, {"error": f"A mating part named {name} is already in the setup."}
    if bad := step_error(data):
        return bad[0], {"error": bad[1][0].upper() + bad[1][1:] + "."}
    save_step(pd, data, name)
    append_log(pd, f"Mating STEP uploaded in the console: {name} ({len(data)} bytes)", "cad")
    return 200, {"ok": True, "name": name}


def can_upload_step(pd):
    """The console upload never overwrites CAD source the AI wrote."""
    f = pd / "cad" / "part.py"
    return not f.is_file() or f.read_text(encoding="utf-8", errors="replace") == STEP_STUB


def is_sample(pd):
    """The part's uploaded STEP is the sample bar, not the user's design. CAD source the AI wrote replaces it."""
    if not can_upload_step(pd):
        return False
    f, s = pd / "inputs" / "part.step", APP_DIR / "console" / "static" / "sample-block.step"
    return f.is_file() and f.stat().st_size == s.stat().st_size and f.read_bytes() == s.read_bytes()


def use_block(pd, size):
    """"Make a block by size" is the sample bar stretched, so its faces and 3D view are the shipped ones scaled:
    no CAD library needed."""
    src = APP_DIR / "console" / "sample-block"
    faces, props, viz = (rj(src / f) for f in ("cad/faces.json", "cad/props.json", "viz/cad.json"))
    k = [v / s for v, s in zip(size, props["bbox"][1])]
    scale = lambda xs: [x * k[i % 3] for i, x in enumerate(xs)]
    for f in faces:
        a = max(range(3), key=lambda i: abs(f["normal"][i]))  # the face's own axis; its area spans the other two
        f["area_mm2"] = size[a - 1] * size[a - 2]
        f["centroid"], f["bbox"] = scale(f["centroid"]), scale(f["bbox"])
    props.update(volume_mm3=size[0] * size[1] * size[2], bbox=[[0.0, 0.0, 0.0], size])
    viz["vertices"] = scale(viz["vertices"])
    for f, v in (("cad/faces.json", faces), ("cad/props.json", props), ("viz/cad.json", viz)):
        (pd / f).parent.mkdir(exist_ok=True)
        wj(pd / f, v)
    shutil.copyfile(pd / "inputs" / "part.step", pd / "cad" / "part.step")
    return build_done(pd)


def upload_step(part, data, block=""):
    """STEP file dropped in the console (no AI needed): save it, then build faces and the 3D view.
    block is "L,W,T" in mm when data is the console's own "Make a block by size" STEP."""
    pd = PARTS / part
    if not can_upload_step(pd):
        return 409, {"error": "This part's CAD was made by " + AI_NAME + ", so the console will not overwrite it."}
    if bad := step_error(data):
        return bad[0], {"error": bad[1][0].upper() + bad[1][1:] + "."}
    try:
        size = [float(v) for v in block.split(",")] if block else None
    except ValueError:
        size = []
    if size is not None and not (len(size) == 3 and all(0.5 <= v <= 2000 for v in size)):
        return 400, {"error": "A block needs a length, width and thickness from 0.5 to 2000 mm."}
    t = STEP_JOBS.get(part)
    if t and t.is_alive():
        return 409, {"error": "A STEP build is already running for this part."}
    if is_sample(pd):
        if _alive(SOLVES, part):
            return 409, {"error": "A solve is running for this part. Stop it first."}
        set_aside_sample(pd)
    save_step(pd, data)
    append_log(pd, f"STEP uploaded in the console ({len(data)} bytes)", "cad")
    if data == (APP_DIR / "console" / "static" / "sample-block.step").read_bytes():
        return use_sample(pd)
    return use_block(pd, size) if size else export_step(part)


def set_aside_sample(pd):
    """The user's own STEP replaces the sample bar: its setup (face ids) and results do not describe the new part.
    Moved, not deleted, to .console/sample-run/."""
    old = pd / ".console" / "sample-run"
    shutil.rmtree(old, ignore_errors=True)
    old.mkdir(parents=True)
    for n in ("setup.json", "results.json", "report.md", "fea", "viz", "pics", "analyses", "export", "optimize", "dfm.json",
              "recon.json", "cad/part.step", "cad/faces.json", "cad/props.json", ".console/solve.json"):
        if (pd / n).exists():
            (old / n).parent.mkdir(parents=True, exist_ok=True)
            os.replace(pd / n, old / n)


def use_sample(pd):
    """The sample block never changes, so its `engine.py faces` output ships in console/sample-block/: no CAD library needed."""
    for f in ("cad/part.step", "cad/faces.json", "cad/props.json", "viz/cad.json"):
        (pd / f).parent.mkdir(exist_ok=True)
        (pd / f).write_bytes((APP_DIR / "console" / "sample-block" / f).read_bytes())
    return build_done(pd)


def build_done(pd):
    rec = {"state": "done", "at": now(), "end": now(), "msg": ""}
    (pd / ".console").mkdir(exist_ok=True)
    wj(pd / ".console" / "step-export.json", rec)
    return 200, rec


SOLVES = {}  # part -> Popen of the console solve (a user-started engine run)
SOLVE_WATCH = {}  # part -> thread that writes the solve's final state after the engine exits


def _alive(d, k):
    p = d.get(k)
    return bool(p and p.poll() is None)


INCOMPLETE_ONLY = {"no bcs (rigid body motion)", "buckle needs loads"}  # engine check errors that mean "not finished", not "wrong"


def save_brief(part, body):
    """Edit the brief's process, required safety factor and extra analyses from Part details; other brief keys stay."""
    f = PARTS / part / "brief.json"
    brief = rj(f) if f.is_file() else None
    if not isinstance(brief, dict):
        return 404, {"error": "this part has no brief"}
    errors = {}
    if "process" in body:
        proc = body["process"]
        if not isinstance(proc, str) or len(proc) > 20000:
            errors["process"] = "Too long."
        elif proc.strip():
            brief["process"] = proc.strip()
        else:
            brief.pop("process", None)
    if "sf_required" in body:
        v = body["sf_required"]
        if v in (None, ""):
            brief.pop("sf_required", None)
        else:
            try:
                sf = float(v)
                if not (sf >= 1 and math.isfinite(sf)):
                    raise ValueError
                brief["sf_required"] = sf
            except (TypeError, ValueError):
                errors["sf_required"] = "Must be a number of at least 1."
    if "analyses" in body:
        an = body["analyses"]
        if not isinstance(an, list) or not all(a in ("fatigue", "modal", "buckle") for a in an):
            errors["analyses"] = "Choose from fatigue, modal and buckle."
        elif an:
            brief["analyses"] = list(dict.fromkeys(an))
        else:
            brief.pop("analyses", None)
    if errors:
        return 422, {"error": " ".join(errors.values()), "errors": errors}
    with LOCK:
        wj(f, brief)
    return 200, {"ok": True, "process": brief.get("process", ""), "sf_required": brief.get("sf_required"), "analyses": brief.get("analyses", [])}


def save_setup(part, body):
    """Check a setup with `engine.py check` (stdin, nothing written), then save it as setup.json unless check_only."""
    pd = PARTS / part
    S = body.get("setup")
    if not isinstance(S, dict) or len(json.dumps(S)) > 200000:
        return 400, {"error": "setup must be a JSON object under 200 kB"}
    if (bad := contract.formula_string(S)) is not None:  # the engine evaluates '=expr' strings: refused before the engine check runs
        return 422, {"errors": [f"string values starting with '=' are not allowed ({bad[:60]!r}); use numbers"]}
    for attempt in (1, 2):  # a check that times out because the PC is busy is no fault of the user: it runs once more before they are told
        try:
            r = subprocess.run([sys.executable, str(APP_DIR / "engine.py"), str(pd), "check"], cwd=APP_DIR, input=json.dumps(S),
                               capture_output=True, text=True, timeout=60)
            break
        except (OSError, subprocess.TimeoutExpired) as e:
            log("setup check could not run", part, repr(e))
            if isinstance(e, subprocess.TimeoutExpired) and attempt == 1: continue
            cause = "it did not finish in time because the PC is busy, for example with a solve" if isinstance(e, subprocess.TimeoutExpired) else f"the checker did not start ({e.strerror or type(e).__name__})"
            return 500, {"error": f"The setup check could not run: {cause}. Your edit is kept in this browser and is tried again; or change a value to retry."}
    if r.returncode:
        errs = [l[7:] for l in r.stdout.splitlines() if l.startswith("ERROR: ")] or [" | ".join((r.stdout + r.stderr).strip().splitlines()[-3:])[:300] or f"check failed (exit {r.returncode})"]
        # an unfinished setup (no supports yet, e.g. before the CAD exists) still saves; only a solve needs it complete
        if body.get("check_only") or not set(errs) <= INCOMPLETE_ONLY:
            return 422, {"errors": errs}
    if body.get("check_only"):
        return 200, {"ok": True, "saved": False}
    with LOCK:
        if _alive(SOLVES, part):
            return 409, {"error": "A solve is running for this part. Stop it first."}
        f = pd / "setup.json"
        (pd / ".console").mkdir(exist_ok=True)
        prev = rj(f) if f.is_file() else None
        had = own_results(pd) is not None  # the shown results were this part's before this edit
        if f.is_file():
            shutil.copyfile(f, pd / ".console" / "setup.prev.json")
        contract.stamp_check_basis(S, prev)  # a hand-calc target remembers the loads it was computed for
        wj(f, S)
        # suppressed items never reach setup.json; the console keeps them beside it so a reload still lists them
        ui, uf = body.get("ui"), pd / ".console" / "setup-ui.json"
        if isinstance(ui, dict) and len(json.dumps(ui)) <= 200000:
            wj(uf, {"setup": S, "ui": ui})
        elif uf.is_file():
            uf.unlink()
        append_log(pd, "Setup saved from the console", "console")
        # results on disk are for an older setup until the next done solve; probes are post-processing, so a probe-only change keeps them current
        solve_keys = lambda s: {k: v for k, v in s.items() if k != "probes"} if isinstance(s, dict) else s
        # the marker keeps the setup the results were solved with, so saving that setup back clears it
        mk = pd / ".console" / "setup-unsolved.json"
        old = rj(mk) if mk.is_file() else None
        base = old.get("solved") if isinstance(old, dict) else solve_keys(prev)
        own = had or bool(isinstance(old, dict) and old.get("own"))
        if ((pd / ".console" / "solve.json").is_file() or (had and results_mismatch(pd))) and base != solve_keys(S):
            wj(mk, {"at": now(), "solved": base, "own": own})
        elif old is not None and (base == solve_keys(S) if base is not None else not results_mismatch(pd)):
            mk.unlink(missing_ok=True)
        if isinstance(prev, dict) and prev.get("mesh") != S.get("mesh"):
            append_log(pd, "mesh settings changed from the console", "console")
    return 200, {"ok": True, "saved": True}


def log_rows(pd):
    try:
        return (pd / "log.jsonl").read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return []


QUEUE_EV = {contract.QUEUE_WAIT_MSG: "queue-wait", contract.QUEUE_TURN_MSG: "queue-turn"}


def queue_wait(pd, at):
    """Seconds a run started at `at` (ISO) waited in the engine queue behind another part's run: the engine logs
    "[queue] waiting ..." then "[queue] our turn" (log.jsonl, timestamped). 0 when it never waited."""
    try:
        t0, waited, turn = datetime.fromisoformat(at).timestamp(), False, None
        for raw in (pd / "log.jsonl").read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                e = json.loads(raw)
            except ValueError:
                continue
            if not isinstance(e, dict) or e.get("step") != "queue" or datetime.fromisoformat(e.get("t", "")).timestamp() < t0 - 1:
                continue
            ev = e.get("ev") or QUEUE_EV.get(str(e.get("msg", "")))  # a line stored before the ev field existed is read by its message
            if ev == "queue-wait": waited, turn = True, None
            elif ev == "queue-turn" and waited: turn = datetime.fromisoformat(e["t"]).timestamp()
        return max(0, round(turn - t0)) if turn else 0
    except (OSError, ValueError, TypeError):
        return 0


def drop_run_lines(pd, n0):
    """A run that ends as not used: the engine's own feed lines written after line n0 go (its mesh and results numbers are
    not this setup's). Console lines (the start, saves) stay."""
    rows = log_rows(pd)
    keep = rows[:n0]
    for raw in rows[n0:]:
        try:
            if json.loads(raw).get("step") == "console":
                keep.append(raw)
        except (ValueError, AttributeError):
            pass
    try:
        (pd / "log.jsonl").write_text("".join(r + "\n" for r in keep), encoding="utf-8")
    except OSError:
        pass


def run_lines_disagree(pd, n0):
    """True when a node count the engine logged after line n0 is not the node count stored in results.json for that level."""
    lv = (rj(pd / "results.json") or {}).get("levels") or {}
    for raw in log_rows(pd)[n0:]:
        try:
            m = re.match(r"\[(coarse|fine)\] (\d+) nodes", json.loads(raw).get("msg", ""))
        except (ValueError, AttributeError):
            continue
        if m and (lv.get(m[1]) or {}).get("nodes") not in (None, int(m[2])):
            return True
    return False


def results_line(pd):
    """One feed line with the stored result's own numbers (mesh sizes, peak stress, convergence, SF), so the feed and Details agree."""
    r = rj(pd / "results.json") or {}
    if not isinstance(r, dict):
        return ""
    lv, sf, out = r.get("levels") or {}, r.get("sf") or {}, []
    for k in ("coarse", "fine"):
        if (n := (lv.get(k) or {}).get("nodes")) is not None:
            out.append(f"{k} mesh {n:,} nodes")
    if isinstance(sf.get("stress_MPa"), (int, float)):
        out.append(f"verdict stress {sf['stress_MPa']:.4g} MPa")
    if isinstance(c := (r.get("change_pct") or {}).get("verdict", (r.get("change_pct") or {}).get("vm_max")), (int, float)):  # "verdict": judged with criteria.exclude
        out.append(f"coarse to fine {abs(c):.2g}%" + (" (converged)" if r.get("converged") else " (not converged)"))
    if isinstance(sf.get("value"), (int, float)):
        out.append(f"safety factor {sf['value']:.3g} (required {sf.get('required')})")
    return ("Stored results: " + ", ".join(out)) if out else ""


def start_solve(part, body):
    """Run the saved setup.json (full or coarse) in the background through jobs.py, the same path as the MCP submit_job.
    Status in .console/solve.json; a mesh-only build's in .console/meshrun.json (run_file)."""
    pd = PARTS / part
    mode = body.get("mode", "full")
    if mode not in ("full", "coarse", "mesh"):
        return 400, {"error": "mode must be full, coarse or mesh"}
    sj, so = run_file(pd, mode), pd / ".console" / "solve.out"
    cmd = [sys.executable, os.environ.get("SOLVE_ENGINE", str(APP_DIR / "jobs.py")), str(pd)] + ([] if mode == "full" else [mode])
    def work():
        nonlocal proc
        rc = proc.wait()
        # the engine's own build step timing out is the PC being busy, not the user's setup: the console runs it once more before it says so
        if rc == 2 and so.is_file() and TIMEOUT_RE.search(so.read_text(encoding="utf-8", errors="replace")):
            with LOCK:
                if (rj(sj, {}) or {}).get("state") == "stopped": return
                append_log(pd, "A step timed out because the PC was busy; running it once more", "console")
                drop_run_lines(pd, n0)
                (pd / ".mcp" / "progress.json").unlink(missing_ok=True)
                with open(so, "wb") as out:
                    proc = subprocess.Popen(cmd, cwd=APP_DIR, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, **oskit.new_group())
                SOLVES[part] = proc
            rc = proc.wait()
        lines = [l for l in so.read_text(encoding="utf-8", errors="replace").splitlines() if l.strip()] if so.is_file() else []
        # the engine's node-limit refusal (engine.py cap_check) carries its numbers as fields: they go to solve.json as code and limit, and the words keep the rest
        nl_ = node_limit("\n".join(lines))
        lines = [NODE_LIMIT_RE.sub("", l) for l in lines]
        # an engine crash (a traceback) is our bug, not the mesh or the user's geometry: say so
        bug = rc == 2 and any("unexpected failure" in l for l in lines)
        pre = {5: f"{contract.REFUSED} (invalid setup or over the mesh node limit): ", 2: ENGINE_BUG if bug else "Solver or mesher failed: ", 1: "Solved, but a check failed: "}.get(rc, f"The solver exited with code {rc}: ")
        # a result is this part's only when its loads are the saved setup's; otherwise the run is a failure, never Done
        off = (results_mismatch(pd) or material_mismatch(pd)) if rc in (0, 1) and mode != "mesh" else None  # a mesh-only run writes no result
        end_line = ""
        with LOCK:
            if (rj(sj, {}) or {}).get("state") == "stopped":
                return  # stop_solve already wrote the final status
            if off:  # the stored results are not this setup's: the run fails, and its feed lines go
                rc = 6
                msg = f"The run finished, but the stored results are not this setup's: {off}. Run the solve again."
                drop_run_lines(pd, n0)
            else:
                # a failed check is stated from the stored result in words; raw engine stdout (key=value, another run's numbers) never reaches the feed
                chk = check_fail_msg(rj(pd / "results.json"), solve_tol(pd)) if rc == 1 else ""  # every failed check, not only the SF
                msg = "" if rc == 0 else (chk if chk else TIMEOUT_MSG if rc == 2 and TIMEOUT_RE.search("\n".join(lines)) else pre + " | ".join(lines[-3:]))[:400]
                if c := (consistency(own_results(pd)) if mode != "mesh" else None):  # an untrusted result is not plain "Solved": the status and feed say why
                    msg = end_line = (f"Solved, but the result is inconsistent: verdict stress {c['verdict_mpa']:.4g} MPa vs results "
                                      f"{c['results_mpa']:.4g} MPa. Do not trust this verdict; check the setup and re-run.")
                if run_lines_disagree(pd, n0):  # the engine's progress numbers are not the stored result's: they go
                    drop_run_lines(pd, n0)
                if mode == "mesh":
                    mi = rj(pd / "fea" / "mesh" / "mesh.json") if rc == 0 else None
                    if isinstance(mi, dict):  # saved with the time it was built: the page reads it as "the built mesh" (bundle.mesh)
                        mqw = queue_wait(pd, rec["at"])  # the build time is the time since the run left the queue; the wait is its own number
                        wj(pd / ".console" / "mesh.json", {**mi, "at": now(), "took_s": max(1, round(time.time() - t0) - mqw), **({"queued_s": mqw} if mqw else {})})
                        msg = end_line = f"Mesh built: {mi.get('elements', 0):,} elements, {mi.get('nodes', 0):,} nodes. Nothing was solved."
                elif summ := results_line(pd):
                    append_log(pd, summ, "results")
            qw = queue_wait(pd, rec["at"])  # the queue wait is said apart from the run time, and kept out of the ETA ("took")
            res = {"state": "done" if rc in (0, 1) else "failed", "mode": mode, "at": rec["at"], "end": now(), "rc": rc, "msg": msg,
                   **(nl_ if rc == 5 else {}),  # the page reads code, never the words (fea-model.js nodeLimit)
                   **({"rejected": True} if rc == 5 else {}),  # exit 5: the setup was refused, so the saved setup is not a valid one (the tree marks it)
                   **({"queued_s": qw} if qw else {}),
                   "took": {**rec["took"], **({mode: max(1, round(time.time() - t0) - qw)} if rc in (0, 1) else {})}}
            wj(sj, res)  # a solve's own record, or a mesh build's own record: the two never share a file
            if res["state"] == "done" and mode != "mesh":
                (pd / ".console" / "setup-unsolved.json").unlink(missing_ok=True)
            append_log(pd, end_line or res["msg"] or "solve finished", "console")
    with LOCK:
        if mode == "mesh" and isinstance(body.get("mesh"), dict):
            # Build mesh with mesh-only settings (e.g. while a bolt/load draft is unfinished): merge mesh-relevant keys without saving incomplete bcs/loads/connections
            msz = body["mesh"].get("size_mm")
            if not (isinstance(msz, (int, float)) and not isinstance(msz, bool) and msz > 0):
                return 422, {"errors": ["Element size must be > 0"]}
            base_su = rj(pd / "setup.json") if (pd / "setup.json").is_file() else {}
            if not isinstance(base_su, dict): base_su = {}
            merged = {**base_su}
            merged.setdefault("analysis", "static")
            for k_ in ("mesh", "material", "mating_parts", "shell", "regions"):
                if k_ in body and body[k_] is not None:
                    merged[k_] = body[k_]
            if not isinstance(merged.get("material"), dict):
                merged["material"] = {"name": "Structural Steel", "E_MPa": 200000, "nu": 0.3, "yield_MPa": 250, "density_t_mm3": 7.85e-9}
            if not (pd / "setup.json").is_file() or merged != base_su:
                wj(pd / "setup.json", merged)
        if not (pd / "setup.json").is_file():
            append_log(pd, "Solve not started: this part has no saved setup yet", "console")
            return 409, {"error": "This part has no saved setup yet. Save a setup first."}
        mj_live = mcp_job(pd)
        if _alive(SOLVES, part) or (mj_live and mj_live[0] in ("queued", "running")):
            append_log(pd, "Solve not started: a solve is already running for this part", "console")
            return 409, {"error": "A solve is already running for this part."}
        prior = rj(sj, {}) or {}
        if why := resolve_blocked(pd, prior) or (resolve_blocked(pd, rj(run_file(pd, "full"), {}) or {}) if mode == "mesh" else None):
            append_log(pd, f"Solve not started: {why}", "console")
            return 409, {"error": why}
        (pd / ".console").mkdir(exist_ok=True)
        prior_mesh_took = (rj(run_file(pd, "mesh"), {}) or {}).get("took") if mode != "mesh" else None
        prior_full_took = (rj(run_file(pd, "full"), {}) or {}).get("took") if mode == "mesh" else None
        (pd / ".mcp" / "progress.json").unlink(missing_ok=True)  # the last run's state write is not this run's proof that its worker answered (worker_answered)
        if mode != "mesh": run_file(pd, "mesh").unlink(missing_ok=True)  # a later solve never shows an earlier mesh build's line
        if (pd / "inputs" / "part.step").is_file() and not (pd / "cad" / "part.py").is_file():  # an uploaded STEP part's CAD source is the stub: the engine refuses a run without it (exit 5)
            (pd / "cad").mkdir(exist_ok=True)
            (pd / "cad" / "part.py").write_text(STEP_STUB)
        # took: seconds of the last finished solve per mode, the time estimate for the next one (mesh duration kept in solve.json across meshrun unlinks)
        took0 = {**(prior_full_took or {}), **(prior_mesh_took or {}), **(prior.get("took") or {})}
        rec = {"state": "running", "mode": mode, "at": now(), "took": took0}
        t0 = time.time()
        n0 = len(log_rows(pd))  # the engine's feed lines start after this line
        try:
            with open(so, "wb") as out:
                proc = subprocess.Popen(cmd, cwd=APP_DIR, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, **oskit.new_group())
        except OSError as e:
            log("solver could not start", part, repr(e))
            msg = "The solver could not start; try again."
            wj(sj, {**rec, "state": "failed", "end": now(), "msg": msg})
            return 500, {"error": msg}
        SOLVES[part] = proc
        SOLVE_WATCH[part] = threading.Thread(target=work, daemon=True)
        SOLVE_WATCH[part].start()
        wj(sj, rec)  # written only once the engine and its watcher exist, so solve_state never sees "running" with neither (a bundle GET between Popen and here)
        append_log(pd, f"{'mesh build' if mode == 'mesh' else 'solve'} started from the console{'' if mode == 'mesh' else f' ({mode})'}, engine {engine_name()}", "console")
    return 200, rec


def material_library():
    """The materials.py library as a list for the console picker: key (the name a setup resolves), family (the longest alias: "Aluminum 6061-T6", "Structural Steel (A36)"; the key when none), the numbers, and the Z strength of printed ones."""
    if str(APP_DIR) not in sys.path: sys.path.append(str(APP_DIR))
    import materials
    return [{"key": k, "name": v["name"], "family": max((*v.get("aliases", ()), k), key=len), "E_MPa": v["E_MPa"], "nu": v["nu"], "yield_MPa": v["yield_MPa"], "Sut_MPa": v["Sut_MPa"],
             "density_t_mm3": v["density_t_mm3"], "z_strength_MPa": v.get("z_strength_MPa"), "verified": v["verified"]}
            for k, v in materials.MATERIALS.items()]


def material_keys(brief, setup):
    """{"brief": key, "setup": key}: the material library key (materials.resolve) each name stands for, None when unknown."""
    if str(APP_DIR) not in sys.path: sys.path.append(str(APP_DIR))
    import materials
    name = lambda m: m.get("name") if isinstance(m, dict) else m
    mat = lambda d: name(d.get("material")) if isinstance(d, dict) else None
    return {"brief": materials.resolve(mat(brief)), "setup": materials.resolve(mat(setup))}


def restore_prev(pd):
    """A stopped job that wrote no result puts back the result launch() set aside and the pictures the engine set aside
    (jobs.keep_prev, the same path as a refused run), so the kept result is whole. True when it did."""
    if str(APP_DIR) not in sys.path: sys.path.append(str(APP_DIR))
    import jobs  # stdlib only at import; main() is guarded
    # the stop wins. launch() set the earlier result aside, so a results.json here is the stopped run's own (a stop just after
    # the engine wrote it, while the run was still checking): it goes with its pictures, never shown as a finished or previous result
    if (pd / "results.json").is_file():
        (pd / "results.json").unlink()
        shutil.rmtree(pd / "pics", ignore_errors=True)  # the engine set the earlier pictures aside (.mcp/prev-pics) before it wrote these
    kept = jobs.keep_prev(pd)
    if kept: jobs.restore_solved(pd)  # the setup the kept result came from, not the stopped run's
    return kept


def stop_mcp_job(pd):
    """Stop Job on a job the agent submitted (submit_job, optimize_topology, solve_frame). That job runs in the MCP server's
    own process, so it is asked to stop through .mcp/cancel (jobs.py watches it and kills its own process group); the
    stopped state is written here at once, as cancel_job does. None when no MCP job is queued or running."""
    mj = mcp_job(pd)
    if not mj or mj[0] not in ("queued", "running"):
        return None
    m = pd / ".mcp"
    wj(m / "job.json", {**rj(m / "job.json"), "stopped": True, "stopped_by": "console", "stopped_at": now()})
    (m / "cancel").write_text(now())
    kept = restore_prev(pd)
    append_log(pd, "job stopped by user (Stop job)" + ("; the previous result is kept" if kept else ""), "console")
    return {"stopped": True, "kept_previous": kept}


def stop_solve(part, body):
    pd = PARTS / part
    with LOCK:
        p = SOLVES.get(part)
        watch_alive = SOLVE_WATCH.get(part, threading.Thread()).is_alive()
        if not ((p and p.poll() is None) or watch_alive):
            r = stop_mcp_job(pd)
            return (200, r) if r else (409, {"error": "No solve is running for this part."})
        sj = run_file(pd, "mesh" if mesh_run_live(pd) else "full")  # the record of the run that is running
        wj(sj, {**(rj(sj, {}) or {}), "state": "stopped", "end": now(), "msg": "Stopped by you."})  # before the kill, so the watcher keeps it (also stops a retry between attempts)
        if p and p.poll() is None:
            oskit.kill_tree(p.pid)  # kills the job's whole tree: the solver, the mesher and a job waiting in the engine queue (which frees the queue)
        append_log(pd, "solve stopped by user", "console")
    return 200, {"stopped": True}


def solve_refused(part, body):
    """A Solve the page refused before sending it (no 3D model, a gap in the setup, a running solve): the reason goes to the Activity log
    so a click that starts nothing is never silent. The reason is the page's own text, cut to one line."""
    why = body.get("reason") if isinstance(body, dict) else None
    if not isinstance(why, str) or not why.strip():
        return 400, {"error": "reason is required"}
    append_log(PARTS / part, f"Solve not started: {' '.join(why.split())[:300]}", "console")
    return 200, {"logged": True}


# ---------- HTTP ----------
class H(BaseHTTPRequestHandler):
    server_version = "LoopConsole/1"

    def log_message(self, fmt, *a):
        log(self.client_address[0], fmt % a)

    def send(self, code, body=b"", ctype="application/json", headers=(), length=None):
        """One response; length is the Content-Length of a body the caller streams itself after this (serve_part_file)."""
        if not isinstance(body, bytes):
            body = json.dumps(json_safe(body), allow_nan=False).encode()  # NaN/Infinity is not JSON: browsers would refuse the whole body
        self.sent = True
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body) if length is None else length))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in headers:
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def route(self, method):
        u = urlparse(self.path)
        path = u.path
        # a web page the user has open must not drive this server: only this PC's own name is accepted, on every method
        if not oskit.local_request_ok(self.headers.get("Host"), self.headers.get("Origin"), self.server.server_address[1]):
            return self.send(403, {"error": "this server answers only requests addressed to localhost"})
        if path == "/favicon.ico" and method == "GET":
            return self.send(200, FAVICON, "image/svg+xml")
        if path == "/healthz" and method == "GET":
            return self.send(200, {"ok": True})
        if method == "OPTIONS":  # nothing here is cross-origin
            return self.send(405, {"error": "method not allowed"})
        if method == "GET":
            if path == "/api/parts":
                return self.send(200, summaries())
            if path == "/api/materials":  # the picker's list: the materials.py library, the same one list_materials serves
                return self.send(200, material_library())
            if path == "/api/version":  # this build, and the newest published one (null when offline)
                return self.send(200, {"version": contract.version(), "latest": latest_version()})
            if path == "/api/ai":  # what the pages hand to the user's own AI: the local MCP address and when that AI last called
                manifest = str(APP_DIR / "pixi.toml")  # the real app folder, so the desktop command needs no placeholder
                return self.send(200, {"url": MCP_URL, "last_request": ai_last_request(), "stdio_cmd": f'pixi run --manifest-path "{manifest}" mcp-stdio'})
            if m := re.fullmatch(r"/api/parts/([^/]+)", path):
                pd = self.part(m.group(1))
                with read_memo(): return pd and self.send(200, {**bundle(pd), "archived": (pd / ".console" / "archived").exists()})
            if m := re.fullmatch(r"/api/parts/([^/]+)/log", path):
                pd = self.part(m.group(1))
                try:
                    since = max(0, int(parse_qs(u.query).get("since", ["0"])[0]))
                except ValueError:
                    since = 0
                return pd and self.send(200, read_log(pd, since))
            if m := re.fullmatch(r"/api/parts/([^/]+)/deliverable\.zip", path):
                pd = self.part(m.group(1))
                return pd and self.send(200, deliverable(pd), "application/zip",
                                        [("Content-Disposition", f'attachment; filename="{zip_name(pd)}"')])
            if m := re.fullmatch(r"/parts/([^/]+)/files/(.+)", path):
                return self.serve_part_file(m.group(1), unquote(m.group(2)))
            # only a plain file name directly inside static/: no slash, backslash, drive, UNC or dot-dot can get through on Windows
            name = {"/": "index.html"}.get(path, path[1:])
            if STATIC_NAME_RE.fullmatch(name) and (f := (STATIC / name).resolve()).parent == STATIC.resolve() and f.is_file():
                return self.send(200, f.read_bytes(), TYPES.get(f.suffix, "application/octet-stream"))
            if not path.startswith(("/api/", "/parts/")):  # a page URL that misses gets the branded page with a way back
                return self.send(404, (STATIC / "404.html").read_bytes(), TYPES[".html"])
            return self.send(404, {"error": "not found"})
        # POST
        if path == "/api/update":  # the update banner's button: moves this checkout to the newest release (update_now)
            return self.send(*update_now())
        if path == "/api/parts":
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = -1
            ct = self.headers.get("Content-Type", "")
            if n < 0:  # a negative length would make rfile.read read past MAX_BODY
                return self.send(400, {"errors": {"_": "Bad request."}})
            if n > MAX_BODY:
                return self.send(413, {"errors": {"_": "Upload too large."}})
            if not ct.startswith("multipart/form-data"):
                return self.send(400, {"errors": {"_": "multipart/form-data expected."}})
            fields, files = parse_multipart(ct, self.rfile.read(n))
            code, obj = create_part(fields, files)
            return self.send(code, obj)
        if m := re.fullmatch(r"/api/parts/([^/]+)/answers/([^/]+)", path):
            pd = self.part(m.group(1))
            if not pd:
                return
            if not QID_RE.match(m.group(2)):
                return self.send(404, {"error": "no such question"})
            body = self.json_body()
            return body is not None and self.send(*add_answer(pd.name, m.group(2), body))
        if m := re.fullmatch(r"/api/parts/([^/]+)/notes", path):
            pd = self.part(m.group(1))
            body = self.json_body() if pd else None
            return body is not None and self.send(*add_note(pd.name, body))
        if m := re.fullmatch(r"/api/parts/([^/]+)/notes/([^/]+)/withdraw", path):
            pd = self.part(m.group(1))
            return pd and self.send(*withdraw_note(pd.name, m.group(2)))
        if m := re.fullmatch(r"/api/parts/([^/]+)/archive", path):
            pd = self.part(m.group(1))
            body = self.json_body() if pd else None
            return body is not None and self.send(*set_archived(pd.name, body.get("archived", True) is not False))
        if m := re.fullmatch(r"/api/parts/([^/]+)/export-step", path):
            pd = self.part(m.group(1))
            body = self.json_body() if pd else None
            return body is not None and self.send(*export_step(pd.name))
        if m := re.fullmatch(r"/api/parts/([^/]+)/step", path):  # raw STEP bytes
            pd = self.part(m.group(1))
            if not pd:
                return
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n <= MAX_UPLOAD:
                return self.send(413, {"error": "Choose a STEP file of 50 MB or less."})
            return self.send(*upload_step(pd.name, self.rfile.read(n), parse_qs(u.query).get("block", [""])[0]))
        if m := re.fullmatch(r"/api/parts/([^/]+)/mating/([^/]+)", path):  # raw STEP bytes of one mating part
            pd = self.part(m.group(1))
            if not pd:
                return
            n = int(self.headers.get("Content-Length") or 0)
            if not 0 < n <= MAX_UPLOAD:
                return self.send(413, {"error": "Choose a STEP file of 50 MB or less."})
            return self.send(*upload_mating(pd.name, unquote(m.group(2)), self.rfile.read(n)))
        if m := re.fullmatch(r"/api/parts/([^/]+)/brief", path):
            pd = self.part(m.group(1))
            body = self.json_body() if pd else None
            if body is None:
                return
            return self.send(*save_brief(pd.name, body))
        if m :=re.fullmatch(r"/api/parts/([^/]+)/(setup|solve|solve/stop|solve/refused)", path):
            pd = self.part(m.group(1))
            body = self.json_body() if pd else None
            if body is None:
                return
            return self.send(*{"setup": save_setup, "solve": start_solve, "solve/stop": stop_solve, "solve/refused": solve_refused}[m.group(2)](pd.name, body))
        return self.send(404, {"error": "not found"})

    def part(self, name):
        pd = PARTS / name
        if PART_RE.match(name) and pd.is_dir():
            return pd
        self.send(404, {"error": "no such part"})

    def json_body(self, limit=1_000_000):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > limit or n < 0:
                raise ValueError
            body = json.loads(self.rfile.read(n) or b"{}")
            if not isinstance(body, dict):
                raise ValueError
            return body
        except ValueError:
            self.send(400, {"error": "bad JSON body"})

    def serve_part_file(self, part, rel):
        pd = self.part(part)
        if not pd:
            return
        if not FILE_RE.match(rel):
            return self.send(403, {"error": "forbidden"})
        f = (pd / rel).resolve()
        if not f.is_relative_to(pd.resolve()):
            return self.send(403, {"error": "forbidden"})
        if not f.is_file() and rel.startswith("pics/") and "/" not in rel[5:] and set_aside(pd) is not None:
            f = pd / ".mcp" / "prev-pics" / rel[5:]  # the set-aside result's pictures while its rerun runs
        try:
            fh = f.open("rb")  # streamed in chunks, never read whole: a 14 MB viz file read in one piece failed (ENOMEM, a 500) while a solve held the memory
        except (FileNotFoundError, IsADirectoryError, PermissionError):
            return self.send(404, {"error": "not found"})
        with fh:
            self.send(200, b"", TYPES.get(f.suffix, "application/octet-stream"), (), os.fstat(fh.fileno()).st_size)
            if self.command != "HEAD":
                shutil.copyfileobj(fh, self.wfile, 1 << 16)

    def do_GET(self):
        self.guard("GET")

    do_HEAD = do_GET

    def do_POST(self):
        self.guard("POST")

    def do_OPTIONS(self):
        self.guard("OPTIONS")

    def guard(self, method):
        self.sent = False
        try:
            self.route(method)
        except Exception as e:  # noqa: BLE001
            log("error", self.path, repr(e))
            if self.sent:  # the response had started: a second one would corrupt the stream, so the connection just ends
                self.close_connection = True
                return
            # out of memory (a solve holding the RAM) is a passing state, not a server fault: 503 with a reason and a retry time
            short = isinstance(e, MemoryError) or getattr(e, "errno", None) == errno.ENOMEM
            try:
                if short:
                    self.send(503, {"error": "This PC is short of memory while a solve runs. Try again in a few seconds."}, headers=[("Retry-After", "5")])
                else:
                    self.send(500, {"error": "server error"})
            except OSError:
                pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128   # a page load asks for many files at once; the default backlog of 5 refuses some


def main():
    srv = Server((HOST, PORT), H)
    log(f"Ratchet Console on http://{HOST}:{PORT}  parts={PARTS}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
