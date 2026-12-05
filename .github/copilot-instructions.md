# Copilot Instructions for LANChat

## Project shape

LANChat is a small private Electron application for text chat and file transfer over a local LAN. It has no build pipeline, framework frontend, test runner, or linter configured.

- `main.js` is the Electron main process and contains most application logic: Express HTTP API, UDP peer discovery, WebSocket peer fanout, IPC handlers, persistence, and window lifecycle.
- `preload.js` is the only bridge between the renderer and Electron. It exposes the `window.api` interface through `contextBridge` and keeps `nodeIntegration` disabled.
- `renderer/renderer.js` manages the in-app state, broadcast/direct-message channel filtering, unread counts, and DOM updates.
- `renderer/index.html` contains the renderer markup loaded by `BrowserWindow.loadFile`.
- `package.json` defines the npm scripts and runtime dependencies.

## Build, run, and verification

Install dependencies from the repository root:

```powershell
npm install
```

Start the desktop application:

```powershell
npm start
```

`npm start` runs `electron .` and requires a working Electron install. This repository has no configured build, test, lint, or formatting command. When adding validation, inspect package scripts and use the smallest relevant command rather than inventing a framework command.

There is currently no single-test command because no test framework or test files are configured.

Before finishing a UI or IPC change, run `npm start` and manually verify the relevant Electron window behavior.

## Application architecture

The main process owns both desktop UI coordination and LAN networking:

1. `app.whenReady()` creates the user-data directories, initializes identity/configuration, starts the Express server, starts UDP discovery, and creates the BrowserWindow.
2. Peer identity and display name are persisted in Electron `app.getPath('userData')`:
   - `config.json` holds `id` and `name`.
   - `history.ndjson` stores chat records, one JSON object per line.
   - `files/` stores copied/received files.
   - `tmp/` is Multer's temporary upload directory.
3. Peer discovery uses UDP datagrams on port `41235` with tag `lanchat-1` and an HTTP TCP port of `41234` by default. Both ports can be overridden with `LANCHAT_PORT` and `LANCHAT_UDP`.
4. Text uses HTTP (`/api/message`) and targeted WebSocket fanout (`/ws`). Files stream through HTTP upload (`/api/file`) or a WebSocket offer followed by an HTTP download (`/api/files/:id`); never send local file paths to peers.
5. Every incoming or outgoing message is normalized and append-only-persisted through `incoming()`/`sendText()`/`sendFile()` and then sent to the renderer via `chat:event` IPC.

Keep these three boundaries aligned when changing a chat/file feature:

- `main.js`: networking, persistence, Electron IPC handler, and security boundary.
- `preload.js`: explicit `window.api` API exposed to renderer code.
- `renderer/renderer.js`: channel state and DOM presentation only.

## Persistence and networking conventions

- Runtime data belongs under `app.getPath('userData')`; do not write application data beside the source files.
- History records use `dir: "in" | "out" | "sys"`, `kind: "text" | "file" | "system"`, and a UUID `id`.
- `seen` de-duplicates repeated delivery by message ID. If adding a new delivery path, route it through `incoming()` rather than writing history and emitting separately.
- Broadcast messages have `to === null`; direct messages use a peer UUID in `to`.
- Peer discovery state expires after `TTL` (9 seconds) and is refreshed by UDP beacons every 2 seconds.
- Broadcast discovery uses the subnet broadcast address of each non-internal IPv4 interface, so virtual adapters do not prevent announcements on the LAN.
- File names and paths displayed by the renderer refer to copies/received files managed by the main process. Main-process IPC handlers own file dialogs, copying, renaming, opening, and revealing files.
- File transfers stream to disk and have no configured size or type limit. Text and file sizes remain subject to available system resources.

## Renderer conventions

- The renderer is plain JavaScript and DOM APIs; do not introduce a frontend framework for localized changes.
- The active conversation is `state.channel`: `broadcast` for all peers or a peer UUID for direct messages.
- `matches(record)` determines which history entries appear in the active channel.
- `appendOne()` renders system entries, text entries, and file entries. Shared live rendering and initial-history rendering should use the same path where possible.
- Call Electron operations only through `window.api`; do not expose Node APIs directly to renderer code.
- Preserve text-only DOM construction for message content (for example `textContent`) when rendering untrusted peer text.
