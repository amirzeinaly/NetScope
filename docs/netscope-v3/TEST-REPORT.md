# Test report, 1.14.1

`npm test` on Windows: 120 tests, 120 passed. Java was not checked, as `JAVA_HOME` was not set.

New in 1.14.1, in the page on Windows with local requests: SVG with a size, with only a `viewBox` and with its own styles, the remembered view, and PNG, HTML and JSON as before. The portable app was started with a new profile. Not tested: the device screen, which shares styles with the image preview, and SVG sent with another content type.

New in 1.14.0, in the page on Windows with a made-up collection and local requests: the overview, the Collection tab and the menu. The MCP tool was tested with the official client. Not tested: choosing the file in the page, a real team's collection, and the packaged app beyond its build.

New in 1.13.1, in the page on macOS: `⌘F` went from Devices to the search in Traffic, and `⌘⇧F` opened Search everything. Not tested: the same keys on Windows.

New in 1.13.0, in the packaged Mac app on Apple Silicon: requests of curl, Git and Brave were captured, the terminal script passed its variables on, adb was found, ⌘ shortcuts worked, and the app stopped cleanly. Not tested: the position of the window buttons by eye, Intel Macs, and the Windows build of this version on Windows.

New in 1.12.1, in the page with imported requests of 13 ms to 65 minutes and live sockets: the Time column was measured at six widths, with the domain tree open and closed. No time was cut or under its bar. Not Tested: a Time column that the user made very narrow.

New in 1.12.0, in the page with imported requests: baselines for all endpoints, the warning when later answers changed a type and lost a field, and its end after accepting them. Every action on an endpoint was opened, tools were hidden and shown, and the buttons of every page were checked for overlap. Not Tested: with thousands of endpoints.

New in 1.11.0, on `emulator-5554` in the page: the screen came as video with 18 to 29 pictures a second while swiping. It went on while a recording ran and after that ended, and after pause, play and a change to pictures. Nothing was left running on the device after closing it. Rules were switched on and off. Not Tested: a real phone, a turned screen, the three-minute limit reached by itself.

New in 1.10.0: a template was saved, used, deleted and brought back in the page. The ZIP was opened with Python and with Windows, and the HAR in it held none of the test secrets. Not Tested: a ZIP with a screenshot or logs from a device.

New in 1.9.0, in the page with 60 imported requests: the domain tree and its filter, tagging several requests, renaming, colours, removing with undo, and a second request next to the first. Not Tested: the tree with 100,000 requests.

New in 1.8.0, the helper's relay on `emulator-5554`, without the firewall and with the user ID of `cash.bit24.stage`:

- 30 MB both ways, a slow reader and 60 connections at once came back with the same checksum. A closed port was refused, UDP was answered, HTTP/3 was refused at once and names were found.
- A Ktor CIO WebSocket to a public echo server was captured with the VPN and missing without it.
- `connect` was run with root switched off in the code, from the consent on. Not Tested: WSA, a real phone without root, and the app itself.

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
