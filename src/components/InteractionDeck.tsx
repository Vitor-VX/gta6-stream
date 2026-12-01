import { useState } from 'react';
import {
  BellRing,
  ClockPlus,
  HeartHandshake,
  LogOut,
  Play,
  Skull,
  Ticket,
  Users,
  Volume2,
  Zap,
} from 'lucide-react';
import {
  INTERACTION_CATALOG,
  type InteractionCategory,
  type PublicUser,
  type ServerStateSnapshot,
} from '../../shared/types';
import { formatCountdown } from './HeaderBar';
import styles from './InteractionDeck.module.css';

interface InteractionDeckProps {
  user: PublicUser | null;
  state: ServerStateSnapshot | null;
  remainingSec: number;
  busyAction: string | null;
  onRequireAuth: () => void;
  onJoinQueue: (type: 'free' | 'pass') => void;
  onLeaveQueue: () => void;
  onClaimTurn: () => void;
  onTriggerInteraction: (category: InteractionCategory, actionKey: string) => void;
  onOpenPayment: (kind: 'extension_1m' | 'vip_pass') => void;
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
  onTriggerInteraction,
  onOpenPayment,
}: InteractionDeckProps) {
  const [activeCategory, setActiveCategory] = useState<InteractionCategory>('troll');

  const queue = state?.queue || [];
  const session = state?.session;
  const userQueueEntry = user ? queue.find((q) => q.userId === user.id) : null;
  const isFirstInGrace =
    Boolean(user) &&
    session?.phase === 'grace' &&
    session.activePlayerId === user?.id;
  const isPlayingNow =
    Boolean(user) &&
    session?.phase === 'playing' &&
    session.activePlayerId === user?.id;

  const filteredItems = INTERACTION_CATALOG.filter((item) => item.category === activeCategory);

  const handleInteractionClick = (category: InteractionCategory, actionKey: string) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    onTriggerInteraction(category, actionKey);
  };

  return (
    <section className={styles.deck} aria-label="Fila de controle e interações da gameplay">
      <div className={styles.queueControls}>
        <div className={styles.queueHeadline}>
          <h3 className={styles.deckTitle}>Controle de Fila e Turno</h3>
          {userQueueEntry && (
            <span className={styles.queuePositionTag}>
              Posição #{userQueueEntry.position}
            </span>
          )}
        </div>

        <p className={styles.queueDesc}>
          {isFirstInGrace
            ? `Sua vez chegou. Assuma o controle em ${formatCountdown(remainingSec)} antes da passagem de turno.`
            : isPlayingNow
              ? `Você está no comando da gameplay (${formatCountdown(remainingSec)} restantes).`
              : userQueueEntry
                ? `Aguardando na fila (${userQueueEntry.type === 'pass' ? 'Passe Prioritário' : 'Gratuita'}).`
                : 'Fila gratuita (3m base / até 10m) ou Passe Prioritário (10m e fura fila).'}
        </p>

        <div className={styles.actionStack}>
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

          {!userQueueEntry && (
            <div className={styles.actionRow}>
              <button
                type="button"
                className={styles.btnSecondary}
                disabled={busyAction === 'join_free'}
                onClick={() => (user ? onJoinQueue('free') : onRequireAuth())}
              >
                <Users size={14} />
                <span>Fila Gratuita</span>
              </button>

              {user && user.passes > 0 ? (
                <button
                  type="button"
                  className={styles.btnPrimaryOrange}
                  disabled={busyAction === 'join_pass'}
                  onClick={() => onJoinQueue('pass')}
                >
                  <Ticket size={14} />
                  <span>Usar Passe ({user.passes})</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.btnPrimaryGold}
                  onClick={() => (user ? onOpenPayment('vip_pass') : onRequireAuth())}
                >
                  <Ticket size={14} />
                  <span>Passe R$ 9,90</span>
                </button>
              )}
            </div>
          )}

          <div className={styles.actionRow}>
            <button
              type="button"
              className={styles.btnExtend}
              disabled={session?.phase !== 'playing'}
              onClick={() => (user ? onOpenPayment('extension_1m') : onRequireAuth())}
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
                onClick={() => (user ? onOpenPayment('vip_pass') : onRequireAuth())}
              >
                <Ticket size={14} />
                <span>Comprar Passe</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className={styles.interactionsArea}>
        <div className={styles.interactionsHeader}>
          <h3 className={styles.deckTitle}>Interações na Gameplay</h3>

          <div className={styles.categoryTabs} role="tablist" aria-label="Categorias de interação">
            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === 'troll'}
              className={`${styles.catTab} ${activeCategory === 'troll' ? styles.catTabTrollActive : ''}`}
              onClick={() => setActiveCategory('troll')}
            >
              <Skull size={14} />
              <span>Trollar a gameplay</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === 'scare_sound'}
              className={`${styles.catTab} ${activeCategory === 'scare_sound' ? styles.catTabSoundActive : ''}`}
              onClick={() => setActiveCategory('scare_sound')}
            >
              <Volume2 size={14} />
              <span>Susto / música / som</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeCategory === 'support'}
              className={`${styles.catTab} ${activeCategory === 'support' ? styles.catTabSupportActive : ''}`}
              onClick={() => setActiveCategory('support')}
            >
              <HeartHandshake size={14} />
              <span>Contribuir com a gameplay</span>
            </button>
          </div>
        </div>

        <div className={styles.actionGrid}>
          {filteredItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={styles.interactionBtn}
              disabled={busyAction === item.key}
              onClick={() => handleInteractionClick(item.category, item.key)}
            >
              <span className={styles.interactionLabel}>
                {item.category === 'troll' && <Zap size={13} color="var(--accent-red)" />}
                {item.category === 'scare_sound' && <BellRing size={13} color="var(--accent-gold)" />}
                {item.category === 'support' && <HeartHandshake size={13} color="var(--accent-green)" />}
                <span>{item.label}</span>
              </span>
              <span className={styles.interactionDesc}>{item.description}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
