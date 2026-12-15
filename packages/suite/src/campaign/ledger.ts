/**
 * Campaign ledger helpers (K7): sequence tracking, active-node reconciliation
 * and the all-twelve-complete gate.
 *
 * `ledger.bitnodes` remains the durable source of truth; these helpers only
 * add campaign semantics around it without changing the ledger format.
 */
import {
  markBitnodeComplete,
} from "../orchestrator/ledger.ts";
import type { Ledger, LedgerBitnode } from "../orchestrator/types.ts";
import { CAMPAIGN_SEQUENCE } from "./profiles.ts";

export function campaignNodeKey(node: number | string): string {
  return String(node);
}

/** Ensure a node has an in-progress entry; completed entries are never reset. */
export function ensureCampaignNode(ledger: Ledger, node: number, at: number): Ledger {
  const key = campaignNodeKey(node);
  if (ledger.bitnodes[key] !== undefined) {
    return ledger;
  }
  const entry: LedgerBitnode = { status: "in_progress", startedAt: at, completedAt: null };
  return { ...ledger, bitnodes: { ...ledger.bitnodes, [key]: entry } };
}

/** Next node in the campaign sequence; wraps to the start after the last node. */
export function nextCampaignBitnode(
  node: number,
  sequence: readonly number[] = CAMPAIGN_SEQUENCE,
): number {
  if (sequence.length === 0) {
    return node;
  }
  const index = sequence.indexOf(node);
  if (index < 0) {
    return sequence[0]!;
  }
  return sequence[(index + 1) % sequence.length]!;
}

/** Mark one BitNode complete and open the next campaign node (if any). */
export function completeCampaignBitnode(
  ledger: Ledger,
  node: number,
  at: number,
  sequence: readonly number[] = CAMPAIGN_SEQUENCE,
): Ledger {
  const completed = markBitnodeComplete(ledger, campaignNodeKey(node), at);
  if (sequence.length === 0) {
    return completed;
  }
  const currentIndex = sequence.indexOf(node);
  if (currentIndex < 0 || currentIndex === sequence.length - 1) {
    return completed;
  }
  const next = sequence[currentIndex + 1]!;
  return ensureCampaignNode(completed, next, at);
}

export interface CampaignProgress {
  readonly sequence: readonly number[];
  readonly completed: readonly number[];
  readonly remaining: readonly number[];
  readonly complete: boolean;
}

/** Campaign-wide completion over the configured sequence (default BN1-12). */
export function campaignProgress(
  ledger: Ledger,
  sequence: readonly number[] = CAMPAIGN_SEQUENCE,
): CampaignProgress {
  const completed: number[] = [];
  const remaining: number[] = [];
  for (const node of sequence) {
    if (ledger.bitnodes[campaignNodeKey(node)]?.status === "complete") {
      completed.push(node);
    } else {
      remaining.push(node);
    }
  }
  return { sequence: [...sequence], completed, remaining, complete: remaining.length === 0 };
}

export function isCampaignComplete(
  ledger: Ledger,
  sequence: readonly number[] = CAMPAIGN_SEQUENCE,
): boolean {
  return campaignProgress(ledger, sequence).complete;
}

/** The first unfinished campaign node, or null when all are complete. */
export function currentCampaignNode(
  ledger: Ledger,
  sequence: readonly number[] = CAMPAIGN_SEQUENCE,
): number | null {
  return campaignProgress(ledger, sequence).remaining[0] ?? null;
}
