# Progress

Last update: 2026-12-27, version 1.14.0. Statuses are in FEATURES.md, the order of what is left in ROADMAP.md.

To go on: run `npm test`, read ARCHITECTURE.md, take the first open point of ROADMAP.md.

- Test copy: `NETSCOPE_DATA=<folder> UI_PORT=45466 PROXY_PORT=8887 npm start`. Ports 45456 and 8877 belong to the user's own copy.
- Test devices only on an emulator with a staging app.
- `electron-builder` hangs while downloading NSIS here. Set `ELECTRON_BUILDER_NSIS_DIR` and `ELECTRON_BUILDER_NSIS_RESOURCES_DIR` to an unpacked copy.
