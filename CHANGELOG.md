# Changelog

All notable changes to Ratchet are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- MCPB bundle source (`mcpb/`) for a Claude Desktop extension, and `server.json` for the official MCP Registry (`io.github.ratchet-design/ratchet`).
- Cursor plugin manifest (`.cursor-plugin/plugin.json`) and `mcp.json`.

### Changed

- Faster runs: Windows CalculiX 2.24 patches for the optional MKL solver, and faster post-processing (`viz.py`, `pics.py`).

### Fixed

- Meshing fix for sliver elements.

## [0.1.0] - 2026-12-16

### Added

- First public release: free, open-source (GPL-3.0-or-later) FEA for single parts, driven by your own AI assistant over MCP. No account, no cloud, no AI of its own.
- Analysis types: static, vibration (modal), buckling and a fatigue estimate; a size optimizer and a topology optimizer; tube frames and trusses; 3D-print strength; mating-part connections (bonded, contact, bolt, pin).
- DFM (manufacturing) checker with process classification and geometry checks.
- MCP server over streamable HTTP (`http://127.0.0.1:8081/mcp`) and stdio. Setup for Claude Code, Claude Desktop, Codex and Antigravity is in `MCP.md`.
- Local web console on localhost with 3D results.
- Benchmarks: 50 cases and 94 checks against textbook and NAFEMS results, all within tolerance, worst error 2.32 %.
- CI on Windows and Linux.

[Unreleased]: https://github.com/ratchet-design/ratchet/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/ratchet-design/ratchet/releases/tag/v0.1.0
