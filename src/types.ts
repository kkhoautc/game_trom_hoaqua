import type * as THREE from 'three';

export type CropType = 'corn' | 'sugarcane' | 'durian';

export type ZoneId =
  | 'safe_zone'
  | 'corn_field'
  | 'sugarcane_field'
  | 'durian_orchard'
  | 'wild_bushes';

export type NPCState = 'PATROL' | 'ALERT' | 'CHASE_SHOOT' | 'RETURN' | 'STUNNED';

export type NPCRole = 'farmer' | 'patrol';

export type DogState = 'FOLLOW' | 'CHASE' | 'STUNNED' | 'RETURN';

export type EquippedWeapon = 'none' | 'knife' | 'stick';

export type DetectionReason =
  | 'none'
  | 'seen'
  | 'flashlight_hit'
  | 'beam_crossed'
  | 'harvest_noise'
  | 'dog_alert'
  | 'dog_bush_alert';

export interface UpgradeState {
  backpackLevel: number;
  toolLevel: number;
  bootsLevel: number;
  armorLevel: number;
}

export interface ToolUnlocks {
  hasKnife: boolean; // Required to harvest Sugarcane
  hasStick: boolean; // Required to harvest Durian
}

export type CropInventory = Record<CropType, number>;

export interface CropConfig {
  type: CropType;
  label: string;
  unitLabel: string;
  sellPrice: number;
  baseHarvestDuration: number;
  respawnSeconds: number;
  accentColor: string;
  requiredTool?: 'knife' | 'stick';
}

export interface FieldPatch {
  id: string;
  type: CropType;
  label: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  fenced: boolean;
}

export interface HidingBush {
  id: string;
  x: number;
  z: number;
  radius: number;
}

export interface ZoneDefinition {
  id: ZoneId;
  name: string;
  subtitle: string;
  accentColor: string;
  isSafe: boolean;
  shape: 'circle' | 'rect';
  center: { x: number; z: number };
  radius?: number;
  minX?: number;
  maxX?: number;
  minZ?: number;
  maxZ?: number;
}

export interface CircleCollider {
  x: number;
  z: number;
  radius: number;
  blocksVision?: boolean;
  tag?: string;
}

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Physical height of the collider in meters (e.g., 1.2m for jumpable farm fences) */
  height?: number;
  blocksVision?: boolean;
  tag?: string;
}

export interface HarvestInstanceRef {
  layerKey: 'cornCobs' | 'sugarcaneUpper' | 'durianFruits';
  mesh: THREE.InstancedMesh;
  instanceIndex: number;
  baseMatrix: THREE.Matrix4;
}

export interface CropNode {
  id: string;
  type: CropType;
  zone: ZoneId;
  patchId: string;
  position: { x: number; y: number; z: number };
  harvestable: boolean;
  respawnTimer: number;
  maxRespawnTime: number;
  regrowAnim: number;
  harvestRefs: HarvestInstanceRef[];
}

export interface HarvestPromptState {
  kind: 'none' | 'ready' | 'harvesting' | 'backpack_full' | 'regrowing' | 'tool_locked';
  cropId?: string;
  cropType?: CropType;
  cropLabel?: string;
  lockMessage?: string;
  progress: number; // 0..1
  respawnRemaining?: number;
}

export interface DangerStatus {
  level: 'safe' | 'clear' | 'alert' | 'chase';
  alertCount: number;
  chaseCount: number;
  nearestThreatDist: number | null;
  detectionReason: DetectionReason;
}

export interface NPCSnapshot {
  id: string;
  role: NPCRole;
  state: NPCState;
  zone: ZoneId;
  x: number;
  z: number;
  yaw: number;
  detectionReason: DetectionReason;
  stunTimer: number;
}

export interface DogSnapshot {
  id: string;
  masterId: string;
  state: DogState;
  x: number;
  z: number;
  stunTimer: number;
}

export interface DeathDropSummary {
  dropped: CropInventory;
  totalDropped: number;
}

export interface GameStateSnapshot {
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  money: number;
  isBeingChased: boolean;
  inventory: CropInventory;
  backpackUsed: number;
  backpackCapacity: number;
  backpackValue: number;
  upgrades: UpgradeState;
  tools: ToolUnlocks;
  equippedWeapon: EquippedWeapon;
}

export interface EngineStats {
  fps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
}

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

export type MatchPhase = 'playing' | 'summary';
export type MapEventKind = 'none' | 'golden_durian' | 'blood_moon';
export type TacticalGadgetKey = 'bait' | 'smoke' | 'clone' | 'trap' | 'whistle';
export type EmotePresetId = 'mercy' | 'taunt' | 'bark' | 'durian' | 'halt' | 'dance';

export interface MatchStateSnapshot {
  matchNumber: number;
  phase: MatchPhase;
  remainingSec: number;
  durationSec: number;
}

export interface MatchMvpThief {
  username: string;
  moneyEarned: number;
  duriansStolen: number;
  cropsStolen: number;
  isGuest?: boolean;
}

export interface MatchMvpGuard {
  username: string;
  thievesCaught: number;
  hitsLanded: number;
  moneyEarned: number;
  isGuest?: boolean;
}

export interface MatchScoreboardEntry {
  username: string;
  role: 'thief' | 'guard';
  moneyEarned: number;
  highlightLabel: string;
  isMvp: boolean;
}

export interface MatchSummaryPayload {
  matchNumber: number;
  roomCode: string;
  nextMatchInSec: number;
  thiefMvp: MatchMvpThief | null;
  guardMvp: MatchMvpGuard | null;
  scoreboard: MatchScoreboardEntry[];
}

export interface MapEventState {
  kind: MapEventKind;
  remainingSec: number;
  rewardMultiplier: number;
  wolfSpeedMultiplier: number;
  goldenDurian: {
    id: string;
    x: number;
    z: number;
    value: number;
  } | null;
}

export interface TacticalWorldSnapshot {
  baits: Array<{ id: string; ownerSocketId: string; x: number; z: number; remainingSec: number }>;
  smokes: Array<{
    id: string;
    ownerSocketId: string;
    x: number;
    z: number;
    radius: number;
    remainingSec: number;
  }>;
  clones: Array<{
    id: string;
    ownerSocketId: string;
    ownerName: string;
    modelFile: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    isJumping: boolean;
    remainingSec: number;
  }>;
  traps: Array<{ id: string; ownerSocketId: string; x: number; z: number; remainingSec: number }>;
  whistleMarks: Array<{
    id: string;
    targetId: string;
    targetName: string;
    x: number;
    z: number;
    remainingSec: number;
    reason: 'whistle' | 'trap';
  }>;
}

export interface EmoteBroadcastPayload {
  senderSocketId: string;
  senderName: string;
  role: 'thief' | 'guard';
  emoteId: EmotePresetId;
  text: string;
  x: number;
  z: number;
  danceSec: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: number;
  username: string;
  role: 'thief' | 'guard';
  moneyEarned: number;
  duriansStolen: number;
  thievesCaught: number;
  mvpWins: number;
  matchesPlayed: number;
}

export interface RemotePlayerMinimapSnapshot {
  socketId: string;
  username: string;
  role: 'thief' | 'guard';
  isBot?: boolean;
  x: number;
  z: number;
  yaw: number;
  isFlashlightOn: boolean;
  flashlightRange: number;
  flashlightHalfAngle: number;
  isHiddenInBush: boolean;
  isSpotted: boolean;
  isHarvestingNoise: boolean;
}

export interface GuardSensorAlert {
  active: boolean;
  kind: 'none' | 'harvest_noise' | 'flashlight_clash' | 'thief_seen';
  label: string;
  distance: number;
  targetX: number;
  targetZ: number;
}

export interface PlayerTelemetry {
  role: 'thief' | 'guard';
  stamina: number;
  maxStamina: number;
  isSprinting: boolean;
  isExhausted: boolean;
  isMoving: boolean;
  isHarvesting: boolean;
  isGrounded: boolean;
  isFlashlightOn: boolean;
  flashlightRange: number;
  flashlightHalfAngle: number;
  isHiddenInBush: boolean;
  equippedWeapon: EquippedWeapon;
  isAttacking: boolean;
  gunCooldownRatio: number; // 0 = ready, 1 = just fired
  ammoInMag: number; // Guard current magazine rounds (0..30)
  magCapacity: number; // Guard magazine size (30, infinite reserve!)
  isReloading: boolean;
  reloadRemaining: number; // seconds left in 3.0s reload
  reloadDuration: number; // 3.0s
  stunRemaining: number; // seconds remaining if Guard was stunned by Thief melee
  rootRemaining?: number; // seconds remaining if Thief stepped in Bear Trap
  isInSmoke?: boolean;
  speed: number;
  position: { x: number; y: number; z: number };
  yaw: number;
  zone: ZoneDefinition;
  pointerLocked: boolean;
  harvestPrompt: HarvestPromptState;
}
