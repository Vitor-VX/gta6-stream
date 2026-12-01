import { Clock, Gamepad2, LogIn, LogOut, Ticket, Users } from 'lucide-react';
import type { PublicUser, ServerStateSnapshot } from '../../shared/types';
import styles from './HeaderBar.module.css';

interface HeaderBarProps {
  connected: boolean;
  state: ServerStateSnapshot | null;
  remainingSec: number;
  user: PublicUser | null;
  onOpenAuth: () => void;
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
  onLogout,
}: HeaderBarProps) {
  const session = state?.session;
  const isGrace = session?.phase === 'grace';
  const isPlaying = session?.phase === 'playing';

  return (
    <header className={styles.header}>
      <div className={styles.brandZone}>
        <span className={styles.brandLink}>
          <Gamepad2 size={20} className={styles.brandIcon} />
          <span>ViceStream VI</span>
        </span>

        <div className={styles.liveMeta}>
          <span
            className={`${styles.liveIndicator} ${!connected ? styles.liveIndicatorOffline : ''}`}
          >
            <span className={styles.dot} />
            <span>{connected ? 'Ao Vivo' : 'Reconectando'}</span>
          </span>
          <span className={styles.sep} aria-hidden="true">
            ·
          </span>
          <span className="tabular">
            <Users size={13} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />
            {state?.onlineCount ?? 1} online
          </span>
          <span className={styles.sep} aria-hidden="true">
            ·
          </span>
          <span className="tabular">{state?.queueCount ?? 0} na fila</span>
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
            <span className={`${styles.timerValue} ${isGrace ? styles.timerValueGrace : ''}`}>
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
            <div className={styles.userSummary}>
              <span className={styles.usernameText}>{user.username}</span>
              <span className={styles.sep} aria-hidden="true">
                ·
              </span>
              <span className={`${styles.passCount} tabular`}>
                <Ticket size={13} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />
                {user.passes} {user.passes === 1 ? 'passe' : 'passes'}
              </span>
            </div>
            <button type="button" className={styles.ghostBtn} onClick={onLogout}>
              <LogOut size={14} />
              <span>Sair</span>
            </button>
          </>
        ) : (
          <button type="button" className={styles.primaryBtn} onClick={onOpenAuth}>
            <LogIn size={15} />
            <span>Entrar / Criar Conta</span>
          </button>
        )}
      </div>
    </header>
  );
}
