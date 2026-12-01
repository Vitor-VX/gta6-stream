import { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Disc3,
  ListOrdered,
  MessageSquare,
  Music,
  Plus,
  Send,
  Trophy,
  UserCheck,
  Users,
} from 'lucide-react';
import type { PublicUser, ServerStateSnapshot } from '../../shared/types';
import { formatCountdown } from './HeaderBar';
import styles from './CommunitySidebar.module.css';

export type SidebarTab = 'chat' | 'music' | 'queue' | 'ranking';

interface CommunitySidebarProps {
  user: PublicUser | null;
  state: ServerStateSnapshot | null;
  remainingSec: number;
  externalTab?: SidebarTab;
  onTabChange?: (tab: SidebarTab) => void;
  onRequireAuth: () => void;
  onSendChat: (text: string) => boolean;
  onRequestMusic: (title: string, artist: string, sourceUrl: string) => Promise<void>;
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
  onRequestMusic,
}: CommunitySidebarProps) {
  const [internalTab, setInternalTab] = useState<SidebarTab>('chat');
  const tab = externalTab ?? internalTab;

  const setTab = (next: SidebarTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [chatText, setChatText] = useState('');
  const [musicTitle, setMusicTitle] = useState('');
  const [musicArtist, setMusicArtist] = useState('');
  const [musicUrl, setMusicUrl] = useState('');
  const [musicBusy, setMusicBusy] = useState(false);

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

  const handleMusicSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!musicTitle.trim() || !musicArtist.trim()) return;
    setMusicBusy(true);
    try {
      await onRequestMusic(musicTitle.trim(), musicArtist.trim(), musicUrl.trim());
      setMusicTitle('');
      setMusicArtist('');
      setMusicUrl('');
    } finally {
      setMusicBusy(false);
    }
  };

  const session = state?.session;
  const isGrace = session?.phase === 'grace';

  return (
    <aside className={styles.sidebar} aria-label="Comunidade, fila, música e ranking">
      <div className={styles.turnSummary}>
        <div className={styles.statCell}>
          <span className={styles.statLabel}>
            <UserCheck size={12} />
            <span>Jogando agora</span>
          </span>
          <span className={styles.statValue}>
            {session?.activeUsername || 'Ninguém na sala'}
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
            <span>Online / Fila</span>
          </span>
          <span className={`${styles.statValue} tabular`}>
            {state?.onlineCount ?? 1} online · {state?.queueCount ?? 0} na fila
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
          className={`${styles.tabBtn} ${tab === 'music' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('music')}
        >
          <Music size={14} />
          <span>Música</span>
        </button>

        <button
          type="button"
          className={`${styles.tabBtn} ${tab === 'queue' ? styles.tabBtnActive : ''}`}
          onClick={() => setTab('queue')}
        >
          <ListOrdered size={14} />
          <span>Fila</span>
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
              {!state || state.recentChat.length === 0 ? (
                <div className={styles.emptyState}>
                  <MessageSquare size={22} />
                  <span>Sem mensagens ainda. Inicie a conversa da live.</span>
                </div>
              ) : (
                state.recentChat.map((msg) =>
                  msg.kind === 'system' ? (
                    <div key={msg.id} className={styles.chatSystem}>
                      <span className={styles.chatTime}>{formatTimeShort(msg.createdAt)}</span>
                      <span>{msg.text}</span>
                    </div>
                  ) : (
                    <div key={msg.id} className={styles.chatLine}>
                      <span className={styles.chatTime}>{formatTimeShort(msg.createdAt)}</span>
                      <span className={styles.chatAuthor}>{msg.username}:</span>
                      <span>{msg.text}</span>
                    </div>
                  )
                )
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

        {tab === 'music' && (
          <>
            <form className={styles.musicForm} onSubmit={(e) => void handleMusicSubmit(e)}>
              <div className={styles.musicInputsRow}>
                <input
                  type="text"
                  maxLength={80}
                  required
                  className={styles.textInput}
                  placeholder="Nome da música"
                  value={musicTitle}
                  onChange={(e) => setMusicTitle(e.target.value)}
                />
                <input
                  type="text"
                  maxLength={60}
                  required
                  className={styles.textInput}
                  placeholder="Artista"
                  value={musicArtist}
                  onChange={(e) => setMusicArtist(e.target.value)}
                />
              </div>
              <div className={styles.composeForm} style={{ padding: 0, border: 'none', background: 'transparent' }}>
                <input
                  type="url"
                  maxLength={240}
                  className={styles.textInput}
                  placeholder="Link opcional (https://...)"
                  value={musicUrl}
                  onChange={(e) => setMusicUrl(e.target.value)}
                />
                <button type="submit" className={styles.sendBtn} disabled={musicBusy}>
                  <Plus size={14} />
                  <span>Pedir</span>
                </button>
              </div>
            </form>

            <div className={styles.scrollArea}>
              {!state || state.musicQueue.length === 0 ? (
                <div className={styles.emptyState}>
                  <Disc3 size={22} />
                  <span>Nenhuma música na fila. Peça a trilha de Vice City acima.</span>
                </div>
              ) : (
                state.musicQueue.map((track) => (
                  <div
                    key={track.id}
                    className={`${styles.listRow} ${
                      track.status === 'playing' ? styles.listRowHighlight : ''
                    }`}
                  >
                    <div className={styles.rowMain}>
                      <Disc3
                        size={16}
                        color={track.status === 'playing' ? 'var(--accent-green)' : 'var(--text-muted)'}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div className={styles.rowTitle}>
                          {track.title} — {track.artist}
                        </div>
                        <div className={styles.rowMeta}>Pedido por {track.username}</div>
                      </div>
                    </div>
                    <span
                      className={`${styles.rowMeta} ${
                        track.status === 'playing' ? styles.rowMetaGreen : ''
                      }`}
                    >
                      {track.status === 'playing' ? 'Tocando' : 'Na fila'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {tab === 'queue' && (
          <div className={styles.scrollArea}>
            {!state || state.queue.length === 0 ? (
              <div className={styles.emptyState}>
                <ListOrdered size={22} />
                <span>Fila vazia no momento. Clique em Fila Gratuita ou Passe para jogar.</span>
              </div>
            ) : (
              state.queue.map((entry) => (
                <div
                  key={entry.id}
                  className={`${styles.listRow} ${
                    entry.position === 1 ? styles.listRowHighlight : ''
                  }`}
                >
                  <div className={styles.rowMain}>
                    <span className={styles.posNum}>#{entry.position}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.rowTitle}>{entry.username}</div>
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
                    {entry.type === 'pass' ? 'Passe' : 'Gratuita'}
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
                <div key={item.userId} className={styles.listRow}>
                  <div className={styles.rowMain}>
                    <span className={styles.posNum}>#{idx + 1}</span>
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.rowTitle}>{item.username}</div>
                      <div className={styles.rowMeta}>
                        {item.totalInteractions} interações
                      </div>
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
