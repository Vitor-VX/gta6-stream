import { useEffect, useRef, useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../utils/api';
import styles from './TurnstileWidget.module.css';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          theme?: 'dark' | 'light';
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

const DEFAULT_TURNSTILE_SITE_KEY = 'AAAAAAAAAAAAAAAAAAAAAAA';

function resolvePublicSiteKey(): string {
  const envVal = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim();
  if (envVal && envVal.length <= 28) return envVal;
  return DEFAULT_TURNSTILE_SITE_KEY;
}

interface TurnstileWidgetProps {
  action: 'gate_verify' | 'signup';
  onVerify: (token: string | null) => void;
  resetSignal?: number;
}

export function TurnstileWidget({ action, onVerify, resetSignal = 0 }: TurnstileWidgetProps) {
  const [siteKey, setSiteKey] = useState<string>(resolvePublicSiteKey);
  const [status, setStatus] = useState<'loading' | 'ready' | 'verified' | 'error'>('loading');
  const [secretConfigured, setSecretConfigured] = useState<boolean>(true);
  const [errorText, setErrorText] = useState<string | null>(null);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onVerifyRef = useRef(onVerify);
  onVerifyRef.current = onVerify;

  // Reset existing widget instance when submission fails or retries are requested (single-use token lifecycle)
  useEffect(() => {
    if (resetSignal === 0) return;
    onVerifyRef.current(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        setStatus('ready');
      } catch {
        setStatus('error');
      }
    }
  }, [resetSignal]);

  useEffect(() => {
    let active = true;
    let pollTimer: number | null = null;

    const mountWidget = (resolvedKey: string) => {
      if (!active || !mountRef.current) return;
      if (!window.turnstile) {
        pollTimer = window.setTimeout(() => mountWidget(resolvedKey), 150);
        return;
      }

      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore stale widget cleanup
        }
        widgetIdRef.current = null;
      }

      try {
        widgetIdRef.current = window.turnstile.render(mountRef.current, {
          sitekey: resolvedKey,
          action,
          theme: 'dark',
          callback: (token) => {
            if (!active) return;
            setStatus('verified');
            setErrorText(null);
            onVerifyRef.current(token);
          },
          'expired-callback': () => {
            if (!active) return;
            setStatus('ready');
            onVerifyRef.current(null);
            if (widgetIdRef.current && window.turnstile) {
              window.turnstile.reset(widgetIdRef.current);
            }
          },
          'error-callback': () => {
            if (!active) return;
            setStatus('error');
            setErrorText('Erro ao carregar desafio Cloudflare Turnstile para este domínio.');
            onVerifyRef.current(null);
          },
        });
        setStatus('ready');
      } catch {
        setStatus('error');
        setErrorText('Não foi possível inicializar o widget Cloudflare Turnstile.');
      }
    };

    const init = async () => {
      let resolvedKey = resolvePublicSiteKey();

      try {
        const res = await apiRequest<{ siteKey: string; secretConfigured: boolean }>(
          '/api/security/challenge'
        );
        if (!active) return;
        if (res.siteKey) resolvedKey = res.siteKey;
        setSiteKey(resolvedKey);
        setSecretConfigured(res.secretConfigured);
      } catch {
        // Use configured/default public siteKey if metadata request fails
      }

      mountWidget(resolvedKey);
    };

    void init();

    return () => {
      active = false;
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
      }
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [action]);

  return (
    <div className={styles.turnstileBox} data-sitekey={siteKey}>
      <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div ref={mountRef} className={styles.widgetMount} />

        {status === 'loading' && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text-secondary)' }}>
            <Loader2 size={14} className={styles.spinner} />
            <span>Carregando Cloudflare Turnstile...</span>
          </div>
        )}

        {errorText && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#fca5a5' }}>
            <ShieldAlert size={13} />
            <span>{errorText}</span>
          </div>
        )}

        {!secretConfigured && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--accent-amber)' }}>
            <ShieldAlert size={13} />
            <span>Aguardando TURNSTILE_SECRET_KEY nos Secrets do servidor para validar envios.</span>
          </div>
        )}
      </div>
    </div>
  );
}
