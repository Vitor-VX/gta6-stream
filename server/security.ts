import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { UserRole } from '../shared/types.ts';
import { config } from './config.ts';

export interface UserJwtPayload {
  sub: string;
  username: string;
  role: UserRole;
  scope: 'user';
}

export interface ControlJwtPayload {
  sub: string;
  username: string;
  sessionTokenId: string;
  scope: 'active_player';
}

export interface GateJwtPayload {
  gateVerified: true;
  adultConfirmed: true;
  termsAccepted: true;
  iat: number;
}

export function getAllowedOrigins(): string[] {
  const list = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'https://localhost:3000',
  ]);
  if (config.appUrl && config.appUrl !== 'MY_APP_URL') {
    try {
      list.add(new URL(config.appUrl).origin);
    } catch {
      // ignore invalid URL
    }
  }
  if (config.allowedOriginsRaw) {
    for (const item of config.allowedOriginsRaw.split(',')) {
      const trimmed = item.trim();
      if (trimmed) {
        try {
          list.add(new URL(trimmed).origin);
        } catch {
          // ignore invalid entry
        }
      }
    }
  }
  return Array.from(list);
}

export function isOriginAllowed(origin: string | undefined, hostHeader?: string): boolean {
  if (!origin) return true;
  const allowed = getAllowedOrigins();
  if (allowed.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host === hostHeader) {
      return true;
    }
    if (parsed.hostname.endsWith('.run.app') && parsed.protocol === 'https:') {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function rejectOversizedOrMultipart(req: Request, res: Response, next: NextFunction): void {
  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > 65536) {
    res.status(413).json({
      error: 'Payload excede o limite máximo permitido (64 KB). Arquivos grandes são bloqueados.',
    });
    return;
  }
  const contentType = (req.headers['content-type'] || '').toLowerCase();
  if (contentType.includes('multipart/form-data')) {
    res.status(415).json({
      error: 'Envio de arquivos multipart não é permitido nesta plataforma.',
    });
    return;
  }
  next();
}

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 140,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas requisições. Aguarde alguns segundos e tente novamente.' },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Limite de tentativas de autenticação atingido. Aguarde antes de tentar novamente.' },
});

export const adminAuthRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Muitas tentativas de acesso administrativo. Bloqueio temporário por segurança (15 min).',
  },
});

export const actionRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas ações em sequência. Respeite o intervalo de segurança.' },
});

export function signUserToken(userId: string, username: string, role: UserRole = 'user'): string {
  const payload: UserJwtPayload = { sub: userId, username, role, scope: 'user' };
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '12h' });
}

export function verifyUserToken(token: string): UserJwtPayload | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as UserJwtPayload;
    if (decoded && decoded.scope === 'user' && typeof decoded.sub === 'string') {
      return {
        ...decoded,
        role: decoded.role === 'owner' ? 'owner' : 'user',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function signControlToken(userId: string, username: string, sessionTokenId: string): string {
  const payload: ControlJwtPayload = {
    sub: userId,
    username,
    sessionTokenId,
    scope: 'active_player',
  };
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '70m' });
}

export function verifyControlToken(token: string): ControlJwtPayload | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as ControlJwtPayload;
    if (
      decoded &&
      decoded.scope === 'active_player' &&
      typeof decoded.sub === 'string' &&
      typeof decoded.sessionTokenId === 'string'
    ) {
      return decoded;
    }
    return null;
  } catch {
    return null;
  }
}

export function signGateToken(): string {
  const payload: GateJwtPayload = {
    gateVerified: true,
    adultConfirmed: true,
    termsAccepted: true,
    iat: Math.floor(Date.now() / 1000),
  };
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '24h' });
}

export function verifyGateToken(token: string): boolean {
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as GateJwtPayload;
    return Boolean(decoded?.gateVerified && decoded?.adultConfirmed && decoded?.termsAccepted);
  } catch {
    return false;
  }
}

export function createChallengePayload(): {
  siteKey: string;
  secretConfigured: boolean;
} {
  return {
    siteKey: config.turnstileSiteKey,
    secretConfigured: Boolean(config.turnstileSecretKey),
  };
}

function isTurnstileHostnameAllowed(hostname: string | undefined, requestHost?: string): boolean {
  if (!hostname) return false;
  const normalized = hostname.trim().toLowerCase();

  if (config.turnstileHostnames.length > 0) {
    return config.turnstileHostnames.includes(normalized);
  }

  const allowed = new Set<string>();
  if (requestHost) allowed.add(requestHost.split(':')[0].toLowerCase());
  if (config.appUrl && config.appUrl !== 'MY_APP_URL') {
    try {
      allowed.add(new URL(config.appUrl).hostname.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }
  for (const origin of getAllowedOrigins()) {
    try {
      allowed.add(new URL(origin).hostname.toLowerCase());
    } catch {
      // ignore
    }
  }
  if (allowed.has(normalized)) return true;
  if (normalized.endsWith('.run.app')) return true;
  if (config.nodeEnv !== 'production' && (normalized === 'localhost' || normalized === '127.0.0.1')) {
    return true;
  }
  return false;
}

export async function verifyTurnstileToken(
  token: string,
  options: { remoteIp?: string; expectedAction?: string; requestHost?: string } = {}
): Promise<{ ok: boolean; error?: string }> {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return { ok: false, error: 'Token Cloudflare Turnstile ausente ou inválido.' };
  }

  if (!config.turnstileSecretKey) {
    return {
      ok: false,
      error:
        'Chave secreta TURNSTILE_SECRET_KEY não configurada no servidor. Adicione-a nas configurações de Secrets.',
    };
  }

  try {
    const form = new URLSearchParams();
    form.append('secret', config.turnstileSecretKey);
    form.append('response', token);
    if (options.remoteIp) form.append('remoteip', options.remoteIp);

    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: form.toString(),
    });

    const result = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      action?: string;
      hostname?: string;
      'error-codes'?: string[];
    };

    if (!response.ok || !result.success) {
      const codes = result['error-codes']?.join(', ') || `HTTP ${response.status}`;
      console.warn(`[Turnstile] siteverify rejected (${codes})`);
      return {
        ok: false,
        error: result['error-codes']?.includes('invalid-input-secret')
          ? 'Chave secreta TURNSTILE_SECRET_KEY inválida no servidor.'
          : 'Verificação Cloudflare Turnstile recusada ou expirada.',
      };
    }

    if (options.expectedAction && result.action && result.action !== options.expectedAction) {
      return { ok: false, error: 'Ação do token Turnstile não corresponde ao formulário.' };
    }

    if (!isTurnstileHostnameAllowed(result.hostname, options.requestHost)) {
      return { ok: false, error: 'Domínio do token Turnstile não autorizado.' };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: 'Tempo esgotado ao validar Cloudflare Turnstile.' };
  }
}

export function safeCompareSecret(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signWebhookPayload(bodyText: string): string {
  return crypto.createHmac('sha256', config.paymentWebhookSecret).update(bodyText).digest('hex');
}

export function verifyWebhookSignature(bodyText: string, signature: string | undefined): boolean {
  if (!signature) return false;
  const expected = signWebhookPayload(bodyText);
  const sigBuf = Buffer.from(signature.trim(), 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

// Strict Zod schemas
export const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Nome de usuário precisa ter ao menos 3 caracteres.')
    .max(20, 'Nome de usuário pode ter no máximo 20 caracteres.')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Use apenas letras, números, ponto, hífen ou underline.'),
  password: z
    .string()
    .min(6, 'A senha precisa ter ao menos 6 caracteres.')
    .max(72, 'A senha excede o tamanho máximo permitido.'),
  turnstileToken: z.string().min(8).max(4096),
  termsVersion: z.string().trim().min(1).max(24).optional(),
});

export const loginSchema = z.object({
  username: z.string().trim().min(3).max(20),
  password: z.string().min(6).max(72),
});

export const adminBootstrapSchema = z.object({
  passcode: z
    .string()
    .min(8, 'A senha mestra do administrador deve ter ao menos 8 caracteres.')
    .max(72),
});

export const adminLoginSchema = z.object({
  passcode: z.string().min(4).max(72),
});

export const adminActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('skip_active') }),
  z.object({ action: z.literal('extend_active'), minutes: z.number().int().min(1).max(60) }),
  z.object({ action: z.literal('remove_queue'), userId: z.string().min(1).max(80) }),
  z.object({
    action: z.literal('grant_pass'),
    userId: z.string().min(1).max(80),
    minutes: z.number().int().min(5).max(120),
  }),
  z.object({ action: z.literal('mute_user'), userId: z.string().min(1).max(80), minutes: z.number().int().min(0).max(1440) }),
  z.object({ action: z.literal('ban_user'), userId: z.string().min(1).max(80), banned: z.boolean() }),
  z.object({ action: z.literal('clear_chat') }),
]);

export const adConfigSchema = z.object({
  enabled: z.boolean(),
  durationSec: z.number().int().min(0).max(30),
  monetagZoneId: z.string().trim().max(80),
});

export const gateVerifySchema = z.object({
  adultConfirmed: z.literal(true),
  termsAccepted: z.literal(true),
  turnstileToken: z.string().min(8).max(4096),
  termsVersion: z.string().trim().min(1).max(24).optional(),
});

export const acceptTermsSchema = z.object({
  adultConfirmed: z.literal(true),
  termsAccepted: z.literal(true),
  termsVersion: z.string().trim().min(1).max(24).optional(),
});

export const joinQueueSchema = z.object({
  type: z.enum(['free', 'pass']),
});

export const checkoutSchema = z.object({
  kind: z.enum(['extension_1m', 'pass_20m', 'pass_45m', 'pass_60m']),
  method: z.enum(['pix', 'card']).default('pix'),
});

export const sdpOfferSchema = z
  .string()
  .min(20, 'SDP offer inválida.')
  .max(24000, 'SDP offer excede o limite.')
  .refine((val) => val.includes('v=0'), 'SDP offer malformada.');

export const iceCandidateSchema = z.object({
  candidate: z.string().min(1, 'Candidato ICE inválido.').max(2048),
  sdpMid: z.string().max(64).nullable().optional(),
  sdpMLineIndex: z.number().int().min(0).max(32).nullable().optional(),
  controlToken: z.string().max(2048).optional(),
});

export const wsIncomingPacketSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('auth:sync'),
    userToken: z.string().max(2048).optional(),
    controlToken: z.string().max(2048).optional(),
  }),
  z.object({
    type: z.literal('chat:send'),
    text: z.string().trim().min(1).max(240),
  }),
  z.object({
    type: z.literal('control:input'),
    controlToken: z.string().min(10).max(2048),
    seq: z.number().int().min(0).max(1_000_000_000),
    channel: z.enum(['input', 'mouse']),
    payload: z.object({
      kind: z.enum(['keydown', 'keyup', 'mousemove', 'mousedown', 'mouseup', 'touch_btn', 'reset']),
      code: z.string().max(32).optional(),
      button: z.number().int().min(0).max(4).optional(),
      dx: z.number().min(-2000).max(2000).optional(),
      dy: z.number().min(-2000).max(2000).optional(),
      pressed: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal('ping'),
    ts: z.number().finite(),
  }),
]);
