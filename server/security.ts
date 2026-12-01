import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from './config.ts';

export interface UserJwtPayload {
  sub: string;
  username: string;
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

const usedChallengeNonces = new Set<string>();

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
  if (!origin) return true; // same-origin navigation / curl / server-side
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
  max: 120,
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

export const actionRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas ações em sequência. Respeite o intervalo de segurança.' },
});

export function signUserToken(userId: string, username: string): string {
  const payload: UserJwtPayload = { sub: userId, username, scope: 'user' };
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '12h' });
}

export function verifyUserToken(token: string): UserJwtPayload | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret) as UserJwtPayload;
    if (decoded && decoded.scope === 'user' && typeof decoded.sub === 'string') {
      return decoded;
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
  return jwt.sign(payload, config.jwtSecret, { expiresIn: '20m' });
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

export function createChallengePayload(): { challengeToken: string; siteKey: string | null } {
  const nonce = crypto.randomBytes(16).toString('hex');
  const exp = Date.now() + 10 * 60 * 1000;
  const raw = `${nonce}.${exp}`;
  const sig = crypto.createHmac('sha256', config.challengeSecret).update(raw).digest('hex');
  return {
    challengeToken: `${raw}.${sig}`,
    siteKey: config.turnstileSiteKey || null,
  };
}

export async function verifyTurnstileToken(token: string, remoteIp?: string): Promise<boolean> {
  if (!token || typeof token !== 'string' || token.length > 4096) {
    return false;
  }

  // Real Cloudflare Turnstile validation when secret key is configured
  if (config.turnstileSecretKey) {
    try {
      const form = new URLSearchParams();
      form.append('secret', config.turnstileSecretKey);
      form.append('response', token);
      if (remoteIp) form.append('remoteip', remoteIp);

      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      if (!response.ok) return false;
      const data = (await response.json()) as { success?: boolean };
      return Boolean(data.success);
    } catch {
      return false;
    }
  }

  // Fallback HMAC-signed single-use challenge token when Turnstile keys are not configured in preview
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [nonce, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!nonce || !Number.isFinite(exp) || Date.now() > exp) return false;
  if (usedChallengeNonces.has(nonce)) return false;

  const expectedSig = crypto
    .createHmac('sha256', config.challengeSecret)
    .update(`${nonce}.${expStr}`)
    .digest('hex');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }

  usedChallengeNonces.add(nonce);
  if (usedChallengeNonces.size > 5000) {
    const first = usedChallengeNonces.values().next().value;
    if (first) usedChallengeNonces.delete(first);
  }
  return true;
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

// Strict Zod schemas for HTTP and WebSocket packet validation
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
});

export const loginSchema = z.object({
  username: z.string().trim().min(3).max(20),
  password: z.string().min(6).max(72),
});

export const gateVerifySchema = z.object({
  adultConfirmed: z.literal(true),
  termsAccepted: z.literal(true),
  turnstileToken: z.string().min(8).max(4096),
});

export const joinQueueSchema = z.object({
  type: z.enum(['free', 'pass']),
});

export const triggerInteractionSchema = z.object({
  category: z.enum(['troll', 'scare_sound', 'support']),
  actionKey: z.string().trim().min(3).max(60),
});

export const musicRequestSchema = z.object({
  title: z.string().trim().min(2).max(80),
  artist: z.string().trim().min(2).max(60),
  sourceUrl: z
    .string()
    .trim()
    .max(240)
    .optional()
    .default('')
    .refine((val) => val === '' || /^https?:\/\//i.test(val), {
      message: 'URL deve iniciar com http:// ou https://',
    }),
});

export const checkoutSchema = z.object({
  kind: z.enum(['extension_1m', 'vip_pass']),
});

export const sdpOfferSchema = z
  .string()
  .min(20, 'SDP offer inválida.')
  .max(24000, 'SDP offer excede o limite.')
  .refine((val) => val.includes('v=0'), 'SDP offer malformada.');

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
