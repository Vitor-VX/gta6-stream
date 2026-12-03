import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Bell,
  Clock,
  Keyboard,
  LogOut,
  Maximize2,
  Minimize2,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { PublicUser, ServerStateSnapshot } from '../../shared/types';
import { MobileGamepad } from '../components/MobileGamepad';
import { useStreamSocket, type ControlResetInfo } from '../hooks/useStreamSocket';
import { useWebRTCStream } from '../hooks/useWebRTCStream';
import { apiRequest, clearControlSessionAuth } from '../utils/api';
import { navigateTo } from '../utils/router';
import { soundEngine } from '../utils/soundEngine';
import styles from './PlayPage.module.css';

interface PlayPageProps {
  user: PublicUser;
  sessionId: string;
  initialPhaseEndsAt: number | null;
  initialState: ServerStateSnapshot;
  onExitToLobby: (reasonNotice?: string) => void;
}

type InputMode = 'kbm' | 'mobile';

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
  const focusLayerRef = useRef<HTMLDivElement | null>(null);
  const timerValueRef = useRef<HTMLSpanElement | null>(null);
  const phaseEndsAtRef = useRef<number | null>(initialPhaseEndsAt);
  const lastClientPosRef = useRef<{ x: number | null; y: number | null }>({ x: null, y: null });
  const rawPointerSeenRef = useRef(false);
  const turnEndedRef = useRef(false);
  const redirectTimerRef = useRef<number | null>(null);

  const [inputMode, setInputMode] = useState<InputMode>(() => {
    if (typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) {
      return 'mobile';
    }
    return 'kbm';
  });
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPortrait, setIsPortrait] = useState(
    () => typeof window !== 'undefined' && window.innerHeight > window.innerWidth
  );
  const [pointerLocked, setPointerLocked] = useState(false);
  const [mobileHintDismissed, setMobileHintDismissed] = useState(false);
  const [telemetryEnabled, setTelemetryEnabled] = useState(false);
  const [showTurnBanner, setShowTurnBanner] = useState(true);
  const [audioBlockedAlert, setAudioBlockedAlert] = useState(false);
  const [endedMessage, setEndedMessage] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const {
    videoPhase,
    inputPhase,
    controlDiagnostics,
    telemetry,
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
    telemetryEnabled,
    videoRef,
  });

  const finishTurnAndRedirect = useCallback(
    (reasonText: string) => {
      if (turnEndedRef.current) return;
      turnEndedRef.current = true;
      phaseEndsAtRef.current = null;
      lastClientPosRef.current = { x: null, y: null };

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

      void soundEngine.playTurnEndedCue();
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
    let active = true;
    void soundEngine.playTurnClaimedCue().then((played) => {
      if (active && !played) {
        setAudioBlockedAlert(true);
      }
    });
    const bannerTimer = window.setTimeout(() => {
      if (active) setShowTurnBanner(false);
    }, 4000);
    return () => {
      active = false;
      window.clearTimeout(bannerTimer);
    };
  }, [sessionId]);

  useEffect(() => {
    soundEngine.setMuted(muted);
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
    const onLockChange = () => {
      const locked = document.pointerLockElement === focusLayerRef.current;
      setPointerLocked(locked);
      lastClientPosRef.current = { x: null, y: null };
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('pointerlockchange', onLockChange);

    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('pointerlockchange', onLockChange);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        window.clearTimeout(redirectTimerRef.current);
      }
      releaseAll();
      closeInputChannel();
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock();
        } catch {
          void 0;
        }
      }
    };
  }, [closeInputChannel, releaseAll]);

  useEffect(() => {
    if (endedMessage || inputMode !== 'kbm') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (event.repeat) return;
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
      lastClientPosRef.current = { x: null, y: null };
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
  }, [endedMessage, inputMode, releaseAll, setKeyHeld, setMouseBtnHeld]);

  useEffect(() => {
    const layer = focusLayerRef.current;
    if (!layer || endedMessage || inputMode !== 'kbm') return;

    const handleRawPointer = (event: Event) => {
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
        queueMouseDelta(dx, dy);
      } else {
        queueMouseDelta(pe.movementX, pe.movementY);
      }
    };

    layer.addEventListener('pointerrawupdate', handleRawPointer);
    return () => {
      layer.removeEventListener('pointerrawupdate', handleRawPointer);
    };
  }, [endedMessage, inputMode, queueMouseDelta]);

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

  const handleUnlockAudio = async () => {
    const ok = await soundEngine.unlock();
    if (ok) {
      setAudioBlockedAlert(false);
      void soundEngine.playTurnClaimedCue();
    }
    if (videoRef.current) {
      setMuted(false);
      videoRef.current.muted = false;
      void videoRef.current.play().catch(() => undefined);
    }
  };

  const handleStageClick = async () => {
    setShowTurnBanner(false);
    await handleUnlockAudio();
    lastClientPosRef.current = { x: null, y: null };
    const layer = focusLayerRef.current;
    if (!layer || inputMode !== 'kbm' || endedMessage) return;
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

  const toggleFullscreen = async () => {
    await handleUnlockAudio();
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

  const dockDualSenseBelow = Boolean(
    !endedMessage && inputMode === 'mobile' && isPortrait && !isFullscreen
  );

  const showCenterHint =
    !endedMessage &&
    ((inputMode === 'kbm' && !pointerLocked) || (inputMode === 'mobile' && !mobileHintDismissed));

  const liveFps = Math.round(telemetry.actualFps || 0);
  const livePingMs = Math.round(telemetry.inputRttMs || telemetry.pongRttMs || telemetry.rttMs || 0);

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
          {audioBlockedAlert && (
            <button
              type="button"
              className={`${styles.toolBtn} ${styles.toolBtnWarn}`}
              onClick={() => void handleUnlockAudio()}
            >
              <Bell size={13} />
              <span>Ativar som</span>
            </button>
          )}

          <div className={styles.modeSwitch} role="group" aria-label="Modo de controle">
            <button
              type="button"
              className={`${styles.modeBtn} ${inputMode === 'kbm' ? styles.modeBtnActive : ''}`}
              onClick={() => {
                releaseAll();
                setInputMode('kbm');
              }}
            >
              <Keyboard size={12} />
              <span className={styles.hideMobile}>PC</span>
            </button>
            <button
              type="button"
              className={`${styles.modeBtn} ${inputMode === 'mobile' ? styles.modeBtnActive : ''}`}
              onClick={() => {
                releaseAll();
                if (document.pointerLockElement) {
                  try {
                    document.exitPointerLock();
                  } catch {
                    void 0;
                  }
                }
                setInputMode('mobile');
              }}
            >
              <Smartphone size={12} />
              <span className={styles.hideMobile}>DualSense</span>
            </button>
          </div>

          <button
            type="button"
            className={styles.toolBtn}
            onClick={() => {
              void handleUnlockAudio();
              setMuted((m) => !m);
            }}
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
        <video
          ref={videoRef}
          className={styles.videoEl}
          playsInline
          autoPlay
          muted={muted}
        />

        <div
          ref={focusLayerRef}
          className={styles.focusLayer}
          onClick={() => void handleStageClick()}
          onMouseMove={(e) => {
            if (endedMessage || inputMode !== 'kbm') return;
            if (rawPointerSeenRef.current && document.pointerLockElement === focusLayerRef.current) {
              return;
            }
            const { dx, dy } = extractMouseDelta(e);
            queueMouseDelta(dx, dy);
          }}
          onMouseLeave={() => {
            lastClientPosRef.current = { x: null, y: null };
          }}
          onMouseDown={(e) => {
            if (endedMessage || inputMode !== 'kbm') return;
            lastClientPosRef.current = { x: e.clientX, y: e.clientY };
            e.preventDefault();
            const btn = (['left', 'middle', 'right'] as const)[e.button];
            if (btn) setMouseBtnHeld(btn, true);
          }}
          onContextMenu={(e) => e.preventDefault()}
        />

        {showTurnBanner && !endedMessage && (
          <div className={styles.turnBanner} role="status">
            <span>Sua vez começou · Controle ativo para {user.username}</span>
          </div>
        )}

        {showCenterHint && (
          <div className={styles.centerHint}>
            {inputMode === 'mobile'
              ? 'Use os controles DualSense para jogar'
              : 'Clique na tela para capturar o mouse · Esc libera'}
          </div>
        )}

        {telemetryEnabled && !endedMessage && (
          <div className={styles.telemetryStrip} aria-label="Telemetria opcional">
            <span>{liveFps > 0 ? `${liveFps} FPS` : '-- FPS'}</span>
            <span>{livePingMs > 0 ? `${livePingMs} ms` : '-- ms'}</span>
            <span>Perda {(telemetry.packetLossPct || 0).toFixed(1)}%</span>
            <span>
              {controlDiagnostics.routeType === 'direct'
                ? 'ICE Direto'
                : controlDiagnostics.routeType === 'relay'
                  ? 'ICE TURN'
                  : `ICE ${controlDiagnostics.iceConnectionState}`}
            </span>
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

        {!endedMessage && inputMode === 'mobile' && !dockDualSenseBelow && (
          <MobileGamepad
            dockBelow={false}
            isFullscreen={isFullscreen}
            onPadButton={setPadButton}
            onStick={sendStick}
            onFirstTouch={() => {
              setShowTurnBanner(false);
              setMobileHintDismissed(true);
              void handleUnlockAudio();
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
            void handleUnlockAudio();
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
