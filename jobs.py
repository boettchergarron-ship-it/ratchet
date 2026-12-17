"""The one place engine runs start: python jobs.py <part_dir> [mode]   (same exit codes as engine.py)
Waits for the engine queue, runs engine.py (or, for a mode in contract.CHAINS, its scripts in order) on the part folder, keeps the last finished
result when a run is refused or fails, and writes the exit code to <part>/.mcp/rc when it ends.
Modes: topology runs topo, recon, engine, dfm, export as one job; frame runs frame.py (no queue); faces just runs engine.py faces.
Exit codes: 0 passed, 1 finished but a check failed, 2 tool failure, 5 setup refused."""
import json, os, shutil, subprocess, sys, threading, time
from pathlib import Path
import contract, oskit

HERE = Path(__file__).resolve().parent
STAGE_TIMEOUT_S = contract.RUN_LIMIT_S  # per chain script: the run time limit (RUN_TIME_LIMIT_MIN), so a raised limit holds for topology stages too
POST_SOLVE = ("dfm", "export")  # chain stages after the confirming solve
CHAINS = contract.CHAINS  # the only multi-script runs: a whitelist of script names (<name>.py), never taken from a caller; jobs.py <part_dir> topology
EXTRA = contract.EXTRA_ANALYSES  # the brief's Analyses checkboxes a full solve runs too (contract.py)
STAGE_LABEL = {"topo": "optimising the shape", "recon": "rebuilding the part", "engine": "confirming solve", "dfm": "checking manufacturability", "export": "exporting the files", "frame": "solving the frame"}  # P1 labels of the chain stages
STAGE_PHASE = {"topo": "optimize", "recon": "optimize", "engine": "solve", "dfm": "dfm", "export": "export", "frame": "solve"}  # P1 phase of each chain stage
ENGINE_SHARE = 90  # a full solve's engine run takes 0 to ENGINE_SHARE of the job's progress; the ticked extra analyses take the rest


def run_stage(cmd, env=None, timeout=None):
    """Runs one chain script (inherits stdout, stderr) and returns its exit code. Past timeout (default STAGE_TIMEOUT_S) it kills the
    script's whole process tree (the script, gmsh, ccx), not just the python child, and raises subprocess.TimeoutExpired."""
    p = subprocess.Popen(cmd, env=env)
    try: return p.wait(timeout=STAGE_TIMEOUT_S if timeout is None else timeout)
    except subprocess.TimeoutExpired:
        oskit.kill_tree(p.pid); p.wait()
        raise


def run_chain(pd, mode, env=None, mark=lambda s: None):
    """Runs the scripts of CHAINS[mode] on pd and stops at the first non-zero exit (that stage's rc: 1 = finished but a check failed, 2 / 5 = no result);
    an exit 1 of the confirming solve or a post-solve stage does not stop DFM and export, and the job returns the first exit 1 and its stage.
    recon's 6 and 7 (refused layout) count as 5, an unexpected code as 2. Returns (rc, stage)."""
    first, stages = None, CHAINS[mode]
    for i, s in enumerate(stages):
        mark(s); print(f"[jobs] stage {s}", flush=True)
        lo, hi = 100 * i // len(stages), 100 * (i + 1) // len(stages)  # this stage's share of the job's progress (P1)
        contract.write_progress(pd, lo, f"Step {i + 1} of {len(stages)}: {STAGE_LABEL.get(s, s)}", STAGE_PHASE.get(s, "solve"), i + 1, len(stages))
        senv = dict(os.environ if env is None else env, RATCHET_PROGRESS_SPAN=f"{pd}|{lo},{hi},{i + 1},{len(stages)}") if s == "engine" else env  # the engine reports inside its share; the other stages report their start only
        r = run_stage([sys.executable, str(HERE / f"{s}.py"), str(pd)], env=senv)
        rc = 5 if r in (6, 7) else r if r in (0, 1, 2, 5) else 2
        if rc == 2 and s in POST_SOLVE:  # the confirming solve finished: a DFM or export tool failure (both can be redone: check_dfm, export_part) does not throw the result away
            print(f"[jobs] stage {s} failed (tool failure) after the confirming solve: the optimised part and its results are kept; job ends exit 1", flush=True)
            rc = 1
        # a confirming solve that finished but failed a check (exit 1) still has a rebuilt part and a result, so DFM and export
        # run on it; the job ends with the first stage's exit 1 (that stage names what failed)
        if rc and not (rc == 1 and (s == "engine" or s in POST_SOLVE)): return rc, s
        if rc and first is None: first = (rc, s)
    return first if first else (0, "done")


def mark_stage(pd, s):
    (pd / ".mcp").mkdir(exist_ok=True); (pd / ".mcp" / "stage").write_text(s, encoding="utf-8")


def watch_cancel(pd):
    """A stop asked for by the console (Stop job writes .mcp/cancel; it cannot signal this process): kill this job's whole process tree (jobs.py, the engine, gmsh, ccx), as cancel_job does."""
    f = pd / ".mcp" / "cancel"
    def run():
        while not f.exists(): time.sleep(1)
        print("[jobs] stopped from the console (Stop job)", flush=True)
        oskit.kill_tree(os.getpid())
    threading.Thread(target=run, daemon=True).start()


def main(argv):
    pd, args = Path(argv[0]).resolve(), argv[1:]
    if args[:1] == ["faces"]: sys.exit(subprocess.call([sys.executable, str(HERE / "engine.py"), str(pd), *args]))
    sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE / "console"))
    import server as console
    stage = "engine"
    chained = bool(args[:1]) and args[0] in CHAINS
    try:
        if chained and args[0] != "frame": set_aside_pics(pd)  # the pictures of the last run must not be returned as this run's; a local engine run sets them aside itself once it leaves the queue
        watch_cancel(pd)
        queue_lock_file = wait_turn(lambda msg, **kw: console.append_log(pd, msg, "queue", **kw)) if args[:1] != ["frame"] else None  # the open lock file: keep this name bound so the lock stays held until the job ends (it is never read); queued, not running, until the engine queue is free
        contract.write_progress(pd, 0, "Starting the run", "mesh", reset=True)  # P1: a new job starts at 0 (the queue wait does not count)
        keep_static(pd, args)  # before the optimise run overwrites results.json
        if chained:
            rc, stage = run_chain(pd, args[0], mark=lambda s: mark_stage(pd, s)); mark_stage(pd, stage)  # inherits stdout, stderr and the environment
        else:  # inherits stdout and stderr; its progress share is the whole job (or the engine's part of a full solve)
            rc = subprocess.call([sys.executable, str(HERE / "engine.py"), str(pd), *args], env=dict(os.environ, RATCHET_PROGRESS_SPAN=f"{pd}|0,{ENGINE_SHARE if not args else 100},1,1"))
        if not args and rc in (0, 1): extra_analyses(pd, lambda msg: console.append_log(pd, msg))  # a full solve also runs the ticked Analyses (after the main result, which it leaves alone)
    except BaseException as e:  # the run never completed: a tool failure
        print(f"[jobs] run failed: {e!r}", flush=True); rc = 2
    if rc not in (0, 1, 2, 5):  # a killed engine (OOM: -9 or 137, a signal) or a code the engine never uses: no result, so a tool failure like exit 2 (run_chain does the same)
        print(f"[jobs] engine ended with unexpected exit code {rc}", flush=True); rc = 2
    if rc in (2, 5):  # the feed says the run failed and why
        try: why = console.fail_cause((pd / ".mcp" / "engine.out").read_text(encoding="utf-8", errors="replace"))
        except (OSError, NameError): why = ""
        lead = (contract.refusal(pd) if chained else contract.REFUSED) if rc == 5 else "Run failed"  # "before any solve" only when nothing solved
        console.append_log(pd, f"{lead} (exit {rc}{', stage ' + stage if stage != 'engine' else ''})" + (f": {why}" if why else ""))
    if args[:1] != ["mesh"]:  # a mesh-only run solved nothing: the setup of the last result and its static copy stay as they are
        solved_setup(pd, rc)
        keep_static(pd, args, rc)
    if not (rc in (2, 5) and keep_prev(pd)): shutil.rmtree(pd / ".mcp" / "prev-pics", ignore_errors=True)
    if rc in (0, 1): contract.write_progress(pd, 100, "Done", "done")  # P1: the last write of a job
    else: contract.write_progress(pd, None, "Run failed", "failed")
    (pd / ".mcp").mkdir(exist_ok=True); (pd / ".mcp" / "rc").write_text(str(rc), encoding="utf-8")  # the server reads this when the process is gone
    sys.exit(rc)


def extra_setup(S, name):
    """The solved setup.json as a vibration or buckling run of the same part (its own analyses/<name>/ folder). Static-only parts (steps, probes, criteria,
    fatigue, fdm) are left out; a shell has no such analysis, so None."""
    if S.get("shell"): return None
    key, n = EXTRA[name]
    d = {k: v for k, v in S.items() if k not in ("analysis", "optimize", "steps", "probes", "convergence", "checks", "criteria", "fatigue", "fdm", "modes", "buckle", "loads")}  # convergence and checks name probes, which are left out
    d.update(analysis=name, criteria={}, loads=S.get("loads", []) if name == "buckle" else [], **{key: n})
    return d


def extra_analyses(pd, note):
    """Runs each ticked vibration or buckling checkbox (brief.analyses) on the part after a full solve: staged into analyses/<name>/ (the console shows its
    results.json beside the main result), with the setup from extra_setup. A failed extra run is noted and leaves the main result as it is."""
    try:
        ticked = [a for a in dict.fromkeys(json.loads((pd / "brief.json").read_text(encoding="utf-8")).get("analyses") or []) if a in EXTRA]
        for name in EXTRA:  # an unticked extra analysis the console ran is no longer part of the part: its marked folder goes on this solve (one the AI made over MCP has no marker and stays)
            if name not in ticked and (pd / "analyses" / name / contract.EXTRA_MARK).is_file(): shutil.rmtree(pd / "analyses" / name, ignore_errors=True)
        if not ticked: return
        from size import stage, run_engine
        S = json.loads((pd / "setup.json").read_text(encoding="utf-8"))
        for i, name in enumerate(ticked):
            lo, hi = ENGINE_SHARE + (100 - ENGINE_SHARE) * i // len(ticked), ENGINE_SHARE + (100 - ENGINE_SHARE) * (i + 1) // len(ticked)  # this analysis's share of the job's progress (P1)
            d = extra_setup(S, name)
            if d is None: note(f"Extra analysis {name} skipped: the setup is a shell, which has no {name} analysis"); continue
            sp = pd / ".mcp" / f"analysis-{name}.json"; sp.parent.mkdir(parents=True, exist_ok=True)
            sp.write_text(json.dumps(d, indent=1), encoding="utf-8")
            stage(str(pd), str(pd / "analyses" / name), f".mcp/analysis-{name}.json", None)  # setup, brief, cad sources and inputs, as the optimize confirm does
            (pd / "analyses" / name / contract.EXTRA_MARK).write_text(f"{name}: run because brief.analyses ticks it\n", encoding="utf-8")  # marks the folder as one jobs.py ran for a ticked checkbox
            contract.write_progress(pd, lo, f"Running the {name} analysis", "extra", i + 1, len(ticked))
            os.environ["RATCHET_PROGRESS_SPAN"] = f"{pd}|{lo},{hi},{i + 1},{len(ticked)}"  # the engine run inherits it (engine.py pops it)
            try: rc = run_engine(str(pd / "analyses" / name))
            finally: os.environ.pop("RATCHET_PROGRESS_SPAN", None)
            if rc in (0, 1): note(f"Extra analysis {name} solved: its results are in analyses/{name}/")
            else: note(f"Extra analysis {name} did not solve (exit {rc}): see analyses/{name}/fea/ log; the main result is unchanged")
    except Exception as e: note(f"Extra analyses stopped: {e!r}; the main result is unchanged")


def solved_setup(pd, rc):
    """The setup.json of the last finished run is kept in .mcp/solved-setup.json. A refused or failed run (exit 2 or 5) leaves its own setup.json on disk, so it is put back from that copy:
    get_setup then shows the setup that produced the result, not the refused one."""
    m, S = pd / ".mcp", pd / "setup.json"
    if rc in (0, 1) and (pd / "results.json").is_file() and S.is_file():
        m.mkdir(parents=True, exist_ok=True); shutil.copy(S, m / "solved-setup.json")
    elif rc in (2, 5): restore_solved(pd)


def restore_solved(pd):
    """Puts back the setup.json the last finished result came from (.mcp/solved-setup.json), over a refused, failed or stopped run's own setup
    (solved_setup and the console's restore_prev share this). True when it did."""
    src = pd / ".mcp" / "solved-setup.json"
    if not src.is_file(): return False
    shutil.copy(src, pd / "setup.json")
    return True


def keep_static(pd, args, rc=None):
    """The static verdict kept for the Analysis step. Before an optimise run (topology) overwrites results.json, the static result it replaces is
    copied to .mcp/results-static.json (once: a later optimise keeps that same static verdict). A finished run that is not an optimise and wrote
    results.json has a new verdict of its own, so the copy goes. rc None is the start of the run."""
    m, A = pd / ".mcp", pd / ".mcp" / "results-static.json"
    if args[:1] == ["topology"]:
        if rc is None and not A.is_file():
            src = next((f for f in (pd / "results.json", m / "prev-results.json") if f.is_file()), None)  # a queued rerun has set results.json aside
            if src: m.mkdir(parents=True, exist_ok=True); shutil.copy(src, A)
    elif rc in (0, 1) and (pd / "results.json").is_file(): A.unlink(missing_ok=True)


def wait_turn(note=lambda msg: None):
    """Waits for the engine queue (engine.py queue(), the same oskit lock) before the job's first script starts, with the same
    contract.QUEUE_WAIT / QUEUE_TURN lines, so job_status and the console say queued, not running, while another
    part's run holds it (a topology job read "running" for its first seconds). The lock stays held (the open file is
    returned; it is released when this process exits) and ENGINE_LOCK_HELD tells the engine and topo.py, our children, not to wait
    for it again: releasing it here let another part's run slip in, so the queue lines printed twice.
    note(msg, **fields) writes the log line; the queue lines carry ev "queue-wait" / "queue-turn"."""
    lk = oskit.lock_path(); f = oskit.open_lock(lk)
    if not oskit.try_lock(f):
        print(f"{contract.QUEUE_MARK} {contract.QUEUE_WAIT_MSG}", flush=True); note(contract.QUEUE_WAIT_MSG, ev="queue-wait")
        oskit.lock(f)
        print(f"{contract.QUEUE_MARK} {contract.QUEUE_TURN_MSG}", flush=True); note(contract.QUEUE_TURN_MSG, ev="queue-turn")
    try: Path(lk + ".run").write_text(str(time.time()), encoding="utf-8")  # when the run holding the queue started (console.queue_info), as engine.queue() writes it; no part in it
    except OSError: pass
    os.environ["ENGINE_LOCK_HELD"] = "1"
    return f


def set_aside_pics(pd):
    """Moves pics/ to .mcp/prev-pics, as engine.py does for a plain run: the console keeps showing them with the set-aside result while
    this run is queued or running, and keep_prev puts them back if it writes no result (a topology job deleted them, so the kept
    result's pictures were 404 for the whole run)."""
    shutil.rmtree(pd / ".mcp" / "prev-pics", ignore_errors=True)
    if (pd / "pics").is_dir(): (pd / ".mcp").mkdir(parents=True, exist_ok=True); os.replace(pd / "pics", pd / ".mcp" / "prev-pics")


def keep_prev(pd):
    """A refused or failed run (exit 2 or 5), or a stopped one (console.restore_prev), that wrote no result puts back the last finished one and its pictures,
    which launch() and engine.py set aside, so a refusal (e.g. over the node limit) never costs the earlier result. True when it did."""
    m = pd / ".mcp"
    if (pd / "results.json").exists() or not (m / "prev-results.json").is_file(): return False
    os.replace(m / "prev-results.json", pd / "results.json")
    if (m / "prev-pics").is_dir():  # the pictures that go with the kept result (any in pics/ now are the unfinished run's)
        shutil.rmtree(pd / "pics", ignore_errors=True); os.replace(m / "prev-pics", pd / "pics")
    (m / "kept-prev").write_text("1", encoding="utf-8")
    print("[jobs] this run wrote no result: the previous finished result is kept (job_results shows it)", flush=True)
    return True


if __name__ == "__main__":
    for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding="utf-8", errors="replace")  # UTF-8 stdout whatever the Windows code page
    if len(sys.argv) < 2: raise SystemExit(__doc__)
    main(sys.argv[1:])
