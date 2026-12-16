/** Executor for `BladeburnerDecision`: the only writer to `ns.bladeburner`. */
import type {
  BladeburnerAction,
  BladeburnerDecision,
  BladeburnerExecution,
  BladeburnerExecutionResult,
  BladeburnerWorkerPort,
} from "./types.ts";

export interface BladeburnerExecutionContext {
  readonly log: (line: string) => void;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function executeBladeburner(
  decision: BladeburnerDecision,
  ns: BladeburnerWorkerPort,
  context: BladeburnerExecutionContext,
): BladeburnerExecution {
  const results: BladeburnerExecutionResult[] = [];
  const push = (result: BladeburnerExecutionResult): void => {
    results.push(result);
    context.log(
      `bladeburner: ${result.action} ${result.ok ? "ok" : "refused"} (${result.detail})`,
    );
  };
  for (const action of decision.actions as readonly BladeburnerAction[]) {
    switch (action.type) {
      case "joinDivision": {
        try {
          const ok = ns.bladeburner.joinBladeburnerDivision();
          push({ action: action.type, ok, detail: ok ? action.reason : "joinBladeburnerDivision refused" });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `joinBladeburnerDivision threw: ${messageOf(error)}` });
        }
        break;
      }
      case "startAction": {
        try {
          const ok = ns.bladeburner.startAction(action.actionType, action.name);
          push({ action: action.type, ok, detail: ok ? action.reason : `startAction(${action.actionType}, ${action.name}) refused` });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `startAction threw: ${messageOf(error)}` });
        }
        break;
      }
      case "switchCity": {
        try {
          const ok = ns.bladeburner.switchCity(action.city);
          push({
            action: action.type,
            ok,
            detail: ok ? action.reason : `switchCity(${action.city}) refused`,
          });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `switchCity threw: ${messageOf(error)}` });
        }
        break;
      }
      case "setActionAutolevel": {
        try {
          ns.bladeburner.setActionAutolevel(action.actionType, action.name, action.autoLevel);
          push({ action: action.type, ok: true, detail: action.reason });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `setActionAutolevel threw: ${messageOf(error)}` });
        }
        break;
      }
      case "setTeamSize": {
        try {
          const set = ns.bladeburner.setTeamSize(action.actionType, action.name, action.size);
          push({
            action: action.type,
            ok: set === action.size,
            detail: set === action.size ? action.reason : `setTeamSize returned ${set}, wanted ${action.size}`,
          });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `setTeamSize threw: ${messageOf(error)}` });
        }
        break;
      }
      case "upgradeSkill": {
        try {
          const ok = ns.bladeburner.upgradeSkill(action.skill, action.count);
          push({ action: action.type, ok, detail: ok ? action.reason : `upgradeSkill(${action.skill}) refused` });
        } catch (error) {
          push({ action: action.type, ok: false, detail: `upgradeSkill threw: ${messageOf(error)}` });
        }
        break;
      }
    }
  }
  return { results };
}
