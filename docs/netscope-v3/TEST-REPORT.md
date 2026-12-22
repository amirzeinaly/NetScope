# Test report, 1.3.0

`npm test`: 97 tests, 97 passed.

| File | Covers |
|---|---|
| proxy | Capture, TLS, rules, WebSockets, HAR, search (45, from before, still passing) |
| analysis | Compare, repeated requests, statistics, schemas, redaction |
| rules | Conditions, JSON edits, scenarios, simulation, through a real proxy |
| store, app | Crash recovery, sessions, workspaces, export, origins, on a real server |
| mcp | All access rules with the official client |
| codegen, tools, protocols, device | Generated code, conversions, GraphQL, events, log parsing, quoting |

By hand in the running app: every page, dark theme, 1440×860. On `emulator-5554`: facts, apps, screenshot, recording, log, live screen. Replay against a local server: only the two harmless requests were sent.

Not Tested: APK install, clear data, deep links, Wi-Fi pairing, a real phone, printing to PDF, the light theme on the new pages, display scaling on the new pages, macOS, PHP and Go output. There is no linter or type checker in this project.
