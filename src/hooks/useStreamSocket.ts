import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatMessage, ServerStateSnapshot } from '../../shared/types';
import { getControlToken, getUserToken, setControlToken } from '../utils/api';
import { publishWsPongRtt } from '../utils/InputBufferSync';

export interface ControlInputPayload {
  kind: 'keydown' | 'keyup' | 'mousemove' | 'mousedown' | 'mouseup' | 'touch_btn' | 'reset';
  code?: string;
  button?: number;
  dx?: number;
  dy?: number;
  pressed?: boolean;
}

export interface PassRefundInfo {
  minutes: number;
  passes: number;
  passInventory: number[];
  reason: string;
}

export interface ControlResetInfo {
  reason: string;
  previousPlayerId?: string | null;
  previousPlayer?: string | null;
}

interface UseStreamSocketOptions {
  enabled: boolean;
  onControlReset?: (info: ControlResetInfo) => void;
  onPaymentConfirmed?: (info: { orderId: string; kind: string; amountBrl: number; username: string }) => void;
  onPassRefunded?: (info: PassRefundInfo) => void;
  onPongRtt?: (rttMs: number) => void;
}

export function useStreamSocket({
  enabled,
  onControlReset,
  onPaymentConfirmed,
  onPassRefunded,
  onPongRtt,
}: UseStreamSocketOptions) {
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [state, setState] = useState<ServerStateSnapshot | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const seqRef = useRef(1);
  const attemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const wsRttMsRef = useRef(0);

  const callbacksRef = useRef({ onControlReset, onPaymentConfirmed, onPassRefunded, onPongRtt });
  callbacksRef.current = { onControlReset, onPaymentConfirmed, onPassRefunded, onPongRtt };

  const syncAuth = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'auth:sync',
          userToken: getUserToken() || undefined,
          controlToken: getControlToken() || undefined,
        })
      );
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;

    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) return;
        attemptRef.current = 0;
        setConnected(true);
        setReconnecting(false);
        setReconnectAttempt(0);
        setSocketError(null);
        ws.send(
          JSON.stringify({
            type: 'auth:sync',
            userToken: getUserToken() || undefined,
            controlToken: getControlToken() || undefined,
          })
        );
        try {
          ws.send(JSON.stringify({ type: 'ping', ts: performance.now() }));
        } catch {
          // ignore
        }
      };

      ws.onmessage = (event) => {
        if (unmounted) return;
        try {
          const msg = JSON.parse(event.data);

          if (msg.type === 'pong' && typeof msg.ts === 'number') {
            const rtt = Math.max(0, performance.now() - msg.ts);
            wsRttMsRef.current = rtt;
            publishWsPongRtt(rtt);
            callbacksRef.current.onPongRtt?.(rtt);
            return;
          }

          if (msg.type === 'state:sync' && msg.state) {
            setState(msg.state as ServerStateSnapshot);
            return;
          }

          if (msg.type === 'presence:update') {
            setState((prev) =>
              prev
                ? {
                    ...prev,
                    onlineCount: msg.onlineCount ?? prev.onlineCount,
                    queueCount: msg.queueCount ?? prev.queueCount,
                  }
                : prev
            );
            return;
          }

          if (msg.type === 'chat:message' && msg.message) {
            const incoming = msg.message as ChatMessage;
            setState((prev) => {
              if (!prev) return prev;
              if (prev.recentChat.some((c) => c.id === incoming.id)) return prev;
              return {
                ...prev,
                recentChat: [...prev.recentChat.slice(-49), incoming],
              };
            });
            return;
          }

          if (msg.type === 'payment:confirmed' && msg.payment) {
            callbacksRef.current.onPaymentConfirmed?.(msg.payment);
            return;
          }

          if (msg.type === 'pass:refunded') {
            callbacksRef.current.onPassRefunded?.({
              minutes: Number(msg.minutes ?? 20),
              passes: Number(msg.passes ?? 0),
              passInventory: Array.isArray(msg.passInventory) ? msg.passInventory : [],
              reason: String(msg.reason || 'grace_timeout'),
            });
            return;
          }

          if (msg.type === 'control:reset') {
            setControlToken(null);
            seqRef.current = 1;
            callbacksRef.current.onControlReset?.({
              reason: String(msg.reason || 'turn_ended'),
              previousPlayerId: typeof msg.previousPlayerId === 'string' ? msg.previousPlayerId : null,
              previousPlayer: typeof msg.previousPlayer === 'string' ? msg.previousPlayer : null,
            });
            return;
          }

          if (msg.type === 'control:rejected') {
            setSocketError(msg.reason || 'Comando de controle rejeitado.');
            return;
          }

          if (msg.type === 'error' && msg.message) {
            setSocketError(msg.message);
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setConnected(false);
        setReconnecting(true);
        attemptRef.current += 1;
        setReconnectAttempt(attemptRef.current);
        const delayMs = Math.min(6000, 1000 * Math.pow(1.5, Math.min(attemptRef.current - 1, 5)));
        reconnectTimerRef.current = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    const pingTimer = window.setInterval(() => {
      if (unmounted || document.hidden) return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'ping', ts: performance.now() }));
        } catch {
          // ignore
        }
      }
    }, 1000);

    return () => {
      unmounted = true;
      window.clearInterval(pingTimer);
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [enabled]);

  const sendChatMessage = useCallback((text: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setSocketError('Conexão em tempo real indisponível para enviar mensagem.');
      return false;
    }
    ws.send(JSON.stringify({ type: 'chat:send', text }));
    return true;
  }, []);

  const sendControlInput = useCallback(
    (channel: 'input' | 'mouse', payload: ControlInputPayload): boolean => {
      const controlToken = getControlToken();
      const ws = wsRef.current;
      if (!controlToken || !ws || ws.readyState !== WebSocket.OPEN) {
        return false;
      }
      const seq = seqRef.current++;
      ws.send(
        JSON.stringify({
          type: 'control:input',
          controlToken,
          seq,
          channel,
          payload,
        })
      );
      return true;
    },
    []
  );

  const clearSocketError = useCallback(() => setSocketError(null), []);

  return {
    connected,
    reconnecting,
    reconnectAttempt,
    state,
    socketError,
    clearSocketError,
    syncAuth,
    sendChatMessage,
    sendControlInput,
  };
}
