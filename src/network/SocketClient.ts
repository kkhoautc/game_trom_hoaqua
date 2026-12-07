import { io, type Socket } from 'socket.io-client';
import type {
  CropInventory,
  CropType,
  EmoteBroadcastPayload,
  EmotePresetId,
  MapEventState,
  MatchStateSnapshot,
  MatchSummaryPayload,
  RoomRoster,
  TacticalGadgetKey,
  TacticalWorldSnapshot,
} from '../types';
import type {
  AuthUser,
  GuardProfile,
  PlayerRole,
  ThiefProfile,
  UserProfiles,
} from './ApiClient';

export type GuardShopItemKey =
  | 'flashlightLevel'
  | 'buyDog'
  | 'dogLevel'
  | 'bootsLevel'
  | 'gunLevel';

export type ThiefUpgradeKey = 'backpackLevel' | 'toolLevel' | 'bootsLevel' | 'armorLevel';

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
  isGuest?: boolean;
  role: PlayerRole;
  characterModel?: string;
  state: PlayerSyncState;
  dog?: SerializedPlayerDog;
}

export interface SerializedGuardBot {
  id: string;
  role: 'farmer' | 'patrol';
  state: 'PATROL' | 'ALERT' | 'CHASE_SHOOT' | 'RETURN' | 'STUNNED';
  x: number;
  y: number;
  z: number;
  yaw: number;
  isMoving: boolean;
  isJumping: boolean;
  stunRemaining: number;
}

export interface SerializedWolfBot {
  id: string;
  masterId: string;
  state: 'FOLLOW' | 'CHASE' | 'STUNNED' | 'RETURN';
  x: number;
  y: number;
  z: number;
  yaw: number;
  isJumping: boolean;
  stunRemaining: number;
}

export interface SerializedThiefBot {
  id: string;
  name: string;
  modelFile: string;
  fsmState: 'SEEK_CROP' | 'HARVEST' | 'FLEE_HIDE' | 'SELL' | 'DEAD';
  x: number;
  y: number;
  z: number;
  yaw: number;
  isMoving: boolean;
  isSprinting: boolean;
  isJumping: boolean;
  isFlashlightOn: boolean;
  isHiddenInBush: boolean;
  isHarvesting: boolean;
  harvestNoiseRadius: number;
  equippedWeapon?: 'knife' | 'stick';
  isAttacking?: boolean;
  hp: number;
  maxHp: number;
}

export interface RoomBotsSnapshot {
  roster: RoomRoster;
  guardBots: SerializedGuardBot[];
  wolfBots: SerializedWolfBot[];
  thiefBots: SerializedThiefBot[];
}

export interface RoomJoinOptions {
  roomCode?: string;
  createPrivate?: boolean;
  useMatchmaking?: boolean;
}

export interface MatchmakingStatusPayload {
  remainingSec: number;
  totalSec: number;
  queuedCount: number;
  guardCount: number;
  thiefCount: number;
  players: Array<{ username: string; role: PlayerRole }>;
}

export interface RoomInitPayload {
  selfSocketId: string;
  roomCode: string;
  isPrivate: boolean;
  maxPlayers: number;
  mapSeed: number;
  role: PlayerRole;
  user: Pick<AuthUser, 'id' | 'username' | 'isGuest'>;
  profile: ThiefProfile | GuardProfile;
  profiles: UserProfiles;
  players: SerializedRoomPlayer[];
  harvestedCrops: Array<{ cropId: string; remainingSec: number }>;
  guardOnlineCount: number;
  roster?: RoomRoster;
  bots?: RoomBotsSnapshot;
  matchState?: MatchStateSnapshot;
  mapEvent?: MapEventState;
  tactical?: TacticalWorldSnapshot;
}

export interface GuardAimHitPayload {
  targetId: string;
  targetKind: 'human' | 'bot' | 'clone';
  isHeadshot: boolean;
}

export interface RemoteShotPayload {
  shooterId: string;
  shooterName: string;
  origin: { x: number; y: number; z: number };
  dir: { x: number; y: number; z: number };
  hitPoint?: { x: number; y: number; z: number };
  hitscan?: boolean;
  didHitTarget?: boolean;
  speed: number;
}

export interface PvpHitPayload {
  source: 'gun' | 'dog';
  isHeadshot?: boolean;
  attackerSocketId: string;
  attackerName: string;
  victimSocketId: string;
  victimName: string;
  appliedDamage: number;
  remainingHp: number;
  killed: boolean;
  hitReward: number;
  killBonus: number;
  totalGuardReward: number;
  dropped: CropInventory;
  totalDropped: number;
  droppedValue: number;
  remainingInventory: CropInventory;
  guardProfile: GuardProfile;
}

export interface PvpKillPayload {
  guardName: string;
  thiefName: string;
  source: 'gun' | 'dog';
  totalReward: number;
  droppedValue: number;
}

export interface PvpStunnedPayload {
  targetSocketId: string;
  targetName: string;
  attackerSocketId: string;
  attackerName: string;
  durationSec: number;
  weapon: 'knife' | 'stick';
}

export interface DogStunnedPayload {
  ownerSocketId: string;
  ownerName: string;
  attackerSocketId: string;
  attackerName: string;
  durationSec: number;
  weapon: 'knife' | 'stick';
}

export interface DogBarkPayload {
  ownerSocketId: string;
  ownerName: string;
  x: number;
  z: number;
  inBush: boolean;
}

export interface SocketClientCallbacks {
  onRoomInit?: (payload: RoomInitPayload) => void;
  onJoinError?: (message: string) => void;
  onMatchmakingStatus?: (status: MatchmakingStatusPayload) => void;
  onMatchmakingCancelled?: (reason?: string) => void;
  onPlayerJoined?: (payload: {
    player: SerializedRoomPlayer;
    guardOnlineCount: number;
    roster?: RoomRoster;
  }) => void;
  onPlayerLeft?: (payload: {
    socketId: string;
    username: string;
    guardOnlineCount: number;
    roster?: RoomRoster;
  }) => void;
  onPlayersSync?: (players: SerializedRoomPlayer[]) => void;
  onRoomBots?: (snapshot: RoomBotsSnapshot) => void;
  onBotAlert?: (payload: { botId: string; reason: string }) => void;
  onBotMeleeStun?: (payload: {
    guardStunned: number;
    wolfStunned: number;
    wolfStunSec: number;
  }) => void;
  onCropHarvested?: (payload: {
    cropId: string;
    bySocketId: string;
    byUsername: string;
    remainingSec: number;
  }) => void;
  onCropRespawn?: (payload: { cropId: string }) => void;
  onCombatShot?: (payload: RemoteShotPayload) => void;
  onPvpHit?: (payload: PvpHitPayload) => void;
  onPvpKill?: (payload: PvpKillPayload) => void;
  onPvpStunned?: (payload: PvpStunnedPayload) => void;
  onDogStunned?: (payload: DogStunnedPayload) => void;
  onDogBark?: (payload: DogBarkPayload) => void;
  onGuardSalary?: (payload: { amount: number; money: number; profile?: GuardProfile }) => void;
  onMatchState?: (state: MatchStateSnapshot) => void;
  onMatchEnded?: (summary: MatchSummaryPayload) => void;
  onMatchStarted?: (payload: {
    matchNumber: number;
    durationSec: number;
    resetProfiles?: UserProfiles;
  }) => void;
  onMapEventState?: (state: MapEventState) => void;
  onEventClaimed?: (payload: {
    winnerSocketId: string;
    winnerName: string;
    reward: number;
    x: number;
    z: number;
  }) => void;
  onTacticalSync?: (snapshot: TacticalWorldSnapshot) => void;
  onClonePopped?: (payload: {
    cloneId: string;
    ownerName: string;
    shooterName: string;
    x: number;
    z: number;
    taunt: string;
  }) => void;
  onTrapTriggered?: (payload: {
    trapId: string;
    victimSocketId: string;
    victimName: string;
    ownerName: string;
    rootSec: number;
    x: number;
    z: number;
  }) => void;
  onWhistle?: (payload: {
    guardName: string;
    foundTargetName: string | null;
    x: number;
    z: number;
  }) => void;
  onEmote?: (payload: EmoteBroadcastPayload) => void;
  onSessionReplaced?: (reason: string) => void;
  onDisconnect?: (reason: string) => void;
}

export class SocketClient {
  private socket: Socket | null = null;
  private selfSocketId: string | null = null;
  private readonly serverUrl: string;
  private pendingJoin: {
    token: string;
    role: PlayerRole;
    characterModel?: string;
    roomCode?: string;
    createPrivate?: boolean;
    useMatchmaking?: boolean;
  } | null = null;

  constructor(
    private readonly callbacks: SocketClientCallbacks = {},
    serverUrl?: string
  ) {
    const envUrl = (import.meta.env.VITE_SERVER_URL as string | undefined)?.trim();
    this.serverUrl = (serverUrl || envUrl || 'http://localhost:3001').replace(/\/+$/, '');
  }

  public isConnected(): boolean {
    return Boolean(this.socket?.connected);
  }

  public getSelfSocketId(): string | null {
    return this.selfSocketId;
  }

  private emitPendingJoin(socket: Socket): void {
    if (!this.pendingJoin) return;
    if (
      this.pendingJoin.useMatchmaking &&
      !this.pendingJoin.roomCode &&
      !this.pendingJoin.createPrivate
    ) {
      socket.emit('matchmaking:join', {
        token: this.pendingJoin.token,
        role: this.pendingJoin.role,
        characterModel: this.pendingJoin.characterModel,
      });
    } else {
      socket.emit('join_game', this.pendingJoin);
    }
  }

  public connectAndJoin(
    token: string,
    role: PlayerRole,
    characterModel?: string,
    roomOpts?: RoomJoinOptions
  ): void {
    this.pendingJoin = {
      token,
      role,
      characterModel,
      roomCode: roomOpts?.roomCode,
      createPrivate: roomOpts?.createPrivate,
      useMatchmaking: roomOpts?.useMatchmaking,
    };

    if (this.socket) {
      if (this.socket.connected) {
        this.emitPendingJoin(this.socket);
      } else {
        this.socket.connect();
      }
      return;
    }

    const socket = io(this.serverUrl, {
      transports: ['websocket', 'polling'],
      autoConnect: true,
      reconnection: true,
      reconnectionDelay: 1000,
    });
    this.socket = socket;

    socket.on('connect', () => {
      this.selfSocketId = socket.id ?? null;
      this.emitPendingJoin(socket);
    });

    socket.on('connect_error', (err) => {
      this.callbacks.onJoinError?.(
        `Không kết nối được Socket.IO (${err.message}).`
      );
    });

    socket.on('matchmaking:status', (status: MatchmakingStatusPayload) => {
      this.callbacks.onMatchmakingStatus?.(status);
    });

    socket.on('matchmaking:cancelled', (payload?: { reason?: string }) => {
      this.pendingJoin = null;
      this.callbacks.onMatchmakingCancelled?.(payload?.reason);
    });

    socket.on('room:init', (payload: RoomInitPayload) => {
      this.selfSocketId = payload.selfSocketId;
      // Once matched into a real room, future reconnects should re-join that room code instead of re-queuing
      if (this.pendingJoin) {
        this.pendingJoin = {
          ...this.pendingJoin,
          useMatchmaking: false,
          roomCode: payload.roomCode,
          createPrivate: false,
        };
      }
      this.callbacks.onRoomInit?.(payload);
    });

    socket.on('join_error', (payload: { error?: string }) => {
      this.callbacks.onJoinError?.(payload?.error ?? 'Không thể vào phòng chơi.');
    });

    socket.on('player:joined', (payload) => {
      this.callbacks.onPlayerJoined?.(payload);
    });

    socket.on('player:left', (payload) => {
      this.callbacks.onPlayerLeft?.(payload);
    });

    socket.on('room:players', (players: SerializedRoomPlayer[]) => {
      this.callbacks.onPlayersSync?.(players);
    });

    socket.on('room:bots', (snapshot: RoomBotsSnapshot) => {
      this.callbacks.onRoomBots?.(snapshot);
    });

    socket.on('bot:alert', (payload: { botId: string; reason: string }) => {
      this.callbacks.onBotAlert?.(payload);
    });

    socket.on('bot:melee_stun', (payload) => {
      this.callbacks.onBotMeleeStun?.(payload);
    });

    socket.on('crop:harvested', (payload) => {
      this.callbacks.onCropHarvested?.(payload);
    });

    socket.on('crop:respawn', (payload) => {
      this.callbacks.onCropRespawn?.(payload);
    });

    socket.on('combat:shot', (payload: RemoteShotPayload) => {
      this.callbacks.onCombatShot?.(payload);
    });

    socket.on('pvp:hit', (payload: PvpHitPayload) => {
      this.callbacks.onPvpHit?.(payload);
    });

    socket.on('pvp:kill', (payload: PvpKillPayload) => {
      this.callbacks.onPvpKill?.(payload);
    });

    socket.on('pvp:stunned', (payload: PvpStunnedPayload) => {
      this.callbacks.onPvpStunned?.(payload);
    });

    socket.on('dog:stunned', (payload: DogStunnedPayload) => {
      this.callbacks.onDogStunned?.(payload);
    });

    socket.on('dog:bark', (payload: DogBarkPayload) => {
      this.callbacks.onDogBark?.(payload);
    });

    socket.on('guard:salary', (payload: { amount: number; money: number; profile?: GuardProfile }) => {
      this.callbacks.onGuardSalary?.(payload);
    });

    socket.on('match:state', (state: MatchStateSnapshot) => {
      this.callbacks.onMatchState?.(state);
    });

    socket.on('match:ended', (summary: MatchSummaryPayload) => {
      this.callbacks.onMatchEnded?.(summary);
    });

    socket.on(
      'match:started',
      (payload: { matchNumber: number; durationSec: number; resetProfiles?: UserProfiles }) => {
        this.callbacks.onMatchStarted?.(payload);
      }
    );

    socket.on('event:state', (state: MapEventState) => {
      this.callbacks.onMapEventState?.(state);
    });

    socket.on('event:claimed', (payload) => {
      this.callbacks.onEventClaimed?.(payload);
    });

    socket.on('room:tactical', (snapshot: TacticalWorldSnapshot) => {
      this.callbacks.onTacticalSync?.(snapshot);
    });

    socket.on('tactical:clone_popped', (payload) => {
      this.callbacks.onClonePopped?.(payload);
    });

    socket.on('tactical:trap_triggered', (payload) => {
      this.callbacks.onTrapTriggered?.(payload);
    });

    socket.on('tactical:whistle', (payload) => {
      this.callbacks.onWhistle?.(payload);
    });

    socket.on('chat:emote', (payload: EmoteBroadcastPayload) => {
      this.callbacks.onEmote?.(payload);
    });

    socket.on('session:replaced', (payload: { reason?: string }) => {
      this.pendingJoin = null;
      this.callbacks.onSessionReplaced?.(
        payload?.reason ?? 'Tài khoản đã được mở ở nơi khác.'
      );
    });

    socket.on('disconnect', (reason) => {
      this.callbacks.onDisconnect?.(reason);
    });
  }

  public sendPlayerState(state: PlayerSyncState): void {
    if (!this.socket?.connected) return;
    this.socket.emit('player:state', state);
  }

  public sendDogSync(dog: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    state: 'FOLLOW' | 'CHASE' | 'STUNNED' | 'RETURN';
    isJumping: boolean;
  }): void {
    if (!this.socket?.connected) return;
    this.socket.emit('dog:sync', dog);
  }

  public emitDogBark(x: number, z: number, inBush: boolean): void {
    if (!this.socket?.connected) return;
    this.socket.emit('dog:bark', { x, z, inBush });
  }

  public emitDogBite(targetSocketId: string): void {
    if (!this.socket?.connected) return;
    this.socket.emit('combat:dog_bite', { targetSocketId });
  }

  public emitCropHarvest(cropId: string, cropType: string): void {
    if (!this.socket?.connected) return;
    this.socket.emit('crop:harvest', { cropId, cropType });
  }

  public emitShoot(
    origin: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    speed: number,
    aimHit?: GuardAimHitPayload
  ): void {
    if (!this.socket?.connected) return;
    this.socket.emit('combat:shoot', { origin, dir, speed, aimHit });
  }

  public emitReload(): void {
    if (!this.socket?.connected) return;
    this.socket.emit('combat:reload');
  }

  public emitMelee(
    origin: { x: number; y: number; z: number },
    dir: { x: number; z: number },
    weapon: 'knife' | 'stick'
  ): void {
    if (!this.socket?.connected) return;
    this.socket.emit('combat:melee', { origin, dir, weapon });
  }

  public emitThiefEquip(weapon: 'knife' | 'stick'): void {
    if (!this.socket?.connected) return;
    this.socket.emit('shop:thief_equip', { weapon });
  }

  // ---------- Authoritative Shop RPCs (Persisted Immediately to Neon DB) ----------

  public thiefSell(cropType: 'all' | CropType): Promise<{
    ok: boolean;
    error?: string;
    earned?: number;
    totalSold?: number;
    profile?: ThiefProfile;
    inventory?: CropInventory;
  }> {
    return new Promise((resolve) => {
      if (!this.socket?.connected) {
        resolve({ ok: false, error: 'Chưa kết nối máy chủ.' });
        return;
      }
      this.socket
        .timeout(6000)
        .emit('shop:thief_sell', { cropType }, (err: Error | null, res: unknown) => {
          if (err || !res) {
            resolve({ ok: false, error: 'Hết thời gian chờ máy chủ.' });
            return;
          }
          resolve(res as {
            ok: boolean;
            error?: string;
            earned?: number;
            totalSold?: number;
            profile?: ThiefProfile;
            inventory?: CropInventory;
          });
        });
    });
  }

  public thiefBuyTool(tool: 'knife' | 'stick'): Promise<{
    ok: boolean;
    error?: string;
    profile?: ThiefProfile;
  }> {
    return new Promise((resolve) => {
      if (!this.socket?.connected) {
        resolve({ ok: false, error: 'Chưa kết nối máy chủ.' });
        return;
      }
      this.socket
        .timeout(6000)
        .emit('shop:thief_buy_tool', { tool }, (err: Error | null, res: unknown) => {
          if (err || !res) {
            resolve({ ok: false, error: 'Hết thời gian chờ máy chủ.' });
            return;
          }
          resolve(res as { ok: boolean; error?: string; profile?: ThiefProfile });
        });
    });
  }

  public thiefBuyUpgrade(key: ThiefUpgradeKey): Promise<{
    ok: boolean;
    error?: string;
    newLevel?: number;
    profile?: ThiefProfile;
  }> {
    return new Promise((resolve) => {
      if (!this.socket?.connected) {
        resolve({ ok: false, error: 'Chưa kết nối máy chủ.' });
        return;
      }
      this.socket
        .timeout(6000)
        .emit('shop:thief_buy_upgrade', { key }, (err: Error | null, res: unknown) => {
          if (err || !res) {
            resolve({ ok: false, error: 'Hết thời gian chờ máy chủ.' });
            return;
          }
          resolve(res as { ok: boolean; error?: string; newLevel?: number; profile?: ThiefProfile });
        });
    });
  }

  public guardBuy(item: GuardShopItemKey): Promise<{
    ok: boolean;
    error?: string;
    newLevel?: number;
    profile?: GuardProfile;
  }> {
    return new Promise((resolve) => {
      if (!this.socket?.connected) {
        resolve({ ok: false, error: 'Chưa kết nối máy chủ.' });
        return;
      }
      this.socket
        .timeout(6000)
        .emit('shop:guard_buy', { item }, (err: Error | null, res: unknown) => {
          if (err || !res) {
            resolve({ ok: false, error: 'Hết thời gian chờ máy chủ.' });
            return;
          }
          resolve(res as { ok: boolean; error?: string; newLevel?: number; profile?: GuardProfile });
        });
    });
  }

  public upgradeActiveSession(newToken: string): Promise<{ ok: boolean; error?: string }> {
    return new Promise((resolve) => {
      if (this.pendingJoin) {
        this.pendingJoin.token = newToken;
      }
      if (!this.socket?.connected) {
        resolve({ ok: true });
        return;
      }
      this.socket
        .timeout(5000)
        .emit('auth:upgrade', { token: newToken }, (err: Error | null, res: unknown) => {
          if (err || !res) {
            resolve({ ok: false, error: 'Không đồng bộ được phiên tài khoản mới.' });
            return;
          }
          resolve(res as { ok: boolean; error?: string });
        });
    });
  }

  public claimGoldenDurian(): Promise<{
    ok: boolean;
    error?: string;
    reward?: number;
    profile?: ThiefProfile;
  }> {
    return new Promise((resolve) => {
      if (!this.socket?.connected) {
        resolve({ ok: false, error: 'Chưa kết nối máy chủ.' });
        return;
      }
      this.socket
        .timeout(5000)
        .emit('event:claim_golden_durian', (err: Error | null, res: unknown) => {
          if (err || !res) {
            resolve({ ok: false, error: 'Hết thời gian chờ.' });
            return;
          }
          resolve(res as { ok: boolean; error?: string; reward?: number; profile?: ThiefProfile });
        });
    });
  }

  public useTacticalGadget(
    gadget: TacticalGadgetKey,
    dirX: number,
    dirZ: number
  ): Promise<{ ok: boolean; error?: string; cooldownSec?: number }> {
    return new Promise((resolve) => {
      if (!this.socket?.connected) {
        resolve({ ok: false, error: 'Chưa kết nối máy chủ.' });
        return;
      }
      this.socket
        .timeout(5000)
        .emit(
          'tactical:use',
          { gadget, dirX, dirZ },
          (err: Error | null, res: unknown) => {
            if (err || !res) {
              resolve({ ok: false, error: 'Hết thời gian chờ.' });
              return;
            }
            resolve(res as { ok: boolean; error?: string; cooldownSec?: number });
          }
        );
    });
  }

  public sendEmote(emoteId: EmotePresetId): void {
    if (!this.socket?.connected) return;
    this.socket.emit('chat:emote', { emoteId });
  }

  public cancelMatchmaking(): void {
    this.pendingJoin = null;
    if (this.socket?.connected) {
      this.socket.emit('matchmaking:cancel');
    }
  }

  public leaveRoom(): void {
    this.pendingJoin = null;
    if (this.socket?.connected) {
      this.socket.emit('leave_game');
    }
  }

  public disconnect(): void {
    this.pendingJoin = null;
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    this.selfSocketId = null;
  }
}
