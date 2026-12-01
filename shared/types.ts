export const TERMS_VERSION = '2026.1';

export type UserRole = 'user' | 'owner';

export type QueueType = 'free' | 'pass';

export type SessionPhase = 'idle' | 'grace' | 'playing';

export type PassTierKey = 'pass_20m' | 'pass_45m' | 'pass_60m';

export type PaymentMethod = 'pix' | 'card';

export interface PassTierDefinition {
  key: PassTierKey;
  label: string;
  durationMinutes: number;
  priceBrl: number;
  description: string;
}

export const PASS_TIERS: PassTierDefinition[] = [
  {
    key: 'pass_20m',
    label: 'Passe 20 Minutos',
    durationMinutes: 20,
    priceBrl: 10,
    description: 'Fura a fila comum e joga por 20 minutos.',
  },
  {
    key: 'pass_45m',
    label: 'Passe 45 Minutos',
    durationMinutes: 45,
    priceBrl: 25,
    description: 'Fura a fila comum e joga por 45 minutos.',
  },
  {
    key: 'pass_60m',
    label: 'Passe 60 Minutos',
    durationMinutes: 60,
    priceBrl: 50,
    description: 'Sessão completa de 1 hora com prioridade na fila.',
  },
];

export interface PublicUser {
  id: string;
  username: string;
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

export interface QueueEntry {
  id: string;
  userId: string;
  username: string;
  role: UserRole;
  type: QueueType;
  passMinutes: number | null;
  joinedAt: number;
  position: number;
}

export interface ActiveSessionState {
  activePlayerId: string | null;
  activeUsername: string | null;
  activeUserRole: UserRole | null;
  sessionType: QueueType | null;
  activePassMinutes: number | null;
  phase: SessionPhase;
  phaseEndsAt: number | null;
  startedAt: number | null;
  extensionsCount: number;
  graceDurationSec: number;
  freeMaxSec: number;
  passMaxSec: number;
}

export interface ChatMessage {
  id: string;
  userId: string;
  username: string;
  role: UserRole;
  text: string;
  kind: 'chat';
  createdAt: number;
}

export interface RankingEntry {
  userId: string;
  username: string;
  role: UserRole;
  totalPlaySeconds: number;
  totalInteractions: number;
  score: number;
}

export interface StreamMetricsSnapshot {
  source: 'upstream' | 'relay_fallback';
  captureMs: number;
  maxCaptureMs: number;
  pipeWriteMs: number;
  estEncodeMs: number;
  ffmpegSpeed: string | number;
  actualFps: number;
  whepOnline: boolean;
  updatedAt: number;
}

export interface AdSettings {
  enabled: boolean;
  durationSec: number;
  monetagZoneId: string;
}

export interface ServerStateSnapshot {
  onlineCount: number;
  queueCount: number;
  session: ActiveSessionState;
  queue: QueueEntry[];
  nextPlayer: QueueEntry | null;
  ranking: RankingEntry[];
  recentChat: ChatMessage[];
  adSettings: AdSettings;
  dbMode: 'mongodb_atlas' | 'memory_fallback';
  serverTime: number;
}

export interface SecurityEvent {
  id: string;
  type: 'spam_blocked' | 'flood_blocked' | 'auth_failed' | 'admin_action' | 'abuse_blocked';
  username: string | null;
  detail: string;
  createdAt: number;
}

export interface AdminOverviewSnapshot {
  onlineCount: number;
  queueCount: number;
  usersCount: number;
  totalPaidBrl: number;
  paidOrdersCount: number;
  dbMode: 'mongodb_atlas' | 'memory_fallback';
  uptimeSec: number;
  metrics: StreamMetricsSnapshot;
  session: ActiveSessionState;
  queue: QueueEntry[];
  users: PublicUser[];
  securityEvents: SecurityEvent[];
  adSettings: AdSettings;
}
