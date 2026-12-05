import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { initDatabase, isDatabaseReady } from './db';
import { authRouter } from './auth';
import { GameRoom } from './GameRoom';

const PORT = Number(process.env.PORT) || 3001;
const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173,http://localhost:5174')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const app = express();

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow server-to-server, curl/PowerShell tests (no origin), or configured frontend origins
      if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes('*')) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin not allowed by CORS: ${origin}`));
    },
    credentials: true,
  })
);
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'dao-chich-nong-san-server',
    dbReady: isDatabaseReady(),
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/auth', authRouter);

const httpServer = http.createServer(app);

const io = new SocketIOServer(httpServer, {
  cors: {
    origin: allowedOrigins.includes('*') ? '*' : allowedOrigins,
    credentials: true,
  },
});

const gameRoom = new GameRoom(io);

app.get('/api/room', (_req, res) => {
  res.json({
    ok: true,
    mapSeed: gameRoom.mapSeed,
    roster: gameRoom.getRoster(),
  });
});

async function bootstrap(): Promise<void> {
  try {
    await initDatabase();
  } catch (err) {
    console.error(
      '[DB] ❌ Lỗi kết nối Neon PostgreSQL:',
      err instanceof Error ? err.message : err
    );
  }

  httpServer.listen(PORT, () => {
    console.log(`[Server] 🚀 Đạo Chích Nông Sản Backend chạy tại http://localhost:${PORT}`);
    console.log(`[Server] Allowed CORS origins: ${allowedOrigins.join(', ')}`);
  });
}

bootstrap();
