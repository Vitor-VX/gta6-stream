import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Flame,
  Gamepad2,
  ShieldAlert,
  Ticket,
  Zap,
} from 'lucide-react';
import { TERMS_VERSION, type PublicUser } from '../../shared/types';
import {
  apiRequest,
  getSavedTermsAcceptance,
  saveTermsAcceptance,
  setGateToken,
} from '../utils/api';
import styles from './GateOverlay.module.css';
import { TurnstileWidget } from './TurnstileWidget';

interface GateOverlayProps {
  user: PublicUser | null;
  onVerified: () => void;
  onUserUpdated?: (user: PublicUser) => void;
}

export function GateOverlay({ user, onVerified, onUserUpdated }: GateOverlayProps) {
  const localTerms = getSavedTermsAcceptance();
  const hasSavedLocal = Boolean(
    localTerms && localTerms.accepted && localTerms.adultConfirmed && localTerms.version === TERMS_VERSION
  );
  const hasSavedAccount = user?.termsAcceptedVersion === TERMS_VERSION;
  const preAccepted = hasSavedLocal || hasSavedAccount;

  const [adultConfirmed, setAdultConfirmed] = useState(preAccepted);
  const [termsAccepted, setTermsAccepted] = useState(preAccepted);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.termsAcceptedVersion === TERMS_VERSION) {
      setAdultConfirmed(true);
      setTermsAccepted(true);
    }
  }, [user?.termsAcceptedVersion]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adultConfirmed || !termsAccepted) {
      setError('Confirme que possui 18 anos ou mais e aceite os Termos de Serviço.');
      return;
    }
    if (!turnstileToken) {
      setError('Complete a verificação Cloudflare Turnstile antes de entrar.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; gateToken: string; termsVersion?: string }>(
        '/api/gate/verify',
        {
          method: 'POST',
          body: JSON.stringify({
            adultConfirmed: true,
            termsAccepted: true,
            turnstileToken,
            termsVersion: TERMS_VERSION,
          }),
        }
      );
      saveTermsAcceptance(res.termsVersion || TERMS_VERSION);
      if (user) {
        try {
          const synced = await apiRequest<{ ok: boolean; user: PublicUser }>('/api/auth/terms', {
            method: 'POST',
            body: JSON.stringify({
              adultConfirmed: true,
              termsAccepted: true,
              termsVersion: TERMS_VERSION,
            }),
          });
          onUserUpdated?.(synced.user);
        } catch {
          // Non-blocking if /api/gate/verify already persisted with Bearer header
        }
      }
      setGateToken(res.gateToken);
      onVerified();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível validar o acesso.');
      setResetSignal((n) => n + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={styles.gateBackdrop} role="dialog" aria-modal="true" aria-labelledby="gate-title">
      <div className={styles.gateContainer}>
        <div className={styles.visualPane}>
          <img
            src="/src/assets/images/vice_gate_banner_1796146226279.jpg"
            alt="Varanda costeira de Vice City ao pôr do sol"
            className={styles.bannerImage}
            referrerPolicy="no-referrer"
          />
          <div className={styles.bannerScrim} />
          <div className={styles.visualContent}>
            <div className={styles.brandRow}>
              <span className={styles.brandIconWrap}>
                <Flame size={20} />
              </span>
              <h1 className={styles.gateBrand}>Ludora</h1>
            </div>
            <p className={styles.gateLead}>
              Cloud gaming interativo de GTA VI direto no navegador com fila ao vivo, controle
              estilo DualSense, FPS/Ping em tempo real e interações da comunidade.
            </p>

            <div className={styles.rulesList}>
              <div className={styles.ruleRow}>
                <Clock size={16} className={styles.ruleIconGold} />
                <span>
                  <strong>Fila Gratuita (até 10 min):</strong> Turno base de 3 minutos na fila livre
                  com janela de carência de 60 segundos para assumir o controle.
                </span>
              </div>
              <div className={styles.ruleRow}>
                <Ticket size={16} className={styles.ruleIconOrange} />
                <span>
                  <strong>Passe Prioritário &amp; Extensão:</strong> Passe garante prioridade e
                  sessão de 10 minutos; adicione +1 minuto ativo por R$ 2,00.
                </span>
              </div>
              <div className={styles.ruleRow}>
                <Zap size={16} className={styles.ruleIconGreen} />
                <span>
                  <strong>Interações ao Vivo:</strong> A comunidade pode trollar, disparar sons/sustos
                  ou ajudar o jogador em tempo real sem interromper a fila.
                </span>
              </div>
            </div>
          </div>
        </div>

        <form className={styles.formPane} onSubmit={handleSubmit}>
          <div className={styles.formHeader}>
            <h2 id="gate-title" className={styles.ageWarningTitle}>
              <ShieldAlert size={22} className={styles.ageIcon} />
              <span>Acesso Restrito (+18) e Termos</span>
            </h2>
            <p className={styles.formSubtitle}>
              Conteúdo adulto interativo. Confirme os termos e conclua a verificação anti-bot para
              liberar a transmissão ao vivo da Ludora.
            </p>
          </div>

          {preAccepted && (
            <div className={styles.savedNotice}>
              <CheckCircle2 size={15} />
              <span>
                Aceite +18 e Termos v{TERMS_VERSION} já registrado{' '}
                {hasSavedAccount ? 'na sua conta' : 'neste navegador'}. Conclua apenas o Turnstile
                para entrar.
              </span>
            </div>
          )}

          <div className={styles.termsBox} aria-label="Termos e Condições de Serviço">
            <p>
              <strong>1. Classificação Indicativa (+18):</strong> A transmissão exibe gameplay com
              violência ficcional, linguagem adulta e efeitos sonoros repentinos.
            </p>
            <p>
              <strong>2. Fila e Janela de Carência:</strong> Somente o usuário em 1º lugar na fila
              com JWT de sessão ativo envia comandos de teclado/mouse ou DualSense via WebRTC. Ao
              subir para 1º lugar, há ~1 minuto de carência para assumir o controle antes da
              passagem automática de turno.
            </p>
            <p>
              <strong>3. Interações, Sons e Passes:</strong> Comandos de trollagem, sustos/música e
              apoio são auditados contra abuso. Compras de Passe Prioritário e extensões (+1 min
              por R$ 2,00) são processadas por webhook validado e não são reembolsáveis após
              ativação do tempo em partida.
            </p>
            <p>
              <strong>4. Conduta:</strong> Mensagens ofensivas, automação de inputs ou exploração de
              pacotes resultam em bloqueio imediato da sessão.
            </p>
          </div>

          <div className={styles.checksGroup}>
            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                className={styles.checkInput}
                checked={adultConfirmed}
                onChange={(e) => setAdultConfirmed(e.target.checked)}
              />
              <span>Declaro ter 18 anos ou mais e estar ciente da classificação indicativa.</span>
            </label>

            <label className={styles.checkLabel}>
              <input
                type="checkbox"
                className={styles.checkInput}
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
              />
              <span>
                Li e aceito os Termos de Serviço (v{TERMS_VERSION}), regras da fila e passes.
              </span>
            </label>
          </div>

          <TurnstileWidget
            action="gate_verify"
            onVerify={setTurnstileToken}
            resetSignal={resetSignal}
          />

          {error && (
            <div className={styles.errorBox} role="alert">
              <AlertTriangle size={15} />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            className={styles.enterBtn}
            disabled={submitting || !adultConfirmed || !termsAccepted || !turnstileToken}
          >
            <Gamepad2 size={18} />
            <span>{submitting ? 'Validando acesso...' : 'Entrar na Transmissão'}</span>
            <ArrowRight size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}
