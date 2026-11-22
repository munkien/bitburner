import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/acceptance/**/*.test.ts"],
    environment: "node",
    // A full simulated BN1 run is ~10k deterministic ticks (game-days of
    // simulated time) and intentionally runs in seconds, not milliseconds.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
