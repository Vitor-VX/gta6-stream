import { useEffect, useState } from 'react';
import { ArrowLeft, Loader2, ShieldAlert } from 'lucide-react';
import type { PublicUser, ServerStateSnapshot } from '../../shared/types';
import { PlayPage } from '../pages/PlayPage';
import {
  apiRequest,
  clearControlSessionAuth,
  getControlSessionGrant,
  getControlToken,
  getUserToken,
  setControlSessionGrant,
  setControlToken,
} from '../utils/api';
import { navigateTo } from '../utils/router';
import styles from './ControlPlayGuard.module.css';

interface ControlPlayGuardProps {
  routeSessionId: string | null;
  currentUser: PublicUser | null;
  onExitToLobby: (reasonNotice?: string) => void;
}

type GuardState =
  | { status: 'checking' }
  | { status: 'denied'; message: string }
  | {
      status: 'authorized';
      user: PublicUser;
      sessionId: string;
      phaseEndsAt: number | null;
      initialState: ServerStateSnapshot;
    };

export function ControlPlayGuard({
  routeSessionId,
  currentUser,
  onExitToLobby,
}: ControlPlayGuardProps) {
  const [guardState, setGuardState] = useState<GuardState>({ status: 'checking' });

  useEffect(() => {
    let active = true;
    setGuardState({ status: 'checking' });

    const verify = async () => {
      const userToken = getUserToken();
      if (!userToken) {
        clearControlSessionAuth();
        if (active) {
          setGuardState({
            status: 'denied',
            message: 'Você precisa estar autenticado e ter assumido o controle no lobby para acessar esta página.',
          });
        }
        return;
      }

      const grant = getControlSessionGrant();
      if (!grant) {
        setControlToken(null);
        if (active) {
          setGuardState({
            status: 'denied',
            message:
              'Sessão de controle não autorizada nesta aba ou navegador. Assuma o controle diretamente pela fila no lobby.',
          });
        }
        return;
      }

      if (routeSessionId && grant.sessionId !== routeSessionId) {
        clearControlSessionAuth();
        if (active) {
          setGuardState({
            status: 'denied',
            message: 'Esta URL de sessão não corresponde à sessão ativa autorizada para você.',
          });
        }
        return;
      }

      try {
        let verifiedUser = currentUser;
        if (!verifiedUser) {
          const meRes = await apiRequest<{ user: PublicUser; controlToken: string | null }>('/api/auth/me');
          verifiedUser = meRes.user;
        }

        if (verifiedUser.id !== grant.userId) {
          clearControlSessionAuth();
          if (active) {
            setGuardState({
              status: 'denied',
              message: 'Esta sessão pertence a outro usuário.',
            });
          }
          return;
        }

        const expectedSessionId = routeSessionId || grant.sessionId;
        const verifyRes = await apiRequest<{
          authorized: boolean;
          controlToken: string;
          sessionId: string;
          phaseEndsAt: number | null;
          state: ServerStateSnapshot;
        }>('/api/control/verify', {
          method: 'POST',
          body: JSON.stringify({
            controlToken: getControlToken() || undefined,
            sessionId: expectedSessionId,
          }),
        });

        if (!verifyRes.authorized || !verifyRes.controlToken || !verifyRes.sessionId) {
          throw new Error('Sessão de controle inválida ou expirada.');
        }

        if (!active) return;

        setControlToken(verifyRes.controlToken);
        setControlSessionGrant({
          sessionId: verifyRes.sessionId,
          userId: verifiedUser.id,
          grantedAt: grant.grantedAt,
        });

        setGuardState({
          status: 'authorized',
          user: verifiedUser,
          sessionId: verifyRes.sessionId,
          phaseEndsAt: verifyRes.phaseEndsAt,
          initialState: verifyRes.state,
        });
      } catch (err) {
        clearControlSessionAuth();
        if (active) {
          setGuardState({
            status: 'denied',
            message:
              err instanceof Error
                ? err.message
                : 'Acesso negado: sua vez não está ativa ou o turno foi encerrado.',
          });
        }
      }
    };

    void verify();

    return () => {
      active = false;
    };
  }, [routeSessionId, currentUser]);

  if (guardState.status === 'checking') {
    return (
      <main className={styles.guardPage}>
        <div className={styles.guardCard}>
          <div className={styles.iconBoxCheck}>
            <Loader2 size={22} />
          </div>
          <h1 className={styles.title}>Validando sessão de controle</h1>
          <p className={styles.description}>
            Verificando autenticidade da conta e titularidade do turno ativo...
          </p>
        </div>
      </main>
    );
  }

  if (guardState.status === 'denied') {
    return (
      <main className={styles.guardPage}>
        <div className={styles.guardCard} role="alert">
          <div className={styles.iconBoxDenied}>
            <ShieldAlert size={22} />
          </div>
          <h1 className={styles.title}>Acesso negado à sessão</h1>
          <p className={styles.description}>{guardState.message}</p>
          <button
            type="button"
            className={styles.backBtn}
            onClick={() => {
              navigateTo('/', { replace: true });
              onExitToLobby();
            }}
          >
            <ArrowLeft size={15} />
            <span>Voltar para a Transmissão</span>
          </button>
        </div>
      </main>
    );
  }

  return (
    <PlayPage
      user={guardState.user}
      sessionId={guardState.sessionId}
      initialPhaseEndsAt={guardState.phaseEndsAt}
      initialState={guardState.initialState}
      onExitToLobby={onExitToLobby}
    />
  );
}
