import { CheckCircle2, Clock, Crown, LogOut, Shield, ShieldCheck, Ticket, User, X } from 'lucide-react';
import { TERMS_VERSION, type PublicUser } from '../../shared/types';
import styles from './Modal.module.css';

interface AccountModalProps {
  user: PublicUser;
  onClose: () => void;
  onBuyPass: () => void;
  onOpenAdmin: () => void;
  onLogout: () => void;
}

function formatDuration(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

export function AccountModal({
  user,
  onClose,
  onBuyPass,
  onOpenAdmin,
  onLogout,
}: AccountModalProps) {
  const termsSynced = user.termsAcceptedVersion === TERMS_VERSION;
  const isOwner = user.role === 'owner';

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
    >
      <div className={styles.modal}>
        <div className={styles.modalHeader}>
          <h2 id="account-modal-title" className={styles.modalTitle}>
            {isOwner ? (
              <Crown size={18} color="var(--accent-gold)" />
            ) : (
              <User size={18} color="var(--accent-orange)" />
            )}
            <span>Minha Conta</span>
          </h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className={styles.modalBody}>
          <div className={styles.accountHero}>
            <div>
              <div className={styles.accountName}>
                <span>{user.username}</span>
                {isOwner && (
                  <span className={styles.ownerTag}>
                    <Crown size={10} />
                    <span>Dono</span>
                  </span>
                )}
              </div>
              <div className={styles.accountMeta}>
                Membro desde {new Date(user.createdAt).toLocaleDateString('pt-BR')}
              </div>
            </div>
            <span className={styles.accountStatusBadge}>
              <ShieldCheck size={13} />
              <span>Sessão ativa</span>
            </span>
          </div>

          <div className={styles.statsGrid} style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className={styles.statBox}>
              <span className={styles.statBoxLabel}>
                <Ticket size={13} color="var(--accent-gold)" />
                <span>Passes Guardados</span>
              </span>
              <span className={`${styles.statBoxVal} tabular`} style={{ color: 'var(--accent-gold)' }}>
                {user.passInventory.length > 0
                  ? user.passInventory.map((m) => `${m}m`).join(', ')
                  : '0'}
              </span>
            </div>
            <div className={styles.statBox}>
              <span className={styles.statBoxLabel}>
                <Clock size={13} color="var(--accent-green)" />
                <span>Tempo jogado</span>
              </span>
              <span className={`${styles.statBoxVal} tabular`}>
                {formatDuration(user.totalPlaySeconds)}
              </span>
            </div>
          </div>

          <div className={styles.termsStatusCard}>
            <CheckCircle2
              size={15}
              color={termsSynced ? 'var(--accent-green)' : 'var(--accent-gold)'}
            />
            <div>
              <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--text-primary)' }}>
                {termsSynced
                  ? `Termos +18 v${TERMS_VERSION} confirmados na conta`
                  : `Termos v${TERMS_VERSION} aguardando sincronização`}
              </div>
              {user.termsAcceptedAt && (
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Confirmado em {new Date(user.termsAcceptedAt).toLocaleString('pt-BR')}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={() => {
              onClose();
              onOpenAdmin();
            }}
          >
            <Shield size={14} color="var(--accent-gold)" />
            <span>{isOwner ? 'Abrir Painel do Dono' : 'Acesso Administrativo (Dono)'}</span>
          </button>

          <div className={styles.modalActionsRow}>
            <button
              type="button"
              className={styles.submitBtn}
              onClick={() => {
                onClose();
                onBuyPass();
              }}
            >
              <Ticket size={15} />
              <span>Fila Prioritária</span>
            </button>
            <button
              type="button"
              className={styles.dangerOutlineBtn}
              onClick={() => {
                onLogout();
                onClose();
              }}
            >
              <LogOut size={15} />
              <span>Sair da Conta</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
