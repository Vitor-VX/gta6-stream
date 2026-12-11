import {
  fetchControlIceServersWithSource,
  getControlToken,
  getUserToken,
  hasTurnIceServer,
  normalizeIceServers,
  sendControlIceCandidate,
} from './api';
import { GamepadManager } from './GamepadManager';
import { recordInputEvent, recordInputPacketDispatched } from './latencyDebug';

export const INPUT_POLL_INTERVAL_MS = 8; // 125Hz
export const INPUT_PACKET_BYTES = 16;
const RIGHT_STICK_LOOK_SENSITIVITY = 14;
const STICK_DEADZONE = 0.02;
const MAX_BUFFERED_AMOUNT_BYTES = 32768;

// Byte 4 (keys uint8, bits 0..7): movimentação WASD + ações principais sem colisão
export const KEY_BIT_INDEX: Record<string, number> = {
  KeyW: 0,
  KeyA: 1,
  KeyS: 2,
  KeyD: 3,
  ShiftLeft: 4,
  ShiftRight: 4,
  Space: 5,
  KeyC: 6,
  ControlLeft: 6,
  ControlRight: 6,
  KeyR: 7,
};

// Mapeamento DualSense -> Byte 4 (keys)
export const PAD_TO_KEY_BIT: Record<string, number> = {
  L3: 4,
  Cross: 5,
  Circle: 6,
  Square: 7,
};

// Byte 9 (mouseButtons uint8, bits 0..2): botões do mouse + gatilhos DualSense R2/L2
export const MOUSE_BUTTON_BIT_INDEX: Record<'left' | 'right' | 'middle', number> = {
  left: 0,
  right: 1,
  middle: 2,
};

// No mobile, R2/L2 disparam mouseButtons (0/1) E padButtons (4/2) para compatibilidade total
export const PAD_TO_MOUSE_BIT: Record<string, number> = {
  R2: 0,
  L2: 1,
};

// Bytes 14-15 (padButtons uint16 LE, bits 0..15): ações extras e DualSense dedicados
export const KEY_TO_PAD_BIT: Record<string, number> = {
  KeyF: 0, // Triangle
  Digit1: 1, // R1
  Numpad1: 1, // R1 (numpad alias)
  Digit2: 3, // L1
  Numpad2: 3, // L1 (numpad alias)
  ArrowUp: 5, // DpadUp
  ArrowDown: 6, // DpadDown
  ArrowLeft: 7, // DpadLeft
  ArrowRight: 8, // DpadRight
  KeyE: 9, // Auxiliar E (sem conflito com KeyR)
  KeyQ: 13, // Auxiliar Q (sem conflito)
};

export const PAD_TO_BUTTON_BIT: Record<string, number> = {
  Triangle: 0,
  R1: 1,
  L2: 2,
  L1: 3,
  R2: 4,
  DpadUp: 5,
  DpadDown: 6,
  DpadLeft: 7,
  DpadRight: 8,
  Share: 10,
  Options: 11,
  R3: 12,
};

export interface InputChannelGamepadState {
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
  buttons: number;
}

export interface InputChannelState {
  seq: number;
  ack: number;
  keys: number;
  mouseX: number;
  mouseY: number;
  mouseButtons: number;
  gamepad: InputChannelGamepadState;
}

export type InputConnectionPhase = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface InputDiagnosticsSnapshot {
  connectionState: RTCPeerConnectionState | 'new';
  iceConnectionState: RTCIceConnectionState | 'new';
  iceGatheringState: RTCIceGatheringState | 'new';
  inputChannelState: RTCDataChannelState | 'closed';
  mouseChannelState: RTCDataChannelState | 'closed';
  iceServersCount: number;
  hasTurnServer: boolean;
  iceSource: 'api' | 'offer' | 'stun_fallback';
  sentCandidates: number;
  routeType: 'direct' | 'relay' | 'unknown';
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  selectedPairSummary: string | null;
  lastError: string | null;
  updatedAt: number;
}

export interface InputTelemetryAckInfo {
  pongRttMs?: number;
  inputRttMs?: number;
  bridgeMs?: number;
  dcMs?: number;
  ackSeq?: number;
}

export interface InputDataChannelOptions {
  offerUrl?: string;
  candidateUrl?: string;
  requireControlAuth?: boolean;
  onPhaseChange?: (phase: InputConnectionPhase) => void;
  onDiagnosticsChange?: (patch: Partial<InputDiagnosticsSnapshot>) => void;
  onAck?: (ackSeq: number) => void;
  onTelemetryAck?: (info: InputTelemetryAckInfo) => void;
  onPhysicalGamepadConnectionChange?: (connectedCount: number) => void;
  onPhysicalInputVisual?: (
    event:
      | { kind: 'pad'; button: string; pressed: boolean }
      | { kind: 'stick'; stick: 'left' | 'right'; x: number; y: number }
  ) => void;
}

// Global continuous input state & last server ACK tracker
export const currentState: InputChannelState = {
  seq: 0,
  ack: 0,
  keys: 0,
  mouseX: 0,
  mouseY: 0,
  mouseButtons: 0,
  gamepad: {
    leftX: 0,
    leftY: 0,
    rightX: 0,
    rightY: 0,
    buttons: 0,
  },
};

export let lastAckReceived = 0;

function sanitizeSdp(sdp: string): string {
  return (
    sdp
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => !line.trim().startsWith('a=max-message-size:'))
      .join('\n')
      .trim() + '\n'
  );
}

function clampInt16(value: number): number {
  if (value > 32767) return 32767;
  if (value < -32768) return -32768;
  return value | 0;
}

function clampInt8(value: number): number {
  if (value > 127) return 127;
  if (value < -127) return -127;
  return value | 0;
}

function sanitizeStickAxis(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(-1, Math.min(1, value));
  if (Math.abs(clamped) < STICK_DEADZONE) return 0;
  return clamped === 0 ? 0 : clamped;
}

export class InputDataChannel {
  private readonly options: InputDataChannelOptions;
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private worker: Worker | null = null;
  private fallbackTimer: number | null = null;

  private active = false;
  private connecting = false;
  private connectSeq = 0;
  private reconnectTimer: number | null = null;
  private disconnectGraceTimer: number | null = null;
  private connectingWatchdogTimer: number | null = null;
  private lastOfferAt = 0;
  private consecutiveFailures = 0;
  private lastLoggedRoute: string | null = null;
  private offerIceServersCache: RTCIceServer[] = [];

  private heldKeyCodes = new Set<string>();
  private heldMouseButtons = new Set<'left' | 'middle' | 'right'>();
  private heldPadButtons = new Set<string>();
  private heldPhysicalPadButtons = new Set<string>();
  private virtualSticks = { leftX: 0, leftY: 0, rightX: 0, rightY: 0 };
  private physicalSticks = { leftX: 0, leftY: 0, rightX: 0, rightY: 0 };
  private physicalGamepadEnabled = false;
  private readonly gamepadManager: GamepadManager;

  private queuedDeltaX = 0;
  private queuedDeltaY = 0;
  private deltaFlushScheduled = false;

  constructor(options: InputDataChannelOptions = {}) {
    this.options = options;
    this.gamepadManager = new GamepadManager({
      onPadButton: (buttonName, pressed) => {
        this.setPadButton(buttonName, pressed, 'physical');
        this.options.onPhysicalInputVisual?.({ kind: 'pad', button: buttonName, pressed });
      },
      onStick: (stick, x, y) => {
        this.setStick(stick, x, y, 'physical');
        this.options.onPhysicalInputVisual?.({ kind: 'stick', stick, x, y });
      },
      onConnectionChange: (count) => {
        this.options.onPhysicalGamepadConnectionChange?.(count);
      },
    });
  }

  setPhysicalGamepadEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.physicalGamepadEnabled === next) return;
    this.physicalGamepadEnabled = next;
    if (next) {
      this.heldPadButtons.clear();
      this.virtualSticks.leftX = 0;
      this.virtualSticks.leftY = 0;
      this.virtualSticks.rightX = 0;
      this.virtualSticks.rightY = 0;
      this.syncWorkerMasks();
      this.setStick('left', 0, 0, 'virtual');
      this.setStick('right', 0, 0, 'virtual');
      if (this.active) {
        this.gamepadManager.start();
      }
    } else {
      this.gamepadManager.stop();
      this.heldPhysicalPadButtons.clear();
      this.physicalSticks.leftX = 0;
      this.physicalSticks.leftY = 0;
      this.physicalSticks.rightX = 0;
      this.physicalSticks.rightY = 0;
      this.syncWorkerMasks();
      this.setStick('left', this.virtualSticks.leftX, this.virtualSticks.leftY, 'virtual');
      this.setStick('right', this.virtualSticks.rightX, this.virtualSticks.rightY, 'virtual');
      this.options.onPhysicalGamepadConnectionChange?.(0);
    }
  }

  getLastAckReceived(): number {
    return lastAckReceived;
  }

  getChannelState(): RTCDataChannelState | 'closed' {
    return this.channel?.readyState ?? 'closed';
  }

  isOpen(): boolean {
    return this.channel?.readyState === 'open';
  }

  private focusListenersBound = false;

  private handleWindowBlur = (): void => {
    this.releaseAll();
  };

  private handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.releaseAll();
    }
  };

  private bindFocusSafetyListeners(): void {
    if (this.focusListenersBound || typeof window === 'undefined') return;
    this.focusListenersBound = true;
    window.addEventListener('blur', this.handleWindowBlur);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  private unbindFocusSafetyListeners(): void {
    if (!this.focusListenersBound || typeof window === 'undefined') return;
    this.focusListenersBound = false;
    window.removeEventListener('blur', this.handleWindowBlur);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
  }

  private recomputeMasks(): void {
    let keysMask = 0;
    let padMask = 0;

    for (const code of this.heldKeyCodes) {
      const bit = KEY_BIT_INDEX[code];
      if (bit !== undefined) keysMask |= 1 << bit;
      const padBit = KEY_TO_PAD_BIT[code];
      if (padBit !== undefined) padMask |= 1 << padBit;
    }

    let mouseMask = 0;
    for (const btn of this.heldMouseButtons) {
      const bit = MOUSE_BUTTON_BIT_INDEX[btn];
      if (bit !== undefined) mouseMask |= 1 << bit;
    }

    for (const padBtn of this.heldPadButtons) {
      const kBit = PAD_TO_KEY_BIT[padBtn];
      if (kBit !== undefined) keysMask |= 1 << kBit;
      const mBit = PAD_TO_MOUSE_BIT[padBtn];
      if (mBit !== undefined) mouseMask |= 1 << mBit;
      const bBit = PAD_TO_BUTTON_BIT[padBtn];
      if (bBit !== undefined) padMask |= 1 << bBit;
    }

    for (const padBtn of this.heldPhysicalPadButtons) {
      const kBit = PAD_TO_KEY_BIT[padBtn];
      if (kBit !== undefined) keysMask |= 1 << kBit;
      const mBit = PAD_TO_MOUSE_BIT[padBtn];
      if (mBit !== undefined) mouseMask |= 1 << mBit;
      const bBit = PAD_TO_BUTTON_BIT[padBtn];
      if (bBit !== undefined) padMask |= 1 << bBit;
    }

    currentState.keys = keysMask & 0xff;
    currentState.mouseButtons = mouseMask & 0xff;
    currentState.gamepad.buttons = padMask & 0xffff;
  }

  private syncWorkerMasks(): void {
    this.recomputeMasks();
    if (this.worker) {
      this.worker.postMessage({ type: 'keys', keys: currentState.keys });
      this.worker.postMessage({ type: 'mouse_buttons', mouseButtons: currentState.mouseButtons });
      this.worker.postMessage({ type: 'pad_buttons', buttons: currentState.gamepad.buttons });
    }
  }

  setKeyHeld(code: string, pressed: boolean): void {
    if (!this.active) return;
    if (pressed) {
      if (this.heldKeyCodes.has(code)) return;
      this.heldKeyCodes.add(code);
      recordInputEvent(`key:${code}`);
    } else {
      if (!this.heldKeyCodes.delete(code)) return;
    }
    this.syncWorkerMasks();
  }

  setMouseButtonHeld(button: 'left' | 'middle' | 'right', pressed: boolean): void {
    if (!this.active) return;
    if (pressed) {
      if (this.heldMouseButtons.has(button)) return;
      this.heldMouseButtons.add(button);
      recordInputEvent(`mouse:${button}`);
    } else {
      if (!this.heldMouseButtons.delete(button)) return;
    }
    this.syncWorkerMasks();
  }

  addMouseDelta(dx: number, dy: number): void {
    if (!this.active) return;
    const ndx = Number(dx);
    const ndy = Number(dy);
    if (!Number.isFinite(ndx) || !Number.isFinite(ndy)) return;

    if (!this.worker) {
      currentState.mouseX += ndx;
      currentState.mouseY += ndy;
      return;
    }

    this.queuedDeltaX += ndx;
    this.queuedDeltaY += ndy;
    if (!this.deltaFlushScheduled) {
      this.deltaFlushScheduled = true;
      queueMicrotask(() => {
        this.deltaFlushScheduled = false;
        const sendDx = this.queuedDeltaX;
        const sendDy = this.queuedDeltaY;
        this.queuedDeltaX = 0;
        this.queuedDeltaY = 0;
        if (sendDx !== 0 || sendDy !== 0) {
          this.worker?.postMessage({ type: 'mouse_delta', dx: sendDx, dy: sendDy });
        }
      });
    }
  }

  setPadButton(
    buttonName: string,
    pressed: boolean,
    source: 'virtual' | 'physical' = 'virtual'
  ): void {
    if (!buttonName) return;
    if (!this.active && pressed) return;
    const targetSet =
      source === 'physical' ? this.heldPhysicalPadButtons : this.heldPadButtons;
    if (pressed) {
      if (targetSet.has(buttonName)) return;
      targetSet.add(buttonName);
      recordInputEvent(`pad:${buttonName}`);
    } else {
      if (!targetSet.delete(buttonName)) return;
    }
    this.syncWorkerMasks();
  }

  setStick(
    stick: 'left' | 'right',
    x: number,
    y: number,
    source: 'virtual' | 'physical' = 'virtual'
  ): void {
    const cx = sanitizeStickAxis(x);
    const cy = sanitizeStickAxis(y);
    if (!this.active && (cx !== 0 || cy !== 0)) return;

    const slot = source === 'physical' ? this.physicalSticks : this.virtualSticks;
    if (stick === 'right') {
      slot.rightX = cx;
      slot.rightY = cy;
    } else {
      slot.leftX = cx;
      slot.leftY = cy;
    }

    const physX = stick === 'right' ? this.physicalSticks.rightX : this.physicalSticks.leftX;
    const physY = stick === 'right' ? this.physicalSticks.rightY : this.physicalSticks.leftY;
    const virtX = stick === 'right' ? this.virtualSticks.rightX : this.virtualSticks.leftX;
    const virtY = stick === 'right' ? this.virtualSticks.rightY : this.virtualSticks.leftY;

    const physicalActive = physX !== 0 || physY !== 0;
    const nextX = physicalActive ? physX : virtX;
    const nextY = physicalActive ? physY : virtY;

    const prevX = stick === 'right' ? currentState.gamepad.rightX : currentState.gamepad.leftX;
    const prevY = stick === 'right' ? currentState.gamepad.rightY : currentState.gamepad.leftY;
    const wasActive = prevX !== 0 || prevY !== 0;
    const changed = nextX !== prevX || nextY !== prevY;
    const isActiveNow = nextX !== 0 || nextY !== 0;

    if (!wasActive && isActiveNow) {
      recordInputEvent(`stick:${stick}`);
    }

    if (stick === 'right') {
      currentState.gamepad.rightX = nextX;
      currentState.gamepad.rightY = nextY;
    } else {
      currentState.gamepad.leftX = nextX;
      currentState.gamepad.leftY = nextY;
    }

    if (this.worker) {
      if (changed || (nextX === 0 && nextY === 0)) {
        this.worker.postMessage({ type: 'stick', stick, x: nextX, y: nextY });
      }
    } else if (this.fallbackTimer !== null && wasActive && nextX === 0 && nextY === 0) {
      this.emitFallbackPacket();
    }
  }

  releaseAll(): void {
    this.heldKeyCodes.clear();
    this.heldMouseButtons.clear();
    this.heldPadButtons.clear();
    this.heldPhysicalPadButtons.clear();
    this.virtualSticks.leftX = 0;
    this.virtualSticks.leftY = 0;
    this.virtualSticks.rightX = 0;
    this.virtualSticks.rightY = 0;
    this.physicalSticks.leftX = 0;
    this.physicalSticks.leftY = 0;
    this.physicalSticks.rightX = 0;
    this.physicalSticks.rightY = 0;
    this.gamepadManager.resetState();
    this.queuedDeltaX = 0;
    this.queuedDeltaY = 0;

    currentState.keys = 0;
    currentState.mouseX = 0;
    currentState.mouseY = 0;
    currentState.mouseButtons = 0;
    currentState.gamepad.leftX = 0;
    currentState.gamepad.leftY = 0;
    currentState.gamepad.rightX = 0;
    currentState.gamepad.rightY = 0;
    currentState.gamepad.buttons = 0;

    if (this.worker) {
      this.worker.postMessage({ type: 'release_all' });
    } else if (this.fallbackTimer !== null) {
      this.emitFallbackPacket();
    }
  }

  sendTelemetryPing(): void {
    const ch = this.channel;
    if (!ch || ch.readyState !== 'open') return;
    const now = performance.now();
    try {
      ch.send(JSON.stringify({ type: 'ping', ts: now, clientTs: now }));
    } catch {
      // ignore
    }
  }

  private sendBinaryBuffer(buffer: ArrayBuffer, seq?: number): void {
    const ch = this.channel;
    if (!ch || ch.readyState !== 'open') return;
    if (ch.bufferedAmount > MAX_BUFFERED_AMOUNT_BYTES) return;
    if (typeof seq === 'number') {
      currentState.seq = seq & 0xffff;
    }
    try {
      ch.send(buffer);
      recordInputPacketDispatched();
    } catch {
      // ignore transient channel send error
    }
  }

  private emitFallbackPacket = (): void => {
    const rx = currentState.gamepad.rightX;
    const ry = currentState.gamepad.rightY;
    if (Math.abs(rx) >= STICK_DEADZONE || Math.abs(ry) >= STICK_DEADZONE) {
      currentState.mouseX += rx * RIGHT_STICK_LOOK_SENSITIVITY;
      currentState.mouseY += ry * RIGHT_STICK_LOOK_SENSITIVITY;
    }

    const rawDx = Math.trunc(currentState.mouseX);
    const rawDy = Math.trunc(currentState.mouseY);
    if (rawDx !== 0) currentState.mouseX -= rawDx;
    if (rawDy !== 0) currentState.mouseY -= rawDy;

    const dx = clampInt16(rawDx);
    const dy = clampInt16(rawDy);

    currentState.seq = (currentState.seq + 1) & 0xffff;

    const buffer = new ArrayBuffer(INPUT_PACKET_BYTES);
    const view = new DataView(buffer);
    view.setUint16(0, currentState.seq, true);
    view.setUint16(2, currentState.ack & 0xffff, true);
    view.setUint8(4, currentState.keys & 0xff);
    view.setInt16(5, dx, true);
    view.setInt16(7, dy, true);
    view.setUint8(9, currentState.mouseButtons & 0xff);
    view.setInt8(10, clampInt8(Math.round(currentState.gamepad.leftX * 127)));
    view.setInt8(11, 0);
    view.setInt8(12, clampInt8(Math.round(currentState.gamepad.leftY * 127)));
    view.setInt8(13, 0);
    view.setUint16(14, currentState.gamepad.buttons & 0xffff, true);

    this.sendBinaryBuffer(buffer, currentState.seq);
  };

  private startPollingLoop(): void {
    this.stopPollingLoop();
    if (this.physicalGamepadEnabled) {
      this.gamepadManager.start();
    }

    if (typeof Worker !== 'undefined') {
      try {
        const worker = new Worker(new URL('./input-worker.js', import.meta.url));
        this.worker = worker;

        worker.onmessage = (event: MessageEvent) => {
          if (this.worker !== worker) return;
          const msg = event.data as { type?: string; seq?: number; buffer?: ArrayBuffer } | null;
          if (msg?.type === 'packet' && msg.buffer instanceof ArrayBuffer) {
            this.sendBinaryBuffer(msg.buffer, msg.seq);
          }
        };

        worker.onerror = () => {
          if (this.worker !== worker) return;
          this.stopPollingLoop();
          if (this.physicalGamepadEnabled) {
            this.gamepadManager.start();
          }
          currentState.mouseX = 0;
          currentState.mouseY = 0;
          this.fallbackTimer = window.setInterval(this.emitFallbackPacket, INPUT_POLL_INTERVAL_MS);
        };

        worker.postMessage({ type: 'ack', ack: currentState.ack });
        // Keep the 16-bit packet sequence monotonic when a polling worker is restarted.
        worker.postMessage({ type: 'seq', seq: currentState.seq });
        worker.postMessage({ type: 'keys', keys: currentState.keys });
        worker.postMessage({ type: 'mouse_buttons', mouseButtons: currentState.mouseButtons });
        worker.postMessage({ type: 'pad_buttons', buttons: currentState.gamepad.buttons });
        worker.postMessage({ type: 'stick', stick: 'left', x: currentState.gamepad.leftX, y: currentState.gamepad.leftY });
        worker.postMessage({ type: 'stick', stick: 'right', x: currentState.gamepad.rightX, y: currentState.gamepad.rightY });
        worker.postMessage({ type: 'start' });
        return;
      } catch {
        this.worker = null;
      }
    }

    currentState.mouseX = 0;
    currentState.mouseY = 0;
    this.fallbackTimer = window.setInterval(this.emitFallbackPacket, INPUT_POLL_INTERVAL_MS);
  }

  private stopPollingLoop(): void {
    this.gamepadManager.stop();
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'stop' });
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
    if (this.fallbackTimer !== null) {
      window.clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
  }

  private handleChannelMessage = (event: MessageEvent): void => {
    const raw = event.data;

    if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
      const view =
        raw instanceof ArrayBuffer
          ? new DataView(raw)
          : new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

      if (view.byteLength >= 2) {
        // Check if binary payload happens to be UTF-8 JSON ('{')
        if (view.getUint8(0) === 0x7b) {
          try {
            const text = new TextDecoder().decode(view);
            this.processJsonMessage(text);
            return;
          } catch {
            // fall through to binary ACK parsing
          }
        }
        const ackVal = view.byteLength >= 4 ? view.getUint16(2, true) : view.getUint16(0, true);
        this.recordAck(ackVal);
      }
      return;
    }

    if (typeof raw === 'string') {
      this.processJsonMessage(raw);
    }
  };

  private recordAck(ackSeq: number): void {
    const normalized = ackSeq & 0xffff;
    lastAckReceived = normalized;
    currentState.ack = normalized;
    this.worker?.postMessage({ type: 'ack', ack: normalized });
    this.options.onAck?.(normalized);
  }

  private processJsonMessage(rawText: string): void {
    try {
      const msg = JSON.parse(rawText) as Record<string, unknown>;
      if (typeof msg.ack === 'number') {
        this.recordAck(msg.ack);
      } else if (msg.type === 'ack' && typeof msg.seq === 'number') {
        this.recordAck(msg.seq);
      }

      const refTs =
        typeof msg.clientTs === 'number'
          ? msg.clientTs
          : typeof msg.ts === 'number'
            ? msg.ts
            : null;
      if (refTs === null) return;

      const rtt = Math.max(0, performance.now() - refTs);
      if (msg.type === 'pong') {
        this.options.onTelemetryAck?.({ pongRttMs: rtt });
      } else if (msg.type === 'input_ack' || msg.type === 'ack') {
        this.options.onTelemetryAck?.({
          inputRttMs: rtt,
          bridgeMs: Number(msg.bridgeMs ?? 0),
          dcMs: Number(msg.dcMs ?? msg.wsMs ?? 0),
          ackSeq: typeof msg.ack === 'number' ? msg.ack : typeof msg.seq === 'number' ? msg.seq : undefined,
        });
      }
    } catch {
      // ignore non-JSON / non-telemetry payloads
    }
  }

  async inspectSelectedCandidatePair(): Promise<void> {
    const pc = this.pc;
    if (!pc || pc.connectionState === 'closed') return;
    try {
      const stats = await pc.getStats();
      let selectedPairId: string | null = null;
      interface CandidatePairStats {
        localCandidateId?: string;
        remoteCandidateId?: string;
        state?: string;
        nominated?: boolean;
        currentRoundTripTime?: number;
      }
      let selectedPair: CandidatePairStats | null = null;

      const candidates = new Map<
        string,
        { candidateType?: string; protocol?: string }
      >();

      for (const report of stats.values()) {
        const rec = report as unknown as Record<string, unknown>;
        if (report.type === 'transport' && typeof rec.selectedCandidatePairId === 'string') {
          selectedPairId = rec.selectedCandidatePairId;
        }
        if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
          candidates.set(report.id, {
            candidateType: typeof rec.candidateType === 'string' ? rec.candidateType : undefined,
            protocol: typeof rec.protocol === 'string' ? rec.protocol : undefined,
          });
        }
      }

      for (const report of stats.values()) {
        if (report.type !== 'candidate-pair') continue;
        const pair = report as unknown as CandidatePairStats;
        if (selectedPairId && report.id === selectedPairId) {
          selectedPair = pair;
          break;
        }
        if (!selectedPair && pair.nominated && pair.state === 'succeeded') {
          selectedPair = pair;
        } else if (!selectedPair && pair.state === 'succeeded') {
          selectedPair = pair;
        }
      }

      if (!selectedPair || this.pc !== pc) return;

      const localCand = selectedPair.localCandidateId
        ? candidates.get(selectedPair.localCandidateId)
        : undefined;
      const remoteCand = selectedPair.remoteCandidateId
        ? candidates.get(selectedPair.remoteCandidateId)
        : undefined;

      const localType = localCand?.candidateType ?? null;
      const remoteType = remoteCand?.candidateType ?? null;
      const routeType: 'direct' | 'relay' | 'unknown' =
        localType === 'relay' || remoteType === 'relay'
          ? 'relay'
          : localType === 'host' ||
              localType === 'srflx' ||
              localType === 'prflx' ||
              remoteType === 'host' ||
              remoteType === 'srflx' ||
              remoteType === 'prflx'
            ? 'direct'
            : 'unknown';

      const proto = localCand?.protocol || remoteCand?.protocol;
      const rttSuffix =
        typeof selectedPair.currentRoundTripTime === 'number'
          ? ` · ${Math.round(selectedPair.currentRoundTripTime * 1000)}ms`
          : '';
      const summary = `${localType || '?'} <-> ${remoteType || '?'}${proto ? ` (${proto})` : ''}${rttSuffix}`;

      this.options.onDiagnosticsChange?.({
        routeType,
        localCandidateType: localType,
        remoteCandidateType: remoteType,
        selectedPairSummary: summary,
        updatedAt: Date.now(),
      });

      const logKey = `${routeType}:${localType}:${remoteType}:${proto || ''}`;
      if (this.lastLoggedRoute !== logKey) {
        this.lastLoggedRoute = logKey;
        console.info(
          `[InputDataChannel UDP] peer=${pc.connectionState} ice=${pc.iceConnectionState} route=${routeType} pair=${summary}`
        );
      }
    } catch {
      // ignore stats error
    }
  }

  async connect(): Promise<void> {
    this.active = true;
    this.bindFocusSafetyListeners();
    if (this.connecting) return;

    const existingPeer = this.pc;
    const existingDc = this.channel;
    const isPeerAlive =
      existingPeer &&
      existingPeer.connectionState !== 'closed' &&
      existingPeer.connectionState !== 'failed' &&
      existingPeer.iceConnectionState !== 'failed' &&
      existingPeer.iceConnectionState !== 'closed';

    if (
      isPeerAlive &&
      existingDc &&
      (existingDc.readyState === 'open' || existingDc.readyState === 'connecting')
    ) {
      this.options.onPhaseChange?.(existingDc.readyState === 'open' ? 'connected' : 'connecting');
      this.options.onDiagnosticsChange?.({
        connectionState: existingPeer.connectionState,
        iceConnectionState: existingPeer.iceConnectionState,
        iceGatheringState: existingPeer.iceGatheringState,
        inputChannelState: existingDc.readyState,
        mouseChannelState: existingDc.readyState,
      });
      return;
    }

    const sinceLastOfferMs = Date.now() - this.lastOfferAt;
    if (this.lastOfferAt > 0 && sinceLastOfferMs < 20000) {
      if (!this.reconnectTimer) {
        const remainingMs = 20000 - sinceLastOfferMs;
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          if (this.active) void this.connect();
        }, remainingMs);
      }
      return;
    }

    this.closeTransportOnly(false);
    const sessionId = this.connectSeq + 1;
    this.connectSeq = sessionId;
    this.connecting = true;
    this.options.onPhaseChange?.('connecting');

    const iceConfig = await fetchControlIceServersWithSource('');
    if (sessionId !== this.connectSeq || !this.active) {
      this.connecting = false;
      return;
    }

    let resolvedIceServers = iceConfig.iceServers;
    let resolvedSource: 'api' | 'offer' | 'stun_fallback' = iceConfig.source;
    if (resolvedSource === 'stun_fallback' && this.offerIceServersCache.length > 0) {
      resolvedIceServers = this.offerIceServersCache;
      resolvedSource = 'offer';
    }

    const pc = new RTCPeerConnection({
      iceServers: resolvedIceServers,
      iceTransportPolicy: 'all',
    });
    if (sessionId !== this.connectSeq || !this.active) {
      try {
        pc.close();
      } catch {
        // ignore
      }
      this.connecting = false;
      return;
    }
    this.pc = pc;

    let sessionClosed = false;
    let offerAccepted = false;
    let sentCandidatesCount = 0;
    const queuedCandidates: RTCIceCandidate[] = [];

    const isCurrentSession = () =>
      !sessionClosed && sessionId === this.connectSeq && this.pc === pc && this.active;

    const clearTimers = () => {
      if (this.disconnectGraceTimer !== null) {
        window.clearTimeout(this.disconnectGraceTimer);
        this.disconnectGraceTimer = null;
      }
      if (this.connectingWatchdogTimer !== null) {
        window.clearTimeout(this.connectingWatchdogTimer);
        this.connectingWatchdogTimer = null;
      }
    };

    const dispatchCandidate = async (candidate: RTCIceCandidate) => {
      if (!isCurrentSession()) return;
      const customCandidateUrl = this.options.candidateUrl;
      let sent = false;
      if (customCandidateUrl) {
        try {
          const res = await fetch(customCandidateUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              candidate: candidate.candidate,
              sdpMid: candidate.sdpMid,
              sdpMLineIndex: candidate.sdpMLineIndex,
            }),
          });
          sent = res.ok;
        } catch {
          sent = false;
        }
      } else {
        sent = await sendControlIceCandidate('', candidate);
      }

      if (sent && isCurrentSession()) {
        sentCandidatesCount += 1;
        this.options.onDiagnosticsChange?.({ sentCandidates: sentCandidatesCount });
      }
    };

    pc.onicecandidate = (event) => {
      if (!isCurrentSession()) return;
      if (!event.candidate || !event.candidate.candidate) return;
      if (!offerAccepted) {
        queuedCandidates.push(event.candidate);
        return;
      }
      void dispatchCandidate(event.candidate);
    };

    // Exclusive pure-UDP DataChannel: ordered: false, maxRetransmits: 0
    const dc = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
    dc.binaryType = 'arraybuffer';
    this.channel = dc;

    this.options.onDiagnosticsChange?.({
      connectionState: pc.connectionState,
      iceConnectionState: pc.iceConnectionState,
      iceGatheringState: pc.iceGatheringState,
      inputChannelState: dc.readyState,
      mouseChannelState: dc.readyState,
      iceServersCount: resolvedIceServers.length,
      hasTurnServer: hasTurnIceServer(resolvedIceServers),
      iceSource: resolvedSource,
      sentCandidates: 0,
      routeType: 'unknown',
      localCandidateType: null,
      remoteCandidateType: null,
      selectedPairSummary: null,
      lastError: null,
    });

    const scheduleReconnect = (errText: string, baseDelayMs = 3000) => {
      if (sessionClosed || sessionId !== this.connectSeq) return;
      sessionClosed = true;
      clearTimers();
      this.connecting = false;
      this.stopPollingLoop();

      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.onicegatheringstatechange = null;
      pc.ondatachannel = null;
      try {
        pc.close();
      } catch {
        // ignore
      }
      if (this.pc === pc) {
        this.pc = null;
      }

      if (!this.active) {
        this.options.onPhaseChange?.('disconnected');
        return;
      }

      this.consecutiveFailures += 1;
      const backoffMs = Math.min(
        25000,
        Math.round(baseDelayMs * Math.pow(1.4, Math.min(this.consecutiveFailures - 1, 3)))
      );
      const elapsedSinceOffer = Date.now() - this.lastOfferAt;
      const delayMs = Math.max(backoffMs, 20000 - elapsedSinceOffer);

      this.options.onPhaseChange?.('error');
      this.options.onDiagnosticsChange?.({
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
        inputChannelState: dc.readyState,
        mouseChannelState: dc.readyState,
        lastError: errText,
      });

      if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = window.setTimeout(() => {
        this.reconnectTimer = null;
        if (this.active) void this.connect();
      }, delayMs);
    };

    const startDisconnectGrace = () => {
      if (this.disconnectGraceTimer !== null) return;
      this.disconnectGraceTimer = window.setTimeout(() => {
        this.disconnectGraceTimer = null;
        if (!isCurrentSession()) return;
        if (
          pc.connectionState === 'disconnected' ||
          pc.iceConnectionState === 'disconnected' ||
          pc.connectionState === 'failed' ||
          pc.iceConnectionState === 'failed'
        ) {
          scheduleReconnect('Conexão ICE interrompida após 25s sem recuperação', 3000);
        }
      }, 25000);
    };

    const startConnectingWatchdog = () => {
      if (this.connectingWatchdogTimer !== null) return;
      this.connectingWatchdogTimer = window.setTimeout(() => {
        this.connectingWatchdogTimer = null;
        if (!isCurrentSession()) return;
        const isOpen =
          (pc.connectionState === 'connected' ||
            pc.iceConnectionState === 'connected' ||
            pc.iceConnectionState === 'completed') &&
          dc.readyState === 'open';
        if (!isOpen) {
          scheduleReconnect('Tempo limite de negociação ICE atingido (25s)', 3000);
        }
      }, 25000);
    };

    pc.onconnectionstatechange = () => {
      if (!isCurrentSession()) return;
      this.options.onDiagnosticsChange?.({
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
      });
      if (pc.connectionState === 'connected') {
        clearTimers();
        this.consecutiveFailures = 0;
        this.options.onDiagnosticsChange?.({ lastError: null });
        void this.inspectSelectedCandidatePair();
      } else if (pc.connectionState === 'disconnected') {
        startDisconnectGrace();
      } else if (pc.connectionState === 'failed') {
        scheduleReconnect('Conexão WebRTC de controle falhou (peer failed)', 3000);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (!isCurrentSession()) return;
      this.options.onDiagnosticsChange?.({ iceConnectionState: pc.iceConnectionState });
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        clearTimers();
        this.consecutiveFailures = 0;
        this.options.onDiagnosticsChange?.({ lastError: null });
        void this.inspectSelectedCandidatePair();
      } else if (pc.iceConnectionState === 'disconnected') {
        startDisconnectGrace();
      } else if (pc.iceConnectionState === 'failed') {
        scheduleReconnect('ICE WebRTC falhou ao negociar rota (STUN/TURN)', 3000);
      }
    };

    pc.onicegatheringstatechange = () => {
      if (!isCurrentSession()) return;
      this.options.onDiagnosticsChange?.({ iceGatheringState: pc.iceGatheringState });
    };

    pc.ondatachannel = (event) => {
      if (!isCurrentSession()) return;
      const incomingChannel = event.channel;
      incomingChannel.binaryType = 'arraybuffer';
      incomingChannel.addEventListener('message', this.handleChannelMessage);
      if (incomingChannel.label === 'input') {
        this.channel = incomingChannel;
        this.options.onDiagnosticsChange?.({
          inputChannelState: incomingChannel.readyState,
          mouseChannelState: incomingChannel.readyState,
        });
      }
    };

    dc.addEventListener('message', this.handleChannelMessage);

    dc.onopen = () => {
      if (!isCurrentSession() || this.channel !== dc) return;
      clearTimers();
      this.consecutiveFailures = 0;
      this.connecting = false;
      this.startPollingLoop();
      this.options.onPhaseChange?.('connected');
      this.options.onDiagnosticsChange?.({
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
        inputChannelState: dc.readyState,
        mouseChannelState: dc.readyState,
        lastError: null,
      });
      void this.inspectSelectedCandidatePair();
    };

    dc.onclose = () => {
      if (!isCurrentSession() || this.channel !== dc) return;
      this.stopPollingLoop();
      this.options.onDiagnosticsChange?.({
        inputChannelState: dc.readyState,
        mouseChannelState: dc.readyState,
      });
      if (pc.iceConnectionState === 'failed' || pc.connectionState === 'failed') {
        scheduleReconnect('DataChannel UDP input fechado após falha ICE', 3000);
      } else {
        startDisconnectGrace();
      }
    };

    dc.onerror = () => {
      if (!isCurrentSession() || this.channel !== dc) return;
      this.options.onDiagnosticsChange?.({
        inputChannelState: dc.readyState,
        mouseChannelState: dc.readyState,
        lastError: 'Erro no DataChannel UDP input',
      });
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      if (!isCurrentSession()) return;

      const offerUrl = this.options.offerUrl || '/api/webrtc/offer';
      const requireControlAuth = this.options.requireControlAuth !== false;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const bodyPayload: Record<string, unknown> = { sdp: pc.localDescription?.sdp || '' };

      if (requireControlAuth) {
        const userToken = getUserToken();
        const controlToken = getControlToken();
        if (!userToken || !controlToken) {
          throw new Error('JWT de controle ausente.');
        }
        headers.Authorization = `Bearer ${userToken}`;
        headers['X-Control-Token'] = controlToken;
        bodyPayload.controlToken = controlToken;
      }

      this.lastOfferAt = Date.now();

      const resp = await fetch(offerUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      });

      if (!resp.ok) {
        const errPayload = (await resp.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errPayload?.error || `HTTP ${resp.status}`);
      }

      const data = (await resp.json()) as { sdp?: string; iceServers?: unknown };
      if (!data?.sdp) throw new Error('Resposta sem SDP answer');

      const offerServers = normalizeIceServers(data.iceServers);
      if (offerServers.length > 0) {
        this.offerIceServersCache = offerServers;
      }

      if (!isCurrentSession()) return;

      await pc.setRemoteDescription({
        type: 'answer',
        sdp: sanitizeSdp(data.sdp),
      });

      if (!isCurrentSession()) return;

      offerAccepted = true;
      startConnectingWatchdog();
      for (const nextCandidate of queuedCandidates.splice(0)) {
        await dispatchCandidate(nextCandidate);
      }
    } catch (err) {
      if (sessionId !== this.connectSeq) return;
      const errMsg = err instanceof Error ? err.message : 'Falha ao conectar DataChannel UDP de input';
      scheduleReconnect(errMsg, 3000);
    }
  }

  private closeTransportOnly(resetOfferBackoff: boolean): void {
    this.connectSeq += 1;
    this.stopPollingLoop();

    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.disconnectGraceTimer !== null) {
      window.clearTimeout(this.disconnectGraceTimer);
      this.disconnectGraceTimer = null;
    }
    if (this.connectingWatchdogTimer !== null) {
      window.clearTimeout(this.connectingWatchdogTimer);
      this.connectingWatchdogTimer = null;
    }
    if (resetOfferBackoff) {
      this.lastOfferAt = 0;
      this.consecutiveFailures = 0;
    }
    this.connecting = false;
    this.lastLoggedRoute = null;

    if (this.channel) {
      this.channel.onopen = null;
      this.channel.onclose = null;
      this.channel.onerror = null;
      this.channel.removeEventListener('message', this.handleChannelMessage);
      try {
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }

    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.onconnectionstatechange = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.onicegatheringstatechange = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
  }

  disconnect(): void {
    this.releaseAll();
    this.active = false;
    this.unbindFocusSafetyListeners();
    this.closeTransportOnly(true);
    this.options.onPhaseChange?.('disconnected');
    this.options.onDiagnosticsChange?.({
      connectionState: 'closed',
      iceConnectionState: 'closed',
      iceGatheringState: 'complete',
      inputChannelState: 'closed',
      mouseChannelState: 'closed',
      sentCandidates: 0,
      routeType: 'unknown',
      localCandidateType: null,
      remoteCandidateType: null,
      selectedPairSummary: null,
    });
  }

  destroy(): void {
    this.disconnect();
  }
}
