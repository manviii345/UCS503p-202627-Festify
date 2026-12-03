import express from 'express';
import http from 'http';
import cors from 'cors';
import dotenv from 'dotenv';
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

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;
const server = http.createServer(app);

// Render/most hosts sit behind a proxy; needed for rate limiting by real client IP
app.set('trust proxy', 1);

// Initialize Socket.IO server
initSocketServer(server);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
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

server.listen(Number(PORT), "0.0.0.0", () => {
  console.log(`🚀 Festify Real-Time API Server running on port ${PORT}`);
});

