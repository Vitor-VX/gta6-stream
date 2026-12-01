import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, CreditCard, X } from 'lucide-react';
import { apiRequest } from '../utils/api';
import styles from './Modal.module.css';

interface PaymentModalProps {
  kind: 'extension_1m' | 'vip_pass';
  onClose: () => void;
  onPaid: (passes: number) => void;
}

export function PaymentModal({ kind, onClose, onPaid }: PaymentModalProps) {
  const [orderId, setOrderId] = useState<string | null>(null);
  const [amountBrl, setAmountBrl] = useState<number>(kind === 'extension_1m' ? 2 : 9.9);
  const [pixCode, setPixCode] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const createOrder = async () => {
      try {
        const res = await apiRequest<{
          orderId: string;
          amountBrl: number;
          pixCopyPaste: string;
        }>('/api/payments/checkout', {
          method: 'POST',
          body: JSON.stringify({ kind }),
        });
        if (!active) return;
        setOrderId(res.orderId);
        setAmountBrl(res.amountBrl);
        setPixCode(res.pixCopyPaste);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Erro ao gerar checkout.');
        }
      }
    };
    void createOrder();
    return () => {
      active = false;
    };
  }, [kind]);

  const handleCopy = async () => {
    if (!pixCode) return;
    await navigator.clipboard.writeText(pixCode).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleConfirmWebhook = async () => {
    if (!orderId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ ok: boolean; passes: number }>('/api/payments/confirm-pix', {
        method: 'POST',
        body: JSON.stringify({ orderId }),
      });
      onPaid(res.passes);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na confirmação do pagamento.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.backdrop} role="dialog" aria-modal="true" aria-labelledby="pay-modal-title">
      <div className={styles.modal}>
        <div className={styles.modalHeader}>
          <h2 id="pay-modal-title" className={styles.modalTitle}>
            <CreditCard size={18} color="#10b981" />
            <span>
              {kind === 'extension_1m'
                ? 'Estender Tempo (+1 Minuto)'
                : 'Passe Prioritário (10 Minutos)'}
            </span>
          </h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className={styles.modalBody}>
          <div className={styles.priceRow}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>
                {kind === 'extension_1m'
                  ? 'Extensão instantânea na partida ativa'
                  : '1 Passe de prioridade na fila'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Pedido: <span className="tabular">{orderId || 'Gerando...'}</span>
              </div>
            </div>
            <span className={styles.priceValue}>R$ {amountBrl.toFixed(2).replace('.', ',')}</span>
          </div>

          {pixCode && (
            <div className={styles.pixBox}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className={styles.label}>Pix Copia e Cola</span>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    fontSize: 12,
                    color: 'var(--accent-cyan)',
                    fontWeight: 600,
                  }}
                >
                  <Copy size={13} />
                  <span>{copied ? 'Copiado' : 'Copiar código'}</span>
                </button>
              </div>
              <div className={styles.pixCode}>{pixCode}</div>
            </div>
          )}

          {error && (
            <div className={styles.errorBanner} role="alert">
              <AlertTriangle size={15} />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            className={`${styles.submitBtn} ${styles.submitBtnGreen}`}
            disabled={!orderId || busy}
            onClick={() => void handleConfirmWebhook()}
          >
            <CheckCircle2 size={16} />
            <span>
              {busy ? 'Validando webhook...' : 'Confirmar Pagamento via Webhook'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
