import * as THREE from 'three';
import type {
  DangerStatus,
  DetectionReason,
  DogSnapshot,
  DogState,
  NPCRole,
  NPCSnapshot,
  NPCState,
  ZoneId,
} from '../types';
import {
  DEFAULT_DOG_MODEL_ENTRY,
  DEFAULT_NPC_MODEL_ENTRY,
} from './CharacterCatalog';
import { ModelLoader, type LoadedCharacterInstance } from './ModelLoader';
import { ProceduralAssets, type DogRig, type NPCRig } from './ProceduralAssets';
import type { WorldBuilder } from './WorldBuilder';

export type HybridAIMode = 'offline_full' | 'online_light' | 'online_minimal' | 'online_disabled';

export interface PlayerStealthInput {
  position: THREE.Vector3;
  isFlashlightOn: boolean;
  isHiddenInBush: boolean;
  flashlightOrigin: THREE.Vector3;
  flashlightDirection: THREE.Vector3;
  flashlightRange: number;
  flashlightHalfAngle: number;
  isHarvesting: boolean;
  harvestNoiseRadius: number;
}

interface TerritoryBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface BluePatrolSpec {
  id: string;
  rowStart: number; // 0..2 (covers rowStart & rowStart+1)
  colStart: number; // 0..2 (covers colStart & colStart+1)
  hasDog?: boolean;
}

interface GuardAgent {
  id: string;
  role: NPCRole;
  homePatchId: string;
  homeZone: ZoneId;
  homeBounds: TerritoryBounds;
  waypoints: Array<{ x: number; z: number }>;
  initialSpawn: { x: number; z: number };
  initialYaw: number;
  initialWaypointIndex: number;
  waypointIndex: number;

  patrolSpeed: number;
  chaseSpeed: number;
  returnSpeed: number;
  patrolBeamHex: number;
  patrolSpotHex: number;

  rig: NPCRig;
  gltf: LoadedCharacterInstance | null;
  gltfGunMount: THREE.Group;
  position: THREE.Vector3;
  yaw: number;
  state: NPCState;
  detectionReason: DetectionReason;

  alertTimer: number;
  stunTimer: number;
  bushHideTimer: number;
  shootTimer: number;
  stealthEscapeTimer: number;
  muzzleFlashTimer: number;
  muzzleFlashMesh: THREE.Mesh;

  spotColorHex: number;
  spotIntensity: number;
  beamConeMat: THREE.MeshBasicMaterial;

  // Parabolic fence-vaulting jump state (peak 1.65m in ~0.45s)
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;

  animPhase: number;
  stuckTimer: number;
  lastProgressPos: THREE.Vector3;
  nudgeSign: number;
}

interface DogAgent {
  id: string;
  master: GuardAgent;
  rig: DogRig;
  gltf: LoadedCharacterInstance | null;
  position: THREE.Vector3;
  yaw: number;
  state: DogState;
  stunTimer: number;
  biteCooldown: number;
  stealthEscapeTimer: number;
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;
  animPhase: number;
  sideSign: number;
}

interface TracerBullet {
  active: boolean;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
}

export interface NPCManagerCallbacks {
  onGuardAlert?: (guardId: string, reason: DetectionReason) => void;
  onGuardShoot?: (guardId: string) => void;
  onGuardStunned?: (guardId: string, stunDuration: number) => void;
  onPlayerHit?: (rawDamage: number) => void;
  onDogAlert?: (dogId: string, reason: DetectionReason) => void;
  onDogBite?: (rawDamage: number) => void;
  onDogStunned?: (dogId: string, stunDuration: number) => void;
}

export class NPCManager {
  // Night Stealth detection & pursuit constants
  public static readonly DETECT_RANGE = 18.0;
  public static readonly HALF_FOV_DEG = 22;
  public static readonly HALF_FOV_RAD = (NPCManager.HALF_FOV_DEG * Math.PI) / 180;
  public static readonly CLOSE_PROXIMITY_RANGE = 3.5;

  public static readonly ALERT_DURATION = 0.5;
  public static readonly SHOOT_RANGE = 14.0;
  public static readonly SHOOT_INTERVAL = 1.5;

  // Exact 1.5x field area territory limit (sqrt(1.5) linear factor per axis) & 5s human stun
  public static readonly TERRITORY_AREA_MULTIPLIER = 1.5;
  public static readonly GUARD_STUN_DURATION = 5.0;
  public static readonly BUSH_EVADE_DELAY = 0.55;

  // Escape / cut-tail constants
  public static readonly DARK_ESCAPE_RANGE = 22.0;
  public static readonly DARK_ESCAPE_DURATION = 3.5;

  // NPC fence-vaulting arc constants
  public static readonly NPC_JUMP_PEAK = 1.65;
  public static readonly NPC_JUMP_DURATION = 0.45;

  public static readonly BULLET_RAW_DAMAGE = 20;

  // Companion Guard Dog constants (minority: 3 of 8 guards on 4x4 map, EXACT 2x NPC speed!)
  public static readonly DOG_DETECT_RANGE = 12.5;
  public static readonly DOG_BITE_RANGE = 1.55;
  public static readonly DOG_BITE_COOLDOWN = 1.25;
  public static readonly DOG_BITE_DAMAGE = 15;
  public static readonly DOG_JUMP_PEAK = 1.45;
  public static readonly DOG_JUMP_DURATION = 0.36;

  // Base speeds for Yellow Farmers (Blue Patrols are faster; Guard Dogs run at exact 2x their master!)
  private readonly patrolSpeed = 3.3;
  private readonly chaseSpeed = 5.3;
  private readonly returnSpeed = 4.2;
  private readonly vaultHorizontalSpeed = 6.9;
  private readonly dogVaultSpeed = 12.2;
  private readonly dogRadius = 0.36;
  private readonly bulletSpeed = 25.5;
  private readonly bulletSpreadRad = 0.058;
  private readonly npcRadius = 0.46;

  private readonly guards: GuardAgent[] = [];
  private readonly dogs: DogAgent[] = [];
  private readonly bullets: TracerBullet[] = [];
  /** Fixed pool of 2 SpotLights dynamically assigned to the 2 nearest guards (<48m) — 0 shader recompiles & 3x faster GPU shading! */
  private readonly guardLightPool: THREE.SpotLight[] = [];
  private readonly rootGroup = new THREE.Group();

  private hybridMode: HybridAIMode = 'offline_full';
  private readonly lightOnlineGuardIds = new Set<string>([
    'patrol_blue_nw',
    'patrol_blue_ne',
    'patrol_blue_sw',
    'patrol_blue_se',
  ]);
  private readonly lightOnlineDogIds = new Set<string>([
    'dog_patrol_blue_nw',
    'dog_patrol_blue_se',
  ]);
  private readonly minimalOnlineGuardIds = new Set<string>([
    'patrol_blue_nw',
    'patrol_blue_se',
  ]);
  private readonly minimalOnlineDogIds = new Set<string>([
    'dog_patrol_blue_nw',
  ]);

  private latestDetectionReason: DetectionReason = 'none';
  private spawnGeneration = 0;

  // Reusable scratch objects (zero per-frame allocations)
  private readonly muzzleWorldPos = new THREE.Vector3();
  private readonly aimDir = new THREE.Vector3();
  private readonly toGuardVec = new THREE.Vector3();
  private readonly guardBeamOrigin = new THREE.Vector3();
  private readonly guardBeamDir = new THREE.Vector3();
  private readonly samplePt = new THREE.Vector3();
  private readonly closestOnGuard = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly tempQuat = new THREE.Quaternion();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: WorldBuilder,
    private readonly callbacks: NPCManagerCallbacks = {}
  ) {
    this.rootGroup.name = 'NPCManagerRoot';
    this.scene.add(this.rootGroup);
    this.initGuardLightPool(2);
    this.spawnGuards();
    this.initBulletPool(32);
  }

  private initGuardLightPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const spot = new THREE.SpotLight(
        0xffeac2,
        0,
        NPCManager.DETECT_RANGE,
        NPCManager.HALF_FOV_RAD,
        0.48,
        1.25
      );
      spot.castShadow = false;
      this.rootGroup.add(spot);
      this.rootGroup.add(spot.target);
      this.guardLightPool.push(spot);
    }
  }

  private createVolumetricBeamGeometry(): THREE.BufferGeometry {
    const length = NPCManager.DETECT_RANGE;
    const radius = length * Math.tan(NPCManager.HALF_FOV_RAD);
    const geo = new THREE.ConeGeometry(radius, length, 18, 1, true);

    geo.translate(0, -length * 0.5, 0);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const t = Math.max(0, Math.min(1, z / length));
      const intensity = Math.pow(1 - t, 1.45);
      colors[i * 3] = intensity;
      colors[i * 3 + 1] = intensity;
      colors[i * 3 + 2] = intensity;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  private isInsideTerritory(x: number, z: number, bounds: TerritoryBounds, pad = 0): boolean {
    return (
      x >= bounds.minX - pad &&
      x <= bounds.maxX + pad &&
      z >= bounds.minZ - pad &&
      z <= bounds.maxZ + pad
    );
  }

  private clampToTerritory(pos: THREE.Vector3, bounds: TerritoryBounds, pad = 0): void {
    pos.x = Math.max(bounds.minX - pad, Math.min(bounds.maxX + pad, pos.x));
    pos.z = Math.max(bounds.minZ - pad, Math.min(bounds.maxZ + pad, pos.z));
  }

  private spawnGuards(): void {
    const linearScale = Math.sqrt(NPCManager.TERRITORY_AREA_MULTIPLIER); // ~1.22474 -> exact 1.5x field area
    const worldLimit = this.world.mapExtent - 1.4;

    const sharedBeamGeo = this.createVolumetricBeamGeometry();
    const sharedFlashGeo = new THREE.OctahedronGeometry(0.22, 0);
    const sharedFlashMat = new THREE.MeshBasicMaterial({ color: 0xfff59e });

    const createGuardInstance = (opts: {
      id: string;
      role: NPCRole;
      homePatchId: string;
      homeZone: ZoneId;
      homeBounds: TerritoryBounds;
      rawWaypoints: Array<{ x: number; z: number }>;
      hasDog?: boolean;
    }): void => {
      // Keep patrol waypoints strictly clear of the random Buyer Safe Zone
      const safeWaypoints = opts.rawWaypoints.map((wp) => {
        const dx = wp.x - this.world.safeZoneCenter.x;
        const dz = wp.z - this.world.safeZoneCenter.z;
        const dist = Math.hypot(dx, dz);
        const minClear = this.world.safeZoneRadius + 3.2;
        if (dist < minClear) {
          const angle = dist > 1e-4 ? Math.atan2(dz, dx) : 0.6;
          return {
            x: Math.max(
              opts.homeBounds.minX + 1.2,
              Math.min(opts.homeBounds.maxX - 1.2, this.world.safeZoneCenter.x + Math.cos(angle) * minClear)
            ),
            z: Math.max(
              opts.homeBounds.minZ + 1.2,
              Math.min(opts.homeBounds.maxZ - 1.2, this.world.safeZoneCenter.z + Math.sin(angle) * minClear)
            ),
          };
        }
        return wp;
      });

      // Pick the waypoint farthest from playerSpawn so player never spawns right inside a beam
      let bestStartIdx = 0;
      let bestStartDist = -1;
      for (let i = 0; i < safeWaypoints.length; i++) {
        const wp = safeWaypoints[i];
        const d = Math.hypot(wp.x - this.world.playerSpawn.x, wp.z - this.world.playerSpawn.z);
        if (d > bestStartDist) {
          bestStartDist = d;
          bestStartIdx = i;
        }
      }

      const startWp = safeWaypoints[bestStartIdx];
      const nextIdx = (bestStartIdx + 1) % safeWaypoints.length;
      const nextWp = safeWaypoints[nextIdx];
      const initialYaw = Math.atan2(nextWp.x - startWp.x, nextWp.z - startWp.z);

      const isBlue = opts.role === 'patrol';
      const rig = ProceduralAssets.createNPCModel(isBlue ? 'patrol_blue' : 'farmer_yellow');
      rig.group.position.set(startWp.x, 0, startWp.z);
      rig.group.rotation.y = initialYaw;

      const patrolBeamHex = isBlue ? 0x7dd3fc : 0xffe49c;
      const patrolSpotHex = isBlue ? 0x93c5fd : 0xffeac2;

      const beamConeMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        color: patrolBeamHex,
        transparent: true,
        opacity: isBlue ? 0.19 : 0.15,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: true,
      });
      const beamCone = new THREE.Mesh(sharedBeamGeo, beamConeMat);
      beamCone.position.set(0.32, 1.32, 0.28);
      beamCone.rotation.x = 0.055;
      rig.group.add(beamCone);

      // Visual role ring on ground (Yellow = Farmer Cow, Cyan = Blue Patrol Cow!)
      const roleRing = ProceduralAssets.createRoleGroundRing(
        isBlue ? 0x38bdf8 : 0xfacc15,
        0.46,
        0.64,
        isBlue ? 0.72 : 0.56
      );
      rig.group.add(roleRing);

      // Gun + flashlight mount & muzzle flash for Cow.gltf NPCs (stays visible when bodyPivot hides)
      const gltfGunMount = new THREE.Group();
      gltfGunMount.position.set(-0.34, 1.12, 0.32);
      const gltfProps = ProceduralAssets.createGltfWeaponProps();
      gltfProps.gun.visible = true;
      gltfGunMount.add(gltfProps.gun);
      const gltfFlash = gltfProps.flashlight;
      gltfFlash.visible = true;
      gltfFlash.position.set(0.66, 0.16, -0.02);
      gltfGunMount.add(gltfFlash);
      gltfGunMount.visible = false;
      rig.group.add(gltfGunMount);

      const muzzleFlashMesh = new THREE.Mesh(sharedFlashGeo, sharedFlashMat);
      muzzleFlashMesh.visible = false;
      rig.muzzlePoint.add(muzzleFlashMesh);

      this.rootGroup.add(rig.group);

      const guard: GuardAgent = {
        id: opts.id,
        role: opts.role,
        homePatchId: opts.homePatchId,
        homeZone: opts.homeZone,
        homeBounds: opts.homeBounds,
        waypoints: safeWaypoints,
        initialSpawn: { x: startWp.x, z: startWp.z },
        initialYaw,
        initialWaypointIndex: nextIdx,
        waypointIndex: nextIdx,
        patrolSpeed: isBlue ? 4.0 : this.patrolSpeed,
        chaseSpeed: isBlue ? 6.0 : this.chaseSpeed,
        returnSpeed: isBlue ? 4.9 : this.returnSpeed,
        patrolBeamHex,
        patrolSpotHex,
        rig,
        gltf: null,
        gltfGunMount,
        position: new THREE.Vector3(startWp.x, 0, startWp.z),
        yaw: initialYaw,
        state: 'PATROL',
        detectionReason: 'none',
        alertTimer: 0,
        stunTimer: 0,
        bushHideTimer: 0,
        shootTimer: 0.45,
        stealthEscapeTimer: 0,
        muzzleFlashTimer: 0,
        muzzleFlashMesh,
        spotColorHex: patrolSpotHex,
        spotIntensity: 34,
        beamConeMat,
        isJumping: false,
        jumpElapsed: 0,
        jumpCooldown: 0,
        animPhase: Math.random() * Math.PI * 2,
        stuckTimer: 0,
        lastProgressPos: new THREE.Vector3(startWp.x, 0, startWp.z),
        nudgeSign: 1,
      };
      this.guards.push(guard);

      // Attach Cow.gltf (SkeletonUtils.clone cached!) with automatic procedural fallback on error
      if (DEFAULT_NPC_MODEL_ENTRY) {
        const gen = this.spawnGeneration;
        void ModelLoader.loadCharacterInstance(DEFAULT_NPC_MODEL_ENTRY.fileName, {
          targetHeight: isBlue ? 1.78 : 1.72,
          castShadow: false,
          receiveShadow: false,
        }).then((inst) => {
          if (!inst || gen !== this.spawnGeneration) {
            inst?.dispose();
            return;
          }
          guard.gltf = inst;
          guard.rig.bodyPivot.visible = false;
          guard.rig.group.add(inst.root);
          guard.gltfGunMount.visible = true;
          // Move muzzleFlashMesh onto the Cow's visible gun barrel!
          guard.muzzleFlashMesh.position.set(0, 0.02, 0.66);
          guard.gltfGunMount.add(guard.muzzleFlashMesh);
          guard.rig.stunHalo.position.y = isBlue ? 2.08 : 2.02;
        });
      }

      // Attach fast Wolf.gltf Guard Dog (EXACT 2x master speed!) to the 4 Blue Patrols
      if (opts.hasDog) {
        const sideSign = this.dogs.length % 2 === 0 ? 1 : -1;
        const dogRig = ProceduralAssets.createDogModel();
        const heelX = startWp.x + Math.cos(initialYaw) * 1.45 * sideSign;
        const heelZ = startWp.z - Math.sin(initialYaw) * 1.45 * sideSign;
        const dogPos = new THREE.Vector3(heelX, 0, heelZ);
        this.world.resolveCircleCollision(dogPos, this.dogRadius);

        const dogRing = ProceduralAssets.createRoleGroundRing(0xfb923c, 0.34, 0.48, 0.58);
        dogRig.group.add(dogRing);
        dogRig.group.position.copy(dogPos);
        dogRig.group.rotation.y = initialYaw;
        this.rootGroup.add(dogRig.group);

        const dogAgent: DogAgent = {
          id: `dog_${opts.id}`,
          master: guard,
          rig: dogRig,
          gltf: null,
          position: dogPos,
          yaw: initialYaw,
          state: 'FOLLOW',
          stunTimer: 0,
          biteCooldown: 0,
          stealthEscapeTimer: 0,
          isJumping: false,
          jumpElapsed: 0,
          jumpCooldown: 0,
          animPhase: Math.random() * Math.PI * 2,
          sideSign,
        };
        this.dogs.push(dogAgent);

        if (DEFAULT_DOG_MODEL_ENTRY) {
          const gen = this.spawnGeneration;
          void ModelLoader.loadCharacterInstance(DEFAULT_DOG_MODEL_ENTRY.fileName, {
            targetHeight: 0.85,
            rotationY: DEFAULT_DOG_MODEL_ENTRY.rotationY,
            castShadow: false,
            receiveShadow: false,
          }).then((inst) => {
            if (!inst || gen !== this.spawnGeneration) {
              inst?.dispose();
              return;
            }
            dogAgent.gltf = inst;
            dogAgent.rig.bodyPivot.visible = false;
            dogAgent.rig.group.add(inst.root);
            dogAgent.rig.stunHalo.position.set(0, 1.08, 0.25);
          });
        }
      }
    };

    // =========================================================================
    // 1. 6 YELLOW FARMER COWS (Balanced Offline Quota: 6 Farmers + 4 Blue Patrols = 10 Guards!)
    //    Distributed symmetrically across the 4x4 grid (indices 1, 2, 5, 10, 13, 14).
    // =========================================================================
    const farmerPatchIndices = [1, 2, 5, 10, 13, 14];
    for (const patchIdx of farmerPatchIndices) {
      const patch = this.world.fieldPatches[patchIdx];
      if (!patch) continue;
      const patchW = patch.maxX - patch.minX;
      const patchD = patch.maxZ - patch.minZ;
      const cx = (patch.minX + patch.maxX) * 0.5;
      const cz = (patch.minZ + patch.maxZ) * 0.5;
      const halfW = (patchW * linearScale) * 0.5;
      const halfD = (patchD * linearScale) * 0.5;

      const homeBounds: TerritoryBounds = {
        minX: Math.max(-worldLimit, cx - halfW),
        maxX: Math.min(worldLimit, cx + halfW),
        minZ: Math.max(-worldLimit, cz - halfD),
        maxZ: Math.min(worldLimit, cz + halfD),
      };

      const homeZone: ZoneId =
        patch.type === 'corn'
          ? 'corn_field'
          : patch.type === 'sugarcane'
            ? 'sugarcane_field'
            : 'durian_orchard';

      const inset = 4.4;
      const rawWaypoints =
        patch.type === 'sugarcane'
          ? [
              { x: cx, z: patch.minZ + inset },
              { x: patch.maxX - inset, z: cz },
              { x: cx, z: patch.maxZ - inset },
              { x: patch.minX + inset, z: cz },
            ]
          : [
              { x: patch.minX + inset, z: patch.minZ + inset },
              { x: patch.maxX - inset, z: patch.minZ + inset },
              { x: patch.maxX - inset, z: patch.maxZ - inset },
              { x: patch.minX + inset, z: patch.maxZ - inset },
            ];

      createGuardInstance({
        id: `farmer_${patch.id}`,
        role: 'farmer',
        homePatchId: patch.id,
        homeZone,
        homeBounds,
        rawWaypoints,
      });
    }

    // =========================================================================
    // 2. 4 BLUE PATROL COWS (each roams a 2x2 corner quadrant with its own Wolf.gltf!)
    //    Total Offline Guards = 6 Yellow Farmers + 4 Blue Patrols = 10 Guards (+ 4 Wolves)!
    // =========================================================================
    const bands: Array<[number, number]> = [
      [-73, -41],
      [-35, -3],
      [3, 35],
      [41, 73],
    ];
    const blueSpecs: BluePatrolSpec[] = [
      { id: 'patrol_blue_nw', rowStart: 0, colStart: 0, hasDog: true },
      { id: 'patrol_blue_ne', rowStart: 0, colStart: 2, hasDog: true },
      { id: 'patrol_blue_sw', rowStart: 2, colStart: 0, hasDog: true },
      { id: 'patrol_blue_se', rowStart: 2, colStart: 2, hasDog: true },
    ];

    for (const spec of blueSpecs) {
      const minX = bands[spec.colStart][0];
      const maxX = bands[spec.colStart + 1][1];
      const minZ = bands[spec.rowStart][0];
      const maxZ = bands[spec.rowStart + 1][1];

      // Territory spans the exact 2x2 square of 4 farm patches (+2m edge border)
      const homeBounds: TerritoryBounds = {
        minX: Math.max(-worldLimit, minX - 2.0),
        maxX: Math.min(worldLimit, maxX + 2.0),
        minZ: Math.max(-worldLimit, minZ - 2.0),
        maxZ: Math.min(worldLimit, maxZ + 2.0),
      };

      // Centers of the 4 patches forming this 2x2 square
      const cLeftX = (bands[spec.colStart][0] + bands[spec.colStart][1]) * 0.5;
      const cRightX = (bands[spec.colStart + 1][0] + bands[spec.colStart + 1][1]) * 0.5;
      const cTopZ = (bands[spec.rowStart][0] + bands[spec.rowStart][1]) * 0.5;
      const cBotZ = (bands[spec.rowStart + 1][0] + bands[spec.rowStart + 1][1]) * 0.5;
      const midX = (minX + maxX) * 0.5;
      const midZ = (minZ + maxZ) * 0.5;

      // Sweeping figure/square patrol hitting all 4 patches + central cross-corridors!
      const rawWaypoints = [
        { x: cLeftX, z: cTopZ },
        { x: midX, z: cTopZ },
        { x: cRightX, z: cTopZ },
        { x: cRightX, z: midZ },
        { x: cRightX, z: cBotZ },
        { x: midX, z: cBotZ },
        { x: cLeftX, z: cBotZ },
        { x: cLeftX, z: midZ },
      ];

      createGuardInstance({
        id: spec.id,
        role: 'patrol',
        homePatchId: `quad_r${spec.rowStart}c${spec.colStart}`,
        homeZone: 'wild_bushes',
        homeBounds,
        rawWaypoints,
        hasDog: spec.hasDog,
      });
    }
  }

  private initBulletPool(count: number): void {
    const coreGeo = new THREE.CapsuleGeometry(0.055, 0.58, 3, 6);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xfff073 });
    const glowGeo = new THREE.CapsuleGeometry(0.11, 0.68, 3, 6);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xff9d2e,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });

    for (let i = 0; i < count; i++) {
      const group = new THREE.Group();
      group.visible = false;
      group.add(new THREE.Mesh(coreGeo, coreMat));
      group.add(new THREE.Mesh(glowGeo, glowMat));
      this.rootGroup.add(group);

      this.bullets.push({
        active: false,
        mesh: group,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        age: 0,
        maxAge: 1.6,
      });
    }
  }

  private isGuardEnabled(g: GuardAgent): boolean {
    if (this.hybridMode === 'offline_full') return true;
    if (this.hybridMode === 'online_disabled') return false;
    if (this.hybridMode === 'online_minimal') return this.minimalOnlineGuardIds.has(g.id);
    return this.lightOnlineGuardIds.has(g.id);
  }

  private isDogEnabled(d: DogAgent): boolean {
    if (this.hybridMode === 'offline_full') return true;
    if (this.hybridMode === 'online_disabled') return false;
    if (this.hybridMode === 'online_minimal') return this.minimalOnlineDogIds.has(d.id);
    return this.lightOnlineDogIds.has(d.id);
  }

  public setHybridMode(mode: HybridAIMode): void {
    this.hybridMode = mode;
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      const enabled = this.isGuardEnabled(g);
      if (!enabled) {
        g.rig.group.visible = false;
        g.state = 'PATROL';
        g.detectionReason = 'none';
        g.rig.alertIcon.visible = false;
        g.rig.stunHalo.visible = false;
        g.muzzleFlashMesh.visible = false;
      }
    }
    for (let i = 0; i < this.dogs.length; i++) {
      const d = this.dogs[i];
      if (!this.isDogEnabled(d)) {
        d.rig.group.visible = false;
        d.state = 'FOLLOW';
        d.rig.stunHalo.visible = false;
      }
    }
    if (mode === 'online_disabled') {
      for (const spot of this.guardLightPool) {
        spot.intensity = 0;
      }
      for (const b of this.bullets) {
        this.deactivateBullet(b);
      }
      this.latestDetectionReason = 'none';
    }
  }

  public rebuildAfterWorldReset(): void {
    this.spawnGeneration++;
    for (const g of this.guards) {
      g.gltf?.dispose();
      this.rootGroup.remove(g.rig.group);
    }
    for (const d of this.dogs) {
      d.gltf?.dispose();
      this.rootGroup.remove(d.rig.group);
    }
    this.guards.length = 0;
    this.dogs.length = 0;
    this.latestDetectionReason = 'none';
    for (const b of this.bullets) {
      this.deactivateBullet(b);
    }
    for (const spot of this.guardLightPool) {
      spot.intensity = 0;
    }
    this.spawnGuards();
    this.setHybridMode(this.hybridMode);
  }

  // =========================================================================
  // MAIN UPDATE LOOP (4 STEALTH DETECTIONS INCLUDING BEAM-VS-BEAM, BUYER SAFE ZONE)
  // =========================================================================

  public update(
    dt: number,
    elapsed: number,
    playerInput: PlayerStealthInput,
    cameraPos: THREE.Vector3,
    playerRole: 'thief' | 'guard' = 'thief',
    tactical?: { wolfSpeedMultiplier?: number; baits?: Array<{ x: number; z: number }> }
  ): void {
    // AI guards & dogs treat Guard players as friendly teammates!
    const playerInSafeZone =
      playerRole === 'guard' ||
      this.world.isInSafeZone(playerInput.position.x, playerInput.position.z);

    const pPos = playerInput.position;
    const visDist = Math.max(54, playerInput.flashlightRange + 18);
    const visDistSq = visDist * visDist;
    const lightDistSq = 48 * 48;

    let nearest0: GuardAgent | null = null;
    let nearest0DistSq = lightDistSq;
    let nearest1: GuardAgent | null = null;
    let nearest1DistSq = lightDistSq;

    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (!this.isGuardEnabled(g)) {
        g.rig.group.visible = false;
        continue;
      }
      this.updateGuardFSM(g, dt, playerInput, playerInSafeZone);

      const dx = g.position.x - pPos.x;
      const dz = g.position.z - pPos.z;
      const dSq = dx * dx + dz * dz;
      const isVisible = dSq <= visDistSq;
      g.rig.group.visible = isVisible;

      if (isVisible) {
        this.updateGuardVisuals(g, dt, elapsed, cameraPos);
      } else {
        g.rig.group.position.copy(g.position);
        g.rig.group.rotation.y = g.yaw;
      }

      // Track the 2 closest guards within 48m for the pooled dynamic SpotLights
      if (dSq < nearest0DistSq) {
        nearest1 = nearest0;
        nearest1DistSq = nearest0DistSq;
        nearest0 = g;
        nearest0DistSq = dSq;
      } else if (dSq < nearest1DistSq) {
        nearest1 = g;
        nearest1DistSq = dSq;
      }
    }

    this.assignPooledGuardLight(0, nearest0);
    this.assignPooledGuardLight(1, nearest1);

    this.updateDogs(dt, elapsed, playerInput, playerInSafeZone, tactical);

    if (!this.isAnyGuardHostile()) {
      this.latestDetectionReason = 'none';
    }

    this.updateBullets(dt, playerInput.position, playerInSafeZone);
  }

  private assignPooledGuardLight(slotIdx: number, guard: GuardAgent | null): void {
    const spot = this.guardLightPool[slotIdx];
    if (!spot) return;
    if (!guard) {
      spot.intensity = 0;
      return;
    }
    const sinY = Math.sin(guard.yaw);
    const cosY = Math.cos(guard.yaw);
    const lx = guard.position.x + cosY * 0.32 + sinY * 0.28;
    const ly = guard.position.y + 1.32;
    const lz = guard.position.z - sinY * 0.32 + cosY * 0.28;

    spot.position.set(lx, ly, lz);
    spot.target.position.set(lx + sinY * 14.0, guard.position.y + 0.55, lz + cosY * 14.0);
    spot.target.updateMatrixWorld();
    spot.color.setHex(guard.spotColorHex);
    spot.intensity = guard.spotIntensity;
  }

  /**
   * Checks whether the player's 36m flashlight cone crosses / collides with
   * this guard's 18m volumetric flashlight cone in 3D space!
   */
  private doFlashlightBeamsIntersect(
    g: GuardAgent,
    input: PlayerStealthInput
  ): boolean {
    if (!input.isFlashlightOn) return false;

    this.guardBeamOrigin.set(g.position.x, g.position.y + 1.32, g.position.z);

    // Quick broad-phase sphere reject
    const maxCombinedRange = input.flashlightRange + NPCManager.DETECT_RANGE;
    if (input.flashlightOrigin.distanceTo(this.guardBeamOrigin) > maxCombinedRange) {
      return false;
    }

    // Guard beam forward unit vector (aligned with its +Z and slight downward tilt)
    this.guardBeamDir
      .set(Math.sin(g.yaw), -0.055, Math.cos(g.yaw))
      .normalize();

    const tanPlayer = Math.tan(input.flashlightHalfAngle);
    const tanGuard = Math.tan(NPCManager.HALF_FOV_RAD);
    const sampleCount = 12;
    const stepLen = input.flashlightRange / sampleCount;

    for (let i = 1; i <= sampleCount; i++) {
      const s = i * stepLen;
      this.samplePt
        .copy(input.flashlightOrigin)
        .addScaledVector(input.flashlightDirection, s);

      // Stop tracing player beam if it hits the ground or a solid trunk
      if (this.samplePt.y < 0.05) break;
      if (this.world.hitsVisionObstacle(this.samplePt.x, this.samplePt.z, 0.15)) {
        break;
      }

      // Project sample point onto guard's 18m beam axis
      this.toGuardVec.subVectors(this.samplePt, this.guardBeamOrigin);
      const t = this.toGuardVec.dot(this.guardBeamDir);
      if (t < 0.8 || t > NPCManager.DETECT_RANGE) continue;

      this.closestOnGuard
        .copy(this.guardBeamOrigin)
        .addScaledVector(this.guardBeamDir, t);

      const sepDist = this.samplePt.distanceTo(this.closestOnGuard);
      // Inner visible core overlap threshold (0.65 prevents overly twitchy edge grazes)
      const combinedCoreRadius = (s * tanPlayer + t * tanGuard) * 0.65;
      if (sepDist <= combinedCoreRadius) {
        if (
          this.world.hasLineOfSight(
            this.guardBeamOrigin.x,
            this.guardBeamOrigin.z,
            this.closestOnGuard.x,
            this.closestOnGuard.z
          )
        ) {
          return true;
        }
      }
    }

    return false;
  }

  /**
   * Evaluates all 4 Night Stealth detection conditions:
   *  (a) Direct sight inside NPC's 18m / 22° cone OR proximity <= 3.5m -> 'seen'
   *  (b) Player's active 36m flashlight beam hits this NPC directly -> 'flashlight_hit'
   *  (c) Player's active 36m flashlight beam crosses this NPC's 18m beam -> 'beam_crossed'
   *  (d) Guard hears harvesting rustle within tool noise radius -> 'harvest_noise'
   */
  private evaluateDetection(
    g: GuardAgent,
    input: PlayerStealthInput,
    playerInSafeZone: boolean
  ): DetectionReason {
    // Respect Buyer Safe Zone, Large Hiding Bushes (evades NPCs!), and strict 1.5x field territory
    if (playerInSafeZone) return 'none';
    if (input.isHiddenInBush) return 'none';
    if (!this.isInsideTerritory(input.position.x, input.position.z, g.homeBounds)) {
      return 'none';
    }

    const p = input.position;
    const dx = p.x - g.position.x;
    const dz = p.z - g.position.z;
    const dist = Math.hypot(dx, dz);

    // (a1) Too close in the pitch-black night (<= 3.5m)
    if (dist <= NPCManager.CLOSE_PROXIMITY_RANGE) {
      if (this.world.hasLineOfSight(g.position.x, g.position.z, p.x, p.z)) {
        return 'seen';
      }
    }

    // (a2) Inside NPC's 18m / 22° half-angle flashlight cone (unobstructed LoS)
    if (dist <= NPCManager.DETECT_RANGE && dist > 1e-4) {
      const fwdX = Math.sin(g.yaw);
      const fwdZ = Math.cos(g.yaw);
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (
        dot >= Math.cos(NPCManager.HALF_FOV_RAD) &&
        this.world.hasLineOfSight(g.position.x, g.position.z, p.x, p.z)
      ) {
        return 'seen';
      }
    }

    // (b) Player shines their active 36m flashlight directly onto this NPC
    if (input.isFlashlightOn) {
      this.toGuardVec.set(
        g.position.x - input.flashlightOrigin.x,
        g.position.y + 1.25 - input.flashlightOrigin.y,
        g.position.z - input.flashlightOrigin.z
      );
      const dist3D = this.toGuardVec.length();
      if (dist3D <= input.flashlightRange && dist3D > 0.2) {
        this.toGuardVec.divideScalar(dist3D);
        const beamDot = this.toGuardVec.dot(input.flashlightDirection);
        if (
          beamDot >= Math.cos(input.flashlightHalfAngle) &&
          this.world.hasLineOfSight(p.x, p.z, g.position.x, g.position.z)
        ) {
          return 'flashlight_hit';
        }
      }

      // (c) Player's 36m flashlight beam crosses / clashes into NPC's 18m flashlight beam!
      if (this.doFlashlightBeamsIntersect(g, input)) {
        return 'beam_crossed';
      }
    }

    // (d) Guard hears player harvesting rustle within tool noise radius (works 360°)
    if (input.isHarvesting && dist <= input.harvestNoiseRadius) {
      return 'harvest_noise';
    }

    return 'none';
  }

  private enterAlertState(g: GuardAgent, reason: DetectionReason): void {
    if (g.state === 'STUNNED') return;
    g.state = 'ALERT';
    g.detectionReason = reason;
    this.latestDetectionReason = reason;
    g.alertTimer = NPCManager.ALERT_DURATION;
    g.bushHideTimer = 0;
    g.stealthEscapeTimer = 0;
    g.rig.alertIcon.visible = true;
    g.rig.stunHalo.visible = false;
    this.callbacks.onGuardAlert?.(g.id, reason);
  }

  private enterReturnState(g: GuardAgent): void {
    g.state = 'RETURN';
    g.detectionReason = 'none';
    g.rig.alertIcon.visible = false;
    g.rig.stunHalo.visible = false;
    g.bushHideTimer = 0;
    g.stealthEscapeTimer = 0;
    g.stuckTimer = 0;

    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < g.waypoints.length; i++) {
      const wp = g.waypoints[i];
      const dx = wp.x - g.position.x;
      const dz = wp.z - g.position.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    g.waypointIndex = bestIdx;
  }

  private updateGuardFSM(
    g: GuardAgent,
    dt: number,
    input: PlayerStealthInput,
    playerInSafeZone: boolean
  ): void {
    if (g.jumpCooldown > 0) {
      g.jumpCooldown = Math.max(0, g.jumpCooldown - dt);
    }

    const playerPos = input.position;
    const dxPlayer = playerPos.x - g.position.x;
    const dzPlayer = playerPos.z - g.position.z;
    const distToPlayer = Math.sqrt(dxPlayer * dxPlayer + dzPlayer * dzPlayer);
    const playerInTerritory = this.isInsideTerritory(playerPos.x, playerPos.z, g.homeBounds);

    switch (g.state) {
      case 'STUNNED': {
        g.stunTimer -= dt;
        if (g.position.y > 0) {
          g.position.y = Math.max(0, g.position.y - 10 * dt);
        }
        g.isJumping = false;
        g.rig.alertIcon.visible = false;
        g.rig.stunHalo.visible = true;
        g.rig.stunHalo.rotation.y += dt * 6.2;

        if (g.stunTimer <= 0) {
          g.stunTimer = 0;
          g.rig.stunHalo.visible = false;
          this.enterReturnState(g);
        }
        break;
      }

      case 'PATROL': {
        // Broad-phase skip: impossible to detect player farther than 54m away (saves CPU for 24 NPCs!)
        if (distToPlayer <= 54) {
          const reason = this.evaluateDetection(g, input, playerInSafeZone);
          if (reason !== 'none') {
            this.enterAlertState(g, reason);
            return;
          }
        }

        const wp = g.waypoints[g.waypointIndex];
        // Blue 4-patch patrols vault 1.2m fences smoothly while roaming across their 2x2 square!
        const arrived = this.moveGuardToward(
          g,
          wp.x,
          wp.z,
          g.patrolSpeed,
          dt,
          g.role === 'patrol'
        );
        if (arrived) {
          g.waypointIndex = (g.waypointIndex + 1) % g.waypoints.length;
        }
        break;
      }

      case 'ALERT': {
        const desiredYaw = Math.atan2(dxPlayer, dzPlayer);
        this.rotateGuardYaw(g, desiredYaw, 15, dt);

        if (playerInSafeZone || !playerInTerritory || input.isHiddenInBush) {
          this.enterReturnState(g);
          return;
        }

        if (g.isJumping) {
          this.advanceGuardJumpArc(g, dt);
        }

        g.alertTimer -= dt;
        if (g.alertTimer <= 0) {
          g.state = 'CHASE_SHOOT';
          g.shootTimer = 0.35;
          g.bushHideTimer = 0;
          g.stealthEscapeTimer = 0;
        }
        break;
      }

      case 'CHASE_SHOOT': {
        // Guard strictly cannot pursue into Safe Zone OR outside its 1.5x field territory!
        if (playerInSafeZone || !playerInTerritory) {
          this.enterReturnState(g);
          return;
        }

        // Hiding inside a Large Field-Edge Bush breaks Guard NPC line-of-sight & evades chase!
        if (input.isHiddenInBush) {
          g.bushHideTimer += dt;
          if (g.bushHideTimer >= NPCManager.BUSH_EVADE_DELAY) {
            this.enterReturnState(g);
            return;
          }
          const desiredYaw = Math.atan2(dxPlayer, dzPlayer);
          this.rotateGuardYaw(g, desiredYaw, 5, dt);
          break;
        } else {
          g.bushHideTimer = 0;
        }

        // Dark stealth escape rule: farther than 22m AND keeps flashlight OFF continuously for 3.5s
        if (distToPlayer > NPCManager.DARK_ESCAPE_RANGE && !input.isFlashlightOn) {
          g.stealthEscapeTimer += dt;
          if (g.stealthEscapeTimer >= NPCManager.DARK_ESCAPE_DURATION) {
            this.enterReturnState(g);
            return;
          }
        } else {
          g.stealthEscapeTimer = 0;
        }

        // Chase player inside the guard's operating territory (1.5x field for Yellow, 2x2 quad for Blue)
        if (distToPlayer > 6.8 || g.isJumping) {
          this.moveGuardToward(g, playerPos.x, playerPos.z, g.chaseSpeed, dt, true);
        } else {
          const desiredYaw = Math.atan2(dxPlayer, dzPlayer);
          this.rotateGuardYaw(g, desiredYaw, 14, dt);
        }

        // Shoot glowing tracer bullet every 1.5s when within 14m & clear LoS
        g.shootTimer -= dt;
        if (
          !g.isJumping &&
          g.shootTimer <= 0 &&
          distToPlayer <= NPCManager.SHOOT_RANGE &&
          this.world.hasLineOfSight(g.position.x, g.position.z, playerPos.x, playerPos.z)
        ) {
          g.yaw = Math.atan2(dxPlayer, dzPlayer);
          g.rig.group.rotation.y = g.yaw;
          g.rig.group.updateMatrixWorld(true);

          this.fireBullet(g, playerPos);
          g.shootTimer = NPCManager.SHOOT_INTERVAL;
        }
        break;
      }

      case 'RETURN': {
        if (distToPlayer <= 54) {
          const reason = this.evaluateDetection(g, input, playerInSafeZone);
          if (reason !== 'none') {
            this.enterAlertState(g, reason);
            return;
          }
        }

        const wp = g.waypoints[g.waypointIndex];
        const arrived = this.moveGuardToward(g, wp.x, wp.z, g.returnSpeed, dt, true);
        if (arrived && !g.isJumping) {
          g.state = 'PATROL';
          g.waypointIndex = (g.waypointIndex + 1) % g.waypoints.length;
        }
        break;
      }
    }
  }

  private advanceGuardJumpArc(g: GuardAgent, dt: number): void {
    g.jumpElapsed += dt;
    const u = Math.min(1, g.jumpElapsed / NPCManager.NPC_JUMP_DURATION);
    g.position.y = 4 * NPCManager.NPC_JUMP_PEAK * u * (1 - u);
    if (u >= 1) {
      g.position.y = 0;
      g.isJumping = false;
      g.jumpElapsed = 0;
      g.jumpCooldown = 0.35;
    }
  }

  private moveGuardToward(
    g: GuardAgent,
    targetX: number,
    targetZ: number,
    speed: number,
    dt: number,
    canJumpFences: boolean
  ): boolean {
    const dx = targetX - g.position.x;
    const dz = targetZ - g.position.z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist <= 1.05 && !g.isJumping) {
      g.stuckTimer = 0;
      return true;
    }

    let dirX = dist > 1e-4 ? dx / dist : Math.sin(g.yaw);
    let dirZ = dist > 1e-4 ? dz / dist : Math.cos(g.yaw);

    if (
      canJumpFences &&
      !g.isJumping &&
      g.jumpCooldown <= 0 &&
      this.world.isInteriorFenceAhead(
        g.position.x,
        g.position.z,
        dirX,
        dirZ,
        0.92,
        this.npcRadius
      )
    ) {
      g.isJumping = true;
      g.jumpElapsed = 0;
      g.stuckTimer = 0;
    }

    if (g.isJumping) {
      this.advanceGuardJumpArc(g, dt);
    } else if (g.stuckTimer > 0.45) {
      const perpX = -dirZ * g.nudgeSign;
      const perpZ = dirX * g.nudgeSign;
      dirX = dirX * 0.45 + perpX * 0.85;
      dirZ = dirZ * 0.45 + perpZ * 0.85;
      const norm = Math.hypot(dirX, dirZ) || 1;
      dirX /= norm;
      dirZ /= norm;
    }

    const moveSpeed = g.isJumping ? Math.max(speed, this.vaultHorizontalSpeed) : speed;
    const step = g.isJumping ? moveSpeed * dt : Math.min(dist, moveSpeed * dt);
    g.position.x += dirX * step;
    g.position.z += dirZ * step;

    this.world.resolveCircleCollision(g.position, this.npcRadius);

    // Strictly clamp guard inside its 1.5x field area operating territory!
    this.clampToTerritory(g.position, g.homeBounds);

    // Keep guards strictly outside the random Buyer NPC's Safe Zone sanctuary
    const sdx = g.position.x - this.world.safeZoneCenter.x;
    const sdz = g.position.z - this.world.safeZoneCenter.z;
    const sDist = Math.hypot(sdx, sdz);
    const minSafeDist = this.world.safeZoneRadius + 0.85;
    if (sDist < minSafeDist && sDist > 1e-4) {
      g.position.x = this.world.safeZoneCenter.x + (sdx / sDist) * minSafeDist;
      g.position.z = this.world.safeZoneCenter.z + (sdz / sDist) * minSafeDist;
    }

    if (!g.isJumping) {
      const movedDist = Math.hypot(
        g.position.x - g.lastProgressPos.x,
        g.position.z - g.lastProgressPos.z
      );
      if (movedDist < 0.015) {
        g.stuckTimer += dt;
        if (g.stuckTimer > 1.6) {
          g.nudgeSign *= -1;
          g.stuckTimer = 0.5;
        }
      } else {
        g.stuckTimer = Math.max(0, g.stuckTimer - dt * 2);
        g.lastProgressPos.copy(g.position);
      }
    }

    const desiredYaw = Math.atan2(dirX, dirZ);
    this.rotateGuardYaw(g, desiredYaw, 11, dt);

    g.animPhase += dt * (speed * 2.2);
    return false;
  }

  private rotateGuardYaw(
    g: GuardAgent,
    desiredYaw: number,
    turnRate: number,
    dt: number
  ): void {
    const delta = ((desiredYaw - g.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    g.yaw += delta * (1 - Math.exp(-turnRate * dt));
  }

  private updateGuardVisuals(
    g: GuardAgent,
    dt: number,
    elapsed: number,
    cameraPos: THREE.Vector3
  ): void {
    g.rig.group.position.copy(g.position);
    g.rig.group.rotation.y = g.yaw;

    const blend = 1 - Math.exp(-12 * dt);
    const isStunned = g.state === 'STUNNED';
    const isMovingState = g.state !== 'ALERT' && !isStunned;
    const isAiming = g.state === 'ALERT' || g.state === 'CHASE_SHOOT';

    if (g.gltf) {
      const animSpeed = isStunned
        ? 0
        : isMovingState
          ? g.state === 'CHASE_SHOOT'
            ? g.chaseSpeed + 2.2
            : g.patrolSpeed
          : 0;
      g.gltf.animator.update(dt, {
        speed: animSpeed,
        isSprinting: g.state === 'CHASE_SHOOT',
        isGrounded: !g.isJumping,
        isStunned,
      });
    } else if (isStunned) {
      // Dizzy stunned posture with slumped torso & wobbling head for 5s
      g.rig.leftLegPivot.rotation.x *= 1 - blend;
      g.rig.rightLegPivot.rotation.x *= 1 - blend;
      g.rig.leftArmPivot.rotation.x += (0.35 - g.rig.leftArmPivot.rotation.x) * blend;
      g.rig.rightArmPivot.rotation.x += (0.28 - g.rig.rightArmPivot.rotation.x) * blend;
      g.rig.bodyPivot.rotation.x += (0.26 - g.rig.bodyPivot.rotation.x) * blend;
      g.rig.bodyPivot.position.y += (-0.09 - g.rig.bodyPivot.position.y) * blend;
      g.rig.head.rotation.z = Math.sin(elapsed * 10) * 0.34;
    } else if (g.isJumping) {
      g.rig.leftLegPivot.rotation.x += (-0.52 - g.rig.leftLegPivot.rotation.x) * blend;
      g.rig.rightLegPivot.rotation.x += (0.4 - g.rig.rightLegPivot.rotation.x) * blend;
      g.rig.leftArmPivot.rotation.x += (-0.75 - g.rig.leftArmPivot.rotation.x) * blend;
      g.rig.bodyPivot.rotation.x *= 1 - blend;
      g.rig.bodyPivot.position.y *= 1 - blend;
      g.rig.head.rotation.z *= 1 - blend;
    } else if (isMovingState) {
      const swing = Math.sin(g.animPhase);
      const amp = g.state === 'CHASE_SHOOT' ? 0.78 : 0.5;
      g.rig.leftLegPivot.rotation.x = swing * amp;
      g.rig.rightLegPivot.rotation.x = -swing * amp;
      g.rig.leftArmPivot.rotation.x = -swing * (amp * 0.8);
      g.rig.bodyPivot.rotation.x *= 1 - blend;
      g.rig.bodyPivot.position.y = Math.abs(Math.cos(g.animPhase)) * 0.05;
      g.rig.head.rotation.z *= 1 - blend;
    } else {
      g.rig.leftLegPivot.rotation.x *= 1 - blend;
      g.rig.rightLegPivot.rotation.x *= 1 - blend;
      g.rig.leftArmPivot.rotation.x *= 1 - blend;
      g.rig.bodyPivot.rotation.x *= 1 - blend;
      g.rig.bodyPivot.position.y *= 1 - blend;
      g.rig.head.rotation.z *= 1 - blend;
    }

    if (!isStunned) {
      const targetGunPitch = isAiming ? -Math.PI / 2 : -0.55;
      g.rig.rightArmPivot.rotation.x +=
        (targetGunPitch - g.rig.rightArmPivot.rotation.x) * blend;
    }

    if (g.rig.alertIcon.visible) {
      g.rig.alertIcon.position.y = 2.58 + Math.sin(elapsed * 9) * 0.1;
      g.rig.alertIcon.lookAt(cameraPos);
    }

    if (g.muzzleFlashTimer > 0) {
      g.muzzleFlashTimer -= dt;
      if (g.muzzleFlashTimer <= 0) {
        g.muzzleFlashMesh.visible = false;
      }
    }

    switch (g.state) {
      case 'PATROL':
        g.beamConeMat.color.setHex(g.patrolBeamHex);
        g.beamConeMat.opacity = g.role === 'patrol' ? 0.19 : 0.15;
        g.spotColorHex = g.patrolSpotHex;
        g.spotIntensity = g.role === 'patrol' ? 38 : 32;
        break;
      case 'ALERT': {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 18);
        g.beamConeMat.color.setHex(0xff772e);
        g.beamConeMat.opacity = 0.22 + pulse * 0.1;
        g.spotColorHex = 0xff994d;
        g.spotIntensity = 42;
        break;
      }
      case 'CHASE_SHOOT':
        g.beamConeMat.color.setHex(0xff3044);
        g.beamConeMat.opacity = 0.23;
        g.spotColorHex = 0xff6b6b;
        g.spotIntensity = 44;
        break;
      case 'RETURN':
        g.beamConeMat.color.setHex(0x78b2ff);
        g.beamConeMat.opacity = 0.13;
        g.spotColorHex = 0xb8d4ff;
        g.spotIntensity = 28;
        break;
      case 'STUNNED':
        g.beamConeMat.color.setHex(0xfde047);
        g.beamConeMat.opacity = 0.04;
        g.spotColorHex = 0xfef08a;
        g.spotIntensity = 6;
        break;
    }
  }

  private fireBullet(g: GuardAgent, playerPos: THREE.Vector3): void {
    const slot = this.bullets.find((b) => !b.active);
    if (!slot) return;

    if (g.gltf) {
      g.gltfGunMount.getWorldPosition(this.muzzleWorldPos);
      this.muzzleWorldPos.x += Math.sin(g.yaw) * 0.52;
      this.muzzleWorldPos.z += Math.cos(g.yaw) * 0.52;
      g.gltf.animator.playOneShot('shoot', 0.42);
    } else {
      g.rig.muzzlePoint.getWorldPosition(this.muzzleWorldPos);
    }
    if (this.muzzleWorldPos.y < 0.8) {
      this.muzzleWorldPos.set(g.position.x, g.position.y + 1.25, g.position.z);
    }

    this.aimDir.set(
      playerPos.x - this.muzzleWorldPos.x,
      playerPos.y + 1.1 - this.muzzleWorldPos.y,
      playerPos.z - this.muzzleWorldPos.z
    );
    const len = this.aimDir.length() || 1;
    this.aimDir.divideScalar(len);

    const spreadAngle = (Math.random() * 2 - 1) * this.bulletSpreadRad;
    const cosS = Math.cos(spreadAngle);
    const sinS = Math.sin(spreadAngle);
    const rx = this.aimDir.x * cosS - this.aimDir.z * sinS;
    const rz = this.aimDir.x * sinS + this.aimDir.z * cosS;
    this.aimDir.x = rx;
    this.aimDir.z = rz;
    this.aimDir.normalize();

    slot.active = true;
    slot.age = 0;
    slot.maxAge = 1.5;
    slot.position.copy(this.muzzleWorldPos);
    slot.velocity.copy(this.aimDir).multiplyScalar(this.bulletSpeed);

    slot.mesh.position.copy(slot.position);
    this.tempQuat.setFromUnitVectors(this.upAxis, this.aimDir);
    slot.mesh.quaternion.copy(this.tempQuat);
    slot.mesh.visible = true;

    g.muzzleFlashMesh.visible = true;
    g.muzzleFlashTimer = 0.08;

    this.callbacks.onGuardShoot?.(g.id);
  }

  private updateBullets(
    dt: number,
    playerPos: THREE.Vector3,
    playerInSafeZone: boolean
  ): void {
    const hitRadiusSq = 0.68 * 0.68;

    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) continue;

      b.age += dt;
      if (b.age >= b.maxAge) {
        this.deactivateBullet(b);
        continue;
      }

      const subSteps = 2;
      const subDt = dt / subSteps;
      let hit = false;

      for (let s = 0; s < subSteps; s++) {
        b.position.x += b.velocity.x * subDt;
        b.position.y += b.velocity.y * subDt;
        b.position.z += b.velocity.z * subDt;

        // Bullets stop at Buyer Safe Zone sanctuary, Durian trunks, or ground
        if (
          this.world.isInSafeZone(b.position.x, b.position.z) ||
          this.world.hitsVisionObstacle(b.position.x, b.position.z, 0.14) ||
          b.position.y < 0.05
        ) {
          this.deactivateBullet(b);
          hit = true;
          break;
        }

        if (!playerInSafeZone) {
          const dx = b.position.x - playerPos.x;
          const dz = b.position.z - playerPos.z;
          const dy = b.position.y - (playerPos.y + 1.0);
          if (dx * dx + dz * dz <= hitRadiusSq && Math.abs(dy) <= 1.05) {
            this.deactivateBullet(b);
            this.callbacks.onPlayerHit?.(NPCManager.BULLET_RAW_DAMAGE);
            hit = true;
            break;
          }
        }
      }

      if (!hit && b.active) {
        b.mesh.position.copy(b.position);
      }
    }
  }

  private deactivateBullet(b: TracerBullet): void {
    b.active = false;
    b.mesh.visible = false;
  }

  // =========================================================================
  // COMPANION GUARD DOG AI (FOLLOW / CHASE / STUNNED / RETURN) & MELEE STUN
  // =========================================================================

  private getDogHeelTarget(dog: DogAgent): { x: number; z: number } {
    const m = dog.master;
    const rightX = Math.cos(m.yaw);
    const rightZ = -Math.sin(m.yaw);
    const fwdX = Math.sin(m.yaw);
    const fwdZ = Math.cos(m.yaw);
    return {
      x: m.position.x + rightX * 1.45 * dog.sideSign - fwdX * 0.55,
      z: m.position.z + rightZ * 1.45 * dog.sideSign - fwdZ * 0.55,
    };
  }

  private advanceDogJumpArc(dog: DogAgent, dt: number): void {
    dog.jumpElapsed += dt;
    const u = Math.min(1, dog.jumpElapsed / NPCManager.DOG_JUMP_DURATION);
    dog.position.y = 4 * NPCManager.DOG_JUMP_PEAK * u * (1 - u);
    if (u >= 1) {
      dog.position.y = 0;
      dog.isJumping = false;
      dog.jumpElapsed = 0;
      dog.jumpCooldown = 0.3;
    }
  }

  private moveDogToward(
    dog: DogAgent,
    targetX: number,
    targetZ: number,
    speed: number,
    dt: number,
    canJumpFences: boolean
  ): number {
    const dx = targetX - dog.position.x;
    const dz = targetZ - dog.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.45 && !dog.isJumping) {
      return dist;
    }

    const dirX = dist > 1e-4 ? dx / dist : Math.sin(dog.yaw);
    const dirZ = dist > 1e-4 ? dz / dist : Math.cos(dog.yaw);

    if (
      canJumpFences &&
      !dog.isJumping &&
      dog.jumpCooldown <= 0 &&
      this.world.isInteriorFenceAhead(
        dog.position.x,
        dog.position.z,
        dirX,
        dirZ,
        0.85,
        this.dogRadius
      )
    ) {
      dog.isJumping = true;
      dog.jumpElapsed = 0;
      dog.gltf?.animator.playOneShot('jump', NPCManager.DOG_JUMP_DURATION);
    }

    if (dog.isJumping) {
      this.advanceDogJumpArc(dog, dt);
    }

    const moveSpeed = dog.isJumping ? Math.max(speed, this.dogVaultSpeed) : speed;
    const step = dog.isJumping ? moveSpeed * dt : Math.min(dist, moveSpeed * dt);
    dog.position.x += dirX * step;
    dog.position.z += dirZ * step;

    this.world.resolveCircleCollision(dog.position, this.dogRadius);

    // Keep dogs strictly outside the random Buyer NPC's Safe Zone sanctuary
    const sdx = dog.position.x - this.world.safeZoneCenter.x;
    const sdz = dog.position.z - this.world.safeZoneCenter.z;
    const sDist = Math.hypot(sdx, sdz);
    const minSafeDist = this.world.safeZoneRadius + 0.75;
    if (sDist < minSafeDist && sDist > 1e-4) {
      dog.position.x = this.world.safeZoneCenter.x + (sdx / sDist) * minSafeDist;
      dog.position.z = this.world.safeZoneCenter.z + (sdz / sDist) * minSafeDist;
    }

    const desiredYaw = Math.atan2(dirX, dirZ);
    const delta = ((desiredYaw - dog.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    dog.yaw += delta * (1 - Math.exp(-14 * dt));

    dog.animPhase += dt * (moveSpeed * 3.1);
    return dist;
  }

  private updateDogs(
    dt: number,
    elapsed: number,
    input: PlayerStealthInput,
    playerInSafeZone: boolean,
    tactical?: { wolfSpeedMultiplier?: number; baits?: Array<{ x: number; z: number }> }
  ): void {
    const playerPos = input.position;
    const wolfSpeedMult = tactical?.wolfSpeedMultiplier ?? 1.0;

    for (let i = 0; i < this.dogs.length; i++) {
      const dog = this.dogs[i];
      if (!this.isDogEnabled(dog)) {
        dog.rig.group.visible = false;
        continue;
      }
      if (dog.jumpCooldown > 0) {
        dog.jumpCooldown = Math.max(0, dog.jumpCooldown - dt);
      }
      if (dog.biteCooldown > 0) {
        dog.biteCooldown = Math.max(0, dog.biteCooldown - dt);
      }

      // Meat Bait distraction for Offline Wolves (22m radius -> Wolf runs to chew meat!)
      if (dog.state !== 'STUNNED' && tactical?.baits && tactical.baits.length > 0) {
        let nearestBait: { x: number; z: number; dist: number } | null = null;
        for (const b of tactical.baits) {
          const d = Math.hypot(b.x - dog.position.x, b.z - dog.position.z);
          if (d <= 22 && (!nearestBait || d < nearestBait.dist)) {
            nearestBait = { x: b.x, z: b.z, dist: d };
          }
        }
        if (nearestBait) {
          dog.state = 'CHASE';
          let baitMoving = false;
          if (nearestBait.dist > 0.9 || dog.isJumping) {
            this.moveDogToward(
              dog,
              nearestBait.x,
              nearestBait.z,
              dog.master.chaseSpeed * 1.85 * wolfSpeedMult,
              dt,
              true
            );
            baitMoving = true;
          }
          dog.rig.group.position.copy(dog.position);
          dog.rig.group.rotation.y = dog.yaw;
          dog.rig.group.visible = true;
          if (dog.gltf) {
            dog.gltf.animator.update(dt, {
              speed: baitMoving ? 10.5 : 0,
              isSprinting: baitMoving,
              isGrounded: !dog.isJumping,
            });
          }
          continue;
        }
      }

      const dxP = playerPos.x - dog.position.x;
      const dzP = playerPos.z - dog.position.z;
      const distToPlayer = Math.hypot(dxP, dzP);
      const masterHostile =
        dog.master.state === 'ALERT' || dog.master.state === 'CHASE_SHOOT';
      const playerInDogTerritory =
        this.isInsideTerritory(playerPos.x, playerPos.z, dog.master.homeBounds, 3.0) &&
        Math.hypot(playerPos.x - dog.master.position.x, playerPos.z - dog.master.position.z) <= 32.0;

      // Guard Dogs rely on keen smell: they ALWAYS sniff out players even inside Large Hiding Bushes!
      const sensesPlayer =
        !playerInSafeZone &&
        playerInDogTerritory &&
        distToPlayer <= NPCManager.DOG_DETECT_RANGE;

      let isMoving = false;

      switch (dog.state) {
        case 'STUNNED': {
          dog.stunTimer -= dt;
          if (dog.position.y > 0) {
            dog.position.y = Math.max(0, dog.position.y - 10 * dt);
          }
          dog.isJumping = false;
          dog.rig.stunHalo.visible = true;
          dog.rig.stunHalo.rotation.y += dt * 6.5;

          if (dog.stunTimer <= 0) {
            dog.stunTimer = 0;
            dog.rig.stunHalo.visible = false;
            if (!playerInSafeZone && playerInDogTerritory && (distToPlayer <= 13.5 || masterHostile)) {
              dog.state = 'CHASE';
            } else {
              dog.state = 'RETURN';
            }
          }
          break;
        }

        case 'FOLLOW': {
          dog.rig.stunHalo.visible = false;
          if (!playerInSafeZone && playerInDogTerritory && (masterHostile || sensesPlayer)) {
            dog.state = 'CHASE';
            dog.stealthEscapeTimer = 0;
            if (input.isHiddenInBush && sensesPlayer) {
              this.latestDetectionReason = 'dog_bush_alert';
              this.callbacks.onDogAlert?.(dog.id, 'dog_bush_alert');
            } else if (
              sensesPlayer &&
              !masterHostile &&
              dog.master.state !== 'STUNNED' &&
              this.isInsideTerritory(playerPos.x, playerPos.z, dog.master.homeBounds)
            ) {
              this.enterAlertState(dog.master, 'dog_alert');
            } else if (sensesPlayer && !masterHostile) {
              this.latestDetectionReason = 'dog_alert';
              this.callbacks.onDogAlert?.(dog.id, 'dog_alert');
            }
            break;
          }

          const heel = this.getDogHeelTarget(dog);
          const distToHeel = Math.hypot(heel.x - dog.position.x, heel.z - dog.position.z);
          if (distToHeel > 0.65 || dog.isJumping) {
            const followSpd = dog.master.patrolSpeed * 2;
            const retSpd = dog.master.returnSpeed * 2;
            const catchupSpeed = distToHeel > 3.5 ? retSpd : followSpd;
            this.moveDogToward(dog, heel.x, heel.z, catchupSpeed, dt, true);
            isMoving = true;
          } else {
            const delta = ((dog.master.yaw - dog.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
            dog.yaw += delta * (1 - Math.exp(-8 * dt));
          }
          break;
        }

        case 'CHASE': {
          dog.rig.stunHalo.visible = false;
          if (playerInSafeZone || !playerInDogTerritory) {
            dog.state = 'RETURN';
            dog.stealthEscapeTimer = 0;
            break;
          }

          if (distToPlayer > 22.0 && !input.isFlashlightOn && !input.isHiddenInBush) {
            dog.stealthEscapeTimer += dt;
            if (dog.stealthEscapeTimer >= NPCManager.DARK_ESCAPE_DURATION) {
              dog.state = 'RETURN';
              dog.stealthEscapeTimer = 0;
              break;
            }
          } else {
            dog.stealthEscapeTimer = 0;
          }

          if (distToPlayer > 1.1 || dog.isJumping) {
            // Exact 2x master chase speed (boosted 1.35x during Blood Moon!)
            this.moveDogToward(
              dog,
              playerPos.x,
              playerPos.z,
              dog.master.chaseSpeed * 2 * wolfSpeedMult,
              dt,
              true
            );
            isMoving = true;
          } else {
            const desiredYaw = Math.atan2(dxP, dzP);
            const delta = ((desiredYaw - dog.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
            dog.yaw += delta * (1 - Math.exp(-16 * dt));
          }

          // Bite attack when within reach (works even inside Large Hiding Bushes!)
          if (
            !dog.isJumping &&
            distToPlayer <= NPCManager.DOG_BITE_RANGE &&
            dog.biteCooldown <= 0
          ) {
            dog.biteCooldown = NPCManager.DOG_BITE_COOLDOWN;
            dog.gltf?.animator.playOneShot('attack', 0.36);
            this.callbacks.onDogBite?.(NPCManager.DOG_BITE_DAMAGE);
          }
          break;
        }

        case 'RETURN': {
          dog.rig.stunHalo.visible = false;
          if (!playerInSafeZone && playerInDogTerritory && (masterHostile || sensesPlayer)) {
            dog.state = 'CHASE';
            if (input.isHiddenInBush && sensesPlayer) {
              this.latestDetectionReason = 'dog_bush_alert';
              this.callbacks.onDogAlert?.(dog.id, 'dog_bush_alert');
            } else if (
              sensesPlayer &&
              !masterHostile &&
              dog.master.state !== 'STUNNED' &&
              this.isInsideTerritory(playerPos.x, playerPos.z, dog.master.homeBounds)
            ) {
              this.enterAlertState(dog.master, 'dog_alert');
            } else if (sensesPlayer && !masterHostile) {
              this.latestDetectionReason = 'dog_alert';
              this.callbacks.onDogAlert?.(dog.id, 'dog_alert');
            }
            break;
          }

          const heel = this.getDogHeelTarget(dog);
          const distToHeel = this.moveDogToward(
            dog,
            heel.x,
            heel.z,
            dog.master.returnSpeed * 2,
            dt,
            true
          );
          isMoving = true;
          if (distToHeel <= 2.2 && !dog.isJumping) {
            dog.state = 'FOLLOW';
          }
          break;
        }
      }

      // Sync visual transform & distance-cull animated dog meshes beyond black fog
      dog.rig.group.position.copy(dog.position);
      dog.rig.group.rotation.y = dog.yaw;
      const dogVisDist = Math.max(54, input.flashlightRange + 18);
      const dogVisible = dxP * dxP + dzP * dzP <= dogVisDist * dogVisDist;
      dog.rig.group.visible = dogVisible;
      if (!dogVisible) continue;

      const blend = 1 - Math.exp(-14 * dt);
      if (dog.gltf) {
        dog.gltf.animator.update(dt, {
          speed: isMoving ? (dog.state === 'CHASE' ? 11.0 : 5.5) : 0,
          isSprinting: dog.state === 'CHASE',
          isGrounded: !dog.isJumping,
          isStunned: dog.state === 'STUNNED',
        });
        continue;
      }
      if (dog.state === 'STUNNED') {
        // Dizzy head sway + crouched stunned stance
        dog.rig.headPivot.rotation.z = Math.sin(elapsed * 11) * 0.38;
        dog.rig.headPivot.rotation.x = 0.25;
        dog.rig.bodyPivot.position.y += (-0.08 - dog.rig.bodyPivot.position.y) * blend;
        dog.rig.frontLeftLeg.rotation.x *= 1 - blend;
        dog.rig.frontRightLeg.rotation.x *= 1 - blend;
        dog.rig.backLeftLeg.rotation.x *= 1 - blend;
        dog.rig.backRightLeg.rotation.x *= 1 - blend;
        dog.rig.tailPivot.rotation.y *= 1 - blend;
      } else if (dog.isJumping) {
        dog.rig.frontLeftLeg.rotation.x += (-0.7 - dog.rig.frontLeftLeg.rotation.x) * blend;
        dog.rig.frontRightLeg.rotation.x += (-0.7 - dog.rig.frontRightLeg.rotation.x) * blend;
        dog.rig.backLeftLeg.rotation.x += (0.7 - dog.rig.backLeftLeg.rotation.x) * blend;
        dog.rig.backRightLeg.rotation.x += (0.7 - dog.rig.backRightLeg.rotation.x) * blend;
        dog.rig.headPivot.rotation.z *= 1 - blend;
        dog.rig.headPivot.rotation.x *= 1 - blend;
        dog.rig.bodyPivot.position.y *= 1 - blend;
      } else if (isMoving) {
        const stride = Math.sin(dog.animPhase);
        const amp = dog.state === 'CHASE' ? 0.85 : 0.55;
        // Gallop gait when chasing, trot when following/returning
        if (dog.state === 'CHASE') {
          dog.rig.frontLeftLeg.rotation.x = stride * amp;
          dog.rig.frontRightLeg.rotation.x = stride * amp * 0.9;
          dog.rig.backLeftLeg.rotation.x = -stride * amp;
          dog.rig.backRightLeg.rotation.x = -stride * amp * 0.9;
        } else {
          dog.rig.frontLeftLeg.rotation.x = stride * amp;
          dog.rig.backRightLeg.rotation.x = stride * amp;
          dog.rig.frontRightLeg.rotation.x = -stride * amp;
          dog.rig.backLeftLeg.rotation.x = -stride * amp;
        }
        dog.rig.bodyPivot.position.y = Math.abs(Math.cos(dog.animPhase)) * 0.045;
        dog.rig.headPivot.rotation.z *= 1 - blend;
        dog.rig.headPivot.rotation.x = dog.state === 'CHASE' ? -0.14 : 0;
        dog.rig.tailPivot.rotation.y = Math.sin(elapsed * (dog.state === 'CHASE' ? 18 : 10)) * 0.45;
      } else {
        dog.rig.frontLeftLeg.rotation.x *= 1 - blend;
        dog.rig.frontRightLeg.rotation.x *= 1 - blend;
        dog.rig.backLeftLeg.rotation.x *= 1 - blend;
        dog.rig.backRightLeg.rotation.x *= 1 - blend;
        dog.rig.bodyPivot.position.y *= 1 - blend;
        dog.rig.headPivot.rotation.z *= 1 - blend;
        dog.rig.headPivot.rotation.x *= 1 - blend;
        dog.rig.tailPivot.rotation.y = Math.sin(elapsed * 7) * 0.35;
      }
    }
  }

  /**
   * Resolves a player Knife [1] or Stick [2] melee swing against BOTH Guard Dogs (3.5s/4.5s stun)
   * AND Human Guard NPCs (5.0s stun), knocking them back safely so the player can escape!
   */
  public handlePlayerMeleeAttack(
    origin: THREE.Vector3,
    forwardDir: THREE.Vector3,
    range: number,
    dogStunDuration: number,
    knockback: number
  ): {
    dogHitCount: number;
    guardHitCount: number;
    dogStunDuration: number;
    guardStunDuration: number;
  } {
    let dogHitCount = 0;
    let guardHitCount = 0;
    const guardStunDuration = NPCManager.GUARD_STUN_DURATION;

    // 1. Check Companion Guard Dogs
    for (let i = 0; i < this.dogs.length; i++) {
      const dog = this.dogs[i];
      if (!this.isDogEnabled(dog)) continue;
      const dx = dog.position.x - origin.x;
      const dz = dog.position.z - origin.z;
      const dist = Math.hypot(dx, dz);

      if (dist > range + 0.45) continue;

      const dirDot = dist > 1e-4 ? (dx * forwardDir.x + dz * forwardDir.z) / dist : 1;
      if (dist > 1.95 && dirDot < 0.2) continue;

      const awayX = dist > 1e-4 ? dx / dist : forwardDir.x;
      const awayZ = dist > 1e-4 ? dz / dist : forwardDir.z;
      const halfKb = knockback * 0.5;
      for (let s = 0; s < 2; s++) {
        dog.position.x += awayX * halfKb;
        dog.position.z += awayZ * halfKb;
        this.world.resolveCircleCollision(dog.position, this.dogRadius);

        const sdx = dog.position.x - this.world.safeZoneCenter.x;
        const sdz = dog.position.z - this.world.safeZoneCenter.z;
        const sDist = Math.hypot(sdx, sdz);
        const minSafeDist = this.world.safeZoneRadius + 0.75;
        if (sDist < minSafeDist && sDist > 1e-4) {
          dog.position.x = this.world.safeZoneCenter.x + (sdx / sDist) * minSafeDist;
          dog.position.z = this.world.safeZoneCenter.z + (sdz / sDist) * minSafeDist;
        }
      }

      dog.state = 'STUNNED';
      dog.stunTimer = Math.max(dog.stunTimer, dogStunDuration);
      dog.biteCooldown = 0.85;
      dog.isJumping = false;
      dog.position.y = 0;
      dog.rig.stunHalo.visible = true;
      dog.rig.group.position.copy(dog.position);

      dogHitCount++;
      this.callbacks.onDogStunned?.(dog.id, dogStunDuration);
    }

    // 2. Check Human Guard NPCs (weapons stun guards for 5 seconds!)
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (!this.isGuardEnabled(g)) continue;
      const dx = g.position.x - origin.x;
      const dz = g.position.z - origin.z;
      const dist = Math.hypot(dx, dz);

      if (dist > range + 0.55) continue;

      const dirDot = dist > 1e-4 ? (dx * forwardDir.x + dz * forwardDir.z) / dist : 1;
      if (dist > 2.05 && dirDot < 0.2) continue;

      const awayX = dist > 1e-4 ? dx / dist : forwardDir.x;
      const awayZ = dist > 1e-4 ? dz / dist : forwardDir.z;
      const halfKb = knockback * 0.45;
      for (let s = 0; s < 2; s++) {
        g.position.x += awayX * halfKb;
        g.position.z += awayZ * halfKb;
        this.world.resolveCircleCollision(g.position, this.npcRadius);
        this.clampToTerritory(g.position, g.homeBounds);

        const sdx = g.position.x - this.world.safeZoneCenter.x;
        const sdz = g.position.z - this.world.safeZoneCenter.z;
        const sDist = Math.hypot(sdx, sdz);
        const minSafeDist = this.world.safeZoneRadius + 0.85;
        if (sDist < minSafeDist && sDist > 1e-4) {
          g.position.x = this.world.safeZoneCenter.x + (sdx / sDist) * minSafeDist;
          g.position.z = this.world.safeZoneCenter.z + (sdz / sDist) * minSafeDist;
        }
      }

      g.state = 'STUNNED';
      g.stunTimer = Math.max(g.stunTimer, guardStunDuration);
      g.detectionReason = 'none';
      g.bushHideTimer = 0;
      g.stealthEscapeTimer = 0;
      g.isJumping = false;
      g.position.y = 0;
      g.rig.alertIcon.visible = false;
      g.rig.stunHalo.visible = true;
      g.rig.group.position.copy(g.position);

      guardHitCount++;
      this.callbacks.onGuardStunned?.(g.id, guardStunDuration);
    }

    return { dogHitCount, guardHitCount, dogStunDuration, guardStunDuration };
  }

  // =========================================================================
  // TELEMETRY, HOSTILITY STATUS & FULL RESET ON PLAYER DEATH
  // =========================================================================

  public isAnyGuardHostile(): boolean {
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (!this.isGuardEnabled(g)) continue;
      const s = g.state;
      if (s === 'ALERT' || s === 'CHASE_SHOOT') return true;
    }
    for (let i = 0; i < this.dogs.length; i++) {
      const d = this.dogs[i];
      if (!this.isDogEnabled(d)) continue;
      if (d.state === 'CHASE') return true;
    }
    return false;
  }

  public resetAllAfterPlayerDeath(): void {
    this.latestDetectionReason = 'none';
    for (const g of this.guards) {
      g.position.set(g.initialSpawn.x, 0, g.initialSpawn.z);
      g.yaw = g.initialYaw;
      g.waypointIndex = g.initialWaypointIndex;
      g.state = 'PATROL';
      g.detectionReason = 'none';
      g.alertTimer = 0;
      g.stunTimer = 0;
      g.bushHideTimer = 0;
      g.shootTimer = 0.45;
      g.stealthEscapeTimer = 0;
      g.isJumping = false;
      g.jumpElapsed = 0;
      g.jumpCooldown = 0;
      g.stuckTimer = 0;
      g.lastProgressPos.copy(g.position);
      g.rig.alertIcon.visible = false;
      g.rig.stunHalo.visible = false;
      g.muzzleFlashMesh.visible = false;
      g.muzzleFlashTimer = 0;
      g.rig.group.position.copy(g.position);
      g.rig.group.rotation.y = g.yaw;
    }
    for (const dog of this.dogs) {
      const heel = this.getDogHeelTarget(dog);
      dog.position.set(heel.x, 0, heel.z);
      this.world.resolveCircleCollision(dog.position, this.dogRadius);
      dog.yaw = dog.master.yaw;
      dog.state = 'FOLLOW';
      dog.stunTimer = 0;
      dog.biteCooldown = 0;
      dog.stealthEscapeTimer = 0;
      dog.isJumping = false;
      dog.jumpElapsed = 0;
      dog.jumpCooldown = 0;
      dog.rig.stunHalo.visible = false;
      dog.rig.group.position.copy(dog.position);
      dog.rig.group.rotation.y = dog.yaw;
    }
    for (const b of this.bullets) {
      this.deactivateBullet(b);
    }
  }

  public getDangerStatus(playerPos: THREE.Vector3): DangerStatus {
    const inSafe = this.world.isInSafeZone(playerPos.x, playerPos.z);
    let alertCount = 0;
    let chaseCount = 0;
    let nearestThreatDist: number | null = null;
    let activeReason: DetectionReason = this.latestDetectionReason;

    for (const g of this.guards) {
      if (!this.isGuardEnabled(g)) continue;
      if (g.state === 'ALERT') alertCount++;
      if (g.state === 'CHASE_SHOOT') chaseCount++;
      if (g.state === 'ALERT' || g.state === 'CHASE_SHOOT') {
        const d = Math.hypot(g.position.x - playerPos.x, g.position.z - playerPos.z);
        if (nearestThreatDist === null || d < nearestThreatDist) {
          nearestThreatDist = d;
          if (g.detectionReason !== 'none') {
            activeReason = g.detectionReason;
          }
        }
      }
    }

    for (const dog of this.dogs) {
      if (!this.isDogEnabled(dog)) continue;
      if (dog.state === 'CHASE') {
        chaseCount++;
        const d = Math.hypot(dog.position.x - playerPos.x, dog.position.z - playerPos.z);
        if (nearestThreatDist === null || d < nearestThreatDist) {
          nearestThreatDist = d;
          if (activeReason === 'none') {
            activeReason = 'dog_alert';
          }
        }
      }
    }

    let level: DangerStatus['level'] = inSafe ? 'safe' : 'clear';
    if (chaseCount > 0) level = 'chase';
    else if (alertCount > 0) level = 'alert';
    else activeReason = 'none';

    return {
      level,
      alertCount,
      chaseCount,
      nearestThreatDist,
      detectionReason: activeReason,
    };
  }

  public getGuardSnapshots(): NPCSnapshot[] {
    const out: NPCSnapshot[] = [];
    for (let i = 0; i < this.guards.length; i++) {
      const g = this.guards[i];
      if (!this.isGuardEnabled(g)) continue;
      out.push({
        id: g.id,
        role: g.role,
        state: g.state,
        zone: g.homeZone,
        x: g.position.x,
        z: g.position.z,
        yaw: g.yaw,
        detectionReason: g.detectionReason,
        stunTimer: g.stunTimer,
      });
    }
    return out;
  }

  public getDogSnapshots(): DogSnapshot[] {
    const out: DogSnapshot[] = [];
    for (let i = 0; i < this.dogs.length; i++) {
      const d = this.dogs[i];
      if (!this.isDogEnabled(d)) continue;
      out.push({
        id: d.id,
        masterId: d.master.id,
        state: d.state,
        x: d.position.x,
        z: d.position.z,
        stunTimer: d.stunTimer,
      });
    }
    return out;
  }

  public getGuardCount(): number {
    let count = 0;
    for (let i = 0; i < this.guards.length; i++) {
      if (this.isGuardEnabled(this.guards[i])) count++;
    }
    return count;
  }
}
