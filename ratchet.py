"""Ratchet on your PC: starts the console (http://127.0.0.1:8080) and the MCP server (http://127.0.0.1:8081/mcp),
waits until both answer, shows the console in its own Ratchet window and prints how to connect an AI client.
Closing the window (or Ctrl+C, or terminating this process) stops both servers.

Run from the repository folder:  pixi run start   (or: python ratchet.py)
  --browser   open the console in your web browser instead of a window (also used when no GUI backend is installed)
Settings: PORT (console, 8080), MCP_PORT (MCP, 8081), RATCHET_HOME, RATCHET_CCX, RUN_TIME_LIMIT_MIN.
They come from the environment, or from a .env file next to this script (values already set in the environment win)."""
import os
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

APP = Path(__file__).resolve().parent
STARTUP_TIMEOUT_S = 120
RESTART_EXIT = 75  # the console exits with this after an update it applied (console/server.py UPDATE_EXIT): start both again


sys.path.insert(0, str(APP))
import oskit  # first: the environment's DLL folders go on PATH for this launcher and every child it starts (oskit.fix_dll_path)
from contract import load_env_file  # one .env reader for every program (contract.py also applies it at import)


class ChildJob:
    """Windows: the servers join a job object that kills them when ratchet.py exits, even if it is terminated."""

    def __init__(self):
        import ctypes
        from ctypes import wintypes

        class BasicLimit(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                        ("SchedulingClass", wintypes.DWORD)]

        class IoCounters(ctypes.Structure):
            _fields_ = [(name, ctypes.c_uint64) for name in ("ReadOperationCount", "WriteOperationCount",
                        "OtherOperationCount", "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

        class ExtendedLimit(ctypes.Structure):
            _fields_ = [("BasicLimitInformation", BasicLimit), ("IoInfo", IoCounters),
                        ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

        self._ctypes, self._wintypes = ctypes, wintypes
        self._k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        self._k32.CreateJobObjectW.restype = wintypes.HANDLE
        self._k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        self._k32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        self._k32.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        self._handle = self._k32.CreateJobObjectW(None, None)
        info = ExtendedLimit()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        self._k32.SetInformationJobObject(self._handle, 9, ctypes.byref(info), ctypes.sizeof(info))  # 9 = ExtendedLimitInformation

    def add(self, proc):
        if not self._k32.AssignProcessToJobObject(self._handle, int(proc._handle)):
            print(f"warning: could not tie {proc.args[1]} to ratchet.py; stop it by hand if ratchet.py is killed", flush=True)


def start_server(script, env):
    kwargs = {"cwd": APP, "env": env}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP  # Ctrl+C reaches only ratchet.py, which stops the servers
    else:
        kwargs["start_new_session"] = True
    proc = subprocess.Popen([sys.executable, str(APP / script)], **kwargs)
    if JOB is not None:
        JOB.add(proc)
    return proc


def wait_until_up(url, proc, name):
    deadline = time.monotonic() + STARTUP_TIMEOUT_S
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"{name} stopped during startup (exit code {proc.returncode}); see the messages above")
        try:
            urllib.request.urlopen(url, timeout=2).close()
            return
        except urllib.error.HTTPError:
            return  # it answers, with an HTTP error status: it is up
        except OSError:
            time.sleep(0.5)
    raise RuntimeError(f"{name} did not answer at {url} within {STARTUP_TIMEOUT_S} s")


def port_free(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


def stop_servers(procs):
    for p in procs:
        if p.poll() is None:
            p.terminate()
    for p in procs:
        try:
            p.wait(timeout=10)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()


def gui_available():
    """True when pywebview finds a GUI backend (WebView2 on Windows, GTK or Qt on Linux, Cocoa on macOS)."""
    try:
        from webview.guilib import initialize
        initialize()
        return True
    except Exception as e:  # pywebview raises WebViewException when no backend is installed
        print(f"note: no GUI backend for the Ratchet window ({e}); opening the console in your browser", flush=True)
        return False


def run_window(console_url, serve):
    """Show the console in a Ratchet window while serve(window_closed) watches the servers.
    Returns 0 when the window closes, or serve's code when a server stops for good."""
    import webview
    webview.settings["ALLOW_DOWNLOADS"] = True            # downloads go through a Save As dialog
    webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True  # links to other sites open in the system browser
    window = webview.create_window("Ratchet", console_url, width=1280, height=860, min_size=(900, 600))
    result = {"code": 0}
    window_closed = threading.Event()

    def watch():
        result["code"] = serve(window_closed)  # returns right after the window closes, or when a server stops for good
        if not window_closed.is_set():
            window.destroy()
    watcher = threading.Thread(target=watch, daemon=True)  # daemon: it must not keep the process alive after the window closes
    watcher.start()
    webview.start(private_mode=False)  # private_mode=False keeps site storage between runs, as the browser did
    window_closed.set()
    watcher.join()  # a restart after an update finishes first, so the caller stops the servers that are really running
    return result["code"]


def main(argv=None):
    global JOB
    argv = sys.argv[1:] if argv is None else argv
    use_browser = "--browser" in argv
    load_env_file(APP / ".env")
    console_port = int(os.environ.get("PORT") or 8080)
    mcp_port = int(os.environ.get("MCP_PORT") or 8081)
    for port, name in ((console_port, "PORT (console)"), (mcp_port, "MCP_PORT (MCP server)")):
        if not port_free(port):
            sys.exit(f"Port {port} is already in use ({name}). Stop the other program or set {name.split(' ')[0]} to a free port.")
    use_window = not use_browser and gui_available()

    console_url = f"http://localhost:{console_port}"
    mcp_url = f"http://127.0.0.1:{mcp_port}/mcp"
    env = dict(os.environ, PORT=str(console_port), MCP_PORT=str(mcp_port),
               MCP_URL=f"http://127.0.0.1:{mcp_port}", CONSOLE_URL=console_url,
               RATCHET_LAUNCHER="1")  # tells the console it runs under this script, which restarts it after an update (exit RESTART_EXIT)
    env.pop("APP_PORT", None)
    JOB = ChildJob() if os.name == "nt" else None

    def on_term(signum, frame):
        raise KeyboardInterrupt  # SIGTERM takes the same clean stop path as Ctrl+C
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, on_term)

    procs = []  # the running console and MCP server, in that order

    def start_both():
        procs.clear()
        procs.append(start_server("console/server.py", env))
        procs.append(start_server("mcp_server.py", env))
        wait_until_up(console_url, procs[0], "console")
        wait_until_up(f"http://127.0.0.1:{mcp_port}/mcp", procs[1], "MCP server")

    def serve(window_closed=None):
        """Watch the servers: returns 1 when one stops for good, 0 when the Ratchet window closes.
        A console that exits with RESTART_EXIT applied an update: both start again and the open console page reloads itself."""
        while True:
            if window_closed.wait(1) if window_closed else time.sleep(1):
                return 0
            for name, p in zip(("console", "MCP server"), procs):
                if p.poll() is None:
                    continue
                if name != "console" or p.returncode != RESTART_EXIT:
                    print(f"{name} stopped (exit code {p.returncode}); stopping the other server.", flush=True)
                    return 1
                print("Ratchet was updated; starting both servers again.", flush=True)
                stop_servers(procs)
                try:
                    start_both()
                except RuntimeError as e:
                    print(f"error: {e}", flush=True)
                    return 1
                print("Ratchet is running again.", flush=True)
                break

    try:
        start_both()
        print("\nRatchet is running.", flush=True)
        print(f"  Console:    {console_url}   ({'in the Ratchet window' if use_window else 'opening in your browser'})", flush=True)
        print(f"  MCP URL:    {mcp_url}", flush=True)
        print("\nConnect an AI client:", flush=True)
        print(f"  Claude Code:       claude mcp add --transport http ratchet {mcp_url}", flush=True)
        print(f"  Other HTTP MCP:    add a server with the URL {mcp_url}", flush=True)
        print("  Stdio MCP clients: pixi run mcp-stdio   (from the repository folder)", flush=True)
        print("\nPress Ctrl+C to stop both servers.\n", flush=True)
        if use_window:
            return run_window(console_url, serve)
        webbrowser.open(console_url)
        return serve()
    except KeyboardInterrupt:
        print("\nStopping Ratchet...", flush=True)
        return 0
    except RuntimeError as e:
        print(f"error: {e}", flush=True)
        return 1
    finally:
        stop_servers(procs)
        print("Both servers stopped.", flush=True)


JOB = None

if __name__ == "__main__":
    sys.exit(main())
