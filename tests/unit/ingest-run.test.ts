import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { IngestError, formatReport, ingestRun } from "../../tools/ingest-run.mjs";

const RECORD = readFileSync(
  new URL("../fixtures/run-recording/sample.ndjson", import.meta.url),
  "utf8",
);
const SIMULATION = JSON.parse(
  readFileSync(
    new URL("../fixtures/run-recording/sample.simulation.json", import.meta.url),
    "utf8",
  ),
) as unknown;

describe("ingest-run", () => {
  it("summarises ticks, phases, money, installs and crashes", () => {
    const report = ingestRun({ ndjsonText: RECORD, simulation: SIMULATION });

    expect(report.ticks).toBe(5);
    expect(report.phases).toEqual([
      { phase: "money", tick: 0 },
      { phase: "rep", tick: 3 },
    ]);
    expect(report.money).toEqual({ first: 1000, last: 1400, min: 1000, max: 1400 });
    expect(report.augmentationsInstalled).toEqual(["Buffer Overflow", "Deep Dive"]);
    expect(report.crashes).toBe(1);
    expect(report.capReached).toBe(false);
    expect(report.simulationProvided).toBe(true);
  });

  it("reports the first divergent tick and the decision before it", () => {
    const report = ingestRun({ ndjsonText: RECORD, simulation: SIMULATION });

    expect(report.divergence).toMatchObject({
      tick: 2,
      real: { phase: "money", money: 1250 },
      simulation: { phase: "money", money: 1300 },
      previousTick: 1,
      previousDecision: "batch",
      previousAction: "exec",
    });
    const rendered = formatReport(report);
    expect(rendered).toContain("first difference at tick 2");
    expect(rendered).toContain('decision on preceding tick 1: "batch"');
  });

  it("reports no divergence when every comparable tick agrees", () => {
    const report = ingestRun({
      ndjsonText: RECORD,
      simulation: [
        { tick: 0, phase: "money", money: 1000 },
        { tick: 3, phase: "rep", money: 1300 },
      ],
    });

    expect(report.divergence).toBeNull();
    expect(formatReport(report)).toContain("no divergence");
  });

  it("recognises the cap marker and still exits as a valid record", () => {
    const report = ingestRun({ ndjsonText: '{"event":"record_cap_reached"}\n' });

    expect(report.ticks).toBe(0);
    expect(report.capReached).toBe(true);
    expect(formatReport(report)).toContain("cap reached: yes");
  });

  it("throws only for unreadable or structurally invalid input", () => {
    expect(() => ingestRun({ ndjsonText: "not json" })).toThrow(IngestError);
    expect(() => ingestRun({ ndjsonText: '{"tick":0}\n' })).toThrow(IngestError);
    expect(() => ingestRun({ ndjsonText: "" })).toThrow(IngestError);
    expect(() =>
      ingestRun({ ndjsonText: RECORD, simulation: { ticks: [{ tick: 0, phase: "money" }] } }),
    ).toThrow(IngestError);
  });
});
