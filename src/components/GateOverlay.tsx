import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Gamepad2,
  ShieldAlert,
  Ticket,
  Zap,
} from 'lucide-react';
import { apiRequest, setGateToken } from '../utils/api';
import styles from './GateOverlay.module.css';
import { TurnstileWidget } from './TurnstileWidget';

interface GateOverlayProps {
  onVerified: () => void;
}

export function GateOverlay({ onVerified }: GateOverlayProps) {
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      const res = await apiRequest<{ ok: boolean; gateToken: string }>('/api/gate/verify', {
        method: 'POST',
        body: JSON.stringify({
          adultConfirmed: true,
          termsAccepted: true,
          turnstileToken,
        }),
      });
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
            <h1 className={styles.gateBrand}>ViceStream VI</h1>
            <p className={styles.gateLead}>
              Transmissão interativa de GTA VI direto no navegador com fila em tempo real, áudio
              dinâmico e comandos autorizados para o jogador ativo.
            </p>

            <div className={styles.rulesList}>
              <div className={styles.ruleRow}>
                <Clock size={16} className={styles.ruleIconCyan} />
                <span>
                  <strong>Fila Gratuita (até 10 min):</strong> Turno base de 3 minutos na fila livre
                  com janela de carência de 60 segundos para assumir o controle.
                </span>
              </div>
              <div className={styles.ruleRow}>
                <Ticket size={16} className={styles.ruleIconCoral} />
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
              Acesso Restrito (+18) e Termos
            </h2>
            <p className={styles.formSubtitle}>
              Conteúdo adulto interativo. Leia o resumo operacional e conclua a verificação para
              acessar a transmissão ao vivo.
            </p>
          </div>

          <div className={styles.termsBox} aria-label="Termos e Condições de Serviço">
            <p>
              <strong>1. Classificação Indicativa (+18):</strong> A transmissão exibe gameplay com
              violência ficcional, linguagem adulta e efeitos sonoros repentinos.
            </p>
            <p>
              <strong>2. Fila e Janela de Carência:</strong> Somente o usuário em 1º lugar na fila
              com JWT de sessão ativo envia comandos de teclado/mouse via WebRTC e WebSocket. Ao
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
                Li e aceito os Termos de Serviço, regras da fila, passes e política de interações.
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
            <Gamepad2 size={17} />
            <span>{submitting ? 'Validando acesso...' : 'Entrar na Transmissão'}</span>
            <ArrowRight size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}
