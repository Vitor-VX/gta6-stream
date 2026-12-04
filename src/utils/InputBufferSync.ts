export const INITIAL_DYNAMIC_DELAY_MS = 50;
export const INPUT_DELAY_MS = INITIAL_DYNAMIC_DELAY_MS;
export const DYNAMIC_DELAY_MARGIN_MS = 20;

let sharedDynamicDelayMs = INITIAL_DYNAMIC_DELAY_MS;
const wsPongListeners = new Set<(rttMs: number) => void>();

export function computeNextDynamicDelay(currentDelayMs: number, rttMs: number): number {
  if (!Number.isFinite(rttMs)) return currentDelayMs;
  const safeCurrent = Number.isFinite(currentDelayMs) && currentDelayMs >= 0
    ? currentDelayMs
    : INITIAL_DYNAMIC_DELAY_MS;
  const safeRtt = Math.max(0, rttMs);
  return safeCurrent * 0.9 + (safeRtt + DYNAMIC_DELAY_MARGIN_MS) * 0.1;
}

export function publishWsPongRtt(rttMs: number): number {
  sharedDynamicDelayMs = computeNextDynamicDelay(sharedDynamicDelayMs, rttMs);
  wsPongListeners.forEach((listener) => {
    try {
      listener(rttMs);
    } catch {
      // ignore listener errors
    }
  });
  return sharedDynamicDelayMs;
}

export function getCurrentDynamicDelay(): number {
  return sharedDynamicDelayMs;
}

export function subscribeWsPongRtt(listener: (rttMs: number) => void): () => void {
  wsPongListeners.add(listener);
  return () => {
    wsPongListeners.delete(listener);
  };
}

interface QueuedInputEntry<T> {
  item: T;
  ts: number;
}

export class InputBufferSync<T> {
  private readonly onDispatch: (item: T) => void;
  private dynamicDelay: number;
  private readonly tickMs: number;
  private queue: QueuedInputEntry<T>[] = [];
  private headIdx = 0;
  private timerId: ReturnType<typeof setInterval> | null = null;

  constructor(
    onDispatch: (item: T) => void,
    initialDelayMs: number = INITIAL_DYNAMIC_DELAY_MS,
    tickMs: number = 5
  ) {
    this.onDispatch = onDispatch;
    this.dynamicDelay = Math.max(
      0,
      Number.isFinite(initialDelayMs) ? initialDelayMs : INITIAL_DYNAMIC_DELAY_MS
    );
    this.tickMs = Math.max(1, Number.isFinite(tickMs) ? tickMs : 5);
  }

  enqueue(item: T): void {
    if (this.dynamicDelay <= 0) {
      this.onDispatch(item);
      return;
    }

    this.queue.push({
      item,
      ts: performance.now(),
    });

    if (this.timerId === null) {
      this.timerId = setInterval(this.processQueue, this.tickMs);
    }
  }

  private readonly processQueue = (): void => {
    const now = performance.now();

    while (this.headIdx < this.queue.length) {
      const entry = this.queue[this.headIdx];
      if (now - entry.ts < this.dynamicDelay) {
        break;
      }
      this.headIdx += 1;
      try {
        this.onDispatch(entry.item);
      } catch {
        // Keep dispatching remaining queued inputs if a single handler fails
      }
    }

    if (this.headIdx >= this.queue.length) {
      this.queue.length = 0;
      this.headIdx = 0;
      if (this.timerId !== null) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    } else if (this.headIdx >= 128 && this.headIdx * 2 >= this.queue.length) {
      this.queue = this.queue.slice(this.headIdx);
      this.headIdx = 0;
    }
  };

  updateDynamicDelay(rttMs: number): number {
    this.dynamicDelay = computeNextDynamicDelay(this.dynamicDelay, rttMs);
    if (this.dynamicDelay <= 0 && this.headIdx < this.queue.length) {
      this.processQueue();
    }
    return this.dynamicDelay;
  }

  getDynamicDelay(): number {
    return this.dynamicDelay;
  }

  setDelayMs(delayMs: number): void {
    this.dynamicDelay = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
    if (this.dynamicDelay === 0 && this.headIdx < this.queue.length) {
      this.processQueue();
    }
  }

  getDelayMs(): number {
    return this.dynamicDelay;
  }

  getPendingCount(): number {
    return Math.max(0, this.queue.length - this.headIdx);
  }

  clear(): void {
    this.queue.length = 0;
    this.headIdx = 0;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  destroy(): void {
    this.clear();
  }
}
