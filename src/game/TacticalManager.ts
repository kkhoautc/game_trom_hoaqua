import * as THREE from 'three';
import type {
  EmoteBroadcastPayload,
  GuardSensorAlert,
  MapEventState,
  RemotePlayerMinimapSnapshot,
  TacticalGadgetKey,
  TacticalWorldSnapshot,
} from '../types';
import type { PlayerRole } from '../network/ApiClient';
import { ModelLoader, type LoadedCharacterInstance } from './ModelLoader';
import { PBRTextures } from './PBRTextures';
import { ProceduralAssets, type HumanoidRig } from './ProceduralAssets';
import type { WorldBuilder } from './WorldBuilder';

interface BaitMeshView {
  id: string;
  group: THREE.Group;
  x: number;
  z: number;
  ring: THREE.Mesh;
}

interface SmokeMeshView {
  id: string;
  group: THREE.Group;
  x: number;
  z: number;
  radius: number;
}

interface CloneMeshView {
  id: string;
  ownerName: string;
  modelFile: string;
  rig: HumanoidRig;
  gltf: LoadedCharacterInstance | null;
  nametag: THREE.Sprite;
  beamMesh: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentYaw: number;
  targetYaw: number;
  isJumping: boolean;
}

interface TrapMeshView {
  id: string;
  group: THREE.Group;
  ring: THREE.Mesh;
  x: number;
  z: number;
}

interface FloatingBannerView {
  sprite: THREE.Sprite;
  age: number;
  maxAge: number;
  followSocketId?: string;
  baseX: number;
  baseZ: number;
}

interface OfflineTacticalClone {
  id: string;
  ownerName: string;
  modelFile: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;
  remainingSec: number;
}

/**
 * Renders & simulates all Phase B 3D Tactical Gadgets, Dynamic Map Events (Golden Durian Beacon,
 * Blood Moon visuals), Decoy Clones (.gltf identical to owner!), Smoke Clouds, Meat Baits,
 * Bear Traps, Whistle Marks & 3D Floating Quick-Chat Emote Bubbles.
 *
 * Works seamlessly in BOTH Online (synced from server `room:tactical` & `event:state`)
 * and Offline (local simulation)!
 */
export class TacticalManager {
  private readonly rootGroup = new THREE.Group();
  private readonly baits = new Map<string, BaitMeshView>();
  private readonly smokes = new Map<string, SmokeMeshView>();
  private readonly clones = new Map<string, CloneMeshView>();
  private readonly traps = new Map<string, TrapMeshView>();
  private readonly floatingBanners: FloatingBannerView[] = [];

  // Golden Durian Event 3D Beacon (reused single group + 1 PointLight -> 0 extra allocations!)
  private readonly goldenGroup = new THREE.Group();
  private readonly goldenFruit: THREE.Mesh;
  private readonly goldenBeam: THREE.Mesh;
  private readonly goldenRing: THREE.Mesh;
  private readonly goldenLight: THREE.PointLight;

  // Shared geometries & volumetric PBR materials
  private readonly cloneBeamGeo: THREE.BufferGeometry;
  private readonly smokeSpriteMat: THREE.SpriteMaterial;

  // Latest state
  private mapEvent: MapEventState = {
    kind: 'none',
    remainingSec: 0,
    rewardMultiplier: 1,
    wolfSpeedMultiplier: 1,
    goldenDurian: null,
  };
  private latestSnapshot: TacticalWorldSnapshot = {
    baits: [],
    smokes: [],
    clones: [],
    traps: [],
    whistleMarks: [],
  };

  // Offline local gadget simulation state
  private offlineBaits: Array<{ id: string; x: number; z: number; remainingSec: number }> = [];
  private offlineSmokes: Array<{
    id: string;
    x: number;
    z: number;
    radius: number;
    remainingSec: number;
  }> = [];
  private offlineClones: OfflineTacticalClone[] = [];
  private offlineSeq = 1;

  // Client-side cooldown display tracker (for HUD gadget bar)
  private readonly localCooldownEnds: Record<TacticalGadgetKey, number> = {
    bait: 0,
    smoke: 0,
    clone: 0,
    trap: 0,
    whistle: 0,
  };

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: WorldBuilder
  ) {
    this.rootGroup.name = 'TacticalManagerRoot';
    this.scene.add(this.rootGroup);
    this.cloneBeamGeo = this.createCloneBeamGeo(26, (20 * Math.PI) / 180);
    this.smokeSpriteMat = new THREE.SpriteMaterial({
      map: PBRTextures.getSmokePuffTexture(),
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });

    // Build reusable 24k Metallic Gold Spiky Durian Event Beacon (catches UnrealBloom!)
    this.goldenGroup.visible = false;
    this.goldenFruit = new THREE.Mesh(
      ProceduralAssets.getDurianGeometries().fruit,
      new THREE.MeshStandardMaterial({
        color: 0xffd700,
        metalness: 0.92,
        roughness: 0.16,
        emissive: 0xffa800,
        emissiveIntensity: 1.5,
        envMapIntensity: 1.8,
      })
    );
    this.goldenFruit.scale.setScalar(2.05);
    this.goldenFruit.position.y = 1.32;
    this.goldenFruit.castShadow = true;
    this.goldenGroup.add(this.goldenFruit);

    const goldenAura = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: PBRTextures.getSoftGlowTexture(),
        color: 0xfde047,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    goldenAura.position.y = 1.35;
    goldenAura.scale.set(4.5, 4.5, 1);
    this.goldenGroup.add(goldenAura);

    const beamGeo = new THREE.CylinderGeometry(0.45, 1.45, 36, 18, 1, true);
    beamGeo.translate(0, 18, 0);
    this.goldenBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    this.goldenGroup.add(this.goldenBeam);

    this.goldenRing = ProceduralAssets.createRoleGroundRing(0xfde047, 1.4, 2.05, 0.85);
    this.goldenGroup.add(this.goldenRing);

    this.goldenLight = new THREE.PointLight(0xfde047, 0, 26, 1.45);
    this.goldenLight.position.set(0, 2.3, 0);
    this.goldenGroup.add(this.goldenLight);

    this.rootGroup.add(this.goldenGroup);
  }

  private createCloneBeamGeo(length: number, halfFov: number): THREE.BufferGeometry {
    const r = length * Math.tan(halfFov);
    const geo = new THREE.ConeGeometry(r, length, 12, 1, true);
    geo.translate(0, -length * 0.5, 0);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, Math.min(1, pos.getZ(i) / length));
      const v = Math.pow(1 - t, 1.45);
      colors[i * 3] = v;
      colors[i * 3 + 1] = v;
      colors[i * 3 + 2] = v;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  private createTextSprite(
    text: string,
    bgColor: string,
    borderColor: string,
    textColor: string,
    scaleX = 2.6,
    scaleY = 0.62
  ): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 84;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = bgColor;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.roundRect(10, 10, canvas.width - 20, canvas.height - 20, 18);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.font = 'bold 24px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.slice(0, 28), canvas.width / 2, canvas.height / 2 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, fog: false })
    );
    sprite.scale.set(scaleX, scaleY, 1);
    return sprite;
  }

  public setLocalCooldown(gadget: TacticalGadgetKey, cooldownSec: number): void {
    this.localCooldownEnds[gadget] = performance.now() + cooldownSec * 1000;
  }

  public getLocalCooldownRemaining(gadget: TacticalGadgetKey): number {
    const remMs = this.localCooldownEnds[gadget] - performance.now();
    return remMs > 0 ? Math.ceil(remMs / 1000) : 0;
  }

  public getAllCooldowns(): Record<TacticalGadgetKey, number> {
    return {
      bait: this.getLocalCooldownRemaining('bait'),
      smoke: this.getLocalCooldownRemaining('smoke'),
      clone: this.getLocalCooldownRemaining('clone'),
      trap: this.getLocalCooldownRemaining('trap'),
      whistle: this.getLocalCooldownRemaining('whistle'),
    };
  }

  public setMapEventState(state: MapEventState): void {
    this.mapEvent = state;
    if (state.kind === 'golden_durian' && state.goldenDurian) {
      this.goldenGroup.visible = true;
      this.goldenGroup.position.set(state.goldenDurian.x, 0, state.goldenDurian.z);
      this.goldenLight.intensity = 42;
    } else {
      this.goldenGroup.visible = false;
      this.goldenLight.intensity = 0;
    }
  }

  public getMapEventState(): MapEventState {
    return this.mapEvent;
  }

  public isNearGoldenDurian(pos: THREE.Vector3): boolean {
    if (this.mapEvent.kind !== 'golden_durian' || !this.mapEvent.goldenDurian) return false;
    const gd = this.mapEvent.goldenDurian;
    return Math.hypot(pos.x - gd.x, pos.z - gd.z) <= 3.6;
  }

  /** Local Offline Gadget activation so Offline Thief can ALSO throw Bait, Smoke, and Clone! */
  public triggerOfflineGadget(
    gadget: TacticalGadgetKey,
    origin: THREE.Vector3,
    dirX: number,
    dirZ: number,
    modelFile: string
  ): { ok: boolean; error?: string; cooldownSec?: number } {
    const rem = this.getLocalCooldownRemaining(gadget);
    if (rem > 0) return { ok: false, error: `Đang hồi chiêu (${rem}s)...` };

    const len = Math.hypot(dirX, dirZ) || 1;
    const fx = dirX / len;
    const fz = dirZ / len;

    if (gadget === 'bait') {
      this.setLocalCooldown('bait', 16);
      this.offlineBaits.push({
        id: `off_bait_${this.offlineSeq++}`,
        x: Math.max(-75, Math.min(75, origin.x + fx * 4.8)),
        z: Math.max(-75, Math.min(75, origin.z + fz * 4.8)),
        remainingSec: 4.5,
      });
      return { ok: true, cooldownSec: 16 };
    }
    if (gadget === 'smoke') {
      this.setLocalCooldown('smoke', 20);
      this.offlineSmokes.push({
        id: `off_smoke_${this.offlineSeq++}`,
        x: Math.max(-75, Math.min(75, origin.x + fx * 1.8)),
        z: Math.max(-75, Math.min(75, origin.z + fz * 1.8)),
        radius: 6.5,
        remainingSec: 6.5,
      });
      return { ok: true, cooldownSec: 20 };
    }
    if (gadget === 'clone') {
      this.setLocalCooldown('clone', 24);
      this.offlineClones.push({
        id: `off_clone_${this.offlineSeq++}`,
        ownerName: 'Phân Thân',
        modelFile,
        x: Math.max(-75, Math.min(75, origin.x + fx * 0.7)),
        y: 0,
        z: Math.max(-75, Math.min(75, origin.z + fz * 0.7)),
        yaw: Math.atan2(fx, fz),
        isJumping: false,
        jumpElapsed: 0,
        jumpCooldown: 0,
        remainingSec: 7.0,
      });
      return { ok: true, cooldownSec: 24 };
    }
    return { ok: false, error: 'Kỹ năng này dùng trong chế độ Online (Phe Bảo Vệ)!' };
  }

  /** Lets Offline Bot Thieves drop visible Meat Bait, Smoke Bombs & Decoy Clones! */
  public spawnOfflineBotGadget(
    gadget: 'bait' | 'smoke' | 'clone',
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    ownerName: string,
    modelFile: string
  ): void {
    const len = Math.hypot(dirX, dirZ) || 1;
    const fx = dirX / len;
    const fz = dirZ / len;
    if (gadget === 'bait') {
      this.offlineBaits.push({
        id: `off_bot_bait_${this.offlineSeq++}`,
        x: Math.max(-75, Math.min(75, x + fx * 4.8)),
        z: Math.max(-75, Math.min(75, z + fz * 4.8)),
        remainingSec: 4.5,
      });
    } else if (gadget === 'smoke') {
      this.offlineSmokes.push({
        id: `off_bot_smoke_${this.offlineSeq++}`,
        x: Math.max(-75, Math.min(75, x + fx * 1.4)),
        z: Math.max(-75, Math.min(75, z + fz * 1.4)),
        radius: 6.5,
        remainingSec: 6.5,
      });
    } else if (gadget === 'clone') {
      this.offlineClones.push({
        id: `off_bot_clone_${this.offlineSeq++}`,
        ownerName,
        modelFile,
        x: Math.max(-75, Math.min(75, x + fx * 0.7)),
        y: 0,
        z: Math.max(-75, Math.min(75, z + fz * 0.7)),
        yaw: Math.atan2(fx, fz),
        isJumping: false,
        jumpElapsed: 0,
        jumpCooldown: 0,
        remainingSec: 7.0,
      });
    }
  }

  public syncSnapshot(snapshot: TacticalWorldSnapshot): void {
    this.latestSnapshot = snapshot;
    this.reconcileMeshes(snapshot);
  }

  private reconcileMeshes(snapshot: TacticalWorldSnapshot): void {
    // 1. Baits (🥩)
    const activeBaits = new Set<string>();
    for (const b of snapshot.baits) {
      activeBaits.add(b.id);
      if (!this.baits.has(b.id)) {
        const group = new THREE.Group();
        const meat = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.32, 1),
          new THREE.MeshStandardMaterial({
            color: 0xb91c1c,
            emissive: 0x5c1111,
            emissiveIntensity: 0.55,
            roughness: 0.35,
          })
        );
        meat.scale.set(1.25, 0.72, 0.95);
        meat.position.y = 0.25;
        meat.castShadow = true;
        const bone = new THREE.Mesh(
          new THREE.CylinderGeometry(0.058, 0.058, 0.68, 10),
          new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.55 })
        );
        bone.rotation.z = Math.PI / 2;
        bone.position.y = 0.25;
        bone.castShadow = true;
        const ring = ProceduralAssets.createRoleGroundRing(0xf97316, 0.55, 0.85, 0.72);
        group.add(meat, bone, ring);
        group.position.set(b.x, 0, b.z);
        this.rootGroup.add(group);
        this.baits.set(b.id, { id: b.id, group, x: b.x, z: b.z, ring });
      }
    }
    for (const [id, v] of this.baits.entries()) {
      if (!activeBaits.has(id)) {
        this.rootGroup.remove(v.group);
        this.baits.delete(id);
      }
    }

    // 2. Smoke Clouds (💨)
    const activeSmokes = new Set<string>();
    for (const s of snapshot.smokes) {
      activeSmokes.add(s.id);
      if (!this.smokes.has(s.id)) {
        const group = new THREE.Group();
        // 15 soft billowing volumetric smoke cloud sprites
        const offsets = [
          [0, 1.8, 0, 5.6],
          [2.3, 1.4, 1.2, 4.9],
          [-2.2, 1.5, 1.5, 5.1],
          [1.8, 1.3, -2.1, 4.8],
          [-2.0, 1.4, -1.8, 5.2],
          [0.5, 2.9, 0.6, 4.6],
          [-1.0, 2.7, -0.9, 4.5],
          [2.8, 2.0, -0.4, 4.2],
          [-2.8, 1.9, -0.2, 4.3],
          [0.1, 1.5, 2.6, 4.4],
          [-0.2, 1.5, -2.6, 4.4],
          [1.3, 2.4, 1.9, 4.0],
          [-1.5, 2.3, -1.7, 4.1],
        ];
        for (const [ox, oy, oz, sc] of offsets) {
          const puff = new THREE.Sprite(this.smokeSpriteMat);
          puff.position.set(ox, oy, oz);
          puff.scale.set(sc, sc * 0.85, 1);
          group.add(puff);
        }
        group.position.set(s.x, 0, s.z);
        this.rootGroup.add(group);
        this.smokes.set(s.id, { id: s.id, group, x: s.x, z: s.z, radius: s.radius });
      }
    }
    for (const [id, v] of this.smokes.entries()) {
      if (!activeSmokes.has(id)) {
        this.rootGroup.remove(v.group);
        this.smokes.delete(id);
      }
    }

    // 3. Decoy Clones (🪞 exact GLTF copy of Thief!)
    const activeClones = new Set<string>();
    for (const c of snapshot.clones) {
      activeClones.add(c.id);
      const existing = this.clones.get(c.id);
      if (existing) {
        existing.targetPos.set(c.x, c.y, c.z);
        existing.targetYaw = c.yaw;
        existing.isJumping = c.isJumping;
      } else {
        this.spawnCloneMesh(c);
      }
    }
    for (const id of Array.from(this.clones.keys())) {
      if (!activeClones.has(id)) {
        this.removeCloneMesh(id);
      }
    }

    // 4. Bear Traps (🪤)
    const activeTraps = new Set<string>();
    for (const t of snapshot.traps) {
      activeTraps.add(t.id);
      if (!this.traps.has(t.id)) {
        const group = new THREE.Group();
        const steelMat = new THREE.MeshStandardMaterial({
          color: 0x64748b,
          metalness: 0.82,
          roughness: 0.28,
        });
        const jaw = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.075, 10, 20), steelMat);
        jaw.rotation.x = Math.PI / 2;
        jaw.position.y = 0.08;
        jaw.castShadow = true;
        const plate = new THREE.Mesh(
          new THREE.CylinderGeometry(0.24, 0.24, 0.05, 14),
          new THREE.MeshStandardMaterial({
            color: 0xdc2626,
            metalness: 0.4,
            roughness: 0.35,
            emissive: 0xef4444,
            emissiveIntensity: 1.4,
          })
        );
        plate.position.y = 0.05;
        const ring = ProceduralAssets.createRoleGroundRing(0x38bdf8, 0.55, 0.68, 0.62);
        group.add(jaw, plate, ring);
        group.position.set(t.x, 0, t.z);
        this.rootGroup.add(group);
        this.traps.set(t.id, { id: t.id, group, ring, x: t.x, z: t.z });
      }
    }
    for (const [id, v] of this.traps.entries()) {
      if (!activeTraps.has(id)) {
        this.rootGroup.remove(v.group);
        this.traps.delete(id);
      }
    }
  }

  private spawnCloneMesh(c: TacticalWorldSnapshot['clones'][number]): void {
    const rig = ProceduralAssets.createPlayerModel();
    const nametag = this.createTextSprite(
      c.ownerName,
      'rgba(30, 20, 12, 0.78)',
      'rgba(251, 191, 36, 0.68)',
      '#fde68a',
      1.08,
      0.26
    );
    (nametag.material as THREE.SpriteMaterial).opacity = 0.78;
    nametag.position.set(0, 2.15, 0);
    rig.group.add(nametag);

    const beamMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      color: 0xffe49c,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    const beamMesh = new THREE.Mesh(this.cloneBeamGeo, beamMat);
    beamMesh.position.set(0.28, 1.32, 0.28);
    beamMesh.rotation.x = 0.05;
    rig.group.add(beamMesh);

    const pos = new THREE.Vector3(c.x, c.y, c.z);
    rig.group.position.copy(pos);
    rig.group.rotation.y = c.yaw;
    this.rootGroup.add(rig.group);

    const view: CloneMeshView = {
      id: c.id,
      ownerName: c.ownerName,
      modelFile: c.modelFile,
      rig,
      gltf: null,
      nametag,
      beamMesh,
      beamMat,
      currentPos: pos.clone(),
      targetPos: pos.clone(),
      currentYaw: c.yaw,
      targetYaw: c.yaw,
      isJumping: c.isJumping,
    };
    this.clones.set(c.id, view);

    void ModelLoader.loadCharacterInstance(c.modelFile, {
      targetHeight: 1.72,
      castShadow: true,
      receiveShadow: true,
    }).then((inst) => {
      if (!inst || this.clones.get(c.id) !== view) {
        inst?.dispose();
        return;
      }
      view.gltf = inst;
      view.rig.bodyPivot.visible = false;
      view.rig.group.add(inst.root);
    });
  }

  private removeCloneMesh(id: string): void {
    const c = this.clones.get(id);
    if (!c) return;
    c.gltf?.dispose();
    (c.nametag.material as THREE.SpriteMaterial).map?.dispose();
    (c.nametag.material as THREE.SpriteMaterial).dispose();
    c.beamMat.dispose();
    this.rootGroup.remove(c.rig.group);
    this.clones.delete(id);
  }

  public spawnEmoteBubble(
    payload: EmoteBroadcastPayload,
    isLocal: boolean
  ): void {
    const bg = payload.role === 'guard' ? 'rgba(12, 36, 62, 0.94)' : 'rgba(46, 30, 10, 0.94)';
    const border = payload.role === 'guard' ? '#38bdf8' : '#fbbf24';
    const sprite = this.createTextSprite(payload.text, bg, border, '#ffffff', 3.35, 0.82);
    sprite.position.set(payload.x, 2.95, payload.z);
    this.rootGroup.add(sprite);
    this.floatingBanners.push({
      sprite,
      age: 0,
      maxAge: 3.3,
      followSocketId: isLocal ? '__LOCAL__' : payload.senderSocketId,
      baseX: payload.x,
      baseZ: payload.z,
    });
  }

  public spawnDamagePopup(
    x: number,
    y: number,
    z: number,
    damage: number,
    isHeadshot: boolean
  ): void {
    const label = isHeadshot ? `💀 -${damage} ĐẦU!` : `-${damage} HP`;
    const bg = isHeadshot ? 'rgba(127, 29, 29, 0.94)' : 'rgba(15, 23, 42, 0.88)';
    const border = isHeadshot ? '#facc15' : '#f87171';
    const fg = isHeadshot ? '#fef08a' : '#fecaca';
    const sprite = this.createTextSprite(
      label,
      bg,
      border,
      fg,
      isHeadshot ? 2.55 : 1.75,
      isHeadshot ? 0.64 : 0.46
    );
    const jx = (Math.random() - 0.5) * 0.45;
    const jz = (Math.random() - 0.5) * 0.45;
    sprite.position.set(x + jx, y + (isHeadshot ? 2.15 : 1.75), z + jz);
    this.rootGroup.add(sprite);
    this.floatingBanners.push({
      sprite,
      age: 0,
      maxAge: isHeadshot ? 1.15 : 0.78,
      baseX: x + jx,
      baseZ: z + jz,
    });
  }

  public spawnWorldTaunt(x: number, z: number, text: string): void {
    const sprite = this.createTextSprite(
      text,
      'rgba(60, 15, 45, 0.92)',
      '#f472b6',
      '#fdf2f8',
      3.4,
      0.78
    );
    sprite.position.set(x, 2.1, z);
    this.rootGroup.add(sprite);
    this.floatingBanners.push({
      sprite,
      age: 0,
      maxAge: 2.5,
      baseX: x,
      baseZ: z,
    });
  }

  public update(
    dt: number,
    elapsed: number,
    localRole: PlayerRole,
    localPos: THREE.Vector3,
    isOnline: boolean,
    resolveRemotePos?: (socketId: string) => { x: number; z: number } | null
  ): void {
    // 1. Offline local simulation for Baits, Smokes & Decoy Clones
    if (!isOnline) {
      for (let i = this.offlineBaits.length - 1; i >= 0; i--) {
        this.offlineBaits[i].remainingSec -= dt;
        if (this.offlineBaits[i].remainingSec <= 0) this.offlineBaits.splice(i, 1);
      }
      for (let i = this.offlineSmokes.length - 1; i >= 0; i--) {
        this.offlineSmokes[i].remainingSec -= dt;
        if (this.offlineSmokes[i].remainingSec <= 0) this.offlineSmokes.splice(i, 1);
      }
      for (let i = this.offlineClones.length - 1; i >= 0; i--) {
        const c = this.offlineClones[i];
        c.remainingSec -= dt;
        if (c.remainingSec <= 0) {
          this.offlineClones.splice(i, 1);
          continue;
        }
        if (c.jumpCooldown > 0) c.jumpCooldown = Math.max(0, c.jumpCooldown - dt);
        const fx = Math.sin(c.yaw);
        const fz = Math.cos(c.yaw);
        if (
          !c.isJumping &&
          c.jumpCooldown <= 0 &&
          this.world.isInteriorFenceAhead(c.x, c.z, fx, fz, 0.95, 0.45)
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
        const posVec = new THREE.Vector3(c.x + fx * 7.6 * dt, c.y, c.z + fz * 7.6 * dt);
        this.world.resolveCircleCollision(posVec, 0.45);
        c.x = posVec.x;
        c.z = posVec.z;
      }

      this.latestSnapshot = {
        baits: this.offlineBaits.map((b) => ({ ...b, ownerSocketId: 'local' })),
        smokes: this.offlineSmokes.map((s) => ({ ...s, ownerSocketId: 'local' })),
        clones: this.offlineClones.map((c) => ({
          id: c.id,
          ownerSocketId: 'local',
          ownerName: c.ownerName,
          modelFile: c.modelFile,
          x: c.x,
          y: c.y,
          z: c.z,
          yaw: c.yaw,
          isJumping: c.isJumping,
          remainingSec: c.remainingSec,
        })),
        traps: [],
        whistleMarks: [],
      };
      this.reconcileMeshes(this.latestSnapshot);
    }

    // 2. Animate Golden Durian Beacon
    if (this.goldenGroup.visible) {
      this.goldenFruit.rotation.y += dt * 2.2;
      this.goldenFruit.position.y = 1.25 + Math.sin(elapsed * 3.4) * 0.22;
      const pulse = 1 + Math.sin(elapsed * 5) * 0.14;
      this.goldenRing.scale.setScalar(pulse);
    }

    // 3. Animate Baits, Smokes & Bear Trap Stealth Visibility
    for (const b of this.baits.values()) {
      const p = 0.85 + Math.sin(elapsed * 7) * 0.2;
      b.ring.scale.setScalar(p);
    }
    for (const s of this.smokes.values()) {
      s.group.rotation.y += dt * 0.35;
    }
    for (const t of this.traps.values()) {
      if (localRole === 'guard') {
        t.group.visible = true;
        t.ring.visible = true;
      } else {
        // Semi-hidden for Thieves: only faintly visible when very close (< 4.5m)!
        const d = Math.hypot(t.x - localPos.x, t.z - localPos.z);
        t.group.visible = d <= 4.5;
        t.ring.visible = false;
      }
    }

    // 4. Interpolate & animate Decoy Clones (runs smoothly just like a real Thief!)
    const lerpT = 1 - Math.exp(-14 * dt);
    for (const c of this.clones.values()) {
      if (c.currentPos.distanceToSquared(c.targetPos) > 16 * 16) {
        c.currentPos.copy(c.targetPos);
      } else {
        c.currentPos.lerp(c.targetPos, lerpT);
      }
      const dyaw = ((c.targetYaw - c.currentYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      c.currentYaw += dyaw * lerpT;
      c.rig.group.position.copy(c.currentPos);
      c.rig.group.rotation.y = c.currentYaw;
      if (c.gltf) {
        c.gltf.animator.update(dt, {
          speed: 7.6,
          isSprinting: true,
          isGrounded: !c.isJumping,
        });
      }
    }

    // 5. Float & fade Quick-Chat Emote & Taunt Bubbles
    for (let i = this.floatingBanners.length - 1; i >= 0; i--) {
      const fb = this.floatingBanners[i];
      fb.age += dt;
      if (fb.age >= fb.maxAge) {
        (fb.sprite.material as THREE.SpriteMaterial).map?.dispose();
        (fb.sprite.material as THREE.SpriteMaterial).dispose();
        this.rootGroup.remove(fb.sprite);
        this.floatingBanners.splice(i, 1);
        continue;
      }
      if (fb.followSocketId === '__LOCAL__') {
        fb.baseX = localPos.x;
        fb.baseZ = localPos.z;
      } else if (fb.followSocketId && resolveRemotePos) {
        const rp = resolveRemotePos(fb.followSocketId);
        if (rp) {
          fb.baseX = rp.x;
          fb.baseZ = rp.z;
        }
      }
      const progress = fb.age / fb.maxAge;
      fb.sprite.position.set(fb.baseX, 2.75 + progress * 0.85, fb.baseZ);
      (fb.sprite.material as THREE.SpriteMaterial).opacity =
        progress > 0.72 ? Math.max(0, 1 - (progress - 0.72) / 0.28) : 1;
    }
  }

  public isPointInSmoke(x: number, z: number): boolean {
    for (const s of this.latestSnapshot.smokes) {
      const dx = x - s.x;
      const dz = z - s.z;
      if (dx * dx + dz * dz <= s.radius * s.radius) return true;
    }
    return false;
  }

  public getActiveBaits(): Array<{ x: number; z: number }> {
    return this.latestSnapshot.baits.map((b) => ({ x: b.x, z: b.z }));
  }

  public getWhistleMarks(): TacticalWorldSnapshot['whistleMarks'] {
    return this.latestSnapshot.whistleMarks;
  }

  public getGuardWhistleSensorAlert(localPos: THREE.Vector3): GuardSensorAlert {
    let best: GuardSensorAlert = {
      active: false,
      kind: 'none',
      label: '',
      distance: 0,
      targetX: 0,
      targetZ: 0,
    };
    let bestDist = Infinity;
    for (const m of this.latestSnapshot.whistleMarks) {
      const d = Math.hypot(m.x - localPos.x, m.z - localPos.z);
      if (d < bestDist) {
        bestDist = d;
        best = {
          active: true,
          kind: 'thief_seen',
          label:
            m.reason === 'trap'
              ? `🪤 TRỘM DÍNH BẪY (${m.targetName})`
              : `📢 CÒI HÚ ĐÁNH DẤU (${m.targetName})`,
          distance: Math.round(d),
          targetX: m.x,
          targetZ: m.z,
        };
      }
    }
    return best;
  }

  /** Returns active Decoy Clone 3D positions so Guard FPS crosshair resolves parallax & hitscan cleanly on clones too. */
  public getCloneAimTargets(): Array<{ id: string; x: number; y: number; z: number }> {
    const out: Array<{ id: string; x: number; y: number; z: number }> = [];
    for (const c of this.clones.values()) {
      out.push({ id: c.id, x: c.currentPos.x, y: c.currentPos.y, z: c.currentPos.z });
    }
    return out;
  }

  /** Clones show up on Guard Minimap EXACTLY like a real Thief with flashlight ON! */
  public getCloneMinimapSnapshots(): RemotePlayerMinimapSnapshot[] {
    const out: RemotePlayerMinimapSnapshot[] = [];
    for (const c of this.clones.values()) {
      out.push({
        socketId: c.id,
        username: c.ownerName,
        role: 'thief',
        isBot: true,
        x: c.currentPos.x,
        z: c.currentPos.z,
        yaw: c.currentYaw,
        isFlashlightOn: true,
        flashlightRange: 26,
        flashlightHalfAngle: (20 * Math.PI) / 180,
        isHiddenInBush: false,
        isSpotted: true,
        isHarvestingNoise: false,
      });
    }
    return out;
  }

  public clearAll(): void {
    for (const id of Array.from(this.clones.keys())) this.removeCloneMesh(id);
    for (const v of this.baits.values()) this.rootGroup.remove(v.group);
    for (const v of this.smokes.values()) this.rootGroup.remove(v.group);
    for (const v of this.traps.values()) this.rootGroup.remove(v.group);
    this.baits.clear();
    this.smokes.clear();
    this.traps.clear();
    this.offlineBaits = [];
    this.offlineSmokes = [];
    this.offlineClones = [];
    this.goldenGroup.visible = false;
    this.goldenLight.intensity = 0;
    this.mapEvent = {
      kind: 'none',
      remainingSec: 0,
      rewardMultiplier: 1,
      wolfSpeedMultiplier: 1,
      goldenDurian: null,
    };
    this.latestSnapshot = {
      baits: [],
      smokes: [],
      clones: [],
      traps: [],
      whistleMarks: [],
    };
  }
}
