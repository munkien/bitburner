/**
 * Shared derived static-RAM calculation for the bundled game scripts.
 *
 * Kept in one place so the unit RAM boundary test and the acceptance
 * install/deployment test cannot drift apart. Uses the pinned v3.0.1
 * `RamCostGenerator` cost table in `tests/fixtures/ram-costs.json`.
 */
export interface DerivedStaticRam {
  readonly raw: number;
  readonly capped: number;
  readonly entries: number;
}

export function derivedStaticRamGb(
  text: string,
  ramCosts: Readonly<Record<string, number>>,
): DerivedStaticRam {
  const stripped = text
    .replace(
      /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g,
      " ",
    )
    .replace(/\.\.\./g, " ");
  const ids = new Set(stripped.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) ?? []);
  let raw = 1.6; // RamCostConstants.Base
  let entries = 0;
  for (const id of ids) {
    const cost = ramCosts[id];
    if (cost !== undefined && cost > 0) {
      raw += cost;
      entries += 1;
    }
  }
  return { raw, capped: Math.min(1024, raw), entries };
}
