/**
 * Placeholder for the contracts scenario driver (decomposition § Interface
 * Contracts, job H5). It exists so the shared acceptance file loads and the
 * Hacknet subset can run before H5; every call fails loudly until H5 replaces
 * this module with the real driver over `runContractsOnce`.
 */

export interface ContractsScenarioOptions {
  contracts: {
    host: string;
    file: string;
    type: string;
    rooted: boolean;
    forceWrongAnswer?: boolean;
  }[];
  cycles: number;
  homeFreeRam?: number;
  viaMain?: boolean;
}

export interface ContractsScenarioResult {
  attempts: { host: string; file: string; answer: unknown; result: string }[];
  contractsFile: {
    skipped: { host: string; file: string; type: string; reason: string }[];
    lastCycle: {
      scanned: number;
      attempted: number;
      solved: number;
      failed: number;
      skippedUnknown: number;
    };
  };
  execCalls: { script: string; host: string; threads: number }[];
  printLogs: string[];
}

export function runContractsScenario(
  options: ContractsScenarioOptions,
): Promise<ContractsScenarioResult> {
  return Promise.reject(
    new Error(
      `runContractsScenario: not implemented until job H5 (${options.contracts.length} contract(s) requested)`,
    ),
  );
}
