import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import { WebSocketServer } from 'ws';
import {
  INTERACTION_CATALOG,
  type ActiveSessionState,
  type ChatMessage,
  type GameplayInteractionEvent,
  type InteractionCategory,
  type MusicTrack,
  type QueueType,
  type ServerStateSnapshot,
} from '../shared/types.ts';
import { config } from './config.ts';
import { db } from './db.ts';
import {
  isOriginAllowed,
  signControlToken,
  verifyControlToken,
  verifyUserToken,
  wsIncomingPacketSchema,
} from './security.ts';

interface ConnectedClient {
  id: string;
  ws: WebSocket;
  userId: string | null;
  username: string | null;
  lastSeq: number;
  msgWindowStart: number;
  msgCount: number;
  inputWindowStart: number;
  inputCount: number;
}

class StreamEngine {
  private wss: WebSocketServer | null = null;
  private clients = new Map<string, ConnectedClient>();
  private activeSessionTokenId: string | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private interactionCooldowns = new Map<string, number>();
  private currentTrackEndsAt: number | null = null;

  attachWebSocketServer(wss: WebSocketServer): void {
    this.wss = wss;

    wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      const origin = req.headers.origin;
      const host = req.headers.host;
      if (!isOriginAllowed(origin, host)) {
        ws.close(1008, 'Origem não autorizada');
        return;
      }

      const client: ConnectedClient = {
        id: crypto.randomUUID(),
        ws,
        userId: null,
        username: null,
        lastSeq: -1,
        msgWindowStart: Date.now(),
        msgCount: 0,
        inputWindowStart: Date.now(),
        inputCount: 0,
      };
      this.clients.set(client.id, client);

      void this.sendFullStateToClient(client);
      void this.broadcastPresence();

      ws.on('message', (raw, isBinary) => {
        if (isBinary) {
          ws.send(JSON.stringify({ type: 'error', message: 'Pacotes binários não são aceitos.' }));
          return;
        }
        const byteLen = Buffer.byteLength(raw.toString(), 'utf8');
        if (byteLen > 16384) {
          ws.close(1009, 'Pacote excede o limite de 16 KB');
          return;
        }
        void this.handleWsMessage(client, raw.toString('utf8'));
      });

      ws.on('close', () => {
        this.clients.delete(client.id);
        void this.broadcastPresence();
      });

      ws.on('error', () => {
        this.clients.delete(client.id);
      });
    });

    if (!this.tickTimer) {
      this.tickTimer = setInterval(() => {
        void this.tick();
      }, 1000);
    }
  }

  private async handleWsMessage(client: ConnectedClient, rawText: string): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      this.sendToClient(client, { type: 'error', message: 'JSON malformado.' });
      return;
    }

    const parsed = wsIncomingPacketSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.sendToClient(client, { type: 'error', message: 'Pacote inválido ou fora do padrão.' });
      return;
    }

    const packet = parsed.data;

    if (packet.type === 'ping') {
      this.sendToClient(client, { type: 'pong', ts: packet.ts, serverTime: Date.now() });
      return;
    }

    if (packet.type === 'auth:sync') {
      if (packet.userToken) {
        const userPayload = verifyUserToken(packet.userToken);
        if (userPayload) {
          client.userId = userPayload.sub;
          client.username = userPayload.username;
          client.lastSeq = -1;
        } else {
          client.userId = null;
          client.username = null;
        }
      } else {
        client.userId = null;
        client.username = null;
      }
      await this.sendFullStateToClient(client);
      return;
    }

    if (packet.type === 'chat:send') {
      if (!client.userId || !client.username) {
        this.sendToClient(client, {
          type: 'error',
          message: 'Faça login para enviar mensagens no chat.',
        });
        return;
      }

      const now = Date.now();
      if (now - client.msgWindowStart > 10_000) {
        client.msgWindowStart = now;
        client.msgCount = 0;
      }
      client.msgCount += 1;
      if (client.msgCount > 8) {
        this.sendToClient(client, {
          type: 'error',
          message: 'Você está enviando mensagens rápido demais.',
        });
        return;
      }

      const cleanText = packet.text.replace(/\s+/g, ' ').trim();
      if (!cleanText) return;

      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        userId: client.userId,
        username: client.username,
        text: cleanText,
        kind: 'chat',
        createdAt: now,
      };
      await db.addChatMessage(msg);
      this.broadcast({ type: 'chat:message', message: msg });
      return;
    }

    if (packet.type === 'control:input') {
      const now = Date.now();
      if (now - client.inputWindowStart > 1000) {
        client.inputWindowStart = now;
        client.inputCount = 0;
      }
      client.inputCount += 1;
      if (client.inputCount > 120) {
        this.sendToClient(client, {
          type: 'control:rejected',
          reason: 'Taxa de comandos excedida.',
        });
        return;
      }

      const decoded = verifyControlToken(packet.controlToken);
      const session = await db.getSession();
      const queue = await db.getQueue();

      const isAuthorized =
        Boolean(decoded) &&
        decoded?.sessionTokenId === this.activeSessionTokenId &&
        session.phase === 'playing' &&
        session.activePlayerId === decoded?.sub &&
        queue[0]?.userId === decoded?.sub;

      if (!isAuthorized || !decoded) {
        this.sendToClient(client, {
          type: 'control:rejected',
          reason: 'Somente o jogador em 1º lugar ativo com JWT válido pode controlar.',
        });
        return;
      }

      if (packet.seq <= client.lastSeq) {
        this.sendToClient(client, {
          type: 'control:rejected',
          reason: 'Pacote de controle fora de ordem.',
        });
        return;
      }
      client.lastSeq = packet.seq;

      // Acknowledge input command with server timestamp (also acts as authoritative relay telemetry)
      this.sendToClient(client, {
        type: 'control:ack',
        seq: packet.seq,
        channel: packet.channel,
        kind: packet.payload.kind,
        code: packet.payload.code || null,
        serverTime: now,
      });
    }
  }

  private async tick(): Promise<void> {
    const now = Date.now();
    const session = await db.getSession();

    if (session.phase !== 'idle' && session.phaseEndsAt && now >= session.phaseEndsAt) {
      await this.advanceQueue(session.phase === 'grace' ? 'grace_timeout' : 'time_expired');
    }

    // Advance music queue when current track ends
    if (this.currentTrackEndsAt && now >= this.currentTrackEndsAt) {
      await this.advanceMusicQueue();
    }
  }

  async getSnapshot(): Promise<ServerStateSnapshot> {
    const [session, queue, ranking, musicQueue, recentChat, recentInteractions] = await Promise.all([
      db.getSession(),
      db.getQueue(),
      db.getRanking(10),
      db.getMusicQueue(),
      db.getRecentChat(50),
      db.getRecentInteractions(15),
    ]);

    return {
      onlineCount: this.clients.size,
      queueCount: queue.length,
      session,
      queue,
      nextPlayer: queue[1] || null,
      ranking,
      musicQueue,
      recentChat,
      recentInteractions,
      dbMode: db.mode,
      serverTime: Date.now(),
    };
  }

  private sendToClient(client: ConnectedClient, data: unknown): void {
    if (client.ws.readyState === client.ws.OPEN) {
      client.ws.send(JSON.stringify(data));
    }
  }

  private async sendFullStateToClient(client: ConnectedClient): Promise<void> {
    const snapshot = await this.getSnapshot();
    this.sendToClient(client, { type: 'state:sync', state: snapshot });
  }

  broadcast(data: unknown): void {
    const serialized = JSON.stringify(data);
    for (const client of this.clients.values()) {
      if (client.ws.readyState === client.ws.OPEN) {
        client.ws.send(serialized);
      }
    }
  }

  async broadcastState(): Promise<void> {
    const snapshot = await this.getSnapshot();
    this.broadcast({ type: 'state:sync', state: snapshot });
  }

  private async broadcastPresence(): Promise<void> {
    const queue = await db.getQueue();
    this.broadcast({
      type: 'presence:update',
      onlineCount: this.clients.size,
      queueCount: queue.length,
    });
  }

  async addSystemMessage(text: string): Promise<void> {
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      userId: 'system',
      username: 'Sistema ViceStream',
      text,
      kind: 'system',
      createdAt: Date.now(),
    };
    await db.addChatMessage(msg);
    this.broadcast({ type: 'chat:message', message: msg });
  }

  async joinQueue(userId: string, username: string, type: QueueType): Promise<{ ok: boolean; error?: string }> {
    const queue = await db.getQueue();
    if (queue.some((q) => q.userId === userId)) {
      return { ok: false, error: 'Você já está na fila ou jogando agora.' };
    }

    if (type === 'pass') {
      const user = await db.findUserById(userId);
      if (!user || user.passes < 1) {
        return {
          ok: false,
          error: 'Você não possui Passe Prioritário disponível. Adquira um passe ou entre na fila gratuita.',
        };
      }
      await db.updateUserStats(userId, { passes: -1 });
    }

    const updatedQueue = await db.insertQueueSorted(userId, username, type);
    const session = await db.getSession();

    if (session.phase === 'idle' && updatedQueue.length > 0) {
      const first = updatedQueue[0];
      const graceEndsAt = Date.now() + config.queueRules.graceWindowSeconds * 1000;
      const nextSession: ActiveSessionState = {
        ...session,
        activePlayerId: first.userId,
        activeUsername: first.username,
        sessionType: first.type,
        phase: 'grace',
        phaseEndsAt: graceEndsAt,
        startedAt: null,
        extensionsCount: 0,
      };
      this.activeSessionTokenId = null;
      await db.saveSession(nextSession);
      await this.addSystemMessage(
        `${first.username} chegou em 1º lugar e tem 60s para assumir o controle.`
      );
    } else {
      await this.addSystemMessage(
        `${username} entrou na fila (${type === 'pass' ? 'Passe Prioritário' : 'Fila Gratuita'}).`
      );
    }

    await this.broadcastState();
    return { ok: true };
  }

  async leaveQueue(userId: string, username: string): Promise<{ ok: boolean }> {
    const queue = await db.getQueue();
    const session = await db.getSession();

    if (session.activePlayerId === userId) {
      await this.advanceQueue('player_left');
      return { ok: true };
    }

    const filtered = queue.filter((q) => q.userId !== userId);
    if (filtered.length !== queue.length) {
      await db.saveQueue(filtered);
      await this.addSystemMessage(`${username} saiu da fila.`);
      await this.broadcastState();
    }
    return { ok: true };
  }

  async claimTurn(
    userId: string,
    username: string
  ): Promise<{ ok: boolean; controlToken?: string; error?: string }> {
    const session = await db.getSession();
    const queue = await db.getQueue();

    if (queue[0]?.userId !== userId || session.activePlayerId !== userId) {
      return { ok: false, error: 'Apenas o jogador em 1º lugar na fila pode assumir o controle.' };
    }

    if (session.phase === 'playing' && this.activeSessionTokenId) {
      const controlToken = signControlToken(userId, username, this.activeSessionTokenId);
      return { ok: true, controlToken };
    }

    if (session.phase !== 'grace') {
      return { ok: false, error: 'Nenhuma janela de carência ativa para assumir.' };
    }

    const now = Date.now();
    const durationSec =
      session.sessionType === 'pass'
        ? config.queueRules.passTurnSeconds
        : config.queueRules.freeTurnSeconds;

    const sessionTokenId = crypto.randomUUID();
    this.activeSessionTokenId = sessionTokenId;

    const nextSession: ActiveSessionState = {
      ...session,
      phase: 'playing',
      startedAt: now,
      phaseEndsAt: now + durationSec * 1000,
      extensionsCount: 0,
    };
    await db.saveSession(nextSession);

    const controlToken = signControlToken(userId, username, sessionTokenId);
    await this.addSystemMessage(
      `${username} assumiu o controle da partida (${Math.round(durationSec / 60)} min).`
    );
    await this.broadcastState();
    return { ok: true, controlToken };
  }

  issueControlTokenIfActive(userId: string, username: string, session: ActiveSessionState): string | null {
    if (
      session.phase === 'playing' &&
      session.activePlayerId === userId &&
      this.activeSessionTokenId
    ) {
      return signControlToken(userId, username, this.activeSessionTokenId);
    }
    return null;
  }

  async isAuthorizedControlToken(userId: string, controlToken: string): Promise<boolean> {
    if (!controlToken) return false;
    const decoded = verifyControlToken(controlToken);
    if (!decoded || decoded.sub !== userId) return false;
    if (decoded.sessionTokenId !== this.activeSessionTokenId) return false;
    const session = await db.getSession();
    const queue = await db.getQueue();
    return (
      session.phase === 'playing' &&
      session.activePlayerId === userId &&
      queue[0]?.userId === userId
    );
  }

  async extendActiveSession(secondsToAdd: number, supporterName: string): Promise<boolean> {
    const session = await db.getSession();
    if (session.phase !== 'playing' || !session.phaseEndsAt) {
      return false;
    }

    const maxAllowedMs =
      session.sessionType === 'free'
        ? config.queueRules.freeMaxSeconds * 1000
        : config.queueRules.passTurnSeconds * 2 * 1000;

    const baseStart = session.startedAt || Date.now();
    const proposedEnd = session.phaseEndsAt + secondsToAdd * 1000;
    const cappedEnd = Math.min(proposedEnd, baseStart + maxAllowedMs);

    const updated: ActiveSessionState = {
      ...session,
      phaseEndsAt: cappedEnd,
      extensionsCount: session.extensionsCount + 1,
    };
    await db.saveSession(updated);
    await this.addSystemMessage(
      `Extensão confirmada (+${secondsToAdd}s) para ${session.activeUsername} por ${supporterName}.`
    );
    await this.broadcastState();
    return true;
  }

  private async advanceQueue(reason: 'time_expired' | 'grace_timeout' | 'player_left'): Promise<void> {
    const session = await db.getSession();
    const queue = await db.getQueue();

    // Credit played time for ranking
    if (session.phase === 'playing' && session.activePlayerId && session.startedAt) {
      const elapsedSec = Math.max(
        1,
        Math.round((Date.now() - session.startedAt) / 1000)
      );
      await db.updateUserStats(session.activePlayerId, { playSeconds: elapsedSec });
    }

    const previousName = session.activeUsername;
    this.activeSessionTokenId = null;

    // Reset all client controls immediately
    this.broadcast({
      type: 'control:reset',
      reason,
      previousPlayer: previousName,
    });

    // Reset lastSeq for connected clients
    for (const client of this.clients.values()) {
      client.lastSeq = -1;
    }

    const remaining = queue.slice(1);
    await db.saveQueue(remaining);

    if (remaining.length > 0) {
      const next = remaining[0];
      const graceEndsAt = Date.now() + config.queueRules.graceWindowSeconds * 1000;
      const nextSession: ActiveSessionState = {
        ...session,
        activePlayerId: next.userId,
        activeUsername: next.username,
        sessionType: next.type,
        phase: 'grace',
        phaseEndsAt: graceEndsAt,
        startedAt: null,
        extensionsCount: 0,
      };
      await db.saveSession(nextSession);

      const reasonLabel =
        reason === 'grace_timeout'
          ? `${previousName || 'Jogador'} não assumiu na janela de carência.`
          : reason === 'player_left'
            ? `${previousName || 'Jogador'} encerrou a sessão.`
            : `Tempo de ${previousName || 'Jogador'} encerrado.`;

      await this.addSystemMessage(
        `${reasonLabel} Próximo: ${next.username} tem 60s para assumir o controle.`
      );
    } else {
      const idleSession: ActiveSessionState = {
        ...session,
        activePlayerId: null,
        activeUsername: null,
        sessionType: null,
        phase: 'idle',
        phaseEndsAt: null,
        startedAt: null,
        extensionsCount: 0,
      };
      await db.saveSession(idleSession);
      if (previousName) {
        await this.addSystemMessage(`Sessão de ${previousName} finalizada. Fila livre agora.`);
      }
    }

    await this.broadcastState();
  }

  async triggerInteraction(
    userId: string,
    username: string,
    category: InteractionCategory,
    actionKey: string
  ): Promise<{ ok: boolean; event?: GameplayInteractionEvent; error?: string }> {
    const item = INTERACTION_CATALOG.find(
      (entry) => entry.key === actionKey && entry.category === category
    );
    if (!item) {
      return { ok: false, error: 'Ação de interação inválida.' };
    }

    const cooldownKey = `${userId}:${item.key}`;
    const now = Date.now();
    const lastUsed = this.interactionCooldowns.get(cooldownKey) || 0;
    const waitMs = item.cooldownSec * 1000 - (now - lastUsed);
    if (waitMs > 0) {
      return {
        ok: false,
        error: `Aguarde ${Math.ceil(waitMs / 1000)}s para usar "${item.label}" novamente.`,
      };
    }

    this.interactionCooldowns.set(cooldownKey, now);

    const event: GameplayInteractionEvent = {
      id: crypto.randomUUID(),
      userId,
      username,
      category: item.category,
      actionKey: item.key,
      label: item.label,
      amountBrl: item.amountBrl,
      createdAt: now,
    };

    await db.addInteraction(event);
    await db.updateUserStats(userId, { interactions: 1 });

    this.broadcast({ type: 'interaction:triggered', event });
    await this.broadcastState();
    return { ok: true, event };
  }

  async requestMusic(
    userId: string,
    username: string,
    title: string,
    artist: string,
    sourceUrl: string
  ): Promise<{ ok: boolean; track?: MusicTrack }> {
    const existing = await db.getMusicQueue();
    const hasPlaying = existing.some((t) => t.status === 'playing');
    const durationSec = 180;

    const track: MusicTrack = {
      id: crypto.randomUUID(),
      userId,
      username,
      title,
      artist,
      sourceUrl,
      durationSec,
      status: hasPlaying ? 'queued' : 'playing',
      createdAt: Date.now(),
    };

    await db.addMusicTrack(track);
    if (!hasPlaying) {
      this.currentTrackEndsAt = Date.now() + durationSec * 1000;
    }

    await this.addSystemMessage(`${username} pediu na rádio: ${title} — ${artist}.`);
    await this.broadcastState();
    return { ok: true, track };
  }

  private async advanceMusicQueue(): Promise<void> {
    const list = await db.getMusicQueue();
    const current = list.find((t) => t.status === 'playing');
    if (current) {
      await db.updateMusicStatus(current.id, 'played');
    }
    const next = list.find((t) => t.status === 'queued');
    if (next) {
      await db.updateMusicStatus(next.id, 'playing');
      this.currentTrackEndsAt = Date.now() + next.durationSec * 1000;
    } else {
      this.currentTrackEndsAt = null;
    }
    await this.broadcastState();
  }
}

export const engine = new StreamEngine();
