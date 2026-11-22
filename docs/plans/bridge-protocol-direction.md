# Note — Remote API direction, and the inverted suite fake

Date: 2026-11-21 · Branch: `tenet/2026-11-21-bridge`

## Finding

The Bitburner v3.0.1 Remote API makes the **game** the WebSocket **client** and
the external tool the **server**. The bridge must listen; the game dials it from
Options → Remote API.

Evidence (tag `v3.0.1`):

- `src/RemoteFileAPI/Remote.ts` — `this.connection = new WebSocket(address)`,
  followed by the game's own reconnect timer after close.
- `src/Documentation/doc/en/programming/remote_api.md` — "Bitburner can connect
  to a WebSocket server, and then that server can read and write Bitburner data
  via some APIs."
- `src/RemoteFileAPI/MessageHandlers.ts` — `RFARequestHandler` receives a
  request and returns a response; `Remote.ts` sends that response back over the
  socket it opened.

There is no application-level handshake: the socket open event is the
handshake. Requests/responses are JSON-RPC-2.0-shaped, with `error` as a plain
string and no notifications.

## Consequences for this repo

1. `packages/suite/src/testing/fakeRemoteApi.ts` is inverted: it starts a
   `WebSocketServer` and provides a client that dials it. That models the tool
   as client and the game as server. Milestone 1 depends on that file, so it was
   **not changed**. It remains a valid fake for testing a tool-side client
   against a simulated server, but it is not a model of the real game.
2. The bridge's fake is `packages/bridge/tests/fakeGameClient.ts`, a
   `WebSocket` **client** that dials the bridge and answers requests from an
   in-memory file map. All bridge tests use it.
3. B1's gate is "accept a WebSocket upgrade and serve a well-formed
   `getAllServers` response", not "complete a handshake".

## Save encoding, also verified in source

`RemoteFileAPI/MessageHandlers.ts` serializes a `Uint8Array` save with
`String.fromCharCode(byte)`. `src/utils/SaveDataUtils.ts` compresses the JSON
with gzip when CompressionStreams exists; otherwise it returns base64
(`btoa(unescape(encodeURIComponent(json)))`). So:

- `binary: true` → gzip bytes, one byte per character.
- `binary: false` → raw JSON in the research note's description, but in
  v3.0.1's fallback path it is base64 JSON. `packages/bridge/src/save.ts`
  accepts both.

The research note's "binary:false is a JSON string" is therefore incomplete,
not wrong for every build. Recording it here rather than silently picking one.
