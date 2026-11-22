# UI

The first React UI artifacts live in [`prototype/`](./prototype/README.md): a
standalone Vite + React + TypeScript gallery of the ten design components from
`design.md`, with realistic BitNode 1 fixtures.

The prototype is **mock-data only**. It has no bridge client, no WebSocket, no
fetch and no persistence; it is not wired into the root workspace. See the
prototype README for the props contract, accessibility behaviour and the
mock-vs-bridge boundary (including the remote-API gaps for RAM, ports and
running scripts).
