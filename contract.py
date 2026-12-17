"""The strings and limits that more than one program must agree on: the queue markers that job_status and the console read from
solve.out, the wording of a refusal before any solve (exit 5), and the wall-clock run limit with its kill path (exit 2).
engine.py, topo.py, jobs.py, mcp_server.py and console/server.py all import this one module, so none keeps its own copy."""
import json, os, shutil, subprocess, threading, time
from pathlib import Path

ENV_KEYS = ("PORT", "MCP_PORT", "RATCHET_HOME", "RATCHET_CCX", "RUN_TIME_LIMIT_MIN")  # the only settings a .env file may set; other keys (PARTS_DIR, HOST, ...) never leak in


def load_env_file(path):
    """Sets the ENV_KEYS a .env file at path names, unless the environment already sets them (the environment wins)."""
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        value = value.strip().strip("\"'")
        if value and key.strip() in ENV_KEYS:
            os.environ.setdefault(key.strip(), value)


# Every program imports this module before it reads a setting, so `pixi run start`, the stdio MCP server (python mcp_server.py --stdio,
# started by the AI client), the console, jobs and the engine all see the same .env: one parts folder, one ccx, one run limit.
load_env_file(Path(__file__).resolve().parent / ".env")


def data_home():
    """The local app's data folder: RATCHET_HOME, else ~/RatchetDesign."""
    return Path(os.environ.get("RATCHET_HOME") or Path.home() / "RatchetDesign")


def parts_dir():
    """Where parts live: PARTS_DIR (tests and custom setups), else <data home>/parts."""
    return Path(os.environ.get("PARTS_DIR") or data_home() / "parts")


def ccx_exe():
    """The CalculiX program engine.py and topo.py run: RATCHET_CCX, else the user's own MKL build (solver/windows-mkl/build.py
    puts it in <RATCHET_SOLVER_DIR or data home/solver>/ccx-mkl) if it exists, else ccx on PATH (the conda-forge build under pixi)."""
    if os.environ.get("RATCHET_CCX"):
        return os.environ["RATCHET_CCX"]
    mkl = Path(os.environ.get("RATCHET_SOLVER_DIR") or data_home() / "solver") / "ccx-mkl" / ("ccx.exe" if os.name == "nt" else "ccx")
    # ccx on PATH as a full path: gmsh.initialize() (run in-process for shell meshes) truncates the process's real PATH on
    # Windows while os.environ keeps it, so CreateProcess could no longer find a bare "ccx" under a long PATH
    return str(mkl) if mkl.is_file() else (shutil.which("ccx") or "ccx")


def version():
    """The app version, read from pixi.toml ([workspace] version) so there is one place to bump it."""
    import tomllib
    try:
        return tomllib.loads((Path(__file__).resolve().parent / "pixi.toml").read_text(encoding="utf-8"))["workspace"]["version"]
    except (OSError, KeyError, ValueError):
        return "0.0.0"


QUEUE_MARK = "[queue]"  # the stdout prefix of a queue line that a run prints (engine.py log, topo.py, jobs.py) and job_status reads
QUEUE_WAIT_MSG = "waiting for another part's run to finish"  # the message of the queue line a run writes while it waits (log.jsonl and stdout)
QUEUE_TURN_MSG = "our turn, starting"  # the message once a run holds the queue
QUEUE_WAIT = f"{QUEUE_MARK} waiting"  # the start of that stdout line, which job_status and the console read
QUEUE_TURN = f"{QUEUE_MARK} our turn"
REFUSED = "Run refused before any solve"  # the lead of a refusal (exit 5) before anything solved; the cause is appended after it
REFUSED_LATE = "Run refused"  # the lead of an exit 5 from a later script of a chained job: an earlier script solved, so it does not say "before any solve"
CHAINS = {"topology": ("topo", "recon", "engine", "dfm", "export"), "frame": ("frame",)}  # the only multi-script runs: a whitelist of script names (<name>.py), never taken from a caller; jobs.py runs them in order
EXTRA_ANALYSES = {"modal": ("modes", 6), "buckle": ("buckle", 3)}  # the brief's Analyses checkboxes a full solve also runs, each with its setup key and mode count (jobs.extra_analyses)
EXTRA_MARK = ".from-brief"  # marker file in analyses/<name>/ jobs.py writes when it runs the analysis because brief.analyses ticks it: only a marked folder is hidden or removed when its checkbox is unticked
PROGRESS_PHASES = ("mesh", "solve", "results", "extra", "dfm", "export", "optimize", "done", "failed")  # the phase names of .mcp/progress.json (P1)
_PROGRESS_LOCK = threading.Lock()


def write_progress(pd, pct, label, phase, step=0, steps=0, reset=False):
    """P1: writes <pd>/.mcp/progress.json atomically (tmp file + os.replace). pct is an int 0-100 and never drops within one job: a
    non-final write keeps the larger of the file's pct and pct, capped at 99 (100 is the 'done' write). pct None keeps the file's pct
    (a 'failed' write). started is kept from the file, so reset=True (jobs.py, at job start) starts a new job at pct 0."""
    assert phase in PROGRESS_PHASES, phase
    f = Path(pd) / ".mcp" / "progress.json"
    with _PROGRESS_LOCK:
        try: old = {} if reset else json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError): old = {}
        now = time.time(); prev = int(old.get("pct") or 0)
        pct = prev if pct is None else int(round(pct))
        if phase not in ("done", "failed"): pct = min(max(pct, prev), 99)
        d = {"pct": max(0, min(pct, 100)), "label": label, "phase": phase, "step": int(step), "steps": int(steps),
             "started": old.get("started", now), "updated": now}
        f.parent.mkdir(parents=True, exist_ok=True); tmp = f.with_name("progress.tmp")
        tmp.write_text(json.dumps(d), encoding="utf-8")
        for _ in range(10):  # a reader (the console) may hold the file for a moment on Windows
            try: os.replace(tmp, f); break
            except PermissionError: time.sleep(0.05)

# the wall-clock limit of one run once it holds the queue (console/server.py RUN_LIMIT_MIN reads the same env): one slow
# solve (a contact/bolt model in hundreds of increments) cannot hold the one-run queue, and every other user's run, for hours
RUN_LIMIT_S = 60 * float(os.environ.get("RUN_TIME_LIMIT_MIN") or 60)


def refusal(pd):
    """The lead of an exit 5 of the job on part folder pd. jobs.py marks the script a chained job is in (.mcp/stage; cleared at each
    submit, and a single engine run writes none): past the chain's first script, something solved before the refusal."""
    try: stage = (pd / ".mcp" / "stage").read_text(encoding="utf-8").strip()
    except OSError: stage = ""
    return REFUSED_LATE if stage and all(stage != c[0] for c in CHAINS.values()) else REFUSED


class RunLimitHit(Exception):
    """The process was killed at the run time limit. The caller says so with exit 2."""


def wait_limited(proc, t0, on_tick=None):
    """Waits for a Popen child that holds the queue since t0 (time.time()). Every poll (at most 60 s) on_tick() runs; past RUN_LIMIT_S
    since t0 the child is killed, reaped, and RunLimitHit is raised. Returns (stdout, stderr) when the child exits first."""
    while True:
        try: return proc.communicate(timeout=max(1, min(60, t0 + RUN_LIMIT_S - time.time())))
        except subprocess.TimeoutExpired:
            if time.time() - t0 >= RUN_LIMIT_S:
                proc.kill(); proc.communicate()
                raise RunLimitHit()
            if on_tick: on_tick()


def splice_report(p, tag, txt, fix=None):
    """Puts txt in the <!-- tag:begin --> ... <!-- tag:end --> block of the report file p (UTF-8): replaces the block when both markers are
    there (the end marker after the begin marker), else appends it after a blank line. fix(old) may edit the rest of the report first.
    The file is replaced in one step (temp file + os.replace), so a reader never sees half a report. Every script's report block goes through here."""
    import tempfile
    b, e = f"<!-- {tag}:begin -->", f"<!-- {tag}:end -->"
    try: old = Path(p).read_text(encoding="utf-8")
    except FileNotFoundError: old = ""
    if fix: old = fix(old)
    blk = f"{b}\n{txt}\n{e}\n"
    bi = old.find(b); ei = old.find(e, bi + len(b)) if bi >= 0 else -1
    new = old[:bi] + blk + old[ei + len(e):].lstrip("\n") if bi >= 0 and ei >= 0 else (old.rstrip() + "\n\n" if old.strip() else "") + blk
    fd, tmp = tempfile.mkstemp(prefix=".report-", dir=os.path.dirname(os.path.abspath(p)) or ".")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f: f.write(new)
        os.replace(tmp, p)
    except BaseException:
        try: os.unlink(tmp)
        except OSError: pass
        raise


def formula_string(x):
    """The first string in a setup (any depth) that starts with '=', else None. The engine evaluates '=expr' strings, so a setup that
    comes from outside (console save_setup, MCP submit_job) must not carry one; both call this before the engine's own check runs."""
    if isinstance(x, str): return x if x.startswith("=") else None
    for v in (x.values() if isinstance(x, dict) else x if isinstance(x, list) else ()):
        if (bad := formula_string(v)) is not None: return bad
    return None


def check_basis(setup):
    """The setup values a hand-calc check target depends on: loads, load steps, supports, regions and the stiffness of the material.
    A check carries the basis its target was computed for; when the setup's basis differs, the target is out of date (judge_check)."""
    m = (setup or {}).get("material") or {}
    return {
        "loads": (setup or {}).get("loads") or [],
        "steps": (setup or {}).get("steps") or [],
        "bcs": (setup or {}).get("bcs") or [],
        "regions": (setup or {}).get("regions") or {},
        "material": {k: m.get(k) for k in ("E_MPa", "nu")},
    }


def _load_factor(old, new):
    """k > 0 when every load of `new` is the load of `old` with its vector multiplied by the same positive k (nothing else changed), else None.
    Reversed loads (k < 0) are not scaled: unsigned probes (vm_max, umag) cannot scale by a negative factor and asymmetric contacts/bearing change."""
    if not (isinstance(old, list) and isinstance(new, list) and len(old) == len(new) and old): return None
    k = None
    for a, b in zip(old, new):
        if not (isinstance(a, dict) and isinstance(b, dict)) or {x: y for x, y in a.items() if x != "vector"} != {x: y for x, y in b.items() if x != "vector"}: return None
        va, vb = a.get("vector"), b.get("vector")
        if not (isinstance(va, list) and isinstance(vb, list) and len(va) == len(vb)): return None
        for x, y in zip(va, vb):
            if not (isinstance(x, (int, float)) and isinstance(y, (int, float))): return None
            if x == 0 or y == 0:
                if x != y: return None
                continue
            if k is None: k = y / x
            elif abs(y / x - k) > 1e-9 * max(1.0, abs(k)): return None
    return k if k and k > 0 else None


def judge_check(check, setup):
    """(target, state) for one hand-calc check against the setup now. state: 'current' (no basis, or the basis still holds), 'recomputed'
    (the target follows the load: the check says it scales with it, check["scales"] == "load", and the loads changed by one positive factor) or
    'not_comparable' (the setup changed since the hand calculation and the app does not know the formula: never a Fail)."""
    b, now = check.get("basis"), check_basis(setup)
    if not isinstance(b, dict) or b == now: return check["target"], "current"
    if check.get("scales") == "load" and b.get("bcs") == now["bcs"] and b.get("material") == now["material"] and (b.get("regions") or {}) == now["regions"] and (b.get("steps") or []) == now["steps"]:
        k = _load_factor(b.get("loads"), now["loads"])
        if k: return check["target"] * k, "recomputed"
    return check["target"], "not_comparable"


def stamp_check_basis(new, prev):
    """Give each check of the setup `new` that has no basis the basis of the setup it was saved over (`prev`), so a later change of
    the loads is seen. A first save has no earlier setup and stamps nothing."""
    if isinstance(new, dict) and isinstance(prev, dict):
        for c in new.get("checks") or []:
            if isinstance(c, dict) and "basis" not in c and any(c.get("probe") == p.get("probe") and c.get("target") == p.get("target") for p in prev.get("checks") or [] if isinstance(p, dict)):
                c["basis"] = check_basis(prev)
    return new
