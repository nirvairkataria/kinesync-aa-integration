/**
 * Timers that keep firing while the phone's screen is off, for Android Auto.
 *
 * React Native's setTimeout and setInterval fire on the phone's display
 * frames (JavaTimerManager runs on the Choreographer), and those stop while
 * the screen is off, even with a headless task holding JS open. With a car
 * connected, KineSync still needs its timers then: the delay before fetching
 * lyrics, the Spotify connection heartbeat, retries.
 *
 * So while `active()` (a car is connected), every new timer is also scheduled
 * natively on a plain Android Handler, and whichever fires first runs it, once
 * (intervals: once per tick). Otherwise the timers are React Native's own,
 * untouched. Installed once and never removed, so a timer made while a car
 * was connected can still be cleared after it disconnects.
 */
export type BackupTimerNative = {
  startTimer(id: number, delayMs: number, repeat: boolean): void;
  stopTimer(id: number): void;
};

type TimerGlobals = {
  setTimeout: (handler: (...args: any[]) => void, ms?: number, ...args: any[]) => unknown;
  clearTimeout: (handle: any) => void;
  setInterval: (handler: (...args: any[]) => void, ms?: number, ...args: any[]) => unknown;
  clearInterval: (handle: any) => void;
};

export function installBackupTimers(
  target: TimerGlobals,
  native: BackupTimerNative,
  active: () => boolean,
  now: () => number,
) {
  const original = {
    setTimeout: target.setTimeout,
    clearTimeout: target.clearTimeout,
    setInterval: target.setInterval,
    clearInterval: target.clearInterval,
  };
  let nextId = 1;
  /** Native backup by React Native timer handle, and the run function by native id. */
  const backups = new Map<unknown, number>();
  const runs = new Map<number, () => void>();

  const forget = (handle: unknown) => {
    const id = backups.get(handle);
    if (id === undefined) return;
    backups.delete(handle);
    runs.delete(id);
    native.stopTimer(id);
  };

  target.setTimeout = function setTimeout(handler, ms = 0, ...args) {
    if (typeof handler !== 'function' || !active()) return original.setTimeout(handler, ms, ...args);
    const id = nextId++;
    let done = false;
    let handle: unknown;
    const run = () => {
      if (done) return;
      done = true;
      original.clearTimeout(handle);
      forget(handle);
      handler(...args);
    };
    handle = original.setTimeout(run, ms);
    backups.set(handle, id);
    runs.set(id, run);
    native.startTimer(id, Math.max(0, Number(ms) || 0), false);
    return handle;
  };

  target.setInterval = function setInterval(handler, ms = 0, ...args) {
    if (typeof handler !== 'function' || !active()) return original.setInterval(handler, ms, ...args);
    const id = nextId++;
    const every = Math.max(0, Number(ms) || 0);
    let last = now();
    // Both clocks tick: run on whichever comes first, and skip the other's tick right after it.
    const tick = () => {
      const time = now();
      if (time - last < every * 0.5) return;
      last = time;
      handler(...args);
    };
    const handle = original.setInterval(tick, ms);
    backups.set(handle, id);
    runs.set(id, tick);
    native.startTimer(id, Math.max(16, every), true);
    return handle;
  };

  target.clearTimeout = function clearTimeout(handle) {
    original.clearTimeout(handle);
    forget(handle);
  };

  target.clearInterval = function clearInterval(handle) {
    original.clearInterval(handle);
    forget(handle);
  };

  /** A native backup fired. */
  return (id: number) => runs.get(id)?.();
}
