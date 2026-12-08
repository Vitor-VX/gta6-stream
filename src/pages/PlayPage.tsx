import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Clock,
  Gamepad2,
  Keyboard,
  LogOut,
  Maximize2,
  Minimize2,
  Smartphone,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import type { PublicUser, ServerStateSnapshot } from '../../shared/types';
import { MobileGamepad } from '../components/MobileGamepad';
import {
  OptimisticInputOverlay,
  type OptimisticInputHandle,
} from '../components/OptimisticInputOverlay';
import { LivePerfStrip, TelemetryPanel } from '../components/TelemetryPanel';
import { WhepVideoSurface } from '../components/WhepVideoSurface';
import { useStreamSocket, type ControlResetInfo } from '../hooks/useStreamSocket';
import { useWebRTCStream } from '../hooks/useWebRTCStream';
import { apiRequest, clearControlSessionAuth } from '../utils/api';
import { navigateTo } from '../utils/router';
import styles from './PlayPage.module.css';

interface PlayPageProps {
  user: PublicUser;
  sessionId: string;
  initialPhaseEndsAt: number | null;
  initialState: ServerStateSnapshot;
  onExitToLobby: (reasonNotice?: string) => void;
}

type InputMode = 'kbm' | 'mobile' | 'dualsense';

function formatTimerClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function PlayPage({
  user,
  sessionId,
  initialPhaseEndsAt,
  initialState,
  onExitToLobby,
}: PlayPageProps) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const focusLayerRef = useRef<HTMLDivElement | null>(null);
  const optimisticRef = useRef<OptimisticInputHandle | null>(null);
  const timerValueRef = useRef<HTMLSpanElement | null>(null);
  const phaseEndsAtRef = useRef<number | null>(initialPhaseEndsAt);
  const lastClientPosRef = useRef<{ x: number | null; y: number | null }>({ x: null, y: null });
  const lastTouchPosRef = useRef<{ id: number | null; x: number; y: number }>({
    id: null,
    x: 0,
    y: 0,
  });
  const rawPointerSeenRef = useRef(false);
  const turnEndedRef = useRef(false);
  const redirectTimerRef = useRef<number | null>(null);

  const [inputMode, setInputMode] = useState<InputMode>(() => {
    if (typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) {
      return 'mobile';
    }
    return 'kbm';
  });
  const [modeChosen, setModeChosen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPortrait, setIsPortrait] = useState(
    () => typeof window !== 'undefined' && window.innerHeight > window.innerWidth
  );
  const [pointerLocked, setPointerLocked] = useState(false);
  const [mobileHintDismissed, setMobileHintDismissed] = useState(false);
  const [telemetryEnabled, setTelemetryEnabled] = useState(false);
  const [showTurnBanner, setShowTurnBanner] = useState(true);
  const [endedMessage, setEndedMessage] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const {
    videoPhase,
    inputPhase,
    physicalGamepadCount,
    telemetryRef,
    controlDiagnosticsRef,
    closeInputChannel,
    queueMouseDelta,
    setKeyHeld,
    setMouseBtnHeld,
    setPadButton,
    sendStick,
    releaseAll,
  } = useWebRTCStream({
    enabled: !endedMessage,
    canControl: !endedMessage,
    controlEnabled: !endedMessage,
    physicalGamepadEnabled: !endedMessage && modeChosen && inputMode === 'dualsense',
    telemetryEnabled,
    videoRef,
    canvasRef,
    onPhysicalInputVisual: (event) => {
      if (event.kind === 'pad') {
        optimisticRef.current?.triggerPadButton(event.button, event.pressed);
      } else {
        optimisticRef.current?.triggerStick(event.stick, event.x, event.y);
      }
    },
  });

  const inputModeRef = useRef<InputMode>(inputMode);
  inputModeRef.current = inputMode;

  const endedRef = useRef<boolean>(Boolean(endedMessage));
  endedRef.current = Boolean(endedMessage);

  const inputActionsRef = useRef({
    setKeyHeld,
    setMouseBtnHeld,
    queueMouseDelta,
    releaseAll,
  });
  inputActionsRef.current = {
    setKeyHeld,
    setMouseBtnHeld,
    queueMouseDelta,
    releaseAll,
  };

  const finishTurnAndRedirect = useCallback(
    (reasonText: string) => {
      if (turnEndedRef.current) return;
      turnEndedRef.current = true;
      phaseEndsAtRef.current = null;
      lastClientPosRef.current = { x: null, y: null };
      lastTouchPosRef.current = { id: null, x: 0, y: 0 };

      releaseAll();
      closeInputChannel();
      clearControlSessionAuth();

      if (document.pointerLockElement) {
        try {
          document.exitPointerLock();
        } catch {
          void 0;
        }
      }
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      }

      setEndedMessage(reasonText);

      if (redirectTimerRef.current) {
        window.clearTimeout(redirectTimerRef.current);
      }
      redirectTimerRef.current = window.setTimeout(() => {
        navigateTo('/', { replace: true });
        onExitToLobby('Seu tempo de controle terminou e a fila avançou.');
      }, 2200);
    },
    [closeInputChannel, onExitToLobby, releaseAll]
  );

  const handleControlReset = useCallback(
    (info: ControlResetInfo) => {
      if (info.previousPlayerId && info.previousPlayerId !== user.id) return;
      const reasonText =
        info.reason === 'time_expired'
          ? 'Seu tempo de jogo terminou e o controle foi devolvido à fila.'
          : info.reason === 'admin_skip'
            ? 'Seu turno foi encerrado pela moderação da sala.'
            : 'Sua sessão de controle foi encerrada.';
      finishTurnAndRedirect(reasonText);
    },
    [finishTurnAndRedirect, user.id]
  );

  const { state, syncAuth } = useStreamSocket({
    enabled: !endedMessage,
    onControlReset: handleControlReset,
  });

  const effectiveState = state || initialState;

  useEffect(() => {
    syncAuth();
  }, [syncAuth]);

  useEffect(() => {
    if (endedMessage) return;
    const session = effectiveState.session;
    if (session.phaseEndsAt) {
      phaseEndsAtRef.current = session.phaseEndsAt;
    }
    if (session.phase !== 'playing' || session.activePlayerId !== user.id) {
      finishTurnAndRedirect('Seu tempo de jogo terminou e a vez passou para o próximo da fila.');
    }
  }, [effectiveState.session, endedMessage, finishTurnAndRedirect, user.id]);

  useEffect(() => {
    if (endedMessage) return;
    const updateDomTimer = () => {
      const endsAt = phaseEndsAtRef.current;
      const el = timerValueRef.current;
      if (!endsAt) {
        if (el) el.textContent = '--:--';
        return;
      }
      const remaining = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      if (el) {
        el.textContent = formatTimerClock(remaining);
      }
      if (remaining <= 0) {
        finishTurnAndRedirect('Seu tempo acabou e o controle foi encerrado automaticamente.');
      }
    };

    updateDomTimer();
    const timer = window.setInterval(updateDomTimer, 250);
    return () => window.clearInterval(timer);
  }, [endedMessage, finishTurnAndRedirect]);

  useEffect(() => {
    const bannerTimer = window.setTimeout(() => {
      setShowTurnBanner(false);
    }, 3800);
    return () => {
      window.clearTimeout(bannerTimer);
    };
  }, [sessionId]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = muted;
    }
  }, [muted]);

  useEffect(() => {
    const onResize = () => {
      setIsPortrait(window.innerHeight > window.innerWidth);
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onResize, { passive: true });
    document.addEventListener('fullscreenchange', onFsChange);

    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        window.clearTimeout(redirectTimerRef.current);
      }
      inputActionsRef.current.releaseAll();
      closeInputChannel();
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock();
        } catch {
          void 0;
        }
      }
    };
  }, [closeInputChannel]);

  useEffect(() => {
    const layer = focusLayerRef.current;
    if (!layer) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (event.repeat) return;
      event.preventDefault();
      optimisticRef.current?.triggerKey(event.code, true);
      inputActionsRef.current.setKeyHeld(event.code, true);
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      optimisticRef.current?.triggerKey(event.code, false);
      inputActionsRef.current.setKeyHeld(event.code, false);
    };

    const handleMouseUp = (event: MouseEvent) => {
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
      const button = (['left', 'middle', 'right'] as const)[event.button];
      if (button) {
        optimisticRef.current?.triggerMouse(button, false);
        inputActionsRef.current.setMouseBtnHeld(button, false);
      }
    };

    const handleRawPointer = (event: Event) => {
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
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
        inputActionsRef.current.queueMouseDelta(dx, dy);
      } else {
        inputActionsRef.current.queueMouseDelta(pe.movementX, pe.movementY);
      }
    };

    const handleMouseMove = (event: MouseEvent) => {
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
      if (rawPointerSeenRef.current && document.pointerLockElement === layer) {
        return;
      }
      const locked = document.pointerLockElement === layer;
      const hasMovement =
        typeof event.movementX === 'number' &&
        typeof event.movementY === 'number' &&
        Number.isFinite(event.movementX) &&
        Number.isFinite(event.movementY);

      if (locked && hasMovement) {
        lastClientPosRef.current = { x: null, y: null };
        inputActionsRef.current.queueMouseDelta(event.movementX, event.movementY);
        return;
      }

      if (hasMovement && (event.movementX !== 0 || event.movementY !== 0)) {
        lastClientPosRef.current = { x: event.clientX, y: event.clientY };
        inputActionsRef.current.queueMouseDelta(event.movementX, event.movementY);
        return;
      }

      const { x: lastX, y: lastY } = lastClientPosRef.current;
      lastClientPosRef.current = { x: event.clientX, y: event.clientY };
      if (lastX === null || lastY === null) return;
      inputActionsRef.current.queueMouseDelta(event.clientX - lastX, event.clientY - lastY);
    };

    const handleMouseDown = (event: MouseEvent) => {
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
      lastClientPosRef.current = { x: event.clientX, y: event.clientY };
      event.preventDefault();
      const btn = (['left', 'middle', 'right'] as const)[event.button];
      if (btn) {
        let normX = 0.5;
        let normY = 0.5;
        if (document.pointerLockElement !== layer) {
          const rect = layer.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            normX = (event.clientX - rect.left) / rect.width;
            normY = (event.clientY - rect.top) / rect.height;
          }
        }
        optimisticRef.current?.triggerMouse(btn, true, normX, normY);
        inputActionsRef.current.setMouseBtnHeld(btn, true);
      }
    };

    const handleMouseLeave = () => {
      lastClientPosRef.current = { x: null, y: null };
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
      const touch = event.changedTouches[0];
      if (touch) {
        lastTouchPosRef.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
      }
      if (videoRef.current && videoRef.current.paused) {
        void videoRef.current.play().catch(() => undefined);
      }
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
      for (let i = 0; i < event.changedTouches.length; i += 1) {
        const touch = event.changedTouches[i];
        if (touch.identifier === lastTouchPosRef.current.id) {
          const dx = touch.clientX - lastTouchPosRef.current.x;
          const dy = touch.clientY - lastTouchPosRef.current.y;
          lastTouchPosRef.current.x = touch.clientX;
          lastTouchPosRef.current.y = touch.clientY;
          inputActionsRef.current.queueMouseDelta(dx * 1.4, dy * 1.4);
          break;
        }
      }
    };

    const handleTouchEnd = (event: TouchEvent) => {
      for (let i = 0; i < event.changedTouches.length; i += 1) {
        if (event.changedTouches[i].identifier === lastTouchPosRef.current.id) {
          lastTouchPosRef.current = { id: null, x: 0, y: 0 };
          break;
        }
      }
    };

    const handleWheel = () => {};

    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
    };

    const handleLayerClick = async () => {
      setShowTurnBanner(false);
      lastClientPosRef.current = { x: null, y: null };
      if (videoRef.current) {
        videoRef.current.muted = false;
        setMuted(false);
        void videoRef.current.play().catch(() => undefined);
      }
      if (endedRef.current || inputModeRef.current !== 'kbm') return;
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

    const handleLockChange = () => {
      const locked = document.pointerLockElement === layer;
      setPointerLocked(locked);
      lastClientPosRef.current = { x: null, y: null };
    };

    const handleBlur = () => {
      lastClientPosRef.current = { x: null, y: null };
      lastTouchPosRef.current = { id: null, x: 0, y: 0 };
      optimisticRef.current?.resetAll();
      inputActionsRef.current.releaseAll();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) handleBlur();
    };

    layer.addEventListener('pointerrawupdate', handleRawPointer, { passive: true });
    layer.addEventListener('mousemove', handleMouseMove, { passive: true });
    layer.addEventListener('mousedown', handleMouseDown);
    layer.addEventListener('mouseleave', handleMouseLeave);
    layer.addEventListener('touchstart', handleTouchStart, { passive: true });
    layer.addEventListener('touchmove', handleTouchMove, { passive: true });
    layer.addEventListener('touchend', handleTouchEnd, { passive: true });
    layer.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    layer.addEventListener('wheel', handleWheel, { passive: true });
    layer.addEventListener('contextmenu', handleContextMenu);
    layer.addEventListener('click', handleLayerClick);
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('keyup', handleKeyUp, true);
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('pointerlockchange', handleLockChange);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      layer.removeEventListener('pointerrawupdate', handleRawPointer);
      layer.removeEventListener('mousemove', handleMouseMove);
      layer.removeEventListener('mousedown', handleMouseDown);
      layer.removeEventListener('mouseleave', handleMouseLeave);
      layer.removeEventListener('touchstart', handleTouchStart);
      layer.removeEventListener('touchmove', handleTouchMove);
      layer.removeEventListener('touchend', handleTouchEnd);
      layer.removeEventListener('touchcancel', handleTouchEnd);
      layer.removeEventListener('wheel', handleWheel);
      layer.removeEventListener('contextmenu', handleContextMenu);
      layer.removeEventListener('click', handleLayerClick);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('keyup', handleKeyUp, true);
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('pointerlockchange', handleLockChange);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const toggleFullscreen = async () => {
    const target = shellRef.current;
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
      void 0;
    }
  };

  const handleExitControl = async () => {
    if (leaving) return;
    setLeaving(true);
    releaseAll();
    closeInputChannel();
    clearControlSessionAuth();
    try {
      await apiRequest('/api/queue/leave', { method: 'POST' });
    } catch {
      void 0;
    }
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        void 0;
      }
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    navigateTo('/', { replace: true });
    onExitToLobby('Você encerrou seu turno e voltou para a transmissão.');
  };

  const selectInputMode = (nextMode: InputMode) => {
    releaseAll();
    if (nextMode !== 'kbm' && document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        void 0;
      }
    }
    setShowTurnBanner(false);
    if (videoRef.current) {
      videoRef.current.muted = false;
      setMuted(false);
      void videoRef.current.play().catch(() => undefined);
    }
    setInputMode(nextMode);
    setModeChosen(true);
  };

  const dockDualSenseBelow = Boolean(
    !endedMessage && modeChosen && inputMode === 'mobile' && isPortrait && !isFullscreen
  );

  const waitingPhysicalGamepad = Boolean(
    !endedMessage && modeChosen && inputMode === 'dualsense' && physicalGamepadCount === 0
  );

  const showCenterHint =
    !endedMessage &&
    modeChosen &&
    ((inputMode === 'kbm' && !pointerLocked) || (inputMode === 'mobile' && !mobileHintDismissed));

  return (
    <div ref={shellRef} className={styles.playShell}>
      <header className={styles.topBar}>
        <div className={styles.barLeft}>
          <span className={styles.brandMark}>Ludora Play</span>
          <span className={styles.divider} aria-hidden="true" />
          <div className={styles.playerBadge}>
            <span
              className={`${styles.statusDot} ${
                inputPhase === 'connected'
                  ? styles.dotConnected
                  : inputPhase === 'error'
                    ? styles.dotError
                    : styles.dotConnecting
              }`}
            />
            <span>{user.username}</span>
          </div>
          <div className={styles.timerBox} aria-label="Tempo restante do turno">
            <Clock size={12} />
            <span ref={timerValueRef}>--:--</span>
          </div>
        </div>

        <div className={styles.barRight}>
          <div className={styles.modeSwitch} role="group" aria-label="Modo de controle">
            <button
              type="button"
              className={`${styles.modeBtn} ${modeChosen && inputMode === 'kbm' ? styles.modeBtnActive : ''}`}
              onClick={() => selectInputMode('kbm')}
            >
              <Keyboard size={12} />
              <span>PC</span>
            </button>
            <button
              type="button"
              className={`${styles.modeBtn} ${modeChosen && inputMode === 'mobile' ? styles.modeBtnActive : ''}`}
              onClick={() => selectInputMode('mobile')}
            >
              <Smartphone size={12} />
              <span>Celular</span>
            </button>
            <button
              type="button"
              className={`${styles.modeBtn} ${modeChosen && inputMode === 'dualsense' ? styles.modeBtnActive : ''}`}
              onClick={() => selectInputMode('dualsense')}
            >
              <Gamepad2 size={12} />
              <span>DualSense</span>
            </button>
          </div>

          <button
            type="button"
            className={styles.toolBtn}
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Ativar áudio' : 'Silenciar áudio'}
          >
            {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          </button>

          <button
            type="button"
            className={`${styles.toolBtn} ${telemetryEnabled ? styles.toolBtnActive : ''}`}
            onClick={() => setTelemetryEnabled((prev) => !prev)}
            aria-pressed={telemetryEnabled}
          >
            <Activity size={13} />
            <span className={styles.hideMobile}>
              {telemetryEnabled ? 'Telemetria ON' : 'Telemetria OFF'}
            </span>
          </button>

          <button
            type="button"
            className={styles.toolBtn}
            onClick={() => void toggleFullscreen()}
            aria-label="Alternar tela cheia"
          >
            {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>

          <button
            type="button"
            className={styles.exitBtn}
            disabled={leaving}
            onClick={() => void handleExitControl()}
          >
            <LogOut size={13} />
            <span className={styles.hideMobile}>{leaving ? 'Saindo...' : 'Encerrar'}</span>
          </button>
        </div>
      </header>

      <div className={styles.stageWrap}>
        <WhepVideoSurface videoRef={videoRef} canvasRef={canvasRef} className={styles.videoEl} />

        <div
          ref={focusLayerRef}
          className={`${styles.focusLayer} ${
            !modeChosen || inputMode !== 'kbm' ? styles.focusLayerWatchOnly : ''
          }`}
        />

        <OptimisticInputOverlay
          ref={optimisticRef}
          active={!endedMessage && modeChosen && inputMode !== 'mobile'}
          mode={inputMode === 'dualsense' ? 'dualsense' : 'kbm'}
        />

        {showTurnBanner && !endedMessage && modeChosen && (
          <div className={styles.turnBanner} role="status">
            <span>Sua vez começou · Controle ativo para {user.username}</span>
          </div>
        )}

        {showCenterHint && (
          <div className={styles.centerHint}>
            {inputMode === 'mobile'
              ? 'Use os controles na tela para jogar'
              : 'Clique na tela para capturar o mouse · Esc libera'}
          </div>
        )}

        {!endedMessage && !modeChosen && (
          <div className={styles.modeChooserOverlay} role="dialog" aria-modal="true" aria-label="Escolher modo de controle">
            <div className={styles.modeChooserCard}>
              <div className={styles.modeChooserHeader}>
                <h2 className={styles.modeChooserTitle}>Como você vai jogar?</h2>
                <p className={styles.modeChooserSub}>
                  Escolha seu modo de entrada agora. Você pode trocar a qualquer momento na barra acima.
                </p>
              </div>
              <div className={styles.modeChooserGrid}>
                <button
                  type="button"
                  className={styles.modeChoiceCard}
                  onClick={() => selectInputMode('kbm')}
                >
                  <span className={styles.modeChoiceHead}>
                    <Keyboard size={15} />
                    <span>PC</span>
                  </span>
                  <span className={styles.modeChoiceDesc}>
                    Mouse e teclado normais com Pointer Lock na tela.
                  </span>
                </button>

                <button
                  type="button"
                  className={styles.modeChoiceCard}
                  onClick={() => selectInputMode('mobile')}
                >
                  <span className={styles.modeChoiceHead}>
                    <Smartphone size={15} />
                    <span>Celular</span>
                  </span>
                  <span className={styles.modeChoiceDesc}>
                    Desenha analógicos e botões virtuais direto na tela touch.
                  </span>
                </button>

                <button
                  type="button"
                  className={styles.modeChoiceCard}
                  onClick={() => selectInputMode('dualsense')}
                >
                  <span className={styles.modeChoiceHead}>
                    <Gamepad2 size={15} />
                    <span>DualSense</span>
                  </span>
                  <span className={styles.modeChoiceDesc}>
                    Aguarda você conectar o controle físico via USB ou Bluetooth para jogar.
                  </span>
                </button>
              </div>

              <div className={styles.internetNotice}>
                <Wifi size={15} className={styles.internetNoticeIcon} />
                <span>
                  A transmissão é exibida em <strong>Full HD 1080p</strong>. Tenha uma{' '}
                  <strong>internet boa e estável</strong> para manter vídeo fluido e resposta rápida
                  nos comandos.
                </span>
              </div>
            </div>
          </div>
        )}

        {waitingPhysicalGamepad && (
          <div className={styles.waitGamepadOverlay} role="status">
            <div className={styles.waitGamepadCard}>
              <div className={styles.waitGamepadIcon}>
                <Gamepad2 size={22} />
              </div>
              <h2 className={styles.waitGamepadTitle}>Aguardando controle DualSense</h2>
              <p className={styles.waitGamepadSub}>
                Conecte seu DualSense, DualShock 4 ou Xbox via cabo USB ou Bluetooth no aparelho e
                aperte qualquer botão (X, A, Start...) para liberar o jogo.
              </p>
              <div className={styles.waitGamepadActions}>
                <button
                  type="button"
                  className={styles.waitAltBtn}
                  onClick={() => selectInputMode('mobile')}
                >
                  <Smartphone size={13} />
                  <span>Usar controle na tela (Celular)</span>
                </button>
                <button
                  type="button"
                  className={styles.waitAltBtn}
                  onClick={() => selectInputMode('kbm')}
                >
                  <Keyboard size={13} />
                  <span>Usar PC</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {telemetryEnabled && !endedMessage && (
          <div className={styles.telemetryBox}>
            <LivePerfStrip telemetryRef={telemetryRef} />
            <TelemetryPanel
              telemetryRef={telemetryRef}
              controlDiagnosticsRef={controlDiagnosticsRef}
            />
          </div>
        )}

        {(videoPhase === 'connecting' || videoPhase === 'standby' || videoPhase === 'idle') &&
          !endedMessage && (
            <div className={styles.standbyOverlay}>
              <h2 className={styles.standbyTitle}>Conectando vídeo da sessão...</h2>
              <p className={styles.standbySub}>
                Seu controle já está reservado para esta sessão ({sessionId.slice(0, 8)}).
              </p>
            </div>
          )}

        {!endedMessage && modeChosen && inputMode === 'mobile' && !dockDualSenseBelow && (
          <MobileGamepad
            dockBelow={false}
            isFullscreen={isFullscreen}
            onPadButton={setPadButton}
            onStick={sendStick}
            onFirstTouch={() => {
              setShowTurnBanner(false);
              setMobileHintDismissed(true);
              if (videoRef.current) {
                setMuted(false);
                videoRef.current.muted = false;
                void videoRef.current.play().catch(() => undefined);
              }
            }}
          />
        )}
      </div>

      {dockDualSenseBelow && (
        <MobileGamepad
          dockBelow
          isFullscreen={false}
          onPadButton={setPadButton}
          onStick={sendStick}
          onFirstTouch={() => {
            setShowTurnBanner(false);
            setMobileHintDismissed(true);
            if (videoRef.current) {
              setMuted(false);
              videoRef.current.muted = false;
              void videoRef.current.play().catch(() => undefined);
            }
          }}
        />
      )}

      {endedMessage && (
        <div className={styles.endedOverlay} role="alertdialog" aria-modal="true">
          <div className={styles.endedCard}>
            <div className={styles.endedIcon}>
              <Clock size={22} />
            </div>
            <h2 className={styles.endedTitle}>Seu tempo acabou</h2>
            <p className={styles.endedSub}>
              {endedMessage} Redirecionando para a transmissão principal...
            </p>
            <button
              type="button"
              className={styles.endedBtn}
              onClick={() => {
                if (redirectTimerRef.current) {
                  window.clearTimeout(redirectTimerRef.current);
                }
                navigateTo('/', { replace: true });
                onExitToLobby('Seu tempo de controle terminou e a fila avançou.');
              }}
            >
              <ArrowLeft size={15} />
              <span>Voltar agora</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
