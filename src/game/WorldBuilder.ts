import * as THREE from 'three';
import type {
  BoxCollider,
  CircleCollider,
  CropNode,
  CropType,
  FieldPatch,
  HidingBush,
  ZoneDefinition,
} from '../types';
import {
  ProceduralAssets,
  type BuyerNPCObject,
  type CrossroadsLanternObject,
} from './ProceduralAssets';
import { PBRTextures } from './PBRTextures';
import { SeededRandom } from './SeededRandom';

interface FenceGap {
  center: number;
  halfWidth: number;
}

const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);

export class WorldBuilder {
  public readonly worldGroup = new THREE.Group();
  public readonly fieldPatches: FieldPatch[];
  public readonly hidingBushes: HidingBush[] = [];
  public readonly crops: CropNode[] = [];
  public readonly circleColliders: CircleCollider[] = [];
  public readonly boxColliders: BoxCollider[] = [];
  /** Tall solid structures checked by TPS spring-arm camera */
  public readonly cameraObstacles: THREE.Object3D[] = [];

  /** Outer half-extent of the 4x4 map (perimeter fence sits at ±78m) */
  public readonly mapExtent = 78;
  public readonly worldBounds = {
    minX: -77.2,
    maxX: 77.2,
    minZ: -77.2,
    maxZ: 77.2,
  };

  /** Dynamically randomized on build(): player spawns amidst a random Corn forest */
  public readonly playerSpawn = new THREE.Vector3(0, 0, 0);
  /** Dynamically randomized inside that starting Corn forest: Safe Buyer NPC sanctuary */
  public readonly safeZoneCenter = new THREE.Vector3(0, 0, 0);
  public readonly safeZoneRadius = 7.5;
  public startingPatchId = 'corn_r1c1';

  public buyerNPC!: BuyerNPCObject;
  private buyerPadMesh: THREE.Mesh | null = null;
  private buyerSafeRingMesh: THREE.Mesh | null = null;
  private buyerVisible = true;
  private readonly crossroadsLanterns: CrossroadsLanternObject[] = [];

  // 4x4 Spatial Sector Chunks (16 groups) for instant distance culling beyond 44m fog!
  private readonly sectorChunks: Array<{
    patch: FieldPatch;
    cx: number;
    cz: number;
    group: THREE.Group;
    crops: CropNode[];
  }> = [];

  private readonly cropById = new Map<string, CropNode>();
  private readonly regrowingCrops = new Set<CropNode>();
  private readonly animatingRespawns = new Set<CropNode>();
  private readonly tempScaleMat = new THREE.Matrix4();
  private readonly tempPos = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempScale = new THREE.Vector3();

  // Subtle glowing 3D ground ring highlighting targeted crop
  private readonly targetRingMesh: THREE.Mesh;
  private readonly targetRingMat: THREE.MeshStandardMaterial;
  private highlightedCrop: CropNode | null = null;
  private highlightActive = false;

  // Pre-built ZoneDefinition templates for HUD display
  private readonly zoneTemplates: Record<ZoneDefinition['id'], ZoneDefinition>;

  public currentMapSeed = 20261204;
  private rng = new SeededRandom(20261204);
  private isBuilt = false;
  /** When true (online mode), server authoritative events drive crop respawns, while local timer displays countdown */
  public onlineCropSync = false;

  constructor(private readonly scene: THREE.Scene) {
    this.worldGroup.name = 'InterwovenWildFarmWorld4x4';

    // 4x4 Interwoven Farm Grid = 16 spacious 32m x 32m patches separated by 6m wild bush corridors.
    // Every row and column mixes Corn (6), Sugarcane (5), and Durian (5) with zero identical orthogonal neighbors!
    const bands: Array<[number, number]> = [
      [-73, -41],
      [-35, -3],
      [3, 35],
      [41, 73],
    ];
    const gridTypes: CropType[][] = [
      ['corn', 'sugarcane', 'durian', 'corn'],
      ['durian', 'corn', 'sugarcane', 'durian'],
      ['sugarcane', 'durian', 'corn', 'sugarcane'],
      ['corn', 'sugarcane', 'durian', 'corn'],
    ];
    const labelByType: Record<CropType, string> = {
      corn: 'NGÔ',
      sugarcane: 'MÍA',
      durian: 'SẦU',
    };

    this.fieldPatches = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const type = gridTypes[r][c];
        const [minX, maxX] = bands[c];
        const [minZ, maxZ] = bands[r];
        const patch: FieldPatch = {
          id: `${type}_r${r}c${c}`,
          type,
          label: labelByType[type],
          minX,
          maxX,
          minZ,
          maxZ,
          fenced: type !== 'corn',
        };
        this.fieldPatches.push(patch);

        const group = new THREE.Group();
        group.name = `Sector_${patch.id}`;
        this.worldGroup.add(group);
        this.sectorChunks.push({
          patch,
          cx: (minX + maxX) * 0.5,
          cz: (minZ + maxZ) * 0.5,
          group,
          crops: [],
        });
      }
    }

    this.zoneTemplates = {
      safe_zone: {
        id: 'safe_zone',
        name: 'Khu An Toàn — Người Thu Mua',
        subtitle: 'Safe Zone • Bảo vệ không vào đây • [E]/[B] Giao dịch',
        accentColor: '#3ef2b2',
        isSafe: true,
        shape: 'circle',
        center: { x: 0, z: 0 },
        radius: this.safeZoneRadius,
      },
      corn_field: {
        id: 'corn_field',
        name: 'Rừng Ngô',
        subtitle: 'Hái tay trực tiếp • Bắp ngô vàng ($15)',
        accentColor: '#f7c934',
        isSafe: false,
        shape: 'rect',
        center: { x: 0, z: 0 },
      },
      sugarcane_field: {
        id: 'sugarcane_field',
        name: 'Ruộng Mía',
        subtitle: 'Cần Dao Chặt Mía • Mía xanh & tím ($30)',
        accentColor: '#a6d453',
        isSafe: false,
        shape: 'rect',
        center: { x: 0, z: 0 },
      },
      durian_orchard: {
        id: 'durian_orchard',
        name: 'Vườn Sầu Riêng',
        subtitle: 'Cần Gậy Khều Sầu Riêng • Giá trị cao ($80)',
        accentColor: '#8ad43b',
        isSafe: false,
        shape: 'rect',
        center: { x: 0, z: 0 },
      },
      wild_bushes: {
        id: 'wild_bushes',
        name: 'Bụi Cây Rậm Rạp',
        subtitle: 'Lối mòn hoang dã đan xen giữa các ruộng',
        accentColor: '#6da862',
        isSafe: false,
        shape: 'rect',
        center: { x: 0, z: 0 },
      },
    };

    this.targetRingMat = new THREE.MeshStandardMaterial({
      color: 0xffe066,
      emissive: 0xffe066,
      emissiveIntensity: 1.8,
      roughness: 0.25,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.68, 0.94, 32),
      this.targetRingMat
    );
    this.targetRingMesh.rotation.x = -Math.PI / 2;
    this.targetRingMesh.position.y = 0.09;
    this.targetRingMesh.visible = false;
    this.worldGroup.add(this.targetRingMesh);
  }

  private rand(): number {
    return this.rng.next();
  }

  public build(mapSeed?: number): void {
    const seed =
      typeof mapSeed === 'number' && Number.isFinite(mapSeed)
        ? Math.floor(Math.abs(mapSeed)) || 1
        : Math.floor(Math.random() * 2_000_000_000) + 1;

    this.currentMapSeed = seed;
    this.rng = new SeededRandom(seed);

    // Deterministic Buyer Safe Zone placement derived purely from `mapSeed`
    // so every online client shares the exact same map, Buyer clearing, bushes, and cropIds!
    this.pickSeededBuyerAndDefaultSpawn();

    this.buildTerrain();
    this.buildBuyerSafeClearing();
    this.buildFences();
    this.buildLargeHidingBushes();
    this.buildAllInterwovenCrops();
    this.buildDenseWildBushesAndProps();
    this.buildCrossroadsLanternsAndRocks();
    this.setBuyerVisible(this.buyerVisible);

    if (!this.isBuilt) {
      this.scene.add(this.worldGroup);
      this.isBuilt = true;
    }
  }

  /**
   * Rebuilds the entire 4x4 world cleanly using a new authoritative `mapSeed` from the Server.
   * Ensures every client renders the exact same crops, cropIds, fences, hiding bushes & Buyer spot.
   */
  public rebuild(mapSeed: number): void {
    if (this.isBuilt && this.currentMapSeed === mapSeed) {
      return;
    }

    // Remove all previously built children except the reusable targetRingMesh and sectorChunk containers
    for (let i = this.worldGroup.children.length - 1; i >= 0; i--) {
      const child = this.worldGroup.children[i];
      if (child === this.targetRingMesh) continue;
      const isSectorGroup = this.sectorChunks.some((ch) => ch.group === child);
      if (isSectorGroup) continue;
      this.worldGroup.remove(child);
    }

    for (const ch of this.sectorChunks) {
      while (ch.group.children.length > 0) {
        ch.group.remove(ch.group.children[0]);
      }
      ch.group.visible = true;
      ch.crops.length = 0;
    }

    this.hidingBushes.length = 0;
    this.crossroadsLanterns.length = 0;
    this.crops.length = 0;
    this.circleColliders.length = 0;
    this.boxColliders.length = 0;
    this.cameraObstacles.length = 0;
    this.cropById.clear();
    this.regrowingCrops.clear();
    this.animatingRespawns.clear();
    this.highlightedCrop = null;
    this.targetRingMesh.visible = false;

    this.build(mapSeed);
  }

  /**
   * Deterministically picks one of the 6 Corn forests and places the Safe Buyer NPC
   * using ONLY `this.rng` (Mulberry32 seeded by `mapSeed`).
   */
  private pickSeededBuyerAndDefaultSpawn(): void {
    const cornPatches = this.fieldPatches.filter((p) => p.type === 'corn');
    const chosen = this.rng.pick(cornPatches);
    this.startingPatchId = chosen.id;

    const bx = chosen.minX + 5.0 + this.rand() * (chosen.maxX - chosen.minX - 10.0);
    const bz = chosen.minZ + 5.0 + this.rand() * (chosen.maxZ - chosen.minZ - 10.0);
    this.safeZoneCenter.set(bx, 0, bz);
    this.zoneTemplates.safe_zone.center = { x: bx, z: bz };

    // Pick initial local player spawn inside that Corn patch comfortably away from Buyer
    const spawn = this.getSpawnPointForRole('thief');
    this.playerSpawn.copy(spawn);
  }

  /**
   * Picks a clean non-colliding spawn point for a player based on their chosen role.
   * Uses Math.random() so multiple online players don't stack on top of each other,
   * WITHOUT altering the deterministic map geometry or cropIds.
   */
  public getSpawnPointForRole(role: 'thief' | 'guard'): THREE.Vector3 {
    if (role === 'guard') {
      // Spawn Guards on open cross-avenues away from the Thief Buyer Safe Zone
      const patrolPosts = [
        { x: 0, z: 0 },
        { x: -38, z: 0 },
        { x: 38, z: 0 },
        { x: 0, z: -38 },
        { x: 0, z: 38 },
        { x: -38, z: -38 },
        { x: 38, z: -38 },
        { x: -38, z: 38 },
        { x: 38, z: 38 },
      ];
      const valid = patrolPosts.filter(
        (p) => Math.hypot(p.x - this.safeZoneCenter.x, p.z - this.safeZoneCenter.z) > 16
      );
      const chosen = valid[Math.floor(Math.random() * valid.length)] ?? { x: 0, z: 0 };
      const pt = new THREE.Vector3(
        chosen.x + (Math.random() - 0.5) * 3.0,
        0,
        chosen.z + (Math.random() - 0.5) * 3.0
      );
      this.resolveCircleCollision(pt, 0.5);
      return pt;
    }

    // Thief spawns in the starting Corn forest 11m–21m away from Safe Buyer NPC
    const startPatch =
      this.fieldPatches.find((p) => p.id === this.startingPatchId) ??
      this.fieldPatches.find((p) => p.type === 'corn')!;

    let bestX = (startPatch.minX + startPatch.maxX) * 0.5;
    let bestZ = (startPatch.minZ + startPatch.maxZ) * 0.5;
    let bestDist = 0;

    for (let attempt = 0; attempt < 24; attempt++) {
      const cx = startPatch.minX + 4.5 + Math.random() * (startPatch.maxX - startPatch.minX - 9);
      const cz = startPatch.minZ + 4.5 + Math.random() * (startPatch.maxZ - startPatch.minZ - 9);
      const d = Math.hypot(cx - this.safeZoneCenter.x, cz - this.safeZoneCenter.z);
      if (d >= 11.5 && d <= 22.0) {
        bestX = cx;
        bestZ = cz;
        break;
      }
      if (d > bestDist) {
        bestX = cx;
        bestZ = cz;
        bestDist = d;
      }
    }

    const pt = new THREE.Vector3(bestX, 0, bestZ);
    this.resolveCircleCollision(pt, 0.5);
    return pt;
  }

  /** Respawn safely right next to the Buyer NPC inside their safe lantern clearing */
  public getRespawnPointNearBuyer(): THREE.Vector3 {
    return new THREE.Vector3(
      this.safeZoneCenter.x + 1.8,
      0,
      this.safeZoneCenter.z + 2.4
    );
  }

  // =========================================================================
  // 1. WILD EARTHY TERRAIN & INTERWOVEN FIELD SOIL PATCHES (MeshStandardMaterial)
  // =========================================================================
  private getSectorIndex(x: number, z: number): number {
    const col = Math.max(0, Math.min(3, Math.floor((x + 76) / 38)));
    const row = Math.max(0, Math.min(3, Math.floor((z + 76) / 38)));
    return row * 4 + col;
  }

  private buildTerrain(): void {
    // 1. Rich Dewy Countryside Night Grass Floor (PBR map + normalMap + roughnessMap!)
    const grassTex = PBRTextures.getGrassPBR(52);
    const baseGround = new THREE.Mesh(
      new THREE.PlaneGeometry(340, 340, 1, 1),
      new THREE.MeshStandardMaterial({
        map: grassTex.map,
        normalMap: grassTex.normalMap,
        normalScale: new THREE.Vector2(0.62, 0.62),
        roughnessMap: grassTex.roughnessMap,
        roughness: 0.96,
        metalness: 0.0,
        envMapIntensity: 0.42,
      })
    );
    baseGround.rotation.x = -Math.PI / 2;
    baseGround.position.y = 0;
    baseGround.receiveShadow = true;
    this.worldGroup.add(baseGround);

    // 2. Worn Packed Rural Dirt Lanes running between the 4x4 farm sectors (corridors at ±38m & 0m)
    const dirtTexV = PBRTextures.getDirtPathPBR(1, 28);
    const dirtMatV = new THREE.MeshStandardMaterial({
      map: dirtTexV.map,
      normalMap: dirtTexV.normalMap,
      normalScale: new THREE.Vector2(0.68, 0.68),
      roughnessMap: dirtTexV.roughnessMap,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.36,
    });
    const laneCoords = [-38, 0, 38];
    for (const c of laneCoords) {
      // North-South dirt avenue
      const nsPath = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 152), dirtMatV);
      nsPath.rotation.x = -Math.PI / 2;
      nsPath.position.set(c, 0.008, 0);
      nsPath.receiveShadow = true;
      this.worldGroup.add(nsPath);

      // East-West dirt avenue
      const ewPath = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 152), dirtMatV);
      ewPath.rotation.x = -Math.PI / 2;
      ewPath.rotation.z = Math.PI / 2;
      ewPath.position.set(0, 0.01, c);
      ewPath.receiveShadow = true;
      this.worldGroup.add(ewPath);
    }

    // 3. Dedicated Furrowed / Mulched / Mossy PBR Soil per Crop Type (matte organic earth, zero plastic shine!)
    const cornSoil = PBRTextures.getCornSoilPBR(9);
    const caneSoil = PBRTextures.getSugarcaneSoilPBR(9);
    const durSoil = PBRTextures.getDurianSoilPBR(8);

    const soilMats: Record<CropType, THREE.MeshStandardMaterial> = {
      corn: new THREE.MeshStandardMaterial({
        map: cornSoil.map,
        normalMap: cornSoil.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: cornSoil.roughnessMap,
        roughness: 0.96,
        metalness: 0.0,
        envMapIntensity: 0.34,
      }),
      sugarcane: new THREE.MeshStandardMaterial({
        map: caneSoil.map,
        normalMap: caneSoil.normalMap,
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughnessMap: caneSoil.roughnessMap,
        roughness: 0.94,
        metalness: 0.0,
        envMapIntensity: 0.42,
      }),
      durian: new THREE.MeshStandardMaterial({
        map: durSoil.map,
        normalMap: durSoil.normalMap,
        normalScale: new THREE.Vector2(0.68, 0.68),
        roughnessMap: durSoil.roughnessMap,
        roughness: 0.95,
        metalness: 0.0,
        envMapIntensity: 0.4,
      }),
    };

    for (let i = 0; i < this.fieldPatches.length; i++) {
      const p = this.fieldPatches[i];
      const w = p.maxX - p.minX;
      const d = p.maxZ - p.minZ;
      const cx = (p.minX + p.maxX) * 0.5;
      const cz = (p.minZ + p.maxZ) * 0.5;

      const patchMesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), soilMats[p.type]);
      patchMesh.rotation.x = -Math.PI / 2;
      patchMesh.position.set(cx, 0.016, cz);
      patchMesh.receiveShadow = true;
      this.sectorChunks[i].group.add(patchMesh);
    }

    // 4. Hand-Laid Flagstone Sanctuary Pad + Subtle Glowing Emerald Safe Ring beneath Buyer NPC
    const cobble = PBRTextures.getCobblePadPBR(3);
    const buyerPad = new THREE.Mesh(
      new THREE.CircleGeometry(4.1, 32),
      new THREE.MeshStandardMaterial({
        map: cobble.map,
        normalMap: cobble.normalMap,
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: cobble.roughnessMap,
        roughness: 0.85,
        metalness: 0.04,
        envMapIntensity: 0.95,
      })
    );
    buyerPad.rotation.x = -Math.PI / 2;
    buyerPad.position.set(this.safeZoneCenter.x, 0.026, this.safeZoneCenter.z);
    buyerPad.receiveShadow = true;
    buyerPad.visible = this.buyerVisible;
    this.buyerPadMesh = buyerPad;
    this.worldGroup.add(buyerPad);

    const safeRing = ProceduralAssets.createRoleGroundRing(0x34d399, 6.95, 7.25, 0.34);
    safeRing.position.set(this.safeZoneCenter.x, 0.032, this.safeZoneCenter.z);
    safeRing.visible = this.buyerVisible;
    this.buyerSafeRingMesh = safeRing;
    this.worldGroup.add(safeRing);
  }

  /**
   * Controls visibility of the Thief Buyer NPC & Shop clearing in the 3D world.
   * Hidden from Guards so only Thieves can see and locate the secret Thief Shop!
   */
  public setBuyerVisible(visible: boolean): void {
    this.buyerVisible = visible;
    if (this.buyerNPC?.group) {
      this.buyerNPC.group.visible = visible;
    }
    if (this.buyerPadMesh) {
      this.buyerPadMesh.visible = visible;
    }
    if (this.buyerSafeRingMesh) {
      this.buyerSafeRingMesh.visible = visible;
    }
  }

  // =========================================================================
  // 2. RANDOM SAFE BUYER NPC INSIDE THE STARTING FIELD
  // =========================================================================
  private buildBuyerSafeClearing(): void {
    this.buyerNPC = ProceduralAssets.createBuyerNPC();
    this.buyerNPC.group.position.copy(this.safeZoneCenter);

    // Orient Buyer gently facing toward the player's starting spawn point!
    const yawToPlayer = Math.atan2(
      this.playerSpawn.x - this.safeZoneCenter.x,
      this.playerSpawn.z - this.safeZoneCenter.z
    );
    this.buyerNPC.group.rotation.y = yawToPlayer;
    this.worldGroup.add(this.buyerNPC.group);
    this.cameraObstacles.push(this.buyerNPC.group);

    // Compact circle collider around the Buyer & produce baskets so player doesn't walk inside them
    this.circleColliders.push({
      x: this.safeZoneCenter.x,
      z: this.safeZoneCenter.z,
      radius: 1.35,
      blocksVision: false,
      tag: 'buyer_npc',
    });
  }

  // =========================================================================
  // 3. RUSTIC 1.2m WOODEN FENCES (Vaultable with [Space]!) + OUTER BOUNDARY
  // =========================================================================
  private buildFences(): void {
    const segMatrices: THREE.Matrix4[] = [];
    const endPostMatrices: THREE.Matrix4[] = [];
    const segLen = 3.0;

    const addFenceRun = (
      axis: 'x' | 'z',
      start: number,
      end: number,
      fixedCoord: number,
      gaps: FenceGap[] = [],
      tag: 'fence' | 'perimeter_fence' = 'fence'
    ) => {
      const min = Math.min(start, end);
      const max = Math.max(start, end);

      const sortedGaps = [...gaps].sort((a, b) => a.center - b.center);
      const spans: Array<[number, number]> = [];
      let cursor = min;

      for (const gap of sortedGaps) {
        const gStart = Math.max(min, gap.center - gap.halfWidth);
        const gEnd = Math.min(max, gap.center + gap.halfWidth);
        if (gStart > cursor + 0.5) {
          spans.push([cursor, gStart]);
        }
        cursor = Math.max(cursor, gEnd);
      }
      if (max > cursor + 0.5) {
        spans.push([cursor, max]);
      }

      const rotY = axis === 'x' ? 0 : -Math.PI / 2;

      for (const [s0, s1] of spans) {
        const spanLen = s1 - s0;
        const count = Math.max(1, Math.round(spanLen / segLen));
        const actualStep = spanLen / count;
        const scaleX = actualStep / segLen;

        for (let i = 0; i < count; i++) {
          const mid = s0 + (i + 0.5) * actualStep;
          const m = new THREE.Matrix4();
          const pos =
            axis === 'x'
              ? new THREE.Vector3(mid, 0, fixedCoord)
              : new THREE.Vector3(fixedCoord, 0, mid);
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotY, 0));
          m.compose(pos, q, new THREE.Vector3(scaleX, 1, 1));
          segMatrices.push(m);
        }

        const endPos =
          axis === 'x'
            ? new THREE.Vector3(s1, 0, fixedCoord)
            : new THREE.Vector3(fixedCoord, 0, s1);
        endPostMatrices.push(new THREE.Matrix4().makeTranslation(endPos.x, 0, endPos.z));

        const halfThick = 0.24;
        if (axis === 'x') {
          this.boxColliders.push({
            minX: s0 - 0.15,
            maxX: s1 + 0.15,
            minZ: fixedCoord - halfThick,
            maxZ: fixedCoord + halfThick,
            height: 1.2,
            blocksVision: false,
            tag,
          });
        } else {
          this.boxColliders.push({
            minX: fixedCoord - halfThick,
            maxX: fixedCoord + halfThick,
            minZ: s0 - 0.15,
            maxZ: s1 + 0.15,
            height: 1.2,
            blocksVision: false,
            tag,
          });
        }
      }
    };

    // Outer map perimeter fence (keeps player & NPCs inside the 4x4 wild farm ±78m)
    const ext = this.mapExtent;
    addFenceRun('x', -ext, ext, -ext, [], 'perimeter_fence');
    addFenceRun('x', -ext, ext, ext, [], 'perimeter_fence');
    addFenceRun('z', -ext, ext, -ext, [], 'perimeter_fence');
    addFenceRun('z', -ext, ext, ext, [], 'perimeter_fence');

    // Interior 1.2m wooden fences around Sugarcane & Durian plots (with wide gaps + vaultable anywhere!)
    for (const p of this.fieldPatches) {
      if (!p.fenced) continue;
      const midX = (p.minX + p.maxX) * 0.5;
      const midZ = (p.minZ + p.maxZ) * 0.5;
      addFenceRun('x', p.minX, p.maxX, p.minZ, [{ center: midX, halfWidth: 3.0 }], 'fence');
      addFenceRun('x', p.minX, p.maxX, p.maxZ, [{ center: midX, halfWidth: 3.0 }], 'fence');
      addFenceRun('z', p.minZ, p.maxZ, p.minX, [{ center: midZ, halfWidth: 3.0 }], 'fence');
      addFenceRun('z', p.minZ, p.maxZ, p.maxX, [{ center: midZ, halfWidth: 3.0 }], 'fence');
    }

    const woodMat = ProceduralAssets.getWoodMaterial();
    const fenceSegBySector: THREE.Matrix4[][] = Array.from({ length: 16 }, () => []);
    const fencePostBySector: THREE.Matrix4[][] = Array.from({ length: 16 }, () => []);
    const tmpP = new THREE.Vector3();

    for (const m of segMatrices) {
      tmpP.setFromMatrixPosition(m);
      fenceSegBySector[this.getSectorIndex(tmpP.x, tmpP.z)].push(m);
    }
    for (const m of endPostMatrices) {
      tmpP.setFromMatrixPosition(m);
      fencePostBySector[this.getSectorIndex(tmpP.x, tmpP.z)].push(m);
    }

    const fenceSegGeo = ProceduralAssets.getFenceSegmentGeometry();
    const fencePostGeo = ProceduralAssets.getFencePostGeometry();
    for (let s = 0; s < 16; s++) {
      const segs = fenceSegBySector[s];
      if (segs.length > 0) {
        const mesh = new THREE.InstancedMesh(fenceSegGeo, woodMat, segs.length);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        segs.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.instanceMatrix.needsUpdate = true;
        this.sectorChunks[s].group.add(mesh);
      }
      const posts = fencePostBySector[s];
      if (posts.length > 0) {
        const mesh = new THREE.InstancedMesh(fencePostGeo, woodMat, posts.length);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        posts.forEach((m, i) => mesh.setMatrixAt(i, m));
        mesh.instanceMatrix.needsUpdate = true;
        this.sectorChunks[s].group.add(mesh);
      }
    }
  }

  // =========================================================================
  // 3b. BỤI TO ẨN NẤP Ở RÌA RUỘNG (Field-Edge Large Hiding Bushes — 1 InstancedMesh!)
  //     Conceals player from Guard NPCs, but Guard Dogs STILL sniff you out!
  // =========================================================================
  private buildLargeHidingBushes(): void {
    const windMat = ProceduralAssets.getFoliageWindMaterial();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    const bushRadius = 2.05;
    let counter = 0;

    const hideBySector: THREE.Matrix4[][] = Array.from({ length: 16 }, () => []);
    for (let idx = 0; idx < this.fieldPatches.length; idx++) {
      const p = this.fieldPatches[idx];
      // Place 2 tall concealing bushes along opposite edges of every field patch (away from gate gaps)
      const candidates: Array<{ x: number; z: number }> =
        idx % 2 === 0
          ? [
              { x: p.minX + 2.6, z: p.minZ + 7.2 },
              { x: p.maxX - 2.6, z: p.maxZ - 7.2 },
            ]
          : [
              { x: p.maxX - 2.6, z: p.minZ + 7.2 },
              { x: p.minX + 2.6, z: p.maxZ - 7.2 },
            ];

      for (const cand of candidates) {
        // Keep clear of deterministic Buyer Safe Zone clearing ONLY (so every client gets identical bushes!)
        if (Math.hypot(cand.x - this.safeZoneCenter.x, cand.z - this.safeZoneCenter.z) < 5.6) {
          continue;
        }

        this.hidingBushes.push({
          id: `hide_bush_${counter++}`,
          x: cand.x,
          z: cand.z,
          radius: bushRadius,
        });

        const s = 0.96 + this.rand() * 0.14;
        pos.set(cand.x, 0, cand.z);
        quat.setFromEuler(new THREE.Euler(0, this.rand() * Math.PI * 2, 0));
        scale.set(s, s, s);
        hideBySector[idx].push(new THREE.Matrix4().compose(pos, quat, scale));
      }
    }

    const hideGeo = ProceduralAssets.getLargeHidingBushGeometry();
    for (let s = 0; s < 16; s++) {
      const list = hideBySector[s];
      if (list.length === 0) continue;
      const hideMesh = new THREE.InstancedMesh(hideGeo, windMat, list.length);
      hideMesh.castShadow = true;
      hideMesh.receiveShadow = true;
      list.forEach((m, i) => hideMesh.setMatrixAt(i, m));
      hideMesh.instanceMatrix.needsUpdate = true;
      this.sectorChunks[s].group.add(hideMesh);
    }
  }

  // =========================================================================
  // 4. PER-SECTOR SPATIALLY CULLED INTERWOVEN CROPS (Only nearby patches draw!)
  // =========================================================================
  private buildAllInterwovenCrops(): void {
    const vMat = ProceduralAssets.getVertexColorMaterial();
    const windMat = ProceduralAssets.getFoliageWindMaterial();
    const fruitMat = ProceduralAssets.getFruitMaterial();

    const cornSet = ProceduralAssets.getCornGeometries();
    const caneSet = ProceduralAssets.getSugarcaneGeometries();
    const durSet = ProceduralAssets.getDurianGeometries();

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const localMat = new THREE.Matrix4();

    let cornCounter = 0;
    let caneCounter = 0;
    let durCounter = 0;

    // Purely deterministic exclusion (NEVER depends on per-client playerSpawn!) -> identical cropIds across all clients!
    const tooCloseToClearings = (x: number, z: number, buyerMargin = 3.5) => {
      const db = Math.hypot(x - this.safeZoneCenter.x, z - this.safeZoneCenter.z);
      if (db < buyerMargin) return true;
      for (let i = 0; i < this.hidingBushes.length; i++) {
        const hb = this.hidingBushes[i];
        if (Math.hypot(x - hb.x, z - hb.z) < hb.radius + 0.55) return true;
      }
      return false;
    };

    for (let pIdx = 0; pIdx < this.fieldPatches.length; pIdx++) {
      const patch = this.fieldPatches[pIdx];
      const chunk = this.sectorChunks[pIdx];

      if (patch.type === 'corn') {
        const stalkMats: THREE.Matrix4[] = [];
        const cobMats: THREE.Matrix4[] = [];
        const pending: Array<{ id: string; pos: THREE.Vector3; cobIndices: number[] }> = [];

        for (let z = patch.minZ + 2.4; z <= patch.maxZ - 2.4; z += 3.1) {
          for (let x = patch.minX + 2.4; x <= patch.maxX - 2.4; x += 3.0) {
            const jx = x + (this.rand() - 0.5) * 0.65;
            const jz = z + (this.rand() - 0.5) * 0.65;
            if (tooCloseToClearings(jx, jz, 3.6)) continue;

            const rotY = this.rand() * Math.PI * 2;
            const s = 0.94 + this.rand() * 0.24;
            pos.set(jx, 0.02, jz);
            quat.setFromEuler(new THREE.Euler(0, rotY, 0));
            scale.setScalar(s);
            const plantMatrix = new THREE.Matrix4().compose(pos, quat, scale);
            stalkMats.push(plantMatrix);

            const cobCount = this.rand() > 0.25 ? 2 : 1;
            const cobIndices: number[] = [];
            for (let c = 0; c < cobCount; c++) {
              const anchor = cornSet.cobAnchors[c];
              localMat.compose(
                anchor.pos,
                new THREE.Quaternion().setFromEuler(anchor.rot),
                new THREE.Vector3(anchor.scale, anchor.scale, anchor.scale)
              );
              cobIndices.push(cobMats.length);
              cobMats.push(plantMatrix.clone().multiply(localMat));
            }

            pending.push({
              id: `corn_${cornCounter++}`,
              pos: new THREE.Vector3(jx, 0, jz),
              cobIndices,
            });
          }
        }

        if (stalkMats.length > 0) {
          const stalkMesh = new THREE.InstancedMesh(cornSet.staticBody, windMat, stalkMats.length);
          stalkMesh.castShadow = true;
          stalkMesh.receiveShadow = true;
          stalkMats.forEach((m, i) => stalkMesh.setMatrixAt(i, m));
          stalkMesh.instanceMatrix.needsUpdate = true;
          chunk.group.add(stalkMesh);
        }

        if (cobMats.length > 0) {
          const cobMesh = new THREE.InstancedMesh(cornSet.cob, fruitMat, cobMats.length);
          cobMesh.castShadow = true;
          cobMesh.receiveShadow = true;
          cobMats.forEach((m, i) => cobMesh.setMatrixAt(i, m));
          cobMesh.instanceMatrix.needsUpdate = true;
          chunk.group.add(cobMesh);

          for (const p of pending) {
            const node: CropNode = {
              id: p.id,
              type: 'corn',
              zone: 'corn_field',
              patchId: patch.id,
              position: { x: p.pos.x, y: 0, z: p.pos.z },
              harvestable: true,
              respawnTimer: 0,
              maxRespawnTime: 20,
              regrowAnim: 1,
              harvestRefs: p.cobIndices.map((idx) => ({
                layerKey: 'cornCobs',
                mesh: cobMesh,
                instanceIndex: idx,
                baseMatrix: cobMats[idx].clone(),
              })),
            };
            this.crops.push(node);
            chunk.crops.push(node);
            this.cropById.set(node.id, node);
          }
        }
      } else if (patch.type === 'sugarcane') {
        const caneMats: THREE.Matrix4[] = [];
        const pending: Array<{ id: string; pos: THREE.Vector3; idx: number }> = [];
        const midX = (patch.minX + patch.maxX) * 0.5;
        const midZ = (patch.minZ + patch.maxZ) * 0.5;

        for (let z = patch.minZ + 2.8; z <= patch.maxZ - 2.8; z += 3.3) {
          if (Math.abs(z - midZ) < 1.9) continue;
          for (let x = patch.minX + 2.8; x <= patch.maxX - 2.8; x += 3.3) {
            if (Math.abs(x - midX) < 1.9) continue;

            const jx = x + (this.rand() - 0.5) * 0.65;
            const jz = z + (this.rand() - 0.5) * 0.65;
            if (tooCloseToClearings(jx, jz, 3.8)) continue;

            const rotY = this.rand() * Math.PI * 2;
            const sy = 0.9 + this.rand() * 0.28;
            const sxz = 0.92 + this.rand() * 0.18;
            pos.set(jx, 0, jz);
            quat.setFromEuler(new THREE.Euler(0, rotY, 0));
            scale.set(sxz, sy, sxz);

            const idx = caneMats.length;
            caneMats.push(new THREE.Matrix4().compose(pos, quat, scale));
            pending.push({
              id: `sugarcane_${caneCounter++}`,
              pos: new THREE.Vector3(jx, 0, jz),
              idx,
            });
          }
        }

        if (caneMats.length > 0) {
          const stumpMesh = new THREE.InstancedMesh(caneSet.stumps, vMat, caneMats.length);
          stumpMesh.castShadow = true;
          stumpMesh.receiveShadow = true;
          caneMats.forEach((m, i) => stumpMesh.setMatrixAt(i, m));
          stumpMesh.instanceMatrix.needsUpdate = true;
          chunk.group.add(stumpMesh);

          const upperMesh = new THREE.InstancedMesh(caneSet.upperHarvestable, windMat, caneMats.length);
          upperMesh.castShadow = true;
          upperMesh.receiveShadow = true;
          caneMats.forEach((m, i) => upperMesh.setMatrixAt(i, m));
          upperMesh.instanceMatrix.needsUpdate = true;
          chunk.group.add(upperMesh);

          for (const p of pending) {
            const node: CropNode = {
              id: p.id,
              type: 'sugarcane',
              zone: 'sugarcane_field',
              patchId: patch.id,
              position: { x: p.pos.x, y: 0, z: p.pos.z },
              harvestable: true,
              respawnTimer: 0,
              maxRespawnTime: 20,
              regrowAnim: 1,
              harvestRefs: [
                {
                  layerKey: 'sugarcaneUpper',
                  mesh: upperMesh,
                  instanceIndex: p.idx,
                  baseMatrix: caneMats[p.idx].clone(),
                },
              ],
            };
            this.crops.push(node);
            chunk.crops.push(node);
            this.cropById.set(node.id, node);
          }
        }
      } else if (patch.type === 'durian') {
        const treeMats: THREE.Matrix4[] = [];
        const fruitMats: THREE.Matrix4[] = [];
        const pending: Array<{ id: string; pos: THREE.Vector3; fruitIndices: number[] }> = [];

        for (let z = patch.minZ + 4.8; z <= patch.maxZ - 4.8; z += 7.6) {
          for (let x = patch.minX + 4.8; x <= patch.maxX - 4.8; x += 7.6) {
            const jx = x + (this.rand() - 0.5) * 1.8;
            const jz = z + (this.rand() - 0.5) * 1.8;
            if (tooCloseToClearings(jx, jz, 4.8)) continue;

            const rotY = this.rand() * Math.PI * 2;
            const s = 0.88 + this.rand() * 0.24;
            pos.set(jx, 0, jz);
            quat.setFromEuler(new THREE.Euler(0, rotY, 0));
            scale.setScalar(s);
            const treeMatrix = new THREE.Matrix4().compose(pos, quat, scale);
            treeMats.push(treeMatrix);

            this.circleColliders.push({
              x: jx,
              z: jz,
              radius: 0.56 * s,
              blocksVision: true,
              tag: 'durian_trunk',
            });

            const fruitIndices: number[] = [];
            const hangingCount = this.rand() > 0.3 ? 3 : 2;
            for (let h = 0; h < hangingCount; h++) {
              const anchor = durSet.hangingAnchors[h];
              localMat.compose(
                anchor.pos,
                new THREE.Quaternion().setFromEuler(anchor.rot),
                new THREE.Vector3(anchor.scale, anchor.scale, anchor.scale)
              );
              fruitIndices.push(fruitMats.length);
              fruitMats.push(treeMatrix.clone().multiply(localMat));
            }
            if (this.rand() > 0.25) {
              const fallen = durSet.fallenAnchors[0];
              localMat.compose(
                fallen.pos,
                new THREE.Quaternion().setFromEuler(fallen.rot),
                new THREE.Vector3(fallen.scale, fallen.scale, fallen.scale)
              );
              fruitIndices.push(fruitMats.length);
              fruitMats.push(treeMatrix.clone().multiply(localMat));
            }

            pending.push({
              id: `durian_${durCounter++}`,
              pos: new THREE.Vector3(jx, 0, jz),
              fruitIndices,
            });
          }
        }

        if (treeMats.length > 0) {
          const treeMesh = new THREE.InstancedMesh(durSet.treeStatic, vMat, treeMats.length);
          treeMesh.castShadow = true;
          treeMesh.receiveShadow = true;
          treeMats.forEach((m, i) => treeMesh.setMatrixAt(i, m));
          treeMesh.instanceMatrix.needsUpdate = true;
          chunk.group.add(treeMesh);
        }

        if (fruitMats.length > 0) {
          const fruitMesh = new THREE.InstancedMesh(durSet.fruit, fruitMat, fruitMats.length);
          fruitMesh.castShadow = true;
          fruitMesh.receiveShadow = true;
          fruitMats.forEach((m, i) => fruitMesh.setMatrixAt(i, m));
          fruitMesh.instanceMatrix.needsUpdate = true;
          chunk.group.add(fruitMesh);

          for (const p of pending) {
            const node: CropNode = {
              id: p.id,
              type: 'durian',
              zone: 'durian_orchard',
              patchId: patch.id,
              position: { x: p.pos.x, y: 0, z: p.pos.z },
              harvestable: true,
              respawnTimer: 0,
              maxRespawnTime: 20,
              regrowAnim: 1,
              harvestRefs: p.fruitIndices.map((idx) => ({
                layerKey: 'durianFruits',
                mesh: fruitMesh,
                instanceIndex: idx,
                baseMatrix: fruitMats[idx].clone(),
              })),
            };
            this.crops.push(node);
            chunk.crops.push(node);
            this.cropById.set(node.id, node);
          }
        }
      }
    }
  }

  // =========================================================================
  // 5. DENSE WILD BUSHES BLANKETING BORDERS & CORRIDORS (1 InstancedMesh!)
  // =========================================================================
  private buildDenseWildBushesAndProps(): void {
    const windMat = ProceduralAssets.getFoliageWindMaterial();
    const bushMatrices: THREE.Matrix4[] = [];

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    const isInsideAnyField = (x: number, z: number, pad = 0): boolean => {
      for (const p of this.fieldPatches) {
        if (
          x >= p.minX + pad &&
          x <= p.maxX - pad &&
          z >= p.minZ + pad &&
          z <= p.maxZ - pad
        ) {
          return true;
        }
      }
      return false;
    };

    const isNearGateGap = (x: number, z: number): boolean => {
      for (const p of this.fieldPatches) {
        const midX = (p.minX + p.maxX) * 0.5;
        const midZ = (p.minZ + p.maxZ) * 0.5;
        if (Math.hypot(x - midX, z - p.minZ) < 2.8) return true;
        if (Math.hypot(x - midX, z - p.maxZ) < 2.8) return true;
        if (Math.hypot(x - p.minX, z - midZ) < 2.8) return true;
        if (Math.hypot(x - p.maxX, z - midZ) < 2.8) return true;
      }
      return false;
    };

    // 1. Pack dense wild bushes throughout the 4x4 wilderness corridors between fields & map perimeter
    for (let i = 0; i < 940; i++) {
      const bx = (this.rand() - 0.5) * 168;
      const bz = (this.rand() - 0.5) * 168;

      // Keep Buyer clearing and large hiding bushes clear (purely deterministic for multiplayer sync!)
      if (Math.hypot(bx - this.safeZoneCenter.x, bz - this.safeZoneCenter.z) < 4.2) continue;

      let overlapsHiding = false;
      for (let h = 0; h < this.hidingBushes.length; h++) {
        const hb = this.hidingBushes[h];
        if (Math.hypot(bx - hb.x, bz - hb.z) < hb.radius + 1.2) {
          overlapsHiding = true;
          break;
        }
      }
      if (overlapsHiding) continue;

      // Dense bushes populate the outer edges & wild hedgerows between fields (plus occasional wild bush on edges of fields)
      const deepInsideField = isInsideAnyField(bx, bz, 1.5);
      if (deepInsideField && this.rand() > 0.08) continue;
      if (isNearGateGap(bx, bz)) continue;

      const s = 0.78 + this.rand() * 0.68;
      pos.set(bx, 0, bz);
      quat.setFromEuler(new THREE.Euler(0, this.rand() * Math.PI * 2, 0));
      scale.set(s, s * (0.85 + this.rand() * 0.35), s);
      bushMatrices.push(new THREE.Matrix4().compose(pos, quat, scale));
    }

    const bushBySector: THREE.Matrix4[][] = Array.from({ length: 16 }, () => []);
    const grassBySector: THREE.Matrix4[][] = Array.from({ length: 16 }, () => []);
    const tmpP = new THREE.Vector3();

    for (const m of bushMatrices) {
      tmpP.setFromMatrixPosition(m);
      bushBySector[this.getSectorIndex(tmpP.x, tmpP.z)].push(m);
    }

    const bushGeo = ProceduralAssets.getDenseBushGeometry();
    for (let s = 0; s < 16; s++) {
      const list = bushBySector[s];
      if (list.length === 0) continue;
      const bushMesh = new THREE.InstancedMesh(bushGeo, windMat, list.length);
      bushMesh.castShadow = true;
      bushMesh.receiveShadow = true;
      list.forEach((m, i) => bushMesh.setMatrixAt(i, m));
      bushMesh.instanceMatrix.needsUpdate = true;
      this.sectorChunks[s].group.add(bushMesh);
    }

    // 2. Wild grass tufts scattered everywhere on the 4x4 dark farm floor (culled per sector)
    for (let i = 0; i < 280; i++) {
      const gx = (this.rand() - 0.5) * 152;
      const gz = (this.rand() - 0.5) * 152;
      if (Math.hypot(gx - this.safeZoneCenter.x, gz - this.safeZoneCenter.z) < 3.0) continue;

      pos.set(gx, 0, gz);
      quat.setFromEuler(new THREE.Euler(0, this.rand() * Math.PI * 2, 0));
      scale.setScalar(0.85 + this.rand() * 0.75);
      grassBySector[this.getSectorIndex(gx, gz)].push(new THREE.Matrix4().compose(pos, quat, scale));
    }

    const grassGeo = ProceduralAssets.getGrassTuftGeometry();
    for (let s = 0; s < 16; s++) {
      const list = grassBySector[s];
      if (list.length === 0) continue;
      const grassMesh = new THREE.InstancedMesh(grassGeo, windMat, list.length);
      grassMesh.castShadow = false;
      grassMesh.receiveShadow = true;
      list.forEach((gm, i) => grassMesh.setMatrixAt(i, gm));
      grassMesh.instanceMatrix.needsUpdate = true;
      this.sectorChunks[s].group.add(grassMesh);
    }
  }

  // =========================================================================
  // 5b. ATMOSPHERIC CROSSROADS WATCH-POST LANTERNS + MOSSY COUNTRYSIDE BOULDERS
  //     Uses an isolated SeededRandom so deterministic crop/bush sync is untouched!
  // =========================================================================
  private buildCrossroadsLanternsAndRocks(): void {
    // 5 Warm Amber Lantern Posts framing the key crossroads (Warm Amber vs Cool Moonlit Blue!)
    const lanternSpots = [
      { x: 2.6, z: 2.6, rotY: -Math.PI * 0.75 },
      { x: -35.4, z: -35.4, rotY: Math.PI * 0.25 },
      { x: 35.4, z: -35.4, rotY: Math.PI * 0.75 },
      { x: -35.4, z: 35.4, rotY: -Math.PI * 0.25 },
      { x: 35.4, z: 35.4, rotY: -Math.PI * 0.75 },
    ];

    lanternSpots.forEach((spot, idx) => {
      if (Math.hypot(spot.x - this.safeZoneCenter.x, spot.z - this.safeZoneCenter.z) < 6.5) {
        return;
      }
      const lantern = ProceduralAssets.createCrossroadsLanternPost(idx * 1.37);
      lantern.group.position.set(spot.x, 0, spot.z);
      lantern.group.rotation.y = spot.rotY;
      this.worldGroup.add(lantern.group);
      this.crossroadsLanterns.push(lantern);
    });

    // Sculpted Mossy Countryside Boulders scattered around hedgerows & field borders
    const decorRng = new SeededRandom((this.currentMapSeed ^ 0x5f3759df) >>> 0);
    const rockBySector: THREE.Matrix4[][] = Array.from({ length: 16 }, () => []);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    for (let i = 0; i < 110; i++) {
      const rx = (decorRng.next() - 0.5) * 150;
      const rz = (decorRng.next() - 0.5) * 150;
      if (Math.hypot(rx - this.safeZoneCenter.x, rz - this.safeZoneCenter.z) < 4.8) continue;
      // Keep roads clear
      if (Math.abs(rx) < 2.4 || Math.abs(Math.abs(rx) - 38) < 2.4) continue;
      if (Math.abs(rz) < 2.4 || Math.abs(Math.abs(rz) - 38) < 2.4) continue;

      const s = 0.45 + decorRng.next() * 0.85;
      pos.set(rx, -0.04, rz);
      quat.setFromEuler(new THREE.Euler(0, decorRng.next() * Math.PI * 2, 0));
      scale.set(s * (0.9 + decorRng.next() * 0.35), s * (0.7 + decorRng.next() * 0.45), s);
      rockBySector[this.getSectorIndex(rx, rz)].push(new THREE.Matrix4().compose(pos, quat, scale));
    }

    const rockGeo = ProceduralAssets.getRockGeometry();
    const rockMat = ProceduralAssets.getVertexColorMaterial();
    for (let s = 0; s < 16; s++) {
      const list = rockBySector[s];
      if (list.length === 0) continue;
      const rockMesh = new THREE.InstancedMesh(rockGeo, rockMat, list.length);
      rockMesh.castShadow = true;
      rockMesh.receiveShadow = true;
      list.forEach((rm, i) => rockMesh.setMatrixAt(i, rm));
      rockMesh.instanceMatrix.needsUpdate = true;
      this.sectorChunks[s].group.add(rockMesh);
    }
  }

  // =========================================================================
  // RUNTIME QUERIES, 20s CROP RESPAWN, TARGET RING, LOS & COLLISION
  // =========================================================================

  public update(dt: number, elapsed: number, focusPos?: THREE.Vector3, cullRadius = 115): void {
    // 0. Generous spatial sector visibility (keeps moonlit horizon lush with zero pop-in!)
    if (focusPos) {
      const effectiveRadius = Math.max(115, cullRadius);
      const cullDistSq = effectiveRadius * effectiveRadius;
      for (let i = 0; i < this.sectorChunks.length; i++) {
        const ch = this.sectorChunks[i];
        const dx = ch.cx - focusPos.x;
        const dz = ch.cz - focusPos.z;
        ch.group.visible = dx * dx + dz * dz <= cullDistSq;
      }
    }

    // 0b. Organic warm flame flicker on Crossroads Watch-Post Lanterns & Buyer Lantern
    for (let i = 0; i < this.crossroadsLanterns.length; i++) {
      const lan = this.crossroadsLanterns[i];
      const wave =
        Math.sin(elapsed * 4.3 + lan.phase) * 0.5 +
        Math.sin(elapsed * 9.7 + lan.phase * 2.1) * 0.25;
      lan.light.intensity = 12.5 + wave * 1.8;
      const s = 2.15 + wave * 0.12;
      lan.halo.scale.set(s, s, 1);
    }
    if (this.buyerNPC?.lanternLight && this.buyerVisible) {
      this.buyerNPC.lanternLight.intensity = 12.5 + Math.sin(elapsed * 5.2) * 1.6;
    }

    // 1. Update 20-second crop respawn countdowns
    if (this.regrowingCrops.size > 0) {
      for (const node of this.regrowingCrops) {
        node.respawnTimer -= dt;
        if (node.respawnTimer <= 0) {
          if (this.onlineCropSync) {
            // In online mode, hold at 0 until authoritative `crop:respawn` arrives (with +1.5s safety fallback)
            if (node.respawnTimer <= -1.5) {
              this.respawnCropNow(node.id);
            }
          } else {
            this.respawnCropNow(node.id);
          }
        }
      }
    }

    // 2. Smooth spring-in pop animation when respawned fruits/cobs sprout back
    if (this.animatingRespawns.size > 0) {
      for (const node of this.animatingRespawns) {
        node.regrowAnim = Math.min(1, node.regrowAnim + dt * 2.8);
        const t = node.regrowAnim;
        const c1 = 1.70158;
        const c3 = c1 + 1;
        const scaleFactor =
          t >= 1 ? 1 : 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);

        for (const ref of node.harvestRefs) {
          const layer = ref.mesh;
          if (t >= 1) {
            layer.setMatrixAt(ref.instanceIndex, ref.baseMatrix);
          } else {
            ref.baseMatrix.decompose(this.tempPos, this.tempQuat, this.tempScale);
            this.tempScale.multiplyScalar(Math.max(0.02, scaleFactor));
            this.tempScaleMat.compose(this.tempPos, this.tempQuat, this.tempScale);
            layer.setMatrixAt(ref.instanceIndex, this.tempScaleMat);
          }
          layer.instanceMatrix.needsUpdate = true;
        }

        if (node.regrowAnim >= 1) {
          this.animatingRespawns.delete(node);
        }
      }
    }

    // 3. Animate 3D highlight ring beneath targeted crop
    if (this.highlightedCrop && this.targetRingMesh.visible) {
      const pulse = 1 + Math.sin(elapsed * (this.highlightActive ? 10 : 4.5)) * 0.08;
      const baseScale = this.highlightedCrop.type === 'durian' ? 1.55 : 0.92;
      this.targetRingMesh.scale.setScalar(baseScale * pulse);
      const hex = this.highlightActive ? 0x4df2b2 : 0xffe066;
      this.targetRingMat.color.setHex(hex);
      this.targetRingMat.emissive.setHex(hex);
    }
  }

  public setHighlightedCrop(crop: CropNode | null, isHarvesting = false): void {
    this.highlightedCrop = crop;
    this.highlightActive = isHarvesting;
    if (!crop) {
      this.targetRingMesh.visible = false;
      return;
    }
    this.targetRingMesh.visible = true;
    this.targetRingMesh.position.set(crop.position.x, 0.09, crop.position.z);
  }

  public getHarvestReach(type: CropType): number {
    return type === 'durian' ? 3.55 : 2.65;
  }

  public getNearestCrop(pos: THREE.Vector3): {
    harvestable: CropNode | null;
    harvestableDist: number;
    regrowing: CropNode | null;
    regrowingDist: number;
  } {
    let bestHarvestable: CropNode | null = null;
    let bestHarvestableDist = Infinity;
    let bestRegrowing: CropNode | null = null;
    let bestRegrowingDist = Infinity;

    // Spatial lookup: only check patches whose bounds are within 4.5m of player!
    for (let s = 0; s < this.sectorChunks.length; s++) {
      const ch = this.sectorChunks[s];
      const p = ch.patch;
      if (
        pos.x < p.minX - 4.5 ||
        pos.x > p.maxX + 4.5 ||
        pos.z < p.minZ - 4.5 ||
        pos.z > p.maxZ + 4.5
      ) {
        continue;
      }

      const list = ch.crops;
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        const dx = c.position.x - pos.x;
        const dz = c.position.z - pos.z;
        const distSq = dx * dx + dz * dz;
        const reach = this.getHarvestReach(c.type);
        if (distSq > reach * reach) continue;

        const dist = Math.sqrt(distSq);
        if (c.harvestable) {
          if (dist < bestHarvestableDist) {
            bestHarvestable = c;
            bestHarvestableDist = dist;
          }
        } else if (c.respawnTimer > 0) {
          if (dist < bestRegrowingDist) {
            bestRegrowing = c;
            bestRegrowingDist = dist;
          }
        }
      }
    }

    return {
      harvestable: bestHarvestable,
      harvestableDist: bestHarvestableDist,
      regrowing: bestRegrowing,
      regrowingDist: bestRegrowingDist,
    };
  }

  /** True when inside the Safe Zone around the random Buyer NPC */
  public isInSafeZone(x: number, z: number): boolean {
    const dx = x - this.safeZoneCenter.x;
    const dz = z - this.safeZoneCenter.z;
    return dx * dx + dz * dz <= this.safeZoneRadius * this.safeZoneRadius;
  }

  /** True when the player is concealed inside one of the field-edge Large Hiding Bushes */
  public isInHidingBush(x: number, z: number): boolean {
    for (let i = 0; i < this.hidingBushes.length; i++) {
      const hb = this.hidingBushes[i];
      const dx = x - hb.x;
      const dz = z - hb.z;
      if (dx * dx + dz * dz <= hb.radius * hb.radius) {
        return true;
      }
    }
    return false;
  }

  public isNearShopArea(x: number, z: number): boolean {
    return this.isInSafeZone(x, z);
  }

  public getZoneAt(x: number, z: number): ZoneDefinition {
    if (this.buyerVisible && this.isInSafeZone(x, z)) {
      return this.zoneTemplates.safe_zone;
    }
    for (const p of this.fieldPatches) {
      if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) {
        if (p.type === 'corn') return this.zoneTemplates.corn_field;
        if (p.type === 'sugarcane') return this.zoneTemplates.sugarcane_field;
        return this.zoneTemplates.durian_orchard;
      }
    }
    return this.zoneTemplates.wild_bushes;
  }

  public setCropHarvested(
    cropId: string,
    harvested: boolean,
    customRespawnSec?: number
  ): boolean {
    const node = this.cropById.get(cropId);
    if (!node) return false;
    node.harvestable = !harvested;
    node.respawnTimer = harvested
      ? Math.max(0.1, customRespawnSec ?? node.maxRespawnTime)
      : 0;
    node.regrowAnim = harvested ? 0 : 1;

    if (harvested) {
      this.animatingRespawns.delete(node);
      this.regrowingCrops.add(node);
    } else {
      this.regrowingCrops.delete(node);
      this.animatingRespawns.delete(node);
    }

    for (const ref of node.harvestRefs) {
      const layer = ref.mesh;
      layer.setMatrixAt(ref.instanceIndex, harvested ? ZERO_MATRIX : ref.baseMatrix);
      layer.instanceMatrix.needsUpdate = true;
    }
    return true;
  }

  /** Triggers smooth spring-in respawn animation (used locally offline & on server `crop:respawn` online) */
  public respawnCropNow(cropId: string): boolean {
    const node = this.cropById.get(cropId);
    if (!node) return false;
    node.respawnTimer = 0;
    node.harvestable = true;
    node.regrowAnim = 0.02;
    this.regrowingCrops.delete(node);
    this.animatingRespawns.add(node);
    return true;
  }

  /** Applies the initial list of currently harvested crops sent by Server on room join */
  public applyServerHarvestedCrops(
    list: Array<{ cropId: string; remainingSec: number }>
  ): void {
    for (const item of list) {
      this.setCropHarvested(item.cropId, true, item.remainingSec);
    }
  }

  /** Immediately restores all harvested crops for a brand-new 10-minute match */
  public respawnAllCrops(): void {
    for (const node of this.crops) {
      if (!node.harvestable || node.respawnTimer > 0) {
        this.setCropHarvested(node.id, false);
      }
    }
  }

  public isInteriorFenceAhead(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    lookAhead = 0.95,
    radius = 0.46
  ): boolean {
    const px = x + dirX * lookAhead;
    const pz = z + dirZ * lookAhead;
    const rSq = radius * radius;

    for (let i = 0; i < this.boxColliders.length; i++) {
      const b = this.boxColliders[i];
      if (b.tag !== 'fence') continue;
      if (b.height === undefined || b.height > 1.25) continue;

      const cx = Math.max(b.minX, Math.min(px, b.maxX));
      const cz = Math.max(b.minZ, Math.min(pz, b.maxZ));
      const dx = px - cx;
      const dz = pz - cz;
      if (dx * dx + dz * dz < rSq) {
        return true;
      }
    }
    return false;
  }

  public hasLineOfSight(x1: number, z1: number, x2: number, z2: number): boolean {
    const segX = x2 - x1;
    const segZ = z2 - z1;
    const segLenSq = segX * segX + segZ * segZ;
    if (segLenSq < 1e-6) return true;

    for (let i = 0; i < this.circleColliders.length; i++) {
      const c = this.circleColliders[i];
      if (!c.blocksVision) continue;

      const t = Math.max(
        0,
        Math.min(1, ((c.x - x1) * segX + (c.z - z1) * segZ) / segLenSq)
      );
      const projX = x1 + t * segX;
      const projZ = z1 + t * segZ;
      const dx = c.x - projX;
      const dz = c.z - projZ;
      if (dx * dx + dz * dz < c.radius * c.radius) {
        return false;
      }
    }
    return true;
  }

  public hitsVisionObstacle(x: number, z: number, radius = 0.15): boolean {
    for (let i = 0; i < this.circleColliders.length; i++) {
      const c = this.circleColliders[i];
      if (!c.blocksVision) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const r = c.radius + radius;
      if (dx * dx + dz * dz <= r * r) {
        return true;
      }
    }
    return false;
  }

  public getCropCounts(): Record<CropType, number> {
    const counts: Record<CropType, number> = { corn: 0, sugarcane: 0, durian: 0 };
    for (const c of this.crops) {
      counts[c.type]++;
    }
    return counts;
  }

  public resolveCircleCollision(position: THREE.Vector3, radius: number): void {
    for (let iter = 0; iter < 2; iter++) {
      // 1. Circle vs AABB (Fences — height-aware for jumping over 1.2m interior fences)
      for (let i = 0; i < this.boxColliders.length; i++) {
        const b = this.boxColliders[i];
        if (b.tag === 'fence' && b.height !== undefined && b.height <= 1.25 && position.y >= 0.95) {
          continue;
        }
        const closestX = Math.max(b.minX, Math.min(position.x, b.maxX));
        const closestZ = Math.max(b.minZ, Math.min(position.z, b.maxZ));
        const dx = position.x - closestX;
        const dz = position.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            position.x += (dx / dist) * push;
            position.z += (dz / dist) * push;
          } else {
            const penLeft = position.x - b.minX;
            const penRight = b.maxX - position.x;
            const penTop = position.z - b.minZ;
            const penBottom = b.maxZ - position.z;
            const minPen = Math.min(penLeft, penRight, penTop, penBottom);
            if (minPen === penLeft) position.x = b.minX - radius;
            else if (minPen === penRight) position.x = b.maxX + radius;
            else if (minPen === penTop) position.z = b.minZ - radius;
            else position.z = b.maxZ + radius;
          }
        }
      }

      // 2. Circle vs Circle (Durian Trunks & Buyer NPC — skip Buyer collider when hidden from Guard!)
      for (let i = 0; i < this.circleColliders.length; i++) {
        const c = this.circleColliders[i];
        if (!this.buyerVisible && c.tag === 'buyer_npc') continue;
        const dx = position.x - c.x;
        const dz = position.z - c.z;
        const minDist = radius + c.radius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = minDist - dist;
          position.x += (dx / dist) * push;
          position.z += (dz / dist) * push;
        }
      }

      // 3. Outer World Clamp
      position.x = Math.max(
        this.worldBounds.minX + radius,
        Math.min(this.worldBounds.maxX - radius, position.x)
      );
      position.z = Math.max(
        this.worldBounds.minZ + radius,
        Math.min(this.worldBounds.maxZ - radius, position.z)
      );
    }
  }
}
