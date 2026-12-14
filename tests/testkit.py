"""Native test helpers. The tests run app scripts with the
Python of the pixi environment (start the tests with `pixi run python tests/test_x.py`, so sys.executable is that Python)."""
import os, shutil, subprocess, sys
from pathlib import Path

APP = Path(__file__).resolve().parents[1]  # the app folder, one level above tests/
sys.path.insert(0, str(APP))  # the app modules (engine.py, oskit.py, ...) are imported from there
PY = sys.executable
RUN_OUTPUTS = ("mesh", "fea", "viz", "export", "pics", "optimize", "analyses", ".mcp", ".console")  # never copied into a test part


def run(script, *args, env=None, timeout=None, cwd=APP, stdin=None):
    """Runs <script> with the environment's Python; returns the CompletedProcess (text, stdout and stderr captured)."""
    return subprocess.run([PY, str(APP / script), *map(str, args)], cwd=cwd, input=stdin, capture_output=True, text=True,
                          env={**os.environ, **(env or {})}, timeout=timeout)


def copy_part(name, dest_root, src_root=APP / "parts"):
    """Copies parts/<name> into dest_root without earlier run outputs; returns the copy's path."""
    dst = Path(dest_root) / name
    shutil.copytree(Path(src_root) / name, dst, ignore=shutil.ignore_patterns(*RUN_OUTPUTS), dirs_exist_ok=True)
    return dst
