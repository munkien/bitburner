/**
 * One contracts worker cycle (spec § 7.5).
 *
 * Scan every reachable server, then for each `.cct` file not in the skip set:
 * read its type, refuse unknown types, honour `minTriesRemaining`, solve with
 * the fixture-proven solver and submit exactly once. Any doubt — an unknown
 * type, a solver exception, a wrong answer, a format rejection — puts the file
 * in the durable skip set so it is never attempted again (Iron Law 7).
 *
 * Errors are values here: every `ns` read is caught and turned into a logged
 * outcome, so one bad contract never stops the cycle.
 */
import type { Config } from "../config/types.ts";
import { allHosts, CONTRACT_EXTENSION, findContracts } from "./scan.ts";
import { SOLVERS, type Solver } from "./solvers/index.ts";
import type {
  ContractLocation,
  ContractOutcome,
  ContractsCycle,
  ContractsNs,
  ContractsState,
  SkippedContract,
} from "./types.ts";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const keyOf = (location: ContractLocation): string => `${location.host}\u0000${location.file}`;

function solverFor(type: string): Solver | undefined {
  return Object.hasOwn(SOLVERS, type) ? SOLVERS[type as keyof typeof SOLVERS] : undefined;
}

export function runContractsOnce(
  ns: ContractsNs,
  config: Config,
  state: ContractsState,
  now: number,
): ContractsCycle {
  const lines: string[] = [];
  const log = (line: string): void => {
    lines.push(line);
    ns.print(line);
  };
  const outcomes: ContractOutcome[] = [];
  const added: SkippedContract[] = [];
  const rewards: string[] = [];
  let attempted = 0;
  let solved = 0;
  let failed = 0;
  let skippedUnknown = 0;

  // 1. Discover. A host whose listing fails keeps its skip entries (we cannot
  // tell whether its files still exist).
  const unlisted = new Set<string>();
  const hosts = (() => {
    try {
      return allHosts((host) => ns.scan(host));
    } catch (error) {
      log(`WARN contracts: scan failed (${messageOf(error)}); listing home only`);
      return ["home"];
    }
  })();
  const located = findContracts(hosts, (host) => {
    try {
      return ns.ls(host, CONTRACT_EXTENSION);
    } catch (error) {
      unlisted.add(host);
      log(`WARN contracts: ls ${host} failed: ${messageOf(error)}`);
      return [];
    }
  });

  // Drop skip entries whose file the game has removed.
  const present = new Set(located.map(keyOf));
  const kept = state.skipped.filter(
    (entry) => present.has(keyOf(entry)) || unlisted.has(entry.host),
  );
  const skippedKeys = new Set(kept.map(keyOf));

  const finish = (): ContractsCycle => {
    const summary = {
      at: now,
      scanned: located.length,
      attempted,
      solved,
      failed,
      skippedUnknown,
      rewards,
    };
    log(
      `contracts: cycle scanned=${located.length} attempted=${attempted} solved=${solved} failed=${failed} unknown=${skippedUnknown}`,
    );
    return { outcomes, state: { skipped: [...kept, ...added] }, summary, lines };
  };

  let gameTypes: ReadonlySet<string>;
  try {
    gameTypes = new Set(ns.codingcontract.getContractTypes());
  } catch (error) {
    // Without the game's type list no type can be proven known: attempt
    // nothing and skip nothing permanently; the next cycle retries.
    log(`ERROR contracts: getContractTypes failed (${messageOf(error)}); no attempts this cycle`);
    return finish();
  }

  /** Record a permanent skip; a submission defect is reported as `failed`, the rest as `skipped`. */
  const skip = (
    location: ContractLocation,
    type: string,
    reason: string,
    status: "skipped" | "failed" = "skipped",
  ): void => {
    added.push({ host: location.host, file: location.file, type, reason, at: now });
    outcomes.push({ status, host: location.host, file: location.file, type, reason });
  };

  for (const location of located) {
    if (skippedKeys.has(keyOf(location))) {
      continue;
    }
    const { host, file } = location;
    const where = `${host}/${file}`;

    let type: string;
    try {
      type = ns.codingcontract.getContractType(file, host);
    } catch (error) {
      // Transient (e.g. the file vanished mid-cycle): not persisted.
      log(`WARN contracts: skip ${where}: type unreadable: ${messageOf(error)}`);
      outcomes.push({
        status: "skipped",
        host,
        file,
        type: "",
        reason: `type unreadable: ${messageOf(error)}`,
      });
      continue;
    }

    // 2. Unknown types are never attempted.
    const solver = gameTypes.has(type) ? solverFor(type) : undefined;
    if (solver === undefined) {
      skippedUnknown += 1;
      skip(location, type, `unknown type ${type}`);
      log(
        `WARN contracts: skip ${where}: unknown type ${type} — no proven solver, never attempted`,
      );
      continue;
    }

    // 3. Tries floor. Not persisted: the operator may lower the floor.
    let tries: number;
    try {
      tries = ns.codingcontract.getNumTriesRemaining(file, host);
    } catch (error) {
      log(`WARN contracts: skip ${type} ${where}: tries unreadable: ${messageOf(error)}`);
      outcomes.push({ status: "skipped", host, file, type, reason: "tries unreadable" });
      continue;
    }
    if (tries < config.contracts.minTriesRemaining) {
      const reason = `tries ${tries} < minTriesRemaining ${config.contracts.minTriesRemaining}`;
      log(`contracts: skip ${type} ${where}: ${reason}`);
      outcomes.push({ status: "skipped", host, file, type, reason });
      continue;
    }

    // 4. Solve. A solver exception is a defect: never guess.
    let answer: unknown;
    try {
      answer = solver(ns.codingcontract.getData(file, host));
    } catch (error) {
      failed += 1;
      skip(location, type, `solver error: ${messageOf(error)}`, "failed");
      log(`ERROR contracts: solver error ${type} ${where}: ${messageOf(error)} — not attempted`);
      continue;
    }

    // 5. Submit exactly once.
    attempted += 1;
    let reward: string;
    try {
      reward = ns.codingcontract.attempt(answer, file, host);
    } catch (error) {
      failed += 1;
      skip(location, type, `format error: ${messageOf(error)}`, "failed");
      log(`ERROR contracts: format error ${type} ${where}: ${messageOf(error)}`);
      continue;
    }
    if (reward === "") {
      failed += 1;
      skip(location, type, "wrong answer", "failed");
      log(`ERROR contracts: WRONG answer ${type} ${where} — solver defect; never re-attempted`);
      continue;
    }
    solved += 1;
    rewards.push(reward);
    outcomes.push({ status: "solved", host, file, type, reward });
    log(`contracts: solved ${type} on ${where} reward="${reward}"`);
  }

  return finish();
}
