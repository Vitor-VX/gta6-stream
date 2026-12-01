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
