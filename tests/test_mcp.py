"""MCP server tests, run natively: pixi run python -m pytest -q tests/test_mcp.py
Starts mcp_server.py (streamable HTTP on a free local port, temp parts folder) and drives it with the mcp SDK client and httpx2; the in-process
tests import mcp_server with PARTS_DIR pointing at the same temp folder. One real solve (a box) and one real frame solve need ccx."""
from datetime import datetime
import asyncio, json, os, re, socket, subprocess, sys, tempfile, threading, time
from pathlib import Path
import httpx2, pytest
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

HERE = Path(__file__).resolve().parents[1]
tmp = Path(tempfile.mkdtemp(prefix="mcp-test-")); PARTS = tmp / "parts"; PARTS.mkdir()
_s = socket.socket(); _s.bind(("127.0.0.1", 0)); PORT = _s.getsockname()[1]; _s.close()
BASE = f"http://127.0.0.1:{PORT}"
ENV = {**os.environ, "PARTS_DIR": str(PARTS), "DATA_HOME": str(tmp), "MCP_PORT": str(PORT), "ENGINE_LOCK": str(tmp / "engine.lock")}
ENV.pop("ENGINE_LOCK_HELD", None)
os.environ.update(PARTS_DIR=ENV["PARTS_DIR"], DATA_HOME=ENV["DATA_HOME"], MCP_PORT=ENV["MCP_PORT"], ENGINE_LOCK=ENV["ENGINE_LOCK"])
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE / "console"))
import oskit
import mcp_server as ms

REMOVED_TOOLS = {"account_status"}
TOOLS = {"get_notes", "reply_to_note", "get_workflow", "get_setup", "create_upload", "import_step", "inspect_part", "submit_job", "cancel_job", "job_status", "job_results", "list_parts", "status", "manufacturing_options",
         "ask_question", "record_answer", "show_concepts", "get_answers", "set_status", "add_mating_part", "optimize_topology", "check_dfm", "export_part", "list_materials", "solve_frame"}


@pytest.fixture(scope="module")
def server():
    log = open(tmp / "server.log", "w")
    srv = subprocess.Popen([sys.executable, str(HERE / "mcp_server.py")], env=ENV, cwd=HERE, stdout=log, stderr=subprocess.STDOUT)
    for _ in range(120):
        try: socket.create_connection(("127.0.0.1", PORT), 1).close(); break
        except OSError: time.sleep(0.5)
    yield srv
    srv.terminate()
    try: srv.wait(10)
    except subprocess.TimeoutExpired: srv.kill()


def client(): return Client(streamable_http_client(BASE + "/mcp", http_client=httpx2.AsyncClient(timeout=120)))


async def _call(c, tool, **a):
    r = await c.call_tool(tool, a)
    return bool(getattr(r, "is_error", getattr(r, "isError", False))), "\n".join(x.text for x in r.content if x.type == "text"), sum(x.type == "image" for x in r.content)


def call(tool, **a):
    async def go():
        async with client() as c: return await _call(c, tool, **a)
    return asyncio.run(go())


def make_step(path, w=100, h=20, d=10):
    subprocess.run([sys.executable, "-c", f"from build123d import Box, Align, export_step; export_step(Box({w}, {h}, {d}, align=(Align.MIN, Align.MIN, Align.MIN)), r'{path}')"], check=True)
    return Path(path)


@pytest.fixture(scope="module")
def box_step():
    return make_step(tmp / "box.step")


SETUP = {"analysis": "static", "material": {"name": "steel", "E_MPa": 200000, "nu": 0.3, "yield_MPa": 350, "density_t_mm3": 7.85e-9}, "mesh": {"size_mm": 3, "refine": 1.5},
         "regions": {"ROOT": {"plane": {"axis": "x", "at": 0}}, "TIP": {"plane": {"axis": "x", "at": 100}}},
         "bcs": [{"region": "ROOT", "dofs": [1, 2, 3]}], "loads": [{"type": "force", "region": "TIP", "vector": [0, 0, -500]}],
         "probes": {"tip_uz": {"region": "TIP", "field": "U", "comp": "uz", "reduce": "mean"}, "vm_max": {"region": "ALL", "field": "S", "comp": "mises", "reduce": "max"}},
         "convergence": {"probes": ["tip_uz"], "tol_pct": 5}, "criteria": {"stress_probe": "vm_max", "sf_required": 1.5, "exclude": ["ROOT"]}}


# ---------------------------------------------------------------- in-process helpers
def test_tail_strips_ansi():
    f = Path(tempfile.mkdtemp()) / "engine.out"
    f.write_text("ok\n\x1b[32;1mTotal number of loaded entities 73.\x1b[0m\n[32;1mbare leftover[0m\n[mesh] [coarse] 10 nodes\n", encoding="utf-8")
    assert ms.tail(f) == ["ok", "Total number of loaded entities 73.", "bare leftover", "[mesh] [coarse] 10 nodes"]


def test_job_pid_is_ours_any_path_form():
    """The command line holds the folder in one form, the caller's path in another (8.3 short vs long, slash, case): same folder, same answer; a sibling folder never matches."""
    pdx = Path(tempfile.mkdtemp()) / "p-form"; pdx.mkdir(); (pdx.parent / "p-form2").mkdir()
    forms = [str(pdx), str(pdx).replace("\\", "/"), str(pdx).swapcase() if os.name == "nt" else str(pdx)]
    if os.name == "nt":
        import ctypes
        buf = ctypes.create_unicode_buffer(1024)
        if ctypes.windll.kernel32.GetShortPathNameW(str(pdx), buf, 1024) and buf.value: forms.append(buf.value)  # stays out when the drive has 8.3 names off
    for launched in forms:
        own = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)", "jobs.py", launched])
        try:
            time.sleep(0.5)
            for asked in forms: assert ms.job_pid_is_ours({"pid": own.pid}, Path(asked)), (launched, asked)
            assert not ms.job_pid_is_ours({"pid": own.pid}, pdx.parent / "p-form2")
        finally: own.kill(); own.wait()


def test_job_pid_is_ours():
    pdx = Path(tempfile.mkdtemp()) / "p-pid"; pdx.mkdir()
    own = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)", "jobs.py", str(pdx)])
    other = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
    try:
        time.sleep(0.5)
        assert ms.job_pid_is_ours({"pid": own.pid}, pdx)  # the pid of this part's jobs.py
        assert not ms.job_pid_is_ours({"pid": other.pid}, pdx)  # a reused pid (another process)
        assert not ms.job_pid_is_ours({"pid": own.pid}, pdx.parent / "p-other")  # another part's job
        assert not ms.job_pid_is_ours({}, pdx) and not ms.job_pid_is_ours({"pid": 999999}, pdx) and not ms.job_pid_is_ours({"pid": "1"}, pdx) and not ms.job_pid_is_ours({"pid": True}, pdx)
    finally:
        for p in (own, other): p.kill(); p.wait()


def test_walk_refuses_formula_strings():
    with pytest.raises(Exception) as ex: ms.walk({"loads": [{"p_MPa": "=__import__('os')"}]})
    assert "start" in str(ex.value) and "=" in str(ex.value)
    assert ms.contract.formula_string({"a": [1, {"b": "ok"}]}) is None


def test_export_targets_match_export_py():
    tg = lambda f, pat: re.search(pat, (HERE / f).read_text(), re.M).group(1)  # export.py reads argv at import: compare the source lines
    assert tg("mcp_server.py", r"^EXPORT_TARGETS = (\(.*?\))") == tg("export.py", r"^TARGETS = (\(.*?\))")


def test_one_submit_per_part():
    gate, inside = threading.Event(), threading.Event()
    @ms.one_submit_per_part
    def slow(part_id): inside.set(); gate.wait(10); return "ok"
    box = []
    th = threading.Thread(target=lambda: box.append(slow(part_id="p-1"))); th.start(); inside.wait(10)
    try: slow(part_id="p-1"); second = "ran"
    except Exception as ex: second = str(ex)
    assert "still being checked" in second
    gate.set(); th.join()
    assert box == ["ok"] and slow(part_id="p-1") == "ok" and slow(part_id="p-2") == "ok"

    async def go():
        ago = asyncio.Event()
        @ms.one_submit_per_part
        async def aslow(part_id): await ago.wait(); return "ok"
        t1 = asyncio.ensure_future(aslow(part_id="p-3")); await asyncio.sleep(0.05)
        try: await aslow(part_id="p-3"); s = "ran"
        except Exception as ex: s = str(ex)
        ago.set(); return s, await t1
    s, r = asyncio.run(go())
    assert "still being checked" in s and r == "ok"


def test_topo_lines_built_part_and_warning():
    tdir = Path(tempfile.mkdtemp()); (tdir / "fea" / "topo").mkdir(parents=True)
    (tdir / "fea" / "topo" / "topo.json").write_text(json.dumps({"iterations": 85, "converged": True, "volume_fraction": 0.40002, "volume_fraction_target": 0.4, "compliance_ratio": 2.0, "mass_kg": 0.068473, "built_volume_fraction": 0.5206, "built_mass_kg": 0.08909}))
    out = "\n".join(ms.topo_lines(tdir))
    assert "built Part: volume fraction 0.5206" in out and "0.08909 kg" in out and "WARNING" in out and "52%" in out


def state_of(pdir): return ms.state(pdir)


def test_exit5_wording():
    def exit5(step):
        pdir = Path(tempfile.mkdtemp()); (pdir / "inputs").mkdir(); (pdir / ".mcp").mkdir()
        (pdir / ".mcp" / "job.json").write_text('{"pid": 1}'); (pdir / ".mcp" / "rc").write_text("5")
        if step: (pdir / "inputs" / "part.step").write_text("x")
        return state_of(pdir)[1]
    s5 = exit5(True); assert "exit 5: invalid setup" in s5 and "cad/part.py" not in s5
    assert "missing cad/part.py" in exit5(False)


def test_console_solve_vs_mcp_job_and_lost_job():
    cdir = Path(tempfile.mkdtemp()); (cdir / ".console").mkdir(); (cdir / ".mcp").mkdir(); (cdir / "inputs").mkdir(); (cdir / "inputs" / "part.step").write_text("x"); (cdir / ".mcp" / "inspected").write_text("1")
    (cdir / ".console" / "solve.json").write_text(json.dumps({"state": "done", "mode": "full", "at": "2026-12-01T10:00:00+00:00", "end": "2026-12-01T10:05:00+00:00", "rc": 0, "msg": ""}))
    s1 = state_of(cdir); assert s1[0] == "done" and "console" in " ".join(s1)
    later = time.mktime((2026, 12, 1, 11, 0, 0, 0, 0, -1))
    (cdir / ".mcp" / "job.json").write_text(json.dumps({"pid": 1, "started": later})); (cdir / ".mcp" / "rc").write_text("2")
    assert state_of(cdir)[0] == "failed" and "exit 2" in state_of(cdir)[1]  # a later MCP job wins over the older console solve
    (cdir / ".mcp" / "rc").unlink(); (cdir / ".mcp" / "job.json").write_text(json.dumps({"pid": 999999, "started": later}))
    s3 = state_of(cdir); lost = json.loads((cdir / ".mcp" / "job.json").read_text())
    assert s3[0] == "failed" and "vanished" in s3[1] and lost.get("lost") is True


def with_part(monkeypatch, d):
    monkeypatch.setattr(ms, "mine", lambda _p: d); monkeypatch.setattr(ms, "state", lambda _p: ("done", ""))


def test_job_results_verdict_stress_replaced_probe(monkeypatch):
    d = tmp / "f24-part"; d.mkdir(exist_ok=True)
    R = {"analysis": "static", "pass": True, "converged": True, "sf": {"probe": "vm_max", "value": 2.0, "required": 1.5, "pass": True},
         "levels": {"coarse": {"probes": {"vm_max": 100.0, "disp": 2.0}}, "fine": {"probes": {"vm_max": 120.0, "disp": 2.02}}},
         "change_pct": {"verdict": 10.0, "disp": 1.0}, "checks": [], "mesh": {"size_mm": 5}}
    (d / "results.json").write_text(json.dumps(R)); with_part(monkeypatch, d)
    out = "\n".join(x for x in ms.job_results("f24") if isinstance(x, str))
    assert "verdict stress (outside criteria.exclude) replaced vm_max" in out and "vm_max itself: coarse 100, fine 120, change 20%" in out
    assert "manufacturing_options" in out  # a PASS points at the referral tool


def test_job_results_names_support_region_and_worst_step(monkeypatch):
    d = tmp / "r11-part"; (d / "pics").mkdir(parents=True, exist_ok=True)
    R = {"analysis": "static", "pass": True, "converged": True, "sf": {"probe": "vm_max", "value": 3.13, "required": 2, "pass": True, "stress_MPa": 79.9, "yield_MPa": 250,
         "at": {"node": 1374, "xyz": [8.0, 25.886, 25.418], "step": "static", "connection": None, "support": "PIVOT"}},
         "levels": {"coarse": {"probes": {"vm_max": 79.0}}, "fine": {"probes": {"vm_max": 79.9}}}, "change_pct": {"vm_max": 1.04}, "checks": [], "mesh": {"size_mm": 5}}
    (d / "results.json").write_text(json.dumps(R)); with_part(monkeypatch, d)
    assert "is on support region PIVOT" in "\n".join(x for x in ms.job_results("r11") if isinstance(x, str))
    d2 = tmp / "r38-part"; (d2 / "pics").mkdir(parents=True, exist_ok=True)
    R = {"analysis": "static", "pass": True, "converged": True, "sf": {"probe": "vm_max", "value": 2.04, "required": 2, "pass": True, "stress_MPa": 122.35, "yield_MPa": 250,
         "exclude_names": ["END0", "NUT_SEAT"], "at": {"node": 1, "xyz": [0, 0, 0], "step": "preload"}},
         "levels": {"coarse": {"probes": {"vm_max": 130.0}}, "fine": {"probes": {"vm_max": 135.09}, "steps": {"preload": {"vm_max": 135.89}, "shear": {"vm_max": 135.09}}}},
         "change_pct": {"vm_max": 1.0}, "checks": [], "mesh": {"size_mm": 5}}
    (d2 / "results.json").write_text(json.dumps(R))
    for n_ in ("fine-sf", "fine-mises", "fine-umag", "fine-shear-umag"): (d2 / "pics" / f"{n_}.png").write_bytes(b"\x89PNG" + n_.encode())
    monkeypatch.setattr(ms, "mine", lambda _p: d2)
    res = ms.job_results("r38"); out = "\n".join(x for x in res if isinstance(x, str))
    assert "135.89 MPa including them)" in out and "135.09 MPa including" not in out
    imgs = [x.data for x in res if not isinstance(x, str)]
    assert imgs.count(b"\x89PNGfine-shear-umag") == 1 and len(imgs) == 4


def test_tail_keeps_whole_lines_and_inspect_pages_faces(monkeypatch):
    d = tmp / "f3f9-part"; (d / "inputs").mkdir(parents=True, exist_ok=True); (d / "inputs" / "part.step").write_text("x"); (d / "cad").mkdir(exist_ok=True); (d / ".mcp").mkdir(exist_ok=True)
    long_line = "ERROR refused: node limit 2000000 nodes, the mesh needs " + "x" * 400 + " (raise size_mm) end"
    eo = d / ".mcp" / "engine.out"; eo.write_text("start\n" + long_line + "\n", encoding="utf-8")
    assert ms.tail(eo)[-1] == long_line
    faces = [{"id": i, "type": "Plane", "area_mm2": float(i), "centroid": [0.0, 0.0, 0.0], "normal": [0.0, 0.0, 1.0]} for i in range(1, 101)]
    (d / "cad" / "faces.json").write_text(json.dumps(faces)); (d / "cad" / "props.json").write_text(json.dumps({"solids": 1, "volume_mm3": 1.0, "bbox": [[0, 0, 0], [1, 1, 1]]}))
    async def fake_run(*_a, **_k): return None
    monkeypatch.setattr(ms, "_run_script", fake_run); monkeypatch.setattr(ms, "mine", lambda _p: d); monkeypatch.setattr(ms, "render", lambda _wd, _top: b"\x89PNG")
    first = asyncio.run(ms.inspect_part("f9part"))[0]
    assert "100 faces, faces ranked 1-80 of 100 by area" in first and "offset 80 for the rest" in first and "\n21 | Plane" in first and "\n20 | Plane" not in first
    rest = asyncio.run(ms.inspect_part("f9part", offset=80))[0]
    assert "faces ranked 81-100 of 100" in rest and "\n1 | Plane" in rest and "\n21 | Plane" not in rest
    assert asyncio.run(ms.inspect_part("f9part", limit=5))[0].count(" | Plane | ") == 5


def test_no_removed_code_left():
    for f in ("mcp_server.py", "jobs.py"):
        src = (HERE / f).read_text(encoding="utf-8")
        for word in ("billing", "modal_app", "ACCOUNTS", "fcntl", "refund", "killpg", "SIGN_IN", "account_status", "oauth", "Bearer"):
            assert word not in src, f"{f}: {word}"
    for f in ("billing.py", "test_billing.py", "modal_app.py"): assert not (HERE / f).exists()


# ---------------------------------------------------------------- the server
def test_tools_and_instructions(server):
    async def go():
        async with client() as c: return c.instructions, {t.name for t in (await c.list_tools()).tools}
    ins, names = asyncio.run(go())
    assert names == TOOLS and not (names & REMOVED_TOOLS)
    assert "inspect_part" in ins and "ask_question" in ins and "import_step" in ins
    seen = json.loads((PARTS.parent / "mcp_seen.json").read_text())  # the console's /api/ai reads this
    assert set(seen) == {"last_request"} and datetime.fromisoformat(seen["last_request"]).tzinfo is not None


def test_no_sign_in_needed_and_loopback_only(server):
    async def go():
        async with httpx2.AsyncClient(timeout=30) as h:
            ok = await h.post(BASE + "/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}, headers={"Accept": "application/json, text/event-stream"})
            for p in ("/authorize", "/register", "/token", "/login", "/.well-known/oauth-authorization-server"): assert (await h.get(BASE + p)).status_code == 404, p
            return ok.status_code
    assert asyncio.run(go()) != 401
    assert ms.HOST == "127.0.0.1"


def test_dns_rebinding_protection(server):
    async def go():
        async with httpx2.AsyncClient(timeout=30) as h:
            body = {"jsonrpc": "2.0", "id": 1, "method": "ping"}; acc = {"Accept": "application/json, text/event-stream"}
            bad_host = await h.post(BASE + "/mcp", json=body, headers={**acc, "Host": "evil.example.com"})
            bad_origin = await h.post(BASE + "/mcp", json=body, headers={**acc, "Origin": "http://evil.example.com"})
            good = await h.post(BASE + "/mcp", json=body, headers={**acc, "Origin": f"http://localhost:{PORT}"})
            return bad_host.status_code, bad_origin.status_code, good.status_code
    bh, bo, good = asyncio.run(go())
    assert bh in (400, 421) and bo in (400, 403) and good not in (403, 421), (bh, bo, good)  # a bare ping is a 400 (no session) but must pass the host/origin check


def test_stdio_flag():
    p = subprocess.Popen([sys.executable, str(HERE / "mcp_server.py"), "--stdio"], env=ENV, cwd=HERE, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    try:
        init = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "t", "version": "0"}}}
        p.stdin.write(json.dumps(init) + "\n"); p.stdin.flush()
        line = p.stdout.readline()
        assert json.loads(line)["result"]["serverInfo"]["name"]
    finally:
        p.kill(); p.wait()
    bad = subprocess.run([sys.executable, str(HERE / "mcp_server.py"), "--nope"], env=ENV, cwd=HERE, capture_output=True, text=True, timeout=60)
    assert bad.returncode != 0 and "usage" in (bad.stdout + bad.stderr)


def test_status_and_materials_and_workflow(server):
    e, t, _ = call("status"); s = json.loads(t)
    assert not e and s["version"] and s["parts_dir"] == str(PARTS.resolve()) and "queue" in s and s["console"].startswith("http://127.0.0.1:")
    e, t, _ = call("list_materials"); assert not e and "6061-T6" in t and "PLA" in t and "http" in t
    e, t, _ = call("get_workflow"); assert not e and "regions" in t and "solve_frame" in t and "## Frames" in t and "import_step" in t
    s5 = t.partition("5. submit_job")[2].partition("6. job_status")[0]; assert "One analysis per part" in s5 and "replaces" in s5
    s15 = t.partition("15. Tube frames")[2].partition("16. Optimise")[0]; assert 0 <= s15.find("create_upload(name, frame=true)") < s15.find("ask_question(part_id") < s15.find("solve_frame")
    assert "must already be uploaded" in t.partition("11. Other bodies")[2]


def test_import_step(server, box_step):
    e, t, _ = call("import_step", path=str(box_step), name="Imported Box"); pid = re.search(r"part_id: (\S+)", t).group(1)
    assert not e and (PARTS / pid / "inputs" / "part.step").is_file() and (PARTS / pid / "brief.json").is_file() and "inspect_part" in t
    e, t, _ = call("list_parts"); assert pid in t and "uploaded" in t
    e, t, _ = call("import_step", path="box.step"); assert e and "absolute" in t
    bad_ext = tmp / "box.txt"; bad_ext.write_bytes(box_step.read_bytes())
    e, t, _ = call("import_step", path=str(bad_ext)); assert e and ".step" in t
    e, t, _ = call("import_step", path=str(tmp / "missing.step")); assert e and "not an existing" in t
    fake = tmp / "fake.step"; fake.write_text("hello, not a step file")
    e, t, _ = call("import_step", path=str(fake)); assert e
    assert not any(p.name.startswith("fake") for p in PARTS.iterdir())  # a refused file leaves no part behind
    e, t, n = call("inspect_part", part_id=pid); assert not e and "6 faces" in t and n == 1


def test_manufacturing_options(server, box_step):
    _, t, _ = call("import_step", path=str(box_step), name="mfg"); pid = re.search(r"part_id: (\S+)", t).group(1)
    e, t, _ = call("manufacturing_options", part_id=pid); o = json.loads(t)
    assert not e and o["process"] and o["vendors"] and o["disclosure"] == ms.referrals.DISCLOSURE
    assert o["files"] and all(Path(f).is_absolute() and Path(f).is_file() for f in o["files"]), o["files"]
    assert all({"name", "does"} <= set(v) for v in o["vendors"])
    e, t, _ = call("manufacturing_options", part_id="no-such-part"); assert e and "no part" in t


def test_upload_ticket_flow(server, box_step):
    data = box_step.read_bytes()
    e, t, _ = call("create_upload", name="Test Bracket!"); pid = re.search(r"part_id: (\S+)", t).group(1); put = re.search(r"put_url: (\S+)", t).group(1)
    assert not e and put.startswith(BASE + "/u/")
    e, t2, _ = call("list_parts"); assert pid in t2 and "awaiting upload" in t2 and "gate: none" in t2
    e, t2, _ = call("submit_job", part_id=pid, setup={"material": {"E_MPa": 2e5, "nu": 0.3}, "bcs": []}); assert e and "bcs" in t2
    assert not (PARTS / pid / ".mcp" / "job.json").exists()  # no run started for the bad setup
    async def go():
        async with httpx2.AsyncClient(timeout=60) as h:
            pg = await h.get(put); assert pg.status_code == 200 and "<input" in pg.text
            fv = await h.get(BASE + "/favicon.ico"); assert fv.status_code == 200 and fv.headers["content-type"].startswith("image/svg")
            r = await h.put(put, content=b"not a step file"); assert r.status_code == 400
            r = await h.put(put, content=b""); assert r.status_code == 400 and "empty (0 bytes)" in r.text
            r = await h.put(put, content=data[:3000]); assert r.status_code == 400 and "incomplete" in r.text
            r = await h.put(put, content=data); assert r.status_code == 200 and r.json()["ok"]
            r = await h.put(put, content=data); assert r.status_code == 410  # one use only
            r = await h.get(put, headers={"accept": "text/html"}); assert r.status_code == 410 and "already used" in r.text and "text/html" in r.headers["content-type"]
            r = await h.get(put, headers={"accept": "application/json"}); assert r.status_code == 410 and r.json()["error"].startswith("this upload link")
            r = await h.put(BASE + "/u/" + pid + ".wrongsecret", content=data); assert r.status_code == 404
    asyncio.run(go())
    assert (PARTS / pid / "inputs" / "part.step").read_bytes() == data
    e, t2, n = call("inspect_part", part_id=pid); assert not e and "6 faces" in t2 and n == 1


def test_expired_ticket_is_410(server):
    _, t, _ = call("create_upload", name="expiry"); pid = re.search(r"part_id: (\S+)", t).group(1); put = re.search(r"put_url: (\S+)", t).group(1)
    f = PARTS / pid / ".mcp" / "upload.json"; j = json.loads(f.read_text()); j["expires"] = time.time() - 5; f.write_text(json.dumps(j))
    async def go():
        async with httpx2.AsyncClient(timeout=30) as h: return (await h.put(put, content=b"ISO-10303-21;")).status_code
    assert asyncio.run(go()) == 410


def test_create_upload_for_console_made_part(server, box_step):
    cp = PARTS / "console-made"; cp.mkdir()
    (cp / "brief.json").write_text(json.dumps({"part": "console-made", "title": "From the console", "objective": "min mass", "by": "console", "material": "steel"}))
    e, t, _ = call("create_upload", part_id="console-made")
    assert not e and "min mass" in t and "put_url:" in t and "owner" not in t
    assert "library entry A36" in t and "yield 250" in t
    async def go():
        async with httpx2.AsyncClient(timeout=60) as h: return (await h.put(re.search(r"put_url: (\S+)", t).group(1), content=box_step.read_bytes())).status_code
    assert asyncio.run(go()) == 200 and (cp / "inputs" / "part.step").exists()
    e, t, _ = call("create_upload", part_id="console-made"); assert not e and "already uploaded" in t and "put_url" not in t


def test_mating_part_upload(server, box_step):
    _, t, _ = call("import_step", path=str(box_step), name="mate-host"); pid = re.search(r"part_id: (\S+)", t).group(1)
    for bad in ("plate", "PART", "1A", "A" * 25, "A B", "A=1", ""):
        e, t2, _ = call("add_mating_part", part_id=pid, name=bad); assert e and "capital letters" in t2, bad
    e, t2, _ = call("add_mating_part", part_id=pid, name="PLATE"); assert not e and f"/u/{pid}.PLATE." in t2
    mput = re.search(r"put_url: (\S+)", t2).group(1)
    plate = make_step(tmp / "plate.step", 100, 20, 5)
    async def go():
        async with httpx2.AsyncClient(timeout=60) as h:
            pg = await h.get(mput); assert "Upload mating part PLATE" in pg.text and "in place" in pg.text
            assert (await h.put(mput, content=b"nope")).status_code == 400
            assert (await h.put(mput, content=plate.read_bytes())).status_code == 200
            assert (await h.put(mput, content=plate.read_bytes())).status_code == 410
    asyncio.run(go())
    assert (PARTS / pid / "inputs" / "PLATE.step").exists() and (PARTS / pid / "inputs" / "part.step").read_bytes() == box_step.read_bytes()
    msgs = [json.loads(x).get("msg", "") for x in (PARTS / pid / "log.jsonl").read_text().splitlines() if x.strip()]
    assert any("as mating part PLATE" in m for m in msgs)
    e, t3, n = call("inspect_part", part_id=pid, body="PLATE"); assert not e and "mating part PLATE" in t3 and n == 1
    e, t3, _ = call("submit_job", part_id=pid, setup={**SETUP, "mating_parts": [{"name": "PLATE", "material": {"E_MPa": 7e4, "nu": 0.33}, "step": "../../etc/passwd"}]}); assert e and "do not set step" in t3
    e, t3, _ = call("submit_job", part_id=pid, setup={**SETUP, "mating_parts": [{"name": "NOPE", "material": {"E_MPa": 7e4, "nu": 0.33}}]}); assert e and "was not uploaded" in t3
    for k in range(4): call("add_mating_part", part_id=pid, name=f"EXTRA{k}")
    e, t3, _ = call("add_mating_part", part_id=pid, name="ONE_TOO_MANY"); assert e and "at most 5" in t3


def test_submit_validation_without_running(server, box_step):
    _, t, _ = call("import_step", path=str(box_step), name="validate"); pid = re.search(r"part_id: (\S+)", t).group(1)
    e, t2, _ = call("submit_job", part_id=pid, setup={**SETUP, "loads": [{"type": "force", "region": "TIP", "vector": ["=1", 0, 0]}]}); assert e and "'='" in t2
    e, t2, _ = call("submit_job", part_id=pid, setup="{bad json: no quotes"); assert e and "setup is not valid JSON" in t2
    e, t2, _ = call("submit_job", part_id=pid, setup={"material": {"name": "Steel 4130 normalized"}, "loads": [{"type": "force", "region": "TIP", "vector": [1, 0, 0]}]})
    assert e and t2.count("bcs is empty") == 1 and "inspect_part first" in t2
    assert not (PARTS / pid / ".mcp" / "job.json").exists()
    e, t2, _ = call("optimize_topology", part_id=pid, topology={"volume_fraction": 0.5}, process="profile_2d"); assert e and "needs a finished static job" in t2
    e, t2, _ = call("check_dfm", part_id=pid, process="lathe"); assert e and "process must be one of" in t2
    e, t2, _ = call("export_part", part_id=pid, targets=["catia"]); assert e and "targets must be from" in t2
    e, t2, _ = call("cancel_job", part_id=pid); assert e and "nothing to cancel" in t2
    assert not (PARTS / pid / ".mcp" / "job.json").exists()


def test_queue_then_cancel_then_real_run(server, box_step):
    """With the engine queue held, a submitted job reads queued and cancel_job stops it; with the queue free, the next submit solves and passes."""
    _, t, _ = call("import_step", path=str(box_step), name="real run"); pid = re.search(r"part_id: (\S+)", t).group(1); pd = PARTS / pid
    call("inspect_part", part_id=pid)
    lk = oskit.open_lock(ENV["ENGINE_LOCK"]); assert oskit.try_lock(lk)
    try:
        e, t2, _ = call("submit_job", part_id=pid, setup=SETUP); assert not e and "Submitted" in t2, t2
        e, t2, _ = call("submit_job", part_id=pid, setup=SETUP); assert e and re.search(r"a job is already (queued|starting|running) for this part \(one at a time\)", t2), t2   # the phase word is the live one: the first job may still be starting
        st = ""
        for _ in range(60):
            _, st, _ = call("job_status", part_id=pid)
            if st.startswith("state: queued"): break
            time.sleep(1)
        assert st.startswith("state: queued"), st
        _, ws, _ = call("status"); assert "queue" in json.loads(ws)
        job = json.loads((pd / ".mcp" / "job.json").read_text()); assert ms.job_pid_is_ours(job, pd) and ms.pid_alive(job["pid"])
        e, t2, _ = call("cancel_job", part_id=pid); assert not e and "Cancelled" in t2, t2
        _, st, _ = call("job_status", part_id=pid); assert st.startswith("state: stopped"), st
        for _ in range(30):
            if not ms.pid_alive(job["pid"]): break
            time.sleep(0.5)
        assert not ms.pid_alive(job["pid"])  # kill_tree took the job process down
    finally: lk.close()
    e, t2, _ = call("submit_job", part_id=pid, setup=SETUP); assert not e and "Submitted" in t2, t2
    t0, st = time.time(), ""
    while time.time() - t0 < 600:
        _, st, _ = call("job_status", part_id=pid)
        if re.match(r"state: (done|failed)", st): break
        time.sleep(5)
    assert st.startswith("state: done"), st
    assert (pd / ".mcp" / "rc").read_text().strip() == "0"
    e, res, n = call("job_results", part_id=pid)
    assert not e and "safety factor" in res and f"{ms.CONSOLE_URL}/part.html?p={pid}" in res and n >= 1 and "manufacturing_options" in res, res[:600]
    e, t2, _ = call("get_setup", part_id=pid); assert not e and '"bcs"' in t2
    e, t2, _ = call("cancel_job", part_id=pid); assert e and "nothing to cancel" in t2  # a finished job cannot be cancelled
    for bad, why in (({"volume_fraction": 0.5, "evil": 1}, "evil"), ({"extrude": "z"}, "volume_fraction"), ({"volume_fraction": 1.5}, "volume_fraction"), ({"volume_fraction": 0.5, "keep": ["NOPE"]}, "topology.keep")):
        e, t2, _ = call("optimize_topology", part_id=pid, topology=bad, process="profile_2d"); assert e and why in t2, (why, t2)
    e, t2, _ = call("optimize_topology", part_id=pid, topology={"volume_fraction": 0.5}, process="lathe"); assert e and "process must be one of" in t2
    e, t2, _ = call("check_dfm", part_id=pid, process="cnc_3axis"); assert not e and t2.startswith("DFM cnc_3axis:")
    e, t2, _ = call("export_part", part_id=pid, targets=["neutral"]); assert not e and "export folder" in t2
    e, t2, _ = call("manufacturing_options", part_id=pid); o = json.loads(t2); assert o["files"] and all(Path(f).is_file() for f in o["files"])

    # Questions: the AI asks, the user answers in the chat, the AI records it with record_answer and reads it back
    status = lambda: json.loads((pd / "status.json").read_text())
    e, t2, _ = call("ask_question", part_id=pid, text="Which material?", options=["steel"]); assert e and "options" in t2
    e, t2, _ = call("ask_question", part_id=pid, text="Which material?", options=["a", "b"], gate="nope"); assert e and "gate" in t2
    e, t2, _ = call("ask_question", part_id=pid, text="Which material?", options=["6061-T6", "steel", "change"], gate="setup", recommended="6061-T6", why="light")
    q1 = json.loads((pd / "questions" / "q-001.json").read_text())
    assert not e and "q-001" in t2 and q1["step"] == "setup" and q1["blocking"] and "record_answer" in t2 and "Recommended: 6061-T6" in t2
    assert f"{ms.CONSOLE_URL}/part.html?p={pid}" not in t2  # P5: answered in the AI chat, no console link
    assert "founder" not in t2 and "access code" not in t2
    assert status()["state"] == "waiting" and status()["waiting_on"] == ["q-001"]
    e, t2, _ = call("list_parts"); assert "gate: setup" in t2 and "waiting on: q-001" in t2
    e, t2, _ = call("get_answers", part_id=pid); a = json.loads(t2)
    assert a["questions"][0]["answer"] is None and a["open_blocking"] == ["q-001"] and a["pending_notes"] == 0
    # Notes: the console writes notes/n-NNN.json; the agent reads them with get_notes and answers with reply_to_note (notes/status.json)
    (pd / "notes").mkdir(exist_ok=True)
    (pd / "notes" / "n-001.json").write_text(json.dumps({"id": "n-001", "text": "use 6061 instead", "setup": {"material": {"name": "6061-T6"}}, "stop": False, "at": "t"}))
    (pd / "notes" / "n-002.json").write_text(json.dumps({"id": "n-002", "text": "stop now", "stop": True, "at": "t"}))
    e, t2, _ = call("get_notes", part_id=pid); ns = json.loads(t2)
    assert not e and [n["id"] for n in ns] == ["n-001", "n-002"] and {n["status"] for n in ns} == {"pending"}
    assert json.loads(call("get_answers", part_id=pid)[1])["pending_notes"] == 2
    for args, why in (({"note_id": "n-009", "status": "applied", "reply": "x"}, "no Note"), ({"note_id": "../x", "status": "applied", "reply": "x"}, "no Note"),
                      ({"note_id": "n-001", "status": "done", "reply": "x"}, "applied"), ({"note_id": "n-001", "status": "applied", "reply": " "}, "reply is required")):
        e, t2, _ = call("reply_to_note", part_id=pid, **args); assert e and why in t2, (args, t2)
    e, t2, _ = call("reply_to_note", part_id=pid, note_id="n-001", status="applied", reply="switched to 6061-T6"); assert not e and "n-001 marked applied" in t2
    call("reply_to_note", part_id=pid, note_id="n-002", status="rejected", reply="not now")
    ns = {n["id"]: n for n in json.loads(call("get_notes", part_id=pid)[1])}
    assert ns["n-001"]["status"] == "applied" and ns["n-001"]["reply"] == "switched to 6061-T6" and ns["n-002"]["status"] == "rejected"
    assert json.loads((pd / "notes" / "status.json").read_text())["n-001"]["status"] == "applied"
    assert json.loads(call("get_answers", part_id=pid)[1])["pending_notes"] == 0
    e, t2, _ = call("record_answer", part_id=pid, question_id="q-001", choice="nope"); assert e and "steel" in t2, t2  # choice must be one of the options
    e, t2, _ = call("record_answer", part_id=pid, question_id="q-001", choice="change"); assert e and "reason" in t2, t2  # change needs a reason
    e, t2, _ = call("record_answer", part_id=pid, question_id="q-009", choice="steel"); assert e, t2
    e, t2, _ = call("record_answer", part_id=pid, question_id="q-001", choice="steel"); assert not e and "q-001 recorded as steel" in t2 and "get_answers" in t2, t2
    e, t2, _ = call("record_answer", part_id=pid, question_id="q-001", choice="6061-T6"); assert e and "already" in t2, t2  # a recorded answer is not overwritten
    assert json.loads((pd / "answers" / "q-001.json").read_text())["answer"] == "steel" and json.loads((pd / "answers" / "q-001.json").read_text())["by"] == "user"
    e, t2, _ = call("get_answers", part_id=pid); a = json.loads(t2)
    assert a["questions"][0]["answer"]["answer"] == "steel" and not a["open_blocking"] and status()["state"] == "running"
    # the user changes their mind in the chat: replace=true reopens the newest answer and records the new one
    e, t2, _ = call("record_answer", part_id=pid, question_id="q-001", choice="change", replace=True); assert e and "reason" in t2, t2  # validated before the reopen
    assert json.loads((pd / "answers" / "q-001.json").read_text())["answer"] == "steel"
    e, t2, _ = call("record_answer", part_id=pid, question_id="q-001", choice="6061-T6", replace=True); assert not e and "q-001 recorded as 6061-T6" in t2, t2
    assert json.loads((pd / "answers" / "q-001.json").read_text())["answer"] == "6061-T6"
    e, t2, _ = call("get_answers", part_id=pid); a = json.loads(t2); assert a["questions"][0]["answer"]["answer"] == "6061-T6" and not a["open_blocking"]
    e, t2, _ = call("set_status", part_id=pid, gate="report", msg="writing up"); assert not e and status()["gate"] == "report" and status()["msg"] == "writing up"


SVG_OK = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60"><rect width="100" height="60" fill="#c00"/></svg>'
SVG_BAD = ('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="100" height="60" onload="x()">'
           '<script>alert(1)</script><foreignObject><div>evil</div></foreignObject><image href="http://evil.example/a.png"/>'
           '<a href="http://evil.example/"><rect width="10" height="10" fill="#00c"/></a><use xlink:href="#g1"/>'
           '<rect width="5" height="5" fill="url(http://evil.example/p)" style="fill:url(#ok)"/></svg>')


def test_sanitize_svg_drops_unsafe_parts():
    s = ms.sanitize_svg(SVG_BAD)
    for bad in ("script", "foreignObject", "<image", "evil", "onload", "http://evil", "url(http"): assert bad not in s, bad
    assert "#g1" in s and "url(#ok)" in s  # in-file references stay
    assert ms.sanitize_svg(SVG_OK) == SVG_OK
    for junk, why in (("", "required"), ("<html/>", "<svg>"), ("<svg><!ENTITY x 'y'></svg>", "entities"), ("<svg>" + "x" * (200 * 1024) + "</svg>", "200 KB"), ("<svg><rect></svg>", "parse")):
        with pytest.raises(Exception, match=re.escape(why)): ms.sanitize_svg(junk)


def test_show_concepts_pictures_files_and_agent_line(server, box_step):
    _, t, _ = call("import_step", path=str(box_step), name="concepts"); pid = re.search(r"part_id: (\S+)", t).group(1); pd = PARTS / pid
    e, t, n = call("show_concepts", part_id=pid, concepts=[{"name": "Plate A", "summary": "flat plate", "svg": SVG_OK}, {"name": "Ribbed", "summary": "with ribs", "svg": SVG_BAD}])
    assert not e and n == 2, t
    assert (pd / "concepts" / "plate-a.svg").read_text() == SVG_OK and (pd / "concepts" / "ribbed.png").read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
    assert str((pd / "concepts" / "plate-a.png").resolve()) in t and 'gate="concepts"' in t and "![" in t
    for bad, why in (([{"name": "A", "summary": "", "svg": SVG_OK}, {"name": "a", "summary": "", "svg": SVG_OK}], "different name"),
                     ([{"name": "B", "summary": "", "svg": "<svg><rect></svg>"}], "does not parse"),([{"name": "C", "summary": "", "svg": "<html/>"}], "<svg>"),
                     ([{"name": "!!", "summary": "", "svg": SVG_OK}], "letter or digit"), ([{"name": "D", "summary": "", "svg": SVG_OK}] * 9, "1 to 8")):
        e, t2, _ = call("show_concepts", part_id=pid, concepts=bad); assert e and why in t2, (why, t2)
    e, t2, _ = call("get_answers", part_id=pid); assert not e
    agent = json.loads((pd / ".mcp" / "agent.json").read_text())
    assert agent["tool"] == "get_answers" and agent["msg"] and isinstance(agent["at"], (int, float))
    e, _, _ = call("set_status", part_id=pid, gate="concepts", msg="showing sketches"); assert not e
    assert json.loads((pd / ".mcp" / "agent.json").read_text())["msg"] == "showing sketches"


def test_job_status_shows_progress(server, box_step):
    _, t, _ = call("import_step", path=str(box_step), name="progress"); pid = re.search(r"part_id: (\S+)", t).group(1); pd = PARTS / pid
    sleeper = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"])
    try:
        (pd / ".mcp").mkdir(exist_ok=True)
        (pd / ".mcp" / "job.json").write_text(json.dumps({"pid": sleeper.pid, "started": time.time()}))
        (pd / ".mcp" / "progress.json").write_text(json.dumps({"pct": 45, "label": "meshing 45 %", "phase": "mesh", "step": 1, "steps": 3}))
        _, st, _ = call("job_status", part_id=pid); assert st.startswith("state: running") and "progress: 45% (mesh): meshing 45 %" in st, st
    finally: sleeper.kill(); sleeper.wait()


def test_frame_rejections_and_real_solve(server):
    F = json.loads((HERE / "parts" / "frame-cantilever" / "setup.json").read_text())
    e, t, _ = call("solve_frame", name="x", setup={**F, "material": {"name": "unobtainium"}}); assert e and "6061-T6" in t
    e, t, _ = call("solve_frame", name="x", setup={**F, "frame": {**F["frame"], "supports": []}}); assert e and "rejected" in t
    e, t, _ = call("solve_frame", name="x", setup={**F, "criteria": {"sf_required": "=1"}}); assert e and "'='" in t
    e, t, _ = call("solve_frame", name="x", setup={**F, "frame": {**F["frame"], "members": F["frame"]["members"] * 301}}); assert e and "at most" in t
    e, t, _ = call("list_parts"); assert not any(ln.strip().startswith("x-") for ln in t.splitlines())  # rejected frames leave no part behind
    e, t, _ = call("create_upload", name="frm-r6", frame=True); assert not e and "part_id:" in t and "put_url" not in t and "solve_frame" in t
    frm = re.search(r"part_id: (\S+)", t).group(1)
    e, t, _ = call("list_parts"); assert f"{frm} | frm-r6 | frame, not solved yet" in t
    e, t, _ = call("solve_frame", name="Cart Frame", setup={**F, "material": {"name": "4130"}}); assert not e and "part_id:" in t and "Costs" not in t
    fid = re.search(r"part_id: (\S+)", t).group(1)
    for _ in range(120):
        _, t, _ = call("job_status", part_id=fid)
        if "state: done" in t or "state: failed" in t: break
        time.sleep(1)
    assert "state: done" in t, t
    e, t, n = call("job_results", part_id=fid); assert not e and "Frame result" in t and "member AB" in t and "buckling" in t and n == 1
    S = json.loads((PARTS / fid / "setup.json").read_text()); assert S["material"].get("E_MPa", 0) > 1e5 and S["material"].get("yield_MPa", 0) > 0
    e, t, _ = call("solve_frame", name="", part_id=fid, setup=F); assert not e and fid in t
