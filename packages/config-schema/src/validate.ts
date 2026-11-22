import { readFileSync } from "node:fs";
import { Ajv } from "ajv";
import type { Config } from "./types";

export class ConfigError extends Error {
  public readonly errors: unknown;

  public constructor(message: string, errors: unknown) {
    super(message);
    this.name = "ConfigError";
    this.errors = errors;
  }
}

const schema = JSON.parse(
  readFileSync(new URL("../schema.json", import.meta.url), "utf8"),
) as object;

const ajv = new Ajv({ allErrors: true });
const compiled = ajv.compile(schema);

/**
 * Cross-field stock constraints that JSON Schema draft-07 cannot express as
 * sibling ranges. Each message names the offending key so an operator can find
 * it in their config.
 */
function stockRelationErrors(config: Config): string[] {
  const { stocks } = config;
  const errors: string[] = [];
  if (stocks.tuning.minThreshold >= stocks.entryThreshold) {
    errors.push(
      `stocks.tuning.minThreshold (${stocks.tuning.minThreshold}) must be below stocks.entryThreshold (${stocks.entryThreshold})`,
    );
  }
  if (stocks.tuning.maxThreshold <= stocks.entryThreshold) {
    errors.push(
      `stocks.tuning.maxThreshold (${stocks.tuning.maxThreshold}) must be above stocks.entryThreshold (${stocks.entryThreshold})`,
    );
  }
  if (stocks.tuning.minFractionFloor > stocks.minFraction) {
    errors.push(
      `stocks.tuning.minFractionFloor (${stocks.tuning.minFractionFloor}) must not exceed stocks.minFraction (${stocks.minFraction})`,
    );
  }
  if (stocks.tuning.minFractionCeiling < stocks.minFraction) {
    errors.push(
      `stocks.tuning.minFractionCeiling (${stocks.tuning.minFractionCeiling}) must be at least stocks.minFraction (${stocks.minFraction})`,
    );
  }
  if (stocks.minFraction > stocks.maxFraction) {
    errors.push(
      `stocks.minFraction (${stocks.minFraction}) must not exceed stocks.maxFraction (${stocks.maxFraction})`,
    );
  }
  return errors;
}

/** Validate an unknown value as a suite config; throws ConfigError if invalid. */
export function validateConfig(input: unknown): Config {
  if (!compiled(input)) {
    const message = ajv.errorsText(compiled.errors);
    throw new ConfigError(`Invalid suite config: ${message}`, compiled.errors);
  }
  const config = input as Config;
  const relationErrors = stockRelationErrors(config);
  if (relationErrors.length > 0) {
    throw new ConfigError(`Invalid suite config: ${relationErrors.join("; ")}`, relationErrors);
  }
  return config;
}
