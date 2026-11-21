import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts", "packages/config-schema/tests/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "sim",
          include: ["tests/sim/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "prop",
          include: ["tests/prop/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "bridge",
          include: ["packages/bridge/tests/**/*.test.ts"],
          environment: "node",
        },
      },
    ],
  },
});
