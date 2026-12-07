import { CROP_SELL_PRICES, type CropInventory, type CropType } from './profile';
import type { WorldSim } from './WorldSim';

export const TARGET_GUARDS = 10;
export const TARGET_THIEVES = 5;

const THIEF_BOT_MODEL_POOL: readonly string[] = [
  'Ninja_Male.gltf',
  'Pirate_Female.gltf',
  'Goblin_Male.gltf',
  'Casual_Female.gltf',
  'Cowboy_Male.gltf',
  'Witch.gltf',
  'Wizard.gltf',
  'Elf.gltf',
  'Kimono_Female.gltf',
  'Chef_Male.gltf',
  'Zombie_Male.gltf',
  'Viking_Female.gltf',
  'Suit_Male.gltf',
  'Worker_Female.gltf',
  'Doctor_Male_Young.gltf',
  'Pirate_Male.gltf',
  'Ninja_Female.gltf',
  'Goblin_Female.gltf',
  'Casual2_Male.gltf',
  'Casual3_Female.gltf',
  'OldClassy_Male.gltf',
  'Knight_Male.gltf',
  'Cowboy_Female.gltf',
  'Casual_Male.gltf',
  'Viking_Male.gltf',
];

export interface RoomRoster {
  targetGuards: number;
  humanGuards: number;
  botGuards: number;
  totalGuards: number;
  targetThieves: number;
  humanThieves: number;
  botThieves: number;
  totalThieves: number;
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
  equippedWeapon: 'knife' | 'stick';
  isAttacking: boolean;
  hp: number;
  maxHp: number;
}

export interface RoomBotsSnapshot {
  roster: RoomRoster;
  guardBots: SerializedGuardBot[];
  wolfBots: SerializedWolfBot[];
  thiefBots: SerializedThiefBot[];
}

export interface HumanActorView {
  socketId: string;
  username: string;
  role: 'thief' | 'guard';
  x: number;
  y: number;
  z: number;
  yaw: number;
  isFlashlightOn: boolean;
  flashlightRange: number;
  flashlightHalfAngle: number;
  isHiddenInBush: boolean;
  isHarvesting: boolean;
  harvestNoiseRadius: number;
  hp: number;
  isStunned: boolean;
  respawnShieldActive: boolean;
  dog?: {
    x: number;
    z: number;
    isStunned: boolean;
  };
}

export interface BotEngineCallbacks {
  isCropHarvested: (cropId: string) => boolean;
  onBotHarvestCrop: (cropId: string, cropType: CropType, botName: string) => void;
  onBotGuardShoot: (
    botId: string,
    origin: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    speed: number
  ) => void;
  onBotWolfBark: (x: number, z: number, inBush: boolean) => void;
  onBotWolfBiteHuman: (wolfId: string, targetSocketId: string, rawDamage: number) => void;
  onBotGuardAlertHuman: (botId: string, targetSocketId: string, reason: string) => void;
  onBotThiefMeleeHumanGuard?: (
    botId: string,
    botName: string,
    targetSocketId: string,
    weapon: 'knife' | 'stick'
  ) => void;
  onBotThiefMeleeHumanDog?: (
    botId: string,
    botName: string,
    ownerSocketId: string,
    weapon: 'knife' | 'stick'
  ) => void;
  onBotThiefUseGadget?: (
    botId: string,
    botName: string,
    modelFile: string,
    gadget: 'bait' | 'smoke' | 'clone',
    x: number,
    z: number,
    dirX: number,
    dirZ: number
  ) => void;
}

interface TerritoryBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface GuardSlotSpec {
  slotIndex: number;
  id: string;
  role: 'farmer' | 'patrol';
  hasWolf: boolean;
  bounds: TerritoryBounds;
  waypoints: Array<{ x: number; z: number }>;
}

interface GuardBot {
  slotIndex: number;
  id: string;
  role: 'farmer' | 'patrol';
  hasWolf: boolean;
  bounds: TerritoryBounds;
  waypoints: Array<{ x: number; z: number }>;
  waypointIndex: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: 'PATROL' | 'ALERT' | 'CHASE_SHOOT' | 'RETURN' | 'STUNNED';
  targetId: string | null;
  targetIsHuman: boolean;
  alertTimer: number;
  shootTimer: number;
  stunTimer: number;
  isMoving: boolean;
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;
  patrolSpeed: number;
  chaseSpeed: number;
  returnSpeed: number;
}

interface WolfBot {
  id: string;
  masterId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: 'FOLLOW' | 'CHASE' | 'STUNNED' | 'RETURN';
  targetId: string | null;
  targetIsHuman: boolean;
  stunTimer: number;
  biteCooldown: number;
  barkCooldown: number;
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;
  sideSign: number;
}

interface ThiefBot {
  slotNumber: number; // 1..5 -> "[BOT] Trộm #1..5"
  id: string;
  name: string;
  modelFile: string;
  fsmState: 'SEEK_CROP' | 'HARVEST' | 'FLEE_HIDE' | 'SELL' | 'DEAD';
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  inventory: CropInventory;
  sellTargetCount: number;

  targetCropId: string | null;
  targetCropType: CropType;
  targetCropX: number;
  targetCropZ: number;
  harvestTimer: number;

  fleeBushX: number;
  fleeBushZ: number;
  fleeIsBushTarget: boolean;
  fleeSafeTimer: number;
  fleeReplanTimer: number;
  respawnTimer: number;

  // Smart Pro Thief Bot stats: Shift-Sprint stamina + Melee Weapon + Tactical Skills!
  stamina: number;
  maxStamina: number;
  isExhausted: boolean;
  equippedWeapon: 'knife' | 'stick';
  attackCooldown: number;
  attackAnimTimer: number;
  baitCooldown: number;
  smokeCooldown: number;
  cloneCooldown: number;
  skillGlobalCooldown: number;
  jukeSign: number;

  isMoving: boolean;
  isSprinting: boolean;
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;
  isFlashlightOn: boolean;
  flashlightToggleTimer: number;
  isHiddenInBush: boolean;
  isHarvesting: boolean;
  harvestNoiseRadius: number;
  rootTimer: number;
}

export interface TacticalBotEnvironment {
  wolfSpeedMult: number;
  baits: Array<{ x: number; z: number }>;
  smokes: Array<{ x: number; z: number; radius: number }>;
  clones: Array<{ id: string; x: number; y: number; z: number; yaw: number }>;
}

interface TargetCandidate {
  id: string;
  isHuman: boolean;
  isClone?: boolean;
  x: number;
  y: number;
  z: number;
  isHiddenInBush: boolean;
  isFlashlightOn: boolean;
  isHarvesting: boolean;
  harvestNoiseRadius: number;
  inSafeZone: boolean;
}

const GUARD_DETECT_RANGE = 18.0;
const GUARD_HALF_FOV_COS = Math.cos((22 * Math.PI) / 180);
const GUARD_SHOOT_RANGE = 15.0;
const GUARD_SHOOT_INTERVAL = 1.55;
const WOLF_DETECT_RANGE = 13.0;
const WOLF_BITE_RANGE = 1.65;

export class BotEngine {
  private readonly guardSpecs: GuardSlotSpec[] = [];
  private readonly guardBots = new Map<string, GuardBot>();
  private readonly wolfBots = new Map<string, WolfBot>();
  private readonly thiefBots = new Map<string, ThiefBot>();

  private lastRoster: RoomRoster = {
    targetGuards: TARGET_GUARDS,
    humanGuards: 0,
    botGuards: TARGET_GUARDS,
    totalGuards: TARGET_GUARDS,
    targetThieves: TARGET_THIEVES,
    humanThieves: 0,
    botThieves: TARGET_THIEVES,
    totalThieves: TARGET_THIEVES,
  };

  constructor(
    private readonly world: WorldSim,
    private readonly callbacks: BotEngineCallbacks
  ) {
    this.buildGuardSlotSpecs();
    this.rebalance(0, 0, []);
  }

  private buildGuardSlotSpecs(): void {
    const bands: Array<[number, number]> = [
      [-73, -41],
      [-35, -3],
      [3, 35],
      [41, 73],
    ];
    const lim = this.world.worldLimit - 1.2;

    // Slots 0..3: 4 Blue Patrol Guards (4 quadrants, each paired with 1 AI Wolf = 4 Wolves!)
    const patrolSpecs = [
      { id: 'bot_guard_patrol_nw', r: 0, c: 0 },
      { id: 'bot_guard_patrol_ne', r: 0, c: 2 },
      { id: 'bot_guard_patrol_sw', r: 2, c: 0 },
      { id: 'bot_guard_patrol_se', r: 2, c: 2 },
    ];
    patrolSpecs.forEach((ps, idx) => {
      const minX = bands[ps.c][0];
      const maxX = bands[ps.c + 1][1];
      const minZ = bands[ps.r][0];
      const maxZ = bands[ps.r + 1][1];
      const cL = (bands[ps.c][0] + bands[ps.c][1]) * 0.5;
      const cR = (bands[ps.c + 1][0] + bands[ps.c + 1][1]) * 0.5;
      const cT = (bands[ps.r][0] + bands[ps.r][1]) * 0.5;
      const cB = (bands[ps.r + 1][0] + bands[ps.r + 1][1]) * 0.5;
      const midX = (minX + maxX) * 0.5;
      const midZ = (minZ + maxZ) * 0.5;

      this.guardSpecs.push({
        slotIndex: idx,
        id: ps.id,
        role: 'patrol',
        hasWolf: true,
        bounds: {
          minX: Math.max(-lim, minX - 2),
          maxX: Math.min(lim, maxX + 2),
          minZ: Math.max(-lim, minZ - 2),
          maxZ: Math.min(lim, maxZ + 2),
        },
        waypoints: [
          { x: cL, z: cT },
          { x: midX, z: cT },
          { x: cR, z: cT },
          { x: cR, z: midZ },
          { x: cR, z: cB },
          { x: midX, z: cB },
          { x: cL, z: cB },
          { x: cL, z: midZ },
        ],
      });
    });

    // Slots 4..9: 6 Yellow Farmer Guards evenly covering high-value & inner patches
    const farmerPatchIndices = [1, 2, 5, 10, 13, 14]; // Mix of Sugarcane, Durian, Corn across all 4 rows
    farmerPatchIndices.forEach((pIdx, idx) => {
      const patch = this.world.fieldPatches[pIdx] ?? this.world.fieldPatches[idx];
      const cx = (patch.minX + patch.maxX) * 0.5;
      const cz = (patch.minZ + patch.maxZ) * 0.5;
      const halfW = (patch.maxX - patch.minX) * 0.62;
      const halfD = (patch.maxZ - patch.minZ) * 0.62;
      const inset = 4.6;

      this.guardSpecs.push({
        slotIndex: 4 + idx,
        id: `bot_guard_farmer_${idx + 1}`,
        role: 'farmer',
        hasWolf: false,
        bounds: {
          minX: Math.max(-lim, cx - halfW),
          maxX: Math.min(lim, cx + halfW),
          minZ: Math.max(-lim, cz - halfD),
          maxZ: Math.min(lim, cz + halfD),
        },
        waypoints: [
          { x: patch.minX + inset, z: patch.minZ + inset },
          { x: patch.maxX - inset, z: patch.minZ + inset },
          { x: patch.maxX - inset, z: patch.maxZ - inset },
          { x: patch.minX + inset, z: patch.maxZ - inset },
        ],
      });
    });
  }

  private sanitizeWaypoints(
    wps: Array<{ x: number; z: number }>,
    bounds: TerritoryBounds
  ): Array<{ x: number; z: number }> {
    const sx = this.world.safeZoneCenter.x;
    const sz = this.world.safeZoneCenter.z;
    const minClear = this.world.safeZoneRadius + 3.2;
    return wps.map((wp) => {
      const dx = wp.x - sx;
      const dz = wp.z - sz;
      const dist = Math.hypot(dx, dz);
      if (dist < minClear) {
        const angle = dist > 1e-4 ? Math.atan2(dz, dx) : 0.7;
        return {
          x: Math.max(bounds.minX + 1.2, Math.min(bounds.maxX - 1.2, sx + Math.cos(angle) * minClear)),
          z: Math.max(bounds.minZ + 1.2, Math.min(bounds.maxZ - 1.2, sz + Math.sin(angle) * minClear)),
        };
      }
      return wp;
    });
  }

  private spawnGuardFromSpec(spec: GuardSlotSpec): void {
    if (this.guardBots.has(spec.id)) return;
    const wps = this.sanitizeWaypoints(spec.waypoints, spec.bounds);
    const start = wps[0];
    const next = wps[1 % wps.length];
    const yaw = Math.atan2(next.x - start.x, next.z - start.z);
    const isBlue = spec.role === 'patrol';

    const g: GuardBot = {
      slotIndex: spec.slotIndex,
      id: spec.id,
      role: spec.role,
      hasWolf: spec.hasWolf,
      bounds: spec.bounds,
      waypoints: wps,
      waypointIndex: 1 % wps.length,
      x: start.x,
      y: 0,
      z: start.z,
      yaw,
      state: 'PATROL',
      targetId: null,
      targetIsHuman: false,
      alertTimer: 0,
      shootTimer: 0.5,
      stunTimer: 0,
      isMoving: true,
      isJumping: false,
      jumpElapsed: 0,
      jumpCooldown: 0,
      patrolSpeed: isBlue ? 4.0 : 3.3,
      chaseSpeed: isBlue ? 6.0 : 5.3,
      returnSpeed: isBlue ? 4.9 : 4.2,
    };
    this.guardBots.set(g.id, g);

    if (spec.hasWolf) {
      const sideSign = spec.slotIndex % 2 === 0 ? 1 : -1;
      const wx = start.x + Math.cos(yaw) * 1.45 * sideSign;
      const wz = start.z - Math.sin(yaw) * 1.45 * sideSign;
      this.wolfBots.set(`wolf_${g.id}`, {
        id: `wolf_${g.id}`,
        masterId: g.id,
        x: wx,
        y: 0,
        z: wz,
        yaw,
        state: 'FOLLOW',
        targetId: null,
        targetIsHuman: false,
        stunTimer: 0,
        biteCooldown: 0,
        barkCooldown: 0,
        isJumping: false,
        jumpElapsed: 0,
        jumpCooldown: 0,
        sideSign,
      });
    }
  }

  private despawnGuard(guardId: string): void {
    this.guardBots.delete(guardId);
    this.wolfBots.delete(`wolf_${guardId}`);
  }

  private spawnThiefBot(slotNumber: number): void {
    const id = `bot_thief_${slotNumber}`;
    if (this.thiefBots.has(id)) return;
    const spawn = this.world.getRandomFieldEdgeSpawn();
    const modelFile =
      THIEF_BOT_MODEL_POOL[
        (slotNumber * 7 + Math.floor(Math.random() * THIEF_BOT_MODEL_POOL.length)) %
          THIEF_BOT_MODEL_POOL.length
      ];

    const bot: ThiefBot = {
      slotNumber,
      id,
      name: `[BOT] Trộm #${slotNumber}`,
      modelFile,
      fsmState: 'SEEK_CROP',
      x: spawn.x,
      y: 0,
      z: spawn.z,
      yaw: Math.atan2(-spawn.x, -spawn.z),
      hp: 100,
      maxHp: 100,
      inventory: { corn: 0, sugarcane: 0, durian: 0 },
      sellTargetCount: 3 + Math.floor(Math.random() * 3), // 3..5 items before selling
      targetCropId: null,
      targetCropType: 'corn',
      targetCropX: 0,
      targetCropZ: 0,
      harvestTimer: 0,
      fleeBushX: 0,
      fleeBushZ: 0,
      fleeIsBushTarget: false,
      fleeSafeTimer: 0,
      fleeReplanTimer: 0,
      respawnTimer: 0,
      stamina: 100,
      maxStamina: 100,
      isExhausted: false,
      equippedWeapon: slotNumber % 2 === 0 ? 'stick' : 'knife',
      attackCooldown: 0,
      attackAnimTimer: 0,
      baitCooldown: 1 + Math.random() * 2,
      smokeCooldown: 1 + Math.random() * 2,
      cloneCooldown: 2 + Math.random() * 3,
      skillGlobalCooldown: 0,
      jukeSign: Math.random() > 0.5 ? 1 : -1,
      isMoving: false,
      isSprinting: false,
      isJumping: false,
      jumpElapsed: 0,
      jumpCooldown: 0,
      isFlashlightOn: Math.random() > 0.4,
      flashlightToggleTimer: 4 + Math.random() * 6,
      isHiddenInBush: false,
      isHarvesting: false,
      harvestNoiseRadius: 11,
      rootTimer: 0,
    };
    this.pickCropTarget(bot);
    this.thiefBots.set(id, bot);
  }

  /**
   * Real-time Bot Backfill:
   *  - Bot Guards = Math.max(0, 10 - humanGuards)
   *  - Bot Thieves = Math.max(0, 5 - humanThieves)
   * Prioritizes despawning bots farthest from active combat when humans join!
   */
  public rebalance(
    humanGuards: number,
    humanThieves: number,
    humans: HumanActorView[]
  ): RoomRoster {
    const desiredBotGuards = Math.max(0, TARGET_GUARDS - humanGuards);
    const desiredBotThieves = Math.max(0, TARGET_THIEVES - humanThieves);

    // 1. Backfill or Despawn Bot Guards (Cow.gltf + up to 4 Wolves)
    while (this.guardBots.size < desiredBotGuards) {
      const freeSpec = this.guardSpecs.find((s) => !this.guardBots.has(s.id));
      if (!freeSpec) break;
      this.spawnGuardFromSpec(freeSpec);
    }

    while (this.guardBots.size > desiredBotGuards) {
      // Pick guard farthest from active combat (non-chasing + farmer preferred + farthest from thieves)
      const thiefActors = humans.filter((h) => h.role === 'thief');
      let victimId: string | null = null;
      let bestRemoveScore = -Infinity;

      for (const g of this.guardBots.values()) {
        let minThreatDist = 120;
        for (const t of thiefActors) {
          minThreatDist = Math.min(minThreatDist, Math.hypot(g.x - t.x, g.z - t.z));
        }
        const idleBonus = g.state === 'PATROL' ? 1000 : g.state === 'RETURN' ? 500 : 0;
        const farmerBonus = g.role === 'farmer' ? 150 : 0; // Prefer keeping Blue Patrol + Wolf longer!
        const score = idleBonus + farmerBonus + minThreatDist;
        if (score > bestRemoveScore) {
          bestRemoveScore = score;
          victimId = g.id;
        }
      }
      if (!victimId) break;
      this.despawnGuard(victimId);
    }

    // 2. Backfill or Despawn Bot Thieves ([BOT] Trộm #1..5)
    while (this.thiefBots.size < desiredBotThieves) {
      let freeSlot = 1;
      while (freeSlot <= TARGET_THIEVES && this.thiefBots.has(`bot_thief_${freeSlot}`)) {
        freeSlot++;
      }
      if (freeSlot > TARGET_THIEVES) break;
      this.spawnThiefBot(freeSlot);
    }

    while (this.thiefBots.size > desiredBotThieves) {
      const guardActors = humans.filter((h) => h.role === 'guard');
      let victimId: string | null = null;
      let bestRemoveScore = -Infinity;

      for (const tb of this.thiefBots.values()) {
        let minGuardDist = 120;
        for (const ga of guardActors) {
          minGuardDist = Math.min(minGuardDist, Math.hypot(tb.x - ga.x, tb.z - ga.z));
        }
        const deadBonus = tb.fsmState === 'DEAD' ? 2000 : 0;
        const calmBonus = tb.fsmState === 'FLEE_HIDE' ? 0 : 600;
        const score = deadBonus + calmBonus + minGuardDist;
        if (score > bestRemoveScore) {
          bestRemoveScore = score;
          victimId = tb.id;
        }
      }
      if (!victimId) break;
      this.thiefBots.delete(victimId);
    }

    this.lastRoster = {
      targetGuards: TARGET_GUARDS,
      humanGuards,
      botGuards: this.guardBots.size,
      totalGuards: humanGuards + this.guardBots.size,
      targetThieves: TARGET_THIEVES,
      humanThieves,
      botThieves: this.thiefBots.size,
      totalThieves: humanThieves + this.thiefBots.size,
    };
    return this.lastRoster;
  }

  public getRoster(): RoomRoster {
    return this.lastRoster;
  }

  // =========================================================================
  // COMBAT HOOKS (Human Guard Bullet/Wolf -> Bot Thief, Human Thief Melee -> Bot Guard/Wolf)
  // =========================================================================

  public findThiefBotAtBullet(
    bx: number,
    by: number,
    bz: number
  ): { bot: ThiefBot; isHeadshot: boolean } | null {
    for (const tb of this.thiefBots.values()) {
      if (tb.fsmState === 'DEAD') continue;
      const dx = bx - tb.x;
      const dz = bz - tb.z;
      const horizDistSq = dx * dx + dz * dz;
      const relY = by - tb.y;

      // Head hitbox (top of 1.70m character: relY 1.24m..1.98m, radius 0.52m)
      if (relY >= 1.24 && relY <= 1.98 && horizDistSq <= 0.52 * 0.52) {
        return { bot: tb, isHeadshot: true };
      }
      // Body hitbox (feet to shoulders: relY -0.15m..1.34m, radius 0.78m)
      if (relY >= -0.15 && relY <= 1.34 && horizDistSq <= 0.78 * 0.78) {
        return { bot: tb, isHeadshot: false };
      }
    }
    return null;
  }

  /**
   * Instant FPS Hitscan raycast against all alive Bot Thieves (0ms travel time — CrossFire / Valorant style!).
   * Returns the closest hit along `(origin, dir)` up to `maxDist`, distinguishing Head vs Body.
   */
  public raycastThiefBots(
    origin: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    maxDist = 80
  ): {
    bot: ThiefBot;
    isHeadshot: boolean;
    dist: number;
    hitPoint: { x: number; y: number; z: number };
  } | null {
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
      return t >= 0.05 && t <= maxDist ? t : null;
    };

    let best: {
      bot: ThiefBot;
      isHeadshot: boolean;
      dist: number;
    } | null = null;

    for (const tb of this.thiefBots.values()) {
      if (tb.fsmState === 'DEAD') continue;
      const tHead = raySphereT(tb.x, tb.y + 1.56, tb.z, 0.5);
      const tChest = raySphereT(tb.x, tb.y + 1.02, tb.z, 0.62);
      const tLegs = raySphereT(tb.x, tb.y + 0.48, tb.z, 0.56);

      let tBody: number | null = tChest;
      if (tLegs !== null && (tBody === null || tLegs < tBody)) tBody = tLegs;

      let chosenT: number | null = null;
      let isHeadshot = false;
      if (tHead !== null && (tBody === null || tHead <= tBody + 0.35)) {
        chosenT = tHead;
        isHeadshot = true;
      } else if (tBody !== null) {
        chosenT = tBody;
        isHeadshot = false;
      }

      if (chosenT !== null && (!best || chosenT < best.dist)) {
        best = { bot: tb, isHeadshot, dist: chosenT };
      }
    }

    if (!best) return null;
    return {
      bot: best.bot,
      isHeadshot: best.isHeadshot,
      dist: best.dist,
      hitPoint: {
        x: origin.x + dir.x * best.dist,
        y: origin.y + dir.y * best.dist,
        z: origin.z + dir.z * best.dist,
      },
    };
  }

  public getThiefBotById(id: string): ThiefBot | undefined {
    return this.thiefBots.get(id);
  }

  public getAliveThiefBots(): Array<{ id: string; name: string; x: number; z: number }> {
    const out: Array<{ id: string; name: string; x: number; z: number }> = [];
    for (const tb of this.thiefBots.values()) {
      if (tb.fsmState === 'DEAD') continue;
      out.push({ id: tb.id, name: tb.name, x: tb.x, z: tb.z });
    }
    return out;
  }

  public rootThiefBot(botId: string, durationSec: number): boolean {
    const tb = this.thiefBots.get(botId);
    if (!tb || tb.fsmState === 'DEAD') return false;
    tb.rootTimer = Math.max(tb.rootTimer, durationSec);
    tb.isMoving = false;
    tb.isSprinting = false;
    tb.isHarvesting = false;
    return true;
  }

  public applyDamageToThiefBot(
    botId: string,
    damage: number,
    attackerX: number,
    attackerZ: number
  ): {
    hit: boolean;
    botName: string;
    appliedDamage: number;
    remainingHp: number;
    killed: boolean;
    dropped: CropInventory;
    totalDropped: number;
    droppedValue: number;
  } | null {
    const tb = this.thiefBots.get(botId);
    if (!tb || tb.fsmState === 'DEAD') return null;

    const applied = Math.max(1, Math.round(damage));
    tb.hp = Math.max(0, tb.hp - applied);

    if (tb.hp <= 0) {
      const dropped: CropInventory = { corn: 0, sugarcane: 0, durian: 0 };
      let totalDropped = 0;
      const totalBefore = tb.inventory.corn + tb.inventory.sugarcane + tb.inventory.durian;
      if (totalBefore > 0) {
        const targetDrop = Math.ceil(totalBefore * 0.5);
        const order: CropType[] = ['durian', 'sugarcane', 'corn'];
        for (const t of order) {
          const d = Math.floor(tb.inventory[t] * 0.5);
          dropped[t] = d;
          tb.inventory[t] -= d;
          totalDropped += d;
        }
        while (totalDropped < targetDrop) {
          let progressed = false;
          for (const t of order) {
            if (tb.inventory[t] > 0 && totalDropped < targetDrop) {
              tb.inventory[t]--;
              dropped[t]++;
              totalDropped++;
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

      tb.fsmState = 'DEAD';
      tb.respawnTimer = 5.0; // Respawns after 5s at random field edge!
      tb.isMoving = false;
      tb.isSprinting = false;
      tb.isHarvesting = false;
      tb.isFlashlightOn = false;
      tb.isHiddenInBush = false;
      tb.inventory = { corn: 0, sugarcane: 0, durian: 0 };

      return {
        hit: true,
        botName: tb.name,
        appliedDamage: applied,
        remainingHp: 0,
        killed: true,
        dropped,
        totalDropped,
        droppedValue,
      };
    }

    // Survived -> immediately react & Shift-sprint away (never crouch still if a Wolf is near!)
    const wolfNearby = Array.from(this.wolfBots.values()).some(
      (w) => w.state !== 'STUNNED' && Math.hypot(w.x - tb.x, w.z - tb.z) < 17
    );
    this.triggerThiefBotFlee(tb, attackerX, attackerZ, wolfNearby);

    return {
      hit: true,
      botName: tb.name,
      appliedDamage: applied,
      remainingHp: tb.hp,
      killed: false,
      dropped: { corn: 0, sugarcane: 0, durian: 0 },
      totalDropped: 0,
      droppedValue: 0,
    };
  }

  public applyThiefMeleeToBots(
    ox: number,
    oz: number,
    fwdX: number,
    fwdZ: number,
    range: number,
    weapon: 'knife' | 'stick'
  ): { guardStunned: number; wolfStunned: number; wolfStunSec: number } {
    let guardStunned = 0;
    let wolfStunned = 0;
    const wolfStunSec = weapon === 'stick' ? 4.5 : 3.5;

    for (const g of this.guardBots.values()) {
      const dx = g.x - ox;
      const dz = g.z - oz;
      const d = Math.hypot(dx, dz);
      if (d > range + 0.65) continue;
      const dot = d > 1e-4 ? (dx * fwdX + dz * fwdZ) / d : 1;
      if (d > 2.2 && dot < 0.12) continue;
      g.state = 'STUNNED';
      g.stunTimer = Math.max(g.stunTimer, 5.0);
      g.isJumping = false;
      g.y = 0;
      guardStunned++;
    }

    for (const w of this.wolfBots.values()) {
      const dx = w.x - ox;
      const dz = w.z - oz;
      const d = Math.hypot(dx, dz);
      if (d > range + 0.65) continue;
      const dot = d > 1e-4 ? (dx * fwdX + dz * fwdZ) / d : 1;
      if (d > 2.2 && dot < 0.12) continue;
      w.state = 'STUNNED';
      w.stunTimer = Math.max(w.stunTimer, wolfStunSec);
      w.isJumping = false;
      w.y = 0;
      wolfStunned++;
    }

    return { guardStunned, wolfStunned, wolfStunSec };
  }

  // =========================================================================
  // MAIN AI TICK (20Hz on Server)
  // =========================================================================

  public step(
    dt: number,
    humans: HumanActorView[],
    env?: TacticalBotEnvironment
  ): void {
    this.stepThiefBots(dt, humans);
    this.stepGuardBots(dt, humans, env);
    this.stepWolfBots(dt, humans, env);
  }

  private moveWithFenceVault(
    actor: {
      x: number;
      y: number;
      z: number;
      yaw: number;
      isJumping: boolean;
      jumpElapsed: number;
      jumpCooldown: number;
    },
    targetX: number,
    targetZ: number,
    speed: number,
    dt: number,
    radius: number,
    jumpPeak: number,
    jumpDur: number,
    avoidSafeZone: boolean
  ): number {
    if (actor.jumpCooldown > 0) actor.jumpCooldown = Math.max(0, actor.jumpCooldown - dt);

    const dx = targetX - actor.x;
    const dz = targetZ - actor.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.35 && !actor.isJumping) return dist;

    const dirX = dist > 1e-4 ? dx / dist : Math.sin(actor.yaw);
    const dirZ = dist > 1e-4 ? dz / dist : Math.cos(actor.yaw);

    if (
      !actor.isJumping &&
      actor.jumpCooldown <= 0 &&
      this.world.isInteriorFenceAhead(actor.x, actor.z, dirX, dirZ, 0.95, radius)
    ) {
      actor.isJumping = true;
      actor.jumpElapsed = 0;
    }

    if (actor.isJumping) {
      actor.jumpElapsed += dt;
      const u = Math.min(1, actor.jumpElapsed / jumpDur);
      actor.y = 4 * jumpPeak * u * (1 - u);
      if (u >= 1) {
        actor.y = 0;
        actor.isJumping = false;
        actor.jumpElapsed = 0;
        actor.jumpCooldown = 0.35;
      }
    }

    const spd = actor.isJumping ? Math.max(speed, 7.2) : speed;
    const step = actor.isJumping ? spd * dt : Math.min(dist, spd * dt);
    actor.x += dirX * step;
    actor.z += dirZ * step;

    this.world.resolveCollision(actor, radius);

    if (avoidSafeZone) {
      const sdx = actor.x - this.world.safeZoneCenter.x;
      const sdz = actor.z - this.world.safeZoneCenter.z;
      const sDist = Math.hypot(sdx, sdz);
      const minR = this.world.safeZoneRadius + 0.8;
      if (sDist < minR && sDist > 1e-4) {
        actor.x = this.world.safeZoneCenter.x + (sdx / sDist) * minR;
        actor.z = this.world.safeZoneCenter.z + (sdz / sDist) * minR;
      }
    }

    const desiredYaw = Math.atan2(dirX, dirZ);
    const delta = ((desiredYaw - actor.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    actor.yaw += delta * (1 - Math.exp(-12 * dt));
    return dist;
  }

  // ---------- 1. BOT THIEF 4-STATE FSM (SEEK_CROP / HARVEST / FLEE_HIDE / SELL) ----------

  private pickCropTarget(tb: ThiefBot): void {
    const crops = this.world.crops;
    if (crops.length === 0) return;

    let best = null;
    let bestScore = Infinity;
    // Sample 24 random crops for fast O(1) picking with organic variety across Corn/Sugarcane/Durian!
    for (let i = 0; i < 24; i++) {
      const c = crops[Math.floor(Math.random() * crops.length)];
      if (this.callbacks.isCropHarvested(c.id)) continue;
      const d = Math.hypot(c.x - tb.x, c.z - tb.z);
      const score = d + Math.random() * 14;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (best) {
      tb.targetCropId = best.id;
      tb.targetCropType = best.type;
      tb.targetCropX = best.x;
      tb.targetCropZ = best.z;
    }
  }

  private pickOpenEscapePoint(
    tb: ThiefBot,
    threatX: number,
    threatZ: number,
    preferSafeZone: boolean
  ): { x: number; z: number } {
    const safeDist = Math.hypot(
      this.world.safeZoneCenter.x - tb.x,
      this.world.safeZoneCenter.z - tb.z
    );
    const threatToSafe = Math.hypot(
      this.world.safeZoneCenter.x - threatX,
      this.world.safeZoneCenter.z - threatZ
    );
    if (preferSafeZone && safeDist <= 38 && safeDist < threatToSafe + 6) {
      return { x: this.world.safeZoneCenter.x, z: this.world.safeZoneCenter.z };
    }

    const dx = tb.x - threatX;
    const dz = tb.z - threatZ;
    const baseAngle = Math.hypot(dx, dz) > 0.1 ? Math.atan2(dz, dx) : Math.random() * Math.PI * 2;
    const jukeAngle = baseAngle + tb.jukeSign * (0.35 + Math.random() * 0.35);
    const escapeDist = 28 + Math.random() * 10;
    let ex = tb.x + Math.cos(jukeAngle) * escapeDist;
    let ez = tb.z + Math.sin(jukeAngle) * escapeDist;

    // If pushed toward map edge, steer cleanly along the inner perimeter instead of getting cornered!
    if (Math.abs(ex) > 70 || Math.abs(ez) > 70) {
      const toCenter = Math.atan2(-tb.z, -tb.x) + tb.jukeSign * 0.55;
      ex = tb.x + Math.cos(toCenter) * 28;
      ez = tb.z + Math.sin(toCenter) * 28;
    }

    return {
      x: Math.max(-71, Math.min(71, ex)),
      z: Math.max(-71, Math.min(71, ez)),
    };
  }

  private triggerThiefBotFlee(
    tb: ThiefBot,
    threatX: number,
    threatZ: number,
    wolfNearby = false
  ): void {
    tb.fsmState = 'FLEE_HIDE';
    tb.isHarvesting = false;
    tb.isFlashlightOn = false;
    tb.fleeSafeTimer = 0;
    tb.fleeReplanTimer = 1.6;
    if (Math.random() < 0.45) tb.jukeSign *= -1;

    // Anti-Bush-Suicide rule: NEVER hide in a bush when a Wolf is nearby (Wolves sniff straight through bushes!)
    if (wolfNearby) {
      const pt = this.pickOpenEscapePoint(tb, threatX, threatZ, true);
      tb.fleeBushX = pt.x;
      tb.fleeBushZ = pt.z;
      tb.fleeIsBushTarget = false;
      return;
    }

    // Only a Guard is chasing (no Wolf nearby): prefer Safe Zone if carrying loot & close, else far hiding bush
    const totalItems = tb.inventory.corn + tb.inventory.sugarcane + tb.inventory.durian;
    if (totalItems >= 2) {
      const safeDist = Math.hypot(
        this.world.safeZoneCenter.x - tb.x,
        this.world.safeZoneCenter.z - tb.z
      );
      if (safeDist <= 34) {
        tb.fleeBushX = this.world.safeZoneCenter.x;
        tb.fleeBushZ = this.world.safeZoneCenter.z;
        tb.fleeIsBushTarget = false;
        return;
      }
    }

    const bush = this.world.findBestHidingBush(tb.x, tb.z, threatX, threatZ);
    if (bush && Math.hypot(bush.x - threatX, bush.z - threatZ) >= 14.0) {
      tb.fleeBushX = bush.x;
      tb.fleeBushZ = bush.z;
      tb.fleeIsBushTarget = true;
    } else {
      const pt = this.pickOpenEscapePoint(tb, threatX, threatZ, true);
      tb.fleeBushX = pt.x;
      tb.fleeBushZ = pt.z;
      tb.fleeIsBushTarget = false;
    }
  }

  private scanThiefBotThreats(
    x: number,
    z: number,
    humans: HumanActorView[]
  ): {
    dist: number;
    x: number;
    z: number;
    isWolf: boolean;
    isFlashlightNear: boolean;
    wolfDist: number;
    wolfX: number;
    wolfZ: number;
    wolfBotId: string | null;
    wolfOwnerSocketId: string | null;
    guardDist: number;
    guardX: number;
    guardZ: number;
    guardBotId: string | null;
    guardSocketId: string | null;
  } {
    let wolfDist = Infinity;
    let wolfX = 0;
    let wolfZ = 0;
    let wolfBotId: string | null = null;
    let wolfOwnerSocketId: string | null = null;

    let guardDist = Infinity;
    let guardX = 0;
    let guardZ = 0;
    let guardBotId: string | null = null;
    let guardSocketId: string | null = null;

    let isFlashlightNear = false;

    // 1. Human Guards AND their owned Wolves (Wolf.gltf)!
    for (const h of humans) {
      if (h.role !== 'guard') continue;
      if (!h.isStunned) {
        const d = Math.hypot(h.x - x, h.z - z);
        if (h.isFlashlightOn && d < Math.min(34, h.flashlightRange)) {
          isFlashlightNear = true;
        }
        if (d < guardDist) {
          guardDist = d;
          guardX = h.x;
          guardZ = h.z;
          guardBotId = null;
          guardSocketId = h.socketId;
        }
      }
      if (h.dog && !h.dog.isStunned) {
        const wd = Math.hypot(h.dog.x - x, h.dog.z - z);
        if (wd < wolfDist) {
          wolfDist = wd;
          wolfX = h.dog.x;
          wolfZ = h.dog.z;
          wolfBotId = null;
          wolfOwnerSocketId = h.socketId;
        }
      }
    }

    // 2. Bot Cow Guards
    for (const g of this.guardBots.values()) {
      if (g.state === 'STUNNED') continue;
      const d = Math.hypot(g.x - x, g.z - z);
      if (d < 22) isFlashlightNear = true;
      if (d < guardDist) {
        guardDist = d;
        guardX = g.x;
        guardZ = g.z;
        guardBotId = g.id;
        guardSocketId = null;
      }
    }

    // 3. Bot Wolves (Wolf.gltf)
    for (const w of this.wolfBots.values()) {
      if (w.state === 'STUNNED') continue;
      const d = Math.hypot(w.x - x, w.z - z);
      if (d < wolfDist) {
        wolfDist = d;
        wolfX = w.x;
        wolfZ = w.z;
        wolfBotId = w.id;
        wolfOwnerSocketId = null;
      }
    }

    const isWolf = wolfDist <= guardDist;
    return {
      dist: isWolf ? wolfDist : guardDist,
      x: isWolf ? wolfX : guardX,
      z: isWolf ? wolfZ : guardZ,
      isWolf,
      isFlashlightNear,
      wolfDist,
      wolfX,
      wolfZ,
      wolfBotId,
      wolfOwnerSocketId,
      guardDist,
      guardX,
      guardZ,
      guardBotId,
      guardSocketId,
    };
  }

  private updateBotSprintStamina(
    tb: ThiefBot,
    wantsSprint: boolean,
    isMoving: boolean,
    dt: number
  ): boolean {
    if (wantsSprint && isMoving && !tb.isExhausted && tb.stamina > 0) {
      tb.stamina = Math.max(0, tb.stamina - 28 * dt);
      if (tb.stamina <= 0) {
        tb.isExhausted = true;
      }
      return true;
    }
    const regen = isMoving ? 18 : 28;
    tb.stamina = Math.min(tb.maxStamina, tb.stamina + regen * dt);
    if (tb.isExhausted && tb.stamina >= 25) {
      tb.isExhausted = false;
    }
    return false;
  }

  private tryBotThiefMelee(
    tb: ThiefBot,
    threat: ReturnType<BotEngine['scanThiefBotThreats']>
  ): boolean {
    if (tb.attackCooldown > 0) return false;
    const meleeRange = tb.equippedWeapon === 'stick' ? 4.7 : 3.8;
    const wolfStunSec = tb.equippedWeapon === 'stick' ? 4.5 : 3.5;

    // Priority 1: Fight back and STUN Wolves rushing within melee range!
    if (threat.wolfDist <= meleeRange) {
      tb.yaw = Math.atan2(threat.wolfX - tb.x, threat.wolfZ - tb.z);
      tb.attackCooldown = 0.95;
      tb.attackAnimTimer = 0.34;
      tb.isHarvesting = false;

      if (threat.wolfBotId) {
        const w = this.wolfBots.get(threat.wolfBotId);
        if (w) {
          w.state = 'STUNNED';
          w.stunTimer = Math.max(w.stunTimer, wolfStunSec);
          w.isJumping = false;
          w.y = 0;
        }
      } else if (threat.wolfOwnerSocketId) {
        this.callbacks.onBotThiefMeleeHumanDog?.(
          tb.id,
          tb.name,
          threat.wolfOwnerSocketId,
          tb.equippedWeapon
        );
      }

      // Immediately Shift-sprint away after stunning the Wolf!
      this.triggerThiefBotFlee(tb, threat.wolfX, threat.wolfZ, true);
      return true;
    }

    // Priority 2: Stun close Guard (Cow Guard or Human Guard) when cornered!
    if (threat.guardDist <= Math.min(3.8, meleeRange)) {
      tb.yaw = Math.atan2(threat.guardX - tb.x, threat.guardZ - tb.z);
      tb.attackCooldown = 1.0;
      tb.attackAnimTimer = 0.34;
      tb.isHarvesting = false;

      if (threat.guardBotId) {
        const g = this.guardBots.get(threat.guardBotId);
        if (g) {
          g.state = 'STUNNED';
          g.stunTimer = Math.max(g.stunTimer, 5.0);
          g.isJumping = false;
          g.y = 0;
        }
      } else if (threat.guardSocketId) {
        this.callbacks.onBotThiefMeleeHumanGuard?.(
          tb.id,
          tb.name,
          threat.guardSocketId,
          tb.equippedWeapon
        );
      }

      this.triggerThiefBotFlee(tb, threat.guardX, threat.guardZ, threat.wolfDist < 17);
      return true;
    }

    return false;
  }

  private tryBotThiefUseSkill(
    tb: ThiefBot,
    threat: ReturnType<BotEngine['scanThiefBotThreats']>,
    inSafe: boolean
  ): void {
    if (inSafe || tb.skillGlobalCooldown > 0 || !this.callbacks.onBotThiefUseGadget) return;

    // 1. 🥩 Meat Bait [Z] whenever a Wolf is actively chasing within 4.0m..16.5m!
    if (threat.wolfDist <= 16.5 && threat.wolfDist >= 3.2 && tb.baitCooldown <= 0) {
      const toWolfX = threat.wolfX - tb.x;
      const toWolfZ = threat.wolfZ - tb.z;
      const len = Math.hypot(toWolfX, toWolfZ) || 1;
      // Throw Meat Bait sideways in front of the Wolf so the Wolf turns away from our escape path!
      const nx = toWolfX / len;
      const nz = toWolfZ / len;
      const sideX = -nz * tb.jukeSign;
      const sideZ = nx * tb.jukeSign;
      const dirX = nx * 0.55 + sideX * 0.85;
      const dirZ = nz * 0.55 + sideZ * 0.85;

      tb.baitCooldown = 16.0;
      tb.skillGlobalCooldown = 2.6;
      this.callbacks.onBotThiefUseGadget(
        tb.id,
        tb.name,
        tb.modelFile,
        'bait',
        tb.x,
        tb.z,
        dirX,
        dirZ
      );
      this.triggerThiefBotFlee(tb, threat.wolfX, threat.wolfZ, true);
      return;
    }

    // 2. 💨 Smoke Bomb [X] when a Guard is aiming/shooting within 17m (or Bot Thief took damage!)
    if (
      threat.guardDist <= 17.5 &&
      (threat.guardDist <= 13.5 || tb.hp < 95) &&
      tb.smokeCooldown <= 0
    ) {
      const awayX = tb.x - threat.guardX;
      const awayZ = tb.z - threat.guardZ;
      tb.smokeCooldown = 20.0;
      tb.skillGlobalCooldown = 2.8;
      this.callbacks.onBotThiefUseGadget(
        tb.id,
        tb.name,
        tb.modelFile,
        'smoke',
        tb.x,
        tb.z,
        awayX,
        awayZ
      );
      return;
    }

    // 3. 🪞 Decoy Clone [C] to juke Guards & Wolves in opposite directions!
    if ((threat.guardDist <= 15.5 || threat.wolfDist <= 14.5) && tb.cloneCooldown <= 0) {
      const awayX = tb.x - threat.x;
      const awayZ = tb.z - threat.z;
      const baseAng = Math.hypot(awayX, awayZ) > 0.1 ? Math.atan2(awayZ, awayX) : tb.yaw;
      const cloneAng = baseAng + tb.jukeSign * 0.95; // Clone sprints ~55° one way
      const realAng = baseAng - tb.jukeSign * 0.95; // Real Bot Thief cuts ~55° opposite way!

      tb.cloneCooldown = 24.0;
      tb.skillGlobalCooldown = 3.0;
      this.callbacks.onBotThiefUseGadget(
        tb.id,
        tb.name,
        tb.modelFile,
        'clone',
        tb.x,
        tb.z,
        Math.cos(cloneAng),
        Math.sin(cloneAng)
      );

      tb.fsmState = 'FLEE_HIDE';
      tb.fleeIsBushTarget = false;
      tb.fleeSafeTimer = 0;
      tb.fleeReplanTimer = 2.0;
      tb.fleeBushX = Math.max(-71, Math.min(71, tb.x + Math.cos(realAng) * 30));
      tb.fleeBushZ = Math.max(-71, Math.min(71, tb.z + Math.sin(realAng) * 30));
    }
  }

  private stepThiefBots(dt: number, humans: HumanActorView[]): void {
    for (const tb of this.thiefBots.values()) {
      if (tb.fsmState === 'DEAD') {
        tb.respawnTimer -= dt;
        if (tb.respawnTimer <= 0) {
          const spawn = this.world.getRandomFieldEdgeSpawn();
          tb.x = spawn.x;
          tb.y = 0;
          tb.z = spawn.z;
          tb.hp = tb.maxHp;
          tb.stamina = tb.maxStamina;
          tb.isExhausted = false;
          tb.attackCooldown = 0;
          tb.attackAnimTimer = 0;
          tb.fsmState = 'SEEK_CROP';
          tb.sellTargetCount = 3 + Math.floor(Math.random() * 3);
          this.pickCropTarget(tb);
        }
        continue;
      }

      if (tb.attackCooldown > 0) tb.attackCooldown = Math.max(0, tb.attackCooldown - dt);
      if (tb.attackAnimTimer > 0) tb.attackAnimTimer = Math.max(0, tb.attackAnimTimer - dt);
      if (tb.baitCooldown > 0) tb.baitCooldown = Math.max(0, tb.baitCooldown - dt);
      if (tb.smokeCooldown > 0) tb.smokeCooldown = Math.max(0, tb.smokeCooldown - dt);
      if (tb.cloneCooldown > 0) tb.cloneCooldown = Math.max(0, tb.cloneCooldown - dt);
      if (tb.skillGlobalCooldown > 0) {
        tb.skillGlobalCooldown = Math.max(0, tb.skillGlobalCooldown - dt);
      }

      const threat = this.scanThiefBotThreats(tb.x, tb.z, humans);
      const inSafe = this.world.isInSafeZone(tb.x, tb.z);

      // Even if rooted by a Bear Trap, a smart Bot Thief can STILL swing at a Wolf/Guard or pop Smoke/Bait!
      if (!inSafe) {
        this.tryBotThiefMelee(tb, threat);
        this.tryBotThiefUseSkill(tb, threat, inSafe);
      }

      if (tb.rootTimer > 0) {
        tb.rootTimer = Math.max(0, tb.rootTimer - dt);
        tb.isMoving = false;
        tb.isSprinting = false;
        tb.isHarvesting = false;
        tb.y = 0;
        tb.isJumping = false;
        this.updateBotSprintStamina(tb, false, false, dt);
        continue;
      }

      // Passive Safe Zone healing just like Human Thief!
      if (inSafe && tb.hp < tb.maxHp) {
        tb.hp = Math.min(tb.maxHp, tb.hp + 12 * dt);
      }

      // Flashlight smart toggle: turns OFF whenever a Guard beam or threat approaches!
      if (tb.fsmState === 'FLEE_HIDE' || threat.isFlashlightNear || threat.dist < 22) {
        tb.isFlashlightOn = false;
      } else {
        tb.flashlightToggleTimer -= dt;
        if (tb.flashlightToggleTimer <= 0) {
          tb.isFlashlightOn = !tb.isFlashlightOn;
          tb.flashlightToggleTimer = 4 + Math.random() * 6;
        }
      }

      const wolfNearby = threat.wolfDist < 17.5;

      // Danger reaction: evade with Shift-sprint & skills (NEVER freeze in a bush if a Wolf is near!)
      if (tb.fsmState !== 'FLEE_HIDE' && !inSafe && (threat.wolfDist < 13.5 || threat.guardDist < 14.0)) {
        this.triggerThiefBotFlee(tb, threat.x, threat.z, wolfNearby);
      }

      tb.isMoving = false;
      tb.isSprinting = false;
      tb.isHarvesting = false;

      switch (tb.fsmState) {
        case 'SEEK_CROP': {
          if (!tb.targetCropId || this.callbacks.isCropHarvested(tb.targetCropId)) {
            this.pickCropTarget(tb);
          }
          if (!tb.targetCropId) {
            this.updateBotSprintStamina(tb, false, false, dt);
            break;
          }

          const rawDist = Math.hypot(tb.targetCropX - tb.x, tb.targetCropZ - tb.z);
          // Smart Shift-Sprint bursts across open corridors while keeping >= 38% stamina reserve!
          const wantsSprint = rawDist > 11.0 && tb.stamina > (tb.isSprinting ? 38 : 62);
          const sprinting = this.updateBotSprintStamina(tb, wantsSprint, true, dt);
          const speed = sprinting ? 10.6 : 6.2;

          const dist = this.moveWithFenceVault(
            tb,
            tb.targetCropX,
            tb.targetCropZ,
            speed,
            dt,
            0.45,
            1.75,
            0.45,
            false
          );
          tb.isMoving = true;
          tb.isSprinting = sprinting;
          if (dist <= 1.8 && !tb.isJumping) {
            tb.fsmState = 'HARVEST';
            tb.harvestTimer = 1.25;
            tb.isMoving = false;
            tb.isSprinting = false;
          }
          break;
        }

        case 'HARVEST': {
          this.updateBotSprintStamina(tb, false, false, dt);
          if (!tb.targetCropId || this.callbacks.isCropHarvested(tb.targetCropId)) {
            tb.fsmState = 'SEEK_CROP';
            this.pickCropTarget(tb);
            break;
          }
          tb.isHarvesting = true;
          tb.harvestTimer -= dt;
          if (tb.harvestTimer <= 0) {
            tb.isHarvesting = false;
            this.callbacks.onBotHarvestCrop(tb.targetCropId, tb.targetCropType, tb.name);
            tb.inventory[tb.targetCropType] += 1;
            tb.targetCropId = null;

            const totalItems =
              tb.inventory.corn + tb.inventory.sugarcane + tb.inventory.durian;
            if (totalItems >= tb.sellTargetCount) {
              tb.fsmState = 'SELL';
            } else {
              tb.fsmState = 'SEEK_CROP';
              this.pickCropTarget(tb);
            }
          }
          break;
        }

        case 'FLEE_HIDE': {
          tb.isFlashlightOn = false;
          tb.fleeReplanTimer = Math.max(0, tb.fleeReplanTimer - dt);
          const distToTarget = Math.hypot(tb.fleeBushX - tb.x, tb.fleeBushZ - tb.z);

          // CRITICAL: If a Wolf approaches while hiding in a bush (or targeting a bush), BOLT OUT & Shift-sprint!
          if (wolfNearby && (tb.fleeIsBushTarget || distToTarget <= 2.2)) {
            const pt = this.pickOpenEscapePoint(tb, threat.wolfX, threat.wolfZ, true);
            tb.fleeBushX = pt.x;
            tb.fleeBushZ = pt.z;
            tb.fleeIsBushTarget = false;
            tb.fleeReplanTimer = 1.4;
          } else if (
            !tb.fleeIsBushTarget &&
            tb.fleeReplanTimer <= 0 &&
            threat.dist < 14.0
          ) {
            // Re-angle escape path dynamically so they weave away from pursuers instead of running into walls!
            const pt = this.pickOpenEscapePoint(tb, threat.x, threat.z, true);
            tb.fleeBushX = pt.x;
            tb.fleeBushZ = pt.z;
            tb.fleeReplanTimer = 1.5;
          }

          if (distToTarget > 1.45 || tb.isJumping) {
            // Full Shift-sprint escape (10.6 m/s when stamina available, 6.2 m/s while regenerating!)
            const wantsSprint = threat.dist < 24.0 || !tb.fleeIsBushTarget;
            const sprinting = this.updateBotSprintStamina(tb, wantsSprint, true, dt);
            const fleeSpeed = sprinting ? 10.6 : 6.2;

            this.moveWithFenceVault(
              tb,
              tb.fleeBushX,
              tb.fleeBushZ,
              fleeSpeed,
              dt,
              0.45,
              1.75,
              0.45,
              false
            );
            tb.isMoving = true;
            tb.isSprinting = sprinting;
            tb.fleeSafeTimer = 0;

            // If we made it into Safe Zone while fleeing, sell crops & reset immediately!
            if (inSafe) {
              tb.inventory = { corn: 0, sugarcane: 0, durian: 0 };
              tb.equippedWeapon = 'stick';
              tb.fsmState = 'SEEK_CROP';
              this.pickCropTarget(tb);
            }
          } else {
            // Reached destination (either open safe spot or hiding bush with NO Wolf around)
            this.updateBotSprintStamina(tb, false, false, dt);
            if (!wolfNearby && threat.guardDist > 16.0) {
              tb.fleeSafeTimer += dt;
              const waitSec = tb.fleeIsBushTarget ? 2.2 : 0.8;
              if (tb.fleeSafeTimer >= waitSec) {
                const totalItems =
                  tb.inventory.corn + tb.inventory.sugarcane + tb.inventory.durian;
                tb.fsmState = totalItems >= tb.sellTargetCount ? 'SELL' : 'SEEK_CROP';
                if (tb.fsmState === 'SEEK_CROP') this.pickCropTarget(tb);
              }
            } else if (wolfNearby) {
              const pt = this.pickOpenEscapePoint(tb, threat.wolfX, threat.wolfZ, true);
              tb.fleeBushX = pt.x;
              tb.fleeBushZ = pt.z;
              tb.fleeIsBushTarget = false;
            } else {
              tb.fleeSafeTimer = 0;
            }
          }
          break;
        }

        case 'SELL': {
          // Shift-sprint back to Buyer Safe Zone whenever stamina > 35%!
          const wantsSprint = tb.stamina > (tb.isSprinting ? 20 : 45);
          const sprinting = this.updateBotSprintStamina(tb, wantsSprint, true, dt);
          const speed = sprinting ? 10.6 : 6.5;

          const dist = this.moveWithFenceVault(
            tb,
            this.world.safeZoneCenter.x,
            this.world.safeZoneCenter.z,
            speed,
            dt,
            0.45,
            1.75,
            0.45,
            false
          );
          tb.isMoving = true;
          tb.isSprinting = sprinting;
          if (dist <= 4.6 && !tb.isJumping) {
            tb.inventory = { corn: 0, sugarcane: 0, durian: 0 };
            tb.equippedWeapon = 'stick'; // Upgrades to longer-reach Stick after cashing in!
            tb.sellTargetCount = 3 + Math.floor(Math.random() * 3);
            tb.fsmState = 'SEEK_CROP';
            this.pickCropTarget(tb);
          }
          break;
        }
      }

      tb.isHiddenInBush =
        !inSafe && !tb.isMoving && this.world.isInHidingBush(tb.x, tb.z);
    }
  }

  // ---------- 2. BOT GUARD AI (Cow.gltf) — HUNTS BOTH HUMAN THIEVES & BOT THIEVES! ----------

  private isInsideSmoke(x: number, z: number, env?: TacticalBotEnvironment): boolean {
    if (!env || env.smokes.length === 0) return false;
    for (const s of env.smokes) {
      const dx = x - s.x;
      const dz = z - s.z;
      if (dx * dx + dz * dz <= s.radius * s.radius) return true;
    }
    return false;
  }

  private collectThiefTargets(
    humans: HumanActorView[],
    env?: TacticalBotEnvironment
  ): TargetCandidate[] {
    const out: TargetCandidate[] = [];
    for (const h of humans) {
      if (h.role !== 'thief' || h.respawnShieldActive) continue;
      out.push({
        id: h.socketId,
        isHuman: true,
        x: h.x,
        y: h.y,
        z: h.z,
        isHiddenInBush: h.isHiddenInBush || this.isInsideSmoke(h.x, h.z, env),
        isFlashlightOn: h.isFlashlightOn,
        isHarvesting: h.isHarvesting,
        harvestNoiseRadius: h.harvestNoiseRadius,
        inSafeZone: this.world.isInSafeZone(h.x, h.z),
      });
    }
    for (const tb of this.thiefBots.values()) {
      if (tb.fsmState === 'DEAD') continue;
      out.push({
        id: tb.id,
        isHuman: false,
        x: tb.x,
        y: tb.y,
        z: tb.z,
        isHiddenInBush: tb.isHiddenInBush || this.isInsideSmoke(tb.x, tb.z, env),
        isFlashlightOn: tb.isFlashlightOn,
        isHarvesting: tb.isHarvesting,
        harvestNoiseRadius: tb.harvestNoiseRadius,
        inSafeZone: this.world.isInSafeZone(tb.x, tb.z),
      });
    }
    // Decoy Clones attract Cow Guards & Wolves exactly like real visible Thieves!
    if (env && env.clones.length > 0) {
      for (const c of env.clones) {
        out.push({
          id: c.id,
          isHuman: false,
          isClone: true,
          x: c.x,
          y: c.y,
          z: c.z,
          isHiddenInBush: false,
          isFlashlightOn: true,
          isHarvesting: false,
          harvestNoiseRadius: 12,
          inSafeZone: this.world.isInSafeZone(c.x, c.z),
        });
      }
    }
    return out;
  }

  private insideBounds(x: number, z: number, b: TerritoryBounds, pad = 0): boolean {
    return x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad;
  }

  private detectTargetForGuard(
    g: GuardBot,
    targets: TargetCandidate[]
  ): { target: TargetCandidate; reason: string } | null {
    const fwdX = Math.sin(g.yaw);
    const fwdZ = Math.cos(g.yaw);
    let best: { target: TargetCandidate; reason: string; dist: number } | null = null;

    for (const t of targets) {
      if (t.inSafeZone || t.isHiddenInBush) continue;
      if (!this.insideBounds(t.x, t.z, g.bounds)) continue;

      const dx = t.x - g.x;
      const dz = t.z - g.z;
      const dist = Math.hypot(dx, dz);

      let reason = '';
      if (dist <= 3.5) {
        reason = 'seen';
      } else if (dist <= GUARD_DETECT_RANGE && dist > 1e-4) {
        const dot = (dx * fwdX + dz * fwdZ) / dist;
        if (dot >= GUARD_HALF_FOV_COS) reason = 'seen';
      }
      if (!reason && t.isHarvesting && dist <= t.harvestNoiseRadius) {
        reason = 'harvest_noise';
      }
      if (!reason && t.isFlashlightOn && dist <= 24) {
        reason = 'flashlight_hit';
      }

      if (reason && (!best || dist < best.dist)) {
        best = { target: t, reason, dist };
      }
    }

    return best ? { target: best.target, reason: best.reason } : null;
  }

  private stepGuardBots(
    dt: number,
    humans: HumanActorView[],
    env?: TacticalBotEnvironment
  ): void {
    const targets = this.collectThiefTargets(humans, env);
    const targetById = new Map(targets.map((t) => [t.id, t]));

    for (const g of this.guardBots.values()) {
      g.isMoving = false;
      if (g.shootTimer > 0) g.shootTimer = Math.max(0, g.shootTimer - dt);

      switch (g.state) {
        case 'STUNNED': {
          g.stunTimer -= dt;
          if (g.stunTimer <= 0) {
            g.stunTimer = 0;
            g.state = 'RETURN';
          }
          break;
        }

        case 'PATROL': {
          const hit = this.detectTargetForGuard(g, targets);
          if (hit) {
            g.state = 'ALERT';
            g.alertTimer = 0.5;
            g.targetId = hit.target.id;
            g.targetIsHuman = hit.target.isHuman;
            if (hit.target.isHuman) {
              this.callbacks.onBotGuardAlertHuman(g.id, hit.target.id, hit.reason);
            }
            break;
          }

          const wp = g.waypoints[g.waypointIndex];
          const dist = this.moveWithFenceVault(
            g,
            wp.x,
            wp.z,
            g.patrolSpeed,
            dt,
            0.46,
            1.65,
            0.45,
            true
          );
          g.isMoving = true;
          if (dist <= 1.2 && !g.isJumping) {
            g.waypointIndex = (g.waypointIndex + 1) % g.waypoints.length;
          }
          break;
        }

        case 'ALERT': {
          const target = g.targetId ? targetById.get(g.targetId) : undefined;
          if (target) {
            const desired = Math.atan2(target.x - g.x, target.z - g.z);
            const delta = ((desired - g.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
            g.yaw += delta * (1 - Math.exp(-14 * dt));
          }
          g.alertTimer -= dt;
          if (g.alertTimer <= 0) {
            g.state = target && !target.inSafeZone ? 'CHASE_SHOOT' : 'RETURN';
            g.shootTimer = 0.25;
          }
          break;
        }

        case 'CHASE_SHOOT': {
          const target = g.targetId ? targetById.get(g.targetId) : undefined;
          if (
            !target ||
            target.inSafeZone ||
            target.isHiddenInBush ||
            !this.insideBounds(target.x, target.z, g.bounds, 2.5)
          ) {
            g.targetId = null;
            g.state = 'RETURN';
            break;
          }

          const dx = target.x - g.x;
          const dz = target.z - g.z;
          const dist = Math.hypot(dx, dz);

          if (dist > 7.0 || g.isJumping) {
            this.moveWithFenceVault(g, target.x, target.z, g.chaseSpeed, dt, 0.46, 1.65, 0.45, true);
            g.isMoving = true;
          } else {
            const desired = Math.atan2(dx, dz);
            const delta = ((desired - g.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
            g.yaw += delta * (1 - Math.exp(-14 * dt));
          }

          if (!g.isJumping && dist <= GUARD_SHOOT_RANGE && g.shootTimer <= 0) {
            g.shootTimer = GUARD_SHOOT_INTERVAL;
            const len = Math.hypot(dx, target.y + 1.0 - (g.y + 1.25), dz) || 1;
            const spread = (Math.random() - 0.5) * 0.08;
            const dirX = dx / len + spread * (-dz / len);
            const dirY = (target.y + 1.0 - (g.y + 1.25)) / len;
            const dirZ = dz / len + spread * (dx / len);
            const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
            this.callbacks.onBotGuardShoot(
              g.id,
              { x: g.x + Math.sin(g.yaw) * 0.55, y: g.y + 1.25, z: g.z + Math.cos(g.yaw) * 0.55 },
              { x: dirX / dLen, y: dirY / dLen, z: dirZ / dLen },
              27
            );
          }
          break;
        }

        case 'RETURN': {
          const hit = this.detectTargetForGuard(g, targets);
          if (hit) {
            g.state = 'ALERT';
            g.alertTimer = 0.4;
            g.targetId = hit.target.id;
            g.targetIsHuman = hit.target.isHuman;
            break;
          }
          const wp = g.waypoints[g.waypointIndex];
          const dist = this.moveWithFenceVault(g, wp.x, wp.z, g.returnSpeed, dt, 0.46, 1.65, 0.45, true);
          g.isMoving = true;
          if (dist <= 1.8 && !g.isJumping) {
            g.state = 'PATROL';
          }
          break;
        }
      }
    }
  }

  // ---------- 3. BOT WOLF AI (Wolf.gltf — 2x Speed, Sniffs THROUGH BUSHES!) ----------

  private stepWolfBots(
    dt: number,
    humans: HumanActorView[],
    env?: TacticalBotEnvironment
  ): void {
    const targets = this.collectThiefTargets(humans, env);
    const targetById = new Map(targets.map((t) => [t.id, t]));
    const wolfSpeedMult = env?.wolfSpeedMult ?? 1.0;

    for (const w of this.wolfBots.values()) {
      const master = this.guardBots.get(w.masterId);
      if (!master) continue;

      if (w.biteCooldown > 0) w.biteCooldown = Math.max(0, w.biteCooldown - dt);
      if (w.barkCooldown > 0) w.barkCooldown = Math.max(0, w.barkCooldown - dt);

      // Meat Bait distraction: pulls ALL nearby Wolves within 22m to chew the meat for 4s!
      if (w.state !== 'STUNNED' && env && env.baits.length > 0) {
        let nearestBait: { x: number; z: number; dist: number } | null = null;
        for (const b of env.baits) {
          const db = Math.hypot(b.x - w.x, b.z - w.z);
          if (db <= 22.0 && (!nearestBait || db < nearestBait.dist)) {
            nearestBait = { x: b.x, z: b.z, dist: db };
          }
        }
        if (nearestBait) {
          w.state = 'CHASE';
          w.targetId = null;
          if (nearestBait.dist > 0.9 || w.isJumping) {
            this.moveWithFenceVault(
              w,
              nearestBait.x,
              nearestBait.z,
              master.chaseSpeed * 1.75 * wolfSpeedMult,
              dt,
              0.36,
              1.45,
              0.36,
              true
            );
          }
          continue;
        }
      }

      // Find nearest Thief within sniff range (IGNORES isHiddenInBush — wolves smell through bushes!)
      let sniffed: TargetCandidate | null = null;
      let sniffDist = Infinity;
      for (const t of targets) {
        if (t.inSafeZone) continue;
        if (!this.insideBounds(t.x, t.z, master.bounds, 4.0)) continue;
        const dWolf = Math.hypot(t.x - w.x, t.z - w.z);
        const dMaster = Math.hypot(t.x - master.x, t.z - master.z);
        if (dMaster > 34) continue;
        if (dWolf <= WOLF_DETECT_RANGE || (master.targetId === t.id && master.state === 'CHASE_SHOOT')) {
          if (dWolf < sniffDist) {
            sniffDist = dWolf;
            sniffed = t;
          }
        }
      }

      const heelX = master.x + Math.cos(master.yaw) * 1.45 * w.sideSign - Math.sin(master.yaw) * 0.55;
      const heelZ = master.z - Math.sin(master.yaw) * 1.45 * w.sideSign - Math.cos(master.yaw) * 0.55;

      switch (w.state) {
        case 'STUNNED': {
          w.stunTimer -= dt;
          if (w.stunTimer <= 0) {
            w.stunTimer = 0;
            w.state = sniffed ? 'CHASE' : 'RETURN';
          }
          break;
        }

        case 'FOLLOW': {
          if (sniffed) {
            w.state = 'CHASE';
            w.targetId = sniffed.id;
            w.targetIsHuman = sniffed.isHuman;
            if (w.barkCooldown <= 0) {
              w.barkCooldown = 2.8;
              this.callbacks.onBotWolfBark(w.x, w.z, sniffed.isHiddenInBush);
            }
            break;
          }
          const dHeel = Math.hypot(heelX - w.x, heelZ - w.z);
          if (dHeel > 0.7 || w.isJumping) {
            this.moveWithFenceVault(w, heelX, heelZ, 8.0, dt, 0.36, 1.45, 0.36, true);
          } else {
            const delta = ((master.yaw - w.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
            w.yaw += delta * (1 - Math.exp(-8 * dt));
          }
          break;
        }

        case 'CHASE': {
          const target = w.targetId ? targetById.get(w.targetId) : undefined;
          if (
            !target ||
            target.inSafeZone ||
            !this.insideBounds(target.x, target.z, master.bounds, 4.0) ||
            Math.hypot(target.x - master.x, target.z - master.z) > 36
          ) {
            w.targetId = null;
            w.state = 'RETURN';
            break;
          }

          const d = Math.hypot(target.x - w.x, target.z - w.z);
          if (d > 1.1 || w.isJumping) {
            // 2x Guard chase speed (~11.8 m/s), +35% faster during Blood Moon!
            this.moveWithFenceVault(
              w,
              target.x,
              target.z,
              master.chaseSpeed * 1.95 * wolfSpeedMult,
              dt,
              0.36,
              1.45,
              0.36,
              true
            );
          }
          if (!w.isJumping && d <= WOLF_BITE_RANGE && w.biteCooldown <= 0) {
            w.biteCooldown = 1.25;
            if (target.isClone) {
              // Wolf chomped the Decoy Clone!
            } else if (target.isHuman) {
              this.callbacks.onBotWolfBiteHuman(w.id, target.id, 15);
            } else {
              this.applyDamageToThiefBot(target.id, 15, w.x, w.z);
            }
          }
          break;
        }

        case 'RETURN': {
          if (sniffed) {
            w.state = 'CHASE';
            w.targetId = sniffed.id;
            w.targetIsHuman = sniffed.isHuman;
            break;
          }
          const d = this.moveWithFenceVault(w, heelX, heelZ, 9.6, dt, 0.36, 1.45, 0.36, true);
          if (d <= 2.2 && !w.isJumping) {
            w.state = 'FOLLOW';
          }
          break;
        }
      }
    }
  }

  public getSnapshot(): RoomBotsSnapshot {
    const guardBots: SerializedGuardBot[] = [];
    for (const g of this.guardBots.values()) {
      guardBots.push({
        id: g.id,
        role: g.role,
        state: g.state,
        x: Number(g.x.toFixed(2)),
        y: Number(g.y.toFixed(2)),
        z: Number(g.z.toFixed(2)),
        yaw: Number(g.yaw.toFixed(3)),
        isMoving: g.isMoving,
        isJumping: g.isJumping,
        stunRemaining: Number(g.stunTimer.toFixed(2)),
      });
    }

    const wolfBots: SerializedWolfBot[] = [];
    for (const w of this.wolfBots.values()) {
      wolfBots.push({
        id: w.id,
        masterId: w.masterId,
        state: w.state,
        x: Number(w.x.toFixed(2)),
        y: Number(w.y.toFixed(2)),
        z: Number(w.z.toFixed(2)),
        yaw: Number(w.yaw.toFixed(3)),
        isJumping: w.isJumping,
        stunRemaining: Number(w.stunTimer.toFixed(2)),
      });
    }

    const thiefBots: SerializedThiefBot[] = [];
    for (const tb of this.thiefBots.values()) {
      thiefBots.push({
        id: tb.id,
        name: tb.name,
        modelFile: tb.modelFile,
        fsmState: tb.fsmState,
        x: Number(tb.x.toFixed(2)),
        y: Number(tb.y.toFixed(2)),
        z: Number(tb.z.toFixed(2)),
        yaw: Number(tb.yaw.toFixed(3)),
        isMoving: tb.isMoving,
        isSprinting: tb.isSprinting,
        isJumping: tb.isJumping,
        isFlashlightOn: tb.isFlashlightOn,
        isHiddenInBush: tb.isHiddenInBush,
        isHarvesting: tb.isHarvesting,
        harvestNoiseRadius: tb.harvestNoiseRadius,
        equippedWeapon: tb.equippedWeapon,
        isAttacking: tb.attackAnimTimer > 0,
        hp: Math.round(tb.hp),
        maxHp: tb.maxHp,
      });
    }

    return {
      roster: this.lastRoster,
      guardBots,
      wolfBots,
      thiefBots,
    };
  }
}
