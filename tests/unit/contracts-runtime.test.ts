/**
 * H5 (spec § 7.5, § 6, criterion 6): the contracts runtime over the fail-loud
 * fake NS. Contract data and reference answers come from the committed
 * game-generated fixture, never from our solvers. Every assertion is on an
 * observable outcome: calls made on the fake, tries consumed, lines on the
 * print channel, the persisted skip set.
 */
import { describe, expect, it } from "vitest";
import type { Config } from "../../packages/suite/src/config/types";
import { runContractsOnce } from "../../packages/suite/src/contracts/run";
import { allHosts, findContracts } from "../../packages/suite/src/contracts/scan";
import {
  CONTRACTS_PATH,
  EMPTY_CONTRACTS_STATE,
  parseContractsState,
  readContractsState,
} from "../../packages/suite/src/contracts/state";
import type {
  ContractPort,
  ContractsNs,
  ContractsState,
} from "../../packages/suite/src/contracts/types";
import fixtureJson from "../../packages/suite/src/testing/data/contracts-v3.0.1.json";
import { createFakeNs, type FakeNsHandle } from "../../packages/suite/src/testing/fakeNs";
import { loadBn1Fixture } from "../../packages/suite/src/testing/fixtures";

interface FixtureType {
  numTries: number;
  instances: { data: unknown; answer: unknown }[];
}
const FIXTURE = fixtureJson.types as unknown as Record<string, FixtureType>;

function reference(type: string): { data: unknown; answer: unknown; maxTries: number } {
  const entry = FIXTURE[type];
  const instance = entry?.instances[0];
  if (entry === undefined || instance === undefined) {
    throw new Error(`fixture has no ${type}`);
  }
  return { data: instance.data, answer: instance.answer, maxTries: entry.numTries };
}

function setup(): { fake: FakeNsHandle; config: Config } {
  const fixture = loadBn1Fixture("sf4");
  return { fake: createFakeNs({ fixture, scriptRam: {} }), config: fixture.config };
}

/** Seed a known contract with the fixture's first instance of `type`. */
function seed(
  fake: FakeNsHandle,
  host: string,
  file: string,
  type: string,
  extra: { checkAnswer?: (answer: unknown) => boolean; maxTries?: number } = {},
): void {
  const ref = reference(type);
  fake.mutate.addContract({
    host,
    file,
    type,
    data: ref.data,
    answer: ref.answer,
    maxTries: extra.maxTries ?? ref.maxTries,
    ...(extra.checkAnswer === undefined ? {} : { checkAnswer: extra.checkAnswer }),
  });
}

const attemptCalls = (fake: FakeNsHandle) =>
  fake.calls.filter((call) => call.method === "codingcontract.attempt");

const nsOf = (fake: FakeNsHandle): ContractsNs => fake.ns as unknown as ContractsNs;

function cycles(fake: FakeNsHandle, config: Config, count: number): ContractsState {
  let state: ContractsState = EMPTY_CONTRACTS_STATE;
  for (let index = 0; index < count; index += 1) {
    state = runContractsOnce(nsOf(fake), config, state, 1_000 * index).state;
  }
  return state;
}

describe("scan: every reachable host, host then filename order", () => {
  it("walks the whole network breadth-first from home, including unrooted hosts", () => {
    const graph: Record<string, string[]> = {
      home: ["n00dles", "foodnstuff"],
      n00dles: ["home", "zer0"],
      foodnstuff: ["home"],
      zer0: ["n00dles", "deep-1"],
      "deep-1": ["zer0"],
    };
    expect(allHosts((host) => graph[host] ?? [])).toEqual([
      "deep-1",
      "foodnstuff",
      "home",
      "n00dles",
      "zer0",
    ]);
  });

  it("returns only .cct files, sorted by host then filename", () => {
    const files: Record<string, string[]> = {
      n00dles: ["z.cct", "a.cct", "notes.txt"],
      "cloud-0": ["/m.cct"],
      home: [],
    };
    expect(findContracts(["n00dles", "home", "cloud-0"], (host) => files[host] ?? [])).toEqual([
      { host: "cloud-0", file: "m.cct" },
      { host: "n00dles", file: "a.cct" },
      { host: "n00dles", file: "z.cct" },
    ]);
  });
});

describe("runContractsOnce: solving", () => {
  it("solves contracts on rooted and unrooted hosts in host/filename order and logs each reward", () => {
    const { fake, config } = setup();
    seed(fake, "n00dles", "b.cct", "Find Largest Prime Factor");
    seed(fake, "n00dles", "a.cct", "Subarray with Maximum Sum");
    seed(fake, "foodnstuff", "c.cct", "Spiralize Matrix");
    expect(fake.ns.getServer("foodnstuff").hasAdminRights).toBe(false);

    const cycle = runContractsOnce(nsOf(fake), config, EMPTY_CONTRACTS_STATE, 5);

    expect(attemptCalls(fake).map((call) => [call.args[2], call.args[1]])).toEqual([
      ["foodnstuff", "c.cct"],
      ["n00dles", "a.cct"],
      ["n00dles", "b.cct"],
    ]);
    expect(fake.inspect().contracts).toEqual([]); // the game removes a solved contract
    expect(cycle.summary).toMatchObject({
      at: 5,
      scanned: 3,
      attempted: 3,
      solved: 3,
      failed: 0,
      skippedUnknown: 0,
    });
    expect(cycle.summary.rewards).toHaveLength(3);
    const printed = fake.inspect().printLogs;
    expect(printed).toContain(
      'contracts: solved Spiralize Matrix on foodnstuff/c.cct reward="$1,000,000"',
    );
    expect(printed.at(-1)).toBe(
      "contracts: cycle scanned=3 attempted=3 solved=3 failed=0 unknown=0",
    );
    expect(cycle.state.skipped).toEqual([]);
  });
});

describe("runContractsOnce: never guess (criterion 6)", () => {
  it("never attempts an unknown type, and does not even re-read it in later cycles", () => {
    const { fake, config } = setup();
    fake.mutate.addContract({
      host: "n00dles",
      file: "x.cct",
      type: "Totally New Type",
      data: 1,
      answer: 1,
    });

    const state = cycles(fake, config, 3);

    expect(attemptCalls(fake)).toHaveLength(0);
    expect(state.skipped).toEqual([
      expect.objectContaining({
        host: "n00dles",
        file: "x.cct",
        type: "Totally New Type",
        reason: "unknown type Totally New Type",
      }),
    ]);
    expect(
      fake.calls.filter((call) => call.method === "codingcontract.getContractType"),
    ).toHaveLength(1);
    expect(fake.inspect().printLogs).toContainEqual(
      expect.stringMatching(/^WARN contracts: skip n00dles\/x\.cct: unknown type Totally New Type/),
    );
    expect(fake.inspect().contracts[0]?.tries).toBe(0);
  });

  it("treats a solver type the game does not list as unknown", () => {
    const { fake, config } = setup();
    seed(fake, "n00dles", "s.cct", "Square Root");
    const raw = fake.ns.codingcontract as unknown as ContractPort;
    const ns = {
      scan: (host?: string) => fake.ns.scan(host),
      ls: (host?: string, filter?: string) => fake.ns.ls(host, filter),
      print: (...args: unknown[]) => fake.ns.print(...args),
      codingcontract: {
        getContractType: (file: string, host?: string) => raw.getContractType(file, host),
        getData: (file: string, host?: string) => raw.getData(file, host),
        getNumTriesRemaining: (file: string, host?: string) => raw.getNumTriesRemaining(file, host),
        attempt: (answer: unknown, file: string, host?: string) => raw.attempt(answer, file, host),
        getContractTypes: () => raw.getContractTypes().filter((type) => type !== "Square Root"),
      },
    } as ContractsNs;

    const cycle = runContractsOnce(ns, config, EMPTY_CONTRACTS_STATE, 0);

    expect(attemptCalls(fake)).toHaveLength(0);
    expect(cycle.summary.skippedUnknown).toBe(1);
    expect(cycle.state.skipped[0]?.reason).toBe("unknown type Square Root");
  });

  it("submits a wrong answer once, logs it at error level and never re-attempts it", () => {
    const { fake, config } = setup();
    seed(fake, "n00dles", "w.cct", "Square Root", { checkAnswer: () => false });

    const state = cycles(fake, config, 3);

    expect(attemptCalls(fake)).toHaveLength(1);
    expect(fake.inspect().contracts[0]).toMatchObject({ file: "w.cct", tries: 1 });
    expect(state.skipped).toEqual([
      expect.objectContaining({ file: "w.cct", reason: "wrong answer" }),
    ]);
    expect(fake.inspect().printLogs).toContainEqual(
      expect.stringMatching(
        /^ERROR contracts: WRONG answer Square Root n00dles\/w\.cct — solver defect/,
      ),
    );
  });

  it("skips a format rejection without consuming a try and carries on with the next contract", () => {
    const { fake, config } = setup();
    // The game's checker expects an array here, so the solver's number is a format error.
    fake.mutate.addContract({
      host: "foodnstuff",
      file: "f.cct",
      type: "Find Largest Prime Factor",
      data: reference("Find Largest Prime Factor").data,
      answer: [1],
    });
    seed(fake, "n00dles", "ok.cct", "Find Largest Prime Factor");

    const first = runContractsOnce(nsOf(fake), config, EMPTY_CONTRACTS_STATE, 0);
    const second = runContractsOnce(nsOf(fake), config, first.state, 1);

    expect(first.summary).toMatchObject({ attempted: 2, solved: 1, failed: 1 });
    expect(first.state.skipped[0]?.reason).toMatch(
      /^format error: The answer is not in the right format/,
    );
    expect(fake.inspect().contracts).toEqual([
      expect.objectContaining({ file: "f.cct", tries: 0 }),
    ]);
    expect(second.summary.attempted).toBe(0);
    expect(attemptCalls(fake)).toHaveLength(2);
  });

  it("never attempts when the solver throws on malformed data", () => {
    const { fake, config } = setup();
    fake.mutate.addContract({
      host: "n00dles",
      file: "bad.cct",
      type: "Spiralize Matrix",
      data: "not a matrix",
      answer: [],
    });

    const cycle = runContractsOnce(nsOf(fake), config, EMPTY_CONTRACTS_STATE, 0);

    expect(attemptCalls(fake)).toHaveLength(0);
    expect(cycle.state.skipped[0]?.reason).toMatch(/^solver error: /);
    expect(fake.inspect().printLogs).toContainEqual(
      expect.stringMatching(/^ERROR contracts: solver error Spiralize Matrix n00dles\/bad\.cct/),
    );
  });

  it("holds a contract below minTriesRemaining without persisting the skip", () => {
    const { fake, config } = setup();
    seed(fake, "n00dles", "t.cct", "Find Largest Prime Factor", { maxTries: 3 });
    const strict = { ...config, contracts: { ...config.contracts, minTriesRemaining: 5 } };

    const held = runContractsOnce(nsOf(fake), strict, EMPTY_CONTRACTS_STATE, 0);
    expect(attemptCalls(fake)).toHaveLength(0);
    expect(held.state.skipped).toEqual([]);
    expect(fake.inspect().printLogs).toContain(
      "contracts: skip Find Largest Prime Factor n00dles/t.cct: tries 3 < minTriesRemaining 5",
    );

    // The operator lowers the floor: the same contract is now solved.
    const relaxed = runContractsOnce(nsOf(fake), config, held.state, 1);
    expect(relaxed.summary.solved).toBe(1);
  });

  it("attempts nothing and skips nothing when the game's type list is unreadable", () => {
    const { fake, config } = setup();
    seed(fake, "n00dles", "a.cct", "Find Largest Prime Factor");
    const raw = fake.ns.codingcontract as unknown as ContractPort;
    const ns = {
      scan: (host?: string) => fake.ns.scan(host),
      ls: (host?: string, filter?: string) => fake.ns.ls(host, filter),
      fileExists: () => false,
      read: () => "",
      write: () => undefined,
      print: (...args: unknown[]) => fake.ns.print(...args),
      codingcontract: {
        ...raw,
        getContractType: (file: string, host?: string) => raw.getContractType(file, host),
        attempt: (answer: unknown, file: string, host?: string) => raw.attempt(answer, file, host),
        getContractTypes: () => {
          throw new Error("namespace unavailable");
        },
      },
    } as unknown as ContractsNs;

    const cycle = runContractsOnce(ns, config, EMPTY_CONTRACTS_STATE, 0);

    expect(attemptCalls(fake)).toHaveLength(0);
    expect(cycle.state.skipped).toEqual([]);
    expect(fake.inspect().printLogs).toContainEqual(
      expect.stringMatching(/^ERROR contracts: getContractTypes failed \(namespace unavailable\)/),
    );
  });
});

describe("skip set durability", () => {
  it("drops skip entries whose file the game removed and keeps the rest", () => {
    const { fake, config } = setup();
    fake.mutate.addContract({ host: "n00dles", file: "x.cct", type: "Nope", data: 0, answer: 0 });
    const state: ContractsState = {
      skipped: [
        { host: "n00dles", file: "x.cct", type: "Nope", reason: "unknown type Nope", at: 1 },
        { host: "n00dles", file: "gone.cct", type: "Nope", reason: "wrong answer", at: 1 },
      ],
    };

    const cycle = runContractsOnce(nsOf(fake), config, state, 2);

    expect(cycle.state.skipped.map((entry) => entry.file)).toEqual(["x.cct"]);
  });

  it("recovers from a corrupt or foreign /data/contracts.json without throwing", () => {
    expect(parseContractsState("{not json")).toMatchObject({
      state: { skipped: [] },
      warning: expect.stringMatching(/not valid JSON/),
    });
    expect(parseContractsState(JSON.stringify({ version: 2, skipped: [] }))).toMatchObject({
      state: { skipped: [] },
      warning: expect.stringMatching(/unknown shape/),
    });
    const entry = { host: "h", file: "f.cct", type: "T", reason: "r", at: 3 };
    expect(
      parseContractsState(JSON.stringify({ version: 1, skipped: [entry, { host: 1 }] })),
    ).toMatchObject({ state: { skipped: [entry] }, warning: expect.stringMatching(/malformed/) });
    expect(parseContractsState(JSON.stringify({ version: 1, skipped: [entry] }))).toEqual({
      state: { skipped: [entry] },
    });
  });

  it("reads a missing file as a fresh start and a corrupt one as empty with a warning", () => {
    const { fake } = setup();
    expect(readContractsState(fake.ns)).toEqual({ state: { skipped: [] } });
    fake.fs.seed(CONTRACTS_PATH, "garbage");
    expect(readContractsState(fake.ns).warning).toMatch(/not valid JSON/);
    expect(fake.fs.exists(CONTRACTS_PATH)).toBe(true);
  });
});

describe("skip set when a host cannot be listed", () => {
  it("keeps a host's skip entries while its ls fails, and never re-attempts them after", () => {
    const { fake, config } = setup();
    seed(fake, "n00dles", "w.cct", "Minimum Path Sum in a Triangle");
    const state: ContractsState = {
      skipped: [
        {
          host: "n00dles",
          file: "w.cct",
          type: "Minimum Path Sum in a Triangle",
          reason: "wrong answer",
          at: 1,
        },
      ],
    };
    const failingLs = new Proxy(nsOf(fake), {
      get(target, prop, receiver) {
        if (prop === "ls") {
          return (host: string, filter?: string): string[] => {
            if (host === "n00dles") {
              throw new Error("host unavailable");
            }
            return target.ls(host, filter);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const blind = runContractsOnce(failingLs, config, state, 2);
    expect(blind.state.skipped).toEqual(state.skipped);
    expect(fake.inspect().printLogs).toContainEqual(
      expect.stringMatching(/^WARN contracts: ls n00dles failed: host unavailable/),
    );

    const next = runContractsOnce(nsOf(fake), config, blind.state, 3);
    expect(attemptCalls(fake)).toHaveLength(0);
    expect(next.state.skipped).toEqual(state.skipped);
  });
});
