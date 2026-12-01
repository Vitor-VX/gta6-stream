import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import type {
  GameplayInteractionEvent,
  InteractionCategory,
  PublicUser,
} from '../shared/types';
import styles from './App.module.css';
import { AuthModal } from './components/AuthModal';
import { CommunitySidebar } from './components/CommunitySidebar';
import { GateOverlay } from './components/GateOverlay';
import { HeaderBar } from './components/HeaderBar';
import { InteractionDeck } from './components/InteractionDeck';
import { PaymentModal } from './components/PaymentModal';
import { StreamPlayer } from './components/StreamPlayer';
import { useStreamSocket } from './hooks/useStreamSocket';
import {
  apiRequest,
  getControlToken,
  setControlToken,
  setUserToken,
} from './utils/api';
import { soundEngine } from './utils/soundEngine';

export default function App() {
  const [gateVerified, setGateVerified] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [controlTokenState, setControlTokenState] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [paymentKind, setPaymentKind] = useState<'extension_1m' | 'vip_pass' | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [lastInteraction, setLastInteraction] = useState<GameplayInteractionEvent | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const prevGracePlayerRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const handleControlReset = useCallback(() => {
    setControlTokenState(null);
    setControlToken(null);
  }, []);

  const handlePaymentConfirmed = useCallback(
    (info: { orderId: string; kind: string; amountBrl: number; username: string }) => {
      setNotice({
        kind: 'success',
        text:
          info.kind === 'extension_1m'
            ? `Pagamento confirmado (${info.orderId}): +1 minuto adicionado por ${info.username}.`
            : `Pagamento confirmado (${info.orderId}): Passe Prioritário creditado para ${info.username}.`,
      });
    },
    []
  );

  const handleInteractionEvent = useCallback((event: GameplayInteractionEvent) => {
    setLastInteraction(event);
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setLastInteraction(null);
    }, 4500);
  }, []);

  const {
    connected,
    state,
    socketError,
    clearSocketError,
    syncAuth,
    sendChatMessage,
    sendControlInput,
  } = useStreamSocket({
    enabled: gateVerified,
    onControlReset: handleControlReset,
    onPaymentConfirmed: handlePaymentConfirmed,
    onInteraction: handleInteractionEvent,
  });

  // Server-synced countdown tick
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  // Surface WebSocket validation errors cleanly
  useEffect(() => {
    if (socketError) {
      setNotice({ kind: 'error', text: socketError });
      clearSocketError();
    }
  }, [socketError, clearSocketError]);

  // Play turn-ready chime when user enters grace window as #1
  useEffect(() => {
    const session = state?.session;
    if (!session || !user) return;
    if (
      session.phase === 'grace' &&
      session.activePlayerId === user.id &&
      prevGracePlayerRef.current !== user.id
    ) {
      soundEngine.playTurnReadyCue();
    }
    prevGracePlayerRef.current =
      session.phase === 'grace' ? session.activePlayerId : null;
  }, [state?.session, user]);

  // Recover Control JWT if logged-in user is already #1 active player
  useEffect(() => {
    const session = state?.session;
    if (!user || !session) return;
    if (
      session.phase === 'playing' &&
      session.activePlayerId === user.id &&
      !getControlToken()
    ) {
      void apiRequest<{ controlToken: string }>('/api/control/token', {
        method: 'POST',
      })
        .then((res) => {
          setControlToken(res.controlToken);
          setControlTokenState(res.controlToken);
        })
        .catch(() => undefined);
    } else if (session.activePlayerId !== user.id && getControlToken()) {
      setControlToken(null);
      setControlTokenState(null);
    }
  }, [state?.session, user]);

  const remainingSec = state?.session.phaseEndsAt
    ? Math.max(0, Math.ceil((state.session.phaseEndsAt - nowMs) / 1000))
    : 0;

  const canControl = Boolean(
    user &&
      controlTokenState &&
      state?.session.phase === 'playing' &&
      state.session.activePlayerId === user.id &&
      state.queue[0]?.userId === user.id
  );

  const handleAuthenticated = (loggedUser: PublicUser) => {
    setUser(loggedUser);
    syncAuth();
    setNotice({ kind: 'success', text: `Conectado como ${loggedUser.username}.` });
  };

  const handleLogout = () => {
    setUserToken(null);
    setControlToken(null);
    setControlTokenState(null);
    setUser(null);
    syncAuth();
  };

  const handleJoinQueue = async (type: 'free' | 'pass') => {
    setBusyAction(type === 'pass' ? 'join_pass' : 'join_free');
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; passes: number }>('/api/queue/join', {
        method: 'POST',
        body: JSON.stringify({ type }),
      });
      setUser((prev) => (prev ? { ...prev, passes: res.passes } : prev));
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível entrar na fila.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleLeaveQueue = async () => {
    setBusyAction('leave');
    try {
      await apiRequest('/api/queue/leave', { method: 'POST' });
      setControlToken(null);
      setControlTokenState(null);
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erro ao sair da fila.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleClaimTurn = async () => {
    setBusyAction('claim');
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; controlToken: string }>('/api/queue/claim', {
        method: 'POST',
      });
      setControlToken(res.controlToken);
      setControlTokenState(res.controlToken);
      syncAuth();
      setNotice({
        kind: 'success',
        text: 'Controle autorizado! Clique em "Capturar Teclado & Mouse" abaixo do vídeo para jogar.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível assumir o controle.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerInteraction = async (
    category: InteractionCategory,
    actionKey: string
  ) => {
    setBusyAction(actionKey);
    try {
      await apiRequest('/api/interactions/trigger', {
        method: 'POST',
        body: JSON.stringify({ category, actionKey }),
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Aguarde o intervalo antes de interagir.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestMusic = async (title: string, artist: string, sourceUrl: string) => {
    try {
      await apiRequest('/api/music/request', {
        method: 'POST',
        body: JSON.stringify({ title, artist, sourceUrl }),
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erro ao pedir música.',
      });
    }
  };

  const handlePaid = (updatedPasses: number) => {
    setUser((prev) => (prev ? { ...prev, passes: updatedPasses } : prev));
  };

  if (!gateVerified) {
    return <GateOverlay onVerified={() => setGateVerified(true)} />;
  }

  return (
    <div className={styles.appShell}>
      <HeaderBar
        connected={connected}
        state={state}
        remainingSec={remainingSec}
        user={user}
        onOpenAuth={() => setShowAuthModal(true)}
        onLogout={handleLogout}
      />

      {notice && (
        <div
          className={`${styles.noticeBar} ${
            notice.kind === 'error' ? styles.noticeError : styles.noticeSuccess
          }`}
          role="status"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {notice.kind === 'error' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
            <span>{notice.text}</span>
          </span>
          <button
            type="button"
            className={styles.noticeClose}
            onClick={() => setNotice(null)}
            aria-label="Fechar aviso"
          >
            <X size={14} />
          </button>
        </div>
      )}

      <main className={styles.workspace}>
        <div className={styles.mainColumn}>
          <StreamPlayer
            gateVerified={gateVerified}
            canControl={canControl}
            activeUsername={state?.session.activeUsername ?? null}
            lastInteraction={lastInteraction}
            sendWsInput={sendControlInput}
          />

          <InteractionDeck
            user={user}
            state={state}
            remainingSec={remainingSec}
            busyAction={busyAction}
            onRequireAuth={() => setShowAuthModal(true)}
            onJoinQueue={(type) => void handleJoinQueue(type)}
            onLeaveQueue={() => void handleLeaveQueue()}
            onClaimTurn={() => void handleClaimTurn()}
            onTriggerInteraction={(cat, key) => void handleTriggerInteraction(cat, key)}
            onOpenPayment={(kind) => setPaymentKind(kind)}
          />
        </div>

        <div className={styles.sideColumn}>
          <CommunitySidebar
            user={user}
            state={state}
            remainingSec={remainingSec}
            onRequireAuth={() => setShowAuthModal(true)}
            onSendChat={sendChatMessage}
            onRequestMusic={handleRequestMusic}
          />
        </div>
      </main>

      {showAuthModal && (
        <AuthModal
          onClose={() => setShowAuthModal(false)}
          onAuthenticated={handleAuthenticated}
        />
      )}

      {paymentKind && (
        <PaymentModal
          kind={paymentKind}
          onClose={() => setPaymentKind(null)}
          onPaid={handlePaid}
        />
      )}
    </div>
  );
}
