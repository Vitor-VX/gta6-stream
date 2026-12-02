import { TERMS_VERSION } from '../../shared/types';

const USER_TOKEN_STORAGE_KEY = 'ludora_user_token';
const TERMS_STORAGE_KEY = 'ludora_terms_acceptance';

export interface SavedTermsAcceptance {
  accepted: boolean;
  adultConfirmed: boolean;
  version: string;
  acceptedAt: number;
}

// Control and gate tokens stay strictly in JS memory; user JWT persists in localStorage for F5 restore
let inMemoryUserToken: string | null = readStoredUserToken();
let inMemoryControlToken: string | null = null;
let inMemoryGateToken: string | null = null;

function readStoredUserToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(USER_TOKEN_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setUserToken(token: string | null): void {
  inMemoryUserToken = token;
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim()) {
      window.localStorage.setItem(USER_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.localStorage.removeItem(USER_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage restriction
  }
}

export function getUserToken(): string | null {
  return inMemoryUserToken;
}

export function setControlToken(token: string | null): void {
  inMemoryControlToken = token;
}

export function getControlToken(): string | null {
  return inMemoryControlToken;
}

export function setGateToken(token: string | null): void {
  inMemoryGateToken = token;
}

export function getGateToken(): string | null {
  return inMemoryGateToken;
}

export function saveTermsAcceptance(version: string = TERMS_VERSION): SavedTermsAcceptance {
  const record: SavedTermsAcceptance = {
    accepted: true,
    adultConfirmed: true,
    version,
    acceptedAt: Date.now(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(TERMS_STORAGE_KEY, JSON.stringify(record));
    } catch {
      // ignore storage restriction
    }
  }
  return record;
}

export function getSavedTermsAcceptance(): SavedTermsAcceptance | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TERMS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedTermsAcceptance>;
    if (
      parsed.accepted === true &&
      parsed.adultConfirmed === true &&
      typeof parsed.version === 'string' &&
      typeof parsed.acceptedAt === 'number'
    ) {
      return parsed as SavedTermsAcceptance;
    }
    return null;
  } catch {
    return null;
  }
}

export function hasAcceptedCurrentTerms(): boolean {
  const saved = getSavedTermsAcceptance();
  return Boolean(saved && saved.accepted && saved.adultConfirmed && saved.version === TERMS_VERSION);
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryUserToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryUserToken}`);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: 'include',
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.error || `Erro HTTP ${response.status}`) as Error & {
      status?: number;
    };
    err.status = response.status;
    throw err;
  }
  return data as T;
}

export const STUN_FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

export function normalizeIceServers(raw: unknown): RTCIceServer[] {
  if (!Array.isArray(raw)) return [];
  const normalized: RTCIceServer[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const rawUrls = record.urls;
    let urls: string | string[] | null = null;

    if (typeof rawUrls === 'string' && rawUrls.trim()) {
      urls = rawUrls.trim();
    } else if (Array.isArray(rawUrls)) {
      const validUrls = rawUrls
        .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        .map((u) => u.trim());
      if (validUrls.length > 0) {
        urls = validUrls;
      }
    }

    if (!urls) continue;

    const entry: RTCIceServer = { urls };
    if (typeof record.username === 'string' && record.username.length > 0) {
      entry.username = record.username;
    }
    if (typeof record.credential === 'string' && record.credential.length > 0) {
      entry.credential = record.credential;
    }
    normalized.push(entry);
  }

  return normalized;
}

export function hasTurnIceServer(servers: RTCIceServer[]): boolean {
  return servers.some((srv) => {
    const list = Array.isArray(srv.urls) ? srv.urls : [srv.urls];
    return list.some((u) => /^turns?:/i.test(u));
  });
}

export async function fetchControlIceServers(): Promise<{
  iceServers: RTCIceServer[];
  source: 'api' | 'stun_fallback';
}> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4000);
  try {
    const headers = new Headers();
    if (inMemoryUserToken) {
      headers.set('Authorization', `Bearer ${inMemoryUserToken}`);
    }
    const resp = await fetch('/api/ice-servers', {
      method: 'GET',
      headers,
      credentials: 'include',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!resp.ok) {
      return { iceServers: STUN_FALLBACK_ICE_SERVERS, source: 'stun_fallback' };
    }
    const data = (await resp.json()) as
      | RTCIceServer[]
      | { iceServers?: unknown; source?: string };
    const candidateList = Array.isArray(data) ? data : data?.iceServers;
    const normalized = normalizeIceServers(candidateList);
    if (normalized.length === 0) {
      return { iceServers: STUN_FALLBACK_ICE_SERVERS, source: 'stun_fallback' };
    }
    const isFallbackFromServer =
      !Array.isArray(data) && data?.source === 'stun_fallback' && !hasTurnIceServer(normalized);
    return {
      iceServers: normalized,
      source: isFallbackFromServer ? 'stun_fallback' : 'api',
    };
  } catch {
    window.clearTimeout(timer);
    return { iceServers: STUN_FALLBACK_ICE_SERVERS, source: 'stun_fallback' };
  }
}

