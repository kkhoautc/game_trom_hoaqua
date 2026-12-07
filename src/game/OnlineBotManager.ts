import * as THREE from 'three';
import type {
  DangerStatus,
  DogSnapshot,
  GuardSensorAlert,
  NPCSnapshot,
  RemotePlayerMinimapSnapshot,
  RoomRoster,
} from '../types';
import type { PlayerRole } from '../network/ApiClient';
import type {
  RoomBotsSnapshot,
  SerializedGuardBot,
  SerializedThiefBot,
  SerializedWolfBot,
} from '../network/SocketClient';
import {
  DEFAULT_DOG_MODEL_ENTRY,
  DEFAULT_NPC_MODEL_ENTRY,
} from './CharacterCatalog';
import { ModelLoader, type LoadedCharacterInstance } from './ModelLoader';
import type { RemoteThiefTarget } from './PlayerDogManager';
import {
  ProceduralAssets,
  type DogRig,
  type HumanoidRig,
  type NPCRig,
} from './ProceduralAssets';
import type { WorldBuilder } from './WorldBuilder';

interface OnlineGuardBotView {
  id: string;
  role: 'farmer' | 'patrol';
  rig: NPCRig;
  gltf: LoadedCharacterInstance | null;
  gltfGunMount: THREE.Group;
  beamMesh: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentYaw: number;
  targetYaw: number;
  data: SerializedGuardBot;
  patrolBeamHex: number;
  patrolSpotHex: number;
}

interface OnlineWolfBotView {
  id: string;
  masterId: string;
  rig: DogRig;
  gltf: LoadedCharacterInstance | null;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentYaw: number;
  targetYaw: number;
  data: SerializedWolfBot;
}

interface OnlineThiefBotView {
  id: string;
  name: string;
  modelFile: string;
  rig: HumanoidRig;
  gltf: LoadedCharacterInstance | null;
  weaponMount: THREE.Group;
  weaponKnife: THREE.Mesh;
  weaponStick: THREE.Mesh;
  slashArcMesh: THREE.Mesh;
  slashArcMat: THREE.MeshBasicMaterial;
  slashTimer: number;
  wasAttacking: boolean;
  nametag: THREE.Sprite;
  nametagCanvas: HTMLCanvasElement;
  nametagTex: THREE.CanvasTexture;
  renderedHp: number;
  renderedMaxHp: number;
  beamMesh: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentYaw: number;
  targetYaw: number;
  data: SerializedThiefBot;
  isSpotted: boolean;
  isHarvestingNoise: boolean;
}

/**
 * Renders all Server-Authoritative Online Bots synced at 10-15Hz (`room:bots`):
 *  - Guard Bots (`Cow.gltf` with Yellow Farmer vs Cyan Patrol rings + 18m beams)
 *  - Wolf Bots (`Wolf.gltf` 0.85m accompanying patrol guards)
 *  - Thief Bots (`[BOT] Trộm #1..5`, random non-Cow/Wolf `.gltf`, bush stealth, flashlight)
 *
 * Uses strict >55m distance culling (skipping AnimationMixer when culled) and a fixed
 * Pool of 2 SpotLights so 15+ active actors & Wolves stay 60-144 FPS!
 */
export class OnlineBotManager {
  private readonly rootGroup = new THREE.Group();
  private readonly guardBots = new Map<string, OnlineGuardBotView>();
  private readonly wolfBots = new Map<string, OnlineWolfBotView>();
  private readonly thiefBots = new Map<string, OnlineThiefBotView>();

  private readonly guardBeamGeo: THREE.BufferGeometry;
  private readonly thiefBeamGeo: THREE.BufferGeometry;
  /** Fixed Pool of 2 dynamic SpotLights assigned to the 2 nearest visible bots (<48m) */
  private readonly lightPool: THREE.SpotLight[] = [];

  private readonly tempVec = new THREE.Vector3();
  private roster: RoomRoster | null = null;
  private latestSensorAlert: GuardSensorAlert = {
    active: false,
    kind: 'none',
    label: '',
    distance: 0,
    targetX: 0,
    targetZ: 0,
  };

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: WorldBuilder
  ) {
    this.rootGroup.name = 'OnlineBotManagerRoot';
    this.scene.add(this.rootGroup);
    this.guardBeamGeo = this.createBeamGeometry(18.0, (22 * Math.PI) / 180);
    this.thiefBeamGeo = this.createBeamGeometry(26.0, (20 * Math.PI) / 180);
    this.initLightPool(2);
  }

  private createBeamGeometry(length: number, halfFovRad: number): THREE.BufferGeometry {
    const radius = length * Math.tan(halfFovRad);
    const geo = new THREE.ConeGeometry(radius, length, 14, 1, true);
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

  private initLightPool(count: number): void {
    for (let i = 0; i < count; i++) {
      const spot = new THREE.SpotLight(0xffeac2, 0, 20, (22 * Math.PI) / 180, 0.48, 1.25);
      spot.castShadow = false;
      this.rootGroup.add(spot);
      this.rootGroup.add(spot.target);
      this.lightPool.push(spot);
    }
  }

  private createBotNametag(
    label: string,
    hp: number,
    maxHp: number
  ): { sprite: THREE.Sprite; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture } {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 92;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.paintThiefNametag(canvas, tex, label, hp, maxHp);

    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: true,
      fog: true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.25, 0.8, 1);
    sprite.position.set(0, 2.58, 0);
    return { sprite, canvas, tex };
  }

  private paintThiefNametag(
    canvas: HTMLCanvasElement,
    tex: THREE.CanvasTexture,
    label: string,
    hp: number,
    maxHp: number
  ): void {
    const ctx = canvas.getContext('2d')!;
    const safeMax = Math.max(1, Math.round(maxHp));
    const safeHp = Math.max(0, Math.min(safeMax, Math.round(hp)));
    const ratio = safeHp / safeMax;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Name pill
    ctx.fillStyle = 'rgba(38, 22, 12, 0.90)';
    ctx.strokeStyle = ratio <= 0.35 ? '#fb7185' : '#fbbf24';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.roundRect(10, 6, 236, 42, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 20px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 18), canvas.width / 2, 27);

    // Vivid live HP Bar right beneath name so Guards immediately see every point of HP drop!
    const bx = 22;
    const by = 56;
    const bw = 212;
    const bh = 24;
    ctx.fillStyle = 'rgba(10, 12, 20, 0.92)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 8);
    ctx.fill();
    ctx.stroke();

    if (ratio > 0) {
      ctx.fillStyle = ratio > 0.6 ? '#22c55e' : ratio > 0.3 ? '#f59e0b' : '#ef4444';
      ctx.beginPath();
      ctx.roundRect(bx + 2, by + 2, Math.max(6, (bw - 4) * ratio), bh - 4, 6);
      ctx.fill();
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px ui-monospace, SFMono-Regular, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${safeHp} / ${safeMax} HP`, canvas.width / 2, by + bh / 2 + 0.5);

    tex.needsUpdate = true;
  }

  public syncSnapshot(snapshot: RoomBotsSnapshot): void {
    this.roster = snapshot.roster;

    // 1. Guard Bots (Cow.gltf)
    const activeGuards = new Set<string>();
    for (const g of snapshot.guardBots) {
      activeGuards.add(g.id);
      const existing = this.guardBots.get(g.id);
      if (existing) {
        existing.targetPos.set(g.x, g.y, g.z);
        existing.targetYaw = g.yaw;
        existing.data = g;
      } else {
        this.spawnGuardBot(g);
      }
    }
    for (const id of Array.from(this.guardBots.keys())) {
      if (!activeGuards.has(id)) this.removeGuardBot(id);
    }

    // 2. Wolf Bots (Wolf.gltf 0.85m)
    const activeWolves = new Set<string>();
    for (const w of snapshot.wolfBots) {
      activeWolves.add(w.id);
      const existing = this.wolfBots.get(w.id);
      if (existing) {
        existing.targetPos.set(w.x, w.y, w.z);
        existing.targetYaw = w.yaw;
        existing.data = w;
      } else {
        this.spawnWolfBot(w);
      }
    }
    for (const id of Array.from(this.wolfBots.keys())) {
      if (!activeWolves.has(id)) this.removeWolfBot(id);
    }

    // 3. Thief Bots ([BOT] Trộm #1..5)
    const activeThieves = new Set<string>();
    for (const tb of snapshot.thiefBots) {
      activeThieves.add(tb.id);
      const existing = this.thiefBots.get(tb.id);
      if (existing) {
        existing.targetPos.set(tb.x, tb.y, tb.z);
        existing.targetYaw = tb.yaw;
        existing.data = tb;
        const rHp = Math.round(tb.hp);
        const rMax = Math.max(1, Math.round(tb.maxHp));
        if (rHp !== existing.renderedHp || rMax !== existing.renderedMaxHp) {
          existing.renderedHp = rHp;
          existing.renderedMaxHp = rMax;
          this.paintThiefNametag(existing.nametagCanvas, existing.nametagTex, existing.name, rHp, rMax);
        }
      } else {
        this.spawnThiefBot(tb);
      }
    }
    for (const id of Array.from(this.thiefBots.keys())) {
      if (!activeThieves.has(id)) this.removeThiefBot(id);
    }
  }

  private spawnGuardBot(data: SerializedGuardBot): void {
    const isBlue = data.role === 'patrol';
    const rig = ProceduralAssets.createNPCModel(isBlue ? 'patrol_blue' : 'farmer_yellow');
    const patrolBeamHex = isBlue ? 0x7dd3fc : 0xffe49c;
    const patrolSpotHex = isBlue ? 0x93c5fd : 0xffeac2;

    const beamMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      color: patrolBeamHex,
      transparent: true,
      opacity: isBlue ? 0.19 : 0.15,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    const beamMesh = new THREE.Mesh(this.guardBeamGeo, beamMat);
    beamMesh.position.set(0.32, 1.32, 0.28);
    beamMesh.rotation.x = 0.055;
    rig.group.add(beamMesh);

    rig.group.add(
      ProceduralAssets.createRoleGroundRing(
        isBlue ? 0x38bdf8 : 0xfacc15,
        0.46,
        0.64,
        isBlue ? 0.72 : 0.56
      )
    );

    const gltfGunMount = new THREE.Group();
    gltfGunMount.position.set(-0.34, 1.12, 0.32);
    const props = ProceduralAssets.createGltfWeaponProps();
    props.gun.visible = true;
    props.flashlight.visible = true;
    props.flashlight.position.set(0.66, 0.16, -0.02);
    gltfGunMount.add(props.gun, props.flashlight);
    gltfGunMount.visible = false;
    rig.group.add(gltfGunMount);

    const pos = new THREE.Vector3(data.x, data.y, data.z);
    rig.group.position.copy(pos);
    rig.group.rotation.y = data.yaw;
    this.rootGroup.add(rig.group);

    const view: OnlineGuardBotView = {
      id: data.id,
      role: data.role,
      rig,
      gltf: null,
      gltfGunMount,
      beamMesh,
      beamMat,
      currentPos: pos.clone(),
      targetPos: pos.clone(),
      currentYaw: data.yaw,
      targetYaw: data.yaw,
      data,
      patrolBeamHex,
      patrolSpotHex,
    };
    this.guardBots.set(data.id, view);

    if (DEFAULT_NPC_MODEL_ENTRY) {
      void ModelLoader.loadCharacterInstance(DEFAULT_NPC_MODEL_ENTRY.fileName, {
        targetHeight: isBlue ? 1.78 : 1.72,
        rotationY: DEFAULT_NPC_MODEL_ENTRY.rotationY,
        castShadow: false,
        receiveShadow: false,
      }).then((inst) => {
        if (!inst || this.guardBots.get(data.id) !== view) {
          inst?.dispose();
          return;
        }
        view.gltf = inst;
        view.rig.bodyPivot.visible = false;
        view.rig.group.add(inst.root);
        view.gltfGunMount.visible = true;
        view.rig.stunHalo.position.y = isBlue ? 2.08 : 2.02;
      });
    }
  }

  private spawnWolfBot(data: SerializedWolfBot): void {
    const rig = ProceduralAssets.createDogModel();
    rig.group.add(ProceduralAssets.createRoleGroundRing(0xfb923c, 0.34, 0.48, 0.58));
    const pos = new THREE.Vector3(data.x, data.y, data.z);
    rig.group.position.copy(pos);
    rig.group.rotation.y = data.yaw;
    this.rootGroup.add(rig.group);

    const view: OnlineWolfBotView = {
      id: data.id,
      masterId: data.masterId,
      rig,
      gltf: null,
      currentPos: pos.clone(),
      targetPos: pos.clone(),
      currentYaw: data.yaw,
      targetYaw: data.yaw,
      data,
    };
    this.wolfBots.set(data.id, view);

    if (DEFAULT_DOG_MODEL_ENTRY) {
      void ModelLoader.loadCharacterInstance(DEFAULT_DOG_MODEL_ENTRY.fileName, {
        targetHeight: 0.85,
        rotationY: DEFAULT_DOG_MODEL_ENTRY.rotationY,
        castShadow: false,
        receiveShadow: false,
      }).then((inst) => {
        if (!inst || this.wolfBots.get(data.id) !== view) {
          inst?.dispose();
          return;
        }
        view.gltf = inst;
        view.rig.bodyPivot.visible = false;
        view.rig.group.add(inst.root);
        view.rig.stunHalo.position.set(0, 1.08, 0.25);
      });
    }
  }

  private spawnThiefBot(data: SerializedThiefBot): void {
    const rig = ProceduralAssets.createPlayerModel();
    const initHp = Math.round(data.hp);
    const initMaxHp = Math.max(1, Math.round(data.maxHp));
    const tag = this.createBotNametag(data.name, initHp, initMaxHp);
    const nametag = tag.sprite;
    rig.group.add(nametag);
    rig.group.add(ProceduralAssets.createRoleGroundRing(0xfbbf24, 0.42, 0.56, 0.42));

    const beamMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      color: 0xffe49c,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    const beamMesh = new THREE.Mesh(this.thiefBeamGeo, beamMat);
    beamMesh.position.set(0.28, 1.32, 0.28);
    beamMesh.rotation.x = 0.05;
    beamMesh.visible = data.isFlashlightOn;
    rig.group.add(beamMesh);

    const weaponMount = new THREE.Group();
    weaponMount.position.set(-0.34, 1.06, 0.3);
    const props = ProceduralAssets.createGltfWeaponProps();
    props.knife.visible = (data.equippedWeapon ?? 'knife') === 'knife';
    props.stick.visible = data.equippedWeapon === 'stick';
    props.gun.visible = false;
    props.flashlight.visible = false;
    weaponMount.add(props.knife, props.stick);
    rig.group.add(weaponMount);

    const slashGeo = new THREE.RingGeometry(0.9, 1.45, 10, 1, Math.PI * 0.08, Math.PI * 0.84);
    slashGeo.rotateX(Math.PI / 2);
    const slashArcMat = new THREE.MeshBasicMaterial({
      color: 0xfff0a8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const slashArcMesh = new THREE.Mesh(slashGeo, slashArcMat);
    slashArcMesh.position.set(0, 1.05, 0.15);
    slashArcMesh.visible = false;
    rig.group.add(slashArcMesh);

    const pos = new THREE.Vector3(data.x, data.y, data.z);
    rig.group.position.copy(pos);
    rig.group.rotation.y = data.yaw;
    this.rootGroup.add(rig.group);

    const view: OnlineThiefBotView = {
      id: data.id,
      name: data.name,
      modelFile: data.modelFile,
      rig,
      gltf: null,
      weaponMount,
      weaponKnife: props.knife,
      weaponStick: props.stick,
      slashArcMesh,
      slashArcMat,
      slashTimer: 0,
      wasAttacking: false,
      nametag,
      nametagCanvas: tag.canvas,
      nametagTex: tag.tex,
      renderedHp: initHp,
      renderedMaxHp: initMaxHp,
      beamMesh,
      beamMat,
      currentPos: pos.clone(),
      targetPos: pos.clone(),
      currentYaw: data.yaw,
      targetYaw: data.yaw,
      data,
      isSpotted: false,
      isHarvestingNoise: false,
    };
    this.thiefBots.set(data.id, view);

    void ModelLoader.loadCharacterInstance(data.modelFile, {
      targetHeight: 1.7,
      castShadow: false,
      receiveShadow: false,
    }).then((inst) => {
      if (!inst || this.thiefBots.get(data.id) !== view) {
        inst?.dispose();
        return;
      }
      view.gltf = inst;
      view.rig.bodyPivot.visible = false;
      view.rig.group.add(inst.root);
    });
  }

  private removeGuardBot(id: string): void {
    const g = this.guardBots.get(id);
    if (!g) return;
    g.gltf?.dispose();
    g.beamMat.dispose();
    this.rootGroup.remove(g.rig.group);
    this.guardBots.delete(id);
  }

  private removeWolfBot(id: string): void {
    const w = this.wolfBots.get(id);
    if (!w) return;
    w.gltf?.dispose();
    this.rootGroup.remove(w.rig.group);
    this.wolfBots.delete(id);
  }

  private removeThiefBot(id: string): void {
    const tb = this.thiefBots.get(id);
    if (!tb) return;
    tb.gltf?.dispose();
    (tb.nametag.material as THREE.SpriteMaterial).map?.dispose();
    (tb.nametag.material as THREE.SpriteMaterial).dispose();
    tb.beamMat.dispose();
    tb.slashArcMesh.geometry.dispose();
    tb.slashArcMat.dispose();
    this.rootGroup.remove(tb.rig.group);
    this.thiefBots.delete(id);
  }

  public clearAll(): void {
    for (const id of Array.from(this.guardBots.keys())) this.removeGuardBot(id);
    for (const id of Array.from(this.wolfBots.keys())) this.removeWolfBot(id);
    for (const id of Array.from(this.thiefBots.keys())) this.removeThiefBot(id);
    for (const spot of this.lightPool) spot.intensity = 0;
    this.roster = null;
    this.latestSensorAlert = {
      active: false,
      kind: 'none',
      label: '',
      distance: 0,
      targetX: 0,
      targetZ: 0,
    };
  }

  public update(
    dt: number,
    elapsed: number,
    localRole: PlayerRole,
    localPos: THREE.Vector3,
    cameraPos: THREE.Vector3,
    localFlashlightOn: boolean,
    localFlashOrigin: THREE.Vector3,
    localFlashDir: THREE.Vector3,
    localFlashRange: number,
    localFlashHalfAngle: number
  ): void {
    const posLerp = 1 - Math.exp(-14 * dt);
    const yawLerp = 1 - Math.exp(-14 * dt);

    // Distance culling beyond 55m (expands slightly when Guard upgrades flashlight > 44m!)
    const cullDist = Math.max(55, localFlashRange + 14);
    const cullDistSq = cullDist * cullDist;
    const lightDistSq = 48 * 48;

    let slot0: { x: number; y: number; z: number; yaw: number; colorHex: number; intensity: number } | null = null;
    let slot0DistSq = lightDistSq;
    let slot1: { x: number; y: number; z: number; yaw: number; colorHex: number; intensity: number } | null = null;
    let slot1DistSq = lightDistSq;

    const considerLight = (
      dSq: number,
      x: number,
      y: number,
      z: number,
      yaw: number,
      colorHex: number,
      intensity: number
    ) => {
      if (dSq >= lightDistSq) return;
      if (dSq < slot0DistSq) {
        slot1 = slot0;
        slot1DistSq = slot0DistSq;
        slot0 = { x, y, z, yaw, colorHex, intensity };
        slot0DistSq = dSq;
      } else if (dSq < slot1DistSq) {
        slot1 = { x, y, z, yaw, colorHex, intensity };
        slot1DistSq = dSq;
      }
    };

    // 1. Update Guard Bots (Cow.gltf)
    for (const g of this.guardBots.values()) {
      if (g.currentPos.distanceToSquared(g.targetPos) > 16 * 16) {
        g.currentPos.copy(g.targetPos);
      } else {
        g.currentPos.lerp(g.targetPos, posLerp);
      }
      const dyaw = ((g.targetYaw - g.currentYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      g.currentYaw += dyaw * yawLerp;
      g.rig.group.position.copy(g.currentPos);
      g.rig.group.rotation.y = g.currentYaw;

      const dx = g.currentPos.x - localPos.x;
      const dz = g.currentPos.z - localPos.z;
      const dSq = dx * dx + dz * dz;
      const vis = dSq <= cullDistSq;
      g.rig.group.visible = vis;
      if (!vis) continue;

      const st = g.data.state;
      const isStunned = st === 'STUNNED';
      g.rig.stunHalo.visible = isStunned;
      if (isStunned) g.rig.stunHalo.rotation.y += dt * 6.5;

      g.rig.alertIcon.visible = st === 'ALERT' || st === 'CHASE_SHOOT';
      if (g.rig.alertIcon.visible) {
        g.rig.alertIcon.position.y = 2.55 + Math.sin(elapsed * 9) * 0.1;
        g.rig.alertIcon.lookAt(cameraPos);
      }

      let spotHex = g.patrolSpotHex;
      let spotInt = g.role === 'patrol' ? 38 : 32;
      if (st === 'ALERT') {
        g.beamMat.color.setHex(0xff772e);
        g.beamMat.opacity = 0.25;
        spotHex = 0xff994d;
        spotInt = 42;
      } else if (st === 'CHASE_SHOOT') {
        g.beamMat.color.setHex(0xff3044);
        g.beamMat.opacity = 0.24;
        spotHex = 0xff6b6b;
        spotInt = 44;
      } else if (isStunned) {
        g.beamMat.color.setHex(0xfde047);
        g.beamMat.opacity = 0.04;
        spotHex = 0xfef08a;
        spotInt = 6;
      } else {
        g.beamMat.color.setHex(g.patrolBeamHex);
        g.beamMat.opacity = g.role === 'patrol' ? 0.19 : 0.15;
      }

      if (!isStunned) {
        considerLight(dSq, g.currentPos.x, g.currentPos.y, g.currentPos.z, g.currentYaw, spotHex, spotInt);
      }

      if (g.gltf) {
        const speed = g.data.isMoving ? (st === 'CHASE_SHOOT' ? 7.5 : 4.0) : 0;
        g.gltf.animator.update(dt, {
          speed,
          isSprinting: st === 'CHASE_SHOOT',
          isGrounded: !g.data.isJumping,
          isStunned,
        });
      }
    }

    // 2. Update Wolf Bots (Wolf.gltf 0.85m)
    for (const w of this.wolfBots.values()) {
      const moveSq = w.currentPos.distanceToSquared(w.targetPos);
      if (moveSq > 16 * 16) {
        w.currentPos.copy(w.targetPos);
      } else {
        w.currentPos.lerp(w.targetPos, posLerp);
      }
      const dyaw = ((w.targetYaw - w.currentYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      w.currentYaw += dyaw * yawLerp;
      w.rig.group.position.copy(w.currentPos);
      w.rig.group.rotation.y = w.currentYaw;

      const dx = w.currentPos.x - localPos.x;
      const dz = w.currentPos.z - localPos.z;
      const vis = dx * dx + dz * dz <= cullDistSq;
      w.rig.group.visible = vis;
      if (!vis) continue;

      const isStunned = w.data.state === 'STUNNED';
      w.rig.stunHalo.visible = isStunned;
      if (isStunned) w.rig.stunHalo.rotation.y += dt * 6.8;

      if (w.gltf) {
        const moving = moveSq > 0.0025;
        w.gltf.animator.update(dt, {
          speed: moving ? (w.data.state === 'CHASE' ? 11.5 : 5.5) : 0,
          isSprinting: w.data.state === 'CHASE',
          isGrounded: !w.data.isJumping,
          isStunned,
        });
      }
    }

    // 3. Update Thief Bots ([BOT] Trộm #1..5) + Guard Sensor Alert
    let bestAlertDist = Infinity;
    let bestAlert: GuardSensorAlert = {
      active: false,
      kind: 'none',
      label: '',
      distance: 0,
      targetX: 0,
      targetZ: 0,
    };

    for (const tb of this.thiefBots.values()) {
      tb.isSpotted = false;
      tb.isHarvestingNoise = false;

      if (tb.data.fsmState === 'DEAD') {
        tb.rig.group.visible = false;
        continue;
      }

      if (tb.currentPos.distanceToSquared(tb.targetPos) > 16 * 16) {
        tb.currentPos.copy(tb.targetPos);
      } else {
        tb.currentPos.lerp(tb.targetPos, posLerp);
      }
      const dyaw = ((tb.targetYaw - tb.currentYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      tb.currentYaw += dyaw * yawLerp;
      tb.rig.group.position.copy(tb.currentPos);
      tb.rig.group.rotation.y = tb.currentYaw;

      const dx = tb.currentPos.x - localPos.x;
      const dz = tb.currentPos.z - localPos.z;
      const dSq = dx * dx + dz * dz;
      const dist = Math.sqrt(dSq);

      const hiddenFromGuard = localRole === 'guard' && tb.data.isHiddenInBush;
      const vis = dSq <= cullDistSq && !hiddenFromGuard;
      tb.rig.group.visible = vis;
      tb.nametag.visible = !hiddenFromGuard;
      tb.beamMesh.visible = tb.data.isFlashlightOn && !hiddenFromGuard;

      if (vis && tb.data.isFlashlightOn) {
        considerLight(dSq, tb.currentPos.x, tb.currentPos.y, tb.currentPos.z, tb.currentYaw, 0xffeac2, 30);
      }

      // Sync Bot Thief's equipped Knife / Stick + melee swing animation & crescent slash arc!
      const isStick = tb.data.equippedWeapon === 'stick';
      tb.weaponKnife.visible = !isStick;
      tb.weaponStick.visible = isStick;
      const attackingNow = Boolean(tb.data.isAttacking);
      if (attackingNow && !tb.wasAttacking) {
        tb.slashTimer = 0.28;
        tb.gltf?.animator.playOneShot('attack', 0.34);
      }
      tb.wasAttacking = attackingNow;
      if (tb.slashTimer > 0) {
        tb.slashTimer = Math.max(0, tb.slashTimer - dt);
        const p = 1 - tb.slashTimer / 0.28;
        tb.slashArcMesh.visible = vis;
        tb.slashArcMesh.scale.setScalar(isStick ? 1.38 : 1.0);
        tb.slashArcMesh.rotation.y = 0.45 - p * 1.05;
        tb.slashArcMat.color.setHex(isStick ? 0xa7f3d0 : 0xfff0a8);
        tb.slashArcMat.opacity = Math.max(0, (1 - p) * 0.85);
      } else if (tb.slashArcMesh.visible) {
        tb.slashArcMesh.visible = false;
        tb.slashArcMat.opacity = 0;
      }

      if (vis && tb.gltf) {
        const spd = tb.data.isMoving ? (tb.data.isSprinting ? 10.6 : 6.2) : 0;
        tb.gltf.animator.update(dt, {
          speed: spd,
          isSprinting: tb.data.isSprinting,
          isGrounded: !tb.data.isJumping,
          isHarvesting: tb.data.isHarvesting,
          isHiddenInBush: tb.data.isHiddenInBush,
        });
      }

      // Guard Sensor Detection against Online Bot Thieves (Noise + Direct Flashlight Sight)
      if (localRole === 'guard') {
        if (tb.data.isHarvesting && dist <= tb.data.harvestNoiseRadius + 4.0) {
          tb.isHarvestingNoise = true;
          if (dist < bestAlertDist) {
            bestAlertDist = dist;
            bestAlert = {
              active: true,
              kind: 'harvest_noise',
              label: `🔊 NGHE TIẾNG HÁI TRỘM (${tb.name})`,
              distance: Math.round(dist),
              targetX: tb.currentPos.x,
              targetZ: tb.currentPos.z,
            };
          }
        }
        if (localFlashlightOn && !tb.data.isHiddenInBush && dist <= localFlashRange) {
          this.tempVec
            .set(
              tb.currentPos.x - localFlashOrigin.x,
              tb.currentPos.y + 1.15 - localFlashOrigin.y,
              tb.currentPos.z - localFlashOrigin.z
            )
            .normalize();
          if (
            this.tempVec.dot(localFlashDir) >= Math.cos(localFlashHalfAngle) &&
            this.world.hasLineOfSight(localPos.x, localPos.z, tb.currentPos.x, tb.currentPos.z)
          ) {
            tb.isSpotted = true;
            if (dist < bestAlertDist) {
              bestAlertDist = dist;
              bestAlert = {
                active: true,
                kind: 'thief_seen',
                label: `👁️ SOI THẤY ${tb.name}`,
                distance: Math.round(dist),
                targetX: tb.currentPos.x,
                targetZ: tb.currentPos.z,
              };
            }
          }
        }
      }
    }

    this.latestSensorAlert = bestAlert;
    this.assignPoolLight(0, slot0);
    this.assignPoolLight(1, slot1);
  }

  private assignPoolLight(
    idx: number,
    slot: { x: number; y: number; z: number; yaw: number; colorHex: number; intensity: number } | null
  ): void {
    const light = this.lightPool[idx];
    if (!light) return;
    if (!slot) {
      light.intensity = 0;
      return;
    }
    const sinY = Math.sin(slot.yaw);
    const cosY = Math.cos(slot.yaw);
    const lx = slot.x + cosY * 0.3 + sinY * 0.28;
    const ly = slot.y + 1.32;
    const lz = slot.z - sinY * 0.3 + cosY * 0.28;
    light.position.set(lx, ly, lz);
    light.target.position.set(lx + sinY * 14, slot.y + 0.55, lz + cosY * 14);
    light.target.updateMatrixWorld();
    light.color.setHex(slot.colorHex);
    light.intensity = slot.intensity;
  }

  public getRoster(): RoomRoster | null {
    return this.roster;
  }

  public getGuardSensorAlert(): GuardSensorAlert {
    return this.latestSensorAlert;
  }

  /** Immediately updates a Bot Thief's 3D HP bar on `pvp:hit` without waiting for the next 80ms bot broadcast. */
  public applyImmediateThiefHp(botId: string, remainingHp: number): void {
    const tb = this.thiefBots.get(botId);
    if (!tb) return;
    const rHp = Math.max(0, Math.round(remainingHp));
    tb.data.hp = rHp;
    if (rHp !== tb.renderedHp) {
      tb.renderedHp = rHp;
      this.paintThiefNametag(tb.nametagCanvas, tb.nametagTex, tb.name, rHp, tb.renderedMaxHp);
    }
  }

  public getThiefWorldPosition(botId: string): { x: number; y: number; z: number } | null {
    const tb = this.thiefBots.get(botId);
    if (!tb) return null;
    return { x: tb.currentPos.x, y: tb.currentPos.y, z: tb.currentPos.z };
  }

  /** Returns all alive Online Bot Thieves (including those hiding in bushes -> Wolves sniff them!). */
  public getBotThiefTargets(): RemoteThiefTarget[] {
    const out: RemoteThiefTarget[] = [];
    for (const tb of this.thiefBots.values()) {
      if (tb.data.fsmState === 'DEAD') continue;
      out.push({
        socketId: tb.id,
        username: tb.name,
        x: tb.currentPos.x,
        y: tb.currentPos.y,
        z: tb.currentPos.z,
        isHiddenInBush: tb.data.isHiddenInBush,
      });
    }
    return out;
  }

  public isAnyGuardHostileNear(pos: THREE.Vector3): boolean {
    for (const g of this.guardBots.values()) {
      if (g.data.state === 'ALERT' || g.data.state === 'CHASE_SHOOT') {
        if (Math.hypot(g.currentPos.x - pos.x, g.currentPos.z - pos.z) <= 26) {
          return true;
        }
      }
    }
    for (const w of this.wolfBots.values()) {
      if (w.data.state === 'CHASE') {
        if (Math.hypot(w.currentPos.x - pos.x, w.currentPos.z - pos.z) <= 22) {
          return true;
        }
      }
    }
    return false;
  }

  public getDangerStatus(playerPos: THREE.Vector3): DangerStatus {
    const inSafe = this.world.isInSafeZone(playerPos.x, playerPos.z);
    let alertCount = 0;
    let chaseCount = 0;
    let nearestThreatDist: number | null = null;
    let detectionReason: DangerStatus['detectionReason'] = 'none';

    for (const g of this.guardBots.values()) {
      const d = Math.hypot(g.currentPos.x - playerPos.x, g.currentPos.z - playerPos.z);
      if (d > 28) continue;
      if (g.data.state === 'ALERT') {
        alertCount++;
        if (nearestThreatDist === null || d < nearestThreatDist) {
          nearestThreatDist = d;
          detectionReason = 'seen';
        }
      } else if (g.data.state === 'CHASE_SHOOT') {
        chaseCount++;
        if (nearestThreatDist === null || d < nearestThreatDist) {
          nearestThreatDist = d;
          detectionReason = 'seen';
        }
      }
    }

    for (const w of this.wolfBots.values()) {
      const d = Math.hypot(w.currentPos.x - playerPos.x, w.currentPos.z - playerPos.z);
      if (d > 24) continue;
      if (w.data.state === 'CHASE') {
        chaseCount++;
        if (nearestThreatDist === null || d < nearestThreatDist) {
          nearestThreatDist = d;
          detectionReason = 'dog_alert';
        }
      }
    }

    let level: DangerStatus['level'] = inSafe ? 'safe' : 'clear';
    if (!inSafe && chaseCount > 0) level = 'chase';
    else if (!inSafe && alertCount > 0) level = 'alert';
    else detectionReason = 'none';

    return {
      level,
      alertCount,
      chaseCount,
      nearestThreatDist,
      detectionReason,
    };
  }

  public getGuardSnapshots(): NPCSnapshot[] {
    const out: NPCSnapshot[] = [];
    for (const g of this.guardBots.values()) {
      out.push({
        id: g.id,
        role: g.role,
        state: g.data.state,
        zone: 'wild_bushes',
        x: g.currentPos.x,
        z: g.currentPos.z,
        yaw: g.currentYaw,
        detectionReason: 'none',
        stunTimer: g.data.stunRemaining,
      });
    }
    return out;
  }

  public getWolfSnapshots(): DogSnapshot[] {
    const out: DogSnapshot[] = [];
    for (const w of this.wolfBots.values()) {
      out.push({
        id: w.id,
        masterId: w.masterId,
        state: w.data.state,
        x: w.currentPos.x,
        z: w.currentPos.z,
        stunTimer: w.data.stunRemaining,
      });
    }
    return out;
  }

  public getThiefBotMinimapSnapshots(): RemotePlayerMinimapSnapshot[] {
    const out: RemotePlayerMinimapSnapshot[] = [];
    for (const tb of this.thiefBots.values()) {
      if (tb.data.fsmState === 'DEAD') continue;
      out.push({
        socketId: tb.id,
        username: tb.name,
        role: 'thief',
        isBot: true,
        x: tb.currentPos.x,
        z: tb.currentPos.z,
        yaw: tb.currentYaw,
        isFlashlightOn: tb.data.isFlashlightOn,
        flashlightRange: 26,
        flashlightHalfAngle: (20 * Math.PI) / 180,
        isHiddenInBush: tb.data.isHiddenInBush,
        isSpotted: tb.isSpotted,
        isHarvestingNoise: tb.isHarvestingNoise,
      });
    }
    return out;
  }
}
