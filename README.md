# Bitburner 4

Local-first automation and control suite for **Bitburner v3 (3.0.x)**. The
in-game TypeScript modules run from `main.ts` and module workers inside
Bitburner, while the Node.js bridge accepts Bitburner's Remote API connection
and mirrors the repository into the game.

The suite is developed headless: every logic path is tested against the fake NS
harness and the fake Remote API, with no game open. The first live BitNode 1
validation run has not been recorded yet; see [STATUS.md](STATUS.md) and
[docs/ROADMAP.md](docs/ROADMAP.md) for the current verified state and next work.

## Repository layout

| Path | Contents |
| --- | --- |
| `packages/suite/src/` | In-game automation modules: orchestrator, hacking economy, progression, Hacknet, contracts, stocks, sleeves, gang, corporation, Bladeburner, campaign completion and the mock-NS harness. |
| `packages/bridge/` | Node.js Remote API WebSocket server, repo mirror, command-file channel, save decoding and restart helpers. |
| `packages/config-schema/` | `config.json` JSON Schema, defaults, presets and validator consumed by the suite; the standalone mock prototype UI does not import it yet. |
| `packages/ui/prototype/` | Mock-data React design prototype only; it is not connected to the bridge. |
| `docs/` | Install guide, architecture, product requirements, testing rules, research notes, specs and the generated API coverage matrix. |
| `tools/` | `push.mjs` upload bundler and the API coverage checker/generator. |
| `tests/` | Unit, integration, simulation, property and acceptance tests. |

## Feature matrix and API coverage

The feature matrix is the honest API-coverage table required by G3 and K6:
every documented v3.0.1 NS API member (top-level functions/properties and
namespace members; enum keys under `ns.enums` are represented by the single
`ns.enums` property) and every Remote API method is marked **used** or
**not-applicable** with a reason. The summary below and the full per-entry table
in [docs/API_COVERAGE.md](docs/API_COVERAGE.md) are generated from
`docs/api-manifest.json` and production-code scans; `npm run coverage` fails if
a new API usage, Remote API method or manifest entry is not represented.

<!-- api-coverage:start -->
The feature matrix below is generated from `docs/api-manifest.json` and production-code usage.
The full per-entry table is in [`docs/API_COVERAGE.md`](docs/API_COVERAGE.md).

| Surface / namespace | Used | Not applicable | Total |
| --- | ---: | ---: | ---: |
| NS top-level | 45 | 64 | 109 |
| ns.bladeburner | 31 | 10 | 41 |
| ns.cloud | 4 | 5 | 9 |
| ns.codingcontract | 5 | 3 | 8 |
| ns.corporation | 21 | 42 | 63 |
| ns.dnet | 0 | 22 | 22 |
| ns.format | 0 | 4 | 4 |
| ns.formulas | 0 | 50 | 50 |
| ns.gang | 17 | 9 | 26 |
| ns.go | 0 | 25 | 25 |
| ns.grafting | 0 | 5 | 5 |
| ns.hacknet | 18 | 3 | 21 |
| ns.heart | 0 | 1 | 1 |
| ns.infiltration | 0 | 2 | 2 |
| ns.singularity | 23 | 41 | 64 |
| ns.sleeve | 16 | 6 | 22 |
| ns.stanek | 0 | 11 | 11 |
| ns.stock | 23 | 6 | 29 |
| ns.ui | 0 | 17 | 17 |
| **NS API total** | **203** | **326** | **529** |
| Remote API | 3 | 8 | 11 |
| **All entries** | **206** | **334** | **540** |
<!-- api-coverage:end -->

### Implemented surfaces

- Headless-tested automation modules: hacking economy, progression and
  augmentation installation, faction reputation/donations, post-reset Homicide
  kill objective (`crime.targetKills`), BN1 completion chain, Hacknet, coding
  contracts (all 30 solvers), stock market, sleeves (including BN10 Covenant),
  gang, corporation core and Bladeburner depth.
- Campaign core: BN1-15 multiplier profiles (see
  [docs/campaign.md](docs/campaign.md) for the profile table), live BitNode
  multiplier reads when Source-File 5 is available, per-BitNode strategy
  selection, ledger progress and next-BitNode routing.
- Fresh BN1 bootstrap: 4 GB-compatible `main.ts` spawn router, the
  economy-only `fresh/worker.ts` for a Source-File-4-locked home, and
  `bootstrap/supervisor.ts` + `orchestrator/worker.ts` for a larger home.
- Operations: `main.ts` router, `bootstrap/supervisor.ts`,
  `orchestrator/worker.ts`, dedicated workers for stocks, Hacknet, contracts,
  automated backdoor installation, sleeves, gang, corporation and Bladeburner,
  bridge repo mirror/command channel and restart handling.

### Known gaps

- No live BN1 run has been recorded yet; real-game validation and operational
  hardening are tracked in issue #6.
- Fresh BN1 without Source-File 4 runs the 4 GB economy-only fresh worker to
  the first world-daemon state (`locate` until The Red Pill reveals the daemon,
  then `climb`/`root`/manual boundary); singularity actions and the final
  `w0r1d_d43m0n` hack/backdoor remain manual in the game UI/terminal (issue
  #13).
- Corporation expansion (products, research, exports, upgrades, IPO) is not
  implemented (issue #7).
- Campaign depth (per-BitNode module overrides, multi-node reset simulation
  and BN13-15 theme automation; profiles and matching are implemented) is not
  implemented (issues #3-#4).
- Runtime module controls and the real bridge-backed React UI are not
  implemented; `packages/ui/prototype` is mock-data only (issues #9, #11, #12).
- No one-command `npm start` bridge-plus-UI launcher exists yet (K4); run the
  bridge with `npm run bridge -- --port 12525` (add `--mirror ./game-upload`
  to push rebuilt changes).

## Quick start

Requirements: Node.js `22.22.3` (pinned in `.nvmrc` and `package.json`) and npm.

```sh
npm install --legacy-peer-deps
npm run typecheck
npm run lint
npm test
npm run test:acceptance
npm run coverage
```

`--legacy-peer-deps` is required because the pinned TypeScript 7.0.2 and
`typescript-eslint` 8.73.0 toolchain has a peer-resolution conflict; see
`packages/bridge/README.md` for the toolchain note.

Build the in-game upload folder and run the suite:

```sh
node tools/push.mjs            # writes ./game-upload
node tools/push.mjs --dry-run  # manifest only
```

Upload the contents of `game-upload/` into Bitburner's home according to
[docs/install.md](docs/install.md), then run `main.ts`. To mirror changes from
the host, start the bridge with `--mirror ./game-upload` (it rebuilds that
upload directory and pushes changed files; without `--mirror` the bridge is
server-only) and enable Options → Remote API in Bitburner on the same hostname
and port; see [docs/bridge.md](docs/bridge.md) and
[packages/bridge/README.md](packages/bridge/README.md).

## Gates

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | TypeScript project build check (`tsc -b --noEmit`). |
| `npm run lint` | ESLint over the repository, including the C1 threshold-literal rule. |
| `npm test` | Unit, integration, simulation, property and bridge projects (headless). |
| `npm run test:acceptance` | Module acceptance scenarios. |
| `npm run coverage` | G3/K6 NS and Remote API coverage matrix check (G4 UI/module coverage is separate). |
| `npm run coverage:write` | Regenerate `docs/API_COVERAGE.md` and the README summary after an intentional usage change. |
| `node tools/push.mjs` | Build `game-upload/` (16 bundled entrypoints plus `data/config.json`). |

The v3.0.1 manifest is pinned to the SHA-256 of
`src/ScriptEditor/NetscriptDefinitions.d.ts`; regenerate it from a checkout of
the matching Bitburner source with:

```sh
npm run coverage:manifest -- --definitions <path/to/NetscriptDefinitions.d.ts>
```

## Documentation

- [Install and run in Bitburner](docs/install.md)
- [API coverage matrix](docs/API_COVERAGE.md)
- [Product requirements](docs/product.md)
- [Architecture](docs/architecture.md)
- [Testing](docs/testing.md)
- [Bridge](docs/bridge.md)
- [Development process](docs/process.md)
- [Roadmap](docs/ROADMAP.md)
- [Current status](STATUS.md)

## License

[MIT](LICENSE)
