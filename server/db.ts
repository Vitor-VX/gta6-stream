import crypto from 'node:crypto';
import { type Collection, type Db, MongoClient } from 'mongodb';
import type {
  ActiveSessionState,
  AdSettings,
  ChatMessage,
  PassTierKey,
  PaymentMethod,
  QueueEntry,
  QueueType,
  RankingEntry,
  SecurityEvent,
  UserRole,
} from '../shared/types.ts';
import { config } from './config.ts';

export interface StoredUser {
  id: string;
  username: string;
  usernameLower: string;
  passwordHash: string;
  role: UserRole;
  passes: number;
  passInventory: number[];
  totalPlaySeconds: number;
  totalInteractions: number;
  termsAcceptedVersion: string | null;
  termsAcceptedAt: number | null;
  mutedUntil: number | null;
  banned: boolean;
  createdAt: number;
}

export interface StoredPayment {
  id: string;
  orderId: string;
  userId: string;
  username: string;
  kind: 'extension_1m' | PassTierKey;
  method: PaymentMethod;
  durationMinutes: number;
  amountBrl: number;
  status: 'pending' | 'paid';
  createdAt: number;
  paidAt: number | null;
}

export interface SystemSettingsDoc {
  id: string;
  adminPasscodeHash: string | null;
  ownerUserId: string | null;
  adSettings: AdSettings;
}

class DataStore {
  private client: MongoClient | null = null;
  private db: Db | null = null;
  public mode: 'mongodb_atlas' | 'memory_fallback' = 'memory_fallback';

  private memUsers = new Map<string, StoredUser>();
  private memQueue: QueueEntry[] = [];
  private memSession: ActiveSessionState = {
    activePlayerId: null,
    activeUsername: null,
    activeUserRole: null,
    sessionType: null,
    activePassMinutes: null,
    phase: 'idle',
    phaseEndsAt: null,
    startedAt: null,
    extensionsCount: 0,
    graceDurationSec: config.queueRules.graceWindowSeconds,
    freeMaxSec: config.queueRules.freeMaxSeconds,
    passMaxSec: 3600,
  };
  private memChat: ChatMessage[] = [];
  private memPayments = new Map<string, StoredPayment>();
  private memSecurityEvents: SecurityEvent[] = [];
  private memSystemSettings: SystemSettingsDoc = {
    id: 'system_settings',
    adminPasscodeHash: null,
    ownerUserId: null,
    adSettings: {
      enabled: true,
      durationSec: 5,
      monetagZoneId: config.monetagZoneId,
    },
  };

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
    await this.col<StoredPayment>('payments').createIndex({ orderId: 1 }, { unique: true });
    await this.col<SecurityEvent>('security_events').createIndex({ createdAt: -1 });
  }

  private col<T extends object>(name: string): Collection<T> {
    if (!this.db) {
      throw new Error('MongoDB not connected');
    }
    return this.db.collection<T>(name);
  }

  private normalizeUser(u: StoredUser): StoredUser {
    return {
      ...u,
      role: u.role === 'owner' ? 'owner' : 'user',
      passInventory: Array.isArray(u.passInventory) ? u.passInventory : [],
      passes: Array.isArray(u.passInventory) ? u.passInventory.length : u.passes ?? 0,
      mutedUntil: u.mutedUntil ?? null,
      banned: Boolean(u.banned),
      termsAcceptedVersion: u.termsAcceptedVersion ?? null,
      termsAcceptedAt: u.termsAcceptedAt ?? null,
    };
  }

  async findUserByUsername(username: string): Promise<StoredUser | null> {
    const lower = username.trim().toLowerCase();
    if (this.db) {
      const doc = await this.col<StoredUser>('users').findOne({ usernameLower: lower });
      return doc ? this.normalizeUser(doc) : null;
    }
    for (const user of this.memUsers.values()) {
      if (user.usernameLower === lower) return this.normalizeUser(user);
    }
    return null;
  }

  async findUserById(userId: string): Promise<StoredUser | null> {
    if (this.db) {
      const doc = await this.col<StoredUser>('users').findOne({ id: userId });
      return doc ? this.normalizeUser(doc) : null;
    }
    const found = this.memUsers.get(userId);
    return found ? this.normalizeUser(found) : null;
  }

  async createUser(
    username: string,
    passwordHash: string,
    termsVersion: string | null = null,
    role: UserRole = 'user'
  ): Promise<StoredUser> {
    const now = Date.now();
    const user: StoredUser = {
      id: crypto.randomUUID(),
      username: username.trim(),
      usernameLower: username.trim().toLowerCase(),
      passwordHash,
      role,
      passes: 0,
      passInventory: [],
      totalPlaySeconds: 0,
      totalInteractions: 0,
      termsAcceptedVersion: termsVersion,
      termsAcceptedAt: termsVersion ? now : null,
      mutedUntil: null,
      banned: false,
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
      return result ? this.normalizeUser(result) : null;
    }
    const existing = this.memUsers.get(userId);
    if (!existing) return null;
    existing.termsAcceptedVersion = version;
    existing.termsAcceptedAt = acceptedAt;
    return this.normalizeUser(existing);
  }

  async setUserRole(userId: string, role: UserRole): Promise<StoredUser | null> {
    if (this.db) {
      const result = await this.col<StoredUser>('users').findOneAndUpdate(
        { id: userId },
        { $set: { role } },
        { returnDocument: 'after' }
      );
      return result ? this.normalizeUser(result) : null;
    }
    const existing = this.memUsers.get(userId);
    if (!existing) return null;
    existing.role = role;
    return this.normalizeUser(existing);
  }

  async setUserModeration(
    userId: string,
    patch: { mutedUntil?: number | null; banned?: boolean }
  ): Promise<StoredUser | null> {
    if (this.db) {
      const $set: Record<string, unknown> = {};
      if (patch.mutedUntil !== undefined) $set.mutedUntil = patch.mutedUntil;
      if (patch.banned !== undefined) $set.banned = patch.banned;
      const result = await this.col<StoredUser>('users').findOneAndUpdate(
        { id: userId },
        { $set },
        { returnDocument: 'after' }
      );
      return result ? this.normalizeUser(result) : null;
    }
    const existing = this.memUsers.get(userId);
    if (!existing) return null;
    if (patch.mutedUntil !== undefined) existing.mutedUntil = patch.mutedUntil;
    if (patch.banned !== undefined) existing.banned = patch.banned;
    return this.normalizeUser(existing);
  }

  async addPassToInventory(userId: string, durationMinutes: number): Promise<StoredUser | null> {
    const user = await this.findUserById(userId);
    if (!user) return null;
    const nextInv = [...user.passInventory, durationMinutes];
    if (this.db) {
      const result = await this.col<StoredUser>('users').findOneAndUpdate(
        { id: userId },
        { $set: { passInventory: nextInv, passes: nextInv.length } },
        { returnDocument: 'after' }
      );
      return result ? this.normalizeUser(result) : null;
    }
    const mem = this.memUsers.get(userId);
    if (!mem) return null;
    mem.passInventory = nextInv;
    mem.passes = nextInv.length;
    return this.normalizeUser(mem);
  }

  async consumePassFromInventory(userId: string): Promise<{ ok: boolean; durationMinutes: number; user?: StoredUser }> {
    const user = await this.findUserById(userId);
    if (!user || (user.passInventory.length === 0 && user.passes < 1)) {
      return { ok: false, durationMinutes: 0 };
    }
    let durationMinutes = 20;
    let nextInv = [...user.passInventory];
    if (nextInv.length > 0) {
      // Use the first available pass (or longest pass first so user gets priority value)
      nextInv.sort((a, b) => b - a);
      durationMinutes = nextInv.shift() || 20;
    } else {
      nextInv = [];
    }

    if (this.db) {
      const updated = await this.col<StoredUser>('users').findOneAndUpdate(
        { id: userId },
        { $set: { passInventory: nextInv, passes: nextInv.length } },
        { returnDocument: 'after' }
      );
      return { ok: true, durationMinutes, user: updated ? this.normalizeUser(updated) : undefined };
    }
    const mem = this.memUsers.get(userId);
    if (mem) {
      mem.passInventory = nextInv;
      mem.passes = nextInv.length;
    }
    return { ok: true, durationMinutes, user: mem ? this.normalizeUser(mem) : undefined };
  }

  async refundPassToInventory(userId: string, durationMinutes: number): Promise<StoredUser | null> {
    return await this.addPassToInventory(userId, durationMinutes > 0 ? durationMinutes : 20);
  }

  async updateUserStats(
    userId: string,
    delta: { playSeconds?: number; interactions?: number }
  ): Promise<StoredUser | null> {
    if (this.db) {
      const inc: Record<string, number> = {};
      if (delta.playSeconds) inc.totalPlaySeconds = delta.playSeconds;
      if (delta.interactions) inc.totalInteractions = delta.interactions;
      const result = await this.col<StoredUser>('users').findOneAndUpdate(
        { id: userId },
        { $inc: inc },
        { returnDocument: 'after' }
      );
      return result ? this.normalizeUser(result) : null;
    }
    const existing = this.memUsers.get(userId);
    if (!existing) return null;
    if (delta.playSeconds) existing.totalPlaySeconds += delta.playSeconds;
    if (delta.interactions) existing.totalInteractions += delta.interactions;
    return this.normalizeUser(existing);
  }

  async getAllUsers(limit = 50): Promise<StoredUser[]> {
    if (this.db) {
      const rows = await this.col<StoredUser>('users')
        .find({})
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
      return rows.map((r) => this.normalizeUser(r));
    }
    return Array.from(this.memUsers.values())
      .map((r) => this.normalizeUser(r))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  async getSystemSettings(): Promise<SystemSettingsDoc> {
    if (this.db) {
      const doc = await this.col<SystemSettingsDoc>('system_settings').findOne({
        id: 'system_settings',
      });
      if (doc) return doc;
      await this.col<SystemSettingsDoc>('system_settings').insertOne(this.memSystemSettings);
    }
    return {
      ...this.memSystemSettings,
      adSettings: { ...this.memSystemSettings.adSettings },
    };
  }

  async saveSystemSettings(patch: Partial<SystemSettingsDoc>): Promise<SystemSettingsDoc> {
    const current = await this.getSystemSettings();
    const updated: SystemSettingsDoc = {
      ...current,
      ...patch,
      adSettings: patch.adSettings ? { ...patch.adSettings } : current.adSettings,
    };
    this.memSystemSettings = updated;
    if (this.db) {
      await this.col<SystemSettingsDoc>('system_settings').updateOne(
        { id: 'system_settings' },
        { $set: updated },
        { upsert: true }
      );
    }
    return updated;
  }

  async getSession(): Promise<ActiveSessionState> {
    if (this.db) {
      const doc = await this.col<ActiveSessionState & { id: string }>('session').findOne({
        id: 'active',
      });
      if (doc) {
        const { id: _id, ...rest } = doc;
        return {
          ...this.memSession,
          ...rest,
        };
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
      return await this.col<QueueEntry>('queue').find({}).sort({ position: 1 }).toArray();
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
        .find({ kind: 'chat' })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
      return rows.reverse();
    }
    return this.memChat.filter((m) => m.kind === 'chat').slice(-limit);
  }

  async clearChatMessages(): Promise<void> {
    this.memChat = [];
    if (this.db) {
      await this.col<ChatMessage>('chat_messages').deleteMany({});
    }
  }

  async addSecurityEvent(event: SecurityEvent): Promise<void> {
    this.memSecurityEvents.unshift(event);
    if (this.memSecurityEvents.length > 60) {
      this.memSecurityEvents.length = 60;
    }
    if (this.db) {
      await this.col<SecurityEvent>('security_events').insertOne(event);
    }
  }

  async getSecurityEvents(limit = 25): Promise<SecurityEvent[]> {
    if (this.db) {
      return await this.col<SecurityEvent>('security_events')
        .find({})
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
    }
    return this.memSecurityEvents.slice(0, limit);
  }

  async createPayment(
    userId: string,
    username: string,
    kind: 'extension_1m' | PassTierKey,
    method: PaymentMethod,
    durationMinutes: number,
    amountBrl: number
  ): Promise<StoredPayment> {
    const payment: StoredPayment = {
      id: crypto.randomUUID(),
      orderId: `LD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userId,
      username,
      kind,
      method,
      durationMinutes,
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

  async getPaymentSummary(): Promise<{ totalPaidBrl: number; paidOrdersCount: number }> {
    if (this.db) {
      const paid = await this.col<StoredPayment>('payments').find({ status: 'paid' }).toArray();
      return {
        totalPaidBrl: paid.reduce((acc, item) => acc + item.amountBrl, 0),
        paidOrdersCount: paid.length,
      };
    }
    let total = 0;
    let count = 0;
    for (const p of this.memPayments.values()) {
      if (p.status === 'paid') {
        total += p.amountBrl;
        count += 1;
      }
    }
    return { totalPaidBrl: total, paidOrdersCount: count };
  }

  async getRanking(limit = 10): Promise<RankingEntry[]> {
    let users: StoredUser[] = [];
    if (this.db) {
      users = await this.col<StoredUser>('users')
        .find({ banned: { $ne: true } })
        .sort({ totalPlaySeconds: -1, totalInteractions: -1 })
        .limit(limit)
        .toArray();
    } else {
      users = Array.from(this.memUsers.values()).filter((u) => !u.banned);
    }

    return users
      .map((u) => ({
        userId: u.id,
        username: u.username,
        role: u.role === 'owner' ? ('owner' as const) : ('user' as const),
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
    role: UserRole,
    type: QueueType,
    passMinutes: number | null = null
  ): Promise<QueueEntry[]> {
    const current = await this.getQueue();
    if (current.some((q) => q.userId === userId)) {
      return current;
    }
    const newEntry: QueueEntry = {
      id: crypto.randomUUID(),
      userId,
      username,
      role,
      type,
      passMinutes,
      joinedAt: Date.now(),
      position: current.length + 1,
    };

    if (type === 'pass') {
      // Priority pass goes right behind #1 active player (at #2, or behind existing priority passes)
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
