import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const runtimeJwtSecret = process.env.JWT_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const runtimeWebhookSecret =
  process.env.PAYMENT_WEBHOOK_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const runtimeChallengeSecret = crypto.randomBytes(32).toString('hex');

export const config = {
  port: Number(process.env.APP_PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  appUrl: process.env.APP_URL?.trim() || 'http://localhost:3000',
  mongodbUri: process.env.MONGODB_URI?.trim() || '',
  mongodbDbName: process.env.MONGODB_DB_NAME?.trim() || 'ludora',
  jwtSecret: runtimeJwtSecret,
  turnstileSecretKey:
    process.env.TURNSTILE_SECRET_KEY?.trim() || process.env.TURNSTILE_SECRET?.trim() || '',
  turnstileSiteKey: process.env.VITE_TURNSTILE_SITE_KEY?.trim() || '',
  turnstileHostnames: (process.env.TURNSTILE_HOSTNAMES ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
  adminPasscode: process.env.ADMIN_PASSCODE?.trim() || '',
  adminUsername: process.env.ADMIN_USERNAME?.trim() || 'dono_ludora',
  monetagZoneId: process.env.VITE_MONETAG_ZONE_ID?.trim() || '',
  monetagScriptUrl: process.env.VITE_MONETAG_SCRIPT_URL?.trim() || '',
  paymentWebhookSecret: runtimeWebhookSecret,
  challengeSecret: runtimeChallengeSecret,
  allowedOriginsRaw: process.env.ALLOWED_ORIGINS?.trim() || '',
  webrtcOrigin: process.env.WEBRTC_ORIGIN?.trim() || 'https://trediogold.online',
  wssOrigin: process.env.WSS_ORIGIN?.trim() || 'https://trediogold.online',
  whepPath: process.env.WHEP_PATH?.trim() || '/cs2/whep',
  queueRules: {
    freeTurnSeconds: 600, // 10 min padrão fila gratuita
    freeMaxSeconds: 1200, // 20 min máximo gratuito (com extensões)
    passDefaultSeconds: 1200, // 20 min padrão quando passe sem duração específica
    graceWindowSeconds: 60, // 60s para assumir a vez
    extensionSeconds: 60,
    extensionPriceBrl: 2.0,
  },
};
