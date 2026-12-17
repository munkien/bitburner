import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { METHODS } from "../../packages/bridge/src/protocol.ts";
import {
  parseNsDefinitions,
  parseProtocolMethods,
  parseResearchRemoteMethods,
  runCheck,
  scanNsUsageFromSource,
  validateCoverage,
  type CoverageManifest,
} from "../../tools/api-coverage.mjs";

const manifest = JSON.parse(
  readFileSync(new URL("../../docs/api-manifest.json", import.meta.url), "utf8"),
) as CoverageManifest;

describe("G3/G4/K6 API coverage matrix", () => {
  it("parses documented NS and Remote entries from pinned v3.0.1 sources", () => {
    const entries = parseNsDefinitions(`
      export interface Base { baseCall(): void; }
      export interface Demo extends Base {
        ping(): void;
        readonly info: { count: number };
      }
      export interface NS {
        readonly demo: Demo;
        readonly args: string[];
        run(x: string): void;
        readonly heart: { break(): number };
      }
    `);
    expect(entries).toEqual([
      { name: "ns.args", kind: "property" },
      { name: "ns.demo.baseCall", kind: "method" },
      { name: "ns.demo.info.count", kind: "property" },
      { name: "ns.demo.ping", kind: "method" },
      { name: "ns.heart.break", kind: "method" },
      { name: "ns.run", kind: "method" },
    ]);

    expect(manifest.source.definitionsSha256).toBe(
      "bfabb0f495cc89133ba042420f5d6d514c7f068502565e3bc5f90da5e60242ed",
    );
    expect(manifest.ns).toHaveLength(529);
    expect(manifest.remote).toHaveLength(11);

    const protocol = parseProtocolMethods(
      readFileSync(new URL("../../packages/bridge/src/protocol.ts", import.meta.url), "utf8"),
    );
    expect([...protocol].sort()).toEqual([...METHODS].sort());
    expect(manifest.remote.map((entry) => entry.name).sort()).toEqual([...METHODS].sort());

    const research = parseResearchRemoteMethods(
      readFileSync(
        new URL("../../docs/research/remote-api-protocol.md", import.meta.url),
        "utf8",
      ),
    );
    expect([...research].sort()).toEqual([...METHODS].sort());
  });

  it("scans direct, alias and typed-port NS usage with no comment false positives", () => {
    const source = `
      export function run(ns: any, stock: StockPort, h: HacknetPort): void {
        // ns.spawn(1) in a comment is not usage
        const s = ns.stock;
        s.getPrice("A");
        stock.getConstants();
        h.purchaseNode();
        ns.getPlayer().mults;
      }
    `;
    const known = new Set([
      "ns.stock.getPrice",
      "ns.stock.getConstants",
      "ns.hacknet.purchaseNode",
      "ns.getPlayer",
    ]);
    expect(scanNsUsageFromSource(source, "fixture.ts", known)).toEqual({
      used: [
        "ns.getPlayer",
        "ns.hacknet.purchaseNode",
        "ns.stock.getConstants",
        "ns.stock.getPrice",
      ],
      unknown: [],
    });
    expect(scanNsUsageFromSource("ns.spawn(1);", "fixture.ts", known).unknown).toEqual([
      "ns.spawn",
    ]);
  });

  it("passes on the committed matrix and covers every documented entry", () => {
    const result = runCheck();
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.counts.ns.total).toBe(529);
    expect(result.counts.remote.total).toBe(11);
    expect(result.counts.total.used + result.counts.total.notApplicable).toBe(540);
    expect(result.counts.total.used).toBeGreaterThan(0);
    expect(result.counts.remote.used).toBe(3);
    expect(result.tableMarkdown).toContain("`ns.hack`");
    expect(result.tableMarkdown).toContain("`deleteFile`");
    expect(result.tableMarkdown).toMatch(/not-applicable \| Never issued: C2 forbids deleting game files\./);
    for (const row of result.tableMarkdown.split("\n")) {
      if (row.includes("| not-applicable |")) {
        expect(row.split("|").at(-2)?.trim().length, row).toBeGreaterThan(0);
      }
    }
  });

  it("fails when a new NS usage, Remote method or doc entry is missing from the matrix", () => {
    const baseline = runCheck();
    const table = readFileSync(
      new URL("../../docs/API_COVERAGE.md", import.meta.url),
      "utf8",
    );
    const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8");

    const newUsageNotInManifest = validateCoverage({
      manifest,
      usedNs: [...baseline.usedNs, "ns.notDocumented"],
      usedRemote: baseline.usedRemote,
      tableText: table,
      readmeText: readme,
      protocolMethods: METHODS,
    });
    expect(newUsageNotInManifest.ok).toBe(false);
    expect(newUsageNotInManifest.errors).toContain(
      "production NS usage ns.notDocumented is not represented in the matrix manifest",
    );

    const extraDocumentedEntry: CoverageManifest = {
      ...manifest,
      ns: [
        ...manifest.ns,
        { name: "ns.newDocumentedApi", kind: "method" as const },
      ].sort((a, b) => a.name.localeCompare(b.name)),
    };
    const staleTable = validateCoverage({
      manifest: extraDocumentedEntry,
      usedNs: baseline.usedNs,
      usedRemote: baseline.usedRemote,
      tableText: table,
      readmeText: readme,
      protocolMethods: METHODS,
    });
    expect(staleTable.ok).toBe(false);
    expect(staleTable.errors).toContain(
      "docs/API_COVERAGE.md is stale; run npm run coverage:write",
    );

    const newRemoteDocEntry = validateCoverage({
      manifest,
      usedNs: baseline.usedNs,
      usedRemote: baseline.usedRemote,
      tableText: table,
      readmeText: readme,
      protocolMethods: METHODS,
      researchMethods: [...METHODS, "newRemoteMethod"],
    });
    expect(newRemoteDocEntry.ok).toBe(false);
    expect(newRemoteDocEntry.errors).toContain(
      "research Remote API doc entry newRemoteMethod is missing from docs/api-manifest.json",
    );

    const missingReadmeBlock = validateCoverage({
      manifest,
      usedNs: baseline.usedNs,
      usedRemote: baseline.usedRemote,
      tableText: table,
      readmeText: readme.replace("<!-- api-coverage:start -->", ""),
      protocolMethods: METHODS,
    });
    expect(missingReadmeBlock.ok).toBe(false);
    expect(missingReadmeBlock.errors.join("\n")).toMatch(/feature-matrix block/);
  });
});
