export const INPUT_DELAY_MS = 500;

interface QueuedInputEntry<T> {
  item: T;
  ts: number;
}

export class InputBufferSync<T> {
  private readonly onDispatch: (item: T) => void;
  private delayMs: number;
  private readonly tickMs: number;
  private queue: QueuedInputEntry<T>[] = [];
  private headIdx = 0;
  private timerId: ReturnType<typeof setInterval> | null = null;

  constructor(
    onDispatch: (item: T) => void,
    delayMs: number = INPUT_DELAY_MS,
    tickMs: number = 5
  ) {
    this.onDispatch = onDispatch;
    this.delayMs = Math.max(0, Number.isFinite(delayMs) ? delayMs : INPUT_DELAY_MS);
    this.tickMs = Math.max(1, Number.isFinite(tickMs) ? tickMs : 5);
  }

  enqueue(item: T): void {
    if (this.delayMs <= 0) {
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
      if (now - entry.ts < this.delayMs) {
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

  setDelayMs(delayMs: number): void {
    this.delayMs = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
    if (this.delayMs === 0 && this.headIdx < this.queue.length) {
      this.processQueue();
    }
  }

  getDelayMs(): number {
    return this.delayMs;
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
