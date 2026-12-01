import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import { TERMS_VERSION, type PublicUser } from '../shared/types.ts';
import { config } from './config.ts';
import { db, type StoredUser } from './db.ts';
import { engine } from './engine.ts';
import {
  acceptTermsSchema,
  actionRateLimiter,
  authRateLimiter,
  checkoutSchema,
  createChallengePayload,
  extractBearerToken,
  gateVerifySchema,
  joinQueueSchema,
  loginSchema,
  musicRequestSchema,
  registerSchema,
  sdpOfferSchema,
  signGateToken,
  signUserToken,
  signWebhookPayload,
  triggerInteractionSchema,
  verifyTurnstileToken,
  verifyUserToken,
  verifyWebhookSignature,
  type UserJwtPayload,
} from './security.ts';

function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    passes: user.passes,
    totalPlaySeconds: user.totalPlaySeconds,
    totalInteractions: user.totalInteractions,
    termsAcceptedVersion: user.termsAcceptedVersion ?? null,
    termsAcceptedAt: user.termsAcceptedAt ?? null,
    createdAt: user.createdAt,
  };
}

interface AuthenticatedRequest extends Request {
  user?: UserJwtPayload;
}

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

  const targetUrl = `${config.webrtcOrigin}${config.whepPath}`;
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
      parsed.data.termsVersion || TERMS_VERSION
    );
    const token = signUserToken(user.id, user.username);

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

    const passwordOk = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!passwordOk) {
      res.status(401).json({ error: 'Usuário ou senha incorretos.' });
      return;
    }

    const token = signUserToken(user.id, user.username);
    res.json({
      token,
      user: toPublicUser(user),
    });
  });

  router.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const user = await db.findUserById(req.user.sub);
    if (!user) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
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
      passes: user?.passes ?? 0,
      state: await engine.getSnapshot(),
    });
  });

  router.post('/api/queue/leave', requireAuth, actionRateLimiter, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    await engine.leaveQueue(req.user.sub, req.user.username);
    res.json({ ok: true, state: await engine.getSnapshot() });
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

  router.post(
    '/api/interactions/trigger',
    requireAuth,
    actionRateLimiter,
    async (req: AuthenticatedRequest, res) => {
      if (!req.user) return;
      const parsed = triggerInteractionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Interação inválida.' });
        return;
      }

      const result = await engine.triggerInteraction(
        req.user.sub,
        req.user.username,
        parsed.data.category,
        parsed.data.actionKey
      );
      if (!result.ok) {
        res.status(429).json({ error: result.error });
        return;
      }
      res.json({ ok: true, event: result.event });
    }
  );

  router.post('/api/music/request', requireAuth, actionRateLimiter, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const parsed = musicRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Dados da música inválidos.' });
      return;
    }

    const result = await engine.requestMusic(
      req.user.sub,
      req.user.username,
      parsed.data.title,
      parsed.data.artist,
      parsed.data.sourceUrl
    );
    res.status(201).json(result);
  });

  router.post('/api/payments/checkout', requireAuth, actionRateLimiter, async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Item de pagamento inválido.' });
      return;
    }

    if (parsed.data.kind === 'extension_1m') {
      const session = await db.getSession();
      if (session.phase !== 'playing') {
        res.status(400).json({
          error: 'Extensão de +1 minuto só pode ser aplicada quando há um jogador ativo em partida.',
        });
        return;
      }
    }

    const amountBrl =
      parsed.data.kind === 'extension_1m'
        ? config.queueRules.extensionPriceBrl
        : config.queueRules.passPriceBrl;

    const payment = await db.createPayment(
      req.user.sub,
      req.user.username,
      parsed.data.kind,
      amountBrl
    );

    res.status(201).json({
      orderId: payment.orderId,
      kind: payment.kind,
      amountBrl: payment.amountBrl,
      pixCopyPaste: `00020126580014BR.GOV.BCB.PIX0136${payment.orderId.toLowerCase()}ludora5204000053039865404${payment.amountBrl.toFixed(2)}5802BR5910LUDORAPLAY6009SAOPAULO62070503***6304ABCD`,
    });
  });

  // Confirms payment via internal signed webhook dispatch so webhook flow runs end-to-end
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
      passes: updatedUser?.passes ?? 0,
      state: await engine.getSnapshot(),
    });
  });

  // External payment gateway webhook endpoint (HMAC-SHA256 verified)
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

  // WebRTC / WHEP endpoints matching https://trediogold.online + /cs2/whep + /api/webrtc/offer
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
        const upstream = await fetch(`${config.webrtcOrigin}/api/webrtc/offer`, {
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
        const data = (await upstream.json()) as { sdp?: string };
        if (!data?.sdp) {
          res.status(502).json({ ok: false, error: 'Resposta sem SDP answer.' });
          return;
        }
        res.json({ ok: true, sdp: data.sdp });
      } catch (err) {
        clearTimeout(timeout);
        const message = err instanceof Error ? err.message : 'Falha na sinalização WebRTC.';
        res.status(503).json({ ok: false, error: message });
      }
    }
  );

  router.options('/cs2/whep', async (_req, res) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const upstream = await fetch(`${config.webrtcOrigin}${config.whepPath}`, {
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
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      const upstream = await fetch(`${config.webrtcOrigin}/api/metrics`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (upstream.ok) {
        const data = (await upstream.json()) as Record<string, unknown>;
        res.json({
          source: 'upstream',
          captureMs: Number(data.captureMs ?? 0),
          maxCaptureMs: Number(data.maxCaptureMs ?? 0),
          pipeWriteMs: Number(data.pipeWriteMs ?? 0),
          estEncodeMs: Number(data.estEncodeMs ?? 0),
          ffmpegSpeed: (data.ffmpegSpeed as string | number) ?? '1.0',
          actualFps: Number(data.actualFps ?? data.fps ?? 60),
          whepOnline: true,
          updatedAt: Date.now(),
        });
        return;
      }
    } catch {
      clearTimeout(timeout);
    }

    res.json({
      source: 'relay_fallback',
      captureMs: 0,
      maxCaptureMs: 0,
      pipeWriteMs: 0,
      estEncodeMs: 0,
      ffmpegSpeed: '--',
      actualFps: 0,
      whepOnline: false,
      updatedAt: Date.now(),
    });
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
    await engine.extendActiveSession(config.queueRules.extensionSeconds, payment.username);
  } else if (payment.kind === 'vip_pass') {
    await db.updateUserStats(payment.userId, { passes: 1 });
    await engine.addSystemMessage(`${payment.username} adquiriu 1 Passe Prioritário.`);
  }

  engine.broadcast({
    type: 'payment:confirmed',
    payment: {
      orderId: payment.orderId,
      kind: payment.kind,
      amountBrl: payment.amountBrl,
      username: payment.username,
    },
  });
  await engine.broadcastState();
  return { ok: true };
}
