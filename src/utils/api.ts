// Auth tokens are kept strictly in JS memory (never localStorage/sessionStorage)
let inMemoryUserToken: string | null = null;
let inMemoryControlToken: string | null = null;
let inMemoryGateToken: string | null = null;

export function setUserToken(token: string | null): void {
  inMemoryUserToken = token;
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
    throw new Error(data.error || `Erro HTTP ${response.status}`);
  }
  return data as T;
}
