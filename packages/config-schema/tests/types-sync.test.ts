import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/defaults";
import { validateConfig } from "../src/validate";

const schema = JSON.parse(readFileSync(new URL("../schema.json", import.meta.url), "utf8")) as {
  required: string[];
};

const typesFile = fileURLToPath(new URL("../src/types.ts", import.meta.url));

/** Extract the names of the members of the named interface in a TS source file. */
function interfaceMemberNames(text: string, interfaceName: string): string[] {
  const match = new RegExp(`interface\\s+${interfaceName}\\s*\\{([\\s\\S]*?)\\n\\}`).exec(text);
  if (!match) {
    throw new Error(`interface ${interfaceName} not found in types.ts`);
  }
  return [...match[1].matchAll(/^\s*(?:readonly\s+)?(\w+)\s*(?::|\?)/gm)].map((m) => m[1]);
}

describe("config-schema: types sync", () => {
  it("Config interface keys match schema required keys", () => {
    const text = readFileSync(typesFile, "utf8");
    const typeKeys = interfaceMemberNames(text, "Config");
    expect(typeKeys.length).toBeGreaterThan(0);
    expect([...typeKeys].sort()).toEqual([...schema.required].sort());
  });

  it("DEFAULTS keys match schema required keys", () => {
    expect(Object.keys(DEFAULTS).sort()).toEqual([...schema.required].sort());
    expect(validateConfig(DEFAULTS)).toEqual(DEFAULTS);
  });
});
