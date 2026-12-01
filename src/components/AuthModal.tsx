import { useState } from 'react';
import { AlertTriangle, LogIn, UserPlus, X } from 'lucide-react';
import type { PublicUser } from '../../shared/types';
import { apiRequest, setUserToken } from '../utils/api';
import styles from './Modal.module.css';
import { TurnstileWidget } from './TurnstileWidget';

interface AuthModalProps {
  onClose: () => void;
  onAuthenticated: (user: PublicUser) => void;
}

export function AuthModal({ onClose, onAuthenticated }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'register' && !turnstileToken) {
      setError('Conclua a verificação Cloudflare Turnstile para criar sua conta.');
      return;
    }

    setBusy(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const body =
        mode === 'login'
          ? { username: username.trim(), password }
          : { username: username.trim(), password, turnstileToken };

      const res = await apiRequest<{ token: string; user: PublicUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      setUserToken(res.token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro na autenticação.');
      if (mode === 'register') {
        setResetSignal((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.backdrop} role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
      <div className={styles.modal}>
        <div className={styles.modalHeader}>
          <h2 id="auth-modal-title" className={styles.modalTitle}>
            {mode === 'login' ? <LogIn size={18} color="#00e5ff" /> : <UserPlus size={18} color="#00e5ff" />}
            <span>{mode === 'login' ? 'Entrar na Conta' : 'Criar Conta'}</span>
          </h2>
          <button type="button" className={styles.closeBtn} onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <form className={styles.modalBody} onSubmit={(e) => void handleSubmit(e)}>
          <div className={styles.modeTabs}>
            <button
              type="button"
              className={`${styles.modeTab} ${mode === 'login' ? styles.modeTabActive : ''}`}
              onClick={() => {
                setMode('login');
                setError(null);
              }}
            >
              Entrar
            </button>
            <button
              type="button"
              className={`${styles.modeTab} ${mode === 'register' ? styles.modeTabActive : ''}`}
              onClick={() => {
                setMode('register');
                setError(null);
              }}
            >
              Criar Conta
            </button>
          </div>

          <div className={styles.field}>
            <label htmlFor="auth-username" className={styles.label}>
              Nome de usuário
            </label>
            <input
              id="auth-username"
              type="text"
              required
              minLength={3}
              maxLength={20}
              autoComplete="username"
              className={styles.input}
              placeholder="ex: tommy_vice"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="auth-password" className={styles.label}>
              Senha
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              maxLength={72}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              className={styles.input}
              placeholder="Mínimo de 6 caracteres"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {mode === 'register' && (
            <TurnstileWidget
              action="signup"
              onVerify={setTurnstileToken}
              resetSignal={resetSignal}
            />
          )}

          {error && (
            <div className={styles.errorBanner} role="alert">
              <AlertTriangle size={15} />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" className={styles.submitBtn} disabled={busy}>
            <span>
              {busy
                ? 'Processando...'
                : mode === 'login'
                  ? 'Acessar Conta'
                  : 'Cadastrar e Entrar'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
