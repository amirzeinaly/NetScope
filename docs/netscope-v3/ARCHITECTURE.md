# Architecture

Node 24.5+ ES modules, a plain JavaScript page and Electron. No framework and no build step.

- `src/proxy.js` captures with mockttp and holds the open session in memory.
- `src/store.js` and `src/store-worker.js` write to SQLite (`node:sqlite`) in a worker, so the proxy never waits for the disk.
- `src/workspace.js` owns workspaces, sessions, documents (notes, schemas, settings) and variables. The first workspace is the data folder itself, so older data needs no move.
- `src/device.js` runs adb for one named device. `src/mcp.js` is the MCP server. `src/main.js` is the local API.
- `public/*.js` without page access is shared by the page, the server and the tests: `redact`, `diff`, `duplicates`, `stats`, `schema`, `codegen`, `convert`, `conditions`, `protocols`, `variables`.

## Rules worth knowing

- Bodies leave memory first and are read back from disk when needed.
- A request that is dropped from memory stays on disk. Only the user deletes from disk.
- Over the storage limit saving stops and says so. Nothing is deleted silently.
- Rule counts and scenario steps only move in `beforeRequest`, because matching runs twice.
- Numbers are compared and written as text, never as floats.
- For MCP, text is hidden before it is searched, so a cut-out piece cannot leak part of a secret.
- Databases carry `user_version`. New versions add an entry to `MIGRATIONS`.

## New dependencies

`@modelcontextprotocol/server` and `zod` for MCP, `@modelcontextprotocol/client` for its tests.
