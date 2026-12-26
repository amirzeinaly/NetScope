# Test report, 1.7.0

`npm test`: 107 tests, 107 passed.

New in 1.7.0: three local sockets, one with about 8 messages a second, were watched in the page. State, running time, counters and the last message followed, and a row could be clicked while they ran.

New in 1.6.0: rules were dragged with the mouse inside a group and into another one, moved with the arrow keys and a drag was cancelled with Esc. One test compares the preview of a rewrite with what the running rule then answers. Not Tested: touch, a list longer than the window, the light theme.

New in 1.5.0: a workspace was exported and imported through the running server, with and without hiding sensitive data, and its rules, environments, notes and sessions were compared. The dialogs were looked at in the dark theme. Not Tested: very large workspaces, the light theme.

New in 1.4.0, on `emulator-5554`:

- A Ktor CIO 3.6.0 client, run with the user ID of `cash.bit24.stage`, opened the stage WebSocket. Before the change nothing was captured. After it the handshake, both messages and the close were.
- The sockets of the app itself: Not Tested. The installed build crashes in a Compose `Scaffold` after its start screen.
- gRPC with `@grpc/grpc-js` over TLS: a single answer, a server stream and an error, with and without gzip. Without TLS it fails.
- Not Tested: a rooted phone, client and two-way streams, the light theme of the Protobuf tab.

The rest of this report is from 1.3.0.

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
