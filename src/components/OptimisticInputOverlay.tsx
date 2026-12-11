import { forwardRef, memo, useEffect, useImperativeHandle, useRef } from 'react';
import styles from './OptimisticInputOverlay.module.css';

export interface OptimisticInputHandle {
  triggerKey: (code: string, pressed: boolean) => void;
  triggerMouse: (
    button: 'left' | 'middle' | 'right',
    pressed: boolean,
    normX?: number,
    normY?: number
  ) => void;
  triggerPadButton: (buttonName: string, pressed: boolean) => void;
  triggerStick: (stick: 'left' | 'right', x: number, y: number) => void;
  resetAll: () => void;
}

interface OptimisticInputOverlayProps {
  active: boolean;
  mode: 'kbm' | 'dualsense';
}

const KBM_CAP_CODES: Array<{ id: string; label: string }> = [
  { id: 'KeyQ', label: 'Q' },
  { id: 'KeyW', label: 'W' },
  { id: 'KeyA', label: 'A' },
  { id: 'KeyS', label: 'S' },
  { id: 'KeyD', label: 'D' },
  { id: 'Shift', label: 'SHIFT' },
  { id: 'Space', label: 'ESP' },
  { id: 'KeyR', label: 'R' },
  { id: 'KeyF', label: 'F' },
  { id: 'KeyC', label: 'C' },
  { id: 'Digit1', label: '1·R1' },
  { id: 'Digit2', label: '2·L1' },
  { id: 'MouseLeft', label: 'LMB' },
  { id: 'MouseRight', label: 'RMB' },
];

const PAD_CAP_BUTTONS: Array<{ id: string; label: string }> = [
  { id: 'Cross', label: 'X' },
  { id: 'Circle', label: 'O' },
  { id: 'Square', label: '□' },
  { id: 'Triangle', label: '△' },
  { id: 'L1', label: 'L1' },
  { id: 'R1', label: 'R1' },
  { id: 'L2', label: 'L2' },
  { id: 'R2', label: 'R2' },
  { id: 'L3', label: 'L3' },
];

function normalizeKeyCapId(code: string): string | null {
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'ControlLeft' || code === 'ControlRight' || code === 'KeyC') return 'KeyC';
  if (code === 'Digit1' || code === 'Numpad1') return 'Digit1';
  if (code === 'Digit2' || code === 'Numpad2') return 'Digit2';
  if (
    code === 'KeyQ' ||
    code === 'KeyW' ||
    code === 'KeyA' ||
    code === 'KeyS' ||
    code === 'KeyD' ||
    code === 'Space' ||
    code === 'KeyR' ||
    code === 'KeyF'
  ) {
    return code;
  }
  return null;
}

export const OptimisticInputOverlay = memo(
  forwardRef<OptimisticInputHandle, OptimisticInputOverlayProps>(function OptimisticInputOverlay(
    { active, mode },
    ref
  ) {
    const capRefs = useRef<Map<string, HTMLSpanElement>>(new Map());
    const pulseRef = useRef<HTMLSpanElement | null>(null);
    const stickDotRef = useRef<HTMLSpanElement | null>(null);
    const pulseAnimRef = useRef<Animation | null>(null);

    const setCapRef = (id: string) => (el: HTMLSpanElement | null) => {
      if (el) {
        capRefs.current.set(id, el);
      } else {
        capRefs.current.delete(id);
      }
    };

    const setCapActive = (id: string, pressed: boolean) => {
      const el = capRefs.current.get(id);
      if (!el) return;
      el.dataset.active = pressed ? '1' : '0';
    };

    const resetAllCaps = () => {
      capRefs.current.forEach((el) => {
        el.dataset.active = '0';
      });
      if (stickDotRef.current) {
        stickDotRef.current.style.transform = 'translate(0px, 0px)';
        stickDotRef.current.dataset.active = '0';
      }
    };

    useEffect(() => {
      if (!active) {
        resetAllCaps();
      }
    }, [active, mode]);

    useImperativeHandle(
      ref,
      () => ({
        triggerKey(code, pressed) {
          const capId = normalizeKeyCapId(code);
          if (capId) setCapActive(capId, pressed);
        },
        triggerMouse(button, pressed, normX = 0.5, normY = 0.5) {
          if (button === 'left') setCapActive('MouseLeft', pressed);
          if (button === 'right') setCapActive('MouseRight', pressed);

          if (pressed && pulseRef.current) {
            const el = pulseRef.current;
            const px = Math.max(0.02, Math.min(0.98, normX)) * 100;
            const py = Math.max(0.02, Math.min(0.98, normY)) * 100;
            el.style.left = `${px}%`;
            el.style.top = `${py}%`;
            el.dataset.btn = button;

            try {
              pulseAnimRef.current?.cancel();
              pulseAnimRef.current = el.animate(
                [
                  { opacity: 0.95, transform: 'translate(-50%, -50%) scale(0.55)' },
                  { opacity: 0, transform: 'translate(-50%, -50%) scale(1.65)' },
                ],
                { duration: 180, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' }
              );
            } catch {
              el.style.opacity = '0';
            }
          }
        },
        triggerPadButton(buttonName, pressed) {
          setCapActive(buttonName, pressed);
        },
        triggerStick(stick, x, y) {
          if (stick !== 'left' || !stickDotRef.current) return;
          const clampedX = Math.max(-1, Math.min(1, x));
          const clampedY = Math.max(-1, Math.min(1, y));
          stickDotRef.current.style.transform = `translate(${(clampedX * 6).toFixed(1)}px, ${(
            clampedY * 6
          ).toFixed(1)}px)`;
          stickDotRef.current.dataset.active =
            Math.abs(clampedX) > 0.05 || Math.abs(clampedY) > 0.05 ? '1' : '0';
        },
        resetAll() {
          resetAllCaps();
        },
      }),
      []
    );

    if (!active) return null;

    const caps = mode === 'dualsense' ? PAD_CAP_BUTTONS : KBM_CAP_CODES;

    return (
      <div className={styles.overlayRoot} aria-hidden="true">
        <span ref={pulseRef} className={styles.clickPulse} data-btn="left" />

        <div className={styles.inputStrip}>
          {mode === 'dualsense' && (
            <span className={styles.stickOrb} title="Analógico esquerdo">
              <span ref={stickDotRef} className={styles.stickDot} data-active="0" />
            </span>
          )}
          {caps.map((cap) => (
            <span
              key={cap.id}
              ref={setCapRef(cap.id)}
              className={styles.keyCap}
              data-active="0"
            >
              {cap.label}
            </span>
          ))}
        </div>
      </div>
    );
  })
);
