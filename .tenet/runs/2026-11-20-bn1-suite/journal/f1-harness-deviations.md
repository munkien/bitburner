# F1 harness: deviations and notes

- **ws pinned**: `ws@8.18.3` and `@types/ws@8.18.1` (exact, devDependencies, lockfile updated).
- **C1 vs fixtures**: the C1 gate bans bare numeric thresholds (not every digit) in `packages/suite/**/*.ts`, so all numeric data lives in `packages/suite/src/testing/data/*.json` (`numbers.json`, `bn1.json`) and is read via `N`/fixtures. No bare threshold literal exists in harness `.ts` sources.
- **Lint fix (F0 file)**: `eslint.config.mjs` could not parse TS under TypeScript 7 once real suite sources existed, and the C1 rule compared a relative prefix against absolute filenames, so it never fired. Added a strip-types + espree parser for TS7 and fixed the path test. Suite code must stay within erasable TypeScript.
- **Fixture accuracy**: server values are pinned to `bitburner-official/bitburner-src` v3.0.1 with provenance in `data/bn1.json` (`source`, `unresolved`); see `2026-11-21_f1-fixture-source-pinning.md`. Augmentation prices/rep requirements remain a representative catalogue subset, not a full game export.
- **Deletion**: `ns.rm` and the home file system's `rm` throw `ForbiddenDeletionError` and record the attempt. The fake Remote API implements `deleteFile` (protocol fidelity) against its own map, unreachable from the fake NS.
- **getSaveFile**: follows the documented v3.0.1 shape. `binary: false` returns the plain save string; `binary: true` returns one character per byte (char codes 0-255), which JSON carries losslessly. Base64 was removed: it was an invented extra encoding.
- **Introspection probes** (`then`, `toJSON`, `asymmetricMatch`, `nodeType`, `$$typeof`, symbols) return undefined on the fake NS so promises/pretty-printers work; every other unknown member throws `UnmockedNsCall` on access.
- **Simplified mechanics**: hack always succeeds; hack time scales by security/minSecurity; no augmentation price escalation.
