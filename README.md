# Ratchet Design
[![tests](https://github.com/ratchet-design/ratchet/actions/workflows/test.yml/badge.svg)](https://github.com/ratchet-design/ratchet/actions/workflows/test.yml)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-boettchergarron-ship-it-ratchet-1dc30b9d/badge.svg)](https://www.tensorblock.co/mcp/servers/github-boettchergarron-ship-it-ratchet-1dc30b9d)


Ratchet Design is a free open-source FEA part checker that your own AI drives on your PC over MCP: give the AI a STEP file, the material, where the part is held and the loads, and it returns a safety factor, stress pictures and a report.

It is for makers, hobbyists and student teams (FSAE, for example) who 3D-print or CNC single parts such as brackets, mounts, arms and jigs, and already use an AI assistant.

It is a screening estimate, not a certified analysis or an engineer's sign-off: one solid part at a time, linear analysis only, and not for safety-critical parts (brakes, steering, climbing, lifting, pressure vessels, medical, aircraft). See [Limits and disclaimer](#limits-and-disclaimer).

Checked against 50 benchmark cases (94 checks) from NAFEMS targets and closed-form textbook solutions: all within tolerance, worst error 2.32 %. See [the validation page](https://ratchetdesign.com/validation.html).

![About 10 seconds of the Ratchet demo: a bell-crank redesigned from 297 g to 211 g, 0 CNC rule violations, safety factor 2.01 against 2.0 required](docs/ratchet-demo.gif)

[Watch the 60-second demo video on YouTube](https://www.youtube.com/watch?v=FcLouZ_PkVA).

Ratchet is free (GPL-3.0-or-later), with no account, no cloud and no AI of its own. Your AI runs it on your own PC, installed with [pixi](https://pixi.sh). The local web console (on localhost) shows the 3D results. Website: [ratchetdesign.com](https://ratchetdesign.com).

The stack: CAD in build123d, meshing in Gmsh, FEA in CalculiX, an MCP server for AI clients, and a local web console. Components never call each other. They all read and write the part folder `parts/<part>/` as specified in [CONTRACT.md](CONTRACT.md).

## Install

Install pixi once (see [pixi.sh](https://pixi.sh)):

    winget install prefix-dev.pixi                  # Windows
    brew install pixi                               # macOS
    curl -fsSL https://pixi.sh/install.sh | bash    # Linux and macOS

Then clone the repository and install the environment:

    git clone https://github.com/ratchet-design/ratchet
    cd ratchet
    pixi install

The first install downloads the packages (CalculiX, Gmsh, build123d and the rest) and can take several minutes and a few GB of disk. pixi builds the environment from `pixi.toml` (Python 3.12, CalculiX from conda-forge, build123d, Gmsh, numpy, scipy, matplotlib, shapely, psutil and the `mcp` package). Platforms: win-64, linux-64, osx-64, osx-arm64. The test suite runs in CI on Ubuntu and Windows only; macOS is not tested in CI.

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

No STEP file of your own? The repository ships a sample part: `console/static/sample-block.step`. It is a plain bar, 200 x 20 x 10 mm, one solid with 6 flat faces. The faces are numbered 1 to 6 (`inspect_part` lists them): 1 is the end at x = 0, 2 the end at x = 200, 3 and 4 the two long sides, 5 the bottom and 6 the top (200 x 20 mm). The file has no material, supports or loads; you give them. Paste this to the AI, with the path of your clone:

> Analyse the sample part at `<path to your clone>/console/static/sample-block.step`. Material 6061-T6. Hold the end face at x = 0 (face 1) fixed. Put a 100 N load pointing down (-z) on the other end face, at x = 200 (face 2). I need a safety factor of 2.0 or better.

In the console, the part page has a **Try a sample bar (not yours)** button. Results for the sample bar are labelled as not your part. To check your own design, replace the bar with your STEP file.

## Connect your AI over MCP

Ratchet is an MCP server on your own PC. Your AI client calls its tools (inspect the part, set up the run, solve, read results); the solver runs locally and the AI never gets a cloud copy of your part.

- HTTP: after `pixi run start`, the server is at `http://127.0.0.1:8081/mcp`. For Claude Code: `claude mcp add --transport http ratchet http://127.0.0.1:8081/mcp`.
- Stdio: `pixi run mcp-stdio`, for clients that launch the server themselves.
- MCPB bundle: `mcpb/` holds a Claude Desktop extension (`ratchet.mcpb`, attached to the GitHub release). It needs the Ratchet app installed on your PC as above.
- Registry: the official MCP Registry name is `io.github.ratchet-design/ratchet` (see `server.json`).

Claude Code, Claude Desktop, Codex and Antigravity are covered in [MCP.md](MCP.md). Claude.ai custom connectors and ChatGPT cannot reach a server on 127.0.0.1, so use a local client.

## Worked example

The demo on [ratchetdesign.com](https://ratchetdesign.com) is an aluminium (7075-T6) bell-crank. The brief to the AI: loads of 2,500 N and 3,167 N on bores A and B, a fixed pivot ring, safety factor 2.0 or better, make it lighter and machinable.

- The original part weighs 297 g. Ratchet runs a coarse and then a fine mesh in CalculiX; one real run took 23 s from reading the part to the verdict.
- The size optimizer gets it down to 150 g at safety factor 2.01, but the DFM check finds 15 CNC rule violations.
- The AI redesigns the pockets and sizes the part again, in steps (297, 288, 263, 253, 220, 211 g; web 6.0 to 2.0 mm, rib 6.0 to 2.6 mm).
- Final part: 211 g (29 % lighter than the original), safety factor 2.01 against 2.0 required, peak stress 239 MPa against 480 MPa yield, 0 CNC rule violations.
- Convergence check: the peak stress changed 2.3 % from the coarse to the fine mesh (convergence limit 5 %), on 68,916 fine-mesh nodes.

This is one demo run on the author's PC, not a guarantee for your part.

## FAQ

**Is it really free?** Yes. GPL-3.0-or-later, no account, no sign-up, no run limit. The only income is optional manufacturing referral links (see [Manufacturing referrals](#manufacturing-referrals)); they do not change your price or results.

**Does it need an AI assistant?** Yes. Ratchet has no AI of its own. You use Claude Code, Codex, Antigravity or another MCP client that runs on your PC.

**Does my part leave my PC?** No. The solver and the console run locally and listen on 127.0.0.1 only. The app sends no analytics. The one network call is the update check, which fetches a version number from `https://ratchetdesign.com/version.json`; set `RATCHET_NO_UPDATE_CHECK=1` to turn it off.

**How accurate is it?** The published benchmarks are 50 cases and 94 checks against textbook and NAFEMS results; all 94 are within tolerance (3 to 5 %), worst error 2.32 %, median 0.25 %, on Ratchet 0.1.0. Details: [BENCH.md](BENCH.md) and [ratchetdesign.com/validation](https://ratchetdesign.com/validation.html). Fatigue is an estimate and is not yet validated. There is no side-by-side comparison with a commercial FEA package yet.

**What analyses does it run?** Static, vibration (modal) and buckling, each checked against benchmarks, plus a fatigue estimate. It also has a size optimizer, a topology optimizer, a DFM (manufacturing) checker, tube frames and trusses, 3D-print strength and mating-part connections.

**What can it not do?** One part at a time, one solid body; assemblies are not supported over MCP. Linear analysis only. It does not predict weld or joint strength. Results are only as good as the loads, material and supports you give it, and printed parts are not isotropic. Not for safety-critical parts.

**Which systems does it run on?** Windows, Linux and macOS (win-64, linux-64, osx-64, osx-arm64). Your PC does the work, so big meshes need RAM and time. The STEP file must be in mm.

**Where do I ask something or report a bug?** [GitHub Issues](https://github.com/ratchet-design/ratchet/issues). More answers: [ratchetdesign.com/faq](https://ratchetdesign.com/faq.html).

## Links

- Website: [ratchetdesign.com](https://ratchetdesign.com)
- FAQ: [ratchetdesign.com/faq](https://ratchetdesign.com/faq.html)
- Validation: [ratchetdesign.com/validation](https://ratchetdesign.com/validation.html)
- Issues: [github.com/ratchet-design/ratchet/issues](https://github.com/ratchet-design/ratchet/issues)
- [CHANGELOG.md](CHANGELOG.md)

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

## Troubleshooting

- `pixi run check` reports a missing `.so` file (for example `libGL.so.1`): Linux is missing the OpenGL or X11 libraries that Gmsh and build123d load. Install them with the `apt` or `dnf` line under Install.
- Start stops with `Port 8080 is already in use (PORT (console))` or the same for 8081 (`MCP_PORT (MCP server)`): another program uses that port. Stop it, or set `PORT` or `MCP_PORT` to a free port (see [Where data lives](#where-data-lives)).
- Your AI client cannot connect to `http://127.0.0.1:8081/mcp`: the HTTP server is not running. Run `pixi run start` (or `pixi run python mcp_server.py`) first and keep it running, then start the client. Claude Desktop starts its own stdio server instead; if it cannot start it, put the full path to `pixi` in `"command"` (see [MCP.md](MCP.md)).
- Claude.ai custom connectors or ChatGPT cannot connect: they cannot reach a server on 127.0.0.1. Use a local client (Claude Code, Claude Desktop, Codex or Antigravity).
- A request to the servers is refused with "Refused: this server only answers requests from this computer.": the `Host` or `Origin` header was not `localhost`, `127.0.0.1` or `[::1]` on the server's port (a page on another site, or another host name). Use `http://127.0.0.1:8081/mcp` as given.
- `submit_job` fails with "a job is already ... for this part (one at a time)": the part has a job queued or running. Poll `job_status`, or call `cancel_job` to stop it.
- **Update now** answers 409: a solve or AI run is going, the folder is not a git checkout, tracked files are modified, or no newer version exists. Wait for the run, restore or stash your edits to tracked files, then try again. A 502 means `git fetch` or the checkout failed; the message holds git's last error line.
- The engine exits with 5: `setup.json` is invalid or `cad/part.py` is missing (see [Exit codes](#exit-codes)). Fix the setup, then run again.

## Uninstall

1. Close Ratchet (Ctrl+C in the terminal that runs `pixi run start`, or close its window).
2. Remove the MCP entry from your AI client. Claude Code: `claude mcp remove ratchet`. Claude Desktop and Antigravity: delete the `ratchet` entry under `mcpServers` in the config file shown in [MCP.md](MCP.md). Codex: delete the `[mcp_servers.ratchet]` block in `~/.codex/config.toml`. If you installed the `ratchet.mcpb` extension, remove it in Claude Desktop.
3. Delete the clone folder (`ratchet/`). The pixi environment is the `.pixi/` folder inside it, so this removes the environment, the packages and your `.env` too.
4. Delete the data folder: `~/RatchetDesign`, or the folder `RATCHET_HOME` points to (see [Where data lives](#where-data-lives)). It holds your parts, results and reports. Copy out anything you want to keep first. If you set `PARTS_DIR`, delete that folder as well.
5. Optional: remove pixi itself if you use it for nothing else. Follow [pixi.sh](https://pixi.sh).

## Issues

Report bugs and ask questions in GitHub Issues: https://github.com/ratchet-design/ratchet/issues. Include the Ratchet version, your OS, the output of `pixi run check` and the part's `log.jsonl`. Report security problems privately through GitHub's private vulnerability reporting (the Security tab of the repository), not in a public issue.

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
