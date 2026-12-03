import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import { WebSocketServer } from 'ws';
import type {
  ActiveSessionState,
  ChatMessage,
  QueueType,
  ServerStateSnapshot,
  UserRole,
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
  role: UserRole;
  lastSeq: number;
  msgWindowStart: number;
  msgCount: number;
  lastMsgText: string;
  lastMsgAt: number;
  inputWindowStart: number;
  inputCount: number;
}

class StreamEngine {
  private wss: WebSocketServer | null = null;
  private clients = new Map<string, ConnectedClient>();
  private activeSessionTokenId: string | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private queueLeaveCooldowns = new Map<string, number>();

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
        role: 'user',
        lastSeq: -1,
        msgWindowStart: Date.now(),
        msgCount: 0,
        lastMsgText: '',
        lastMsgAt: 0,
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

  private async logSecurity(
    type: 'spam_blocked' | 'flood_blocked' | 'auth_failed' | 'admin_action' | 'abuse_blocked',
    username: string | null,
    detail: string
  ): Promise<void> {
    await db.addSecurityEvent({
      id: crypto.randomUUID(),
      type,
      username,
      detail,
      createdAt: Date.now(),
    });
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
          const dbUser = await db.findUserById(userPayload.sub);
          if (dbUser && !dbUser.banned) {
            client.userId = dbUser.id;
            client.username = dbUser.username;
            client.role = dbUser.role;
            client.lastSeq = -1;
          } else {
            client.userId = null;
            client.username = null;
            client.role = 'user';
          }
        } else {
          client.userId = null;
          client.username = null;
          client.role = 'user';
        }
      } else {
        client.userId = null;
        client.username = null;
        client.role = 'user';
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

      const dbUser = await db.findUserById(client.userId);
      if (!dbUser || dbUser.banned) {
        this.sendToClient(client, {
          type: 'error',
          message: 'Sua conta foi suspensa pela administração.',
        });
        return;
      }

      const now = Date.now();
      if (dbUser.mutedUntil && dbUser.mutedUntil > now) {
        const minsLeft = Math.ceil((dbUser.mutedUntil - now) / 60000);
        this.sendToClient(client, {
          type: 'error',
          message: `Você está silenciado no chat por mais ${minsLeft} min.`,
        });
        return;
      }

      // Skip anti-flood checks for owner/developer, enforce strictly for standard users
      if (dbUser.role !== 'owner') {
        if (now - client.msgWindowStart > 10_000) {
          client.msgWindowStart = now;
          client.msgCount = 0;
        }
        client.msgCount += 1;
        if (client.msgCount > 5) {
          await this.logSecurity('flood_blocked', client.username, 'Excesso de mensagens em 10s');
          this.sendToClient(client, {
            type: 'error',
            message: 'Você está enviando mensagens rápido demais. Aguarde alguns segundos.',
          });
          return;
        }
      }

      const cleanText = packet.text.replace(/\s+/g, ' ').trim();
      if (!cleanText) return;

      if (dbUser.role !== 'owner') {
        if (
          cleanText.toLowerCase() === client.lastMsgText.toLowerCase() &&
          now - client.lastMsgAt < 20_000
        ) {
          await this.logSecurity('spam_blocked', client.username, 'Mensagem repetida bloqueada');
          this.sendToClient(client, {
            type: 'error',
            message: 'Evite repetir a mesma mensagem em sequência.',
          });
          return;
        }
        if (/(.)\1{9,}/.test(cleanText)) {
          await this.logSecurity('spam_blocked', client.username, 'Caractere repetido excessivo');
          this.sendToClient(client, {
            type: 'error',
            message: 'Mensagem bloqueada pelo filtro anti-spam.',
          });
          return;
        }
      }

      client.lastMsgText = cleanText;
      client.lastMsgAt = now;

      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        userId: client.userId,
        username: client.username,
        role: dbUser.role,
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
  }

  async getSnapshot(): Promise<ServerStateSnapshot> {
    const [session, queue, ranking, recentChat, sys] = await Promise.all([
      db.getSession(),
      db.getQueue(),
      db.getRanking(10),
      db.getRecentChat(50),
      db.getSystemSettings(),
    ]);

    return {
      onlineCount: this.clients.size,
      queueCount: queue.length,
      session,
      queue,
      nextPlayer: queue[1] || null,
      ranking,
      recentChat,
      adSettings: sys.adSettings,
      dbMode: db.mode,
      serverTime: Date.now(),
    };
  }

  private sendToClient(client: ConnectedClient, data: unknown): void {
    if (client.ws.readyState === client.ws.OPEN) {
      client.ws.send(JSON.stringify(data));
    }
  }

  private sendToUser(userId: string, data: unknown): void {
    for (const client of this.clients.values()) {
      if (client.userId === userId && client.ws.readyState === client.ws.OPEN) {
        client.ws.send(JSON.stringify(data));
      }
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

  async joinQueue(
    userId: string,
    username: string,
    type: QueueType
  ): Promise<{ ok: boolean; error?: string }> {
    const dbUser = await db.findUserById(userId);
    if (!dbUser) {
      return { ok: false, error: 'Conta não encontrada.' };
    }
    if (dbUser.banned) {
      await this.logSecurity('abuse_blocked', username, 'Conta banida tentou entrar na fila');
      return { ok: false, error: 'Conta suspensa por violação das regras.' };
    }

    const queue = await db.getQueue();
    if (queue.some((q) => q.userId === userId)) {
      return { ok: false, error: 'Você já está na fila ou jogando agora.' };
    }

    const now = Date.now();
    const cooldownUntil = this.queueLeaveCooldowns.get(userId) || 0;
    if (type === 'free' && dbUser.role !== 'owner' && cooldownUntil > now) {
      const waitSec = Math.ceil((cooldownUntil - now) / 1000);
      return {
        ok: false,
        error: `Aguarde ${waitSec}s antes de entrar novamente na fila gratuita.`,
      };
    }

    let passMinutes: number | null = null;
    if (type === 'pass') {
      const consumed = await db.consumePassFromInventory(userId);
      if (!consumed.ok) {
        return {
          ok: false,
          error: 'Você não possui Passe Prioritário disponível. Adquira um pacote ou jogue grátis.',
        };
      }
      passMinutes = consumed.durationMinutes;
    }

    const updatedQueue = await db.insertQueueSorted(
      userId,
      username,
      dbUser.role,
      type,
      passMinutes
    );
    const session = await db.getSession();

    if (session.phase === 'idle' && updatedQueue.length > 0) {
      const first = updatedQueue[0];
      const graceEndsAt = Date.now() + config.queueRules.graceWindowSeconds * 1000;
      const nextSession: ActiveSessionState = {
        ...session,
        activePlayerId: first.userId,
        activeUsername: first.username,
        activeUserRole: first.role,
        sessionType: first.type,
        activePassMinutes: first.passMinutes,
        phase: 'grace',
        phaseEndsAt: graceEndsAt,
        startedAt: null,
        extensionsCount: 0,
      };
      this.activeSessionTokenId = null;
      await db.saveSession(nextSession);
    }

    await this.broadcastState();
    return { ok: true };
  }

  async leaveQueue(userId: string): Promise<{ ok: boolean }> {
    const queue = await db.getQueue();
    const session = await db.getSession();

    this.queueLeaveCooldowns.set(userId, Date.now() + 8000);

    if (session.activePlayerId === userId) {
      await this.advanceQueue('player_left');
      return { ok: true };
    }

    const target = queue.find((q) => q.userId === userId);
    if (target) {
      if (target.type === 'pass' && target.passMinutes) {
        const refundedUser = await db.refundPassToInventory(target.userId, target.passMinutes);
        this.sendToUser(target.userId, {
          type: 'pass:refunded',
          minutes: target.passMinutes,
          passes: refundedUser?.passes ?? 1,
          passInventory: refundedUser?.passInventory ?? [target.passMinutes],
          reason: 'left_queue',
        });
      }
      const filtered = queue.filter((q) => q.userId !== userId);
      await db.saveQueue(filtered);
      await this.broadcastState();
    }
    return { ok: true };
  }

  async claimTurn(
    userId: string,
    username: string
  ): Promise<{ ok: boolean; controlToken?: string; sessionId?: string; error?: string }> {
    const session = await db.getSession();
    const queue = await db.getQueue();

    if (queue[0]?.userId !== userId || session.activePlayerId !== userId) {
      return { ok: false, error: 'Apenas o jogador em 1º lugar na fila pode assumir o controle.' };
    }

    if (session.phase === 'playing' && this.activeSessionTokenId) {
      const controlToken = signControlToken(userId, username, this.activeSessionTokenId);
      return { ok: true, controlToken, sessionId: this.activeSessionTokenId };
    }

    if (session.phase !== 'grace') {
      return { ok: false, error: 'Nenhuma janela de carência ativa para assumir.' };
    }

    const now = Date.now();
    const durationSec =
      session.sessionType === 'pass'
        ? (session.activePassMinutes || 20) * 60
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
    await this.broadcastState();
    return { ok: true, controlToken, sessionId: sessionTokenId };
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

  async verifyControlSession(
    userId: string,
    username: string,
    controlToken?: string,
    expectedSessionId?: string
  ): Promise<{
    authorized: boolean;
    controlToken?: string;
    sessionId?: string;
    phaseEndsAt?: number | null;
    reason?: string;
  }> {
    const session = await db.getSession();
    const queue = await db.getQueue();

    if (
      session.phase !== 'playing' ||
      session.activePlayerId !== userId ||
      queue[0]?.userId !== userId ||
      !this.activeSessionTokenId
    ) {
      return {
        authorized: false,
        reason: 'Você não é o dono da vez de controle ativa no momento.',
      };
    }

    if (expectedSessionId && expectedSessionId !== this.activeSessionTokenId) {
      return {
        authorized: false,
        reason: 'Esta sessão de controle já expirou ou foi substituída.',
      };
    }

    if (controlToken) {
      const decoded = verifyControlToken(controlToken);
      if (
        !decoded ||
        decoded.sub !== userId ||
        decoded.sessionTokenId !== this.activeSessionTokenId
      ) {
        return {
          authorized: false,
          reason: 'Token de controle inválido ou expirado.',
        };
      }
      return {
        authorized: true,
        controlToken,
        sessionId: this.activeSessionTokenId,
        phaseEndsAt: session.phaseEndsAt,
      };
    }

    if (!expectedSessionId) {
      return {
        authorized: false,
        reason: 'Sessão de controle não autorizada para esta aba.',
      };
    }

    return {
      authorized: true,
      controlToken: signControlToken(userId, username, this.activeSessionTokenId),
      sessionId: this.activeSessionTokenId,
      phaseEndsAt: session.phaseEndsAt,
    };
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

  async extendActiveSession(secondsToAdd: number): Promise<boolean> {
    const session = await db.getSession();
    if (session.phase !== 'playing' || !session.phaseEndsAt) {
      return false;
    }

    const maxAllowedMs =
      session.sessionType === 'free'
        ? config.queueRules.freeMaxSeconds * 1000
        : Math.max(3600, (session.activePassMinutes || 20) * 60) * 2 * 1000;

    const baseStart = session.startedAt || Date.now();
    const proposedEnd = session.phaseEndsAt + secondsToAdd * 1000;
    const cappedEnd = Math.min(proposedEnd, baseStart + maxAllowedMs);

    const updated: ActiveSessionState = {
      ...session,
      phaseEndsAt: cappedEnd,
      extensionsCount: session.extensionsCount + 1,
    };
    await db.saveSession(updated);
    await this.broadcastState();
    return true;
  }

  async advanceQueue(
    reason: 'time_expired' | 'grace_timeout' | 'player_left' | 'admin_skipped'
  ): Promise<void> {
    const session = await db.getSession();
    const queue = await db.getQueue();

    // Credit played time for ranking
    if (session.phase === 'playing' && session.activePlayerId && session.startedAt) {
      const elapsedSec = Math.max(1, Math.round((Date.now() - session.startedAt) / 1000));
      await db.updateUserStats(session.activePlayerId, { playSeconds: elapsedSec });
    }

    // Refund priority pass automatically if player missed grace call or left before claiming
    if (
      session.phase === 'grace' &&
      session.sessionType === 'pass' &&
      session.activePlayerId &&
      session.activePassMinutes &&
      (reason === 'grace_timeout' || reason === 'player_left')
    ) {
      const refundedUser = await db.refundPassToInventory(
        session.activePlayerId,
        session.activePassMinutes
      );
      this.sendToUser(session.activePlayerId, {
        type: 'pass:refunded',
        minutes: session.activePassMinutes,
        passes: refundedUser?.passes ?? 1,
        passInventory: refundedUser?.passInventory ?? [session.activePassMinutes],
        reason,
      });
    }

    const previousName = session.activeUsername;
    const previousPlayerId = session.activePlayerId;
    this.activeSessionTokenId = null;

    this.broadcast({
      type: 'control:reset',
      reason,
      previousPlayer: previousName,
      previousPlayerId,
    });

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
        activeUserRole: next.role,
        sessionType: next.type,
        activePassMinutes: next.passMinutes,
        phase: 'grace',
        phaseEndsAt: graceEndsAt,
        startedAt: null,
        extensionsCount: 0,
      };
      await db.saveSession(nextSession);
    } else {
      const idleSession: ActiveSessionState = {
        ...session,
        activePlayerId: null,
        activeUsername: null,
        activeUserRole: null,
        sessionType: null,
        activePassMinutes: null,
        phase: 'idle',
        phaseEndsAt: null,
        startedAt: null,
        extensionsCount: 0,
      };
      await db.saveSession(idleSession);
    }

    await this.broadcastState();
  }

  // Owner/Admin exclusive powers
  async adminSkipActive(adminUsername: string): Promise<void> {
    await this.logSecurity('admin_action', adminUsername, 'Pulou/encerrou a vez do jogador ativo');
    await this.advanceQueue('admin_skipped');
  }

  async adminRemoveFromQueue(adminUsername: string, targetUserId: string): Promise<void> {
    const queue = await db.getQueue();
    const session = await db.getSession();
    if (session.activePlayerId === targetUserId) {
      await this.adminSkipActive(adminUsername);
      return;
    }
    const target = queue.find((q) => q.userId === targetUserId);
    if (target) {
      if (target.type === 'pass' && target.passMinutes) {
        await db.refundPassToInventory(target.userId, target.passMinutes);
      }
      await db.saveQueue(queue.filter((q) => q.userId !== targetUserId));
      await this.logSecurity('admin_action', adminUsername, `Removeu ${target.username} da fila`);
      await this.broadcastState();
    }
  }
}

export const engine = new StreamEngine();
