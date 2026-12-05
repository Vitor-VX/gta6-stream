export const GAMEPAD_POLL_INTERVAL_MS = 8; // 125Hz
export const GAMEPAD_STICK_DEADZONE = 0.08;
export const GAMEPAD_TRIGGER_THRESHOLD = 0.25;

// W3C Standard Gamepad layout (Xbox, DualShock 4, DualSense, Switch Pro)
const STANDARD_BUTTON_MAP: Record<number, string> = {
  0: 'Cross', // A / Cross
  1: 'Circle', // B / Circle
  2: 'Square', // X / Square
  3: 'Triangle', // Y / Triangle
  4: 'L1', // LB / L1
  5: 'R1', // RB / R1
  6: 'L2', // LT / L2
  7: 'R2', // RT / R2
  8: 'Share', // View / Back / Share / Create
  9: 'Options', // Menu / Start / Options
  10: 'L3', // LS / L3
  11: 'R3', // RS / R3
  12: 'DpadUp',
  13: 'DpadDown',
  14: 'DpadLeft',
  15: 'DpadRight',
};

const ALL_MAPPED_BUTTONS = Object.values(STANDARD_BUTTON_MAP);

export function applyGamepadDeadzone(rawValue: number, deadzone = GAMEPAD_STICK_DEADZONE): number {
  if (!Number.isFinite(rawValue)) return 0;
  const clamped = Math.max(-1, Math.min(1, rawValue));
  const abs = Math.abs(clamped);
  if (abs < deadzone) return 0;
  const scaled = (abs - deadzone) / (1 - deadzone);
  const res = Math.sign(clamped) * Math.min(1, scaled);
  return res === 0 ? 0 : Number(res.toFixed(4));
}

function shapeGamepadStick(
  rawX: number,
  rawY: number,
  deadzone = GAMEPAD_STICK_DEADZONE
): { x: number; y: number } {
  const cx = Number.isFinite(rawX) ? Math.max(-1, Math.min(1, rawX)) : 0;
  const cy = Number.isFinite(rawY) ? Math.max(-1, Math.min(1, rawY)) : 0;
  const radial = Math.hypot(cx, cy);
  if (radial < deadzone) {
    return { x: 0, y: 0 };
  }
  const x = applyGamepadDeadzone(cx, deadzone);
  const y = applyGamepadDeadzone(cy, deadzone);
  return { x, y };
}

export interface GamepadManagerCallbacks {
  onPadButton: (buttonName: string, pressed: boolean) => void;
  onStick: (stick: 'left' | 'right', x: number, y: number) => void;
  onConnectionChange?: (connectedCount: number) => void;
}

export class GamepadManager {
  private readonly callbacks: GamepadManagerCallbacks;
  private running = false;
  private pollTimer: number | null = null;
  private discoveryTimer: number | null = null;
  private connectedIndices = new Set<number>();

  private prevButtons = new Set<string>();
  private prevLeftX = 0;
  private prevLeftY = 0;
  private prevRightX = 0;
  private prevRightY = 0;

  constructor(callbacks: GamepadManagerCallbacks) {
    this.callbacks = callbacks;
  }

  private getSnapshotPads(): Gamepad[] {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return [];
    }
    try {
      const list = navigator.getGamepads();
      const active: Gamepad[] = [];
      for (let i = 0; i < list.length; i += 1) {
        const gp = list[i];
        if (gp && gp.connected && (gp.axes.length >= 2 || gp.buttons.length >= 8)) {
          active.push(gp);
        }
      }
      return active;
    } catch {
      return [];
    }
  }

  private syncConnectedSet(pads: Gamepad[]): void {
    const nextIndices = new Set<number>();
    for (const gp of pads) {
      nextIndices.add(gp.index);
    }

    let changed = nextIndices.size !== this.connectedIndices.size;
    if (!changed) {
      for (const idx of nextIndices) {
        if (!this.connectedIndices.has(idx)) {
          changed = true;
          break;
        }
      }
    }

    if (changed) {
      this.connectedIndices = nextIndices;
      this.callbacks.onConnectionChange?.(nextIndices.size);
    }

    if (nextIndices.size > 0) {
      this.ensureFastPoll();
    } else {
      this.stopFastPoll();
      this.resetState();
    }
  }

  private pollOnce = (): void => {
    if (!this.running) return;
    if (typeof document !== 'undefined' && document.hidden) {
      this.resetState();
      return;
    }

    const pads = this.getSnapshotPads();
    this.syncConnectedSet(pads);
    if (pads.length === 0) return;

    const nextButtons = new Set<string>();
    let bestLeftX = 0;
    let bestLeftY = 0;
    let bestLeftMag = 0;
    let bestRightX = 0;
    let bestRightY = 0;
    let bestRightMag = 0;

    for (const gp of pads) {
      const buttons = gp.buttons;
      // Ignore dummy/virtual HID devices (e.g. RGB keyboards/audio) without real gamepad controls
      if (gp.axes.length < 2 && buttons.length < 8) continue;

      for (let idx = 0; idx < buttons.length; idx += 1) {
        const name = STANDARD_BUTTON_MAP[idx];
        if (!name) continue;
        const btn = buttons[idx];
        if (!btn) continue;
        const isTrigger = idx === 6 || idx === 7;
        const isPressed = isTrigger
          ? btn.pressed || btn.value >= GAMEPAD_TRIGGER_THRESHOLD
          : btn.pressed || btn.value >= 0.5;
        if (isPressed) {
          nextButtons.add(name);
        }
      }

      // Non-standard Bluetooth/USB controllers occasionally expose D-pad via hat/axes
      if (gp.mapping !== 'standard' && buttons.length <= 12) {
        if (gp.axes.length >= 8) {
          const dpadX = gp.axes[6] ?? 0;
          const dpadY = gp.axes[7] ?? 0;
          if (dpadX < -0.5) nextButtons.add('DpadLeft');
          if (dpadX > 0.5) nextButtons.add('DpadRight');
          if (dpadY < -0.5) nextButtons.add('DpadUp');
          if (dpadY > 0.5) nextButtons.add('DpadDown');
        } else if (gp.axes.length === 10 && Number.isFinite(gp.axes[9])) {
          // Common Android/Linux POV hat encoding (-1 = up, -0.428 = right, 0.142 = down, 0.714 = left, >1 = centered)
          const hat = gp.axes[9];
          if (hat <= 1.05) {
            if (hat < -0.75 || hat > 0.85) nextButtons.add('DpadUp');
            if (hat > -0.65 && hat < 0.05) nextButtons.add('DpadRight');
            if (hat > -0.15 && hat < 0.5) nextButtons.add('DpadDown');
            if (hat > 0.35 && hat <= 1.05) nextButtons.add('DpadLeft');
          }
        }
      }

      const left = shapeGamepadStick(gp.axes[0] ?? 0, gp.axes[1] ?? 0);
      const leftMag = Math.hypot(left.x, left.y);
      if (leftMag > bestLeftMag) {
        bestLeftMag = leftMag;
        bestLeftX = left.x;
        bestLeftY = left.y;
      }

      let rawRX = gp.axes[2] ?? 0;
      let rawRY = gp.axes[3] ?? 0;
      if (gp.mapping !== 'standard' && gp.axes.length >= 6) {
        // On non-standard Linux/Android DS4/DualSense HID layouts, axes[2] & axes[5] are L2/R2 resting at -1.0
        const a2 = gp.axes[2] ?? 0;
        const a5 = gp.axes[5] ?? 0;
        if (a2 <= -0.9 && a5 <= -0.9) {
          rawRX = gp.axes[3] ?? 0;
          rawRY = gp.axes[4] ?? 0;
        }
      }
      const right = shapeGamepadStick(rawRX, rawRY);
      const rightMag = Math.hypot(right.x, right.y);
      if (rightMag > bestRightMag) {
        bestRightMag = rightMag;
        bestRightX = right.x;
        bestRightY = right.y;
      }
    }

    for (const name of ALL_MAPPED_BUTTONS) {
      const wasHeld = this.prevButtons.has(name);
      const isHeld = nextButtons.has(name);
      if (wasHeld !== isHeld) {
        if (isHeld) {
          this.prevButtons.add(name);
        } else {
          this.prevButtons.delete(name);
        }
        this.callbacks.onPadButton(name, isHeld);
      }
    }

    const leftChanged =
      bestLeftX !== this.prevLeftX ||
      bestLeftY !== this.prevLeftY;
    if (leftChanged) {
      this.prevLeftX = bestLeftX;
      this.prevLeftY = bestLeftY;
      this.callbacks.onStick('left', bestLeftX, bestLeftY);
    }

    const rightChanged =
      bestRightX !== this.prevRightX ||
      bestRightY !== this.prevRightY;
    if (rightChanged) {
      this.prevRightX = bestRightX;
      this.prevRightY = bestRightY;
      this.callbacks.onStick('right', bestRightX, bestRightY);
    }
  };

  private ensureFastPoll(): void {
    if (!this.running || this.pollTimer !== null || typeof window === 'undefined') return;
    this.pollTimer = window.setInterval(this.pollOnce, GAMEPAD_POLL_INTERVAL_MS);
  }

  private stopFastPoll(): void {
    if (this.pollTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private handleGamepadConnected = (): void => {
    const pads = this.getSnapshotPads();
    this.syncConnectedSet(pads);
    this.pollOnce();
  };

  private handleGamepadDisconnected = (): void => {
    const pads = this.getSnapshotPads();
    this.syncConnectedSet(pads);
    if (pads.length > 0) {
      this.pollOnce();
    }
  };

  private handleWindowBlur = (): void => {
    this.resetState();
  };

  private handleVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.resetState();
    }
  };

  resetState(): void {
    if (this.prevButtons.size > 0) {
      for (const name of Array.from(this.prevButtons)) {
        this.prevButtons.delete(name);
        this.callbacks.onPadButton(name, false);
      }
    }
    if (this.prevLeftX !== 0 || this.prevLeftY !== 0) {
      this.prevLeftX = 0;
      this.prevLeftY = 0;
      this.callbacks.onStick('left', 0, 0);
    }
    if (this.prevRightX !== 0 || this.prevRightY !== 0) {
      this.prevRightX = 0;
      this.prevRightY = 0;
      this.callbacks.onStick('right', 0, 0);
    }
  }

  start(): void {
    if (this.running || typeof window === 'undefined') return;
    this.running = true;

    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    window.addEventListener('blur', this.handleWindowBlur);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }

    const pads = this.getSnapshotPads();
    this.syncConnectedSet(pads);

    // Lightweight fallback discovery for browsers that delay gamepadconnected until first button press
    this.discoveryTimer = window.setInterval(() => {
      if (!this.running || this.pollTimer !== null) return;
      const found = this.getSnapshotPads();
      if (found.length > 0) {
        this.syncConnectedSet(found);
        this.pollOnce();
      }
    }, 500);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.stopFastPoll();

    if (this.discoveryTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.discoveryTimer);
      this.discoveryTimer = null;
    }

    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
      window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
      window.removeEventListener('blur', this.handleWindowBlur);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }

    this.connectedIndices.clear();
    this.resetState();
  }
}
