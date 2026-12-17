/** Types for `tools/api-coverage.mjs`, imported by the unit coverage gate. */

export interface CoverageManifestEntry {
  readonly name: string;
  readonly kind: "method" | "property";
}

export interface CoverageManifest {
  readonly source: {
    readonly project: string;
    readonly tag: string;
    readonly definitionsPath: string;
    readonly definitionsSha256: string;
    readonly remoteMethodsPath: string;
  };
  readonly ns: readonly CoverageManifestEntry[];
  readonly remote: readonly CoverageManifestEntry[];
}

export interface CoverageCounts {
  readonly ns: { readonly used: number; readonly notApplicable: number; readonly total: number };
  readonly remote: { readonly used: number; readonly notApplicable: number; readonly total: number };
  readonly total: { readonly used: number; readonly notApplicable: number; readonly total: number };
  readonly groups: readonly { readonly group: string; readonly used: number; readonly notApplicable: number; readonly total: number }[];
}

export interface CoverageValidationInput {
  readonly manifest: CoverageManifest;
  readonly usedNs: readonly string[];
  readonly usedRemote: readonly string[];
  readonly tableText: string | null;
  readonly readmeText: string | null;
  readonly protocolMethods?: readonly string[];
  readonly researchMethods?: readonly string[];
}

export interface CoverageValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly counts?: CoverageCounts;
  readonly tableMarkdown?: string;
  readonly readmeSummary?: string;
}

export interface CoverageCheckResult extends CoverageValidationResult {
  readonly counts: CoverageCounts;
  readonly usedNs: readonly string[];
  readonly usedRemote: readonly string[];
  readonly tableMarkdown: string;
  readonly readmeSummary: string;
}

export function parseNsDefinitions(source: string): readonly CoverageManifestEntry[];
export function parseProtocolMethods(source: string): readonly string[];
export function parseResearchRemoteMethods(markdown: string): readonly string[];
export function scanNsUsageFromSource(
  source: string,
  filename?: string,
  manifestNames?: ReadonlySet<string> | null,
): { readonly used: readonly string[]; readonly unknown: readonly string[] };
export function scanNsUsage(root?: string): {
  readonly used: readonly string[];
  readonly unknown: readonly string[];
  readonly files: number;
};
export function scanRemoteUsage(root?: string): {
  readonly used: readonly string[];
  readonly unknown: readonly string[];
  readonly files: number;
};
export function generateCoverage(input: {
  readonly manifest: CoverageManifest;
  readonly usedNs: readonly string[];
  readonly usedRemote: readonly string[];
}): {
  readonly tableMarkdown: string;
  readonly readmeSummary: string;
  readonly counts: CoverageCounts;
};
export function validateCoverage(input: CoverageValidationInput): CoverageValidationResult;
export function runCheck(root?: string): CoverageCheckResult;
