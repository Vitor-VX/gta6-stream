export type VideoRendererMode = 'webcodecs' | 'video';

export interface WebCodecsFrameMetrics {
  workerReadAt: number;
  workerDoneAt: number;
  workerProcessMs: number;
  canvasWaitMs: number;
  renderTotalMs: number;
  drawnAt: number;
  droppedWorkerFrames: number;
  droppedMainFrames: number;
}

export interface WebCodecsRendererOptions {
  onModeChange?: (mode: VideoRendererMode, reason?: string) => void;
  onRenderDelayMs?: (delayMs: number) => void;
  onFrameMetrics?: (metrics: WebCodecsFrameMetrics) => void;
}

interface PendingFrameMeta {
  workerReadAt: number;
  workerDoneAt: number;
  workerProcessMs: number;
  droppedWorkerFrames: number;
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
  private pendingMeta: PendingFrameMeta | null = null;
  private droppedMainFrames = 0;
  private rafId = 0;

  private attachedVideoTrackId: string | null = null;
  private attachedAudioIdsKey = '';
  private fallbackVideoTrack: MediaStreamTrack | null = null;
  private audioTracks: MediaStreamTrack[] = [];
  private workerStarted = false;
  private startWatchdogTimer: number | null = null;
  private mode: VideoRendererMode = 'video';

  private options: WebCodecsRendererOptions;

  constructor(options: WebCodecsRendererOptions = {}) {
    this.options = options;
  }

  getMode(): VideoRendererMode {
    return this.mode;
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
          workerDoneAt?: number;
          workerProcessMs?: number;
          droppedWorkerFrames?: number;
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
          if (typeof document !== 'undefined' && document.hidden) {
            try {
              msg.bitmap.close();
            } catch {
              void 0;
            }
            this.droppedMainFrames += 1;
            this.notifyWorkerDrawn();
            return;
          }

          if (this.pendingBitmap) {
            try {
              this.pendingBitmap.close();
            } catch {
              void 0;
            }
            this.droppedMainFrames += 1;
          }

          this.pendingBitmap = msg.bitmap;
          this.pendingWidth = msg.width || msg.bitmap.width;
          this.pendingHeight = msg.height || msg.bitmap.height;
          this.pendingMeta = {
            workerReadAt: msg.workerReadAt || 0,
            workerDoneAt: msg.workerDoneAt || 0,
            workerProcessMs: msg.workerProcessMs || 0,
            droppedWorkerFrames:
              (this.pendingMeta?.droppedWorkerFrames ?? 0) + (msg.droppedWorkerFrames || 0),
          };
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
      worker.postMessage({ type: 'start', track: videoTrack }, [videoTrack as unknown as Transferable]);
    } catch (err) {
      this.triggerFallbackFromClone(
        err instanceof Error ? err.message : 'Falha ao transferir MediaStreamTrack para Worker.'
      );
    }
  }

  private notifyWorkerDrawn(): void {
    if (!this.worker) return;
    try {
      this.worker.postMessage({ type: 'drawn' });
    } catch {
      void 0;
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
      const meta = this.pendingMeta;
      const droppedMain = this.droppedMainFrames;
      this.pendingBitmap = null;
      this.pendingMeta = null;
      this.droppedMainFrames = 0;
      if (!bmp) {
        this.notifyWorkerDrawn();
        return;
      }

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

          const drawnAt = performance.now();
          if (meta && meta.workerReadAt > 0) {
            const renderTotalMs = Math.max(0, drawnAt - meta.workerReadAt);
            const canvasWaitMs =
              meta.workerDoneAt > 0 ? Math.max(0, drawnAt - meta.workerDoneAt) : renderTotalMs;
            this.options.onRenderDelayMs?.(renderTotalMs);
            this.options.onFrameMetrics?.({
              workerReadAt: meta.workerReadAt,
              workerDoneAt: meta.workerDoneAt,
              workerProcessMs: meta.workerProcessMs,
              canvasWaitMs,
              renderTotalMs,
              drawnAt,
              droppedWorkerFrames: meta.droppedWorkerFrames,
              droppedMainFrames: droppedMain,
            });
          }
        }
      } finally {
        try {
          bmp.close();
        } catch {
          void 0;
        }
        this.notifyWorkerDrawn();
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
    this.pendingMeta = null;
    this.droppedMainFrames = 0;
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
