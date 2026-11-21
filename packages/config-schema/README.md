# Bitburner 4 — Config Schema

Schema, hand-written types and ajv validator for the suite's `config.json`
(see `packages/config-schema/schema.json`). `validateConfig` is the single
entry point the suite uses to consume config; thresholds live only here (C1).

- `schema.json` — JSON Schema (draft-07) for every key in spec §5.3.
- `src/types.ts` — hand-written types; a test asserts they stay in sync with
  the schema's required keys.
- `src/validate.ts` — `validateConfig(input: unknown): Config`, throws
  `ConfigError` on invalid input.
- `src/defaults.ts` — `DEFAULTS` (the balanced baseline).
- `src/presets.ts` — `applyPreset(base, name)` merges a preset overlay
  (`presets/*.json`) over the baseline.
- `src/merge.ts` — deep-merge helper.
- `presets/{conservative,balanced,aggressive}.json` — partial overlays.
