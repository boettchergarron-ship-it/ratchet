"""Ratchet on your PC: starts the console (http://127.0.0.1:8080) and the MCP server (http://127.0.0.1:8081/mcp),
waits until both answer, opens the console in your browser and prints how to connect an AI client.
Ctrl+C (or terminating this process) stops both servers.

Run from the repository folder:  pixi run start   (or: python ratchet.py)
Settings: PORT (console, 8080), MCP_PORT (MCP, 8081), RATCHET_HOME, RATCHET_CCX, RUN_TIME_LIMIT_MIN.
They come from the environment, or from a .env file next to this script (values already set in the environment win)."""
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

APP = Path(__file__).resolve().parent
STARTUP_TIMEOUT_S = 120


sys.path.insert(0, str(APP))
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


def main():
    global JOB
    load_env_file(APP / ".env")
    console_port = int(os.environ.get("PORT") or 8080)
    mcp_port = int(os.environ.get("MCP_PORT") or 8081)
    for port, name in ((console_port, "PORT (console)"), (mcp_port, "MCP_PORT (MCP server)")):
        if not port_free(port):
            sys.exit(f"Port {port} is already in use ({name}). Stop the other program or set {name.split(' ')[0]} to a free port.")

    console_url = f"http://localhost:{console_port}"
    mcp_url = f"http://127.0.0.1:{mcp_port}/mcp"
    env = dict(os.environ, PORT=str(console_port), MCP_PORT=str(mcp_port),
               MCP_URL=f"http://127.0.0.1:{mcp_port}", CONSOLE_URL=console_url)
    env.pop("APP_PORT", None)
    JOB = ChildJob() if os.name == "nt" else None

    def on_term(signum, frame):
        raise KeyboardInterrupt  # SIGTERM takes the same clean stop path as Ctrl+C
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, on_term)

    procs = []
    try:
        console = start_server("console/server.py", env)
        procs.append(console)
        mcp = start_server("mcp_server.py", env)
        procs.append(mcp)
        wait_until_up(console_url, console, "console")
        wait_until_up(f"http://127.0.0.1:{mcp_port}/mcp", mcp, "MCP server")
        print("\nRatchet is running.", flush=True)
        print(f"  Console:    {console_url}   (opening in your browser)", flush=True)
        print(f"  MCP URL:    {mcp_url}", flush=True)
        print("\nConnect an AI client:", flush=True)
        print(f"  Claude Code:       claude mcp add --transport http ratchet {mcp_url}", flush=True)
        print(f"  Other HTTP MCP:    add a server with the URL {mcp_url}", flush=True)
        print("  Stdio MCP clients: pixi run mcp-stdio   (from the repository folder)", flush=True)
        print("\nPress Ctrl+C to stop both servers.\n", flush=True)
        webbrowser.open(console_url)
        while True:
            time.sleep(1)
            for name, p in (("console", console), ("MCP server", mcp)):
                if p.poll() is not None:
                    print(f"{name} stopped (exit code {p.returncode}); stopping the other server.", flush=True)
                    return 1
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
