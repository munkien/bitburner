/**
 * Grow worker. One action per run: grow the target after the controller's
 * `additionalMsec` delay. No analysis calls live here.
 */
import type { NsPort } from "../../orchestrator/ns.ts";

export async function main(ns: NsPort, target: string, additionalMsec: number = 0): Promise<void> {
  await ns.grow(target, { additionalMsec });
}
