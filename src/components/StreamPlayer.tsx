import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Eye,
  Gamepad2,
  Gauge,
  Keyboard,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Play,
  Plug,
  RefreshCw,
  Smartphone,
  Sparkles,
  Unplug,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type { AdSettings, SessionPhase } from '../../shared/types';
import { useWebRTCStream } from '../hooks/useWebRTCStream';
import { soundEngine } from '../utils/soundEngine';
import { MobileGamepad } from './MobileGamepad';
import styles from './StreamPlayer.module.css';

interface StreamPlayerProps {
  gateVerified: boolean;
  socketConnected: boolean;
  onlineCount: number;
  canControl: boolean;
  isOwner: boolean;
  activeUsername: string | null;
  sessionPhase?: SessionPhase;
  turnAudioBlocked?: boolean;
  onUnlockTurnAudio?: () => void;
  adSettings?: AdSettings;
  onMetricsUpdate?: (metrics: { fps: number; pingMs: number; packetLossPct: number }) => void;
}

type InputMode = 'kbm' | 'mobile';

const ENV_MONETAG_ZONE_ID = (import.meta.env.VITE_MONETAG_ZONE_ID || '').trim();
const ENV_MONETAG_SCRIPT_URL = (import.meta.env.VITE_MONETAG_SCRIPT_URL || '').trim();

export function StreamPlayer({
  gateVerified,
  socketConnected,
  onlineCount,
  canControl,
  isOwner,
  activeUsername,
  sessionPhase = 'idle',
  turnAudioBlocked = false,
  onUnlockTurnAudio,
  adSettings,
  onMetricsUpdate,
}: StreamPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const focusLayerRef = useRef<HTMLDivElement | null>(null);
  const monetagBoxRef = useRef<HTMLDivElement | null>(null);

  const [inputMode, setInputMode] = useState<InputMode>(() => {
    if (typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) {
      return 'mobile';
    }
    return 'kbm';
  });
  const [controlEnabled, setControlEnabled] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(75);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPortrait, setIsPortrait] = useState(
    () => typeof window !== 'undefined' && window.innerHeight > window.innerWidth
  );
  const [showHud, setShowHud] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [mobileHintDismissed, setMobileHintDismissed] = useState(false);

  // Pre-stream Monetag ad gate state
  const shouldShowPreAd = Boolean(
    gateVerified && !isOwner && (adSettings?.enabled ?? true) && (adSettings?.durationSec ?? 5) > 0
  );
  const [adCompleted, setAdCompleted] = useState<boolean>(() => !shouldShowPreAd);
  const [adRemainingSec, setAdRemainingSec] = useState<number>(() => adSettings?.durationSec ?? 5);

  const lastClientPosRef = useRef<{ x: number | null; y: number | null }>({ x: null, y: null });
  const rawPointerSeenRef = useRef(false);
  const lastLossCueAtRef = useRef(0);
  const [turnPulseCenter, setTurnPulseCenter] = useState(false);

  useEffect(() => {
    if (!activeUsername || sessionPhase === 'idle') {
      setTurnPulseCenter(false);
      return;
    }
    setTurnPulseCenter(true);
    if (sessionPhase === 'grace') return;
    const timer = window.setTimeout(() => {
      setTurnPulseCenter(false);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [activeUsername, sessionPhase]);

  // Track viewport orientation for ergonomic Mobile DualSense dock placement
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

  // Pre-stream Monetag countdown + optional script tag injection (strict HTTPS only)
  useEffect(() => {
    if (!gateVerified) return;
    if (isOwner || adSettings?.enabled === false || (adSettings?.durationSec ?? 5) <= 0) {
      setAdCompleted(true);
      setAdRemainingSec(0);
      return;
    }

    if (adCompleted) return;
    setAdRemainingSec(adSettings?.durationSec ?? 5);

    const timer = window.setInterval(() => {
      setAdRemainingSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [gateVerified, isOwner, adSettings?.enabled, adSettings?.durationSec, adCompleted]);

  useEffect(() => {
    if (!gateVerified || adCompleted || isOwner) return;
    const zoneId = (adSettings?.monetagZoneId || ENV_MONETAG_ZONE_ID).trim();
    const container = monetagBoxRef.current;
    if (!container) return;

    let scriptEl: HTMLScriptElement | null = null;
    if (ENV_MONETAG_SCRIPT_URL && ENV_MONETAG_SCRIPT_URL.startsWith('https://')) {
      scriptEl = document.createElement('script');
      scriptEl.src = ENV_MONETAG_SCRIPT_URL;
      scriptEl.async = true;
      scriptEl.setAttribute('data-cfasync', 'false');
      if (zoneId && /^\d+$/.test(zoneId)) {
        scriptEl.setAttribute('data-zone', zoneId);
      }
      container.appendChild(scriptEl);
    } else if (zoneId && /^\d+$/.test(zoneId)) {
      scriptEl = document.createElement('script');
      scriptEl.src = 'https://alwingulla.com/88/tag.min.js';
      scriptEl.async = true;
      scriptEl.setAttribute('data-zone', zoneId);
      scriptEl.setAttribute('data-cfasync', 'false');
      container.appendChild(scriptEl);
    }

    return () => {
      if (scriptEl && scriptEl.parentNode) {
        scriptEl.parentNode.removeChild(scriptEl);
      }
    };
  }, [gateVerified, adCompleted, isOwner, adSettings?.monetagZoneId]);

  const {
    videoPhase,
    inputPhase,
    controlDiagnostics,
    statusDetail,
    telemetry,
    reconnectVideo,
    connectInputPeer,
    closeInputChannel,
    queueMouseDelta,
    setKeyHeld,
    setMouseBtnHeld,
    setPadButton,
    sendStick,
    releaseAll,
  } = useWebRTCStream({
    enabled: gateVerified && adCompleted,
    canControl,
    controlEnabled,
    telemetryEnabled: showHud,
    videoRef,
  });

  const liveFps = Math.round(telemetry.actualFps || 0);
  const livePingMs = Math.round(telemetry.inputRttMs || telemetry.pongRttMs || telemetry.rttMs || 0);
  const lossPctNum = telemetry.packetLossPct || 0;
  const hasPacketLossAlert = lossPctNum >= 1.5;

  useEffect(() => {
    onMetricsUpdate?.({ fps: liveFps, pingMs: livePingMs, packetLossPct: lossPctNum });
  }, [liveFps, livePingMs, lossPctNum, onMetricsUpdate]);

  useEffect(() => {
    if (lossPctNum >= 4.0) {
      const now = Date.now();
      if (now - lastLossCueAtRef.current > 15000) {
        lastLossCueAtRef.current = now;
        soundEngine.playPacketLossCue();
      }
    }
  }, [lossPctNum]);

  useEffect(() => {
    if (!canControl || !controlEnabled) {
      lastClientPosRef.current = { x: null, y: null };
      if (document.pointerLockElement === focusLayerRef.current) {
        document.exitPointerLock();
      }
    } else {
      setControlEnabled(true);
    }
  }, [canControl, controlEnabled]);

  useEffect(() => {
    soundEngine.setMuted(muted);
    soundEngine.setVolume(volume / 100);
    if (videoRef.current) {
      videoRef.current.muted = muted;
      videoRef.current.volume = volume / 100;
    }
  }, [muted, volume]);

  const resetClientAnchor = useCallback(() => {
    lastClientPosRef.current = { x: null, y: null };
  }, []);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const handleLockChange = () => {
      const locked = document.pointerLockElement === focusLayerRef.current;
      setPointerLocked(locked);
      resetClientAnchor();
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('pointerlockchange', handleLockChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('pointerlockchange', handleLockChange);
    };
  }, [resetClientAnchor]);

  // Keyboard + Mouse capture (strictly gated by canControl && controlEnabled)
  useEffect(() => {
    if (!canControl || !controlEnabled || inputMode !== 'kbm') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (event.repeat) return;
      if (inputPhase !== 'connected') return;
      event.preventDefault();
      setKeyHeld(event.code, true);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      setKeyHeld(event.code, false);
    };

    const handleMouseUp = (event: MouseEvent) => {
      const button = (['left', 'middle', 'right'] as const)[event.button];
      if (button) setMouseBtnHeld(button, false);
    };

    const handleBlur = () => {
      resetClientAnchor();
      releaseAll();
    };

    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('keyup', handleKeyUp, true);
    document.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleBlur);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('keyup', handleKeyUp, true);
      document.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [
    canControl,
    controlEnabled,
    inputMode,
    inputPhase,
    releaseAll,
    resetClientAnchor,
    setKeyHeld,
    setMouseBtnHeld,
  ]);

  const extractMouseDelta = (event: React.MouseEvent<HTMLDivElement>) => {
    const locked = document.pointerLockElement === focusLayerRef.current;
    const native = event.nativeEvent;
    const hasMovement =
      typeof native.movementX === 'number' &&
      typeof native.movementY === 'number' &&
      Number.isFinite(native.movementX) &&
      Number.isFinite(native.movementY);

    if (locked && hasMovement) {
      lastClientPosRef.current = { x: null, y: null };
      return { dx: native.movementX, dy: native.movementY };
    }

    if (hasMovement && (native.movementX !== 0 || native.movementY !== 0)) {
      lastClientPosRef.current = { x: event.clientX, y: event.clientY };
      return { dx: native.movementX, dy: native.movementY };
    }

    const { x: lastX, y: lastY } = lastClientPosRef.current;
    if (lastX === null || lastY === null) {
      lastClientPosRef.current = { x: event.clientX, y: event.clientY };
      return { dx: 0, dy: 0 };
    }
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastClientPosRef.current = { x: event.clientX, y: event.clientY };
    return { dx, dy };
  };

  useEffect(() => {
    const layer = focusLayerRef.current;
    if (!layer || !canControl || !controlEnabled || inputMode !== 'kbm') return;

    const handleRawPointer = (event: Event) => {
      const pe = event as PointerEvent;
      if (document.pointerLockElement !== layer) return;
      rawPointerSeenRef.current = true;
      const list =
        typeof pe.getCoalescedEvents === 'function' ? pe.getCoalescedEvents() : null;
      if (list && list.length) {
        let dx = 0;
        let dy = 0;
        for (const item of list) {
          dx += item.movementX || 0;
          dy += item.movementY || 0;
        }
        queueMouseDelta(dx, dy);
      } else {
        queueMouseDelta(pe.movementX, pe.movementY);
      }
    };

    layer.addEventListener('pointerrawupdate', handleRawPointer);
    return () => {
      layer.removeEventListener('pointerrawupdate', handleRawPointer);
    };
  }, [canControl, controlEnabled, inputMode, queueMouseDelta]);

  const capturePointerLock = async () => {
    const layer = focusLayerRef.current;
    if (!layer || !canControl || !controlEnabled || inputMode !== 'kbm') return;
    try {
      await (layer.requestPointerLock as (opts?: { unadjustedMovement?: boolean }) => Promise<void>)({
        unadjustedMovement: true,
      });
    } catch {
      try {
        await layer.requestPointerLock();
      } catch {
        // Pointer lock optional
      }
    }
  };

  const handleFocusLayerClick = async () => {
    soundEngine.unlock();
    resetClientAnchor();
    if (videoRef.current) {
      setMuted(false);
      videoRef.current.muted = false;
      void videoRef.current.play().catch(() => undefined);
    }
    if (!canControl || !controlEnabled || inputMode !== 'kbm') return;
    await connectInputPeer();
    await capturePointerLock();
  };

  const toggleFullscreen = async () => {
    soundEngine.unlock();
    const target = containerRef.current;
    if (!target) return;
    try {
      if (!document.fullscreenElement) {
        await target.requestFullscreen();
        if (inputMode === 'mobile' && screen.orientation && 'lock' in screen.orientation) {
          await (screen.orientation as ScreenOrientation & { lock: (o: string) => Promise<void> })
            .lock('landscape')
            .catch(() => undefined);
        }
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore fullscreen errors
    }
  };

  const handleToggleControlConnection = async () => {
    soundEngine.unlock();
    if (!canControl) return;
    if (controlEnabled) {
      setControlEnabled(false);
      releaseAll();
      closeInputChannel();
    } else {
      setControlEnabled(true);
      await connectInputPeer();
    }
  };

  const totalPkts = telemetry.packetsReceived + telemetry.packetsLost;
  const cumulativeLossPct =
    totalPkts > 0 ? ((telemetry.packetsLost / totalPkts) * 100).toFixed(2) : '0.00';

  const fpsColorClass =
    liveFps <= 0
      ? styles.metricNeutral
      : liveFps >= 50
        ? styles.metricGood
        : liveFps >= 28
          ? styles.metricWarn
          : styles.metricBad;

  const pingColorClass =
    livePingMs <= 0
      ? styles.metricNeutral
      : livePingMs <= 65
        ? styles.metricGood
        : livePingMs <= 140
          ? styles.metricWarn
          : styles.metricBad;

  const controlPeerHealthy =
    controlDiagnostics.connectionState === 'connected' &&
    (controlDiagnostics.iceConnectionState === 'connected' ||
      controlDiagnostics.iceConnectionState === 'completed');
  const controlPeerFailed =
    controlDiagnostics.connectionState === 'failed' ||
    controlDiagnostics.iceConnectionState === 'failed' ||
    controlDiagnostics.iceConnectionState === 'disconnected';
  const controlChannelsOpen =
    controlDiagnostics.inputChannelState === 'open' &&
    controlDiagnostics.mouseChannelState === 'open';
  const controlPeerColor = controlPeerHealthy
    ? 'var(--accent-green)'
    : controlPeerFailed
      ? 'var(--accent-red)'
      : 'var(--accent-gold)';
  const controlChannelsColor = controlChannelsOpen
    ? 'var(--accent-green)'
    : controlDiagnostics.lastError
      ? 'var(--accent-red)'
      : 'var(--accent-gold)';

  const showCenterHint =
    adCompleted &&
    canControl &&
    controlEnabled &&
    ((inputMode === 'kbm' && !pointerLocked) || (inputMode === 'mobile' && !mobileHintDismissed));

  const dockDualSenseBelow = Boolean(
    canControl && controlEnabled && inputMode === 'mobile' && isPortrait && !isFullscreen
  );

  return (
    <section className={styles.playerShell} ref={containerRef} aria-label="Transmissão GTA VI">
      <div className={styles.viewport}>
        <video
          ref={videoRef}
          className={styles.videoEl}
          playsInline
          autoPlay
          muted={muted}
        />

        <div
          ref={focusLayerRef}
          className={`${styles.focusLayer} ${
            !canControl || !controlEnabled ? styles.focusLayerWatchOnly : ''
          }`}
          onClick={() => void handleFocusLayerClick()}
          onMouseMove={(e) => {
            if (!canControl || !controlEnabled || inputMode !== 'kbm') return;
            if (rawPointerSeenRef.current && document.pointerLockElement === focusLayerRef.current) {
              return;
            }
            const { dx, dy } = extractMouseDelta(e);
            queueMouseDelta(dx, dy);
          }}
          onMouseLeave={resetClientAnchor}
          onMouseDown={(e) => {
            if (!canControl || !controlEnabled || inputMode !== 'kbm') return;
            lastClientPosRef.current = { x: e.clientX, y: e.clientY };
            e.preventDefault();
            const btn = (['left', 'middle', 'right'] as const)[e.button];
            if (btn) setMouseBtnHeld(btn, true);
          }}
          onContextMenu={(e) => e.preventDefault()}
        />

        {showCenterHint && (
          <div className={styles.centerHint}>
            {inputMode === 'mobile'
              ? 'Use os controles DualSense para jogar'
              : 'Clique na tela para jogar · Esc solta o mouse'}
          </div>
        )}

        {adCompleted && activeUsername && sessionPhase !== 'idle' && (
          <div
            className={`${styles.turnOverlay} ${
              turnPulseCenter ? styles.turnOverlayCenter : styles.turnOverlayTop
            }`}
            role="status"
          >
            <Gamepad2 size={15} color="var(--accent-gold)" />
            <span>
              É a vez de <strong className={styles.turnOverlayName}>{activeUsername}</strong>
            </span>
            {turnAudioBlocked && (
              <button
                type="button"
                className={styles.audioUnlockBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  void soundEngine.unlock();
                  onUnlockTurnAudio?.();
                }}
              >
                <Bell size={12} />
                <span>Ativar som</span>
              </button>
            )}
          </div>
        )}

        {/* Pre-Stream Monetag Ad Gate */}
        {!adCompleted && (
          <div className={styles.adGateOverlay}>
            <div className={styles.adCard}>
              <div className={styles.adBadge}>
                <Sparkles size={13} />
                <span>Patrocínio · Monetag</span>
              </div>
              <h3 className={styles.adTitle}>Liberando sua conexão na Ludora</h3>
              <p className={styles.adSub}>
                Anúncio rápido para manter a fila gratuita da comunidade ativa 24h por dia.
              </p>
              <div ref={monetagBoxRef} className={styles.adSlotBox}>
                <span>Espaço de Anúncio Monetag</span>
              </div>
              <button
                type="button"
                className={styles.adEnterBtn}
                disabled={adRemainingSec > 0}
                onClick={() => {
                  soundEngine.unlock();
                  setAdCompleted(true);
                }}
              >
                <Play size={15} />
                <span>
                  {adRemainingSec > 0
                    ? `Liberando transmissão em ${adRemainingSec}s...`
                    : 'Entrar na Transmissão'}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Connecting / Reconnecting Loader */}
        {adCompleted && (videoPhase === 'connecting' || !socketConnected) && videoPhase !== 'standby' && (
          <div className={styles.skeletonLayer}>
            <div className={styles.skeletonCenter}>
              <Loader2 size={24} className={styles.spinIcon} />
              <span>
                {!socketConnected
                  ? 'Procurando conexão com o servidor... Reconectando automaticamente'
                  : 'Conectando ao sinal de vídeo WebRTC...'}
              </span>
              <span className={styles.liveViewersChip}>
                <Eye size={13} color="var(--accent-green)" />
                <span>{onlineCount} assistindo agora</span>
              </span>
            </div>
          </div>
        )}

        {adCompleted && (videoPhase === 'standby' || videoPhase === 'idle') && (
          <div className={styles.standbyLayer}>
            <img
              src="/src/assets/images/vice_stream_backdrop_1796146225730.jpg"
              alt="Avenida noturna de Vice City"
              className={styles.standbyImg}
              referrerPolicy="no-referrer"
            />
            <div className={styles.standbyScrim} />
            <div className={styles.standbyContent}>
              <div>
                <div className={styles.standbyReconnecting}>
                  <Loader2 size={14} className={styles.spinIcon} />
                  <span>Reconectando automaticamente...</span>
                  <span style={{ color: 'var(--text-muted)' }}>·</span>
                  <Eye size={13} color="var(--accent-green)" />
                  <span style={{ color: 'var(--accent-green)' }}>{onlineCount} assistindo</span>
                </div>
                <h2 className={styles.standbyTitle}>
                  {activeUsername
                    ? `Sessão ativa: ${activeUsername}`
                    : 'Ludora · Procurando sinal da transmissão'}
                </h2>
                <p className={styles.standbySub}>{statusDetail}</p>
              </div>
              <button
                type="button"
                className={styles.reconnectBtn}
                onClick={() => {
                  soundEngine.unlock();
                  void reconnectVideo();
                }}
              >
                <RefreshCw size={14} />
                <span>Tentar Agora</span>
              </button>
            </div>
          </div>
        )}

        {/* Landscape / Fullscreen DualSense Overlay */}
        {adCompleted && canControl && controlEnabled && inputMode === 'mobile' && !dockDualSenseBelow && (
          <MobileGamepad
            dockBelow={false}
            isFullscreen={isFullscreen}
            onPadButton={setPadButton}
            onStick={sendStick}
            onFirstTouch={() => {
              soundEngine.unlock();
              setMobileHintDismissed(true);
              if (videoRef.current) {
                setMuted(false);
                videoRef.current.muted = false;
                void videoRef.current.play().catch(() => undefined);
              }
            }}
          />
        )}

        {/* Minimalist HUD: ONLY FPS, Ping and Packet Loss alert (hidden automatically in fullscreen) */}
        {adCompleted && (
          <div className={styles.topOverlay}>
            <div className={styles.topLeftGroup}>
              <div className={styles.hudTopRow}>
                <div className={styles.perfStrip} aria-label="Indicadores de FPS, Ping e Perda de Pacotes">
                  <span className={`${styles.perfItem} ${fpsColorClass} tabular`}>
                    <Gauge size={13} />
                    <span>{liveFps > 0 ? `${liveFps} FPS` : '-- FPS'}</span>
                  </span>
                  <span className={styles.perfDivider} aria-hidden="true" />
                  <span className={`${styles.perfItem} ${pingColorClass} tabular`}>
                    <Wifi size={13} />
                    <span>{livePingMs > 0 ? `${livePingMs} ms` : '-- ms'}</span>
                  </span>
                  {hasPacketLossAlert && (
                    <>
                      <span className={styles.perfDivider} aria-hidden="true" />
                      <span
                        className={`${styles.perfItem} ${styles.packetLossWarn} tabular`}
                        title="Sua internet está sofrendo perda de pacotes"
                      >
                        <AlertTriangle size={13} />
                        <span>Perda {lossPctNum.toFixed(1)}%</span>
                      </span>
                    </>
                  )}
                </div>
              </div>

              {showHud && (
                <div className={styles.hudPanel}>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Capture WGC</span>
                    <span className={styles.hudVal}>
                      {telemetry.captureMs.toFixed(2)} ms (pico {telemetry.maxCaptureMs}ms)
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Pipe / Encode</span>
                    <span className={styles.hudVal}>
                      {telemetry.pipeMs.toFixed(1)} / ~{telemetry.encodeMs.toFixed(1)} ms ({telemetry.actualFps} fps)
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Rede RTT / Jitter</span>
                    <span className={styles.hudVal}>
                      {telemetry.rttMs.toFixed(1)} ms · {telemetry.jitterMs.toFixed(2)} ms
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Perda / Decode</span>
                    <span
                      className={styles.hudVal}
                      style={{ color: hasPacketLossAlert ? 'var(--accent-red)' : undefined }}
                    >
                      {telemetry.packetsLost} ({cumulativeLossPct}%) · {telemetry.decodeMs.toFixed(2)} ms
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>JitterBuffer</span>
                    <span className={styles.hudVal}>
                      {telemetry.jitterBufferMs.toFixed(1)} ms (pico {telemetry.maxJitterBufferMs.toFixed(1)}ms)
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Render Delay</span>
                    <span className={styles.hudVal}>
                      {telemetry.renderDelayMs.toFixed(1)} ms (pico {telemetry.maxRenderDelayMs.toFixed(1)}ms)
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Pong / Input ACK</span>
                    <span className={styles.hudVal}>
                      {telemetry.pongRttMs.toFixed(1)} / {telemetry.inputRttMs.toFixed(1)} ms
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Latência Total</span>
                    <span className={styles.hudVal} style={{ color: 'var(--accent-gold)' }}>
                      ~{telemetry.totalPipelineMs.toFixed(1)} ms
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Controle Peer / ICE</span>
                    <span className={styles.hudVal} style={{ color: controlPeerColor }}>
                      {controlDiagnostics.connectionState} / {controlDiagnostics.iceConnectionState} ({controlDiagnostics.iceGatheringState})
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Canais input / mouse</span>
                    <span className={styles.hudVal} style={{ color: controlChannelsColor }}>
                      {controlDiagnostics.inputChannelState} / {controlDiagnostics.mouseChannelState}
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Rota ICE / Candidatos</span>
                    <span
                      className={styles.hudVal}
                      style={{
                        color:
                          controlDiagnostics.routeType === 'direct'
                            ? 'var(--accent-green)'
                            : controlDiagnostics.routeType === 'relay'
                              ? 'var(--accent-gold)'
                              : undefined,
                      }}
                    >
                      {controlDiagnostics.routeType === 'direct'
                        ? 'DIRETO'
                        : controlDiagnostics.routeType === 'relay'
                          ? 'RELAY'
                          : 'NEGOCIANDO'}
                      {controlDiagnostics.selectedPairSummary
                        ? ` · ${controlDiagnostics.selectedPairSummary}`
                        : ` · ${controlDiagnostics.sentCandidates} env.`}
                    </span>
                  </div>
                  <div className={styles.hudMetric}>
                    <span className={styles.hudLabel}>Último erro Controle</span>
                    <span
                      className={styles.hudVal}
                      style={{ color: controlDiagnostics.lastError ? 'var(--accent-red)' : undefined }}
                      title={controlDiagnostics.lastError || 'Sem erros'}
                    >
                      {controlDiagnostics.lastError || 'Sem erros'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Portrait Mobile Ergonomic DualSense Dock right below the 16:9 video */}
      {adCompleted && canControl && controlEnabled && inputMode === 'mobile' && dockDualSenseBelow && (
        <MobileGamepad
          dockBelow
          isFullscreen={false}
          onPadButton={setPadButton}
          onStick={sendStick}
          onFirstTouch={() => {
            soundEngine.unlock();
            setMobileHintDismissed(true);
            if (videoRef.current) {
              setMuted(false);
              videoRef.current.muted = false;
              void videoRef.current.play().catch(() => undefined);
            }
          }}
        />
      )}

      <div className={styles.controlBar}>
        <div className={styles.barGroup}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => {
              soundEngine.unlock();
              setMuted((m) => !m);
            }}
            aria-label={muted ? 'Ativar áudio' : 'Silenciar áudio'}
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            <span className={styles.hideXs}>{muted ? 'Mudo' : 'Áudio'}</span>
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={muted ? 0 : volume}
            onChange={(e) => {
              soundEngine.unlock();
              setMuted(false);
              setVolume(Number(e.target.value));
            }}
            className={styles.volumeSlider}
            aria-label="Volume do áudio"
          />

          <button
            type="button"
            className={`${styles.iconBtn} ${showHud ? styles.iconBtnOrange : ''}`}
            onClick={() => setShowHud((h) => !h)}
          >
            <Activity size={14} />
            <span>Telemetria</span>
          </button>
        </div>

        <div className={styles.barGroup}>
          {canControl ? (
            <>
              <div className={styles.modeSwitch} role="group" aria-label="Modo de controle">
                <button
                  type="button"
                  className={`${styles.modeSwitchBtn} ${
                    inputMode === 'kbm' ? styles.modeSwitchBtnActive : ''
                  }`}
                  onClick={() => setInputMode('kbm')}
                >
                  <Keyboard size={13} />
                  <span>PC</span>
                </button>
                <button
                  type="button"
                  className={`${styles.modeSwitchBtn} ${
                    inputMode === 'mobile' ? styles.modeSwitchBtnActive : ''
                  }`}
                  onClick={() => setInputMode('mobile')}
                >
                  <Smartphone size={13} />
                  <span>DualSense</span>
                </button>
              </div>

              <button
                type="button"
                className={`${styles.iconBtn} ${styles.controlDiagBtn} tabular`}
                onClick={() => setShowHud((h) => !h)}
                title={
                  controlDiagnostics.lastError
                    ? `Erro controle: ${controlDiagnostics.lastError} | Peer: ${controlDiagnostics.connectionState} | ICE: ${controlDiagnostics.iceConnectionState} | Gathering: ${controlDiagnostics.iceGatheringState} | Rota: ${controlDiagnostics.selectedPairSummary || controlDiagnostics.routeType}`
                    : `Peer: ${controlDiagnostics.connectionState} | ICE: ${controlDiagnostics.iceConnectionState} | Gathering: ${controlDiagnostics.iceGatheringState} | Rota: ${controlDiagnostics.selectedPairSummary || controlDiagnostics.routeType} | Cand: ${controlDiagnostics.sentCandidates}`
                }
                aria-label="Diagnóstico ICE e DataChannels do controle"
              >
                <span
                  className={styles.controlDiagDot}
                  style={{
                    backgroundColor:
                      controlPeerHealthy && controlChannelsOpen
                        ? 'var(--accent-green)'
                        : controlPeerFailed || controlDiagnostics.lastError
                          ? 'var(--accent-red)'
                          : 'var(--accent-gold)',
                  }}
                />
                <span>
                  {controlDiagnostics.routeType === 'direct'
                    ? `Direto (${controlDiagnostics.localCandidateType || 'host'}) · ICE ${controlDiagnostics.iceConnectionState}`
                    : controlDiagnostics.routeType === 'relay'
                      ? `TURN Relay · ICE ${controlDiagnostics.iceConnectionState}`
                      : `Peer ${controlDiagnostics.connectionState} · ICE ${controlDiagnostics.iceConnectionState} · ${controlDiagnostics.sentCandidates}c`}
                </span>
              </button>

              <button
                type="button"
                className={`${styles.iconBtn} ${
                  controlEnabled ? styles.iconBtnDanger : styles.iconBtnActive
                }`}
                onClick={() => void handleToggleControlConnection()}
              >
                {controlEnabled ? <Unplug size={14} /> : <Plug size={14} />}
                <span>{controlEnabled ? 'Desconectar' : 'Conectar'}</span>
              </button>
            </>
          ) : (
            <button type="button" className={styles.iconBtn} disabled>
              <Lock size={14} />
              <span className={styles.hideXs}>Controle: 1º da fila</span>
              <span className={styles.showXsOnly}>1º da fila</span>
            </button>
          )}

          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => void toggleFullscreen()}
            aria-label="Alternar tela cheia"
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            <span className={styles.hideXs}>{isFullscreen ? 'Sair' : 'Tela cheia'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
