import express from 'express';
import http from 'http';
import cors from 'cors';
import dotenv from 'dotenv';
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


server.listen(Number(PORT), "0.0.0.0", () => {
  console.log(`🚀 Festify Real-Time API Server running on port ${PORT}`);
});

