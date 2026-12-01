import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer } from 'ws';
import { config } from './server/config.ts';
import { db } from './server/db.ts';
import { engine } from './server/engine.ts';
import { createApiRouter } from './server/routes.ts';
import {
  apiRateLimiter,
  isOriginAllowed,
  rejectOversizedOrMultipart,
} from './server/security.ts';

async function bootstrap() {
  await db.init();

  const app = express();
  app.set('trust proxy', 1);

  // Strict CORS without wildcard on authenticated routes
  app.use(
    cors({
      origin: (origin, callback) => {
        if (isOriginAllowed(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Origem bloqueada pela política de CORS.'));
        }
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Control-Token', 'X-Webhook-Signature'],
      credentials: true,
    })
  );

  // Block large payloads and file uploads globally
  app.use(rejectOversizedOrMultipart);
  app.use(express.json({ limit: '32kb' }));
  app.use('/api', apiRateLimiter);
  app.use(createApiRouter());

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 16384, // 16 KB max per WS frame
  });
  engine.attachWebSocketServer(wss);

  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`[ViceStream VI] Server listening on http://0.0.0.0:${config.port} (DB: ${db.mode})`);
  });
}

bootstrap().catch((err) => {
  console.error('[ViceStream VI] Failed to start server:', err);
  process.exit(1);
});
