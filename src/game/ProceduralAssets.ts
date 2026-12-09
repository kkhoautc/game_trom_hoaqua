import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applyFoliageWindSway, PBRTextures } from './PBRTextures';

export interface HumanoidRig {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  head: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  backpack?: THREE.Group;
  knifeMesh?: THREE.Object3D;
  stickMesh?: THREE.Object3D;
}

export interface NPCRig extends HumanoidRig {
  gun: THREE.Group;
  muzzlePoint: THREE.Object3D;
  alertIcon: THREE.Group;
  stunHalo: THREE.Group;
}

export interface DogRig {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  frontLeftLeg: THREE.Group;
  frontRightLeg: THREE.Group;
  backLeftLeg: THREE.Group;
  backRightLeg: THREE.Group;
  tailPivot: THREE.Group;
  stunHalo: THREE.Group;
}

export interface CornPlantObject {
  group: THREE.Group;
  cobs: THREE.Mesh[];
  setHarvested: (harvested: boolean) => void;
}

export interface SugarcanePlantObject {
  group: THREE.Group;
  upperMesh: THREE.Mesh;
  setHarvested: (harvested: boolean) => void;
}

export interface DurianTreeObject {
  group: THREE.Group;
  fruits: THREE.Mesh[];
  setHarvested: (harvested: boolean) => void;
}

export interface ShopStallObject {
  group: THREE.Group;
  lanternLight: THREE.PointLight;
  signMesh: THREE.Mesh;
}

export interface BuyerNPCObject {
  group: THREE.Group;
  lanternLight: THREE.PointLight;
}

export interface CrossroadsLanternObject {
  group: THREE.Group;
  light: THREE.PointLight;
  halo: THREE.Sprite;
  phase: number;
}

export interface CornGeometrySet {
  staticBody: THREE.BufferGeometry;
  cob: THREE.BufferGeometry;
  cobAnchors: Array<{ pos: THREE.Vector3; rot: THREE.Euler; scale: number }>;
}

export interface SugarcaneGeometrySet {
  stumps: THREE.BufferGeometry;
  upperHarvestable: THREE.BufferGeometry;
}

export interface DurianGeometrySet {
  treeStatic: THREE.BufferGeometry;
  fruit: THREE.BufferGeometry;
  hangingAnchors: Array<{ pos: THREE.Vector3; rot: THREE.Euler; scale: number }>;
  fallenAnchors: Array<{ pos: THREE.Vector3; rot: THREE.Euler; scale: number }>;
}

// ---------- High-Detail PBR Procedural Geometry Utilities ----------

function createPBRMat(
  color: number,
  options: {
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
    side?: THREE.Side;
    transparent?: boolean;
    opacity?: number;
    fog?: boolean;
  } = {}
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: options.roughness ?? 0.68,
    metalness: options.metalness ?? 0.06,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    side: options.side ?? THREE.FrontSide,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
    fog: options.fog ?? true,
    envMapIntensity: 1.0,
  });
}

/**
 * Normalizes a geometry for safe merging while PRESERVING UVs (for PBR normal/roughness maps!)
 * and painting rich subtle vertex ambient-occlusion / height-gradient color variation.
 */
function colorizeGeometry(
  rawGeo: THREE.BufferGeometry,
  hexColor: number,
  transform?: THREE.Matrix4,
  options: {
    topTintHex?: number;
    uvScale?: number;
    flatNormals?: boolean;
  } = {}
): THREE.BufferGeometry {
  const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  rawGeo.dispose();

  if (transform) {
    geo.applyMatrix4(transform);
  }

  // Ensure every merged part has valid UVs so PBR normalMap / roughnessMap / wood grain works cleanly!
  const posAttr = geo.getAttribute('position');
  const count = posAttr.count;
  const uvScale = options.uvScale ?? 0.85;
  if (!geo.getAttribute('uv')) {
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = (posAttr.getX(i) + posAttr.getZ(i)) * uvScale;
      uvs[i * 2 + 1] = posAttr.getY(i) * uvScale;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  } else if (uvScale !== 1.0) {
    const uvAttr = geo.getAttribute('uv');
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, uvAttr.getX(i) * uvScale, uvAttr.getY(i) * uvScale);
    }
    uvAttr.needsUpdate = true;
  }

  if (options.flatNormals) {
    geo.computeVertexNormals();
  } else if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  } else {
    // Recompute normals after non-uniform scaling / transforms
    geo.computeVertexNormals();
  }

  // Compute subtle vertical color variation (gives natural ambient occlusion at roots/bases!)
  let minY = Infinity;
  let maxY = -Infinity;
  if (options.topTintHex !== undefined) {
    for (let i = 0; i < count; i++) {
      const y = posAttr.getY(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const spanY = Math.max(0.001, maxY - minY);

  const colors = new Float32Array(count * 3);
  const cBase = new THREE.Color(hexColor);
  const cTop = options.topTintHex !== undefined ? new THREE.Color(options.topTintHex) : cBase;
  const cTmp = new THREE.Color();

  for (let i = 0; i < count; i++) {
    if (options.topTintHex !== undefined) {
      const t = Math.max(0, Math.min(1, (posAttr.getY(i) - minY) / spanY));
      cTmp.copy(cBase).lerp(cTop, t);
    } else {
      cTmp.copy(cBase);
    }
    colors[i * 3] = cTmp.r;
    colors[i * 3 + 1] = cTmp.g;
    colors[i * 3 + 2] = cTmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function makeTransform(
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1
): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
  return m;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) {
    p.dispose();
  }
  if (!merged) {
    throw new Error('Failed to merge procedural geometries');
  }
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

/**
 * Smooth organic displacement for canopy foliage & river rocks (computes smooth vertex normals!).
 */
function sculptOrganicSphere(
  radius: number,
  detail: number,
  amount: number,
  seed: number
): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n1 = Math.sin(v.x * 3.1 + seed) * Math.cos(v.y * 2.7 - seed * 0.6) * Math.sin(v.z * 3.4 + seed * 1.3);
    const n2 = Math.sin(v.x * 6.8 - v.z * 5.2 + seed * 2.1) * 0.35;
    const scale = 1 + (n1 + n2) * amount;
    pos.setXYZ(i, v.x * scale, v.y * scale, v.z * scale);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a gracefully arching, V-creased botanical leaf ribbon (replaces ugly flat cones!).
 * Extends outward along +Z and arches up then gracefully droops at the tip.
 */
function buildCurvedLeafBlade(
  length: number,
  maxWidth: number,
  archHeight: number,
  droop: number,
  segments = 5
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];

  const getPoint = (t: number, side: -1 | 0 | 1): [number, number, number] => {
    const z = t * length;
    const y = Math.sin(t * Math.PI * 0.78) * archHeight - Math.pow(t, 2.2) * droop;
    // Tapered organic leaf silhouette: narrow stem -> wide mid-blade -> pointed tip
    const widthProfile = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const halfW = maxWidth * 0.5 * widthProfile;
    const x = side * halfW;
    // Subtle V-fold along center midrib for natural specular light catching!
    const midribLift = side === 0 ? -0.015 * widthProfile : 0.016 * widthProfile;
    return [x, y + midribLift, z];
  };

  for (let i = 0; i < segments; i++) {
    const t0 = i / segments;
    const t1 = (i + 1) / segments;
    const l0 = getPoint(t0, -1);
    const c0 = getPoint(t0, 0);
    const r0 = getPoint(t0, 1);
    const l1 = getPoint(t1, -1);
    const c1 = getPoint(t1, 0);
    const r1 = getPoint(t1, 1);

    // Left half quad (2 tris)
    positions.push(...l0, ...c0, ...c1, ...l0, ...c1, ...l1);
    uvs.push(0, t0, 0.5, t0, 0.5, t1, 0, t0, 0.5, t1, 0, t1);

    // Right half quad (2 tris)
    positions.push(...c0, ...r0, ...r1, ...c0, ...r1, ...c1);
    uvs.push(0.5, t0, 1, t0, 1, t1, 0.5, t0, 1, t1, 0.5, t1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function createProceduralSignTexture(
  title: string,
  subtitle: string,
  bgHex: string,
  borderHex: string,
  titleHex: string,
  subtitleHex: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Rich varnished wood signboard background
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, bgHex);
  grad.addColorStop(1, '#120d0a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Fine wood plank lines
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 3;
  for (let y = 32; y < canvas.height; y += 44) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Double ornamental border frame
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);

  // Brass corner rivets
  ctx.fillStyle = borderHex;
  for (const [cx, cy] of [
    [34, 34],
    [canvas.width - 34, 34],
    [34, canvas.height - 34],
    [canvas.width - 34, canvas.height - 34],
  ]) {
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Crisp glowing shadow typography
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = titleHex;
  ctx.font = '900 64px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, canvas.width / 2, subtitle ? 102 : 128);

  if (subtitle) {
    ctx.shadowBlur = 6;
    ctx.fillStyle = subtitleHex;
    ctx.font = 'bold 31px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(subtitle, canvas.width / 2, 178);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

// ---------- Cached High-Detail PBR Procedural Assets Factory ----------

export class ProceduralAssets {
  private static vertexColorMat: THREE.MeshStandardMaterial | null = null;
  private static foliageWindMat: THREE.MeshStandardMaterial | null = null;
  private static fruitMat: THREE.MeshStandardMaterial | null = null;
  private static woodMat: THREE.MeshStandardMaterial | null = null;
  private static weaponMetalMat: THREE.MeshStandardMaterial | null = null;

  private static cornSet: CornGeometrySet | null = null;
  private static sugarcaneSet: SugarcaneGeometrySet | null = null;
  private static durianSet: DurianGeometrySet | null = null;
  private static fenceSegmentGeo: THREE.BufferGeometry | null = null;
  private static fencePostCapGeo: THREE.BufferGeometry | null = null;
  private static rockGeo: THREE.BufferGeometry | null = null;
  private static grassTuftGeo: THREE.BufferGeometry | null = null;
  private static bushGeo: THREE.BufferGeometry | null = null;
  private static largeHidingBushGeo: THREE.BufferGeometry | null = null;

  /** High-detail velvety matte PBR vertex-colored material (natural organic micro-detail, zero plastic sheen!) */
  public static getVertexColorMaterial(): THREE.MeshStandardMaterial {
    if (!this.vertexColorMat) {
      const detail = PBRTextures.getFoliageDetailMaps();
      this.vertexColorMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.88,
        metalness: 0.0,
        normalMap: detail.normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        roughnessMap: detail.roughnessMap,
        envMapIntensity: 0.45,
      });
    }
    return this.vertexColorMat;
  }

  /** Swaying night-breeze velvety PBR foliage material (corn stalks, sugarcane, bushes & grass tufts!) */
  public static getFoliageWindMaterial(): THREE.MeshStandardMaterial {
    if (!this.foliageWindMat) {
      const detail = PBRTextures.getFoliageDetailMaps();
      this.foliageWindMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.86,
        metalness: 0.0,
        normalMap: detail.normalMap,
        normalScale: new THREE.Vector2(0.26, 0.26),
        roughnessMap: detail.roughnessMap,
        side: THREE.DoubleSide,
        envMapIntensity: 0.42,
      });
      applyFoliageWindSway(this.foliageWindMat, 0.075, 1.65);
    }
    return this.foliageWindMat;
  }

  /** Organic PBR fruit material (golden corn cobs & spiky durians!) */
  public static getFruitMaterial(): THREE.MeshStandardMaterial {
    if (!this.fruitMat) {
      const detail = PBRTextures.getFoliageDetailMaps();
      this.fruitMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.56,
        metalness: 0.02,
        normalMap: detail.normalMap,
        normalScale: new THREE.Vector2(0.24, 0.24),
        envMapIntensity: 0.72,
      });
    }
    return this.fruitMat;
  }

  /** Textured weathered farm timber PBR material (fences, gates, lantern posts) */
  public static getWoodMaterial(): THREE.MeshStandardMaterial {
    if (!this.woodMat) {
      const wood = PBRTextures.getWoodPBR();
      this.woodMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: wood.map,
        normalMap: wood.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: wood.roughnessMap,
        roughness: 0.84,
        metalness: 0.05,
        envMapIntensity: 0.85,
      });
    }
    return this.woodMat;
  }

  /** Brushed tactical steel & forged weapon PBR material */
  public static getWeaponMetalMaterial(): THREE.MeshStandardMaterial {
    if (!this.weaponMetalMat) {
      this.weaponMetalMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        metalness: 0.72,
        roughness: 0.28,
        envMapIntensity: 1.45,
      });
    }
    return this.weaponMetalMat;
  }

  // =========================================================================
  // 1. CÂY NGÔ (High-Detail Sculpted Corn Plant + Curved Ribbon Leaves + Plump Golden Cobs)
  // =========================================================================
  public static getCornGeometries(): CornGeometrySet {
    if (this.cornSet) return this.cornSet;

    const staticParts: THREE.BufferGeometry[] = [];

    // Smooth 9-sided segmented main corn stalk with vertical color gradient
    staticParts.push(
      colorizeGeometry(
        new THREE.CylinderGeometry(0.038, 0.078, 2.08, 9, 4),
        0x366923,
        makeTransform(0, 1.04, 0),
        { topTintHex: 0x62a83c }
      )
    );

    // 4 crisp stem nodes (mắt thân ngô)
    for (const ny of [0.42, 0.84, 1.28, 1.68]) {
      staticParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.076, 0.072, 0.052, 9),
          0x78be4b,
          makeTransform(0, ny, 0)
        )
      );
    }

    // 8 gracefully arching curved botanical corn leaf blades spiraling naturally up the stalk!
    const leafSpecs = [
      { y: 0.42, angle: 0.15, len: 1.02, w: 0.17, arch: 0.34, droop: 0.42, c1: 0x2f6920, c2: 0x5ea83a },
      { y: 0.62, angle: 1.75, len: 1.08, w: 0.18, arch: 0.38, droop: 0.44, c1: 0x3b7b27, c2: 0x6cb843 },
      { y: 0.84, angle: 3.1, len: 1.12, w: 0.18, arch: 0.4, droop: 0.46, c1: 0x347024, c2: 0x64b03e },
      { y: 1.05, angle: 4.55, len: 1.08, w: 0.17, arch: 0.38, droop: 0.4, c1: 0x3e8229, c2: 0x73bf48 },
      { y: 1.26, angle: 0.85, len: 1.0, w: 0.16, arch: 0.36, droop: 0.36, c1: 0x42882c, c2: 0x7ac74e },
      { y: 1.46, angle: 2.38, len: 0.92, w: 0.15, arch: 0.34, droop: 0.32, c1: 0x4a9230, c2: 0x82cf54 },
      { y: 1.64, angle: 3.92, len: 0.82, w: 0.14, arch: 0.3, droop: 0.26, c1: 0x539d36, c2: 0x8bd65c },
      { y: 1.82, angle: 5.38, len: 0.72, w: 0.12, arch: 0.28, droop: 0.2, c1: 0x5ba63b, c2: 0x95de64 },
    ];

    for (const lf of leafSpecs) {
      const blade = buildCurvedLeafBlade(lf.len, lf.w, lf.arch, lf.droop, 5);
      staticParts.push(
        colorizeGeometry(
          blade,
          lf.c1,
          makeTransform(0, lf.y, 0, 0, lf.angle, 0),
          { topTintHex: lf.c2 }
        )
      );
    }

    // Feathery multi-sprig golden top corn tassel (cờ ngô)
    staticParts.push(
      colorizeGeometry(
        new THREE.ConeGeometry(0.055, 0.42, 6),
        0xcba14a,
        makeTransform(0, 2.24, 0),
        { topTintHex: 0xefd07e }
      )
    );
    for (let t = 0; t < 4; t++) {
      const a = (t * Math.PI) / 2 + 0.4;
      staticParts.push(
        colorizeGeometry(
          new THREE.ConeGeometry(0.032, 0.28, 5),
          0xdcb55c,
          makeTransform(Math.sin(a) * 0.08, 2.15, Math.cos(a) * 0.08, 0.48, a, 0),
          { topTintHex: 0xf7df94 }
        )
      );
    }

    const staticBody = mergeParts(staticParts);

    // High-Detail Plump Harvestable Corn Cob (10-sided smooth golden ear + silk + 4 peeling husks!)
    const cobParts: THREE.BufferGeometry[] = [];
    cobParts.push(
      colorizeGeometry(
        new THREE.CapsuleGeometry(0.082, 0.28, 5, 10),
        0xe5aa19,
        makeTransform(0, 0.24, 0),
        { topTintHex: 0xffe45e }
      )
    );
    // Wispy golden-brown corn silk crowning the tip
    cobParts.push(
      colorizeGeometry(
        new THREE.ConeGeometry(0.042, 0.16, 6),
        0xa86024,
        makeTransform(0, 0.49, 0),
        { topTintHex: 0xd99b52 }
      )
    );
    // 4 curving bright-green peeling husk bracts cradling the golden cob
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + 0.35;
      const husk = buildCurvedLeafBlade(0.32, 0.12, 0.08, 0.04, 3);
      const m = makeTransform(Math.sin(a) * 0.055, 0.06, Math.cos(a) * 0.055, -1.28, a, 0);
      cobParts.push(colorizeGeometry(husk, 0x4f912d, m, { topTintHex: 0x89d152 }));
    }

    const cob = mergeParts(cobParts);

    const cobAnchors = [
      {
        pos: new THREE.Vector3(0.06, 0.94, 0.03),
        rot: new THREE.Euler(0.18, 0.4, -0.58),
        scale: 1.05,
      },
      {
        pos: new THREE.Vector3(-0.06, 1.28, -0.02),
        rot: new THREE.Euler(-0.15, -0.5, 0.56),
        scale: 0.95,
      },
    ];

    this.cornSet = { staticBody, cob, cobAnchors };
    return this.cornSet;
  }

  public static createCornPlant(cobCount: 1 | 2 = 2): CornPlantObject {
    const set = this.getCornGeometries();
    const mat = this.getFoliageWindMaterial();
    const fruitMat = this.getFruitMaterial();
    const group = new THREE.Group();
    group.name = 'CornPlant';

    const bodyMesh = new THREE.Mesh(set.staticBody, mat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    group.add(bodyMesh);

    const cobs: THREE.Mesh[] = [];
    const count = Math.min(cobCount, set.cobAnchors.length);
    for (let i = 0; i < count; i++) {
      const anchor = set.cobAnchors[i];
      const cobMesh = new THREE.Mesh(set.cob, fruitMat);
      cobMesh.position.copy(anchor.pos);
      cobMesh.rotation.copy(anchor.rot);
      cobMesh.scale.setScalar(anchor.scale);
      cobMesh.castShadow = true;
      cobMesh.receiveShadow = true;
      cobMesh.name = `CornCob_${i}`;
      group.add(cobMesh);
      cobs.push(cobMesh);
    }

    return {
      group,
      cobs,
      setHarvested(harvested: boolean) {
        for (const c of cobs) c.visible = !harvested;
      },
    };
  }

  // =========================================================================
  // 2. CÂY MÍA (Lush 5-Stalk Sugarcane Cluster + Crisp Banded Nodes + Cascading Crown Leaves)
  // =========================================================================
  public static getSugarcaneGeometries(): SugarcaneGeometrySet {
    if (this.sugarcaneSet) return this.sugarcaneSet;

    const stumpParts: THREE.BufferGeometry[] = [];
    const upperParts: THREE.BufferGeometry[] = [];

    const stalks = [
      { x: -0.17, z: -0.12, height: 2.95, tiltX: -0.06, tiltZ: 0.05, color: 0x7dab36, topColor: 0xaad455, nodeColor: 0xd9e58c },
      { x: 0.18, z: -0.08, height: 2.72, tiltX: 0.05, tiltZ: -0.07, color: 0x623666, topColor: 0x8d578e, nodeColor: 0xc295ba },
      { x: -0.03, z: 0.18, height: 2.64, tiltX: 0.07, tiltZ: 0.05, color: 0x91bd3e, topColor: 0xbce364, nodeColor: 0xe6ec9c },
      { x: 0.12, z: 0.13, height: 2.42, tiltX: 0.08, tiltZ: -0.05, color: 0x734572, topColor: 0xa16c9d, nodeColor: 0xd1a8c9 },
      { x: -0.16, z: 0.1, height: 2.54, tiltX: 0.03, tiltZ: 0.08, color: 0x85b33a, topColor: 0xb1db58, nodeColor: 0xdce692 },
    ];

    for (const s of stalks) {
      const stumpH = 0.36;
      stumpParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.056, 0.066, stumpH, 9),
          s.color,
          makeTransform(s.x, stumpH * 0.5, s.z, s.tiltX, 0, s.tiltZ)
        )
      );

      const upperLen = s.height - stumpH;
      const midY = stumpH + upperLen * 0.5;
      const midLeanX = Math.sin(s.tiltZ) * -midY;
      const midLeanZ = Math.sin(s.tiltX) * midY;

      upperParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.04, 0.058, upperLen, 9, 4),
          s.color,
          makeTransform(s.x + midLeanX, midY, s.z + midLeanZ, s.tiltX, 0, s.tiltZ),
          { topTintHex: s.topColor }
        )
      );

      // 5 crisp segmented cane nodes (đốt mía)
      for (let i = 1; i <= 5; i++) {
        const ny = stumpH + (upperLen * i) / 6;
        const leanX = Math.sin(s.tiltZ) * -ny;
        const leanZ = Math.sin(s.tiltX) * ny;
        upperParts.push(
          colorizeGeometry(
            new THREE.TorusGeometry(0.052, 0.014, 5, 9),
            s.nodeColor,
            makeTransform(s.x + leanX, ny, s.z + leanZ, Math.PI / 2 + s.tiltX, 0, s.tiltZ)
          )
        );
      }

      // 5 gracefully arching cascading crown leaves spraying from top of each cane!
      const topX = s.x + Math.sin(s.tiltZ) * -s.height;
      const topY = s.height;
      const topZ = s.z + Math.sin(s.tiltX) * s.height;

      for (let l = 0; l < 5; l++) {
        const angle = (l * Math.PI * 2) / 5 + s.x * 6.5;
        const leafLen = 0.85 + (l % 2) * 0.22;
        const leaf = buildCurvedLeafBlade(leafLen, 0.13, 0.36 + (l % 2) * 0.1, 0.45, 4);
        upperParts.push(
          colorizeGeometry(
            leaf,
            l % 2 === 0 ? 0x3b852a : 0x4f9c34,
            makeTransform(topX, topY - 0.12 - (l % 2) * 0.12, topZ, 0, angle, 0),
            { topTintHex: l % 2 === 0 ? 0x73bf45 : 0x89d152 }
          )
        );
      }
    }

    this.sugarcaneSet = {
      stumps: mergeParts(stumpParts),
      upperHarvestable: mergeParts(upperParts),
    };
    return this.sugarcaneSet;
  }

  public static createSugarcanePlant(): SugarcanePlantObject {
    const set = this.getSugarcaneGeometries();
    const mat = this.getFoliageWindMaterial();
    const group = new THREE.Group();
    group.name = 'SugarcaneCluster';

    const stumpMesh = new THREE.Mesh(set.stumps, this.getVertexColorMaterial());
    stumpMesh.castShadow = true;
    stumpMesh.receiveShadow = true;
    group.add(stumpMesh);

    const upperMesh = new THREE.Mesh(set.upperHarvestable, mat);
    upperMesh.castShadow = true;
    upperMesh.receiveShadow = true;
    upperMesh.name = 'SugarcaneHarvestable';
    group.add(upperMesh);

    return {
      group,
      upperMesh,
      setHarvested(harvested: boolean) {
        upperMesh.visible = !harvested;
      },
    };
  }

  // =========================================================================
  // 3. CÂY SẦU RIÊNG (Majestic Gnarled Tropical Tree + Multi-Tiered Smooth Canopy + 26-Thorn Durians!)
  // =========================================================================
  public static getDurianGeometries(): DurianGeometrySet {
    if (this.durianSet) return this.durianSet;

    const treeParts: THREE.BufferGeometry[] = [];

    // Sculpted 12-sided gnarled trunk (organic bark taper + subtle twist)
    const trunkGeo = new THREE.CylinderGeometry(0.28, 0.5, 4.95, 12, 6);
    const tPos = trunkGeo.getAttribute('position');
    for (let i = 0; i < tPos.count; i++) {
      const y = tPos.getY(i);
      const x = tPos.getX(i);
      const z = tPos.getZ(i);
      const angle = Math.atan2(z, x);
      const flute = 1 + Math.sin(angle * 5 + y * 0.6) * 0.08;
      const swayX = Math.sin(y * 0.55) * 0.08;
      tPos.setXYZ(i, x * flute + swayX, y, z * flute);
    }
    trunkGeo.computeVertexNormals();
    treeParts.push(
      colorizeGeometry(trunkGeo, 0x4c301d, makeTransform(0, 2.475, 0), { topTintHex: 0x6b462d })
    );

    // 6 wide muscular buttress roots gripping the highland earth
    for (let r = 0; r < 6; r++) {
      const a = (r * Math.PI * 2) / 6 + 0.25;
      treeParts.push(
        colorizeGeometry(
          new THREE.ConeGeometry(0.26, 1.32, 7),
          0x3f2616,
          makeTransform(Math.sin(a) * 0.42, 0.45, Math.cos(a) * 0.42, 0.42, a, 0),
          { topTintHex: 0x5c3a23 }
        )
      );
    }

    // 5 sturdy forked upper branches spreading into the lush crown
    const branchSpecs = [
      { angle: 0.35, y: 3.65, len: 1.95, pitch: 0.74 },
      { angle: 1.65, y: 3.88, len: 1.78, pitch: 0.78 },
      { angle: 2.95, y: 3.62, len: 1.9, pitch: 0.7 },
      { angle: 4.2, y: 3.98, len: 1.72, pitch: 0.72 },
      { angle: 5.4, y: 3.78, len: 1.82, pitch: 0.68 },
    ];
    for (const b of branchSpecs) {
      const m = new THREE.Matrix4()
        .makeTranslation(0, b.y, 0)
        .multiply(new THREE.Matrix4().makeRotationY(b.angle))
        .multiply(new THREE.Matrix4().makeRotationX(b.pitch))
        .multiply(new THREE.Matrix4().makeTranslation(0, b.len * 0.5, 0));
      treeParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.1, 0.19, b.len, 8),
          0x4d311e,
          m,
          { topTintHex: 0x69452c }
        )
      );
    }

    // 8 lush smoothly-sculpted organic botanical canopy domes (detail=2 -> zero ugly triangle rocks!)
    const canopyClusters = [
      { x: 0, y: 5.95, z: 0, r: 2.25, sx: 1.18, sy: 0.82, sz: 1.15, c1: 0x16381b, c2: 0x357238, seed: 11 },
      { x: 1.55, y: 5.25, z: 0.65, r: 1.58, sx: 1.12, sy: 0.82, sz: 1.08, c1: 0x1c4521, c2: 0x3f8240, seed: 23 },
      { x: -1.5, y: 5.32, z: 0.72, r: 1.62, sx: 1.1, sy: 0.84, sz: 1.06, c1: 0x143318, c2: 0x306a33, seed: 37 },
      { x: 0.15, y: 5.22, z: -1.55, r: 1.72, sx: 1.15, sy: 0.85, sz: 1.1, c1: 0x1a401f, c2: 0x3b793b, seed: 51 },
      { x: -1.15, y: 5.45, z: -1.1, r: 1.44, sx: 1.08, sy: 0.82, sz: 1.08, c1: 0x183c1c, c2: 0x377438, seed: 67 },
      { x: 1.25, y: 5.5, z: -1.05, r: 1.42, sx: 1.06, sy: 0.84, sz: 1.06, c1: 0x1d4722, c2: 0x418542, seed: 79 },
      { x: 0.12, y: 6.95, z: 0.1, r: 1.56, sx: 1.14, sy: 0.74, sz: 1.14, c1: 0x225226, c2: 0x4c9649, seed: 89 },
      { x: -0.35, y: 5.15, z: 1.58, r: 1.5, sx: 1.1, sy: 0.8, sz: 1.06, c1: 0x1a421e, c2: 0x3e803f, seed: 103 },
    ];
    for (const c of canopyClusters) {
      const geo = sculptOrganicSphere(c.r, 2, 0.15, c.seed);
      treeParts.push(
        colorizeGeometry(
          geo,
          c.c1,
          makeTransform(c.x, c.y, c.z, 0, c.seed * 0.5, 0, c.sx, c.sy, c.sz),
          { topTintHex: c.c2 }
        )
      );
    }

    const treeStatic = mergeParts(treeParts);

    // High-Detail Spiky Durian Fruit: Ribbed oval body + 26 sharp Fibonacci thorns + curved woody stem!
    const fruitParts: THREE.BufferGeometry[] = [];
    const baseBody = new THREE.IcosahedronGeometry(0.285, 1);
    fruitParts.push(
      colorizeGeometry(baseBody, 0x7b9626, makeTransform(0, 0, 0, 0, 0, 0, 0.92, 1.18, 0.92), {
        topTintHex: 0xb2cc3f,
      })
    );

    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const thornCount = 26;
    const upVec = new THREE.Vector3(0, 1, 0);
    const dirVec = new THREE.Vector3();
    const quat = new THREE.Quaternion();

    for (let i = 0; i < thornCount; i++) {
      const y = 1 - (i / (thornCount - 1)) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      dirVec.set(Math.cos(theta) * radiusAtY, y, Math.sin(theta) * radiusAtY).normalize();
      quat.setFromUnitVectors(upVec, dirVec);

      const pos = new THREE.Vector3(dirVec.x * 0.245, dirVec.y * 0.315, dirVec.z * 0.245);
      const m = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1));
      fruitParts.push(
        colorizeGeometry(
          new THREE.ConeGeometry(0.068, 0.145, 4),
          i % 2 === 0 ? 0xa5bf36 : 0x7a9625,
          m,
          { topTintHex: 0xd9e864 }
        )
      );
    }

    // Sturdy woody stem
    fruitParts.push(
      colorizeGeometry(
        new THREE.CylinderGeometry(0.026, 0.038, 0.36, 7),
        0x54361d,
        makeTransform(0, 0.44, 0)
      )
    );

    const fruit = mergeParts(fruitParts);

    const hangingAnchors = [
      { pos: new THREE.Vector3(0.95, 3.65, 0.85), rot: new THREE.Euler(0.08, 0.4, 0.05), scale: 1.08 },
      { pos: new THREE.Vector3(-1.05, 3.55, 0.55), rot: new THREE.Euler(-0.06, 1.5, -0.07), scale: 1.02 },
      { pos: new THREE.Vector3(0.25, 3.72, -1.15), rot: new THREE.Euler(0.05, 2.7, 0.08), scale: 1.05 },
    ];

    const fallenAnchors = [
      { pos: new THREE.Vector3(1.15, 0.28, -0.78), rot: new THREE.Euler(1.22, 0.7, 0.35), scale: 0.98 },
    ];

    this.durianSet = { treeStatic, fruit, hangingAnchors, fallenAnchors };
    return this.durianSet;
  }

  public static createDurianTree(): DurianTreeObject {
    const set = this.getDurianGeometries();
    const mat = this.getVertexColorMaterial();
    const fruitMat = this.getFruitMaterial();
    const group = new THREE.Group();
    group.name = 'DurianTree';

    const treeMesh = new THREE.Mesh(set.treeStatic, mat);
    treeMesh.castShadow = true;
    treeMesh.receiveShadow = true;
    group.add(treeMesh);

    const fruits: THREE.Mesh[] = [];
    const allAnchors = [...set.hangingAnchors, ...set.fallenAnchors];
    allAnchors.forEach((anchor, i) => {
      const f = new THREE.Mesh(set.fruit, fruitMat);
      f.position.copy(anchor.pos);
      f.rotation.copy(anchor.rot);
      f.scale.setScalar(anchor.scale);
      f.castShadow = true;
      f.receiveShadow = true;
      f.name = `DurianFruit_${i}`;
      group.add(f);
      fruits.push(f);
    });

    return {
      group,
      fruits,
      setHarvested(harvested: boolean) {
        for (const f of fruits) f.visible = !harvested;
      },
    };
  }

  // =========================================================================
  // 4. HÀNG RÀO GỖ (Detailed Weathered Timber Farm Fence: 3m span, 1.2m tall, PBR Wood Grain!)
  // =========================================================================
  public static getFenceSegmentGeometry(): THREE.BufferGeometry {
    if (this.fenceSegmentGeo) return this.fenceSegmentGeo;

    const parts: THREE.BufferGeometry[] = [];
    // Sturdy vertical timber post with stone footing & beveled pyramid cap
    parts.push(
      colorizeGeometry(new THREE.BoxGeometry(0.24, 0.16, 0.24), 0x707278, makeTransform(-1.5, 0.08, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.19, 1.1, 0.19), 0x8f6642, makeTransform(-1.5, 0.58, 0), {
        topTintHex: 0xb5885e,
      }),
      colorizeGeometry(
        new THREE.ConeGeometry(0.145, 0.11, 4),
        0x704d2e,
        makeTransform(-1.5, 1.18, 0, 0, Math.PI / 4, 0)
      ),
      // Upper & Lower weathered timber horizontal planks
      colorizeGeometry(new THREE.BoxGeometry(3.04, 0.14, 0.085), 0xa87c52, makeTransform(0, 0.94, 0.03), {
        topTintHex: 0xc29669,
      }),
      colorizeGeometry(new THREE.BoxGeometry(3.04, 0.14, 0.085), 0x996e46, makeTransform(0, 0.45, -0.02), {
        topTintHex: 0xb5885c,
      }),
      // Center vertical support picket + subtle diagonal rustic farm brace
      colorizeGeometry(new THREE.BoxGeometry(0.11, 0.88, 0.065), 0x855d3a, makeTransform(0, 0.58, 0.05)),
      colorizeGeometry(
        new THREE.BoxGeometry(1.38, 0.075, 0.045),
        0x7d5635,
        makeTransform(-0.74, 0.7, -0.045, 0, 0, 0.34)
      ),
      // Forged iron strap brackets at rail joints
      colorizeGeometry(new THREE.BoxGeometry(0.22, 0.05, 0.11), 0x3b424d, makeTransform(-1.46, 0.94, 0.03)),
      colorizeGeometry(new THREE.BoxGeometry(0.22, 0.05, 0.11), 0x3b424d, makeTransform(-1.46, 0.45, -0.02))
    );

    this.fenceSegmentGeo = mergeParts(parts);
    return this.fenceSegmentGeo;
  }

  public static getFencePostGeometry(): THREE.BufferGeometry {
    if (this.fencePostCapGeo) return this.fencePostCapGeo;
    const parts: THREE.BufferGeometry[] = [
      colorizeGeometry(new THREE.BoxGeometry(0.26, 0.16, 0.26), 0x707278, makeTransform(0, 0.08, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.21, 1.12, 0.21), 0x8a613d, makeTransform(0, 0.58, 0), {
        topTintHex: 0xb08258,
      }),
      colorizeGeometry(
        new THREE.ConeGeometry(0.16, 0.12, 4),
        0x6b472a,
        makeTransform(0, 1.2, 0, 0, Math.PI / 4, 0)
      ),
    ];
    this.fencePostCapGeo = mergeParts(parts);
    return this.fencePostCapGeo;
  }

  public static createFenceSegment(): THREE.Mesh {
    const mesh = new THREE.Mesh(this.getFenceSegmentGeometry(), this.getWoodMaterial());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'FenceSegment';
    return mesh;
  }

  // =========================================================================
  // 4b. ĐÈN ĐƯỜNG NGÃ TƯ TRANG TRẠI (Atmospheric Warm Amber Crossroads Lantern Post!)
  // =========================================================================
  public static createCrossroadsLanternPost(phase = 0): CrossroadsLanternObject {
    const group = new THREE.Group();
    group.name = 'CrossroadsLanternPost';

    const woodParts: THREE.BufferGeometry[] = [
      // Stone base pedestal
      colorizeGeometry(new THREE.CylinderGeometry(0.28, 0.36, 0.42, 8), 0x6b7078, makeTransform(0, 0.21, 0)),
      // Tall sturdy rustic timber lamp post (3.6m tall)
      colorizeGeometry(new THREE.CylinderGeometry(0.1, 0.14, 3.55, 8), 0x7a5434, makeTransform(0, 1.98, 0), {
        topTintHex: 0x996d47,
      }),
      // Extending horizontal lantern arm + diagonal wooden bracket
      colorizeGeometry(new THREE.BoxGeometry(1.05, 0.12, 0.12), 0x875d3b, makeTransform(0.42, 3.58, 0)),
      colorizeGeometry(
        new THREE.BoxGeometry(0.76, 0.09, 0.09),
        0x734e30,
        makeTransform(0.32, 3.24, 0, 0, 0, 0.78)
      ),
      // Decorative post top finial
      colorizeGeometry(new THREE.ConeGeometry(0.15, 0.22, 6), 0x454d59, makeTransform(0, 3.86, 0)),
    ];
    const postMesh = new THREE.Mesh(mergeParts(woodParts), this.getWoodMaterial());
    postMesh.castShadow = true;
    postMesh.receiveShadow = true;
    group.add(postMesh);

    // Forged iron lantern cage & peaked cap
    const metalParts: THREE.BufferGeometry[] = [
      colorizeGeometry(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 6), 0x2a313b, makeTransform(0.84, 3.38, 0)),
      colorizeGeometry(new THREE.ConeGeometry(0.26, 0.18, 8), 0x28303b, makeTransform(0.84, 3.2, 0)),
      colorizeGeometry(new THREE.CylinderGeometry(0.15, 0.12, 0.06, 8), 0x28303b, makeTransform(0.84, 2.8, 0)),
    ];
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      metalParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.012, 0.012, 0.34, 5),
          0x28303b,
          makeTransform(0.84 + Math.cos(a) * 0.13, 2.98, Math.sin(a) * 0.13)
        )
      );
    }
    const cageMesh = new THREE.Mesh(mergeParts(metalParts), this.getWeaponMetalMaterial());
    cageMesh.castShadow = true;
    group.add(cageMesh);

    // Glowing warm amber lantern glass core (HDR emissive > 1.0 -> triggers gorgeous UnrealBloom halo!)
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xffefba,
      emissive: 0xffa629,
      emissiveIntensity: 3.8,
      roughness: 0.15,
      metalness: 0.0,
    });
    const glassMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.095, 0.28, 10), glassMat);
    glassMesh.position.set(0.84, 2.98, 0);
    group.add(glassMesh);

    // Soft additive atmospheric lantern mist aura sprite (raycast disabled so camera never clips halo!)
    const haloMat = new THREE.SpriteMaterial({
      map: PBRTextures.getSoftGlowTexture(),
      color: 0xffb84d,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(0.84, 2.98, 0);
    halo.scale.set(2.2, 2.2, 1);
    halo.raycast = () => {};
    group.add(halo);

    // Warm golden PointLight illuminating the surrounding crossroads without blowing out foliage!
    const light = new THREE.PointLight(0xffaa3b, 12.5, 16, 1.65);
    light.position.set(0.84, 2.86, 0);
    group.add(light);

    return { group, light, halo, phase };
  }

  // =========================================================================
  // 5. CỔNG KHU VỰC (Zone Wooden Archway + Directional Signboard)
  // =========================================================================
  public static createZoneGateArch(
    title: string,
    subtitle: string,
    accentHex: string
  ): THREE.Group {
    const group = new THREE.Group();
    group.name = `GateArch_${title}`;

    const staticParts: THREE.BufferGeometry[] = [];
    for (const sx of [-3.0, 3.0]) {
      staticParts.push(
        colorizeGeometry(new THREE.BoxGeometry(0.34, 4.75, 0.34), 0x805736, makeTransform(sx, 2.375, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.5, 0.4, 0.5), 0x6f737a, makeTransform(sx, 0.2, 0))
      );
    }
    staticParts.push(
      colorizeGeometry(new THREE.BoxGeometry(6.8, 0.3, 0.36), 0x946741, makeTransform(0, 4.68, 0)),
      colorizeGeometry(new THREE.BoxGeometry(4.3, 0.14, 0.85), 0x36647a, makeTransform(0, 5.82, 0))
    );

    const frameMesh = new THREE.Mesh(mergeParts(staticParts), this.getWoodMaterial());
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    group.add(frameMesh);

    const woodDark = createPBRMat(0x5d3d24, { roughness: 0.88 });
    const signTex = createProceduralSignTexture(
      title,
      subtitle,
      '#2a1f1b',
      accentHex,
      '#fff5dc',
      accentHex
    );
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.62,
      metalness: 0.05,
    });
    const signBoard = new THREE.Mesh(
      new THREE.BoxGeometry(3.7, 1.15, 0.16),
      [woodDark, woodDark, woodDark, woodDark, signMat, signMat]
    );
    signBoard.position.set(0, 5.18, 0);
    signBoard.castShadow = true;
    group.add(signBoard);

    return group;
  }

  // =========================================================================
  // 6. QUẦY SHOP & VÒNG TRÒN SAFE ZONE
  // =========================================================================
  public static createShopStall(): ShopStallObject {
    const group = new THREE.Group();
    group.name = 'ShopStall';

    const staticParts: THREE.BufferGeometry[] = [];
    staticParts.push(
      colorizeGeometry(new THREE.BoxGeometry(6.8, 0.24, 4.6), 0x7a5132, makeTransform(0, 0.12, 0)),
      colorizeGeometry(new THREE.BoxGeometry(3.2, 0.14, 0.6), 0xb88456, makeTransform(0, 0.07, 2.55)),
      colorizeGeometry(new THREE.BoxGeometry(6.2, 2.7, 0.22), 0xe6cfa8, makeTransform(0, 1.55, -1.95))
    );
    for (const sx of [-3.0, 3.0]) {
      staticParts.push(
        colorizeGeometry(new THREE.BoxGeometry(0.22, 2.7, 3.5), 0xe6cfa8, makeTransform(sx, 1.55, -0.3))
      );
    }

    const pillarCoords = [
      [-3.1, -2.0, 2.9],
      [3.1, -2.0, 2.9],
      [-3.1, 1.85, 3.45],
      [3.1, 1.85, 3.45],
    ];
    for (const [px, pz, ph] of pillarCoords) {
      staticParts.push(
        colorizeGeometry(
          new THREE.BoxGeometry(0.26, ph, 0.26),
          0x6b4528,
          makeTransform(px, 0.24 + ph * 0.5, pz)
        )
      );
    }

    staticParts.push(
      colorizeGeometry(new THREE.BoxGeometry(5.8, 1.08, 0.9), 0x8f623d, makeTransform(0, 0.78, 1.45)),
      colorizeGeometry(new THREE.BoxGeometry(6.1, 0.14, 1.15), 0xb88557, makeTransform(0, 1.36, 1.48)),
      colorizeGeometry(new THREE.BoxGeometry(0.42, 0.36, 0.34), 0xd43b31, makeTransform(0.2, 1.61, 1.48)),
      colorizeGeometry(
        new THREE.CylinderGeometry(0.14, 0.14, 0.05, 12),
        0xfff5db,
        makeTransform(0.2, 1.63, 1.66, Math.PI / 2, 0, 0)
      ),
      colorizeGeometry(
        new THREE.CylinderGeometry(0.26, 0.18, 0.09, 10),
        0xc4cbd4,
        makeTransform(0.2, 1.85, 1.48)
      )
    );

    const roofPivot = new THREE.Matrix4()
      .makeTranslation(0, 3.45, -0.05)
      .multiply(new THREE.Matrix4().makeRotationX(-0.16));
    const stripCount = 15;
    const roofWidth = 7.8;
    const stripWidth = roofWidth / stripCount;
    for (let i = 0; i < stripCount; i++) {
      const x = -roofWidth * 0.5 + stripWidth * (i + 0.5);
      const localM = new THREE.Matrix4().makeTranslation(x, i % 2 === 0 ? 0.04 : 0, 0);
      staticParts.push(
        colorizeGeometry(
          new THREE.BoxGeometry(stripWidth * 0.92, i % 2 === 0 ? 0.16 : 0.1, 5.4),
          i % 2 === 0 ? 0x2e6c8a : 0x3b80a1,
          roofPivot.clone().multiply(localM)
        )
      );
    }

    staticParts.push(
      colorizeGeometry(new THREE.CylinderGeometry(0.022, 0.022, 0.52, 6), 0x362417, makeTransform(0, 3.36, 2.15)),
      colorizeGeometry(new THREE.ConeGeometry(0.32, 0.16, 10), 0x2a333c, makeTransform(0, 3.12, 2.15)),
      colorizeGeometry(new THREE.BoxGeometry(1.15, 0.56, 0.85), 0x9c6e44, makeTransform(-2.2, 0.52, 2.38)),
      colorizeGeometry(new THREE.BoxGeometry(1.15, 0.56, 0.85), 0x9c6e44, makeTransform(2.2, 0.52, 2.38))
    );

    const cornGeo = this.getCornGeometries().cob;
    for (let i = 0; i < 4; i++) {
      const cobClone = cornGeo.clone();
      cobClone.applyMatrix4(
        makeTransform(-2.5 + i * 0.2, 0.82, 2.34 + (i % 2) * 0.14, 1.2, i * 0.6, 0.4, 0.95, 0.95, 0.95)
      );
      staticParts.push(cobClone);
    }

    const durianGeo = this.getDurianGeometries().fruit;
    for (let i = 0; i < 2; i++) {
      const durClone = durianGeo.clone();
      durClone.applyMatrix4(
        makeTransform(1.94 + i * 0.52, 0.96, 2.38, 0.3, i * 1.4, 0.25, 0.82, 0.82, 0.82)
      );
      staticParts.push(durClone);
    }

    const shopBodyMesh = new THREE.Mesh(mergeParts(staticParts), this.getWoodMaterial());
    shopBodyMesh.castShadow = true;
    shopBodyMesh.receiveShadow = true;
    group.add(shopBodyMesh);

    const woodDark = createPBRMat(0x52341e, { roughness: 0.9 });
    const signTex = createProceduralSignTexture(
      'QUẦY THU MUA',
      'BÁN NÔNG SẢN & NÂNG CẤP',
      '#1e2b2e',
      '#e5b84b',
      '#ffe885',
      '#f7d58b'
    );
    const signFaceMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.55,
      metalness: 0.05,
    });
    const signMesh = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 1.45, 0.24),
      [woodDark, woodDark, woodDark, woodDark, signFaceMat, woodDark]
    );
    signMesh.position.set(0, 4.32, 2.02);
    signMesh.castShadow = true;
    signMesh.receiveShadow = true;
    group.add(signMesh);

    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xffe999,
      emissive: 0xffb833,
      emissiveIntensity: 4.2,
      roughness: 0.15,
      fog: false,
    });
    const bulbMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), bulbMat);
    bulbMesh.position.set(0, 2.96, 2.15);
    group.add(bulbMesh);

    const lanternLight = new THREE.PointLight(0xffb845, 28, 12, 1.65);
    lanternLight.position.set(0, 2.86, 2.18);
    group.add(lanternLight);

    return { group, lanternLight, signMesh };
  }

  // =========================================================================
  // 7. NHÂN VẬT NGƯỜI CHƠI (Fallback Stylized PBR Humanoid Rig)
  // =========================================================================
  public static createPlayerModel(): HumanoidRig {
    const group = new THREE.Group();
    group.name = 'PlayerCharacter';

    const bodyPivot = new THREE.Group();
    group.add(bodyPivot);

    const skinMat = createPBRMat(0xf2c199, { roughness: 0.72 });
    const shirtMat = createPBRMat(0x2c3e55, { roughness: 0.8 });
    const vestMat = createPBRMat(0x1f2a3a, { roughness: 0.84 });
    const scarfMat = createPBRMat(0xd9483b, { roughness: 0.76 });
    const pantsMat = createPBRMat(0x363a47, { roughness: 0.86 });
    const bootMat = createPBRMat(0x3d281c, { roughness: 0.65 });
    const hatMat = createPBRMat(0x232d3f, { roughness: 0.78 });
    const hatBandMat = createPBRMat(0xf2be42, { roughness: 0.45, metalness: 0.35 });
    const bagMat = createPBRMat(0x8c633b, { roughness: 0.85 });
    const bagTrimMat = createPBRMat(0x5c3e23, { roughness: 0.82 });
    const eyeMat = createPBRMat(0x16181f, { roughness: 0.2 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.66, 0.32), vestMat);
    torso.position.y = 1.07;
    torso.castShadow = true;
    torso.receiveShadow = true;
    bodyPivot.add(torso);

    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.34), bagTrimMat);
    belt.position.y = 0.78;
    bodyPivot.add(belt);

    const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.36), scarfMat);
    scarf.position.y = 1.42;
    scarf.castShadow = true;
    bodyPivot.add(scarf);

    const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, 0.06), scarfMat);
    scarfTail.position.set(0.12, 1.32, -0.2);
    scarfTail.rotation.x = 0.22;
    bodyPivot.add(scarfTail);

    const backpack = new THREE.Group();
    backpack.position.set(0, 1.08, -0.27);
    const bagMain = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.52, 0.24), bagMat);
    bagMain.castShadow = true;
    bagMain.receiveShadow = true;
    backpack.add(bagMain);

    const bagFlap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.26), bagTrimMat);
    bagFlap.position.set(0, 0.22, -0.01);
    bagFlap.castShadow = true;
    backpack.add(bagFlap);

    const bagPocket = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.08), bagTrimMat);
    bagPocket.position.set(0, -0.1, -0.14);
    backpack.add(bagPocket);
    bodyPivot.add(backpack);

    const head = new THREE.Group();
    head.position.set(0, 1.66, 0);

    const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), skinMat);
    headBox.castShadow = true;
    headBox.receiveShadow = true;
    head.add(headBox);

    for (const ex of [-0.09, 0.09]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.04), eyeMat);
      eye.position.set(ex, 0.03, 0.2);
      head.add(eye);
    }

    const hatCrown = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.16, 0.44), hatMat);
    hatCrown.position.y = 0.22;
    hatCrown.castShadow = true;
    head.add(hatCrown);

    const hatBand = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 0.45), hatBandMat);
    hatBand.position.y = 0.14;
    head.add(hatBand);

    const hatVisor = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.045, 0.2), hatMat);
    hatVisor.position.set(0, 0.13, 0.28);
    hatVisor.castShadow = true;
    head.add(hatVisor);

    bodyPivot.add(head);

    const makeArm = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.37, 1.35, 0);

      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.18), shirtMat);
      upper.position.y = -0.2;
      upper.castShadow = true;
      pivot.add(upper);

      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.16), skinMat);
      hand.position.y = -0.48;
      hand.castShadow = true;
      pivot.add(hand);

      return pivot;
    };

    const leftArmPivot = makeArm(-1);
    const rightArmPivot = makeArm(1);

    const wMat = this.getWeaponMetalMaterial();
    const knifeMesh = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.CylinderGeometry(0.038, 0.042, 0.22, 8), 0x5c371d, makeTransform(0, -0.52, 0.08, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.12, 0.045, 0.14), 0xd4a34c, makeTransform(0, -0.52, 0.2)),
        colorizeGeometry(new THREE.BoxGeometry(0.032, 0.13, 0.62), 0xd8e2ed, makeTransform(0, -0.5, 0.52)),
        colorizeGeometry(new THREE.ConeGeometry(0.075, 0.22, 6), 0xf1f5f9, makeTransform(0, -0.49, 0.9, Math.PI / 2, 0, 0, 0.45, 1, 1)),
      ]),
      wMat
    );
    knifeMesh.castShadow = true;
    knifeMesh.visible = false;
    rightArmPivot.add(knifeMesh);

    const stickMesh = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(
          new THREE.CylinderGeometry(0.032, 0.038, 1.75, 10),
          0x9c723f,
          makeTransform(0, -0.5, 0.68, Math.PI / 2, 0, 0)
        ),
        colorizeGeometry(
          new THREE.CylinderGeometry(0.044, 0.044, 0.26, 10),
          0x3d2a1d,
          makeTransform(0, -0.5, 0.05, Math.PI / 2, 0, 0)
        ),
        colorizeGeometry(new THREE.BoxGeometry(0.045, 0.055, 0.24), 0xc4d0de, makeTransform(0, -0.48, 1.62)),
        colorizeGeometry(new THREE.BoxGeometry(0.045, 0.22, 0.055), 0xc4d0de, makeTransform(0, -0.58, 1.72)),
      ]),
      wMat
    );
    stickMesh.castShadow = true;
    stickMesh.visible = false;
    rightArmPivot.add(stickMesh);

    bodyPivot.add(leftArmPivot, rightArmPivot);

    const makeLeg = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.15, 0.74, 0);

      const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.52, 0.22), pantsMat);
      thigh.position.y = -0.26;
      thigh.castShadow = true;
      thigh.receiveShadow = true;
      pivot.add(thigh);

      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.28), bootMat);
      boot.position.set(0, -0.63, 0.03);
      boot.castShadow = true;
      pivot.add(boot);

      return pivot;
    };

    const leftLegPivot = makeLeg(-1);
    const rightLegPivot = makeLeg(1);
    bodyPivot.add(leftLegPivot, rightLegPivot);

    return {
      group,
      bodyPivot,
      head,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      backpack,
      knifeMesh,
      stickMesh,
    };
  }

  // =========================================================================
  // 8. NPC CHỦ RUỘNG ÁO VÀNG & TUẦN TRA ÁO XANH (Fallback PBR Rig + Glowing Alert/Stun)
  // =========================================================================
  private static npcGeoCache: Partial<
    Record<
      'farmer_yellow' | 'patrol_blue',
      {
        torso: THREE.BufferGeometry;
        head: THREE.BufferGeometry;
        leftArm: THREE.BufferGeometry;
        rightArmGun: THREE.BufferGeometry;
        leg: THREE.BufferGeometry;
      }
    >
  > = {};
  private static npcAlertGeo: THREE.BufferGeometry | null = null;
  private static npcAlertMat: THREE.MeshStandardMaterial | null = null;
  private static npcStunGeo: THREE.BufferGeometry | null = null;
  private static npcStunMat: THREE.MeshStandardMaterial | null = null;

  public static createNPCModel(
    variant: 'farmer_yellow' | 'patrol_blue' = 'farmer_yellow'
  ): NPCRig {
    const group = new THREE.Group();
    group.name = `NPC_${variant}`;

    const bodyPivot = new THREE.Group();
    group.add(bodyPivot);

    const vMat = this.getVertexColorMaterial();

    let cached = this.npcGeoCache[variant];
    if (!cached) {
      const isBlue = variant === 'patrol_blue';
      const uniformHex = isBlue ? 0x2563eb : 0xeab308;
      const pantsHex = isBlue ? 0x1e293b : 0x4b3b2b;

      const torsoParts: THREE.BufferGeometry[] = [
        colorizeGeometry(new THREE.BoxGeometry(0.56, 0.68, 0.34), uniformHex, makeTransform(0, 1.08, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.58, 0.09, 0.36), isBlue ? 0x111827 : 0x3b2a1e, makeTransform(0, 0.78, 0)),
      ];
      if (isBlue) {
        torsoParts.push(
          colorizeGeometry(new THREE.BoxGeometry(0.18, 0.05, 0.36), 0x60a5fa, makeTransform(-0.2, 1.43, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.18, 0.05, 0.36), 0x60a5fa, makeTransform(0.2, 1.43, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.11, 0.11, 0.04), 0xbae6fd, makeTransform(0.13, 1.2, 0.18))
        );
      } else {
        torsoParts.push(
          colorizeGeometry(new THREE.BoxGeometry(0.32, 0.12, 0.36), 0xca8a04, makeTransform(0, 1.38, 0))
        );
      }

      const headParts: THREE.BufferGeometry[] = [
        colorizeGeometry(new THREE.BoxGeometry(0.4, 0.4, 0.4), 0xe8b78c),
        colorizeGeometry(new THREE.BoxGeometry(0.06, 0.06, 0.04), 0x16161c, makeTransform(-0.09, 0.03, 0.2)),
        colorizeGeometry(new THREE.BoxGeometry(0.06, 0.06, 0.04), 0x16161c, makeTransform(0.09, 0.03, 0.2)),
      ];
      if (!isBlue) {
        headParts.push(
          colorizeGeometry(new THREE.ConeGeometry(0.54, 0.32, 12), 0xe6c87a, makeTransform(0, 0.3, 0))
        );
      } else {
        headParts.push(
          colorizeGeometry(new THREE.CylinderGeometry(0.24, 0.26, 0.16, 10), 0x1d4ed8, makeTransform(0, 0.24, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.36, 0.04, 0.18), 0x0f172a, makeTransform(0, 0.17, 0.24)),
          colorizeGeometry(new THREE.BoxGeometry(0.08, 0.07, 0.04), 0x93c5fd, makeTransform(0, 0.25, 0.25))
        );
      }

      cached = {
        torso: mergeParts(torsoParts),
        head: mergeParts(headParts),
        leftArm: mergeParts([
          colorizeGeometry(new THREE.BoxGeometry(0.18, 0.42, 0.18), uniformHex, makeTransform(0, -0.2, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.16, 0.16, 0.16), 0xe8b78c, makeTransform(0, -0.47, 0)),
        ]),
        rightArmGun: mergeParts([
          colorizeGeometry(new THREE.BoxGeometry(0.18, 0.42, 0.18), uniformHex, makeTransform(0, -0.2, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.16, 0.16, 0.16), 0xe8b78c, makeTransform(0, -0.47, 0)),
          colorizeGeometry(new THREE.CylinderGeometry(0.044, 0.05, 0.82, 8), 0x262932, makeTransform(0, -0.78, 0.04)),
          colorizeGeometry(
            new THREE.CylinderGeometry(0.042, 0.05, 0.26, 8),
            0x6b4124,
            makeTransform(0, -0.49, -0.09, Math.PI / 2 - 0.18, 0, 0)
          ),
        ]),
        leg: mergeParts([
          colorizeGeometry(new THREE.BoxGeometry(0.21, 0.52, 0.22), pantsHex, makeTransform(0, -0.26, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.22, 0.22, 0.26), 0x241c18, makeTransform(0, -0.63, 0.02)),
        ]),
      };
      this.npcGeoCache[variant] = cached;
    }

    const torsoMesh = new THREE.Mesh(cached.torso, vMat);
    torsoMesh.castShadow = true;
    torsoMesh.receiveShadow = true;
    bodyPivot.add(torsoMesh);

    const head = new THREE.Group();
    head.position.set(0, 1.66, 0);
    const headMesh = new THREE.Mesh(cached.head, vMat);
    headMesh.castShadow = true;
    head.add(headMesh);
    bodyPivot.add(head);

    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.38, 1.36, 0);
    const leftArmMesh = new THREE.Mesh(cached.leftArm, vMat);
    leftArmMesh.castShadow = true;
    leftArmPivot.add(leftArmMesh);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.38, 1.36, 0);
    const gun = new THREE.Group();
    const rightArmAndGunMesh = new THREE.Mesh(cached.rightArmGun, vMat);
    rightArmAndGunMesh.castShadow = true;
    gun.add(rightArmAndGunMesh);

    const muzzlePoint = new THREE.Object3D();
    muzzlePoint.position.set(0, -1.2, 0.04);
    gun.add(muzzlePoint);

    rightArmPivot.add(gun);
    bodyPivot.add(leftArmPivot, rightArmPivot);

    const makeLeg = (side: -1 | 1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.15, 0.74, 0);
      const legMesh = new THREE.Mesh(cached!.leg, vMat);
      legMesh.castShadow = true;
      pivot.add(legMesh);
      return pivot;
    };
    const leftLegPivot = makeLeg(-1);
    const rightLegPivot = makeLeg(1);
    bodyPivot.add(leftLegPivot, rightLegPivot);

    if (!this.npcAlertGeo || !this.npcAlertMat) {
      this.npcAlertMat = createPBRMat(0xff2e3b, {
        emissive: 0xff2233,
        emissiveIntensity: 2.8,
        roughness: 0.2,
      });
      const exBar = new THREE.BoxGeometry(0.14, 0.44, 0.14);
      exBar.applyMatrix4(makeTransform(0, 0.25, 0));
      const exDot = new THREE.BoxGeometry(0.14, 0.14, 0.14);
      exDot.applyMatrix4(makeTransform(0, -0.09, 0));
      this.npcAlertGeo = mergeParts([exBar.toNonIndexed(), exDot.toNonIndexed()]);
    }
    const alertIcon = new THREE.Group();
    alertIcon.position.set(0, 2.55, 0);
    alertIcon.visible = false;
    alertIcon.add(new THREE.Mesh(this.npcAlertGeo, this.npcAlertMat));
    group.add(alertIcon);

    if (!this.npcStunGeo || !this.npcStunMat) {
      this.npcStunMat = createPBRMat(0xffe95c, {
        emissive: 0xffd029,
        emissiveIntensity: 3.0,
        roughness: 0.2,
      });
      const starParts: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3;
        const g = new THREE.OctahedronGeometry(0.125, 0);
        g.applyMatrix4(makeTransform(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42));
        starParts.push(g.index ? g.toNonIndexed() : g);
      }
      this.npcStunGeo = mergeParts(starParts);
    }
    const stunHalo = new THREE.Group();
    stunHalo.position.set(0, 2.48, 0);
    stunHalo.visible = false;
    stunHalo.add(new THREE.Mesh(this.npcStunGeo, this.npcStunMat));
    group.add(stunHalo);

    return {
      group,
      bodyPivot,
      head,
      leftArmPivot,
      rightArmPivot,
      leftLegPivot,
      rightLegPivot,
      gun,
      muzzlePoint,
      alertIcon,
      stunHalo,
    };
  }

  // =========================================================================
  // 9. ENVIRONMENT SCATTER PROPS (Sculpted Mossy Stones & Lush Multi-Blade Grass Tufts)
  // =========================================================================
  public static getRockGeometry(): THREE.BufferGeometry {
    if (this.rockGeo) return this.rockGeo;
    const raw = sculptOrganicSphere(0.55, 2, 0.2, 13);
    this.rockGeo = colorizeGeometry(
      raw,
      0x585c63,
      makeTransform(0, 0.24, 0, 0, 0, 0, 1.25, 0.68, 1.05),
      { topTintHex: 0x627359 } // Subtle mossy stone tops!
    );
    return this.rockGeo;
  }

  public static getGrassTuftGeometry(): THREE.BufferGeometry {
    if (this.grassTuftGeo) return this.grassTuftGeo;
    const parts: THREE.BufferGeometry[] = [];
    // 7 arching curved grass blades forming a lush wild meadow tuft
    for (let i = 0; i < 7; i++) {
      const angle = (i * Math.PI * 2) / 7 + (i % 2) * 0.25;
      const len = 0.42 + (i % 3) * 0.14;
      const blade = buildCurvedLeafBlade(len, 0.085, 0.34 + (i % 2) * 0.08, 0.12, 3);
      const r = i === 0 ? 0 : 0.06;
      parts.push(
        colorizeGeometry(
          blade,
          i % 2 === 0 ? 0x2c5c22 : 0x386e28,
          makeTransform(Math.cos(angle) * r, 0, Math.sin(angle) * r, -0.35, angle, 0),
          { topTintHex: i % 2 === 0 ? 0x6db342 : 0x85c94f }
        )
      );
    }
    this.grassTuftGeo = mergeParts(parts);
    return this.grassTuftGeo;
  }

  // =========================================================================
  // 10. BỤI CÂY RẬM RẠP (Lush Leafy Botanical Shrubs — Overlapping Curved Fronds + Matte Foliage Core!)
  // =========================================================================
  public static getDenseBushGeometry(): THREE.BufferGeometry {
    if (this.bushGeo) return this.bushGeo;

    const parts: THREE.BufferGeometry[] = [];
    // Soft deep-shadow leafy heart tucked inside the frond rosette (never looks like a bare boulder!)
    const cores = [
      { x: 0, y: 0.44, z: 0, r: 0.52, sx: 1.25, sy: 0.85, sz: 1.18, c1: 0x102913, c2: 0x224f25, seed: 3 },
      { x: 0.34, y: 0.34, z: 0.22, r: 0.38, sx: 1.15, sy: 0.82, sz: 1.1, c1: 0x133016, c2: 0x285a2b, seed: 17 },
      { x: -0.32, y: 0.36, z: -0.2, r: 0.4, sx: 1.12, sy: 0.85, sz: 1.14, c1: 0x0e2410, c2: 0x204a23, seed: 29 },
    ];
    for (const l of cores) {
      const geo = sculptOrganicSphere(l.r, 2, 0.14, l.seed);
      parts.push(
        colorizeGeometry(
          geo,
          l.c1,
          makeTransform(l.x, l.y, l.z, 0, l.seed, 0, l.sx, l.sy, l.sz),
          { topTintHex: l.c2 }
        )
      );
    }

    // 22 rich arching layered botanical leaf fronds in 3 tiers -> genuine leafy tropical shrub silhouette!
    // Lower wide ring (10 fronds)
    for (let f = 0; f < 10; f++) {
      const a = (f * Math.PI * 2) / 10 + (f % 2) * 0.18;
      const len = 0.92 + (f % 3) * 0.14;
      const frond = buildCurvedLeafBlade(len, 0.34, 0.48, 0.38, 4);
      parts.push(
        colorizeGeometry(
          frond,
          f % 2 === 0 ? 0x163b1a : 0x1c4720,
          makeTransform(Math.sin(a) * 0.24, 0.18, Math.cos(a) * 0.24, -0.15, a, 0),
          { topTintHex: f % 2 === 0 ? 0x3b7d39 : 0x4b8f42 }
        )
      );
    }
    // Mid rising ring (8 fronds)
    for (let f = 0; f < 8; f++) {
      const a = (f * Math.PI * 2) / 8 + 0.35;
      const len = 0.78 + (f % 2) * 0.12;
      const frond = buildCurvedLeafBlade(len, 0.3, 0.56, 0.26, 4);
      parts.push(
        colorizeGeometry(
          frond,
          0x1e4f23,
          makeTransform(Math.sin(a) * 0.16, 0.42, Math.cos(a) * 0.16, -0.45, a, 0),
          { topTintHex: 0x549e49 }
        )
      );
    }
    // Top crown sprouts (4 fronds)
    for (let f = 0; f < 4; f++) {
      const a = (f * Math.PI * 2) / 4 + 0.6;
      const frond = buildCurvedLeafBlade(0.62, 0.26, 0.52, 0.14, 3);
      parts.push(
        colorizeGeometry(
          frond,
          0x275e2b,
          makeTransform(0, 0.62, 0, -0.78, a, 0),
          { topTintHex: 0x67b354 }
        )
      );
    }

    this.bushGeo = mergeParts(parts);
    return this.bushGeo;
  }

  // =========================================================================
  // 10b. BỤI TO ẨN NẤP Ở RÌA RUỘNG (Tall Lush Concealing Fern Thicket with Mint-Emerald Accents!)
  // =========================================================================
  public static getLargeHidingBushGeometry(): THREE.BufferGeometry {
    if (this.largeHidingBushGeo) return this.largeHidingBushGeo;

    const parts: THREE.BufferGeometry[] = [];
    // Tall soft inner foliage dome core so crouching players are fully concealed inside
    const innerLobes = [
      { x: 0.78, y: 0.8, z: 0.2, r: 0.74, sx: 1.15, sy: 1.12, sz: 1.1, c1: 0x0e3821, c2: 0x226e45, seed: 5 },
      { x: -0.78, y: 0.82, z: 0.28, r: 0.74, sx: 1.12, sy: 1.15, sz: 1.1, c1: 0x124228, c2: 0x287a4e, seed: 19 },
      { x: 0.18, y: 0.78, z: 0.82, r: 0.72, sx: 1.16, sy: 1.1, sz: 1.08, c1: 0x0d331e, c2: 0x1f663f, seed: 31 },
      { x: -0.2, y: 0.8, z: -0.8, r: 0.72, sx: 1.15, sy: 1.12, sz: 1.1, c1: 0x14472b, c2: 0x2d8555, seed: 47 },
      { x: 0, y: 1.48, z: 0, r: 0.92, sx: 1.28, sy: 0.86, sz: 1.28, c1: 0x154f30, c2: 0x359660, seed: 97 },
    ];
    for (const l of innerLobes) {
      const geo = sculptOrganicSphere(l.r, 2, 0.14, l.seed);
      parts.push(
        colorizeGeometry(
          geo,
          l.c1,
          makeTransform(l.x, l.y, l.z, 0, l.seed * 0.7, 0, l.sx, l.sy, l.sz),
          { topTintHex: l.c2 }
        )
      );
    }

    // 26 sweeping tall tropical palm/fern fronds wrapping the entire hiding thicket!
    for (let i = 0; i < 14; i++) {
      const a = (i * Math.PI * 2) / 14 + (i % 2) * 0.14;
      const frond = buildCurvedLeafBlade(1.55 + (i % 2) * 0.22, 0.44, 0.82, 0.56, 4);
      parts.push(
        colorizeGeometry(
          frond,
          i % 2 === 0 ? 0x114528 : 0x165231,
          makeTransform(Math.sin(a) * 0.62, 0.25, Math.cos(a) * 0.62, -0.22, a, 0),
          { topTintHex: i % 2 === 0 ? 0x3ba86b : 0x4cc27e }
        )
      );
    }
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI * 2) / 12 + 0.26;
      const frond = buildCurvedLeafBlade(1.28, 0.38, 0.88, 0.42, 4);
      parts.push(
        colorizeGeometry(
          frond,
          0x185c36,
          makeTransform(Math.sin(a) * 0.36, 0.92, Math.cos(a) * 0.36, -0.45, a, 0),
          { topTintHex: 0x56cf89 }
        )
      );
      if (i % 3 === 0) {
        parts.push(
          colorizeGeometry(
            new THREE.SphereGeometry(0.095, 8, 6),
            0x6ee7b7,
            makeTransform(Math.sin(a) * 1.44, 1.38, Math.cos(a) * 1.44)
          )
        );
      }
    }

    this.largeHidingBushGeo = mergeParts(parts);
    return this.largeHidingBushGeo;
  }

  // =========================================================================
  // 11. NHÂN VẬT THU MUA NGẪU NHIÊN TRONG RUỘNG (Charming Vietnamese Night Market Sanctuary!)
  // =========================================================================
  public static createBuyerNPC(): BuyerNPCObject {
    const group = new THREE.Group();
    group.name = 'BuyerNPC';

    const woodParts: THREE.BufferGeometry[] = [];
    const propParts: THREE.BufferGeometry[] = [];

    // Rustic bamboo/timber night-market lean-to frame + woven thatch overhang behind the Buyer
    woodParts.push(
      colorizeGeometry(new THREE.CylinderGeometry(0.08, 0.1, 2.95, 8), 0x734d2c, makeTransform(-1.55, 1.475, -0.82)),
      colorizeGeometry(new THREE.CylinderGeometry(0.08, 0.1, 2.95, 8), 0x734d2c, makeTransform(1.55, 1.475, -0.82)),
      colorizeGeometry(new THREE.CylinderGeometry(0.075, 0.095, 2.65, 8), 0x7a5330, makeTransform(-1.55, 1.325, 0.95)),
      colorizeGeometry(new THREE.CylinderGeometry(0.075, 0.095, 2.65, 8), 0x7a5330, makeTransform(1.55, 1.325, 0.95)),
      // Cross beams
      colorizeGeometry(new THREE.BoxGeometry(3.45, 0.12, 0.12), 0x855a36, makeTransform(0, 2.86, -0.82)),
      colorizeGeometry(new THREE.BoxGeometry(3.45, 0.12, 0.12), 0x855a36, makeTransform(0, 2.58, 0.95)),
      // Slanted warm rustic straw-thatch roof slats
      colorizeGeometry(
        new THREE.BoxGeometry(3.7, 0.16, 2.35),
        0x9c7b43,
        makeTransform(0, 2.82, 0.08, 0.15, 0, 0),
        { topTintHex: 0xc29e59 }
      ),
      // Wooden lantern hanging bracket
      colorizeGeometry(new THREE.BoxGeometry(0.95, 0.11, 0.11), 0x855a36, makeTransform(-0.85, 2.66, 1.05)),
      // Produce wooden crates beside Buyer
      colorizeGeometry(new THREE.BoxGeometry(1.22, 0.6, 0.88), 0x996b40, makeTransform(1.12, 0.3, 0.25)),
      colorizeGeometry(new THREE.BoxGeometry(0.98, 0.5, 0.82), 0x855a34, makeTransform(-1.08, 0.25, 0.28))
    );

    const woodMesh = new THREE.Mesh(mergeParts(woodParts), this.getWoodMaterial());
    woodMesh.castShadow = true;
    woodMesh.receiveShadow = true;
    group.add(woodMesh);

    // Friendly Buyer standing beneath canopy + retro red Vietnamese market scale + overflowing produce!
    propParts.push(
      colorizeGeometry(new THREE.BoxGeometry(0.56, 0.68, 0.34), 0x2a7d56, makeTransform(0, 1.08, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.46, 0.54, 0.06), 0xf5ead2, makeTransform(0, 0.99, 0.19)),
      colorizeGeometry(new THREE.BoxGeometry(0.42, 0.42, 0.42), 0xf0c197, makeTransform(0, 1.66, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.06, 0.06, 0.04), 0x18181f, makeTransform(-0.09, 1.69, 0.21)),
      colorizeGeometry(new THREE.BoxGeometry(0.06, 0.06, 0.04), 0x18181f, makeTransform(0.09, 1.69, 0.21)),
      // Detailed wide Vietnamese Nón lá (16-sided smooth conical straw hat)
      colorizeGeometry(new THREE.ConeGeometry(0.58, 0.32, 16), 0xd4b36a, makeTransform(0, 1.98, 0), {
        topTintHex: 0xf2da99,
      }),
      colorizeGeometry(new THREE.BoxGeometry(0.18, 0.54, 0.18), 0x2a7d56, makeTransform(-0.37, 1.1, 0.08, -0.32, 0, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.18, 0.54, 0.18), 0x2a7d56, makeTransform(0.37, 1.1, 0.08, -0.32, 0, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.21, 0.72, 0.22), 0x353238, makeTransform(-0.15, 0.36, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.21, 0.72, 0.22), 0x353238, makeTransform(0.15, 0.36, 0)),
      // Retro red market weighing scale on right crate
      colorizeGeometry(new THREE.BoxGeometry(0.4, 0.34, 0.32), 0xd9382e, makeTransform(1.12, 0.77, 0.25)),
      colorizeGeometry(
        new THREE.CylinderGeometry(0.13, 0.13, 0.05, 14),
        0xfff6e0,
        makeTransform(1.12, 0.79, 0.42, Math.PI / 2, 0, 0)
      ),
      colorizeGeometry(new THREE.CylinderGeometry(0.24, 0.16, 0.08, 12), 0xcbd5e1, makeTransform(1.12, 0.98, 0.25)),
      // Lantern shade & hanger cord
      colorizeGeometry(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 6), 0x262d36, makeTransform(-0.48, 2.48, 1.05)),
      colorizeGeometry(new THREE.ConeGeometry(0.28, 0.15, 10), 0x26313a, makeTransform(-0.48, 2.34, 1.05))
    );

    const cobGeo = this.getCornGeometries().cob;
    for (let i = 0; i < 4; i++) {
      const c = cobGeo.clone();
      c.applyMatrix4(makeTransform(-1.32 + i * 0.16, 0.56, 0.28 + (i % 2) * 0.1, 1.15, i * 0.7, 0.35, 0.88, 0.88, 0.88));
      propParts.push(c);
    }

    const durGeo = this.getDurianGeometries().fruit;
    const dSample = durGeo.clone();
    dSample.applyMatrix4(makeTransform(0.76, 0.84, 0.32, 0.25, 0.8, 0.2, 0.76, 0.76, 0.76));
    propParts.push(dSample);

    const buyerMesh = new THREE.Mesh(mergeParts(propParts), this.getVertexColorMaterial());
    buyerMesh.castShadow = true;
    buyerMesh.receiveShadow = true;
    group.add(buyerMesh);

    // Crisp HD wooden signboard ("THU MUA — KHU AN TOÀN")
    const woodDark = createPBRMat(0x52341e, { roughness: 0.88 });
    const signTex = createProceduralSignTexture(
      'THU MUA',
      'KHU AN TOÀN • BÁN & MUA ĐỒ',
      '#1a2b24',
      '#f5c642',
      '#ffe885',
      '#86efac'
    );
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.55,
      metalness: 0.05,
    });
    const signBoard = new THREE.Mesh(
      new THREE.BoxGeometry(2.15, 0.72, 0.12),
      [woodDark, woodDark, woodDark, woodDark, signMat, signMat]
    );
    signBoard.position.set(0.35, 2.95, 1.02);
    signBoard.castShadow = true;
    group.add(signBoard);

    // Warm glowing amber storm lantern (HDR emissive catches selective UnrealBloom cleanly!)
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: 0xffb02e,
      emissiveIntensity: 3.4,
      roughness: 0.12,
      fog: false,
    });
    const bulbMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10), bulbMat);
    bulbMesh.position.set(-0.48, 2.2, 1.05);
    group.add(bulbMesh);

    const haloMat = new THREE.SpriteMaterial({
      map: PBRTextures.getSoftGlowTexture(),
      color: 0xffbf47,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(-0.48, 2.2, 1.05);
    halo.scale.set(2.3, 2.3, 1);
    halo.raycast = () => {};
    group.add(halo);

    // Cozy warm sanctuary PointLight illuminating the Buyer's cobble clearing without overexposing nearby corn!
    const lanternLight = new THREE.PointLight(0xffb440, 12.5, 13.5, 1.65);
    lanternLight.position.set(-0.48, 2.15, 1.05);
    group.add(lanternLight);

    return { group, lanternLight };
  }

  // =========================================================================
  // 12. CHÓ BẢO VỆ (Fallback Stylized PBR Dog with Glowing Amber Eyes)
  // =========================================================================
  public static createDogModel(): DogRig {
    const group = new THREE.Group();
    group.name = 'GuardDog';

    const bodyPivot = new THREE.Group();
    group.add(bodyPivot);

    const vMat = this.getVertexColorMaterial();

    const bodyMesh = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.BoxGeometry(0.36, 0.32, 0.72), 0x7a4e2b, makeTransform(0, 0.44, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.37, 0.14, 0.42), 0x3b2416, makeTransform(0, 0.54, -0.02)),
        colorizeGeometry(new THREE.BoxGeometry(0.38, 0.1, 0.1), 0xc9362b, makeTransform(0, 0.47, 0.32)),
      ]),
      vMat
    );
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyPivot.add(bodyMesh);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.56, 0.42);
    const headMesh = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.BoxGeometry(0.3, 0.28, 0.3), 0x7a4e2b, makeTransform(0, 0.04, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.18, 0.15, 0.24), 0x5c391e, makeTransform(0, -0.01, 0.22)),
        colorizeGeometry(new THREE.BoxGeometry(0.08, 0.06, 0.06), 0x161418, makeTransform(0, 0.03, 0.35)),
        colorizeGeometry(new THREE.ConeGeometry(0.065, 0.16, 6), 0x3b2416, makeTransform(-0.1, 0.23, -0.02)),
        colorizeGeometry(new THREE.ConeGeometry(0.065, 0.16, 6), 0x3b2416, makeTransform(0.1, 0.23, -0.02)),
      ]),
      vMat
    );
    headMesh.castShadow = true;
    headPivot.add(headMesh);

    const eyeMat = createPBRMat(0xffa040, {
      emissive: 0xff5a1f,
      emissiveIntensity: 3.2,
      roughness: 0.2,
    });
    const leftEye = new THREE.BoxGeometry(0.055, 0.055, 0.04);
    leftEye.applyMatrix4(makeTransform(-0.08, 0.08, 0.15));
    const rightEye = new THREE.BoxGeometry(0.055, 0.055, 0.04);
    rightEye.applyMatrix4(makeTransform(0.08, 0.08, 0.15));
    headPivot.add(new THREE.Mesh(mergeParts([leftEye.toNonIndexed(), rightEye.toNonIndexed()]), eyeMat));
    bodyPivot.add(headPivot);

    const makeDogLeg = (lx: number, lz: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(lx, 0.32, lz);
      const leg = new THREE.Mesh(
        mergeParts([
          colorizeGeometry(new THREE.BoxGeometry(0.11, 0.26, 0.11), 0x6b4324, makeTransform(0, -0.13, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.12, 0.08, 0.15), 0x3b2416, makeTransform(0, -0.28, 0.02)),
        ]),
        vMat
      );
      leg.castShadow = true;
      pivot.add(leg);
      return pivot;
    };

    const frontLeftLeg = makeDogLeg(-0.12, 0.24);
    const frontRightLeg = makeDogLeg(0.12, 0.24);
    const backLeftLeg = makeDogLeg(-0.12, -0.24);
    const backRightLeg = makeDogLeg(0.12, -0.24);
    bodyPivot.add(frontLeftLeg, frontRightLeg, backLeftLeg, backRightLeg);

    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.54, -0.35);
    const tailMesh = new THREE.Mesh(
      colorizeGeometry(new THREE.BoxGeometry(0.08, 0.08, 0.32), 0x3b2416, makeTransform(0, 0.06, -0.14, 0.45, 0, 0)),
      vMat
    );
    tailPivot.add(tailMesh);
    bodyPivot.add(tailPivot);

    const stunHalo = new THREE.Group();
    stunHalo.position.set(0, 1.08, 0.32);
    stunHalo.visible = false;

    const starMat = createPBRMat(0xffe95c, {
      emissive: 0xffd029,
      emissiveIntensity: 3.0,
      roughness: 0.2,
    });
    const starParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      const g = new THREE.OctahedronGeometry(0.095, 0);
      g.applyMatrix4(makeTransform(Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28));
      starParts.push(g.index ? g.toNonIndexed() : g);
    }
    stunHalo.add(new THREE.Mesh(mergeParts(starParts), starMat));
    group.add(stunHalo);

    return {
      group,
      bodyPivot,
      headPivot,
      frontLeftLeg,
      frontRightLeg,
      backLeftLeg,
      backRightLeg,
      tailPivot,
      stunHalo,
    };
  }

  // =========================================================================
  // 13. HIGH-DETAIL PBR WEAPONS, ROLE RINGS & STUN HALOS FOR GLTF CHARACTERS
  // =========================================================================

  public static createRoleGroundRing(
    colorHex: number,
    innerRadius = 0.46,
    outerRadius = 0.62,
    opacity = 0.62
  ): THREE.Mesh {
    const geo = new THREE.RingGeometry(innerRadius, outerRadius, 32);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.04;
    return mesh;
  }

  public static createStunHalo(yOffset = 2.02): THREE.Group {
    const stunHalo = new THREE.Group();
    stunHalo.position.set(0, yOffset, 0);
    stunHalo.visible = false;

    const starMat = createPBRMat(0xffe95c, {
      emissive: 0xffd029,
      emissiveIntensity: 3.2,
      roughness: 0.18,
    });
    const starParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      const g = new THREE.OctahedronGeometry(0.11, 0);
      g.applyMatrix4(makeTransform(Math.cos(a) * 0.35, 0, Math.sin(a) * 0.35));
      starParts.push(g.index ? g.toNonIndexed() : g);
    }
    stunHalo.add(new THREE.Mesh(mergeParts(starParts), starMat));
    return stunHalo;
  }

  public static createGltfWeaponProps(): {
    knife: THREE.Mesh;
    stick: THREE.Mesh;
    gun: THREE.Mesh;
    flashlight: THREE.Mesh;
  } {
    const wMat = this.getWeaponMetalMaterial();

    // 1. Forged Curved Machete (Dao Chặt Mía)
    const knife = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.CylinderGeometry(0.028, 0.032, 0.18, 8), 0x4d2d18, makeTransform(0, 0, 0.02, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.09, 0.04, 0.03), 0xd4a34c, makeTransform(0, 0.03, 0.11)),
        colorizeGeometry(new THREE.BoxGeometry(0.022, 0.095, 0.44), 0xcbd5e1, makeTransform(0, 0.045, 0.34)),
        colorizeGeometry(new THREE.BoxGeometry(0.012, 0.03, 0.44), 0xf8fafc, makeTransform(0, 0.0, 0.34)),
        colorizeGeometry(new THREE.ConeGeometry(0.055, 0.15, 5), 0xe2e8f0, makeTransform(0, 0.05, 0.62, Math.PI / 2, 0, 0, 0.35, 1, 1)),
      ]),
      wMat
    );
    knife.castShadow = true;
    knife.visible = false;

    // 2. Segmented Bamboo Durian Pole with Forged Iron Sickle Hook (Gậy Khều Sầu Riêng)
    const stick = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.CylinderGeometry(0.028, 0.034, 1.12, 10), 0x99703c, makeTransform(0, 0.05, 0.48, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.CylinderGeometry(0.038, 0.038, 0.16, 10), 0x3b2718, makeTransform(0, 0.05, 0.04, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.TorusGeometry(0.033, 0.008, 5, 10), 0xc9a35f, makeTransform(0, 0.05, 0.38)),
        colorizeGeometry(new THREE.TorusGeometry(0.031, 0.008, 5, 10), 0xc9a35f, makeTransform(0, 0.05, 0.72)),
        colorizeGeometry(new THREE.BoxGeometry(0.036, 0.045, 0.18), 0xcbd5e1, makeTransform(0, 0.05, 1.08)),
        colorizeGeometry(new THREE.BoxGeometry(0.032, 0.17, 0.04), 0xe2e8f0, makeTransform(0, -0.02, 1.15, 0.22, 0, 0)),
      ]),
      wMat
    );
    stick.castShadow = true;
    stick.visible = false;

    // 3. Sleek Modern Guard Tactical Carbine Rifle (Receiver + Rail + Holo Sight + Curved Mag + Suppressor!)
    const gun = new THREE.Mesh(
      mergeParts([
        // Upper & lower receiver body
        colorizeGeometry(new THREE.BoxGeometry(0.088, 0.125, 0.42), 0x1e242e, makeTransform(0, 0.01, 0.16)),
        // Top Picatinny rail + holographic reflex optic housing
        colorizeGeometry(new THREE.BoxGeometry(0.048, 0.022, 0.36), 0x334155, makeTransform(0, 0.082, 0.18)),
        colorizeGeometry(new THREE.BoxGeometry(0.062, 0.068, 0.11), 0x0f172a, makeTransform(0, 0.12, 0.14)),
        // Glowing cyan optic trim
        colorizeGeometry(new THREE.BoxGeometry(0.044, 0.036, 0.02), 0x38bdf8, makeTransform(0, 0.122, 0.19)),
        // Vented handguard shroud + long precision barrel + muzzle brake
        colorizeGeometry(new THREE.BoxGeometry(0.072, 0.082, 0.24), 0x2a3342, makeTransform(0, 0.015, 0.46)),
        colorizeGeometry(new THREE.CylinderGeometry(0.022, 0.024, 0.36, 10), 0x475569, makeTransform(0, 0.025, 0.64, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.CylinderGeometry(0.032, 0.032, 0.08, 10), 0x1e293b, makeTransform(0, 0.025, 0.82, Math.PI / 2, 0, 0)),
        // Curved 30-round tactical magazine
        colorizeGeometry(new THREE.BoxGeometry(0.052, 0.22, 0.095), 0x181f29, makeTransform(0, -0.14, 0.26, 0.24, 0, 0)),
        // Pistol grip + tactical buttstock
        colorizeGeometry(new THREE.BoxGeometry(0.062, 0.15, 0.078), 0x272e3a, makeTransform(0, -0.095, 0.04, -0.26, 0, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.066, 0.14, 0.22), 0x1e242e, makeTransform(0, -0.01, -0.14)),
      ]),
      wMat
    );
    gun.castShadow = true;
    gun.visible = false;

    // 4. Anodized Tactical Flashlight
    const flashlight = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.CylinderGeometry(0.038, 0.034, 0.24, 10), 0x1e293b, makeTransform(0, 0, 0.08, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.CylinderGeometry(0.054, 0.04, 0.075, 10), 0x334155, makeTransform(0, 0, 0.22, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.CylinderGeometry(0.046, 0.046, 0.02, 10), 0xfef08a, makeTransform(0, 0, 0.258, Math.PI / 2, 0, 0)),
      ]),
      wMat
    );
    flashlight.visible = false;

    return { knife, stick, gun, flashlight };
  }
}
