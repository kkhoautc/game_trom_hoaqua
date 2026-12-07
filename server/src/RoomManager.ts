import type { Server as SocketIOServer, Socket } from 'socket.io';
import { verifyJwtToken, type JwtPayload } from './auth';
import { GameRoom, MAX_PLAYERS_PER_ROOM, type RoomSummary } from './GameRoom';
import type { PlayerRole } from './profile';

const PRIVATE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const IDLE_ROOM_TTL_MS = 5 * 60 * 1000; // Dispose idle private & extra public rooms after 5 min
const MATCHMAKING_WAIT_SEC = 10; // Shared 10-second matchmaking window

interface QueuedMatchPlayer {
  socket: Socket;
  auth: JwtPayload;
  role: PlayerRole;
  characterModel?: string;
  joinedAt: number;
}

export class RoomManager {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly socketToRoom = new Map<string, GameRoom>();
  private readonly matchQueue = new Map<string, QueuedMatchPlayer>();
  private matchQueueDeadline = 0;
  private matchQueueLastSec = -1;
  private matchQueueTimer: NodeJS.Timeout | null = null;
  private readonly gcTimer: NodeJS.Timeout;

  constructor(private readonly io: SocketIOServer) {
    // Always keep default public room PUB-1 ready
    this.createRoomInternal('PUB-1', false);

    this.gcTimer = setInterval(() => {
      this.cleanupIdleRooms();
    }, 60_000);
    this.gcTimer.unref();

    this.io.on('connection', (socket) => {
      this.bindSocket(socket);
    });
  }

  private createRoomInternal(roomCode: string, isPrivate: boolean): GameRoom {
    const room = new GameRoom(this.io, roomCode, isPrivate);
    this.rooms.set(roomCode, room);
    return room;
  }

  public normalizeRoomCode(raw?: unknown): string {
    if (typeof raw !== 'string') return '';
    return raw
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')
      .slice(0, 12);
  }

  private generatePrivateCode(): string {
    for (let attempt = 0; attempt < 30; attempt++) {
      let code = '';
      for (let i = 0; i < 5; i++) {
        code += PRIVATE_CODE_ALPHABET[Math.floor(Math.random() * PRIVATE_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `R${Date.now().toString(36).slice(-5).toUpperCase()}`;
  }

  public createPrivateRoom(): GameRoom {
    const code = this.generatePrivateCode();
    return this.createRoomInternal(code, true);
  }

  public getRoom(codeRaw: string): GameRoom | undefined {
    const code = this.normalizeRoomCode(codeRaw);
    if (!code) return undefined;
    return this.rooms.get(code);
  }

  public getDefaultRoom(): GameRoom {
    return this.rooms.get('PUB-1') ?? this.createRoomInternal('PUB-1', false);
  }

  /**
   * Auto-match into the most active Public Room with available slots (< 15 humans).
   * If all public rooms are full, spins up PUB-2, PUB-3, ... automatically!
   */
  public findOrCreatePublicRoom(): GameRoom {
    let best: GameRoom | null = null;
    for (const room of this.rooms.values()) {
      if (room.isPrivate || room.isFull()) continue;
      if (!best || room.getPlayerCount() > best.getPlayerCount()) {
        best = room;
      }
    }
    if (best) return best;

    let idx = 1;
    while (this.rooms.has(`PUB-${idx}`)) idx++;
    return this.createRoomInternal(`PUB-${idx}`, false);
  }

  public getPublicRoomSummaries(): RoomSummary[] {
    const list: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (room.isPrivate) continue;
      list.push(room.getSummary());
    }
    list.sort((a, b) => {
      if (b.playerCount !== a.playerCount) return b.playerCount - a.playerCount;
      return a.roomCode.localeCompare(b.roomCode);
    });
    return list;
  }

  public getTotalOnlinePlayers(): number {
    let total = 0;
    for (const room of this.rooms.values()) {
      total += room.getPlayerCount();
    }
    return total;
  }

  private leaveCurrentRoom(socketId: string): void {
    const prev = this.socketToRoom.get(socketId);
    if (!prev) return;
    prev.removePlayer(socketId);
    this.socketToRoom.delete(socketId);
  }

  private getMatchmakingStatusPayload() {
    let guardCount = 0;
    let thiefCount = 0;
    const players: Array<{ username: string; role: PlayerRole }> = [];
    for (const q of this.matchQueue.values()) {
      if (q.role === 'guard') guardCount++;
      else thiefCount++;
      players.push({ username: q.auth.username, role: q.role });
    }
    const remainingSec = Math.max(
      0,
      Math.ceil((this.matchQueueDeadline - Date.now()) / 1000)
    );
    return {
      remainingSec,
      totalSec: MATCHMAKING_WAIT_SEC,
      queuedCount: this.matchQueue.size,
      guardCount,
      thiefCount,
      players,
    };
  }

  private broadcastMatchmakingStatus(): void {
    if (this.matchQueue.size === 0) return;
    const payload = this.getMatchmakingStatusPayload();
    for (const q of this.matchQueue.values()) {
      if (q.socket.connected) {
        q.socket.emit('matchmaking:status', payload);
      }
    }
  }

  private removeFromMatchQueue(socketId: string, notifyOthers = true): boolean {
    if (!this.matchQueue.delete(socketId)) return false;
    if (this.matchQueue.size === 0) {
      if (this.matchQueueTimer) {
        clearInterval(this.matchQueueTimer);
        this.matchQueueTimer = null;
      }
      this.matchQueueDeadline = 0;
      this.matchQueueLastSec = -1;
    } else if (notifyOthers) {
      this.broadcastMatchmakingStatus();
    }
    return true;
  }

  private allocateFreshPublicRoomForBatch(): GameRoom {
    // Reuse an existing EMPTY public room (reset cleanly to 10:00) or spin up PUB-2, PUB-3...
    for (const room of this.rooms.values()) {
      if (!room.isPrivate && room.getPlayerCount() === 0) {
        room.resetForFreshMatch();
        return room;
      }
    }
    let idx = 1;
    while (this.rooms.has(`PUB-${idx}`)) idx++;
    return this.createRoomInternal(`PUB-${idx}`, false);
  }

  private async launchMatchedBatch(): Promise<void> {
    if (this.matchQueueTimer) {
      clearInterval(this.matchQueueTimer);
      this.matchQueueTimer = null;
    }
    this.matchQueueDeadline = 0;
    this.matchQueueLastSec = -1;

    const batch = Array.from(this.matchQueue.values()).filter((q) => q.socket.connected);
    this.matchQueue.clear();
    if (batch.length === 0) return;

    const targetRoom = this.allocateFreshPublicRoomForBatch();
    console.log(
      `[RoomManager] 🎯 Ghép trận hoàn tất (${batch.length} người chơi) -> Phòng ${targetRoom.roomCode} (07:00 mới)`
    );

    for (const q of batch) {
      if (!q.socket.connected) continue;
      try {
        this.leaveCurrentRoom(q.socket.id);
        if (!q.auth.isGuest) {
          for (const r of this.rooms.values()) {
            r.kickDuplicateUser(q.auth.userId, q.socket.id);
          }
        }
        const joined = await targetRoom.addPlayer(
          q.socket,
          q.auth,
          q.role,
          q.characterModel
        );
        if (joined) {
          this.socketToRoom.set(q.socket.id, targetRoom);
        }
      } catch (err) {
        q.socket.emit('join_error', {
          error:
            err instanceof Error
              ? err.message
              : 'Không thể ghép vào phòng chơi online.',
        });
      }
    }
  }

  private ensureMatchQueueTicker(): void {
    if (this.matchQueueTimer) return;
    this.matchQueueTimer = setInterval(() => {
      // Prune disconnected sockets first
      for (const [sid, q] of this.matchQueue.entries()) {
        if (!q.socket.connected) {
          this.matchQueue.delete(sid);
        }
      }
      if (this.matchQueue.size === 0) {
        if (this.matchQueueTimer) {
          clearInterval(this.matchQueueTimer);
          this.matchQueueTimer = null;
        }
        this.matchQueueDeadline = 0;
        this.matchQueueLastSec = -1;
        return;
      }

      const remSec = Math.max(0, Math.ceil((this.matchQueueDeadline - Date.now()) / 1000));
      if (Date.now() >= this.matchQueueDeadline || this.matchQueue.size >= MAX_PLAYERS_PER_ROOM) {
        void this.launchMatchedBatch();
        return;
      }

      if (remSec !== this.matchQueueLastSec) {
        this.matchQueueLastSec = remSec;
        this.broadcastMatchmakingStatus();
      }
    }, 250);
  }

  private bindSocket(socket: Socket): void {
    console.log(`[Socket.IO] Connected: ${socket.id}`);

    // 10-second shared Multiplayer Matchmaking Queue (players queuing together enter the SAME fresh 10:00 room!)
    socket.on(
      'matchmaking:join',
      (
        payload:
          | {
              token?: string;
              role?: PlayerRole;
              characterModel?: string;
            }
          | undefined
      ) => {
        try {
          const token = payload?.token;
          const role = payload?.role;
          if (!token || (role !== 'thief' && role !== 'guard')) {
            socket.emit('join_error', {
              error: 'Thiếu token xác thực hoặc phe không hợp lệ.',
            });
            return;
          }

          const auth = verifyJwtToken(token);
          this.leaveCurrentRoom(socket.id);
          this.removeFromMatchQueue(socket.id, false);

          // Prevent same registered account queuing twice in two tabs
          if (!auth.isGuest) {
            for (const [sid, existing] of this.matchQueue.entries()) {
              if (existing.auth.userId === auth.userId && sid !== socket.id) {
                existing.socket.emit('matchmaking:cancelled', {
                  reason: 'Tài khoản của bạn vừa tìm trận ở một tab khác.',
                });
                this.matchQueue.delete(sid);
              }
            }
          }

          const wasEmpty = this.matchQueue.size === 0;
          this.matchQueue.set(socket.id, {
            socket,
            auth,
            role,
            characterModel: payload?.characterModel,
            joinedAt: Date.now(),
          });

          if (wasEmpty) {
            this.matchQueueDeadline = Date.now() + MATCHMAKING_WAIT_SEC * 1000;
            this.matchQueueLastSec = MATCHMAKING_WAIT_SEC;
            this.ensureMatchQueueTicker();
          }

          console.log(
            `[Matchmaking] + ${auth.username} (${role}) | Hàng chờ: ${this.matchQueue.size}/${MAX_PLAYERS_PER_ROOM} (còn ${Math.max(0, Math.ceil((this.matchQueueDeadline - Date.now()) / 1000))}s)`
          );

          this.broadcastMatchmakingStatus();

          if (this.matchQueue.size >= MAX_PLAYERS_PER_ROOM) {
            void this.launchMatchedBatch();
          }
        } catch (err) {
          socket.emit('join_error', {
            error:
              err instanceof Error
                ? err.message
                : 'Không thể bắt đầu tìm ghép trận.',
          });
        }
      }
    );

    socket.on('matchmaking:cancel', () => {
      const removed = this.removeFromMatchQueue(socket.id, true);
      if (removed) {
        socket.emit('matchmaking:cancelled', { reason: 'Đã hủy tìm trận.' });
      }
    });

    socket.on(
      'join_game',
      async (
        payload:
          | {
              token?: string;
              role?: PlayerRole;
              characterModel?: string;
              roomCode?: string;
              createPrivate?: boolean;
            }
          | undefined
      ) => {
        try {
          const token = payload?.token;
          const role = payload?.role;
          if (!token || (role !== 'thief' && role !== 'guard')) {
            socket.emit('join_error', {
              error: 'Thiếu token xác thực hoặc phe không hợp lệ.',
            });
            return;
          }

          const auth = verifyJwtToken(token);

          // Leave any prior room or matchmaking queue cleanly before joining target room
          this.removeFromMatchQueue(socket.id, true);
          this.leaveCurrentRoom(socket.id);

          // Ensure registered accounts only occupy 1 room/tab across the entire server
          if (!auth.isGuest) {
            for (const r of this.rooms.values()) {
              r.kickDuplicateUser(auth.userId, socket.id);
            }
          }

          let targetRoom: GameRoom | undefined;
          const requestedCode = this.normalizeRoomCode(payload?.roomCode);

          if (payload?.createPrivate) {
            targetRoom = this.createPrivateRoom();
          } else if (requestedCode) {
            targetRoom = this.rooms.get(requestedCode);
            if (!targetRoom) {
              socket.emit('join_error', {
                error: `Không tìm thấy phòng "${requestedCode}" (mã sai hoặc phòng đã đóng).`,
              });
              return;
            }
            if (targetRoom.isFull()) {
              socket.emit('join_error', {
                error: `Phòng "${requestedCode}" đã đầy (${MAX_PLAYERS_PER_ROOM}/${MAX_PLAYERS_PER_ROOM} người chơi)!`,
              });
              return;
            }
          } else {
            targetRoom = this.findOrCreatePublicRoom();
          }

          const joined = await targetRoom.addPlayer(
            socket,
            auth,
            role,
            payload?.characterModel
          );
          if (joined) {
            this.socketToRoom.set(socket.id, targetRoom);
          }
        } catch (err) {
          socket.emit('join_error', {
            error:
              err instanceof Error
                ? err.message
                : 'Không thể tham gia phòng chơi online.',
          });
        }
      }
    );

    // Seamless in-match Guest -> Permanent Account upgrade!
    socket.on(
      'auth:upgrade',
      (
        payload: { token?: string } | undefined,
        ack?: (res: { ok: boolean; error?: string }) => void
      ) => {
        try {
          if (!payload?.token) {
            ack?.({ ok: false, error: 'Thiếu token mới.' });
            return;
          }
          const auth = verifyJwtToken(payload.token);
          const room = this.socketToRoom.get(socket.id);
          if (room) {
            room.upgradePlayerSession(socket.id, auth.userId, auth.username);
          }
          ack?.({ ok: true });
        } catch {
          ack?.({ ok: false, error: 'Token không hợp lệ.' });
        }
      }
    );

    socket.on('player:state', (raw) => {
      this.socketToRoom.get(socket.id)?.handlePlayerState(socket.id, raw);
    });

    socket.on('dog:sync', (raw) => {
      this.socketToRoom.get(socket.id)?.handleDogSync(socket.id, raw);
    });

    socket.on('dog:bark', (payload) => {
      this.socketToRoom.get(socket.id)?.handleDogBark(socket, payload);
    });

    socket.on('combat:dog_bite', (payload) => {
      this.socketToRoom.get(socket.id)?.handleDogBite(socket.id, payload);
    });

    socket.on('crop:harvest', (payload) => {
      this.socketToRoom.get(socket.id)?.handleCropHarvest(socket, payload);
    });

    socket.on('combat:shoot', (payload) => {
      this.socketToRoom.get(socket.id)?.handleCombatShoot(socket, payload);
    });

    socket.on('combat:reload', () => {
      this.socketToRoom.get(socket.id)?.handleCombatReload(socket.id);
    });

    socket.on('combat:melee', (payload) => {
      this.socketToRoom.get(socket.id)?.handleCombatMelee(socket.id, payload);
    });

    socket.on('shop:thief_sell', (payload, ack) => {
      const room = this.socketToRoom.get(socket.id);
      if (!room) {
        ack?.({ ok: false, error: 'Bạn chưa ở trong phòng chơi.' });
        return;
      }
      void room.handleThiefSell(socket.id, payload, ack);
    });

    socket.on('shop:thief_buy_tool', (payload, ack) => {
      const room = this.socketToRoom.get(socket.id);
      if (!room) {
        ack?.({ ok: false, error: 'Bạn chưa ở trong phòng chơi.' });
        return;
      }
      void room.handleThiefBuyTool(socket.id, payload, ack);
    });

    socket.on('shop:thief_buy_upgrade', (payload, ack) => {
      const room = this.socketToRoom.get(socket.id);
      if (!room) {
        ack?.({ ok: false, error: 'Bạn chưa ở trong phòng chơi.' });
        return;
      }
      void room.handleThiefBuyUpgrade(socket.id, payload, ack);
    });

    socket.on('shop:thief_equip', (payload) => {
      this.socketToRoom.get(socket.id)?.handleThiefEquip(socket.id, payload);
    });

    socket.on('shop:guard_buy', (payload, ack) => {
      const room = this.socketToRoom.get(socket.id);
      if (!room) {
        ack?.({ ok: false, error: 'Bạn chưa ở trong phòng chơi.' });
        return;
      }
      void room.handleGuardBuy(socket.id, payload, ack);
    });

    // Phase B: Golden Durian claim, Tactical Gadgets & Quick-Chat Emotes
    socket.on('event:claim_golden_durian', (ack) => {
      const room = this.socketToRoom.get(socket.id);
      if (!room) {
        ack?.({ ok: false, error: 'Bạn chưa ở trong phòng chơi.' });
        return;
      }
      void room.handleClaimGoldenDurian(socket.id, ack);
    });

    socket.on('tactical:use', (payload, ack) => {
      const room = this.socketToRoom.get(socket.id);
      if (!room) {
        ack?.({ ok: false, error: 'Bạn chưa ở trong phòng chơi.' });
        return;
      }
      room.handleTacticalUse(socket, payload, ack);
    });

    socket.on('chat:emote', (payload) => {
      this.socketToRoom.get(socket.id)?.handleEmote(socket, payload);
    });

    socket.on('leave_game', () => {
      this.removeFromMatchQueue(socket.id, true);
      this.leaveCurrentRoom(socket.id);
    });

    socket.on('disconnect', () => {
      this.removeFromMatchQueue(socket.id, true);
      this.leaveCurrentRoom(socket.id);
      console.log(`[Socket.IO] Disconnected: ${socket.id}`);
    });
  }

  private cleanupIdleRooms(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      if (code === 'PUB-1') continue; // Always keep primary public room
      if (room.getPlayerCount() === 0 && now - room.lastActiveAt > IDLE_ROOM_TTL_MS) {
        room.dispose();
        this.rooms.delete(code);
        console.log(`[RoomManager] 🧹 Đã dọn phòng trống quá hạn: ${code}`);
      }
    }
  }

  public dispose(): void {
    clearInterval(this.gcTimer);
    if (this.matchQueueTimer) {
      clearInterval(this.matchQueueTimer);
      this.matchQueueTimer = null;
    }
    this.matchQueue.clear();
    for (const room of this.rooms.values()) {
      room.dispose();
    }
    this.rooms.clear();
    this.socketToRoom.clear();
  }
}
