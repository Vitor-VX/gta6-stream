export const TERMS_VERSION = '2026.1';

export type QueueType = 'free' | 'pass';

export type SessionPhase = 'idle' | 'grace' | 'playing';

export type InteractionCategory = 'troll' | 'scare_sound' | 'support';

export interface PublicUser {
  id: string;
  username: string;
  passes: number;
  totalPlaySeconds: number;
  totalInteractions: number;
  termsAcceptedVersion: string | null;
  termsAcceptedAt: number | null;
  createdAt: number;
}

export interface QueueEntry {
  id: string;
  userId: string;
  username: string;
  type: QueueType;
  joinedAt: number;
  position: number;
}

export interface ActiveSessionState {
  activePlayerId: string | null;
  activeUsername: string | null;
  sessionType: QueueType | null;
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
  text: string;
  kind: 'chat' | 'system';
  createdAt: number;
}

export interface MusicTrack {
  id: string;
  userId: string;
  username: string;
  title: string;
  artist: string;
  sourceUrl: string;
  durationSec: number;
  status: 'queued' | 'playing' | 'played';
  createdAt: number;
}

export interface GameplayInteractionEvent {
  id: string;
  userId: string;
  username: string;
  category: InteractionCategory;
  actionKey: string;
  label: string;
  amountBrl: number;
  createdAt: number;
}

export interface RankingEntry {
  userId: string;
  username: string;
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

export interface ServerStateSnapshot {
  onlineCount: number;
  queueCount: number;
  session: ActiveSessionState;
  queue: QueueEntry[];
  nextPlayer: QueueEntry | null;
  ranking: RankingEntry[];
  musicQueue: MusicTrack[];
  recentChat: ChatMessage[];
  recentInteractions: GameplayInteractionEvent[];
  dbMode: 'mongodb_atlas' | 'memory_fallback';
  serverTime: number;
}

export interface InteractionCatalogItem {
  key: string;
  category: InteractionCategory;
  label: string;
  description: string;
  cooldownSec: number;
  amountBrl: number;
}

export const INTERACTION_CATALOG: InteractionCatalogItem[] = [
  {
    key: 'troll_invert_camera',
    category: 'troll',
    label: 'Inverter Câmera',
    description: 'Inverte eixos do mouse por 6 segundos',
    cooldownSec: 12,
    amountBrl: 0,
  },
  {
    key: 'troll_handbrake_lock',
    category: 'troll',
    label: 'Travar Freio de Mão',
    description: 'Puxa o freio de mão do veículo em movimento',
    cooldownSec: 15,
    amountBrl: 0,
  },
  {
    key: 'troll_random_weapon',
    category: 'troll',
    label: 'Trocar Armamento',
    description: 'Força troca aleatória no inventário',
    cooldownSec: 10,
    amountBrl: 0,
  },
  {
    key: 'troll_horn_spam',
    category: 'troll',
    label: 'Buzina Contínua',
    description: 'Dispara buzina intermitente por 5 segundos',
    cooldownSec: 10,
    amountBrl: 0,
  },
  {
    key: 'sound_lspd_siren',
    category: 'scare_sound',
    label: 'Sirene Policial',
    description: 'Toca sirene tática de perseguição no áudio',
    cooldownSec: 10,
    amountBrl: 0,
  },
  {
    key: 'sound_vice_horn',
    category: 'scare_sound',
    label: 'Buzina Vice Synth',
    description: 'Efeito grave de abertura retrô na stream',
    cooldownSec: 8,
    amountBrl: 0,
  },
  {
    key: 'sound_classic_scare',
    category: 'scare_sound',
    label: 'Alerta de Susto',
    description: 'Pulso sonoro agudo de susto em tempo real',
    cooldownSec: 15,
    amountBrl: 0,
  },
  {
    key: 'sound_radio_drop',
    category: 'scare_sound',
    label: 'Drop de Rádio FM',
    description: 'Vinheta rápida da rádio Vice Coast',
    cooldownSec: 8,
    amountBrl: 0,
  },
  {
    key: 'support_armor_kit',
    category: 'support',
    label: 'Kit Colete e Vida',
    description: 'Envia reforço de blindagem ao jogador',
    cooldownSec: 12,
    amountBrl: 0,
  },
  {
    key: 'support_nitro_boost',
    category: 'support',
    label: 'Impulso Nitro',
    description: 'Ativa aceleração extra na condução',
    cooldownSec: 12,
    amountBrl: 0,
  },
  {
    key: 'support_clear_wanted',
    category: 'support',
    label: 'Limpar Estrelas',
    description: 'Reduz nível de procurado em 1 estrela',
    cooldownSec: 20,
    amountBrl: 0,
  },
  {
    key: 'support_quick_repair',
    category: 'support',
    label: 'Reparo Rápido',
    description: 'Restaura integridade do veículo atual',
    cooldownSec: 15,
    amountBrl: 0,
  },
];
