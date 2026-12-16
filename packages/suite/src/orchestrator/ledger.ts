import type {
  DonationRefusalKind,
  DonationRefusalReason,
  DonationRefusalSnapshot,
  Ledger,
  LedgerAugmentation,
  LedgerBitnode,
  LedgerDonationRefusal,
  LedgerMilestone,
} from "./types.ts";
import type { LedgerIo } from "./ns.ts";
import { STATUS_PATH } from "./signal.ts";

export const LEDGER_PATH = "/data/ledger.json";
export const LEDGER_CORRUPT_PATH = "/data/ledger.corrupt.json";
export { STATUS_PATH };
export const LEDGER_VERSION = 1;
export const DEFAULT_BITNODE = "1";

export interface LedgerLoadOptions {
  readonly now: number;
  readonly runId: string;
}

export interface LedgerLoadResult {
  readonly ledger: Ledger;
  readonly corrupt: boolean;
  readonly warnings: readonly string[];
}

export class LedgerBackupError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "LedgerBackupError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isLedgerAugmentation(value: unknown): value is LedgerAugmentation {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.faction === "string" &&
    (value.installedAt === null || typeof value.installedAt === "number") &&
    (value.purchasedAt === undefined || typeof value.purchasedAt === "number")
  );
}

function isLedgerBitnode(value: unknown): value is LedgerBitnode {
  return (
    isRecord(value) &&
    (value.status === "in_progress" || value.status === "complete" || value.status === "failed") &&
    typeof value.startedAt === "number" &&
    (value.completedAt === null || typeof value.completedAt === "number")
  );
}

function isLedgerMilestone(value: unknown): value is LedgerMilestone {
  return isRecord(value) && typeof value.id === "string" && typeof value.at === "number";
}

const REFUSAL_REASONS: readonly DonationRefusalReason[] = [
  "membership",
  "favor",
  "money",
  "unknown",
  "permanent",
  "legacy",
];

function isLedgerDonationRefusal(value: unknown): value is LedgerDonationRefusal {
  if (!isRecord(value)) {
    return false;
  }
  const finite = (key: string): boolean =>
    typeof value[key] === "number" && Number.isFinite(value[key]);
  const reason = value.reason as DonationRefusalReason;
  const validPair =
    (value.kind === "permanent" && reason === "permanent") ||
    (value.kind === "state" && reason !== "permanent" && REFUSAL_REASONS.includes(reason));
  return (
    typeof value.faction === "string" &&
    typeof value.node === "number" &&
    Number.isInteger(value.node) &&
    validPair &&
    finite("at") &&
    finite("favor") &&
    finite("favorRequired") &&
    finite("money") &&
    finite("amount") &&
    typeof value.isMember === "boolean"
  );
}

/** Shape check for a parsed ledger. Unknown extra fields are allowed and preserved. */
export function isLedger(value: unknown): value is Ledger {
  if (!isRecord(value)) {
    return false;
  }
  if (value.version !== LEDGER_VERSION) {
    return false;
  }
  if (typeof value.lastRunId !== "string") {
    return false;
  }
  if (!isRecord(value.bitnodes)) {
    return false;
  }
  if (!Object.values(value.bitnodes).every(isLedgerBitnode)) {
    return false;
  }
  if (!Array.isArray(value.augmentations) || !value.augmentations.every(isLedgerAugmentation)) {
    return false;
  }
  if (!Array.isArray(value.milestones) || !value.milestones.every(isLedgerMilestone)) {
    return false;
  }
  if (
    value.donationRefusals !== undefined &&
    (!Array.isArray(value.donationRefusals) ||
      !value.donationRefusals.every(
        (entry) => typeof entry === "string" || isLedgerDonationRefusal(entry),
      ))
  ) {
    return false;
  }
  return true;
}

export function createLedger(runId: string, now: number): Ledger {
  return {
    version: LEDGER_VERSION,
    bitnodes: {
      [DEFAULT_BITNODE]: { status: "in_progress", startedAt: now, completedAt: null },
    },
    augmentations: [],
    milestones: [],
    lastRunId: runId,
  };
}

const STOCKS_STATE_PATH = "/data/stocks.json";

function stocksStateOwned(ns: LedgerIo): boolean {
  try {
    if (typeof ns.fileExists === "function") {
      return ns.fileExists(STOCKS_STATE_PATH, "home");
    }
    return ns.read(STOCKS_STATE_PATH).trim() !== "";
  } catch {
    return false;
  }
}

function withoutLegacyStocks(ledger: Ledger): Ledger {
  if (!Object.hasOwn(ledger, "stocks")) {
    return ledger;
  }
  const copy = { ...ledger } as Record<string, unknown>;
  delete copy["stocks"];
  return copy as unknown as Ledger;
}

/** Write the whole ledger. Returns false instead of throwing so callers can refuse the action. */
export function persistLedger(ns: LedgerIo, ledger: Ledger): boolean {
  try {
    const candidate =
      Object.hasOwn(ledger, "stocks") && stocksStateOwned(ns)
        ? withoutLegacyStocks(ledger)
        : ledger;
    ns.write(LEDGER_PATH, `${JSON.stringify(candidate, null, 2)}\n`, "w");
    return true;
  } catch {
    return false;
  }
}

/** Alias for the harness contract's `ledger.persist()` name. */
export const persist = persistLedger;

/**
 * Load the durable ledger. A missing file is created. A corrupt ledger is
 * copied to `/data/ledger.corrupt.json` before a fresh one is written; if that
 * backup cannot be written the original is left alone and the load fails.
 */
export function loadLedger(ns: LedgerIo, options: LedgerLoadOptions): LedgerLoadResult {
  const raw = ns.read(LEDGER_PATH);
  if (raw.trim() === "") {
    const ledger = createLedger(options.runId, options.now);
    const written = persistLedger(ns, ledger);
    return {
      ledger,
      corrupt: false,
      warnings: [written ? "ledger: created" : "ledger: create write failed"],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = undefined;
  }
  if (isLedger(parsed)) {
    if (Object.hasOwn(parsed, "stocks") && stocksStateOwned(ns)) {
      const cleaned = withoutLegacyStocks(parsed);
      persistLedger(ns, cleaned);
      return { ledger: cleaned, corrupt: false, warnings: [] };
    }
    return { ledger: parsed, corrupt: false, warnings: [] };
  }

  let backedUp = false;
  try {
    ns.write(LEDGER_CORRUPT_PATH, raw, "w");
    backedUp = true;
  } catch {
    backedUp = false;
  }
  if (!backedUp) {
    throw new LedgerBackupError(
      "ledger: corrupt ledger could not be quarantined; refusing to overwrite it",
    );
  }

  const ledger = createLedger(options.runId, options.now);
  const written = persistLedger(ns, ledger);
  return {
    ledger,
    corrupt: true,
    warnings: [
      `ledger: corrupt ledger quarantined at ${LEDGER_CORRUPT_PATH}`,
      written ? "ledger: recreated" : "ledger: recreate write failed",
    ],
  };
}

/** Return a copy with the current run id, preserving every other field. */
export function withRunId(ledger: Ledger, runId: string): Ledger {
  return { ...ledger, lastRunId: runId };
}

/** Append a milestone once. Repeated ticks are idempotent. */
export function recordMilestone(ledger: Ledger, id: string, at: number): Ledger {
  if (ledger.milestones.some((milestone) => milestone.id === id)) {
    return ledger;
  }
  return { ...ledger, milestones: [...ledger.milestones, { id, at }] };
}

export function hasMilestone(ledger: Ledger, id: string): boolean {
  return ledger.milestones.some((milestone) => milestone.id === id);
}

/** Record a purchase that has not been installed yet. */
export function recordAugmentationPurchase(
  ledger: Ledger,
  name: string,
  faction: string,
  at: number,
): Ledger {
  if (ledger.augmentations.some((aug) => aug.name === name)) {
    return ledger;
  }
  const entry: LedgerAugmentation = {
    name,
    faction,
    installedAt: null,
    purchasedAt: at,
  };
  return { ...ledger, augmentations: [...ledger.augmentations, entry] };
}

/**
 * Mark augmentations as installed. Names already recorded are updated; names
 * discovered only in the game (a crash between purchase and ledger write) are
 * reconciled into the ledger here.
 */
export function recordAugmentationInstall(
  ledger: Ledger,
  names: readonly string[],
  at: number,
): Ledger {
  const unique = [...new Set(names)];
  const existing = new Map(ledger.augmentations.map((aug) => [aug.name, aug]));
  for (const name of unique) {
    if (!existing.has(name)) {
      existing.set(name, { name, faction: "unknown", installedAt: at, purchasedAt: at });
      continue;
    }
    const current = existing.get(name);
    if (current !== undefined) {
      existing.set(name, { ...current, installedAt: at });
    }
  }
  const augmentations = [...existing.values()].sort((a, b) => a.name.localeCompare(b.name));
  return { ...ledger, augmentations, lastInstallAt: at };
}

function donationRefusalKey(faction: string, node: number): string {
  return `${node}:${faction}`;
}

function entryRefusalKey(entry: string | LedgerDonationRefusal): string {
  return typeof entry === "string" ? entry : donationRefusalKey(entry.faction, entry.node);
}

/**
 * Classify why the game refused a donation from the preconditions observed
 * around the call. A missing precondition is state-dependent; a refusal with
 * every known precondition met is a permanent game-rule refusal for the node.
 * When live reads failed the snapshot is uncertain, so it stays retryable and
 * can never permanently disable donation.
 */
export function classifyDonationRefusal(
  snapshot: DonationRefusalSnapshot,
  options: { readonly liveReadsComplete?: boolean } = {},
): {
  readonly kind: DonationRefusalKind;
  readonly reason: DonationRefusalReason;
} {
  if (options.liveReadsComplete === false) {
    return { kind: "state", reason: "unknown" };
  }
  if (!snapshot.isMember) {
    return { kind: "state", reason: "membership" };
  }
  if (snapshot.favor < snapshot.favorRequired) {
    return { kind: "state", reason: "favor" };
  }
  if (snapshot.money < snapshot.amount) {
    return { kind: "state", reason: "money" };
  }
  return { kind: "permanent", reason: "permanent" };
}

export interface DonationRefusalInput extends DonationRefusalSnapshot {
  readonly faction: string;
  readonly node: number;
  readonly at: number;
  readonly liveReadsComplete?: boolean;
  /** Explicit local classification when the pre-call live gate knew the blocker. */
  readonly classification?: {
    readonly kind: DonationRefusalKind;
    readonly reason: DonationRefusalReason;
  };
}

/** Record or refresh a refused donation for this faction on this BitNode. */
export function recordDonationRefusal(ledger: Ledger, input: DonationRefusalInput): Ledger {
  const key = donationRefusalKey(input.faction, input.node);
  const classification =
    input.classification ??
    classifyDonationRefusal(input, {
      ...(input.liveReadsComplete === undefined
        ? {}
        : { liveReadsComplete: input.liveReadsComplete }),
    });
  const entry: LedgerDonationRefusal = {
    faction: input.faction,
    node: input.node,
    kind: classification.kind,
    reason: classification.reason,
    at: input.at,
    isMember: input.isMember,
    favor: input.favor,
    favorRequired: input.favorRequired,
    money: input.money,
    amount: input.amount,
  };
  const current = (ledger.donationRefusals ?? []).filter(
    (candidate) => entryRefusalKey(candidate) !== key,
  );
  return {
    ...ledger,
    donationRefusals: [...current, entry].sort((a, b) =>
      entryRefusalKey(a).localeCompare(entryRefusalKey(b)),
    ),
  };
}

/** Remove a remembered refusal after a donation succeeds. */
export function clearDonationRefusal(ledger: Ledger, faction: string, node: number): Ledger {
  const key = donationRefusalKey(faction, node);
  const current = ledger.donationRefusals ?? [];
  const next = current.filter((entry) => entryRefusalKey(entry) !== key);
  if (next.length === current.length) {
    return ledger;
  }
  return { ...ledger, donationRefusals: next };
}

/**
 * The remembered refusal for this faction/BitNode, if any. Legacy string
 * entries are returned as retryable state refusals so an old ledger cannot
 * permanently disable donation.
 */
export function donationRefusalFor(
  ledger: Ledger,
  faction: string,
  node: number,
): LedgerDonationRefusal | undefined {
  const key = donationRefusalKey(faction, node);
  const raw = (ledger.donationRefusals ?? []).find((entry) => entryRefusalKey(entry) === key);
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw === "string") {
    return {
      faction,
      node,
      kind: "state",
      reason: "legacy",
      at: 0,
      isMember: false,
      favor: 0,
      favorRequired: 0,
      money: 0,
      amount: 0,
    };
  }
  return raw;
}

/** True when an earlier donation to this faction on this BitNode was refused. */
export function isDonationRefused(ledger: Ledger, faction: string, node: number): boolean {
  return donationRefusalFor(ledger, faction, node) !== undefined;
}

/** Purchases belonging to the current install cycle (cap accounting). */
export function currentCyclePurchases(ledger: Ledger): readonly LedgerAugmentation[] {
  const cycleStart = ledger.lastInstallAt ?? 0;
  return ledger.augmentations.filter((aug) => {
    if (aug.installedAt === null) {
      return true;
    }
    if (aug.purchasedAt === undefined) {
      return false;
    }
    return aug.purchasedAt > cycleStart;
  });
}

export function isInstalled(ledger: Ledger, name: string): boolean {
  return ledger.augmentations.some((aug) => aug.name === name && aug.installedAt !== null);
}

export function markBitnodeComplete(ledger: Ledger, bitnode: string, at: number): Ledger {
  const current = ledger.bitnodes[bitnode];
  const completed: LedgerBitnode = {
    status: "complete",
    startedAt: current?.startedAt ?? at,
    completedAt: at,
  };
  return {
    ...ledger,
    bitnodes: { ...ledger.bitnodes, [bitnode]: completed },
  };
}

export function isBitnodeComplete(ledger: Ledger, bitnode: string = DEFAULT_BITNODE): boolean {
  return ledger.bitnodes[bitnode]?.status === "complete";
}
