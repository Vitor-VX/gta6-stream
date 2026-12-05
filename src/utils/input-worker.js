'use strict';

const POLL_INTERVAL_MS = 8;
const PACKET_BYTES = 16;
const RIGHT_STICK_LOOK_SENSITIVITY = 14;
const STICK_DEADZONE = 0.02;

function sanitizeAxis(value) {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(-1, Math.min(1, Number(value)));
  if (Math.abs(clamped) < STICK_DEADZONE) return 0;
  return clamped === 0 ? 0 : clamped;
}

const currentState = {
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

let pollTimer = null;

function clampInt16(value) {
  if (value > 32767) return 32767;
  if (value < -32768) return -32768;
  return value | 0;
}

function clampInt8(value) {
  if (value > 127) return 127;
  if (value < -127) return -127;
  return value | 0;
}

function resetActiveInputs() {
  currentState.keys = 0;
  currentState.mouseX = 0;
  currentState.mouseY = 0;
  currentState.mouseButtons = 0;
  currentState.gamepad.leftX = 0;
  currentState.gamepad.leftY = 0;
  currentState.gamepad.rightX = 0;
  currentState.gamepad.rightY = 0;
  currentState.gamepad.buttons = 0;
}

function packAndEmit() {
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

  const buffer = new ArrayBuffer(PACKET_BYTES);
  const view = new DataView(buffer);

  // 0-1: Sequência (uint16)
  view.setUint16(0, currentState.seq, true);
  // 2-3: ACK (uint16)
  view.setUint16(2, currentState.ack & 0xffff, true);
  // 4: Botões principais do teclado/ações (uint8 bitmask)
  view.setUint8(4, currentState.keys & 0xff);
  // 5-6: Mouse Delta X (int16)
  view.setInt16(5, dx, true);
  // 7-8: Mouse Delta Y (int16)
  view.setInt16(7, dy, true);
  // 9: Botões do mouse (uint8 bitmask)
  view.setUint8(9, currentState.mouseButtons & 0xff);
  // 10-11: Analógico Esquerdo X (int8) + reservado 0
  view.setInt8(10, clampInt8(Math.round(currentState.gamepad.leftX * 127)));
  view.setInt8(11, 0);
  // 12-13: Analógico Esquerdo Y (int8) + reservado 0
  view.setInt8(12, clampInt8(Math.round(currentState.gamepad.leftY * 127)));
  view.setInt8(13, 0);
  // 14-15: Ações extras / DualSense padButtons (uint16 bitmask)
  view.setUint16(14, currentState.gamepad.buttons & 0xffff, true);

  self.postMessage({ type: 'packet', seq: currentState.seq, buffer }, [buffer]);
}

function startPolling() {
  if (pollTimer !== null) return;
  pollTimer = setInterval(packAndEmit, POLL_INTERVAL_MS);
}

function stopPolling() {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

self.onmessage = function (event) {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  switch (msg.type) {
    case 'start':
      startPolling();
      break;
    case 'stop':
      stopPolling();
      resetActiveInputs();
      break;
    case 'keys':
      currentState.keys = Number(msg.keys || 0) & 0xff;
      break;
    case 'mouse_buttons':
      currentState.mouseButtons = Number(msg.mouseButtons || 0) & 0xff;
      break;
    case 'mouse_delta': {
      const dx = Number(msg.dx);
      const dy = Number(msg.dy);
      if (Number.isFinite(dx)) currentState.mouseX += dx;
      if (Number.isFinite(dy)) currentState.mouseY += dy;
      break;
    }
    case 'stick': {
      const x = sanitizeAxis(msg.x);
      const y = sanitizeAxis(msg.y);
      const wasActive =
        msg.stick === 'right'
          ? currentState.gamepad.rightX !== 0 || currentState.gamepad.rightY !== 0
          : currentState.gamepad.leftX !== 0 || currentState.gamepad.leftY !== 0;
      if (msg.stick === 'right') {
        currentState.gamepad.rightX = x;
        currentState.gamepad.rightY = y;
      } else {
        currentState.gamepad.leftX = x;
        currentState.gamepad.leftY = y;
      }
      if (wasActive && x === 0 && y === 0 && pollTimer !== null) {
        packAndEmit();
      }
      break;
    }
    case 'pad_buttons':
      currentState.gamepad.buttons = Number(msg.buttons || 0) >>> 0;
      break;
    case 'ack':
      currentState.ack = Number(msg.ack || 0) & 0xffff;
      break;
    case 'seq':
      currentState.seq = Number(msg.seq || 0) & 0xffff;
      break;
    case 'release_all':
      resetActiveInputs();
      if (pollTimer !== null) {
        packAndEmit();
      }
      break;
    default:
      break;
  }
};
