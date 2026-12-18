"""Runs every test file of the app on this machine and prints a pass/fail table. Exit 1 when any test file fails.

Run from the repository folder:  pixi run test   (or: python run_tests.py)
- tests/test_*.py and console/test_server.py: each file as its own script with this Python. Only a file with test_
  functions and no top-level sys.exit / __main__ block (it would do nothing as a script) goes through pytest, because
  files that call sys.exit at import break pytest collection.
- console/test/*.mjs, bridge/test_bridge.js, bridge-onshape/test_bridge.js: with node
- tests/test_part_layout.py and tests/test_part_text.py open the console in a browser and need Playwright, which is not
  in the pixi environment. Without it they are listed as SKIP and "not run", not as failed. Run them with a Python that
  has pytest and playwright:  python -m pytest tests/test_part_layout.py tests/test_part_text.py
- tests/test_bench.py (the long engine benchmark, about an hour) is skipped; run it with `pixi run bench`, or pass --bench here
"""
import ast
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

APP = Path(__file__).resolve().parent
TIMEOUT_S = 5400  # one file; a file that runs longer counts as failed (tests/test_engine.py takes 47 to 60+ min on GitHub runners)
TAIL_LINES = 25  # output lines shown for a failed file
LONG = {"test_bench.py"}  # skipped unless --bench is given


def runs_as_script(path):
    """True when the file runs its checks itself: it has a __main__ block or a top-level sys.exit (not inside a def)."""
    tree = ast.parse(path.read_text(encoding="utf-8", errors="replace"))
    stack = list(tree.body)
    while stack:
        node = stack.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            continue
        if isinstance(node, ast.Compare) and any(isinstance(c, ast.Constant) and c.value == "__main__" for c in node.comparators):
            return True
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr == "exit" \
                and isinstance(node.func.value, ast.Name) and node.func.value.id == "sys":
            return True
        stack.extend(ast.iter_child_nodes(node))
    return not any(isinstance(n, ast.FunctionDef) and n.name.startswith("test_") for n in ast.walk(tree))


def discover(with_bench=False):
    """Returns [(label, command)] for every test file, in a fixed order."""
    tests = []
    for path in sorted((APP / "tests").glob("test_*.py")) + [APP / "console" / "test_server.py", APP / "console" / "test_examples.py"]:
        if path.name in LONG and not with_bench:
            continue
        if runs_as_script(path):
            command = [sys.executable, str(path)]
        else:
            command = [sys.executable, "-m", "pytest", "-q", "-rs", "-p", "no:cacheprovider", str(path)]
        tests.append((path.relative_to(APP).as_posix(), command))
    node_tests = sorted((APP / "console" / "test").glob("*.mjs"))
    node_tests += [APP / "bridge" / "test_bridge.js", APP / "bridge-onshape" / "test_bridge.js"]
    for path in node_tests:
        tests.append((path.relative_to(APP).as_posix(), ["node", str(path)]))
    return tests


def run_one(label, command, node):
    if command[0] == "node":
        command = [node, *command[1:]]
    env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    started = time.monotonic()
    try:
        done = subprocess.run(command, cwd=APP, env=env, capture_output=True, text=True, encoding="utf-8",
                              errors="replace", timeout=TIMEOUT_S)
        output = (done.stdout or "") + (done.stderr or "")
        # pytest exit 5 = no test ran: the whole file skipped itself (the browser tests do without Playwright)
        not_run = done.returncode == 5 and "pytest" in command and "SKIPPED" in output
        status = "PASS" if done.returncode == 0 else "SKIP" if not_run else "FAIL"
    except subprocess.TimeoutExpired as e:
        output = ((e.stdout or b"").decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or ""))
        output += f"\ntimed out after {TIMEOUT_S} s"
        status = "FAIL"
    return status, time.monotonic() - started, output


def main():
    node = shutil.which("node")
    tests = discover(with_bench="--bench" in sys.argv[1:])
    results = []
    for label, command in tests:
        if command[0] == "node" and node is None:
            results.append((label, "FAIL", 0.0, "node is not on PATH; run the tests with pixi run test"))
            continue
        print(f"running {label} ...", flush=True)
        status, seconds, output = run_one(label, command, node)
        results.append((label, status, seconds, output))
        if status == "FAIL":
            print("\n".join(output.strip().splitlines()[-TAIL_LINES:]), flush=True)

    width = max(len(label) for label, *_ in results) if results else 10
    print("\n" + f"{'test file':<{width}}  result  seconds")
    print("-" * (width + 20))
    for label, status, seconds, _ in results:
        print(f"{label:<{width}}  {status:<6}  {seconds:7.1f}")
    failed = [label for label, status, *_ in results if status == "FAIL"]
    skipped = [(label, output) for label, status, _, output in results if status == "SKIP"]
    ran = len(results) - len(skipped)
    print(f"\n{ran - len(failed)} passed, {len(failed)} failed out of {ran} test files")
    for label, output in skipped:
        reason = next((line.split(": ", 1)[-1] for line in output.splitlines() if line.startswith("SKIPPED")), "skipped itself")
        print(f"not run: {label} ({reason})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
