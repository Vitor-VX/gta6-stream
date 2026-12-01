import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ClockPlus,
  Crown,
  Lock,
  Megaphone,
  RefreshCw,
  Shield,
  SkipForward,
  Ticket,
  Trash2,
  UserMinus,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import type { AdminOverviewSnapshot, AdSettings, PublicUser } from '../../shared/types';
import { apiRequest, setUserToken } from '../utils/api';
import styles from './Modal.module.css';

interface AdminModalProps {
  user: PublicUser | null;
  onClose: () => void;
  onOwnerAuthenticated: (owner: PublicUser) => void;
}

type AdminTab = 'overview' | 'users' | 'ads_logs';

export function AdminModal({ user, onClose, onOwnerAuthenticated }: AdminModalProps) {
  const isOwner = user?.role === 'owner';

  // Auth / bootstrap state
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [statusLoading, setStatusLoading] = useState(!isOwner);
  const [passcode, setPasscode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Dashboard state
  const [tab, setTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewSnapshot | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Ad settings form
  const [adEnabled, setAdEnabled] = useState(true);
  const [adDurationSec, setAdDurationSec] = useState(5);
  const [monetagZoneId, setMonetagZoneId] = useState('');

  useEffect(() => {
    if (isOwner) return;
    let active = true;
    setStatusLoading(true);
    void apiRequest<{ envConfigured: boolean; needsBootstrap: boolean }>('/api/admin/status')
      .then((res) => {
        if (!active) return;
        setNeedsBootstrap(res.needsBootstrap);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOwner]);

  const fetchOverview = useCallback(async () => {
    if (!isOwner) return;
    setLoadingOverview(true);
    try {
      const data = await apiRequest<AdminOverviewSnapshot>('/api/admin/overview');
      setOverview(data);
      setAdEnabled(data.adSettings.enabled);
      setAdDurationSec(data.adSettings.durationSec);
      setMonetagZoneId(data.adSettings.monetagZoneId);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar painel administrativo.');
    } finally {
      setLoadingOverview(false);
    }
  }, [isOwner]);

  useEffect(() => {
    if (!isOwner) return;
    void fetchOverview();
    const timer = window.setInterval(() => void fetchOverview(), 8000);
    return () => window.clearInterval(timer);
  }, [isOwner, fetchOverview]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setError(null);
    try {
      const endpoint = needsBootstrap ? '/api/admin/bootstrap' : '/api/admin/login';
      const res = await apiRequest<{ token: string; user: PublicUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ passcode }),
      });
      setUserToken(res.token);
      onOwnerAuthenticated(res.user);
      setPasscode('');
      setFeedback('Acesso de Dono/Administrador autenticado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação administrativa.');
    } finally {
      setAuthBusy(false);
    }
  };

  const runAdminAction = async (payload: Record<string, unknown>, successText: string) => {
    setActionBusy(String(payload.action));
    setError(null);
    setFeedback(null);
    try {
      await apiRequest('/api/admin/action', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setFeedback(successText);
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar ação administrativa.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSaveAdConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionBusy('ad_config');
    setError(null);
    setFeedback(null);
    try {
      await apiRequest<{ ok: boolean; adSettings: AdSettings }>('/api/admin/ad-config', {
        method: 'POST',
        body: JSON.stringify({
          enabled: adEnabled,
          durationSec: Number(adDurationSec),
          monetagZoneId: monetagZoneId.trim(),
        }),
      });
      setFeedback('Configurações de anúncio Monetag atualizadas.');
      await fetchOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar anúncios.');
    } finally {
      setActionBusy(null);
    }
  };

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-modal-title"
    >
      <div className={`${styles.modal} ${isOwner ? styles.modalWide : ''}`}>
        <div className={styles.modalHeader}>
          <h2 id="admin-modal-title" className={styles.modalTitle}>
            <Crown size={18} color="var(--accent-gold)" />
            <span>{isOwner ? 'Painel do Dono · Ludora Admin' : 'Acesso Restrito · Dono'}</span>
          </h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className={styles.modalBody}>
          {!isOwner ? (
            statusLoading ? (
              <p style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                Verificando status de segurança...
              </p>
            ) : (
              <form onSubmit={(e) => void handleAuthSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className={styles.infoBanner}>
                  <Lock size={16} color="var(--accent-gold)" style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    {needsBootstrap
                      ? 'Primeiro acesso: defina uma senha mestra (mínimo 8 caracteres) para reivindicar a conta exclusiva de Dono/Desenvolvedor.'
                      : 'Informe a senha mestra do administrador configurada para liberar o painel de controle, métricas e moderação.'}
                  </span>
                </div>

                <label className={styles.field}>
                  <span className={styles.label}>
                    {needsBootstrap ? 'Criar Senha Mestra (mín. 8 caracteres)' : 'Senha Mestra'}
                  </span>
                  <input
                    type="password"
                    className={styles.input}
                    value={passcode}
                    minLength={needsBootstrap ? 8 : 4}
                    maxLength={72}
                    required
                    placeholder="••••••••"
                    onChange={(e) => setPasscode(e.target.value)}
                  />
                </label>

                {error && (
                  <div className={styles.errorBanner} role="alert">
                    <AlertTriangle size={15} />
                    <span>{error}</span>
                  </div>
                )}

                <button type="submit" className={`${styles.submitBtn} ${styles.submitBtnGold}`} disabled={authBusy}>
                  <Shield size={16} />
                  <span>
                    {authBusy
                      ? 'Validando...'
                      : needsBootstrap
                        ? 'Configurar Conta Dono'
                        : 'Entrar como Dono'}
                  </span>
                </button>
              </form>
            )
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <div className={styles.modeTabs3} style={{ flex: 1, minWidth: 250 }}>
                  <button
                    type="button"
                    className={`${styles.modeTab} ${tab === 'overview' ? styles.modeTabActive : ''}`}
                    onClick={() => setTab('overview')}
                  >
                    <Shield size={13} />
                    <span>Operação & Fila</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.modeTab} ${tab === 'users' ? styles.modeTabActive : ''}`}
                    onClick={() => setTab('users')}
                  >
                    <Users size={13} />
                    <span>Jogadores ({overview?.usersCount ?? 0})</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.modeTab} ${tab === 'ads_logs' ? styles.modeTabActive : ''}`}
                    onClick={() => setTab('ads_logs')}
                  >
                    <Megaphone size={13} />
                    <span>Anúncios & Logs</span>
                  </button>
                </div>

                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={loadingOverview}
                  onClick={() => void fetchOverview()}
                >
                  <RefreshCw size={13} />
                  <span>Atualizar</span>
                </button>
              </div>

              {error && (
                <div className={styles.errorBanner} role="alert">
                  <AlertTriangle size={15} />
                  <span>{error}</span>
                </div>
              )}

              {feedback && (
                <div className={styles.successBanner} role="status">
                  <CheckCircle2 size={15} />
                  <span>{feedback}</span>
                </div>
              )}

              {overview && tab === 'overview' && (
                <>
                  <div className={styles.statsGrid4}>
                    <div className={styles.statBox}>
                      <span className={styles.statBoxLabel}>Assistindo</span>
                      <span className={`${styles.statBoxVal} tabular`}>{overview.onlineCount}</span>
                    </div>
                    <div className={styles.statBox}>
                      <span className={styles.statBoxLabel}>Na fila</span>
                      <span className={`${styles.statBoxVal} tabular`}>{overview.queueCount}</span>
                    </div>
                    <div className={styles.statBox}>
                      <span className={styles.statBoxLabel}>Receita ({overview.paidOrdersCount})</span>
                      <span className={`${styles.statBoxVal} tabular`} style={{ color: 'var(--accent-green)' }}>
                        R$ {overview.totalPaidBrl.toFixed(2).replace('.', ',')}
                      </span>
                    </div>
                    <div className={styles.statBox}>
                      <span className={styles.statBoxLabel}>FPS Upstream</span>
                      <span className={`${styles.statBoxVal} tabular`} style={{ color: 'var(--accent-gold)' }}>
                        {Math.round(overview.metrics.actualFps)} FPS
                      </span>
                    </div>
                  </div>

                  <div className={styles.adminRow}>
                    <div>
                      <div className={styles.adminRowTitle}>
                        Turno Atual: {overview.session.activeUsername || 'Sala livre'}
                      </div>
                      <div className={styles.adminRowMeta}>
                        Fase: {overview.session.phase} · Banco: {overview.dbMode} · Captura:{' '}
                        {overview.metrics.captureMs.toFixed(1)}ms
                      </div>
                    </div>
                    <div className={styles.adminMiniActions}>
                      <button
                        type="button"
                        className={styles.miniBtn}
                        disabled={overview.session.phase !== 'playing' || actionBusy === 'extend_active'}
                        onClick={() =>
                          void runAdminAction({ action: 'extend_active', minutes: 5 }, '+5 minutos adicionados ao jogador ativo.')
                        }
                      >
                        <ClockPlus size={12} />
                        <span>+5m</span>
                      </button>
                      <button
                        type="button"
                        className={`${styles.miniBtn} ${styles.miniBtnDanger}`}
                        disabled={!overview.session.activePlayerId || actionBusy === 'skip_active'}
                        onClick={() =>
                          void runAdminAction({ action: 'skip_active' }, 'Jogador ativo removido do controle.')
                        }
                      >
                        <SkipForward size={12} />
                        <span>Tirar a Vez</span>
                      </button>
                      <button
                        type="button"
                        className={styles.miniBtn}
                        disabled={actionBusy === 'clear_chat'}
                        onClick={() =>
                          void runAdminAction({ action: 'clear_chat' }, 'Histórico do chat limpo.')
                        }
                      >
                        <Trash2 size={12} />
                        <span>Limpar Chat</span>
                      </button>
                    </div>
                  </div>

                  <div className={styles.field}>
                    <span className={styles.label}>Fila em Tempo Real ({overview.queue.length})</span>
                    <div className={styles.adminList}>
                      {overview.queue.length === 0 ? (
                        <div className={styles.adminRowMeta}>Nenhum jogador na fila agora.</div>
                      ) : (
                        overview.queue.map((q) => (
                          <div key={q.id} className={styles.adminRow}>
                            <div>
                              <div className={styles.adminRowTitle}>
                                #{q.position} {q.username}
                                {q.role === 'owner' && <span className={styles.ownerTag}>Dono</span>}
                              </div>
                              <div className={styles.adminRowMeta}>
                                {q.type === 'pass' ? `Passe ${q.passMinutes ?? 20}m` : 'Fila Gratuita'}
                              </div>
                            </div>
                            <button
                              type="button"
                              className={`${styles.miniBtn} ${styles.miniBtnDanger}`}
                              disabled={actionBusy === 'remove_queue'}
                              onClick={() =>
                                void runAdminAction(
                                  { action: 'remove_queue', userId: q.userId },
                                  `${q.username} removido da fila.`
                                )
                              }
                            >
                              <UserMinus size={12} />
                              <span>Remover</span>
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}

              {overview && tab === 'users' && (
                <div className={styles.adminList} style={{ maxHeight: 390 }}>
                  {overview.users.map((u) => {
                    const isMuted = Boolean(u.mutedUntil && u.mutedUntil > Date.now());
                    return (
                      <div key={u.id} className={styles.adminRow}>
                        <div>
                          <div className={styles.adminRowTitle}>
                            <span>{u.username}</span>
                            {u.role === 'owner' && <span className={styles.ownerTag}>Dono</span>}
                            {u.banned && (
                              <span style={{ color: 'var(--accent-red)', fontSize: 11 }}>[BANIDO]</span>
                            )}
                            {isMuted && (
                              <span style={{ color: 'var(--accent-gold)', fontSize: 11 }}>[MUTADO]</span>
                            )}
                          </div>
                          <div className={styles.adminRowMeta}>
                            Passes:{' '}
                            {u.passInventory.length > 0
                              ? u.passInventory.map((m) => `${m}m`).join(', ')
                              : '0'}{' '}
                            · Jogado: {Math.floor(u.totalPlaySeconds / 60)}m
                          </div>
                        </div>

                        <div className={styles.adminMiniActions}>
                          <button
                            type="button"
                            className={`${styles.miniBtn} ${styles.miniBtnGold}`}
                            onClick={() =>
                              void runAdminAction(
                                { action: 'grant_pass', userId: u.id, minutes: 20 },
                                `Passe 20m enviado para ${u.username}.`
                              )
                            }
                          >
                            <Ticket size={11} />
                            <span>+20m</span>
                          </button>
                          <button
                            type="button"
                            className={`${styles.miniBtn} ${styles.miniBtnGold}`}
                            onClick={() =>
                              void runAdminAction(
                                { action: 'grant_pass', userId: u.id, minutes: 60 },
                                `Passe 60m enviado para ${u.username}.`
                              )
                            }
                          >
                            <Ticket size={11} />
                            <span>+60m</span>
                          </button>
                          {u.role !== 'owner' && (
                            <>
                              <button
                                type="button"
                                className={styles.miniBtn}
                                onClick={() =>
                                  void runAdminAction(
                                    { action: 'mute_user', userId: u.id, minutes: isMuted ? 0 : 10 },
                                    isMuted
                                      ? `${u.username} desmutado.`
                                      : `${u.username} silenciado por 10 min.`
                                  )
                                }
                              >
                                <VolumeX size={11} />
                                <span>{isMuted ? 'Desmutar' : 'Mutar 10m'}</span>
                              </button>
                              <button
                                type="button"
                                className={`${styles.miniBtn} ${styles.miniBtnDanger}`}
                                onClick={() =>
                                  void runAdminAction(
                                    { action: 'ban_user', userId: u.id, banned: !u.banned },
                                    u.banned ? `${u.username} desbanido.` : `${u.username} banido.`
                                  )
                                }
                              >
                                <Ban size={11} />
                                <span>{u.banned ? 'Desbanir' : 'Banir'}</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {overview && tab === 'ads_logs' && (
                <>
                  <form
                    onSubmit={(e) => void handleSaveAdConfig(e)}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                      padding: 12,
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--bg-inset)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <label className={styles.checkRow}>
                      <input
                        type="checkbox"
                        checked={adEnabled}
                        onChange={(e) => setAdEnabled(e.target.checked)}
                      />
                      <span>Exibir tela rápida de anúncio (Monetag) antes de liberar a live</span>
                    </label>

                    <div className={styles.modalActionsRow}>
                      <label className={styles.field}>
                        <span className={styles.label}>Duração (segundos)</span>
                        <input
                          type="number"
                          min={0}
                          max={30}
                          className={styles.input}
                          value={adDurationSec}
                          onChange={(e) => setAdDurationSec(Number(e.target.value))}
                        />
                      </label>
                      <label className={styles.field}>
                        <span className={styles.label}>Monetag Zone ID (opcional)</span>
                        <input
                          type="text"
                          className={styles.input}
                          placeholder="Ex: 8941234"
                          value={monetagZoneId}
                          onChange={(e) => setMonetagZoneId(e.target.value)}
                        />
                      </label>
                    </div>

                    <button
                      type="submit"
                      className={styles.submitBtn}
                      disabled={actionBusy === 'ad_config'}
                    >
                      <Megaphone size={15} />
                      <span>Salvar Configurações de Anúncio</span>
                    </button>
                  </form>

                  <div className={styles.field}>
                    <span className={styles.label}>Eventos de Segurança e Anti-Abuso</span>
                    <div className={styles.adminList} style={{ maxHeight: 200 }}>
                      {overview.securityEvents.length === 0 ? (
                        <div className={styles.adminRowMeta}>Nenhum evento registrado.</div>
                      ) : (
                        overview.securityEvents.map((ev) => (
                          <div key={ev.id} className={styles.adminRow}>
                            <div>
                              <div className={styles.adminRowTitle} style={{ fontSize: 12 }}>
                                [{ev.type}] {ev.username || 'Sistema'}
                              </div>
                              <div className={styles.adminRowMeta}>{ev.detail}</div>
                            </div>
                            <span className={styles.adminRowMeta}>
                              {new Date(ev.createdAt).toLocaleTimeString('pt-BR')}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
