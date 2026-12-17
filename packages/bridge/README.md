# bridge — Bitburner Remote API server

The local service the game dials into. It accepts the game's Remote API
WebSocket, issues requests over that socket, mirrors a repo directory into the
game, and writes UI commands as files the in-game suite reads.

Milestone 2.5 scope (B1, B3, B4, B5): the server, connection correlation, the
save decoder, the repo → game mirror, the command-file channel, the corrected
fake game client, and tests. Polling (B2), the snapshot store (K8), telemetry
ingest (C3/U6) and the local HTTP API (B6) are later milestones; this package
does not pretend otherwise.

## Protocol direction — read this first

**The game is the WebSocket client. The bridge is the WebSocket server.**

The player configures `hostname`/`port` in Bitburner under
Options → Remote API and presses Connect; the game then dials the bridge. There
is **no application-level handshake** — the socket opening is the handshake.
The bridge never dials out (U9: localhost only).

Verified against Bitburner v3.0.1:

- `src/RemoteFileAPI/Remote.ts` — `const address = ...; this.connection = new WebSocket(address)`
  on the game side, with its own reconnect timer.
- `src/Documentation/doc/en/programming/remote_api.md` — "Bitburner can connect
  to a WebSocket server".
- `src/RemoteFileAPI/MessageHandlers.ts` — the game handles requests and answers
  them.

Envelopes are JSON-RPC-2.0-_shaped_ but not strict:

```json
{ "jsonrpc": "2.0", "id": 1, "method": "getAllServers" }
{ "jsonrpc": "2.0", "id": 1, "result": [ ... ] }
{ "jsonrpc": "2.0", "id": 1, "error": "File does not exist. Filename: /a.js" }
```

There are no notifications or batches. `error` is a plain string. Do not put a
strict JSON-RPC validator in front of this.

## Method table (complete for v3.0.1)

| Method               | Params                        | Result                                            | Bridge use                          |
| -------------------- | ----------------------------- | ------------------------------------------------- | ----------------------------------- |
| `pushFile`           | `{filename, content, server}` | `"OK"`                                            | Mirror and command channel          |
| `getFile`            | `{filename, server}`          | `string`                                          | Available (UI pull, later)          |
| `getFileMetadata`    | `{filename, server}`          | `{filename, atime, btime, mtime}`                 | Available                           |
| ~~`deleteFile`~~     | `{filename, server}`          | `"OK"`                                            | **Never issued** (C2)               |
| `getFileNames`       | `{server}`                    | `string[]`                                        | Available (UI)                      |
| `getAllFiles`        | `{server}`                    | `{filename, content}[]`                           | Mirror comparison                   |
| `getAllFileMetadata` | `{server}`                    | metadata entries                                  | Mirror context (best effort)        |
| `calculateRam`       | `{filename, server}`          | `number`                                          | Available (UI/validation)           |
| `getDefinitionFile`  | —                             | `string`                                          | Available (API coverage generation) |
| `getSaveFile`        | —                             | `{identifier, binary, save}`                      | Available (poller/snapshots, later) |
| `getAllServers`      | —                             | `{hostname, hasAdminRights, purchasedByPlayer}[]` | Available (UI/poller)               |

File methods only accept text/script extensions: `.js`, `.jsx`, `.ts`, `.tsx`,
`.script`, `.txt`, `.json`, `.css`. The bridge checks before pushing, and its
check is case-sensitive like the game's.

### deleteFile is not a bridge capability

`deleteFile` exists in the protocol, but C2 forbids deletion. The bridge
therefore:

- does not include `deleteFile` in the `BridgeMethod` type,
- rejects it at runtime in `GameConnection.request()`,
- gives the mirror no deletion branch — files that exist only in the game are
  reported (`gameOnly`) and left untouched.

The fake game client _does_ implement `deleteFile`, because it models the game.
Tests assert the bridge never calls it.

### What `getAllServers` cannot tell you

It returns only `hostname`, `hasAdminRights` and `purchasedByPlayer`. RAM,
open ports, running scripts, script threads and ticks are **not available from
the Remote API**. U2/U3 must get those from suite telemetry (C3 structured log
lines from `ns.getServer`/`ns.ps`/`ns.getScriptRam`) or from parsing a
`getSaveFile` payload. Do not design a UI panel that assumes the Remote API can
supply them.

There is also no server push/notification channel. State is polled (B2, later);
the bridge cannot subscribe to events.

## Package layout

| File                      | Purpose                                                             |
| ------------------------- | ------------------------------------------------------------------- |
| `src/protocol.ts`         | Envelope types, method union, defensive request/response parsing    |
| `src/connection.ts`       | One accepted game socket: id-correlated requests, timeouts, cleanup |
| `src/server.ts`           | `startBridge({host, port})`, connection state and counts            |
| `src/save.ts`             | `getSaveFile` binary/string decoding                                |
| `src/mirror.ts`           | Repo → game push, allowlist, repo wins, never deletes               |
| `src/commands.ts`         | Command-file channel (`/data/commands/<id>.json`)                   |
| `src/index.ts`            | CLI entry (`npm run bridge -- --port 12525`)                        |
| `tests/fakeGameClient.ts` | The corrected game-side fake: a WS **client**                       |
| `tests/smoke.ts`          | Manual smoke run (not part of `npm test`)                           |

`src/mirror-runner.ts` and `src/restart.ts` are the older watcher/restart
handshake used by the in-game supervisor; they are outside this milestone's
gates and remain for that integration.

## Run it

```bash
npm install --legacy-peer-deps   # see "Toolchain note" below
npm run bridge -- --port 12525
# bridge: listening on ws://127.0.0.1:12525
```

Then in Bitburner: Options → Remote API → hostname `127.0.0.1`, port `12525`,
Connect. The CLI prints connection state on every transition:

```text
bridge: game connected; state connected=true connects=1 disconnects=0 reconnects=0 pending=0 lastSeen=...
bridge: game disconnected; state connected=false connects=1 disconnects=1 reconnects=0 pending=0 lastSeen=...
```

Optional one-shot mirror on each connection:

```bash
npm run bridge -- --port 12525 --mirror ./game-upload
```

The CLI refuses non-loopback hosts. Port `0` asks the OS for an ephemeral port,
which is what the tests and smoke run use. `--help` lists the flags.

## Mirror semantics (B3)

`mirrorRepo(requester, { localDir, server })`:

1. Reads the local directory recursively, keeping only the extension allowlist.
   `.git`, `node_modules`, `dist`, `build`, `coverage` are skipped; symlinks are
   not followed.
2. Calls `getAllFiles` for the game's current content and `getAllFileMetadata`
   for context. Content equality is authoritative; equal mtimes do not prove
   equal content, so timestamps never suppress a push.
3. Pushes only added and changed files with `pushFile`, one at a time.
4. Reports files that exist in the game in a directory the repo owns but have no
   local counterpart as `gameOnly`. **It does not delete them.**

The repo wins every conflict: if the game's content differs, local content is
pushed. A second run with no local edits pushes nothing.

## Command channel (B4)

There is no privileged control API inside the game. A command is a pushed file:

```json
{
  "kind": "bridge-command",
  "id": "cmd-1",
  "command": "pause",
  "args": { "module": "gang" },
  "issuedAt": 1700000000000,
  "source": "bridge"
}
```

written to `/data/commands/<id>.json`. Ids are filename-safe; separators, `..`
and hidden names are rejected before any write.

**Suite-side pickup contract — within 2 seconds:**

- Poll at most every 2s, e.g. `ns.ls("home", "/data/commands/")`.
- Read new `<id>.json` files, act on the newest `issuedAt` when several arrive
  between polls.
- Record processed ids in a durable file/state (e.g.
  `/data/commands/processed.json`) and ignore them on later polls. The suite
  cannot delete the files (C2), and this channel does not add a deletion path.
- The bridge resolves `pushCommand()` only after the game confirms `"OK"`, so
  "the promise resolved" means "the file is on home", not "the suite acted".

## Save decoding

`getSaveFile` has two encodings:

- `binary: true` — `save` is one character per byte; the underlying save is
  gzip-compressed JSON. `decodeSaveFile` rebuilds the `Uint8Array` from char
  codes (rejecting any code unit above 255 rather than corrupting data);
  `decodeSaveJson` gunzips it.
- `binary: false` — the save is a string. v3.0.1's `encodeJsonSaveString` uses
  `btoa(unescape(encodeURIComponent(json)))` as a fallback when
  CompressionStreams is unavailable, so `decodeSaveJson` accepts raw JSON or
  base64 JSON.

Save payloads are only read. Nothing in this package writes a save file (C5).

## Discrepancy: the suite's fake Remote API is inverted

`packages/suite/src/testing/fakeRemoteApi.ts` (milestone 1) was built as a
WebSocket **server** with a test client dialling it — i.e. tool-as-client,
game-as-server. That is the inverse of the real protocol. Milestone 1 depends on
that shape, so it was left untouched.

The corrected fake lives at `packages/bridge/tests/fakeGameClient.ts`: a WS
**client** that connects to the bridge and answers requests from an in-memory
per-server file map. Every bridge test uses it, so B1's gate exercises the real
direction. See `docs/plans/bridge-protocol-direction.md` for the evidence and
the consequences.

## Tests and smoke

```bash
npx vitest run --project bridge   # bridge project only
npm test                          # all projects, including bridge
npm run typecheck
npm run lint
```

Covered: accept + `getAllServers` round trip; malformed bodies (null/array/
string/number, not JSON) becoming well-formed errors; concurrent id correlation
with out-of-order replies; request timeout; disconnect rejecting in-flight
requests; connect/disconnect/reconnect counts; mirror pushing only changed files
and never deleting; binary save decode; command envelope and unsafe-id
rejection; the full eleven-method fake game.

Manual smoke run (ephemeral port, fake game, one `getAllServers`, clean stop):

```bash
npx tsx packages/bridge/tests/smoke.ts
```

It prints the listening address, the fake game connection, the reply, and the
final stopped state. It is not part of `npm test`.

## Toolchain note

The pinned toolchain has a pre-existing peer conflict: `typescript@7.0.2` versus
`typescript-eslint@8.73.0` (which declares `typescript <6.1`). Plain
`npm install` fails during peer resolution; `npm install --legacy-peer-deps`
installs the locked tree. This is documented in `eslint.config.mjs` as well and
is not introduced by the bridge. No dependency was added to the bridge except
`ws`, which was already a root devDependency.

## Restart lifecycle

The bridge can push files but cannot execute anything. `main.ts` is a 4 GB
spawn router: when home RAM can hold the full stack it spawns
`bootstrap/supervisor.ts`, which polls `/data/restart.request.json`, kills the
old orchestrator and module workers, starts a fresh `orchestrator/worker.ts`,
and writes `/data/restart.ack.json`.

On first setup, upload the `game-upload/` tree and run:

```sh
run main.ts
```

From then on, on a home that holds `bootstrap/supervisor.ts` plus
`orchestrator/worker.ts`, a saved change is pushed, the workers are replaced,
and the new code takes effect within a second or two. On a fresh 4 GB home
(Source-File 4 locked) the router spawns the unsupervised economy-only
`fresh/worker.ts` instead, so nothing consumes `/data/restart.request.json`
until the save is manually upgraded to the full stack; restart
`run main.ts` after pushing changes on that path. Changes to `main.ts` or
`bootstrap/supervisor.ts` are an exception even on the full path because the
already running bootstrap keeps its old code: `main.ts` exits after spawning,
so stop the running `bootstrap/supervisor.ts` (and orchestrator/workers) and
run `run main.ts` again, or use the standalone `supervisor.ts` path when
bootstrap files change.

`supervisor.ts` remains available as the legacy full-main restart: it kills
`main.ts`, re-execs it, and writes the ack.

Known gap: the bridge writes the restart request but does not yet read the ack,
so a restart that never happens is silent (acceptance criterion 6 in
`file-sync-watch.md`).
