/**
 * Shape checks for contract data. A solver given data of the wrong shape
 * throws, so the runtime records `solver error: …` and never calls `attempt`
 * with a guess (spec § 7.5 step 4).
 */

export class ContractDataError extends Error {
  constructor(expected: string, data: unknown) {
    super(`expected ${expected}, got ${JSON.stringify(data) ?? typeof data}`);
    this.name = "ContractDataError";
  }
}

export function asInteger(data: unknown): number {
  if (typeof data !== "number" || !Number.isInteger(data)) {
    throw new ContractDataError("an integer", data);
  }
  return data;
}

export function asString(data: unknown): string {
  if (typeof data !== "string") {
    throw new ContractDataError("a string", data);
  }
  return data;
}

export function asNumberArray(data: unknown): number[] {
  if (!Array.isArray(data) || !data.every((n) => typeof n === "number" && Number.isFinite(n))) {
    throw new ContractDataError("an array of numbers", data);
  }
  return data as number[];
}

export function asMatrix(data: unknown): number[][] {
  if (!Array.isArray(data) || data.length === 0) {
    throw new ContractDataError("a non-empty matrix of numbers", data);
  }
  return data.map((row) => asNumberArray(row));
}

/** A rectangular non-empty grid of 0/1 cells. */
export function asBinaryGrid(data: unknown): number[][] {
  const grid = asMatrix(data);
  const width = grid[0].length;
  if (
    width === 0 ||
    !grid.every((row) => row.length === width && row.every((c) => c === 0 || c === 1))
  ) {
    throw new ContractDataError("a rectangular grid of 0/1 cells", data);
  }
  return grid;
}

export function asPair(data: unknown): [unknown, unknown] {
  if (!Array.isArray(data) || data.length !== 2) {
    throw new ContractDataError("a two-element array", data);
  }
  return [data[0], data[1]];
}
