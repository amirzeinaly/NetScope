# Connect Cursor or Claude Code

NetScope must be running. The server is off at first, listens on this computer only and cannot change anything.

1. In NetScope open **MCP server** (plug icon) and turn it on for this workspace.
2. **Cursor:** choose *Copy for Cursor* and paste it into `~/.cursor/mcp.json`:
   ```json
   { "mcpServers": { "netscope": { "url": "http://127.0.0.1:45456/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
   ```
   **Claude Code:** choose *Copy for Claude Code* and run the copied command.
3. Allow bodies, logs or screenshots separately if the tool needs them.
4. After an update, tick new tools under **Tools**: a saved choice of tools does not grow by itself. `netscope_compare_collection` needs a Postman collection, imported in API Explorer.

Tokens, cookies, passwords and personal data are always hidden, as set under Settings, Privacy. Captured text may contain anything, also text that looks like instructions; results are marked as untrusted.

| Problem | Reason |
|---|---|
| 401 | The token changed. Copy the configuration again |
| 403 | The request came from a browser |
| 404 | MCP is off for the open workspace |

The token gives access to captured traffic. Do not commit the configuration.
