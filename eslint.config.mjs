// ESLint flat config for the Bitburner BN1 suite.
//
// Harness intent: "@typescript-eslint with no floating promises". The pinned
// toolchain refuses to load under TypeScript 7.0.2: typescript-eslint@8.73.0
// throws "typescript-eslint does not support TS 7.0" at require time (TS 7
// ships no createSourceFile JS API), so the type-checked rule set cannot run
// here. This config therefore degrades gracefully: when typescript-eslint
// loads (e.g. with the TS 6 API), the recommended set applies; under
// TypeScript 7 it falls back to the suite-specific rules on base ESLint.
//
// DEVIATION recorded in the run journal: no-floating-promises
// (type-checked, requires the TS JavaScript API) is unavailable under TS
// 7.0.2 in this toolchain.

import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);

let recommended = [];
const major = Number(String(ts.versionMajorMinor).split(".")[0]);
if (major < 7) {
  try {
    const tseslint = require("typescript-eslint");
    recommended = tseslint.configs.recommended;
  } catch {
    // typescript-eslint refuses to load under TypeScript 7; base rules below.
  }
}
const recommendedConfigs = recommended ? [recommended].flat() : [];

const C1_RULE = "no-threshold-literals";

const noThresholdLiterals = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Suite code must not contain bare numeric literals; thresholds come from config.json",
    },
    schema: [],
    messages: {
      thresholdLiteral:
        'Numeric literal "{{value}}" is not allowed in suite code; read the threshold from packages/config-schema instead.',
    },
  },
  create(context) {
    const filename = context.filename ?? context.physicalFilename ?? "";
    if (!filename.startsWith("packages/suite")) {
      return {};
    }
    return {
      Literal(node) {
        if (typeof node.value === "number") {
          context.report({
            node,
            messageId: "thresholdLiteral",
            data: { value: String(node.value) },
          });
        }
      },
    };
  },
};

export default [
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "coverage/**",
      ".tenet/**",
      ".git/**",
      "tests/acceptance/**",
    ],
  },
  ...recommendedConfigs,
  {
    files: ["packages/suite/**/*.ts"],
    plugins: {
      local: {
        rules: { [C1_RULE]: noThresholdLiterals },
      },
    },
    rules: {
      "local/no-threshold-literals": "error",
      "no-console": "error",
    },
  },
];
