import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ChatMessage,
  GameplayInteractionEvent,
  ServerStateSnapshot,
} from '../../shared/types';
import { getControlToken, getUserToken, setControlToken } from '../utils/api';
import { soundEngine } from '../utils/soundEngine';

export interface ControlInputPayload {
  kind: 'keydown' | 'keyup' | 'mousemove' | 'mousedown' | 'mouseup' | 'touch_btn' | 'reset';
  code?: string;
  button?: number;
  dx?: number;
  dy?: number;
  pressed?: boolean;
}

interface UseStreamSocketOptions {
  enabled: boolean;
  onControlReset?: (reason: string) => void;
  onPaymentConfirmed?: (info: { orderId: string; kind: string; amountBrl: number; username: string }) => void;
  onInteraction?: (event: GameplayInteractionEvent) => void;
}

export function useStreamSocket({
  enabled,
  onControlReset,
  onPaymentConfirmed,
  onInteraction,
}: UseStreamSocketOptions) {
  const [connected, setConnected] = useState(false);
  const [state, setState] = useState<ServerStateSnapshot | null>(null);
  const [socketError, setSocketError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const seqRef = useRef(1);
  const reconnectTimerRef = useRef<number | null>(null);

  const callbacksRef = useRef({ onControlReset, onPaymentConfirmed, onInteraction });
  callbacksRef.current = { onControlReset, onPaymentConfirmed, onInteraction };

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
        setConnected(true);
        setSocketError(null);
        ws.send(
          JSON.stringify({
            type: 'auth:sync',
            userToken: getUserToken() || undefined,
            controlToken: getControlToken() || undefined,
          })
        );
      };

      ws.onmessage = (event) => {
        if (unmounted) return;
        try {
          const msg = JSON.parse(event.data);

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

          if (msg.type === 'interaction:triggered' && msg.event) {
            const evt = msg.event as GameplayInteractionEvent;
            soundEngine.playInteractionCue(evt.category, evt.actionKey);
            callbacksRef.current.onInteraction?.(evt);
            return;
          }

          if (msg.type === 'payment:confirmed' && msg.payment) {
            callbacksRef.current.onPaymentConfirmed?.(msg.payment);
            return;
          }

          if (msg.type === 'control:reset') {
            setControlToken(null);
            seqRef.current = 1;
            callbacksRef.current.onControlReset?.(msg.reason || 'turn_ended');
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
        reconnectTimerRef.current = window.setTimeout(connect, 2000);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      unmounted = true;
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
    state,
    socketError,
    clearSocketError,
    syncAuth,
    sendChatMessage,
    sendControlInput,
  };
}
