import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Eye,
  Gamepad2,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  MousePointer,
  RefreshCw,
  ShieldCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { GameplayInteractionEvent } from '../../shared/types';
import type { ControlInputPayload } from '../hooks/useStreamSocket';
import { useWebRTCStream } from '../hooks/useWebRTCStream';
import { soundEngine } from '../utils/soundEngine';
import styles from './StreamPlayer.module.css';

interface StreamPlayerProps {
  gateVerified: boolean;
  canControl: boolean;
  activeUsername: string | null;
  lastInteraction: GameplayInteractionEvent | null;
  sendWsInput: (channel: 'input' | 'mouse', payload: ControlInputPayload) => boolean;
}

export function StreamPlayer({
  gateVerified,
  canControl,
  activeUsername,
  lastInteraction,
  sendWsInput,
}: StreamPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(70);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showHud, setShowHud] = useState(false);
  const [showTouchPad, setShowTouchPad] = useState(false);
  const [controlsArmed, setControlsArmed] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [lastCommandLabel, setLastCommandLabel] = useState<string | null>(null);

  const {
    phase,
    statusDetail,
    metrics,
    dataChannelsReady,
    reconnect,
    sendDataChannelPacket,
  } = useWebRTCStream({
    enabled: gateVerified,
    videoRef,
  });

  // Immediately disarm controls and release pointer lock if player loses turn/JWT
  useEffect(() => {
    if (!canControl) {
      setControlsArmed(false);
      if (document.pointerLockElement) {
        document.exitPointerLock();
      }
    }
  }, [canControl]);

  useEffect(() => {
    soundEngine.setMuted(muted);
    soundEngine.setVolume(volume / 100);
    if (videoRef.current) {
      videoRef.current.muted = muted;
      videoRef.current.volume = volume / 100;
    }
  }, [muted, volume]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const handleLockChange = () => {
      setPointerLocked(Boolean(document.pointerLockElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('pointerlockchange', handleLockChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('pointerlockchange', handleLockChange);
    };
  }, []);

  const dispatchInput = useCallback(
    (channel: 'input' | 'mouse', payload: ControlInputPayload) => {
      if (!canControl) return;
      // Send over WebRTC DataChannel when open + mirror over authenticated WebSocket for server JWT check
      sendDataChannelPacket(channel, payload);
      sendWsInput(channel, payload);
      if (payload.code) {
        setLastCommandLabel(`${payload.kind}: ${payload.code}`);
      } else if (payload.kind === 'mousemove') {
        setLastCommandLabel(`mouse: ${payload.dx ?? 0}, ${payload.dy ?? 0}`);
      }
    },
    [canControl, sendDataChannelPacket, sendWsInput]
  );

  // Capture keyboard & pointer events strictly when active player armed controls
  useEffect(() => {
    if (!canControl || !controlsArmed) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.repeat) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      dispatchInput('input', { kind: 'keydown', code: e.code, pressed: true });
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      dispatchInput('input', { kind: 'keyup', code: e.code, pressed: false });
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!document.pointerLockElement) return;
      dispatchInput('mouse', { kind: 'mousemove', dx: e.movementX, dy: e.movementY });
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (!document.pointerLockElement) return;
      dispatchInput('mouse', { kind: 'mousedown', button: e.button, pressed: true });
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (!document.pointerLockElement) return;
      dispatchInput('mouse', { kind: 'mouseup', button: e.button, pressed: false });
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [canControl, controlsArmed, dispatchInput]);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen().catch(() => undefined);
    } else {
      await document.exitFullscreen().catch(() => undefined);
    }
  };

  const toggleControlCapture = () => {
    if (!canControl) return;
    const next = !controlsArmed;
    setControlsArmed(next);
    if (next && containerRef.current) {
      const viewportEl = containerRef.current.querySelector(`.${styles.viewport}`);
      if (viewportEl && 'requestPointerLock' in viewportEl) {
        try {
          (viewportEl as HTMLElement).requestPointerLock();
        } catch {
          // Pointer lock optional on some browsers
        }
      }
    } else if (!next && document.pointerLockElement) {
      document.exitPointerLock();
    }
  };

  const handleTouchHold = (code: string, pressed: boolean) => {
    dispatchInput('input', {
      kind: pressed ? 'keydown' : 'keyup',
      code,
      pressed,
    });
  };

  const toastClass =
    lastInteraction?.category === 'troll'
      ? styles.toastTroll
      : lastInteraction?.category === 'scare_sound'
        ? styles.toastSound
        : styles.toastSupport;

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

        {phase === 'connecting' && (
          <div className={styles.skeletonLayer}>
            <div className={styles.skeletonCenter}>
              <Loader2 size={24} className={styles.spinIcon} />
              <span>Conectando ao servidor WebRTC / WHEP...</span>
            </div>
          </div>
        )}

        {(phase === 'standby' || phase === 'idle') && (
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
                    : 'Canal WebRTC pronto para transmissão'}
                </h2>
                <p className={styles.standbySub}>{statusDetail}</p>
              </div>
              <button
                type="button"
                className={styles.reconnectBtn}
                onClick={() => void reconnect()}
              >
                <RefreshCw size={14} />
                <span>Reconectar WHEP</span>
              </button>
            </div>
          </div>
        )}

        <div className={styles.topOverlay}>
          <div className={styles.topLeftGroup}>
            <div className={styles.streamStatusStrip}>
              {canControl ? (
                <span className={styles.authControlTag}>
                  <ShieldCheck size={14} />
                  <span>JWT de 1º Lugar Autorizado</span>
                </span>
              ) : (
                <span className={styles.spectatorTag}>
                  <Eye size={14} />
                  <span>Modo Espectador</span>
                </span>
              )}
              <span aria-hidden="true">·</span>
              <span className="tabular">
                Canais: input ({dataChannelsReady.input ? 'ok' : 'ws'}) / mouse (
                {dataChannelsReady.mouse ? 'ok' : 'ws'})
              </span>
            </div>

            {showHud && (
              <div className={styles.hudPanel}>
                <div className={styles.hudMetric}>
                  <span className={styles.hudLabel}>Resolução</span>
                  <span className={styles.hudVal}>{metrics.resolution}</span>
                </div>
                <div className={styles.hudMetric}>
                  <span className={styles.hudLabel}>FPS</span>
                  <span className={styles.hudVal}>{metrics.fps || '60'}</span>
                </div>
                <div className={styles.hudMetric}>
                  <span className={styles.hudLabel}>Bitrate</span>
                  <span className={styles.hudVal}>
                    {metrics.bitrateKbps ? `${metrics.bitrateKbps} kbps` : 'Standby'}
                  </span>
                </div>
                <div className={styles.hudMetric}>
                  <span className={styles.hudLabel}>Latência RTT</span>
                  <span className={styles.hudVal}>
                    {metrics.rttMs ? `${metrics.rttMs} ms` : '--'}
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

      {canControl && showTouchPad && (
        <div className={styles.touchPadBar}>
          <div className={styles.touchGroup}>
            {['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((code) => (
              <button
                key={code}
                type="button"
                className={styles.touchKey}
                onPointerDown={() => handleTouchHold(code, true)}
                onPointerUp={() => handleTouchHold(code, false)}
                onPointerLeave={() => handleTouchHold(code, false)}
              >
                {code.replace('Key', '')}
              </button>
            ))}
          </div>
          <div className={styles.touchGroup}>
            <button
              type="button"
              className={styles.touchKey}
              onPointerDown={() => handleTouchHold('Space', true)}
              onPointerUp={() => handleTouchHold('Space', false)}
            >
              Freio / Pulo
            </button>
            <button
              type="button"
              className={styles.touchKey}
              onPointerDown={() => handleTouchHold('KeyE', true)}
              onPointerUp={() => handleTouchHold('KeyE', false)}
            >
              Ação (E)
            </button>
            <button
              type="button"
              className={styles.touchKey}
              onPointerDown={() => dispatchInput('mouse', { kind: 'mousedown', button: 0, pressed: true })}
              onPointerUp={() => dispatchInput('mouse', { kind: 'mouseup', button: 0, pressed: false })}
            >
              Disparar
            </button>
          </div>
        </div>
      )}

      <div className={styles.controlBar}>
        <div className={styles.barGroup}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Ativar áudio' : 'Silenciar áudio'}
          >
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            <span>{muted ? 'Mudo' : 'Áudio'}</span>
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
            className={`${styles.iconBtn} ${showHud ? styles.iconBtnCyan : ''}`}
            onClick={() => setShowHud((h) => !h)}
          >
            <Activity size={14} />
            <span>Telemetria</span>
          </button>
        </div>

        <div className={styles.barGroup}>
          {lastCommandLabel && canControl && (
            <span className={styles.inputEcho}>{lastCommandLabel}</span>
          )}

          {canControl ? (
            <>
              <button
                type="button"
                className={`${styles.iconBtn} ${controlsArmed ? styles.iconBtnActive : styles.iconBtnCyan}`}
                onClick={toggleControlCapture}
              >
                <MousePointer size={14} />
                <span>
                  {controlsArmed
                    ? pointerLocked
                      ? 'Controles Ativos (ESC solta)'
                      : 'Teclado Ativo'
                    : 'Capturar Teclado & Mouse'}
                </span>
              </button>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={() => setShowTouchPad((t) => !t)}
              >
                <Gamepad2 size={14} />
                <span>Touch</span>
              </button>
            </>
          ) : (
            <button type="button" className={styles.iconBtn} disabled>
              <Lock size={14} />
              <span>Controle restrito ao 1º da fila</span>
            </button>
          )}

          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => void toggleFullscreen()}
            aria-label="Alternar tela cheia"
          >
            {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            <span>{isFullscreen ? 'Sair' : 'Tela cheia'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
