import * as THREE from 'three';
import type { GuardSensorAlert, RemotePlayerMinimapSnapshot } from '../types';
import type { PlayerRole } from '../network/ApiClient';
import type {
  PlayerSyncState,
  RemoteShotPayload,
  SerializedRoomPlayer,
} from '../network/SocketClient';
import {
  DEFAULT_GUARD_MODEL_ENTRY,
  DEFAULT_THIEF_MODEL_ENTRY,
} from './CharacterCatalog';
import { ModelLoader, type LoadedCharacterInstance } from './ModelLoader';
import { ProceduralAssets, type HumanoidRig, type NPCRig } from './ProceduralAssets';
import type { RemoteThiefTarget } from './PlayerDogManager';
import type { WorldBuilder } from './WorldBuilder';

interface RemoteAgent {
  socketId: string;
  userId: number;
  username: string;
  role: PlayerRole;
  characterModel: string;

  rig: HumanoidRig;
  gltf: LoadedCharacterInstance | null;
  gltfPropsGroup: THREE.Group;
  gltfProps: {
    knife: THREE.Mesh;
    stick: THREE.Mesh;
    gun: THREE.Mesh;
    flashlight: THREE.Mesh;
  };
  stunHalo?: THREE.Group;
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
  animPhase: number;
  wasAttacking: boolean;
  state: PlayerSyncState;

  // Guard sensor flags updated locally each frame
  isSpotted: boolean;
  isHarvestingNoise: boolean;
}

interface RemoteTracerBullet {
  active: boolean;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface RemoteHitscanStreak {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
}

export class RemotePlayerManager {
  private readonly rootGroup = new THREE.Group();
  private readonly remotes = new Map<string, RemoteAgent>();
  private readonly bullets: RemoteTracerBullet[] = [];
  private readonly hitscanStreaks: RemoteHitscanStreak[] = [];

  /** Shared unit volumetric beam geometry (length=1, baseRadius=1 along +Z) scaled per remote player */
  private readonly unitBeamGeo: THREE.BufferGeometry;
  /** Fixed pool of 2 dynamic SpotLights assigned to nearest remote players -> preserves 70-144 FPS! */
  private readonly lightPool: THREE.SpotLight[] = [];

  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempVecA = new THREE.Vector3();
  private readonly tempVecB = new THREE.Vector3();
  private readonly remoteBeamOrigin = new THREE.Vector3();
  private readonly remoteBeamDir = new THREE.Vector3();
  private readonly samplePt = new THREE.Vector3();
  private readonly closestPt = new THREE.Vector3();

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
    this.rootGroup.name = 'RemotePlayerManagerRoot';
    this.scene.add(this.rootGroup);
    this.unitBeamGeo = this.createUnitVolumetricBeamGeometry();
    this.initLightPool(2);
    this.initBulletPool(40);
  }

  private createUnitVolumetricBeamGeometry(): THREE.BufferGeometry {
    const geo = new THREE.ConeGeometry(1, 1, 14, 1, true);
    geo.translate(0, -0.5, 0);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const t = Math.max(0, Math.min(1, z));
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
      const spot = new THREE.SpotLight(0xffeac2, 0, 40, Math.PI / 8, 0.45, 1.15);
      spot.castShadow = false;
      this.rootGroup.add(spot);
      this.rootGroup.add(spot.target);
      this.lightPool.push(spot);
    }
  }

  private initBulletPool(count: number): void {
    const coreGeo = new THREE.CapsuleGeometry(0.055, 0.62, 3, 6);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xa5f3fc });
    const glowGeo = new THREE.CapsuleGeometry(0.11, 0.72, 3, 6);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.48,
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
        maxAge: 1.5,
      });
    }

    // Instant thin Valorant/CrossFire hitscan tracer streaks for remote human Guard players
    const streakGeo = new THREE.CylinderGeometry(0.014, 0.022, 1, 5, 1, true);
    for (let i = 0; i < 20; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfff1b8,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(streakGeo, mat);
      mesh.visible = false;
      this.rootGroup.add(mesh);
      this.hitscanStreaks.push({ active: false, mesh, mat, age: 0, maxAge: 0.07 });
    }
  }

  private createNametagSprite(
    username: string,
    role: PlayerRole,
    hp: number,
    maxHp: number
  ): { sprite: THREE.Sprite; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture } {
    const isGuard = role === 'guard';
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = isGuard ? 64 : 96;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.paintNametagCanvas(canvas, tex, username, role, hp, maxHp);

    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: true,
      fog: true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.25, isGuard ? 0.56 : 0.84, 1);
    sprite.position.set(0, isGuard ? 2.55 : 2.62, 0);
    return { sprite, canvas, tex };
  }

  private paintNametagCanvas(
    canvas: HTMLCanvasElement,
    tex: THREE.CanvasTexture,
    username: string,
    role: PlayerRole,
    hp: number,
    maxHp: number
  ): void {
    const ctx = canvas.getContext('2d')!;
    const isGuard = role === 'guard';
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Rounded dark pill with role border
    const rx = 8;
    const ry = isGuard ? 10 : 6;
    const rw = 240;
    const rh = 44;
    ctx.fillStyle = isGuard ? 'rgba(12, 26, 48, 0.88)' : 'rgba(34, 24, 12, 0.90)';
    ctx.strokeStyle = isGuard ? '#38bdf8' : '#fbbf24';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, 14);
    ctx.fill();
    ctx.stroke();

    const badge = isGuard ? '🔦' : '🌽';
    const label = `${badge} ${username.slice(0, 15)}`;
    ctx.fillStyle = isGuard ? '#bae6fd' : '#fef08a';
    ctx.font = 'bold 22px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, ry + rh / 2 + 1);

    // Live HP Bar directly beneath every Human Thief's nametag!
    if (!isGuard) {
      const safeMax = Math.max(1, Math.round(maxHp));
      const safeHp = Math.max(0, Math.min(safeMax, Math.round(hp)));
      const ratio = safeHp / safeMax;

      const bx = 20;
      const by = 58;
      const bw = 216;
      const bh = 25;
      ctx.fillStyle = 'rgba(10, 12, 20, 0.92)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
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
    }

    tex.needsUpdate = true;
  }

  public addOrUpdatePlayer(serialized: SerializedRoomPlayer, selfSocketId: string | null): void {
    if (serialized.socketId === selfSocketId) return;

    const desiredModel =
      serialized.characterModel ||
      (serialized.role === 'guard'
        ? DEFAULT_GUARD_MODEL_ENTRY.fileName
        : DEFAULT_THIEF_MODEL_ENTRY.fileName);

    const existing = this.remotes.get(serialized.socketId);
    if (existing) {
      // If player switched roles or character models cleanly, recreate their mesh
      if (existing.role !== serialized.role || existing.characterModel !== desiredModel) {
        this.removePlayer(serialized.socketId);
      } else {
        existing.targetPos.set(serialized.state.x, serialized.state.y, serialized.state.z);
        existing.targetYaw = serialized.state.yaw;
        existing.state = serialized.state;
        if (existing.role === 'thief') {
          const rHp = Math.round(serialized.state.hp);
          const rMax = Math.max(1, Math.round(serialized.state.maxHp));
          if (rHp !== existing.renderedHp || rMax !== existing.renderedMaxHp) {
            existing.renderedHp = rHp;
            existing.renderedMaxHp = rMax;
            this.paintNametagCanvas(
              existing.nametagCanvas,
              existing.nametagTex,
              existing.username,
              existing.role,
              rHp,
              rMax
            );
          }
        }
        return;
      }
    }

    const isGuard = serialized.role === 'guard';
    const npcRig: NPCRig | null = isGuard
      ? ProceduralAssets.createNPCModel('patrol_blue')
      : null;
    const rig: HumanoidRig = npcRig ?? ProceduralAssets.createPlayerModel();

    const initHp = Math.round(serialized.state.hp);
    const initMaxHp = Math.max(1, Math.round(serialized.state.maxHp));
    const tag = this.createNametagSprite(serialized.username, serialized.role, initHp, initMaxHp);
    const nametag = tag.sprite;
    rig.group.add(nametag);

    // Subtle ground role ring so Guards (cyan) vs Thieves (amber) are unmistakable in darkness
    rig.group.add(
      ProceduralAssets.createRoleGroundRing(
        isGuard ? 0x38bdf8 : 0xfbbf24,
        0.44,
        0.6,
        isGuard ? 0.68 : 0.45
      )
    );

    const gltfPropsGroup = new THREE.Group();
    gltfPropsGroup.position.set(-0.34, 1.08, 0.3);
    const gltfProps = ProceduralAssets.createGltfWeaponProps();
    gltfPropsGroup.add(gltfProps.knife, gltfProps.stick, gltfProps.gun, gltfProps.flashlight);
    gltfPropsGroup.visible = false;
    rig.group.add(gltfPropsGroup);

    const stunHalo = npcRig?.stunHalo ?? ProceduralAssets.createStunHalo(2.02);
    if (!npcRig) {
      rig.group.add(stunHalo);
    }

    const beamMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      color: isGuard ? 0x7dd3fc : 0xffe49c,
      transparent: true,
      opacity: isGuard ? 0.19 : 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    const beamMesh = new THREE.Mesh(this.unitBeamGeo, beamMat);
    beamMesh.position.set(0.28, 1.32, 0.28);
    beamMesh.rotation.x = 0.05;
    rig.group.add(beamMesh);

    const startPos = new THREE.Vector3(
      serialized.state.x,
      serialized.state.y,
      serialized.state.z
    );
    rig.group.position.copy(startPos);
    rig.group.rotation.y = serialized.state.yaw;
    this.rootGroup.add(rig.group);

    const agent: RemoteAgent = {
      socketId: serialized.socketId,
      userId: serialized.userId,
      username: serialized.username,
      role: serialized.role,
      characterModel: desiredModel,
      rig,
      gltf: null,
      gltfPropsGroup,
      gltfProps,
      stunHalo,
      nametag,
      nametagCanvas: tag.canvas,
      nametagTex: tag.tex,
      renderedHp: initHp,
      renderedMaxHp: initMaxHp,
      beamMesh,
      beamMat,
      currentPos: startPos.clone(),
      targetPos: startPos.clone(),
      currentYaw: serialized.state.yaw,
      targetYaw: serialized.state.yaw,
      animPhase: 0,
      wasAttacking: false,
      state: serialized.state,
      isSpotted: false,
      isHarvestingNoise: false,
    };
    this.remotes.set(serialized.socketId, agent);

    // Load exact synced .gltf character model (SkeletonUtils.clone cached!) with procedural fallback
    void ModelLoader.loadCharacterInstance(desiredModel, {
      targetHeight: 1.72,
      castShadow: false,
      receiveShadow: false,
    }).then((inst) => {
      if (!inst || this.remotes.get(serialized.socketId) !== agent) {
        inst?.dispose();
        return;
      }
      agent.gltf = inst;
      agent.rig.bodyPivot.visible = false;
      agent.rig.group.add(inst.root);
      agent.gltfPropsGroup.visible = true;
    });
  }

  public syncAllPlayers(
    players: SerializedRoomPlayer[],
    selfSocketId: string | null
  ): void {
    const activeIds = new Set<string>();
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.socketId === selfSocketId) continue;
      activeIds.add(p.socketId);
      this.addOrUpdatePlayer(p, selfSocketId);
    }
    for (const id of this.remotes.keys()) {
      if (!activeIds.has(id)) {
        this.removePlayer(id);
      }
    }
  }

  public removePlayer(socketId: string): void {
    const agent = this.remotes.get(socketId);
    if (!agent) return;
    agent.gltf?.dispose();
    this.rootGroup.remove(agent.rig.group);
    (agent.nametag.material as THREE.SpriteMaterial).map?.dispose();
    (agent.nametag.material as THREE.SpriteMaterial).dispose();
    agent.beamMat.dispose();
    this.remotes.delete(socketId);
  }

  public clearAll(): void {
    for (const id of Array.from(this.remotes.keys())) {
      this.removePlayer(id);
    }
    for (const spot of this.lightPool) {
      spot.intensity = 0;
    }
    for (const b of this.bullets) {
      b.active = false;
      b.mesh.visible = false;
    }
    for (const st of this.hitscanStreaks) {
      st.active = false;
      st.mesh.visible = false;
    }
    this.latestSensorAlert = {
      active: false,
      kind: 'none',
      label: '',
      distance: 0,
      targetX: 0,
      targetZ: 0,
    };
  }

  public spawnRemoteShot(payload: RemoteShotPayload): void {
    // Instant Hitscan Streak (CrossFire / Valorant style — human Guard players!)
    if (payload.hitscan) {
      const streak = this.hitscanStreaks.find((s) => !s.active) ?? this.hitscanStreaks[0];
      if (!streak) return;

      this.tempVecA.set(payload.origin.x, payload.origin.y, payload.origin.z);
      if (payload.hitPoint) {
        this.tempVecB.set(payload.hitPoint.x, payload.hitPoint.y, payload.hitPoint.z);
      } else {
        this.tempVecB
          .set(payload.dir.x, payload.dir.y, payload.dir.z)
          .normalize()
          .multiplyScalar(58)
          .add(this.tempVecA);
      }

      const len = Math.max(0.5, Math.min(80, this.tempVecA.distanceTo(this.tempVecB)));
      const dirX = (this.tempVecB.x - this.tempVecA.x) / len;
      const dirY = (this.tempVecB.y - this.tempVecA.y) / len;
      const dirZ = (this.tempVecB.z - this.tempVecA.z) / len;

      streak.active = true;
      streak.age = 0;
      streak.maxAge = 0.075;
      streak.mesh.position.set(
        (this.tempVecA.x + this.tempVecB.x) * 0.5,
        (this.tempVecA.y + this.tempVecB.y) * 0.5,
        (this.tempVecA.z + this.tempVecB.z) * 0.5
      );
      this.tempVecA.set(dirX, dirY, dirZ).normalize();
      this.tempQuat.setFromUnitVectors(this.upAxis, this.tempVecA);
      streak.mesh.quaternion.copy(this.tempQuat);
      streak.mesh.scale.set(1, len, 1);
      streak.mat.color.setHex(payload.didHitTarget ? 0xfde047 : 0xfff3c4);
      streak.mat.opacity = 0.85;
      streak.mesh.visible = true;
      return;
    }

    // Physical projectile fallback (Bot Cow Guards firing slow dodgeable shots)
    const slot = this.bullets.find((b) => !b.active);
    if (!slot) return;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = 1.6;
    slot.position.set(payload.origin.x, payload.origin.y, payload.origin.z);
    this.tempVecA.set(payload.dir.x, payload.dir.y, payload.dir.z).normalize();
    slot.velocity.copy(this.tempVecA).multiplyScalar(payload.speed);

    slot.mesh.position.copy(slot.position);
    this.tempQuat.setFromUnitVectors(this.upAxis, this.tempVecA);
    slot.mesh.quaternion.copy(this.tempQuat);
    slot.mesh.visible = true;
  }

  public update(
    dt: number,
    localRole: PlayerRole,
    localPos: THREE.Vector3,
    localFlashlightOn: boolean,
    localFlashOrigin: THREE.Vector3,
    localFlashDir: THREE.Vector3,
    localFlashRange: number,
    localFlashHalfAngle: number
  ): void {
    const posLerp = 1 - Math.exp(-16 * dt);
    const yawLerp = 1 - Math.exp(-15 * dt);
    const animBlend = 1 - Math.exp(-12 * dt);

    const maxVisDist = Math.max(58, localFlashRange + 16);
    const maxVisDistSq = maxVisDist * maxVisDist;
    const lightDistSq = 50 * 50;

    let lightSlot0: RemoteAgent | null = null;
    let lightSlot0DistSq = lightDistSq;
    let lightSlot1: RemoteAgent | null = null;
    let lightSlot1DistSq = lightDistSq;

    // Reset guard sensor alert for this frame
    let bestAlertDist = Infinity;
    let bestAlert: GuardSensorAlert = {
      active: false,
      kind: 'none',
      label: '',
      distance: 0,
      targetX: 0,
      targetZ: 0,
    };

    for (const agent of this.remotes.values()) {
      // 1. Smooth 60-144 FPS position & shortest-arc yaw interpolation
      if (agent.currentPos.distanceToSquared(agent.targetPos) > 16 * 16) {
        agent.currentPos.copy(agent.targetPos);
      } else {
        agent.currentPos.lerp(agent.targetPos, posLerp);
      }

      const yawDelta =
        ((agent.targetYaw - agent.currentYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      agent.currentYaw += yawDelta * yawLerp;

      agent.rig.group.position.copy(agent.currentPos);
      agent.rig.group.rotation.y = agent.currentYaw;

      const dx = agent.currentPos.x - localPos.x;
      const dz = agent.currentPos.z - localPos.z;
      const dSq = dx * dx + dz * dz;
      const dist = Math.sqrt(dSq);

      // 2. Bush stealth concealment: Guard players CANNOT see Thieves hiding inside a Large Bush!
      const concealedFromLocalGuard =
        localRole === 'guard' && agent.role === 'thief' && agent.state.isHiddenInBush;

      const inRange = dSq <= maxVisDistSq;
      agent.rig.group.visible = inRange && !concealedFromLocalGuard;
      agent.nametag.visible = !concealedFromLocalGuard;

      // 3. Volumetric flashlight cone scaled dynamically by remote player's range & angle
      const showBeam = agent.state.isFlashlightOn && !concealedFromLocalGuard;
      agent.beamMesh.visible = showBeam;
      if (showBeam) {
        const range = Math.max(12, agent.state.flashlightRange);
        const radius = range * Math.tan(agent.state.flashlightHalfAngle);
        agent.beamMesh.scale.set(radius, radius, range);
      }

      // 4. Equip 3D Knife / Stick / Gun props on remote player
      if (agent.role === 'thief') {
        if (agent.rig.knifeMesh) {
          agent.rig.knifeMesh.visible = agent.state.equippedWeapon === 'knife';
        }
        if (agent.rig.stickMesh) {
          agent.rig.stickMesh.visible = agent.state.equippedWeapon === 'stick';
        }
        agent.gltfProps.knife.visible = agent.state.equippedWeapon === 'knife';
        agent.gltfProps.stick.visible = agent.state.equippedWeapon === 'stick';
        agent.gltfProps.gun.visible = false;
        agent.gltfProps.flashlight.visible =
          agent.state.isFlashlightOn && agent.state.equippedWeapon === 'none';
      } else {
        agent.gltfProps.knife.visible = false;
        agent.gltfProps.stick.visible = false;
        agent.gltfProps.gun.visible = true;
        agent.gltfProps.flashlight.visible = false;
      }

      // 5. Articulated limb animations OR smooth GLTF AnimationMixer when visible
      if (agent.rig.group.visible) {
        const s = agent.state;
        if (agent.stunHalo) {
          agent.stunHalo.visible = s.isStunned;
          if (s.isStunned) {
            agent.stunHalo.rotation.y += dt * 6.5;
          }
        }

        if (agent.gltf) {
          if (s.isAttacking && !agent.wasAttacking) {
            agent.gltf.animator.playOneShot(agent.role === 'guard' ? 'shoot' : 'attack', 0.38);
          }
          agent.wasAttacking = s.isAttacking;

          const approxSpeed = s.isMoving ? (s.isSprinting ? 9.6 : 5.5) : 0;
          agent.gltf.animator.update(dt, {
            speed: approxSpeed,
            isSprinting: s.isSprinting,
            isGrounded: s.isGrounded,
            isHarvesting: s.isHarvesting,
            isStunned: s.isStunned,
            isHiddenInBush: s.isHiddenInBush,
          });
        } else {
          if (!s.isGrounded) {
            agent.rig.leftLegPivot.rotation.x += (-0.5 - agent.rig.leftLegPivot.rotation.x) * animBlend;
            agent.rig.rightLegPivot.rotation.x += (0.38 - agent.rig.rightLegPivot.rotation.x) * animBlend;
            agent.rig.leftArmPivot.rotation.x += (-0.7 - agent.rig.leftArmPivot.rotation.x) * animBlend;
          } else if (s.isMoving) {
            agent.animPhase += dt * (s.isSprinting ? 13.5 : 8.5);
            const swing = Math.sin(agent.animPhase);
            const amp = s.isSprinting ? 0.88 : 0.56;
            agent.rig.leftLegPivot.rotation.x = swing * amp;
            agent.rig.rightLegPivot.rotation.x = -swing * amp;
            agent.rig.leftArmPivot.rotation.x = -swing * (amp * 0.85);
            if (agent.role === 'thief') {
              agent.rig.rightArmPivot.rotation.x = swing * (amp * 0.85);
            }
            agent.rig.bodyPivot.position.y = Math.abs(Math.cos(agent.animPhase)) * 0.06;
          } else {
            const crouchY = s.isHiddenInBush ? -0.18 : 0;
            agent.rig.leftLegPivot.rotation.x *= 1 - animBlend;
            agent.rig.rightLegPivot.rotation.x *= 1 - animBlend;
            agent.rig.leftArmPivot.rotation.x *= 1 - animBlend;
            agent.rig.bodyPivot.position.y += (crouchY - agent.rig.bodyPivot.position.y) * animBlend;
          }

          if (s.isStunned) {
            agent.rig.bodyPivot.rotation.z = Math.sin(performance.now() * 0.012) * 0.14;
          } else {
            agent.rig.bodyPivot.rotation.z *= 1 - animBlend;
          }

          if (agent.role === 'guard') {
            const aimPitch = s.isStunned ? -0.15 : s.isAttacking ? -Math.PI / 2 : -0.62;
            agent.rig.rightArmPivot.rotation.x +=
              (aimPitch - agent.rig.rightArmPivot.rotation.x) * animBlend;
          } else if (s.isAttacking) {
            agent.rig.rightArmPivot.rotation.x = -1.35;
          }
        }
      }

      // 6. Assign nearest 2 remote players with active flashlights to our 2-SpotLight GPU pool
      if (showBeam && dSq < lightDistSq) {
        if (dSq < lightSlot0DistSq) {
          lightSlot1 = lightSlot0;
          lightSlot1DistSq = lightSlot0DistSq;
          lightSlot0 = agent;
          lightSlot0DistSq = dSq;
        } else if (dSq < lightSlot1DistSq) {
          lightSlot1 = agent;
          lightSlot1DistSq = dSq;
        }
      }

      // 7. Guard Sensor Detection against remote Thieves (Hearing + Beam Clash + Direct Sight)
      agent.isSpotted = false;
      agent.isHarvestingNoise = false;

      if (localRole === 'guard' && agent.role === 'thief') {
        // (a) Harvest noise sensor (works even if behind guard!)
        if (agent.state.isHarvesting && dist <= agent.state.harvestNoiseRadius + 4.0) {
          agent.isHarvestingNoise = true;
          if (dist < bestAlertDist) {
            bestAlertDist = dist;
            bestAlert = {
              active: true,
              kind: 'harvest_noise',
              label: `🔊 NGHE TIẾNG HÁI TRỘM (${agent.username})`,
              distance: Math.round(dist),
              targetX: agent.currentPos.x,
              targetZ: agent.currentPos.z,
            };
          }
        }

        // (b) Direct Guard Flashlight Sight (only if Thief is NOT hidden in a bush!)
        if (localFlashlightOn && !agent.state.isHiddenInBush && dist <= localFlashRange) {
          this.tempVecA
            .set(
              agent.currentPos.x - localFlashOrigin.x,
              agent.currentPos.y + 1.15 - localFlashOrigin.y,
              agent.currentPos.z - localFlashOrigin.z
            )
            .normalize();
          if (
            this.tempVecA.dot(localFlashDir) >= Math.cos(localFlashHalfAngle) &&
            this.world.hasLineOfSight(localPos.x, localPos.z, agent.currentPos.x, agent.currentPos.z)
          ) {
            agent.isSpotted = true;
            if (dist < bestAlertDist) {
              bestAlertDist = dist;
              bestAlert = {
                active: true,
                kind: 'thief_seen',
                label: `👁️ SOI THẤY KẺ TRỘM (${agent.username})`,
                distance: Math.round(dist),
                targetX: agent.currentPos.x,
                targetZ: agent.currentPos.z,
              };
            }
          }
        }

        // (c) Thief Flashlight hitting Guard OR Beam Crossing (only if Thief is NOT hidden in bush!)
        if (agent.state.isFlashlightOn && !agent.state.isHiddenInBush) {
          const beamClash = this.checkRemoteFlashlightClash(
            agent,
            localPos,
            localFlashlightOn,
            localFlashOrigin,
            localFlashDir,
            localFlashRange,
            localFlashHalfAngle
          );
          if (beamClash) {
            agent.isSpotted = true;
            if (dist < bestAlertDist) {
              bestAlertDist = dist;
              bestAlert = {
                active: true,
                kind: 'flashlight_clash',
                label: `🔦 PHÁT HIỆN ĐÈN PIN TRỘM (${agent.username})`,
                distance: Math.round(dist),
                targetX: agent.currentPos.x,
                targetZ: agent.currentPos.z,
              };
            }
          }
        }
      }
    }

    this.latestSensorAlert = bestAlert;
    this.assignPooledLight(0, lightSlot0);
    this.assignPooledLight(1, lightSlot1);
    this.updateBullets(dt);
  }

  private checkRemoteFlashlightClash(
    agent: RemoteAgent,
    localPos: THREE.Vector3,
    localFlashOn: boolean,
    localOrigin: THREE.Vector3,
    localDir: THREE.Vector3,
    localRange: number,
    localHalfAngle: number
  ): boolean {
    const rRange = agent.state.flashlightRange;
    const rHalf = agent.state.flashlightHalfAngle;
    this.remoteBeamOrigin.set(agent.currentPos.x, agent.currentPos.y + 1.32, agent.currentPos.z);
    this.remoteBeamDir
      .set(Math.sin(agent.currentYaw), -0.05, Math.cos(agent.currentYaw))
      .normalize();

    // 1. Remote Thief shines directly on Guard
    this.tempVecB.set(
      localPos.x - this.remoteBeamOrigin.x,
      localPos.y + 1.2 - this.remoteBeamOrigin.y,
      localPos.z - this.remoteBeamOrigin.z
    );
    const d3 = this.tempVecB.length();
    if (d3 <= rRange && d3 > 0.2) {
      this.tempVecB.divideScalar(d3);
      if (
        this.tempVecB.dot(this.remoteBeamDir) >= Math.cos(rHalf) &&
        this.world.hasLineOfSight(agent.currentPos.x, agent.currentPos.z, localPos.x, localPos.z)
      ) {
        return true;
      }
    }

    // 2. Beam-vs-beam crossing
    if (!localFlashOn) return false;
    if (localOrigin.distanceTo(this.remoteBeamOrigin) > localRange + rRange) return false;

    const tanLocal = Math.tan(localHalfAngle);
    const tanRemote = Math.tan(rHalf);
    const steps = 8;
    const stepLen = localRange / steps;
    for (let i = 1; i <= steps; i++) {
      const s = i * stepLen;
      this.samplePt.copy(localOrigin).addScaledVector(localDir, s);
      if (this.samplePt.y < 0.05) break;
      this.tempVecB.subVectors(this.samplePt, this.remoteBeamOrigin);
      const t = this.tempVecB.dot(this.remoteBeamDir);
      if (t < 0.8 || t > rRange) continue;
      this.closestPt.copy(this.remoteBeamOrigin).addScaledVector(this.remoteBeamDir, t);
      const sep = this.samplePt.distanceTo(this.closestPt);
      if (sep <= (s * tanLocal + t * tanRemote) * 0.62) {
        return true;
      }
    }
    return false;
  }

  private assignPooledLight(slotIdx: number, agent: RemoteAgent | null): void {
    const spot = this.lightPool[slotIdx];
    if (!spot) return;
    if (!agent) {
      spot.intensity = 0;
      return;
    }

    const sinY = Math.sin(agent.currentYaw);
    const cosY = Math.cos(agent.currentYaw);
    const lx = agent.currentPos.x + cosY * 0.28 + sinY * 0.28;
    const ly = agent.currentPos.y + 1.32;
    const lz = agent.currentPos.z - sinY * 0.28 + cosY * 0.28;

    spot.position.set(lx, ly, lz);
    spot.target.position.set(lx + sinY * 14, agent.currentPos.y + 0.55, lz + cosY * 14);
    spot.target.updateMatrixWorld();
    spot.distance = Math.min(98, agent.state.flashlightRange);
    spot.angle = Math.min(0.78, agent.state.flashlightHalfAngle);
    spot.color.setHex(agent.role === 'guard' ? 0x93c5fd : 0xffeac2);
    spot.intensity = agent.role === 'guard' ? 42 : 34;
  }

  private updateBullets(dt: number): void {
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i];
      if (!b.active) continue;

      b.age += dt;
      if (b.age >= b.maxAge) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      b.position.x += b.velocity.x * dt;
      b.position.y += b.velocity.y * dt;
      b.position.z += b.velocity.z * dt;

      if (
        b.position.y < 0.05 ||
        this.world.hitsVisionObstacle(b.position.x, b.position.z, 0.14)
      ) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }

      b.mesh.position.copy(b.position);
    }

    for (let i = 0; i < this.hitscanStreaks.length; i++) {
      const st = this.hitscanStreaks[i];
      if (!st.active) continue;
      st.age += dt;
      if (st.age >= st.maxAge) {
        st.active = false;
        st.mesh.visible = false;
        continue;
      }
      st.mat.opacity = (1 - st.age / st.maxAge) * 0.85;
    }
  }

  public getGuardSensorAlert(): GuardSensorAlert {
    return this.latestSensorAlert;
  }

  public getMinimapSnapshots(): RemotePlayerMinimapSnapshot[] {
    const list: RemotePlayerMinimapSnapshot[] = [];
    for (const a of this.remotes.values()) {
      list.push({
        socketId: a.socketId,
        username: a.username,
        role: a.role,
        x: a.currentPos.x,
        z: a.currentPos.z,
        yaw: a.currentYaw,
        isFlashlightOn: a.state.isFlashlightOn,
        flashlightRange: a.state.flashlightRange,
        flashlightHalfAngle: a.state.flashlightHalfAngle,
        isHiddenInBush: a.state.isHiddenInBush,
        isSpotted: a.isSpotted,
        isHarvestingNoise: a.isHarvestingNoise,
      });
    }
    return list;
  }

  public getRemoteThiefTargets(): RemoteThiefTarget[] {
    const out: RemoteThiefTarget[] = [];
    for (const a of this.remotes.values()) {
      if (a.role !== 'thief') continue;
      out.push({
        socketId: a.socketId,
        username: a.username,
        x: a.currentPos.x,
        y: a.currentPos.y,
        z: a.currentPos.z,
        isHiddenInBush: a.state.isHiddenInBush,
      });
    }
    return out;
  }

  public applyImmediateThiefHp(socketId: string, remainingHp: number): void {
    const a = this.remotes.get(socketId);
    if (!a || a.role !== 'thief') return;
    const rHp = Math.max(0, Math.round(remainingHp));
    a.state.hp = rHp;
    if (rHp !== a.renderedHp) {
      a.renderedHp = rHp;
      this.paintNametagCanvas(
        a.nametagCanvas,
        a.nametagTex,
        a.username,
        a.role,
        rHp,
        a.renderedMaxHp
      );
    }
  }

  public getPlayerPosition(socketId: string): { x: number; y: number; z: number } | null {
    const a = this.remotes.get(socketId);
    if (!a) return null;
    return { x: a.currentPos.x, y: a.currentPos.y, z: a.currentPos.z };
  }

  public getRemoteCount(): number {
    return this.remotes.size;
  }
}
