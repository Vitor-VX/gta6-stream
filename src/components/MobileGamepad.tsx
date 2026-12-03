import { useEffect, useRef, useState } from 'react';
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
  const [isPortrait, setIsPortrait] = useState(
    () => typeof window !== 'undefined' && window.innerHeight > window.innerWidth
  );

  const rootRef = useRef<HTMLDivElement | null>(null);
  const leftZoneRef = useRef<HTMLDivElement | null>(null);
  const leftKnobRef = useRef<HTMLDivElement | null>(null);
  const rightZoneRef = useRef<HTMLDivElement | null>(null);
  const rightKnobRef = useRef<HTMLDivElement | null>(null);

  const callbacksRef = useRef({ onPadButton, onStick, onFirstTouch });
  callbacksRef.current = { onPadButton, onStick, onFirstTouch };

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

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const btnEls = new Map<string, HTMLElement>();
    root.querySelectorAll<HTMLElement>('[data-pad-btn]').forEach((el) => {
      const name = el.getAttribute('data-pad-btn');
      if (name) btnEls.set(name, el);
    });

    const touchToBtn = new Map<number, string>();
    const activeBtnCounts = new Map<string, number>();

    const leftState = { touchId: null as number | null, mouseActive: false, rawX: 0, rawY: 0, outX: 0, outY: 0 };
    const rightState = {
      touchId: null as number | null,
      mouseActive: false,
      rawX: 0,
      rawY: 0,
      outX: 0,
      outY: 0,
    };
    let activeMouseBtn: string | null = null;

    const updateKnob = (zone: HTMLDivElement | null, knob: HTMLDivElement | null, nx: number, ny: number) => {
      if (!zone || !knob) return;
      const maxOffset = zone.clientWidth * 0.27;
      knob.style.transform = `translate3d(${(nx * maxOffset).toFixed(1)}px, ${(ny * maxOffset).toFixed(1)}px, 0)`;
    };

    const emitStick = (side: 'left' | 'right', force = false) => {
      const st = side === 'left' ? leftState : rightState;
      const sx = Number(shapeStickAxis(st.rawX).toFixed(3));
      const sy = Number(shapeStickAxis(st.rawY).toFixed(3));
      const threshold = side === 'left' ? 0 : 0.003;
      const changed = Math.abs(sx - st.outX) > threshold || Math.abs(sy - st.outY) > threshold;
      const isZeroNow = sx === 0 && sy === 0 && (st.outX !== 0 || st.outY !== 0);
      if (force || isZeroNow || changed) {
        st.outX = sx;
        st.outY = sy;
        callbacksRef.current.onStick(side, sx, sy);
      }
    };

    const resetStick = (side: 'left' | 'right') => {
      const st = side === 'left' ? leftState : rightState;
      const zone = side === 'left' ? leftZoneRef.current : rightZoneRef.current;
      const knob = side === 'left' ? leftKnobRef.current : rightKnobRef.current;
      st.touchId = null;
      st.mouseActive = false;
      st.rawX = 0;
      st.rawY = 0;
      st.outX = 0;
      st.outY = 0;
      updateKnob(zone, knob, 0, 0);
      callbacksRef.current.onStick(side, 0, 0);
    };

    const pressButton = (padName: string) => {
      const prev = activeBtnCounts.get(padName) ?? 0;
      activeBtnCounts.set(padName, prev + 1);
      if (prev === 0) {
        btnEls.get(padName)?.classList.add(styles.padBtnActive);
        callbacksRef.current.onPadButton(padName, true);
      }
    };

    const releaseButton = (padName: string) => {
      const prev = activeBtnCounts.get(padName) ?? 0;
      if (prev <= 1) {
        activeBtnCounts.delete(padName);
        btnEls.get(padName)?.classList.remove(styles.padBtnActive);
        if (prev > 0) {
          callbacksRef.current.onPadButton(padName, false);
        }
      } else {
        activeBtnCounts.set(padName, prev - 1);
      }
    };

    const findButtonName = (target: EventTarget | null): string | null => {
      if (!(target instanceof Element)) return null;
      const btn = target.closest<HTMLElement>('[data-pad-btn]');
      return btn ? btn.getAttribute('data-pad-btn') : null;
    };

    const handleTouchStart = (e: TouchEvent) => {
      const target = e.target;
      const leftZone = leftZoneRef.current;
      const rightZone = rightZoneRef.current;

      let handled = false;
      for (let i = 0; i < e.changedTouches.length; i += 1) {
        const touch = e.changedTouches[i];
        const touchTarget = (touch.target as EventTarget | null) || target;
        const padName = findButtonName(touchTarget);
        if (padName) {
          handled = true;
          callbacksRef.current.onFirstTouch?.();
          touchToBtn.set(touch.identifier, padName);
          pressButton(padName);
          continue;
        }
        if (leftZone && touchTarget instanceof Node && leftZone.contains(touchTarget)) {
          handled = true;
          callbacksRef.current.onFirstTouch?.();
          leftState.touchId = touch.identifier;
          const { dx, dy } = readStickNorm(leftZone, touch.clientX, touch.clientY);
          leftState.rawX = dx;
          leftState.rawY = dy;
          updateKnob(leftZone, leftKnobRef.current, dx, dy);
          emitStick('left', true);
          continue;
        }
        if (rightZone && touchTarget instanceof Node && rightZone.contains(touchTarget)) {
          handled = true;
          callbacksRef.current.onFirstTouch?.();
          rightState.touchId = touch.identifier;
          const { dx, dy } = readStickNorm(rightZone, touch.clientX, touch.clientY);
          rightState.rawX = dx;
          rightState.rawY = dy;
          updateKnob(rightZone, rightKnobRef.current, dx, dy);
          emitStick('right', true);
        }
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      const leftZone = leftZoneRef.current;
      const rightZone = rightZoneRef.current;
      let handled = false;

      for (let i = 0; i < e.changedTouches.length; i += 1) {
        const touch = e.changedTouches[i];
        if (leftState.touchId === touch.identifier && leftZone) {
          handled = true;
          const { dx, dy } = readStickNorm(leftZone, touch.clientX, touch.clientY);
          leftState.rawX = dx;
          leftState.rawY = dy;
          updateKnob(leftZone, leftKnobRef.current, dx, dy);
          emitStick('left', false);
        } else if (rightState.touchId === touch.identifier && rightZone) {
          handled = true;
          const { dx, dy } = readStickNorm(rightZone, touch.clientX, touch.clientY);
          rightState.rawX = dx;
          rightState.rawY = dy;
          updateKnob(rightZone, rightKnobRef.current, dx, dy);
          emitStick('right', false);
        } else if (touchToBtn.has(touch.identifier)) {
          handled = true;
        }
      }

      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      let handled = false;
      for (let i = 0; i < e.changedTouches.length; i += 1) {
        const touch = e.changedTouches[i];
        const padName = touchToBtn.get(touch.identifier);
        if (padName) {
          handled = true;
          touchToBtn.delete(touch.identifier);
          releaseButton(padName);
        }
        if (leftState.touchId === touch.identifier) {
          handled = true;
          resetStick('left');
        }
        if (rightState.touchId === touch.identifier) {
          handled = true;
          resetStick('right');
        }
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const padName = findButtonName(e.target);
      if (padName) {
        e.preventDefault();
        e.stopPropagation();
        callbacksRef.current.onFirstTouch?.();
        activeMouseBtn = padName;
        pressButton(padName);
        return;
      }
      const leftZone = leftZoneRef.current;
      const rightZone = rightZoneRef.current;
      if (leftZone && e.target instanceof Node && leftZone.contains(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        callbacksRef.current.onFirstTouch?.();
        leftState.mouseActive = true;
        const { dx, dy } = readStickNorm(leftZone, e.clientX, e.clientY);
        leftState.rawX = dx;
        leftState.rawY = dy;
        updateKnob(leftZone, leftKnobRef.current, dx, dy);
        emitStick('left', true);
      } else if (rightZone && e.target instanceof Node && rightZone.contains(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        callbacksRef.current.onFirstTouch?.();
        rightState.mouseActive = true;
        const { dx, dy } = readStickNorm(rightZone, e.clientX, e.clientY);
        rightState.rawX = dx;
        rightState.rawY = dy;
        updateKnob(rightZone, rightKnobRef.current, dx, dy);
        emitStick('right', true);
      }
    };

    const handleWindowMouseMove = (e: MouseEvent) => {
      if (leftState.mouseActive && leftZoneRef.current) {
        const { dx, dy } = readStickNorm(leftZoneRef.current, e.clientX, e.clientY);
        leftState.rawX = dx;
        leftState.rawY = dy;
        updateKnob(leftZoneRef.current, leftKnobRef.current, dx, dy);
        emitStick('left', false);
      }
      if (rightState.mouseActive && rightZoneRef.current) {
        const { dx, dy } = readStickNorm(rightZoneRef.current, e.clientX, e.clientY);
        rightState.rawX = dx;
        rightState.rawY = dy;
        updateKnob(rightZoneRef.current, rightKnobRef.current, dx, dy);
        emitStick('right', false);
      }
    };

    const handleWindowMouseUp = () => {
      if (activeMouseBtn) {
        const name = activeMouseBtn;
        activeMouseBtn = null;
        releaseButton(name);
      }
      if (leftState.mouseActive) {
        resetStick('left');
      }
      if (rightState.mouseActive) {
        resetStick('right');
      }
    };

    const handleBlur = () => {
      touchToBtn.clear();
      for (const padName of Array.from(activeBtnCounts.keys())) {
        activeBtnCounts.delete(padName);
        btnEls.get(padName)?.classList.remove(styles.padBtnActive);
        callbacksRef.current.onPadButton(padName, false);
      }
      activeMouseBtn = null;
      resetStick('left');
      resetStick('right');
    };

    root.addEventListener('touchstart', handleTouchStart, { passive: false });
    root.addEventListener('touchmove', handleTouchMove, { passive: false });
    root.addEventListener('touchend', handleTouchEnd, { passive: false });
    root.addEventListener('touchcancel', handleTouchEnd, { passive: false });
    root.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleWindowMouseMove);
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('blur', handleBlur);

    return () => {
      root.removeEventListener('touchstart', handleTouchStart);
      root.removeEventListener('touchmove', handleTouchMove);
      root.removeEventListener('touchend', handleTouchEnd);
      root.removeEventListener('touchcancel', handleTouchEnd);
      root.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  const btnClass = (extra: string) => `${styles.padBtn} ${extra}`;

  return (
    <div
      ref={rootRef}
      className={dockBelow ? styles.mobilePadDock : styles.mobilePad}
      aria-label="Controle virtual estilo DualSense PS5"
    >
      {!dockBelow && !isFullscreen && isPortrait && (
        <div className={styles.rotateBanner}>
          <RotateCw size={12} />
          <span>Gire na horizontal para melhor visão</span>
        </div>
      )}

      <div className={`${styles.shoulderGroup} ${styles.shoulderLeft}`}>
        <button
          type="button"
          data-pad-btn="L2"
          className={btnClass(styles.triggerBtn)}
          aria-label="L2 Gatilho Esquerdo"
        >
          L2
        </button>
        <button
          type="button"
          data-pad-btn="L1"
          className={btnClass(styles.bumperBtn)}
          aria-label="L1 Ombro Esquerdo"
        >
          L1
        </button>
      </div>

      <div className={`${styles.shoulderGroup} ${styles.shoulderRight}`}>
        <button
          type="button"
          data-pad-btn="R1"
          className={btnClass(styles.bumperBtn)}
          aria-label="R1 Ombro Direito"
        >
          R1
        </button>
        <button
          type="button"
          data-pad-btn="R2"
          className={btnClass(styles.triggerBtn)}
          aria-label="R2 Gatilho Direito"
        >
          R2
        </button>
      </div>

      <div className={styles.centerCluster}>
        <button
          type="button"
          data-pad-btn="Share"
          className={btnClass(styles.auxBtn)}
          aria-label="Botão Create / Share"
        >
          <Camera size={11} />
        </button>
        <div className={styles.touchpadHint} aria-hidden="true">
          <span className={styles.touchpadBar} />
        </div>
        <button
          type="button"
          data-pad-btn="Options"
          className={btnClass(styles.auxBtn)}
          aria-label="Botão Options / Menu"
        >
          <Menu size={11} />
        </button>
      </div>

      <div className={styles.dpadCluster} aria-label="Direcional DualSense">
        <div className={styles.dpadCrossBase} aria-hidden="true" />
        <button
          type="button"
          data-pad-btn="DpadUp"
          className={btnClass(`${styles.dpadBtn} ${styles.dpadUp}`)}
          aria-label="Cima"
        >
          <ArrowUp size={12} />
        </button>
        <button
          type="button"
          data-pad-btn="DpadDown"
          className={btnClass(`${styles.dpadBtn} ${styles.dpadDown}`)}
          aria-label="Baixo"
        >
          <ArrowDown size={12} />
        </button>
        <button
          type="button"
          data-pad-btn="DpadLeft"
          className={btnClass(`${styles.dpadBtn} ${styles.dpadLeft}`)}
          aria-label="Esquerda"
        >
          <ArrowLeft size={12} />
        </button>
        <button
          type="button"
          data-pad-btn="DpadRight"
          className={btnClass(`${styles.dpadBtn} ${styles.dpadRight}`)}
          aria-label="Direita"
        >
          <ArrowRight size={12} />
        </button>
      </div>

      <div
        ref={leftZoneRef}
        className={styles.stickLeftZone}
        aria-label="Analógico esquerdo"
      >
        <div className={styles.stickRingInner} aria-hidden="true" />
        <div ref={leftKnobRef} className={styles.stickKnob} />
      </div>

      <button
        type="button"
        data-pad-btn="L3"
        className={btnClass(styles.l3Btn)}
        aria-label="L3 Correr"
      >
        L3
      </button>

      <div
        ref={rightZoneRef}
        className={styles.stickRightZone}
        aria-label="Analógico direito (câmera)"
      >
        <div className={styles.stickRingInner} aria-hidden="true" />
        <div ref={rightKnobRef} className={styles.stickKnob} />
      </div>

      <div className={styles.faceCluster} aria-label="Botões de ação PlayStation">
        <button
          type="button"
          data-pad-btn="Triangle"
          className={btnClass(`${styles.faceBtn} ${styles.btnTri}`)}
          aria-label="Triângulo"
        >
          <Triangle size={13} strokeWidth={2.4} />
        </button>
        <button
          type="button"
          data-pad-btn="Circle"
          className={btnClass(`${styles.faceBtn} ${styles.btnCir}`)}
          aria-label="Círculo"
        >
          <Circle size={13} strokeWidth={2.4} />
        </button>
        <button
          type="button"
          data-pad-btn="Cross"
          className={btnClass(`${styles.faceBtn} ${styles.btnCrs}`)}
          aria-label="Xis"
        >
          <X size={14} strokeWidth={2.5} />
        </button>
        <button
          type="button"
          data-pad-btn="Square"
          className={btnClass(`${styles.faceBtn} ${styles.btnSqr}`)}
          aria-label="Quadrado"
        >
          <Square size={12} strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}
