export interface FrameLatencySample {
  workerReadAt: number;
  workerDoneAt: number;
  workerProcessMs: number;
  canvasWaitMs: number;
  renderTotalMs: number;
  drawnAt: number;
  droppedWorkerFrames: number;
  droppedMainFrames: number;
}

export interface LatencyDebugSnapshot {
  enabled: boolean;
  lastInputLabel: string | null;
  lastInputSentAt: number;
  lastPacketDispatchedAt: number;
  lastInputToFrameMs: number;
  estimatedNetworkHostMs: number;
  lastWorkerProcessMs: number;
  lastCanvasWaitMs: number;
  lastRenderTotalMs: number;
  droppedWorkerFramesTotal: number;
  droppedMainFramesTotal: number;
  renderedFramesTotal: number;
}

const STORAGE_KEY = 'ludora_debug_latency';
const MAX_INPUT_CORRELATION_MS = 1500;
const LOG_THROTTLE_MS = 450;

let pendingInputSample = false;
let lastLogAt = 0;

const snapshot: LatencyDebugSnapshot = {
  enabled: false,
  lastInputLabel: null,
  lastInputSentAt: 0,
  lastPacketDispatchedAt: 0,
  lastInputToFrameMs: 0,
  estimatedNetworkHostMs: 0,
  lastWorkerProcessMs: 0,
  lastCanvasWaitMs: 0,
  lastRenderTotalMs: 0,
  droppedWorkerFramesTotal: 0,
  droppedMainFramesTotal: 0,
  renderedFramesTotal: 0,
};

function readInitialFlag(): boolean {
  if (typeof window === 'undefined') return false;
  const g = window as unknown as { __LUDORA_DEBUG_LATENCY__?: boolean };
  if (typeof g.__LUDORA_DEBUG_LATENCY__ === 'boolean') {
    return g.__LUDORA_DEBUG_LATENCY__;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('debugLatency') ?? params.get('debug');
    if (param === '1' || param === 'true') return true;
    if (param === '0' || param === 'false') return false;
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

snapshot.enabled = readInitialFlag();

export function isLatencyDebugEnabled(): boolean {
  if (typeof window !== 'undefined') {
    const g = window as unknown as { __LUDORA_DEBUG_LATENCY__?: boolean };
    if (typeof g.__LUDORA_DEBUG_LATENCY__ === 'boolean') {
      snapshot.enabled = g.__LUDORA_DEBUG_LATENCY__;
    }
  }
  return snapshot.enabled;
}

export function setLatencyDebugEnabled(enabled: boolean): void {
  snapshot.enabled = Boolean(enabled);
  if (typeof window !== 'undefined') {
    (window as unknown as { __LUDORA_DEBUG_LATENCY__?: boolean }).__LUDORA_DEBUG_LATENCY__ =
      snapshot.enabled;
    try {
      if (snapshot.enabled) {
        window.localStorage.setItem(STORAGE_KEY, '1');
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // ignore storage restrictions
    }
  }
}

export function recordInputEvent(label: string): void {
  const now = performance.now();
  snapshot.lastInputLabel = label;
  snapshot.lastInputSentAt = now;
  pendingInputSample = true;
}

export function recordInputPacketDispatched(): void {
  snapshot.lastPacketDispatchedAt = performance.now();
}

export function recordFrameRendered(sample: FrameLatencySample): {
  inputToFrameMs: number;
  estimatedNetworkHostMs: number;
  droppedTotal: number;
} {
  snapshot.renderedFramesTotal += 1;
  snapshot.lastWorkerProcessMs = sample.workerProcessMs;
  snapshot.lastCanvasWaitMs = sample.canvasWaitMs;
  snapshot.lastRenderTotalMs = sample.renderTotalMs;
  snapshot.droppedWorkerFramesTotal += sample.droppedWorkerFrames;
  snapshot.droppedMainFramesTotal += sample.droppedMainFrames;

  let measuredInputToFrame = snapshot.lastInputToFrameMs;
  let measuredNetHost = snapshot.estimatedNetworkHostMs;
  let correlatedNow = false;

  if (pendingInputSample && snapshot.lastInputSentAt > 0) {
    const delta = sample.drawnAt - snapshot.lastInputSentAt;
    if (delta >= 0 && delta <= MAX_INPUT_CORRELATION_MS) {
      measuredInputToFrame = delta;
      measuredNetHost = Math.max(0, delta - sample.renderTotalMs);
      snapshot.lastInputToFrameMs = measuredInputToFrame;
      snapshot.estimatedNetworkHostMs = measuredNetHost;
      correlatedNow = true;
    }
    pendingInputSample = false;
  }

  if (isLatencyDebugEnabled()) {
    const now = sample.drawnAt;
    const hasDrops = sample.droppedWorkerFrames > 0 || sample.droppedMainFrames > 0;
    if ((correlatedNow || hasDrops) && now - lastLogAt >= LOG_THROTTLE_MS) {
      lastLogAt = now;
      console.debug(
        `[LatencyDebug] input=${snapshot.lastInputLabel || '-'} | total=${measuredInputToFrame.toFixed(1)}ms ` +
          `(rede+host~${measuredNetHost.toFixed(1)}ms + browserRender=${sample.renderTotalMs.toFixed(1)}ms ` +
          `[worker=${sample.workerProcessMs.toFixed(1)}ms, canvas=${sample.canvasWaitMs.toFixed(1)}ms]) ` +
          `| drop(worker=${sample.droppedWorkerFrames}, main=${sample.droppedMainFrames})`
      );
    }
  }

  return {
    inputToFrameMs: measuredInputToFrame,
    estimatedNetworkHostMs: measuredNetHost,
    droppedTotal: snapshot.droppedWorkerFramesTotal + snapshot.droppedMainFramesTotal,
  };
}

export function getLatencyDebugSnapshot(): LatencyDebugSnapshot {
  return { ...snapshot, enabled: isLatencyDebugEnabled() };
}

if (typeof window !== 'undefined') {
  (window as unknown as { __ludoraLatencyDebug?: unknown }).__ludoraLatencyDebug = {
    enable: () => setLatencyDebugEnabled(true),
    disable: () => setLatencyDebugEnabled(false),
    isEnabled: () => isLatencyDebugEnabled(),
    getSnapshot: () => getLatencyDebugSnapshot(),
  };
}
