import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const runtimeJwtSecret = process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const runtimeWebhookSecret =
  process.env.PAYMENT_WEBHOOK_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const runtimeChallengeSecret = crypto.randomBytes(32).toString('hex');

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  appUrl: process.env.APP_URL?.trim() || 'http://localhost:3000',
  mongodbUri: process.env.MONGODB_URI?.trim() || '',
  mongodbDbName: process.env.MONGODB_DB_NAME?.trim() || 'vicestream_vi',
  jwtSecret: runtimeJwtSecret,
  turnstileSecretKey:
    process.env.TURNSTILE_SECRET_KEY?.trim() || process.env.TURNSTILE_SECRET?.trim() || '',
  turnstileSiteKey:
    process.env.VITE_TURNSTILE_SITE_KEY?.trim() &&
    process.env.VITE_TURNSTILE_SITE_KEY.trim().length <= 28
      ? process.env.VITE_TURNSTILE_SITE_KEY.trim()
      : '0x4AAAAAAClFToCVq4RSizP5',
  turnstileHostnames: (process.env.TURNSTILE_HOSTNAMES ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
  paymentWebhookSecret: runtimeWebhookSecret,
  challengeSecret: runtimeChallengeSecret,
  allowedOriginsRaw: process.env.ALLOWED_ORIGINS?.trim() || '',
  webrtcOrigin: process.env.WEBRTC_ORIGIN?.trim() || 'https://trediogold.online',
  whepPath: process.env.WHEP_PATH?.trim() || '/cs2/whep',
  queueRules: {
    freeTurnSeconds: 180, // 3 min padrão para fila gratuita (máximo até 10 min com regras/extensões)
    freeMaxSeconds: 600, // 10 min limite gratuito explicado no gate
    passTurnSeconds: 600, // 10 min sessão prioritária com passe
    graceWindowSeconds: 60, // ~1 minuto para assumir/configurar
    extensionSeconds: 60, // +1 minuto por R$ 2,00
    extensionPriceBrl: 2.0,
    passPriceBrl: 9.9,
  },
};
