import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, ShieldCheck } from 'lucide-react';
import { SiCloudflare } from 'react-icons/si';
import { apiRequest } from '../utils/api';
import styles from './TurnstileWidget.module.css';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'dark' | 'light';
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        }
      ) => string;
      remove: (widgetId: string) => void;
    };
  }
}

interface TurnstileWidgetProps {
  onVerify: (token: string | null) => void;
  resetSignal?: number;
}

export function TurnstileWidget({ onVerify, resetSignal = 0 }: TurnstileWidgetProps) {
  const [siteKey, setSiteKey] = useState<string | null>(
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || null
  );
  const [status, setStatus] = useState<'idle' | 'checking' | 'verified' | 'error'>('idle');
  const [errorText, setErrorText] = useState<string | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onVerifyRef = useRef(onVerify);
  onVerifyRef.current = onVerify;

  useEffect(() => {
    setStatus('idle');
    setErrorText(null);
    onVerifyRef.current(null);
  }, [resetSignal]);

  useEffect(() => {
    let active = true;

    const init = async () => {
      try {
        const res = await apiRequest<{ challengeToken: string; siteKey: string | null }>(
          '/api/security/challenge'
        );
        if (!active) return;
        const resolvedSiteKey =
          (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || res.siteKey;
        setSiteKey(resolvedSiteKey);

        if (resolvedSiteKey && mountRef.current && window.turnstile) {
          if (widgetIdRef.current) {
            window.turnstile.remove(widgetIdRef.current);
          }
          widgetIdRef.current = window.turnstile.render(mountRef.current, {
            sitekey: resolvedSiteKey,
            theme: 'dark',
            callback: (token) => {
              setStatus('verified');
              onVerifyRef.current(token);
            },
            'expired-callback': () => {
              setStatus('idle');
              onVerifyRef.current(null);
            },
            'error-callback': () => {
              setStatus('error');
              onVerifyRef.current(null);
            },
          });
        }
      } catch {
        if (active) setErrorText('Falha ao inicializar desafio de segurança.');
      }
    };

    void init();

    return () => {
      active = false;
      if (widgetIdRef.current && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [resetSignal]);

  const handleChallengeCheck = async () => {
    if (status === 'checking' || status === 'verified') return;
    setStatus('checking');
    setErrorText(null);
    try {
      const res = await apiRequest<{ challengeToken: string }>('/api/security/challenge');
      window.setTimeout(() => {
        setStatus('verified');
        onVerifyRef.current(res.challengeToken);
      }, 320);
    } catch {
      setStatus('error');
      setErrorText('Não foi possível validar. Tente novamente.');
      onVerifyRef.current(null);
    }
  };

  if (siteKey) {
    return (
      <div className={styles.turnstileBox}>
        <div ref={mountRef} className={styles.widgetMount} />
      </div>
    );
  }

  return (
    <div className={styles.turnstileBox}>
      <button
        type="button"
        className={styles.checkTrigger}
        onClick={() => void handleChallengeCheck()}
        aria-pressed={status === 'verified'}
      >
        <span
          className={`${styles.checkboxVisual} ${
            status === 'verified'
              ? styles.checkboxVisualVerified
              : status === 'checking'
                ? styles.checkboxVisualChecking
                : ''
          }`}
        >
          {status === 'verified' && <Check size={14} strokeWidth={2.6} />}
          {status === 'checking' && <Loader2 size={14} className={styles.spinner} />}
        </span>
        <span>
          {status === 'verified'
            ? 'Verificação concluída'
            : status === 'checking'
              ? 'Validando proteção...'
              : errorText || 'Confirmar que você é humano'}
        </span>
      </button>

      <div className={styles.brandMark}>
        <span className={styles.brandName}>
          <SiCloudflare size={14} color="#ff9e44" />
          Turnstile
        </span>
        <span className={styles.brandSub}>
          <ShieldCheck size={10} style={{ verticalAlign: 'middle', marginRight: 3 }} />
          Proteção anti-bot
        </span>
      </div>
    </div>
  );
}
