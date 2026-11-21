/**
 * Weaken worker. One action per run: weaken the target after the controller's
 * `additionalMsec` delay. No analysis calls live here.
 *
 * Script arguments arrive in `ns.args`; the game calls `main(ns)` only.
 */
import type { NsPort } from "../../orchestrator/ns.ts";
import { readWorkerArgs } from "./hack.ts";

export async function main(ns: NsPort): Promise<void> {
  const parsed = readWorkerArgs(ns.args);
  if (parsed === null) {
    ns.tprint(`[weaken] refusing to run: bad target ${JSON.stringify(ns.args[0] ?? null)}`);
    return;
  }
  await ns.weaken(parsed.target, { additionalMsec: parsed.additionalMsec });
}
