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

/** Validate an unknown value as a suite config; throws ConfigError if invalid. */
export function validateConfig(input: unknown): Config {
  if (!compiled(input)) {
    const message = ajv.errorsText(compiled.errors);
    throw new ConfigError(`Invalid suite config: ${message}`, compiled.errors);
  }
  return input as Config;
}
