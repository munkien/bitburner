/**
 * Hack worker. One action per run: hack the target after the controller's
 * `additionalMsec` delay. No analysis calls live here (batch sizing belongs to
 * the controller), so the RAM cost stays a single script's worth.
 *
 * Script arguments arrive in `ns.args`; the game calls `main(ns)` and nothing
 * else. Reading them as function parameters leaves `target` undefined, and
 * hacking with no target defaults to the current server — home — which the game
 * refuses. Hence the explicit guard.
 */
import type { NsPort } from "../../orchestrator/ns.ts";

export function readWorkerArgs(
  args: readonly unknown[],
): { target: string; additionalMsec: number } | null {
  const [target, delay] = args;
  if (typeof target !== "string" || target.length === 0 || target === "home") {
    return null;
  }
  return { target, additionalMsec: typeof delay === "number" ? delay : 0 };
}

export async function main(ns: NsPort): Promise<void> {
  const parsed = readWorkerArgs(ns.args);
  if (parsed === null) {
    ns.tprint(`[hack] refusing to run: bad target ${JSON.stringify(ns.args[0] ?? null)}`);
    return;
  }
  await ns.hack(parsed.target, { additionalMsec: parsed.additionalMsec });
}
