import { useCallback, useEffect, useRef, useState } from 'react';
import type { StreamMetricsSnapshot } from '../../shared/types';
import type { ControlInputPayload } from './useStreamSocket';

export type WebRTCConnectionPhase = 'idle' | 'connecting' | 'live' | 'standby';

interface UseWebRTCStreamOptions {
  enabled: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

export function useWebRTCStream({ enabled, videoRef }: UseWebRTCStreamOptions) {
  const [phase, setPhase] = useState<WebRTCConnectionPhase>('idle');
  const [statusDetail, setStatusDetail] = useState<string>('Aguardando inicialização da transmissão');
  const [metrics, setMetrics] = useState<StreamMetricsSnapshot>({
    source: 'relay_fallback',
    bitrateKbps: 0,
    fps: 0,
    rttMs: 0,
    packetLossPct: 0,
    resolution: '1920x1080',
    whepOnline: false,
    updatedAt: Date.now(),
  });
  const [dataChannelsReady, setDataChannelsReady] = useState({ input: false, mouse: false });

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const inputDcRef = useRef<RTCDataChannel | null>(null);
  const mouseDcRef = useRef<RTCDataChannel | null>(null);

  const closeConnection = useCallback(() => {
    inputDcRef.current?.close();
    mouseDcRef.current?.close();
    pcRef.current?.close();
    inputDcRef.current = null;
    mouseDcRef.current = null;
    pcRef.current = null;
    setDataChannelsReady({ input: false, mouse: false });
  }, []);

  const connect = useCallback(async () => {
    if (!enabled) return;
    closeConnection();
    setPhase('connecting');
    setStatusDetail('Negociando sessão WebRTC / WHEP com trediogold.online...');

    try {
      const pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      pcRef.current = pc;

      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });

      // Create ordered input & low-latency mouse DataChannels per architecture spec
      const inputDc = pc.createDataChannel('input', { ordered: true });
      const mouseDc = pc.createDataChannel('mouse', { ordered: false, maxRetransmits: 0 });
      inputDcRef.current = inputDc;
      mouseDcRef.current = mouseDc;

      inputDc.onopen = () => setDataChannelsReady((prev) => ({ ...prev, input: true }));
      inputDc.onclose = () => setDataChannelsReady((prev) => ({ ...prev, input: false }));
      mouseDc.onopen = () => setDataChannelsReady((prev) => ({ ...prev, mouse: true }));
      mouseDc.onclose = () => setDataChannelsReady((prev) => ({ ...prev, mouse: false }));

      pc.ontrack = (event) => {
        const videoEl = videoRef.current;
        if (videoEl && event.streams[0]) {
          videoEl.srcObject = event.streams[0];
          void videoEl.play().catch(() => {
            // Browser autoplay policy may wait for user gesture
          });
          setPhase('live');
          setStatusDetail('Transmissão WebRTC ativa');
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setPhase('live');
          setStatusDetail('Transmissão WebRTC ativa');
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          setPhase('standby');
          setStatusDetail('Conexão WHEP em espera — canal pronto para reconexão');
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // Primary WHEP endpoint (/cs2/whep), fallback to /api/webrtc/offer
      let answerSdp: string | null = null;

      try {
        const whepRes = await fetch('/cs2/whep', {
          method: 'POST',
          headers: { 'Content-Type': 'application/sdp' },
          body: offer.sdp || '',
        });
        if (whepRes.ok) {
          answerSdp = await whepRes.text();
        }
      } catch {
        // Fallback to /api/webrtc/offer below
      }

      if (!answerSdp) {
        const offerRes = await fetch('/api/webrtc/offer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sdp: offer.sdp || '' }),
        });
        if (offerRes.ok) {
          const data = (await offerRes.json()) as { sdp?: string };
          if (data.sdp) answerSdp = data.sdp;
        }
      }

      if (!answerSdp) {
        closeConnection();
        setPhase('standby');
        setStatusDetail(
          'Servidor de vídeo WHEP (trediogold.online) offline ou aguardando stream. Fila, chat, música e comandos seguem ativos.'
        );
        return;
      }

      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    } catch {
      closeConnection();
      setPhase('standby');
      setStatusDetail('Canal WHEP em standby. Clique em Reconectar quando a origem estiver transmitindo.');
    }
  }, [closeConnection, enabled, videoRef]);

  useEffect(() => {
    if (!enabled) return;
    void connect();
    return () => {
      closeConnection();
    };
  }, [enabled, connect, closeConnection]);

  // Poll /api/metrics + local RTCPeerConnection stats
  useEffect(() => {
    if (!enabled) return;
    let active = true;

    const poll = async () => {
      try {
        const res = await fetch('/api/metrics');
        if (res.ok && active) {
          const serverMetrics = (await res.json()) as StreamMetricsSnapshot;
          setMetrics(serverMetrics);
        }
      } catch {
        // ignore transient metrics error
      }
    };

    void poll();
    const timer = window.setInterval(poll, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [enabled]);

  const sendDataChannelPacket = useCallback(
    (channel: 'input' | 'mouse', payload: ControlInputPayload): boolean => {
      const dc = channel === 'mouse' ? mouseDcRef.current : inputDcRef.current;
      if (dc && dc.readyState === 'open') {
        dc.send(JSON.stringify(payload));
        return true;
      }
      return false;
    },
    []
  );

  return {
    phase,
    statusDetail,
    metrics,
    dataChannelsReady,
    reconnect: connect,
    sendDataChannelPacket,
  };
}
