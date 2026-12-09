import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import {
  PASS_TIERS,
  TERMS_VERSION,
  type AdminOverviewSnapshot,
  type PublicUser,
  type StreamMetricsSnapshot,
} from '../shared/types.ts';
import { config } from './config.ts';
import { db, type StoredUser } from './db.ts';
import { engine } from './engine.ts';
import {
  acceptTermsSchema,
  actionRateLimiter,
  adConfigSchema,
  adminActionSchema,
  adminAuthRateLimiter,
  adminBootstrapSchema,
  adminLoginSchema,
  authRateLimiter,
  checkoutSchema,
  createChallengePayload,
  extractBearerToken,
  gateVerifySchema,
  iceCandidateSchema,
  joinQueueSchema,
  loginSchema,
  registerSchema,
  safeCompareSecret,
  sdpOfferSchema,
  signGateToken,
  signUserToken,
  signWebhookPayload,
  verifyTurnstileToken,
  verifyUserToken,
  verifyWebhookSignature,
  type UserJwtPayload,
} from './security.ts';

function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    passes: user.passInventory.length,
    passInventory: [...user.passInventory],
    totalPlaySeconds: user.totalPlaySeconds,
    totalInteractions: user.totalInteractions,
    termsAcceptedVersion: user.termsAcceptedVersion ?? null,
    termsAcceptedAt: user.termsAcceptedAt ?? null,
    mutedUntil: user.mutedUntil ?? null,
    banned: Boolean(user.banned),
    createdAt: user.createdAt,
  };
}

interface AuthenticatedRequest extends Request {
  user?: UserJwtPayload;
}

const serverStartedAt = Date.now();
const failedAdminAttempts = new Map<string, { count: number; lockedUntil: number }>();

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Autenticação necessária.' });
    return;
  }
  const payload = verifyUserToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sessão inválida ou expirada.' });
    return;
  }
  req.user = payload;
  next();
}

async function requireOwner(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Autenticação de dono/admin necessária.' });
    return;
  }
  const payload = verifyUserToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sessão administrativa inválida ou expirada.' });
    return;
  }
  const user = await db.findUserById(payload.sub);
  if (!user || user.role !== 'owner') {
    res.status(403).json({ error: 'Acesso restrito ao dono da plataforma.' });
    return;
  }
  req.user = { ...payload, role: 'owner' };
  next();
}

async function fetchUpstreamMetrics(): Promise<StreamMetricsSnapshot> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const upstream = await fetch(`${config.webrtcOrigin}/api/metrics`, {
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (upstream.ok) {
      const data = (await upstream.json()) as Record<string, unknown>;
      return {
        source: 'upstream',
        captureMs: Number(data.captureMs ?? 0),
        maxCaptureMs: Number(data.maxCaptureMs ?? 0),
        pipeWriteMs: Number(data.pipeWriteMs ?? 0),
        estEncodeMs: Number(data.estEncodeMs ?? 0),
        ffmpegSpeed: (data.ffmpegSpeed as string | number) ?? '1.0',
        actualFps: Number(data.actualFps ?? data.fps ?? 60),
        whepOnline: true,
        updatedAt: Date.now(),
      };
    }
  } catch {
    clearTimeout(timeout);
  }

  return {
    source: 'relay_fallback',
    captureMs: 0,
    maxCaptureMs: 0,
    pipeWriteMs: 0,
    estEncodeMs: 0,
    ffmpegSpeed: '--',
    actualFps: 0,
    whepOnline: false,
    updatedAt: Date.now(),
  };
}

async function proxyWhepOffer(sdpOffer: string): Promise<{
  ok: boolean;
  status: number;
  sdpAnswer?: string;
  location?: string | null;
  error?: string;
}> {
  const validated = sdpOfferSchema.safeParse(sdpOffer);
  if (!validated.success) {
    return { ok: false, status: 400, error: validated.error.issues[0]?.message || 'SDP inválida.' };
  }

  // const targetUrl = `${config.webrtcOrigin}${config.whepPath}`;
  const targetUrl = "http://[2804:8c7c:a309:f00:9d7e:4be3:947d:d46c]:8889/cs2/whep";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const upstream = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/sdp',
        Accept: 'application/sdp',
      },
      body: validated.data,
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!upstream.ok) {
      return {
        ok: false,
        status: upstream.status,
        error: `Servidor WHEP respondeu com status ${upstream.status}.`,
      };
    }

    const answer = await upstream.text();
    return {
      ok: true,
      status: upstream.status,
      sdpAnswer: answer,
      location: upstream.headers.get('location'),
    };
  } catch (err) {
    clearTimeout(timeout);
    const message = err instanceof Error ? err.message : 'Falha ao conectar ao servidor WHEP.';
    return {
      ok: false,
      status: 503,
      error: `Stream WebRTC temporariamente indisponível (${message}).`,
    };
  }
}

export function createApiRouter(): Router {
  const router = express.Router();

  router.get('/api/health', async (_req, res) => {
    const snapshot = await engine.getSnapshot();
    res.json({
      ok: true,
      dbMode: db.mode,
      onlineCount: snapshot.onlineCount,
      queueCount: snapshot.queueCount,
      phase: snapshot.session.phase,
    });
  });

  router.get('/api/security/challenge', (_req, res) => {
    const payload = createChallengePayload();
    res.json(payload);
  });

  router.post('/api/gate/verify', authRateLimiter, async (req, res) => {
    const bodyWithCompat = {
      ...req.body,
      turnstileToken: req.body?.turnstileToken || req.body?.['cf-turnstile-response'],
    };
    const parsed = gateVerifySchema.safeParse(bodyWithCompat);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Confirme que é maior de 18 anos, aceite os termos e conclua a verificação Turnstile.',
      });
      return;
    }

    const turnstileCheck = await verifyTurnstileToken(parsed.data.turnstileToken, {
      remoteIp: req.ip,
      expectedAction: 'gate_verify',
      requestHost: req.hostname,
    });
    if (!turnstileCheck.ok) {
      res.status(403).json({
        error: turnstileCheck.error || 'Verificação Cloudflare Turnstile inválida ou expirada.',
      });
      return;
    }

    const bearer = extractBearerToken(req);
    const userPayload = bearer ? verifyUserToken(bearer) : null;
    if (userPayload) {
      await db.updateUserTerms(userPayload.sub, parsed.data.termsVersion || TERMS_VERSION);
    }

    const gateToken = signGateToken();
    res.json({ ok: true, gateToken, termsVersion: parsed.data.termsVersion || TERMS_VERSION });
  });

  router.post('/api/auth/register', authRateLimiter, async (req, res) => {
    const bodyWithCompat = {
      ...req.body,
      turnstileToken: req.body?.turnstileToken || req.body?.['cf-turnstile-response'],
    };
    const parsed = registerSchema.safeParse(bodyWithCompat);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' });
      return;
    }

    const turnstileCheck = await verifyTurnstileToken(parsed.data.turnstileToken, {
      remoteIp: req.ip,
      expectedAction: 'signup',
      requestHost: req.hostname,
    });
    if (!turnstileCheck.ok) {
      res.status(403).json({
        error: turnstileCheck.error || 'Falha na verificação Cloudflare Turnstile.',
      });
      return;
    }

    const existing = await db.findUserByUsername(parsed.data.username);
    if (existing) {
      res.status(409).json({ error: 'Este nome de usuário já está em uso.' });
      return;
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    const user = await db.createUser(
      parsed.data.username,
      passwordHash,
      parsed.data.termsVersion || TERMS_VERSION,
      'user'
    );
    const token = signUserToken(user.id, user.username, user.role);

    res.status(201).json({
      token,
      user: toPublicUser(user),
    });
  });

  router.post('/api/auth/login', authRateLimiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Informe nome de usuário e senha válidos.' });
      return;
    }

    const user = await db.findUserByUsername(parsed.data.username);
    if (!user) {
      res.status(401).json({ error: 'Usuário ou senha incorretos.' });
      return;
    }

    if (user.banned) {
      res.status(403).json({ error: 'Conta suspensa pela administração.' });
      return;
    }

    const passwordOk = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!passwordOk) {
      res.status(401).json({ error: 'Usuário ou senha incorretos.' });
      return;
    }

    const token = signUserToken(user.id, user.username, user.role);
    res.json({
      token,
      user: toPublicUser(user),
    });
  });

  router.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const user = await db.findUserById(req.user.sub);
    if (!user || user.banned) {
      res.status(404).json({ error: 'Usuário não encontrado ou suspenso.' });
      return;
    }
    const session = await db.getSession();
    const controlToken = engine.issueControlTokenIfActive(user.id, user.username, session);

    res.json({
      user: toPublicUser(user),
      controlToken,
    });
  });

  router.post('/api/auth/terms', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const parsed = acceptTermsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Aceite dos termos +18 obrigatório.' });
      return;
    }
    const updated = await db.updateUserTerms(
      req.user.sub,
      parsed.data.termsVersion || TERMS_VERSION
    );
    if (!updated) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }
    res.json({ ok: true, user: toPublicUser(updated) });
  });

  // Admin / Owner status, first-run bootstrap, login, overview, and privileged actions
  router.get('/api/admin/status', async (_req, res) => {
    const sys = await db.getSystemSettings();
    const envConfigured = Boolean(config.adminPasscode);
    const claimed = Boolean(sys.adminPasscodeHash);
    res.json({
      envConfigured,
      needsBootstrap: !envConfigured && !claimed,
      adSettings: sys.adSettings,
    });
  });

  router.post('/api/admin/bootstrap', adminAuthRateLimiter, async (req, res) => {
    const sys = await db.getSystemSettings();
    if (config.adminPasscode || sys.adminPasscodeHash) {
      res.status(403).json({ error: 'Acesso administrativo já configurado.' });
      return;
    }

    const parsed = adminBootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Senha mestra inválida.' });
      return;
    }

    const bearer = extractBearerToken(req);
    const userPayload = bearer ? verifyUserToken(bearer) : null;
    let ownerUser: StoredUser | null = userPayload ? await db.findUserById(userPayload.sub) : null;

    const passcodeHash = await bcrypt.hash(parsed.data.passcode, 10);
    if (!ownerUser) {
      const existingByName = await db.findUserByUsername(config.adminUsername);
      if (existingByName) {
        ownerUser = await db.setUserRole(existingByName.id, 'owner');
      } else {
        ownerUser = await db.createUser(
          config.adminUsername,
          passcodeHash,
          TERMS_VERSION,
          'owner'
        );
      }
    } else {
      ownerUser = await db.setUserRole(ownerUser.id, 'owner');
    }

    if (!ownerUser) {
      res.status(500).json({ error: 'Não foi possível criar conta administrativa.' });
      return;
    }

    await db.saveSystemSettings({
      adminPasscodeHash: passcodeHash,
      ownerUserId: ownerUser.id,
    });

    await db.addSecurityEvent({
      id: crypto.randomUUID(),
      type: 'admin_action',
      username: ownerUser.username,
      detail: 'Conta exclusiva de dono/administrador configurada',
      createdAt: Date.now(),
    });

    const token = signUserToken(ownerUser.id, ownerUser.username, 'owner');
    res.status(201).json({
      token,
      user: toPublicUser(ownerUser),
    });
  });

  router.post('/api/admin/login', adminAuthRateLimiter, async (req, res) => {
    const ipKey = req.ip || 'unknown';
    const failInfo = failedAdminAttempts.get(ipKey);
    const now = Date.now();
    if (failInfo && failInfo.lockedUntil > now) {
      const waitMin = Math.ceil((failInfo.lockedUntil - now) / 60000);
      res.status(429).json({
        error: `Acesso bloqueado temporariamente por tentativas inválidas. Aguarde ${waitMin} min.`,
      });
      return;
    }

    const parsed = adminLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Informe a senha mestra do administrador.' });
      return;
    }

    const sys = await db.getSystemSettings();
    let valid = false;

    if (config.adminPasscode) {
      valid = safeCompareSecret(parsed.data.passcode, config.adminPasscode);
    } else if (sys.adminPasscodeHash) {
      valid = await bcrypt.compare(parsed.data.passcode, sys.adminPasscodeHash);
    } else {
      res.status(403).json({
        error: 'Administrador ainda não configurado. Conclua a configuração inicial.',
      });
      return;
    }

    if (!valid) {
      const nextCount = (failInfo?.count || 0) + 1;
      const lockedUntil = nextCount >= 5 ? now + 15 * 60 * 1000 : 0;
      failedAdminAttempts.set(ipKey, { count: nextCount, lockedUntil });
      await db.addSecurityEvent({
        id: crypto.randomUUID(),
        type: 'auth_failed',
        username: null,
        detail: `Tentativa inválida de login administrativo (${nextCount}/5)`,
        createdAt: now,
      });
      res.status(401).json({ error: 'Senha mestra administrativa incorreta.' });
      return;
    }

    failedAdminAttempts.delete(ipKey);

    const bearer = extractBearerToken(req);
    const userPayload = bearer ? verifyUserToken(bearer) : null;
    let ownerUser: StoredUser | null = userPayload ? await db.findUserById(userPayload.sub) : null;

    if (!ownerUser && sys.ownerUserId) {
      ownerUser = await db.findUserById(sys.ownerUserId);
    }
    if (!ownerUser) {
      ownerUser = await db.findUserByUsername(config.adminUsername);
    }
    if (!ownerUser) {
      const hash = await bcrypt.hash(parsed.data.passcode, 10);
      ownerUser = await db.createUser(config.adminUsername, hash, TERMS_VERSION, 'owner');
    } else if (ownerUser.role !== 'owner') {
      ownerUser = await db.setUserRole(ownerUser.id, 'owner');
    }

    if (!ownerUser) {
      res.status(500).json({ error: 'Falha ao autenticar administrador.' });
      return;
    }

    const token = signUserToken(ownerUser.id, ownerUser.username, 'owner');
    await engine.broadcastState();

    res.json({
      token,
      user: toPublicUser(ownerUser),
    });
  });

  router.get('/api/admin/overview', requireOwner, async (_req: AuthenticatedRequest, res) => {
    const [snapshot, users, paySummary, securityEvents, metrics, sys] = await Promise.all([
      engine.getSnapshot(),
      db.getAllUsers(50),
      db.getPaymentSummary(),
      db.getSecurityEvents(25),
      fetchUpstreamMetrics(),
      db.getSystemSettings(),
    ]);

    const overview: AdminOverviewSnapshot = {
      onlineCount: snapshot.onlineCount,
      queueCount: snapshot.queueCount,
      usersCount: users.length,
      totalPaidBrl: paySummary.totalPaidBrl,
      paidOrdersCount: paySummary.paidOrdersCount,
      dbMode: db.mode,
      uptimeSec: Math.round((Date.now() - serverStartedAt) / 1000),
      metrics,
      session: snapshot.session,
      queue: snapshot.queue,
      users: users.map(toPublicUser),
      securityEvents,
      adSettings: sys.adSettings,
    };

    res.json(overview);
  });

  router.post(
    '/api/admin/action',
    requireOwner,
    actionRateLimiter,
    async (req: AuthenticatedRequest, res) => {
      if (!req.user) return;
      const parsed = adminActionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Ação administrativa inválida.' });
        return;
      }

      const data = parsed.data;
      if (data.action === 'skip_active') {
        await engine.adminSkipActive(req.user.username);
      } else if (data.action === 'extend_active') {
        const ok = await engine.extendActiveSession(data.minutes * 60);
        if (!ok) {
          res.status(400).json({ error: 'Nenhum jogador ativo em partida agora.' });
          return;
        }
        await db.addSecurityEvent({
          id: crypto.randomUUID(),
          type: 'admin_action',
          username: req.user.username,
          detail: `Adicionou +${data.minutes} min ao jogador ativo`,
          createdAt: Date.now(),
        });
      } else if (data.action === 'remove_queue') {
        await engine.adminRemoveFromQueue(req.user.username, data.userId);
      } else if (data.action === 'grant_pass') {
        const target = await db.addPassToInventory(data.userId, data.minutes);
        if (!target) {
          res.status(404).json({ error: 'Usuário não encontrado.' });
          return;
        }
        await db.addSecurityEvent({
          id: crypto.randomUUID(),
          type: 'admin_action',
          username: req.user.username,
          detail: `Concedeu Passe ${data.minutes}min para ${target.username}`,
          createdAt: Date.now(),
        });
      } else if (data.action === 'mute_user') {
        const mutedUntil = data.minutes > 0 ? Date.now() + data.minutes * 60 * 1000 : null;
        const target = await db.setUserModeration(data.userId, { mutedUntil });
        if (!target) {
          res.status(404).json({ error: 'Usuário não encontrado.' });
          return;
        }
        await db.addSecurityEvent({
          id: crypto.randomUUID(),
          type: 'admin_action',
          username: req.user.username,
          detail:
            data.minutes > 0
              ? `Silenciou ${target.username} por ${data.minutes} min`
              : `Removeu silenciamento de ${target.username}`,
          createdAt: Date.now(),
        });
      } else if (data.action === 'ban_user') {
        const target = await db.setUserModeration(data.userId, { banned: data.banned });
        if (!target) {
          res.status(404).json({ error: 'Usuário não encontrado.' });
          return;
        }
        if (data.banned) {
          await engine.adminRemoveFromQueue(req.user.username, data.userId);
        }
        await db.addSecurityEvent({
          id: crypto.randomUUID(),
          type: 'admin_action',
          username: req.user.username,
          detail: data.banned ? `Baniu ${target.username}` : `Desbaniu ${target.username}`,
          createdAt: Date.now(),
        });
      } else if (data.action === 'clear_chat') {
        await db.clearChatMessages();
        await db.addSecurityEvent({
          id: crypto.randomUUID(),
          type: 'admin_action',
          username: req.user.username,
          detail: 'Limpou o histórico do chat',
          createdAt: Date.now(),
        });
        await engine.broadcastState();
      }

      res.json({ ok: true, state: await engine.getSnapshot() });
    }
  );

  router.post(
    '/api/admin/ad-config',
    requireOwner,
    actionRateLimiter,
    async (req: AuthenticatedRequest, res) => {
      if (!req.user) return;
      const parsed = adConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Configuração de anúncio inválida.' });
        return;
      }

      const updated = await db.saveSystemSettings({
        adSettings: {
          enabled: parsed.data.enabled,
          durationSec: parsed.data.durationSec,
          monetagZoneId: parsed.data.monetagZoneId,
        },
      });
      await db.addSecurityEvent({
        id: crypto.randomUUID(),
        type: 'admin_action',
        username: req.user.username,
        detail: `Atualizou anúncios (${updated.adSettings.enabled ? 'Ativo' : 'Desativado'}, ${updated.adSettings.durationSec}s)`,
        createdAt: Date.now(),
      });
      await engine.broadcastState();
      res.json({ ok: true, adSettings: updated.adSettings });
    }
  );

  router.get('/api/state', async (_req, res) => {
    const snapshot = await engine.getSnapshot();
    res.json(snapshot);
  });

  router.post('/api/queue/join', requireAuth, actionRateLimiter, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const parsed = joinQueueSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Tipo de fila inválido.' });
      return;
    }

    const result = await engine.joinQueue(req.user.sub, req.user.username, parsed.data.type);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const user = await db.findUserById(req.user.sub);
    res.json({
      ok: true,
      passes: user?.passInventory.length ?? 0,
      passInventory: user?.passInventory ?? [],
      state: await engine.getSnapshot(),
    });
  });

  router.post('/api/queue/leave', requireAuth, actionRateLimiter, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    await engine.leaveQueue(req.user.sub);
    const user = await db.findUserById(req.user.sub);
    res.json({
      ok: true,
      passes: user?.passInventory.length ?? 0,
      passInventory: user?.passInventory ?? [],
      state: await engine.getSnapshot(),
    });
  });

  router.post('/api/queue/claim', requireAuth, actionRateLimiter, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const result = await engine.claimTurn(req.user.sub, req.user.username);
    if (!result.ok || !result.controlToken) {
      res.status(403).json({ error: result.error || 'Não autorizado para assumir controle.' });
      return;
    }
    res.json({
      ok: true,
      controlToken: result.controlToken,
      sessionId: result.sessionId,
      state: await engine.getSnapshot(),
    });
  });

  router.post('/api/control/token', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const session = await db.getSession();
    const controlToken = engine.issueControlTokenIfActive(req.user.sub, req.user.username, session);
    if (!controlToken) {
      res.status(403).json({
        error: 'Controle disponível apenas para o jogador em 1º lugar com sessão em andamento.',
      });
      return;
    }
    res.json({ controlToken });
  });

  router.post('/api/control/verify', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const controlToken =
      (typeof req.headers['x-control-token'] === 'string' && req.headers['x-control-token'].trim()) ||
      (typeof req.body?.controlToken === 'string' && req.body.controlToken.trim()) ||
      undefined;
    const sessionId =
      typeof req.body?.sessionId === 'string' && req.body.sessionId.trim()
        ? req.body.sessionId.trim()
        : undefined;

    const check = await engine.verifyControlSession(
      req.user.sub,
      req.user.username,
      controlToken,
      sessionId
    );
    if (!check.authorized || !check.controlToken || !check.sessionId) {
      res.status(403).json({
        authorized: false,
        error: check.reason || 'Sessão de controle inválida ou encerrada.',
      });
      return;
    }

    res.json({
      authorized: true,
      controlToken: check.controlToken,
      sessionId: check.sessionId,
      phaseEndsAt: check.phaseEndsAt ?? null,
      state: await engine.getSnapshot(),
    });
  });

  router.post('/api/payments/checkout', requireAuth, actionRateLimiter, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Item de pagamento inválido.' });
      return;
    }

    let amountBrl = config.queueRules.extensionPriceBrl;
    let durationMinutes = 1;

    if (parsed.data.kind === 'extension_1m') {
      const session = await db.getSession();
      if (session.phase !== 'playing') {
        res.status(400).json({
          error: 'Extensão de +1 minuto só pode ser aplicada quando há um jogador ativo em partida.',
        });
        return;
      }
    } else {
      const tier = PASS_TIERS.find((t) => t.key === parsed.data.kind);
      if (!tier) {
        res.status(400).json({ error: 'Plano de passe inválido.' });
        return;
      }
      amountBrl = tier.priceBrl;
      durationMinutes = tier.durationMinutes;
    }

    const payment = await db.createPayment(
      req.user.sub,
      req.user.username,
      parsed.data.kind,
      parsed.data.method,
      durationMinutes,
      amountBrl
    );

    res.status(201).json({
      orderId: payment.orderId,
      kind: payment.kind,
      method: payment.method,
      durationMinutes: payment.durationMinutes,
      amountBrl: payment.amountBrl,
      pixCopyPaste: `00020126580014BR.GOV.BCB.PIX0136${payment.orderId.toLowerCase()}ludora5204000053039865404${payment.amountBrl.toFixed(2)}5802BR5910LUDORAPLAY6009SAOPAULO62070503***6304ABCD`,
    });
  });

  router.post('/api/payments/confirm-pix', requireAuth, actionRateLimiter, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    if (!orderId || orderId.length > 40) {
      res.status(400).json({ error: 'Order ID inválido.' });
      return;
    }

    const existing = await db.findPaymentByOrderId(orderId);
    if (!existing || existing.userId !== req.user.sub) {
      res.status(404).json({ error: 'Pedido não encontrado.' });
      return;
    }

    const payload = JSON.stringify({ orderId: existing.orderId, status: 'paid' });
    const sig = signWebhookPayload(payload);
    const result = await processVerifiedPaymentWebhook(existing.orderId, sig, payload);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }

    const updatedUser = await db.findUserById(req.user.sub);
    res.json({
      ok: true,
      passes: updatedUser?.passInventory.length ?? 0,
      passInventory: updatedUser?.passInventory ?? [],
      state: await engine.getSnapshot(),
    });
  });

  router.post('/api/webhooks/payment', async (req, res) => {
    const signature = req.headers['x-webhook-signature'] as string | undefined;
    const rawBody = JSON.stringify(req.body || {});
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const status = req.body?.status;

    if (!orderId || status !== 'paid') {
      res.status(400).json({ error: 'Payload de webhook inválido.' });
      return;
    }

    const result = await processVerifiedPaymentWebhook(orderId, signature, rawBody);
    if (!result.ok) {
      res.status(401).json({ error: result.error });
      return;
    }

    res.json({ ok: true });
  });

  // WebRTC / WHEP endpoints
  const normalizeServerIceList = (raw: unknown): RTCIceServer[] => {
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
        const valid = rawUrls
          .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
          .map((u) => u.trim());
        if (valid.length > 0) urls = valid;
      }
      if (!urls) continue;
      const entry: RTCIceServer = { urls };
      const username = record.username ?? record.Username;
      const credential = record.credential ?? record.Credential;
      if (typeof username === 'string' && username.length > 0) {
        entry.username = username;
      }
      if (typeof credential === 'string' && credential.length > 0) {
        entry.credential = credential;
      }
      normalized.push(entry);
    }
    return normalized;
  };

  router.get('/api/ice-servers', async (_req, res) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const upstream = await fetch(`${config.wssOrigin}/api/ice-servers`, {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (upstream.ok) {
        const payload = (await upstream.json().catch(() => null)) as
          | unknown[]
          | { iceServers?: unknown[] }
          | null;
        const rawList = Array.isArray(payload)
          ? payload
          : Array.isArray(payload?.iceServers)
            ? payload.iceServers
            : [];
        const list = normalizeServerIceList(rawList);
        if (list.length > 0) {
          res.json({ ok: true, source: 'upstream', iceServers: list });
          return;
        }
      }
    } catch {
      clearTimeout(timeout);
    }

    res.json({
      ok: true,
      source: 'stun_fallback',
      iceServers: [
        { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
      ],
    });
  });

  router.post(
    '/api/webrtc/offer',
    requireAuth,
    actionRateLimiter,
    async (req: AuthenticatedRequest, res) => {
      if (!req.user) return;
      const controlToken =
        (typeof req.headers['x-control-token'] === 'string' && req.headers['x-control-token'].trim()) ||
        (typeof req.body?.controlToken === 'string' && req.body.controlToken.trim()) ||
        '';

      const authorized = await engine.isAuthorizedControlToken(req.user.sub, controlToken);
      if (!authorized) {
        res.status(403).json({
          ok: false,
          error: 'Somente o jogador em 1º lugar ativo com JWT de controle pode conectar o canal de input.',
        });
        return;
      }

      const sdp =
        typeof req.body === 'string'
          ? req.body
          : typeof req.body?.sdp === 'string'
            ? req.body.sdp
            : '';

      const validated = sdpOfferSchema.safeParse(sdp);
      if (!validated.success) {
        res.status(400).json({ ok: false, error: validated.error.issues[0]?.message || 'SDP inválida.' });
        return;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const upstream = await fetch(`${config.wssOrigin}/api/webrtc/offer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sdp: validated.data }),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (!upstream.ok) {
          res.status(upstream.status).json({
            ok: false,
            error: `Sinalização de controle respondeu com status ${upstream.status}.`,
          });
          return;
        }
        const data = (await upstream.json()) as { sdp?: string; iceServers?: unknown[] };
        if (!data?.sdp) {
          res.status(502).json({ ok: false, error: 'Resposta sem SDP answer.' });
          return;
        }
        const normalizedOfferIce = normalizeServerIceList(data.iceServers);
        res.json({
          ok: true,
          sdp: data.sdp,
          ...(normalizedOfferIce.length > 0 ? { iceServers: normalizedOfferIce } : {}),
        });
      } catch (err: unknown) {
        console.error('[ERRO DETALHADO DO FETCH]:', (err as { cause?: unknown })?.cause || err);

        clearTimeout(timeout);
        const message = err instanceof Error ? err.message : 'Falha na sinalização WebRTC.';
        res.status(503).json({ ok: false, error: message });

        // clearTimeout(timeout);
        // const message = err instanceof Error ? err.message : 'Falha na sinalização WebRTC.';
        // res.status(503).json({ ok: false, error: message });
      }
    }
  );

  router.post(
    '/api/webrtc/candidate',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      if (!req.user) return;
      const controlToken =
        (typeof req.headers['x-control-token'] === 'string' && req.headers['x-control-token'].trim()) ||
        (typeof req.body?.controlToken === 'string' && req.body.controlToken.trim()) ||
        '';

      const authorized = await engine.isAuthorizedControlToken(req.user.sub, controlToken);
      if (!authorized) {
        res.status(403).json({
          ok: false,
          error: 'Somente o jogador em 1º lugar ativo com JWT de controle pode enviar candidatos ICE.',
        });
        return;
      }

      const parsed = iceCandidateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || 'Candidato ICE inválido.' });
        return;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        const upstream = await fetch(`${config.wssOrigin}/api/webrtc/candidate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidate: parsed.data.candidate,
            sdpMid: parsed.data.sdpMid ?? null,
            sdpMLineIndex: parsed.data.sdpMLineIndex ?? null,
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (!upstream.ok) {
          res.status(upstream.status).json({
            ok: false,
            error: `Candidato ICE rejeitado pelo servidor (${upstream.status}).`,
          });
          return;
        }
        res.json({ ok: true });
      } catch (err) {
        clearTimeout(timeout);
        const message = err instanceof Error ? err.message : 'Falha ao enviar candidato ICE.';
        res.status(503).json({ ok: false, error: message });
      }
    }
  );

  // Unauthenticated test signaling proxy exclusively for /test-game.html
  router.post('/api/test-webrtc/offer', actionRateLimiter, async (req, res) => {
    const sdp =
      typeof req.body === 'string'
        ? req.body
        : typeof req.body?.sdp === 'string'
          ? req.body.sdp
          : '';

    const validated = sdpOfferSchema.safeParse(sdp);
    if (!validated.success) {
      res.status(400).json({ ok: false, error: validated.error.issues[0]?.message || 'SDP inválida.' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const upstream = await fetch(`${config.wssOrigin}/api/webrtc/offer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sdp: validated.data }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!upstream.ok) {
        res.status(upstream.status).json({
          ok: false,
          error: `Sinalização de controle respondeu com status ${upstream.status}.`,
        });
        return;
      }
      const data = (await upstream.json()) as { sdp?: string; iceServers?: unknown[] };
      if (!data?.sdp) {
        res.status(502).json({ ok: false, error: 'Resposta sem SDP answer.' });
        return;
      }
      const normalizedOfferIce = normalizeServerIceList(data.iceServers);
      res.json({
        ok: true,
        sdp: data.sdp,
        ...(normalizedOfferIce.length > 0 ? { iceServers: normalizedOfferIce } : {}),
      });
    } catch (err: unknown) {
      clearTimeout(timeout);
      const message = err instanceof Error ? err.message : 'Falha na sinalização WebRTC de teste.';
      res.status(503).json({ ok: false, error: message });
    }
  });

  router.post('/api/test-webrtc/candidate', async (req, res) => {
    const parsed = iceCandidateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || 'Candidato ICE inválido.' });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const upstream = await fetch(`${config.wssOrigin}/api/webrtc/candidate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidate: parsed.data.candidate,
          sdpMid: parsed.data.sdpMid ?? null,
          sdpMLineIndex: parsed.data.sdpMLineIndex ?? null,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!upstream.ok) {
        res.status(upstream.status).json({
          ok: false,
          error: `Candidato ICE rejeitado pelo servidor (${upstream.status}).`,
        });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      clearTimeout(timeout);
      const message = err instanceof Error ? err.message : 'Falha ao enviar candidato ICE.';
      res.status(503).json({ ok: false, error: message });
    }
  });

  router.options('/cs2/whep', async (_req, res) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const upstream = await fetch("http://[2804:8c7c:a309:f00:9d7e:4be3:947d:d46c]:8889/cs2/whep"/*`${config.webrtcOrigin}${config.whepPath}`*/, {
        method: 'OPTIONS',
        signal: controller.signal,
      });
      clearTimeout(timeout);
      res.status(upstream.ok ? 204 : upstream.status).end();
    } catch {
      clearTimeout(timeout);
      res.status(503).end();
    }
  });

  router.post(
    '/cs2/whep',
    express.text({ type: 'application/sdp', limit: '32kb' }),
    actionRateLimiter,
    async (req, res) => {
      const sdp =
        typeof req.body === 'string'
          ? req.body
          : typeof req.body?.sdp === 'string'
            ? req.body.sdp
            : '';
      const result = await proxyWhepOffer(sdp);
      if (!result.ok || !result.sdpAnswer) {
        res.status(result.status).json({ ok: false, error: result.error });
        return;
      }
      if (result.location) {
        res.setHeader('Location', result.location);
      }
      res.status(201).type('application/sdp').send(result.sdpAnswer);
    }
  );

  router.get('/api/metrics', async (_req, res) => {
    const metrics = await fetchUpstreamMetrics();
    res.json(metrics);
  });

  return router;
}

async function processVerifiedPaymentWebhook(
  orderId: string,
  signature: string | undefined,
  rawBody: string
): Promise<{ ok: boolean; error?: string }> {
  if (!verifyWebhookSignature(rawBody, signature)) {
    return { ok: false, error: 'Assinatura de webhook inválida.' };
  }

  const payment = await db.markPaymentPaid(orderId);
  if (!payment) {
    return { ok: false, error: 'Pedido já processado ou inexistente.' };
  }

  if (payment.kind === 'extension_1m') {
    await engine.extendActiveSession(config.queueRules.extensionSeconds);
  } else {
    await db.addPassToInventory(payment.userId, payment.durationMinutes);
  }

  engine.broadcast({
    type: 'payment:confirmed',
    payment: {
      orderId: payment.orderId,
      kind: payment.kind,
      method: payment.method,
      durationMinutes: payment.durationMinutes,
      amountBrl: payment.amountBrl,
      username: payment.username,
    },
  });
  await engine.broadcastState();
  return { ok: true };
}
