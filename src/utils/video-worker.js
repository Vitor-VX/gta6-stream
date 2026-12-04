'use strict';

let reader = null;
let currentTrack = null;
let offscreen = null;
let ctx = null;
let running = false;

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
  offscreen = null;
  ctx = null;
}

async function startStream(track) {
  cleanup();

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
        const w = videoFrame.displayWidth || videoFrame.codedWidth || 1280;
        const h = videoFrame.displayHeight || videoFrame.codedHeight || 720;

        if (!offscreen || offscreen.width !== w || offscreen.height !== h) {
          offscreen = new OffscreenCanvas(w, h);
          ctx = offscreen.getContext('2d', { alpha: false, desynchronized: true });
        }

        if (ctx) {
          ctx.drawImage(videoFrame, 0, 0, w, h);
          const bitmap = offscreen.transferToImageBitmap();

          if (!notifiedStart) {
            notifiedStart = true;
            self.postMessage({ type: 'started', width: w, height: h });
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
    void startStream(data.track);
  } else if (data.type === 'stop') {
    cleanup();
  }
};
