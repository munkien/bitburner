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

import { createRequire, stripTypeScriptTypes } from "node:module";
import * as espree from "espree";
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

// Under TypeScript 7 no typescript-eslint parser is available, so TS sources are
// parsed by stripping erasable type syntax with Node's built-in stripper (it
// keeps byte positions) and handing the JavaScript to espree. Suite sources
// must therefore stay within erasable TypeScript (no enums, no parameter
// properties). Recorded as a deviation in the F1 journal.
const strippedTsParser = {
  meta: { name: "node-strip-types-espree" },
  parseForESLint(code, options) {
    const stripped = stripTypeScriptTypes(code, { mode: "strip" });
    const ast = espree.parse(stripped, {
      ...options,
      ecmaVersion: "latest",
      sourceType: "module",
      range: true,
      loc: true,
      tokens: true,
      comment: true,
    });
    return { ast };
  },
};

const C1_RULE = "no-threshold-literals";

// A literal is a C1 violation only when it is compared with, or assigned to, a
// money/RAM/time/security/rep/cost/price/cap/reserve/threads quantity. Array
// indices and string keys such as ledger.bitnodes["1"] are ordinary code.
const THRESHOLD_QUANTITY =
  /(money|ram|time|msec|security|rep|favor|cost|price|cap|reserve|thread|balance|hackinglevel)/i;
const ALLOWED_LITERALS = new Set([0, 1, 100]);

const noThresholdLiterals = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Suite code must not compare or assign bare numeric thresholds; thresholds come from config.json",
    },
    schema: [],
    messages: {
      thresholdLiteral:
        'Numeric literal "{{value}}" is assigned to or compared with a threshold quantity; read it from packages/config-schema instead.',
    },
  },
  create(context) {
    const filename = context.filename ?? context.physicalFilename ?? "";
    if (!filename.replaceAll("\\", "/").includes("/packages/suite/")) {
      return {};
    }
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    const mentionsQuantity = (node) => THRESHOLD_QUANTITY.test(sourceCode.getText(node));
    return {
      Literal(node) {
        if (typeof node.value !== "number" || ALLOWED_LITERALS.has(node.value)) {
          return;
        }
        const parent = node.parent;
        let offending = false;
        if (parent?.type === "BinaryExpression" && /^(?:[<>]=?|===?|!==?)$/.test(parent.operator)) {
          const other = parent.left === node ? parent.right : parent.left;
          offending = mentionsQuantity(other);
        } else if (parent?.type === "AssignmentExpression") {
          offending = mentionsQuantity(parent.left);
        } else if (parent?.type === "VariableDeclarator" && parent.init === node) {
          offending = mentionsQuantity(parent.id);
        } else if (parent?.type === "Property" && parent.value === node) {
          offending = mentionsQuantity(parent.key);
        }
        if (offending) {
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
      ".git/**",
      "tests/acceptance/**",
    ],
  },
  ...recommendedConfigs,
  {
    files: ["packages/suite/**/*.ts"],
    languageOptions: major >= 7 ? { parser: strippedTsParser } : {},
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
  {
    // Files that ARE the threshold table. A `@c1-allow-thresholds` pragma marks
    // them, and a unit test pins this list so the escape hatch cannot spread.
    files: [
      "packages/suite/src/config/defaults.ts",
      "packages/suite/src/completion/data/gates.ts",
      "packages/suite/src/hacknet/types.ts",
      "packages/suite/src/contracts/solvers/constants.ts",
      "packages/suite/src/sleeves/types.ts",
      "packages/suite/src/gang/types.ts",
      "packages/suite/src/corporation/types.ts",
      "packages/suite/src/bladeburner/types.ts",
      "packages/suite/src/campaign/profiles.ts",
      "packages/suite/src/progression/gameConstants.ts",
    ],
    rules: {
      "local/no-threshold-literals": "off",
    },
  },
];
