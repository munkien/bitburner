import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ORCHESTRATOR_DIR = new URL("../../packages/suite/src/orchestrator/", import.meta.url);

function moduleFiles(): string[] {
  return readdirSync(ORCHESTRATOR_DIR)
    .filter((name) => name.endsWith(".ts"))
    .sort();
}

function source(name: string): string {
  return readFileSync(new URL(name, ORCHESTRATOR_DIR), "utf8");
}

describe("orchestrator architecture", () => {
  it("imports the NS port as a type only, never as runtime code", () => {
    for (const file of moduleFiles()) {
      const text = source(file);
      const nsImports = text
        .split("\n")
        .filter((line) => line.includes('from "./ns"') || line.includes("from './ns'"));
      for (const line of nsImports) {
        const trimmed = line.trim();
        expect(
          trimmed.startsWith("import type") || trimmed.startsWith("export type"),
          `${file}: ${line}`,
        ).toBe(true);
      }
    }
  });

  it("keeps no module-level mutable state (no top-level let/var or mutable container)", () => {
    const mutableContainer =
      /^(?:export\s+)?const\s+\w+(?:\s*:\s*[^=]+)?\s*=\s*(?:\[|\{|new\s+(?:Map|Set|Array|WeakMap|WeakSet))/gm;
    for (const file of moduleFiles()) {
      const text = source(file);
      expect(text.match(/^(?:export\s+)?(?:let|var)\s/m), `${file}: top-level let/var`).toBeNull();

      for (const match of text.matchAll(mutableContainer)) {
        const tail = text.slice(match.index, match.index + 240);
        const frozen = /\bas const\b|\bReadonly\b|\breadonly\b|Object\.freeze/.test(tail);
        expect(frozen, `${file}: mutable module-level container ${match[0]}`).toBe(true);
      }
    }
  });

  it("does not import the game NS inside the pure decision module", () => {
    const decide = source("decide.ts");
    expect(decide).not.toMatch(/from "\.\/ns"/);
    expect(decide).not.toMatch(/\bns\.[A-Za-z_]/);
  });
});
