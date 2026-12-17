/**
 * Fallback defaults for the 4 GB fresh-save economy worker.
 *
 * Kept separate from `config/defaults.ts` so the fresh worker bundle does not
 * pull the whole config object (and its unrelated identifiers) into the 4 GB
 * RAM budget. `tests/unit/fresh-worker.test.ts` keeps this value in sync with
 * `DEFAULTS.fresh.idleDelayMs`.
 *
 * @c1-allow-thresholds — this is the documented config fallback default,
 * mirrored by `config/defaults.ts` and `packages/config-schema/src/defaults.ts`.
 */
export const FRESH_DEFAULTS = Object.freeze({
  idleDelayMs: 1_000,
});
