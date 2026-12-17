# Ratchet
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-boettchergarron-ship-it-ratchet-1dc30b9d/badge.svg)](https://www.tensorblock.co/mcp/servers/github-boettchergarron-ship-it-ratchet-1dc30b9d)


Free, open-source (GPL-3.0-or-later) mechanical FEA for single parts. It runs natively on your own PC, installed with [pixi](https://pixi.sh). It runs entirely on your PC: no account, no cloud, no AI of its own. Your own AI assistant drives it through MCP, and the local web console (on localhost) shows the results.

Results are screening estimates for engineering use. Read [Limits and disclaimer](#limits-and-disclaimer) before you rely on them.

The stack: CAD in build123d, meshing in Gmsh, FEA in CalculiX, an MCP server for AI clients, and a local web console. Components never call each other. They all read and write the part folder `parts/<part>/` as specified in [CONTRACT.md](CONTRACT.md).

## Install

Install pixi once (see [pixi.sh](https://pixi.sh)):

    winget install prefix-dev.pixi                  # Windows
    brew install pixi                               # macOS
    curl -fsSL https://pixi.sh/install.sh | bash    # Linux and macOS

Then clone the repository and install the environment:

    git clone https://github.com/boettchergarron-ship-it/ratchet
    cd ratchet
    pixi install

The first install downloads the packages (CalculiX, Gmsh, build123d and the rest) and can take several minutes and a few GB of disk. pixi builds the environment from `pixi.toml` (Python 3.12, CalculiX from conda-forge, build123d, Gmsh, numpy, scipy, matplotlib, shapely, psutil and the `mcp` package). Platforms: win-64, linux-64, osx-64, osx-arm64.

Check that the imports work:

    pixi run check

It prints `imports ok` when build123d, gmsh, numpy, scipy, matplotlib, shapely, psutil and mcp load.

On Linux, Gmsh and build123d load the system's OpenGL and X11 libraries. Most desktops already have them. If `pixi run check` reports a missing `.so` file (for example `libGL.so.1` or `libGLU.so.1`), install them:

    sudo apt install libgl1 libglu1-mesa libxcursor1 libxfixes3 libxft2 libxinerama1   # Debian, Ubuntu
    sudo dnf install mesa-libGL mesa-libGLU libXcursor libXfixes libXft libXinerama     # Fedora

## Run

Start everything (the console on http://localhost:8080 and the MCP server on http://127.0.0.1:8081/mcp, opens the console in a Ratchet window (add `--browser` for your web browser), closing the window or Ctrl+C stops both):

    pixi run start

Or start them one at a time. The console:

    pixi run python console/server.py

The MCP server for AI clients that connect over HTTP:

    pixi run python mcp_server.py

The MCP server over stdio, for clients that launch it themselves:

    pixi run mcp-stdio

Connect your AI client: see [MCP.md](MCP.md) for Claude Code, Claude Desktop, Codex and Antigravity.

Run the engine on one part folder by hand, on a copy so the repo stays clean:

    pixi run python engine.py <part_dir> [full|faces|coarse|check]

## First use

1. Run `pixi run start`.
2. Connect your AI client to the MCP server (see [MCP.md](MCP.md)).
3. Tell the AI: "analyse my bracket", and give it your STEP file, the material and the loads.
4. Open http://localhost:8080 to watch the run and look at the 3D results.

The longer walkthrough is in [MCP.md](MCP.md).

## Update check

At start, `ratchet.py` fetches `https://ratchetdesign.com/version.json` to see whether a newer version exists. It reads the version number only and sends no part data. Set `RATCHET_NO_UPDATE_CHECK=1` to turn it off.

When a newer version exists, the console shows a banner with an **Update now** button. The button runs `POST /api/update`: it fetches the release tags from `origin` and checks out `v<latest>` in this folder. It refuses (409, with the reason) while a solve or AI run is going, when this folder is not a git checkout, when tracked files are modified, or when no newer version exists. A failed fetch or checkout returns 502 with git's last error line.

After a successful update, `ratchet.py` restarts both servers by itself (the console exits with code 75 and `ratchet.py` starts it again) when `pixi.lock` did not change. If `pixi.lock` changed, close Ratchet and run `pixi run start` again. Restart your AI client if it starts Ratchet over stdio.

## Where data lives

Data is local. The default data folder is `~/RatchetDesign`. Set `RATCHET_HOME` to move it. Parts are in `<data home>/parts`; `PARTS_DIR` overrides that location. Your own parts go in the data folder. The `parts/` folder inside the repository holds test and benchmark fixtures, and the app does not read it unless you point `PARTS_DIR` at it. Units are mm, N and MPa; a STEP file must be in mm.

| Variable | Default | Purpose |
|---|---|---|
| `RATCHET_HOME` | `~/RatchetDesign` | Data folder |
| `PARTS_DIR` | `<data home>/parts` | Parts folder |
| `RATCHET_CCX` | your MKL build if built, else `ccx` on PATH | Another CalculiX binary |
| `RATCHET_GO_BASE` | `https://ratchetdesign.com/go` | Base of the vendor links (see below) |
| `RUN_TIME_LIMIT_MIN` | 60 | Wall-clock limit for one run |
| `ENGINE_LOCK` | `<data home>/engine.lock` | Engine lock file (a `.run` file sits beside it) |
| `PORT` | 8080 | Console port |
| `MCP_PORT` | 8081 | MCP server port |
| `CONSOLE_PORT` | 8080 | Console port used in the viewer links the MCP server returns |
| `CONSOLE_URL` | `http://127.0.0.1:<CONSOLE_PORT>` | Console address in those links (set by `ratchet.py`) |
| `MCP_URL` | `http://127.0.0.1:<MCP_PORT>` | MCP server address the console shows (set by `ratchet.py`) |
| `RATCHET_SOLVER_DIR` | `<data home>/solver` | Folder where the MKL solver build is looked for |
| `RATCHET_NO_UPDATE_CHECK` | unset | Set to `1` to skip the update check |
| `MAX_NODES` | 0 (no cap) | Node cap for the mesh |

Both servers listen on 127.0.0.1 only; the address cannot be changed. `pixi run start` and `pixi run mcp-stdio` also read a `.env` file next to `ratchet.py` (copy `.env.example`), but only for `PORT`, `MCP_PORT`, `RATCHET_HOME`, `RATCHET_CCX` and `RUN_TIME_LIMIT_MIN`. Started on their own, `console/server.py` and `mcp_server.py` ignore `.env`; set real environment variables for them.

Faster solver (Windows): `pixi run fast-solver` builds CalculiX with Intel MKL PARDISO on your own PC, once. It needs the Intel oneAPI MKL and Visual Studio build tools (see `solver/windows-mkl/README.md`). It is not shipped, because of Intel's license. The app then uses it by itself: on one test part it solved about 2.4x faster (Windows only), with results matching to the last digits.

CAD bridges for SOLIDWORKS (`bridge/`, Windows) and Onshape (`bridge-onshape/`, needs Node, which pixi supplies) are optional; see [MCP.md](MCP.md).

## Components

| File | Role | Run |
|---|---|---|
| `engine.py` | CAD, mesh, two-level CalculiX run, probes, checks, SF, `results.json`, `report.md` | `python engine.py <part_dir> [full\|faces\|coarse\|check]` |
| `viz.py` | 3D view data for the console (`viz/<tag>.json`) | `python viz.py <part_dir> [tag] [--step name]` |
| `console/server.py` | Local web console, stdlib-only local web server | `python console/server.py` |
| `mcp_server.py` | MCP server (streamable HTTP on loopback, or `--stdio`) | `python mcp_server.py [--stdio]` |
| `size.py` | Size optimizer: searches `cad/params.json` on coarse runs against SF, fatigue and limits, then confirms with a full run (`optimize/size.json`) | `python size.py <part_dir>` |
| `pics.py` | Report pictures (`pics/fine-<field>.png`) from `viz/fine.json` | `python pics.py <part_dir> [tag]` |
| `topo.py` | Topology optimizer (BESO, compliance at a target volume fraction) | `python topo.py <part_dir>` |
| `recon.py` | Post-topology reconstruction to a DFM-clean parametric `cad/part.py` | `python recon.py <part_dir>` |
| `dfm.py` | Manufacturing process classification, DFM limits and geometry checker (`dfm.json`, `report.md`) | `python dfm.py <part_dir>` |
| `export.py` | Neutral CAD exports (STEP, IGES, STL, 3MF, BREP, DXF) to `export/` by default. Fusion/Onshape/SOLIDWORKS/FreeCAD rebuild scripts are experimental and off by default: name the targets to get them | `python export.py <part_dir> [targets...]` |
| `frame.py` | Tube frames and trusses (beam theory, member forces, buckling) | used by `solve_frame` |
| `fdm.py` | 3D-printed parts: safety factor across the layers, strongest print direction | used by static setups with `fdm` |
| `materials.py` | Material library with the source of each number | `list_materials` |
| `connections.py` | Mating parts: `bonded`, `contact`, `bolt`, `pin` | used by setups with `mating_parts` |
| `fatigue.py` | Fatigue checks against the static results | used by the engine |
| `referrals.py` | Vendor links and the referral disclosure (see below) | used by the console and `manufacturing_options` |
| `contract.py` | Data folder, parts folder, version and shared constants | imported by all |
| `oskit.py` | Engine lock and process helpers | imported by the engine |

The engine runs `viz.py` after each mesh level; a viz failure is logged, never fatal.

## Manufacturing referrals

Affiliate disclosure: Ratchet earns its keep from manufacturing referrals. When the console or the MCP server lists where a part can be made, each vendor link goes through `https://ratchetdesign.com/go/<vendor>?process=<slug>` (`referrals.py`), which redirects to the vendor and may earn a referral fee. The link carries only the vendor and the short process name (for example `?process=cnc` or `?process=fdm`); the site counts those clicks by vendor, process and month, with no cookies and no personal data (see the [disclosures](https://ratchetdesign.com/disclosures.html)). The vendors are OSH Cut, SendCutSend, Xometry, Craftcloud, eMachineShop, JLC3DP, PCBWay and Ponoko. Every list, in the console and in the MCP tool output, shows this disclosure:

> Ratchet may earn a referral fee if you order through these links. Your order, price and contract are with the manufacturer.

The vendors are not endorsements. Your order, price and contract are with the vendor, not with Ratchet. Nothing forces you to use a link: you can ignore them and order from any manufacturer. `RATCHET_GO_BASE` only points the links elsewhere; there is no switch that turns them off.

## Limits and disclaimer

Ratchet gives unverified screening estimates for engineering use, with no warranty (GPL-3.0 sections 15 and 16). It is not a substitute for a qualified engineer or for any analysis your code, standard or customer requires. You are responsible for the loads, supports and material data, and for reviewing every setup an AI assistant writes. It handles one part at a time, in linear analysis (frames use beam theory), and does not predict weld or joint strength. The benchmarks below show it matches textbook cases; that is not a certification.

## Issues

Report bugs and ask questions in GitHub Issues: https://github.com/boettchergarron-ship-it/ratchet/issues. Include the Ratchet version, your OS, the output of `pixi run check` and the part's `log.jsonl`. Report security problems privately through GitHub's private vulnerability reporting (the Security tab of the repository), not in a public issue.

## Tests

The test scripts sit next to the code and run in the pixi environment:

- `pixi run check`: imports (prints `imports ok`).
- `pixi run test`: runs every `tests/test_*.py`, `console/test_server.py`, the `console/test/*.mjs` files and both bridge `test_bridge.js` files (`run_tests.py`). It ends with `N passed, M failed out of K test files`. The two browser tests (`tests/test_part_layout.py`, `tests/test_part_text.py`) need Playwright, which is not in the pixi environment: there they are listed as `not run`. Run them with a Python that has pytest and playwright.
- `pixi run bench`: runs `tests/test_bench.py`, the benchmarks below. It is long (about an hour), so `run_tests.py` skips it unless you pass `--bench`.
- `python tests/test_fatigue.py`, `python tests/test_viz.py` and the other single files also run on their own (`test_viz.py` reads `VIZ_FIXTURE`, a folder holding a finished cantilever run).

`tests/test_engine.py` and `tests/test_connections.py` skip `conn-bearing-01` unless `RATCHET_TEST_SLOW=1`, because the solver is slow on that case.

## Benchmarks

These are the classic cases. The full table (50 cases, 94 checks) is in [BENCH.md](BENCH.md). The last two rows (`plate-size-01`, `topo-cantilever-01`) test the optimizers and are not in BENCH.md.

| Part | Analysis | Target | Source |
|---|---|---|---|
| `cantilever-01` | static | tip `uz` -0.5 mm (3%); mid-span `sxx` 75 MPa (5%) | FL^3/3EI; 6F(L/2)/(bh^2) |
| `plate-hole-01` | static | hole-edge `sxx` 242.2 MPa (5%) | Heywood Kt 2.422 x 100 MPa net section |
| `nafems-le10` | static | `syy` at D -5.38 MPa (5%) | NAFEMS LE10 |
| `cantilever-modal-01` | modal | f1 815.4 Hz (3%) | Euler-Bernoulli |
| `column-buckle-01` | buckle | load factor 20.56 (3%) | Euler fixed-free, pi^2 EI/(4L^2) over 1000 N |
| `plate-size-01` | size optimizer | fine SF >= 1.5 and within 3% of the lightest feasible t | net-section stress goes as 1/t, t* ~ 5.26 mm |
| `topo-cantilever-01` | topology | reached volume fraction within 1% of 0.5; C/C0 < 1.7; mirror symmetry >= 85% | Huang and Xie BESO |

## Exit codes

- Engine: 0 pass; 1 a check, the SF or convergence failed; 2 tool failure (CAD script, gmsh, ccx, parse); 5 invalid `setup.json` or missing `cad/part.py`.
- Size: 0 confirmed; 1 nothing confirmed; 2 tool failure; 5 invalid `optimize` block. Topology: 0 converged; 1 stopped at max_iter (outputs written); 2 tool failure; 5 invalid `topology` block.
- Recon: 0 ok; 2 tool failure; 5 missing or invalid topo input. DFM: 0 clean; 1 Hard Rule violation; 2 tool failure; 5 invalid input. Export: 0 ok; 1 IR rebuild mismatch (no native scripts written); 2 tool or re-import failure; 5 invalid input or IR.
- `tests/test_engine.py`: 0 all pass, 1 any failure.
- Console (`console/server.py`): 75 after an applied update, so `ratchet.py` starts both servers again (any other exit stops Ratchet).

## License

Copyright (C) 2026 Garron Boettcher. Released under the GNU General Public License, version 3 (GPL-3.0); see `LICENSE`.
