# Research: Bitburner v3.0.1 Remote API wire protocol

Confidence: `[scanned-not-verified]` — read from the game's own documentation and source at tag `v3.0.1`, not exercised against a running game.

## Why this was researched

`architecture.md` § Known Unknowns item 1 states the wire protocol (envelope, handshake, exact
command set for `pushFile` / `getFile` / `getAllServers` / `getSaveFile`) was unknown and that
"B1's gate depends on it". Requirement B1, B2, B3, B4, B5, B6, K8 and U2 all sit on this protocol.

## Sources

- `https://raw.githubusercontent.com/bitburner-official/bitburner-src/v3.0.1/src/Documentation/doc/en/programming/remote_api.md` (official page, shipped in-game)
- `https://raw.githubusercontent.com/bitburner-official/bitburner-src/v3.0.1/src/RemoteFileAPI/MessageHandlers.ts`
- `https://raw.githubusercontent.com/bitburner-official/bitburner-src/v3.0.1/src/RemoteFileAPI/Remote.ts`
- `https://raw.githubusercontent.com/bitburner-official/bitburner-src/v3.0.1/src/Documentation/doc/en/changelog.md`

## Findings

### 1. Transport and direction (answers B1, B5)

- The **game is the WebSocket client**. It dials `ws://host:port` (or `wss://` when
  `Settings.UseWssForRemoteFileApi` is set) to the address configured in Options → Remote API.
  The bridge must be the **server**. `architecture.md` already assumes this; it is correct.
- There is **no application-level handshake**. The connection open event *is* the handshake.
  So B1's gate should be "accepts a WebSocket upgrade and serves a well-formed JSON-RPC 2.0
  response", not "completes a handshake".
- The game reconnects on its own after `Settings.RemoteFileApiReconnectionDelay` seconds,
  resetting its attempt counter on a successful connect. Consequence for **B5**: the bridge must
  treat disconnects as routine, not exceptional, and must not depend on a reconnect it initiates.
- Save/lock behaviour: putting the machine to sleep closes the socket. The docs say the player
  must reconnect. This is exactly B5's stated failure mode.

### 2. Message envelope

Requests and responses are JSON-RPC 2.0 shaped but **not** strict JSON-RPC:

```
{ "jsonrpc": "2.0", "id": number, "method": string, "params": any }   // request
{ "jsonrpc": "2.0", "id": number, "result": any }                     // success
{ "jsonrpc": "2.0", "id": number, "error": any }                      // failure
```

There is no `params` on responses, no notification form, and errors are plain strings
(`getErrorResponse(msg)` produces `{error: <string>, id}`). Do not build on a general
JSON-RPC library that validates strictly against the spec.

### 3. Command set — complete for v3.0.1

Exactly eleven methods are handled (`RFARequestHandler`):

| Method | Params | Result |
|---|---|---|
| `pushFile` | `{filename, content, server}` | `"OK"` |
| `getFile` | `{filename, server}` | `string` (content) |
| `getFileMetadata` | `{filename, server}` | `{filename, atime, btime, mtime}` |
| `deleteFile` | `{filename, server}` | `"OK"` |
| `getFileNames` | `{server}` | `string[]` |
| `getAllFiles` | `{server}` | `{filename, content}[]` |
| `getAllFileMetadata` | `{server}` | `{filename, atime, btime, mtime}[]` |
| `calculateRam` | `{filename, server}` | `number` |
| `getDefinitionFile` | — | `string` (the `.d.ts`) |
| `getSaveFile` | — | `{identifier, binary, save}` |
| `getAllServers` | — | `{hostname, hasAdminRights, purchasedByPlayer}[]` |

Every file method requires a `server` parameter. `pushFile`/`getFile` reject filenames whose
extension is not a text or script extension (`hasTextExtension` / `hasScriptExtension`).

### 4. `getAllServers` is far thinner than the doctrine assumes

It returns **only** `hostname`, `hasAdminRights`, `purchasedByPlayer`.

`product.md` U2 requires the server list to show "admin status, RAM, ports, running scripts;
searchable and filterable", and U3 requires per-script "threads, RAM, ticks, logs". None of RAM,
ports, running scripts or script stats is available from `getAllServers`. There is no Remote API
method that returns them.

Consequence: U2/U3 cannot be satisfied from the Remote API alone. The data must come from
**suite telemetry** (`ns.getServer`, `ns.ps`, `ns.getScriptRam` … emitted as C3 structured log
lines and ingested by the bridge) or from parsing the save payload of `getSaveFile`. The doctrine
never states this split. This is a build-readiness gap, not merely an unknown.

### 5. `getSaveFile` has two encodings

- `binary: false` — `save` is a JSON string.
- `binary: true` — `save` is a string where **each character is one byte** (char code = byte);
  the editor is expected to rebuild a `Uint8Array` from char codes and then decompress.

`architecture.md` persistence table and K8 describe "save-file snapshots" as if the payload were
opaque text. A snapshot store that writes the `save` string without honouring `binary` produces
unrestorable files for binary saves. The spec must state the decode rule.

### 6. Capabilities the doctrine does not use

- `getDefinitionFile` returns the full Netscript definitions file. G3's "every documented NS-API
  entry marked used or not-applicable" can be **generated** from this rather than hand-maintained.
- `calculateRam` returns in-game RAM for a script file already on a server — usable to validate
  the suite's RAM budget without running it.
- `deleteFile` exists. C2 forbids deletion, so the bridge must never expose it. Not a gap, but it
  is the one protocol method that must be deliberately left unimplemented.

## Limitations / what remains unknown

- No method exposes **running scripts, RAM usage, port state or live per-server detail** (see §4).
- No server push/notification channel: the bridge must poll. Doctrine's B2 poll model is right,
  and there is no event-driven alternative to design around.
- `wss` support exists but the docs give no guidance on certificates; out of scope for a
  localhost-only product (U9).
- This was read, not run. The fake-game server (K3) remains the only way to verify it in CI.

## Recommended approach

1. Write the fake Remote API server against the eleven-method table in §3, not against prose.
2. B1's gate becomes "WS accept + valid `getAllServers` response"; drop the word "handshake".
3. Split U2/U3's data source explicitly: `getAllServers` gives topology/admin; telemetry gives
   RAM/ports/scripts. Add that split to `architecture.md` § Data Flow.
4. Specify the `binary` save rule in the spec and in K8's snapshot rotation test.
