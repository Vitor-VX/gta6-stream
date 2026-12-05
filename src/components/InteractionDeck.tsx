import {
  ClockPlus,
  Crown,
  LogOut,
  Play,
  ShieldCheck,
  Ticket,
  Users,
} from 'lucide-react';
import type { PublicUser, ServerStateSnapshot } from '../../shared/types';
import { useStreamQuality } from '../utils/streamQuality';
import { formatCountdown } from './HeaderBar';
import styles from './InteractionDeck.module.css';
import { StreamQualityControl } from './StreamQualityControl';

interface InteractionDeckProps {
  user: PublicUser | null;
  state: ServerStateSnapshot | null;
  remainingSec: number;
  busyAction: string | null;
  onRequireAuth: () => void;
  onJoinQueue: (type: 'free' | 'pass') => void;
  onLeaveQueue: () => void;
  onClaimTurn: () => void;
  onOpenPlayPage?: () => void;
  onOpenPriorityPass: () => void;
  onOpenExtension: () => void;
}

export function InteractionDeck({
  user,
  state,
  remainingSec,
  busyAction,
  onRequireAuth,
  onJoinQueue,
  onLeaveQueue,
  onClaimTurn,
  onOpenPlayPage,
  onOpenPriorityPass,
  onOpenExtension,
}: InteractionDeckProps) {
  const queue = state?.queue || [];
  const session = state?.session;
  const userQueueEntry = user ? queue.find((q) => q.userId === user.id) : null;
  const isFirstInGrace =
    Boolean(user) && session?.phase === 'grace' && session.activePlayerId === user?.id;
  const isPlayingNow =
    Boolean(user) && session?.phase === 'playing' && session.activePlayerId === user?.id;

  const storedPasses = user?.passInventory || [];
  const [streamQuality, setStreamQuality] = useStreamQuality();

  return (
    <section className={styles.deck} aria-label="Controle de fila e prioridade">
      <div className={styles.infoColumn}>
        <div className={styles.queueHeadline}>
          <div className={styles.deckTitleGroup}>
            <h3 className={styles.deckTitle}>Controle de Fila e Turno</h3>
            <span className={styles.freeSessionBadge}>10 min grátis</span>
          </div>
          {userQueueEntry && (
            <span className={styles.queuePositionTag}>Posição #{userQueueEntry.position}</span>
          )}
        </div>

        <p className={styles.queueDesc}>
          {isFirstInGrace ? (
            `Sua vez chegou! Assuma o controle em ${formatCountdown(remainingSec)} ou a vez passa (passe guardado não é perdido).`
          ) : isPlayingNow ? (
            `Você está no comando da gameplay agora (${formatCountdown(remainingSec)} restantes).`
          ) : userQueueEntry ? (
            `Você está na fila ${
              userQueueEntry.type === 'pass'
                ? `Prioritária (${userQueueEntry.passMinutes ?? 20} min)`
                : 'Gratuita (10 min grátis)'
            }.`
          ) : (
            'Jogue 10 minutos de graça pela fila da comunidade ou entre na Fila Prioritária (#2 logo após quem está jogando) via Pix ou Cartão.'
          )}
        </p>

        {storedPasses.length > 0 && (
          <div className={styles.passInventoryStrip}>
            <Ticket size={13} color="var(--accent-gold)" />
            <span>
              Passes guardados na conta: {storedPasses.map((m) => `${m} min`).join(' · ')}
            </span>
          </div>
        )}

        {session?.activeUsername && (
          <div className={styles.activeBanner}>
            <ShieldCheck size={14} color="var(--accent-green)" />
            <span>
              Jogando agora: <strong>{session.activeUsername}</strong>
              {session.activeUserRole === 'owner' && (
                <span className={styles.ownerInlineTag}>
                  <Crown size={11} />
                  <span>Dono</span>
                </span>
              )}
            </span>
          </div>
        )}
      </div>

      <div className={styles.actionsColumn}>
        {isFirstInGrace && (
          <button
            type="button"
            className={styles.btnPrimaryGreen}
            disabled={busyAction === 'claim'}
            onClick={onClaimTurn}
          >
            <Play size={15} />
            <span>{busyAction === 'claim' ? 'Assumindo...' : 'Assumir Controle Agora'}</span>
          </button>
        )}

        {isPlayingNow && onOpenPlayPage && (
          <button
            type="button"
            className={styles.btnPrimaryGreen}
            onClick={onOpenPlayPage}
          >
            <Play size={15} />
            <span>Abrir Tela de Jogo</span>
          </button>
        )}

        {!userQueueEntry && (
          <div className={styles.actionRow}>
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={busyAction === 'join_free'}
              onClick={() => (user ? onJoinQueue('free') : onRequireAuth())}
            >
              <Users size={15} />
              <span>Fila Gratuita (10m)</span>
            </button>

            {storedPasses.length > 0 ? (
              <button
                type="button"
                className={styles.btnPrimaryOrange}
                disabled={busyAction === 'join_pass'}
                onClick={() => onJoinQueue('pass')}
              >
                <Ticket size={15} />
                <span>Usar Passe ({storedPasses[0]} min)</span>
              </button>
            ) : (
              <button
                type="button"
                className={styles.btnPrimaryGold}
                onClick={() => (user ? onOpenPriorityPass() : onRequireAuth())}
              >
                <Ticket size={15} />
                <span>Fila Prioritária</span>
              </button>
            )}
          </div>
        )}

        <div className={styles.actionRow}>
          <button
            type="button"
            className={styles.btnExtend}
            disabled={session?.phase !== 'playing'}
            onClick={() => (user ? onOpenExtension() : onRequireAuth())}
          >
            <ClockPlus size={14} />
            <span>+1 min (R$ 2,00)</span>
          </button>

          {userQueueEntry ? (
            <button
              type="button"
              className={styles.btnLeave}
              disabled={busyAction === 'leave'}
              onClick={onLeaveQueue}
            >
              <LogOut size={14} />
              <span>{isPlayingNow ? 'Encerrar Vez' : 'Sair da Fila'}</span>
            </button>
          ) : (
            <button
              type="button"
              className={styles.btnSecondary}
              onClick={() => (user ? onOpenPriorityPass() : onRequireAuth())}
            >
              <Ticket size={14} />
              <span>Ver Planos de Passe</span>
            </button>
          )}
        </div>

        <StreamQualityControl
          value={streamQuality}
          onChange={setStreamQuality}
          variant="card"
          label="Qualidade do vídeo"
        />
      </div>
    </section>
  );
}
