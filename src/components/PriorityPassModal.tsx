import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  CreditCard,
  Info,
  QrCode,
  Ticket,
  X,
} from 'lucide-react';
import {
  PASS_TIERS,
  type PassTierKey,
  type PaymentMethod,
  type PublicUser,
} from '../../shared/types';
import { apiRequest } from '../utils/api';
import styles from './Modal.module.css';

interface PriorityPassModalProps {
  initialKind: 'extension_1m' | PassTierKey;
  user: PublicUser | null;
  onClose: () => void;
  onPaid: (passes: number, passInventory: number[]) => void;
  onUseExistingPass?: () => void;
}

export function PriorityPassModal({
  initialKind,
  user,
  onClose,
  onPaid,
  onUseExistingPass,
}: PriorityPassModalProps) {
  const isExtension = initialKind === 'extension_1m';
  const [selectedTier, setSelectedTier] = useState<PassTierKey>(
    initialKind === 'extension_1m' ? 'pass_20m' : initialKind
  );
  const [method, setMethod] = useState<PaymentMethod>('pix');
  const [orderId, setOrderId] = useState<string | null>(null);
  const [amountBrl, setAmountBrl] = useState<number>(() => {
    if (initialKind === 'extension_1m') return 2;
    return PASS_TIERS.find((t) => t.key === initialKind)?.priceBrl ?? 10;
  });
  const [pixCode, setPixCode] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeTier = PASS_TIERS.find((t) => t.key === selectedTier) || PASS_TIERS[0];
  const displayAmount = orderId ? amountBrl : isExtension ? 2 : activeTier.priceBrl;

  const handleGenerateCheckout = async () => {
    setBusy(true);
    setError(null);
    try {
      const kind = isExtension ? 'extension_1m' : selectedTier;
      const res = await apiRequest<{
        orderId: string;
        amountBrl: number;
        pixCopyPaste: string;
      }>('/api/payments/checkout', {
        method: 'POST',
        body: JSON.stringify({ kind, method }),
      });
      setOrderId(res.orderId);
      setAmountBrl(res.amountBrl);
      setPixCode(res.pixCopyPaste);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar checkout.');
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!pixCode) return;
    await navigator.clipboard.writeText(pixCode).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleConfirmPayment = async () => {
    if (!orderId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{
        ok: boolean;
        passes: number;
        passInventory: number[];
      }>('/api/payments/confirm-pix', {
        method: 'POST',
        body: JSON.stringify({ orderId }),
      });
      onPaid(res.passes, res.passInventory || []);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na confirmação do pagamento.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="priority-pass-title"
    >
      <div className={styles.modal}>
        <div className={styles.modalHeader}>
          <h2 id="priority-pass-title" className={styles.modalTitle}>
            <Ticket size={18} color="var(--accent-gold)" />
            <span>
              {isExtension ? 'Estender Tempo (+1 Minuto)' : 'Fila Prioritária · Passe Opcional'}
            </span>
          </h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className={styles.modalBody}>
          {!isExtension && (
            <div className={styles.infoBanner}>
              <Info size={16} color="var(--accent-gold)" style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Jogue de graça pela fila da comunidade; o Passe Prioritário por Pix ou Cartão é
                opcional. Se perder a chamada, você mantém o passe para uma próxima vez.
              </span>
            </div>
          )}

          {!isExtension && user && user.passInventory.length > 0 && onUseExistingPass && (
            <div className={styles.successBanner} style={{ justifyContent: 'space-between' }}>
              <span>
                Você tem {user.passInventory.length} passe(s) guardado(s) (
                {user.passInventory.map((m) => `${m}m`).join(', ')}).
              </span>
              <button
                type="button"
                className={styles.miniBtnGold}
                style={{ height: 30, padding: '0 10px' }}
                onClick={() => {
                  onClose();
                  onUseExistingPass();
                }}
              >
                Usar Agora
              </button>
            </div>
          )}

          {!isExtension && !orderId && (
            <div className={styles.tierGrid} role="radiogroup" aria-label="Planos de passe">
              {PASS_TIERS.map((tier) => {
                const active = selectedTier === tier.key;
                return (
                  <button
                    key={tier.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={`${styles.tierCard} ${active ? styles.tierCardActive : ''}`}
                    onClick={() => setSelectedTier(tier.key)}
                  >
                    <span className={styles.tierDuration}>{tier.durationMinutes} min</span>
                    <span className={styles.tierPrice}>
                      R$ {tier.priceBrl.toFixed(2).replace('.', ',')}
                    </span>
                    <span className={styles.tierSub}>Entra em #2 logo após quem joga</span>
                  </button>
                );
              })}
            </div>
          )}

          {!orderId && (
            <div className={styles.field}>
              <span className={styles.label}>Forma de pagamento</span>
              <div className={styles.modeTabs}>
                <button
                  type="button"
                  className={`${styles.modeTab} ${method === 'pix' ? styles.modeTabActive : ''}`}
                  onClick={() => setMethod('pix')}
                >
                  <QrCode size={14} />
                  <span>Pix Instantâneo</span>
                </button>
                <button
                  type="button"
                  className={`${styles.modeTab} ${method === 'card' ? styles.modeTabActive : ''}`}
                  onClick={() => setMethod('card')}
                >
                  <CreditCard size={14} />
                  <span>Cartão de Crédito</span>
                </button>
              </div>
            </div>
          )}

          <div className={styles.priceRow}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 13 }}>
                {isExtension
                  ? 'Extensão instantânea (+1 min)'
                  : `${activeTier.label} · ${method === 'pix' ? 'Pix' : 'Cartão'}`}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {orderId ? (
                  <>
                    Pedido: <span className="tabular">{orderId}</span>
                  </>
                ) : (
                  'Libera posição prioritária na fila'
                )}
              </div>
            </div>
            <span className={styles.priceValue}>
              R$ {displayAmount.toFixed(2).replace('.', ',')}
            </span>
          </div>

          {orderId && method === 'pix' && pixCode && (
            <div className={styles.pixBox}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className={styles.label}>Pix Copia e Cola</span>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className={styles.copyBtn}
                >
                  <Copy size={13} />
                  <span>{copied ? 'Copiado' : 'Copiar código'}</span>
                </button>
              </div>
              <div className={styles.pixCode}>{pixCode}</div>
            </div>
          )}

          {orderId && method === 'card' && (
            <div className={styles.pixBox}>
              <span className={styles.label}>Checkout Cartão ({orderId})</span>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Transação protegida via webhook validado por HMAC. Confirme abaixo para creditar
                seus {isExtension ? '1 minuto extra' : `${activeTier.durationMinutes} minutos`} na
                conta.
              </span>
            </div>
          )}

          {error && (
            <div className={styles.errorBanner} role="alert">
              <AlertTriangle size={15} />
              <span>{error}</span>
            </div>
          )}

          {!orderId ? (
            <button
              type="button"
              className={`${styles.submitBtn} ${styles.submitBtnGold}`}
              disabled={busy}
              onClick={() => void handleGenerateCheckout()}
            >
              {method === 'pix' ? <QrCode size={16} /> : <CreditCard size={16} />}
              <span>
                {busy
                  ? 'Gerando pagamento...'
                  : `Pagar R$ ${displayAmount.toFixed(2).replace('.', ',')} com ${
                      method === 'pix' ? 'Pix' : 'Cartão'
                    }`}
              </span>
            </button>
          ) : (
            <button
              type="button"
              className={`${styles.submitBtn} ${styles.submitBtnGreen}`}
              disabled={busy}
              onClick={() => void handleConfirmPayment()}
            >
              <CheckCircle2 size={16} />
              <span>
                {busy
                  ? 'Validando pagamento...'
                  : method === 'pix'
                    ? 'Confirmar Pagamento Pix'
                    : 'Confirmar Pagamento no Cartão'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
