'use strict';

let reader = null;
let currentTrack = null;
let offscreen = null;
let gl = null;
let glProgram = null;
let glBuffer = null;
let glTexture = null;
let ctx2d = null;
let renderBackend = null;
let running = false;
let targetMaxHeight = 1080;

const VERT_SRC = [
  'attribute vec2 a_pos;',
  'varying vec2 v_uv;',
  'void main() {',
  '  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);',
  '  gl_Position = vec4(a_pos, 0.0, 1.0);',
  '}',
].join('\n');

const FRAG_SRC = [
  'precision mediump float;',
  'uniform sampler2D u_tex;',
  'varying vec2 v_uv;',
  'void main() {',
  '  gl_FragColor = texture2D(u_tex, v_uv);',
  '}',
].join('\n');

function compileShader(context, type, source) {
  const shader = context.createShader(type);
  if (!shader) return null;
  context.shaderSource(shader, source);
  context.compileShader(shader);
  if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
    context.deleteShader(shader);
    return null;
  }
  return shader;
}

function initWebGL(canvas, width, height) {
  if (typeof WebGLRenderingContext === 'undefined') {
    return false;
  }

  const opts = {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    desynchronized: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  };

  const context = canvas.getContext('webgl2', opts) || canvas.getContext('webgl', opts);
  if (!context) return false;

  const vert = compileShader(context, context.VERTEX_SHADER, VERT_SRC);
  const frag = compileShader(context, context.FRAGMENT_SHADER, FRAG_SRC);
  if (!vert || !frag) {
    if (vert) context.deleteShader(vert);
    if (frag) context.deleteShader(frag);
    return false;
  }

  const program = context.createProgram();
  if (!program) {
    context.deleteShader(vert);
    context.deleteShader(frag);
    return false;
  }
  context.attachShader(program, vert);
  context.attachShader(program, frag);
  context.linkProgram(program);
  context.deleteShader(vert);
  context.deleteShader(frag);

  if (!context.getProgramParameter(program, context.LINK_STATUS)) {
    context.deleteProgram(program);
    return false;
  }

  const buffer = context.createBuffer();
  const texture = context.createTexture();
  if (!buffer || !texture) {
    if (buffer) context.deleteBuffer(buffer);
    if (texture) context.deleteTexture(texture);
    context.deleteProgram(program);
    return false;
  }

  context.useProgram(program);

  context.bindBuffer(context.ARRAY_BUFFER, buffer);
  context.bufferData(
    context.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    context.STATIC_DRAW
  );

  const posLoc = context.getAttribLocation(program, 'a_pos');
  context.enableVertexAttribArray(posLoc);
  context.vertexAttribPointer(posLoc, 2, context.FLOAT, false, 0, 0);

  context.activeTexture(context.TEXTURE0);
  context.bindTexture(context.TEXTURE_2D, texture);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MIN_FILTER, context.LINEAR);
  context.texParameteri(context.TEXTURE_2D, context.TEXTURE_MAG_FILTER, context.LINEAR);

  const texLoc = context.getUniformLocation(program, 'u_tex');
  if (texLoc) context.uniform1i(texLoc, 0);

  context.viewport(0, 0, width, height);

  gl = context;
  glProgram = program;
  glBuffer = buffer;
  glTexture = texture;
  renderBackend = 'webgl';
  return true;
}

function init2DFallback(width, height) {
  releaseRenderResources();
  offscreen = new OffscreenCanvas(width, height);
  ctx2d = offscreen.getContext('2d', { alpha: false, desynchronized: true });
  renderBackend = ctx2d ? '2d' : null;
  return Boolean(ctx2d);
}

function releaseRenderResources() {
  if (gl) {
    try {
      if (glTexture) gl.deleteTexture(glTexture);
      if (glBuffer) gl.deleteBuffer(glBuffer);
      if (glProgram) gl.deleteProgram(glProgram);
    } catch (e) {}
  }
  gl = null;
  glProgram = null;
  glBuffer = null;
  glTexture = null;
  ctx2d = null;
  offscreen = null;
  renderBackend = null;
}

function ensureRenderer(width, height) {
  if (!offscreen) {
    offscreen = new OffscreenCanvas(width, height);
    if (!initWebGL(offscreen, width, height)) {
      init2DFallback(width, height);
    }
    return;
  }

  if (offscreen.width !== width || offscreen.height !== height) {
    offscreen.width = width;
    offscreen.height = height;
    if (renderBackend === 'webgl' && gl) {
      gl.viewport(0, 0, width, height);
    }
  }
}

function drawFrameToBitmap(videoFrame, width, height) {
  ensureRenderer(width, height);

  if (renderBackend === 'webgl' && gl && glTexture) {
    try {
      gl.bindTexture(gl.TEXTURE_2D, glTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoFrame);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return offscreen.transferToImageBitmap();
    } catch (e) {
      // Fallback safely from WebGL to Canvas 2D if texture upload fails on any device
      if (!init2DFallback(width, height)) {
        return null;
      }
    }
  }

  if (renderBackend === '2d' && ctx2d && offscreen) {
    ctx2d.drawImage(videoFrame, 0, 0, width, height);
    return offscreen.transferToImageBitmap();
  }

  return null;
}

function cleanup() {
  running = false;
  if (reader) {
    try {
      reader.cancel().catch(function () {});
    } catch (e) {}
    reader = null;
  }
  if (currentTrack) {
    try {
      currentTrack.stop();
    } catch (e) {}
    currentTrack = null;
  }
  releaseRenderResources();
}

async function startStream(track, maxHeight) {
  cleanup();
  if (typeof maxHeight === 'number' && maxHeight > 0) {
    targetMaxHeight = maxHeight;
  }

  if (typeof MediaStreamTrackProcessor === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    if (track && typeof track.stop === 'function') {
      try {
        track.stop();
      } catch (e) {}
    }
    self.postMessage({
      type: 'fallback',
      reason: 'MediaStreamTrackProcessor ou OffscreenCanvas indisponivel no Worker.',
    });
    return;
  }

  currentTrack = track;
  running = true;

  try {
    const processor = new MediaStreamTrackProcessor({ track: track });
    reader = processor.readable.getReader();
    let notifiedStart = false;

    while (running) {
      const result = await reader.read();
      if (result.done || !result.value) break;

      const videoFrame = result.value;
      const workerReadAt = performance.now();

      try {
        const srcW = videoFrame.displayWidth || videoFrame.codedWidth || 1280;
        const srcH = videoFrame.displayHeight || videoFrame.codedHeight || 720;
        let w = srcW;
        let h = srcH;
        if (targetMaxHeight > 0 && srcH > targetMaxHeight) {
          const scale = targetMaxHeight / srcH;
          h = targetMaxHeight;
          w = Math.max(2, Math.round((srcW * scale) / 2) * 2);
        }
        const bitmap = drawFrameToBitmap(videoFrame, w, h);

        if (bitmap) {
          if (!notifiedStart) {
            notifiedStart = true;
            self.postMessage({ type: 'started', width: w, height: h, backend: renderBackend });
          }

          self.postMessage(
            {
              type: 'frame',
              bitmap: bitmap,
              width: w,
              height: h,
              workerReadAt: workerReadAt,
            },
            [bitmap]
          );
        }
      } finally {
        videoFrame.close();
      }
    }
  } catch (err) {
    if (running) {
      self.postMessage({
        type: 'fallback',
        reason: err && err.message ? err.message : 'Falha ao processar frames WebCodecs.',
      });
    }
  } finally {
    cleanup();
  }
}

self.onmessage = function (event) {
  const data = event.data;
  if (!data) return;

  if (data.type === 'start' && data.track) {
    void startStream(data.track, data.maxHeight);
  } else if (data.type === 'config') {
    if (typeof data.maxHeight === 'number' && data.maxHeight > 0) {
      targetMaxHeight = data.maxHeight;
    }
  } else if (data.type === 'stop') {
    cleanup();
  }
};
