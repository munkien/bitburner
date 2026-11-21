import { N } from "./numbers.ts";

export interface Clock {
  /** Current simulated time in milliseconds. */
  now(): number;
  /** Runs `fn` once `delayMs` of simulated time has passed. Returns a timer id. */
  schedule(delayMs: number, fn: () => void): number;
  /** Cancels a pending timer; returns whether it was still pending. */
  cancel(id: number): boolean;
  /** Number of timers not yet fired. */
  pending(): number;
  /**
   * Moves time forward by `ms`, firing every due timer in time order (ties in
   * scheduling order). Timers scheduled by a firing timer fire too if they fall
   * inside the window. Awaits a macrotask between timers so promise
   * continuations (e.g. an awaited `ns.sleep`) run before the next timer.
   */
  advance(ms: number): Promise<void>;
}

interface Timer {
  id: number;
  at: number;
  fn: () => void;
}

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export function createClock(startMs: number = N.zero): Clock {
  let time = startMs;
  let nextId = N.one;
  const timers: Timer[] = [];

  const takeNext = (limit: number): Timer | undefined => {
    let best: Timer | undefined;
    for (const timer of timers) {
      if (timer.at > limit) {
        continue;
      }
      if (!best || timer.at < best.at || (timer.at === best.at && timer.id < best.id)) {
        best = timer;
      }
    }
    if (best) {
      timers.splice(timers.indexOf(best), N.one);
    }
    return best;
  };

  return {
    now: () => time,
    schedule(delayMs, fn) {
      if (!Number.isFinite(delayMs) || delayMs < N.zero) {
        throw new RangeError(`Clock.schedule: invalid delay ${String(delayMs)}`);
      }
      const id = nextId++;
      timers.push({ id, at: time + delayMs, fn });
      return id;
    },
    cancel(id) {
      const index = timers.findIndex((timer) => timer.id === id);
      if (index < N.zero) {
        return false;
      }
      timers.splice(index, N.one);
      return true;
    },
    pending: () => timers.length,
    async advance(ms) {
      if (!Number.isFinite(ms) || ms < N.zero) {
        throw new RangeError(`Clock.advance: invalid duration ${String(ms)}`);
      }
      const target = time + ms;
      for (let timer = takeNext(target); timer; timer = takeNext(target)) {
        time = timer.at;
        timer.fn();
        await flush();
      }
      time = target;
    },
  };
}
