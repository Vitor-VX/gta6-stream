import { useCallback, useEffect, useRef, useState } from 'react';
import type { StreamMetricsSnapshot } from '../../shared/types';
import {
  createControlPeerConnection,
  fetchControlIceServersWithSource,
  getControlToken,
  getUserToken,
  hasTurnIceServer,
  normalizeIceServers,
  sendControlIceCandidate,
} from '../utils/api';
import { WebCodecsRenderer } from '../utils/WebCodecsRenderer';
import {
  getCurrentDynamicDelay,
  InputBufferSync,
  subscribeWsPongRtt,
} from '../utils/InputBufferSync';

const BACKEND_ORIGIN = 'https://trediogold.online';
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

const MOUSE_PKT_DELTA = 1;
const MOUSE_PKT_DELTA_TS = 6;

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

type BufferedInputEvent =
  | { kind: 'mouse'; dx: number; dy: number }
  | { kind: 'raw'; message: InputMessagePayload };

interface UseWebRTCStreamOptions {
  enabled: boolean;
  canControl: boolean;
  controlEnabled: boolean;
  telemetryEnabled?: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
}

function sanitizeSdp(sdp: string): string {
  return (
    sdp
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => !line.trim().startsWith('a=max-message-size:'))
      .join('\n')
      .trim() + '\n'
  );
}

function decodeChannelData(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return String(data);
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
  telemetryEnabled = false,
  videoRef,
  canvasRef,
}: UseWebRTCStreamOptions) {
  const [videoPhase, setVideoPhase] = useState<VideoPhase>('idle');
  const [inputPhase, setInputPhase] = useState<InputPhase>('disconnected');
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
  const inputPeerRef = useRef<RTCPeerConnection | null>(null);
  const inputChannelRef = useRef<RTCDataChannel | null>(null);
  const mouseChannelRef = useRef<RTCDataChannel | null>(null);
  const inputConnectingRef = useRef(false);
  const inputConnectSeqRef = useRef(0);
  const inputReconnectRef = useRef<number | null>(null);
  const disconnectGraceTimerRef = useRef<number | null>(null);
  const connectingWatchdogTimerRef = useRef<number | null>(null);
  const lastOfferAtRef = useRef(0);
  const consecutiveFailuresRef = useRef(0);
  const lastLoggedRouteRef = useRef<string | null>(null);
  const offerIceServersCacheRef = useRef<RTCIceServer[]>([]);

  const pendingQueueRef = useRef<string[]>([]);
  const heldKeysRef = useRef<Set<string>>(new Set());
  const heldButtonsRef = useRef<Set<'left' | 'middle' | 'right'>>(new Set());
  const heldPadButtonsRef = useRef<Set<string>>(new Set());

  const mousePktCountRef = useRef(0);
  const pendingMouseDxRef = useRef(0);
  const pendingMouseDyRef = useRef(0);
  const mouseBufRef = useRef(new DataView(new ArrayBuffer(13)));
  const inputBufferSyncRef = useRef<InputBufferSync<BufferedInputEvent> | null>(null);

  const prevDecodeRef = useRef({ time: 0, frames: 0 });
  const prevJbRef = useRef({ delay: 0, emitted: 0 });
  const prevPacketsRef = useRef({ lost: 0, received: 0, smoothedPct: 0 });

  const canSendInputRef = useRef(false);
  canSendInputRef.current = Boolean(enabled && canControl && controlEnabled);
  const telemetryEnabledRef = useRef(Boolean(telemetryEnabled));
  telemetryEnabledRef.current = Boolean(telemetryEnabled);

  const handleChannelMessage = useCallback((ev: MessageEvent) => {
    if (!telemetryEnabledRef.current) return;
    try {
      const raw = decodeChannelData(ev.data);
      const msg = JSON.parse(raw) as Record<string, unknown>;
      const refTs =
        typeof msg.clientTs === 'number'
          ? msg.clientTs
          : typeof msg.ts === 'number'
            ? msg.ts
            : null;
      if (refTs === null) return;

      const rtt = performance.now() - refTs;
      if (msg.type === 'pong') {
        telemetryRef.current.pongRttMs = rtt;
      } else if (msg.type === 'input_ack') {
        telemetryRef.current.inputRttMs = rtt;
        telemetryRef.current.bridgeMs = Number(msg.bridgeMs ?? 0);
        telemetryRef.current.dcMs = Number(msg.dcMs ?? msg.wsMs ?? 0);
      }
    } catch {
      // ignore non-telemetry packets
    }
  }, []);

  const releaseAll = useCallback(() => {
    inputBufferSyncRef.current?.clear();
    pendingMouseDxRef.current = 0;
    pendingMouseDyRef.current = 0;

    const dc = inputChannelRef.current;
    if (dc && dc.readyState === 'open') {
      for (const code of heldKeysRef.current) {
        try {
          dc.send(JSON.stringify({ type: 'keyup', code }));
        } catch {
          // ignore
        }
      }
      for (const button of heldButtonsRef.current) {
        try {
          dc.send(JSON.stringify({ type: 'mouseup', button }));
        } catch {
          // ignore
        }
      }
      for (const padBtn of heldPadButtonsRef.current) {
        try {
          dc.send(JSON.stringify({ type: 'gamepad_button', button: padBtn, pressed: false }));
        } catch {
          // ignore
        }
      }
    }
    heldKeysRef.current.clear();
    heldButtonsRef.current.clear();
    heldPadButtonsRef.current.clear();
  }, []);

  const patchDiagnostics = useCallback((patch: Partial<ControlDiagnostics>) => {
    Object.assign(controlDiagnosticsRef.current, patch, { updatedAt: Date.now() });
  }, []);

  const inspectSelectedCandidatePair = useCallback(
    async (pc: RTCPeerConnection | null) => {
      if (!pc || pc.connectionState === 'closed') return;
      try {
        const stats = await pc.getStats();
        let selectedPairId: string | null = null;
        interface CandidatePairStats {
          localCandidateId?: string;
          remoteCandidateId?: string;
          state?: string;
          nominated?: boolean;
          currentRoundTripTime?: number;
        }
        let selectedPair: CandidatePairStats | null = null;

        const candidates = new Map<
          string,
          { candidateType?: string; protocol?: string; address?: string; ip?: string }
        >();

        for (const report of stats.values()) {
          const rec = report as unknown as Record<string, unknown>;
          if (report.type === 'transport' && typeof rec.selectedCandidatePairId === 'string') {
            selectedPairId = rec.selectedCandidatePairId;
          }
          if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
            candidates.set(report.id, {
              candidateType: typeof rec.candidateType === 'string' ? rec.candidateType : undefined,
              protocol: typeof rec.protocol === 'string' ? rec.protocol : undefined,
              address: typeof rec.address === 'string' ? rec.address : undefined,
              ip: typeof rec.ip === 'string' ? rec.ip : undefined,
            });
          }
        }

        for (const report of stats.values()) {
          if (report.type !== 'candidate-pair') continue;
          const pair = report as unknown as CandidatePairStats;
          if (selectedPairId && report.id === selectedPairId) {
            selectedPair = pair;
            break;
          }
          if (!selectedPair && pair.nominated && pair.state === 'succeeded') {
            selectedPair = pair;
          } else if (!selectedPair && pair.state === 'succeeded') {
            selectedPair = pair;
          }
        }

        if (!selectedPair || inputPeerRef.current !== pc) return;

        const localCand = selectedPair.localCandidateId
          ? candidates.get(selectedPair.localCandidateId)
          : undefined;
        const remoteCand = selectedPair.remoteCandidateId
          ? candidates.get(selectedPair.remoteCandidateId)
          : undefined;

        const localType = localCand?.candidateType ?? null;
        const remoteType = remoteCand?.candidateType ?? null;
        const routeType: 'direct' | 'relay' | 'unknown' =
          localType === 'relay' || remoteType === 'relay'
            ? 'relay'
            : localType === 'host' ||
                localType === 'srflx' ||
                localType === 'prflx' ||
                remoteType === 'host' ||
                remoteType === 'srflx' ||
                remoteType === 'prflx'
              ? 'direct'
              : 'unknown';

        const proto = localCand?.protocol || remoteCand?.protocol;
        const rttSuffix =
          typeof selectedPair.currentRoundTripTime === 'number'
            ? ` · ${Math.round(selectedPair.currentRoundTripTime * 1000)}ms`
            : '';
        const summary = `${localType || '?'} <-> ${remoteType || '?'}${proto ? ` (${proto})` : ''}${rttSuffix}`;

        Object.assign(controlDiagnosticsRef.current, {
          routeType,
          localCandidateType: localType,
          remoteCandidateType: remoteType,
          selectedPairSummary: summary,
          updatedAt: Date.now(),
        });

        const logKey = `${routeType}:${localType}:${remoteType}:${proto || ''}`;
        if (lastLoggedRouteRef.current !== logKey) {
          lastLoggedRouteRef.current = logKey;
          console.info(
            `[WebRTC Control] peer=${pc.connectionState} ice=${pc.iceConnectionState} gathering=${pc.iceGatheringState} route=${routeType} pair=${summary}`
          );
        }
      } catch {
        void 0;
      }
    },
    []
  );

  const closeInputChannel = useCallback(() => {
    inputConnectSeqRef.current += 1;
    if (inputReconnectRef.current) {
      window.clearTimeout(inputReconnectRef.current);
      inputReconnectRef.current = null;
    }
    if (disconnectGraceTimerRef.current) {
      window.clearTimeout(disconnectGraceTimerRef.current);
      disconnectGraceTimerRef.current = null;
    }
    if (connectingWatchdogTimerRef.current) {
      window.clearTimeout(connectingWatchdogTimerRef.current);
      connectingWatchdogTimerRef.current = null;
    }
    if (!canSendInputRef.current) {
      lastOfferAtRef.current = 0;
      consecutiveFailuresRef.current = 0;
    }
    inputConnectingRef.current = false;
    lastLoggedRouteRef.current = null;
    inputBufferSyncRef.current?.clear();
    pendingQueueRef.current.length = 0;

    if (mouseChannelRef.current) {
      mouseChannelRef.current.onopen = null;
      mouseChannelRef.current.onclose = null;
      mouseChannelRef.current.onerror = null;
      mouseChannelRef.current.removeEventListener('message', handleChannelMessage);
      try {
        mouseChannelRef.current.close();
      } catch {
        void 0;
      }
      mouseChannelRef.current = null;
    }
    if (inputChannelRef.current) {
      inputChannelRef.current.onopen = null;
      inputChannelRef.current.onclose = null;
      inputChannelRef.current.onerror = null;
      inputChannelRef.current.removeEventListener('message', handleChannelMessage);
      try {
        inputChannelRef.current.close();
      } catch {
        void 0;
      }
      inputChannelRef.current = null;
    }
    if (inputPeerRef.current) {
      inputPeerRef.current.onicecandidate = null;
      inputPeerRef.current.onconnectionstatechange = null;
      inputPeerRef.current.oniceconnectionstatechange = null;
      inputPeerRef.current.onicegatheringstatechange = null;
      inputPeerRef.current.ondatachannel = null;
      try {
        inputPeerRef.current.close();
      } catch {
        void 0;
      }
      inputPeerRef.current = null;
    }
    setInputPhase('disconnected');
    patchDiagnostics({
      connectionState: 'closed',
      iceConnectionState: 'closed',
      iceGatheringState: 'complete',
      inputChannelState: 'closed',
      mouseChannelState: 'closed',
      sentCandidates: 0,
      routeType: 'unknown',
      localCandidateType: null,
      remoteCandidateType: null,
      selectedPairSummary: null,
    });
  }, [handleChannelMessage, patchDiagnostics]);

  const sendMouseDeltaNow = useCallback((dx: number, dy: number) => {
    if (!canSendInputRef.current) return;
    const ix = Math.max(-32768, Math.min(32767, Math.trunc(dx))) | 0;
    const iy = Math.max(-32768, Math.min(32767, Math.trunc(dy))) | 0;
    if (ix === 0 && iy === 0) return;

    const ch = mouseChannelRef.current;
    if (!ch || ch.readyState !== 'open') return;
    if (ch.bufferedAmount > 32768) return;

    mousePktCountRef.current = (mousePktCountRef.current + 1) & 0xffff;
    const withTs = mousePktCountRef.current % 8 === 0;
    const view = mouseBufRef.current;
    view.setUint8(0, withTs ? MOUSE_PKT_DELTA_TS : MOUSE_PKT_DELTA);
    view.setInt16(1, ix, true);
    view.setInt16(3, iy, true);
    if (withTs) view.setFloat64(5, performance.now(), true);

    try {
      ch.send(view.buffer.slice(0, withTs ? 13 : 5));
    } catch {
      // ignore send errors
    }
  }, []);

  const sendRawNow = useCallback((message: InputMessagePayload) => {
    if (!canSendInputRef.current) return;
    const payload = { ...message, clientTs: performance.now() };
    const data = JSON.stringify(payload);
    const dc = inputChannelRef.current;

    if (dc && dc.readyState === 'open') {
      try {
        dc.send(data);
      } catch {
        // ignore
      }
    } else if (
      inputPeerRef.current &&
      (inputConnectingRef.current || dc?.readyState === 'connecting') &&
      pendingQueueRef.current.length < 512
    ) {
      pendingQueueRef.current.push(data);
    }
  }, []);

  useEffect(() => {
    const sync = new InputBufferSync<BufferedInputEvent>(
      (ev) => {
        if (ev.kind === 'mouse') {
          sendMouseDeltaNow(ev.dx, ev.dy);
        } else {
          sendRawNow(ev.message);
        }
      },
      getCurrentDynamicDelay(),
      5
    );
    inputBufferSyncRef.current = sync;
    const unsubscribePong = subscribeWsPongRtt((rttMs) => {
      sync.updateDynamicDelay(rttMs);
    });
    return () => {
      unsubscribePong();
      sync.destroy();
      if (inputBufferSyncRef.current === sync) {
        inputBufferSyncRef.current = null;
      }
    };
  }, [sendMouseDeltaNow, sendRawNow]);

  const queueMouseDelta = useCallback(
    (dx: number, dy: number) => {
      if (!canSendInputRef.current) return;
      const ndx = Number(dx);
      const ndy = Number(dy);
      if (!Number.isFinite(ndx) || !Number.isFinite(ndy)) return;
      pendingMouseDxRef.current += ndx;
      pendingMouseDyRef.current += ndy;
      const ix = Math.trunc(pendingMouseDxRef.current);
      const iy = Math.trunc(pendingMouseDyRef.current);
      if (ix !== 0 || iy !== 0) {
        pendingMouseDxRef.current -= ix;
        pendingMouseDyRef.current -= iy;
        if (inputBufferSyncRef.current) {
          inputBufferSyncRef.current.enqueue({ kind: 'mouse', dx: ix, dy: iy });
        } else {
          sendMouseDeltaNow(ix, iy);
        }
      }
    },
    [sendMouseDeltaNow]
  );

  const enqueueRaw = useCallback(
    (message: InputMessagePayload) => {
      if (!canSendInputRef.current) return;
      if (inputBufferSyncRef.current) {
        inputBufferSyncRef.current.enqueue({ kind: 'raw', message });
      } else {
        sendRawNow(message);
      }
    },
    [sendRawNow]
  );

  const setKeyHeld = useCallback(
    (code: string, pressed: boolean) => {
      if (!canSendInputRef.current) return;
      if (pressed) {
        if (heldKeysRef.current.has(code)) return;
        heldKeysRef.current.add(code);
        enqueueRaw({ type: 'keydown', code });
      } else {
        if (!heldKeysRef.current.delete(code)) return;
        enqueueRaw({ type: 'keyup', code });
      }
    },
    [enqueueRaw]
  );

  const setMouseBtnHeld = useCallback(
    (button: 'left' | 'middle' | 'right', pressed: boolean) => {
      if (!canSendInputRef.current) return;
      if (pressed) {
        if (heldButtonsRef.current.has(button)) return;
        heldButtonsRef.current.add(button);
        enqueueRaw({ type: 'mousedown', button });
      } else {
        if (!heldButtonsRef.current.delete(button)) return;
        enqueueRaw({ type: 'mouseup', button });
      }
    },
    [enqueueRaw]
  );

  const setPadButton = useCallback(
    (buttonName: string, pressed: boolean) => {
      if (!buttonName || !canSendInputRef.current) return;
      if (pressed) {
        if (heldPadButtonsRef.current.has(buttonName)) return;
        heldPadButtonsRef.current.add(buttonName);
        enqueueRaw({ type: 'gamepad_button', button: buttonName, pressed: true });
      } else {
        if (!heldPadButtonsRef.current.delete(buttonName)) return;
        enqueueRaw({ type: 'gamepad_button', button: buttonName, pressed: false });
      }
    },
    [enqueueRaw]
  );

  const sendStick = useCallback(
    (stick: 'left' | 'right', x: number, y: number) => {
      if (!canSendInputRef.current) return;
      enqueueRaw({ type: 'gamepad_stick', stick, x, y });
    },
    [enqueueRaw]
  );

  const connectInputPeer = useCallback(async () => {
    if (!canSendInputRef.current || inputConnectingRef.current) return;

    const existingPeer = inputPeerRef.current;
    const existingDc = inputChannelRef.current;
    const isPeerAlive =
      existingPeer &&
      existingPeer.connectionState !== 'closed' &&
      existingPeer.connectionState !== 'failed' &&
      existingPeer.iceConnectionState !== 'failed' &&
      existingPeer.iceConnectionState !== 'closed';
    if (
      isPeerAlive &&
      existingDc &&
      (existingDc.readyState === 'open' || existingDc.readyState === 'connecting')
    ) {
      setInputPhase(existingDc.readyState === 'open' ? 'connected' : 'connecting');
      patchDiagnostics({
        connectionState: existingPeer.connectionState,
        iceConnectionState: existingPeer.iceConnectionState,
        iceGatheringState: existingPeer.iceGatheringState,
        inputChannelState: existingDc.readyState,
        mouseChannelState: mouseChannelRef.current?.readyState ?? 'closed',
      });
      return;
    }

    const sinceLastOfferMs = Date.now() - lastOfferAtRef.current;
    if (lastOfferAtRef.current > 0 && sinceLastOfferMs < 20000) {
      if (!inputReconnectRef.current) {
        const remainingMs = 20000 - sinceLastOfferMs;
        inputReconnectRef.current = window.setTimeout(() => {
          inputReconnectRef.current = null;
          void connectInputPeer();
        }, remainingMs);
      }
      return;
    }

    closeInputChannel();
    const sessionId = inputConnectSeqRef.current + 1;
    inputConnectSeqRef.current = sessionId;
    inputConnectingRef.current = true;
    setInputPhase('connecting');

    const iceConfig = await fetchControlIceServersWithSource('');
    if (sessionId !== inputConnectSeqRef.current || !canSendInputRef.current) {
      inputConnectingRef.current = false;
      return;
    }

    let resolvedIceServers = iceConfig.iceServers;
    let resolvedSource: 'api' | 'offer' | 'stun_fallback' = iceConfig.source;
    if (resolvedSource === 'stun_fallback' && offerIceServersCacheRef.current.length > 0) {
      resolvedIceServers = offerIceServersCacheRef.current;
      resolvedSource = 'offer';
    }

    const pc = await createControlPeerConnection('', resolvedIceServers);
    if (sessionId !== inputConnectSeqRef.current || !canSendInputRef.current) {
      pc.onicecandidate = null;
      try {
        pc.close();
      } catch {
        void 0;
      }
      inputConnectingRef.current = false;
      return;
    }
    inputPeerRef.current = pc;

    let sessionClosed = false;
    let offerAccepted = false;
    let sentCandidatesCount = 0;
    const queuedCandidates: RTCIceCandidate[] = [];

    const isCurrentSession = () =>
      !sessionClosed &&
      sessionId === inputConnectSeqRef.current &&
      inputPeerRef.current === pc &&
      canSendInputRef.current;

    const clearTimers = () => {
      if (disconnectGraceTimerRef.current) {
        window.clearTimeout(disconnectGraceTimerRef.current);
        disconnectGraceTimerRef.current = null;
      }
      if (connectingWatchdogTimerRef.current) {
        window.clearTimeout(connectingWatchdogTimerRef.current);
        connectingWatchdogTimerRef.current = null;
      }
    };

    const dispatchCandidate = async (candidate: RTCIceCandidate) => {
      if (!isCurrentSession()) return;
      const sent = await sendControlIceCandidate('', candidate);
      if (sent && isCurrentSession()) {
        sentCandidatesCount += 1;
        patchDiagnostics({ sentCandidates: sentCandidatesCount });
      }
    };

    pc.onicecandidate = (event) => {
      if (!isCurrentSession()) return;
      if (!event.candidate || !event.candidate.candidate) return;
      if (!offerAccepted) {
        queuedCandidates.push(event.candidate);
        return;
      }
      void dispatchCandidate(event.candidate);
    };

    const dc = pc.createDataChannel('input', { ordered: true });
    const mdc = pc.createDataChannel('mouse', { ordered: false, maxRetransmits: 0 });
    mdc.binaryType = 'arraybuffer';
    mousePktCountRef.current = 0;

    inputChannelRef.current = dc;
    mouseChannelRef.current = mdc;

    patchDiagnostics({
      connectionState: pc.connectionState,
      iceConnectionState: pc.iceConnectionState,
      iceGatheringState: pc.iceGatheringState,
      inputChannelState: dc.readyState,
      mouseChannelState: mdc.readyState,
      iceServersCount: resolvedIceServers.length,
      hasTurnServer: hasTurnIceServer(resolvedIceServers),
      iceSource: resolvedSource,
      sentCandidates: 0,
      routeType: 'unknown',
      localCandidateType: null,
      remoteCandidateType: null,
      selectedPairSummary: null,
      lastError: null,
    });

    const scheduleReconnect = (errText: string, baseDelayMs = 3000) => {
      if (sessionClosed || sessionId !== inputConnectSeqRef.current) return;
      sessionClosed = true;
      clearTimers();
      inputConnectingRef.current = false;

      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.onicegatheringstatechange = null;
      pc.ondatachannel = null;
      try {
        pc.close();
      } catch {
        void 0;
      }
      if (inputPeerRef.current === pc) {
        inputPeerRef.current = null;
      }

      if (!canSendInputRef.current) {
        setInputPhase('disconnected');
        return;
      }

      consecutiveFailuresRef.current += 1;
      const backoffMs = Math.min(
        25000,
        Math.round(baseDelayMs * Math.pow(1.4, Math.min(consecutiveFailuresRef.current - 1, 3)))
      );
      const elapsedSinceOffer = Date.now() - lastOfferAtRef.current;
      const delayMs = Math.max(backoffMs, 20000 - elapsedSinceOffer);

      setInputPhase('error');
      patchDiagnostics({
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
        inputChannelState: dc.readyState,
        mouseChannelState: mdc.readyState,
        lastError: errText,
      });
      if (inputReconnectRef.current) window.clearTimeout(inputReconnectRef.current);
      inputReconnectRef.current = window.setTimeout(() => {
        inputReconnectRef.current = null;
        void connectInputPeer();
      }, delayMs);
    };

    const startDisconnectGrace = () => {
      if (disconnectGraceTimerRef.current) return;
      disconnectGraceTimerRef.current = window.setTimeout(() => {
        disconnectGraceTimerRef.current = null;
        if (!isCurrentSession()) return;
        if (
          pc.connectionState === 'disconnected' ||
          pc.iceConnectionState === 'disconnected' ||
          pc.connectionState === 'failed' ||
          pc.iceConnectionState === 'failed'
        ) {
          scheduleReconnect('Conexão ICE interrompida após 25s sem recuperação', 3000);
        }
      }, 25000);
    };

    const startConnectingWatchdog = () => {
      if (connectingWatchdogTimerRef.current) return;
      connectingWatchdogTimerRef.current = window.setTimeout(() => {
        connectingWatchdogTimerRef.current = null;
        if (!isCurrentSession()) return;
        const isOpen =
          (pc.connectionState === 'connected' ||
            pc.iceConnectionState === 'connected' ||
            pc.iceConnectionState === 'completed') &&
          dc.readyState === 'open';
        if (!isOpen) {
          scheduleReconnect('Tempo limite de negociação ICE atingido (25s)', 3000);
        }
      }, 25000);
    };

    pc.onconnectionstatechange = () => {
      if (!isCurrentSession()) return;
      patchDiagnostics({
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
      });
      console.info(
        `[WebRTC Control] connectionState=${pc.connectionState} iceConnectionState=${pc.iceConnectionState} iceGatheringState=${pc.iceGatheringState}`
      );
      if (pc.connectionState === 'connected') {
        clearTimers();
        consecutiveFailuresRef.current = 0;
        patchDiagnostics({ lastError: null });
        void inspectSelectedCandidatePair(pc);
      } else if (pc.connectionState === 'disconnected') {
        startDisconnectGrace();
      } else if (pc.connectionState === 'failed') {
        scheduleReconnect('Conexão WebRTC de controle falhou (peer failed)', 3000);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (!isCurrentSession()) return;
      patchDiagnostics({ iceConnectionState: pc.iceConnectionState });
      console.info(`[WebRTC Control] iceConnectionState=${pc.iceConnectionState}`);
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        clearTimers();
        consecutiveFailuresRef.current = 0;
        patchDiagnostics({ lastError: null });
        void inspectSelectedCandidatePair(pc);
      } else if (pc.iceConnectionState === 'disconnected') {
        startDisconnectGrace();
      } else if (pc.iceConnectionState === 'failed') {
        scheduleReconnect('ICE WebRTC falhou ao negociar rota (STUN/TURN)', 3000);
      }
    };

    pc.onicegatheringstatechange = () => {
      if (!isCurrentSession()) return;
      patchDiagnostics({ iceGatheringState: pc.iceGatheringState });
      console.info(`[WebRTC Control] iceGatheringState=${pc.iceGatheringState}`);
    };

    pc.ondatachannel = (event) => {
      if (!isCurrentSession()) return;
      const incomingChannel = event.channel;
      incomingChannel.addEventListener('message', handleChannelMessage);
      if (incomingChannel.label === 'input') {
        inputChannelRef.current = incomingChannel;
        patchDiagnostics({ inputChannelState: incomingChannel.readyState });
      } else if (incomingChannel.label === 'mouse') {
        mouseChannelRef.current = incomingChannel;
        patchDiagnostics({ mouseChannelState: incomingChannel.readyState });
      }
    };

    dc.addEventListener('message', handleChannelMessage);
    mdc.addEventListener('message', handleChannelMessage);

    dc.onopen = () => {
      if (!isCurrentSession() || inputChannelRef.current !== dc) return;
      clearTimers();
      consecutiveFailuresRef.current = 0;
      inputConnectingRef.current = false;
      while (pendingQueueRef.current.length) {
        const next = pendingQueueRef.current.shift();
        if (next) {
          try {
            dc.send(next);
          } catch {
            void 0;
          }
        }
      }
      setInputPhase('connected');
      patchDiagnostics({
        connectionState: pc.connectionState,
        iceConnectionState: pc.iceConnectionState,
        inputChannelState: dc.readyState,
        mouseChannelState: mdc.readyState,
        lastError: null,
      });
      void inspectSelectedCandidatePair(pc);
    };

    dc.onclose = () => {
      if (!isCurrentSession() || inputChannelRef.current !== dc) return;
      patchDiagnostics({ inputChannelState: dc.readyState });
      if (pc.iceConnectionState === 'failed' || pc.connectionState === 'failed') {
        scheduleReconnect('DataChannel input fechado após falha ICE', 3000);
      } else {
        startDisconnectGrace();
      }
    };

    dc.onerror = () => {
      if (!isCurrentSession() || inputChannelRef.current !== dc) return;
      patchDiagnostics({
        inputChannelState: dc.readyState,
        lastError: 'Erro no DataChannel input',
      });
    };

    mdc.onopen = () => {
      if (!isCurrentSession() || mouseChannelRef.current !== mdc) return;
      patchDiagnostics({ mouseChannelState: mdc.readyState });
      void inspectSelectedCandidatePair(pc);
    };

    mdc.onclose = () => {
      if (!isCurrentSession() || mouseChannelRef.current !== mdc) return;
      patchDiagnostics({ mouseChannelState: mdc.readyState });
    };

    mdc.onerror = () => {
      if (!isCurrentSession() || mouseChannelRef.current !== mdc) return;
      patchDiagnostics({
        mouseChannelState: mdc.readyState,
        lastError: 'Erro no DataChannel mouse',
      });
    };

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      if (!isCurrentSession()) return;

      const userToken = getUserToken();
      const controlToken = getControlToken();
      if (!userToken || !controlToken) {
        throw new Error('JWT de controle ausente.');
      }

      lastOfferAtRef.current = Date.now();

      const resp = await fetch('/api/webrtc/offer', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userToken}`,
          'X-Control-Token': controlToken,
        },
        body: JSON.stringify({ sdp: pc.localDescription?.sdp || '', controlToken }),
      });

      if (!resp.ok) {
        const errPayload = (await resp.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errPayload?.error || `HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as { sdp?: string; iceServers?: unknown };
      if (!data?.sdp) throw new Error('Resposta sem SDP answer');

      const offerServers = normalizeIceServers(data.iceServers);
      if (offerServers.length > 0) {
        offerIceServersCacheRef.current = offerServers;
      }

      if (!isCurrentSession()) return;

      await pc.setRemoteDescription({
        type: 'answer',
        sdp: sanitizeSdp(data.sdp),
      });

      if (!isCurrentSession()) return;

      offerAccepted = true;
      startConnectingWatchdog();
      for (const nextCandidate of queuedCandidates.splice(0)) {
        await dispatchCandidate(nextCandidate);
      }
    } catch (err) {
      if (sessionId !== inputConnectSeqRef.current) return;
      const errMsg = err instanceof Error ? err.message : 'Falha ao conectar controle WebRTC';
      scheduleReconnect(errMsg, 3000);
    }
  }, [closeInputChannel, handleChannelMessage, inspectSelectedCandidatePair, patchDiagnostics]);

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
  }, [enabled, canControl, controlEnabled, connectInputPeer, releaseAll, closeInputChannel]);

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
      const dc = inputChannelRef.current;
      if (dc && dc.readyState === 'open') {
        const now = performance.now();
        try {
          dc.send(JSON.stringify({ type: 'ping', ts: now, clientTs: now }));
        } catch {
          // ignore
        }
      }
    }, 1000);

    const statsTimer = window.setInterval(async () => {
      if (document.hidden || statsPending) return;
      if (inputPeerRef.current) {
        void inspectSelectedCandidatePair(inputPeerRef.current);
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
  }, [enabled, telemetryEnabled, inspectSelectedCandidatePair]);

  return {
    videoPhase,
    inputPhase,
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
