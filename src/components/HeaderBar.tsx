import { Clock, Flame, LogIn, LogOut, Ticket, User, Users } from 'lucide-react';
import type { PublicUser, ServerStateSnapshot } from '../../shared/types';
import styles from './HeaderBar.module.css';

interface HeaderBarProps {
  connected: boolean;
  state: ServerStateSnapshot | null;
  remainingSec: number;
  user: PublicUser | null;
  onOpenAuth: () => void;
  onOpenAccount: () => void;
  onLogout: () => void;
}

export function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function HeaderBar({
  connected,
  state,
  remainingSec,
  user,
  onOpenAuth,
  onOpenAccount,
  onLogout,
}: HeaderBarProps) {
  const session = state?.session;
  const isGrace = session?.phase === 'grace';
  const isPlaying = session?.phase === 'playing';
  const isCritical = isPlaying && remainingSec > 0 && remainingSec <= 15;

  return (
    <header className={styles.header}>
      <div className={styles.brandZone}>
        <span className={styles.brandLink}>
          <span className={styles.brandMark}>
            <Flame size={17} />
          </span>
          <span>Ludora</span>
        </span>

        <div className={styles.liveMeta}>
          <span
            className={`${styles.liveIndicator} ${!connected ? styles.liveIndicatorOffline : ''}`}
          >
            <span className={styles.dot} />
            <span>{connected ? 'AO VIVO' : 'RECONECTANDO'}</span>
          </span>
          <span className={styles.sep} aria-hidden="true">
            ·
          </span>
          <span className={`${styles.metaCounter} tabular`}>
            <Users size={13} />
            <span>{state?.onlineCount ?? 1}</span>
            <span className={styles.hideMobile}>online</span>
          </span>
          <span className={`${styles.sep} ${styles.hideMobile}`} aria-hidden="true">
            ·
          </span>
          <span className={`${styles.metaCounter} ${styles.hideMobile} tabular`}>
            {state?.queueCount ?? 0} na fila
          </span>
        </div>
      </div>

      <div className={styles.sessionZone}>
        <div className={styles.sessionItem}>
          <span>Jogando:</span>
          <span className={styles.sessionHighlight}>
            {session?.activeUsername || 'Sala livre'}
          </span>
        </div>

        {(isPlaying || isGrace) && (
          <div className={styles.sessionItem}>
            <Clock size={14} />
            <span>{isGrace ? 'Carência' : 'Restante'}</span>
            <span
              className={`${styles.timerValue} ${isGrace ? styles.timerValueGrace : ''} ${
                isCritical ? styles.timerValueCritical : ''
              }`}
            >
              {formatCountdown(remainingSec)}
            </span>
          </div>
        )}

        <div className={styles.sessionItem}>
          <span>Próximo:</span>
          <span className={styles.sessionHighlight}>
            {state?.nextPlayer?.username || 'Aguardando'}
          </span>
        </div>
      </div>

      <div className={styles.accountZone}>
        {user ? (
          <>
            <button
              type="button"
              className={styles.accountBtn}
              onClick={onOpenAccount}
              title="Abrir Minha Conta"
            >
              <User size={14} className={styles.accountIcon} />
              <span className={styles.usernameText}>{user.username}</span>
              <span className={`${styles.passBadge} tabular`}>
                <Ticket size={12} />
                <span>{user.passes}</span>
              </span>
            </button>
            <button
              type="button"
              className={styles.ghostBtn}
              onClick={onLogout}
              aria-label="Sair da conta"
            >
              <LogOut size={14} />
              <span className={styles.hideMobile}>Sair</span>
            </button>
          </>
        ) : (
          <button type="button" className={styles.primaryBtn} onClick={onOpenAuth}>
            <LogIn size={15} />
            <span>Entrar</span>
          </button>
        )}
      </div>
    </header>
  );
}
