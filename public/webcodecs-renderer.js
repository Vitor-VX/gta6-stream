(function (globalScope) {
  'use strict';

  function isWebCodecsStreamSupported() {
    return (
      typeof window !== 'undefined' &&
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof globalScope.MediaStreamTrackProcessor !== 'undefined'
    );
  }

  function WebCodecsRenderer(options) {
    this.options = options || {};
    this.worker = null;
    this.canvasEl = null;
    this.canvasCtx = null;
    this.videoEl = null;
    this.pendingBitmap = null;
    this.pendingWidth = 0;
    this.pendingHeight = 0;
    this.pendingWorkerReadAt = 0;
    this.rafId = 0;
    this.attachedVideoTrackId = null;
    this.attachedAudioIdsKey = '';
    this.fallbackVideoTrack = null;
    this.audioTracks = [];
    this.workerStarted = false;
    this.startWatchdogTimer = null;
    this.mode = 'video';
  }

  WebCodecsRenderer.prototype.getMode = function () {
    return this.mode;
  };

  WebCodecsRenderer.prototype.setMode = function (next, reason) {
    this.mode = next;
    if (typeof this.options.onModeChange === 'function') {
      this.options.onModeChange(next, reason);
    }
  };

  WebCodecsRenderer.prototype.clearStartWatchdog = function () {
    if (this.startWatchdogTimer !== null) {
      clearTimeout(this.startWatchdogTimer);
      this.startWatchdogTimer = null;
    }
  };

  WebCodecsRenderer.prototype.showCanvasHideVideo = function () {
    if (this.canvasEl) {
      this.canvasEl.style.display = 'block';
    }
    if (this.videoEl) {
      this.videoEl.style.opacity = '0';
      this.videoEl.style.width = '1px';
      this.videoEl.style.height = '1px';
      this.videoEl.style.pointerEvents = 'none';
    }
  };

  WebCodecsRenderer.prototype.showVideoHideCanvas = function () {
    if (this.canvasEl) {
      this.canvasEl.style.display = 'none';
    }
    if (this.videoEl) {
      this.videoEl.style.opacity = '1';
      this.videoEl.style.width = '100%';
      this.videoEl.style.height = '100%';
      this.videoEl.style.pointerEvents = 'none';
    }
  };

  WebCodecsRenderer.prototype.syncAudioOnly = function (tracks) {
    var videoEl = this.videoEl;
    if (!videoEl) return;
    var key = tracks
      .map(function (t) {
        return t.id;
      })
      .join(',');
    if (key === this.attachedAudioIdsKey && videoEl.srcObject instanceof MediaStream) {
      return;
    }
    this.attachedAudioIdsKey = key;
    if (tracks.length > 0) {
      videoEl.srcObject = new MediaStream(tracks);
      videoEl.play().catch(function () {});
    }
  };

  WebCodecsRenderer.prototype.activateNativeVideoFallback = function (stream, reason) {
    this.showVideoHideCanvas();
    this.setMode('video', reason);
    var videoEl = this.videoEl;
    if (!videoEl) return;
    if (videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
    }
    videoEl.play().catch(function () {});
  };

  WebCodecsRenderer.prototype.triggerFallbackFromClone = function (reason) {
    this.stopWorkerOnly();
    var tracks = this.audioTracks.slice();
    if (this.fallbackVideoTrack && this.fallbackVideoTrack.readyState === 'live') {
      tracks.push(this.fallbackVideoTrack);
    }
    this.fallbackVideoTrack = null;
    this.activateNativeVideoFallback(new MediaStream(tracks), reason);
  };

  WebCodecsRenderer.prototype.scheduleDraw = function () {
    if (this.rafId !== 0) return;
    var self = this;
    this.rafId = window.requestAnimationFrame(function () {
      self.rafId = 0;
      var bmp = self.pendingBitmap;
      self.pendingBitmap = null;
      if (!bmp) return;

      try {
        var canvas = self.canvasEl;
        var ctx = self.canvasCtx;
        if (canvas && ctx) {
          var w = self.pendingWidth || bmp.width;
          var h = self.pendingHeight || bmp.height;
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.drawImage(bmp, 0, 0, w, h);
          if (self.pendingWorkerReadAt > 0 && typeof self.options.onRenderDelayMs === 'function') {
            self.options.onRenderDelayMs(Math.max(0, performance.now() - self.pendingWorkerReadAt));
          }
        }
      } finally {
        try {
          bmp.close();
        } catch (e) {}
      }
    });
  };

  WebCodecsRenderer.prototype.attachMediaStream = function (stream, canvasEl, videoEl) {
    var self = this;
    this.canvasEl = canvasEl;
    this.videoEl = videoEl;
    this.audioTracks = stream.getAudioTracks();
    var videoTrack = stream.getVideoTracks()[0] || null;

    if (!videoTrack) {
      this.syncAudioOnly(this.audioTracks);
      return;
    }

    if (this.attachedVideoTrackId === videoTrack.id) {
      if (this.mode === 'webcodecs') {
        this.syncAudioOnly(this.audioTracks);
      } else {
        this.activateNativeVideoFallback(stream);
      }
      return;
    }

    this.stopWorkerOnly();
    this.attachedVideoTrackId = videoTrack.id;

    if (!canvasEl || !isWebCodecsStreamSupported()) {
      this.activateNativeVideoFallback(stream, 'WebCodecs MediaStreamTrackProcessor indisponivel.');
      return;
    }

    var ctx = canvasEl.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) {
      this.activateNativeVideoFallback(stream, 'Contexto 2D indisponivel.');
      return;
    }
    this.canvasCtx = ctx;
    this.syncAudioOnly(this.audioTracks);

    var fallbackClone = null;
    try {
      fallbackClone = videoTrack.clone();
    } catch (e) {
      fallbackClone = null;
    }
    this.fallbackVideoTrack = fallbackClone;
    this.workerStarted = false;

    try {
      var workerUrl = this.options.workerUrl || '/video-worker.js';
      var worker = new Worker(workerUrl);
      this.worker = worker;

      worker.onmessage = function (ev) {
        if (self.worker !== worker) return;
        var msg = ev.data;
        if (!msg) return;

        if (msg.type === 'started') {
          self.workerStarted = true;
          self.clearStartWatchdog();
          if (self.fallbackVideoTrack) {
            try {
              self.fallbackVideoTrack.stop();
            } catch (e) {}
            self.fallbackVideoTrack = null;
          }
          self.showCanvasHideVideo();
          self.setMode('webcodecs');
          return;
        }

        if (msg.type === 'frame' && msg.bitmap) {
          if (self.pendingBitmap) {
            try {
              self.pendingBitmap.close();
            } catch (e) {}
          }
          self.pendingBitmap = msg.bitmap;
          self.pendingWidth = msg.width || msg.bitmap.width;
          self.pendingHeight = msg.height || msg.bitmap.height;
          self.pendingWorkerReadAt = msg.workerReadAt || 0;
          self.scheduleDraw();
          return;
        }

        if (msg.type === 'fallback') {
          self.triggerFallbackFromClone(msg.reason || 'Fallback solicitado pelo Worker.');
        }
      };

      worker.onerror = function () {
        if (self.worker !== worker) return;
        self.triggerFallbackFromClone('Erro no Web Worker de video.');
      };

      this.clearStartWatchdog();
      this.startWatchdogTimer = setTimeout(function () {
        if (!self.workerStarted && self.worker === worker) {
          self.triggerFallbackFromClone('Timeout aguardando primeiro frame WebCodecs.');
        }
      }, 4000);

      this.showCanvasHideVideo();
      this.setMode('webcodecs');
      worker.postMessage({ type: 'start', track: videoTrack }, [videoTrack]);
    } catch (err) {
      this.triggerFallbackFromClone(
        err && err.message ? err.message : 'Falha ao transferir MediaStreamTrack para Worker.'
      );
    }
  };

  WebCodecsRenderer.prototype.stopWorkerOnly = function () {
    this.clearStartWatchdog();
    if (this.rafId !== 0) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.pendingBitmap) {
      try {
        this.pendingBitmap.close();
      } catch (e) {}
      this.pendingBitmap = null;
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'stop' });
      } catch (e) {}
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    this.workerStarted = false;
  };

  WebCodecsRenderer.prototype.destroy = function () {
    this.stopWorkerOnly();
    if (this.fallbackVideoTrack) {
      try {
        this.fallbackVideoTrack.stop();
      } catch (e) {}
      this.fallbackVideoTrack = null;
    }
    this.attachedVideoTrackId = null;
    this.attachedAudioIdsKey = '';
    this.audioTracks = [];
    this.canvasCtx = null;
    this.canvasEl = null;
    this.videoEl = null;
  };

  globalScope.isWebCodecsStreamSupported = isWebCodecsStreamSupported;
  globalScope.WebCodecsRenderer = WebCodecsRenderer;
})(window);
