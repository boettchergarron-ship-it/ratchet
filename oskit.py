"""Cross-platform helpers for the local app (Windows, macOS, Linux): the one-run-at-a-time engine lock, child process
groups and their cleanup, and the localhost check both web servers apply to every request.
engine.py, topo.py, jobs.py, mcp_server.py and console/server.py use these instead of fcntl, killpg or sh."""
import os, subprocess, sys, time
from pathlib import Path

import contract

LOOPBACK = ("localhost", "127.0.0.1", "[::1]")


def env_dll_dirs(prefix=None):
    """The folders `conda activate` / `pixi run` put first on PATH for an environment: its own DLLs (numpy's BLAS/LAPACK shims, mkl, gmsh, ccx)
    live in Library/bin, never next to python.exe. Empty off Windows, and for a Python that is not an environment (no Library/bin)."""
    if os.name != "nt":
        return []
    p = Path(prefix or sys.prefix)
    if not (p / "Library" / "bin").is_dir() and prefix is None and getattr(sys, "base_prefix", None):
        p = Path(sys.base_prefix)
    if not (p / "Library" / "bin").is_dir():
        return []
    return [str(d) for d in (p, p / "Library" / "mingw-w64" / "bin", p / "Library" / "usr" / "bin", p / "Library" / "bin", p / "Scripts", p / "bin") if d.is_dir()]


_DLL_HANDLES = []
_DLL_ADDED = set()


def fix_dll_path(prefix=None):
    """Makes an environment's python work without activation (started as <env>/python.exe, not under `pixi run`): without Library/bin on PATH
    every numpy BLAS/LAPACK call dies with exit code 3228369023 (0xC06D007F, delay-load procedure not found). Puts the env's DLL folders first on
    PATH (every child process inherits it: the engine, the mesher, a restart) and registers them for this process. Safe to call twice.
    Runs when oskit is imported, so every program imports oskit before numpy. Returns the folders put first."""
    dirs = env_dll_dirs(prefix)
    if not dirs:
        return []
    old = [d for d in os.environ.get("PATH", "").split(os.pathsep) if d]
    os.environ["PATH"] = os.pathsep.join(dirs + [d for d in old if os.path.normcase(d) not in {os.path.normcase(x) for x in dirs}])
    for d in dirs:
        k = os.path.normcase(d)
        if k in _DLL_ADDED:
            continue
        try:
            _DLL_HANDLES.append(os.add_dll_directory(d))
            _DLL_ADDED.add(k)
        except (OSError, AttributeError):
            pass
    return dirs


fix_dll_path()


def lock_path():
    """The engine lock file: ENGINE_LOCK, else <data home>/engine.lock."""
    p = Path(os.environ.get("ENGINE_LOCK") or contract.data_home() / "engine.lock")
    p.parent.mkdir(parents=True, exist_ok=True)
    return str(p)


def open_lock(path=None):
    """Opens (creating) the lock file; keep the returned file open for as long as the lock must be held."""
    return open(path or lock_path(), "a+", encoding="utf-8")


def try_lock(f):
    """Takes the exclusive lock on an open lock file without waiting; True when this process now holds it."""
    try:
        if os.name == "nt":
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except OSError:  # BlockingIOError on POSIX, PermissionError on Windows: someone else holds it
        return False


def lock(f, poll_s=0.5):
    """Waits for the exclusive lock. It is released when the file is closed or the process exits."""
    if os.name != "nt":
        import fcntl
        fcntl.flock(f, fcntl.LOCK_EX)
        return
    while not try_lock(f):  # msvcrt has no blocking wait without a retry limit
        time.sleep(poll_s)


def new_group():
    """Popen keyword arguments that start a child in its own process group, so kill_tree can stop it and its children."""
    return {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}


def kill_tree(pid):
    """Kills a process and every child it started (the engine, gmsh, ccx). True when the process existed."""
    import psutil
    try:
        root = psutil.Process(pid)
    except psutil.NoSuchProcess:
        return False
    procs = root.children(recursive=True) + [root]
    for p in procs:
        try:
            p.kill()
        except psutil.NoSuchProcess:
            pass
    psutil.wait_procs(procs, timeout=5)
    return True


def cmdline_has(pid, *needles):
    """True when the process with this pid is still running and its command line contains every needle (guards pid reuse)."""
    import psutil
    try:
        line = " ".join(psutil.Process(pid).cmdline())
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return False
    return all(str(n) in line for n in needles)


def same_path(a, b):
    """True when a and b name the same folder or file as text: slash direction, case (Windows) and 8.3 short names (realpath expands them) do not matter."""
    n = lambda x: os.path.normcase(os.path.realpath(str(x)))
    return n(a) == n(b)


def cmdline_runs(pid, script, folder):
    """True when the live process pid runs `<script> <folder> ...`: one argument is the script's file name and another names this exact folder
    (compared as a path, so an 8.3 short or long form, either slash or any case on Windows all match, and part-1 never matches part-10)."""
    import psutil
    try: args = psutil.Process(pid).cmdline()
    except (psutil.NoSuchProcess, psutil.AccessDenied): return False
    return any(os.path.basename(x) == script for x in args) and any(same_path(x, folder) for x in args if x)


def local_request_ok(host, origin, port):
    """The local servers have no sign-in, so they answer only requests that come from this computer.
    host: the Host header (a page that rebinds its own name to 127.0.0.1 still sends its own name, so it is refused);
    origin: the Origin header, if any (a web page on another site sends its own origin, so it is refused)."""
    names = {f"{h}:{port}" for h in LOOPBACK} | (set(LOOPBACK) if int(port) == 80 else set())
    if (host or "").lower() not in names:
        return False
    return not origin or origin.lower() in {f"http://{n}" for n in names}
