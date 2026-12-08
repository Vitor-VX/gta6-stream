import { memo, useEffect, useRef, type RefObject } from 'react';
import { AlertTriangle, Gauge, Wifi } from 'lucide-react';
import type { ControlDiagnostics, PipelineTelemetry } from '../hooks/useWebRTCStream';
import styles from './TelemetryPanel.module.css';

interface TelemetryPanelProps {
  telemetryRef: RefObject<PipelineTelemetry>;
  controlDiagnosticsRef: RefObject<ControlDiagnostics>;
}

export const TelemetryPanel = memo(function TelemetryPanel({
  telemetryRef,
  controlDiagnosticsRef, 
}: TelemetryPanelProps) {
  const captureRef = useRef<HTMLSpanElement | null>(null);
  const pipeRef = useRef<HTMLSpanElement | null>(null);
  const rttRef = useRef<HTMLSpanElement | null>(null);
  const lossDecodeRef = useRef<HTMLSpanElement | null>(null);
  const jbRef = useRef<HTMLSpanElement | null>(null);
  const renderDelayRef = useRef<HTMLSpanElement | null>(null);
  const inputFrameRef = useRef<HTMLSpanElement | null>(null);
  const pongAckRef = useRef<HTMLSpanElement | null>(null);
  const totalRef = useRef<HTMLSpanElement | null>(null);
  const peerIceRef = useRef<HTMLSpanElement | null>(null);
  const channelsRef = useRef<HTMLSpanElement | null>(null);
  const routeRef = useRef<HTMLSpanElement | null>(null);
  const lastErrRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const syncDom = () => {
      const t = telemetryRef.current;
      const d = controlDiagnosticsRef.current;
      if (!t || !d) return;

      const totalPkts = t.packetsReceived + t.packetsLost;
      const cumulativeLossPct =
        totalPkts > 0 ? ((t.packetsLost / totalPkts) * 100).toFixed(2) : '0.00';
      const hasPacketLossAlert = (t.packetLossPct || 0) >= 1.5;

      const controlPeerHealthy =
        d.connectionState === 'connected' &&
        (d.iceConnectionState === 'connected' || d.iceConnectionState === 'completed');
      const controlPeerFailed =
        d.connectionState === 'failed' ||
        d.iceConnectionState === 'failed' ||
        d.iceConnectionState === 'disconnected';
      const controlChannelsOpen = d.inputChannelState === 'open';

      if (captureRef.current) {
        captureRef.current.textContent = `${t.captureMs.toFixed(2)} ms (pico ${t.maxCaptureMs}ms)`;
      }
      if (pipeRef.current) {
        pipeRef.current.textContent = `${t.pipeMs.toFixed(1)} / ~${t.encodeMs.toFixed(1)} ms (${t.actualFps} fps)`;
      }
      if (rttRef.current) {
        rttRef.current.textContent = `${t.rttMs.toFixed(1)} ms · ${t.jitterMs.toFixed(2)} ms`;
      }
      if (lossDecodeRef.current) {
        lossDecodeRef.current.textContent = `${t.packetsLost} (${cumulativeLossPct}%) · ${t.decodeMs.toFixed(2)} ms`;
        lossDecodeRef.current.style.color = hasPacketLossAlert ? 'var(--accent-red)' : '';
      }
      if (jbRef.current) {
        jbRef.current.textContent = `${t.jitterBufferMs.toFixed(1)} ms (pico ${t.maxJitterBufferMs.toFixed(1)}ms)`;
      }
      if (renderDelayRef.current) {
        renderDelayRef.current.textContent = `${t.renderDelayMs.toFixed(1)} ms (W ${t.workerProcessMs.toFixed(1)} · C ${t.canvasWaitMs.toFixed(1)} · drop ${t.droppedFrames})`;
      }
      if (inputFrameRef.current) {
        inputFrameRef.current.textContent =
          t.inputToFrameMs > 0
            ? `${t.inputToFrameMs.toFixed(1)} ms (rede/host ~${t.netHostEstimateMs.toFixed(1)})`
            : 'aguardando comando';
      }
      if (pongAckRef.current) {
        pongAckRef.current.textContent = `${t.pongRttMs.toFixed(1)} / ${t.inputRttMs.toFixed(1)} ms`;
      }
      if (totalRef.current) {
        totalRef.current.textContent = `~${t.totalPipelineMs.toFixed(1)} ms`;
      }
      if (peerIceRef.current) {
        peerIceRef.current.textContent = `${d.connectionState} / ${d.iceConnectionState} (${d.iceGatheringState})`;
        peerIceRef.current.style.color = controlPeerHealthy
          ? 'var(--accent-green)'
          : controlPeerFailed
            ? 'var(--accent-red)'
            : 'var(--accent-gold)';
      }
      if (channelsRef.current) {
        channelsRef.current.textContent = `UDP ${d.inputChannelState}`;
        channelsRef.current.style.color = controlChannelsOpen
          ? 'var(--accent-green)'
          : d.lastError
            ? 'var(--accent-red)'
            : 'var(--accent-gold)';
      }
      if (routeRef.current) {
        const prefix =
          d.routeType === 'direct' ? 'DIRETO' : d.routeType === 'relay' ? 'RELAY' : 'NEGOCIANDO';
        const suffix = d.selectedPairSummary
          ? ` · ${d.selectedPairSummary}`
          : ` · ${d.sentCandidates} env.`;
        routeRef.current.textContent = `${prefix}${suffix}`;
        routeRef.current.style.color =
          d.routeType === 'direct'
            ? 'var(--accent-green)'
            : d.routeType === 'relay'
              ? 'var(--accent-gold)'
              : '';
      }
      if (lastErrRef.current) {
        lastErrRef.current.textContent = d.lastError || 'Sem erros';
        lastErrRef.current.style.color = d.lastError ? 'var(--accent-red)' : '';
      }
    };

    syncDom();
    const timer = window.setInterval(syncDom, 1000);
    return () => window.clearInterval(timer);
  }, [telemetryRef, controlDiagnosticsRef]);

  return (
    <div className={styles.hudPanel} aria-label="Painel de telemetria detalhada">
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Capture WGC</span>
        <span ref={captureRef} className={styles.hudVal}>
          0.00 ms (pico 0ms)
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Pipe / Encode</span>
        <span ref={pipeRef} className={styles.hudVal}>
          0.0 / ~0.0 ms (0 fps)
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Rede RTT / Jitter</span>
        <span ref={rttRef} className={styles.hudVal}>
          0.0 ms · 0.00 ms
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Perda / Decode</span>
        <span ref={lossDecodeRef} className={styles.hudVal}>
          0 (0.00%) · 0.00 ms
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>JitterBuffer</span>
        <span ref={jbRef} className={styles.hudVal}>
          0.0 ms (pico 0.0ms)
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Render Browser (W/C/Drop)</span>
        <span ref={renderDelayRef} className={styles.hudVal}>
          0.0 ms (W 0.0 · C 0.0 · drop 0)
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Input → Vídeo (E2E)</span>
        <span ref={inputFrameRef} className={styles.hudVal}>
          aguardando comando
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Pong / Input ACK</span>
        <span ref={pongAckRef} className={styles.hudVal}>
          0.0 / 0.0 ms
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Latência Total</span>
        <span ref={totalRef} className={styles.hudVal} style={{ color: 'var(--accent-gold)' }}>
          ~0.0 ms
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Controle Peer / ICE</span>
        <span ref={peerIceRef} className={styles.hudVal}>
          new / new (new)
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Canal Input (UDP)</span>
        <span ref={channelsRef} className={styles.hudVal}>
          UDP closed
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Rota ICE / Candidatos</span>
        <span ref={routeRef} className={styles.hudVal}>
          NEGOCIANDO · 0 env.
        </span>
      </div>
      <div className={styles.hudMetric}>
        <span className={styles.hudLabel}>Último erro Controle</span>
        <span ref={lastErrRef} className={styles.hudVal}>
          Sem erros
        </span>
      </div>
    </div>
  );
});

interface LivePerfStripProps {
  telemetryRef: RefObject<PipelineTelemetry>;
}

export const LivePerfStrip = memo(function LivePerfStrip({ telemetryRef }: LivePerfStripProps) {
  const fpsItemRef = useRef<HTMLSpanElement | null>(null);
  const fpsTextRef = useRef<HTMLSpanElement | null>(null);
  const pingItemRef = useRef<HTMLSpanElement | null>(null);
  const pingTextRef = useRef<HTMLSpanElement | null>(null);
  const lossWrapRef = useRef<HTMLSpanElement | null>(null);
  const lossTextRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const syncPerf = () => {
      const t = telemetryRef.current;
      if (!t) return;

      const fps = Math.round(t.actualFps || 0);
      const ping = Math.round(t.inputRttMs || t.pongRttMs || t.rttMs || 0);
      const loss = t.packetLossPct || 0;

      if (fpsTextRef.current) {
        fpsTextRef.current.textContent = fps > 0 ? `${fps} FPS` : '-- FPS';
      }
      if (fpsItemRef.current) {
        fpsItemRef.current.style.color =
          fps <= 0
            ? 'var(--text-secondary)'
            : fps >= 50
              ? 'var(--accent-green)'
              : fps >= 28
                ? 'var(--accent-gold)'
                : 'var(--accent-red)';
      }

      if (pingTextRef.current) {
        pingTextRef.current.textContent = ping > 0 ? `${ping} ms` : '-- ms';
      }
      if (pingItemRef.current) {
        pingItemRef.current.style.color =
          ping <= 0
            ? 'var(--text-secondary)'
            : ping <= 65
              ? 'var(--accent-green)'
              : ping <= 140
                ? 'var(--accent-gold)'
                : 'var(--accent-red)';
      }

      if (lossWrapRef.current && lossTextRef.current) {
        if (loss >= 1.5) {
          lossWrapRef.current.style.display = 'inline-flex';
          lossTextRef.current.textContent = `Perda ${loss.toFixed(1)}%`;
        } else {
          lossWrapRef.current.style.display = 'none';
        }
      }
    };

    syncPerf();
    const timer = window.setInterval(syncPerf, 1000);
    return () => window.clearInterval(timer);
  }, [telemetryRef]);

  return (
    <div className={styles.perfStrip} aria-label="Indicadores de FPS, Ping e Perda de Pacotes">
      <span ref={fpsItemRef} className={styles.perfItem} style={{ color: 'var(--text-secondary)' }}>
        <Gauge size={13} />
        <span ref={fpsTextRef}>-- FPS</span>
      </span>
      <span className={styles.perfDivider} aria-hidden="true" />
      <span ref={pingItemRef} className={styles.perfItem} style={{ color: 'var(--text-secondary)' }}>
        <Wifi size={13} />
        <span ref={pingTextRef}>-- ms</span>
      </span>
      <span
        ref={lossWrapRef}
        className={styles.perfItem}
        style={{ display: 'none', color: 'var(--accent-red)' }}
      >
        <span className={styles.perfDivider} aria-hidden="true" />
        <AlertTriangle size={13} />
        <span ref={lossTextRef}>Perda 0.0%</span>
      </span>
    </div>
  );
});

interface ControlDiagBadgeProps {
  controlDiagnosticsRef: RefObject<ControlDiagnostics>;
}

export const ControlDiagBadge = memo(function ControlDiagBadge({
  controlDiagnosticsRef,
}: ControlDiagBadgeProps) {
  const dotRef = useRef<HTMLSpanElement | null>(null);
  const labelRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const syncDiag = () => {
      const d = controlDiagnosticsRef.current;
      if (!d) return;

      const peerHealthy =
        d.connectionState === 'connected' &&
        (d.iceConnectionState === 'connected' || d.iceConnectionState === 'completed');
      const peerFailed =
        d.connectionState === 'failed' ||
        d.iceConnectionState === 'failed' ||
        d.iceConnectionState === 'disconnected';
      const channelsOpen = d.inputChannelState === 'open';

      if (dotRef.current) {
        dotRef.current.style.backgroundColor =
          peerHealthy && channelsOpen
            ? 'var(--accent-green)'
            : peerFailed || d.lastError
              ? 'var(--accent-red)'
              : 'var(--accent-gold)';
      }

      if (labelRef.current) {
        labelRef.current.textContent =
          d.routeType === 'direct'
            ? `Direto (${d.localCandidateType || 'host'}) · ICE ${d.iceConnectionState}`
            : d.routeType === 'relay'
              ? `TURN Relay · ICE ${d.iceConnectionState}`
              : `Peer ${d.connectionState} · ICE ${d.iceConnectionState} · ${d.sentCandidates}c`;
      }
    };

    syncDiag();
    const timer = window.setInterval(syncDiag, 1000);
    return () => window.clearInterval(timer);
  }, [controlDiagnosticsRef]);

  return (
    <span className={styles.diagWrap}>
      <span ref={dotRef} className={styles.diagDot} />
      <span ref={labelRef}>Peer new · ICE new · 0c</span>
    </span>
  );
});
