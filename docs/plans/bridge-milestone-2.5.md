# Plan — Milestone 2.5: Remote API bridge (B1, B3, B4, B5)

Worktree branch: `tenet/2026-11-21-bridge` (independent of the BN1-suite run).
Read first: `.tenet/project/architecture.md`, `.tenet/project/product.md`,
`.tenet/runs/2026-11-18-doctrine-review/research/remote-api-protocol.md`,
`packages/suite/src/testing/fakeRemoteApi.ts`.

## Mission

Implement the local bridge that connects a running Bitburner v3.0.1 game to this
repo and to a future UI. Deliverable is a working, tested `packages/bridge`
package — not a design note.

## Protocol truth (from the research note; verify against the game source if needed)

- The **game is the WebSocket client**. It dials `ws://host:port` configured in
  Options → Remote API. The **bridge is the WebSocket server**.
- There is **no application-level handshake**; the connection open is the handshake.
- Envelope is JSON-RPC-2.0-_shaped_ but not strict:
  `{jsonrpc:"2.0", id, method, params}` request,
  `{jsonrpc:"2.0", id, result}` success,
  `{jsonrpc:"2.0", id, error}` failure (error is a plain string).
- Exactly eleven methods exist (see the research note § 3). The bridge _issues_
  them over the accepted socket and the game answers.
- `deleteFile` exists in the protocol but **C2 forbids deletion** — the bridge must
  never expose or issue it.
- `getAllServers` returns only `{hostname, hasAdminRights, purchasedByPlayer}`.
  RAM/ports/scripts are **not** available from the Remote API; they must come from
  suite telemetry. Do not design around data the API cannot provide.
- `getSaveFile` has `binary:false` (JSON string) and `binary:true` (one char per
  byte, rebuild a `Uint8Array` from char codes before decompressing).

### Known discrepancy you must resolve, not hide

`packages/suite/src/testing/fakeRemoteApi.ts` was built as a **WebSocket server**
that implements the eleven methods, with a test client connecting to it — i.e. it
models the _tool_ as client and the _game_ as server. That is the inverse of the
protocol above. Do **not** change the suite file (milestone 1 depends on it).
Instead, build the corrected game-side fake for the bridge (a WS _client_ that
connects to the bridge and answers requests from an in-memory file map), and
record the discrepancy in the bridge README plus a short note under `docs/plans/`.
If you can verify the real direction from the official v3.0.1 `remote_api.md` /
`Remote.ts`, cite it; otherwise state it is derived from the research note.

## Deliverables (under `packages/bridge/`)

1. `src/protocol.ts` — request/response types, method name union, defensive request
   parsing: a null/array/string/number body must produce a well-formed error
   response, never an uncaught throw.
2. `src/connection.ts` — one accepted game connection: id-correlated `request()`
   with timeout, pending-request map, cleanup on close, `never deleteFile` guard.
3. `src/server.ts` — `startBridge({host, port})`: WS server (host defaults to
   127.0.0.1), tracks connection state, `lastSeenAt`, connect/disconnect/reconnect
   counts, clean `stop()`, supports port 0 (ephemeral) for tests. No handshake.
4. `src/save.ts` — decode helper for `getSaveFile` `binary` encodings.
5. `src/mirror.ts` — repo → game push: given a local directory and an allowlist of
   text/script extensions, compare against `getAllFiles`/`getFileMetadata` and
   `pushFile` only changed files. Repo wins on conflict. **Never delete.**
6. `src/commands.ts` — command-file channel: write `data/commands/<id>.json` via
   `pushFile`; document the suite-side pickup contract (within 2 s).
7. `src/index.ts` — dependency-free CLI entry (`npm run bridge -- --port 12525`)
   that starts the server, prints the listening address and connection state.
8. `packages/bridge/tests/fakeGameClient.ts` — the corrected game-side fake client.
9. Tests (vitest) covering: accept + `getAllServers` round trip; malformed body;
   concurrent id correlation; timeout; disconnect and reconnect bookkeeping;
   mirror pushes only changed files and never deletes; binary save decode.
10. Updated `packages/bridge/README.md` with the protocol direction, method table,
    the deleteFile prohibition, telemetry split, and how to run it.

## Wiring allowed (root files)

- `tsconfig.json` include: add `packages/bridge/src/**/*` and
  `packages/bridge/tests/**/*`.
- `vitest.config.ts`: add a project named `bridge` for
  `packages/bridge/tests/**/*.test.ts`.
- `package.json`: the `bridge` script already exists; adjust only if needed.

No other root changes. Do not add third-party deps unless unavoidable; `ws` and
`tsx` are already devDependencies.

## Hard rules

- Localhost only. No outbound network, no telemetry, no accounts (U9).
- No save-file writes; no deletion (C2). The only mutation channel is `pushFile`.
- No changes to `packages/suite/**`, `packages/config-schema/**`, `packages/ui/**`,
  `tests/**`, or `.tenet/project/**`.
- No module-level mutable state that survives a server restart.
- TypeScript strict, matching the existing style (explicit `.ts` import
  extensions are used in packages/suite for the in-game loader; bridge is Node-only,
  so normal ESM imports are fine — match `packages/config-schema`).

## Gates (report exit codes and counts verbatim)

1. `npm install` at the worktree root (records the workspace package).
2. `npm run typecheck` → 0.
3. `npm test` → all projects green, including the new `bridge` project.
4. `npm run lint` → 0.
5. A manual smoke run: start the bridge on an ephemeral port, connect the fake
   game client to it, issue `getAllServers`, print the reply, stop cleanly.

## Commit

Commit on `tenet/2026-11-21-bridge` with
`tenet(bridge): remote api server, fake game client, mirror and command channel`.
Report the SHA, gate output, and any deviation with its reason.
