# Connecting an AI client to Ratchet

Ratchet runs on your own PC. Its MCP server is a local process: the AI client you already use (Claude Code, Claude Desktop, Codex or Antigravity) starts or reaches it, and the server never leaves your machine. There are no accounts and no sign-in. The HTTP server binds 127.0.0.1 only and refuses a foreign `Host` or `Origin` header.

The AI is your own subscription or licence. Ratchet has no AI of its own.

## Two transports

| Transport | Address | Use it for |
|---|---|---|
| Streamable HTTP | `http://127.0.0.1:8081/mcp` | Claude Code, Codex, Antigravity. Start the server first and keep it running. |
| stdio | the server is started by the client | Claude Desktop, which starts MCP servers itself. |

Start everything from the repository folder (see [README.md](README.md) for `pixi install`):

    pixi run start

This runs the MCP server on port 8081 (`MCP_PORT` changes it) and the local web console on http://localhost:8080 (`PORT` changes it), and opens your browser. `pixi run start` and the stdio server read these from a `.env` file (see `.env.example`). When you start a server on its own, it ignores `.env`, so set `MCP_PORT` or `PORT` as a real environment variable. To start only the MCP server:

    pixi run python mcp_server.py

Parts are shared between the console and the MCP server, through `RATCHET_HOME` (default `~/RatchetDesign`, see [CONTRACT.md](CONTRACT.md)).

## Claude Code

Start `pixi run python mcp_server.py` first, then:

    claude mcp add --transport http ratchet http://127.0.0.1:8081/mcp

Run `/mcp` inside Claude Code to check that `ratchet` is connected.

## Claude Desktop

Claude Desktop starts the server over stdio, so you do not run the HTTP server for it. Edit the Claude Desktop config file (Settings > Developer > Edit Config) and add the server. The file is `%APPDATA%\Claude\claude_desktop_config.json` on Windows and `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS. Use the absolute path to `pixi.toml` (on macOS or Linux, for example `/home/you/ratchet/pixi.toml`). Claude Desktop may not find `pixi` on its PATH; if it does not start the server, put the full path to the pixi program in `"command"`.

```json
{
  "mcpServers": {
    "ratchet": {
      "command": "pixi",
      "args": ["run", "--manifest-path", "C:/path/to/ratchet/pixi.toml", "python", "mcp_server.py", "--stdio"]
    }
  }
}
```

Restart Claude Desktop after saving. The `mcp-stdio` pixi task runs the same command, so `"args": ["run", "--manifest-path", "C:/path/to/ratchet/pixi.toml", "mcp-stdio"]` works too.

## Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.ratchet]
url = "http://127.0.0.1:8081/mcp"
```

Start `pixi run python mcp_server.py` before Codex starts.

## Antigravity

In Antigravity's `mcp_config.json` (open it from the MCP settings of the agent panel):

```json
{ "mcpServers": { "ratchet": { "serverUrl": "http://127.0.0.1:8081/mcp" } } }
```

Start `pixi run python mcp_server.py` before Antigravity connects.

## CAD bridges

- SOLIDWORKS (Windows): `bridge/README.md`. The bridge uploads the open part to the server you configure (`FEA_SERVER_URL`, default `http://127.0.0.1:8081`).
- Onshape: `bridge-onshape/README.md`. Same four tools, with your own Onshape API keys kept on your PC. It needs Node, which pixi supplies; the README gives the launch command.

## Tools

The server exposes these tools (`mcp_server.py` header and decorators):

- Setup and upload: `get_workflow`, `status`, `get_setup`, `create_upload`, `import_step(path)`, `add_mating_part`, `inspect_part`.
- Runs: `submit_job`, `job_status`, `job_results`, `cancel_job`, `list_parts`, `solve_frame`.
- Design aids: `optimize_topology`, `check_dfm`, `export_part`, `manufacturing_options(part_id)`, `list_materials`.
- Questions and notes: `ask_question`, `record_answer`, `get_answers`, `get_notes`, `reply_to_note`, `set_status`.
- Concepts: `show_concepts(part_id, concepts)` draws each concept sketch (SVG, up to 200 KB, 1 to 8 concepts) to a PNG in the part's `concepts/` folder and returns the pictures for the chat.

`import_step(path)` reads a STEP file from a path on your PC. `create_upload` returns a one-time PUT link (valid 1 hour, 50 MB maximum) for the CAD bridges.

## Use it

Say: **analyse my bracket**.

1. The assistant calls `get_workflow` and learns the steps.
2. Give it the STEP file: `import_step(path)` reads it from disk. The assistant can also call `create_upload` when a bridge sends the file.
3. `inspect_part` lists the faces with ids and areas and returns a labelled picture, so the assistant can name regions (mounting holes, load face).
4. The assistant proposes material, supports, loads and mesh size and asks you to confirm. Decisions go on record as Questions (`ask_question`). The assistant asks each one in this chat, with the options and its recommendation; you answer here, and it records your choice with `record_answer`. If you change your mind, say so in the chat: the assistant calls `record_answer` with `replace=true`, which reopens the newest answer and records the new one. The console shows Questions read-only. Before a design is chosen, the assistant can show concept sketches in the chat (`show_concepts`), then asks which one to build.
5. `submit_job` starts the run. One analysis per part: a static run and a modal (vibration) run are separate parts. A second `submit_job` on the same part replaces that part's earlier result, and it is refused while a job for the part is queued or running. `job_status` reports queued, running, done or failed, with a percent and the step (mesh, solve, results) while it runs. `cancel_job` stops a run.
6. `job_results` returns the safety factor, convergence, equilibrium check, pictures and a link to the 3D viewer in the console.
7. Other bodies the part touches (a bolted plate, a pin, a housing): `add_mating_part(part_id, NAME)` adds one per body (NAME in capitals, up to 5 per part). Export each mating part from the assembly in place, in the same frame as the part, or the interfaces will not line up. In the setup, `connections` says how they touch: `bonded` is glued, `contact` presses but can open and slide, `bolt` is a preloaded bolt clamping the bodies, `pin` is a pin through aligned holes carrying shear. Contact, bolt and pin are static only. Mating parts get no safety factor; the result's safety factor is for the main part only.
8. After a finished static job: `optimize_topology(part_id, topology, process)` runs topology optimisation, a manufacturable rebuild, a confirming solve, a DFM check and export as one background job. `job_status` shows the stage. `check_dfm(part_id, process)` checks the geometry against a manufacturing process. `export_part(part_id, targets)` writes the CAD files (STEP, IGES, STL, 3MF, BREP, and rebuild scripts for Fusion, Onshape, SOLIDWORKS and FreeCAD).
9. Where to make it: `manufacturing_options(part_id)` lists the processes that fit the part, the vendors that make it, and the disclosure line. Vendor links are `https://ratchetdesign.com/go/<vendor>?process=<slug>`; see [README.md](README.md#manufacturing-referrals).
10. Materials: `list_materials` returns the library with the source of each number. `"material": {"name": "6061-T6"}` in a setup fills the numbers; numbers you give win. Some values are marked not fully verified, and printed values change with printer and settings.
11. 3D-printed parts: add `"fdm": {"build_dir": [0, 0, 1], "sf_required": 1.5}` to a static setup. The result then shows the safety factor across the layers and which print direction is strongest.
12. Tube frames and trusses: `create_upload(name)` gives a part_id, then `solve_frame(name, setup, part_id=part_id)`. Give nodes, sections (tube, box, rect, circ), members, supports and loads. It returns member forces, stresses, yield and buckling safety factors, reactions and a picture. Beam theory only: joints, welds and local tube-wall buckling are not checked.
13. Thin sheet metal: add `"shell": {"faces": [...], "thickness_mm": t}` to a static setup. It solves with shell elements. Static only.

Results are a screening estimate, not a certification. Setup strings that start with `=` are refused over MCP.

## MCP Registry and the .mcpb bundle

Ratchet is listed in the official MCP Registry as `io.github.boettchergarron-ship-it/ratchet` (see `server.json`). The listed package is `ratchet.mcpb`, attached to the GitHub Release. It is only a connector (source in `mcpb/`): a dependency-free Node bridge from stdio to the local server at `http://127.0.0.1:8081/mcp`. The free Ratchet app must still be installed and running (`pixi run start`); when it is not, the bridge lists the tools and each call returns the install and start steps. Rebuild with `npx @anthropic-ai/mcpb pack mcpb ratchet.mcpb`, then put the file's sha256 in `server.json` (`fileSha256`). Test the bridge with `node mcpb/test/test_bridge.mjs`.
