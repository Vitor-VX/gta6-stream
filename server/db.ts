import crypto from 'node:crypto';
import { type Collection, type Db, MongoClient } from 'mongodb';
import type {
  ActiveSessionState,
  ChatMessage,
  GameplayInteractionEvent,
  MusicTrack,
  QueueEntry,
  QueueType,
  RankingEntry,
} from '../shared/types.ts';
import { config } from './config.ts';

export interface StoredUser {
  id: string;
  username: string;
  usernameLower: string;
  passwordHash: string;
  passes: number;
  totalPlaySeconds: number;
  totalInteractions: number;
  termsAcceptedVersion: string | null;
  termsAcceptedAt: number | null;
  createdAt: number;
}

export interface StoredPayment {
  id: string;
  orderId: string;
  userId: string;
  username: string;
  kind: 'extension_1m' | 'vip_pass';
  amountBrl: number;
  status: 'pending' | 'paid';
  createdAt: number;
  paidAt: number | null;
}

class DataStore {
  private client: MongoClient | null = null;
  private db: Db | null = null;
  public mode: 'mongodb_atlas' | 'memory_fallback' = 'memory_fallback';

  // In-memory store (used automatically when MONGODB_URI is not configured)
  private memUsers = new Map<string, StoredUser>();
  private memQueue: QueueEntry[] = [];
  private memSession: ActiveSessionState = {
    activePlayerId: null,
    activeUsername: null,
    sessionType: null,
    phase: 'idle',
    phaseEndsAt: null,
    startedAt: null,
    extensionsCount: 0,
    graceDurationSec: config.queueRules.graceWindowSeconds,
    freeMaxSec: config.queueRules.freeMaxSeconds,
    passMaxSec: config.queueRules.passTurnSeconds,
  };
  private memChat: ChatMessage[] = [];
  private memMusic: MusicTrack[] = [];
  private memInteractions: GameplayInteractionEvent[] = [];
  private memPayments = new Map<string, StoredPayment>();

  async init(): Promise<void> {
    if (!config.mongodbUri) {
      this.mode = 'memory_fallback';
      return;
    }

    try {
      this.client = new MongoClient(config.mongodbUri, {
        serverSelectionTimeoutMS: 5000,
      });
      await this.client.connect();
      this.db = this.client.db(config.mongodbDbName);
      await this.ensureIndexes();
      this.mode = 'mongodb_atlas';
      console.log(`[DB] Connected to MongoDB Atlas (${config.mongodbDbName})`);
    } catch (err) {
      console.warn('[DB] MongoDB Atlas connection failed, falling back to memory store:', err);
      this.client = null;
      this.db = null;
      this.mode = 'memory_fallback';
    }
  }

  private async ensureIndexes(): Promise<void> {
    if (!this.db) return;
    await this.col<StoredUser>('users').createIndex({ usernameLower: 1 }, { unique: true });
    await this.col<QueueEntry>('queue').createIndex({ position: 1 });
    await this.col<ChatMessage>('chat_messages').createIndex({ createdAt: -1 });
    await this.col<MusicTrack>('music_queue').createIndex({ createdAt: 1 });
    await this.col<GameplayInteractionEvent>('interactions').createIndex({ createdAt: -1 });
    await this.col<StoredPayment>('payments').createIndex({ orderId: 1 }, { unique: true });
  }

  private col<T extends object>(name: string): Collection<T> {
    if (!this.db) {
      throw new Error('MongoDB not connected');
    }
    return this.db.collection<T>(name);
  }

  async findUserByUsername(username: string): Promise<StoredUser | null> {
    const lower = username.trim().toLowerCase();
    if (this.db) {
      return await this.col<StoredUser>('users').findOne({ usernameLower: lower });
    }
    for (const user of this.memUsers.values()) {
      if (user.usernameLower === lower) return user;
    }
    return null;
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    if (this.db) {
      return await this.col<StoredUser>('users').findOne({ id: userId });
    }
    return this.memUsers.get(userId) || null;
  }

  async createUser(
    username: string,
    passwordHash: string,
    termsVersion: string | null = null
  ): Promise<StoredUser> {
    const now = Date.now();
    const user: StoredUser = {
      id: crypto.randomUUID(),
      username: username.trim(),
      usernameLower: username.trim().toLowerCase(),
      passwordHash,
      passes: 0,
      totalPlaySeconds: 0,
      totalInteractions: 0,
      termsAcceptedVersion: termsVersion,
      termsAcceptedAt: termsVersion ? now : null,
      createdAt: now,
    };
    if (this.db) {
      await this.col<StoredUser>('users').insertOne(user);
      return user;
    }
    this.memUsers.set(user.id, user);
    return user;
  }

  async updateUserTerms(userId: string, version: string): Promise<StoredUser | null> {
    const acceptedAt = Date.now();
    if (this.db) {
      const result = await this.col<StoredUser>('users').findOneAndUpdate(
        { id: userId },
        {
          $set: {
            termsAcceptedVersion: version,
            termsAcceptedAt: acceptedAt,
          },
        },
        { returnDocument: 'after' }
      );
      return result || null;
    }
    const existing = this.memUsers.get(userId);
    if (!existing) return null;
    existing.termsAcceptedVersion = version;
    existing.termsAcceptedAt = acceptedAt;
    return existing;
  }

  async updateUserStats(
    userId: string,
    delta: { passes?: number; playSeconds?: number; interactions?: number }
  ): Promise<StoredUser | null> {
    if (this.db) {
      const inc: Record<string, number> = {};
      if (delta.passes) inc.passes = delta.passes;
      if (delta.playSeconds) inc.totalPlaySeconds = delta.playSeconds;
      if (delta.interactions) inc.totalInteractions = delta.interactions;
      const result = await this.col<StoredUser>('users').findOneAndUpdate(
        { id: userId },
        { $inc: inc },
        { returnDocument: 'after' }
      );
      return result || null;
    }
    const existing = this.memUsers.get(userId);
    if (!existing) return null;
    if (delta.passes) existing.passes = Math.max(0, existing.passes + delta.passes);
    if (delta.playSeconds) existing.totalPlaySeconds += delta.playSeconds;
    if (delta.interactions) existing.totalInteractions += delta.interactions;
    return existing;
  }

  async getSession(): Promise<ActiveSessionState> {
    if (this.db) {
      const doc = await this.col<ActiveSessionState & { id: string }>('session').findOne({
        id: 'active',
      });
      if (doc) {
        const { id: _id, ...rest } = doc;
        return rest;
      }
      await this.col<ActiveSessionState & { id: string }>('session').insertOne({
        id: 'active',
        ...this.memSession,
      });
    }
    return { ...this.memSession };
  }

  async saveSession(session: ActiveSessionState): Promise<void> {
    this.memSession = { ...session };
    if (this.db) {
      await this.col<ActiveSessionState & { id: string }>('session').updateOne(
        { id: 'active' },
        { $set: { id: 'active', ...session } },
        { upsert: true }
      );
    }
  }

  async getQueue(): Promise<QueueEntry[]> {
    if (this.db) {
      const list = await this.col<QueueEntry>('queue').find({}).sort({ position: 1 }).toArray();
      return list;
    }
    return [...this.memQueue].sort((a, b) => a.position - b.position);
  }

  async saveQueue(entries: QueueEntry[]): Promise<void> {
    const normalized = entries.map((entry, idx) => ({ ...entry, position: idx + 1 }));
    this.memQueue = normalized;
    if (this.db) {
      await this.col<QueueEntry>('queue').deleteMany({});
      if (normalized.length > 0) {
        await this.col<QueueEntry>('queue').insertMany(normalized);
      }
    }
  }

  async addChatMessage(msg: ChatMessage): Promise<void> {
    this.memChat.push(msg);
    if (this.memChat.length > 80) {
      this.memChat.splice(0, this.memChat.length - 80);
    }
    if (this.db) {
      await this.col<ChatMessage>('chat_messages').insertOne(msg);
    }
  }

  async getRecentChat(limit = 50): Promise<ChatMessage[]> {
    if (this.db) {
      const rows = await this.col<ChatMessage>('chat_messages')
        .find({})
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
      return rows.reverse();
    }
    return this.memChat.slice(-limit);
  }

  async addMusicTrack(track: MusicTrack): Promise<void> {
    this.memMusic.push(track);
    if (this.memMusic.length > 40) {
      this.memMusic.splice(0, this.memMusic.length - 40);
    }
    if (this.db) {
      await this.col<MusicTrack>('music_queue').insertOne(track);
    }
  }

  async getMusicQueue(): Promise<MusicTrack[]> {
    if (this.db) {
      return await this.col<MusicTrack>('music_queue')
        .find({ status: { $in: ['playing', 'queued'] } })
        .sort({ createdAt: 1 })
        .limit(25)
        .toArray();
    }
    return this.memMusic.filter((t) => t.status !== 'played').slice(0, 25);
  }

  async updateMusicStatus(id: string, status: MusicTrack['status']): Promise<void> {
    const item = this.memMusic.find((t) => t.id === id);
    if (item) item.status = status;
    if (this.db) {
      await this.col<MusicTrack>('music_queue').updateOne({ id }, { $set: { status } });
    }
  }

  async addInteraction(event: GameplayInteractionEvent): Promise<void> {
    this.memInteractions.push(event);
    if (this.memInteractions.length > 30) {
      this.memInteractions.splice(0, this.memInteractions.length - 30);
    }
    if (this.db) {
      await this.col<GameplayInteractionEvent>('interactions').insertOne(event);
    }
  }

  async getRecentInteractions(limit = 15): Promise<GameplayInteractionEvent[]> {
    if (this.db) {
      const rows = await this.col<GameplayInteractionEvent>('interactions')
        .find({})
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
      return rows;
    }
    return [...this.memInteractions].reverse().slice(0, limit);
  }

  async createPayment(
    userId: string,
    username: string,
    kind: 'extension_1m' | 'vip_pass',
    amountBrl: number
  ): Promise<StoredPayment> {
    const payment: StoredPayment = {
      id: crypto.randomUUID(),
      orderId: `VS-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userId,
      username,
      kind,
      amountBrl,
      status: 'pending',
      createdAt: Date.now(),
      paidAt: null,
    };
    this.memPayments.set(payment.orderId, payment);
    if (this.db) {
      await this.col<StoredPayment>('payments').insertOne(payment);
    }
    return payment;
  }

  async findPaymentByOrderId(orderId: string): Promise<StoredPayment | null> {
    if (this.db) {
      return await this.col<StoredPayment>('payments').findOne({ orderId });
    }
    return this.memPayments.get(orderId) || null;
  }

  async markPaymentPaid(orderId: string): Promise<StoredPayment | null> {
    const paidAt = Date.now();
    if (this.db) {
      return await this.col<StoredPayment>('payments').findOneAndUpdate(
        { orderId, status: 'pending' },
        { $set: { status: 'paid', paidAt } },
        { returnDocument: 'after' }
      );
    }
    const existing = this.memPayments.get(orderId);
    if (!existing || existing.status !== 'pending') return null;
    existing.status = 'paid';
    existing.paidAt = paidAt;
    return existing;
  }

  async getRanking(limit = 10): Promise<RankingEntry[]> {
    let users: StoredUser[] = [];
    if (this.db) {
      users = await this.col<StoredUser>('users')
        .find({})
        .sort({ totalPlaySeconds: -1, totalInteractions: -1 })
        .limit(limit)
        .toArray();
    } else {
      users = Array.from(this.memUsers.values());
    }

    return users
      .map((u) => ({
        userId: u.id,
        username: u.username,
        totalPlaySeconds: u.totalPlaySeconds,
        totalInteractions: u.totalInteractions,
        score: u.totalPlaySeconds + u.totalInteractions * 30,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  async insertQueueSorted(
    userId: string,
    username: string,
    type: QueueType
  ): Promise<QueueEntry[]> {
    const current = await this.getQueue();
    if (current.some((q) => q.userId === userId)) {
      return current;
    }
    const newEntry: QueueEntry = {
      id: crypto.randomUUID(),
      userId,
      username,
      type,
      joinedAt: Date.now(),
      position: current.length + 1,
    };

    if (type === 'pass') {
      // Priority pass inserts ahead of 'free' entries after index 0 (never interrupts #1 currently holding/grace)
      const firstFreeIdx = current.findIndex((entry, idx) => idx > 0 && entry.type === 'free');
      if (firstFreeIdx === -1) {
        current.push(newEntry);
      } else {
        current.splice(firstFreeIdx, 0, newEntry);
      }
    } else {
      current.push(newEntry);
    }

    await this.saveQueue(current);
    return await this.getQueue();
  }
}

export const db = new DataStore();
