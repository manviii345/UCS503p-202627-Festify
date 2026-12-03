import express from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import { IS_PROD } from './lib/config.js';
import path from 'path';
import fs from 'fs';
import authRoutes from './routes/auth.js';
import eventRoutes from './routes/events.js';
import venueRoutes from './routes/venue.js';
import notificationRoutes from './routes/notifications.js';
import assistantRoutes from './routes/assistant.js';
import densityRoutes from './routes/density.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { initSocketServer } from './socket.js';

const app = express();
const PORT = process.env.PORT || 3000;
const server = http.createServer(app);

// Render/most hosts sit behind a proxy; needed for rate limiting by real client IP
app.set('trust proxy', 1);

// Initialize Socket.IO server
initSocketServer(server);

app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'img-src': ["'self'", 'data:', 'blob:', 'https:'],
      'connect-src': ["'self'", 'ws:', 'wss:', 'https:'],
      'script-src': ["'self'"],
      'style-src': ["'self'", "'unsafe-inline'", 'https:'],
      'font-src': ["'self'", 'data:', 'https:'],
    },
  },
  crossOriginEmbedderPolicy: false,
}));
// Same-origin in production (the server serves the app). CLIENT_URL can allow extra origins.
const allowed = (process.env.CLIENT_URL || '').split(',').map((o) => o.trim()).filter(Boolean);
app.use(cors({
  origin: IS_PROD ? (allowed.length ? allowed : false) : true,
  credentials: true,
}));
app.use(express.json({ limit: '6mb' })); // room for per-event map image uploads
app.use('/api', apiLimiter);

app.use('/api/auth', authRoutes);
app.use('/api', eventRoutes);
app.use('/api', notificationRoutes);
app.use('/api/fests', venueRoutes);
app.use('/api/assistant', assistantRoutes);
app.use('/api', densityRoutes);

// Production: serve the built React app from the same server (single deploy, same-origin /api)
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir));
  app.get(/^\/(?!api|socket\.io).*/, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

// 404 for unknown API routes, then central error handler
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

server.listen(Number(PORT), "0.0.0.0", () => {
  console.log(`🚀 Festify Real-Time API Server running on port ${PORT}`);
});

