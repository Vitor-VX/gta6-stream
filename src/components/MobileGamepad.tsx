import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Circle,
  Menu,
  RotateCw,
  Square,
  Triangle,
  X,
} from 'lucide-react';
import styles from './MobileGamepad.module.css';

const STICK_DEADZONE = 0.06;

function shapeStickAxis(val: number): number {
  if (Math.abs(val) < STICK_DEADZONE) return 0;
  const sign = Math.sign(val);
  const norm = (Math.abs(val) - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  return sign * Math.pow(norm, 1.05);
}

function readStickNorm(zoneEl: HTMLElement, clientX: number, clientY: number) {
  const rect = zoneEl.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const radius = Math.max(1, rect.width / 2);
  let dx = (clientX - cx) / radius;
  let dy = (clientY - cy) / radius;
  const mag = Math.hypot(dx, dy);
  if (mag > 1) {
    dx /= mag;
    dy /= mag;
  }
  return { dx, dy };
}

interface MobileGamepadProps {
  dockBelow?: boolean;
  isFullscreen?: boolean;
  onPadButton: (button: string, pressed: boolean) => void;
  onStick: (stick: 'left' | 'right', x: number, y: number) => void;
  onFirstTouch?: () => void;
}

export function MobileGamepad({
  dockBelow = false,
  isFullscreen = false,
  onPadButton,
  onStick,
  onFirstTouch,
}: MobileGamepadProps) {
  const [activeButtons, setActiveButtons] = useState<Set<string>>(() => new Set());
  const [isPortrait, setIsPortrait] = useState(
    () => typeof window !== 'undefined' && window.innerHeight > window.innerWidth
  );

  const leftZoneRef = useRef<HTMLDivElement | null>(null);
  const leftKnobRef = useRef<HTMLDivElement | null>(null);
  const rightZoneRef = useRef<HTMLDivElement | null>(null);
  const rightKnobRef = useRef<HTMLDivElement | null>(null);

  const btnPointersRef = useRef<Map<string, number>>(new Map());
  const leftStateRef = useRef({ pointerId: null as number | null, rawX: 0, rawY: 0, outX: 0, outY: 0 });
  const rightStateRef = useRef({
    pointerId: null as number | null,
    rawX: 0,
    rawY: 0,
    outX: 0,
    outY: 0,
    lastEmit: 0,
  });

  useEffect(() => {
    const onResize = () => {
      setIsPortrait(window.innerHeight > window.innerWidth);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const updateKnob = (zone: HTMLDivElement | null, knob: HTMLDivElement | null, nx: number, ny: number) => {
    if (!zone || !knob) return;
    const maxOffset = zone.clientWidth * 0.27;
    knob.style.transform = `translate3d(${(nx * maxOffset).toFixed(1)}px, ${(ny * maxOffset).toFixed(1)}px, 0)`;
  };

  const emitLeftStick = useCallback(
    (force = false) => {
      const st = leftStateRef.current;
      const sx = Number(shapeStickAxis(st.rawX).toFixed(3));
      const sy = Number(shapeStickAxis(st.rawY).toFixed(3));
      if (force || sx !== st.outX || sy !== st.outY) {
        st.outX = sx;
        st.outY = sy;
        onStick('left', sx, sy);
      }
    },
    [onStick]
  );

  const emitRightStick = useCallback(
    (force = false) => {
      const st = rightStateRef.current;
      const sx = Number(shapeStickAxis(st.rawX).toFixed(3));
      const sy = Number(shapeStickAxis(st.rawY).toFixed(3));
      const now = performance.now();
      const changed = Math.abs(sx - st.outX) >= 0.003 || Math.abs(sy - st.outY) >= 0.003;
      const isZeroNow = sx === 0 && sy === 0 && (st.outX !== 0 || st.outY !== 0);

      if (
        force ||
        isZeroNow ||
        changed ||
        (st.pointerId !== null && now - st.lastEmit >= 30)
      ) {
        st.outX = sx;
        st.outY = sy;
        st.lastEmit = now;
        onStick('right', sx, sy);
      }
    },
    [onStick]
  );

  const resetLeftStick = useCallback(
    (pointerId?: number) => {
      const st = leftStateRef.current;
      if (pointerId !== undefined && pointerId !== st.pointerId) return;
      if (st.pointerId !== null && leftZoneRef.current) {
        try {
          if (leftZoneRef.current.hasPointerCapture(st.pointerId)) {
            leftZoneRef.current.releasePointerCapture(st.pointerId);
          }
        } catch {
          // ignore
        }
      }
      st.pointerId = null;
      st.rawX = 0;
      st.rawY = 0;
      st.outX = 0;
      st.outY = 0;
      updateKnob(leftZoneRef.current, leftKnobRef.current, 0, 0);
      onStick('left', 0, 0);
    },
    [onStick]
  );

  const resetRightStick = useCallback(
    (pointerId?: number) => {
      const st = rightStateRef.current;
      if (pointerId !== undefined && pointerId !== st.pointerId) return;
      if (st.pointerId !== null && rightZoneRef.current) {
        try {
          if (rightZoneRef.current.hasPointerCapture(st.pointerId)) {
            rightZoneRef.current.releasePointerCapture(st.pointerId);
          }
        } catch {
          // ignore
        }
      }
      st.pointerId = null;
      st.rawX = 0;
      st.rawY = 0;
      st.outX = 0;
      st.outY = 0;
      st.lastEmit = 0;
      updateKnob(rightZoneRef.current, rightKnobRef.current, 0, 0);
      onStick('right', 0, 0);
    },
    [onStick]
  );

  useEffect(() => {
    let rafId = 0;
    const loop = () => {
      if (rightStateRef.current.pointerId !== null) {
        emitRightStick(false);
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [emitRightStick]);

  useEffect(() => {
    const handleGlobalUp = (e: PointerEvent) => {
      resetLeftStick(e.pointerId);
      resetRightStick(e.pointerId);
      for (const [btnName, ptrId] of btnPointersRef.current.entries()) {
        if (ptrId === e.pointerId) {
          btnPointersRef.current.delete(btnName);
          setActiveButtons((prev) => {
            const next = new Set(prev);
            next.delete(btnName);
            return next;
          });
          onPadButton(btnName, false);
        }
      }
    };

    const handleBlur = () => {
      resetLeftStick();
      resetRightStick();
      for (const btnName of btnPointersRef.current.keys()) {
        onPadButton(btnName, false);
      }
      btnPointersRef.current.clear();
      setActiveButtons(new Set());
    };

    window.addEventListener('pointerup', handleGlobalUp);
    window.addEventListener('pointercancel', handleGlobalUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('pointerup', handleGlobalUp);
      window.removeEventListener('pointercancel', handleGlobalUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [onPadButton, resetLeftStick, resetRightStick]);

  const bindPadProps = (padName: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      onFirstTouch?.();
      btnPointersRef.current.set(padName, e.pointerId);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setActiveButtons((prev) => new Set(prev).add(padName));
      onPadButton(padName, true);
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (btnPointersRef.current.get(padName) !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      btnPointersRef.current.delete(padName);
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      setActiveButtons((prev) => {
        const next = new Set(prev);
        next.delete(padName);
        return next;
      });
      onPadButton(padName, false);
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (btnPointersRef.current.get(padName) !== e.pointerId) return;
      btnPointersRef.current.delete(padName);
      setActiveButtons((prev) => {
        const next = new Set(prev);
        next.delete(padName);
        return next;
      });
      onPadButton(padName, false);
    },
  });

  const btnClass = (padName: string, extra: string) =>
    `${styles.padBtn} ${extra} ${activeButtons.has(padName) ? styles.padBtnActive : ''}`;

  return (
    <div
      className={dockBelow ? styles.mobilePadDock : styles.mobilePad}
      aria-label="Controle virtual estilo DualSense PS5"
    >
      {!dockBelow && !isFullscreen && isPortrait && (
        <div className={styles.rotateBanner}>
          <RotateCw size={12} />
          <span>Gire na horizontal para melhor visão</span>
        </div>
      )}

      {/* Left PS5 Shoulders */}
      <div className={`${styles.shoulderGroup} ${styles.shoulderLeft}`}>
        <button
          type="button"
          className={btnClass('L2', styles.triggerBtn)}
          aria-label="L2 Gatilho Esquerdo"
          {...bindPadProps('L2')}
        >
          L2
        </button>
        <button
          type="button"
          className={btnClass('L1', styles.bumperBtn)}
          aria-label="L1 Ombro Esquerdo"
          {...bindPadProps('L1')}
        >
          L1
        </button>
      </div>

      {/* Right PS5 Shoulders */}
      <div className={`${styles.shoulderGroup} ${styles.shoulderRight}`}>
        <button
          type="button"
          className={btnClass('R1', styles.bumperBtn)}
          aria-label="R1 Ombro Direito"
          {...bindPadProps('R1')}
        >
          R1
        </button>
        <button
          type="button"
          className={btnClass('R2', styles.triggerBtn)}
          aria-label="R2 Gatilho Direito"
          {...bindPadProps('R2')}
        >
          R2
        </button>
      </div>

      {/* Center DualSense Create (Share) & Options */}
      <div className={styles.centerCluster}>
        <button
          type="button"
          className={btnClass('Share', styles.auxBtn)}
          aria-label="Botão Create / Share"
          {...bindPadProps('Share')}
        >
          <Camera size={11} />
        </button>
        <div className={styles.touchpadHint} aria-hidden="true">
          <span className={styles.touchpadBar} />
        </div>
        <button
          type="button"
          className={btnClass('Options', styles.auxBtn)}
          aria-label="Botão Options / Menu"
          {...bindPadProps('Options')}
        >
          <Menu size={11} />
        </button>
      </div>

      {/* Left DualSense D-Pad */}
      <div className={styles.dpadCluster} aria-label="Direcional DualSense">
        <div className={styles.dpadCrossBase} aria-hidden="true" />
        <button
          type="button"
          className={btnClass('DpadUp', `${styles.dpadBtn} ${styles.dpadUp}`)}
          aria-label="Cima"
          {...bindPadProps('DpadUp')}
        >
          <ArrowUp size={12} />
        </button>
        <button
          type="button"
          className={btnClass('DpadDown', `${styles.dpadBtn} ${styles.dpadDown}`)}
          aria-label="Baixo"
          {...bindPadProps('DpadDown')}
        >
          <ArrowDown size={12} />
        </button>
        <button
          type="button"
          className={btnClass('DpadLeft', `${styles.dpadBtn} ${styles.dpadLeft}`)}
          aria-label="Esquerda"
          {...bindPadProps('DpadLeft')}
        >
          <ArrowLeft size={12} />
        </button>
        <button
          type="button"
          className={btnClass('DpadRight', `${styles.dpadBtn} ${styles.dpadRight}`)}
          aria-label="Direita"
          {...bindPadProps('DpadRight')}
        >
          <ArrowRight size={12} />
        </button>
      </div>

      {/* Left Analog Stick + L3 */}
      <div
        ref={leftZoneRef}
        className={styles.stickLeftZone}
        aria-label="Analógico esquerdo"
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFirstTouch?.();
          leftStateRef.current.pointerId = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          const { dx, dy } = readStickNorm(e.currentTarget, e.clientX, e.clientY);
          leftStateRef.current.rawX = dx;
          leftStateRef.current.rawY = dy;
          updateKnob(leftZoneRef.current, leftKnobRef.current, dx, dy);
          emitLeftStick(true);
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== leftStateRef.current.pointerId) return;
          const { dx, dy } = readStickNorm(e.currentTarget, e.clientX, e.clientY);
          leftStateRef.current.rawX = dx;
          leftStateRef.current.rawY = dy;
          updateKnob(leftZoneRef.current, leftKnobRef.current, dx, dy);
          emitLeftStick(false);
        }}
        onPointerUp={(e) => resetLeftStick(e.pointerId)}
        onPointerCancel={(e) => resetLeftStick(e.pointerId)}
      >
        <div className={styles.stickRingInner} aria-hidden="true" />
        <div ref={leftKnobRef} className={styles.stickKnob} />
      </div>

      <button
        type="button"
        className={btnClass('L3', styles.l3Btn)}
        aria-label="L3 Correr"
        {...bindPadProps('L3')}
      >
        L3
      </button>

      {/* Right Analog Stick (Camera) */}
      <div
        ref={rightZoneRef}
        className={styles.stickRightZone}
        aria-label="Analógico direito (câmera)"
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onFirstTouch?.();
          rightStateRef.current.pointerId = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          const { dx, dy } = readStickNorm(e.currentTarget, e.clientX, e.clientY);
          rightStateRef.current.rawX = dx;
          rightStateRef.current.rawY = dy;
          updateKnob(rightZoneRef.current, rightKnobRef.current, dx, dy);
          emitRightStick(true);
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== rightStateRef.current.pointerId) return;
          const { dx, dy } = readStickNorm(e.currentTarget, e.clientX, e.clientY);
          rightStateRef.current.rawX = dx;
          rightStateRef.current.rawY = dy;
          updateKnob(rightZoneRef.current, rightKnobRef.current, dx, dy);
          emitRightStick(false);
        }}
        onPointerUp={(e) => resetRightStick(e.pointerId)}
        onPointerCancel={(e) => resetRightStick(e.pointerId)}
      >
        <div className={styles.stickRingInner} aria-hidden="true" />
        <div ref={rightKnobRef} className={styles.stickKnob} />
      </div>

      {/* PS5 Action Diamond (Triangle, Circle, Cross, Square) */}
      <div className={styles.faceCluster} aria-label="Botões de ação PlayStation">
        <button
          type="button"
          className={btnClass('Triangle', `${styles.faceBtn} ${styles.btnTri}`)}
          aria-label="Triângulo"
          {...bindPadProps('Triangle')}
        >
          <Triangle size={13} strokeWidth={2.4} />
        </button>
        <button
          type="button"
          className={btnClass('Circle', `${styles.faceBtn} ${styles.btnCir}`)}
          aria-label="Círculo"
          {...bindPadProps('Circle')}
        >
          <Circle size={13} strokeWidth={2.4} />
        </button>
        <button
          type="button"
          className={btnClass('Cross', `${styles.faceBtn} ${styles.btnCrs}`)}
          aria-label="Xis"
          {...bindPadProps('Cross')}
        >
          <X size={14} strokeWidth={2.5} />
        </button>
        <button
          type="button"
          className={btnClass('Square', `${styles.faceBtn} ${styles.btnSqr}`)}
          aria-label="Quadrado"
          {...bindPadProps('Square')}
        >
          <Square size={12} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}
