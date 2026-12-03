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

const CONTROL_GRANT_STORAGE_KEY = 'ludora_control_session_grant';

export interface ControlSessionGrant {
  sessionId: string;
  userId: string;
  grantedAt: number;
}

export function setControlSessionGrant(grant: ControlSessionGrant | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (grant && grant.sessionId && grant.userId) {
      window.sessionStorage.setItem(CONTROL_GRANT_STORAGE_KEY, JSON.stringify(grant));
    } else {
      window.sessionStorage.removeItem(CONTROL_GRANT_STORAGE_KEY);
    }
  } catch {
    // ignore storage restriction
  }
}

export function getControlSessionGrant(): ControlSessionGrant | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(CONTROL_GRANT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ControlSessionGrant>;
    if (
      typeof parsed.sessionId === 'string' &&
      parsed.sessionId.trim() &&
      typeof parsed.userId === 'string' &&
      parsed.userId.trim() &&
      typeof parsed.grantedAt === 'number'
    ) {
      return {
        sessionId: parsed.sessionId.trim(),
        userId: parsed.userId.trim(),
        grantedAt: parsed.grantedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearControlSessionAuth(): void {
  inMemoryControlToken = null;
  setControlSessionGrant(null);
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

export const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

export function normalizeIceServers(raw: unknown): RTCIceServer[] {
  if (!Array.isArray(raw)) return [];
  const normalized: RTCIceServer[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const rawUrls = record.urls ?? record.Urls;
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
    const rawUsername = record.username ?? record.Username;
    const rawCredential = record.credential ?? record.Credential;
    if (typeof rawUsername === 'string' && rawUsername.length > 0) {
      entry.username = rawUsername;
    }
    if (typeof rawCredential === 'string' && rawCredential.length > 0) {
      entry.credential = rawCredential;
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

export async function fetchControlIceServersWithSource(apiBaseUrl = ''): Promise<{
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
    const res = await fetch(`${apiBaseUrl}/api/ice-servers`, {
      cache: 'no-store',
      headers,
      credentials: 'include',
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) {
      return { iceServers: FALLBACK_ICE_SERVERS, source: 'stun_fallback' };
    }
    const data = (await res.json()) as
      | RTCIceServer[]
      | { iceServers?: unknown; source?: string };
    const candidateList = Array.isArray(data) ? data : data?.iceServers;
    const normalized = normalizeIceServers(candidateList);
    if (normalized.length === 0) {
      return { iceServers: FALLBACK_ICE_SERVERS, source: 'stun_fallback' };
    }
    const isFallbackFromServer =
      !Array.isArray(data) && data?.source === 'stun_fallback' && !hasTurnIceServer(normalized);
    return {
      iceServers: normalized,
      source: isFallbackFromServer ? 'stun_fallback' : 'api',
    };
  } catch {
    window.clearTimeout(timer);
    return { iceServers: FALLBACK_ICE_SERVERS, source: 'stun_fallback' };
  }
}

export async function fetchControlIceServers(apiBaseUrl = ''): Promise<RTCIceServer[]> {
  const result = await fetchControlIceServersWithSource(apiBaseUrl);
  return result.iceServers;
}

export async function sendControlIceCandidate(
  apiBaseUrl: string,
  candidate: RTCIceCandidate
): Promise<boolean> {
  try {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (inMemoryUserToken) {
      headers.set('Authorization', `Bearer ${inMemoryUserToken}`);
    }
    if (inMemoryControlToken) {
      headers.set('X-Control-Token', inMemoryControlToken);
    }
    const res = await fetch(`${apiBaseUrl}/api/webrtc/candidate`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function createControlPeerConnection(
  apiBaseUrl = '',
  initialIceServers?: RTCIceServer[]
): Promise<RTCPeerConnection> {
  const iceServers =
    initialIceServers && initialIceServers.length > 0
      ? initialIceServers
      : await fetchControlIceServers(apiBaseUrl);

  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }]
  });
  pc.onicecandidate = (event) => {
    if (event.candidate && event.candidate.candidate) {
      void sendControlIceCandidate(apiBaseUrl, event.candidate);
    }
  };

  return pc;
}


