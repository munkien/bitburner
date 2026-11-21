#!/usr/bin/env node
/**
 * Summarise an exported `/data/runs/current.ndjson` file, optionally against a
 * simulated run, and report the first divergence.
 *
 * Usage:
 *   node tools/ingest-run.mjs <run.ndjson> [simulation.json]
 *
 * The simulation file is either an array of `{tick, phase, money}` snapshots or
 * an object with a `ticks` array (a `records` array is also accepted). Anything
 * unreadable or structurally invalid exits non-zero; a divergent run is still a
 * valid input and exits 0, because finding the divergence is the point.
 *
 * Dependency-free on purpose: the file is exported from the game and inspected
 * on a machine that may not have the rest of the toolchain.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export class IngestError extends Error {
  constructor(message) {
    super(message);
    this.name = "IngestError";
  }
}

const CAP_EVENT = "record_cap_reached";

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseNdjson(text) {
  if (typeof text !== "string") {
    throw new IngestError("run record is not text");
  }
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) {
    throw new IngestError("run record is empty");
  }
  return lines.map((line, index) => {
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new IngestError(`invalid JSON on run-record line ${index + 1}`);
    }
    if (!isRecord(parsed)) {
      throw new IngestError(`run-record line ${index + 1} is not a JSON object`);
    }
    if (typeof parsed.event === "string") {
      return { kind: "event", event: parsed.event, raw: parsed };
    }
    if (
      typeof parsed.tick !== "number" ||
      typeof parsed.phase !== "string" ||
      typeof parsed.money !== "number"
    ) {
      throw new IngestError(
        `run-record line ${index + 1} is neither an event nor a tick with tick/phase/money`,
      );
    }
    return { kind: "tick", raw: parsed };
  });
}

function simulationTicks(simulation) {
  if (simulation === undefined || simulation === null) {
    return undefined;
  }
  let ticks;
  if (Array.isArray(simulation)) {
    ticks = simulation;
  } else if (isRecord(simulation)) {
    ticks = simulation.ticks ?? simulation.records;
  }
  if (!Array.isArray(ticks)) {
    throw new IngestError("simulation file has no array of ticks");
  }
  return ticks.map((entry, index) => {
    if (
      !isRecord(entry) ||
      typeof entry.tick !== "number" ||
      typeof entry.phase !== "string" ||
      typeof entry.money !== "number"
    ) {
      throw new IngestError(`simulation tick ${index} needs numeric tick/money and a phase`);
    }
    return { tick: entry.tick, phase: entry.phase, money: entry.money };
  });
}

function summarize(reportEntries) {
  const tickEntries = reportEntries.filter((entry) => entry.kind === "tick").map((e) => e.raw);
  const events = reportEntries.filter((entry) => entry.kind === "event").map((e) => e.raw);

  const phases = [];
  for (const tick of tickEntries) {
    const previous = phases[phases.length - 1];
    if (previous === undefined || previous.phase !== tick.phase) {
      phases.push({ phase: tick.phase, tick: tick.tick });
    }
  }

  const money = tickEntries.map((tick) => tick.money);
  const installed = [];
  for (const event of events) {
    if (event.event === "augmentationInstalled" && Array.isArray(event.names)) {
      for (const name of event.names) {
        if (typeof name === "string" && !installed.includes(name)) {
          installed.push(name);
        }
      }
    }
  }

  return {
    ticks: tickEntries.length,
    phases,
    money: {
      first: money[0] ?? null,
      last: money[money.length - 1] ?? null,
      min: money.length === 0 ? null : Math.min(...money),
      max: money.length === 0 ? null : Math.max(...money),
    },
    augmentationsInstalled: installed,
    crashes: events.filter((event) => event.event === "exception").length,
    capReached: events.some((event) => event.event === CAP_EVENT),
    tickEntries,
  };
}

function findDivergence(tickEntries, simulated) {
  if (simulated === undefined) {
    return null;
  }
  const realByTick = new Map(tickEntries.map((entry) => [entry.tick, entry]));
  for (let index = 0; index < simulated.length; index += 1) {
    const expected = simulated[index];
    const actual = realByTick.get(expected.tick);
    if (actual === undefined) {
      continue;
    }
    if (actual.money !== expected.money || actual.phase !== expected.phase) {
      const previousExpected = index > 0 ? simulated[index - 1] : undefined;
      const previous =
        previousExpected === undefined ? undefined : realByTick.get(previousExpected.tick);
      return {
        tick: expected.tick,
        real: { phase: actual.phase, money: actual.money },
        simulation: { phase: expected.phase, money: expected.money },
        previousTick: previous?.tick ?? null,
        previousDecision: previous?.decision ?? null,
        previousAction: previous?.action ?? null,
      };
    }
  }
  return null;
}

/**
 * Pure ingest: parse text, summarise it, and compare with a parsed simulation.
 * Throws `IngestError` only for unreadable/invalid input.
 */
export function ingestRun(input) {
  if (!isRecord(input) || typeof input.ndjsonText !== "string") {
    throw new IngestError("ingestRun needs { ndjsonText }");
  }
  const entries = parseNdjson(input.ndjsonText);
  const summary = summarize(entries);
  const simulated = simulationTicks(input.simulation);
  const { tickEntries, ...report } = summary;
  return {
    ...report,
    simulationProvided: simulated !== undefined,
    divergence: findDivergence(tickEntries, simulated),
  };
}

function moneyText(value) {
  return value === null ? "n/a" : String(value);
}

/** Render an ingest report for a terminal. Pure so tests can assert it. */
export function formatReport(report) {
  const lines = [];
  lines.push("Run summary");
  lines.push(`  ticks: ${report.ticks}`);
  lines.push(
    `  phases: ${
      report.phases.length === 0
        ? "none"
        : report.phases.map((entry) => `${entry.phase}@${entry.tick}`).join(" -> ")
    }`,
  );
  lines.push(
    `  money: first ${moneyText(report.money.first)} / last ${moneyText(
      report.money.last,
    )} / min ${moneyText(report.money.min)} / max ${moneyText(report.money.max)}`,
  );
  lines.push(
    `  augmentations installed: ${
      report.augmentationsInstalled.length === 0
        ? "none"
        : `${report.augmentationsInstalled.length} (${report.augmentationsInstalled.join(", ")})`
    }`,
  );
  lines.push(`  crashes: ${report.crashes}`);
  lines.push(`  cap reached: ${report.capReached ? "yes" : "no"}`);

  if (report.simulationProvided) {
    lines.push("Divergence vs simulation");
    if (report.divergence === null) {
      lines.push("  no divergence at any tick present in both records");
    } else {
      const divergence = report.divergence;
      lines.push(`  first difference at tick ${divergence.tick}`);
      lines.push(
        `  money: real ${moneyText(divergence.real.money)} vs simulation ${moneyText(
          divergence.simulation.money,
        )}`,
      );
      lines.push(
        `  phase: real ${divergence.real.phase} vs simulation ${divergence.simulation.phase}`,
      );
      lines.push(
        `  decision on preceding tick ${
          divergence.previousTick === null ? "n/a" : divergence.previousTick
        }: ${
          divergence.previousDecision === null
            ? "none"
            : JSON.stringify(divergence.previousDecision)
        }${divergence.previousAction === null ? "" : ` (action=${divergence.previousAction})`}`,
      );
    }
  }
  return lines.join("\n");
}

function main(argv) {
  if (argv.length === 0 || argv.length > 2) {
    process.stderr.write("usage: node tools/ingest-run.mjs <run.ndjson> [simulation.json]\n");
    process.exitCode = 2;
    return;
  }

  let ndjsonText;
  try {
    ndjsonText = readFileSync(argv[0], "utf8");
  } catch (error) {
    process.stderr.write(`ingest-run: cannot read ${argv[0]}: ${error.message}\n`);
    process.exitCode = 1;
    return;
  }

  let simulation;
  if (argv[1] !== undefined) {
    try {
      simulation = JSON.parse(readFileSync(argv[1], "utf8"));
    } catch (error) {
      process.stderr.write(`ingest-run: cannot read simulation ${argv[1]}: ${error.message}\n`);
      process.exitCode = 1;
      return;
    }
  }

  try {
    const report = ingestRun({ ndjsonText, simulation });
    process.stdout.write(`${formatReport(report)}\n`);
  } catch (error) {
    if (error instanceof IngestError) {
      process.stderr.write(`ingest-run: ${error.message}\n`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && path.resolve(invokedPath) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
