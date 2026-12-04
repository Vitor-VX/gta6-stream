import { memo, useEffect, useRef } from 'react';
import styles from './MobileGamepad.module.css';

const STICK_DEADZONE = 0.06;

function shapeStickAxis(val: number): number {
  if (Math.abs(val) < STICK_DEADZONE) return 0;
  const sign = Math.sign(val);
  const norm = (Math.abs(val) - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  return sign * Math.pow(norm, 1.05);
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

  const padX = dockBelow ? 12 : 14;
  const topY = dockBelow ? 10 : 12;

  const trigW = clamp(w * 0.095, 40, 56);
  const trigH = clamp(h * 0.06, 28, 36);
  const bumpW = clamp(w * 0.09, 38, 52);
  const bumpH = clamp(h * 0.05, 24, 32);

  buttons.push({ name: 'L2', kind: 'rect', x: padX, y: topY, w: trigW, h: trigH, radius: 7, label: 'L2' });
  buttons.push({
    name: 'L1',
    kind: 'rect',
    x: padX + trigW + 6,
    y: topY,
    w: bumpW,
    h: bumpH,
    radius: 6,
    label: 'L1',
  });

  buttons.push({
    name: 'R1',
    kind: 'rect',
    x: w - padX - trigW - 6 - bumpW,
    y: topY,
    w: bumpW,
    h: bumpH,
    radius: 6,
    label: 'R1',
  });
  buttons.push({
    name: 'R2',
    kind: 'rect',
    x: w - padX - trigW,
    y: topY,
    w: trigW,
    h: trigH,
    radius: 7,
    label: 'R2',
  });

  if (!compact) {
    buttons.push({
      name: 'Share',
      kind: 'rect',
      x: w / 2 - 58,
      y: topY + 2,
      w: 28,
      h: 22,
      radius: 5,
      textColor: '#b4b4c0',
    });
    buttons.push({
      name: 'Options',
      kind: 'rect',
      x: w / 2 + 30,
      y: topY + 2,
      w: 28,
      h: 22,
      radius: 5,
      textColor: '#b4b4c0',
    });
  }

  const leftStickR = dockBelow ? 39 : clamp(w * 0.075, 34, 50);
  const rightStickR = dockBelow ? 39 : clamp(w * 0.078, 34, 52);
  const leftStick: StickSpec = {
    cx: (dockBelow ? 20 : 16) + leftStickR,
    cy: h - 12 - leftStickR,
    r: leftStickR,
    stroke: 'rgba(255, 255, 255, 0.28)',
  };

  const faceSize = dockBelow ? 84 : clamp(w * 0.16, 76, 112);
  const faceX = w - (dockBelow ? 12 : 12) - faceSize;
  const faceY = dockBelow ? 52 : h - 12 - faceSize;
  const faceBtnR = faceSize * 0.17;
  const faceCenterX = faceX + faceSize / 2;
  const faceCenterY = faceY + faceSize / 2;
  const faceOffset = faceSize * 0.33;

  buttons.push({
    name: 'Triangle',
    kind: 'circle',
    cx: faceCenterX,
    cy: faceCenterY - faceOffset,
    r: faceBtnR,
    stroke: 'rgba(0, 245, 122, 0.72)',
    textColor: '#00f57a',
  });
  buttons.push({
    name: 'Circle',
    kind: 'circle',
    cx: faceCenterX + faceOffset,
    cy: faceCenterY,
    r: faceBtnR,
    stroke: 'rgba(255, 30, 77, 0.72)',
    textColor: '#ff1e4d',
  });
  buttons.push({
    name: 'Cross',
    kind: 'circle',
    cx: faceCenterX,
    cy: faceCenterY + faceOffset,
    r: faceBtnR,
    stroke: 'rgba(0, 210, 255, 0.72)',
    textColor: '#00d2ff',
  });
  buttons.push({
    name: 'Square',
    kind: 'circle',
    cx: faceCenterX - faceOffset,
    cy: faceCenterY,
    r: faceBtnR,
    stroke: 'rgba(255, 199, 0, 0.72)',
    textColor: '#ffc700',
  });

  const rightStick: StickSpec = dockBelow
    ? {
        cx: w - 20 - rightStickR,
        cy: h - 12 - rightStickR,
        r: rightStickR,
        stroke: 'rgba(255, 77, 0, 0.56)',
      }
    : {
        cx: faceX - 18 - rightStickR,
        cy: h - 12 - rightStickR,
        r: rightStickR,
        stroke: 'rgba(255, 77, 0, 0.56)',
      };

  const l3R = dockBelow ? 19 : clamp(w * 0.032, 15, 20);
  buttons.push({
    name: 'L3',
    kind: 'circle',
    cx: dockBelow ? w / 2 : leftStick.cx + leftStick.r + l3R + 12,
    cy: dockBelow ? h - 22 - l3R : leftStick.cy + 4,
    r: l3R,
    label: 'L3',
    stroke: 'rgba(255, 199, 0, 0.62)',
    textColor: '#ffc700',
  });

  const dpadSize = dockBelow ? 78 : clamp(w * 0.13, 64, 92);
  const dpadX = padX;
  const dpadY = dockBelow ? 52 : leftStick.cy - leftStick.r - 14 - dpadSize;
  const dpadCell = dpadSize * 0.34;
  const dpadMid = dpadSize * 0.33;

  buttons.push({
    name: 'DpadUp',
    kind: 'rect',
    x: dpadX + dpadMid,
    y: dpadY,
    w: dpadCell,
    h: dpadCell,
    radius: 6,
  });
  buttons.push({
    name: 'DpadDown',
    kind: 'rect',
    x: dpadX + dpadMid,
    y: dpadY + dpadSize - dpadCell,
    w: dpadCell,
    h: dpadCell,
    radius: 6,
  });
  buttons.push({
    name: 'DpadLeft',
    kind: 'rect',
    x: dpadX,
    y: dpadY + dpadMid,
    w: dpadCell,
    h: dpadCell,
    radius: 6,
  });
  buttons.push({
    name: 'DpadRight',
    kind: 'rect',
    x: dpadX + dpadSize - dpadCell,
    y: dpadY + dpadMid,
    w: dpadCell,
    h: dpadCell,
    radius: 6,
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
  ny: number
) {
  ctx.beginPath();
  ctx.arc(spec.cx, spec.cy, spec.r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(14, 14, 18, 0.78)';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = spec.stroke;
  ctx.stroke();

  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.arc(spec.cx, spec.cy, spec.r * 0.72, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.stroke();
  ctx.restore();

  const maxOffset = spec.r * 0.54;
  const kx = spec.cx + nx * maxOffset;
  const ky = spec.cy + ny * maxOffset;
  const kr = spec.r * 0.44;

  ctx.beginPath();
  ctx.arc(kx, ky, kr, 0, Math.PI * 2);
  ctx.fillStyle = '#23232c';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(250, 250, 250, 0.78)';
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

  useEffect(() => {
    redrawRef.current?.();
  }, [dockBelow, isFullscreen]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let layout: PadLayout | null = null;
    let rafDrawId = 0;

    const touchToBtn = new Map<number, string>();
    const activeBtnCounts = new Map<string, number>();

    const leftState = { touchId: null as number | null, mouseActive: false, rawX: 0, rawY: 0, outX: 0, outY: 0 };
    const rightState = { touchId: null as number | null, mouseActive: false, rawX: 0, rawY: 0, outX: 0, outY: 0 };
    let activeMouseBtn: string | null = null;

    const draw = () => {
      rafDrawId = 0;
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      layout = buildPadLayout(
        w,
        h,
        propsRef.current.dockBelow,
        propsRef.current.isFullscreen
      );

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      if (!layout.compact) {
        drawRoundedRect(ctx, w / 2 - 26, 13, 52, 20, 5);
        ctx.fillStyle = 'rgba(15, 15, 19, 0.72)';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.stroke();

        ctx.fillStyle = '#ff4d00';
        ctx.fillRect(w / 2 - 15, 27, 30, 2);
      }

      for (const btn of layout.buttons) {
        const isActive = (activeBtnCounts.get(btn.name) ?? 0) > 0;
        ctx.save();
        if (btn.kind === 'circle') {
          ctx.beginPath();
          ctx.arc(btn.cx, btn.cy, btn.r, 0, Math.PI * 2);
        } else {
          drawRoundedRect(ctx, btn.x, btn.y, btn.w, btn.h, btn.radius);
        }
        ctx.fillStyle = isActive ? 'rgba(255, 77, 0, 0.48)' : 'rgba(18, 18, 24, 0.86)';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = isActive ? '#ff4d00' : btn.stroke || 'rgba(255, 255, 255, 0.26)';
        ctx.stroke();
        drawButtonSymbol(ctx, btn);
        ctx.restore();
      }

      drawStick(ctx, layout.leftStick, leftState.rawX, leftState.rawY);
      drawStick(ctx, layout.rightStick, rightState.rawX, rightState.rawY);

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
      const sx = Number(shapeStickAxis(st.rawX).toFixed(3));
      const sy = Number(shapeStickAxis(st.rawY).toFixed(3));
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

    const handleTouchStart = (e: TouchEvent) => {
      if (!layout) return;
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
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!layout) return;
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
    };

    const handleTouchEnd = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i += 1) {
        const touch = e.changedTouches[i];
        const padName = touchToBtn.get(touch.identifier);
        if (padName) {
          touchToBtn.delete(touch.identifier);
          releaseButton(padName);
        }
        if (leftState.touchId === touch.identifier) {
          resetStick('left');
        }
        if (rightState.touchId === touch.identifier) {
          resetStick('right');
        }
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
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
      if (!layout) return;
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

    const handleVisibilityChange = () => {
      if (document.hidden) handleBlur();
    };

    const handleWheel = () => {};

    const ro = new ResizeObserver(() => scheduleDraw());
    ro.observe(canvas);
    scheduleDraw();

    canvas.addEventListener('touchstart', handleTouchStart, { passive: true });
    canvas.addEventListener('touchmove', handleTouchMove, { passive: true });
    canvas.addEventListener('touchend', handleTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    canvas.addEventListener('mousedown', handleMouseDown);
    canvas.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      redrawRef.current = null;
      if (rafDrawId) window.cancelAnimationFrame(rafDrawId);
      ro.disconnect();
      canvas.removeEventListener('touchstart', handleTouchStart);
      canvas.removeEventListener('touchmove', handleTouchMove);
      canvas.removeEventListener('touchend', handleTouchEnd);
      canvas.removeEventListener('touchcancel', handleTouchEnd);
      canvas.removeEventListener('mousedown', handleMouseDown);
      canvas.removeEventListener('wheel', handleWheel);
      window.removeEventListener('mousemove', handleWindowMouseMove);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={dockBelow ? styles.canvasDock : styles.canvasOverlay}
      aria-label="Controle virtual estilo DualSense PS5"
    />
  );
});
