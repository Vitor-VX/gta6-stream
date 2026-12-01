import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  Gauge,
  ListOrdered,
  MessageSquare,
  Music,
  Play,
  Ticket,
  Trophy,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import type {
  GameplayInteractionEvent,
  InteractionCategory,
  PublicUser,
} from '../shared/types';
import styles from './App.module.css';
import { AccountModal } from './components/AccountModal';
import { AuthModal } from './components/AuthModal';
import { CommunitySidebar, type SidebarTab } from './components/CommunitySidebar';
import { GateOverlay } from './components/GateOverlay';
import { formatCountdown, HeaderBar } from './components/HeaderBar';
import { InteractionDeck } from './components/InteractionDeck';
import { PaymentModal } from './components/PaymentModal';
import { StreamPlayer } from './components/StreamPlayer';
import { useStreamSocket } from './hooks/useStreamSocket';
import {
  apiRequest,
  getControlToken,
  getUserToken,
  setControlToken,
  setUserToken,
} from './utils/api';
import { soundEngine } from './utils/soundEngine';

type MobileTab = 'interactions' | SidebarTab;

export default function App() {
  const [gateVerified, setGateVerified] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [controlTokenState, setControlTokenState] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [paymentKind, setPaymentKind] = useState<'extension_1m' | 'vip_pass' | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [lastInteraction, setLastInteraction] = useState<GameplayInteractionEvent | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [mobileTab, setMobileTab] = useState<MobileTab>('interactions');
  const [streamMetrics, setStreamMetrics] = useState<{ fps: number; pingMs: number }>({
    fps: 0,
    pingMs: 0,
  });

  const prevGracePlayerRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Restore logged-in user session automatically on boot / F5
  useEffect(() => {
    const existingToken = getUserToken();
    if (!existingToken) return;

    let active = true;
    void apiRequest<{ user: PublicUser; controlToken: string | null }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        setUser(res.user);
        if (res.controlToken) {
          setControlToken(res.controlToken);
          setControlTokenState(res.controlToken);
        }
      })
      .catch((err: Error & { status?: number }) => {
        if (!active) return;
        if (err.status === 401 || err.status === 404) {
          setUserToken(null);
          setControlToken(null);
          setControlTokenState(null);
          setUser(null);
        }
      });

    return () => {
      active = false;
    };
  }, []);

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
  } = useStreamSocket({
    enabled: gateVerified,
    onControlReset: handleControlReset,
    onPaymentConfirmed: handlePaymentConfirmed,
    onInteraction: handleInteractionEvent,
  });

  // Keep WebSocket authenticated once user restores or enters stream
  useEffect(() => {
    if (gateVerified && connected && user) {
      syncAuth();
    }
  }, [gateVerified, connected, user, syncAuth]);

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
        text: 'Controle autorizado! Clique na tela do jogo ou use o modo DualSense no celular.',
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

  const handleMetricsUpdate = useCallback((metrics: { fps: number; pingMs: number }) => {
    setStreamMetrics((prev) =>
      prev.fps === metrics.fps && prev.pingMs === metrics.pingMs ? prev : metrics
    );
  }, []);

  if (!gateVerified) {
    return (
      <GateOverlay
        user={user}
        onUserUpdated={setUser}
        onVerified={() => setGateVerified(true)}
      />
    );
  }

  const session = state?.session;
  const userQueueEntry = user ? state?.queue.find((q) => q.userId === user.id) : null;
  const isGraceForUser =
    Boolean(user) && session?.phase === 'grace' && session.activePlayerId === user?.id;
  const isPlayingForUser =
    Boolean(user) && session?.phase === 'playing' && session.activePlayerId === user?.id;

  return (
    <div className={styles.appShell}>
      <HeaderBar
        connected={connected}
        state={state}
        remainingSec={remainingSec}
        user={user}
        onOpenAuth={() => setShowAuthModal(true)}
        onOpenAccount={() => setShowAccountModal(true)}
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
            onMetricsUpdate={handleMetricsUpdate}
          />

          {/* Mobile Quick Status Strip directly under video */}
          <section className={styles.mobileQuickStrip} aria-label="Resumo rápido da partida">
            <div className={styles.quickMetaRow}>
              <div className={styles.quickPlayer}>
                <span className={styles.quickLabel}>Jogando</span>
                <strong className={styles.quickName}>
                  {session?.activeUsername || 'Sala livre'}
                </strong>
              </div>

              <div className={`${styles.quickMetrics} tabular`}>
                <span className={styles.quickMetricItem}>
                  <Gauge size={12} color="var(--accent-green)" />
                  <span>{streamMetrics.fps > 0 ? `${streamMetrics.fps} FPS` : '-- FPS'}</span>
                </span>
                <span className={styles.quickMetricItem}>
                  <Wifi size={12} color="var(--accent-gold)" />
                  <span>{streamMetrics.pingMs > 0 ? `${streamMetrics.pingMs}ms` : '--ms'}</span>
                </span>
                <span className={styles.quickTimer}>
                  <Clock size={12} />
                  <span>{session?.phase === 'idle' ? '--:--' : formatCountdown(remainingSec)}</span>
                </span>
              </div>
            </div>

            <div className={styles.quickActionRow}>
              {isGraceForUser ? (
                <button
                  type="button"
                  className={styles.quickBtnGreen}
                  disabled={busyAction === 'claim'}
                  onClick={() => void handleClaimTurn()}
                >
                  <Play size={14} />
                  <span>{busyAction === 'claim' ? 'Assumindo...' : 'Assumir Controle'}</span>
                </button>
              ) : userQueueEntry ? (
                <button
                  type="button"
                  className={styles.quickBtnDanger}
                  disabled={busyAction === 'leave'}
                  onClick={() => void handleLeaveQueue()}
                >
                  <span>
                    {isPlayingForUser
                      ? 'Encerrar Vez'
                      : `Na fila #${userQueueEntry.position} · Sair`}
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className={styles.quickBtnSecondary}
                    disabled={busyAction === 'join_free'}
                    onClick={() => (user ? void handleJoinQueue('free') : setShowAuthModal(true))}
                  >
                    <Users size={14} />
                    <span>Fila Gratuita</span>
                  </button>
                  <button
                    type="button"
                    className={styles.quickBtnOrange}
                    disabled={busyAction === 'join_pass'}
                    onClick={() => {
                      if (!user) {
                        setShowAuthModal(true);
                      } else if (user.passes > 0) {
                        void handleJoinQueue('pass');
                      } else {
                        setPaymentKind('vip_pass');
                      }
                    }}
                  >
                    <Ticket size={14} />
                    <span>
                      {user && user.passes > 0 ? `Usar Passe (${user.passes})` : 'Passe R$ 9,90'}
                    </span>
                  </button>
                </>
              )}
            </div>
          </section>

          {/* Mobile Unified Navigation Bar */}
          <nav className={styles.mobileTabBar} aria-label="Navegação mobile">
            <button
              type="button"
              className={`${styles.mobileTabBtn} ${
                mobileTab === 'interactions' ? styles.mobileTabBtnActive : ''
              }`}
              onClick={() => setMobileTab('interactions')}
            >
              <Flame size={14} />
              <span>Interações</span>
            </button>
            <button
              type="button"
              className={`${styles.mobileTabBtn} ${
                mobileTab === 'queue' ? styles.mobileTabBtnActive : ''
              }`}
              onClick={() => setMobileTab('queue')}
            >
              <ListOrdered size={14} />
              <span>Fila</span>
            </button>
            <button
              type="button"
              className={`${styles.mobileTabBtn} ${
                mobileTab === 'chat' ? styles.mobileTabBtnActive : ''
              }`}
              onClick={() => setMobileTab('chat')}
            >
              <MessageSquare size={14} />
              <span>Chat</span>
            </button>
            <button
              type="button"
              className={`${styles.mobileTabBtn} ${
                mobileTab === 'music' ? styles.mobileTabBtnActive : ''
              }`}
              onClick={() => setMobileTab('music')}
            >
              <Music size={14} />
              <span>Música</span>
            </button>
            <button
              type="button"
              className={`${styles.mobileTabBtn} ${
                mobileTab === 'ranking' ? styles.mobileTabBtnActive : ''
              }`}
              onClick={() => setMobileTab('ranking')}
            >
              <Trophy size={14} />
              <span>Ranking</span>
            </button>
          </nav>

          <div
            className={`${styles.desktopDeckWrap} ${
              mobileTab !== 'interactions' ? styles.hideOnMobile : ''
            }`}
          >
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
        </div>

        <div
          className={`${styles.sideColumn} ${
            mobileTab === 'interactions' ? styles.hideOnMobile : ''
          }`}
        >
          <CommunitySidebar
            user={user}
            state={state}
            remainingSec={remainingSec}
            externalTab={mobileTab === 'interactions' ? undefined : mobileTab}
            onTabChange={(next) => setMobileTab(next)}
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

      {showAccountModal && user && (
        <AccountModal
          user={user}
          onClose={() => setShowAccountModal(false)}
          onBuyPass={() => setPaymentKind('vip_pass')}
          onLogout={handleLogout}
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
