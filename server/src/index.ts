import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { initDatabase, isDatabaseReady } from './db';
import { authRouter } from './auth';
import { MAX_PLAYERS_PER_ROOM } from './GameRoom';
import { getLeaderboard, type LeaderboardPeriod } from './leaderboard';
import type { PlayerRole } from './profile';
import { RoomManager } from './RoomManager';

const PORT = Number(process.env.PORT) || 3001;
const allowedOrigins = (process.env.CLIENT_ORIGIN || 'http://localhost:5173,http://localhost:5174')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const app = express();

app.use(
  cors({
    origin: (origin, callback) => {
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

const roomManager = new RoomManager(io);

// Backwards-compatible default room endpoint
app.get('/api/room', (_req, res) => {
  const summary = roomManager.getDefaultRoom().getSummary();
  res.json({
    ok: true,
    roomCode: summary.roomCode,
    mapSeed: summary.mapSeed,
    roster: summary.roster,
    playerCount: summary.playerCount,
    maxPlayers: summary.maxPlayers,
  });
});

// Multi-Room public lobby listing
app.get('/api/rooms', (_req, res) => {
  res.json({
    ok: true,
    totalOnlinePlayers: roomManager.getTotalOnlinePlayers(),
    maxPlayersPerRoom: MAX_PLAYERS_PER_ROOM,
    rooms: roomManager.getPublicRoomSummaries(),
  });
});

// Validate / inspect a specific room code (used by ?room=ABCD invite links!)
app.get('/api/rooms/:code', (req, res) => {
  const room = roomManager.getRoom(req.params.code);
  if (!room) {
    res.status(404).json({
      ok: false,
      error: `Không tìm thấy phòng "${req.params.code.toUpperCase()}".`,
    });
    return;
  }
  res.json({
    ok: true,
    room: room.getSummary(),
  });
});

// Create a brand-new private room and return its code & share path
app.post('/api/rooms', (_req, res) => {
  const room = roomManager.createPrivateRoom();
  const summary = room.getSummary();
  res.status(201).json({
    ok: true,
    room: summary,
    sharePath: `/?room=${summary.roomCode}`,
  });
});

// Weekly / Monthly Neon PostgreSQL Leaderboard (Thief = Vua Đạo Chích | Guard = Khắc Tinh Của Trộm)
app.get('/api/leaderboard', async (req, res) => {
  try {
    const periodRaw = req.query.period === 'month' ? 'month' : 'week';
    const roleRaw: PlayerRole = req.query.role === 'guard' ? 'guard' : 'thief';
    const rows = await getLeaderboard(periodRaw as LeaderboardPeriod, roleRaw, 20);
    res.json({
      ok: true,
      period: periodRaw,
      role: roleRaw,
      dbReady: isDatabaseReady(),
      entries: rows,
    });
  } catch (err) {
    console.error('[Leaderboard] API error:', err);
    res.status(500).json({ ok: false, error: 'Không tải được bảng xếp hạng.' });
  }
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
