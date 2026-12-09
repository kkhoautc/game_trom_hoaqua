import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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

// ---------- Procedural Geometry Utilities (Zero External Assets) ----------

function createFlatMat(
  color: number,
  options: {
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
    side?: THREE.Side;
    transparent?: boolean;
    opacity?: number;
  } = {}
): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({
    color,
    flatShading: true,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    side: options.side ?? THREE.FrontSide,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
  });
}

function colorizeGeometry(
  rawGeo: THREE.BufferGeometry,
  hexColor: number,
  transform?: THREE.Matrix4
): THREE.BufferGeometry {
  const geo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo.clone();
  rawGeo.dispose();

  if (transform) {
    geo.applyMatrix4(transform);
  }
  if (geo.getAttribute('uv')) {
    geo.deleteAttribute('uv');
  }
  geo.computeVertexNormals();

  const posAttr = geo.getAttribute('position');
  const count = posAttr.count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(hexColor);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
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

function jitterVertices(
  geo: THREE.BufferGeometry,
  amount: number,
  seed: number
): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const hash = Math.sin(v.x * 12.9898 + v.y * 78.233 + v.z * 37.719 + seed) * 43758.5453;
    const n = (hash - Math.floor(hash)) * 2 - 1;
    const scale = 1 + n * amount;
    pos.setXYZ(i, v.x * scale, v.y * scale, v.z * scale);
  }
  pos.needsUpdate = true;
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
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  // Background panel
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle plank grain lines
  ctx.strokeStyle = 'rgba(0,0,0,0.14)';
  ctx.lineWidth = 2;
  for (let y = 24; y < canvas.height; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }

  // Border frame
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);

  // Corner bolts
  ctx.fillStyle = borderHex;
  const corners = [
    [24, 24],
    [canvas.width - 24, 24],
    [24, canvas.height - 24],
    [canvas.width - 24, canvas.height - 24],
  ];
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.arc(cx, cy, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Title text
  ctx.fillStyle = titleHex;
  ctx.font = 'bold 44px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, canvas.width / 2, subtitle ? 78 : 98);

  if (subtitle) {
    ctx.fillStyle = subtitleHex;
    ctx.font = 'bold 23px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(subtitle, canvas.width / 2, 134);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// ---------- Cached Procedural Assets Factory ----------

export class ProceduralAssets {
  private static vertexColorMat: THREE.MeshLambertMaterial | null = null;
  private static cornSet: CornGeometrySet | null = null;
  private static sugarcaneSet: SugarcaneGeometrySet | null = null;
  private static durianSet: DurianGeometrySet | null = null;
  private static fenceSegmentGeo: THREE.BufferGeometry | null = null;
  private static fencePostCapGeo: THREE.BufferGeometry | null = null;
  private static rockGeo: THREE.BufferGeometry | null = null;
  private static grassTuftGeo: THREE.BufferGeometry | null = null;
  private static bushGeo: THREE.BufferGeometry | null = null;
  private static largeHidingBushGeo: THREE.BufferGeometry | null = null;

  /** Shared flat-shaded vertex-colored Lambert material (fast GPU shader, dark when unlit) */
  public static getVertexColorMaterial(): THREE.MeshLambertMaterial {
    if (!this.vertexColorMat) {
      this.vertexColorMat = new THREE.MeshLambertMaterial({
        vertexColors: true,
        flatShading: true,
      });
    }
    return this.vertexColorMat;
  }

  // =========================================================================
  // 1. CÂY NGÔ (Corn Plant with Detached Harvestable Golden Cobs)
  // =========================================================================
  public static getCornGeometries(): CornGeometrySet {
    if (this.cornSet) return this.cornSet;

    const staticParts: THREE.BufferGeometry[] = [];

    // Main tapered green stalk (5-sided open-ended cylinder -> ultra-light low-poly)
    staticParts.push(
      colorizeGeometry(
        new THREE.CylinderGeometry(0.042, 0.076, 2.0, 5, 1, true),
        0x4c8f33,
        makeTransform(0, 1.0, 0)
      )
    );

    // 2 subtle stalk nodes
    for (const ny of [0.68, 1.38]) {
      staticParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.074, 0.074, 0.048, 5, 1, true),
          0x6db047,
          makeTransform(0, ny, 0)
        )
      );
    }

    // 5 crisp arching low-poly corn leaves (1 flattened triangular pyramid per leaf)
    const leafSpecs = [
      { y: 0.5, angle: 0.2, len: 0.95, color: 0x3f802a },
      { y: 0.78, angle: 1.5, len: 1.02, color: 0x549e37 },
      { y: 1.04, angle: 2.8, len: 1.05, color: 0x4b9130 },
      { y: 1.3, angle: 4.1, len: 0.96, color: 0x5ea83c },
      { y: 1.56, angle: 5.3, len: 0.82, color: 0x67b342 },
    ];

    for (const leaf of leafSpecs) {
      const bladeGeo = new THREE.ConeGeometry(0.095, leaf.len, 3, 1, true);
      const bladeMat = new THREE.Matrix4()
        .makeTranslation(0, leaf.y, 0)
        .multiply(new THREE.Matrix4().makeRotationY(leaf.angle))
        .multiply(new THREE.Matrix4().makeRotationX(1.08))
        .multiply(new THREE.Matrix4().makeScale(1.15, 1.0, 0.25))
        .multiply(new THREE.Matrix4().makeTranslation(0, leaf.len * 0.45, 0));
      staticParts.push(colorizeGeometry(bladeGeo, leaf.color, bladeMat));
    }

    // Golden-tan top tassel (cờ ngô)
    staticParts.push(
      colorizeGeometry(
        new THREE.ConeGeometry(0.068, 0.36, 4, 1, true),
        0xd9b55f,
        makeTransform(0, 2.15, 0)
      )
    );

    const staticBody = mergeParts(staticParts);

    // Detached Corn Cob geometry (clean low-poly golden cob + silk + 2 husk leaves)
    const cobParts: THREE.BufferGeometry[] = [];
    cobParts.push(
      colorizeGeometry(
        new THREE.CylinderGeometry(0.068, 0.095, 0.36, 5),
        0xf7c934,
        makeTransform(0, 0.22, 0)
      )
    );
    cobParts.push(
      colorizeGeometry(
        new THREE.ConeGeometry(0.045, 0.13, 4, 1, true),
        0xc47b35,
        makeTransform(0, 0.44, 0)
      )
    );
    for (let i = 0; i < 2; i++) {
      const a = i * Math.PI + 0.4;
      cobParts.push(
        colorizeGeometry(
          new THREE.ConeGeometry(0.088, 0.25, 3, 1, true),
          0x78b842,
          makeTransform(Math.sin(a) * 0.045, 0.11, Math.cos(a) * 0.045, 0.18, a, 0, 1, 1, 0.5)
        )
      );
    }

    const cob = mergeParts(cobParts);

    // Local anchors for 2 detached cobs on opposite sides of a corn stalk
    const cobAnchors = [
      {
        pos: new THREE.Vector3(0.06, 0.92, 0.03),
        rot: new THREE.Euler(0.18, 0.4, -0.58),
        scale: 1.02,
      },
      {
        pos: new THREE.Vector3(-0.06, 1.24, -0.02),
        rot: new THREE.Euler(-0.15, -0.5, 0.56),
        scale: 0.92,
      },
    ];

    this.cornSet = { staticBody, cob, cobAnchors };
    return this.cornSet;
  }

  public static createCornPlant(cobCount: 1 | 2 = 2): CornPlantObject {
    const set = this.getCornGeometries();
    const mat = this.getVertexColorMaterial();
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
      const cobMesh = new THREE.Mesh(set.cob, mat);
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
        for (const c of cobs) {
          c.visible = !harvested;
        }
      },
    };
  }

  // =========================================================================
  // 2. CÂY MÍA (Sugarcane Cluster: 4 Segmented Yellow-Green & Purple Stalks + Top Leaves)
  // =========================================================================
  public static getSugarcaneGeometries(): SugarcaneGeometrySet {
    if (this.sugarcaneSet) return this.sugarcaneSet;

    const stumpParts: THREE.BufferGeometry[] = [];
    const upperParts: THREE.BufferGeometry[] = [];

    // 3 tightly clustered lush stalks (alternating green-gold & purple cane; 7x fewer tris!)
    const stalks = [
      { x: -0.14, z: -0.1, height: 2.85, tiltX: -0.06, tiltZ: 0.05, color: 0x8db53d, nodeColor: 0xcbd678 },
      { x: 0.15, z: -0.06, height: 2.62, tiltX: 0.05, tiltZ: -0.06, color: 0x6f436b, nodeColor: 0xa6799c },
      { x: -0.02, z: 0.15, height: 2.52, tiltX: 0.06, tiltZ: 0.06, color: 0xa2c447, nodeColor: 0xd9e08b },
    ];

    for (const s of stalks) {
      const stumpH = 0.34;
      stumpParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.058, 0.066, stumpH, 5),
          s.color,
          makeTransform(s.x, stumpH * 0.5, s.z, s.tiltX, 0, s.tiltZ)
        )
      );

      // Single clean tapered cane stalk + 3 distinct joint rings (đốt mía)
      const upperLen = s.height - stumpH;
      const midY = stumpH + upperLen * 0.5;
      const midLeanX = Math.sin(s.tiltZ) * -midY;
      const midLeanZ = Math.sin(s.tiltX) * midY;

      upperParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.042, 0.058, upperLen, 5, 1, true),
          s.color,
          makeTransform(s.x + midLeanX, midY, s.z + midLeanZ, s.tiltX, 0, s.tiltZ)
        )
      );

      for (let i = 1; i <= 3; i++) {
        const ny = stumpH + (upperLen * i) / 4;
        const leanX = Math.sin(s.tiltZ) * -ny;
        const leanZ = Math.sin(s.tiltX) * ny;
        upperParts.push(
          colorizeGeometry(
            new THREE.CylinderGeometry(0.064, 0.064, 0.048, 5, 1, true),
            s.nodeColor,
            makeTransform(s.x + leanX, ny, s.z + leanZ, s.tiltX, 0, s.tiltZ)
          )
        );
      }

      // 3 crisp pointed top leaves spraying from crown
      const topX = s.x + Math.sin(s.tiltZ) * -s.height;
      const topY = s.height;
      const topZ = s.z + Math.sin(s.tiltX) * s.height;

      for (let l = 0; l < 3; l++) {
        const angle = (l * Math.PI * 2) / 3 + s.x * 5;
        const leafLen = 0.78 + (l % 2) * 0.14;
        const leafGeo = new THREE.ConeGeometry(0.085, leafLen, 3, 1, true);
        const leafMat = new THREE.Matrix4()
          .makeTranslation(topX, topY - 0.05, topZ)
          .multiply(new THREE.Matrix4().makeRotationY(angle))
          .multiply(new THREE.Matrix4().makeRotationX(0.68 + (l % 2) * 0.22))
          .multiply(new THREE.Matrix4().makeScale(1.05, 1.0, 0.25))
          .multiply(new THREE.Matrix4().makeTranslation(0, leafLen * 0.45, 0));
        upperParts.push(
          colorizeGeometry(leafGeo, l % 2 === 0 ? 0x4b9434 : 0x62ab3f, leafMat)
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
    const mat = this.getVertexColorMaterial();
    const group = new THREE.Group();
    group.name = 'SugarcaneCluster';

    const stumpMesh = new THREE.Mesh(set.stumps, mat);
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
  // 3. CÂY SẦU RIÊNG (Tall Brown Trunk, Dark-Green Poly Canopy, Spiky Icosahedron Fruits)
  // =========================================================================
  public static getDurianGeometries(): DurianGeometrySet {
    if (this.durianSet) return this.durianSet;

    const treeParts: THREE.BufferGeometry[] = [];

    // Tall sturdy brown trunk
    treeParts.push(
      colorizeGeometry(
        new THREE.CylinderGeometry(0.28, 0.46, 4.8, 7),
        0x614029,
        makeTransform(0, 2.4, 0)
      )
    );

    // 4 flared root buttresses at base
    for (let r = 0; r < 4; r++) {
      const a = (r * Math.PI) / 2 + 0.35;
      treeParts.push(
        colorizeGeometry(
          new THREE.ConeGeometry(0.28, 1.15, 5),
          0x4f3320,
          makeTransform(Math.sin(a) * 0.36, 0.42, Math.cos(a) * 0.36, 0.32, a, 0)
        )
      );
    }

    // 4 sturdy upper branches spreading beneath canopy (durians hang from these!)
    const branchSpecs = [
      { angle: 0.35, y: 3.7, len: 1.75, pitch: 0.72 },
      { angle: 1.95, y: 3.9, len: 1.65, pitch: 0.76 },
      { angle: 3.55, y: 3.65, len: 1.8, pitch: 0.7 },
      { angle: 5.05, y: 4.05, len: 1.55, pitch: 0.68 },
    ];
    for (const b of branchSpecs) {
      const m = new THREE.Matrix4()
        .makeTranslation(0, b.y, 0)
        .multiply(new THREE.Matrix4().makeRotationY(b.angle))
        .multiply(new THREE.Matrix4().makeRotationX(b.pitch))
        .multiply(new THREE.Matrix4().makeTranslation(0, b.len * 0.5, 0));
      treeParts.push(
        colorizeGeometry(
          new THREE.CylinderGeometry(0.11, 0.19, b.len, 5),
          0x593a24,
          m
        )
      );
    }

    // Lush dark-green true low-poly canopy clusters (detail 0 = 20 tris/lobe -> 5x faster!)
    const canopyClusters = [
      { x: 0, y: 5.85, z: 0, r: 2.25, sx: 1.15, sy: 0.85, sz: 1.12, color: 0x224d27, seed: 11 },
      { x: 1.45, y: 5.25, z: 0.65, r: 1.56, sx: 1.05, sy: 0.85, sz: 1.05, color: 0x2b5d2e, seed: 23 },
      { x: -1.4, y: 5.3, z: 0.7, r: 1.62, sx: 1.08, sy: 0.84, sz: 1.02, color: 0x1e4322, seed: 37 },
      { x: 0.1, y: 5.25, z: -1.45, r: 1.72, sx: 1.12, sy: 0.86, sz: 1.08, color: 0x28562b, seed: 51 },
      { x: 0.15, y: 6.75, z: 0.1, r: 1.52, sx: 1.1, sy: 0.78, sz: 1.1, color: 0x2f6332, seed: 89 },
    ];
    for (const c of canopyClusters) {
      const geo = jitterVertices(new THREE.IcosahedronGeometry(c.r, 0), 0.12, c.seed);
      treeParts.push(
        colorizeGeometry(
          geo,
          c.color,
          makeTransform(c.x, c.y, c.z, 0, c.seed, 0, c.sx, c.sy, c.sz)
        )
      );
    }

    const treeStatic = mergeParts(treeParts);

    // Spiky Durian Fruit: Crisp low-poly Icosahedron(0) + 10 3-sided radial thorns (4x fewer tris!)
    const fruitParts: THREE.BufferGeometry[] = [];
    const baseBody = new THREE.IcosahedronGeometry(0.28, 0);
    fruitParts.push(
      colorizeGeometry(baseBody, 0x9eb839, makeTransform(0, 0, 0, 0, 0, 0, 0.92, 1.15, 0.92))
    );

    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const thornCount = 10;
    const upVec = new THREE.Vector3(0, 1, 0);
    const dirVec = new THREE.Vector3();
    const quat = new THREE.Quaternion();

    for (let i = 0; i < thornCount; i++) {
      const y = 1 - (i / (thornCount - 1)) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      dirVec.set(Math.cos(theta) * radiusAtY, y, Math.sin(theta) * radiusAtY).normalize();
      quat.setFromUnitVectors(upVec, dirVec);

      const pos = new THREE.Vector3(
        dirVec.x * 0.25,
        dirVec.y * 0.31,
        dirVec.z * 0.25
      );
      const m = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1));
      fruitParts.push(
        colorizeGeometry(
          new THREE.ConeGeometry(0.085, 0.15, 3, 1, true),
          i % 2 === 0 ? 0xb4cc46 : 0x7e9929,
          m
        )
      );
    }

    fruitParts.push(
      colorizeGeometry(
        new THREE.CylinderGeometry(0.028, 0.036, 0.32, 4, 1, true),
        0x5c3e24,
        makeTransform(0, 0.42, 0)
      )
    );

    const fruit = mergeParts(fruitParts);

    // Hanging durian positions visibly suspended beneath branches
    const hangingAnchors = [
      { pos: new THREE.Vector3(0.95, 3.65, 0.85), rot: new THREE.Euler(0.08, 0.4, 0.05), scale: 1.08 },
      { pos: new THREE.Vector3(-1.05, 3.55, 0.55), rot: new THREE.Euler(-0.06, 1.5, -0.07), scale: 1.0 },
      { pos: new THREE.Vector3(0.25, 3.72, -1.15), rot: new THREE.Euler(0.05, 2.7, 0.08), scale: 1.04 },
    ];

    // Fallen durian resting on grass near tree base
    const fallenAnchors = [
      { pos: new THREE.Vector3(1.15, 0.28, -0.78), rot: new THREE.Euler(1.22, 0.7, 0.35), scale: 0.96 },
    ];

    this.durianSet = { treeStatic, fruit, hangingAnchors, fallenAnchors };
    return this.durianSet;
  }

  public static createDurianTree(): DurianTreeObject {
    const set = this.getDurianGeometries();
    const mat = this.getVertexColorMaterial();
    const group = new THREE.Group();
    group.name = 'DurianTree';

    const treeMesh = new THREE.Mesh(set.treeStatic, mat);
    treeMesh.castShadow = true;
    treeMesh.receiveShadow = true;
    group.add(treeMesh);

    const fruits: THREE.Mesh[] = [];
    const allAnchors = [...set.hangingAnchors, ...set.fallenAnchors];
    allAnchors.forEach((anchor, i) => {
      const f = new THREE.Mesh(set.fruit, mat);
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
        for (const f of fruits) {
          f.visible = !harvested;
        }
      },
    };
  }

  // =========================================================================
  // 4. HÀNG RÀO (Wooden Rustic Farm Fence Segment: 3m span, ~1.2m tall for jumping)
  // =========================================================================
  public static getFenceSegmentGeometry(): THREE.BufferGeometry {
    if (this.fenceSegmentGeo) return this.fenceSegmentGeo;

    const parts: THREE.BufferGeometry[] = [];
    // Left vertical timber post (at x = -1.5), total height ~1.2m
    parts.push(
      colorizeGeometry(
        new THREE.BoxGeometry(0.18, 1.12, 0.18),
        0x6b492d,
        makeTransform(-1.5, 0.56, 0)
      )
    );
    // Pyramid beveled post cap (peak at y = 1.22m)
    parts.push(
      colorizeGeometry(
        new THREE.ConeGeometry(0.135, 0.1, 4),
        0x5a3b22,
        makeTransform(-1.5, 1.17, 0, 0, Math.PI / 4, 0)
      )
    );
    // Upper horizontal rail spanning 3m
    parts.push(
      colorizeGeometry(
        new THREE.BoxGeometry(3.02, 0.13, 0.08),
        0x875f3c,
        makeTransform(0, 0.92, 0.02)
      )
    );
    // Lower horizontal rail spanning 3m
    parts.push(
      colorizeGeometry(
        new THREE.BoxGeometry(3.02, 0.13, 0.08),
        0x7a5434,
        makeTransform(0, 0.44, -0.02)
      )
    );
    // Center thin picket/brace
    parts.push(
      colorizeGeometry(
        new THREE.BoxGeometry(0.1, 0.82, 0.06),
        0x6f4c2f,
        makeTransform(0, 0.58, 0.04)
      )
    );

    this.fenceSegmentGeo = mergeParts(parts);
    return this.fenceSegmentGeo;
  }

  public static getFencePostGeometry(): THREE.BufferGeometry {
    if (this.fencePostCapGeo) return this.fencePostCapGeo;
    const parts: THREE.BufferGeometry[] = [
      colorizeGeometry(
        new THREE.BoxGeometry(0.2, 1.14, 0.2),
        0x664429,
        makeTransform(0, 0.57, 0)
      ),
      colorizeGeometry(
        new THREE.ConeGeometry(0.15, 0.1, 4),
        0x54361f,
        makeTransform(0, 1.19, 0, 0, Math.PI / 4, 0)
      ),
    ];
    this.fencePostCapGeo = mergeParts(parts);
    return this.fencePostCapGeo;
  }

  public static createFenceSegment(): THREE.Mesh {
    const mesh = new THREE.Mesh(
      this.getFenceSegmentGeometry(),
      this.getVertexColorMaterial()
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'FenceSegment';
    return mesh;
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

    // Two tall sturdy gate posts (gate width ~5.6m clear, generous 4.6m+ vertical clearance for TPS camera)
    const staticParts: THREE.BufferGeometry[] = [];
    for (const sx of [-3.0, 3.0]) {
      staticParts.push(
        colorizeGeometry(
          new THREE.BoxGeometry(0.32, 4.75, 0.32),
          0x5d3d24,
          makeTransform(sx, 2.375, 0)
        )
      );
      staticParts.push(
        colorizeGeometry(
          new THREE.BoxGeometry(0.46, 0.36, 0.46),
          0x6b6a6e,
          makeTransform(sx, 0.18, 0)
        )
      );
    }

    // Overhead rustic lintel beam high above player/camera path
    staticParts.push(
      colorizeGeometry(
        new THREE.BoxGeometry(6.8, 0.28, 0.34),
        0x7d5535,
        makeTransform(0, 4.68, 0)
      )
    );

    // Slanted little roof eaves over the sign
    staticParts.push(
      colorizeGeometry(
        new THREE.BoxGeometry(4.2, 0.12, 0.8),
        0x375f73,
        makeTransform(0, 5.82, 0)
      )
    );

    const frameMesh = new THREE.Mesh(
      mergeParts(staticParts),
      this.getVertexColorMaterial()
    );
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    group.add(frameMesh);

    const woodDark = createFlatMat(0x5d3d24, { roughness: 0.9 });

    // Signboard (double-sided so legible approaching from either side!)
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
      roughness: 0.75,
      metalness: 0.04,
    });
    const boardMaterials = [
      woodDark,
      woodDark,
      woodDark,
      woodDark,
      signMat,
      signMat,
    ];
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(3.7, 1.15, 0.16), boardMaterials);
    signBoard.position.set(0, 5.18, 0);
    signBoard.castShadow = true;
    group.add(signBoard);

    return group;
  }

  // =========================================================================
  // 6. QUẦY SHOP & VÒNG TRÒN SAFE ZONE (Batched Low-Draw-Call Shop + Animated Ring)
  // =========================================================================
  public static createShopStall(): ShopStallObject {
    const group = new THREE.Group();
    group.name = 'ShopStall';

    const staticParts: THREE.BufferGeometry[] = [];

    // Wooden deck floor & front step
    staticParts.push(
      colorizeGeometry(new THREE.BoxGeometry(6.8, 0.24, 4.6), 0x52341e, makeTransform(0, 0.12, 0)),
      colorizeGeometry(new THREE.BoxGeometry(3.2, 0.14, 0.6), 0xa3734a, makeTransform(0, 0.07, 2.55))
    );

    // Back wall & half side walls
    staticParts.push(
      colorizeGeometry(new THREE.BoxGeometry(6.2, 2.7, 0.22), 0xe0c8a4, makeTransform(0, 1.55, -1.95))
    );
    for (const sx of [-3.0, 3.0]) {
      staticParts.push(
        colorizeGeometry(new THREE.BoxGeometry(0.22, 2.7, 3.5), 0xe0c8a4, makeTransform(sx, 1.55, -0.3))
      );
    }

    // 4 Corner structural pillars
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
          0x52341e,
          makeTransform(px, 0.24 + ph * 0.5, pz)
        )
      );
    }

    // Sales counter desk & top
    staticParts.push(
      colorizeGeometry(new THREE.BoxGeometry(5.8, 1.08, 0.9), 0x7c5334, makeTransform(0, 0.78, 1.45)),
      colorizeGeometry(new THREE.BoxGeometry(6.1, 0.14, 1.15), 0xa3734a, makeTransform(0, 1.36, 1.48))
    );

    // Retro red Vietnamese market weighing scale on counter
    staticParts.push(
      colorizeGeometry(new THREE.BoxGeometry(0.42, 0.36, 0.34), 0xd43b31, makeTransform(0.2, 1.61, 1.48)),
      colorizeGeometry(
        new THREE.CylinderGeometry(0.14, 0.14, 0.05, 10),
        0xfff5db,
        makeTransform(0.2, 1.63, 1.66, Math.PI / 2, 0, 0)
      ),
      colorizeGeometry(
        new THREE.CylinderGeometry(0.26, 0.18, 0.09, 8),
        0xc4cbd4,
        makeTransform(0.2, 1.85, 1.48)
      )
    );

    // Slanted Corrugated Metal Roof ("Mái tôn") merged into the single static mesh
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

    // Single centered roof lamp cord & metal shade (night landmark)
    staticParts.push(
      colorizeGeometry(
        new THREE.CylinderGeometry(0.022, 0.022, 0.52, 4),
        0x362417,
        makeTransform(0, 3.36, 2.15)
      ),
      colorizeGeometry(
        new THREE.ConeGeometry(0.32, 0.16, 8),
        0x2a333c,
        makeTransform(0, 3.12, 2.15)
      )
    );

    // Display wooden crates + merged sample corn cobs & spiky durians
    staticParts.push(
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

    // Shopkeeper Low-Poly mannequin behind counter (merged into shop static batch)
    const kx = -1.1;
    const ky = 0.24;
    const kz = 0.45;
    staticParts.push(
      colorizeGeometry(new THREE.BoxGeometry(0.56, 0.68, 0.34), 0x2f7a57, makeTransform(kx, ky + 1.04, kz)),
      colorizeGeometry(new THREE.BoxGeometry(0.48, 0.55, 0.06), 0xf4e8ce, makeTransform(kx, ky + 0.95, kz + 0.18)),
      colorizeGeometry(new THREE.BoxGeometry(0.42, 0.42, 0.42), 0xf2c49b, makeTransform(kx, ky + 1.62, kz)),
      colorizeGeometry(new THREE.ConeGeometry(0.52, 0.28, 10), 0xe0c47e, makeTransform(kx, ky + 1.94, kz)),
      colorizeGeometry(new THREE.BoxGeometry(0.2, 0.7, 0.22), 0x3a322e, makeTransform(kx - 0.14, ky + 0.35, kz)),
      colorizeGeometry(new THREE.BoxGeometry(0.2, 0.7, 0.22), 0x3a322e, makeTransform(kx + 0.14, ky + 0.35, kz))
    );

    // 1 single draw call for the entire Shop Stall structure, corrugated roof, crates & keeper!
    const shopBodyMesh = new THREE.Mesh(
      mergeParts(staticParts),
      this.getVertexColorMaterial()
    );
    shopBodyMesh.castShadow = true;
    shopBodyMesh.receiveShadow = true;
    group.add(shopBodyMesh);

    // Shop Signboard lit organically by the hanging yellow bulb beneath it (MeshStandardMaterial)
    const woodDark = createFlatMat(0x52341e, { roughness: 0.92 });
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
      roughness: 0.65,
      metalness: 0.05,
    });
    const signBoxMat = [woodDark, woodDark, woodDark, woodDark, signFaceMat, woodDark];
    const signMesh = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.45, 0.24), signBoxMat);
    signMesh.position.set(0, 4.32, 2.02);
    signMesh.castShadow = true;
    signMesh.receiveShadow = true;
    group.add(signMesh);

    // Single warm yellow hanging bulb under roof eaves (emissive night beacon visible from afar)
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xffe999,
      emissive: 0xffb833,
      emissiveIntensity: 3.4,
      roughness: 0.2,
      metalness: 0.0,
      fog: false,
    });
    const bulbMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), bulbMat);
    bulbMesh.position.set(0, 2.96, 2.15);
    group.add(bulbMesh);

    // Single warm yellow PointLight with tight ~8m radius illuminating only the Shop Stall
    const lanternLight = new THREE.PointLight(0xffb845, 22, 8.5, 1.75);
    lanternLight.position.set(0, 2.86, 2.18);
    group.add(lanternLight);

    return { group, lanternLight, signMesh };
  }

  // =========================================================================
  // 7. NHÂN VẬT NGƯỜI CHƠI (Low-Poly Thief / Farmer TPS Character with Backpack)
  // =========================================================================
  public static createPlayerModel(): HumanoidRig {
    const group = new THREE.Group();
    group.name = 'PlayerCharacter';

    const bodyPivot = new THREE.Group();
    group.add(bodyPivot);

    const skinMat = createFlatMat(0xf2c199, { roughness: 0.82 });
    const shirtMat = createFlatMat(0x2c3e55, { roughness: 0.85 });
    const vestMat = createFlatMat(0x1f2a3a, { roughness: 0.88 });
    const scarfMat = createFlatMat(0xd9483b, { roughness: 0.8 });
    const pantsMat = createFlatMat(0x363a47, { roughness: 0.9 });
    const bootMat = createFlatMat(0x3d281c, { roughness: 0.88 });
    const hatMat = createFlatMat(0x232d3f, { roughness: 0.85 });
    const hatBandMat = createFlatMat(0xf2be42, { roughness: 0.75 });
    const bagMat = createFlatMat(0x8c633b, { roughness: 0.9 });
    const bagTrimMat = createFlatMat(0x5c3e23, { roughness: 0.9 });
    const eyeMat = createFlatMat(0x16181f, { roughness: 0.4 });

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.66, 0.32), vestMat);
    torso.position.y = 1.07;
    torso.castShadow = true;
    torso.receiveShadow = true;
    bodyPivot.add(torso);

    // Belt + brass buckle
    const belt = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.1, 0.34), bagTrimMat);
    belt.position.y = 0.78;
    bodyPivot.add(belt);

    // Vibrant neck scarf (gives strong readable silhouette in 3rd person)
    const scarf = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.36), scarfMat);
    scarf.position.y = 1.42;
    scarf.castShadow = true;
    bodyPivot.add(scarf);

    // Trailing scarf tail on back
    const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, 0.06), scarfMat);
    scarfTail.position.set(0.12, 1.32, -0.2);
    scarfTail.rotation.x = 0.22;
    bodyPivot.add(scarfTail);

    // Thief Backpack (Balo) on back (-Z local is back, +Z local is forward!)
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

    // Head Group (facing +Z local)
    const head = new THREE.Group();
    head.position.set(0, 1.66, 0);

    const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), skinMat);
    headBox.castShadow = true;
    headBox.receiveShadow = true;
    head.add(headBox);

    // Eyes facing +Z
    for (const ex of [-0.09, 0.09]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.04), eyeMat);
      eye.position.set(ex, 0.03, 0.2);
      head.add(eye);
    }

    // Stylish low-poly cap facing +Z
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

    // Arms (pivoted at shoulder height y = 1.35)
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

    // Held Weapon 1: Dao Chặt Mía (Machete / Knife) attached to right hand
    const vMat = this.getVertexColorMaterial();
    const knifeMesh = new THREE.Mesh(
      mergeParts([
        // Wooden grip handle
        colorizeGeometry(new THREE.BoxGeometry(0.07, 0.22, 0.08), 0x6b4123, makeTransform(0, -0.52, 0.08, Math.PI / 2, 0, 0)),
        // Steel guard collar
        colorizeGeometry(new THREE.BoxGeometry(0.11, 0.04, 0.14), 0x454d59, makeTransform(0, -0.52, 0.2)),
        // Wide machete blade extending forward along +Z
        colorizeGeometry(new THREE.BoxGeometry(0.035, 0.13, 0.62), 0xd4dde8, makeTransform(0, -0.5, 0.52)),
        // Tapered sharp blade tip
        colorizeGeometry(new THREE.ConeGeometry(0.075, 0.22, 4), 0xe6eef7, makeTransform(0, -0.49, 0.9, Math.PI / 2, 0, 0, 0.45, 1, 1)),
      ]),
      vMat
    );
    knifeMesh.castShadow = true;
    knifeMesh.visible = false;
    rightArmPivot.add(knifeMesh);

    // Held Weapon 2: Gậy Khều Sầu Riêng (Long Hooked Bamboo/Wood Pole) attached to right hand
    const stickMesh = new THREE.Mesh(
      mergeParts([
        // Long bamboo/wooden pole (~1.75m extending forward along +Z)
        colorizeGeometry(
          new THREE.CylinderGeometry(0.032, 0.038, 1.75, 6),
          0x8f6638,
          makeTransform(0, -0.5, 0.68, Math.PI / 2, 0, 0)
        ),
        // Grip tape bands near handle
        colorizeGeometry(
          new THREE.CylinderGeometry(0.042, 0.042, 0.26, 6),
          0x3d2a1d,
          makeTransform(0, -0.5, 0.05, Math.PI / 2, 0, 0)
        ),
        // Curved iron durian-picking hook at the far end
        colorizeGeometry(
          new THREE.BoxGeometry(0.045, 0.055, 0.24),
          0xb4c0cf,
          makeTransform(0, -0.48, 1.62)
        ),
        colorizeGeometry(
          new THREE.BoxGeometry(0.045, 0.22, 0.055),
          0xb4c0cf,
          makeTransform(0, -0.58, 1.72)
        ),
      ]),
      vMat
    );
    stickMesh.castShadow = true;
    stickMesh.visible = false;
    rightArmPivot.add(stickMesh);

    bodyPivot.add(leftArmPivot, rightArmPivot);

    // Legs (pivoted at hip height y = 0.74)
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
  // 8. NPC CHỦ RUỘNG ÁO VÀNG (1 ruộng) & TUẦN TRA ÁO XANH (4 ruộng 2x2)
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
  private static npcAlertMat: THREE.MeshLambertMaterial | null = null;
  private static npcStunGeo: THREE.BufferGeometry | null = null;
  private static npcStunMat: THREE.MeshLambertMaterial | null = null;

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
      const uniformHex = isBlue ? 0x2563eb : 0xeab308; // Cobalt Blue patrol vs Bright Yellow farmer
      const pantsHex = isBlue ? 0x1e293b : 0x4b3b2b;

      const torsoParts: THREE.BufferGeometry[] = [
        colorizeGeometry(new THREE.BoxGeometry(0.56, 0.68, 0.34), uniformHex, makeTransform(0, 1.08, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.58, 0.09, 0.36), isBlue ? 0x111827 : 0x3b2a1e, makeTransform(0, 0.78, 0)),
      ];
      if (isBlue) {
        // Crisp light-blue shoulder straps & patrol badge so Blue Guards pop under flashlight!
        torsoParts.push(
          colorizeGeometry(new THREE.BoxGeometry(0.18, 0.05, 0.36), 0x60a5fa, makeTransform(-0.2, 1.43, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.18, 0.05, 0.36), 0x60a5fa, makeTransform(0.2, 1.43, 0)),
          colorizeGeometry(new THREE.BoxGeometry(0.11, 0.11, 0.04), 0xbae6fd, makeTransform(0.13, 1.2, 0.18))
        );
      } else {
        // Rustic cloth collar accent for Yellow Farmers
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
        // Classic Vietnamese straw Nón lá for Yellow Farmers
        headParts.push(
          colorizeGeometry(new THREE.ConeGeometry(0.54, 0.32, 8), 0xe6c87a, makeTransform(0, 0.3, 0))
        );
      } else {
        // Blue security patrol cap with bright crest
        headParts.push(
          colorizeGeometry(new THREE.CylinderGeometry(0.24, 0.26, 0.16, 7), 0x1d4ed8, makeTransform(0, 0.24, 0)),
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
          colorizeGeometry(new THREE.CylinderGeometry(0.044, 0.05, 0.82, 5), 0x262932, makeTransform(0, -0.78, 0.04)),
          colorizeGeometry(
            new THREE.CylinderGeometry(0.042, 0.05, 0.26, 5),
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
    leftArmMesh.castShadow = false;
    leftArmPivot.add(leftArmMesh);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.38, 1.36, 0);
    const gun = new THREE.Group();
    const rightArmAndGunMesh = new THREE.Mesh(cached.rightArmGun, vMat);
    rightArmAndGunMesh.castShadow = false;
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
      legMesh.castShadow = false;
      pivot.add(legMesh);
      return pivot;
    };
    const leftLegPivot = makeLeg(-1);
    const rightLegPivot = makeLeg(1);
    bodyPivot.add(leftLegPivot, rightLegPivot);

    // Shared Alert `!` & Stun Halo geometries/materials across all 24 NPCs (zero duplicate buffers!)
    if (!this.npcAlertGeo || !this.npcAlertMat) {
      this.npcAlertMat = createFlatMat(0xff2e3b, {
        emissive: 0xff2233,
        emissiveIntensity: 1.9,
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
      this.npcStunMat = createFlatMat(0xffe95c, {
        emissive: 0xffd029,
        emissiveIntensity: 2.3,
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
  // 9. ENVIRONMENT SCATTER PROPS (Low-Poly Rocks & Grass Tufts)
  // =========================================================================
  public static getRockGeometry(): THREE.BufferGeometry {
    if (this.rockGeo) return this.rockGeo;
    const raw = jitterVertices(new THREE.DodecahedronGeometry(0.55, 0), 0.22, 13);
    this.rockGeo = colorizeGeometry(raw, 0x76747a, makeTransform(0, 0.26, 0, 0, 0, 0, 1.2, 0.72, 1.0));
    return this.rockGeo;
  }

  public static getGrassTuftGeometry(): THREE.BufferGeometry {
    if (this.grassTuftGeo) return this.grassTuftGeo;
    const parts: THREE.BufferGeometry[] = [];
    const blades = [
      { x: 0, z: 0, rx: 0.15, ry: 0.2, h: 0.36, color: 0x5c8c38 },
      { x: 0.08, z: 0.05, rx: 0.35, ry: 2.1, h: 0.3, color: 0x4b7a2e },
      { x: -0.07, z: 0.06, rx: 0.32, ry: 4.0, h: 0.32, color: 0x6c9c42 },
    ];
    for (const b of blades) {
      parts.push(
        colorizeGeometry(
          new THREE.ConeGeometry(0.055, b.h, 3),
          b.color,
          makeTransform(b.x, b.h * 0.45, b.z, b.rx, b.ry, 0)
        )
      );
    }
    this.grassTuftGeo = mergeParts(parts);
    return this.grassTuftGeo;
  }

  // =========================================================================
  // 10. BỤI CÂY RẬM RẠP (Dense Wild Low-Poly Bush — MeshStandardMaterial)
  // =========================================================================
  public static getDenseBushGeometry(): THREE.BufferGeometry {
    if (this.bushGeo) return this.bushGeo;

    const parts: THREE.BufferGeometry[] = [];
    // Crisp low-poly bush (detail 0 = 20 tris/lobe -> 5x fewer triangles!)
    const lobes = [
      { x: 0, y: 0.64, z: 0, r: 0.84, sx: 1.25, sy: 0.92, sz: 1.18, color: 0x1e4522, seed: 3 },
      { x: 0.52, y: 0.48, z: 0.3, r: 0.6, sx: 1.15, sy: 0.88, sz: 1.1, color: 0x28542a, seed: 17 },
      { x: -0.5, y: 0.5, z: 0.32, r: 0.62, sx: 1.12, sy: 0.85, sz: 1.14, color: 0x18381b, seed: 29 },
      { x: 0.04, y: 0.56, z: -0.52, r: 0.66, sx: 1.2, sy: 0.88, sz: 1.08, color: 0x2f5e2e, seed: 43 },
    ];

    for (const l of lobes) {
      const geo = jitterVertices(new THREE.IcosahedronGeometry(l.r, 0), 0.14, l.seed);
      parts.push(
        colorizeGeometry(
          geo,
          l.color,
          makeTransform(l.x, l.y, l.z, 0, l.seed, 0, l.sx, l.sy, l.sz)
        )
      );
    }

    this.bushGeo = mergeParts(parts);
    return this.bushGeo;
  }

  // =========================================================================
  // 10b. BỤI TO ẨN NẤP RÌA RUỘNG (Tall Concealing Low-Poly Bush — Hides from Guards, NOT Dogs!)
  // =========================================================================
  public static getLargeHidingBushGeometry(): THREE.BufferGeometry {
    if (this.largeHidingBushGeo) return this.largeHidingBushGeo;

    const parts: THREE.BufferGeometry[] = [];
    // Wide lush ring of tall concealing low-poly foliage (detail 0 -> 4.5x fewer triangles!)
    const outerLobes = [
      { x: 1.05, y: 0.92, z: 0.25, r: 1.0, sx: 1.18, sy: 1.15, sz: 1.15, color: 0x1a5c35, seed: 5 },
      { x: -1.02, y: 0.95, z: 0.35, r: 0.98, sx: 1.15, sy: 1.18, sz: 1.12, color: 0x206b3d, seed: 19 },
      { x: 0.22, y: 0.9, z: 1.08, r: 1.0, sx: 1.2, sy: 1.12, sz: 1.1, color: 0x164c2c, seed: 31 },
      { x: -0.26, y: 0.94, z: -1.04, r: 0.98, sx: 1.18, sy: 1.16, sz: 1.12, color: 0x247544, seed: 47 },
      { x: 0.82, y: 0.88, z: -0.8, r: 0.92, sx: 1.14, sy: 1.1, sz: 1.14, color: 0x1d6238, seed: 63 },
      { x: -0.8, y: 0.86, z: -0.82, r: 0.9, sx: 1.12, sy: 1.12, sz: 1.1, color: 0x144528, seed: 79 },
      { x: 0, y: 1.74, z: 0, r: 1.22, sx: 1.38, sy: 0.88, sz: 1.38, color: 0x2a824c, seed: 97 },
    ];

    for (const l of outerLobes) {
      const geo = jitterVertices(new THREE.IcosahedronGeometry(l.r, 0), 0.14, l.seed);
      parts.push(
        colorizeGeometry(
          geo,
          l.color,
          makeTransform(l.x, l.y, l.z, 0, l.seed * 0.7, 0, l.sx, l.sy, l.sz)
        )
      );
    }

    const accents = [
      [1.45, 1.35, 0.4],
      [-1.42, 1.32, 0.48],
      [0.32, 1.38, 1.46],
      [-0.38, 1.36, -1.42],
    ];
    for (const [ax, ay, az] of accents) {
      parts.push(
        colorizeGeometry(
          new THREE.OctahedronGeometry(0.14, 0),
          0x6ee7b7,
          makeTransform(ax, ay, az)
        )
      );
    }

    this.largeHidingBushGeo = mergeParts(parts);
    return this.largeHidingBushGeo;
  }

  // =========================================================================
  // 11. NHÂN VẬT THU MUA NGẪU NHIÊN TRONG RUỘNG (Safe Buyer NPC + Hanging Lantern)
  // =========================================================================
  public static createBuyerNPC(): BuyerNPCObject {
    const group = new THREE.Group();
    group.name = 'BuyerNPC';

    const parts: THREE.BufferGeometry[] = [];

    // Friendly Low-Poly Buyer standing at (0, 0, 0) facing +Z
    parts.push(
      // Torso (emerald rural jacket) & warm apron
      colorizeGeometry(new THREE.BoxGeometry(0.56, 0.68, 0.34), 0x2d7d57, makeTransform(0, 1.08, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.46, 0.54, 0.06), 0xf2e6cc, makeTransform(0, 0.99, 0.19)),
      // Head & eyes
      colorizeGeometry(new THREE.BoxGeometry(0.42, 0.42, 0.42), 0xf0c197, makeTransform(0, 1.66, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.06, 0.06, 0.04), 0x18181f, makeTransform(-0.09, 1.69, 0.21)),
      colorizeGeometry(new THREE.BoxGeometry(0.06, 0.06, 0.04), 0x18181f, makeTransform(0.09, 1.69, 0.21)),
      // Wide Vietnamese straw hat (Nón lá)
      colorizeGeometry(new THREE.ConeGeometry(0.56, 0.3, 10), 0xe3c782, makeTransform(0, 1.98, 0)),
      // Arms (slightly outstretched welcoming)
      colorizeGeometry(new THREE.BoxGeometry(0.18, 0.54, 0.18), 0x2d7d57, makeTransform(-0.37, 1.1, 0.08, -0.32, 0, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.18, 0.54, 0.18), 0x2d7d57, makeTransform(0.37, 1.1, 0.08, -0.32, 0, 0)),
      // Legs & boots
      colorizeGeometry(new THREE.BoxGeometry(0.21, 0.72, 0.22), 0x353238, makeTransform(-0.15, 0.36, 0)),
      colorizeGeometry(new THREE.BoxGeometry(0.21, 0.72, 0.22), 0x353238, makeTransform(0.15, 0.36, 0))
    );

    // Rustic produce basket / crate + market red scale beside Buyer
    parts.push(
      colorizeGeometry(new THREE.BoxGeometry(1.25, 0.62, 0.9), 0x8f6239, makeTransform(1.05, 0.31, 0.25)),
      colorizeGeometry(new THREE.BoxGeometry(0.4, 0.34, 0.32), 0xd43b31, makeTransform(1.05, 0.79, 0.25)),
      colorizeGeometry(new THREE.CylinderGeometry(0.22, 0.15, 0.08, 8), 0xc4cbd4, makeTransform(1.05, 1.0, 0.25)),
      colorizeGeometry(new THREE.BoxGeometry(0.95, 0.48, 0.8), 0x7d5330, makeTransform(-1.02, 0.24, 0.28))
    );

    // Sample corn cobs inside left crate
    const cobGeo = this.getCornGeometries().cob;
    for (let i = 0; i < 3; i++) {
      const c = cobGeo.clone();
      c.applyMatrix4(makeTransform(-1.2 + i * 0.2, 0.54, 0.28, 1.15, i * 0.6, 0.35, 0.88, 0.88, 0.88));
      parts.push(c);
    }

    // Wooden lantern pole beside the Buyer holding the warm night beacon bulb
    parts.push(
      colorizeGeometry(new THREE.BoxGeometry(0.16, 2.95, 0.16), 0x593a21, makeTransform(-1.15, 1.475, -0.55)),
      colorizeGeometry(new THREE.BoxGeometry(0.95, 0.12, 0.12), 0x6e4a2b, makeTransform(-0.72, 2.86, -0.55)),
      colorizeGeometry(new THREE.CylinderGeometry(0.02, 0.02, 0.32, 4), 0x362417, makeTransform(-0.35, 2.66, -0.55)),
      colorizeGeometry(new THREE.ConeGeometry(0.28, 0.14, 8), 0x26313a, makeTransform(-0.35, 2.52, -0.55))
    );

    const buyerMesh = new THREE.Mesh(mergeParts(parts), this.getVertexColorMaterial());
    buyerMesh.castShadow = true;
    buyerMesh.receiveShadow = true;
    group.add(buyerMesh);

    // Rustic wooden placard hanging on the pole ("THU MUA — AN TOÀN")
    const woodDark = createFlatMat(0x52341e, { roughness: 0.9 });
    const signTex = createProceduralSignTexture(
      'THU MUA',
      'KHU AN TOÀN • BÁN & MUA ĐỒ',
      '#1d2b24',
      '#f5c642',
      '#ffe885',
      '#86efac'
    );
    const signMat = new THREE.MeshLambertMaterial({
      map: signTex,
    });
    const signBoard = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.64, 0.1),
      [woodDark, woodDark, woodDark, woodDark, signMat, signMat]
    );
    signBoard.position.set(-1.15, 2.15, -0.35);
    signBoard.castShadow = true;
    group.add(signBoard);

    // Warm glowing yellow bulb (fog: false pinpoint beacon visible across the dark fields)
    const bulbMat = new THREE.MeshLambertMaterial({
      color: 0xffe999,
      emissive: 0xffb833,
      emissiveIntensity: 3.6,
      fog: false,
    });
    const bulbMesh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), bulbMat);
    bulbMesh.position.set(-0.35, 2.38, -0.55);
    group.add(bulbMesh);

    // Warm yellow PointLight (~9.5m glow) illuminating the Buyer's Safe Zone clearing
    const lanternLight = new THREE.PointLight(0xffb845, 24, 10.5, 1.65);
    lanternLight.position.set(-0.35, 2.3, -0.45);
    group.add(lanternLight);

    return { group, lanternLight };
  }

  // =========================================================================
  // 12. CHÓ BẢO VỆ LOW-POLY (Companion Guard Dog with Spinning Stun Stars)
  // =========================================================================
  public static createDogModel(): DogRig {
    const group = new THREE.Group();
    group.name = 'GuardDog';

    const bodyPivot = new THREE.Group();
    group.add(bodyPivot);

    const vMat = this.getVertexColorMaterial();

    // Muscular tawny-brown dog torso + dark saddle patch + red collar (1 draw call)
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

    // Head + snout + pointed ears + black nose (facing +Z)
    const headPivot = new THREE.Group();
    headPivot.position.set(0, 0.56, 0.42);
    const headMesh = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.BoxGeometry(0.3, 0.28, 0.3), 0x7a4e2b, makeTransform(0, 0.04, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.18, 0.15, 0.24), 0x5c391e, makeTransform(0, -0.01, 0.22)),
        colorizeGeometry(new THREE.BoxGeometry(0.08, 0.06, 0.06), 0x161418, makeTransform(0, 0.03, 0.35)),
        // Pointed alert ears
        colorizeGeometry(new THREE.ConeGeometry(0.065, 0.16, 4), 0x3b2416, makeTransform(-0.1, 0.23, -0.02)),
        colorizeGeometry(new THREE.ConeGeometry(0.065, 0.16, 4), 0x3b2416, makeTransform(0.1, 0.23, -0.02)),
      ]),
      vMat
    );
    headMesh.castShadow = true;
    headPivot.add(headMesh);

    // Faint glowing amber-red eyes so player spots the dog glinting in the dark!
    const eyeMat = createFlatMat(0xffa040, {
      emissive: 0xff5a1f,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    });
    const leftEye = new THREE.BoxGeometry(0.055, 0.055, 0.04);
    leftEye.applyMatrix4(makeTransform(-0.08, 0.08, 0.15));
    const rightEye = new THREE.BoxGeometry(0.055, 0.055, 0.04);
    rightEye.applyMatrix4(makeTransform(0.08, 0.08, 0.15));
    headPivot.add(new THREE.Mesh(mergeParts([leftEye.toNonIndexed(), rightEye.toNonIndexed()]), eyeMat));
    bodyPivot.add(headPivot);

    // 4 Articulated Legs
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

    // Tail
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0, 0.54, -0.35);
    const tailMesh = new THREE.Mesh(
      colorizeGeometry(new THREE.BoxGeometry(0.08, 0.08, 0.32), 0x3b2416, makeTransform(0, 0.06, -0.14, 0.45, 0, 0)),
      vMat
    );
    tailPivot.add(tailMesh);
    bodyPivot.add(tailPivot);

    // Spinning golden dizzy stars halo above head (visible ONLY when STUNNED!)
    const stunHalo = new THREE.Group();
    stunHalo.position.set(0, 1.08, 0.32);
    stunHalo.visible = false;

    const starMat = createFlatMat(0xffe95c, {
      emissive: 0xffd029,
      emissiveIntensity: 2.2,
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
  // 13. SHARED LIGHTWEIGHT PROPS FOR GLTF CHARACTERS (Role Ring, Tools, Gun, Stun Halo)
  // =========================================================================

  public static createRoleGroundRing(
    colorHex: number,
    innerRadius = 0.46,
    outerRadius = 0.62,
    opacity = 0.62
  ): THREE.Mesh {
    const geo = new THREE.RingGeometry(innerRadius, outerRadius, 18);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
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

    const starMat = createFlatMat(0xffe95c, {
      emissive: 0xffd029,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    const starParts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI * 2) / 3;
      const g = new THREE.OctahedronGeometry(0.105, 0);
      g.applyMatrix4(makeTransform(Math.cos(a) * 0.34, 0, Math.sin(a) * 0.34));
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
    const vMat = this.getVertexColorMaterial();

    const knife = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.BoxGeometry(0.06, 0.16, 0.07), 0x4a2f1b, makeTransform(0, 0, 0.02)),
        colorizeGeometry(new THREE.BoxGeometry(0.09, 0.04, 0.12), 0x9ca3af, makeTransform(0, 0.06, 0.08)),
        colorizeGeometry(new THREE.BoxGeometry(0.035, 0.1, 0.44), 0xe2e8f0, makeTransform(0, 0.05, 0.32)),
      ]),
      vMat
    );
    knife.visible = false;

    const stick = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.CylinderGeometry(0.032, 0.036, 1.05, 6), 0x7a5027, makeTransform(0, 0.05, 0.45, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.045, 0.09, 0.16), 0xd4a34c, makeTransform(0, 0.09, 0.96, 0.45, 0, 0)),
      ]),
      vMat
    );
    stick.visible = false;

    const gun = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.BoxGeometry(0.11, 0.14, 0.46), 0x22262e, makeTransform(0, 0, 0.18)),
        colorizeGeometry(new THREE.CylinderGeometry(0.035, 0.035, 0.32, 6), 0x4b5563, makeTransform(0, 0.02, 0.48, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.BoxGeometry(0.09, 0.14, 0.1), 0x4a311d, makeTransform(0, -0.09, 0.04)),
      ]),
      vMat
    );
    gun.visible = false;

    const flashlight = new THREE.Mesh(
      mergeParts([
        colorizeGeometry(new THREE.CylinderGeometry(0.042, 0.038, 0.24, 6), 0x1e293b, makeTransform(0, 0, 0.08, Math.PI / 2, 0, 0)),
        colorizeGeometry(new THREE.CylinderGeometry(0.055, 0.044, 0.07, 6), 0xfef08a, makeTransform(0, 0, 0.22, Math.PI / 2, 0, 0)),
      ]),
      vMat
    );
    flashlight.visible = false;

    return { knife, stick, gun, flashlight };
  }
}
