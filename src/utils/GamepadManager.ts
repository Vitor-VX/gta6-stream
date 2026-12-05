export const GAMEPAD_POLL_INTERVAL_MS = 8; // 125Hz
export const GAMEPAD_STICK_DEADZONE = 0.16;
export const GAMEPAD_TRIGGER_THRESHOLD = 0.3;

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

// Raw Sony DualSense/DualShock HID button order when browser exposes mapping !== 'standard'
const SONY_RAW_BUTTON_MAP: Record<number, string> = {
  0: 'Square',
  1: 'Cross',
  2: 'Circle',
  3: 'Triangle',
  4: 'L1',
  5: 'R1',
  6: 'L2',
  7: 'R2',
  8: 'Share',
  9: 'Options',
  10: 'L3',
  11: 'R3',
};

const ALL_MAPPED_BUTTONS = [
  'Cross',
  'Circle',
  'Square',
  'Triangle',
  'L1',
  'R1',
  'L2',
  'R2',
  'Share',
  'Options',
  'L3',
  'R3',
  'DpadUp',
  'DpadDown',
  'DpadLeft',
  'DpadRight',
];

interface PadAxisProfile {
  rxAxis: number;
  ryAxis: number;
  l2Axis: number;
  r2Axis: number;
  sonyRawButtons: boolean;
}

export function applyGamepadDeadzone(
  rawValue: number,
  deadzone = GAMEPAD_STICK_DEADZONE
): number {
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
  deadzone = GAMEPAD_STICK_DEADZONE,
  curveExponent = 1.15
): { x: number; y: number } {
  const cx = Number.isFinite(rawX) ? Math.max(-1, Math.min(1, rawX)) : 0;
  const cy = Number.isFinite(rawY) ? Math.max(-1, Math.min(1, rawY)) : 0;
  const radial = Math.hypot(cx, cy);
  if (radial < deadzone || radial === 0) {
    return { x: 0, y: 0 };
  }
  const norm = Math.min(1, (radial - deadzone) / (1 - deadzone));
  const curved = Math.pow(norm, curveExponent);
  const scale = curved / radial;
  const x = Math.max(-1, Math.min(1, cx * scale));
  const y = Math.max(-1, Math.min(1, cy * scale));
  return {
    x: Math.abs(x) < 0.001 ? 0 : Number(x.toFixed(4)),
    y: Math.abs(y) < 0.001 ? 0 : Number(y.toFixed(4)),
  };
}

function detectNonStandardProfile(gp: Gamepad): PadAxisProfile {
  const axes = gp.axes;
  // "Wireless Controller" is also used by non-Sony pads on some browsers.
  // Treating that generic name as Sony swaps face-button mappings (A/B/X/Y).
  const sonyRawButtons = /sony|dualsense|dualshock|vendor:\s*054c|^054c/i.test(gp.id || '');

  const isRestTrigger = (idx: number) => idx < axes.length && (axes[idx] ?? 0) <= -0.75;
  const isCentered = (idx: number) => idx < axes.length && Math.abs(axes[idx] ?? 0) < 0.65;

  // Layout A (Linux/Android HID DualSense/DS4): LX=0, LY=1, L2=2 (-1 rest), RX=3, RY=4, R2=5 (-1 rest)
  if (axes.length >= 6 && isRestTrigger(2) && isRestTrigger(5) && isCentered(3) && isCentered(4)) {
    return { rxAxis: 3, ryAxis: 4, l2Axis: 2, r2Axis: 5, sonyRawButtons };
  }

  // Layout B (Some Android/macOS Bluetooth drivers): LX=0, LY=1, RX=2, L2=3 (-1 rest), R2=4 (-1 rest), RY=5
  if (axes.length >= 6 && isRestTrigger(3) && isRestTrigger(4) && isCentered(2) && isCentered(5)) {
    return { rxAxis: 2, ryAxis: 5, l2Axis: 3, r2Axis: 4, sonyRawButtons };
  }

  // Layout C (DirectInput / XInput hybrid): LX=0, LY=1, RX=2, RY=3, L2=4 (-1 rest), R2=5 (-1 rest)
  if (axes.length >= 6 && isRestTrigger(4) && isRestTrigger(5) && isCentered(2) && isCentered(3)) {
    return { rxAxis: 2, ryAxis: 3, l2Axis: 4, r2Axis: 5, sonyRawButtons };
  }

  // Generic safe fallback: only use axes in [2..5] that were centered (<0.65) when detected.
  // Never bind an axis resting at -1.0/+1.0 (trigger) to the right stick / camera!
  const centeredAxes: number[] = [];
  const restingTriggerAxes: number[] = [];
  const limit = Math.min(axes.length, 6);
  for (let i = 2; i < limit; i += 1) {
    const val = axes[i] ?? 0;
    if (Math.abs(val) < 0.65) {
      centeredAxes.push(i);
    } else if (val <= -0.75) {
      restingTriggerAxes.push(i);
    }
  }

  return {
    rxAxis: centeredAxes.length >= 2 ? centeredAxes[0] : -1,
    ryAxis: centeredAxes.length >= 2 ? centeredAxes[1] : -1,
    l2Axis: restingTriggerAxes.length >= 1 ? restingTriggerAxes[0] : -1,
    r2Axis: restingTriggerAxes.length >= 2 ? restingTriggerAxes[1] : -1,
    sonyRawButtons,
  };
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
  private detectedProfiles = new Map<string, PadAxisProfile>();
  private loggedProfiles = new Set<string>();
  private selectedGamepadIndices = new Map<string, number>();

  private prevButtons = new Set<string>();
  private prevLeftX = 0;
  private prevLeftY = 0;
  private prevRightX = 0;
  private prevRightY = 0;
  private lastRawStateLogAt = 0;
  private lastTransitionLogAt = 0;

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
      const byIdentity = new Map<string, Gamepad[]>();
      for (let i = 0; i < list.length; i += 1) {
        const gp = list[i];
        // Real controllers (DualSense, DS4, Xbox) expose both >=2 axes and >=8 buttons
        if (gp && gp.connected && gp.axes.length >= 2 && gp.buttons.length >= 8) {
          const identity = `${gp.id}|${gp.mapping}|${gp.axes.length}|${gp.buttons.length}`;
          const group = byIdentity.get(identity) ?? [];
          group.push(gp);
          byIdentity.set(identity, group);
        }
      }

      for (const group of byIdentity.values()) {
        if (group.length === 1) {
          const pad = group[0];
          const identity = `${pad.id}|${pad.mapping}|${pad.axes.length}|${pad.buttons.length}`;
          this.selectedGamepadIndices.set(identity, pad.index);
          active.push(pad);
          continue;
        }

        // Some browser/driver combinations expose one DualSense twice. Pick
        // the most active entry once, then keep that index stable. Re-scoring
        // every poll can switch between the live and stale entries mid-press.
        const score = (gp: Gamepad) => {
          let value = 0;
          for (const axis of gp.axes) value += Math.abs(axis);
          for (const button of gp.buttons) value += button.value;
          return value;
        };
        const identity = `${group[0].id}|${group[0].mapping}|${group[0].axes.length}|${group[0].buttons.length}`;
        const selectedIndex = this.selectedGamepadIndices.get(identity);
        const selected = group.find((pad) => pad.index === selectedIndex);
        const winner = selected ?? group.reduce((best, candidate) =>
          score(candidate) > score(best) ? candidate : best
        );
        this.selectedGamepadIndices.set(identity, winner.index);
        active.push(winner);
      }
      return active;
    } catch {
      return [];
    }
  }

  private getProfileForPad(gp: Gamepad): PadAxisProfile | null {
    if (gp.mapping === 'standard') return null;
    const key = `${gp.index}:${gp.id}`;
    let profile = this.detectedProfiles.get(key);
    if (!profile) {
      profile = detectNonStandardProfile(gp);
      this.detectedProfiles.set(key, profile);
    }
    return profile;
  }

  private syncConnectedSet(pads: Gamepad[]): void {
    const nextIndices = new Set<number>();
    const activeKeys = new Set<string>();
    for (const gp of pads) {
      nextIndices.add(gp.index);
      activeKeys.add(`${gp.index}:${gp.id}`);
    }

    for (const cachedKey of Array.from(this.detectedProfiles.keys())) {
      if (!activeKeys.has(cachedKey)) {
        this.detectedProfiles.delete(cachedKey);
      }
    }

    const activeIdentities = new Set(
      pads.map((gp) => `${gp.id}|${gp.mapping}|${gp.axes.length}|${gp.buttons.length}`)
    );
    for (const identity of Array.from(this.selectedGamepadIndices.keys())) {
      if (!activeIdentities.has(identity)) this.selectedGamepadIndices.delete(identity);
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
    // One browser session controls one player. If the same physical controller
    // is exposed through multiple browser entries, merge button state by OR and
    // use the strongest stick reading below instead of emitting duplicate events.
    let bestLeftX = 0;
    let bestLeftY = 0;
    let bestLeftMag = 0;
    let bestRightX = 0;
    let bestRightY = 0;
    let bestRightMag = 0;

    for (const gp of pads) {
      const buttons = gp.buttons;
      if (gp.axes.length < 2 || buttons.length < 8) continue;

      const profile = this.getProfileForPad(gp);
      const profileKey = `${gp.index}:${gp.id}`;
      if (!this.loggedProfiles.has(profileKey)) {
        this.loggedProfiles.add(profileKey);
        console.info('[Gamepad] Perfil físico detectado', {
          id: gp.id,
          mapping: gp.mapping || '(não padronizado)',
          axes: Array.from(gp.axes, (axis) => Number(axis.toFixed(2))),
          buttonCount: gp.buttons.length,
          profile,
        });
      }
      const btnMap =
        profile && profile.sonyRawButtons ? SONY_RAW_BUTTON_MAP : STANDARD_BUTTON_MAP;

      for (let idx = 0; idx < buttons.length; idx += 1) {
        const name = btnMap[idx];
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

      if (profile) {
        if (profile.l2Axis >= 0 && profile.l2Axis < gp.axes.length) {
          const l2Norm = (gp.axes[profile.l2Axis] + 1) / 2;
          if (l2Norm >= GAMEPAD_TRIGGER_THRESHOLD) nextButtons.add('L2');
        }
        if (profile.r2Axis >= 0 && profile.r2Axis < gp.axes.length) {
          const r2Norm = (gp.axes[profile.r2Axis] + 1) / 2;
          if (r2Norm >= GAMEPAD_TRIGGER_THRESHOLD) nextButtons.add('R2');
        }

        // Non-standard Bluetooth/USB controllers occasionally expose D-pad via axes or POV hat
        if (buttons.length <= 14) {
          if (gp.axes.length === 10 && Number.isFinite(gp.axes[9])) {
            // Android/Linux POV hat encoding (-1 = up, -0.428 = right, 0.142 = down, 0.714 = left, >1 = centered).
            // Test the neutral value first; the upward range otherwise catches 1.0.
            const hat = gp.axes[9];
            if (hat <= 1.05 && hat < -0.75) {
              nextButtons.add('DpadUp');
            } else if (hat <= 1.05 && hat > -0.65 && hat < 0.05) {
              nextButtons.add('DpadRight');
            } else if (hat <= 1.05 && hat > -0.15 && hat < 0.5) {
              nextButtons.add('DpadDown');
            } else if (hat <= 1.05 && hat > 0.35) {
              nextButtons.add('DpadLeft');
            }
          } else if (gp.axes.length >= 8 && Math.abs(gp.axes[6] ?? 0) <= 1.01 && Math.abs(gp.axes[7] ?? 0) <= 1.01) {
            const dpadX = gp.axes[6] ?? 0;
            const dpadY = gp.axes[7] ?? 0;
            if (dpadX < -0.5) nextButtons.add('DpadLeft');
            if (dpadX > 0.5) nextButtons.add('DpadRight');
            if (dpadY < -0.5) nextButtons.add('DpadUp');
            if (dpadY > 0.5) nextButtons.add('DpadDown');
          }
        }
      }

      const left = shapeGamepadStick(gp.axes[0] ?? 0, gp.axes[1] ?? 0, GAMEPAD_STICK_DEADZONE, 1.1);
      const leftMag = Math.hypot(left.x, left.y);
      if (leftMag > bestLeftMag) {
        bestLeftMag = leftMag;
        bestLeftX = left.x;
        bestLeftY = left.y;
      }

      const rawRX = profile
        ? profile.rxAxis >= 0
          ? (gp.axes[profile.rxAxis] ?? 0)
          : 0
        : (gp.axes[2] ?? 0);
      const rawRY = profile
        ? profile.ryAxis >= 0
          ? (gp.axes[profile.ryAxis] ?? 0)
          : 0
        : (gp.axes[3] ?? 0);
      const right = shapeGamepadStick(rawRX, rawRY, GAMEPAD_STICK_DEADZONE, 1.35);
      const rightMag = Math.hypot(right.x, right.y);
      if (rightMag > bestRightMag) {
        bestRightMag = rightMag;
        bestRightX = right.x;
        bestRightY = right.y;
      }
    }

    const changedButtons: string[] = [];
    for (const name of ALL_MAPPED_BUTTONS) {
      const wasHeld = this.prevButtons.has(name);
      const isHeld = nextButtons.has(name);
      if (wasHeld !== isHeld) {
        changedButtons.push(`${name}:${isHeld ? 'down' : 'up'}`);
        if (isHeld) {
          this.prevButtons.add(name);
        } else {
          this.prevButtons.delete(name);
        }
        this.callbacks.onPadButton(name, isHeld);
      }
    }

    if (changedButtons.length > 0) {
      const now = performance.now();
      if (now - this.lastTransitionLogAt >= 200) {
        this.lastTransitionLogAt = now;
        console.warn('[Gamepad] Transição física', JSON.stringify({
          mapped: changedButtons,
          pads: pads.map((gp) => ({
            id: gp.id,
            mapping: gp.mapping || '(não padronizado)',
            axes: Array.from(gp.axes, (axis) => Number(axis.toFixed(3))),
            buttons: Array.from(gp.buttons, (button, index) => ({
              index,
              pressed: button.pressed,
              value: Number(button.value.toFixed(3)),
            })).filter((button) => button.pressed || button.value > 0.05),
          })),
        }));
      }
    }

    // Keep a short raw sample even when the mapped state does not change.
    // This distinguishes a noisy Gamepad API value from a mapping/transport bug.
    const now = performance.now();
    if (now - this.lastRawStateLogAt >= 1000) {
      this.lastRawStateLogAt = now;
      console.info('[Gamepad] Amostra bruta', JSON.stringify(pads.map((gp) => ({
        id: gp.id,
        mapping: gp.mapping || '(não padronizado)',
        axes: Array.from(gp.axes, (axis) => Number(axis.toFixed(3))),
        buttons: Array.from(gp.buttons, (button, index) => ({
          index,
          pressed: button.pressed,
          value: Number(button.value.toFixed(3)),
        })),
      }))));
    }

    const leftChanged = bestLeftX !== this.prevLeftX || bestLeftY !== this.prevLeftY;
    if (leftChanged) {
      this.prevLeftX = bestLeftX;
      this.prevLeftY = bestLeftY;
      this.callbacks.onStick('left', bestLeftX, bestLeftY);
    }

    const rightChanged = bestRightX !== this.prevRightX || bestRightY !== this.prevRightY;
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
    this.detectedProfiles.clear();
    this.loggedProfiles.clear();
    this.selectedGamepadIndices.clear();
    this.resetState();
  }
}
