import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.CanvasTexture;
}

export interface FoliageDetailMaps {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.CanvasTexture;
}

/** Shared GPU uniform updated once per frame to animate subtle night breeze on crops & foliage. */
export const WIND_UNIFORMS = {
  uTime: { value: 0 },
  uStrength: { value: 1.0 },
};

// ---------- Seamless Periodic 2D Value Noise & fBm (Zero Tile Seams!) ----------

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoisePeriodic(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2Periodic(ix, iy, freq, seed);
  const n10 = hash2Periodic(ix + 1, iy, freq, seed);
  const n01 = hash2Periodic(ix, iy + 1, freq, seed);
  const n11 = hash2Periodic(ix + 1, iy + 1, freq, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function fbmPeriodic(
  u: number,
  v: number,
  baseFreq: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoisePeriodic(u, v, freq, seed + o * 97) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** Converts a tileable float heightmap [0..1] into a crisp tangent-space RGB Normal DataTexture via Sobel filter. */
function buildNormalMapFromHeight(
  height: Float32Array,
  size: number,
  strength: number
): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      data[idx] = clampByte((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = clampByte((ny * 0.5 + 0.5) * 255);
      data[idx + 2] = clampByte((nz * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function finalizeColorTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 8
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function finalizeDataCanvasTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 8
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Injects gentle GPU vertex breeze sway onto MeshStandardMaterial (works with regular Mesh & InstancedMesh!).
 * Vertices at y <= 0 remain firmly anchored in the earth; sway grows smoothly with local height y.
 */
export function applyFoliageWindSway(
  material: THREE.MeshStandardMaterial,
  amplitude = 0.085,
  speed = 1.65
): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = WIND_UNIFORMS.uTime;
    shader.uniforms.uWindStrength = WIND_UNIFORMS.uStrength;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uWindTime;
        uniform float uWindStrength;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float windH = clamp(position.y, 0.0, 4.0);
        if (windH > 0.08) {
          vec4 windWorldOrigin = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          #ifdef USE_INSTANCING
            windWorldOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          #endif
          float phase = uWindTime * ${speed.toFixed(2)} + windWorldOrigin.x * 0.21 + windWorldOrigin.z * 0.17 + position.y * 0.55;
          float bend = pow(windH * 0.45, 1.35) * ${amplitude.toFixed(4)} * uWindStrength;
          transformed.x += sin(phase) * bend;
          transformed.z += cos(phase * 0.78 + 1.1) * bend * 0.72;
        }`
      );
  };
  material.customProgramCacheKey = () => `foliage_wind_${amplitude.toFixed(3)}_${speed.toFixed(2)}`;
}

// ---------- Cached Procedural PBR Library ----------

class PBRTextureLibrary {
  private maxAniso = 8;
  private grassSet: PBRTextureSet | null = null;
  private cornSoilSet: PBRTextureSet | null = null;
  private sugarcaneSoilSet: PBRTextureSet | null = null;
  private durianSoilSet: PBRTextureSet | null = null;
  private dirtPathSet: PBRTextureSet | null = null;
  private cobblePadSet: PBRTextureSet | null = null;
  private woodSet: PBRTextureSet | null = null;
  private barkSet: PBRTextureSet | null = null;
  private foliageMaps: FoliageDetailMaps | null = null;
  private softGlowTex: THREE.CanvasTexture | null = null;
  private smokePuffTex: THREE.CanvasTexture | null = null;
  private moonTex: THREE.CanvasTexture | null = null;

  public configureAnisotropy(renderer: THREE.WebGLRenderer): void {
    this.maxAniso = Math.min(16, Math.max(4, renderer.capabilities.getMaxAnisotropy()));
  }

  private createSetFromEvaluator(
    size: number,
    normalStrength: number,
    repeatX: number,
    repeatY: number,
    evaluator: (
      u: number,
      v: number
    ) => { r: number; g: number; b: number; h: number; rough: number }
  ): PBRTextureSet {
    const colorCanvas = document.createElement('canvas');
    colorCanvas.width = size;
    colorCanvas.height = size;
    const colorCtx = colorCanvas.getContext('2d')!;
    const colorImg = colorCtx.createImageData(size, size);

    const roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    const roughCtx = roughCanvas.getContext('2d')!;
    const roughImg = roughCtx.createImageData(size, size);

    const height = new Float32Array(size * size);

    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const res = evaluator(u, v);
        const idx = (y * size + x) * 4;
        colorImg.data[idx] = clampByte(res.r);
        colorImg.data[idx + 1] = clampByte(res.g);
        colorImg.data[idx + 2] = clampByte(res.b);
        colorImg.data[idx + 3] = 255;

        const rv = clampByte(res.rough * 255);
        roughImg.data[idx] = rv;
        roughImg.data[idx + 1] = rv;
        roughImg.data[idx + 2] = rv;
        roughImg.data[idx + 3] = 255;

        height[y * size + x] = res.h;
      }
    }

    colorCtx.putImageData(colorImg, 0, 0);
    roughCtx.putImageData(roughImg, 0, 0);

    const map = finalizeColorTexture(colorCanvas, repeatX, repeatY, this.maxAniso);
    const roughnessMap = finalizeDataCanvasTexture(roughCanvas, repeatX, repeatY, this.maxAniso);
    const normalMap = buildNormalMapFromHeight(height, size, normalStrength);
    normalMap.repeat.set(repeatX, repeatY);
    normalMap.anisotropy = this.maxAniso;

    return { map, normalMap, roughnessMap };
  }

  /** 1. Rich Dewy Countryside Night Grass (for base wilderness ground) */
  public getGrassPBR(repeat = 46): PBRTextureSet {
    if (!this.grassSet) {
      this.grassSet = this.createSetFromEvaluator(256, 2.8, repeat, repeat, (u, v) => {
        const macro = fbmPeriodic(u, v, 4, 4, 11);
        const blades = fbmPeriodic(u, v, 32, 3, 73);
        const micro = valueNoisePeriodic(u, v, 64, 151);
        const dirtPatch = Math.max(0, (0.34 - macro) * 2.5);

        // Rich layered emerald / olive meadow tones with damp soil undertones
        const r = 34 + macro * 28 + blades * 18 + dirtPatch * 32;
        const g = 62 + macro * 42 + blades * 32 - dirtPatch * 14;
        const b = 26 + macro * 18 + micro * 12;

        // Dewy night grass tips have lower roughness so they glisten under moonlight & flashlight!
        const rough = 0.56 + (1 - blades) * 0.28 + dirtPatch * 0.14;
        const h = macro * 0.35 + blades * 0.5 + micro * 0.15;
        return { r, g, b, h, rough: Math.min(0.95, rough) };
      });
    }
    return this.grassSet;
  }

  /** 2. Plowed Corn Field Furrowed Loam Soil */
  public getCornSoilPBR(repeat = 8): PBRTextureSet {
    if (!this.cornSoilSet) {
      this.cornSoilSet = this.createSetFromEvaluator(256, 4.2, repeat, repeat, (u, v) => {
        const wobble = (fbmPeriodic(u, v, 4, 3, 29) - 0.5) * 0.18;
        const furrowPhase = (v * 6 + wobble) * Math.PI * 2;
        const ridge = 0.5 + 0.5 * Math.sin(furrowPhase);
        const clods = fbmPeriodic(u, v, 16, 4, 83);
        const pebbles = valueNoisePeriodic(u, v, 64, 211);

        const shade = 0.62 + ridge * 0.38;
        const pebbleBright = pebbles > 0.87 ? 24 : 0;
        const r = (74 + clods * 42) * shade + pebbleBright;
        const g = (52 + clods * 30) * shade + pebbleBright * 0.88;
        const b = (32 + clods * 18) * shade + pebbleBright * 0.72;

        // Natural earthy loam roughness (matte ridges, slightly damp organic valleys)
        const rough = 0.8 + ridge * 0.12 + clods * 0.06;
        const h = ridge * 0.55 + clods * 0.33 + (pebbles > 0.87 ? 0.12 : 0);
        return { r, g, b, h, rough: Math.min(0.98, rough) };
      });
    }
    return this.cornSoilSet;
  }

  /** 3. Sugarcane Alluvial Wet Clay & Golden Cane Straw Mulch */
  public getSugarcaneSoilPBR(repeat = 8): PBRTextureSet {
    if (!this.sugarcaneSoilSet) {
      this.sugarcaneSoilSet = this.createSetFromEvaluator(256, 3.6, repeat, repeat, (u, v) => {
        const furrow = 0.5 + 0.5 * Math.sin((u * 5 + fbmPeriodic(u, v, 4, 2, 47) * 0.2) * Math.PI * 2);
        const clay = fbmPeriodic(u, v, 12, 4, 107);
        const strawNoise = valueNoisePeriodic(u * 2.5, v * 0.6, 32, 313);
        const isStraw = strawNoise > 0.76 ? (strawNoise - 0.76) * 4.1 : 0;

        let r = (56 + clay * 34) * (0.7 + furrow * 0.3);
        let g = (54 + clay * 32) * (0.7 + furrow * 0.3);
        let b = (34 + clay * 20) * (0.7 + furrow * 0.3);

        // Blend golden-dry fallen sugarcane straw highlights
        r = r * (1 - isStraw * 0.55) + 148 * (isStraw * 0.55);
        g = g * (1 - isStraw * 0.55) + 124 * (isStraw * 0.55);
        b = b * (1 - isStraw * 0.55) + 64 * (isStraw * 0.55);

        // Damp clay trenches reflect moonlight!
        const dampPuddle = furrow < 0.22 && clay < 0.48 ? 0.28 : 0;
        const rough = Math.max(0.24, 0.62 + furrow * 0.24 - dampPuddle + isStraw * 0.2);
        const h = furrow * 0.52 + clay * 0.33 + isStraw * 0.15;
        return { r, g, b, h, rough: Math.min(0.95, rough) };
      });
    }
    return this.sugarcaneSoilSet;
  }

  /** 4. Durian Orchard Mossy Highland Earth & Fallen Leaves */
  public getDurianSoilPBR(repeat = 8): PBRTextureSet {
    if (!this.durianSoilSet) {
      this.durianSoilSet = this.createSetFromEvaluator(256, 3.0, repeat, repeat, (u, v) => {
        const moss = fbmPeriodic(u, v, 4, 4, 61);
        const fine = fbmPeriodic(u, v, 24, 3, 139);
        const leafSpot = valueNoisePeriodic(u, v, 48, 257);

        const mossBlend = Math.max(0, Math.min(1, (moss - 0.36) * 2.2));
        // Reddish-brown orchard soil blending into lush mossy forest carpet
        let r = 68 * (1 - mossBlend) + 34 * mossBlend + fine * 22;
        let g = 49 * (1 - mossBlend) + 66 * mossBlend + fine * 28;
        let b = 33 * (1 - mossBlend) + 28 * mossBlend + fine * 14;

        if (leafSpot > 0.84) {
          r += 26;
          g += 18;
          b += 4;
        }

        const rough = 0.62 + (1 - mossBlend) * 0.2 + fine * 0.12;
        const h = moss * 0.4 + fine * 0.45 + (leafSpot > 0.84 ? 0.12 : 0);
        return { r, g, b, h, rough: Math.min(0.94, rough) };
      });
    }
    return this.durianSoilSet;
  }

  /** 5. Packed Countryside Dirt Trail (for 6m farm corridors between patches) */
  public getDirtPathPBR(repeatX = 1, repeatY = 26): PBRTextureSet {
    if (!this.dirtPathSet) {
      this.dirtPathSet = this.createSetFromEvaluator(256, 3.2, repeatX, repeatY, (u, v) => {
        const grain = fbmPeriodic(u, v, 16, 4, 179);
        const gravel = valueNoisePeriodic(u, v, 64, 293);
        // Subtle twin footpath / wheelbarrow ruts along u
        const edgeFade = Math.abs(u - 0.5) * 2;
        const rut = Math.exp(-Math.pow((Math.abs(u - 0.5) - 0.22) * 8.5, 2));
        const isPebble = gravel > 0.85 ? 1 : 0;

        const r = 92 + grain * 34 - rut * 14 - edgeFade * 16 + isPebble * 28;
        const g = 74 + grain * 28 - rut * 12 - edgeFade * 4 + isPebble * 24;
        const b = 52 + grain * 18 - rut * 10 - edgeFade * 12 + isPebble * 18;
        const rough = 0.68 + grain * 0.2 - rut * 0.12;
        const h = 0.5 + grain * 0.32 - rut * 0.2 + isPebble * 0.16;
        return { r, g, b, h, rough: Math.min(0.95, rough) };
      });
    }
    return this.dirtPathSet;
  }

  /** 6. Hand-Laid Sanctuary Flagstone & Warm Earth (under Buyer Safe Clearing) */
  public getCobblePadPBR(repeat = 3): PBRTextureSet {
    if (!this.cobblePadSet) {
      this.cobblePadSet = this.createSetFromEvaluator(256, 3.8, repeat, repeat, (u, v) => {
        const gx = u * 6;
        const gy = v * 6;
        const cellX = Math.floor(gx);
        const cellY = Math.floor(gy);
        const offset = (cellY % 2) * 0.5;
        const lx = ((gx + offset) % 1 + 1) % 1;
        const ly = gy - cellY;
        const mortarX = Math.min(lx, 1 - lx);
        const mortarY = Math.min(ly, 1 - ly);
        const edge = Math.min(mortarX, mortarY);
        const isStone = edge > 0.065;

        const stoneTint = hash2Periodic(cellX, cellY, 6, 409) * 26;
        const micro = fbmPeriodic(u, v, 24, 3, 419);

        if (isStone) {
          const bevel = Math.min(1, (edge - 0.065) * 14);
          const r = 96 + stoneTint + micro * 22;
          const g = 88 + stoneTint * 0.92 + micro * 20;
          const b = 76 + stoneTint * 0.78 + micro * 16;
          return { r, g, b, h: 0.55 + bevel * 0.3 + micro * 0.15, rough: 0.62 + micro * 0.18 };
        }
        // Mossy warm dirt mortar between stones
        return {
          r: 48 + micro * 20,
          g: 58 + micro * 24,
          b: 36 + micro * 12,
          h: 0.2 + micro * 0.15,
          rough: 0.88,
        };
      });
    }
    return this.cobblePadSet;
  }

  /** 7. Weathered Rustic Farm Wood Grain (fences, gates, crates, lanterns) */
  public getWoodPBR(): PBRTextureSet {
    if (!this.woodSet) {
      this.woodSet = this.createSetFromEvaluator(256, 3.2, 1, 1, (u, v) => {
        const warp = fbmPeriodic(u, v, 4, 3, 503) * 0.25;
        const rings = 0.5 + 0.5 * Math.sin((u * 14 + warp * 8) * Math.PI * 2);
        const fibers = valueNoisePeriodic(u, v, 64, 521) * 0.35 + fbmPeriodic(u, v * 0.25, 16, 3, 541) * 0.65;
        const plankSeam = Math.min(u % 0.25, 0.25 - (u % 0.25)) < 0.008 ? 0.45 : 1.0;

        const base = (0.72 + rings * 0.18 + fibers * 0.14) * plankSeam;
        const r = 196 * base;
        const g = 166 * base;
        const b = 136 * base;
        const rough = 0.72 + (1 - rings) * 0.18;
        const h = (rings * 0.35 + fibers * 0.55) * plankSeam;
        return { r, g, b, h, rough: Math.min(0.95, rough) };
      });
    }
    return this.woodSet;
  }

  /** 8. Deep Furrowed Tropical Tree Bark */
  public getBarkPBR(): PBRTextureSet {
    if (!this.barkSet) {
      this.barkSet = this.createSetFromEvaluator(256, 4.4, 2, 3, (u, v) => {
        const ridge = fbmPeriodic(u * 2.5, v * 0.5, 8, 4, 601);
        const crack = Math.pow(ridge, 1.5);
        const moss = fbmPeriodic(u, v, 4, 3, 619);
        const mossHint = moss > 0.68 ? (moss - 0.68) * 1.6 : 0;

        const r = 112 * crack + 46 * (1 - mossHint);
        const g = 88 * crack + 42 + mossHint * 48;
        const b = 64 * crack + 30;
        return { r, g, b, h: crack, rough: 0.86 - crack * 0.12 };
      });
    }
    return this.barkSet;
  }

  /** 9. Natural Organic Leaf-Cluster Micro-Bump + Matte Botanical Roughness (zero plastic zebra stripes!) */
  public getFoliageDetailMaps(): FoliageDetailMaps {
    if (!this.foliageMaps) {
      const size = 256;
      const height = new Float32Array(size * size);
      const roughCanvas = document.createElement('canvas');
      roughCanvas.width = size;
      roughCanvas.height = size;
      const roughCtx = roughCanvas.getContext('2d')!;
      const roughImg = roughCtx.createImageData(size, size);

      for (let y = 0; y < size; y++) {
        const v = y / size;
        for (let x = 0; x < size; x++) {
          const u = x / size;
          const broad = fbmPeriodic(u, v, 8, 4, 709);
          const fine = fbmPeriodic(u, v, 24, 3, 823);
          const h = broad * 0.58 + fine * 0.42;
          height[y * size + x] = h;

          // Rich matte velvety foliage roughness [0.76..0.95] so bushes NEVER look like wet plastic!
          const rv = clampByte((0.76 + (1 - h) * 0.19) * 255);
          const idx = (y * size + x) * 4;
          roughImg.data[idx] = rv;
          roughImg.data[idx + 1] = rv;
          roughImg.data[idx + 2] = rv;
          roughImg.data[idx + 3] = 255;
        }
      }
      roughCtx.putImageData(roughImg, 0, 0);
      const normalMap = buildNormalMapFromHeight(height, size, 1.35);
      normalMap.repeat.set(2, 2);
      normalMap.anisotropy = this.maxAniso;
      const roughnessMap = finalizeDataCanvasTexture(roughCanvas, 2, 2, this.maxAniso);

      this.foliageMaps = { normalMap, roughnessMap };
    }
    return this.foliageMaps;
  }

  /** 10. Soft Radial Bokeh Glow Sprite Texture (lantern halos, fireflies, muzzle aura) */
  public getSoftGlowTexture(): THREE.CanvasTexture {
    if (!this.softGlowTex) {
      const size = 128;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d')!;
      const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
      grad.addColorStop(0.22, 'rgba(255,248,225,0.78)');
      grad.addColorStop(0.55, 'rgba(255,230,180,0.22)');
      grad.addColorStop(1.0, 'rgba(255,220,160,0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.softGlowTex = tex;
    }
    return this.softGlowTex;
  }

  /** 11. Organic Billowing Volumetric Smoke Puff Sprite Texture */
  public getSmokePuffTexture(): THREE.CanvasTexture {
    if (!this.smokePuffTex) {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d')!;
      const img = ctx.createImageData(size, size);

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = (x / size - 0.5) * 2;
          const dy = (y / size - 0.5) * 2;
          const dist = Math.hypot(dx, dy);
          const n = fbmPeriodic(x / size, y / size, 4, 4, 881);
          const mask = Math.max(0, 1 - dist * (1.05 + (0.5 - n) * 0.45));
          const alpha = Math.pow(mask, 1.55);
          const shade = 165 + n * 75 - dy * 28;

          const idx = (y * size + x) * 4;
          img.data[idx] = clampByte(shade * 0.88);
          img.data[idx + 1] = clampByte(shade * 0.94);
          img.data[idx + 2] = clampByte(shade * 1.04);
          img.data[idx + 3] = clampByte(alpha * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.smokePuffTex = tex;
    }
    return this.smokePuffTex;
  }

  /** 12. High-Detail Procedural Lunar Disc Texture (Full Moon / Blood Moon) */
  public getMoonTexture(): THREE.CanvasTexture {
    if (!this.moonTex) {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d')!;
      const img = ctx.createImageData(size, size);

      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const dx = (x / size - 0.5) * 2;
          const dy = (y / size - 0.5) * 2;
          const r = Math.hypot(dx, dy);
          const idx = (y * size + x) * 4;
          if (r > 1.0) {
            img.data[idx + 3] = 0;
            continue;
          }
          // Subtle spherical limb darkening + lunar maria craters
          const limb = Math.sqrt(Math.max(0, 1 - r * r));
          const maria = fbmPeriodic(x / size, y / size, 4, 4, 947);
          const crater = valueNoisePeriodic(x / size, y / size, 16, 977);
          const edgeAlpha = r > 0.94 ? Math.max(0, (1.0 - r) / 0.06) : 1.0;

          const lum = (0.76 + limb * 0.24) * (0.78 + maria * 0.26 - (crater < 0.24 ? 0.12 : 0));
          img.data[idx] = clampByte(lum * 255);
          img.data[idx + 1] = clampByte(lum * 248);
          img.data[idx + 2] = clampByte(lum * 234);
          img.data[idx + 3] = clampByte(edgeAlpha * 255);
        }
      }
      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.moonTex = tex;
    }
    return this.moonTex;
  }
}

export const PBRTextures = new PBRTextureLibrary();
