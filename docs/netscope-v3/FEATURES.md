# Features

Status: **Tested** (automated test or checked in the running app), **Implemented** (works in code, not fully checked), **In Progress** (usable, parts missing), **Pending**, **Blocked** (with the reason).

| # | Feature | Status | What is missing or was not checked |
|---|---|---|---|
| 2 | Compare | Tested | |
| 3 | Repeated requests | Tested | |
| 4 | Insights, endpoints, session comparison | Tested | |
| 5 | Device Center: facts, apps, screenshot, recording | Tested | On one emulator |
| 5 | APK install, clear data, deep links, Wi-Fi pairing, own adb path | Implemented | Not Tested on a device |
| 6 | Live device screen as video or pictures: docked, floating, full screen | Tested | Watching only, it does not send touches. No quality setting |
| 7 | Logcat and related logs | Tested | |
| 8 | Network simulation | Tested | Works on whole requests and answers. Real packet loss is Blocked: a proxy cannot do it |
| 9 | Rule builder: nested conditions, JSON edits, limit, log, conflicts, test | Tested | The preview does not cover WebSocket rules |
| 10 | Scenarios with 9 templates | Tested | Export and import go through rules |
| 11 | Code generator, 26 outputs | Tested | Kotlin was compiled; JS, TS, JSON and Python were parsed. PHP and Go: Not Tested, no compiler here |
| 12 | API Explorer with 5 exports, actions on an endpoint, warnings when an answer changes | Tested | HTTP only: WebSocket channels and GraphQL operations are not listed. Compares calls with an imported Postman collection (v2.x, one per workspace), not with an OpenAPI file |
| 13 | Schema versions and changes | Tested | |
| 14 | Sessions on disk, crash recovery, markers, limits, what was on while recording | Tested | |
| 15 | Visual replay | In Progress | Recordings are listed but not played in step |
| 15 | Request replay to a test server | Tested | |
| 16 | WebSocket inspector | In Progress | Reconnect history. Single frames are Blocked: the library joins them |
| 17 | GraphQL | Tested | |
| 17 | Server-sent events | In Progress | Shown when the stream has ended, not live |
| 17 | Protocol Buffers, with `.proto` files or by field number | Tested | WebSocket messages are not decoded. No descriptor sets |
| 17 | gRPC, gRPC-Web | In Progress | Over TLS only, streams shown when they have ended |
| 17 | HTTP/2 stream IDs, HTTP/3 | Blocked | mockttp does not report stream IDs and does not support HTTP/3 |
| 18 | Environments, variables, secrets | In Progress | Autocomplete only in the address of Send |
| 19 | MCP server, 19 tools | Tested | HTTP on loopback. No stdio |
| 20 | Bug reports: Markdown, HTML, JSON, ZIP with a HAR, PDF by print, own templates | In Progress | Sending to GitHub, GitLab, Jira and Linear |
| 21 | Data tools, JSONPath, table view, hints | In Progress | Breadcrumb, expand to level, QR code |
| 22 | Notes, tags with colours and renaming, domain tree, saved searches, focus, tabs, two requests side by side, own window | Tested | Bookmark groups are tags: tag the requests and choose Show |
| 23 | Workspaces, export and import in one file | Tested | |
| 24 | Global search, palette, custom shortcuts | Tested | |
| 25 | Extensions, declarative | In Progress | No custom viewers. Code is not run, on purpose |
| 26 | Sensitive data protection | In Progress | HAR export is not redacted (it warns). Copying a redacted request on its own |
| 27 | Disk storage, limits, benchmarks | Tested | See PERFORMANCE.md |
