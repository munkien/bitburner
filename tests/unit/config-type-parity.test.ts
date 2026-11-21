import { describe, expect, it } from "vitest";
import type { Config as SchemaConfig } from "../../packages/config-schema/src/types";
import { DEFAULTS as SchemaDefaults } from "../../packages/config-schema/src/index";
import type { Config as SuiteConfig } from "../../packages/suite/src/config/types";
import { DEFAULTS as SuiteDefaults } from "../../packages/suite/src/config/defaults";

/**
 * The suite carries its own copy of the config types because the in-game loader
 * cannot resolve the workspace package name. These assignments fail to compile if
 * the two drift apart; the runtime assertion catches value drift.
 */
describe("in-game config types", () => {
  it("stays structurally identical to the schema package", () => {
    const suiteAsSchema: SchemaConfig = SuiteDefaults;
    const schemaAsSuite: SuiteConfig = SchemaDefaults;

    expect(suiteAsSchema).toEqual(schemaAsSuite);
    expect(SuiteDefaults).toEqual(SchemaDefaults);
  });
});
