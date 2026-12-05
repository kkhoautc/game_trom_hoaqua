import type { CropType } from './profile';

/**
 * Mulberry32 deterministic PRNG — bit-for-bit identical to src/game/SeededRandom.ts!
 */
class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0 || 1;
  }

  public next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length) % items.length];
  }
}

export interface SimFieldPatch {
  id: string;
  type: CropType;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  fenced: boolean;
}

export interface SimHidingBush {
  id: string;
  x: number;
  z: number;
  radius: number;
}

export interface SimCropNode {
  id: string;
  type: CropType;
  patchId: string;
  x: number;
  z: number;
}

export interface SimBoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  tag: 'fence' | 'perimeter_fence';
}

/**
 * Pure-math headless mirror of client `WorldBuilder.ts` for `mapSeed`.
 * Produces the EXACT same 16 patches, Buyer Safe Zone, hiding bushes, 1.2m fences, and `cropId`s!
 */
export class WorldSim {
  public readonly mapExtent = 78;
  public readonly worldLimit = 77.0;
  public readonly safeZoneRadius = 7.5;
  public readonly safeZoneCenter: { x: number; z: number };
  public readonly fieldPatches: SimFieldPatch[] = [];
  public readonly hidingBushes: SimHidingBush[] = [];
  public readonly crops: SimCropNode[] = [];
  public readonly boxColliders: SimBoxCollider[] = [];

  private readonly rng: SeededRandom;

  constructor(public readonly mapSeed: number) {
    this.rng = new SeededRandom(Math.floor(Math.abs(mapSeed)) || 1);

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

    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const type = gridTypes[r][c];
        const [minX, maxX] = bands[c];
        const [minZ, maxZ] = bands[r];
        this.fieldPatches.push({
          id: `${type}_r${r}c${c}`,
          type,
          minX,
          maxX,
          minZ,
          maxZ,
          fenced: type !== 'corn',
        });
      }
    }

    // 1. Exact seeded Buyer Safe Zone placement (matches WorldBuilder.pickSeededBuyerAndDefaultSpawn)
    const cornPatches = this.fieldPatches.filter((p) => p.type === 'corn');
    const chosen = this.rng.pick(cornPatches);
    const bx = chosen.minX + 5.0 + this.rng.next() * (chosen.maxX - chosen.minX - 10.0);
    const bz = chosen.minZ + 5.0 + this.rng.next() * (chosen.maxZ - chosen.minZ - 10.0);
    this.safeZoneCenter = { x: bx, z: bz };

    // 2. Fences (0 RNG calls)
    this.buildFences();

    // 3. Large Hiding Bushes (exact same RNG consumption as WorldBuilder.buildLargeHidingBushes)
    this.buildLargeHidingBushes();

    // 4. Crops with 100% identical cropIds & coordinates as WorldBuilder.buildAllInterwovenCrops
    this.buildCrops();
  }

  private buildFences(): void {
    const addFenceRun = (
      axis: 'x' | 'z',
      start: number,
      end: number,
      fixedCoord: number,
      gaps: Array<{ center: number; halfWidth: number }> = [],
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
        if (gStart > cursor + 0.5) spans.push([cursor, gStart]);
        cursor = Math.max(cursor, gEnd);
      }
      if (max > cursor + 0.5) spans.push([cursor, max]);

      const halfThick = 0.24;
      for (const [s0, s1] of spans) {
        if (axis === 'x') {
          this.boxColliders.push({
            minX: s0 - 0.15,
            maxX: s1 + 0.15,
            minZ: fixedCoord - halfThick,
            maxZ: fixedCoord + halfThick,
            height: 1.2,
            tag,
          });
        } else {
          this.boxColliders.push({
            minX: fixedCoord - halfThick,
            maxX: fixedCoord + halfThick,
            minZ: s0 - 0.15,
            maxZ: s1 + 0.15,
            height: 1.2,
            tag,
          });
        }
      }
    };

    const ext = this.mapExtent;
    addFenceRun('x', -ext, ext, -ext, [], 'perimeter_fence');
    addFenceRun('x', -ext, ext, ext, [], 'perimeter_fence');
    addFenceRun('z', -ext, ext, -ext, [], 'perimeter_fence');
    addFenceRun('z', -ext, ext, ext, [], 'perimeter_fence');

    for (const p of this.fieldPatches) {
      if (!p.fenced) continue;
      const midX = (p.minX + p.maxX) * 0.5;
      const midZ = (p.minZ + p.maxZ) * 0.5;
      addFenceRun('x', p.minX, p.maxX, p.minZ, [{ center: midX, halfWidth: 3.0 }], 'fence');
      addFenceRun('x', p.minX, p.maxX, p.maxZ, [{ center: midX, halfWidth: 3.0 }], 'fence');
      addFenceRun('z', p.minZ, p.maxZ, p.minX, [{ center: midZ, halfWidth: 3.0 }], 'fence');
      addFenceRun('z', p.minZ, p.maxZ, p.maxX, [{ center: midZ, halfWidth: 3.0 }], 'fence');
    }
  }

  private buildLargeHidingBushes(): void {
    const bushRadius = 2.05;
    let counter = 0;
    for (let idx = 0; idx < this.fieldPatches.length; idx++) {
      const p = this.fieldPatches[idx];
      const candidates =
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
        if (Math.hypot(cand.x - this.safeZoneCenter.x, cand.z - this.safeZoneCenter.z) < 5.6) {
          continue;
        }
        this.hidingBushes.push({
          id: `hide_bush_${counter++}`,
          x: cand.x,
          z: cand.z,
          radius: bushRadius,
        });
        // Consume identical 2 rng calls (scale & yaw) as WorldBuilder
        this.rng.next();
        this.rng.next();
      }
    }
  }

  private buildCrops(): void {
    let cornCounter = 0;
    let caneCounter = 0;
    let durCounter = 0;

    const tooClose = (x: number, z: number, buyerMargin = 3.5) => {
      if (Math.hypot(x - this.safeZoneCenter.x, z - this.safeZoneCenter.z) < buyerMargin) {
        return true;
      }
      for (let i = 0; i < this.hidingBushes.length; i++) {
        const hb = this.hidingBushes[i];
        if (Math.hypot(x - hb.x, z - hb.z) < hb.radius + 0.55) return true;
      }
      return false;
    };

    for (const patch of this.fieldPatches) {
      if (patch.type === 'corn') {
        for (let z = patch.minZ + 2.4; z <= patch.maxZ - 2.4; z += 3.1) {
          for (let x = patch.minX + 2.4; x <= patch.maxX - 2.4; x += 3.0) {
            const jx = x + (this.rng.next() - 0.5) * 0.65;
            const jz = z + (this.rng.next() - 0.5) * 0.65;
            if (tooClose(jx, jz, 3.6)) continue;
            this.rng.next(); // rotY
            this.rng.next(); // scale
            this.rng.next(); // cobCount
            this.crops.push({
              id: `corn_${cornCounter++}`,
              type: 'corn',
              patchId: patch.id,
              x: jx,
              z: jz,
            });
          }
        }
      } else if (patch.type === 'sugarcane') {
        const midX = (patch.minX + patch.maxX) * 0.5;
        const midZ = (patch.minZ + patch.maxZ) * 0.5;
        for (let z = patch.minZ + 2.8; z <= patch.maxZ - 2.8; z += 3.3) {
          if (Math.abs(z - midZ) < 1.9) continue;
          for (let x = patch.minX + 2.8; x <= patch.maxX - 2.8; x += 3.3) {
            if (Math.abs(x - midX) < 1.9) continue;
            const jx = x + (this.rng.next() - 0.5) * 0.65;
            const jz = z + (this.rng.next() - 0.5) * 0.65;
            if (tooClose(jx, jz, 3.8)) continue;
            this.rng.next(); // rotY
            this.rng.next(); // sy
            this.rng.next(); // sxz
            this.crops.push({
              id: `sugarcane_${caneCounter++}`,
              type: 'sugarcane',
              patchId: patch.id,
              x: jx,
              z: jz,
            });
          }
        }
      } else {
        for (let z = patch.minZ + 4.8; z <= patch.maxZ - 4.8; z += 7.6) {
          for (let x = patch.minX + 4.8; x <= patch.maxX - 4.8; x += 7.6) {
            const jx = x + (this.rng.next() - 0.5) * 1.8;
            const jz = z + (this.rng.next() - 0.5) * 1.8;
            if (tooClose(jx, jz, 4.8)) continue;
            this.rng.next(); // rotY
            this.rng.next(); // scale
            this.rng.next(); // hangingCount
            this.rng.next(); // fallen
            this.crops.push({
              id: `durian_${durCounter++}`,
              type: 'durian',
              patchId: patch.id,
              x: jx,
              z: jz,
            });
          }
        }
      }
    }
  }

  public isInSafeZone(x: number, z: number): boolean {
    const dx = x - this.safeZoneCenter.x;
    const dz = z - this.safeZoneCenter.z;
    return dx * dx + dz * dz <= this.safeZoneRadius * this.safeZoneRadius;
  }

  public isInHidingBush(x: number, z: number): boolean {
    for (let i = 0; i < this.hidingBushes.length; i++) {
      const hb = this.hidingBushes[i];
      const dx = x - hb.x;
      const dz = z - hb.z;
      const r = hb.radius * 0.86;
      if (dx * dx + dz * dz <= r * r) return true;
    }
    return false;
  }

  public isInteriorFenceAhead(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    lookAhead = 1.05,
    radius = 0.45
  ): boolean {
    const probeX = x + dirX * lookAhead;
    const probeZ = z + dirZ * lookAhead;
    for (let i = 0; i < this.boxColliders.length; i++) {
      const b = this.boxColliders[i];
      if (b.tag !== 'fence') continue;
      if (
        probeX + radius >= b.minX &&
        probeX - radius <= b.maxX &&
        probeZ + radius >= b.minZ &&
        probeZ - radius <= b.maxZ
      ) {
        return true;
      }
    }
    return false;
  }

  public resolveCollision(pos: { x: number; y: number; z: number }, radius: number): void {
    pos.x = Math.max(-this.worldLimit, Math.min(this.worldLimit, pos.x));
    pos.z = Math.max(-this.worldLimit, Math.min(this.worldLimit, pos.z));

    for (let i = 0; i < this.boxColliders.length; i++) {
      const b = this.boxColliders[i];
      if (b.tag === 'fence' && pos.y >= 0.92) continue;

      const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      const distSq = dx * dx + dz * dz;
      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        if (dist > 1e-4) {
          const push = radius - dist;
          pos.x += (dx / dist) * push;
          pos.z += (dz / dist) * push;
        } else {
          pos.z += radius;
        }
      }
    }
  }

  public findBestHidingBush(
    x: number,
    z: number,
    threatX: number,
    threatZ: number
  ): SimHidingBush | null {
    let best: SimHidingBush | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < this.hidingBushes.length; i++) {
      const hb = this.hidingBushes[i];
      const dSelf = Math.hypot(hb.x - x, hb.z - z);
      if (dSelf > 48) continue;
      const dThreat = Math.hypot(hb.x - threatX, hb.z - threatZ);
      // Prefer nearby bush that is farther away from the chasing Guard/Wolf!
      const score = dSelf - dThreat * 0.45;
      if (score < bestScore) {
        bestScore = score;
        best = hb;
      }
    }
    return best;
  }

  public getRandomFieldEdgeSpawn(): { x: number; z: number } {
    const edges = [
      { x: -74, z: -55 + Math.random() * 110 },
      { x: 74, z: -55 + Math.random() * 110 },
      { x: -55 + Math.random() * 110, z: -74 },
      { x: -55 + Math.random() * 110, z: 74 },
    ];
    return edges[Math.floor(Math.random() * edges.length)];
  }
}
