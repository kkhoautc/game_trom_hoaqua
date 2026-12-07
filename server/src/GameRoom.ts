import type { Server as SocketIOServer, Socket } from 'socket.io';
import type { JwtPayload } from './auth';
import {
  BotEngine,
  type HumanActorView,
  type RoomBotsSnapshot,
  type RoomRoster,
  type TacticalBotEnvironment,
} from './BotEngine';
import { isDatabaseReady } from './db';
import { guestStore } from './GuestStore';
import { recordMatchLeaderboardEntry } from './leaderboard';
import {
  EMOTE_PRESETS,
  type EmotePresetId,
  type MapEventState,
  type MatchPhase,
  type MatchScoreboardEntry,
  type MatchStateSnapshot,
  type MatchSummaryPayload,
  type TacticalGadgetKey,
  type TacticalWorldSnapshot,
} from './TacticalTypes';
import {
  applyGuardShopPurchase,
  applyThiefBuyTool,
  applyThiefBuyUpgrade,
  createFreshMatchProfiles,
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

export interface RoomSummary {
  roomCode: string;
  isPrivate: boolean;
  playerCount: number;
  maxPlayers: number;
  mapSeed: number;
  roster: RoomRoster;
}

export interface SerializedRoomPlayer {
  socketId: string;
  userId: number;
  username: string;
  isGuest?: boolean;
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
  isGuest: boolean;
  role: PlayerRole;
  characterModel: string;
  thiefProfile: ThiefProfile;
  guardProfile: GuardProfile;
  thiefInventory: CropInventory;
  state: PlayerSyncState;
  dogState: SerializedPlayerDog | null;

  lastStateAt: number;
  lastShootAt: number;
  ammoInMag: number;
  reloadingUntil: number;
  lastMeleeAt: number;
  lastDogBiteAt: number;
  lastPvpHitAt: number;
  stunnedUntil: number;
  rootedUntil: number;
  dogStunnedUntil: number;
  respawnShieldUntil: number;
  patrolMoveSeconds: number;
  lastEmoteAt: number;
  gadgetCooldowns: Record<TacticalGadgetKey, number>;

  // 6-Minute Match Leaderboard / MVP Stats
  matchEarned: number;
  matchCropsStolen: number;
  matchDuriansStolen: number;
  matchThievesCaught: number;
  matchHitsLanded: number;
}

interface ActiveMeatBait {
  id: string;
  ownerSocketId: string;
  x: number;
  z: number;
  expiresAt: number;
}

interface ActiveSmokeCloud {
  id: string;
  ownerSocketId: string;
  x: number;
  z: number;
  radius: number;
  expiresAt: number;
}

interface ActiveDecoyClone {
  id: string;
  ownerSocketId: string;
  ownerName: string;
  modelFile: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;
  expiresAt: number;
}

interface ActiveBearTrap {
  id: string;
  ownerSocketId: string;
  ownerName: string;
  x: number;
  z: number;
  expiresAt: number;
}

interface ActiveWhistleMark {
  id: string;
  targetId: string;
  targetName: string;
  x: number;
  z: number;
  expiresAt: number;
  reason: 'whistle' | 'trap';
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
  bodyDamage: number;
  headDamage: number;
  isPlayerFpsGun: boolean;
  age: number;
  maxAge: number;
}

interface HarvestedCropEntry {
  cropId: string;
  respawnAt: number;
  timer: NodeJS.Timeout;
}

export const MAX_PLAYERS_PER_ROOM = 15;
const CROP_RESPAWN_MS = 20_000;
const GUARD_PATROL_SALARY_INTERVAL_SEC = 25;
const GUARD_PATROL_SALARY_AMOUNT = 10;
const GUARD_BODY_HIT_REWARD = 5;
const GUARD_HEADSHOT_REWARD = 15;
const GUARD_DOG_HIT_REWARD = 15;
const GUARD_KILL_BASE_REWARD = 80;
const GUARD_MELEE_STUN_SEC = 3.5;
const TICK_MS = 50; // 20Hz authoritative physics/AI tick
const BOT_BROADCAST_SEC = 0.08; // 12.5Hz bot + tactical sync packet
const MATCH_DURATION_SEC = 420; // 7-minute match!
const GUARD_MAG_CAPACITY = 30; // 30 rounds per magazine (infinite reserve ammo!)
const GUARD_RELOAD_MS = 3000; // 3.0s reload (auto when empty or manual [R])
const MATCH_SUMMARY_SEC = 12; // 12s MVP celebration before next match
const FIRST_EVENT_DELAY_SEC = 75; // First map event at 1m15s
const NEXT_EVENT_INTERVAL_SEC = 135; // Dynamic event every ~2m15s (3-4 events per 10-min match)
const GOLDEN_DURIAN_BASE_VALUE = 150;
const GOLDEN_DURIAN_DURATION_SEC = 55;
const BLOOD_MOON_DURATION_SEC = 60;
const TRAP_ROOT_MS = 2500;
const TRAP_DAMAGE = 10;

const GADGET_COOLDOWNS_MS: Record<TacticalGadgetKey, number> = {
  bait: 16_000,
  smoke: 20_000,
  clone: 24_000,
  trap: 6_000,
  whistle: 18_000,
};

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
  public readonly roomCode: string;
  public readonly isPrivate: boolean;
  public readonly maxPlayers: number = MAX_PLAYERS_PER_ROOM;
  public readonly socketRoomName: string;
  public readonly mapSeed: number;
  public lastActiveAt: number = Date.now();

  private readonly worldSim: WorldSim;
  private readonly botEngine: BotEngine;
  private readonly players = new Map<string, RoomPlayer>();
  private readonly harvestedCrops = new Map<string, HarvestedCropEntry>();
  private readonly bullets: ServerBullet[] = [];
  private readonly syncTimer: NodeJS.Timeout;
  private botBroadcastAccum = 0;

  // Phase B: 6-Minute Match Loop + Dynamic Map Events + Tactical Gadgets
  private matchNumber = 1;
  private matchPhase: MatchPhase = 'playing';
  private matchRemainingSec = MATCH_DURATION_SEC;
  private matchTickAccum = 0;

  private mapEvent: MapEventState = {
    kind: 'none',
    remainingSec: 0,
    rewardMultiplier: 1,
    wolfSpeedMultiplier: 1,
    goldenDurian: null,
  };
  private nextEventInSec = FIRST_EVENT_DELAY_SEC;
  private nextEventToggle: 'golden_durian' | 'blood_moon' = 'golden_durian';
  private tacticalSeq = 1;

  private readonly baits: ActiveMeatBait[] = [];
  private readonly smokes: ActiveSmokeCloud[] = [];
  private readonly clones: ActiveDecoyClone[] = [];
  private readonly traps: ActiveBearTrap[] = [];
  private readonly whistleMarks: ActiveWhistleMark[] = [];

  constructor(
    private readonly io: SocketIOServer,
    roomCode = 'PUB-1',
    isPrivate = false,
    customSeed?: number
  ) {
    this.roomCode = roomCode;
    this.isPrivate = isPrivate;
    this.socketRoomName = `room:${roomCode}`;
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
          bodyDamage: 20,
          headDamage: 20,
          isPlayerFpsGun: false,
          age: 0,
          maxAge: 1.5,
        });
        this.io.to(this.socketRoomName).emit('combat:shot', {
          shooterId: botId,
          shooterName: 'Bảo Vệ Bò AI',
          origin,
          dir,
          speed,
        });
      },
      onBotWolfBark: (x, z, inBush) => {
        this.io.to(this.socketRoomName).emit('dog:bark', {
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
      onBotThiefMeleeHumanGuard: (botId, botName, targetSocketId, weapon) => {
        const target = this.players.get(targetSocketId);
        if (!target || target.role !== 'guard') return;
        const now = Date.now();
        if (now < target.stunnedUntil) return;
        const durationSec = 3.0;
        target.stunnedUntil = Math.max(target.stunnedUntil, now + durationSec * 1000);
        target.state.isStunned = true;
        target.socket.emit('pvp:stunned', {
          targetSocketId: target.socketId,
          targetName: target.username,
          attackerSocketId: botId,
          attackerName: botName,
          durationSec,
          weapon,
        });
      },
      onBotThiefMeleeHumanDog: (botId, botName, ownerSocketId, weapon) => {
        const target = this.players.get(ownerSocketId);
        if (!target || target.role !== 'guard' || !target.guardProfile.upgrades.hasDog || !target.dogState) {
          return;
        }
        const now = Date.now();
        if (now < target.dogStunnedUntil) return;
        const dogStats = getGuardDogStats(target.guardProfile.upgrades.dogLevel);
        const stunSec = dogStats.stunDurationSec;
        target.dogStunnedUntil = Math.max(target.dogStunnedUntil, now + stunSec * 1000);
        target.dogState.state = 'STUNNED';
        target.dogState.stunRemaining = stunSec;
        target.socket.emit('dog:stunned', {
          ownerSocketId: target.socketId,
          ownerName: target.username,
          attackerSocketId: botId,
          attackerName: botName,
          durationSec: stunSec,
          weapon,
        });
      },
      onBotThiefUseGadget: (botId, botName, modelFile, gadget, x, z, dirX, dirZ) => {
        const now = Date.now();
        const len = Math.hypot(dirX, dirZ) || 1;
        const fx = dirX / len;
        const fz = dirZ / len;
        if (gadget === 'bait') {
          this.baits.push({
            id: `bait_${this.tacticalSeq++}`,
            ownerSocketId: botId,
            x: Math.max(-75, Math.min(75, x + fx * 4.8)),
            z: Math.max(-75, Math.min(75, z + fz * 4.8)),
            expiresAt: now + 4500,
          });
        } else if (gadget === 'smoke') {
          this.smokes.push({
            id: `smoke_${this.tacticalSeq++}`,
            ownerSocketId: botId,
            x: Math.max(-75, Math.min(75, x + fx * 1.4)),
            z: Math.max(-75, Math.min(75, z + fz * 1.4)),
            radius: 6.5,
            expiresAt: now + 6500,
          });
        } else if (gadget === 'clone') {
          this.clones.push({
            id: `clone_${this.tacticalSeq++}`,
            ownerSocketId: botId,
            ownerName: botName,
            modelFile,
            x: Math.max(-75, Math.min(75, x + fx * 0.7)),
            y: 0,
            z: Math.max(-75, Math.min(75, z + fz * 0.7)),
            yaw: Math.atan2(fx, fz),
            isJumping: false,
            jumpElapsed: 0,
            jumpCooldown: 0,
            expiresAt: now + 7000,
          });
        }
        this.io.to(this.socketRoomName).emit('room:tactical', this.getTacticalSnapshot(now));
      },
    });

    console.log(
      `[GameRoom:${this.roomCode}] 🗺️  ${this.isPrivate ? 'Phòng Riêng' : 'Phòng Công Khai'} mapSeed=${this.mapSeed} | Roster mặc định: 10 Bảo Vệ / 5 Trộm`
    );

    this.syncTimer = setInterval(() => {
      this.stepTick(TICK_MS / 1000);
    }, TICK_MS);
  }

  public getPlayerCount(): number {
    return this.players.size;
  }

  public isFull(): boolean {
    return this.players.size >= this.maxPlayers;
  }

  public getRoster(): RoomRoster {
    return this.botEngine.getRoster();
  }

  public getSummary(): RoomSummary {
    return {
      roomCode: this.roomCode,
      isPrivate: this.isPrivate,
      playerCount: this.players.size,
      maxPlayers: this.maxPlayers,
      mapSeed: this.mapSeed,
      roster: this.getRoster(),
    };
  }

  /** Resets an empty room cleanly to 10:00 (Match #1) before a new 10s matchmaking group enters */
  public resetForFreshMatch(): void {
    this.matchNumber = 1;
    this.matchPhase = 'playing';
    this.matchRemainingSec = MATCH_DURATION_SEC;
    this.matchTickAccum = 0;
    this.nextEventInSec = FIRST_EVENT_DELAY_SEC;
    this.nextEventToggle = 'golden_durian';
    this.mapEvent = {
      kind: 'none',
      remainingSec: 0,
      rewardMultiplier: 1,
      wolfSpeedMultiplier: 1,
      goldenDurian: null,
    };
    this.baits.length = 0;
    this.smokes.length = 0;
    this.clones.length = 0;
    this.traps.length = 0;
    this.whistleMarks.length = 0;
    this.bullets.length = 0;
    for (const entry of this.harvestedCrops.values()) {
      clearTimeout(entry.timer);
    }
    this.harvestedCrops.clear();
    this.lastActiveAt = Date.now();
  }

  public kickDuplicateUser(userId: number, exceptSocketId: string): void {
    for (const [oldId, existing] of this.players.entries()) {
      if (existing.userId === userId && oldId !== exceptSocketId) {
        existing.socket.emit('session:replaced', {
          reason: 'Tài khoản của bạn đã đăng nhập ở một tab/thiết bị khác.',
        });
        this.removePlayer(oldId);
      }
    }
  }

  public upgradePlayerSession(
    socketId: string,
    newUserId: number,
    newUsername: string
  ): boolean {
    const p = this.players.get(socketId);
    if (!p) return false;
    p.userId = newUserId;
    p.username = newUsername;
    p.isGuest = false;
    this.broadcastRoomPlayers(Date.now());
    return true;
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
        dog:
          p.role === 'guard' && p.guardProfile.upgrades.hasDog && p.dogState
            ? {
                x: p.dogState.x,
                z: p.dogState.z,
                isStunned: now < p.dogStunnedUntil,
              }
            : undefined,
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
      this.io.to(this.socketRoomName).emit('crop:respawn', { cropId });
    }, CROP_RESPAWN_MS);

    this.harvestedCrops.set(cropId, { cropId, respawnAt, timer });

    const payload = {
      cropId,
      bySocketId,
      byUsername,
      remainingSec: CROP_RESPAWN_MS / 1000,
    };
    if (excludeSocket) {
      excludeSocket.to(this.socketRoomName).emit('crop:harvested', payload);
    } else {
      this.io.to(this.socketRoomName).emit('crop:harvested', payload);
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
      isGuest: p.isGuest,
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

  public getMatchState(): MatchStateSnapshot {
    return {
      matchNumber: this.matchNumber,
      phase: this.matchPhase,
      remainingSec: Math.max(0, Math.ceil(this.matchRemainingSec)),
      durationSec: MATCH_DURATION_SEC,
    };
  }

  public getMapEventState(): MapEventState {
    return {
      ...this.mapEvent,
      remainingSec: Math.max(0, Math.ceil(this.mapEvent.remainingSec)),
      goldenDurian: this.mapEvent.goldenDurian ? { ...this.mapEvent.goldenDurian } : null,
    };
  }

  public getTacticalSnapshot(now = Date.now()): TacticalWorldSnapshot {
    return {
      baits: this.baits.map((b) => ({
        id: b.id,
        ownerSocketId: b.ownerSocketId,
        x: Number(b.x.toFixed(2)),
        z: Number(b.z.toFixed(2)),
        remainingSec: Number(Math.max(0, (b.expiresAt - now) / 1000).toFixed(1)),
      })),
      smokes: this.smokes.map((s) => ({
        id: s.id,
        ownerSocketId: s.ownerSocketId,
        x: Number(s.x.toFixed(2)),
        z: Number(s.z.toFixed(2)),
        radius: s.radius,
        remainingSec: Number(Math.max(0, (s.expiresAt - now) / 1000).toFixed(1)),
      })),
      clones: this.clones.map((c) => ({
        id: c.id,
        ownerSocketId: c.ownerSocketId,
        ownerName: c.ownerName,
        modelFile: c.modelFile,
        x: Number(c.x.toFixed(2)),
        y: Number(c.y.toFixed(2)),
        z: Number(c.z.toFixed(2)),
        yaw: Number(c.yaw.toFixed(3)),
        isJumping: c.isJumping,
        remainingSec: Number(Math.max(0, (c.expiresAt - now) / 1000).toFixed(1)),
      })),
      traps: this.traps.map((t) => ({
        id: t.id,
        ownerSocketId: t.ownerSocketId,
        x: Number(t.x.toFixed(2)),
        z: Number(t.z.toFixed(2)),
        remainingSec: Number(Math.max(0, (t.expiresAt - now) / 1000).toFixed(1)),
      })),
      whistleMarks: this.whistleMarks.map((m) => ({
        id: m.id,
        targetId: m.targetId,
        targetName: m.targetName,
        x: Number(m.x.toFixed(2)),
        z: Number(m.z.toFixed(2)),
        remainingSec: Number(Math.max(0, (m.expiresAt - now) / 1000).toFixed(1)),
        reason: m.reason,
      })),
    };
  }

  private buildTacticalBotEnv(): TacticalBotEnvironment {
    return {
      wolfSpeedMult: this.mapEvent.wolfSpeedMultiplier,
      baits: this.baits.map((b) => ({ x: b.x, z: b.z })),
      smokes: this.smokes.map((s) => ({ x: s.x, z: s.z, radius: s.radius })),
      clones: this.clones.map((c) => ({
        id: c.id,
        x: c.x,
        y: c.y,
        z: c.z,
        yaw: c.yaw,
      })),
    };
  }

  private stepMatchAndEvents(dt: number, now: number): void {
    this.matchRemainingSec -= dt;
    this.matchTickAccum += dt;

    if (this.matchPhase === 'playing') {
      // Dynamic Map Event lifecycle
      if (this.mapEvent.kind !== 'none') {
        this.mapEvent.remainingSec -= dt;
        if (this.mapEvent.remainingSec <= 0) {
          this.mapEvent = {
            kind: 'none',
            remainingSec: 0,
            rewardMultiplier: 1,
            wolfSpeedMultiplier: 1,
            goldenDurian: null,
          };
          this.nextEventInSec = NEXT_EVENT_INTERVAL_SEC;
          this.io.to(this.socketRoomName).emit('event:state', this.getMapEventState());
        }
      } else {
        this.nextEventInSec -= dt;
        if (this.nextEventInSec <= 0 && this.matchRemainingSec > 25) {
          this.triggerDynamicMapEvent();
        }
      }

      if (this.matchRemainingSec <= 0) {
        this.finishMatch(now);
        return;
      }
    } else {
      // Intermission summary phase -> start next 6-minute match!
      if (this.matchRemainingSec <= 0) {
        this.startNextMatch();
        return;
      }
    }

    if (this.matchTickAccum >= 1.0) {
      this.matchTickAccum = 0;
      this.io.to(this.socketRoomName).emit('match:state', this.getMatchState());
      if (this.mapEvent.kind !== 'none') {
        this.io.to(this.socketRoomName).emit('event:state', this.getMapEventState());
      }
    }
  }

  private pickGoldenDurianSpot(): { x: number; z: number } {
    for (let attempt = 0; attempt < 25; attempt++) {
      const x = (Math.random() - 0.5) * 26;
      const z = (Math.random() - 0.5) * 26;
      if (this.worldSim.isInSafeZone(x, z)) continue;
      const probe = { x, y: 0, z };
      this.worldSim.resolveCollision(probe, 0.9);
      if (!this.worldSim.isInSafeZone(probe.x, probe.z)) {
        return { x: Number(probe.x.toFixed(2)), z: Number(probe.z.toFixed(2)) };
      }
    }
    return { x: 0, z: 0 };
  }

  private triggerDynamicMapEvent(): void {
    const pick = this.nextEventToggle;
    this.nextEventToggle = pick === 'golden_durian' ? 'blood_moon' : 'golden_durian';

    if (pick === 'golden_durian') {
      const spot = this.pickGoldenDurianSpot();
      const id = `gd_${this.matchNumber}_${Date.now().toString(36)}`;
      this.mapEvent = {
        kind: 'golden_durian',
        remainingSec: GOLDEN_DURIAN_DURATION_SEC,
        rewardMultiplier: 1,
        wolfSpeedMultiplier: 1,
        goldenDurian: {
          id,
          x: spot.x,
          z: spot.z,
          value: GOLDEN_DURIAN_BASE_VALUE,
        },
      };
      console.log(`[GameRoom:${this.roomCode}] 🌟 Event: Sầu Riêng Hoàng Kim at (${spot.x}, ${spot.z})`);
    } else {
      this.mapEvent = {
        kind: 'blood_moon',
        remainingSec: BLOOD_MOON_DURATION_SEC,
        rewardMultiplier: 2,
        wolfSpeedMultiplier: 1.35,
        goldenDurian: null,
      };
      console.log(`[GameRoom:${this.roomCode}] 🩸 Event: Đêm Trăng Máu (60s, x2 thưởng, Sói +35% tốc)`);
    }

    this.io.to(this.socketRoomName).emit('event:state', this.getMapEventState());
  }

  private finishMatch(_now: number): void {
    this.matchPhase = 'summary';
    this.matchRemainingSec = MATCH_SUMMARY_SEC;
    this.matchTickAccum = 0;

    // Pick Thief MVP (Vua Đạo Chích) & Guard MVP (Khắc Tinh Của Trộm)
    let bestThief: RoomPlayer | null = null;
    let bestGuard: RoomPlayer | null = null;

    for (const p of this.players.values()) {
      if (p.role === 'thief') {
        if (
          !bestThief ||
          p.matchEarned > bestThief.matchEarned ||
          (p.matchEarned === bestThief.matchEarned &&
            p.matchDuriansStolen > bestThief.matchDuriansStolen)
        ) {
          bestThief = p;
        }
      } else {
        if (
          !bestGuard ||
          p.matchThievesCaught > bestGuard.matchThievesCaught ||
          (p.matchThievesCaught === bestGuard.matchThievesCaught &&
            p.matchEarned > bestGuard.matchEarned)
        ) {
          bestGuard = p;
        }
      }
    }

    const scoreboard: MatchScoreboardEntry[] = Array.from(this.players.values())
      .map((p) => {
        const isMvp = p === bestThief || p === bestGuard;
        return {
          username: p.username,
          role: p.role,
          moneyEarned: p.matchEarned,
          highlightLabel:
            p.role === 'thief'
              ? `$${p.matchEarned} • ${p.matchDuriansStolen} Sầu · ${p.matchCropsStolen} nông sản`
              : `${p.matchThievesCaught} Bắt • ${p.matchHitsLanded} Trúng • $${p.matchEarned}`,
          isMvp,
        };
      })
      .sort((a, b) => b.moneyEarned - a.moneyEarned)
      .slice(0, 8);

    const summary: MatchSummaryPayload = {
      matchNumber: this.matchNumber,
      roomCode: this.roomCode,
      nextMatchInSec: MATCH_SUMMARY_SEC,
      thiefMvp: bestThief
        ? {
            username: bestThief.username,
            moneyEarned: bestThief.matchEarned,
            duriansStolen: bestThief.matchDuriansStolen,
            cropsStolen: bestThief.matchCropsStolen,
            isGuest: bestThief.isGuest,
          }
        : null,
      guardMvp: bestGuard
        ? {
            username: bestGuard.username,
            thievesCaught: bestGuard.matchThievesCaught,
            hitsLanded: bestGuard.matchHitsLanded,
            moneyEarned: bestGuard.matchEarned,
            isGuest: bestGuard.isGuest,
          }
        : null,
      scoreboard,
    };

    // Persist weekly/monthly leaderboard entries for all registered players!
    for (const p of this.players.values()) {
      if (p.isGuest) continue;
      const isMvp = p === bestThief || p === bestGuard;
      void recordMatchLeaderboardEntry({
        userId: p.userId,
        username: p.username,
        role: p.role,
        moneyEarned: p.matchEarned,
        duriansStolen: p.matchDuriansStolen,
        thievesCaught: p.matchThievesCaught,
        isMvp,
      });
    }

    // Clear active event cleanly
    this.mapEvent = {
      kind: 'none',
      remainingSec: 0,
      rewardMultiplier: 1,
      wolfSpeedMultiplier: 1,
      goldenDurian: null,
    };

    this.io.to(this.socketRoomName).emit('match:state', this.getMatchState());
    this.io.to(this.socketRoomName).emit('event:state', this.getMapEventState());
    this.io.to(this.socketRoomName).emit('match:ended', summary);
    console.log(
      `[GameRoom:${this.roomCode}] 🏆 Match #${this.matchNumber} ended | Thief MVP=${bestThief?.username ?? '—'} | Guard MVP=${bestGuard?.username ?? '—'}`
    );
  }

  private startNextMatch(): void {
    const now = Date.now();
    this.matchNumber += 1;
    this.matchPhase = 'playing';
    this.matchRemainingSec = MATCH_DURATION_SEC;
    this.matchTickAccum = 0;
    this.nextEventInSec = FIRST_EVENT_DELAY_SEC;

    // Clear all tactical entities, bullets & regrowing crop timers for a 100% fresh 10-minute match
    this.baits.length = 0;
    this.smokes.length = 0;
    this.clones.length = 0;
    this.traps.length = 0;
    this.whistleMarks.length = 0;
    this.bullets.length = 0;

    for (const entry of this.harvestedCrops.values()) {
      clearTimeout(entry.timer);
    }
    this.harvestedCrops.clear();

    // Reset ALL players' money, backpack, tools, upgrades & dogs (money & items are match-only!)
    for (const p of this.players.values()) {
      const fresh = createFreshMatchProfiles({
        thief: p.thiefProfile,
        guard: p.guardProfile,
      });
      p.thiefProfile = fresh.thief;
      p.guardProfile = fresh.guard;
      p.thiefInventory = { corn: 0, sugarcane: 0, durian: 0 };
      p.dogState = null;

      p.state.hp = p.state.maxHp;
      p.state.equippedWeapon = 'none';
      p.state.isStunned = false;
      p.state.isHarvesting = false;
      p.state.flashlightRange = 76;
      p.state.flashlightHalfAngle = (32 * Math.PI) / 180;

      p.ammoInMag = GUARD_MAG_CAPACITY;
      p.reloadingUntil = 0;
      p.stunnedUntil = 0;
      p.rootedUntil = 0;
      p.dogStunnedUntil = 0;
      p.patrolMoveSeconds = 0;
      p.respawnShieldUntil = now + 2500;
      p.gadgetCooldowns = { bait: 0, smoke: 0, clone: 0, trap: 0, whistle: 0 };

      p.matchEarned = 0;
      p.matchCropsStolen = 0;
      p.matchDuriansStolen = 0;
      p.matchThievesCaught = 0;
      p.matchHitsLanded = 0;
    }

    this.io.to(this.socketRoomName).emit('match:state', this.getMatchState());
    this.io.to(this.socketRoomName).emit('event:state', this.getMapEventState());
    this.io.to(this.socketRoomName).emit('room:tactical', this.getTacticalSnapshot(now));
    this.broadcastRoomPlayers(now);

    for (const p of this.players.values()) {
      p.socket.emit('match:started', {
        matchNumber: this.matchNumber,
        durationSec: MATCH_DURATION_SEC,
        resetProfiles: {
          thief: p.thiefProfile,
          guard: p.guardProfile,
        },
      });
    }

    console.log(
      `[GameRoom:${this.roomCode}] 🏁 Match #${this.matchNumber} (10m) started — reset all players' money & gear to $0`
    );
  }

  private stepTacticalWorld(dt: number, now: number): void {
    // 1. Expire Baits & Smokes
    for (let i = this.baits.length - 1; i >= 0; i--) {
      if (now >= this.baits[i].expiresAt) this.baits.splice(i, 1);
    }
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      if (now >= this.smokes[i].expiresAt) this.smokes.splice(i, 1);
    }

    // 2. Advance Decoy Clones (sprint forward + vault 1.2m fences!)
    for (let i = this.clones.length - 1; i >= 0; i--) {
      const c = this.clones[i];
      if (now >= c.expiresAt) {
        this.clones.splice(i, 1);
        continue;
      }
      if (c.jumpCooldown > 0) c.jumpCooldown = Math.max(0, c.jumpCooldown - dt);

      const dirX = Math.sin(c.yaw);
      const dirZ = Math.cos(c.yaw);
      if (
        !c.isJumping &&
        c.jumpCooldown <= 0 &&
        this.worldSim.isInteriorFenceAhead(c.x, c.z, dirX, dirZ, 0.95, 0.45)
      ) {
        c.isJumping = true;
        c.jumpElapsed = 0;
      }
      if (c.isJumping) {
        c.jumpElapsed += dt;
        const u = Math.min(1, c.jumpElapsed / 0.45);
        c.y = 4 * 1.72 * u * (1 - u);
        if (u >= 1) {
          c.y = 0;
          c.isJumping = false;
          c.jumpElapsed = 0;
          c.jumpCooldown = 0.35;
        }
      }

      const prevX = c.x;
      const prevZ = c.z;
      const speed = 7.6;
      c.x += dirX * speed * dt;
      c.z += dirZ * speed * dt;
      this.worldSim.resolveCollision(c, 0.45);
      // Bounce yaw smoothly if hitting map boundary or thick trunk
      if (Math.hypot(c.x - prevX, c.z - prevZ) < speed * dt * 0.28) {
        c.yaw += Math.PI * 0.65;
      }
    }

    // 3. Check Bear Traps against Human Thieves & Bot Thieves!
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const trap = this.traps[i];
      if (now >= trap.expiresAt) {
        this.traps.splice(i, 1);
        continue;
      }

      let snapped = false;
      for (const p of this.players.values()) {
        if (p.role !== 'thief' || now < p.respawnShieldUntil) continue;
        if (this.worldSim.isInSafeZone(p.state.x, p.state.z)) continue;
        if (Math.hypot(p.state.x - trap.x, p.state.z - trap.z) <= 1.38) {
          p.rootedUntil = Math.max(p.rootedUntil, now + TRAP_ROOT_MS);
          void this.applyBotDamageToHumanThief(
            p,
            TRAP_DAMAGE,
            'gun',
            `Bẫy kẹp của ${trap.ownerName}`,
            now
          );
          this.whistleMarks.push({
            id: `mark_trap_${this.tacticalSeq++}`,
            targetId: p.socketId,
            targetName: p.username,
            x: p.state.x,
            z: p.state.z,
            expiresAt: now + 4500,
            reason: 'trap',
          });
          this.io.to(this.socketRoomName).emit('tactical:trap_triggered', {
            trapId: trap.id,
            victimSocketId: p.socketId,
            victimName: p.username,
            ownerName: trap.ownerName,
            rootSec: TRAP_ROOT_MS / 1000,
            x: trap.x,
            z: trap.z,
          });
          snapped = true;
          break;
        }
      }

      if (!snapped) {
        const bots = this.botEngine.getAliveThiefBots();
        for (const tb of bots) {
          if (Math.hypot(tb.x - trap.x, tb.z - trap.z) <= 1.38) {
            this.botEngine.rootThiefBot(tb.id, TRAP_ROOT_MS / 1000);
            this.botEngine.applyDamageToThiefBot(tb.id, TRAP_DAMAGE, trap.x, trap.z);
            this.whistleMarks.push({
              id: `mark_trap_${this.tacticalSeq++}`,
              targetId: tb.id,
              targetName: tb.name,
              x: tb.x,
              z: tb.z,
              expiresAt: now + 4500,
              reason: 'trap',
            });
            this.io.to(this.socketRoomName).emit('tactical:trap_triggered', {
              trapId: trap.id,
              victimSocketId: tb.id,
              victimName: tb.name,
              ownerName: trap.ownerName,
              rootSec: TRAP_ROOT_MS / 1000,
              x: trap.x,
              z: trap.z,
            });
            snapped = true;
            break;
          }
        }
      }

      if (snapped) {
        this.traps.splice(i, 1);
      }
    }

    // 4. Update Live-Tracking Whistle & Trap Marks!
    for (let i = this.whistleMarks.length - 1; i >= 0; i--) {
      const m = this.whistleMarks[i];
      if (now >= m.expiresAt) {
        this.whistleMarks.splice(i, 1);
        continue;
      }
      const human = this.players.get(m.targetId);
      if (human) {
        m.x = human.state.x;
        m.z = human.state.z;
      } else {
        const bot = this.botEngine.getThiefBotById(m.targetId);
        if (bot && bot.fsmState !== 'DEAD') {
          m.x = bot.x;
          m.z = bot.z;
        }
      }
    }
  }

  private stepTick(dt: number): void {
    if (this.players.size === 0) return; // Zero CPU idle cost on Render when room is empty!
    const now = Date.now();
    this.stepMatchAndEvents(dt, now);
    this.stepTacticalWorld(dt, now);

    const humans = this.buildHumanActorViews(now);
    const tacticalEnv = this.buildTacticalBotEnv();

    this.botEngine.step(dt, humans, tacticalEnv);
    this.stepServerBullets(dt, now);
    this.broadcastRoomPlayers(now);

    this.botBroadcastAccum += dt;
    if (this.botBroadcastAccum >= BOT_BROADCAST_SEC) {
      this.botBroadcastAccum = 0;
      const botsSnapshot: RoomBotsSnapshot = this.botEngine.getSnapshot();
      this.io.to(this.socketRoomName).emit('room:bots', botsSnapshot);
      this.io.to(this.socketRoomName).emit('room:tactical', this.getTacticalSnapshot(now));
    }
  }

  private stepServerBullets(dt: number, now: number): void {
    if (this.bullets.length === 0) return;

    const subSteps = 6; // High-precision substeps so fast 56-76m/s FPS bullets never tunnel past heads!
    const subDt = dt / subSteps;

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.bullets.splice(i, 1);
        continue;
      }

      let hitHuman: RoomPlayer | null = null;
      let hitHumanHeadshot = false;
      let hitBotThiefId: string | null = null;
      let hitBotHeadshot = false;
      let hitCloneIdx = -1;
      let stopped = false;

      for (let s = 0; s < subSteps; s++) {
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;
        b.z += b.vz * subDt;

        if (b.y < 0.05 || b.y > 14 || Math.abs(b.x) > 79 || Math.abs(b.z) > 79) {
          stopped = true;
          break;
        }

        // 0. Check Decoy Clones (shoots decoy -> explodes in smoke with hilarious taunt!)
        for (let ci = 0; ci < this.clones.length; ci++) {
          const c = this.clones[ci];
          const dx = b.x - c.x;
          const dz = b.z - c.z;
          const relY = b.y - c.y;
          if (dx * dx + dz * dz <= 0.78 * 0.78 && relY >= -0.15 && relY <= 2.0) {
            hitCloneIdx = ci;
            break;
          }
        }
        if (hitCloneIdx >= 0) break;

        // 1. Check Human Thieves (protected inside Safe Zone; precision HEAD vs BODY hitbox!)
        for (const candidate of this.players.values()) {
          if (candidate.role !== 'thief') continue;
          if (candidate.socketId === b.shooterSocketId) continue;
          if (now < candidate.respawnShieldUntil) continue;
          if (this.worldSim.isInSafeZone(candidate.state.x, candidate.state.z)) continue;

          const dx = b.x - candidate.state.x;
          const dz = b.z - candidate.state.z;
          const horizSq = dx * dx + dz * dz;
          const relY = b.y - candidate.state.y;

          // Head hitbox (relY 1.24m..1.98m, radius 0.52m)
          if (relY >= 1.24 && relY <= 1.98 && horizSq <= 0.52 * 0.52) {
            hitHuman = candidate;
            hitHumanHeadshot = b.isPlayerFpsGun;
            break;
          }
          // Body hitbox (relY -0.15m..1.34m, radius 0.78m)
          if (relY >= -0.15 && relY <= 1.34 && horizSq <= 0.78 * 0.78) {
            hitHuman = candidate;
            hitHumanHeadshot = false;
            break;
          }
        }
        if (hitHuman) break;

        // 2. Check Bot Thieves ([BOT] Trộm #1..5) with precision HEAD vs BODY hitbox!
        const botHit = this.botEngine.findThiefBotAtBullet(b.x, b.y, b.z);
        if (botHit) {
          hitBotThiefId = botHit.bot.id;
          hitBotHeadshot = b.isPlayerFpsGun && botHit.isHeadshot;
          break;
        }
      }

      if (hitCloneIdx >= 0) {
        this.bullets.splice(i, 1);
        const popped = this.clones.splice(hitCloneIdx, 1)[0];
        this.io.to(this.socketRoomName).emit('tactical:clone_popped', {
          cloneId: popped.id,
          ownerName: popped.ownerName,
          shooterName: b.shooterName,
          x: popped.x,
          z: popped.z,
          taunt: '💨 Lêu lêu! Trúng ảnh phân thân rồi!',
        });
      } else if (hitHuman) {
        this.bullets.splice(i, 1);
        const dmg = hitHumanHeadshot ? b.headDamage : b.bodyDamage;
        if (b.shooterSocketId) {
          const shooter = this.players.get(b.shooterSocketId);
          if (shooter) {
            void this.applyPvpDamageToThief(
              shooter,
              hitHuman,
              dmg,
              'gun',
              now,
              hitHumanHeadshot
            );
          }
        } else {
          void this.applyBotDamageToHumanThief(hitHuman, dmg, 'gun', b.shooterName, now);
        }
      } else if (hitBotThiefId) {
        this.bullets.splice(i, 1);
        const dmg = hitBotHeadshot ? b.headDamage : b.bodyDamage;
        if (b.shooterSocketId) {
          const shooter = this.players.get(b.shooterSocketId);
          if (shooter) {
            void this.applyGuardHitOnThiefBot(
              shooter,
              hitBotThiefId,
              dmg,
              'gun',
              shooter.state.x,
              shooter.state.z,
              hitBotHeadshot
            );
          }
        } else {
          this.botEngine.applyDamageToThiefBot(hitBotThiefId, dmg, b.x, b.z);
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
    attackerZ: number,
    isHeadshot = false
  ): Promise<void> {
    if (guard.role !== 'guard') return;
    const res = this.botEngine.applyDamageToThiefBot(botId, rawDamage, attackerX, attackerZ);
    if (!res) return;

    const mult = this.mapEvent.rewardMultiplier;
    const baseReward =
      source === 'dog'
        ? GUARD_DOG_HIT_REWARD
        : isHeadshot
          ? GUARD_HEADSHOT_REWARD
          : GUARD_BODY_HIT_REWARD;
    const hitReward = Math.round(baseReward * mult);

    guard.guardProfile.money += hitReward;
    guard.guardProfile.stats.hitsLanded += 1;
    guard.guardProfile.stats.totalEarned += hitReward;
    guard.matchHitsLanded += 1;
    guard.matchEarned += hitReward;

    let killBonus = 0;
    if (res.killed) {
      killBonus = Math.round(GUARD_KILL_BASE_REWARD * mult) + res.droppedValue;
      guard.guardProfile.money += killBonus;
      guard.guardProfile.stats.thievesCaught += 1;
      guard.guardProfile.stats.totalEarned += killBonus;
      guard.matchThievesCaught += 1;
      guard.matchEarned += killBonus;
    }

    guard.socket.emit('pvp:hit', {
      source,
      isHeadshot,
      attackerSocketId: guard.socketId,
      attackerName: guard.username,
      victimSocketId: botId,
      victimName: res.botName,
      appliedDamage: res.appliedDamage,
      remainingHp: res.remainingHp,
      killed: res.killed,
      hitReward,
      killBonus,
      totalGuardReward: hitReward + killBonus,
      dropped: res.dropped,
      totalDropped: res.totalDropped,
      droppedValue: res.droppedValue,
      remainingInventory: { corn: 0, sugarcane: 0, durian: 0 },
      guardProfile: guard.guardProfile,
    });

    if (res.killed) {
      this.io.to(this.socketRoomName).emit('pvp:kill', {
        guardName: guard.username,
        thiefName: res.botName,
        source,
        totalReward: hitReward + killBonus,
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
    now: number,
    isHeadshot = false
  ): Promise<void> {
    if (thief.role !== 'thief' || guard.role !== 'guard') return;
    if (now < thief.respawnShieldUntil) return;

    const armorMult = getThiefDamageMultiplier(thief.thiefProfile.upgrades.armorLevel);
    const appliedDamage = Math.max(1, Math.round(rawDamage * armorMult));

    thief.lastPvpHitAt = now;
    thief.state.hp = Math.max(0, thief.state.hp - appliedDamage);

    const mult = this.mapEvent.rewardMultiplier;
    const baseReward =
      source === 'dog'
        ? GUARD_DOG_HIT_REWARD
        : isHeadshot
          ? GUARD_HEADSHOT_REWARD
          : GUARD_BODY_HIT_REWARD;
    const hitReward = Math.round(baseReward * mult);

    guard.guardProfile.money += hitReward;
    guard.guardProfile.stats.hitsLanded += 1;
    guard.guardProfile.stats.totalEarned += hitReward;
    guard.matchHitsLanded += 1;
    guard.matchEarned += hitReward;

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

      killBonus = Math.round(GUARD_KILL_BASE_REWARD * mult) + droppedValue;
      guard.guardProfile.money += killBonus;
      guard.guardProfile.stats.thievesCaught += 1;
      guard.guardProfile.stats.totalEarned += killBonus;
      guard.matchThievesCaught += 1;
      guard.matchEarned += killBonus;

      thief.thiefProfile.stats.timesCaught += 1;
      thief.state.hp = thief.state.maxHp;
      thief.respawnShieldUntil = now + 3000;
    }

    const hitPayload = {
      source,
      isHeadshot,
      attackerSocketId: guard.socketId,
      attackerName: guard.username,
      victimSocketId: thief.socketId,
      victimName: thief.username,
      appliedDamage,
      remainingHp: thief.state.hp,
      killed,
      hitReward,
      killBonus,
      totalGuardReward: hitReward + killBonus,
      dropped,
      totalDropped,
      droppedValue,
      remainingInventory: { ...thief.thiefInventory },
      guardProfile: guard.guardProfile,
    };

    thief.socket.emit('pvp:hit', hitPayload);
    guard.socket.emit('pvp:hit', hitPayload);

    if (killed) {
      this.io.to(this.socketRoomName).emit('pvp:kill', {
        guardName: guard.username,
        thiefName: thief.username,
        source,
        totalReward: hitReward + killBonus,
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
    this.io.to(this.socketRoomName).emit('room:players', snapshots);
  }

  public async addPlayer(
    socket: Socket,
    auth: JwtPayload,
    role: PlayerRole,
    characterModelRaw?: unknown
  ): Promise<boolean> {
    if (this.isFull()) {
      socket.emit('join_error', {
        error: `Phòng ${this.roomCode} đã đầy (${this.maxPlayers}/${this.maxPlayers} người chơi)!`,
      });
      return false;
    }

    const isGuest = Boolean(auth.isGuest && auth.guestId);
    let baseProfiles;
    if (isGuest) {
      const guestRec = guestStore.getOrRestoreGuest(
        auth.guestId!,
        auth.userId,
        auth.username
      );
      baseProfiles = guestRec.profiles;
    } else {
      if (!isDatabaseReady()) {
        socket.emit('join_error', {
          error:
            'Database chưa sẵn sàng trên server. Bạn có thể bấm "Chơi Ngay (Khách)"!',
        });
        return false;
      }
      baseProfiles = await ensureBothProfiles(auth.userId);
    }

    // Money & gear ONLY exist inside the match — always start at $0 & Lv.0 upgrades!
    // Guard starts with MAX visibility flashlight (76m / 32°) right from second 0!
    const profiles = createFreshMatchProfiles(baseProfiles);

    this.kickDuplicateUser(auth.userId, socket.id);

    const initialRange = 76;
    const initialHalfDeg = 32;
    const now = Date.now();
    this.lastActiveAt = now;

    const initialDog: SerializedPlayerDog | null = null;

    const characterModel = sanitizeCharacterModel(characterModelRaw, role);

    const roomPlayer: RoomPlayer = {
      socketId: socket.id,
      socket,
      userId: auth.userId,
      username: auth.username,
      isGuest,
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
      ammoInMag: GUARD_MAG_CAPACITY,
      reloadingUntil: 0,
      lastMeleeAt: 0,
      lastDogBiteAt: 0,
      lastPvpHitAt: 0,
      stunnedUntil: 0,
      rootedUntil: 0,
      dogStunnedUntil: 0,
      respawnShieldUntil: now + 2000,
      patrolMoveSeconds: 0,
      lastEmoteAt: 0,
      gadgetCooldowns: { bait: 0, smoke: 0, clone: 0, trap: 0, whistle: 0 },
      matchEarned: 0,
      matchCropsStolen: 0,
      matchDuriansStolen: 0,
      matchThievesCaught: 0,
      matchHitsLanded: 0,
    };

    this.players.set(socket.id, roomPlayer);
    socket.join(this.socketRoomName);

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
      roomCode: this.roomCode,
      isPrivate: this.isPrivate,
      maxPlayers: this.maxPlayers,
      mapSeed: this.mapSeed,
      role,
      user: { id: auth.userId, username: auth.username, isGuest },
      profile: role === 'thief' ? profiles.thief : profiles.guard,
      profiles,
      players: otherPlayers,
      harvestedCrops: this.getHarvestedCropList(),
      guardOnlineCount,
      roster,
      bots: botsSnapshot,
      matchState: this.getMatchState(),
      mapEvent: this.getMapEventState(),
      tactical: this.getTacticalSnapshot(now),
    });

    socket.to(this.socketRoomName).emit('player:joined', {
      player: this.serializePlayer(roomPlayer, now),
      guardOnlineCount,
      roster,
    });
    this.io.to(this.socketRoomName).emit('room:bots', botsSnapshot);

    console.log(
      `[GameRoom:${this.roomCode}] + ${auth.username}${isGuest ? ' (Guest)' : ''} (${role}) | ${this.players.size}/${this.maxPlayers} | Guards: ${roster.totalGuards} (${roster.humanGuards}P/${roster.botGuards}B) | Thieves: ${roster.totalThieves} (${roster.humanThieves}P/${roster.botThieves}B)`
    );
    return true;
  }

  public handlePlayerState(
    socketId: string,
    raw: Partial<PlayerSyncState> | undefined
  ): void {
    const p = this.players.get(socketId);
    if (!p || !raw) return;

    const now = Date.now();
    this.lastActiveAt = now;
    const dtSec = Math.min(0.25, Math.max(0, (now - p.lastStateAt) / 1000));
    p.lastStateAt = now;

    const isStunned = now < p.stunnedUntil;
    const isRooted = now < p.rootedUntil;
    const lockedMove = isStunned || isRooted;
    const nextX = lockedMove
      ? p.state.x
      : Math.max(-78, Math.min(78, finiteOr(raw.x, p.state.x)));
    const nextY = lockedMove
      ? 0
      : Math.max(0, Math.min(6, finiteOr(raw.y, p.state.y)));
    const nextZ = lockedMove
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
        Math.min(100, finiteOr(raw.flashlightRange, p.state.flashlightRange))
      ),
      flashlightHalfAngle: Math.max(
        0.2,
        Math.min(0.85, finiteOr(raw.flashlightHalfAngle, p.state.flashlightHalfAngle))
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
        p.matchEarned += GUARD_PATROL_SALARY_AMOUNT;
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
  }

  public handleDogSync(
    socketId: string,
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
  ): void {
    const p = this.players.get(socketId);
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

  public handleDogBark(
    socket: Socket,
    payload: { x?: number; z?: number; inBush?: boolean } | undefined
  ): void {
    const p = this.players.get(socket.id);
    if (!p || p.role !== 'guard' || !p.guardProfile.upgrades.hasDog) return;
    socket.to(this.socketRoomName).emit('dog:bark', {
      ownerSocketId: socket.id,
      ownerName: p.username,
      x: finiteOr(payload?.x, p.dogState?.x ?? p.state.x),
      z: finiteOr(payload?.z, p.dogState?.z ?? p.state.z),
      inBush: Boolean(payload?.inBush),
    });
  }

  public handleDogBite(
    socketId: string,
    payload: { targetSocketId?: string } | undefined
  ): void {
    const guard = this.players.get(socketId);
    if (!guard || guard.role !== 'guard' || !guard.guardProfile.upgrades.hasDog) return;
    if (!guard.dogState) return;

    const now = Date.now();
    if (now < guard.dogStunnedUntil) return;
    if (now - guard.lastDogBiteAt < 1050) return;

    const targetId = typeof payload?.targetSocketId === 'string' ? payload.targetSocketId : '';
    const dogStats = getGuardDogStats(guard.guardProfile.upgrades.dogLevel);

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

  public handleCropHarvest(
    socket: Socket,
    payload: { cropId?: string; cropType?: string } | undefined
  ): void {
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
      p.matchCropsStolen += 1;
      if (cropType === 'durian') p.matchDuriansStolen += 1;
    }

    this.markCropHarvested(cropId, socket.id, p.username, socket);
  }

  public handleCombatReload(socketId: string): void {
    const p = this.players.get(socketId);
    if (!p || p.role !== 'guard') return;
    const now = Date.now();
    if (p.reloadingUntil > 0 && now < p.reloadingUntil) return;
    if (p.reloadingUntil > 0 && now >= p.reloadingUntil) {
      p.ammoInMag = GUARD_MAG_CAPACITY;
      p.reloadingUntil = 0;
    }
    if (p.ammoInMag >= GUARD_MAG_CAPACITY) return;
    p.reloadingUntil = now + GUARD_RELOAD_MS;
  }

  public handleCombatShoot(
    socket: Socket,
    payload:
      | {
          origin?: { x: number; y: number; z: number };
          dir?: { x: number; y: number; z: number };
          speed?: number;
          aimHit?: {
            targetId?: string;
            targetKind?: 'human' | 'bot' | 'clone';
            isHeadshot?: boolean;
          };
        }
      | undefined
  ): void {
    const p = this.players.get(socket.id);
    if (!p || p.role !== 'guard' || !payload?.origin || !payload?.dir) return;

    const now = Date.now();
    if (now < p.stunnedUntil) return;

    // Enforce Guard 30-round magazine & 3.0s reload (auto-reload at 0 or manual [R]!)
    if (p.reloadingUntil > 0) {
      if (now < p.reloadingUntil - 120) return;
      p.ammoInMag = GUARD_MAG_CAPACITY;
      p.reloadingUntil = 0;
    }
    if (p.ammoInMag <= 0) {
      p.reloadingUntil = now + GUARD_RELOAD_MS;
      return;
    }

    const gunStats = getGuardGunStats(p.guardProfile.upgrades.gunLevel);
    if (now - p.lastShootAt < Math.max(80, gunStats.cooldownMs - 25)) return;
    p.lastShootAt = now;

    p.ammoInMag = Math.max(0, p.ammoInMag - 1);
    if (p.ammoInMag <= 0) {
      p.reloadingUntil = now + GUARD_RELOAD_MS;
    }

    // Sanity-clamp bullet origin close to Guard's authoritative position (allows sprinting + RTT!)
    const rawOx = finiteOr(payload.origin.x, p.state.x);
    const rawOy = finiteOr(payload.origin.y, p.state.y + 1.42);
    const rawOz = finiteOr(payload.origin.z, p.state.z);
    const oxDiff = Math.hypot(rawOx - p.state.x, rawOz - p.state.z);
    const origin =
      oxDiff <= 5.5
        ? { x: rawOx, y: Math.max(0.2, Math.min(6.0, rawOy)), z: rawOz }
        : { x: p.state.x, y: p.state.y + 1.42, z: p.state.z };

    const dx = finiteOr(payload.dir.x, 0);
    const dy = finiteOr(payload.dir.y, 0);
    const dz = finiteOr(payload.dir.z, 1);
    const len = Math.hypot(dx, dy, dz) || 1;
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    const speed = gunStats.bulletSpeed;
    const maxRange = 80;

    // Default tracer end point (instant hitscan line — overridden with exact hit impact point if we hit!)
    let hitPoint = {
      x: origin.x + dir.x * 65,
      y: Math.max(0.05, origin.y + dir.y * 65),
      z: origin.z + dir.z * 65,
    };
    if (dir.y < -0.005) {
      const tGround = -origin.y / dir.y;
      if (tGround > 0.5 && tGround < 65) {
        hitPoint = {
          x: origin.x + dir.x * tGround,
          y: 0.05,
          z: origin.z + dir.z * tGround,
        };
      }
    }

    const emitShotTracer = (didHitTarget: boolean) => {
      socket.to(this.socketRoomName).emit('combat:shot', {
        shooterId: socket.id,
        shooterName: p.username,
        origin,
        dir,
        hitPoint,
        hitscan: true,
        didHitTarget,
        speed,
      });
    };

    // 1. Lag-Compensated Instant FPS Hitscan (CrossFire / Valorant style — ZERO bullet travel delay!)
    const aimHit = payload.aimHit;
    if (aimHit && typeof aimHit.targetId === 'string' && aimHit.targetId.length > 0) {
      const validateRayHit = (
        tx: number,
        ty: number,
        tz: number,
        claimedHead: boolean
      ): { valid: boolean; confirmedHead: boolean; impactPoint: { x: number; y: number; z: number } } => {
        const toX = tx - origin.x;
        const toY = ty + 1.0 - origin.y;
        const toZ = tz - origin.z;
        const along = toX * dir.x + toY * dir.y + toZ * dir.z;
        if (along < -1.5 || along > maxRange) {
          return { valid: false, confirmedHead: false, impactPoint: hitPoint };
        }

        const clampedAlong = Math.max(0, along);
        const rx = origin.x + dir.x * clampedAlong;
        const ry = origin.y + dir.y * clampedAlong;
        const rz = origin.z + dir.z * clampedAlong;
        const horizMiss = Math.hypot(rx - tx, rz - tz);
        // Generous lag-compensation envelope for 10.6m/s runners over ~300ms Render RTT + 80ms bot sync
        if (horizMiss > 4.6) {
          return { valid: false, confirmedHead: false, impactPoint: hitPoint };
        }

        const relY = ry - ty;
        if (relY < -1.2 || relY > 3.2) {
          return { valid: false, confirmedHead: false, impactPoint: hitPoint };
        }

        const confirmedHead = Boolean(claimedHead) && relY >= 0.92;
        return {
          valid: true,
          confirmedHead,
          impactPoint: { x: tx, y: ty + (confirmedHead ? 1.56 : 1.02), z: tz },
        };
      };

      if (aimHit.targetKind === 'clone') {
        const cloneIdx = this.clones.findIndex((c) => c.id === aimHit.targetId);
        if (cloneIdx >= 0) {
          const c = this.clones[cloneIdx];
          const check = validateRayHit(c.x, c.y, c.z, false);
          if (check.valid) {
            hitPoint = check.impactPoint;
            emitShotTracer(true);
            const popped = this.clones.splice(cloneIdx, 1)[0];
            this.io.to(this.socketRoomName).emit('tactical:clone_popped', {
              cloneId: popped.id,
              ownerName: popped.ownerName,
              shooterName: p.username,
              x: popped.x,
              z: popped.z,
              taunt: '💨 Lêu lêu! Trúng ảnh phân thân rồi!',
            });
            return;
          }
        }
      } else if (aimHit.targetKind === 'human') {
        const victim = this.players.get(aimHit.targetId);
        if (
          victim &&
          victim.role === 'thief' &&
          victim.socketId !== socket.id &&
          now >= victim.respawnShieldUntil &&
          !this.worldSim.isInSafeZone(victim.state.x, victim.state.z)
        ) {
          const check = validateRayHit(
            victim.state.x,
            victim.state.y,
            victim.state.z,
            Boolean(aimHit.isHeadshot)
          );
          if (check.valid) {
            hitPoint = check.impactPoint;
            emitShotTracer(true);
            const dmg = check.confirmedHead ? gunStats.headDamage : gunStats.bodyDamage;
            void this.applyPvpDamageToThief(p, victim, dmg, 'gun', now, check.confirmedHead);
            return;
          }
        }
      } else if (aimHit.targetKind === 'bot') {
        const bot = this.botEngine.getThiefBotById(aimHit.targetId);
        if (bot && bot.fsmState !== 'DEAD') {
          const check = validateRayHit(bot.x, bot.y, bot.z, Boolean(aimHit.isHeadshot));
          if (check.valid) {
            hitPoint = check.impactPoint;
            emitShotTracer(true);
            const dmg = check.confirmedHead ? gunStats.headDamage : gunStats.bodyDamage;
            void this.applyGuardHitOnThiefBot(
              p,
              bot.id,
              dmg,
              'gun',
              p.state.x,
              p.state.z,
              check.confirmedHead
            );
            return;
          }
        }
      }
    }

    // 2. Instant Analytical Server Hitscan Raycast (even without aimHit — ZERO slow traveling bullets!)
    const raySphereT = (cx: number, cy: number, cz: number, r: number): number | null => {
      const ocx = origin.x - cx;
      const ocy = origin.y - cy;
      const ocz = origin.z - cz;
      const b = ocx * dir.x + ocy * dir.y + ocz * dir.z;
      const c = ocx * ocx + ocy * ocy + ocz * ocz - r * r;
      const disc = b * b - c;
      if (disc < 0) return null;
      const sqrtD = Math.sqrt(disc);
      let t = -b - sqrtD;
      if (t < 0.05) t = -b + sqrtD;
      return t >= 0.05 && t <= maxRange ? t : null;
    };

    let bestDist = maxRange + 1;
    let bestKind: 'none' | 'clone' | 'human' | 'bot' = 'none';
    let bestCloneIdx = -1;
    let bestHuman: RoomPlayer | null = null;
    let bestBotId: string | null = null;
    let bestHeadshot = false;

    // 2a. Decoy Clones
    for (let ci = 0; ci < this.clones.length; ci++) {
      const cl = this.clones[ci];
      const t = raySphereT(cl.x, cl.y + 1.0, cl.z, 0.72);
      if (t !== null && t < bestDist) {
        bestDist = t;
        bestKind = 'clone';
        bestCloneIdx = ci;
        bestHeadshot = false;
      }
    }

    // 2b. Human Thieves (protected in Safe Zone & spawn shield)
    for (const candidate of this.players.values()) {
      if (candidate.role !== 'thief') continue;
      if (candidate.socketId === socket.id) continue;
      if (now < candidate.respawnShieldUntil) continue;
      if (this.worldSim.isInSafeZone(candidate.state.x, candidate.state.z)) continue;

      const tHead = raySphereT(candidate.state.x, candidate.state.y + 1.56, candidate.state.z, 0.5);
      const tChest = raySphereT(candidate.state.x, candidate.state.y + 1.02, candidate.state.z, 0.62);
      const tLegs = raySphereT(candidate.state.x, candidate.state.y + 0.48, candidate.state.z, 0.56);
      let tBody: number | null = tChest;
      if (tLegs !== null && (tBody === null || tLegs < tBody)) tBody = tLegs;

      if (tHead !== null && (tBody === null || tHead <= tBody + 0.35)) {
        if (tHead < bestDist) {
          bestDist = tHead;
          bestKind = 'human';
          bestHuman = candidate;
          bestHeadshot = true;
        }
      } else if (tBody !== null && tBody < bestDist) {
        bestDist = tBody;
        bestKind = 'human';
        bestHuman = candidate;
        bestHeadshot = false;
      }
    }

    // 2c. Online Bot Thieves
    const botRayHit = this.botEngine.raycastThiefBots(origin, dir, Math.min(maxRange, bestDist));
    if (botRayHit && botRayHit.dist < bestDist) {
      bestDist = botRayHit.dist;
      bestKind = 'bot';
      bestBotId = botRayHit.bot.id;
      bestHeadshot = botRayHit.isHeadshot;
    }

    if (bestKind !== 'none') {
      hitPoint = {
        x: origin.x + dir.x * bestDist,
        y: origin.y + dir.y * bestDist,
        z: origin.z + dir.z * bestDist,
      };
      emitShotTracer(true);

      if (bestKind === 'clone' && bestCloneIdx >= 0) {
        const popped = this.clones.splice(bestCloneIdx, 1)[0];
        this.io.to(this.socketRoomName).emit('tactical:clone_popped', {
          cloneId: popped.id,
          ownerName: popped.ownerName,
          shooterName: p.username,
          x: popped.x,
          z: popped.z,
          taunt: '💨 Lêu lêu! Trúng ảnh phân thân rồi!',
        });
      } else if (bestKind === 'human' && bestHuman) {
        const dmg = bestHeadshot ? gunStats.headDamage : gunStats.bodyDamage;
        void this.applyPvpDamageToThief(p, bestHuman, dmg, 'gun', now, bestHeadshot);
      } else if (bestKind === 'bot' && bestBotId) {
        const dmg = bestHeadshot ? gunStats.headDamage : gunStats.bodyDamage;
        void this.applyGuardHitOnThiefBot(
          p,
          bestBotId,
          dmg,
          'gun',
          p.state.x,
          p.state.z,
          bestHeadshot
        );
      }
      return;
    }

    // Missed open-air shot: broadcast instant tracer streak only (no slow projectile!)
    emitShotTracer(false);
  }

  public handleCombatMelee(
    socketId: string,
    payload:
      | {
          origin?: { x: number; y: number; z: number };
          dir?: { x: number; z: number };
          weapon?: 'knife' | 'stick';
        }
      | undefined
  ): void {
    const attacker = this.players.get(socketId);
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

    const botRes = this.botEngine.applyThiefMeleeToBots(ox, oz, fwdX, fwdZ, range, weapon);
    if (botRes.guardStunned > 0 || botRes.wolfStunned > 0) {
      attacker.socket.emit('bot:melee_stun', botRes);
    }
  }

  public async handleThiefSell(
    socketId: string,
    payload: { cropType?: 'all' | CropType } | undefined,
    ack?: (res: {
      ok: boolean;
      error?: string;
      earned?: number;
      totalSold?: number;
      profile?: ThiefProfile;
      inventory?: CropInventory;
    }) => void
  ): Promise<void> {
    const p = this.players.get(socketId);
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

    const mult = this.mapEvent.rewardMultiplier;
    earned = Math.round(earned * mult);
    p.thiefProfile.money += earned;
    p.thiefProfile.stats.totalEarned += earned;
    p.matchEarned += earned;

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

  public async handleThiefBuyTool(
    socketId: string,
    payload: { tool?: ThiefToolKey } | undefined,
    ack?: (res: { ok: boolean; error?: string; profile?: ThiefProfile }) => void
  ): Promise<void> {
    const p = this.players.get(socketId);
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

  public async handleThiefBuyUpgrade(
    socketId: string,
    payload: { key?: ThiefUpgradeKey } | undefined,
    ack?: (res: {
      ok: boolean;
      error?: string;
      newLevel?: number;
      profile?: ThiefProfile;
    }) => void
  ): Promise<void> {
    const p = this.players.get(socketId);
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

  public handleThiefEquip(
    socketId: string,
    payload: { weapon?: 'knife' | 'stick' } | undefined
  ): void {
    const p = this.players.get(socketId);
    if (!p || p.role !== 'thief') return;
    const w = payload?.weapon;
    if (w === 'knife' && p.thiefProfile.upgrades.hasKnife) {
      p.thiefProfile.upgrades.equippedWeapon = 'knife';
    } else if (w === 'stick' && p.thiefProfile.upgrades.hasStick) {
      p.thiefProfile.upgrades.equippedWeapon = 'stick';
    } else {
      return;
    }
  }

  public async handleGuardBuy(
    socketId: string,
    payload: { item?: GuardShopItemKey } | undefined,
    ack?: (res: {
      ok: boolean;
      error?: string;
      newLevel?: number;
      profile?: GuardProfile;
    }) => void
  ): Promise<void> {
    const p = this.players.get(socketId);
    if (!p || p.role !== 'guard') {
      ack?.({ ok: false, error: 'Chỉ Phe Bảo Vệ mới mở được Cửa Hàng Bảo Vệ.' });
      return;
    }
    const item = payload?.item;
    if (item === 'flashlightLevel') {
      ack?.({ ok: false, error: 'Đèn pin Bảo Vệ đã đạt tầm tối đa (76m · 32°) sẵn ngay đầu trận!' });
      return;
    }
    if (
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

  // =========================================================================
  // PHASE B: GOLDEN DURIAN EVENT, TACTICAL GADGETS & QUICK-CHAT / EMOTES
  // =========================================================================

  public async handleClaimGoldenDurian(
    socketId: string,
    ack?: (res: { ok: boolean; error?: string; reward?: number; profile?: ThiefProfile }) => void
  ): Promise<void> {
    const p = this.players.get(socketId);
    if (!p || p.role !== 'thief') {
      ack?.({ ok: false, error: 'Chỉ Phe Ăn Trộm mới hái được Sầu Riêng Hoàng Kim!' });
      return;
    }
    const gd = this.mapEvent.goldenDurian;
    if (this.mapEvent.kind !== 'golden_durian' || !gd) {
      ack?.({ ok: false, error: 'Sầu Riêng Hoàng Kim đã bị người khác giật mất!' });
      return;
    }
    const dist = Math.hypot(p.state.x - gd.x, p.state.z - gd.z);
    if (dist > 4.8) {
      ack?.({ ok: false, error: 'Hãy lại gần Sầu Riêng Hoàng Kim hơn!' });
      return;
    }

    const reward = Math.round(gd.value * this.mapEvent.rewardMultiplier);
    p.thiefProfile.money += reward;
    p.thiefProfile.stats.totalEarned += reward;
    p.thiefProfile.stats.cropsStolen += 1;
    p.matchEarned += reward;
    p.matchCropsStolen += 1;
    p.matchDuriansStolen += 1;

    this.mapEvent = {
      kind: 'none',
      remainingSec: 0,
      rewardMultiplier: 1,
      wolfSpeedMultiplier: 1,
      goldenDurian: null,
    };
    this.nextEventInSec = NEXT_EVENT_INTERVAL_SEC;

    await savePlayerProfile(
      p.userId,
      'thief',
      p.thiefProfile.money,
      p.thiefProfile.upgrades,
      p.thiefProfile.stats
    ).catch(() => {});

    this.io.to(this.socketRoomName).emit('event:claimed', {
      winnerSocketId: p.socketId,
      winnerName: p.username,
      reward,
      x: gd.x,
      z: gd.z,
    });
    this.io.to(this.socketRoomName).emit('event:state', this.getMapEventState());
    ack?.({ ok: true, reward, profile: p.thiefProfile });
  }

  public handleTacticalUse(
    socket: Socket,
    payload: { gadget?: TacticalGadgetKey; dirX?: number; dirZ?: number } | undefined,
    ack?: (res: { ok: boolean; error?: string; cooldownSec?: number }) => void
  ): void {
    const p = this.players.get(socket.id);
    if (!p || !payload?.gadget) {
      ack?.({ ok: false, error: 'Kỹ năng không hợp lệ.' });
      return;
    }

    const g = payload.gadget;
    const now = Date.now();
    if (now < p.stunnedUntil) {
      ack?.({ ok: false, error: 'Đang bị choáng — không thể dùng vật phẩm!' });
      return;
    }

    const thiefGadgets: TacticalGadgetKey[] = ['bait', 'smoke', 'clone'];
    const guardGadgets: TacticalGadgetKey[] = ['trap', 'whistle'];
    if (p.role === 'thief' && !thiefGadgets.includes(g)) {
      ack?.({ ok: false, error: 'Vật phẩm này chỉ dành cho Phe Ăn Trộm.' });
      return;
    }
    if (p.role === 'guard' && !guardGadgets.includes(g)) {
      ack?.({ ok: false, error: 'Vật phẩm này chỉ dành cho Phe Bảo Vệ.' });
      return;
    }

    const readyAt = p.gadgetCooldowns[g] ?? 0;
    if (now < readyAt) {
      const rem = Math.ceil((readyAt - now) / 1000);
      ack?.({ ok: false, error: `Đang hồi chiêu (${rem}s)...` });
      return;
    }

    const rawDx = finiteOr(payload.dirX, Math.sin(p.state.yaw));
    const rawDz = finiteOr(payload.dirZ, Math.cos(p.state.yaw));
    const len = Math.hypot(rawDx, rawDz) || 1;
    const fwdX = rawDx / len;
    const fwdZ = rawDz / len;

    const cdMs = GADGET_COOLDOWNS_MS[g];
    p.gadgetCooldowns[g] = now + cdMs;

    if (g === 'bait') {
      const tx = Math.max(-75, Math.min(75, p.state.x + fwdX * 4.8));
      const tz = Math.max(-75, Math.min(75, p.state.z + fwdZ * 4.8));
      this.baits.push({
        id: `bait_${this.tacticalSeq++}`,
        ownerSocketId: p.socketId,
        x: tx,
        z: tz,
        expiresAt: now + 4500,
      });
    } else if (g === 'smoke') {
      const tx = Math.max(-75, Math.min(75, p.state.x + fwdX * 1.8));
      const tz = Math.max(-75, Math.min(75, p.state.z + fwdZ * 1.8));
      this.smokes.push({
        id: `smoke_${this.tacticalSeq++}`,
        ownerSocketId: p.socketId,
        x: tx,
        z: tz,
        radius: 6.5,
        expiresAt: now + 6500,
      });
    } else if (g === 'clone') {
      const cx = Math.max(-75, Math.min(75, p.state.x + fwdX * 0.7));
      const cz = Math.max(-75, Math.min(75, p.state.z + fwdZ * 0.7));
      this.clones.push({
        id: `clone_${this.tacticalSeq++}`,
        ownerSocketId: p.socketId,
        ownerName: p.username,
        modelFile: p.characterModel,
        x: cx,
        y: 0,
        z: cz,
        yaw: Math.atan2(fwdX, fwdZ),
        isJumping: false,
        jumpElapsed: 0,
        jumpCooldown: 0,
        expiresAt: now + 7000,
      });
    } else if (g === 'trap') {
      if (this.worldSim.isInSafeZone(p.state.x, p.state.z)) {
        p.gadgetCooldowns[g] = 0;
        ack?.({ ok: false, error: 'Vị trí này đất quá cứng, hãy đặt bẫy ở chỗ khác!' });
        return;
      }
      // Keep max 5 active bear traps per Guard (oldest auto-replaced)
      const owned = this.traps.filter((t) => t.ownerSocketId === p.socketId);
      if (owned.length >= 5) {
        const oldestIdx = this.traps.findIndex((t) => t.id === owned[0].id);
        if (oldestIdx >= 0) this.traps.splice(oldestIdx, 1);
      }
      this.traps.push({
        id: `trap_${this.tacticalSeq++}`,
        ownerSocketId: p.socketId,
        ownerName: p.username,
        x: p.state.x,
        z: p.state.z,
        expiresAt: now + 60_000,
      });
    } else if (g === 'whistle') {
      // Scan nearest Thief (Human or Bot Thief!) within 55m & mark for ALL Guards for 5s!
      let bestTarget: { id: string; name: string; x: number; z: number; dist: number } | null = null;
      for (const cand of this.players.values()) {
        if (cand.role !== 'thief') continue;
        if (this.worldSim.isInSafeZone(cand.state.x, cand.state.z)) continue;
        const d = Math.hypot(cand.state.x - p.state.x, cand.state.z - p.state.z);
        if (d <= 55 && (!bestTarget || d < bestTarget.dist)) {
          bestTarget = { id: cand.socketId, name: cand.username, x: cand.state.x, z: cand.state.z, dist: d };
        }
      }
      for (const tb of this.botEngine.getAliveThiefBots()) {
        if (this.worldSim.isInSafeZone(tb.x, tb.z)) continue;
        const d = Math.hypot(tb.x - p.state.x, tb.z - p.state.z);
        if (d <= 55 && (!bestTarget || d < bestTarget.dist)) {
          bestTarget = { id: tb.id, name: tb.name, x: tb.x, z: tb.z, dist: d };
        }
      }

      if (bestTarget) {
        this.whistleMarks.push({
          id: `mark_wh_${this.tacticalSeq++}`,
          targetId: bestTarget.id,
          targetName: bestTarget.name,
          x: bestTarget.x,
          z: bestTarget.z,
          expiresAt: now + 5000,
          reason: 'whistle',
        });
      }
      this.io.to(this.socketRoomName).emit('tactical:whistle', {
        guardName: p.username,
        foundTargetName: bestTarget?.name ?? null,
        x: bestTarget?.x ?? p.state.x,
        z: bestTarget?.z ?? p.state.z,
      });
    }

    this.io.to(this.socketRoomName).emit('room:tactical', this.getTacticalSnapshot(now));
    ack?.({ ok: true, cooldownSec: Math.round(cdMs / 1000) });
  }

  public handleEmote(
    socket: Socket,
    payload: { emoteId?: string } | undefined
  ): void {
    const p = this.players.get(socket.id);
    if (!p || !payload?.emoteId) return;
    const key = payload.emoteId as EmotePresetId;
    const preset = EMOTE_PRESETS[key];
    if (!preset) return;

    const now = Date.now();
    if (now - p.lastEmoteAt < 1400) return;
    p.lastEmoteAt = now;

    this.io.to(this.socketRoomName).emit('chat:emote', {
      senderSocketId: p.socketId,
      senderName: p.username,
      role: p.role,
      emoteId: key,
      text: preset.text,
      x: Number(p.state.x.toFixed(2)),
      z: Number(p.state.z.toFixed(2)),
      danceSec: preset.danceSec,
    });
  }

  public removePlayer(socketId: string): void {
    const p = this.players.get(socketId);
    if (!p) return;

    if (!p.isGuest && (p.matchEarned > 0 || p.matchThievesCaught > 0 || p.matchDuriansStolen > 0)) {
      void recordMatchLeaderboardEntry({
        userId: p.userId,
        username: p.username,
        role: p.role,
        moneyEarned: p.matchEarned,
        duriansStolen: p.matchDuriansStolen,
        thievesCaught: p.matchThievesCaught,
        isMvp: false,
      });
    }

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
    p.socket.leave(this.socketRoomName);
    this.lastActiveAt = Date.now();

    const roster = this.rebalanceBots();
    const guardOnlineCount = this.getGuardOnlineCount();
    this.io.to(this.socketRoomName).emit('player:left', {
      socketId,
      username: p.username,
      guardOnlineCount,
      roster,
    });
    if (this.players.size > 0) {
      this.io.to(this.socketRoomName).emit('room:bots', this.botEngine.getSnapshot());
    }
    console.log(
      `[GameRoom:${this.roomCode}] - ${p.username} (${p.role}) | ${this.players.size}/${this.maxPlayers} | Guards: ${roster.totalGuards} (${roster.humanGuards}P/${roster.botGuards}B) | Thieves: ${roster.totalThieves} (${roster.humanThieves}P/${roster.botThieves}B)`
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
