import { memo, useEffect, useRef } from 'react';
import styles from './MobileGamepad.module.css';

const STICK_DEADZONE = 0.08;

function shapeStickAxis(val: number): number {
  if (!Number.isFinite(val) || Math.abs(val) < STICK_DEADZONE) return 0;
  const sign = Math.sign(val);
  const norm = (Math.abs(val) - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  const out = sign * Math.pow(norm, 1.05);
  return out === 0 ? 0 : out;
}

interface RectButtonSpec {
  name: string;
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  label?: string;
  stroke?: string;
  textColor?: string;
}

interface CircleButtonSpec {
  name: string;
  kind: 'circle';
  cx: number;
  cy: number;
  r: number;
  label?: string;
  stroke?: string;
  textColor?: string;
}

type PadButtonSpec = RectButtonSpec | CircleButtonSpec;

interface StickSpec {
  cx: number;
  cy: number;
  r: number;
  stroke: string;
}

interface PadLayout {
  w: number;
  h: number;
  compact: boolean;
  isPortraitOverlay: boolean;
  buttons: PadButtonSpec[];
  leftStick: StickSpec;
  rightStick: StickSpec;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function buildPadLayout(
  w: number,
  h: number,
  dockBelow: boolean,
  isFullscreen: boolean
): PadLayout {
  const compact = dockBelow || h < 440 || w < 680;
  const buttons: PadButtonSpec[] = [];

  const padX = dockBelow ? 12 : 16;
  const topY = dockBelow ? 10 : 12;

  const trigW = dockBelow ? clamp(w * 0.145, 56, 76) : clamp(w * 0.13, 56, 82);
  const trigH = dockBelow ? 38 : clamp(h * 0.088, 34, 48);
  const bumpW = dockBelow ? clamp(w * 0.135, 52, 70) : clamp(w * 0.12, 52, 74);
  const bumpH = dockBelow ? 34 : clamp(h * 0.078, 30, 42);

  buttons.push({ name: 'L2', kind: 'rect', x: padX, y: topY, w: trigW, h: trigH, radius: 8, label: 'L2' });
  buttons.push({
    name: 'L1',
    kind: 'rect',
    x: padX + trigW + 8,
    y: topY,
    w: bumpW,
    h: bumpH,
    radius: 7,
    label: 'L1',
  });

  buttons.push({
    name: 'R1',
    kind: 'rect',
    x: w - padX - trigW - 8 - bumpW,
    y: topY,
    w: bumpW,
    h: bumpH,
    radius: 7,
    label: 'R1',
  });
  buttons.push({
    name: 'R2',
    kind: 'rect',
    x: w - padX - trigW,
    y: topY,
    w: trigW,
    h: trigH,
    radius: 8,
    label: 'R2',
  });

  // Always expose Share & Options on mobile too so all DualSense commands are present
  const sysW = compact ? 30 : 34;
  const sysH = compact ? 24 : 26;
  const sysGap = compact ? 14 : 52;
  buttons.push({
    name: 'Share',
    kind: 'rect',
    x: w / 2 - sysGap / 2 - sysW,
    y: topY + 2,
    w: sysW,
    h: sysH,
    radius: 6,
    textColor: '#d4d4dc',
  });
  buttons.push({
    name: 'Options',
    kind: 'rect',
    x: w / 2 + sysGap / 2,
    y: topY + 2,
    w: sysW,
    h: sysH,
    radius: 6,
    textColor: '#d4d4dc',
  });

  const leftStickR = dockBelow ? 44 : clamp(w * 0.095, 44, 66);
  const rightStickR = dockBelow ? 44 : clamp(w * 0.095, 44, 66);
  const leftStick: StickSpec = {
    cx: (dockBelow ? 20 : 16) + leftStickR,
    cy: h - 12 - leftStickR,
    r: leftStickR,
    stroke: 'rgba(255, 255, 255, 0.28)',
  };

  const faceSize = dockBelow ? 98 : clamp(w * 0.21, 96, 138);
  const faceX = w - 14 - faceSize;
  const faceY = dockBelow ? 56 : h - 14 - faceSize;
  const faceBtnR = faceSize * 0.19;
  const faceCenterX = faceX + faceSize / 2;
  const faceCenterY = faceY + faceSize / 2;
  const faceOffset = faceSize * 0.34;

  buttons.push({
    name: 'Triangle',
    kind: 'circle',
    cx: faceCenterX,
    cy: faceCenterY - faceOffset,
    r: faceBtnR,
    stroke: 'rgba(0, 245, 122, 0.58)',
    textColor: '#00f57a',
  });
  buttons.push({
    name: 'Circle',
    kind: 'circle',
    cx: faceCenterX + faceOffset,
    cy: faceCenterY,
    r: faceBtnR,
    stroke: 'rgba(255, 30, 77, 0.58)',
    textColor: '#ff1e4d',
  });
  buttons.push({
    name: 'Cross',
    kind: 'circle',
    cx: faceCenterX,
    cy: faceCenterY + faceOffset,
    r: faceBtnR,
    stroke: 'rgba(0, 210, 255, 0.58)',
    textColor: '#00d2ff',
  });
  buttons.push({
    name: 'Square',
    kind: 'circle',
    cx: faceCenterX - faceOffset,
    cy: faceCenterY,
    r: faceBtnR,
    stroke: 'rgba(255, 199, 0, 0.58)',
    textColor: '#ffc700',
  });

  const rightStick: StickSpec = dockBelow
    ? {
        cx: w - 20 - rightStickR,
        cy: h - 10 - rightStickR,
        r: rightStickR,
        stroke: 'rgba(255, 77, 0, 0.48)',
      }
    : {
        cx: faceX - 18 - rightStickR,
        cy: h - 14 - rightStickR,
        r: rightStickR,
        stroke: 'rgba(255, 77, 0, 0.48)',
      };

  const l3R = dockBelow ? 23 : clamp(w * 0.042, 20, 26);
  buttons.push({
    name: 'L3',
    kind: 'circle',
    cx: dockBelow ? w / 2 : leftStick.cx + leftStick.r + l3R + 14,
    cy: dockBelow ? h - 18 - l3R : leftStick.cy + 4,
    r: l3R,
    label: 'L3',
    stroke: 'rgba(255, 199, 0, 0.54)',
    textColor: '#ffc700',
  });

  const dpadSize = dockBelow ? 96 : clamp(w * 0.165, 82, 114);
  const dpadX = padX;
  const dpadY = dockBelow
    ? 56
    : Math.max(topY + trigH + 8, leftStick.cy - leftStick.r - 14 - dpadSize);
  const dpadCell = dpadSize * 0.34;
  const dpadMid = dpadSize * 0.33;

  buttons.push({
    name: 'DpadUp',
    kind: 'rect',
    x: dpadX + dpadMid,
    y: dpadY,
    w: dpadCell,
    h: dpadCell,
    radius: 7,
  });
  buttons.push({
    name: 'DpadDown',
    kind: 'rect',
    x: dpadX + dpadMid,
    y: dpadY + dpadSize - dpadCell,
    w: dpadCell,
    h: dpadCell,
    radius: 7,
  });
  buttons.push({
    name: 'DpadLeft',
    kind: 'rect',
    x: dpadX,
    y: dpadY + dpadMid,
    w: dpadCell,
    h: dpadCell,
    radius: 7,
  });
  buttons.push({
    name: 'DpadRight',
    kind: 'rect',
    x: dpadX + dpadSize - dpadCell,
    y: dpadY + dpadMid,
    w: dpadCell,
    h: dpadCell,
    radius: 7,
  });

  return {
    w,
    h,
    compact,
    isPortraitOverlay: !dockBelow && !isFullscreen && h > w,
    buttons,
    leftStick,
    rightStick,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawButtonSymbol(ctx: CanvasRenderingContext2D, btn: PadButtonSpec) {
  const cx = btn.kind === 'circle' ? btn.cx : btn.x + btn.w / 2;
  const cy = btn.kind === 'circle' ? btn.cy : btn.y + btn.h / 2;
  const color = btn.textColor || '#fafafa';

  if (btn.label) {
    ctx.fillStyle = color;
    ctx.font = '700 11px Roboto, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(btn.label, cx, cy + 0.5);
    return;
  }

  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (btn.name === 'Triangle') {
    const s = 6;
    ctx.beginPath();
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + s, cy + s * 0.75);
    ctx.lineTo(cx - s, cy + s * 0.75);
    ctx.closePath();
    ctx.stroke();
  } else if (btn.name === 'Circle') {
    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.stroke();
  } else if (btn.name === 'Cross') {
    const s = 5;
    ctx.beginPath();
    ctx.moveTo(cx - s, cy - s);
    ctx.lineTo(cx + s, cy + s);
    ctx.moveTo(cx + s, cy - s);
    ctx.lineTo(cx - s, cy + s);
    ctx.stroke();
  } else if (btn.name === 'Square') {
    const s = 5;
    ctx.strokeRect(cx - s, cy - s, s * 2, s * 2);
  } else if (btn.name.startsWith('Dpad')) {
    const s = 4;
    ctx.beginPath();
    if (btn.name === 'DpadUp') {
      ctx.moveTo(cx, cy - s);
      ctx.lineTo(cx + s, cy + s * 0.7);
      ctx.lineTo(cx - s, cy + s * 0.7);
    } else if (btn.name === 'DpadDown') {
      ctx.moveTo(cx, cy + s);
      ctx.lineTo(cx + s, cy - s * 0.7);
      ctx.lineTo(cx - s, cy - s * 0.7);
    } else if (btn.name === 'DpadLeft') {
      ctx.moveTo(cx - s, cy);
      ctx.lineTo(cx + s * 0.7, cy - s);
      ctx.lineTo(cx + s * 0.7, cy + s);
    } else {
      ctx.moveTo(cx + s, cy);
      ctx.lineTo(cx - s * 0.7, cy - s);
      ctx.lineTo(cx - s * 0.7, cy + s);
    }
    ctx.closePath();
    ctx.fill();
  } else if (btn.name === 'Share') {
    ctx.strokeRect(cx - 5, cy - 3.5, 10, 7);
    ctx.beginPath();
    ctx.arc(cx, cy, 1.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (btn.name === 'Options') {
    for (let dy = -3; dy <= 3; dy += 3) {
      ctx.beginPath();
      ctx.moveTo(cx - 4.5, cy + dy);
      ctx.lineTo(cx + 4.5, cy + dy);
      ctx.stroke();
    }
  }
}

function drawStick(
  ctx: CanvasRenderingContext2D,
  spec: StickSpec,
  nx: number,
  ny: number,
  isOverlay: boolean
) {
  ctx.beginPath();
  ctx.arc(spec.cx, spec.cy, spec.r, 0, Math.PI * 2);
  ctx.fillStyle = isOverlay ? 'rgba(14, 14, 20, 0.28)' : 'rgba(14, 14, 18, 0.72)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = spec.stroke;
  ctx.stroke();

  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(spec.cx, spec.cy, spec.r * 0.72, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = isOverlay ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.18)';
  ctx.stroke();
  ctx.restore();

  const maxOffset = spec.r * 0.54;
  const kx = spec.cx + nx * maxOffset;
  const ky = spec.cy + ny * maxOffset;
  const kr = spec.r * 0.44;

  ctx.beginPath();
  ctx.arc(kx, ky, kr, 0, Math.PI * 2);
  ctx.fillStyle = isOverlay ? 'rgba(35, 35, 44, 0.48)' : '#23232c';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = isOverlay ? 'rgba(250, 250, 250, 0.54)' : 'rgba(250, 250, 250, 0.78)';
  ctx.stroke();
}

function hitTestControl(
  layout: PadLayout,
  x: number,
  y: number
): { kind: 'leftStick' | 'rightStick' } | { kind: 'btn'; name: string } | null {
  const pad = 6;
  for (const btn of layout.buttons) {
    if (btn.kind === 'circle') {
      if (Math.hypot(x - btn.cx, y - btn.cy) <= btn.r + pad) {
        return { kind: 'btn', name: btn.name };
      }
    } else {
      if (
        x >= btn.x - pad &&
        x <= btn.x + btn.w + pad &&
        y >= btn.y - pad &&
        y <= btn.y + btn.h + pad
      ) {
        return { kind: 'btn', name: btn.name };
      }
    }
  }

  if (Math.hypot(x - layout.leftStick.cx, y - layout.leftStick.cy) <= layout.leftStick.r + pad) {
    return { kind: 'leftStick' };
  }
  if (Math.hypot(x - layout.rightStick.cx, y - layout.rightStick.cy) <= layout.rightStick.r + pad) {
    return { kind: 'rightStick' };
  }
  return null;
}

function normalizeStickFromPoint(spec: StickSpec, x: number, y: number) {
  let dx = (x - spec.cx) / Math.max(1, spec.r);
  let dy = (y - spec.cy) / Math.max(1, spec.r);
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

export const MobileGamepad = memo(function MobileGamepad({
  dockBelow = false,
  isFullscreen = false,
  onPadButton,
  onStick,
  onFirstTouch,
}: MobileGamepadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const propsRef = useRef({ dockBelow, isFullscreen, onPadButton, onStick, onFirstTouch });
  propsRef.current = { dockBelow, isFullscreen, onPadButton, onStick, onFirstTouch };

  const redrawRef = useRef<(() => void) | null>(null);
  const pointerHandlersRef = useRef<{
    onPointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => void;
    onPointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => void;
    onPointerEnd: (e: React.PointerEvent<HTMLCanvasElement>) => void;
    onTouchEnd: (e: React.TouchEvent<HTMLCanvasElement>) => void;
  } | null>(null);

  useEffect(() => {
    redrawRef.current?.();
  }, [dockBelow, isFullscreen]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const supportsPointer = typeof window !== 'undefined' && 'PointerEvent' in window;
    let layout: PadLayout | null = null;
    let rafDrawId = 0;

    const pointerToBtn = new Map<number, { name: string; pointerType: string }>();
    const touchToBtn = new Map<number, string>();
    const activeBtnCounts = new Map<string, number>();

    const leftState = {
      pointerId: null as number | null,
      pointerType: 'touch',
      touchId: null as number | null,
      mouseActive: false,
      rawX: 0,
      rawY: 0,
      outX: 0,
      outY: 0,
    };
    const rightState = {
      pointerId: null as number | null,
      pointerType: 'touch',
      touchId: null as number | null,
      mouseActive: false,
      rawX: 0,
      rawY: 0,
      outX: 0,
      outY: 0,
    };
    let activeMouseBtn: string | null = null;
    let lastTouchAt = 0;

    const draw = () => {
      rafDrawId = 0;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      if (w <= 1 || h <= 1) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      const isOverlay = !propsRef.current.dockBelow;
      layout = buildPadLayout(
        w,
        h,
        propsRef.current.dockBelow,
        propsRef.current.isFullscreen
      );

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      for (const btn of layout.buttons) {
        const isActive = (activeBtnCounts.get(btn.name) ?? 0) > 0;
        ctx.save();
        if (btn.kind === 'circle') {
          ctx.beginPath();
          ctx.arc(btn.cx, btn.cy, btn.r, 0, Math.PI * 2);
        } else {
          drawRoundedRect(ctx, btn.x, btn.y, btn.w, btn.h, btn.radius);
        }
        ctx.fillStyle = isActive
          ? 'rgba(255, 77, 0, 0.44)'
          : isOverlay
            ? 'rgba(14, 14, 20, 0.34)'
            : 'rgba(18, 18, 24, 0.78)';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = isActive
          ? '#ff4d00'
          : btn.stroke || (isOverlay ? 'rgba(255, 255, 255, 0.32)' : 'rgba(255, 255, 255, 0.28)');
        ctx.stroke();
        ctx.globalAlpha = isActive ? 0.96 : isOverlay ? 0.72 : 0.92;
        drawButtonSymbol(ctx, btn);
        ctx.restore();
      }

      drawStick(ctx, layout.leftStick, leftState.rawX, leftState.rawY, isOverlay);
      drawStick(ctx, layout.rightStick, rightState.rawX, rightState.rawY, isOverlay);

      if (layout.isPortraitOverlay) {
        const bannerW = 224;
        const bannerH = 24;
        const bx = w / 2 - bannerW / 2;
        const by = h - 34;
        drawRoundedRect(ctx, bx, by, bannerW, bannerH, 5);
        ctx.fillStyle = 'rgba(15, 15, 19, 0.92)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 199, 0, 0.56)';
        ctx.stroke();
        ctx.fillStyle = '#ffc700';
        ctx.font = '600 11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('Gire na horizontal para melhor visao', w / 2, by + bannerH / 2);
      }
    };

    const scheduleDraw = () => {
      if (!rafDrawId) {
        rafDrawId = window.requestAnimationFrame(draw);
      }
    };
    redrawRef.current = scheduleDraw;

    const emitStick = (side: 'left' | 'right', force = false) => {
      const st = side === 'left' ? leftState : rightState;
      const shapedX = shapeStickAxis(st.rawX);
      const shapedY = shapeStickAxis(st.rawY);
      const sx = shapedX === 0 ? 0 : Number(shapedX.toFixed(3));
      const sy = shapedY === 0 ? 0 : Number(shapedY.toFixed(3));
      const threshold = side === 'left' ? 0 : 0.003;
      const changed = Math.abs(sx - st.outX) > threshold || Math.abs(sy - st.outY) > threshold;
      const isZeroNow = sx === 0 && sy === 0 && (st.outX !== 0 || st.outY !== 0);
      if (force || isZeroNow || changed) {
        st.outX = sx;
        st.outY = sy;
        propsRef.current.onStick(side, sx, sy);
      }
    };

    const resetStick = (side: 'left' | 'right') => {
      const st = side === 'left' ? leftState : rightState;
      st.pointerId = null;
      st.touchId = null;
      st.mouseActive = false;
      st.rawX = 0;
      st.rawY = 0;
      st.outX = 0;
      st.outY = 0;
      propsRef.current.onStick(side, 0, 0);
      scheduleDraw();
    };

    const pressButton = (padName: string) => {
      const prev = activeBtnCounts.get(padName) ?? 0;
      activeBtnCounts.set(padName, prev + 1);
      if (prev === 0) {
        propsRef.current.onPadButton(padName, true);
        scheduleDraw();
      }
    };

    const releaseButton = (padName: string) => {
      const prev = activeBtnCounts.get(padName) ?? 0;
      if (prev <= 1) {
        activeBtnCounts.delete(padName);
        if (prev > 0) {
          propsRef.current.onPadButton(padName, false);
          scheduleDraw();
        }
      } else {
        activeBtnCounts.set(padName, prev - 1);
      }
    };

    const toLocalPoint = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    };

    const releasePointer = (pointerId: number) => {
      const btnEntry = pointerToBtn.get(pointerId);
      if (btnEntry) {
        pointerToBtn.delete(pointerId);
        releaseButton(btnEntry.name);
      }
      if (leftState.pointerId === pointerId) {
        resetStick('left');
      }
      if (rightState.pointerId === pointerId) {
        resetStick('right');
      }
    };

    const resetNonMousePointers = () => {
      for (const [pid, entry] of Array.from(pointerToBtn.entries())) {
        if (entry.pointerType !== 'mouse') {
          pointerToBtn.delete(pid);
          releaseButton(entry.name);
        }
      }
      if (leftState.pointerId !== null && leftState.pointerType !== 'mouse') {
        resetStick('left');
      }
      if (rightState.pointerId !== null && rightState.pointerType !== 'mouse') {
        resetStick('right');
      }
    };

    const resetAllControls = () => {
      pointerToBtn.clear();
      touchToBtn.clear();
      for (const padName of Array.from(activeBtnCounts.keys())) {
        activeBtnCounts.delete(padName);
        propsRef.current.onPadButton(padName, false);
      }
      activeMouseBtn = null;
      resetStick('left');
      resetStick('right');
      scheduleDraw();
    };

    const reconcileActiveTouches = (touchesList: TouchList) => {
      const liveIds = new Set<number>();
      for (let i = 0; i < touchesList.length; i += 1) {
        liveIds.add(touchesList[i].identifier);
      }
      for (const [tid, padName] of Array.from(touchToBtn.entries())) {
        if (!liveIds.has(tid)) {
          touchToBtn.delete(tid);
          releaseButton(padName);
        }
      }
      if (leftState.touchId !== null && !liveIds.has(leftState.touchId)) {
        resetStick('left');
      }
      if (rightState.touchId !== null && !liveIds.has(rightState.touchId)) {
        resetStick('right');
      }
      if (touchesList.length === 0) {
        resetNonMousePointers();
      }
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!supportsPointer || !layout) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.pointerType !== 'mouse') {
        lastTouchAt = performance.now();
      } else if (performance.now() - lastTouchAt < 900) {
        return;
      }

      const pt = toLocalPoint(e.clientX, e.clientY);
      const hit = hitTestControl(layout, pt.x, pt.y);
      if (!hit) return;

      e.preventDefault();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore unsupported synthetic pointer capture
      }
      propsRef.current.onFirstTouch?.();

      if (hit.kind === 'btn') {
        if (pointerToBtn.has(e.pointerId)) {
          releasePointer(e.pointerId);
        }
        pointerToBtn.set(e.pointerId, { name: hit.name, pointerType: e.pointerType || 'touch' });
        pressButton(hit.name);
      } else if (hit.kind === 'leftStick') {
        leftState.pointerId = e.pointerId;
        leftState.pointerType = e.pointerType || 'touch';
        const { dx, dy } = normalizeStickFromPoint(layout.leftStick, pt.x, pt.y);
        leftState.rawX = dx;
        leftState.rawY = dy;
        emitStick('left', true);
        scheduleDraw();
      } else {
        rightState.pointerId = e.pointerId;
        rightState.pointerType = e.pointerType || 'touch';
        const { dx, dy } = normalizeStickFromPoint(layout.rightStick, pt.x, pt.y);
        rightState.rawX = dx;
        rightState.rawY = dy;
        emitStick('right', true);
        scheduleDraw();
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!supportsPointer || !layout) return;
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        releasePointer(e.pointerId);
        return;
      }

      if (leftState.pointerId === e.pointerId) {
        const pt = toLocalPoint(e.clientX, e.clientY);
        const { dx, dy } = normalizeStickFromPoint(layout.leftStick, pt.x, pt.y);
        leftState.rawX = dx;
        leftState.rawY = dy;
        emitStick('left', false);
        scheduleDraw();
      } else if (rightState.pointerId === e.pointerId) {
        const pt = toLocalPoint(e.clientX, e.clientY);
        const { dx, dy } = normalizeStickFromPoint(layout.rightStick, pt.x, pt.y);
        rightState.rawX = dx;
        rightState.rawY = dy;
        emitStick('right', false);
        scheduleDraw();
      }
    };

    const handlePointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!supportsPointer) return;
      if (e.pointerType !== 'mouse') {
        lastTouchAt = performance.now();
      }
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore release error when capture already lost
      }
      releasePointer(e.pointerId);
    };

    const handleReactTouchEnd = (e: React.TouchEvent<HTMLCanvasElement>) => {
      lastTouchAt = performance.now();
      if (!supportsPointer) {
        for (let i = 0; i < e.changedTouches.length; i += 1) {
          const touch = e.changedTouches[i];
          const padName = touchToBtn.get(touch.identifier);
          if (padName) {
            touchToBtn.delete(touch.identifier);
            releaseButton(padName);
          }
          if (leftState.touchId === touch.identifier) resetStick('left');
          if (rightState.touchId === touch.identifier) resetStick('right');
        }
      }
      reconcileActiveTouches(e.nativeEvent.touches);
    };

    pointerHandlersRef.current = {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerEnd: handlePointerEnd,
      onTouchEnd: handleReactTouchEnd,
    };

    const handleNativeTouchPrevent = (e: TouchEvent) => {
      e.preventDefault();
      lastTouchAt = performance.now();
      if (supportsPointer || !layout) return;
      if (e.type === 'touchstart') {
        for (let i = 0; i < e.changedTouches.length; i += 1) {
          const touch = e.changedTouches[i];
          const pt = toLocalPoint(touch.clientX, touch.clientY);
          const hit = hitTestControl(layout, pt.x, pt.y);
          if (!hit) continue;
          propsRef.current.onFirstTouch?.();
          if (hit.kind === 'btn') {
            touchToBtn.set(touch.identifier, hit.name);
            pressButton(hit.name);
          } else if (hit.kind === 'leftStick') {
            leftState.touchId = touch.identifier;
            const { dx, dy } = normalizeStickFromPoint(layout.leftStick, pt.x, pt.y);
            leftState.rawX = dx;
            leftState.rawY = dy;
            emitStick('left', true);
            scheduleDraw();
          } else {
            rightState.touchId = touch.identifier;
            const { dx, dy } = normalizeStickFromPoint(layout.rightStick, pt.x, pt.y);
            rightState.rawX = dx;
            rightState.rawY = dy;
            emitStick('right', true);
            scheduleDraw();
          }
        }
      } else if (e.type === 'touchmove') {
        for (let i = 0; i < e.changedTouches.length; i += 1) {
          const touch = e.changedTouches[i];
          if (leftState.touchId === touch.identifier) {
            const pt = toLocalPoint(touch.clientX, touch.clientY);
            const { dx, dy } = normalizeStickFromPoint(layout.leftStick, pt.x, pt.y);
            leftState.rawX = dx;
            leftState.rawY = dy;
            emitStick('left', false);
            scheduleDraw();
          } else if (rightState.touchId === touch.identifier) {
            const pt = toLocalPoint(touch.clientX, touch.clientY);
            const { dx, dy } = normalizeStickFromPoint(layout.rightStick, pt.x, pt.y);
            rightState.rawX = dx;
            rightState.rawY = dy;
            emitStick('right', false);
            scheduleDraw();
          }
        }
        reconcileActiveTouches(e.touches);
      }
    };

    const handleWindowPointerEnd = (e: PointerEvent) => {
      releasePointer(e.pointerId);
    };

    const handleWindowTouchEnd = (e: TouchEvent) => {
      lastTouchAt = performance.now();
      if (!supportsPointer) {
        for (let i = 0; i < e.changedTouches.length; i += 1) {
          const touch = e.changedTouches[i];
          const padName = touchToBtn.get(touch.identifier);
          if (padName) {
            touchToBtn.delete(touch.identifier);
            releaseButton(padName);
          }
          if (leftState.touchId === touch.identifier) resetStick('left');
          if (rightState.touchId === touch.identifier) resetStick('right');
        }
      }
      reconcileActiveTouches(e.touches);
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (supportsPointer || performance.now() - lastTouchAt < 900) return;
      if (e.button !== 0 || !layout) return;
      const pt = toLocalPoint(e.clientX, e.clientY);
      const hit = hitTestControl(layout, pt.x, pt.y);
      if (!hit) return;
      propsRef.current.onFirstTouch?.();
      if (hit.kind === 'btn') {
        activeMouseBtn = hit.name;
        pressButton(hit.name);
      } else if (hit.kind === 'leftStick') {
        leftState.mouseActive = true;
        const { dx, dy } = normalizeStickFromPoint(layout.leftStick, pt.x, pt.y);
        leftState.rawX = dx;
        leftState.rawY = dy;
        emitStick('left', true);
        scheduleDraw();
      } else {
        rightState.mouseActive = true;
        const { dx, dy } = normalizeStickFromPoint(layout.rightStick, pt.x, pt.y);
        rightState.rawX = dx;
        rightState.rawY = dy;
        emitStick('right', true);
        scheduleDraw();
      }
    };

    const handleWindowMouseMove = (e: MouseEvent) => {
      if (supportsPointer || performance.now() - lastTouchAt < 900 || !layout) return;
      if (leftState.mouseActive) {
        const pt = toLocalPoint(e.clientX, e.clientY);
        const { dx, dy } = normalizeStickFromPoint(layout.leftStick, pt.x, pt.y);
        leftState.rawX = dx;
        leftState.rawY = dy;
        emitStick('left', false);
        scheduleDraw();
      }
      if (rightState.mouseActive) {
        const pt = toLocalPoint(e.clientX, e.clientY);
        const { dx, dy } = normalizeStickFromPoint(layout.rightStick, pt.x, pt.y);
        rightState.rawX = dx;
        rightState.rawY = dy;
        emitStick('right', false);
        scheduleDraw();
      }
    };

    const handleWindowMouseUp = () => {
      if (activeMouseBtn) {
        const name = activeMouseBtn;
        activeMouseBtn = null;
        releaseButton(name);
      }
      if (leftState.mouseActive) resetStick('left');
      if (rightState.mouseActive) resetStick('right');
    };

    const handleBlur = () => {
      resetAllControls();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) resetAllControls();
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleWheel = () => {};

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && (entry.contentRect.width <= 1 || entry.contentRect.height <= 1)) {
        resetAllControls();
        return;
      }
      scheduleDraw();
    });
    ro.observe(canvas);
    scheduleDraw();

    canvas.addEventListener('touchstart', handleNativeTouchPrevent, { passive: false });
    canvas.addEventListener('touchmove', handleNativeTouchPrevent, { passive: false });
    canvas.addEventListener('mousedown', handleMouseDown);
    canvas.addEventListener('contextmenu', handleContextMenu);
    canvas.addEventListener('wheel', handleWheel, { passive: true });
    if (supportsPointer) {
      window.addEventListener('pointerup', handleWindowPointerEnd, { passive: true });
      window.addEventListener('pointercancel', handleWindowPointerEnd, { passive: true });
    }
    window.addEventListener('touchend', handleWindowTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleWindowTouchEnd, { passive: true });
    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pagehide', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('fullscreenchange', resetAllControls);

    return () => {
      resetAllControls();
      pointerHandlersRef.current = null;
      redrawRef.current = null;
      if (rafDrawId) window.cancelAnimationFrame(rafDrawId);
      ro.disconnect();
      canvas.removeEventListener('touchstart', handleNativeTouchPrevent);
      canvas.removeEventListener('touchmove', handleNativeTouchPrevent);
      canvas.removeEventListener('mousedown', handleMouseDown);
      canvas.removeEventListener('contextmenu', handleContextMenu);
      canvas.removeEventListener('wheel', handleWheel);
      if (supportsPointer) {
        window.removeEventListener('pointerup', handleWindowPointerEnd);
        window.removeEventListener('pointercancel', handleWindowPointerEnd);
      }
      window.removeEventListener('touchend', handleWindowTouchEnd);
      window.removeEventListener('touchcancel', handleWindowTouchEnd);
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('pagehide', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('fullscreenchange', resetAllControls);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={dockBelow ? styles.canvasDock : styles.canvasOverlay}
      aria-label="Controle virtual estilo DualSense PS5"
      onPointerDown={(e) => pointerHandlersRef.current?.onPointerDown(e)}
      onPointerMove={(e) => pointerHandlersRef.current?.onPointerMove(e)}
      onPointerUp={(e) => pointerHandlersRef.current?.onPointerEnd(e)}
      onPointerCancel={(e) => pointerHandlersRef.current?.onPointerEnd(e)}
      onLostPointerCapture={(e) => pointerHandlersRef.current?.onPointerEnd(e)}
      onTouchEnd={(e) => pointerHandlersRef.current?.onTouchEnd(e)}
      onTouchCancel={(e) => pointerHandlersRef.current?.onTouchEnd(e)}
    />
  );
});
