# CAD bridge (SOLIDWORKS)

A small local MCP server for Windows. It lets your AI assistant work with the part open in SOLIDWORKS next to Ratchet's local MCP server (`mcp_server.py`, default `http://127.0.0.1:8081`):

- `export_active_part(put_url)`: save the open part as STEP (a copy, your file is untouched) and upload it to Ratchet. Takes the `put_url` from Ratchet's `create_upload`. Uploads only to the configured server.
- `list_dimensions()`: dimensions (mm, degrees for angles), their features, driven or not, plus equations.
- `set_dimension(name, value)`: change one dimension and rebuild. Never saves; you decide.
- `get_active_part()`: name, path, units, material, mass, bounding box.

Needs: Windows, SOLIDWORKS running with a part open (parts only, no assemblies), Node 18+ (Claude Desktop already has it). No packages to install. Fusion users: use Autodesk's own local Fusion MCP instead.

`FEA_SERVER_URL` is the address of Ratchet's MCP server. It defaults to `http://127.0.0.1:8081`, so set it only if you changed `MCP_PORT`. The bridge refuses any upload to a host other than that server. Plain `http` is allowed only to a loopback address.

## Claude Desktop
Double-click `cad-bridge.mcpb` (build it with `npx -y @anthropic-ai/mcpb pack bridge`, or take `dist/cad-bridge.mcpb`), click Install. Leave the server URL at `http://127.0.0.1:8081`.

## Claude Code
```
claude mcp add cad-bridge -e FEA_SERVER_URL=http://127.0.0.1:8081 -- node C:/path/to/ratchet/bridge/server.js
```

## Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.cad-bridge]
command = "node"
args = ["C:/path/to/ratchet/bridge/server.js"]
env = { FEA_SERVER_URL = "http://127.0.0.1:8081" }
```

## Antigravity (`mcp_config.json`)
```json
{ "mcpServers": { "cad-bridge": { "command": "node", "args": ["C:/path/to/ratchet/bridge/server.js"], "env": { "FEA_SERVER_URL": "http://127.0.0.1:8081" } } } }
```

Start Ratchet's MCP server first (`pixi run start` from the repository folder), so the upload address answers.

## Use
"Analyse the part I have open": the assistant calls Ratchet's `create_upload`, passes its `put_url` to `export_active_part`, then `inspect_part`. To iterate: `set_dimension`, export again, re-run.

Test: `node test_bridge.js` (drives SOLIDWORKS on a temp copy of a sample part).
