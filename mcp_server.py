"""Local MCP server for the FEA engine (mcp 2.x MCPServer). Run from the repository folder: python mcp_server.py (streamable HTTP on 127.0.0.1:8081/mcp) or python mcp_server.py --stdio
Tools: get_workflow, status, get_setup, create_upload, import_step, add_mating_part, inspect_part, submit_job, optimize_topology, check_dfm, export_part, manufacturing_options,
job_status, job_results, list_parts, cancel_job, and the Questions flow (ask_question, record_answer, get_answers, get_notes, reply_to_note, set_status), show_concepts (concept sketches). Upload routes: GET/PUT/POST /u/<ticket> (the CAD bridge PUTs to them).
There is no AI on this server: the user's own AI client drives these tools. The user answers Questions in the AI chat (record_answer stores the answer); the console shows them read-only.
One user, one PC: there are no accounts and no sign-in. The HTTP server binds loopback only and refuses a foreign Host or Origin header (DNS-rebinding protection).
Parts are the console's (console/server.py), so the web viewer shows the same parts. Env: MCP_PORT (8081), PARTS_DIR, CONSOLE_PORT (8080, viewer links)."""
import asyncio, functools, hashlib, html, json, os, re, secrets, shutil, subprocess, sys, threading, time
from datetime import datetime
from pathlib import Path

import xml.etree.ElementTree as ET

import psutil
try:
    import resvg_py
except ImportError:
    resvg_py = None

HERE =Path(__file__).resolve().parent
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE / "console"))
import contract, dfm, materials, oskit, referrals
import server as console  # part_dirs, PARTS, MAX_UPLOAD, wj/rj (has a __main__ guard)
from mcp.server.mcpserver import Image, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, Response

HOST = "127.0.0.1"  # loopback only: the server has no sign-in, so nothing else may reach it
PORT = int(os.environ.get("MCP_PORT", "8081"))
BASE = f"http://{HOST}:{PORT}"
CONSOLE_URL = (os.environ.get("CONSOLE_URL") or f"http://{HOST}:{os.environ.get('CONSOLE_PORT') or os.environ.get('PORT') or '8080'}").rstrip("/")  # ratchet.py passes CONSOLE_URL; the stdio server takes the console's PORT (.env, via contract)
PART_RE, MAX_UPLOAD = console.PART_RE, console.MAX_UPLOAD
TICKET_TTL = 3600
ALLOWED_HOSTS = [f"127.0.0.1:{PORT}", f"localhost:{PORT}", f"[::1]:{PORT}"]
ALLOWED_ORIGINS = [f"http://{h}" for h in ALLOWED_HOSTS]
MATE_RE, MAX_MATING = re.compile(r"^[A-Z][A-Z0-9_]{0,23}$"), 5  # a Mating Part's name is also its file name inputs/<NAME>.step
EXPORT_TARGETS = ("neutral", "fusion", "onshape", "solidworks", "freecad")  # keep equal to export.TARGETS (test_mcp checks; export.py reads sys.argv at import, so no import)
TOPO_KEYS = {"volume_fraction", "keep", "filter_mm", "er", "max_iter", "penalty", "xmin", "cyclic", "extrude", "mirror"}
STAGE_RC1 = {"topo": "topology stopped at max_iter without converging (the layout is not settled; nothing was rebuilt)", "engine": "the confirming solve failed a check, the safety factor or convergence of the rebuilt part; DFM and export still ran on the rebuilt part (see the dfm lines and export_part)",
             "dfm": "the rebuilt part violates a DFM Hard Rule (dfm.json lists them), or the DFM tool failed (run check_dfm again); the confirming solve ran and its results are kept",
             "export": "an exported file does not match the analysed volume (a warning: the files are written and export/check.json names the file), or the export tool failed (run export_part again); the optimised part and its results are kept"}
RC_MEANING = {0: "passed", 1: "finished, but a check, the safety factor or convergence failed (results exist)", 2: "tool failure (CAD script, gmsh, ccx or parsing)",
              5: "invalid setup.json or missing cad/part.py (fix the setup and submit again)"}
DISCLAIMER = "Not a certified analysis. Check convergence and singularities (stress at point loads and sharp supports grows with mesh refinement) before relying on it."
DISCLAIMERS = {"modal": "Not a certified analysis. Check that the frequencies converged between mesh levels and that the supports are as stiff as the real mounting (a softer mount lowers every frequency) before relying on it.",
               "buckle": "Not a certified analysis. Check that the buckling factors converged between mesh levels; a linear buckling factor ignores imperfections and plasticity, so the real collapse load is lower."}  # a run with no stress output gets no stress-singularity caveat

WORKFLOW = """Workflow for a finite-element analysis of one uploaded part. Units: mm, N, MPa, tonne/mm3 (steel density 7.85e-9), time not used.
1. get_workflow (this text plus the setup.json reference).
2. If the STEP file is on this PC, call import_step(path): it makes the part from that file and returns the part_id. Otherwise create_upload(name): give the user the upload_page link (a browser drop zone) or, if you have a shell, run `curl -T part.step <put_url>`. The user only drops a STEP file and says "done". If the user already made the part in the console (their prompt names a part_id), call create_upload(part_id=...) instead: it returns the brief they typed (use it, ask only for what it lacks) and, until the part has its STEP file, the upload links. status shows the app version and the engine queue.
3. inspect_part(part_id): bounding box, volume and every CAD face with id, type, area, area centroid and normal (a cylinder adds its diameter, axis point and arc: place a cylinder region on its axis, not on the area centroid), plus a picture with face ids. Use it to see which faces are the supports and the loaded faces.
4. Ask the user for what you do not know: material, where the part is held, where and how large the loads are. Never invent loads or supports.
   Put each decision on record with ask_question(part_id, text, options, gate): one decision per Question, with a recommended option and a one-line why; add "change" to the options when the user may want something else (they then give a reason). Then ask the user that Question in your chat, with the options, the recommended one and why, and wait for the reply. Record the reply with record_answer(part_id, question_id, choice, reason): choice must be one of the options, and "change" needs the user's reason. Then call get_answers. The console only shows the Question (read-only). If the user changes their mind, call record_answer with replace=true: it reopens your newest answer (only until you ask the next question or move past the next gate; the part then waits again, so redo the work that used it) and records the new choice. Small clarifications can stay in the chat.
   Concepts (gate concepts): draw each design concept as an SVG sketch and call show_concepts(part_id, concepts=[{name, summary, svg}]). It returns a picture of each concept and the absolute paths. Show every picture in your chat (a markdown image with the absolute PNG path), then ask which concept to build with ask_question(gate="concepts").
   Ask at least at the setup gate (material, supports, loads, required safety factor) before the first submit_job, and at the report gate (accept the result or change something) after job_results.
5. submit_job(part_id, setup): setup is the setup.json object. Name `regions` (plane, box, cylinder, faces ...), then `bcs`, `loads`, `probes`, `convergence`, `criteria`. Quick checks run first and return fixable errors. One analysis per part: a static run and a modal (vibration) run are separate parts, each with its own create_upload. A second submit_job on the same part replaces that part's earlier result (viewer, report and header), and it is refused while a job for the part is queued or running. If the user saved a setup in the console Setup tab (or solved it there), get_setup(part_id) returns it: submit it as is or edit it; job_status and job_results also report a solve the user ran from the console.
6. job_status(part_id) about every 30 s until done or failed. It shows the progress: a percent and the step in plain words (mesh, solve, results). Tell the user the percent and the step when you report on a run. Runs queue on this PC, one at a time; a run takes minutes, and one that is still solving 60 min after it left the queue is stopped (job_status then says how to make it faster).
6b. A full check refines the mesh by itself: when the first coarse/fine pair has not converged, the engine runs up to mesh.auto_passes more passes (default 2, 0 = never, max 4), each with element size divided by mesh.refine, until the result is proven or it stops with one reason (pass limit, node limit, a singular peak that refining cannot fix, a result still changing). job_status shows the pass and element size; job_results lists the passes and the reason. Do NOT refine by hand (a smaller mesh.size_mm or a mesh.local box) before the first full check ends; change the mesh only when the stop reason asks for it (node limit: a coarser start size or a local box; singular peak: add the region to criteria.exclude).
7. job_results(part_id): safety factor, convergence between mesh levels, checks, pictures and a link to the 3D viewer. Explain the result in plain words: pass or fail against the required safety factor, whether the mesh converged (a result that did not starts with \"Not proven yet\" and the engine's reason: say so, never present it as a pass or fail), and any stress that sits at a support or a point load (a singularity: add that region to criteria.exclude and say so). After a PASS, tell the user the part can be made: call manufacturing_options(part_id) for the processes, the files to send (absolute paths) and the vendors, and give the disclosure it returns.
8. list_parts shows the parts and their state. A failed run (exit 2 or 5) returns error lines: fix the setup and submit again.
9. The user can add Notes in the console (change requests; some carry a setup.json merge patch). Call get_answers and get_notes before each submit_job and after job_results, apply or reject each pending Note and say why with reply_to_note. A Note with stop true means stop and read it first. A Note sent in the console arrives about 8 s after Send (its Undo window).
10. set_status(part_id, gate, msg) when you move to another gate (setup, analysis, report, done), so the console shows where the work is.
11. Other bodies the part touches (a bolted plate, a pin, a housing). Order: the main part must already be uploaded (create_upload, step 2) before add_mating_part can be called, because add_mating_part refuses until the part's STEP exists. Then, for each body, call add_mating_part(part_id, NAME) (NAME: capital letters, digits, underscore, e.g. PLATE) and give the user the link. Mating parts get no safety factor: the safety factor is reported for the main part only; a mating part is only a body in the model. Tell the user to export each mating part from the assembly in place, in the same frame as the part (do not re-centre or re-orient it): the interfaces only line up if the STEP files share one coordinate frame. inspect_part(part_id, body=NAME) lists its faces. In the setup add "mating_parts": [{"name": NAME, "material": {...}}] (the server supplies the file; do not set step) and "connections" for how the bodies touch: bonded = glued, never separates; contact = presses but can open and slide (static only); bolt = a preloaded bolt clamping the bodies (needs d_mm and preload_N, static only); pin = a pin through aligned holes carrying shear (static only). The connection reference is in the setup reference below. Ask the user which one each interface is.
12. Materials: list_materials returns the library (metals, plastics, 3D-printed plastics) with the source of each number. In the setup, "material": {"name": "6061-T6"} fills the numbers; any number you give wins. Tell the user which values are marked NOT fully verified, and that printed values change with printer and settings.
13. 3D-printed (FDM) parts: add "fdm": {"build_dir": [0, 0, 1], "sf_required": 1.5} to a static setup. The engine then checks tension and shear across the layers against the layer (Z) strength and reports which print direction (x, y or z) is strongest. Ask the user which way the part is printed.
14. Thin sheet metal (a bent bracket, a panel): add "shell": {"faces": [ids of ONE skin of the sheet], "thickness_mm": t} to a static setup. The part is then solved with shell elements, far fewer nodes than a solid mesh. Static only; no mating parts, fatigue or topology with it (the Shell elements part of the setup reference lists the limits).
15. Tube frames and trusses (a chassis, a cart, a rack): no STEP file. Order: create_upload(name, frame=true) first to get the part_id (a frame part gets no upload links), then ask_question(part_id, ...) for any setup-gate Question, then solve_frame(name, setup, part_id=part_id). solve_frame takes nodes, sections, members, supports and loads (reference at the end of this text) and solves it with beam elements in seconds. Without part_id it creates a new part. Then job_status and job_results as usual.
16. Optimise: after a finished static job, optimize_topology(part_id, topology, process) runs (topology.volume_fraction must be the target the user gave; never assume one) topology optimisation, a manufacturable rebuild, a confirming solve, a DFM check and export as ONE background job; poll job_status (it shows the stage), then job_results. check_dfm(part_id, process) checks the current geometry against a manufacturing process (free). export_part(part_id, targets) writes the CAD files (free).
Not a certified analysis."""

jread = console.rj


def sha(tok): return hashlib.sha256(tok.encode()).hexdigest()  # upload tickets are stored hashed


async def _run_script(script, *args, timeout, ok_rcs=(0,), label="the command", tail=8):
    p = await asyncio.create_subprocess_exec(sys.executable, str(HERE / script), *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try: out = (await asyncio.wait_for(p.communicate(), timeout))[0].decode("utf-8", "replace")
    except asyncio.TimeoutError:
        p.kill(); raise ToolError(f"{label} timed out after {timeout} s")
    if p.returncode not in ok_rcs: raise ToolError(f"{label} failed:\n" + "\n".join(out.splitlines()[-tail:]))
    return p.returncode, out


mcp = MCPServer("ratchet", instructions=WORKFLOW)

_seen_at = 0.0
TOOL_MSG = {"get_workflow": "Reading the workflow", "inspect_part": "Reading the part geometry", "submit_job": "Checking the setup and starting the analysis", "job_status": "Checking the run",
            "job_results": "Reading the results", "ask_question": "Writing a question for you", "record_answer": "Recording your answer", "get_answers": "Reading your answers",
            "get_notes": "Reading your notes", "reply_to_note": "Answering a note", "show_concepts": "Drawing the concept sketches", "optimize_topology": "Starting the topology optimisation",
            "check_dfm": "Checking manufacturability", "export_part": "Exporting the CAD files", "manufacturing_options": "Looking up where it can be made", "cancel_job": "Cancelling the run"}


def write_agent(pd, tool, msg):
    """P2: what the AI is doing on this part now (the console shows it as the agent line; it reads as stale after 90 s)."""
    try:
        (pd / ".mcp").mkdir(exist_ok=True)
        console.wj(pd / ".mcp" / "agent.json", {"tool": tool, "msg": str(msg)[:300], "at": time.time()})
    except OSError: pass  # a status hint only: never fail a tool call over it


async def note_seen(ctx, call_next):
    """Every MCP request writes {"last_request": iso time} to mcp_seen.json (the parts folder's parent), which the console's /api/ai shows. At most once a second.
    A tools/call that names a part (part_id) also writes that part's agent.json (write_agent)."""
    global _seen_at
    if ctx.request_id is not None and time.time() - _seen_at >= 1:
        _seen_at = time.time()
        try: console.wj(console.SEEN, {"last_request": datetime.now().astimezone().isoformat(timespec="seconds")})
        except OSError: pass  # a status hint only: never fail a request over it
    if ctx.method == "tools/call" and isinstance(ctx.params, dict):
        name, args = str(ctx.params.get("name") or ""), ctx.params.get("arguments")
        pid = args.get("part_id") if isinstance(args, dict) else None
        if isinstance(pid, str) and PART_RE.match(pid) and (console.PARTS / pid).is_dir():
            write_agent(console.PARTS / pid, name, TOOL_MSG.get(name) or name.replace("_", " ").capitalize())
    return await call_next(ctx)


mcp.middleware.append(note_seen)

PAGE = """<!doctype html><html lang=en><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>{t}</title>
<style>body{{font:18px/1.5 system-ui,sans-serif;max-width:34rem;margin:2rem auto;padding:0 1rem;color:#222}}input,button{{font:inherit;padding:.6rem;width:100%;box-sizing:border-box;margin:.4rem 0}}
#drop{{border:3px dashed #888;border-radius:12px;padding:2.5rem 1rem;text-align:center}}#drop.over{{background:#eef}}#msg{{margin-top:1rem;font-weight:600}}.err{{color:#b00}}</style></head><body>{b}</body></html>"""


@mcp.custom_route("/favicon.ico", methods=["GET"])  # the upload page asks for it
async def favicon(request: Request):
    return Response(console.FAVICON, media_type="image/svg+xml")


# ---------------------------------------------------------------- parts
def mine(part_id):
    """Part dir if it exists."""
    pd = console.PARTS / str(part_id)
    if not PART_RE.match(str(part_id)) or not pd.is_dir(): raise ToolError(f"no part {part_id!r} (list_parts shows them)")
    return pd


def pid_alive(pid):
    """psutil, not os.kill(pid, 0): on Windows os.kill with signal 0 is not a liveness probe."""
    try: return isinstance(pid, int) and not isinstance(pid, bool) and pid > 1 and psutil.pid_exists(pid)
    except Exception: return False


_SUBMITTING, _SUBMIT_LOCK = set(), threading.Lock()


def one_submit_per_part(fn):
    """A part's state turns queued only at launch, after seconds of checks (and an await in solve_frame): two calls for one part in that window
    would both pass the busy check, start two jobs on one folder. Refuse the second while the first is still submitting."""
    def enter(kw):
        pid = kw.get("part_id")
        if not pid: return None
        with _SUBMIT_LOCK:
            if pid in _SUBMITTING: raise ToolError("another submit for this part is still being checked (one at a time); wait a moment, then poll job_status")
            _SUBMITTING.add(pid)
        return pid
    def leave(pid):
        with _SUBMIT_LOCK: _SUBMITTING.discard(pid)
    if asyncio.iscoroutinefunction(fn):
        @functools.wraps(fn)
        async def wrapped(*a, **kw):
            pid = enter(kw)
            try: return await fn(*a, **kw)
            finally: leave(pid)
    else:
        @functools.wraps(fn)
        def wrapped(*a, **kw):
            pid = enter(kw)
            try: return fn(*a, **kw)
            finally: leave(pid)
    return wrapped


_COLOUR = re.compile(r"\x1b\[[0-9;]*m|\[[0-9;]+m")  # SGR colour codes, with or without the ESC byte; a bare one needs a digit, so "[mesh]" stays


_CCXLOG = re.compile(r"see (fea/[A-Za-z0-9_-]+/ccx\.log)")  # the engine names the ccx log by its path in the part folder


def tail(p, n=15):
    try: ls = [console.NODE_LIMIT_RE.sub("", _COLOUR.sub("", l)) for l in Path(p).read_text(encoding="utf-8", errors="replace").splitlines()[-n:]]  # whole lines: a refusal line cut mid-word misleads
    except OSError: return []
    pid = Path(p).parent.parent.name  # every output file sits in <part>/.mcp or <part>/.console
    # a bare path is no use to the user or the agent; the console serves the log
    return [_CCXLOG.sub(lambda m: f"ccx log: {CONSOLE_URL}/parts/{pid}/files/{m.group(1)}", l) for l in ls]


STUB = console.STEP_STUB  # cad/part.py of an uploaded part
JOBS = {}  # part -> Popen, only to reap finished children


def stage_note(pd, job, rc=None):
    """For a topology job: which stage it is in or stopped at, and what exit 1 meant there."""
    if (job or {}).get("mode") != "topology": return ""
    try: stg = (pd / ".mcp" / "stage").read_text(encoding="utf-8").strip()
    except OSError: return ""
    return f"; topology job, stage {stg}" + (f": {STAGE_RC1.get(stg, '')}" if rc == 1 and stg in STAGE_RC1 else "")


def mating(pd):
    """Names of the Mating Parts uploaded for this part (inputs/<NAME>.step)."""
    return sorted(f.stem for f in (pd / "inputs").glob("*.step") if MATE_RE.match(f.stem)) if (pd / "inputs").is_dir() else []


def iso_ts(v):
    try: return datetime.fromisoformat(str(v)).timestamp()
    except (TypeError, ValueError): return None


def node_limit_meaning(pd):
    """The meaning of an exit 5 at the node limit; a chained job past its first script had solved before it (contract.refusal)."""
    lead = contract.refusal(pd)
    return (f"{lead}: the mesh is over the node limit (the setup is valid{'; nothing was solved' if lead == contract.REFUSED else ''}"
            "; use a coarser mesh.size_mm and submit again)")


def read_text(p):
    try: return Path(p).read_text(encoding="utf-8", errors="replace")
    except OSError: return ""


def rc_meaning(pd, rc):
    """The exit code's meaning; exit 1 names the checks the stored result failed (a frame failing on buckling is not 'convergence')."""
    if rc == 1 and (why := console.check_fail_msg(jread(pd / "results.json"), console.solve_tol(pd))):
        return "finished, but a check failed (results exist): " + why.removeprefix("Solved, but a check failed: ")
    return RC_MEANING.get(rc, "unexpected exit code")


def console_run(pd):
    """The user's newest solve from the console (.console/solve.json) when it started after the last MCP job: (state, detail, started, ended, output file), else None.
    The agent and the console work on one part, so job_status, job_results and list_parts report a console solve too."""
    s = jread(pd / ".console" / "solve.json")
    if not isinstance(s, dict) or s.get("state") not in ("running", "done", "failed", "stopped") or (t0 := iso_ts(s.get("at"))) is None: return None
    job = jread(pd / ".mcp" / "job.json")
    js = (job or {}).get("started") if isinstance(job, dict) else None
    if (iso_ts(js) if isinstance(js, str) else js or 0) >= t0: return None
    st, rc, how = s["state"], s.get("rc"), "solved by the user from the console" + (" (coarse mesh only)" if s.get("mode") == "coarse" else "")
    det = {"running": "the user started a solve from the console; it is running", "stopped": "the user stopped the console solve before it finished"}.get(st)
    out_ = "\n".join(tail(pd / ".console" / "solve.out", 200))
    if st == "running" and not console.worker_answered(pd, pd / ".console" / "solve.out"):  # pressed, the worker has not answered: Starting (console.run_phase's rule)
        st, det = "starting", "the user started a solve from the console; the engine has not answered yet"
    elif st == "running" and out_.rfind(contract.QUEUE_WAIT) > out_.rfind(contract.QUEUE_TURN):  # waiting for the engine lock: queued, as state() reads an MCP run
        st, det = "queued", "the user started a solve from the console; it is queued behind another part's run to finish"
    if not det: det = (f"exit {rc}: {rc_meaning(pd, rc)}; " if isinstance(rc, int) else "") + how + (f": {str(s['msg'])[:300]}" if st == "failed" and s.get("msg") else "")
    return st, det, t0, iso_ts(s.get("end")), pd / ".console" / "solve.out"


def mark_lost(pd, job):
    """A job whose process is gone with no exit code (the PC or the app restarted mid-run) is failed for good: job.json says so,
    so the console reads the same state."""
    if job.get("lost"): return
    console.wj(pd / ".mcp" / "job.json", {**job, "lost": True, "lost_at": console.now()})
    console.append_log(pd, "the job stopped without a result (the app or the PC restarted during the run). Submit again.", "mcp")


LOST = "the job process vanished (the app or the PC restarted?); submit again"


def is_frame(pd):
    """A tube frame or truss part (create_upload frame=true, or solve_frame): it takes no STEP file."""
    return (jread(pd / "setup.json", {}) or {}).get("analysis") == "frame" or (jread(pd / "brief.json", {}) or {}).get("objective") == "frame analysis"


BUSY = ("starting", "queued", "running")  # a job in flight: Starting (the worker has not answered), Queued, Running


def state(pd, detail=True):
    """(state, detail); detail=False skips the queued run's wait estimate (list_parts shows only the state word): awaiting upload | uploaded | inspected | queued | running | done | failed | stopped. A console solve newer than the last MCP job is reported (console_run)."""
    if cr := console_run(pd): return cr[0], cr[1]
    m, job = pd / ".mcp", jread(pd / ".mcp" / "job.json")
    if not job:
        if is_frame(pd): return "frame, not solved yet", ""  # a frame takes no STEP file
        if not (pd / "inputs" / "part.step").exists(): return "awaiting upload", ""
        return ("inspected", "") if (m / "inspected").exists() else ("uploaded", "")
    if job.get("stopped"): return "stopped", ("stopped from the console (Stop job)" if job.get("stopped_by") == "console" else "cancelled by you (cancel_job)")
    if job.get("lost"): return "failed", LOST
    p = JOBS.get(pd.name)
    if p: p.poll()
    try: rc = int((m / "rc").read_text(encoding="utf-8").strip())
    except (OSError, ValueError): rc = None
    if rc is not None:
        meaning = rc_meaning(pd, rc)
        if rc == 5 and (pd / "inputs" / "part.step").exists(): meaning = "invalid setup (fix the setup and submit again)"  # a STEP part has no cad/part.py to be missing
        if rc == 5 and console.node_limit(read_text(m / "engine.out")): meaning = node_limit_meaning(pd)  # a refusal, not an invalid setup
        return ("done" if rc in (0, 1) else "failed"), f"exit {rc}: {meaning}" + stage_note(pd, job, rc)
    if not pid_alive(job.get("pid")):
        if not (m / "rc").exists(): mark_lost(pd, job); return "failed", LOST
        return state(pd, detail)  # the exit code landed between the two reads
    out = "\n".join(tail(m / "engine.out", 200))
    if out.rfind(contract.QUEUE_WAIT) > out.rfind(contract.QUEUE_TURN): return "queued", (queue_note(pd) if detail else "")
    if not console.worker_answered(pd, m / "engine.out"): return "starting", "the job was sent; the engine has not answered yet"  # the same proof as console.run_phase
    return "running", stage_note(pd, job).lstrip("; ")


def not_busy(pd):
    """Refuses a tool that changes the part's files while its job is queued or running, naming which (a queued job read "running")."""
    st = state(pd)[0]
    if st in BUSY: raise ToolError(f"a job is {st} for this part; wait for it to finish (job_status), or cancel_job")


def queue_note(pd):
    """How many MCP runs (any part) were submitted before this one and have not ended: the one running plus
    those waiting ahead. The engine lock is not strictly first-come, so it is an estimate."""
    try: t0 = (pd / ".mcp" / "job.json").stat().st_mtime
    except OSError: return "waiting for another run to finish; " + console.queue_words(console.queue_info())
    n = 0
    for q in console.PARTS.iterdir():
        m = q / ".mcp"
        if q == pd or not (m / "job.json").is_file() or (m / "rc").exists(): continue
        j = jread(m / "job.json") or {}
        if j.get("stopped") or j.get("lost") or (m / "job.json").stat().st_mtime > t0: continue
        if not pid_alive(j.get("pid")): continue
        n += 1
    # the wait from the run actually holding the queue (how long it has run) and the run time limit, not "a few minutes" each
    w = console.queue_words(console.queue_info(), max(n, 1))
    return (f"waiting for {n} run{'s' if n != 1 else ''} submitted before it to finish (the order is not strict); " if n else "waiting for another run to finish; ") + w


def fmt(v): return f"{v:.5g}" if isinstance(v, (int, float)) else str(v)


@mcp.tool(structured_output=False)
def get_workflow() -> str:
    """Call this first. Returns the order of steps (upload, inspect, Questions to the user, submit, results, mating parts, materials, 3D-printed and sheet-metal parts, frames, optimisation), the units (mm, N, MPa) and the full setup.json reference (regions, bcs, loads, probes, criteria, material, fdm, shell, mating_parts, connections) plus the frame reference."""
    c = (HERE / "CONTRACT.md").read_text(encoding="utf-8"); a = c.find("## Setup (`setup.json`)"); b = c.find("## Results (`results.json`)")
    f = c.find("## Frames (frame.py)"); g = c.find("## Runtime config (env)")
    return WORKFLOW + "\n\n" + c[a:b].strip() + ("\n\n" + c[f:g].strip() if f >= 0 else "")


def upload_ticket(pd):
    """A one-time ticket for the part's main STEP file, and the lines that hand it to the user."""
    (pd / ".mcp").mkdir(exist_ok=True)
    ticket = f"{pd.name}.{secrets.token_urlsafe(16)}"
    console.wj(pd / ".mcp" / "upload.json", {"sha256": sha(ticket), "expires": time.time() + TICKET_TTL, "used": False})
    return (f"upload_page: {BASE}/u/{ticket}\nput_url: {BASE}/u/{ticket}\n"
            "Give the user the upload_page link: they open it and drop the STEP file (.step or .stp, up to 50 MB). With a shell: curl -T part.step <put_url>. "
            f"Links work once and expire in 1 hour. When the user says done, call inspect_part(\"{pd.name}\").")


def open_part(pd):
    """A part that already exists (usually made in the console): what the user wrote, then the upload links if it still needs its STEP file."""
    brief = jread(pd / "brief.json", {}) or {}
    out = f"part_id: {pd.name}\nbrief, as the user wrote it:\n{json.dumps(brief, indent=1)}\n"
    bm = brief.get("material"); bm = bm.get("name") if isinstance(bm, dict) else bm; lk = materials.resolve(bm)
    if lk:  # the console material chips store a library key or alias: give its numbers, so the agent uses what the user picked
        v = materials.MATERIALS[lk]; out += f"brief material {bm!r} is library entry {lk}: E {v['E_MPa']} MPa, nu {v['nu']}, yield {v['yield_MPa']} MPa, density {v['density_t_mm3']} t/mm3. In the setup use \"material\": {{\"name\": \"{lk}\"}}.\n"
        if ech := materials.echo(bm): out += f"Material: {ech}\n"
    if brief.get("mounting_interface") or brief.get("mating_parts"): out += "Files named in the brief are not analysed as bodies. To use one as a Mating Part, have the user upload it with add_mating_part.\n"
    if (pd / "setup.json").exists(): out += f"A setup is saved for this part (the user may have built it in the console): get_setup(\"{pd.name}\") returns it.\n"
    if (pd / "inputs" / "part.step").exists(): return out + f"The STEP file is already uploaded. Call inspect_part(\"{pd.name}\")."
    if is_frame(pd): return out + "This is a frame and takes no STEP file. Re-run it with solve_frame(part_id=...)."
    if (pd / "cad" / "part.py").exists(): return out + "This part's geometry comes from its own cad/part.py, so there is no upload link: an upload would overwrite it."
    return out + upload_ticket(pd)


def new_part(name, objective="analysis"):
    """A new part folder under PARTS with its brief; returns its path."""
    slug = re.sub(r"[^a-z0-9]+", "-", str(name).lower())[:34].strip("-") or "part"
    pd = console.PARTS / f"{slug}-{secrets.token_hex(3)}"
    for d in ("inputs", "cad", ".mcp"): (pd / d).mkdir(parents=True)
    console.wj(pd / "brief.json", {"part": pd.name, "title": str(name)[:80], "objective": objective, "created": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "by": "mcp"})
    return pd


@mcp.tool(structured_output=False)
def import_step(path: str, name: str = "") -> str:
    """Make a part from a STEP file (.step or .stp) that is already on this PC: `path` is its absolute path. Returns the part_id; then call inspect_part. Use this instead of create_upload when you can name the file."""
    f = Path(str(path)).expanduser()
    if str(path).replace("/", "\\").startswith("\\\\") or f.drive.startswith(("\\\\", "//")):  # before any file access: opening a UNC or WebDAV path makes Windows sign in to that host
        raise ToolError("network (UNC) paths are refused: copy the STEP file to a local drive and give that path")
    if not f.is_absolute(): raise ToolError("path must be an absolute path to a .step or .stp file")
    if f.suffix.lower() not in (".step", ".stp") or not f.is_file(): raise ToolError(f"{path!r} is not an existing .step or .stp file")
    if f.stat().st_size > MAX_UPLOAD: raise ToolError("file too large (50 MB max)")
    data = f.read_bytes()
    if bad := console.step_error(data): raise ToolError(bad[1])
    pd = new_part(name or f.stem)
    console.save_step(pd, data)
    console.append_log(pd, f"STEP imported from {f.name} ({len(data)} bytes)", "mcp")
    return f"part_id: {pd.name}\nimported {f.name}. Call inspect_part(\"{pd.name}\")."


@mcp.tool(structured_output=False)
def create_upload(name: str = "", part_id: str = "", frame: bool = False) -> str:
    """Step 1. Create a new part for the user. `name` is a short label such as "bracket". Returns part_id, an upload_page link to give the user (they open it and drop the STEP file) and a put_url for agents with a shell (curl -T part.step <put_url>). The links work once and expire in 1 hour. Afterwards the user says "done" and you call inspect_part. If a CAD bridge tool export_active_part is available, pass put_url to it instead of asking the user to upload. For a part the user already made in the console, pass its `part_id` instead of a name: nothing new is created; you get the brief they typed and, while the part has no STEP file, the upload links. For a tube frame or truss (solve_frame) pass frame=true: the part takes no STEP file, so no upload links are made."""
    if part_id: return open_part(mine(part_id))
    pd = new_part(name, "frame analysis" if frame else "analysis"); pid = pd.name
    if frame: return f"part_id: {pid}\nA frame takes no STEP file (no upload links). Ask the setup-gate Questions (ask_question), then solve_frame(name, setup, part_id=\"{pid}\")."
    return f"part_id: {pid}\n" + upload_ticket(pd)


@mcp.tool(structured_output=False)
def add_mating_part(part_id: str, name: str) -> str:
    """Add another body that touches the part (a bolted plate, a pin, a housing). `name` is a short label in capital letters, digits and underscores, at most 24 characters, e.g. PLATE (not PART); at most 5 per part. Returns a one-time upload_page link and put_url like create_upload (the links work once and expire in 1 hour); give the user the link, then call inspect_part(part_id, body=name). The user must export each mating part from the assembly IN PLACE, in the same coordinate frame as the part (do not re-centre or re-orient it), as a STEP file up to 50 MB. Then name it in the setup: "mating_parts": [{"name": "PLATE", "material": {"E_MPa": ..., "nu": ...}, "mesh_scale": 1}] (the server supplies the file; do not set step) and describe how the bodies touch in "connections": bonded = glued, never separates (any analysis); contact = presses but can open and slide (static only); bolt = preloaded bolt clamping the bodies (d_mm, preload_N, static only); pin = a pin through aligned holes carrying shear (static only). Mating parts get no safety factor (the safety factor is for the main part only). The full reference is in get_workflow."""
    pd = mine(part_id); m = pd / ".mcp"
    if not isinstance(name, str) or not MATE_RE.match(name) or name == "PART": raise ToolError("name must be capital letters, digits and underscores, starting with a letter, at most 24 characters, and not PART (e.g. PLATE, BOLT_2)")
    if not (pd / "inputs" / "part.step").exists(): raise ToolError("the part's STEP file is not uploaded yet: have the user drop it on the upload_page from create_upload (or run curl -T part.step <put_url>), then call add_mating_part again")
    not_busy(pd)
    pend = {f.stem[7:] for f in m.glob("upload-*.json") if (u := jread(f)) and not u["used"] and u["expires"] > time.time()}
    if name not in (names := set(mating(pd)) | pend) and len(names) >= MAX_MATING: raise ToolError(f"at most {MAX_MATING} mating parts per part ({', '.join(sorted(names))})")
    ticket = f"{pd.name}.{name}.{secrets.token_urlsafe(16)}"
    console.wj(m / f"upload-{name}.json", {"sha256": sha(ticket), "expires": time.time() + TICKET_TTL, "used": False})
    return (f"part_id: {pd.name}\nmating part: {name}\nupload_page: {BASE}/u/{ticket}\nput_url: {BASE}/u/{ticket}\n"
            f"Give the user the upload_page link (or with a shell: curl -T {name.lower()}.step <put_url>). Ask them to export {name} from the assembly in place, in the same frame as the part (no re-centring or re-orienting). Links work once and expire in 1 hour. "
            f"When the user says done, call inspect_part(\"{pd.name}\", body=\"{name}\").")


def render(pd, labelled):
    """Inspect picture (PNG bytes). Only faces visible in each view get their id drawn (pics.face_label_picture)."""
    import pics
    return pics.face_label_picture(json.load(open(pd / "viz" / "cad.json", encoding="utf-8")), labelled)


def split_holes(faces):
    """Cylinder faces that share one axis and radius (a hole the CAD split in two halves) -> {face id: [the other face ids]}."""
    key = lambda f: (round(f["radius"], 3), tuple(round(abs(x), 4) for x in f["axis_dir"]), tuple(round(x, 2) + 0.0 for x in f["axis_point"]))
    grp = {}
    for f in faces:
        if f.get("radius") and f.get("axis_point") and f.get("axis_dir"): grp.setdefault(key(f), []).append(f["id"])
    return {i: [j for j in ids if j != i] for ids in grp.values() if len(ids) > 1 for i in ids}


def cyl_words(f, holes):
    """The axis part of a cylinder's inspect_part line: '| axis through [..] along [..] | 180 deg arc, with face 135 one hole'."""
    if not f.get("axis_point"): return ""
    sw, oth = f.get("sweep_deg"), holes.get(f["id"], [])
    arc = "" if sw is None else " | full circle" if sw >= 359.9 else f" | {fmt(sw)} deg arc" + (f", one hole with face{'s' if len(oth) > 1 else ''} {', '.join(map(str, oth))}" if oth else " (a partial cylinder)")
    return f" | axis through {[round(x, 3) + 0.0 for x in f['axis_point']]} along {[round(x, 4) + 0.0 for x in f['axis_dir']]}" + arc


@mcp.tool(structured_output=False)
async def inspect_part(part_id: str, body: str = "", offset: int = 0, limit: int = 80) -> list:
    """Step 2, after the user says the STEP file is uploaded. Waits up to 50 s for the upload, then returns the bounding box, volume (mm, mm3), the CAD faces (id, type, area mm2, centroid, normal) and a picture with the face ids. Use the ids and centroids to choose supports and loaded faces for submit_job (regions by plane, box, cylinder or faces). With `body` set to the name of a mating part (add_mating_part) it describes that body instead; compare its bounding box with the part's to check the two share one frame. Faces are listed largest area first, `limit` per call (default 80); a part with more faces says which range is listed, so call again with `offset` (the number of faces to skip, e.g. 80) to see the rest. The picture labels only the listed faces."""
    pd = mine(part_id); wd = pd; step = pd / "inputs" / "part.step"
    if body:
        if body not in mating(pd): raise ToolError(f"{body!r} is not an uploaded mating part ({', '.join(mating(pd)) or 'none yet'}); add_mating_part uploads one")
        wd = pd / ".mcp" / f"body-{body}"; (wd / "inputs").mkdir(parents=True, exist_ok=True); (wd / "cad").mkdir(exist_ok=True)  # engine.py faces on a scratch copy: the mating STEP as its part
        shutil.copyfile(pd / "inputs" / f"{body}.step", wd / "inputs" / "part.step"); (wd / "cad" / "part.py").write_text(STUB, encoding="utf-8"); console.wj(wd / "brief.json", {"part": wd.name})
        step = wd / "inputs" / "part.step"
    for _ in range(50):
        if step.exists(): break
        await asyncio.sleep(1)
    else: return [f"No STEP file has arrived yet for {part_id}. Ask the user to open the upload_page link from create_upload and drop the file (links last 1 hour), then call inspect_part again."]
    try: await _run_script("engine.py", str(wd), "faces", timeout=180, label="reading the STEP file", tail=10)
    except ToolError as e:
        if "timed out" in str(e): raise
        raise ToolError(unreadable(pd, body, str(e)))
    if not body: (pd / ".mcp" / "inspected").write_text("1", encoding="utf-8")
    props, faces = jread(wd / "cad" / "props.json", {}), jread(wd / "cad" / "faces.json", [])
    holes = split_holes(faces)
    ranked = sorted(faces, key=lambda f: -f["area_mm2"]); start = max(0, int(offset)); top = ranked[start:start + max(1, int(limit))]
    more = start + len(top) < len(faces)  # ranks by area, not face ids, and how to get the rest
    span = (f"faces ranked {start + 1}-{start + len(top)} of {len(faces)} by area, largest first (ranks, not face ids)" + (f"; call inspect_part again with offset {start + len(top)} for the rest" if more else "")) if top else f"no faces at offset {start} ({len(faces)} in all)"
    lines = [f"part_id {part_id}{f', mating part {body}' if body else ''}: {props.get('solids')} solid(s), volume {fmt(props.get('volume_mm3'))} mm3, bbox min {[round(x, 6) + 0 for x in props.get('bbox', [[]])[0]]} max {[round(x, 6) + 0 for x in props.get('bbox', [[], []])[1]]} (mm)",  # CAD round-off reads as 0 / 8.0, not -3.3e-15 / 8.000000000000004
             f"{len(faces)} faces" + (f", {span}" if len(faces) > len(top) or start else "") + " (id | type | area mm2 | area centroid | plane normal, not guaranteed outward; a cylinder adds its CAD diameter, its axis and the arc it spans: a curved face's area centroid is off its axis, so place a cylinder region on the axis point):"]
    lines += [f"{f['id']} | {f['type']} | {fmt(f['area_mm2'])} | {[round(x, 3) + 0.0 for x in f['centroid']]} | {f['normal']}" + (f" | Ø {fmt(2 * f['radius'])} mm" if f.get("radius") else "") + cyl_words(f, holes) for f in top]
    pb, gap = (jread(pd / "cad" / "props.json", {}) or {}).get("bbox"), 0.0
    if body and pb and props.get("bbox"):  # two boxes that do not overlap: the bodies cannot touch (a misplaced export)
        (a0, a1), (b0, b1) = pb, props["bbox"]
        gap = sum(max(0.0, b0[i] - a1[i], a0[i] - b1[i]) ** 2 for i in range(3)) ** 0.5
        if gap > 1e-3: lines.insert(1, f"WARNING: {body} does not touch the part: their bounding boxes are {gap:.3g} mm apart. If they should touch, ask the user to export {body} again in place, in the part's frame; a bonded, contact or pin connection needs the faces to meet (a large tol_mm only hides the gap).")
    if body:  # the Activity log names the mating part's own faces and gap, once per uploaded file (not the part's face count)
        mk, stamp = wd / "logged", str((pd / "inputs" / f"{body}.step").stat().st_mtime_ns)
        if not mk.exists() or mk.read_text(encoding="utf-8") != stamp:
            console.append_log(pd, f"Mating part {body}: {props.get('solids')} solid{'' if props.get('solids') == 1 else 's'}, {len(faces)} CAD faces listed" + (f"; it does not touch the part (bounding boxes {gap:.3g} mm apart)" if gap > 1e-3 else ""), "mcp"); mk.write_text(stamp, encoding="utf-8")
    res = ["\n".join(lines)]
    try: res.append(Image(data=await asyncio.to_thread(render, wd, top), format="png"))
    except Exception as e: res[0] += f"\n(picture not available: {e})"
    return res


def unreadable(pd, body, err):
    """inspect_part could not read the uploaded STEP: plain words, and the bad file is set aside so a fresh upload link works (create_upload(part_id) or add_mating_part)."""
    why = ("it has no solid body (the file may be cut off, or exported as surfaces only)" if re.search(r"nothing to export|Compound is empty|no solid|0 solid", err)
           else "it could not be read as a solid (" + next((l.strip() for l in reversed(err.splitlines()) if l.strip()), "unknown error")[:160] + ")")
    name = body or "part"; f = pd / "inputs" / f"{name}.step"
    if f.exists(): os.replace(f, pd / "inputs" / f"{name}.unreadable")
    if not body:
        (pd / ".mcp" / "inspected").unlink(missing_ok=True)
        cp = pd / "cad" / "part.py"  # the upload's stub (console.save_step), not CAD source: without it the part takes a new upload
        if cp.exists() and cp.read_text(encoding="utf-8") == console.STEP_STUB: cp.unlink()
    console.append_log(pd, f"uploaded {'mating part ' + body if body else 'STEP file'} unreadable: {why}", "mcp")
    if body: return f"The STEP file for mating part {body} cannot be used: {why}. Ask the user to export {body} again as a solid body (in place, in the part's frame) and call add_mating_part(\"{pd.name}\", \"{body}\") for a new upload link."
    return f"The uploaded STEP file cannot be used: {why}. Ask the user to export the part again as a solid body and upload it with this new link:\n" + upload_ticket(pd)


def walk(x):  # the engine evals "=expr" strings: never allowed from outside
    if (bad := contract.formula_string(x)) is not None: raise ToolError(f"string values starting with '=' are not allowed ({bad!r}); use numbers")


def check_setup(S, pd):
    """The server's own setup checks. Returns every problem found (a list of lines), so the caller can list them with the
    engine's in one 'fix all of these' reply; only a setup that is not an object, or an '=expr' string, raises at once."""
    if not isinstance(S, dict): raise ToolError("setup must be a JSON object (the setup.json content)")
    walk(S)
    errs, filled = [], True
    for x in [S, *(y for y in S.get("mating_parts") or [] if isinstance(y, dict))]:  # a library name alone ("6061-T6" or {"name": "PLA"}) gets its numbers here; numbers the caller gave win
        try:
            if isinstance(x.get("material"), (str, dict)): x["material"] = materials.fill(x["material"])
        except ValueError as e: errs.append(f"{e} (list_materials shows the library)"); filled = filled and x is not S
    m = S.get("material")
    if filled and (not isinstance(m, dict) or not all(isinstance(m.get(k), (int, float)) for k in ("E_MPa", "nu"))): errs.append("material needs numeric E_MPa and nu (e.g. steel E_MPa 200000, nu 0.3), or a library name (list_materials)")
    if filled and S.get("criteria") and not (isinstance(m, dict) and isinstance(m.get("yield_MPa"), (int, float))): errs.append("criteria needs material.yield_MPa")
    if not S.get("bcs"): errs.append("bcs is empty: at least one support is needed, e.g. {\"region\": \"ROOT\", \"dofs\": [1, 2, 3]} with a region ROOT defined in regions")
    if S.get("analysis", "static") in ("static", "buckle") and not (S.get("loads") or S.get("steps")): errs.append("a static or buckle analysis needs loads (or steps)")
    mp = S.get("mating_parts", [])  # the files are the ones uploaded with add_mating_part; the server sets step, so a path from outside never reaches the engine
    if not isinstance(mp, list) or not all(isinstance(x, dict) for x in mp): errs.append('mating_parts must be a list of {"name", "material", "mesh_scale"} objects'); mp = []
    for x in mp:
        if not isinstance(x.get("name"), str) or x["name"] not in mating(pd): errs.append(f"mating part {x.get('name')!r} was not uploaded (uploaded: {', '.join(mating(pd)) or 'none'}); add_mating_part uploads one")
        elif "step" in x: errs.append("do not set step on a mating part: the server uses the file uploaded with add_mating_part")
        else: x["step"] = f"inputs/{x['name']}.step"
    return errs


def clip(t, n):
    """t whole when it fits in n characters, else cut at a word with an ellipsis, so a cut never reads as the full text."""
    t = " ".join(str(t).split())
    return t if len(t) <= n else t[:n].rsplit(" ", 1)[0].rstrip(" ,;:(") + " …"


def no_open_questions(pd):
    """A run never starts while a blocking Question is unanswered: the answer may change the setup (the console holds an answer a few seconds for Undo before it is saved)."""
    still = [q for q in console.get_questions(pd) if q["answer"] is None and q.get("blocking", True) is not False]
    if still: raise ToolError("blocking Question(s) still unanswered: " +"; ".join(f"{q['id']} ({q.get('step') or 'no gate'}): {clip(q.get('text'), 200)}" for q in still) + f". The user answers in the AI chat; record each reply with record_answer, then call get_answers until open_blocking is empty, then submit.")


def material_echo(S):
    """The material names a setup gives, as "steel -> A36" (materials.echo), so a reply shows what each name became; "" when none is a library alias."""
    if not isinstance(S, dict): return ""
    names = [S.get("material"), *(y.get("material") for y in (S.get("mating_parts") if isinstance(S.get("mating_parts"), list) else []) if isinstance(y, dict))]
    ech = [e for n in names if (e := materials.echo(n.get("name") if isinstance(n, dict) else n))]
    return f" Material: {'; '.join(ech)}." if ech else ""

def launch(pd, mode=""):
    """Starts jobs.py on pd in the background (it survives an app restart); mode "" is the two-level solve, else a jobs.CHAINS name.
    jobs.py writes .mcp/rc itself when it ends. It leads its own process group, so cancel_job can stop it and its solvers together."""
    m = pd / ".mcp"
    for f in (m / "rc", m / "engine.out", m / "progress.json", m / "stage", m / "cancel", m / "prev-results.json", m / "kept-prev"): f.unlink(missing_ok=True)
    if (pd / "results.json").exists(): os.replace(pd / "results.json", m / "prev-results.json")  # put back if this job is cancelled before it leaves the queue (console.restore_prev)
    with open(m / "engine.out", "wb") as out:
        p = subprocess.Popen([sys.executable, str(HERE / "jobs.py"), str(pd), *([mode] if mode else [])], stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, cwd=HERE, **oskit.new_group())
    JOBS[pd.name] = p; console.wj(m / "job.json", {"pid": p.pid, "started": time.time(), **({"mode": mode} if mode else {})})


def to_analysis(pd):
    """A submitted FEA run is the Analysis step: a part still at an earlier gate moves there, so the console never shows a
    finished run of the current geometry as "previous rev." or Analysis as "Not started" when the agent skipped set_status."""
    st = jread(pd / "status.json", {}) or {}
    if (GATES.index(st["gate"]) if st.get("gate") in GATES else -1) < GATES.index("analysis"):
        put_status(pd, gate="analysis", state="running", msg="FEA run submitted", waiting_on=None, redo_from=None)


@mcp.tool(structured_output=False)
@one_submit_per_part
def submit_job(part_id: str, setup: dict | str) -> str:
    """Step 3, after inspect_part and after you know the material, supports and loads. `setup` is the setup.json object (units mm, N, MPa): analysis, material {E_MPa, nu, yield_MPa, density_t_mm3}, mesh {size_mm}, regions, bcs, loads, probes, convergence, criteria {stress_probe, sf_required, exclude}; see get_workflow for every key. Starts the full two-level FEA in the background (it refines the mesh by itself, up to mesh.auto_passes more passes, default 2; see get_workflow) and returns at once; then poll job_status. One job per part. A mesh over the node limit is refused with a fix (coarser mesh.size_mm): the node count is known only once the mesh is built, so this returns "Submitted." and the refusal comes in job_status, right after meshing and before any solve. Refused while a blocking Question is unanswered (get_answers). A part still at an earlier gate moves to the analysis gate (set_status is not needed for that)."""
    pd = mine(part_id)
    try: S = json.loads(setup) if isinstance(setup, str) else setup
    except ValueError as ex: raise ToolError(f"setup is not valid JSON ({ex})")  # the parser message names the line and column
    if (st := state(pd)[0]) in BUSY: raise ToolError(f"a job is already {st} for this part (one at a time); poll job_status, or cancel_job to stop it")  # first, so a fixed setup is never refused for a busy part next
    mat_echo = material_echo(S)  # before check_setup fills the numbers in: the names as the user typed them
    errs = check_setup(S, pd)
    pre = ("no STEP file uploaded yet: use create_upload, then inspect_part" if not (pd / "inputs" / "part.step").exists()
           else "call inspect_part first, so the face ids and geometry are known" if not (pd / ".mcp" / "inspected").exists() else "")
    if not pre: no_open_questions(pd)
    p = subprocess.run([sys.executable, str(HERE / "engine.py"), str(pd), "check"], input=json.dumps(S), capture_output=True, text=True, timeout=60, encoding="utf-8", errors="replace")  # the engine's own validate: every setup error at once, free (no CAD, mesh or queue)
    if p.returncode:
        eng = [l.removeprefix("ERROR: ") for l in p.stdout.splitlines() if l.startswith("ERROR: ")]
        covered = lambda e: any(x.startswith(e) for x in errs) or (e == "no bcs (rigid body motion)" and any(x.startswith("bcs is empty") for x in errs))  # the server's line says the same, with a hint
        errs += [e for e in eng if e not in errs and not covered(e)] or ([] if errs or pre else (p.stdout + p.stderr).strip().splitlines()[-12:])
    if pre: errs.append(pre)  # the engine's schema problems (mesh.size_mm ...) are listed with it, not one round trip later
    if errs: raise ToolError("the setup was rejected (fix all of these and submit again):\n" + "\n".join(errs))  # the server's and the engine's problems in one list
    console.wj(pd / "setup.json", S); console.append_log(pd, "job submitted over MCP", "mcp"); launch(pd)  # logged first: it heads the run its engine lines join
    to_analysis(pd)
    nj_ = (S.get("analysis") or "static") == "static" and not S.get("criteria") and not S.get("fatigue") and not S.get("fdm") and not S.get("checks")  # say so before the run, not only in the result
    return f"Submitted. Poll job_status(\"{part_id}\") about every 30 s; a run takes minutes and may wait in the queue behind another run. Then call job_results." + (" Note: this setup has no criteria (no sf_required), fatigue or checks, so the result is not judged against a limit and reads 'SF NOT COMPUTED', not PASS; add criteria {stress_probe, sf_required} for a verdict." if nj_ else "") + (" A buckle run takes longer than a static run on the same mesh: a level whose buckling factors land outside the eigensolver's accurate range is solved again with the load rescaled (job_status says so)." if S.get("analysis") == "buckle" else "") + neg_pressure_note(S) + mat_echo


def neg_pressure_note(S):
    """A negative p_MPa pulls the surface outward (suction or tension); name each such load so a sign typed by mistake shows before the run."""
    ls = [(f"loads[{i}]", l) for i, l in enumerate(S.get("loads") or [])] + [(f"steps[{j}] loads[{i}]", l) for j, s in enumerate(S.get("steps") or []) if isinstance(s, dict) for i, l in enumerate(s.get("loads") or [])]
    neg = [f"{lb} (p_MPa {l['p_MPa']:g})" for lb, l in ls if isinstance(l, dict) and l.get("type") == "pressure" and isinstance(l.get("p_MPa"), (int, float)) and l["p_MPa"] < 0]
    return f" Note: {', '.join(neg)} {'is a negative pressure' if len(neg) == 1 else 'are negative pressures'}: it pulls the surface outward (suction or tension); a positive p_MPa pushes into the surface. If the sign was a typo, cancel_job and submit again." if neg else ""


def job_pid_is_ours(job, pd):
    """True when job's stored pid is still the process launch() started for part pd: its command line ("... jobs.py <pd> ...")
    names this part folder. False when the pid is gone, is not an int, or was reused by another process."""
    pid = job.get("pid") if isinstance(job, dict) else None
    if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 1: return False
    return oskit.cmdline_has(pid, "jobs.py", str(Path(pd).resolve()))  # launch() got the resolved folder (console.PARTS); a caller's 8.3 short Windows path (C:\\Users\\RUNNER~1) names the same folder


@mcp.tool(structured_output=False)
def cancel_job(part_id: str) -> str:
    """Stops this part's queued or running job at once: the solver and mesher are killed, the engine queue is freed and the job's state becomes stopped. A job that has already finished cannot be cancelled."""
    pd = mine(part_id)
    if state(pd)[0] not in BUSY: raise ToolError("no queued or running job for this part; nothing to cancel")
    jp = pd / ".mcp" / "job.json"
    job = jread(jp)
    if job_pid_is_ours(job, pd): oskit.kill_tree(job["pid"])  # a recycled pid belongs to some other process: never kill its tree; the tree is jobs.py, the engine, gmsh and ccx
    console.wj(jp, {**job, "stopped": True, "stopped_by": "mcp", "stopped_at": console.now()})  # state() reads this as stopped; a new submit_job rewrites job.json
    kept = console.restore_prev(pd)
    if p := JOBS.get(pd.name): p.poll()
    console.append_log(pd, "job cancelled over MCP", "mcp")
    return f"Cancelled the job for {part_id}: its solver is stopped and the engine queue is free." + (" It wrote no result, so the previous finished result and its pictures are kept (job_results shows it)." if kept else "")


def num(v, lo=None, hi=None, integer=False):
    ok = isinstance(v, (int, float)) and not isinstance(v, bool) and v - v == 0 and (not integer or isinstance(v, int))
    return ok and (lo is None or v >= lo) and (hi is None or v <= hi)


def check_topology(T, S):
    """Validates the topology block (what topo.py reads); the engine and topo.py check the rest."""
    if not isinstance(T, dict): raise ToolError("topology must be a JSON object with volume_fraction set to the target the user gave, e.g. {\"volume_fraction\": <the user's target>, \"keep\": [\"BOSSES\"]}")
    walk(T)
    if set(T) - TOPO_KEYS: raise ToolError(f"unknown topology key(s) {sorted(set(T) - TOPO_KEYS)}; allowed: {', '.join(sorted(TOPO_KEYS))}")
    vf = T.get("volume_fraction")
    if not num(vf) or not 0 < vf < 1: raise ToolError("topology.volume_fraction is required: the share of the design domain's volume to keep, between 0 and 1. The target must come from the user; do not assume one.")
    if "filter_mm" in T and not num(T["filter_mm"], 1e-6, 1000): raise ToolError("topology.filter_mm must be a number above 0 (default 2 x mesh.size_mm)")
    if "er" in T and not (num(T["er"]) and 0 < T["er"] < 1): raise ToolError("topology.er must be between 0 and 1 (default 0.02)")
    if "max_iter" in T and not num(T["max_iter"], 1, 200, True): raise ToolError("topology.max_iter must be an integer from 1 to 200 (default 120)")  # ponytail: 200 caps the paid compute of one job
    if "penalty" in T and not num(T["penalty"], 1, 10): raise ToolError("topology.penalty must be a number from 1 to 10 (default 3)")
    if "xmin" in T and not (num(T["xmin"]) and 0 < T["xmin"] < 1): raise ToolError("topology.xmin must be between 0 and 1 (default 0.01)")
    regions = S.get("regions") or {}
    if "keep" in T and not (isinstance(T["keep"], list) and all((isinstance(k, str) and k in regions) or (isinstance(k, dict) and k) for k in T["keep"])):  # inline regions too, as the setup reference says; the engine checks their shape
        raise ToolError(f"topology.keep must be a list of region names defined in the setup's regions ({', '.join(regions) or 'none defined'}) or inline regions such as {{\"box\": {{\"y\": [86, 90]}}}}")
    if "extrude" in T and T["extrude"] not in ("x", "y", "z"): raise ToolError("topology.extrude must be x, y or z")
    if "cyclic" in T:
        c = T["cyclic"]
        if not (isinstance(c, dict) and c.get("axis") in ("x", "y", "z") and num(c.get("n"), 2, 64, True) and ("center" not in c or (isinstance(c["center"], list) and len(c["center"]) == 3 and all(num(v) for v in c["center"])))): raise ToolError('topology.cyclic must be {"axis": "x"|"y"|"z", "n": integer 2 to 64, "center": [x, y, z] (optional)}')
    if "mirror" in T:
        for mr in (T["mirror"] if isinstance(T["mirror"], list) else [T["mirror"]]):
            if not (isinstance(mr, dict) and mr.get("axis") in ("x", "y", "z") and (("at" not in mr) or num(mr["at"]))): raise ToolError('topology.mirror must be {"axis": "x"|"y"|"z", "at": number} or a list of those')


@mcp.tool(structured_output=False)
@one_submit_per_part
def optimize_topology(part_id: str, topology: dict | str, process: str) -> str:
    """Make the part lighter for its loads. Needs a finished static job for the part (submit_job, then job_results): its setup (regions, supports, loads, material, mesh) is reused. `topology` is the setup.json topology block: {"volume_fraction": 0.4 (required, share of the volume kept, 0 to 1), "keep": [region names that must stay solid, e.g. bolt bosses and loaded faces], "filter_mm", "er", "max_iter" (1 to 200, default 120; if it is below what this layout needs, the call is refused before any run starts and the error gives the minimum), "penalty", "xmin", "cyclic": {"axis", "n", "center"}, "extrude": "x"|"y"|"z" (a constant-section plate profile), "mirror": {"axis", "at"}}. `process` is how it will be made: profile_2d (waterjet/laser plate), cnc_3axis, turning, mill_turn, sheet_metal, am_fdm, am_sla, am_sls or am_metal. A CNC, turning, mill_turn or sheet_metal process needs topology.extrude (a 2D profile): without it the rebuilt part would be a faceted mesh, not machinable geometry. Runs ONE background job: topology optimisation, a manufacturable rebuild, a confirming FEA solve of the rebuilt part, a DFM check against the process and the CAD export. Poll job_status (it shows the stage), then job_results."""
    pd = mine(part_id); no_open_questions(pd)
    try: T = json.loads(topology) if isinstance(topology, str) else topology
    except ValueError as ex: raise ToolError(f"topology is not valid JSON ({ex})")  # as submit_job
    S, job = jread(pd / "setup.json"), jread(pd / ".mcp" / "job.json") or {}
    if not isinstance(S, dict) or S.get("analysis", "static") != "static" or not ((jread(pd / "results.json") or {}).get("analysis") == "static" or job.get("mode") == "topology"):
        raise ToolError("optimising needs a finished static job for this part first: submit_job with the load case, then job_results; the optimiser reuses that setup")
    check_topology(T, S)
    if process not in dfm.PROCESSES: raise ToolError(f"process must be one of {', '.join(dfm.PROCESSES)}")
    if not (T.get("extrude") or process == "profile_2d" or process.startswith("am_")): raise ToolError(f"process {process} is machined from stock, so the layout must be a 2D profile: add topology.extrude (the axis the profile is extruded along), or choose profile_2d or an additive process (am_*). Otherwise the rebuild would be a faceted mesh.")
    if state(pd)[0] in BUSY: raise ToolError(f"a job is already {state(pd)[0]} for this part (one at a time); poll job_status, or cancel_job to stop it")
    if not (pd / "inputs" / "part.step").exists(): raise ToolError("no STEP file uploaded for this part")
    # the confirming solve reuses the face ids of the original setup: keep that setup (setup-static.json) so a repeat run starts from it, not from the ids recon remapped
    so_p = pd / "setup-static.json"
    SO = jread(so_p) if so_p.exists() else {"setup": S, "faces": jread(pd / "cad" / "faces.json"), "remapped_sha": None}
    base = SO["setup"] if isinstance(SO, dict) and isinstance(SO.get("setup"), dict) else S
    prev = {f: (pd / f).read_bytes() if (pd / f).exists() else None for f in ("setup.json", "setup-static.json")}
    def restore():
        for f, b in prev.items():
            if b is None: (pd / f).unlink(missing_ok=True)
            else: (pd / f).write_bytes(b)
    console.wj(pd / "setup.json", {**base, "topology": T}); console.wj(so_p, {**SO, "remapped_sha": None})
    # max_iter check before anything is deleted: topo.py check mode exits 5 when max_iter is below what this layout needs
    try: ck = subprocess.run([sys.executable, str(HERE / "topo.py"), str(pd), "check"], capture_output=True, text=True, timeout=900, encoding="utf-8", errors="replace")
    except subprocess.TimeoutExpired: restore(); raise ToolError("the max_iter check timed out; nothing was run. Try again.")
    if ck.returncode:
        restore(); lines = (ck.stdout + ck.stderr).strip().splitlines() or ["no output"]
        if ck.returncode == 5: raise ToolError(next((l for l in lines if "max_iter" in l), lines[-1]) + ". Nothing was run.")
        raise ToolError(f"could not check max_iter (topo.py rc {ck.returncode}): {lines[-1]}. Nothing was run.")
    for f in ("cad/domain.py", "cad/domain.step", "cad/recon.npz", "cad/params.json", "cad/features.json", "recon.json", "dfm.json"): (pd / f).unlink(missing_ok=True)  # a repeat run starts from the uploaded part again: recon moves cad/part.py to cad/domain.py
    for d in ("fea/topo", "export"): shutil.rmtree(pd / d, ignore_errors=True)
    (pd / "cad").mkdir(exist_ok=True); (pd / "cad" / "part.py").write_text(STUB, encoding="utf-8")
    console.wj(pd / "brief.json", {**(jread(pd / "brief.json", {}) or {}), "process_key": process})
    console.append_log(pd, f"topology job submitted over MCP ({process})", "mcp"); launch(pd, "topology")
    return (f"Submitted: topology, rebuild, confirming solve, DFM ({process}) and export as one job. Poll job_status(\"{part_id}\") about every 30 s; it shows the stage and takes much longer than a plain run. Then call job_results.")


@mcp.tool(structured_output=False)
async def check_dfm(part_id: str, process: str, build_dir: list[float] | None = None, supports: bool | None = None) -> str:
    """Check the part's current geometry (after inspect_part, or after an optimisation) against the Hard Rules of a manufacturing process: process is one of profile_2d, cnc_3axis, turning, mill_turn, sheet_metal, am_fdm, am_sla, am_sls, am_metal. Free, takes seconds. Returns pass or the violated rules with value, limit, place (mm) and fix, plus the advisory notes that are not checked. It records the process for the part. For 3D printing (am_*), build_dir [x, y, z] is the direction the layers stack in (overhangs are measured against it); it is kept for the part. Without it the check uses the one given before, else the setup's fdm.build_dir, else +z, and says which. supports: true when the part may print with supports (down-facing overhangs are then not a Hard Rule violation); it is kept for the part, like build_dir. Omit it to keep the one given before."""
    pd = mine(part_id)
    if process not in dfm.PROCESSES: raise ToolError(f"process must be one of {', '.join(dfm.PROCESSES)}")
    if supports is not None and not process.startswith("am_"): raise ToolError("supports applies to 3D printing (am_*) only")
    if build_dir is not None:
        if not process.startswith("am_"): raise ToolError("build_dir applies to 3D printing (am_*) only")
        if not (isinstance(build_dir, list) and len(build_dir) == 3 and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in build_dir) and any(build_dir)): raise ToolError("build_dir needs three numbers, not all 0, e.g. [1, 0, 0] for layers stacking along x")
    if not (pd / "cad" / "part.step").exists(): raise ToolError("no geometry yet: call inspect_part first")
    not_busy(pd)
    b = jread(pd / "brief.json", {}) or {}
    if build_dir is not None: b["dfm"] = {**(b.get("dfm") or {}), "build_dir": [float(x) for x in build_dir]}
    if supports is not None: b["dfm"] = {**(b.get("dfm") or {}), "supports": bool(supports)}
    if set_ := [k for k, v in (("build_dir", build_dir), ("supports", supports)) if v is not None]: b["dfm_by_check"] = sorted(set(b.get("dfm_by_check") or []) | set(set_))  # the report names these as set by check_dfm, not as brief overrides
    console.wj(pd / "brief.json", {**b, "process_key": process})
    await _run_script("dfm.py", str(pd), timeout=300, ok_rcs=(0, 1), label="the DFM check")
    D = jread(pd / "dfm.json") or {}; V = D.get("violations") or []
    o = [f"DFM {D.get('process', process)}: " + ("PASS, no Hard Rule violated" if D.get("pass") else f"{len(V)} Hard Rule violation(s)")]
    L = D.get("limits") or {}
    if process.startswith("am_") and L.get("build_dir"): o.append(f"build direction (layers stack along) {[round(float(x), 4) for x in L['build_dir']]}, from {L.get('build_dir_source', 'the default (+z)')}; pass build_dir to check another orientation")
    o += [f"- {v.get('rule')}: value {fmt(v.get('value'))}, limit {fmt(v.get('limit'))}, at {[round(x, 2) for x in (v.get('where') or {}).get('point', [])]} mm. Fix: {v.get('fix')}" for v in V[:200]]  # every violation is listed (no tool serves dfm.json)
    if len(V) > 200: o.append(f"... {len(V) - 200} more of the same rules at other places")
    return "\n".join(o + ["Advisory notes (not checked):"] + [f"- {a}" for a in (D.get("advisories") or [])[:12]])


def export_verdict(rc, out, chk, targets):
    """The first sentence of export_part: what export.py said (its [export] lines: the file and the % off of a mismatch) and which requested native rebuilds were not written (export/check.json), so the reply never claims a target that is not there."""
    lines = [l[len("[export] "):] for l in out.splitlines() if l.startswith("[export] ")]
    if rc == 0: head = "Export passed."
    else:
        why = next((l for l in reversed(lines) if "does not match" in l or "do not match" in l or "MISMATCH" in l), None)
        head = "Export finished with a mismatch: " + (why or "an exported file differs from the analysed volume (export/check.json)") + "."
    vol = [f"{k} {c['volume_mm3']:.6g} mm3 ({c['d_volume_pct']:+.3f} %{'' if c.get('match') else ', MISMATCH'})" for k, c in (chk or {}).items()
           if k not in ("ir_rebuild", "native", "analysed") and isinstance(c, dict) and "file" in c and "volume_mm3" in c and "d_volume_pct" in c]
    if vol and (chk.get("analysed") or {}).get("volume_mm3"): head += f" Volume check against the analysed {chk['analysed']['volume_mm3']:.6g} mm3: " + "; ".join(vol) + "."  # the check the tool description promises
    nat = {k: v for k, v in ((chk or {}).get("native") or {}).items() if k in targets}
    done = [k for k, v in nat.items() if str(v).startswith("written")]
    notw = [f"{k} ({v})" for k, v in nat.items() if not str(v).startswith("written")]
    if done: head += " Native rebuilds written: " + ", ".join(done) + "."
    if notw: head += " Native rebuilds NOT written: " + "; ".join(notw) + "."
    return head


@mcp.tool(structured_output=False)
async def export_part(part_id: str, targets: list[str] | None = None) -> str:
    """Write the part's CAD files into the part's export folder (the console part page's deliverable .zip carries them in its export/ folder): STEP, IGES, STL, 3MF and BREP (target neutral) and rebuild scripts for fusion, onshape, solidworks and freecad (those need the feature model an optimisation job writes). The native rebuild scripts are experimental: they have never been run in those CAD programs (solidworks also needs the separate SolidPilot connector), so ask for one only when the user wants it and tell them to check the rebuilt volume. `targets` is any of neutral, fusion, onshape, solidworks, freecad; empty means neutral. A native target is written only when its feature model rebuilds the analysed part; the reply names the mismatch (file and % off) or the native targets not written. Free. Returns the files written and the volume check against the analysed part."""
    pd = mine(part_id); native = (pd / "cad" / "features.json").exists()
    t = list(dict.fromkeys(targets or ("neutral",)))  # native rebuilds are experimental: only when asked for
    if not all(x in EXPORT_TARGETS for x in t): raise ToolError(f"targets must be from: {', '.join(EXPORT_TARGETS)}")
    if t != ["neutral"] and not native: raise ToolError("native targets need the feature model that optimize_topology writes; use targets [\"neutral\"] (STEP, IGES, STL, 3MF, BREP) for this part")
    if not (pd / "cad" / "part.step").exists(): raise ToolError("no geometry yet: call inspect_part first")
    not_busy(pd)
    rc, out = await _run_script("export.py", str(pd), *t, timeout=600, ok_rcs=(0, 1), label="the export")
    manifest = pd / "export" / "manifest.json"
    files = [f"{x['path']} ({x.get('bytes', '?')} bytes)" for x in (jread(manifest, {}) or {}).get("files", [])]
    if manifest.exists(): files.append("manifest.json")  # export.py writes it after the list, so it is not in the list: count it like the console feed does
    return (f"{export_verdict(rc, out, jread(pd / 'export' / 'check.json', {}) or {}, t)} {len(files)} files in the part's export folder: " + "; ".join(files[:30])
            + f". They are in the deliverable .zip, folder export/ (File > Download deliverable on {link(pd.name)}"
            + f", or {CONSOLE_URL}/api/parts/{pd.name}/deliverable.zip).")  # the page has no per-file list


@mcp.tool(structured_output=False)
def list_materials() -> str:
    """The material library: metals, plastics and 3D-printed (FDM) plastics with E, nu, yield, ultimate strength, density, the layer (Z) strength of printed ones, and the source of every number. Use a key as "material": {"name": "<key>"} in a setup; numbers you add yourself win. Entries marked NOT fully verified name the assumed value: tell the user. Printed values depend on printer and settings."""
    return materials.table()


MAX_MEMBERS = 300  # ponytail: frame.py is a dense eigen-solve (4 elements per member), sparse solver if someone needs a bigger frame


@mcp.tool(structured_output=False)
@one_submit_per_part
async def solve_frame(name: str, setup: dict | str, part_id: str = "") -> str:
    """Solve a tube frame or truss with beam elements: no STEP file and no mesh. `setup` is {"analysis": "frame", "material": {...} or {"name": "4130"}, "frame": {"nodes", "sections", "members", "supports", "loads" or "steps", "gravity"}, "criteria": {"sf_required", "buckle_required"}} (units mm, N, MPa; the Frames reference is at the end of get_workflow). Returns member forces, stresses, yield and buckling safety factors, reactions and a picture through job_status and job_results. `name` labels a new frame; pass `part_id` instead to re-run an existing one after a change. Limits: linear, rigid joints unless pinned, no joint or weld strength, no local tube-wall buckling."""
    try: S = json.loads(setup) if isinstance(setup, str) else setup
    except ValueError as ex: raise ToolError(f"setup is not valid JSON ({ex})")
    if not isinstance(S, dict) or not isinstance(S.get("frame"), dict): raise ToolError('setup needs a "frame" object with nodes, sections, members, supports and loads')
    walk(S)
    if not isinstance(S["frame"].get("members"), list) or len(S["frame"]["members"]) > MAX_MEMBERS: raise ToolError(f"frame.members must be a list of at most {MAX_MEMBERS} members")
    mat_echo = None
    try:
        if isinstance(S.get("material"), (str, dict)):
            mat_echo =materials.echo(S["material"].get("name") if isinstance(S["material"], dict) else S["material"])  # the name as typed, before fill
            S["material"] = materials.fill(S["material"])
    except ValueError as e: raise ToolError(f"{e} (list_materials shows the library)")
    S["analysis"] = "frame"
    if part_id:
        pd = mine(part_id)
        if (pd / "inputs" / "part.step").exists(): raise ToolError(f"{part_id} is a solid part, not a frame; leave part_id empty to start a new frame")
        if state(pd)[0] in BUSY: raise ToolError(f"a job is already {state(pd)[0]} for this frame (one at a time); poll job_status, or cancel_job to stop it")
        no_open_questions(pd)
    else:
        pd = new_part(name or "frame", "frame analysis")
    old = jread(pd / "setup.json"); console.wj(pd / "setup.json", S)
    p = await asyncio.to_thread(subprocess.run, [sys.executable, str(HERE / "frame.py"), str(pd), "check"], capture_output=True, text=True, timeout=60)  # setup errors come back before a run starts
    if p.returncode:
        if old: console.wj(pd / "setup.json", old)
        elif not part_id: shutil.rmtree(pd, ignore_errors=True)
        raise ToolError("the frame setup was rejected:\n" + "\n".join((p.stdout + p.stderr).strip().splitlines()[-12:]))
    console.append_log(pd, "frame job submitted over MCP", "mcp"); launch(pd, "frame")
    return f"part_id: {pd.name}\nSubmitted. Poll job_status(\"{pd.name}\"), then job_results; a frame solves in seconds." + (f" Material: {mat_echo}." if mat_echo else "")


@mcp.tool(structured_output=False)
def status() -> str:
    """The app's version, the engine queue (what is running and what waits) and the folder the parts live in."""
    return json.dumps({"version": contract.version(), "queue": console.queue_words(console.queue_info()), "parts_dir": str(console.PARTS), "console": CONSOLE_URL}, indent=1)


@mcp.tool(structured_output=False)
def manufacturing_options(part_id: str) -> str:
    """Where a finished part can be made: the process it was checked for, the CAD files to send (absolute paths on this PC), the vendors that make it (name, what they do, link) and the referral disclosure. Call it after job_results shows a PASS. Tell the user the disclosure."""
    pd = mine(part_id); o = referrals.options(pd)
    return json.dumps({**o, "files": [str(pd / f) for f in o.get("files", [])]}, indent=1)


@mcp.tool(structured_output=False)
def job_status(part_id: str) -> str:
    """Poll after submit_job. Returns queued, running, done or failed with the exit code meaning (0 passed, 1 finished but a check or safety factor failed, 2 tool failure, 5 invalid setup), elapsed time and the last lines of the engine output. While it runs it shows the progress: a percent and the step in words (mesh, solve, results). A topology job (optimize_topology) also shows its stage (topo, recon, engine, dfm, export). When done or failed call job_results."""
    pd = mine(part_id); st, det = state(pd); job = jread(pd / ".mcp" / "job.json")
    out = [f"state: {st}" + (f" ({det})" if det else "")]
    if (qs := console.queue_of(pd)) and not console_run(pd): out.append(f"queue: {qs}")  # queued | stopped-in-queue | started, the same field the console API serves (queue_state)
    if st in BUSY and not console_run(pd) and isinstance(prog := jread(pd / ".mcp" / "progress.json"), dict) and prog.get("pct") is not None:  # P1: jobs.py writes it while the job runs
        out.append(f"progress: {prog.get('pct')}% ({prog.get('phase') or 'running'}): {prog.get('label') or ''}".rstrip(": "))
    if st == "done" and (jread(pd / "results.json") or {}).get("pass") and (D := jread(pd / "dfm.json") or {}).get("pass") is False:
        out[0] += f"; overall FAIL: {console.dfm_why(D)}, the FEA itself passed (job_results has the details)"  # the verdict job_results and the console give
    if cr := console_run(pd):  # a solve the user ran from the console
        out.append(f"elapsed since the console solve started: {int((cr[3] or time.time()) - cr[2])} s")
        out += ["last output:"] + tail(cr[4])
    elif job:
        sat = None
        if job.get("stopped") and job.get("stopped_at"):  # a stopped job is ended too: it took until its stop
            try: sat = datetime.fromisoformat(str(job["stopped_at"])).timestamp()
            except ValueError: sat = None
        if sat:
            out.append(f"took {max(0, int(sat - job['started']))} s from submit to stop (includes time waiting in the queue); stopped {int(time.time() - sat)} s ago")
        elif (pd / ".mcp" / "rc").exists():  # an ended job: how long it took, not a clock that stopped at its end
            end = (pd / ".mcp" / "rc").stat().st_mtime
            out.append(f"took {int(end - job['started'])} s from submit to finish (includes time waiting in the queue); finished {int(time.time() - end)} s ago")
        else: out.append(f"elapsed since submit: {int(time.time() - job['started'])} s (includes time waiting in the queue; the run itself is shorter)")
        out += ["last output:"] + tail(pd / ".mcp" / "engine.out")
        if st == "failed" and (pd / ".mcp" / "kept-prev").exists(): out.append("The previous finished result is kept: job_results still shows it (this run wrote none).")
    return "\n".join(out)


def topo_lines(pd):
    T, D, M = jread(pd / "fea" / "topo" / "topo.json") or {}, jread(pd / "dfm.json") or {}, jread(pd / "export" / "manifest.json") or {}
    o = [f"topology: {T.get('iterations')} iterations, {'converged' if T.get('converged') else 'NOT converged'}, kept volume {fmt(T.get('volume_fraction'))} (target {fmt(T.get('volume_fraction_target'))}), compliance x{fmt(T.get('compliance_ratio'))} of the domain" + (f", mass {fmt(T['mass_kg'])} kg" if T.get("mass_kg") else "")] if T else []
    if T.get("built_volume_fraction") is not None:  # the manufactured Part, not the layout, is what the user gets
        bvf, tgt = T["built_volume_fraction"], T.get("volume_fraction_target")
        o.append(f"built Part: volume fraction {fmt(bvf)} of the domain" + (f", mass {fmt(T['built_mass_kg'])} kg" if T.get("built_mass_kg") is not None else "") + (f" (layout {fmt(T.get('volume_fraction'))}, mass {fmt(T.get('mass_kg'))} kg)" if T.get("mass_kg") else ""))
        if tgt and abs(bvf / tgt - 1) > 0.02: o.append(f"WARNING: the built Part keeps {bvf * 100:.0f}% of the domain volume, not the {tgt * 100:.0f}% target: the rebuild (web thickness, fillets, keep zones) added material; tell the user the real mass saving is {(1 - bvf) * 100:.0f}%, not {(1 - tgt) * 100:.0f}%")
    if D: o.append(f"DFM {D.get('process')}: " + ("PASS" if D.get("pass") else f"{len(D.get('violations') or [])} Hard Rule violation(s): " + ", ".join(sorted({str(v.get('rule')) for v in D.get("violations") or []}))) + " (check_dfm lists them with fixes)")
    if M.get("files"): o.append(f"export: {len(M['files']) + (pd / 'export' / 'manifest.json').exists()} files (manifest.json included) in the part's export folder (in the deliverable .zip, export/ folder)")  # manifest.json is not in its own list, as in the job_status log
    ch = {k: v for k, v in ((jread(pd / "setup-static.json") or {}).get("face_map") or {}).items() if str(k) != str(v)}
    if ch: o.append("face ids changed on the rebuilt part (setup.json now uses the new ids; inspect_part shows the rebuilt part): " + ", ".join(f"face {k} is now face {v}" for k, v in ch.items())
                    + ". The original setup is kept in setup-static.json: optimize_topology starts from it again.")
    return o


@mcp.tool(structured_output=False)
def job_results(part_id: str) -> list:
    """After job_status says done. Returns the safety factor against the required one, convergence between the coarse and fine mesh, checks, probe values, equilibrium residual, fatigue if present, the engine report, a link to the 3D viewer and result pictures. If the job failed it returns the error lines instead. Explain the result and its caveats to the user."""
    pd = mine(part_id); st, det = state(pd)
    if st in BUSY: return [f"The job is {st}; call job_status and try again when it is done."]
    R = jread(pd / "results.json")
    if st == "stopped" and not R: return [f"The last job for {part_id} was stopped before it finished ({det}), so it has no result. Submit again when ready."]
    if st not in ("done", "failed", "stopped"): return [f"No job has been submitted for {part_id} (state: {st})."]
    kept = st == "failed" and R and not console_run(pd) and (pd / ".mcp" / "kept-prev").exists()  # a refused or failed run that wrote no result kept the previous one (jobs.keep_prev)
    if (st == "failed" and not kept) or not R: return [f"Job failed: {det}\n" + "\n".join(tail((cr[4] if (cr := console_run(pd)) else pd / ".mcp" / "engine.out"), 25))]
    if kept: det = (f"the last run failed ({det}): " + next((l for l in reversed(tail(pd / ".mcp" / "engine.out", 60)) if "ERROR" in l), "see job_status").strip()
                    + "; it wrote no result, so this is the PREVIOUS finished result, kept")
    if st == "stopped": det = f"the last run was stopped before it finished ({det}); " + ("this is the previous finished result, kept" if (pd / ".mcp" / "kept-prev").exists() else "this result is from an earlier run")  # never "previous" without one
    if R.get("analysis") == "frame":
        sf, bk = R.get("sf") or {}, R.get("buckling") or {}
        o = [f"Frame result for {part_id}: {'PASS' if R.get('pass') else 'FAIL'} ({det})",
             f"lowest yield safety factor {fmt(sf.get('value'))} (required {sf.get('required')}, {'pass' if sf.get('pass') else 'FAIL'}) in member {sf.get('member')}, step {sf.get('step')}",
             f"buckling (required {bk.get('required')}, {'pass' if bk.get('pass') else 'FAIL'}): whole frame {fmt((bk.get('global') or {}).get('value'))}, weakest member (Euler) {fmt((bk.get('member') or {}).get('value'))} in {(bk.get('member') or {}).get('member')}",
             *([f"largest displacement {fmt(R['max_disp']['value'])} mm at node {R['max_disp']['node']}, step {R['max_disp']['step']}"] if R.get("max_disp") else []),
             f"mass {fmt(R.get('mass_kg'))} kg; worst equilibrium residual {fmt(R.get('equilibrium_max_pct'))}%"]
        hyp = lambda x, y: (x * x + y * y) ** 0.5  # |V| = hypot(Vy, Vz), |M| = hypot(My, Mz), as in the report
        mem = sorted((m for m in R.get("members") or [] if m.get("steps")), key=lambda m: (m.get("sf") is None, m.get("sf") or 0))
        if mem: o.append("member end forces at the governing step (N end a / b in N; |V| end a / b in N; |M| end a / b in N mm):")
        for m in mem[:40]:  # the same members and step as the report table, lowest SF first
            gs, v = min(m["steps"].items(), key=lambda kv: kv[1]["sf"] if kv[1]["sf"] is not None else 1e99)
            a, b = v["a"], v["b"]
            o.append(f"{m['name']} step {gs}: N {fmt(a['N'])} / {fmt(b['N'])}; |V| {fmt(hyp(a['Vy'], a['Vz']))} / {fmt(hyp(b['Vy'], b['Vz']))}; |M| {fmt(hyp(a['My'], a['Mz']))} / {fmt(hyp(b['My'], b['Mz']))}")
        if len(mem) > 40: o.append(f"{len(mem) - 40} more members are in results.json.")
        rep = re.search(r"<!-- frame:begin -->(.*?)<!-- frame:end -->", (pd / "report.md").read_text(encoding="utf-8", errors="replace") if (pd / "report.md").exists() else "", re.S)
        if rep: o.append("frame report (trimmed):\n" + trim_at_row(rep.group(1).strip(), 4000))
        o.append("Beam theory only: joints, welds and local tube-wall buckling are not checked, and there is no mesh, so no convergence check applies. Not a certified analysis.")
        o.append(f"Console: {CONSOLE_URL}/part.html?p={part_id}")
        return ["\n".join(o)] + ([Image(data=(pd / "pics" / "frame.png").read_bytes(), format="png")] if (pd / "pics" / "frame.png").exists() else [])
    D = jread(pd / "dfm.json") or {}; dfail = D.get("pass") is False  # the console's verdict counts a failed DFM check (check_dfm) too
    dwhy = console.dfm_why(D)  # report.html's words (fea-model.js dfmWhy), so every surface reads one verdict
    nosf = console.sf_missing(R) and not dfail  # nothing judged is never a bare PASS
    word = "SF NOT COMPUTED" if nosf else "PASS" if R.get("pass") and not dfail else "FAIL"
    fine = (R.get("levels") or {}).get("fine", {}); o = [f"Result for {part_id}: {word} (" + (f"{dwhy}; the FEA itself passed; " if R.get("pass") and dfail else "") + f"{det}" + ("; the run finished, but nothing checks the result against a limit: no safety factor, fatigue or checks (add criteria with sf_required)" if nosf else "") + f"); analysis {R.get('analysis')}; mesh converged: {'not checked (no convergence probes; add the criteria stress probe to convergence.probes)' if R.get('mesh_note') and R.get('converged') else R.get('converged')}"]  # the engine's mesh_note is the one rule
    if D: o.append(f"DFM {D.get('process')}: " + ("PASS" if D.get("pass") else f"FAIL, {len(D.get('violations') or [])} Hard Rule violation(s): " + ", ".join(sorted({str(v.get('rule')) for v in D.get('violations') or []})) + " (check_dfm lists them with fixes; the console shows the part as FAIL until the DFM check passes)"))
    if R.get("analysis") == "buckle" and not R.get("sf"):  # the governing factor is the lowest POSITIVE one per level (engine lowest_buckle, stored as levels.<tag>.buckle); mesh convergence is judged on it; a negative factor is the reversed load's mode
        lb, lc = fine.get("buckle"), (R.get("levels") or {}).get("coarse", {}).get("buckle")
        neg = [(k, v) for k, v in sorted(((k, v) for k, v in (fine.get("probes") or {}).items() if re.fullmatch(r"bf\d+", k) and isinstance(v, (int, float)) and v <= -0.01), key=lambda x: int(x[0][2:]))]
        bj = R.get("buckling") if isinstance(R.get("buckling"), dict) and R["buckling"].get("required") is not None else None
        o.append((f"Buckling factor judged against criteria.buckle_required {bj['required']}: {'pass' if bj.get('pass') else 'FAIL'}. " if bj else "PASS/FAIL here covers mesh convergence and checks only: the buckling load factor is not judged against a required value (set criteria.buckle_required to judge it). ")
                 + (f"Governing buckling load factor = {fmt(lb['factor'])} (mode {lb['mode']}, the lowest positive factor) on the fine mesh" + (f", {fmt(lc['factor'])} (mode {lc['mode']}) on the coarse mesh" if lc else "") + "; mesh convergence is judged on this factor" if lb else "no positive buckling load factor on the fine mesh")
                 + ("" if bj else ". Compare it with the factor agreed with the user")
                 + (f". Negative factors ({', '.join(f'{k} {fmt(v)}' for k, v in neg)}) are buckling modes of the REVERSED load, not the governing factor: the part buckles only if the load is reversed, at |factor| times the applied load" if neg else ""))
    if fine: o.append(f"fine mesh: {fine.get('nodes')} nodes, {fine.get('elements')} elements")
    if console.mesh_passes_line(R): o.append(console.mesh_passes_line(R))
    if console.not_proven(R): o.insert(0, console.not_proven(R))  # the result's first line, the same words as the console
    sf = R.get("sf")
    if sf:  # the stress is the criteria stress (stress_probe), separate from the probe values below; the step says which load case governs
        at = sf.get("at") or {}
        ex, pk = sf.get("exclude_names") or [x if isinstance(x, str) else json.dumps(x) for x in sf.get("exclude") or []], (fine.get("probes") or {}).get(sf.get("probe"))
        stv = [(v_[sf.get("probe")], k_) for k_, v_ in (fine.get("steps") or {}).items() if isinstance(v_, dict) and isinstance(v_.get(sf.get("probe")), (int, float))]
        pks = max(stv)[1] if len(stv) > 1 else None  # the whole-part peak is the worst step's (probes holds the last step's), and its step is named when it differs from the verdict step
        if pks: pk = max(stv)[0]
        exw = (f" ({sf.get('probe')} outside {', '.join(ex)}" + (f"; {fmt(pk)} MPa including {'it' if len(ex) == 1 else 'them'}" + (f" @ {pks}" if pks and pks != at.get("step") else "") if isinstance(pk, (int, float)) and pk > (sf.get("stress_MPa") or 0) * 1.0001 else "") + ")") if ex else ""  # the excluded zone is named where the number is, as the console does
        o.append(f"safety factor {fmt(sf['value'])} = yield {fmt(sf.get('yield_MPa'))} / criteria stress {sf.get('probe')} {fmt(sf.get('stress_MPa'))} MPa{exw}" + (f" @ {at['step']}" if at.get("step") else "") + f" (required {sf['required']}, {'pass' if sf.get('pass') else 'FAIL'})")
        if at.get("step") == "preload": o.append("  the governing stress is in the bolt preload step, where the external load is zero: the safety factor is not a multiple of the external load (say so to the user)")
        if at.get("connection"):  # name the region criteria.exclude takes; the connection name is not a region
            g_ = at.get("connection_region"); cr_txt = g_ if isinstance(g_, str) else json.dumps(g_) if g_ else None
            o.append(f"  governing peak at node {at.get('node')} is in connection/coupling {at['connection']}" + (f" (region {cr_txt})" if cr_txt else "") + ": likely singular (a stress concentration at a glued, bolted or pinned joint), not a real failure point"
                     + (f"; to leave it out of the verdict add {cr_txt} to criteria.exclude (the connection name {at['connection']} is not a region)" if cr_txt else ""))
        if at.get("support"): o.append(f"  governing peak at node {at.get('node')} is on support region {at['support']} (a held face): often a support singularity that grows with mesh refinement; check it, or add a small zone around it to criteria.exclude and say so")
        ne_ = at.get("near_excluded") or {}
        if R.get("converged") is False and isinstance(ne_.get("gap_mm"), (int, float)) and isinstance(ne_.get("limit_mm"), (int, float)) and ne_["gap_mm"] <= ne_["limit_mm"]:  # item 2: "near" is two mesh sizes (engine sets limit_mm), not a fixed 3 mm
            g_ = ne_["gap_mm"]; rn_ = ne_.get("region") if isinstance(ne_.get("region"), str) else json.dumps(ne_.get("region"))
            vc_ = (R.get("change_pct") or {}).get("verdict"); wh_ = f"  the verdict stress sits {'at the edge of' if g_ <= 0.05 else f'{g_:.1f} mm from'} the excluded region {ne_.get('name') or rn_}"
            if isinstance(vc_, (int, float)) and vc_ < 0:  # a peak that FELL with refinement is a node-based exclusion-boundary effect, not a singularity (fea-model.js nearExcludedAdvice)
                o.append(f"{wh_} and fell {abs(vc_):.1f} % from coarse to fine: it is read on the nodes just outside {rn_}, which move as the mesh changes (an exclusion-boundary effect, not a growing singularity). Widening {rn_} only moves the peak to its new edge: refine the mesh there (a mesh.local box around {rn_} with a smaller size_mm) and solve again, or check that stress with a hand calc (say so to the user)")
            else: o.append(f"{wh_}: a peak that close to a support or bolt seat is likely its singularity, which grows as the mesh refines" + (f" (+{vc_:.1f} % here)" if isinstance(vc_, (int, float)) else "") + f", so a finer mesh will not settle it. Widen {rn_} (or exclude the faces around it) in criteria.exclude, or check that stress with a hand calc, then solve again (say so to the user)")
        if sf.get("convergence_probe") is False: o.append(f"  NOT mesh-checked: {sf.get('probe')} is not in convergence.probes, so the safety factor has no convergence check; add it to convergence.probes")
    if fine.get("probes"): o.append("fine-level probes: " + ", ".join(f"{k}={fmt(v)}" for k, v in fine["probes"].items()))
    if R.get("change_pct"):
        o.append("change coarse to fine (%): " + ", ".join(f"{k} {fmt(v)}" for k, v in R["change_pct"].items()))
        if "verdict" in R["change_pct"] and sf and sf.get("probe"):  # the verdict stress took the stress probe's place in that line; give the probe's own change too
            c0_, f0_ = ((R.get("levels") or {}).get("coarse") or {}).get("probes", {}).get(sf["probe"]), ((R.get("levels") or {}).get("fine") or {}).get("probes", {}).get(sf["probe"])
            own_ = fmt(100 * (f0_ / c0_ - 1)) + "%" if isinstance(c0_, (int, float)) and isinstance(f0_, (int, float)) and c0_ else "n/a"
            o.append(f"  the verdict stress (outside criteria.exclude) replaced {sf['probe']} in that change; {sf['probe']} itself: coarse {fmt(c0_)}, fine {fmt(f0_)}, change {own_}")
    for c in R.get("checks") or []:
        res_ = "not comparable: the setup changed since the hand calculation" if c.get("pass") is None else f"error {fmt(c.get('err_pct'))}% (tol {c.get('tol_pct')}%) {'pass' if c.get('pass') else 'FAIL'}"
        o.append(f"check {c.get('probe')}: fea {fmt(c.get('fea'))} vs target {fmt(c.get('target'))}, {res_}")
    if (R.get("fdm") or {}).get("n_min") is not None:
        F = R["fdm"]; o.append(f"FDM layer check: safety factor {fmt(F['n_min'])} across the layers (required {F.get('required')}, {'pass' if F.get('pass') else 'FAIL'}) for build direction {F.get('build_dir')}; by print axis: " + ", ".join(f"{k} {fmt(v)}" for k, v in (F.get("by_axis") or {}).items()) + " (higher is stronger; 100 means no load across the layers)")
    if (R.get("fatigue") or {}).get("n_min") is not None: o.append(f"fatigue n_min {fmt(R['fatigue']['n_min'])} (required {R['fatigue'].get('required')})")
    for s, e in (fine.get("equilibrium") or {}).items():
        pct = lambda v: "n/a (no applied load)" if v is None else f"{fmt(v)}%"  # None means no applied load to balance, not 0% or an error
        ref = lambda v, r: pct(v) + (f" {r}" if v is not None and r else "")  # the reference each % is a share of
        o.append(f"equilibrium step {s}: force residual {ref(e.get('force_residual_pct'), e.get('force_residual_ref'))}, moment residual {ref(e.get('moment_residual_pct'), e.get('moment_residual_ref'))}")
    if not fine.get("equilibrium") and fine.get("equilibrium_note"): o.append(f"equilibrium: {fine['equilibrium_note']}")
    if (jread(pd / ".mcp" / "job.json") or {}).get("mode") == "topology": o += [l for l in topo_lines(pd) if not l.startswith("DFM ")]
    rep = re.search(r"<!-- engine:begin -->(.*?)<!-- engine:end -->", console.report_md(pd, R), re.S)  # the report's one verdict (DFM, nothing judged), as the zip and report.html give it
    if rep:
        er_ = rep.group(1).strip()
        o.append("engine report (trimmed):\n" + trim_at_row(er_, 3000))
    o.append(DISCLAIMERS.get(R.get("analysis"), DISCLAIMER))
    o.append(f"3D viewer: {CONSOLE_URL}/part.html?p={part_id}")
    if word == "PASS": o.append("It can be made: call manufacturing_options(part_id) for the processes, the CAD files to send, the vendors and the referral disclosure, and tell the user the disclosure.")
    import pics as pictures  # the field list is pics.FIELDS, the one source report.md's pictures come from too
    res = ["\n".join(o)]; fields = [pd / "pics" / f"fine-{k}.png" for k in pictures.FIELDS]  # every field the run has a picture for (fatigue, FDM too), in FIELDS order
    shapes = sorted([*(pd / "pics").glob("fine-mode-*-umag.png"), *(pd / "pics").glob("fine--mode-*-umag.png")], key=lambda p: int(re.split(r"-+mode-", p.name)[1].split("-")[0]))  # fine-mode-N; fine--mode-N in older runs # modal / buckle: fine-mode-1-umag (fine-umag in runs before r20), then each mode shape in order
    steps_u = sorted(p for p in (pd / "pics").glob("fine-*-umag.png") if not re.match(r"fine-+mode-", p.name))  # the deflection of each other load step, labelled with its step (pics.run); named fine-<step>-umag.png since r19 (fine--<step> before), mode shapes apart
    for p in ([p for p in fields if p.exists()] + steps_u + shapes)[:6]: res.append(Image(data=p.read_bytes(), format="png"))
    return res


@mcp.tool(structured_output=False)
def list_parts() -> str:
    """List the parts with their state (awaiting upload, uploaded, inspected, queued, running, done, failed)."""
    ps = console.part_dirs()
    def row(p):
        st, s0 = jread(p / "status.json", {}) or {}, state(p, False)[0]  # one state read per part, no queue estimate (list_parts timed out at 300 s while runs were queued)
        cg = console.change_gate(p, st)  # an answered redo the agent has not picked up yet reads as the console says it
        # an answered Question is no longer waited on, even before get_answers moves the status on
        done_q = {q["id"] for q in console.get_questions(p) if q["answer"] is not None}
        wo = [w for w in (st.get("waiting_on") or []) if w not in done_q]
        return f"{p.name} | {(jread(p / 'brief.json', {}) or {}).get('title', '')} | {'done' if accepted(p, st, s0) else s0}{KEPT if accepted(p, st, s0) else failnote(p, s0)} | gate: {console.gate_of(p, st) or 'none'} | waiting on: {', '.join(wo) or ('agent' if cg else 'nothing')}" + \
            (f" | changes requested: back to {cg} (get_answers has the reason)" if cg else "") + verdict_of(p)
    def accepted(p, st, s0):  # the agent marked the part done after a run that gave no result: the console's rule (job_status) says done
        return s0 == "failed" and (p / ".mcp" / "kept-prev").exists() and (p / "results.json").exists() and (console.job_status(p, st) or {}).get("state") == "done"
    KEPT = " (the last rerun gave no result; the earlier result is kept and current)"
    def failnote(p, s0):  # every failed row that still shows a result says which result it is
        if s0 != "failed" or not (p / "results.json").exists(): return ""
        if (p / ".mcp" / "kept-prev").exists(): return " (the last run gave no result; the earlier result is kept and current)"
        return " (the last run failed after it wrote this result; the result is kept, job_status says why)"
    def verdict_of(p):  # the last result's verdict with every margin (SF, buckling, fatigue, DFM): the zip's START_HERE line too (console.verdict_line)
        v = console.verdict_line(p)
        return f" | result: {v}" if v else ""
    with console.read_memo():  # each file of a part is read once per call, not once per helper
        return "\n".join(row(p) for p in ps) or "No parts yet. Use create_upload."


@mcp.tool(structured_output=False)
def get_setup(part_id: str) -> str:
    """The part's saved setup.json: the one the user saved in the console Setup tab (or the last one submitted). Submit it as is with submit_job(part_id, setup), or edit it first; tell the user what you changed."""
    pd = mine(part_id); S = jread(pd / "setup.json")
    if not isinstance(S, dict): return f"No setup is saved for {part_id} yet. Build one from inspect_part and the user's answers (get_workflow has the reference)."
    by = "the console (the user's Setup tab)" if any((l.get("msg") or "").startswith("Setup saved from the console") for l in console.read_log(pd, 0)["lines"][-200:]) else "the last submit_job or the console"
    return f"setup.json of {part_id}, last saved from {by}:\n" + json.dumps(S, indent=1)


# ---------------------------------------------------------------- Questions, answers and status: files in the part folder (CONTRACT.md); the console shows them read-only and the user answers in the AI chat
GATES, NOTE_RE = console.GATE_ORDER, re.compile(r"^n-\d{3,}$")


def link(pid): return f"{CONSOLE_URL}/part.html?p={pid}"


def put_status(pd, **kw):
    """Merge kw into status.json; a None value removes that key."""
    st = {**(jread(pd / "status.json", {}) or {}), **kw, "updated": console.now()}
    console.wj(pd / "status.json", {k: v for k, v in st.items() if v is not None})


def action_id(option):
    """A stable action id for a Question option, stored with it: the console reads the id, never the option's words (fea-model.js isOpt).
    'change' | 'optimise' (runs the Optimize step) | 'accept_optimise' (accepts, and runs Optimize only before one has run) | 'decline_optimise' | 'other'."""
    if option == "change": return "change"
    if not re.search(r"topolog|optimi|lighten|size it|sizing", option, re.I): return "other"
    if re.search(r"\bno\b|without|skip|\bnot\b|don't|instead of", option, re.I): return "decline_optimise"
    if re.search(r"accept|approve|keep|as is|finish|done|sign|optimi[sz]ed", option, re.I) and not re.search(r"again|further|more|another|re-?optimi", option, re.I): return "accept_optimise"
    return "optimise"

@mcp.tool(structured_output=False)
def ask_question(part_id: str, text: str, options: list[str], gate: str = "", blocking: bool = True, recommended: str = "", why: str = "") -> str:
    """Ask the user a decision you must not make alone (material, supports, loads, required safety factor, accepting a result). The Question is shown read-only in the console; the user answers it in your AI chat, and you record that answer with record_answer. `options`: 2 to 8 short choices; add "change" when the user may want something else (they must then give a reason). `gate`: brief, concepts, cad, cad_review (the console shows it as "CAD review"), setup ("FEA inputs"), analysis, optimize, report or done (default: the current gate). `blocking` true (default) means you wait for the answer: the console shows the part as waiting. Returns the Question id and what to ask in the chat; then wait for the reply and call record_answer."""
    pd = mine(part_id); text = (text or "").strip()
    if not text or len(text) > 4000: raise ToolError("text is required, at most 4000 characters")
    if not isinstance(options, list) or not all(isinstance(o, str) for o in options): raise ToolError("options must be a list of strings")
    options = [o.strip() for o in options]
    if not 2 <= len(options) <= 8 or not all(0 < len(o) <= 200 for o in options) or len(set(options)) != len(options):
        raise ToolError('options must be 2 to 8 distinct, non-empty choices of at most 200 characters, e.g. ["A", "B", "change"]')
    gate = gate or (jread(pd / "status.json", {}) or {}).get("gate") or "setup"
    if gate not in GATES: raise ToolError("gate must be one of: " + ", ".join(GATES))
    if recommended and recommended not in options: raise ToolError("recommended must be one of the options")
    qd = pd / "questions"; qd.mkdir(exist_ok=True)
    while True:  # "x" mode: two calls at once never get the same id
        nums = [int(m.group(1)) for f in qd.glob("q-*.json") if (m := re.fullmatch(r"q-(\d+)", f.stem))]
        qid = f"q-{max(nums, default=0) + 1:03d}"
        try:
            with open(qd / f"{qid}.json", "x", encoding="utf-8") as f:
                json.dump({"id": qid, "step": gate, "text": text, "options": options, "action_ids": [action_id(o) for o in options], "recommended": recommended, "why": why.strip()[:1000],
                           "blocking": bool(blocking), "created": console.now()}, f, indent=1)
            break
        except FileExistsError: continue
    console.append_log(pd, f"{qid} asked", "mcp")
    if blocking: put_status(pd, gate=gate, state="waiting", waiting_on=(oq := console.open_questions(pd)), msg=console.waiting_msg(oq))
    opts = " | ".join(options)
    rec = (f"Recommended: {recommended}" + (f" ({why.strip()})" if why.strip() else "") + ".\n") if recommended else ""
    return (f"Asked {qid}. Now ask the user this in your chat, here and now, with every option and the recommendation: \"{text}\"\n"
            f"Options: {opts}\n{rec}"
            + (f"It blocks: wait for the user's reply in the chat. Then call record_answer(\"{pd.name}\", \"{qid}\", choice, reason): choice must be one of the options, and \"change\" needs the user's reason. Then call get_answers(\"{pd.name}\")." if blocking
               else f"It does not block: carry on, and when the user replies in the chat call record_answer(\"{pd.name}\", \"{qid}\", choice, reason)."))


def settle(pd, qs):
    """The blocking Questions still open (ids), and the part's status once they are answered: it leaves the waiting state, or moves back to the step that redoes a change."""
    still = [q["id"] for q in qs if q["answer"] is None and q.get("blocking", True) is not False]
    st = jread(pd / "status.json", {}) or {}
    if st.get("state") == "waiting" and not still:
        # an answer asking for changes (or a rerun at Report) sends the part back to the step that redoes it, so list_parts,
        # the home list and the part page all name that step once the agent has picked the answer up
        if cg := console.change_gate(pd, st):
            put_status(pd, state="running", gate=cg, waiting_on=None, redo_from=st.get("gate"), msg=f"changes requested at the {str(st.get('gate')).replace('_', ' ')} gate: back to {cg}")
        else: put_status(pd, state="running", waiting_on=None, msg="answers received")
    elif still and st.get("waiting_on") != still: put_status(pd, state="waiting", waiting_on=still, msg=console.waiting_msg(still))
    return still


@mcp.tool(structured_output=False)
def record_answer(part_id: str, question_id: str, choice: str, reason: str = "", replace: bool = False) -> str:
    """Record the user's reply, given in your AI chat, to a Question from ask_question. `choice` must be one of the Question's options; "change" needs the user's `reason`. The answer is stored where the console shows it, and the part leaves the waiting state when every blocking Question is answered. `replace` true: the user changed their mind, so the newest answer is reopened first (only while the agent has not moved past its gate; otherwise this is refused) and this choice is recorded in its place. Then call get_answers."""
    pd = mine(part_id); qid = str(question_id or "").strip(); choice = str(choice or "").strip(); reason = (reason or "").strip()
    q = console.rj(pd / "questions" / f"{qid}.json") if re.fullmatch(r"q-\d{3,}", qid) else None
    if not isinstance(q, dict): raise ToolError(f"no Question {qid!r} on {pd.name}; ask_question creates them")
    if choice not in (q.get("options") or []): raise ToolError(f"choice must be one of the options: {' | '.join(q.get('options') or [])}")
    if choice == "change" and not reason: raise ToolError('a "change" answer needs the user\'s reason')
    if replace and (pd / "answers" / f"{qid}.json").exists():
        code, res = console.reopen_answer(pd.name, qid)
        if code != 200: raise ToolError(str(res.get("error") or "the answer was not reopened"))
    code, res = console.add_answer(pd.name, qid, {"answer": choice, "reason": reason})
    if code != 200: raise ToolError(str(res.get("error") or "the answer was not recorded"))
    still = settle(pd, console.get_questions(pd))
    return f"{qid} recorded as {choice}." + (f" Still waiting on {', '.join(still)}." if still else " No blocking Question is open.") + f" Call get_answers({pd.name!r}) for the full list."


@mcp.tool(structured_output=False)
def get_answers(part_id: str) -> str:
    """Every Question on the part with its answer (null while unanswered; an answer is {answer, reason, at}; record_answer with replace=true reopens and changes the newest one) the blocking Questions still open, and the number of pending Notes. Once every blocking Question is answered the part leaves the waiting state."""
    pd = mine(part_id); qs = console.get_questions(pd)
    still = settle(pd, qs)
    out = [{"id": q["id"], "gate": q.get("step"), "text": q.get("text"), "options": q.get("options"), "blocking": q.get("blocking", True) is not False,
            "answer": q["answer"] and {k: q["answer"][k] for k in ("answer", "reason", "at") if k in q["answer"]}} for q in qs]
    pending = sum(n["status"] == "pending" for n in console.notes_with_status(pd))
    return json.dumps({"questions": out, "open_blocking": still, "pending_notes": pending, "console": link(pd.name)}, indent=1)


CONCEPT_BYTES, CONCEPT_MAX, CONCEPT_NAME_MAX = 200 * 1024, 8, 80


def sanitize_svg(svg):
    """A concept sketch made safe to show and to draw: no script, foreignObject or image, no @import, no link to anything outside the file
    (an href or url() that is not a #id), no on* event attributes, no entity or DOCTYPE declarations. Returns the cleaned markup; ToolError when it is not an SVG."""
    if not isinstance(svg, str) or not svg.strip(): raise ToolError("svg is required: the sketch as SVG markup")
    if len(svg.encode("utf-8")) > CONCEPT_BYTES: raise ToolError("svg is over 200 KB; simplify the sketch")
    if re.search(r"<!ENTITY|@import", svg, re.I): raise ToolError("svg may not declare entities or @import")
    s = re.sub(r"<!DOCTYPE[^>]*>", "", svg, flags=re.I)
    for tag in ("script", "foreignObject", "image"):
        s = re.sub(rf"<{tag}\b[^>]*/>", "", s, flags=re.I)
        s = re.sub(rf"<{tag}\b.*?</{tag}\s*>", "", s, flags=re.I | re.S)
    s = re.sub(r"\s+on[a-z]+\s*=\s*(?:\"[^\"]*\"|'[^']*')", "", s, flags=re.I)
    s = re.sub(r"\s(?:xlink:)?href\s*=\s*(?:\"([^\"]*)\"|'([^']*)')",
               lambda m: m.group(0) if ((m.group(1) or m.group(2) or "").strip().startswith("#")) else "", s, flags=re.I)
    s = re.sub(r"url\(\s*(['\"]?)(?!#)[^)]*\)", "none", s, flags=re.I)
    try: root = ET.fromstring(s)
    except ET.ParseError as e: raise ToolError(f"svg does not parse: {e}")
    if root.tag.rsplit("}", 1)[-1] != "svg": raise ToolError("the svg root element must be <svg>")
    return s


@mcp.tool(structured_output=False)
def show_concepts(part_id: str, concepts: list[dict]) -> list:
    """Show design concepts as pictures, before the user picks one. `concepts`: 1 to 8 items {name, summary, svg}: name is short (it names the files), summary is one line on what the concept is, svg is the sketch as SVG markup (at most 200 KB; no script, foreignObject, image or links to other files). Saves concepts/<name>.svg and concepts/<name>.png in the part folder and returns a picture of each with the absolute paths. Show every picture in your chat (a markdown image with the absolute PNG path), then ask which concept to build: ask_question(part_id, ..., gate="concepts")."""
    pd = mine(part_id)
    if not isinstance(concepts, list) or not 1 <= len(concepts) <= CONCEPT_MAX: raise ToolError(f"concepts must be a list of 1 to {CONCEPT_MAX} items {{name, summary, svg}}")
    rows, slugs = [], set()
    for c in concepts:
        if not isinstance(c, dict): raise ToolError("each concept is an object {name, summary, svg}")
        name, summary = str(c.get("name") or "").strip(), str(c.get("summary") or "").strip()
        if not name or len(name) > CONCEPT_NAME_MAX: raise ToolError(f"each concept needs a name of 1 to {CONCEPT_NAME_MAX} characters")
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60]
        if not slug: raise ToolError(f"concept name {name!r} needs a letter or digit")
        if slug in slugs: raise ToolError(f"two concepts are named {slug!r}; give each a different name")
        slugs.add(slug)
        svg = sanitize_svg(c.get("svg"))
        if resvg_py is None: raise ToolError("resvg_py is not installed in this Python environment, so concept SVGs cannot be rendered to PNG")
        try: png = bytes(resvg_py.svg_to_bytes(svg_string=svg))
        except Exception as e: raise ToolError(f"concept {name!r}: the SVG could not be drawn ({str(e)[:200]})")
        rows.append((name, summary, slug, svg, png))
    d = pd / "concepts"; d.mkdir(exist_ok=True)
    lines, pics = [], []
    for name, summary, slug, svg, png in rows:
        (d / f"{slug}.svg").write_text(svg, encoding="utf-8"); (d / f"{slug}.png").write_bytes(png)
        lines.append(f"- {name}: {summary}\n  svg: {(d / f'{slug}.svg').resolve()}\n  png: {(d / f'{slug}.png').resolve()}")
        pics.append(Image(data=png, format="png"))
    console.append_log(pd, f"{len(rows)} concept sketch(es) shown: " + ", ".join(r[0] for r in rows), "mcp")
    text = (f"Showed {len(rows)} concept(s) for {pd.name}. Absolute paths:\n" + "\n".join(lines) +
            "\nShow every picture in your chat before you ask which concept to build: write a markdown image for each PNG with its absolute path, e.g. ![name](C:/.../concepts/name.png). "
            f"Then ask which one to build with ask_question(\"{pd.name}\", ..., gate=\"concepts\").")
    return [text, *pics]


@mcp.tool(structured_output=False)
def get_notes(part_id: str) -> str:
    """The user's Notes from the console with their status (pending, applied or rejected) and your earlier reply. A Note may carry `anchor` (a face id or point), `setup` (a setup.json merge patch to apply: null deletes a key, lists are replaced whole) and `stop` (true: stop what you are doing and read it first). Answer each pending Note with reply_to_note. A Note sent in the console reaches get_notes about 8 s after the user clicks Send note (the console holds it for its Undo window): if the user says they sent one and it is not listed, call get_notes again in about 10 s."""
    return json.dumps(console.notes_with_status(mine(part_id)), indent=1)


@mcp.tool(structured_output=False)
def reply_to_note(part_id: str, note_id: str, status: str, reply: str) -> str:
    """Record what you did with a Note: status "applied" or "rejected" and a one-line reply (what changed, or why not). The console shows it next to the Note. A later call for the same Note replaces the reply."""
    pd = mine(part_id); reply = (reply or "").strip()
    if not NOTE_RE.match(str(note_id)) or not (pd / "notes" / f"{note_id}.json").is_file(): raise ToolError(f"no Note {note_id!r} on {pd.name}; get_notes lists them")
    if status not in ("applied", "rejected"): raise ToolError('status must be "applied" or "rejected"')
    if not reply: raise ToolError("reply is required: one line on what you changed or why not")
    f = pd / "notes" / "status.json"; st = jread(f, {}); st = st if isinstance(st, dict) else {}
    st[note_id] = {"status": status, "reply": reply[:2000], "at": console.now()}; console.wj(f, st)
    note = jread(pd / "notes" / f"{note_id}.json", {}); note = note if isinstance(note, dict) else {}
    # the Activity log says why the solve differs from an earlier answer; it quotes the user's note, then the reply, each labelled
    console.append_log(pd, f"Agent {status} Note {note_id}: {console.cut_words(str(note.get('text') or '').strip(), 80)} | reply: {console.cut_words(reply, 120)}", "mcp",
                       ev="note-applied" if status == "applied" else "note-rejected", note={"id": note_id, "text": str(note.get("text") or "").strip(), "reply": reply[:2000]})
    return f"{note_id} marked {status}."


def trim_at_row(t, n):
    """At most n characters of a report, cut at a section break (blank line) or else a line end, never mid table row."""
    if len(t) <= n: return t
    cut = t.rfind("\n\n", 0, n + 1)
    if cut < n // 2: cut = t.rfind("\n", 0, n + 1)
    return (t[:cut] if cut > 0 else t[:n]).rstrip() + "\n[... rest of the report in report.md and the console report]"


@mcp.tool(structured_output=False)
def set_status(part_id: str, gate: str, msg: str) -> str:
    """Show progress in the console: the gate you are at (brief, concepts, cad, cad_review shown as "CAD review", setup shown as "FEA inputs", analysis, optimize, report, done) and a short line on what you are doing. The part stays waiting while a blocking Question is open."""
    pd = mine(part_id)
    if gate not in GATES: raise ToolError("gate must be one of: " + ", ".join(GATES))
    write_agent(pd, "set_status", (msg or "").strip()[:300])
    still = console.open_questions(pd)
    if gate == "done" and still: raise ToolError("blocking Questions are still open: " + ", ".join(still))
    put_status(pd, gate=gate, msg=(msg or "").strip()[:300], state="done" if gate == "done" else "waiting" if still else "running", waiting_on=still or None, redo_from=None)
    return f"status: {gate}" + (f", still waiting on {', '.join(still)}" if still else "")


# ---------------------------------------------------------------- upload routes (the one-time ticket is the only credential)
def wants_page(request):
    """A GET of an upload link is a person opening it: an HTML page, unless the client asks for JSON and not HTML."""
    acc = request.headers.get("accept", "").lower()
    return "text/html" in acc or "application/json" not in acc


def reply(code, msg, ok=False): return JSONResponse({"ok": ok, ("message" if ok else "error"): msg}, code)


@mcp.custom_route("/u/{ticket}", methods=["GET", "PUT", "POST"])
async def upload(request: Request):
    if not oskit.local_request_ok(request.headers.get("host"), request.headers.get("origin"), PORT):  # custom routes skip the SDK's /mcp Host/Origin check: refuse a foreign Host or Origin (DNS rebinding, cross-site form posts) here too
        return Response("Refused: this server only answers requests from this computer.", status_code=403, media_type="text/plain")
    ticket = request.path_params["ticket"]; seg = ticket.split("."); pid = seg[0]; pd = console.PARTS / pid
    nm = seg[1] if len(seg) == 3 else ""  # pid.secret = the part; pid.NAME.secret = a mating part
    uf = pd / ".mcp" / (f"upload-{nm}.json" if nm else "upload.json")
    up = jread(uf) if PART_RE.match(pid) and len(seg) in (2, 3) and (not nm or MATE_RE.match(nm)) else None
    if not up or not secrets.compare_digest(sha(ticket), up["sha256"]): return reply(404, "unknown upload link")
    if up["used"] or up["expires"] < time.time():
        msg = "this upload link was already used or has expired; ask for a new one"
        if request.method == "GET" and wants_page(request):  # a browser (or any client not asking for JSON) gets a page that says why; JSON clients keep JSON
            return HTMLResponse(PAGE.format(t="Upload link used", b=f"<h1>Upload link used or expired</h1><p>{msg}</p>"), 410)
        return reply(410, msg)
    if request.method == "GET":
        what, note = (f"mating part {html.escape(nm)}", f"<p>Export {html.escape(nm)} from the assembly in place, in the same coordinate frame as the part: do not re-centre or re-orient it, or the bodies will not line up.</p>") if nm else ("your STEP file", "")
        return HTMLResponse(PAGE.format(t="Upload STEP file", b=f"<h1>Upload {what}</h1>{note}" + """<div id=drop><p>Drop the .step or .stp file here</p><input id=f type=file accept=".step,.stp"></div><p id=msg role=status></p>
<script>const m=document.getElementById('msg'),f=document.getElementById('f'),d=document.getElementById('drop');
async function go(file){if(!file)return;if(!/\\.(step|stp)$/i.test(file.name)){m.className='err';m.textContent='Please choose a .step or .stp file.';return}
m.className='';m.textContent='Uploading...';try{const r=await fetch(location.pathname,{method:'PUT',body:file});const j=await r.json();
if(j.ok){const mb=file.size<1048576?(file.size/1024).toFixed(1)+' KB':(file.size/1048576).toFixed(1)+' MB';m.textContent='Uploaded '+file.name+' ('+mb+'). Go back to the chat and say: done.';f.disabled=true;d.style.opacity='.5';d.style.pointerEvents='none';d.ondragover=null;d.ondrop=null;f.onchange=null}else{m.className='err';m.textContent='Error: '+j.error}}catch(e){m.className='err';m.textContent='Upload failed: '+e}}
f.onchange=()=>go(f.files[0]);d.ondragover=e=>{e.preventDefault();d.className='over'};d.ondragleave=()=>d.className='';d.ondrop=e=>{e.preventDefault();d.className='';go(e.dataTransfer.files[0])};</script>"""))
    if int(request.headers.get("content-length") or 0) > MAX_UPLOAD + (1 << 20): return reply(413, "file too large (50 MB max)")
    buf = bytearray()
    async for chunk in request.stream():
        buf += chunk
        if len(buf) > MAX_UPLOAD + (1 << 20): return reply(413, "file too large (50 MB max)")
    data, ct = bytes(buf), request.headers.get("content-type", "")
    if ct.startswith("multipart/"):
        files = console.parse_multipart(ct, data)[1]
        if not files: return reply(400, "no file in the form")
        data = files[0][2]
    if bad := console.step_error(data): return reply(*bad)
    up = jread(uf)
    if up["used"]: return reply(410, "this upload link was already used")
    console.save_step(pd, data, nm)
    console.wj(uf, {**up, "used": True}); console.append_log(pd, f"STEP uploaded ({len(data)} bytes)" + (f" as mating part {nm}" if nm else ""), "mcp")  # neutral: the server cannot tell the browser upload page from a curl PUT
    return reply(200, "uploaded", True)


def main(argv=None):
    """python mcp_server.py: streamable HTTP on 127.0.0.1:PORT/mcp with DNS-rebinding protection. python mcp_server.py --stdio: the MCP client starts the app and talks over stdin/stdout (nothing else may print there)."""
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv != ["--stdio"]: sys.exit("usage: python mcp_server.py [--stdio]")
    for pd in console.part_dirs():
        try: state(pd)  # jobs cut off by an app or PC restart are marked failed now, not when someone next asks
        except Exception as e: print(f"startup check of {pd.name} failed: {e!r}", file=sys.stderr, flush=True)
    if argv: return mcp.run("stdio")
    print(f"MCP server on {BASE}/mcp  parts={console.PARTS}", flush=True)
    mcp.run("streamable-http", host=HOST, port=PORT, transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=True, allowed_hosts=ALLOWED_HOSTS, allowed_origins=ALLOWED_ORIGINS))


if __name__ == "__main__":
    main()
