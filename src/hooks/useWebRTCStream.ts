import { useCallback, useEffect, useRef, useState } from 'react';
import type { StreamMetricsSnapshot } from '../../shared/types';
import { WebCodecsRenderer } from '../utils/WebCodecsRenderer';
import { InputDataChannel } from '../utils/InputDataChannel';
import { isLatencyDebugEnabled, recordFrameRendered } from '../utils/latencyDebug';

const BACKEND_ORIGIN = 'https://trediogold.online';
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export type VideoPhase = 'idle' | 'connecting' | 'live' | 'standby';
export type InputPhase = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface ControlDiagnostics {
  connectionState: RTCPeerConnectionState | 'new';
  iceConnectionState: RTCIceConnectionState | 'new';
  iceGatheringState: RTCIceGatheringState | 'new';
  inputChannelState: RTCDataChannelState | 'closed';
  mouseChannelState: RTCDataChannelState | 'closed';
  iceServersCount: number;
  hasTurnServer: boolean;
  iceSource: 'api' | 'offer' | 'stun_fallback';
  sentCandidates: number;
  routeType: 'direct' | 'relay' | 'unknown';
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  selectedPairSummary: string | null;
  lastError: string | null;
  updatedAt: number;
}

export interface PipelineTelemetry {
  captureMs: number;
  maxCaptureMs: number;
  pipeMs: number;
  encodeMs: number;
  ffmpegSpeed: string | number;
  actualFps: number;
  rttMs: number;
  jitterMs: number;
  packetsLost: number;
  packetsReceived: number;
  packetLossPct: number;
  decodeMs: number;
  jitterBufferMs: number;
  maxJitterBufferMs: number;
  renderDelayMs: number;
  maxRenderDelayMs: number;
  workerProcessMs: number;
  canvasWaitMs: number;
  droppedFrames: number;
  inputToFrameMs: number;
  netHostEstimateMs: number;
  pongRttMs: number;
  inputRttMs: number;
  bridgeMs: number;
  dcMs: number;
  totalPipelineMs: number;
}

export type InputMessagePayload =
  | { type: 'keydown'; code: string }
  | { type: 'keyup'; code: string }
  | { type: 'mousedown'; button: 'left' | 'middle' | 'right' }
  | { type: 'mouseup'; button: 'left' | 'middle' | 'right' }
  | { type: 'gamepad_button'; button: string; pressed: boolean }
  | { type: 'gamepad_stick'; stick: 'left' | 'right'; x: number; y: number };

interface UseWebRTCStreamOptions {
  enabled: boolean;
  canControl: boolean;
  controlEnabled: boolean;
  physicalGamepadEnabled?: boolean;
  telemetryEnabled?: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
  onPhysicalInputVisual?: (
    event:
      | { kind: 'pad'; button: string; pressed: boolean }
      | { kind: 'stick'; stick: 'left' | 'right'; x: number; y: number }
  ) => void;
}

function forceReceiverZeroBuffer(receiver: RTCRtpReceiver | null | undefined): void {
  if (!receiver) return;
  const r = receiver as RTCRtpReceiver & {
    jitterBufferTarget?: number | null;
    playoutDelayHint?: number;
  };
  if ('playoutDelayHint' in r) {
    try {
      r.playoutDelayHint = 0;
    } catch {
      // ignore unsupported browser property
    }
  }
  if ('jitterBufferTarget' in r) {
    try {
      r.jitterBufferTarget = 0;
    } catch {
      // ignore unsupported browser property
    }
  }
}

function applyLowBufferHint(pc: RTCPeerConnection | null, extraReceiver?: RTCRtpReceiver): void {
  forceReceiverZeroBuffer(extraReceiver);
  if (!pc || typeof pc.getReceivers !== 'function') return;
  const receivers = pc.getReceivers();
  receivers.forEach((receiver) => {
    if (receiver.track?.kind === 'video') {
      forceReceiverZeroBuffer(receiver);
    }
  });
  receivers.forEach((receiver) => {
    if (receiver.track?.kind !== 'video') {
      forceReceiverZeroBuffer(receiver);
    }
  });
}

async function probeWhepEndpoint(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, { method: 'OPTIONS', signal: controller.signal });
    window.clearTimeout(timer);
    return res.ok || res.status === 204 || res.status === 405;
  } catch {
    window.clearTimeout(timer);
    return false;
  }
}

export function useWebRTCStream({
  enabled,
  canControl,
  controlEnabled,
  physicalGamepadEnabled = false,
  telemetryEnabled = false,
  videoRef,
  canvasRef,
  onPhysicalInputVisual,
}: UseWebRTCStreamOptions) {
  const [videoPhase, setVideoPhase] = useState<VideoPhase>('idle');
  const [inputPhase, setInputPhase] = useState<InputPhase>('disconnected');
  const [physicalGamepadCount, setPhysicalGamepadCount] = useState<number>(0);
  const [statusDetail, setStatusDetail] = useState<string>('Procurando sinal da transmissão...');

  const telemetryRef = useRef<PipelineTelemetry>({
    captureMs: 0,
    maxCaptureMs: 0,
    pipeMs: 0,
    encodeMs: 0,
    ffmpegSpeed: '--',
    actualFps: 0,
    rttMs: 0,
    jitterMs: 0,
    packetsLost: 0,
    packetsReceived: 0,
    packetLossPct: 0,
    decodeMs: 0,
    jitterBufferMs: 0,
    maxJitterBufferMs: 0,
    renderDelayMs: 0,
    maxRenderDelayMs: 0,
    workerProcessMs: 0,
    canvasWaitMs: 0,
    droppedFrames: 0,
    inputToFrameMs: 0,
    netHostEstimateMs: 0,
    pongRttMs: 0,
    inputRttMs: 0,
    bridgeMs: 0,
    dcMs: 0,
    totalPipelineMs: 0,
  });

  const controlDiagnosticsRef = useRef<ControlDiagnostics>({
    connectionState: 'new',
    iceConnectionState: 'new',
    iceGatheringState: 'new',
    inputChannelState: 'closed',
    mouseChannelState: 'closed',
    iceServersCount: 0,
    hasTurnServer: false,
    iceSource: 'stun_fallback',
    sentCandidates: 0,
    routeType: 'unknown',
    localCandidateType: null,
    remoteCandidateType: null,
    selectedPairSummary: null,
    lastError: null,
    updatedAt: 0,
  });

  const videoPeerRef = useRef<RTCPeerConnection | null>(null);
  const videoReconnectRef = useRef<number | null>(null);
  const rendererRef = useRef<WebCodecsRenderer | null>(null);
  const inputClientRef = useRef<InputDataChannel | null>(null);

  const prevDecodeRef = useRef({ time: 0, frames: 0 });
  const prevJbRef = useRef({ delay: 0, emitted: 0 });
  const prevPacketsRef = useRef({ lost: 0, received: 0, smoothedPct: 0 });

  const canSendInputRef = useRef(false);
  canSendInputRef.current = Boolean(enabled && canControl && controlEnabled);
  const telemetryEnabledRef = useRef(Boolean(telemetryEnabled));
  telemetryEnabledRef.current = Boolean(telemetryEnabled);

  const patchDiagnostics = useCallback((patch: Partial<ControlDiagnostics>) => {
    Object.assign(controlDiagnosticsRef.current, patch, { updatedAt: Date.now() });
  }, []);

  const physicalInputVisualRef = useRef(onPhysicalInputVisual);
  physicalInputVisualRef.current = onPhysicalInputVisual;

  const getInputClient = useCallback((): InputDataChannel => {
    if (!inputClientRef.current) {
      inputClientRef.current = new InputDataChannel({
        onPhaseChange: (phase) => {
          setInputPhase(phase);
        },
        onDiagnosticsChange: (patch) => {
          patchDiagnostics(patch);
        },
        onPhysicalGamepadConnectionChange: (count) => {
          setPhysicalGamepadCount(count);
        },
        onPhysicalInputVisual: (event) => {
          physicalInputVisualRef.current?.(event);
        },
        onTelemetryAck: (info) => {
          if (!telemetryEnabledRef.current) return;
          if (typeof info.pongRttMs === 'number') {
            telemetryRef.current.pongRttMs = info.pongRttMs;
          }
          if (typeof info.inputRttMs === 'number') {
            telemetryRef.current.inputRttMs = info.inputRttMs;
            telemetryRef.current.bridgeMs = info.bridgeMs ?? 0;
            telemetryRef.current.dcMs = info.dcMs ?? 0;
          }
        },
      });
    }
    return inputClientRef.current;
  }, [patchDiagnostics]);

  const releaseAll = useCallback(() => {
    inputClientRef.current?.releaseAll();
  }, []);

  const closeInputChannel = useCallback(() => {
    inputClientRef.current?.disconnect();
  }, []);

  const queueMouseDelta = useCallback((dx: number, dy: number) => {
    if (!canSendInputRef.current) return;
    inputClientRef.current?.addMouseDelta(dx, dy);
  }, []);

  const setKeyHeld = useCallback((code: string, pressed: boolean) => {
    if (!canSendInputRef.current) return;
    inputClientRef.current?.setKeyHeld(code, pressed);
  }, []);

  const setMouseBtnHeld = useCallback((button: 'left' | 'middle' | 'right', pressed: boolean) => {
    if (!canSendInputRef.current) return;
    inputClientRef.current?.setMouseButtonHeld(button, pressed);
  }, []);

  const setPadButton = useCallback((buttonName: string, pressed: boolean) => {
    if (!buttonName || !canSendInputRef.current) return;
    inputClientRef.current?.setPadButton(buttonName, pressed);
  }, []);

  const sendStick = useCallback((stick: 'left' | 'right', x: number, y: number) => {
    if (!canSendInputRef.current) return;
    inputClientRef.current?.setStick(stick, x, y);
  }, []);

  const connectInputPeer = useCallback(async () => {
    if (!canSendInputRef.current) return;
    await getInputClient().connect();
  }, [getInputClient]);

  const startVideo = useCallback(async () => {
    if (!enabled) return;

    if (rendererRef.current) {
      rendererRef.current.destroy();
      rendererRef.current = null;
    }
    if (videoPeerRef.current) {
      videoPeerRef.current.onconnectionstatechange = null;
      videoPeerRef.current.close();
      videoPeerRef.current = null;
    }
    if (videoReconnectRef.current) {
      window.clearTimeout(videoReconnectRef.current);
      videoReconnectRef.current = null;
    }

    setVideoPhase('connecting');
    setStatusDetail('Procurando conexão com o servidor de streaming...');

    let targetWhepUrl = '/cs2/whep';
    const proxyReachable = await probeWhepEndpoint('/cs2/whep');
    if (!proxyReachable) {
      const directUrl = `${BACKEND_ORIGIN}/cs2/whep`;
      const directReachable = await probeWhepEndpoint(directUrl);
      if (directReachable) {
        targetWhepUrl = directUrl;
      } else {
        setVideoPhase('standby');
        setStatusDetail('Procurando sinal da transmissão... Reconectando automaticamente.');
        videoReconnectRef.current = window.setTimeout(() => void startVideo(), 4000);
        return;
      }
    }

    const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS, iceTransportPolicy: 'all' });
    videoPeerRef.current = peer;
    prevDecodeRef.current = { time: 0, frames: 0 };
    prevJbRef.current = { delay: 0, emitted: 0 };
    prevPacketsRef.current = { lost: 0, received: 0, smoothedPct: 0 };

    const videoTransceiver = peer.addTransceiver('video', { direction: 'recvonly' });
    const audioTransceiver = peer.addTransceiver('audio', { direction: 'recvonly' });
    forceReceiverZeroBuffer(videoTransceiver.receiver);
    forceReceiverZeroBuffer(audioTransceiver.receiver);
    applyLowBufferHint(peer);

    const stream = new MediaStream();
    const renderer = new WebCodecsRenderer({
      onRenderDelayMs: (delayMs) => {
        if (!telemetryEnabledRef.current) return;
        telemetryRef.current.renderDelayMs = delayMs;
        telemetryRef.current.maxRenderDelayMs = Math.max(
          telemetryRef.current.maxRenderDelayMs,
          delayMs
        );
      },
      onFrameMetrics: (metrics) => {
        const shouldTrack = telemetryEnabledRef.current || isLatencyDebugEnabled();
        if (!shouldTrack) return;
        const summary = recordFrameRendered(metrics);
        telemetryRef.current.workerProcessMs = metrics.workerProcessMs;
        telemetryRef.current.canvasWaitMs = metrics.canvasWaitMs;
        telemetryRef.current.renderDelayMs = metrics.renderTotalMs;
        telemetryRef.current.maxRenderDelayMs = Math.max(
          telemetryRef.current.maxRenderDelayMs,
          metrics.renderTotalMs
        );
        telemetryRef.current.droppedFrames = summary.droppedTotal;
        telemetryRef.current.inputToFrameMs = summary.inputToFrameMs;
        telemetryRef.current.netHostEstimateMs = summary.estimatedNetworkHostMs;
      },
    });
    rendererRef.current = renderer;

    peer.ontrack = (event) => {
      applyLowBufferHint(peer, event.receiver);

      const targetStream = event.streams && event.streams[0] ? event.streams[0] : stream;
      if (!event.streams || !event.streams[0]) {
        if (!stream.getTracks().includes(event.track)) {
          stream.addTrack(event.track);
        }
      }

      if (rendererRef.current === renderer) {
        renderer.attachMediaStream(
          targetStream,
          canvasRef?.current ?? null,
          videoRef.current
        );
      }

      setVideoPhase('live');
      setStatusDetail('Transmissão WebRTC conectada');
    };

    peer.onconnectionstatechange = () => {
      if (videoPeerRef.current !== peer) return;
      if (peer.connectionState === 'connected') {
        applyLowBufferHint(peer);
        setVideoPhase('live');
        setStatusDetail('Transmissão WebRTC conectada');
      } else if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') {
        setVideoPhase('standby');
        setStatusDetail('Conexão oscilou — procurando servidor automaticamente...');
        if (videoReconnectRef.current) window.clearTimeout(videoReconnectRef.current);
        videoReconnectRef.current = window.setTimeout(() => void startVideo(), 2000);
      }
    };

    peer.oniceconnectionstatechange = () => {
      if (videoPeerRef.current !== peer) return;
      if (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed') {
        applyLowBufferHint(peer);
      }
    };

    try {
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);

      if (peer.iceGatheringState !== 'complete') {
        await new Promise<void>((resolve) => {
          const timeout = window.setTimeout(resolve, 5000);
          peer.addEventListener('icegatheringstatechange', () => {
            if (peer.iceGatheringState === 'complete') {
              window.clearTimeout(timeout);
              resolve();
            }
          });
        });
      }

      const response = await fetch(targetWhepUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp' },
        body: peer.localDescription?.sdp || '',
      });
      if (!response.ok) throw new Error(`WHEP ${response.status}`);

      const answerSdp = await response.text();
      await peer.setRemoteDescription({ type: 'answer', sdp: answerSdp });
      applyLowBufferHint(peer);
    } catch {
      if (rendererRef.current === renderer) {
        renderer.destroy();
        rendererRef.current = null;
      }
      peer.close();
      if (videoPeerRef.current === peer) {
        videoPeerRef.current = null;
      }
      setVideoPhase('standby');
      setStatusDetail('Aguardando retorno da transmissão... Reconectando automaticamente.');
      videoReconnectRef.current = window.setTimeout(() => void startVideo(), 4000);
    }
  }, [canvasRef, enabled, videoRef]);

  // Manage video peer lifecycle
  useEffect(() => {
    if (!enabled) return;
    void startVideo();
    return () => {
      if (videoReconnectRef.current) window.clearTimeout(videoReconnectRef.current);
      if (rendererRef.current) {
        rendererRef.current.destroy();
        rendererRef.current = null;
      }
      if (videoPeerRef.current) {
        videoPeerRef.current.close();
        videoPeerRef.current = null;
      }
    };
  }, [enabled, startVideo]);

  // Manage input peer lifecycle strictly gated by canControl && controlEnabled
  useEffect(() => {
    if (enabled && canControl && controlEnabled) {
      void connectInputPeer();
    } else {
      releaseAll();
      closeInputChannel();
    }
    return () => {
      releaseAll();
      closeInputChannel();
    };
  }, [enabled, canControl, controlEnabled, getInputClient, connectInputPeer, releaseAll, closeInputChannel]);

  // Toggle physical Gamepad API polling independently so switching PC/Celular/DualSense preserves the UDP DataChannel
  useEffect(() => {
    if (enabled && canControl && controlEnabled) {
      getInputClient().setPhysicalGamepadEnabled(Boolean(physicalGamepadEnabled));
    } else {
      inputClientRef.current?.setPhysicalGamepadEnabled(false);
    }
  }, [enabled, canControl, controlEnabled, physicalGamepadEnabled, getInputClient]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!enabled || !telemetryEnabled || !videoEl || !('requestVideoFrameCallback' in videoEl)) return;
    let active = true;
    let cbId = 0;
    let sampleTimer = 0;

    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
      if (!active) return;
      if (metadata.expectedDisplayTime && metadata.presentationTime) {
        const diff = Math.max(0, metadata.expectedDisplayTime - metadata.presentationTime);
        telemetryRef.current.renderDelayMs = diff;
        telemetryRef.current.maxRenderDelayMs = Math.max(
          telemetryRef.current.maxRenderDelayMs,
          diff
        );
      }
      // Sample four frames per second instead of scheduling JS for every frame.
      sampleTimer = window.setTimeout(() => {
        if (active && !document.hidden) cbId = videoEl.requestVideoFrameCallback(onFrame);
      }, 250);
    };

    const resume = () => {
      window.clearTimeout(sampleTimer);
      videoEl.cancelVideoFrameCallback(cbId);
      if (!document.hidden) cbId = videoEl.requestVideoFrameCallback(onFrame);
    };
    document.addEventListener('visibilitychange', resume);
    cbId = videoEl.requestVideoFrameCallback(onFrame);
    return () => {
      active = false;
      window.clearTimeout(sampleTimer);
      document.removeEventListener('visibilitychange', resume);
      if ('cancelVideoFrameCallback' in videoEl && cbId) {
        videoEl.cancelVideoFrameCallback(cbId);
      }
    };
  }, [enabled, telemetryEnabled, videoRef]);

  useEffect(() => {
    if (!enabled || !telemetryEnabled) return;
    let active = true;
    let metricsPending = false;
    let statsPending = false;
    const metricsAbort = new AbortController();

    const metricsTimer = window.setInterval(async () => {
      if (document.hidden || metricsPending) return;
      metricsPending = true;
      try {
        const res = await fetch('/api/metrics', { signal: metricsAbort.signal });
        if (!res.ok) return;
        const m = (await res.json()) as StreamMetricsSnapshot;
        if (!active) return;
        telemetryRef.current.captureMs = m.captureMs ?? 0;
        telemetryRef.current.maxCaptureMs = m.maxCaptureMs ?? 0;
        telemetryRef.current.pipeMs = m.pipeWriteMs ?? 0;
        telemetryRef.current.encodeMs = m.estEncodeMs ?? 0;
        telemetryRef.current.ffmpegSpeed = m.ffmpegSpeed ?? '--';
        telemetryRef.current.actualFps = m.actualFps ?? 0;
      } catch {
        // ignore transient metrics error
      } finally {
        metricsPending = false;
      }
    }, 2000);

    const pingTimer = window.setInterval(() => {
      if (document.hidden) return;
      inputClientRef.current?.sendTelemetryPing();
    }, 1000);

    const statsTimer = window.setInterval(async () => {
      if (document.hidden || statsPending) return;
      if (inputClientRef.current) {
        void inputClientRef.current.inspectSelectedCandidatePair();
      }
      const pc = videoPeerRef.current;
      if (!pc) return;
      applyLowBufferHint(pc);
      statsPending = true;
      try {
        const stats = await pc.getStats();
        if (!active || videoPeerRef.current !== pc) return;
        let nextRtt = telemetryRef.current.rttMs;
        let nextJitter = telemetryRef.current.jitterMs;
        let nextLost = telemetryRef.current.packetsLost;
        let nextReceived = telemetryRef.current.packetsReceived;
        let nextDecode = telemetryRef.current.decodeMs;
        let nextJb = telemetryRef.current.jitterBufferMs;
        let nextMaxJb = telemetryRef.current.maxJitterBufferMs;

        stats.forEach((report) => {
          if (
            report.type === 'candidate-pair' &&
            report.state === 'succeeded' &&
            report.currentRoundTripTime != null
          ) {
            nextRtt = report.currentRoundTripTime * 1000;
          }
          if (report.type === 'inbound-rtp' && report.kind === 'video') {
            nextJitter = (report.jitter || 0) * 1000;
            nextLost = report.packetsLost || 0;
            nextReceived = report.packetsReceived || 0;

            if (report.framesDecoded > prevDecodeRef.current.frames) {
              const dTime = report.totalDecodeTime - prevDecodeRef.current.time;
              const dFrames = report.framesDecoded - prevDecodeRef.current.frames;
              nextDecode = (dTime / dFrames) * 1000;
              prevDecodeRef.current = {
                time: report.totalDecodeTime,
                frames: report.framesDecoded,
              };
            }

            if (report.jitterBufferEmittedCount > prevJbRef.current.emitted) {
              const dJb = report.jitterBufferDelay - prevJbRef.current.delay;
              const dEmitted = report.jitterBufferEmittedCount - prevJbRef.current.emitted;
              nextJb = (dJb / dEmitted) * 1000;
              nextMaxJb = Math.max(nextMaxJb, nextJb);
              prevJbRef.current = {
                delay: report.jitterBufferDelay,
                emitted: report.jitterBufferEmittedCount,
              };
            }
          }
        });

        const dLost = Math.max(0, nextLost - prevPacketsRef.current.lost);
        const dRecv = Math.max(0, nextReceived - prevPacketsRef.current.received);
        const intervalTotal = dLost + dRecv;
        const instantLoss = intervalTotal > 0 ? (dLost / intervalTotal) * 100 : 0;
        const smoothedLoss =
          instantLoss > 0
            ? Math.min(100, prevPacketsRef.current.smoothedPct * 0.4 + instantLoss * 0.6)
            : prevPacketsRef.current.smoothedPct * 0.65;

        prevPacketsRef.current = {
          lost: nextLost,
          received: nextReceived,
          smoothedPct: smoothedLoss < 0.08 ? 0 : smoothedLoss,
        };

        const totalPipeline =
          telemetryRef.current.captureMs +
          telemetryRef.current.pipeMs +
          telemetryRef.current.encodeMs +
          nextRtt / 2 +
          nextDecode +
          nextJb +
          telemetryRef.current.renderDelayMs;

        telemetryRef.current.rttMs = nextRtt;
        telemetryRef.current.jitterMs = nextJitter;
        telemetryRef.current.packetsLost = nextLost;
        telemetryRef.current.packetsReceived = nextReceived;
        telemetryRef.current.packetLossPct = Number(prevPacketsRef.current.smoothedPct.toFixed(1));
        telemetryRef.current.decodeMs = nextDecode;
        telemetryRef.current.jitterBufferMs = nextJb;
        telemetryRef.current.maxJitterBufferMs = nextMaxJb;
        telemetryRef.current.totalPipelineMs = totalPipeline;
      } catch {
        // ignore stats error
      } finally {
        statsPending = false;
      }
    }, 1000);

    return () => {
      active = false;
      metricsAbort.abort();
      window.clearInterval(metricsTimer);
      window.clearInterval(pingTimer);
      window.clearInterval(statsTimer);
    };
  }, [enabled, telemetryEnabled]);

  return {
    videoPhase,
    inputPhase,
    physicalGamepadCount,
    telemetryRef,
    controlDiagnosticsRef,
    statusDetail,
    reconnectVideo: startVideo,
    connectInputPeer,
    closeInputChannel,
    queueMouseDelta,
    setKeyHeld,
    setMouseBtnHeld,
    setPadButton,
    sendStick,
    releaseAll,
  };
}
