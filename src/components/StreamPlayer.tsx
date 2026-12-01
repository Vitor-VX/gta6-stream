import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Eye,
  Gamepad2,
  Gauge,
  Keyboard,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Plug,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Unplug,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type { GameplayInteractionEvent } from '../../shared/types';
import { useWebRTCStream } from '../hooks/useWebRTCStream';
import { soundEngine } from '../utils/soundEngine';
import { MobileGamepad } from './MobileGamepad';
import styles from './StreamPlayer.module.css';

interface StreamPlayerProps {
  gateVerified: boolean;
  canControl: boolean;
  activeUsername: string | null;
  lastInteraction: GameplayInteractionEvent | null;
  onMetricsUpdate?: (metrics: { fps: number; pingMs: number }) => void;
}

type InputMode = 'kbm' | 'mobile';

export function StreamPlayer({
  gateVerified,
  canControl,
  activeUsername,
  lastInteraction,
  onMetricsUpdate,
}: StreamPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const focusLayerRef = useRef<HTMLDivElement | null>(null);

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
  const [showHud, setShowHud] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [mobileHintDismissed, setMobileHintDismissed] = useState(false);

  const lastClientPosRef = useRef<{ x: number | null; y: number | null }>({ x: null, y: null });
  const rawPointerSeenRef = useRef(false);

  const {
    videoPhase,
    inputPhase,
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
    enabled: gateVerified,
    canControl,
    controlEnabled,
    videoRef,
  });

  const liveFps = Math.round(telemetry.actualFps || 0);
  const livePingMs = Math.round(telemetry.inputRttMs || telemetry.pongRttMs || telemetry.rttMs || 0);

  useEffect(() => {
    onMetricsUpdate?.({ fps: liveFps, pingMs: livePingMs });
  }, [liveFps, livePingMs, onMetricsUpdate]);

  // Reset pointer lock & anchors whenever player loses active control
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

  // Fullscreen & Pointer Lock listeners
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

  const toastClass =
    lastInteraction?.category === 'troll'
      ? styles.toastTroll
      : lastInteraction?.category === 'scare_sound'
        ? styles.toastSound
        : styles.toastSupport;

  const totalPkts = telemetry.packetsReceived + telemetry.packetsLost;
  const lossPct = totalPkts > 0 ? ((telemetry.packetsLost / totalPkts) * 100).toFixed(2) : '0.00';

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

  const showCenterHint =
    canControl &&
    controlEnabled &&
    ((inputMode === 'kbm' && !pointerLocked) || (inputMode === 'mobile' && !mobileHintDismissed));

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
              ? 'Use os analógicos e botões DualSense na tela'
              : 'Clique na tela para jogar · Esc solta o mouse'}
          </div>
        )}

        {videoPhase === 'connecting' && (
          <div className={styles.skeletonLayer}>
            <div className={styles.skeletonCenter}>
              <Loader2 size={24} className={styles.spinIcon} />
              <span>Conectando ao túnel WebRTC / WHEP...</span>
            </div>
          </div>
        )}

        {(videoPhase === 'standby' || videoPhase === 'idle') && (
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
                <h2 className={styles.standbyTitle}>
                  {activeUsername
                    ? `Sessão ativa: ${activeUsername}`
                    : 'Ludora · Canal WebRTC pronto'}
                </h2>
                <p className={styles.standbySub}>{statusDetail}</p>
              </div>
              <button
                type="button"
                className={styles.reconnectBtn}
                onClick={() => void reconnectVideo()}
              >
                <RefreshCw size={14} />
                <span>Reconectar WHEP</span>
              </button>
            </div>
          </div>
        )}

        {canControl && controlEnabled && inputMode === 'mobile' && (
          <MobileGamepad
            onPadButton={setPadButton}
            onStick={sendStick}
            onFirstTouch={() => {
              setMobileHintDismissed(true);
              if (videoRef.current) {
                setMuted(false);
                videoRef.current.muted = false;
                void videoRef.current.play().catch(() => undefined);
              }
            }}
          />
        )}

        <div className={styles.topOverlay}>
          <div className={styles.topLeftGroup}>
            <div className={styles.hudTopRow}>
              <div className={styles.streamStatusStrip}>
                {canControl ? (
                  <span className={styles.authControlTag}>
                    <ShieldCheck size={14} />
                    <span>
                      1º Lugar ·{' '}
                      {inputPhase === 'connected'
                        ? 'Controle ativo'
                        : inputPhase === 'connecting'
                          ? 'Conectando DC...'
                          : inputPhase === 'error'
                            ? 'Reconectando DC'
                            : 'Pausado'}
                    </span>
                  </span>
                ) : (
                  <span className={styles.spectatorTag}>
                    <Eye size={14} />
                    <span>Espectador</span>
                  </span>
                )}
              </div>

              {/* Prominent Real-Time FPS & Ping Indicators */}
              <div className={styles.perfStrip} aria-label="Indicadores de FPS e Ping">
                <span className={`${styles.perfItem} ${fpsColorClass} tabular`}>
                  <Gauge size={13} />
                  <span>{liveFps > 0 ? `${liveFps} FPS` : '-- FPS'}</span>
                </span>
                <span className={styles.perfDivider} aria-hidden="true" />
                <span className={`${styles.perfItem} ${pingColorClass} tabular`}>
                  <Wifi size={13} />
                  <span>{livePingMs > 0 ? `${livePingMs} ms` : '-- ms'}</span>
                </span>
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
                  <span className={styles.hudVal}>
                    {telemetry.packetsLost} ({lossPct}%) · {telemetry.decodeMs.toFixed(2)} ms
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
              </div>
            )}
          </div>

          {lastInteraction && (
            <div className={`${styles.interactionToast} ${toastClass}`} role="status">
              <Gamepad2 size={16} />
              <div>
                <strong>{lastInteraction.username}</strong> ativou{' '}
                <span>{lastInteraction.label}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className={styles.controlBar}>
        <div className={styles.barGroup}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => setMuted((m) => !m)}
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
