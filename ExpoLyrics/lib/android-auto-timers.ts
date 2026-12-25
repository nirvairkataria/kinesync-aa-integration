/**
 * Timers that keep firing while the phone's screen is off, for Android Auto.
 *
 * React Native's setTimeout and setInterval fire on the phone's display
 * frames (JavaTimerManager runs on the Choreographer), and those stop while
 * the screen is off, even with a headless task holding JS open. With a car
 * connected, KineSync still needs its timers then: the delay before fetching
 * lyrics, the Spotify connection heartbeat, retries.
 *
 * So while a car is connected (`connected()`), every new timer is tracked,
 * and while the screen is off or KineSync is in the background (`screenOff()`,
 * lib/android-auto.ts) it is also scheduled natively on
 * a plain Android Handler; whichever fires first runs it, once (intervals:
 * once per tick). With the screen on, React Native's timers work, so no native
 * backup is made, and when the screen turns off (`screenTurnedOff()`) the
 * timers still waiting get theirs. Without a car, the timers are React
 * Native's own, untouched. Installed once and never removed, so a timer made
 * while a car was connected can still be cleared after it disconnects.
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

type Tracked = {
  id: number;
  run: () => void;
  /** When a timeout is due (now() time), or the interval's period. */
  due: number;
  every: number | null;
  backed: boolean;
};

export function installBackupTimers(
  target: TimerGlobals,
  native: BackupTimerNative,
  connected: () => boolean,
  screenOff: () => boolean,
  now: () => number,
) {
  const original = {
    setTimeout: target.setTimeout,
    clearTimeout: target.clearTimeout,
    setInterval: target.setInterval,
    clearInterval: target.clearInterval,
  };
  let nextId = 1;
  /** Tracked timers by React Native timer handle, and by native id. */
  const tracked = new Map<unknown, Tracked>();
  const byId = new Map<number, Tracked>();

  const backup = (timer: Tracked) => {
    if (timer.backed) return;
    timer.backed = true;
    if (timer.every !== null) native.startTimer(timer.id, Math.max(16, timer.every), true);
    else native.startTimer(timer.id, Math.max(0, timer.due - now()), false);
  };

  const forget = (handle: unknown) => {
    const timer = tracked.get(handle);
    if (!timer) return;
    tracked.delete(handle);
    byId.delete(timer.id);
    if (timer.backed) native.stopTimer(timer.id);
  };

  const track = (handle: unknown, timer: Tracked) => {
    tracked.set(handle, timer);
    byId.set(timer.id, timer);
    if (screenOff()) backup(timer);
  };

  target.setTimeout = function setTimeout(handler, ms = 0, ...args) {
    if (typeof handler !== 'function' || !connected()) return original.setTimeout(handler, ms, ...args);
    const delay = Math.max(0, Number(ms) || 0);
    let done = false;
    let handle: unknown;
    const run = () => {
      if (done) return;
      done = true;
      original.clearTimeout(handle);
      forget(handle);
      handler(...args);
    };
    handle = original.setTimeout(run, delay);
    track(handle, { id: nextId++, run, due: now() + delay, every: null, backed: false });
    return handle;
  };

  target.setInterval = function setInterval(handler, ms = 0, ...args) {
    if (typeof handler !== 'function' || !connected()) return original.setInterval(handler, ms, ...args);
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
    track(handle, { id: nextId++, run: tick, due: 0, every, backed: false });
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

  return {
    /** A native backup fired. */
    fire: (id: number) => byId.get(id)?.run(),
    /** The screen turned off: the timers still waiting get native backups now. */
    screenTurnedOff: () => tracked.forEach(backup),
  };
}

/** How long another app must stay on the car screen before the phone shows the lyrics, so a quick switch does not flicker. */
export const CAR_HIDDEN_DELAY_MS = 1500;

/**
 * The car screen's comings and goings, as the store's `carShowing`: shown at
 * once, hidden only after CAR_HIDDEN_DELAY_MS. Returns the update and a cleanup.
 */
export function carScreenTracker(set: (showing: boolean) => void, timers: { setTimeout: typeof setTimeout; clearTimeout: typeof clearTimeout } = globalThis) {
  let pending: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => { if (pending !== null) timers.clearTimeout(pending); pending = null; };
  return {
    update(showing: boolean) {
      cancel();
      if (showing) set(true);
      else pending = timers.setTimeout(() => { pending = null; set(false); }, CAR_HIDDEN_DELAY_MS);
    },
    stop: cancel,
  };
}
