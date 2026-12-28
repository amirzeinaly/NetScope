# NetScope 1.14.1

- Fixed: an SVG response opened as its code. It now opens in Preview like other images. Pretty and Raw still show the code, and that choice is remembered for SVG alone.
- Fixed: the preview of an image covered the buttons Pretty, Raw and Preview.

# NetScope 1.14.0

- New: import a Postman collection (v2.x) in API Explorer and see which query parameters, form fields and body fields calls leave out, and which requests were never captured. Every sender is compared on its own, so what a website sends does not hide what an app leaves out.
- Only names and types of a collection are kept. Values, headers, tokens and scripts are not stored.
- New MCP tool `netscope_compare_collection` gives the same to Cursor and Claude Code. If you saved a choice of MCP tools before, tick it under MCP server, Tools.

# NetScope 1.13.1

- Fixed: `Ctrl+F` (`⌘F` on a Mac) opened Search everything instead of the search in Traffic, and `Ctrl+Shift+F` did nothing. If you had chosen your own shortcut for Focus search, choose it again.

# NetScope 1.13.0

- New: NetScope for macOS on Apple Silicon, as a DMG. It is built from the same code as the Windows version.
- On a Mac, Open terminal opens Terminal with the capture settings, adb installed with Homebrew is found, and shortcuts are shown with ⌘.
- The Mac app is not notarized by Apple: on the first start, allow it under System Settings, Privacy & Security, Open Anyway.

# NetScope 1.12.1

- Fixed: in Traffic, the bar in the Time column was drawn over the time while the domain tree was open, since 1.9.0.

# NetScope 1.12.0

API Explorer:

- New: edit and send, mock, rewrite, generate code and compare the last two calls, right from an endpoint. Rules made here match every ID of the endpoint.
- New: Watch saves a baseline for every endpoint shown. When later answers lose a field or change a type, NetScope says so and marks the endpoint, also while you are on another page. Answers changed by a rule are left out.
- The tree shows calls, average time and errors, can be ordered by them, and follows new traffic. Hosts of tools such as Firebase and Sentry are hidden until you turn on Tools; any host can be hidden.
- Changes compares only the calls after the baseline, so a field that is gone no longer hides behind older answers.

# NetScope 1.11.1

- New: the live screen of a device is a smooth video. Nothing has to be installed for it. Where it does not work, pictures take over, and they can still be chosen.
- Every rule has a switch that turns it on or off, in the list and in the editor.
- Fixed: the tree in API Explorer was drawn over itself since 1.9.0.

# NetScope 1.10.0

- New: a bug report can be saved as one ZIP with the report as Markdown, HTML and JSON, the requests as HAR, the logs and the screenshot. The HAR follows the same choices as the report and hides sensitive data too.
- New: save the texts of a report as your own template. Places such as `{{status}}` and `{{path}}` are filled in from the request. Your last template is chosen next time.
- Fixed: extensions that ask for a version newer than 1.3.0 were refused.

# NetScope 1.9.0

- New: the Domains button above the list shows the traffic as a tree of domains, hosts and paths, with counts and failures. Click a branch to see only its requests.
- New: tag several requests at once, and Manage tags to rename, join, colour, show or remove them. Tags are also in Filters.
- New: Open beside keeps one request next to the one selected in the list, with a button that compares the two.
- Fixed: “Add note or tags” and the dialog for secret variables did not open.

# NetScope 1.8.0

- New: sockets and other direct connections are captured without root. Choose your app under Devices and allow the VPN the device asks about.
- When a device is connected in a way that hides sockets, Devices and the Sockets filter say so and what to do, for as long as it is true.

# NetScope 1.7.0

- Open WebSockets are shown as live: a pulsing dot with “Live”, the running time, a counter that lights up with every message, and the last message next to the path where there is room. Closed ones say “Closed” instead of 101.
- New Sockets filter above the list, with the number of sockets that are open now.
- New messages light up in the Messages tab.
- Fixed: a click on a row could get lost while the list was updating.

# NetScope 1.6.0

- New: drag a rule by its handle to change the order or move it to another group. With the handle focused, the arrow keys do the same inside the group.
- New: the rule editor shows what a rule would do to the selected request, with every change and the resulting body, and follows while you type. Nothing is sent. Secrets stay as their `{{name}}`.

# NetScope 1.5.0

- New: a workspace can be exported to one `.netscope-workspace` file and imported on another computer, with or without its sessions. Sensitive data is hidden unless you turn that off. Secret values and MCP access never leave.
- Imported rules, network simulation and extensions start switched off.
- New: Sessions, Details shows the devices and apps of a session and the environments, rules and network simulation that were on while it recorded.

# NetScope 1.4.0

- Fixed: WebSockets and other connections of apps that ignore the system proxy (Ktor CIO, Flutter) were missing when a whole rooted device or emulator was connected. They are captured now.
- Fixed: such apps could not find servers of a company network on an emulator. This computer answers the emulator's name lookups while it is connected.
- New: Protobuf tab for Protobuf and gRPC, with your `.proto` files or by field number, message by message, with the gRPC status.
- New: a gRPC call that failed counts as an error in the list and in Insights. For gRPC-Web the status is only shown in the Protobuf tab. Filter with `is:grpc`.

# NetScope 1.3.0

New: Compare, Insights, API Explorer with schema history, Sessions on disk, Workspaces, Environments, Code generator, Bug reports, Scenarios, Network simulation, Logcat, Live device screen, Data tools, Replay, Global search, MCP server, Extensions, Privacy settings, request tabs, custom shortcuts.

Changed:
- Traffic is now saved to disk, login tokens included. Turn it off or limit it under Sessions, Storage.
- `Ctrl+Shift+F` is Global search. Filters moved to `Ctrl+Alt+F`. `Ctrl+2` to `Ctrl+7` follow the new sidebar.
- “Sources” is now “Devices”.

Rules, network settings and the certificate from earlier versions are kept.
