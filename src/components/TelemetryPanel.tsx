import type { ControlDiagnostics, PipelineTelemetry } from '../hooks/useWebRTCStream';
import styles from './TelemetryPanel.module.css';

interface TelemetryPanelProps {
  telemetry: PipelineTelemetry;
  controlDiagnostics: ControlDiagnostics;
}

export function TelemetryPanel({ telemetry, controlDiagnostics }: TelemetryPanelProps) {
  const totalPkts = telemetry.packetsReceived + telemetry.packetsLost;
  const cumulativeLossPct =
    totalPkts > 0 ? ((telemetry.packetsLost / totalPkts) * 100).toFixed(2) : '0.00';
  const hasPacketLossAlert = (telemetry.packetLossPct || 0) >= 1.5;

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

  return (
    <div className={styles.hudPanel} aria-label="Painel de telemetria detalhada">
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
          {controlDiagnostics.connectionState} / {controlDiagnostics.iceConnectionState} (
          {controlDiagnostics.iceGatheringState})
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
  );
}
