/**
 * Headless coding-contracts scenario driver (A5, decomposition § Interface
 * Contracts).
 *
 * Default mode drives the *production* worker loop (`runContractsWorker`, which
 * calls `runContractsOnce` and persists `/data/contracts.json`) over the
 * fail-loud fake NS for `cycles` cycles. Contract data and reference answers
 * come from the committed game-generated fixture (`contracts-v3.0.1.json`),
 * never from our solvers; an unknown type gets arbitrary data.
 *
 * `viaMain` instead drives `runOrchestrator` ticks (what `main.ts` runs) on a
 * home with exactly `homeFreeRam` GB free and records whether the tick's
 * `ensureContractsWorker` `exec`s the worker.
 */

import { applyPreset } from "bitburner4-config-schema";
import { CONFIG_PATH } from "../config/load.ts";
import type { Config } from "../config/types.ts";
import { CONTRACTS_PATH } from "../contracts/state.ts";
import { CONTRACTS_WORKER_SCRIPT } from "../contracts/launch.ts";
import type { ContractPort } from "../contracts/types.ts";
import { runContractsWorker, type ContractsWorkerNs } from "../contracts/worker.ts";
import { createActionExecutor } from "../orchestrator/act.ts";
import { runOrchestrator } from "../orchestrator/loop.ts";
import type { NsPort } from "../orchestrator/ns.ts";
import contractFixture from "../testing/data/contracts-v3.0.1.json";
import { createFakeNs, type FakeContractSpec, type FakeNsHandle } from "../testing/fakeNs.ts";
import { loadBn1Fixture, type Bn1Fixture } from "../testing/fixtures.ts";
import { N } from "../testing/numbers.ts";

const RUN_ID = "contracts-scenario";

export interface ContractsScenarioOptions {
  contracts: {
    host: string;
    file: string;
    type: string;
    rooted: boolean;
    forceWrongAnswer?: boolean;
    /** Which fixture instance of the type to seed (default the first). */
    instance?: number;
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

interface FixtureType {
  numTries: number;
  instances: { data: unknown; answer: unknown }[];
}

const FIXTURE_TYPES = contractFixture.types as unknown as Record<string, FixtureType>;

/** Spec § 13: answers compared as sets, not sequences. */
const SET_TYPES: ReadonlySet<string> = new Set([
  "Sanitize Parentheses in Expression",
  "Find All Valid Math Expressions",
  "Generate IP Addresses",
]);

/** Throw as the game does on a non-array answer for an array-typed contract. */
function requireArray(type: string, answer: unknown): unknown[] {
  if (!Array.isArray(answer)) {
    throw new Error(`The answer is not in the right format for contract '${type}'`);
  }
  return answer;
}

/**
 * The game-side checker for types where several answers are correct; `undefined`
 * keeps the fake's exact comparison against the fixture's reference answer.
 */
export function equivalenceCheck(
  type: string,
  data: unknown,
  reference: unknown,
): ((answer: unknown) => boolean) | undefined {
  if (SET_TYPES.has(type)) {
    const expected = reference as unknown[];
    return (answer) => {
      const actual = requireArray(type, answer);
      return actual.length === expected.length && expected.every((e) => actual.includes(e));
    };
  }
  if (type === "Proper 2-Coloring of a Graph") {
    // Transcribed from v3.0.1 `CodingContract/contracts/Proper2ColoringOfAGraph.ts`:
    // `validateAnswer` (an array of only 0/1, else a format error) and
    // `solver` (no proper coloring → the answer must be empty; otherwise the
    // two ends of every edge differ). The fixture marks a colorable graph with
    // a null reference and an uncolorable one with `[]`.
    const [, edges] = data as [number, [number, number][]];
    const colorable = !(Array.isArray(reference) && reference.length === N.zero);
    return (answer) => {
      const colors = requireArray(type, answer);
      if (colors.some((color) => color !== N.zero && color !== N.one)) {
        throw new Error(`The answer is not in the right format for contract '${type}'`);
      }
      if (!colorable) {
        return colors.length === N.zero;
      }
      return edges.every(([a, b]) => colors[a] !== colors[b]);
    };
  }
  return undefined;
}

function contractSpec(entry: ContractsScenarioOptions["contracts"][number]): FakeContractSpec {
  const fixture = Object.hasOwn(FIXTURE_TYPES, entry.type) ? FIXTURE_TYPES[entry.type] : undefined;
  const instance = fixture?.instances[entry.instance ?? N.zero];
  if (fixture === undefined || instance === undefined) {
    // Unknown type: arbitrary data; any submission would be a defect.
    return { host: entry.host, file: entry.file, type: entry.type, data: N.zero, answer: N.zero };
  }
  const check = entry.forceWrongAnswer
    ? (): boolean => false
    : equivalenceCheck(entry.type, instance.data, instance.answer);
  return {
    host: entry.host,
    file: entry.file,
    type: entry.type,
    data: instance.data,
    answer: instance.answer,
    maxTries: fixture.numTries,
    ...(check === undefined ? {} : { checkAnswer: check }),
  };
}

function createWorld(options: ContractsScenarioOptions): { fake: FakeNsHandle; config: Config } {
  const base = loadBn1Fixture("sf4");
  const fixture: Bn1Fixture = options.viaMain
    ? {
        // A quiet world for main: no servers to root or buy, no money to spend,
        // and a home with exactly `homeFreeRam` GB.
        ...base,
        servers: [],
        home: {
          ...base.home,
          neighbors: [],
          maxRam: options.homeFreeRam ?? base.home.maxRam,
        },
        player: { ...base.player, money: N.zero },
      }
    : base;
  const fake = createFakeNs({
    fixture,
    scriptRam: { [CONTRACTS_WORKER_SCRIPT]: N.contractsWorkerRam },
  });
  for (const entry of options.contracts) {
    fake.mutate.addContract(contractSpec(entry));
    if (entry.rooted && !fake.ns.nuke(entry.host)) {
      throw new Error(`runContractsScenario: could not root ${entry.host}`);
    }
  }
  return { fake, config: applyPreset(fixture.config, "balanced") as Config };
}

function readContractsFile(fake: FakeNsHandle): ContractsScenarioResult["contractsFile"] {
  if (!fake.fs.exists(CONTRACTS_PATH)) {
    return {
      skipped: [],
      lastCycle: {
        scanned: N.zero,
        attempted: N.zero,
        solved: N.zero,
        failed: N.zero,
        skippedUnknown: N.zero,
      },
    };
  }
  return JSON.parse(fake.fs.read(CONTRACTS_PATH)) as ContractsScenarioResult["contractsFile"];
}

export async function runContractsScenario(
  options: ContractsScenarioOptions,
): Promise<ContractsScenarioResult> {
  const { fake, config } = createWorld(options);
  const attempts: ContractsScenarioResult["attempts"] = [];
  const execCalls: ContractsScenarioResult["execCalls"] = [];

  // Record every `attempt` (a format throw records "" — no reward was paid).
  const rawContracts = fake.ns.codingcontract as unknown as ContractPort;
  const codingcontract: ContractPort = new Proxy(rawContracts, {
    get(target, prop, receiver) {
      const member: unknown = Reflect.get(target, prop, receiver);
      if (prop !== "attempt" || typeof member !== "function") {
        return member;
      }
      return (answer: unknown, file: string, host: string): string => {
        try {
          const result = target.attempt(answer, file, host);
          attempts.push({ host, file, answer, result });
          return result;
        } catch (error) {
          attempts.push({ host, file, answer, result: "" });
          throw error;
        }
      };
    },
  });
  const ns = new Proxy(fake.ns as unknown as NsPort, {
    get(target, prop, receiver) {
      if (prop === "codingcontract") {
        return codingcontract;
      }
      if (prop === "exec") {
        return (script: string, host: string, threads?: number, ...args: unknown[]): number => {
          execCalls.push({ script, host, threads: threads ?? N.one });
          return target.exec(script, host, threads, ...args);
        };
      }
      if (prop === "sleep") {
        // The worker sleeping between cycles is game time passing.
        return (ms: number): Promise<void> => fake.clock.advance(ms);
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  if (options.viaMain) {
    // The game has the bundled worker on home after a push.
    fake.fs.seed(CONTRACTS_WORKER_SCRIPT, "// bundled contracts worker");
    await runOrchestrator({
      ns,
      config,
      runId: RUN_ID,
      now: () => fake.clock.now(),
      maxTicks: options.cycles,
      tickDelayMs: N.contractsScenarioTickMs,
      executor: createActionExecutor(ns, { config }),
      sleep: (ms: number) => fake.clock.advance(ms),
    });
  } else {
    fake.fs.seed(CONFIG_PATH, JSON.stringify(config));
    await runContractsWorker(ns as ContractsWorkerNs, {
      maxCycles: options.cycles,
      now: () => fake.clock.now(),
    });
  }

  return {
    attempts,
    contractsFile: readContractsFile(fake),
    execCalls,
    printLogs: fake.inspect().printLogs,
  };
}
