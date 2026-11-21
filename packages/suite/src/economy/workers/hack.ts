/**
 * Hack worker. One action per run: hack the target after the controller's
 * `additionalMsec` delay. No analysis calls live here (batch sizing belongs to
 * the controller), so the RAM cost stays a single script's worth.
 */
import type { NsPort } from "../../orchestrator/ns.ts";

export async function main(ns: NsPort, target: string, additionalMsec: number = 0): Promise<void> {
  await ns.hack(target, { additionalMsec });
}
