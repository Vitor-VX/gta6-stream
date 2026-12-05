import { memo, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  Eye,
  Gamepad2,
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
} from 'lucide-react';
import type { AdSettings, SessionPhase } from '../../shared/types';
import { useWebRTCStream } from '../hooks/useWebRTCStream';
import { soundEngine } from '../utils/soundEngine';
import { MobileGamepad } from './MobileGamepad';
import { ControlDiagBadge, LivePerfStrip, TelemetryPanel } from './TelemetryPanel';
import { WhepVideoSurface } from './WhepVideoSurface';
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
}

type InputMode = 'kbm' | 'mobile' | 'dualsense';

const ENV_MONETAG_ZONE_ID = (import.meta.env.VITE_MONETAG_ZONE_ID || '').trim();
const ENV_MONETAG_SCRIPT_URL = (import.meta.env.VITE_MONETAG_SCRIPT_URL || '').trim();

export const StreamPlayer = memo(function StreamPlayer({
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
}: StreamPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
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
    physicalGamepadCount,
    telemetryRef,
    controlDiagnosticsRef,
    statusDetail,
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
    physicalGamepadEnabled: inputMode === 'dualsense',
    telemetryEnabled: showHud,
    videoRef,
    canvasRef,
  });

  useEffect(() => {
    if (!canControl || !controlEnabled || inputMode !== 'kbm') {
      lastClientPosRef.current = { x: null, y: null };
      if (document.pointerLockElement === focusLayerRef.current) {
        document.exitPointerLock();
      }
    }
    if (canControl && !controlEnabled) {
      // keep explicit user toggle
    } else if (canControl) {
      setControlEnabled(true);
    }
  }, [canControl, controlEnabled, inputMode]);

  useEffect(() => {
    soundEngine.setMuted(muted);
    soundEngine.setVolume(volume / 100);
    if (videoRef.current) {
      videoRef.current.muted = muted;
      videoRef.current.volume = volume / 100;
    }
  }, [muted, volume]);

  const controlGateRef = useRef({
    canControl,
    controlEnabled,
    inputMode,
    inputPhase,
  });
  controlGateRef.current = {
    canControl,
    controlEnabled,
    inputMode,
    inputPhase,
  };

  const controlActionsRef = useRef({
    setKeyHeld,
    setMouseBtnHeld,
    queueMouseDelta,
    releaseAll,
    connectInputPeer,
  });
  controlActionsRef.current = {
    setKeyHeld,
    setMouseBtnHeld,
    queueMouseDelta,
    releaseAll,
    connectInputPeer,
  };

  useEffect(() => {
    const layer = focusLayerRef.current;
    if (!layer) return;

    const handleFsChange = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const nativeFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
      if (!nativeFs) setPseudoFullscreen(false);
      setIsFullscreen(nativeFs);
    };

    const handleLockChange = () => {
      const locked = document.pointerLockElement === layer;
      setPointerLocked(locked);
      lastClientPosRef.current = { x: null, y: null };
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      const g = controlGateRef.current;
      if (!g.canControl || !g.controlEnabled || g.inputMode !== 'kbm') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (event.repeat || g.inputPhase !== 'connected') return;
      event.preventDefault();
      controlActionsRef.current.setKeyHeld(event.code, true);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const g = controlGateRef.current;
      if (!g.canControl || !g.controlEnabled || g.inputMode !== 'kbm') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      controlActionsRef.current.setKeyHeld(event.code, false);
    };

    const handleMouseUp = (event: MouseEvent) => {
      const g = controlGateRef.current;
      if (!g.canControl || !g.controlEnabled || g.inputMode !== 'kbm') return;
      const button = (['left', 'middle', 'right'] as const)[event.button];
      if (button) controlActionsRef.current.setMouseBtnHeld(button, false);
    };

    const handleRawPointer = (event: Event) => {
      const g = controlGateRef.current;
      if (!g.canControl || !g.controlEnabled || g.inputMode !== 'kbm') return;
      const pe = event as PointerEvent;
      if (document.pointerLockElement !== layer) return;
      rawPointerSeenRef.current = true;
      const list = typeof pe.getCoalescedEvents === 'function' ? pe.getCoalescedEvents() : null;
      if (list && list.length) {
        let dx = 0;
        let dy = 0;
        for (const item of list) {
          dx += item.movementX || 0;
          dy += item.movementY || 0;
        }
        controlActionsRef.current.queueMouseDelta(dx, dy);
      } else {
        controlActionsRef.current.queueMouseDelta(pe.movementX, pe.movementY);
      }
    };

    const handleMouseMove = (event: MouseEvent) => {
      const g = controlGateRef.current;
      if (!g.canControl || !g.controlEnabled || g.inputMode !== 'kbm') return;
      if (rawPointerSeenRef.current && document.pointerLockElement === layer) return;
      const locked = document.pointerLockElement === layer;
      const hasMovement =
        typeof event.movementX === 'number' &&
        typeof event.movementY === 'number' &&
        Number.isFinite(event.movementX) &&
        Number.isFinite(event.movementY);
      if (locked && hasMovement) {
        lastClientPosRef.current = { x: null, y: null };
        controlActionsRef.current.queueMouseDelta(event.movementX, event.movementY);
        return;
      }
      if (hasMovement && (event.movementX !== 0 || event.movementY !== 0)) {
        lastClientPosRef.current = { x: event.clientX, y: event.clientY };
        controlActionsRef.current.queueMouseDelta(event.movementX, event.movementY);
        return;
      }
      const { x: lastX, y: lastY } = lastClientPosRef.current;
      lastClientPosRef.current = { x: event.clientX, y: event.clientY };
      if (lastX === null || lastY === null) return;
      controlActionsRef.current.queueMouseDelta(event.clientX - lastX, event.clientY - lastY);
    };

    const handleMouseDown = (event: MouseEvent) => {
      const g = controlGateRef.current;
      if (!g.canControl || !g.controlEnabled || g.inputMode !== 'kbm') return;
      lastClientPosRef.current = { x: event.clientX, y: event.clientY };
      event.preventDefault();
      const btn = (['left', 'middle', 'right'] as const)[event.button];
      if (btn) controlActionsRef.current.setMouseBtnHeld(btn, true);
    };

    const handleMouseLeave = () => {
      lastClientPosRef.current = { x: null, y: null };
    };

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    const handleLayerClick = async () => {
      void soundEngine.unlock();
      lastClientPosRef.current = { x: null, y: null };
      if (videoRef.current) {
        setMuted(false);
        videoRef.current.muted = false;
        void videoRef.current.play().catch(() => undefined);
      }
      const g = controlGateRef.current;
      if (!g.canControl || !g.controlEnabled || g.inputMode !== 'kbm') return;
      await controlActionsRef.current.connectInputPeer();
      try {
        await (layer.requestPointerLock as (opts?: { unadjustedMovement?: boolean }) => Promise<void>)({
          unadjustedMovement: true,
        });
      } catch {
        try {
          await layer.requestPointerLock();
        } catch {
          void 0;
        }
      }
    };

    const handleBlur = () => {
      lastClientPosRef.current = { x: null, y: null };
      controlActionsRef.current.releaseAll();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) handleBlur();
    };

    const handleWheel = () => {};

    layer.addEventListener('pointerrawupdate', handleRawPointer, { passive: true });
    layer.addEventListener('mousemove', handleMouseMove, { passive: true });
    layer.addEventListener('mousedown', handleMouseDown);
    layer.addEventListener('mouseleave', handleMouseLeave);
    layer.addEventListener('wheel', handleWheel, { passive: true });
    layer.addEventListener('contextmenu', handleContextMenu);
    layer.addEventListener('click', handleLayerClick);
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('keyup', handleKeyUp, true);
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    document.addEventListener('pointerlockchange', handleLockChange);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      layer.removeEventListener('pointerrawupdate', handleRawPointer);
      layer.removeEventListener('mousemove', handleMouseMove);
      layer.removeEventListener('mousedown', handleMouseDown);
      layer.removeEventListener('mouseleave', handleMouseLeave);
      layer.removeEventListener('wheel', handleWheel);
      layer.removeEventListener('contextmenu', handleContextMenu);
      layer.removeEventListener('click', handleLayerClick);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('keyup', handleKeyUp, true);
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      document.removeEventListener('pointerlockchange', handleLockChange);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const toggleFullscreen = async () => {
    soundEngine.unlock();
    const target = containerRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null;
    if (!target) return;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => void;
    };
    const nativeFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
    const activeFs = nativeFs || pseudoFullscreen;

    if (!activeFs) {
      let enteredNative = false;
      try {
        if (typeof target.requestFullscreen === 'function') {
          await target.requestFullscreen();
          enteredNative = true;
        } else if (typeof target.webkitRequestFullscreen === 'function') {
          target.webkitRequestFullscreen();
          enteredNative = true;
        }
      } catch {
        enteredNative = false;
      }
      if (!enteredNative) {
        setPseudoFullscreen(true);
        setIsFullscreen(true);
      }
      if (inputMode === 'mobile' && screen.orientation && 'lock' in screen.orientation) {
        await (screen.orientation as ScreenOrientation & { lock: (o: string) => Promise<void> })
          .lock('landscape')
          .catch(() => undefined);
      }
      return;
    }

    setPseudoFullscreen(false);
    setIsFullscreen(false);
    try {
      if (nativeFs && typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
      } else if (nativeFs && typeof doc.webkitExitFullscreen === 'function') {
        doc.webkitExitFullscreen();
      }
    } catch {
      // ignore fullscreen exit errors
    }
    if (screen.orientation && 'unlock' in screen.orientation) {
      try {
        (screen.orientation as ScreenOrientation & { unlock?: () => void }).unlock?.();
      } catch {
        // ignore orientation unlock errors
      }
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

  const waitingPhysicalGamepad =
    adCompleted &&
    canControl &&
    controlEnabled &&
    inputMode === 'dualsense' &&
    physicalGamepadCount === 0;

  const showCenterHint =
    adCompleted &&
    canControl &&
    controlEnabled &&
    ((inputMode === 'kbm' && !pointerLocked) ||
      (inputMode === 'mobile' && !mobileHintDismissed) ||
      waitingPhysicalGamepad);

  const dockDualSenseBelow = Boolean(
    canControl && controlEnabled && inputMode === 'mobile' && isPortrait && !isFullscreen
  );

  return (
    <section
      className={`${styles.playerShell} ${pseudoFullscreen ? styles.playerShellPseudoFs : ''}`}
      ref={containerRef}
      aria-label="Transmissão GTA VI"
    >
      <div className={styles.viewport}>
        <WhepVideoSurface videoRef={videoRef} canvasRef={canvasRef} className={styles.videoEl} />

        <div
          ref={focusLayerRef}
          className={`${styles.focusLayer} ${
            !canControl || !controlEnabled || inputMode !== 'kbm' ? styles.focusLayerWatchOnly : ''
          }`}
        />

        {showCenterHint && (
          <div className={styles.centerHint}>
            {waitingPhysicalGamepad
              ? 'Aguardando controle DualSense / Xbox / PS4 · Conecte via USB ou Bluetooth e aperte qualquer botão'
              : inputMode === 'mobile'
                ? 'Use os controles na tela para jogar'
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

        {adCompleted && showHud && (
          <div className={styles.topOverlay}>
            <div className={styles.topLeftGroup}>
              <div className={styles.hudTopRow}>
                <LivePerfStrip telemetryRef={telemetryRef} />
              </div>

              <TelemetryPanel
                telemetryRef={telemetryRef}
                controlDiagnosticsRef={controlDiagnosticsRef}
              />
            </div>
          </div>
        )}
        {isFullscreen && (
          <button
            type="button"
            className={styles.exitFsFloating}
            onClick={() => void toggleFullscreen()}
            aria-label="Sair da tela cheia"
          >
            <Minimize2 size={12} />
            <span>Sair cheia</span>
          </button>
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
                  onClick={() => {
                    releaseAll();
                    setInputMode('kbm');
                  }}
                >
                  <Keyboard size={13} />
                  <span>PC</span>
                </button>
                <button
                  type="button"
                  className={`${styles.modeSwitchBtn} ${
                    inputMode === 'mobile' ? styles.modeSwitchBtnActive : ''
                  }`}
                  onClick={() => {
                    releaseAll();
                    setInputMode('mobile');
                  }}
                >
                  <Smartphone size={13} />
                  <span>Celular</span>
                </button>
                <button
                  type="button"
                  className={`${styles.modeSwitchBtn} ${
                    inputMode === 'dualsense' ? styles.modeSwitchBtnActive : ''
                  }`}
                  onClick={() => {
                    releaseAll();
                    setInputMode('dualsense');
                  }}
                >
                  <Gamepad2 size={13} />
                  <span>DualSense</span>
                </button>
              </div>

              <button
                type="button"
                className={`${styles.iconBtn} ${styles.controlDiagBtn} tabular`}
                onClick={() => setShowHud((h) => !h)}
                aria-label="Diagnóstico ICE e DataChannels do controle"
              >
                <ControlDiagBadge controlDiagnosticsRef={controlDiagnosticsRef} />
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
});
