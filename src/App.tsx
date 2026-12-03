import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crown,
  Gauge,
  ListOrdered,
  Loader2,
  MessageSquare,
  Play,
  Ticket,
  Trophy,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import type { PublicUser } from '../shared/types';
import styles from './App.module.css';
import { AccountModal } from './components/AccountModal';
import { AdminModal } from './components/AdminModal';
import { AuthModal } from './components/AuthModal';
import { CommunitySidebar, type SidebarTab } from './components/CommunitySidebar';
import { ControlPlayGuard } from './components/ControlPlayGuard';
import { GateOverlay } from './components/GateOverlay';
import { formatCountdown, HeaderBar } from './components/HeaderBar';
import { InteractionDeck } from './components/InteractionDeck';
import { PriorityPassModal } from './components/PriorityPassModal';
import { StreamPlayer } from './components/StreamPlayer';
import {
  useStreamSocket,
  type ControlResetInfo,
  type PassRefundInfo,
} from './hooks/useStreamSocket';
import {
  apiRequest,
  clearControlSessionAuth,
  getControlToken,
  getUserToken,
  setControlSessionGrant,
  setControlToken,
  setUserToken,
} from './utils/api';
import { navigateTo, useAppRoute } from './utils/router';
import { soundEngine } from './utils/soundEngine';

export default function App() {
  const route = useAppRoute();
  const isLobbyRoute = route.name === 'lobby';

  const [gateVerified, setGateVerified] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [controlTokenState, setControlTokenState] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showAdminModal, setShowAdminModal] = useState(false);
  const [paymentModalKind, setPaymentModalKind] = useState<'pass_20m' | 'extension_1m' | null>(
    null
  );
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [mobileTab, setMobileTab] = useState<SidebarTab>('chat');
  const [turnAudioBlocked, setTurnAudioBlocked] = useState(false);
  const [streamMetrics, setStreamMetrics] = useState<{
    fps: number;
    pingMs: number;
    packetLossPct: number;
  }>({
    fps: 0,
    pingMs: 0,
    packetLossPct: 0,
  });

  const prevGracePlayerRef = useRef<string | null>(null);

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
          clearControlSessionAuth();
          setControlTokenState(null);
          setUser(null);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const handleControlReset = useCallback((info: ControlResetInfo) => {
    if (info.previousPlayerId && user && info.previousPlayerId !== user.id) {
      return;
    }
    setControlTokenState(null);
    clearControlSessionAuth();
  }, [user]);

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

  const handlePassRefunded = useCallback((info: PassRefundInfo) => {
    setUser((prev) =>
      prev
        ? {
            ...prev,
            passes: info.passes,
            passInventory: info.passInventory,
          }
        : prev
    );
    setNotice({
      kind: 'success',
      text: `Você manteve seu Passe Prioritário (${info.minutes} min) guardado na conta para a próxima vez.`,
    });
  }, []);

  const {
    connected,
    reconnecting,
    reconnectAttempt,
    state,
    socketError,
    clearSocketError,
    syncAuth,
    sendChatMessage,
  } = useStreamSocket({
    enabled: gateVerified && isLobbyRoute,
    onControlReset: handleControlReset,
    onPaymentConfirmed: handlePaymentConfirmed,
    onPassRefunded: handlePassRefunded,
  });

  useEffect(() => {
    if (gateVerified && isLobbyRoute && connected && user) {
      syncAuth();
    }
  }, [gateVerified, isLobbyRoute, connected, user, syncAuth]);

  useEffect(() => {
    if (!gateVerified || !isLobbyRoute) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => window.clearInterval(timer);
  }, [gateVerified, isLobbyRoute]);

  useEffect(() => {
    if (socketError) {
      setNotice({ kind: 'error', text: socketError });
      clearSocketError();
    }
  }, [socketError, clearSocketError]);

  useEffect(() => {
    const session = state?.session;
    if (!session || !user) return;
    if (
      session.phase === 'grace' &&
      session.activePlayerId === user.id &&
      prevGracePlayerRef.current !== user.id
    ) {
      setNotice({
        kind: 'success',
        text: `É a sua vez, ${user.username}! Clique em "Assumir Controle" antes do tempo limite.`,
      });
      void soundEngine.playTurnReadyCue().then((played) => {
        setTurnAudioBlocked(!played);
      });
    } else if (session.phase !== 'grace' || session.activePlayerId !== user.id) {
      setTurnAudioBlocked(false);
    }
    prevGracePlayerRef.current = session.phase === 'grace' ? session.activePlayerId : null;
  }, [state?.session, user]);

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
      clearControlSessionAuth();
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
    void soundEngine.unlock();
    setUser(loggedUser);
    syncAuth();
    setNotice({ kind: 'success', text: `Conectado como ${loggedUser.username}.` });
  };

  const handleLogout = () => {
    setUserToken(null);
    clearControlSessionAuth();
    setControlTokenState(null);
    setUser(null);
    syncAuth();
  };

  const handleJoinQueue = async (type: 'free' | 'pass') => {
    void soundEngine.unlock();
    setBusyAction(type === 'pass' ? 'join_pass' : 'join_free');
    setNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        passes: number;
        passInventory: number[];
      }>('/api/queue/join', {
        method: 'POST',
        body: JSON.stringify({ type }),
      });
      setUser((prev) =>
        prev ? { ...prev, passes: res.passes, passInventory: res.passInventory || [] } : prev
      );
      soundEngine.playJoinQueueCue();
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
    void soundEngine.unlock();
    setBusyAction('leave');
    try {
      const res = await apiRequest<{
        ok: boolean;
        passes: number;
        passInventory: number[];
      }>('/api/queue/leave', { method: 'POST' });
      clearControlSessionAuth();
      setControlTokenState(null);
      setUser((prev) =>
        prev ? { ...prev, passes: res.passes, passInventory: res.passInventory || [] } : prev
      );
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
    void soundEngine.unlock();
    setBusyAction('claim');
    setNotice(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        controlToken: string;
        sessionId: string;
      }>('/api/queue/claim', {
        method: 'POST',
      });
      setControlToken(res.controlToken);
      setControlTokenState(res.controlToken);
      if (user && res.sessionId) {
        setControlSessionGrant({
          sessionId: res.sessionId,
          userId: user.id,
          grantedAt: Date.now(),
        });
      }
      setTurnAudioBlocked(false);
      void soundEngine.playTurnClaimedCue();
      navigateTo('/play');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível assumir o controle.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenPlayPage = async () => {
    if (!user) return;
    void soundEngine.unlock();
    try {
      const token = getControlToken();
      const verifyRes = await apiRequest<{
        authorized: boolean;
        controlToken: string;
        sessionId: string;
      }>('/api/control/verify', {
        method: 'POST',
        body: JSON.stringify({ controlToken: token || undefined }),
      });
      if (!verifyRes.authorized || !verifyRes.controlToken || !verifyRes.sessionId) {
        throw new Error('Sessão de controle indisponível.');
      }
      setControlToken(verifyRes.controlToken);
      setControlTokenState(verifyRes.controlToken);
      setControlSessionGrant({
        sessionId: verifyRes.sessionId,
        userId: user.id,
        grantedAt: Date.now(),
      });
      navigateTo('/play');
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível abrir a tela de jogo.',
      });
    }
  };

  const handlePaid = (updatedPasses: number, updatedInventory: number[]) => {
    setUser((prev) =>
      prev ? { ...prev, passes: updatedPasses, passInventory: updatedInventory } : prev
    );
  };

  const handleMetricsUpdate = useCallback(
    (metrics: { fps: number; pingMs: number; packetLossPct: number }) => {
      setStreamMetrics((prev) =>
        prev.fps === metrics.fps &&
        prev.pingMs === metrics.pingMs &&
        prev.packetLossPct === metrics.packetLossPct
          ? prev
          : metrics
      );
    },
    []
  );

  if (route.name === 'play') {
    return (
      <ControlPlayGuard
        routeSessionId={route.sessionId}
        currentUser={user}
        onExitToLobby={(reasonNotice) => {
          setGateVerified(true);
          setControlTokenState(null);
          if (reasonNotice) {
            setNotice({ kind: 'success', text: reasonNotice });
          }
        }}
      />
    );
  }

  if (!gateVerified) {
    return (
      <GateOverlay
        user={user}
        onUserUpdated={setUser}
        onVerified={() => {
          void soundEngine.unlock();
          setGateVerified(true);
        }}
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
        onOpenAdmin={() => setShowAdminModal(true)}
        onLogout={handleLogout}
      />

      {!connected && (
        <div className={styles.reconnectBanner} role="status">
          <Loader2 size={14} className={styles.spinIcon} />
          <span>
            Procurando conexão em tempo real com o servidor... Reconectando automaticamente
            {reconnectAttempt > 1 ? ` (tentativa ${reconnectAttempt})` : ''}
          </span>
        </div>
      )}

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
            socketConnected={connected && !reconnecting}
            onlineCount={state?.onlineCount ?? 1}
            canControl={canControl}
            isOwner={user?.role === 'owner'}
            activeUsername={state?.session.activeUsername ?? null}
            sessionPhase={state?.session.phase ?? 'idle'}
            turnAudioBlocked={turnAudioBlocked}
            onUnlockTurnAudio={() => {
              setTurnAudioBlocked(false);
              void soundEngine.playTurnReadyCue();
            }}
            adSettings={state?.adSettings}
            onMetricsUpdate={handleMetricsUpdate}
          />

          <section className={styles.mobileQuickStrip} aria-label="Resumo rápido da partida">
            <div className={styles.quickMetaRow}>
              <div className={styles.quickPlayer}>
                <span className={styles.quickLabel}>Jogando</span>
                <strong className={styles.quickName}>
                  {session?.activeUsername || 'Sala livre'}
                </strong>
                {session?.activeUserRole === 'owner' && (
                  <Crown size={12} color="var(--accent-gold)" />
                )}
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
                {streamMetrics.packetLossPct >= 1.5 && (
                  <span className={styles.quickLossWarn}>
                    <AlertTriangle size={12} />
                    <span>{streamMetrics.packetLossPct.toFixed(1)}%</span>
                  </span>
                )}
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
              ) : isPlayingForUser ? (
                <>
                  <button
                    type="button"
                    className={styles.quickBtnGreen}
                    onClick={() => void handleOpenPlayPage()}
                  >
                    <Play size={14} />
                    <span>Jogar Agora</span>
                  </button>
                  <button
                    type="button"
                    className={styles.quickBtnDanger}
                    disabled={busyAction === 'leave'}
                    onClick={() => void handleLeaveQueue()}
                  >
                    <span>Encerrar Vez</span>
                  </button>
                </>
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
                    className={styles.quickBtnGold}
                    disabled={busyAction === 'join_pass'}
                    onClick={() => {
                      if (!user) {
                        setShowAuthModal(true);
                      } else if (user.passInventory.length > 0) {
                        void handleJoinQueue('pass');
                      } else {
                        setPaymentModalKind('pass_20m');
                      }
                    }}
                  >
                    <Ticket size={14} />
                    <span>
                      {user && user.passInventory.length > 0
                        ? `Usar Passe (${user.passInventory[0]}m)`
                        : 'Fila Prioritária'}
                    </span>
                  </button>
                </>
              )}
            </div>
          </section>

          <div className={styles.desktopDeckWrap}>
            <InteractionDeck
              user={user}
              state={state}
              remainingSec={remainingSec}
              busyAction={busyAction}
              onRequireAuth={() => setShowAuthModal(true)}
              onJoinQueue={(type) => void handleJoinQueue(type)}
              onLeaveQueue={() => void handleLeaveQueue()}
              onClaimTurn={() => void handleClaimTurn()}
              onOpenPlayPage={() => void handleOpenPlayPage()}
              onOpenPriorityPass={() => setPaymentModalKind('pass_20m')}
              onOpenExtension={() => setPaymentModalKind('extension_1m')}
            />
          </div>

          <nav className={styles.mobileTabBar} aria-label="Navegação mobile">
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
                mobileTab === 'queue' ? styles.mobileTabBtnActive : ''
              }`}
              onClick={() => setMobileTab('queue')}
            >
              <ListOrdered size={14} />
              <span>Fila ({state?.queueCount ?? 0})</span>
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
        </div>

        <div className={styles.sideColumn}>
          <CommunitySidebar
            user={user}
            state={state}
            remainingSec={remainingSec}
            externalTab={mobileTab}
            onTabChange={(next) => setMobileTab(next)}
            onRequireAuth={() => setShowAuthModal(true)}
            onSendChat={sendChatMessage}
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
          onBuyPass={() => setPaymentModalKind('pass_20m')}
          onOpenAdmin={() => setShowAdminModal(true)}
          onLogout={handleLogout}
        />
      )}

      {paymentModalKind && (
        <PriorityPassModal
          initialKind={paymentModalKind}
          user={user}
          onClose={() => setPaymentModalKind(null)}
          onPaid={handlePaid}
          onUseExistingPass={() => void handleJoinQueue('pass')}
        />
      )}

      {showAdminModal && (
        <AdminModal
          user={user}
          onClose={() => setShowAdminModal(false)}
          onOwnerAuthenticated={handleAuthenticated}
        />
      )}
    </div>
  );
}
