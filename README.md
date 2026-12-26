# NetScope

See and change the HTTP(S) traffic of Android devices, browsers, command-line tools and containers, on your own computer.

    npm install
    npm start

Open http://127.0.0.1:45456, go to **Devices** and pick what to capture. Needs Node 24.5+ and `adb` on the PATH (or set `ADB`).
`UI_PORT` and `PROXY_PORT` change the ports. Run the tests with `npm test`.

## Desktop app

Windows and macOS are built from the same code. Pushing a tag such as `v1.13.0` builds both on GitHub, starts each once, and publishes the release (`.github/workflows/release.yml`).

**macOS:** `npm run dist:mac`, on a Mac, builds `dist/NetScope-<version>-arm64.dmg` for Apple Silicon. Open it and drag NetScope to Applications. It is not notarized by Apple, so on another Mac the first start is blocked: allow it under System Settings, Privacy & Security, Open Anyway. Data lives in `~/Library/Application Support/NetScope/data`. In the shortcuts below, `Ctrl` is `Cmd`.

**Windows:** `npm run dist` builds `dist/NetScope-<version>-portable.exe`, a single file that needs no installation or Node. It unpacks itself on every start, which takes some seconds; `dist/win-unpacked/NetScope.exe` with its folder starts faster. Both still need `adb` for Android, as does the Mac app. Their certificate, rules and settings live in `%APPDATA%\NetScope\data`, apart from those of `npm start`, and only one of the two can run at a time.

On an Apple Silicon Mac the portable file needs Rosetta, because NSIS is an Intel program. Without it, `npx electron-builder --win zip --x64` builds a ZIP with the same app: unpack it and start `NetScope.exe`.

If the build hangs while downloading NSIS, unpack `nsis-3.0.4.1.7z` and `nsis-resources-3.4.1.7z` from electron-builder-binaries yourself and point `ELECTRON_BUILDER_NSIS_DIR` and `ELECTRON_BUILDER_NSIS_RESOURCES_DIR` at them.

## What is in it

Compare, Insights, API Explorer, scenarios, network simulation, sessions, environments, code generation, Logcat, a live device screen and an MCP server. See the [feature list](docs/netscope-v3/FEATURES.md), the [guide in Persian](docs/netscope-v3/USER-GUIDE-FA.md), [MCP setup](docs/MCP-SETUP.md) and [extensions](docs/EXTENSION-DEVELOPMENT.md).

## Finding your way

`Ctrl+K` lists every command. Settings has all shortcuts.

**Search** takes plain words and fields, all of which must match. Start one with `-` to exclude it.

| Field | Example |
|---|---|
| `method` `host` `path` `query` `url` `source` `type` `protocol` | `method:POST host:api -type:image` |
| `status` | `status:200` `status:4xx` `status:>=500` |
| `after` `before` | `after:14:05 before:14:10` |
| `tag` `note` `endpoint` | `tag:bug` `endpoint:/users/{id}` |
| `duration` `size` | `duration:>1s` `size:>100kb` |
| `is` | `failed` `tls` `mocked` `edited` `blocked` `pinned` `paused` `pending` `redirect` `slow` `ws` `imported` `duplicate` `cancelled` `simulated` `tagged` `noted` |
| `header` `request` `response` `body` | `header:token` `body:"order id"` |

**Fetch/XHR** shows what the browser marks as such. Apps mark nothing, so for them it shows JSON and XML answers.

**Timing** has no separate DNS, TCP and TLS lengths for captured traffic: they are part of Waiting. Imported HAR files show theirs.

## Good to know

- Traffic is saved in the data folder, login tokens included, so a session survives a crash. Sessions, Storage turns this off or limits it. Nothing is deleted without telling you.
- **Certificate:** on a rooted device or an emulator without Play Store, the CA is installed as a system certificate until reboot. On other devices, install `Download/netscope-ca.crt` by hand; only apps that trust user certificates can then be read.
- **Browsers** open with their own profile in `data/`, so your normal browser is untouched. Firefox is not supported: it keeps its own certificate store.
- **Terminals** work through environment variables. PowerShell's `Invoke-WebRequest` and other .NET or Windows-native tools use the Windows certificate store and are not captured; use `curl.exe`. On a Mac, the Python that comes with Apple's developer tools ignores `SSL_CERT_FILE`, so its `urllib` rejects the certificate. Java apps must use the default proxy settings, as OkHttp and HttpURLConnection do; a JVM that is already running can't be captured.
- **Docker** options work with Docker Desktop. On a plain Linux engine, containers can't reach a proxy that only listens on 127.0.0.1.
- **Apps that ignore the system proxy**, such as WebSockets opened with Ktor CIO, are caught on rooted devices and emulators: firewall rules send their connections on ports 80 and 443 to NetScope. On an emulator this computer also answers name lookups while it is connected, so that names of a company network work. Without root, choose your apps: the helper app then takes their connections through a VPN.
- **Choosing apps:** with root, those rules send only the chosen apps to NetScope. HTTP/3 and IPv6 web traffic of those apps is refused so they fall back. Without root, a helper app (`companion/`) does it with Android's VPN feature: it gives those apps a proxy and hands direct connections on ports 80 and 443 to NetScope. Other connections of those apps go on to where they were meant to. HTTP/3 is refused and IPv6 is off for them, so they fall back. It replaces any other VPN.
- Apps that aren't chosen keep working through a tunnel that is neither decrypted nor recorded.
- **Disconnecting:** Disconnect, Ctrl+C or the next start undoes the proxy, firewall rules and VPN. A system certificate stays until the device restarts, and the helper app stays installed (`adb uninstall dev.netscope.helper`). By hand: `adb shell settings put global http_proxy :0`; restarting the device clears firewall rules.
- **Not visible:** apps with certificate pinning, sockets on other ports than 80 and 443 that ignore the system proxy, and without root, when no apps are chosen, everything that ignores it (Flutter, QUIC, Ktor CIO).
- **Protobuf and gRPC:** the Protobuf tab decodes them. Add your `.proto` files there to see field names. Works for gRPC over TLS; calls without TLS fail through the proxy, because the library reaches such servers with HTTP/1 only. A stream is shown when it has ended.
- **Paused messages:** the app gives up after its own timeout. Closing the page releases everything that is paused.
- NetScope keeps the newest 100,000 requests and 300 MB of bodies. Older ones leave memory but stay on disk with their session; pinned ones stay in the list. Bodies over 50 MB are forwarded in full but not captured.
- Imported rules start switched off. Read them first: a rule can redirect traffic or serve a file from this computer.
- Saving Settings restarts the proxy, which drops open connections. While capture is paused, WebSocket messages are not held.
- `data/` holds the CA's private key and client certificate passphrases, and HAR exports contain login tokens. Don't share them.

## Roadmap towards HTTP Toolkit

Done:

- [x] Live traffic with filters, pinning, capture pause, HAR export
- [x] JSON highlighting, body search, image and hex preview, copy as cURL
- [x] Rules: mock, redirect, pause and edit, rewrite headers and body, delay, close, reset, never respond
- [x] Send page
- [x] HAR import, rule groups with import/export, request body matching, mock from a file, copy as Kotlin (OkHttp, Ktor)
- [x] Settings: hosts to leave encrypted, upstream proxy, extra trusted CAs, client certificates
- [x] Capture only chosen apps, tag traffic by device and app, debug-build help for certificate pinning
- [x] Browsers, terminals, Java and Docker on this computer
- [x] WebSocket messages: rewrite, pause and edit, drop

Not planned yet: Firefox, attaching to running JVMs and containers, API specs, breakpoints on binary bodies.

## Building the helper app

`companion/netscope-helper.apk` is prebuilt. To rebuild it, set `ANDROID_HOME` and `JAVA_HOME` (JDK 17+) and run `node companion/build.js`.
