import { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Crown,
  ListOrdered,
  MessageSquare,
  Send,
  Trophy,
  UserCheck,
  Users,
} from 'lucide-react';
import type { PublicUser, ServerStateSnapshot } from '../../shared/types';
import { formatCountdown } from './HeaderBar';
import styles from './CommunitySidebar.module.css';

export type SidebarTab = 'chat' | 'queue' | 'ranking';

interface CommunitySidebarProps {
  user: PublicUser | null;
  state: ServerStateSnapshot | null;
  remainingSec: number;
  externalTab?: SidebarTab;
  onTabChange?: (tab: SidebarTab) => void;
  onRequireAuth: () => void;
  onSendChat: (text: string) => boolean;
}

function formatTimeShort(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function formatDurationHuman(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

export function CommunitySidebar({
  user,
  state,
  remainingSec,
  externalTab,
  onTabChange,
  onRequireAuth,
  onSendChat,
}: CommunitySidebarProps) {
  const [internalTab, setInternalTab] = useState<SidebarTab>('chat');
  const tab = externalTab ?? internalTab;

  const setTab = (next: SidebarTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [chatText, setChatText] = useState('');
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (tab === 'chat' && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [state?.recentChat.length, tab]);

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = chatText.trim();
    if (!trimmed) return;
    if (onSendChat(trimmed)) {
      setChatText('');
    }
  };

  const session = state?.session;
  const isGrace = session?.phase === 'grace';
  const userChatOnly = (state?.recentChat || []).filter((m) => m.kind === 'chat');

  return (
    <aside className={styles.sidebar} aria-label="Chat da comunidade, fila e ranking">
      <div className={styles.turnSummary}>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>
            <UserCheck size={12} />
            <span>Jogando agora</span>
          </span>
          <span className={styles.statValue}>
            {session?.activeUsername || 'Ninguém na sala'}
            {session?.activeUserRole === 'owner' && (
              <span className={styles.ownerBadge}>
                <Crown size={10} />
                <span>Dono</span>
              </span>
            )}
          </span>
        </div>

        <div className={styles.statCell}>
          <span className={styles.statLabel}>
            <Clock size={12} />
            <span>{isGrace ? 'Carência (assumir)' : 'Tempo restante'}</span>
          </span>
          <span className={`${styles.statTimer} ${isGrace ? styles.statTimerGrace : ''}`}>
            {session?.phase === 'idle' ? '--:--' : formatCountdown(remainingSec)}
          </span>
        </div>

        <div className={styles.statCell}>
          <span className={styles.statLabel}>
            <ListOrdered size={12} />
            <span>Próximo da fila</span>
          </span>
          <span className={styles.statValue}>
            {state?.nextPlayer?.username || 'Vaga livre'}
          </span>
        </div>

        <div className={styles.statCell}>
          <span className={styles.statLabel}>
            <Users size={12} />
            <span>Assistindo / Fila</span>
          </span>
          <span className={`${styles.statValue} tabular`}>
            {state?.onlineCount ?? 1} assistindo · {state?.queueCount ?? 0} na fila
          </span>
        </div>
      </div>

      <nav className={styles.tabBar} aria-label="Abas da comunidade">
        <button
          type="button"
          className={`${styles.tabBtn} ${tab === 'chat' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('chat')}
        >
          <MessageSquare size={14} />
          <span>Chat</span>
        </button>

        <button
          type="button"
          className={`${styles.tabBtn} ${tab === 'queue' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('queue')}
        >
          <ListOrdered size={14} />
          <span>Fila ({state?.queueCount ?? 0})</span>
        </button>

        <button
          type="button"
          className={`${styles.tabBtn} ${tab === 'ranking' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('ranking')}
        >
          <Trophy size={14} />
          <span>Ranking</span>
        </button>
      </nav>

      <div className={styles.panelBody}>
        {tab === 'chat' && (
          <>
            <div className={styles.scrollArea} ref={chatScrollRef}>
              {userChatOnly.length === 0 ? (
                <div className={styles.emptyState}>
                  <MessageSquare size={22} />
                  <span>Nenhuma mensagem de jogador ainda. Dê um salve no chat!</span>
                </div>
              ) : (
                userChatOnly.map((msg) => {
                  const isOwnerMsg = msg.role === 'owner';
                  return (
                    <div
                      key={msg.id}
                      className={`${styles.chatLine} ${isOwnerMsg ? styles.chatLineOwner : ''}`}
                    >
                      <span className={styles.chatTime}>{formatTimeShort(msg.createdAt)}</span>
                      {isOwnerMsg && (
                        <span className={styles.ownerBadge}>
                          <Crown size={10} />
                          <span>Dono</span>
                        </span>
                      )}
                      <span
                        className={`${styles.chatAuthor} ${
                          isOwnerMsg ? styles.chatAuthorOwner : ''
                        }`}
                      >
                        {msg.username}:
                      </span>
                      <span>{msg.text}</span>
                    </div>
                  );
                })
              )}
            </div>

            <form className={styles.composeForm} onSubmit={handleChatSubmit}>
              <input
                type="text"
                maxLength={240}
                className={styles.textInput}
                placeholder={user ? 'Enviar mensagem no chat...' : 'Entre na conta para conversar'}
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
              />
              <button type="submit" className={styles.sendBtn}>
                <Send size={13} />
                <span>Enviar</span>
              </button>
            </form>
          </>
        )}

        {tab === 'queue' && (
          <div className={styles.scrollArea}>
            {!state || state.queue.length === 0 ? (
              <div className={styles.emptyState}>
                <ListOrdered size={22} />
                <span>Fila vazia no momento. Clique em Fila Gratuita ou Fila Prioritária.</span>
              </div>
            ) : (
              state.queue.map((entry) => (
                <div
                  key={entry.id}
                  className={`${styles.listRow} ${
                    entry.position === 1 ? styles.listRowHighlight : ''
                  } ${entry.role === 'owner' ? styles.listRowOwner : ''}`}
                >
                  <div className={styles.rowMain}>
                    <span className={styles.posNum}>#{entry.position}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.rowTitle}>
                        <span>{entry.username}</span>
                        {entry.role === 'owner' && (
                          <span className={styles.ownerBadge}>
                            <Crown size={10} />
                            <span>Dono</span>
                          </span>
                        )}
                      </div>
                      <div className={styles.rowMeta}>
                        {entry.position === 1
                          ? session?.phase === 'grace'
                            ? 'Em carência para assumir'
                            : 'No controle agora'
                          : 'Aguardando vez'}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`${styles.rowMeta} ${
                      entry.type === 'pass' ? styles.rowMetaAccent : ''
                    }`}
                  >
                    {entry.type === 'pass'
                      ? `Prioritário (${entry.passMinutes ?? 20}m)`
                      : 'Gratuita'}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'ranking' && (
          <div className={styles.scrollArea}>
            {!state || state.ranking.length === 0 ? (
              <div className={styles.emptyState}>
                <Trophy size={22} />
                <span>Ranking será preenchido conforme os jogadores concluírem turnos.</span>
              </div>
            ) : (
              state.ranking.map((item, idx) => (
                <div
                  key={item.userId}
                  className={`${styles.listRow} ${item.role === 'owner' ? styles.listRowOwner : ''}`}
                >
                  <div className={styles.rowMain}>
                    <span className={styles.posNum}>#{idx + 1}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.rowTitle}>
                        <span>{item.username}</span>
                        {item.role === 'owner' && (
                          <span className={styles.ownerBadge}>
                            <Crown size={10} />
                            <span>Dono</span>
                          </span>
                        )}
                      </div>
                      <div className={styles.rowMeta}>Jogando na comunidade</div>
                    </div>
                  </div>
                  <span className={`${styles.rowMeta} tabular`}>
                    {formatDurationHuman(item.totalPlaySeconds)}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
