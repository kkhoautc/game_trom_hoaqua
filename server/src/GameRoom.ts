import type { Server as SocketIOServer, Socket } from 'socket.io';
import { verifyJwtToken } from './auth';
import {
  BotEngine,
  type HumanActorView,
  type RoomBotsSnapshot,
  type RoomRoster,
} from './BotEngine';
import { isDatabaseReady } from './db';
import {
  applyGuardShopPurchase,
  applyThiefBuyTool,
  applyThiefBuyUpgrade,
  CROP_SELL_PRICES,
  ensureBothProfiles,
  getGuardDogStats,
  getGuardGunStats,
  getThiefBackpackCapacity,
  getThiefDamageMultiplier,
  savePlayerProfile,
  type CropInventory,
  type CropType,
  type GuardProfile,
  type GuardShopItemKey,
  type PlayerRole,
  type ThiefProfile,
  type ThiefToolKey,
  type ThiefUpgradeKey,
} from './profile';
import { WorldSim } from './WorldSim';

export interface PlayerSyncState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  isMoving: boolean;
  isSprinting: boolean;
  isGrounded: boolean;
  isFlashlightOn: boolean;
  flashlightRange: number;
  flashlightHalfAngle: number;
  isHiddenInBush: boolean;
  isHarvesting: boolean;
  harvestNoiseRadius: number;
  equippedWeapon: 'none' | 'knife' | 'stick';
  isAttacking: boolean;
  isStunned: boolean;
  hp: number;
  maxHp: number;
}

export interface SerializedPlayerDog {
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: 'FOLLOW' | 'CHASE' | 'STUNNED' | 'RETURN';
  isJumping: boolean;
  level: number;
  stunRemaining: number;
}

export interface SerializedRoomPlayer {
  socketId: string;
  userId: number;
  username: string;
  role: PlayerRole;
  characterModel: string;
  state: PlayerSyncState;
  dog?: SerializedPlayerDog;
}

interface RoomPlayer {
  socketId: string;
  socket: Socket;
  userId: number;
  username: string;
  role: PlayerRole;
  characterModel: string;
  thiefProfile: ThiefProfile;
  guardProfile: GuardProfile;
  thiefInventory: CropInventory;
  state: PlayerSyncState;
  dogState: SerializedPlayerDog | null;

  lastStateAt: number;
  lastShootAt: number;
  lastMeleeAt: number;
  lastDogBiteAt: number;
  lastPvpHitAt: number;
  stunnedUntil: number;
  dogStunnedUntil: number;
  respawnShieldUntil: number;
  patrolMoveSeconds: number;
}

interface ServerBullet {
  shooterSocketId: string | null; // null if fired by a Bot Guard
  shooterName: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rawDamage: number;
  age: number;
  maxAge: number;
}

interface HarvestedCropEntry {
  cropId: string;
  respawnAt: number;
  timer: NodeJS.Timeout;
}

const ROOM_NAME = 'main_farm';
const CROP_RESPAWN_MS = 20_000;
const GUARD_PATROL_SALARY_INTERVAL_SEC = 25;
const GUARD_PATROL_SALARY_AMOUNT = 10;
const GUARD_HIT_REWARD = 15;
const GUARD_KILL_BASE_REWARD = 80;
const GUARD_MELEE_STUN_SEC = 3.5;
const TICK_MS = 50; // 20Hz authoritative physics/AI tick
const BOT_BROADCAST_SEC = 0.08; // 12.5Hz bot sync packet (within 10-15Hz target!)

function finiteOr(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function isCropType(v: unknown): v is CropType {
  return v === 'corn' || v === 'sugarcane' || v === 'durian';
}

function sanitizeCharacterModel(raw: unknown, role: PlayerRole): string {
  const fallback = role === 'guard' ? 'BlueSoldier_Male.gltf' : 'Casual_Male.gltf';
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 64) return fallback;
  if (!/^[A-Za-z0-9_.-]+\.(gltf|glb)$/i.test(cleaned)) return fallback;
  return cleaned;
}

export class GameRoom {
  public readonly mapSeed: number;
  private readonly worldSim: WorldSim;
  private readonly botEngine: BotEngine;
  private readonly players = new Map<string, RoomPlayer>();
  private readonly harvestedCrops = new Map<string, HarvestedCropEntry>();
  private readonly bullets: ServerBullet[] = [];
  private readonly syncTimer: NodeJS.Timeout;
  private botBroadcastAccum = 0;

  constructor(private readonly io: SocketIOServer, customSeed?: number) {
    this.mapSeed =
      customSeed ?? Math.floor(Math.random() * 1_900_000_000) + 100_000;
    this.worldSim = new WorldSim(this.mapSeed);

    this.botEngine = new BotEngine(this.worldSim, {
      isCropHarvested: (cropId) => this.harvestedCrops.has(cropId),
      onBotHarvestCrop: (cropId, _cropType, botName) => {
        this.markCropHarvested(cropId, 'bot', botName, null);
      },
      onBotGuardShoot: (botId, origin, dir, speed) => {
        this.bullets.push({
          shooterSocketId: null,
          shooterName: 'Bảo Vệ Bò AI',
          x: origin.x,
          y: origin.y,
          z: origin.z,
          vx: dir.x * speed,
          vy: dir.y * speed,
          vz: dir.z * speed,
          rawDamage: 20,
          age: 0,
          maxAge: 1.5,
        });
        this.io.to(ROOM_NAME).emit('combat:shot', {
          shooterId: botId,
          shooterName: 'Bảo Vệ Bò AI',
          origin,
          dir,
          speed,
        });
      },
      onBotWolfBark: (x, z, inBush) => {
        this.io.to(ROOM_NAME).emit('dog:bark', {
          ownerSocketId: 'bot_wolf',
          ownerName: 'Sói Bảo Vệ',
          x,
          z,
          inBush,
        });
      },
      onBotWolfBiteHuman: (_wolfId, targetSocketId, rawDamage) => {
        const victim = this.players.get(targetSocketId);
        if (victim) {
          void this.applyBotDamageToHumanThief(victim, rawDamage, 'dog', 'Sói Bảo Vệ', Date.now());
        }
      },
      onBotGuardAlertHuman: (botId, targetSocketId, reason) => {
        const victim = this.players.get(targetSocketId);
        if (victim) {
          victim.socket.emit('bot:alert', { botId, reason });
        }
      },
    });

    console.log(
      `[GameRoom] 🗺️  Phòng chung mapSeed=${this.mapSeed} | Roster mặc định: 10 Bảo Vệ (Cow+4 Wolf) / 5 Trộm Bot`
    );

    this.syncTimer = setInterval(() => {
      this.stepTick(TICK_MS / 1000);
    }, TICK_MS);

    this.io.on('connection', (socket) => {
      this.handleConnection(socket);
    });
  }

  public getRoster(): RoomRoster {
    return this.botEngine.getRoster();
  }

  private getGuardOnlineCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (p.role === 'guard') count++;
    }
    return count;
  }

  private getThiefOnlineCount(): number {
    let count = 0;
    for (const p of this.players.values()) {
      if (p.role === 'thief') count++;
    }
    return count;
  }

  private buildHumanActorViews(now: number): HumanActorView[] {
    const views: HumanActorView[] = [];
    for (const p of this.players.values()) {
      views.push({
        socketId: p.socketId,
        username: p.username,
        role: p.role,
        x: p.state.x,
        y: p.state.y,
        z: p.state.z,
        yaw: p.state.yaw,
        isFlashlightOn: p.state.isFlashlightOn,
        flashlightRange: p.state.flashlightRange,
        flashlightHalfAngle: p.state.flashlightHalfAngle,
        isHiddenInBush: p.state.isHiddenInBush,
        isHarvesting: p.state.isHarvesting,
        harvestNoiseRadius: p.state.harvestNoiseRadius,
        hp: p.state.hp,
        isStunned: now < p.stunnedUntil,
        respawnShieldActive: now < p.respawnShieldUntil,
      });
    }
    return views;
  }

  private rebalanceBots(now = Date.now()): RoomRoster {
    const humanGuards = this.getGuardOnlineCount();
    const humanThieves = this.getThiefOnlineCount();
    return this.botEngine.rebalance(
      humanGuards,
      humanThieves,
      this.buildHumanActorViews(now)
    );
  }

  private markCropHarvested(
    cropId: string,
    bySocketId: string,
    byUsername: string,
    excludeSocket: Socket | null
  ): void {
    if (this.harvestedCrops.has(cropId)) return;

    const respawnAt = Date.now() + CROP_RESPAWN_MS;
    const timer = setTimeout(() => {
      this.harvestedCrops.delete(cropId);
      this.io.to(ROOM_NAME).emit('crop:respawn', { cropId });
    }, CROP_RESPAWN_MS);

    this.harvestedCrops.set(cropId, { cropId, respawnAt, timer });

    const payload = {
      cropId,
      bySocketId,
      byUsername,
      remainingSec: CROP_RESPAWN_MS / 1000,
    };
    if (excludeSocket) {
      excludeSocket.to(ROOM_NAME).emit('crop:harvested', payload);
    } else {
      this.io.to(ROOM_NAME).emit('crop:harvested', payload);
    }
  }

  private getInventoryUsed(inv: CropInventory): number {
    return inv.corn + inv.sugarcane + inv.durian;
  }

  private computeHalfDrop(inv: CropInventory): {
    dropped: CropInventory;
    totalDropped: number;
    droppedValue: number;
  } {
    const totalBefore = this.getInventoryUsed(inv);
    const dropped: CropInventory = { corn: 0, sugarcane: 0, durian: 0 };
    let totalDropped = 0;

    if (totalBefore > 0) {
      const targetDrop = Math.ceil(totalBefore * 0.5);
      const order: CropType[] = ['durian', 'sugarcane', 'corn'];
      for (const t of order) {
        const d = Math.floor(inv[t] * 0.5);
        dropped[t] = d;
        inv[t] -= d;
        totalDropped += d;
      }
      while (totalDropped < targetDrop) {
        let progressed = false;
        for (const t of order) {
          if (inv[t] > 0 && totalDropped < targetDrop) {
            inv[t] -= 1;
            dropped[t] += 1;
            totalDropped += 1;
            progressed = true;
          }
        }
        if (!progressed) break;
      }
    }

    const droppedValue =
      dropped.corn * CROP_SELL_PRICES.corn +
      dropped.sugarcane * CROP_SELL_PRICES.sugarcane +
      dropped.durian * CROP_SELL_PRICES.durian;

    return { dropped, totalDropped, droppedValue };
  }

  private serializePlayer(p: RoomPlayer, now: number): SerializedRoomPlayer {
    const stunned = now < p.stunnedUntil;
    p.state.isStunned = stunned;

    let dog: SerializedPlayerDog | undefined;
    if (p.role === 'guard' && p.guardProfile.upgrades.hasDog && p.dogState) {
      const dogStunRem = Math.max(0, (p.dogStunnedUntil - now) / 1000);
      dog = {
        ...p.dogState,
        level: p.guardProfile.upgrades.dogLevel,
        state: dogStunRem > 0 ? 'STUNNED' : p.dogState.state,
        stunRemaining: Number(dogStunRem.toFixed(2)),
      };
    }

    return {
      socketId: p.socketId,
      userId: p.userId,
      username: p.username,
      role: p.role,
      characterModel: p.characterModel,
      state: p.state,
      dog,
    };
  }

  private getHarvestedCropList(): Array<{ cropId: string; remainingSec: number }> {
    const now = Date.now();
    const list: Array<{ cropId: string; remainingSec: number }> = [];
    for (const entry of this.harvestedCrops.values()) {
      const rem = (entry.respawnAt - now) / 1000;
      if (rem > 0.1) {
        list.push({ cropId: entry.cropId, remainingSec: Number(rem.toFixed(2)) });
      }
    }
    return list;
  }

  private stepTick(dt: number): void {
    if (this.players.size === 0) return; // Zero CPU idle cost on Render when room is empty!
    const now = Date.now();
    const humans = this.buildHumanActorViews(now);

    this.botEngine.step(dt, humans);
    this.stepServerBullets(dt, now);
    this.broadcastRoomPlayers(now);

    this.botBroadcastAccum += dt;
    if (this.botBroadcastAccum >= BOT_BROADCAST_SEC) {
      this.botBroadcastAccum = 0;
      const botsSnapshot: RoomBotsSnapshot = this.botEngine.getSnapshot();
      this.io.to(ROOM_NAME).emit('room:bots', botsSnapshot);
    }
  }

  private stepServerBullets(dt: number, now: number): void {
    if (this.bullets.length === 0) return;

    const hitRadiusSq = 0.9 * 0.9;
    const subSteps = 2;
    const subDt = dt / subSteps;

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.bullets.splice(i, 1);
        continue;
      }

      let hitHuman: RoomPlayer | null = null;
      let hitBotThiefId: string | null = null;
      let stopped = false;

      for (let s = 0; s < subSteps; s++) {
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;
        b.z += b.vz * subDt;

        if (b.y < 0.05 || Math.abs(b.x) > 79 || Math.abs(b.z) > 79) {
          stopped = true;
          break;
        }

        // Stop bullets entering the Buyer Safe Zone sanctuary
        if (this.worldSim.isInSafeZone(b.x, b.z)) {
          stopped = true;
          break;
        }

        // 1. Check Human Thieves
        for (const candidate of this.players.values()) {
          if (candidate.role !== 'thief') continue;
          if (candidate.socketId === b.shooterSocketId) continue;
          if (now < candidate.respawnShieldUntil) continue;

          const dx = b.x - candidate.state.x;
          const dz = b.z - candidate.state.z;
          const dy = b.y - (candidate.state.y + 1.0);
          if (dx * dx + dz * dz <= hitRadiusSq && Math.abs(dy) <= 1.25) {
            hitHuman = candidate;
            break;
          }
        }
        if (hitHuman) break;

        // 2. Check Bot Thieves ([BOT] Trộm #1..5)
        const botHit = this.botEngine.findThiefBotAtBullet(b.x, b.y, b.z);
        if (botHit) {
          hitBotThiefId = botHit.id;
          break;
        }
      }

      if (hitHuman) {
        this.bullets.splice(i, 1);
        if (b.shooterSocketId) {
          const shooter = this.players.get(b.shooterSocketId);
          if (shooter) {
            void this.applyPvpDamageToThief(shooter, hitHuman, b.rawDamage, 'gun', now);
          }
        } else {
          void this.applyBotDamageToHumanThief(hitHuman, b.rawDamage, 'gun', b.shooterName, now);
        }
      } else if (hitBotThiefId) {
        this.bullets.splice(i, 1);
        if (b.shooterSocketId) {
          const shooter = this.players.get(b.shooterSocketId);
          if (shooter) {
            void this.applyGuardHitOnThiefBot(
              shooter,
              hitBotThiefId,
              b.rawDamage,
              'gun',
              shooter.state.x,
              shooter.state.z
            );
          }
        } else {
          this.botEngine.applyDamageToThiefBot(hitBotThiefId, b.rawDamage, b.x, b.z);
        }
      } else if (stopped) {
        this.bullets.splice(i, 1);
      }
    }
  }

  private async applyBotDamageToHumanThief(
    thief: RoomPlayer,
    rawDamage: number,
    source: 'gun' | 'dog',
    attackerName: string,
    now: number
  ): Promise<void> {
    if (thief.role !== 'thief' || now < thief.respawnShieldUntil) return;
    if (this.worldSim.isInSafeZone(thief.state.x, thief.state.z)) return;

    const armorMult = getThiefDamageMultiplier(thief.thiefProfile.upgrades.armorLevel);
    const appliedDamage = Math.max(1, Math.round(rawDamage * armorMult));

    thief.lastPvpHitAt = now;
    thief.state.hp = Math.max(0, thief.state.hp - appliedDamage);

    const killed = thief.state.hp <= 0;
    let dropped: CropInventory = { corn: 0, sugarcane: 0, durian: 0 };
    let totalDropped = 0;
    let droppedValue = 0;

    if (killed) {
      const dropRes = this.computeHalfDrop(thief.thiefInventory);
      dropped = dropRes.dropped;
      totalDropped = dropRes.totalDropped;
      droppedValue = dropRes.droppedValue;

      thief.thiefProfile.stats.timesCaught += 1;
      thief.state.hp = thief.state.maxHp;
      thief.respawnShieldUntil = now + 3000;

      void savePlayerProfile(
        thief.userId,
        'thief',
        thief.thiefProfile.money,
        thief.thiefProfile.upgrades,
        thief.thiefProfile.stats
      ).catch(() => {});
    }

    thief.socket.emit('pvp:hit', {
      source,
      attackerSocketId: 'bot_guard',
      attackerName,
      victimSocketId: thief.socketId,
      victimName: thief.username,
      appliedDamage,
      remainingHp: thief.state.hp,
      killed,
      hitReward: 0,
      killBonus: 0,
      totalGuardReward: 0,
      dropped,
      totalDropped,
      droppedValue,
      remainingInventory: { ...thief.thiefInventory },
      guardProfile: thief.guardProfile,
    });
  }

  private async applyGuardHitOnThiefBot(
    guard: RoomPlayer,
    botId: string,
    rawDamage: number,
    source: 'gun' | 'dog',
    attackerX: number,
    attackerZ: number
  ): Promise<void> {
    if (guard.role !== 'guard') return;
    const res = this.botEngine.applyDamageToThiefBot(botId, rawDamage, attackerX, attackerZ);
    if (!res) return;

    guard.guardProfile.money += GUARD_HIT_REWARD;
    guard.guardProfile.stats.hitsLanded += 1;
    guard.guardProfile.stats.totalEarned += GUARD_HIT_REWARD;

    let killBonus = 0;
    if (res.killed) {
      killBonus = GUARD_KILL_BASE_REWARD + res.droppedValue;
      guard.guardProfile.money += killBonus;
      guard.guardProfile.stats.thievesCaught += 1;
      guard.guardProfile.stats.totalEarned += killBonus;
    }

    guard.socket.emit('pvp:hit', {
      source,
      attackerSocketId: guard.socketId,
      attackerName: guard.username,
      victimSocketId: botId,
      victimName: res.botName,
      appliedDamage: res.appliedDamage,
      remainingHp: res.remainingHp,
      killed: res.killed,
      hitReward: GUARD_HIT_REWARD,
      killBonus,
      totalGuardReward: GUARD_HIT_REWARD + killBonus,
      dropped: res.dropped,
      totalDropped: res.totalDropped,
      droppedValue: res.droppedValue,
      remainingInventory: { corn: 0, sugarcane: 0, durian: 0 },
      guardProfile: guard.guardProfile,
    });

    if (res.killed) {
      this.io.to(ROOM_NAME).emit('pvp:kill', {
        guardName: guard.username,
        thiefName: res.botName,
        source,
        totalReward: GUARD_HIT_REWARD + killBonus,
        droppedValue: res.droppedValue,
      });
    }

    try {
      await savePlayerProfile(
        guard.userId,
        'guard',
        guard.guardProfile.money,
        guard.guardProfile.upgrades,
        guard.guardProfile.stats
      );
    } catch (err) {
      console.error('[GameRoom] Failed saving Guard Bot-Thief bounty to Neon DB:', err);
    }
  }

  private async applyPvpDamageToThief(
    guard: RoomPlayer,
    thief: RoomPlayer,
    rawDamage: number,
    source: 'gun' | 'dog',
    now: number
  ): Promise<void> {
    if (thief.role !== 'thief' || guard.role !== 'guard') return;
    if (now < thief.respawnShieldUntil) return;

    const armorMult = getThiefDamageMultiplier(thief.thiefProfile.upgrades.armorLevel);
    const appliedDamage = Math.max(1, Math.round(rawDamage * armorMult));

    thief.lastPvpHitAt = now;
    thief.state.hp = Math.max(0, thief.state.hp - appliedDamage);

    guard.guardProfile.money += GUARD_HIT_REWARD;
    guard.guardProfile.stats.hitsLanded += 1;
    guard.guardProfile.stats.totalEarned += GUARD_HIT_REWARD;

    const killed = thief.state.hp <= 0;
    let killBonus = 0;
    let dropped: CropInventory = { corn: 0, sugarcane: 0, durian: 0 };
    let totalDropped = 0;
    let droppedValue = 0;

    if (killed) {
      const dropRes = this.computeHalfDrop(thief.thiefInventory);
      dropped = dropRes.dropped;
      totalDropped = dropRes.totalDropped;
      droppedValue = dropRes.droppedValue;

      killBonus = GUARD_KILL_BASE_REWARD + droppedValue;
      guard.guardProfile.money += killBonus;
      guard.guardProfile.stats.thievesCaught += 1;
      guard.guardProfile.stats.totalEarned += killBonus;

      thief.thiefProfile.stats.timesCaught += 1;
      thief.state.hp = thief.state.maxHp;
      thief.respawnShieldUntil = now + 3000;
    }

    const hitPayload = {
      source,
      attackerSocketId: guard.socketId,
      attackerName: guard.username,
      victimSocketId: thief.socketId,
      victimName: thief.username,
      appliedDamage,
      remainingHp: thief.state.hp,
      killed,
      hitReward: GUARD_HIT_REWARD,
      killBonus,
      totalGuardReward: GUARD_HIT_REWARD + killBonus,
      dropped,
      totalDropped,
      droppedValue,
      remainingInventory: { ...thief.thiefInventory },
      guardProfile: guard.guardProfile,
    };

    thief.socket.emit('pvp:hit', hitPayload);
    guard.socket.emit('pvp:hit', hitPayload);

    if (killed) {
      this.io.to(ROOM_NAME).emit('pvp:kill', {
        guardName: guard.username,
        thiefName: thief.username,
        source,
        totalReward: GUARD_HIT_REWARD + killBonus,
        droppedValue,
      });
    }

    try {
      await savePlayerProfile(
        guard.userId,
        'guard',
        guard.guardProfile.money,
        guard.guardProfile.upgrades,
        guard.guardProfile.stats
      );
      if (killed) {
        await savePlayerProfile(
          thief.userId,
          'thief',
          thief.thiefProfile.money,
          thief.thiefProfile.upgrades,
          thief.thiefProfile.stats
        );
      }
    } catch (err) {
      console.error('[GameRoom] Failed persisting PvP reward to Neon DB:', err);
    }
  }

  private broadcastRoomPlayers(now: number): void {
    if (this.players.size < 2) return;
    const snapshots: SerializedRoomPlayer[] = [];
    for (const p of this.players.values()) {
      snapshots.push(this.serializePlayer(p, now));
    }
    this.io.to(ROOM_NAME).emit('room:players', snapshots);
  }

  private handleConnection(socket: Socket): void {
    console.log(`[Socket.IO] Connected: ${socket.id}`);

    socket.on(
      'join_game',
      async (
        payload: { token?: string; role?: PlayerRole; characterModel?: string } | undefined
      ) => {
        try {
          if (!isDatabaseReady()) {
            socket.emit('join_error', {
              error: 'Database chưa sẵn sàng trên server.',
            });
            return;
          }

          const token = payload?.token;
          const role = payload?.role;
          if (!token || (role !== 'thief' && role !== 'guard')) {
            socket.emit('join_error', {
              error: 'Thiếu token xác thực hoặc phe không hợp lệ.',
            });
            return;
          }

          const auth = verifyJwtToken(token);
          const profiles = await ensureBothProfiles(auth.userId);

          for (const [oldId, existing] of this.players.entries()) {
            if (existing.userId === auth.userId && oldId !== socket.id) {
              existing.socket.emit('session:replaced', {
                reason: 'Tài khoản của bạn đã đăng nhập ở một tab/thiết bị khác.',
              });
              this.removePlayer(oldId);
              existing.socket.leave(ROOM_NAME);
            }
          }

          const flashLvl = profiles.guard.upgrades.flashlightLevel;
          const initialRange = role === 'guard' ? 36 + flashLvl * 8 : 36;
          const initialHalfDeg = role === 'guard' ? 22 + flashLvl * 2 : 22;
          const now = Date.now();

          const initialDog: SerializedPlayerDog | null =
            role === 'guard' && profiles.guard.upgrades.hasDog
              ? {
                  x: 1.4,
                  y: 0,
                  z: -0.5,
                  yaw: 0,
                  state: 'FOLLOW',
                  isJumping: false,
                  level: profiles.guard.upgrades.dogLevel,
                  stunRemaining: 0,
                }
              : null;

          const characterModel = sanitizeCharacterModel(payload?.characterModel, role);

          const roomPlayer: RoomPlayer = {
            socketId: socket.id,
            socket,
            userId: auth.userId,
            username: auth.username,
            role,
            characterModel,
            thiefProfile: profiles.thief,
            guardProfile: profiles.guard,
            thiefInventory: { corn: 0, sugarcane: 0, durian: 0 },
            state: {
              x: 0,
              y: 0,
              z: 0,
              yaw: 0,
              isMoving: false,
              isSprinting: false,
              isGrounded: true,
              isFlashlightOn: true,
              flashlightRange: initialRange,
              flashlightHalfAngle: (initialHalfDeg * Math.PI) / 180,
              isHiddenInBush: false,
              isHarvesting: false,
              harvestNoiseRadius: 12,
              equippedWeapon:
                role === 'thief' ? profiles.thief.upgrades.equippedWeapon : 'none',
              isAttacking: false,
              isStunned: false,
              hp: 100,
              maxHp: 100,
            },
            dogState: initialDog,
            lastStateAt: now,
            lastShootAt: 0,
            lastMeleeAt: 0,
            lastDogBiteAt: 0,
            lastPvpHitAt: 0,
            stunnedUntil: 0,
            dogStunnedUntil: 0,
            respawnShieldUntil: now + 2000,
            patrolMoveSeconds: 0,
          };

          this.players.set(socket.id, roomPlayer);
          socket.join(ROOM_NAME);

          // Dynamically despawn 1 bot from the joined role so total stays 10 Guards & 5 Thieves!
          const roster = this.rebalanceBots(now);
          const botsSnapshot = this.botEngine.getSnapshot();

          const otherPlayers: SerializedRoomPlayer[] = [];
          for (const [id, p] of this.players.entries()) {
            if (id !== socket.id) {
              otherPlayers.push(this.serializePlayer(p, now));
            }
          }

          const guardOnlineCount = this.getGuardOnlineCount();

          socket.emit('room:init', {
            selfSocketId: socket.id,
            mapSeed: this.mapSeed,
            role,
            user: { id: auth.userId, username: auth.username },
            profile: role === 'thief' ? profiles.thief : profiles.guard,
            profiles,
            players: otherPlayers,
            harvestedCrops: this.getHarvestedCropList(),
            guardOnlineCount,
            roster,
            bots: botsSnapshot,
          });

          socket.to(ROOM_NAME).emit('player:joined', {
            player: this.serializePlayer(roomPlayer, now),
            guardOnlineCount,
            roster,
          });
          this.io.to(ROOM_NAME).emit('room:bots', botsSnapshot);

          console.log(
            `[GameRoom] + ${auth.username} (${role}) | Guards: ${roster.totalGuards} (${roster.humanGuards}P/${roster.botGuards}B) | Thieves: ${roster.totalThieves} (${roster.humanThieves}P/${roster.botThieves}B)`
          );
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

    socket.on('player:state', (raw: Partial<PlayerSyncState> | undefined) => {
      const p = this.players.get(socket.id);
      if (!p || !raw) return;

      const now = Date.now();
      const dtSec = Math.min(0.25, Math.max(0, (now - p.lastStateAt) / 1000));
      p.lastStateAt = now;

      const isStunned = now < p.stunnedUntil;
      const nextX = isStunned
        ? p.state.x
        : Math.max(-78, Math.min(78, finiteOr(raw.x, p.state.x)));
      const nextY = isStunned
        ? 0
        : Math.max(0, Math.min(6, finiteOr(raw.y, p.state.y)));
      const nextZ = isStunned
        ? p.state.z
        : Math.max(-78, Math.min(78, finiteOr(raw.z, p.state.z)));
      const movedDist = Math.hypot(nextX - p.state.x, nextZ - p.state.z);

      let nextHp = p.state.hp;
      if (raw.hp !== undefined && now - p.lastPvpHitAt > 450) {
        const clientHp = Math.max(0, Math.min(p.state.maxHp, finiteOr(raw.hp, p.state.hp)));
        if (clientHp < p.state.hp) {
          nextHp = clientHp;
        } else {
          nextHp = Math.min(clientHp, p.state.hp + 16 * Math.max(0.05, dtSec));
        }
      }

      p.state = {
        x: nextX,
        y: nextY,
        z: nextZ,
        yaw: finiteOr(raw.yaw, p.state.yaw),
        isMoving: !isStunned && Boolean(raw.isMoving),
        isSprinting: !isStunned && Boolean(raw.isSprinting),
        isGrounded: raw.isGrounded !== undefined ? Boolean(raw.isGrounded) : true,
        isFlashlightOn: Boolean(raw.isFlashlightOn),
        flashlightRange: Math.max(
          12,
          Math.min(82, finiteOr(raw.flashlightRange, p.state.flashlightRange))
        ),
        flashlightHalfAngle: Math.max(
          0.2,
          Math.min(0.7, finiteOr(raw.flashlightHalfAngle, p.state.flashlightHalfAngle))
        ),
        isHiddenInBush: p.role === 'thief' && Boolean(raw.isHiddenInBush),
        isHarvesting: p.role === 'thief' && Boolean(raw.isHarvesting),
        harvestNoiseRadius: Math.max(3, Math.min(16, finiteOr(raw.harvestNoiseRadius, 12))),
        equippedWeapon:
          p.role === 'thief' && (raw.equippedWeapon === 'knife' || raw.equippedWeapon === 'stick')
            ? raw.equippedWeapon
            : 'none',
        isAttacking: !isStunned && Boolean(raw.isAttacking),
        isStunned,
        hp: nextHp,
        maxHp: p.state.maxHp,
      };

      if (p.role === 'guard' && !isStunned && p.state.isMoving && movedDist > 0.04) {
        p.patrolMoveSeconds += dtSec;
        if (p.patrolMoveSeconds >= GUARD_PATROL_SALARY_INTERVAL_SEC) {
          p.patrolMoveSeconds -= GUARD_PATROL_SALARY_INTERVAL_SEC;
          p.guardProfile.money += GUARD_PATROL_SALARY_AMOUNT;
          p.guardProfile.stats.totalEarned += GUARD_PATROL_SALARY_AMOUNT;
          p.socket.emit('guard:salary', {
            amount: GUARD_PATROL_SALARY_AMOUNT,
            money: p.guardProfile.money,
            profile: p.guardProfile,
          });
          void savePlayerProfile(
            p.userId,
            'guard',
            p.guardProfile.money,
            p.guardProfile.upgrades,
            p.guardProfile.stats
          ).catch((err) => {
            console.error('[GameRoom] Failed saving guard patrol salary:', err);
          });
        }
      }
    });

    socket.on(
      'dog:sync',
      (
        raw:
          | {
              x?: number;
              y?: number;
              z?: number;
              yaw?: number;
              state?: 'FOLLOW' | 'CHASE' | 'STUNNED' | 'RETURN';
              isJumping?: boolean;
            }
          | undefined
      ) => {
        const p = this.players.get(socket.id);
        if (!p || p.role !== 'guard' || !p.guardProfile.upgrades.hasDog || !raw) return;

        const now = Date.now();
        const stunRem = Math.max(0, (p.dogStunnedUntil - now) / 1000);
        const validState =
          raw.state === 'FOLLOW' ||
          raw.state === 'CHASE' ||
          raw.state === 'RETURN' ||
          raw.state === 'STUNNED'
            ? raw.state
            : 'FOLLOW';

        p.dogState = {
          x: Math.max(-78, Math.min(78, finiteOr(raw.x, p.state.x))),
          y: Math.max(0, Math.min(4, finiteOr(raw.y, 0))),
          z: Math.max(-78, Math.min(78, finiteOr(raw.z, p.state.z))),
          yaw: finiteOr(raw.yaw, p.state.yaw),
          state: stunRem > 0 ? 'STUNNED' : validState,
          isJumping: stunRem <= 0 && Boolean(raw.isJumping),
          level: p.guardProfile.upgrades.dogLevel,
          stunRemaining: Number(stunRem.toFixed(2)),
        };
      }
    );

    socket.on(
      'dog:bark',
      (payload: { x?: number; z?: number; inBush?: boolean } | undefined) => {
        const p = this.players.get(socket.id);
        if (!p || p.role !== 'guard' || !p.guardProfile.upgrades.hasDog) return;
        socket.to(ROOM_NAME).emit('dog:bark', {
          ownerSocketId: socket.id,
          ownerName: p.username,
          x: finiteOr(payload?.x, p.dogState?.x ?? p.state.x),
          z: finiteOr(payload?.z, p.dogState?.z ?? p.state.z),
          inBush: Boolean(payload?.inBush),
        });
      }
    );

    // Guard's Wolf bites EITHER a Human Thief OR a Bot Thief!
    socket.on(
      'combat:dog_bite',
      (payload: { targetSocketId?: string } | undefined) => {
        const guard = this.players.get(socket.id);
        if (!guard || guard.role !== 'guard' || !guard.guardProfile.upgrades.hasDog) return;
        if (!guard.dogState) return;

        const now = Date.now();
        if (now < guard.dogStunnedUntil) return;
        if (now - guard.lastDogBiteAt < 1050) return;

        const targetId = typeof payload?.targetSocketId === 'string' ? payload.targetSocketId : '';
        const dogStats = getGuardDogStats(guard.guardProfile.upgrades.dogLevel);

        // Case A: Biting a Bot Thief ([BOT] Trộm #1..5)
        if (targetId.startsWith('bot_thief_')) {
          const botThief = this.botEngine.getThiefBotById(targetId);
          if (!botThief || botThief.fsmState === 'DEAD') return;
          const dist = Math.hypot(guard.dogState.x - botThief.x, guard.dogState.z - botThief.z);
          if (dist > 4.2) return;

          guard.lastDogBiteAt = now;
          void this.applyGuardHitOnThiefBot(
            guard,
            targetId,
            dogStats.biteDamage,
            'dog',
            guard.dogState.x,
            guard.dogState.z
          );
          return;
        }

        // Case B: Biting a Human Thief
        const thief = this.players.get(targetId);
        if (!thief || thief.role !== 'thief') return;
        if (now < thief.respawnShieldUntil) return;

        const dist = Math.hypot(
          guard.dogState.x - thief.state.x,
          guard.dogState.z - thief.state.z
        );
        if (dist > 3.8) return;

        guard.lastDogBiteAt = now;
        void this.applyPvpDamageToThief(guard, thief, dogStats.biteDamage, 'dog', now);
      }
    );

    socket.on('crop:harvest', (payload: { cropId?: string; cropType?: string } | undefined) => {
      const p = this.players.get(socket.id);
      if (!p || p.role !== 'thief') return;
      const cropId = typeof payload?.cropId === 'string' ? payload.cropId.trim() : '';
      if (!cropId || cropId.length > 48) return;
      if (this.harvestedCrops.has(cropId)) return;

      const cropType: CropType = isCropType(payload?.cropType) ? payload.cropType : 'corn';
      if (cropType === 'sugarcane' && !p.thiefProfile.upgrades.hasKnife) return;
      if (cropType === 'durian' && !p.thiefProfile.upgrades.hasStick) return;

      const cap = getThiefBackpackCapacity(p.thiefProfile.upgrades.backpackLevel);
      if (this.getInventoryUsed(p.thiefInventory) < cap) {
        p.thiefInventory[cropType] += 1;
        p.thiefProfile.stats.cropsStolen += 1;
      }

      this.markCropHarvested(cropId, socket.id, p.username, socket);
    });

    socket.on(
      'combat:shoot',
      (
        payload:
          | {
              origin?: { x: number; y: number; z: number };
              dir?: { x: number; y: number; z: number };
              speed?: number;
            }
          | undefined
      ) => {
        const p = this.players.get(socket.id);
        if (!p || p.role !== 'guard' || !payload?.origin || !payload?.dir) return;

        const now = Date.now();
        if (now < p.stunnedUntil) return;

        const gunStats = getGuardGunStats(p.guardProfile.upgrades.gunLevel);
        if (now - p.lastShootAt < Math.max(480, gunStats.cooldownMs - 140)) return;
        p.lastShootAt = now;

        const origin = {
          x: finiteOr(payload.origin.x, p.state.x),
          y: finiteOr(payload.origin.y, p.state.y + 1.32),
          z: finiteOr(payload.origin.z, p.state.z),
        };
        const dx = finiteOr(payload.dir.x, 0);
        const dy = finiteOr(payload.dir.y, -0.02);
        const dz = finiteOr(payload.dir.z, 1);
        const len = Math.hypot(dx, dy, dz) || 1;
        const dir = { x: dx / len, y: dy / len, z: dz / len };
        const speed = gunStats.bulletSpeed;

        this.bullets.push({
          shooterSocketId: socket.id,
          shooterName: p.username,
          x: origin.x,
          y: origin.y,
          z: origin.z,
          vx: dir.x * speed,
          vy: dir.y * speed,
          vz: dir.z * speed,
          rawDamage: gunStats.rawDamage,
          age: 0,
          maxAge: 1.65,
        });

        socket.to(ROOM_NAME).emit('combat:shot', {
          shooterId: socket.id,
          shooterName: p.username,
          origin,
          dir,
          speed,
        });
      }
    );

    socket.on(
      'combat:melee',
      (
        payload:
          | {
              origin?: { x: number; y: number; z: number };
              dir?: { x: number; z: number };
              weapon?: 'knife' | 'stick';
            }
          | undefined
      ) => {
        const attacker = this.players.get(socket.id);
        if (!attacker || attacker.role !== 'thief' || !payload) return;

        const weapon = payload.weapon === 'stick' ? 'stick' : payload.weapon === 'knife' ? 'knife' : null;
        if (!weapon) return;
        if (weapon === 'knife' && !attacker.thiefProfile.upgrades.hasKnife) return;
        if (weapon === 'stick' && !attacker.thiefProfile.upgrades.hasStick) return;

        const now = Date.now();
        if (now - attacker.lastMeleeAt < 380) return;
        attacker.lastMeleeAt = now;

        const ox = finiteOr(payload.origin?.x, attacker.state.x);
        const oz = finiteOr(payload.origin?.z, attacker.state.z);
        const fdx = finiteOr(payload.dir?.x, Math.sin(attacker.state.yaw));
        const fdz = finiteOr(payload.dir?.z, Math.cos(attacker.state.yaw));
        const flen = Math.hypot(fdx, fdz) || 1;
        const fwdX = fdx / flen;
        const fwdZ = fdz / flen;
        const range = weapon === 'stick' ? 5.2 : 3.9;

        // 1. Check Human Guards & Human Guards' Wolves
        for (const target of this.players.values()) {
          if (target.role !== 'guard' || target.socketId === attacker.socketId) continue;

          const gdx = target.state.x - ox;
          const gdz = target.state.z - oz;
          const gDist = Math.hypot(gdx, gdz);
          if (gDist <= range + 0.65) {
            const dot = gDist > 1e-4 ? (gdx * fwdX + gdz * fwdZ) / gDist : 1;
            if (gDist <= 2.2 || dot >= 0.12) {
              target.stunnedUntil = Math.max(
                target.stunnedUntil,
                now + GUARD_MELEE_STUN_SEC * 1000
              );
              target.state.isStunned = true;

              const stunPayload = {
                targetSocketId: target.socketId,
                targetName: target.username,
                attackerSocketId: attacker.socketId,
                attackerName: attacker.username,
                durationSec: GUARD_MELEE_STUN_SEC,
                weapon,
              };
              target.socket.emit('pvp:stunned', stunPayload);
              attacker.socket.emit('pvp:stunned', stunPayload);
            }
          }

          if (target.guardProfile.upgrades.hasDog && target.dogState) {
            const ddx = target.dogState.x - ox;
            const ddz = target.dogState.z - oz;
            const dDist = Math.hypot(ddx, ddz);
            if (dDist <= range + 0.7) {
              const dot = dDist > 1e-4 ? (ddx * fwdX + ddz * fwdZ) / dDist : 1;
              if (dDist <= 2.3 || dot >= 0.12) {
                const dogStats = getGuardDogStats(target.guardProfile.upgrades.dogLevel);
                const stunSec = dogStats.stunDurationSec;
                target.dogStunnedUntil = Math.max(
                  target.dogStunnedUntil,
                  now + stunSec * 1000
                );
                target.dogState.state = 'STUNNED';
                target.dogState.stunRemaining = stunSec;

                const dogStunPayload = {
                  ownerSocketId: target.socketId,
                  ownerName: target.username,
                  attackerSocketId: attacker.socketId,
                  attackerName: attacker.username,
                  durationSec: stunSec,
                  weapon,
                };
                target.socket.emit('dog:stunned', dogStunPayload);
                attacker.socket.emit('dog:stunned', dogStunPayload);
              }
            }
          }
        }

        // 2. Check Server Bot Guards (Cow.gltf -> 5s stun) & Bot Wolves (Wolf.gltf -> 3.5s/4.5s stun)!
        const botRes = this.botEngine.applyThiefMeleeToBots(ox, oz, fwdX, fwdZ, range, weapon);
        if (botRes.guardStunned > 0 || botRes.wolfStunned > 0) {
          attacker.socket.emit('bot:melee_stun', botRes);
        }
      }
    );

    // =========================================================================
    // SERVER-AUTHORITATIVE ONLINE SHOP TRANSACTIONS (IMMEDIATE NEON DB SAVE)
    // =========================================================================

    socket.on(
      'shop:thief_sell',
      async (
        payload: { cropType?: 'all' | CropType } | undefined,
        ack?: (res: {
          ok: boolean;
          error?: string;
          earned?: number;
          totalSold?: number;
          profile?: ThiefProfile;
          inventory?: CropInventory;
        }) => void
      ) => {
        const p = this.players.get(socket.id);
        if (!p || p.role !== 'thief') {
          ack?.({ ok: false, error: 'Chỉ Phe Ăn Trộm mới có thể bán nông sản.' });
          return;
        }

        const target = payload?.cropType ?? 'all';
        let totalSold = 0;
        let earned = 0;

        if (target === 'all') {
          const types: CropType[] = ['corn', 'sugarcane', 'durian'];
          for (const t of types) {
            const qty = p.thiefInventory[t];
            if (qty > 0) {
              totalSold += qty;
              earned += qty * CROP_SELL_PRICES[t];
              p.thiefInventory[t] = 0;
            }
          }
        } else if (isCropType(target)) {
          const qty = p.thiefInventory[target];
          if (qty > 0) {
            totalSold = qty;
            earned = qty * CROP_SELL_PRICES[target];
            p.thiefInventory[target] = 0;
          }
        }

        if (totalSold <= 0) {
          ack?.({
            ok: false,
            error: 'Balo đang trống — hãy ra ruộng hái nông sản trước!',
            earned: 0,
            totalSold: 0,
            profile: p.thiefProfile,
            inventory: { ...p.thiefInventory },
          });
          return;
        }

        p.thiefProfile.money += earned;
        p.thiefProfile.stats.totalEarned += earned;

        try {
          await savePlayerProfile(
            p.userId,
            'thief',
            p.thiefProfile.money,
            p.thiefProfile.upgrades,
            p.thiefProfile.stats
          );
          ack?.({
            ok: true,
            earned,
            totalSold,
            profile: p.thiefProfile,
            inventory: { ...p.thiefInventory },
          });
        } catch (err) {
          console.error('[GameRoom] Failed saving thief sell to Neon DB:', err);
          ack?.({ ok: false, error: 'Lỗi lưu giao dịch lên database.' });
        }
      }
    );

    socket.on(
      'shop:thief_buy_tool',
      async (
        payload: { tool?: ThiefToolKey } | undefined,
        ack?: (res: { ok: boolean; error?: string; profile?: ThiefProfile }) => void
      ) => {
        const p = this.players.get(socket.id);
        if (!p || p.role !== 'thief') {
          ack?.({ ok: false, error: 'Không hợp lệ.' });
          return;
        }
        const tool = payload?.tool;
        if (tool !== 'knife' && tool !== 'stick') {
          ack?.({ ok: false, error: 'Dụng cụ không hợp lệ.' });
          return;
        }
        try {
          const res = await applyThiefBuyTool(p.userId, p.thiefProfile, tool);
          ack?.(res);
        } catch (err) {
          console.error('[GameRoom] Failed thief buy tool:', err);
          ack?.({ ok: false, error: 'Lỗi lưu dữ liệu lên database.' });
        }
      }
    );

    socket.on(
      'shop:thief_buy_upgrade',
      async (
        payload: { key?: ThiefUpgradeKey } | undefined,
        ack?: (res: {
          ok: boolean;
          error?: string;
          newLevel?: number;
          profile?: ThiefProfile;
        }) => void
      ) => {
        const p = this.players.get(socket.id);
        if (!p || p.role !== 'thief') {
          ack?.({ ok: false, error: 'Không hợp lệ.' });
          return;
        }
        const key = payload?.key;
        if (
          key !== 'backpackLevel' &&
          key !== 'toolLevel' &&
          key !== 'bootsLevel' &&
          key !== 'armorLevel'
        ) {
          ack?.({ ok: false, error: 'Nâng cấp không hợp lệ.' });
          return;
        }
        try {
          const res = await applyThiefBuyUpgrade(p.userId, p.thiefProfile, key);
          ack?.(res);
        } catch (err) {
          console.error('[GameRoom] Failed thief upgrade:', err);
          ack?.({ ok: false, error: 'Lỗi lưu nâng cấp lên database.' });
        }
      }
    );

    socket.on(
      'shop:thief_equip',
      (payload: { weapon?: 'knife' | 'stick' } | undefined) => {
        const p = this.players.get(socket.id);
        if (!p || p.role !== 'thief') return;
        const w = payload?.weapon;
        if (w === 'knife' && p.thiefProfile.upgrades.hasKnife) {
          p.thiefProfile.upgrades.equippedWeapon = 'knife';
        } else if (w === 'stick' && p.thiefProfile.upgrades.hasStick) {
          p.thiefProfile.upgrades.equippedWeapon = 'stick';
        } else {
          return;
        }
        void savePlayerProfile(
          p.userId,
          'thief',
          p.thiefProfile.money,
          p.thiefProfile.upgrades,
          p.thiefProfile.stats
        ).catch(() => {});
      }
    );

    socket.on(
      'shop:guard_buy',
      async (
        payload: { item?: GuardShopItemKey } | undefined,
        ack?: (res: {
          ok: boolean;
          error?: string;
          newLevel?: number;
          profile?: GuardProfile;
        }) => void
      ) => {
        const p = this.players.get(socket.id);
        if (!p || p.role !== 'guard') {
          ack?.({ ok: false, error: 'Chỉ Phe Bảo Vệ mới mở được Cửa Hàng Bảo Vệ.' });
          return;
        }
        const item = payload?.item;
        if (
          item !== 'flashlightLevel' &&
          item !== 'buyDog' &&
          item !== 'dogLevel' &&
          item !== 'bootsLevel' &&
          item !== 'gunLevel'
        ) {
          ack?.({ ok: false, error: 'Vật phẩm nâng cấp không hợp lệ.' });
          return;
        }

        try {
          const res = await applyGuardShopPurchase(p.userId, p.guardProfile, item);
          if (res.ok) {
            if (item === 'buyDog' && !p.dogState) {
              p.dogState = {
                x: p.state.x + 1.4,
                y: 0,
                z: p.state.z - 0.5,
                yaw: p.state.yaw,
                state: 'FOLLOW',
                isJumping: false,
                level: 1,
                stunRemaining: 0,
              };
            } else if (item === 'dogLevel' && p.dogState) {
              p.dogState.level = p.guardProfile.upgrades.dogLevel;
            }
          }
          ack?.(res);
        } catch (err) {
          console.error('[GameRoom] Failed guard shop purchase:', err);
          ack?.({ ok: false, error: 'Lỗi lưu nâng cấp lên database.' });
        }
      }
    );

    socket.on('leave_game', () => {
      this.removePlayer(socket.id);
      socket.leave(ROOM_NAME);
    });

    socket.on('disconnect', () => {
      this.removePlayer(socket.id);
      console.log(`[Socket.IO] Disconnected: ${socket.id}`);
    });
  }

  private removePlayer(socketId: string): void {
    const p = this.players.get(socketId);
    if (!p) return;

    if (p.role === 'thief') {
      void savePlayerProfile(
        p.userId,
        'thief',
        p.thiefProfile.money,
        p.thiefProfile.upgrades,
        p.thiefProfile.stats
      ).catch(() => {});
    }

    this.players.delete(socketId);
    const roster = this.rebalanceBots();
    const guardOnlineCount = this.getGuardOnlineCount();
    this.io.to(ROOM_NAME).emit('player:left', {
      socketId,
      username: p.username,
      guardOnlineCount,
      roster,
    });
    if (this.players.size > 0) {
      this.io.to(ROOM_NAME).emit('room:bots', this.botEngine.getSnapshot());
    }
    console.log(
      `[GameRoom] - ${p.username} (${p.role}) | Guards: ${roster.totalGuards} (${roster.humanGuards}P/${roster.botGuards}B) | Thieves: ${roster.totalThieves} (${roster.humanThieves}P/${roster.botThieves}B)`
    );
  }

  public dispose(): void {
    clearInterval(this.syncTimer);
    for (const entry of this.harvestedCrops.values()) {
      clearTimeout(entry.timer);
    }
    this.harvestedCrops.clear();
  }
}
