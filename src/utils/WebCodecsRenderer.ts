export type VideoRendererMode = 'webcodecs' | 'video';

export interface WebCodecsRendererOptions {
  maxHeight?: number;
  onModeChange?: (mode: VideoRendererMode, reason?: string) => void;
  onRenderDelayMs?: (delayMs: number) => void;
}

export function isWebCodecsStreamSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const g = globalThis as Record<string, unknown>;
  return (
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof g.MediaStreamTrackProcessor !== 'undefined'
  );
}

export class WebCodecsRenderer {
  private worker: Worker | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private canvasCtx: CanvasRenderingContext2D | null = null;
  private videoEl: HTMLVideoElement | null = null;

  private pendingBitmap: ImageBitmap | null = null;
  private pendingWidth = 0;
  private pendingHeight = 0;
  private pendingWorkerReadAt = 0;
  private rafId = 0;

  private attachedVideoTrackId: string | null = null;
  private attachedAudioIdsKey = '';
  private fallbackVideoTrack: MediaStreamTrack | null = null;
  private audioTracks: MediaStreamTrack[] = [];
  private workerStarted = false;
  private startWatchdogTimer: number | null = null;
  private mode: VideoRendererMode = 'video';
  private maxHeight = 1080;

  private options: WebCodecsRendererOptions;

  constructor(options: WebCodecsRendererOptions = {}) {
    this.options = options;
    if (typeof options.maxHeight === 'number' && options.maxHeight > 0) {
      this.maxHeight = options.maxHeight;
    }
  }

  getMode(): VideoRendererMode {
    return this.mode;
  }

  setMaxHeight(maxHeight: number): void {
    const normalized = maxHeight > 0 ? maxHeight : 1080;
    this.maxHeight = normalized;
    if (this.videoEl) {
      this.videoEl.dataset.quality = normalized <= 720 ? '720p' : '1080p';
    }
    if (this.canvasEl) {
      this.canvasEl.dataset.quality = normalized <= 720 ? '720p' : '1080p';
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'config', maxHeight: normalized });
      } catch {
        // ignore worker post errors
      }
    }
  }

  attachMediaStream(
    stream: MediaStream,
    canvasEl: HTMLCanvasElement | null,
    videoEl: HTMLVideoElement | null
  ): void {
    this.canvasEl = canvasEl;
    this.videoEl = videoEl;
    this.audioTracks = stream.getAudioTracks();
    const videoTrack = stream.getVideoTracks()[0] ?? null;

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

    const ctx = canvasEl.getContext('2d', { alpha: false, desynchronized: true });
    if (!ctx) {
      this.activateNativeVideoFallback(stream, 'Contexto 2D indisponivel no canvas.');
      return;
    }
    this.canvasCtx = ctx;

    // Keep audio playing natively on the audio element / hidden video element for A/V sync
    this.syncAudioOnly(this.audioTracks);

    let fallbackClone: MediaStreamTrack | null = null;
    try {
      fallbackClone = videoTrack.clone();
    } catch {
      fallbackClone = null;
    }
    this.fallbackVideoTrack = fallbackClone;
    this.workerStarted = false;

    try {
      const worker = new Worker(new URL('./video-worker.js', import.meta.url));
      this.worker = worker;

      worker.onmessage = (event: MessageEvent) => {
        if (this.worker !== worker) return;
        const msg = event.data as {
          type?: string;
          bitmap?: ImageBitmap;
          width?: number;
          height?: number;
          workerReadAt?: number;
          reason?: string;
        };
        if (!msg) return;

        if (msg.type === 'started') {
          this.workerStarted = true;
          this.clearStartWatchdog();
          if (this.fallbackVideoTrack) {
            try {
              this.fallbackVideoTrack.stop();
            } catch {
              void 0;
            }
            this.fallbackVideoTrack = null;
          }
          this.showCanvasHideVideo();
          this.setMode('webcodecs');
          return;
        }

        if (msg.type === 'frame' && msg.bitmap) {
          if (this.pendingBitmap) {
            try {
              this.pendingBitmap.close();
            } catch {
              void 0;
            }
          }
          this.pendingBitmap = msg.bitmap;
          this.pendingWidth = msg.width || msg.bitmap.width;
          this.pendingHeight = msg.height || msg.bitmap.height;
          this.pendingWorkerReadAt = msg.workerReadAt || 0;
          this.scheduleDraw();
          return;
        }

        if (msg.type === 'fallback') {
          this.triggerFallbackFromClone(msg.reason || 'Fallback solicitado pelo Worker.');
        }
      };

      worker.onerror = () => {
        if (this.worker !== worker) return;
        this.triggerFallbackFromClone('Erro no Web Worker de video.');
      };

      this.clearStartWatchdog();
      this.startWatchdogTimer = window.setTimeout(() => {
        if (!this.workerStarted && this.worker === worker) {
          this.triggerFallbackFromClone('Timeout aguardando primeiro frame WebCodecs.');
        }
      }, 4000);

      this.showCanvasHideVideo();
      this.setMode('webcodecs');
      if (this.canvasEl) {
        this.canvasEl.dataset.quality = this.maxHeight <= 720 ? '720p' : '1080p';
      }
      worker.postMessage(
        { type: 'start', track: videoTrack, maxHeight: this.maxHeight },
        [videoTrack as unknown as Transferable]
      );
    } catch (err) {
      this.triggerFallbackFromClone(
        err instanceof Error ? err.message : 'Falha ao transferir MediaStreamTrack para Worker.'
      );
    }
  }

  private setMode(next: VideoRendererMode, reason?: string): void {
    this.mode = next;
    this.options.onModeChange?.(next, reason);
  }

  private clearStartWatchdog(): void {
    if (this.startWatchdogTimer !== null) {
      window.clearTimeout(this.startWatchdogTimer);
      this.startWatchdogTimer = null;
    }
  }

  private showCanvasHideVideo(): void {
    if (this.canvasEl) {
      this.canvasEl.style.display = 'block';
    }
    if (this.videoEl) {
      // Keep audio decoder active with zero visual overlap instead of display:none
      this.videoEl.style.opacity = '0';
      this.videoEl.style.width = '1px';
      this.videoEl.style.height = '1px';
      this.videoEl.style.pointerEvents = 'none';
    }
  }

  private showVideoHideCanvas(): void {
    if (this.canvasEl) {
      this.canvasEl.style.display = 'none';
    }
    if (this.videoEl) {
      this.videoEl.style.opacity = '1';
      this.videoEl.style.width = '100%';
      this.videoEl.style.height = '100%';
      this.videoEl.style.pointerEvents = 'none';
    }
  }

  private syncAudioOnly(tracks: MediaStreamTrack[]): void {
    const videoEl = this.videoEl;
    if (!videoEl) return;
    const key = tracks.map((t) => t.id).join(',');
    if (key === this.attachedAudioIdsKey && videoEl.srcObject instanceof MediaStream) {
      return;
    }
    this.attachedAudioIdsKey = key;
    if (tracks.length > 0) {
      videoEl.srcObject = new MediaStream(tracks);
      void videoEl.play().catch(() => undefined);
    }
  }

  private triggerFallbackFromClone(reason: string): void {
    this.stopWorkerOnly();
    const fallbackTracks: MediaStreamTrack[] = [...this.audioTracks];
    if (this.fallbackVideoTrack && this.fallbackVideoTrack.readyState === 'live') {
      fallbackTracks.push(this.fallbackVideoTrack);
    }
    this.fallbackVideoTrack = null;
    const fallbackStream = new MediaStream(fallbackTracks);
    this.activateNativeVideoFallback(fallbackStream, reason);
  }

  private activateNativeVideoFallback(stream: MediaStream, reason?: string): void {
    this.showVideoHideCanvas();
    this.setMode('video', reason);
    const videoEl = this.videoEl;
    if (!videoEl) return;
    if (videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
    }
    void videoEl.play().catch(() => undefined);
  }

  private scheduleDraw(): void {
    if (this.rafId !== 0) return;
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = 0;
      const bmp = this.pendingBitmap;
      this.pendingBitmap = null;
      if (!bmp) return;

      try {
        const canvas = this.canvasEl;
        const ctx = this.canvasCtx;
        if (canvas && ctx) {
          const w = this.pendingWidth || bmp.width;
          const h = this.pendingHeight || bmp.height;
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          ctx.drawImage(bmp, 0, 0, w, h);
          if (this.pendingWorkerReadAt > 0 && this.options.onRenderDelayMs) {
            this.options.onRenderDelayMs(Math.max(0, performance.now() - this.pendingWorkerReadAt));
          }
        }
      } finally {
        try {
          bmp.close();
        } catch {
          void 0;
        }
      }
    });
  }

  private stopWorkerOnly(): void {
    this.clearStartWatchdog();
    if (this.rafId !== 0) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.pendingBitmap) {
      try {
        this.pendingBitmap.close();
      } catch {
        void 0;
      }
      this.pendingBitmap = null;
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'stop' });
      } catch {
        void 0;
      }
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    this.workerStarted = false;
  }

  destroy(): void {
    this.stopWorkerOnly();
    if (this.fallbackVideoTrack) {
      try {
        this.fallbackVideoTrack.stop();
      } catch {
        void 0;
      }
      this.fallbackVideoTrack = null;
    }
    this.attachedVideoTrackId = null;
    this.attachedAudioIdsKey = '';
    this.audioTracks = [];
    this.canvasCtx = null;
    this.canvasEl = null;
    this.videoEl = null;
  }
}
