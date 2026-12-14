# CAD bridge (Onshape)

A small local MCP server (Windows, macOS or Linux). It lets your AI assistant work with a Part Studio in your own Onshape account next to Ratchet's local MCP server (`mcp_server.py`, default `http://127.0.0.1:8081`). Free Onshape is enough.

**Never run against real Onshape yet.** It was written from the Onshape REST docs and tested only against a fake Onshape server (`node test_bridge.js`). The header of `server.js` lists every endpoint and which ones the docs confirmed. Expect to fix details (variable JSON, configuration encoding, bounding box) on the first real run.

- `export_active_part(put_url)`: export the Part Studio as STEP (Onshape translates it in the cloud, a few seconds) and upload it to Ratchet. Takes the `put_url` from Ratchet's `create_upload`. Uploads only to the configured server.
- `list_dimensions()`: configuration parameters and Part Studio variables, in mm (degrees for angles), and where each comes from.
- `set_dimension(name, value)`: change one dimension.
  - Configuration parameter: held in this bridge's memory and used by the next export only. Your document does not change.
  - Variable: **edited in your Onshape workspace**, because Onshape has no unsaved state. The document history restores the old value. If a name exists as both, the configuration parameter is used.
- `get_active_part()`: document and element name, part names, bounding box (approximate) and mass, where the API gives them.

Onshape has no "open part": the Part Studio comes from `ONSHAPE_URL` or a `url` argument, `https://cad.onshape.com/documents/<did>/w/<wid>/e/<eid>`. Only workspace (`w`) URLs can be edited. No assemblies. Fusion users: use Autodesk's own local Fusion MCP instead.

Needs: Node 18+ (Claude Desktop has it), an Onshape account, API keys. No packages to install.

`FEA_SERVER_URL` defaults to `http://127.0.0.1:8081`, Ratchet's MCP server. Set it only if you changed `MCP_PORT`. The bridge uploads only to that server.

## API keys
1. Sign in, open https://dev-portal.onshape.com/keys, click Create new API key.
2. Tick read and write (write is needed to change a variable).
3. Copy the access key and the secret key now; the secret is shown once. They stay on your PC and are only sent to Onshape.

## Claude Desktop
Double-click `onshape-bridge.mcpb` (build it with `npx -y @anthropic-ai/mcpb pack bridge-onshape`), click Install, enter the Part Studio URL and both keys. Leave the server URL at `http://127.0.0.1:8081`.

## Claude Code
```
claude mcp add onshape-bridge -e FEA_SERVER_URL=http://127.0.0.1:8081 -e ONSHAPE_URL=https://cad.onshape.com/documents/<did>/w/<wid>/e/<eid> -e ONSHAPE_ACCESS_KEY=... -e ONSHAPE_SECRET_KEY=... -- node C:\path\to\app\bridge-onshape\server.js
```

## Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.onshape-bridge]
command = "node"
args = ["C:\\path\\to\\ratchet\\bridge-onshape\\server.js"]
env = { FEA_SERVER_URL = "http://127.0.0.1:8081", ONSHAPE_URL = "https://cad.onshape.com/documents/<did>/w/<wid>/e/<eid>", ONSHAPE_ACCESS_KEY = "...", ONSHAPE_SECRET_KEY = "..." }
```

## Antigravity (`mcp_config.json`)
```json
{ "mcpServers": { "onshape-bridge": { "command": "node", "args": ["C:\\path\\to\\ratchet\\bridge-onshape\\server.js"], "env": { "FEA_SERVER_URL": "http://127.0.0.1:8081", "ONSHAPE_URL": "https://cad.onshape.com/documents/<did>/w/<wid>/e/<eid>", "ONSHAPE_ACCESS_KEY": "...", "ONSHAPE_SECRET_KEY": "..." } } } }
```
`ONSHAPE_BASE_URL` defaults to `https://cad.onshape.com`.

Start Ratchet's MCP server first (`pixi run start` from the repository folder), so the upload address answers.

## Use
"Analyse my Onshape part": the assistant calls Ratchet's `create_upload`, passes its `put_url` to `export_active_part`, then `inspect_part`. To iterate: `list_dimensions`, `set_dimension`, export again with a fresh `create_upload`, re-run.

## Call limit
Free Onshape plans get **2,500 API calls per year** (Professional 5,000 per user; only successful calls count; when it is spent Onshape answers 402). The bridge keeps calls few: `list_dimensions` 2, `set_dimension` 1 to 3, `get_active_part` 5, an export about 4 to 8 (one per 2 s poll). Every result says `api_calls`. Onshape may also answer 429 (slow down); the message says how long to wait.

## Test
`node test_bridge.js`: fully offline. It starts a fake Onshape and a fake upload target on localhost and drives `server.js` over stdio: all four tools, mm conversion, a configuration value reaching the export request, a variable edit request body, the upload-host guard, bad URLs, 401, 403 and 429 messages. Not a test of real Onshape.
