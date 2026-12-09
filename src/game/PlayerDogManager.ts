import * as THREE from 'three';
import type { DogSnapshot, DogState } from '../types';
import type {
  SerializedPlayerDog,
  SerializedRoomPlayer,
} from '../network/SocketClient';
import { DEFAULT_DOG_MODEL_ENTRY } from './CharacterCatalog';
import { ModelLoader, type LoadedCharacterInstance } from './ModelLoader';
import { ProceduralAssets, type DogRig } from './ProceduralAssets';
import type { WorldBuilder } from './WorldBuilder';

export interface RemoteThiefTarget {
  socketId: string;
  username: string;
  x: number;
  y: number;
  z: number;
  isHiddenInBush: boolean;
}

export interface PlayerDogCallbacks {
  onLocalDogBark?: (x: number, z: number, inBush: boolean, thiefName: string) => void;
  onLocalDogBite?: (targetSocketId: string) => void;
}

interface LocalPlayerDog {
  rig: DogRig;
  gltf: LoadedCharacterInstance | null;
  nametag: THREE.Sprite;
  position: THREE.Vector3;
  yaw: number;
  state: DogState;
  level: number;
  stunTimer: number;
  biteCooldown: number;
  barkCooldown: number;
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;
  animPhase: number;
  targetSocketId: string | null;
}

interface RemotePlayerDog {
  ownerSocketId: string;
  ownerName: string;
  rig: DogRig;
  gltf: LoadedCharacterInstance | null;
  nametag: THREE.Sprite;
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentYaw: number;
  targetYaw: number;
  state: DogState;
  isJumping: boolean;
  level: number;
  stunRemaining: number;
  animPhase: number;
}

export function getPlayerDogStats(level: number): {
  speed: number;
  sniffRange: number;
  biteDamage: number;
  stunDurationSec: number;
} {
  const lvl = Math.max(1, Math.min(5, Math.floor(level)));
  return {
    speed: 10 + (lvl - 1) * 1.25, // 10 -> 15 m/s
    sniffRange: 14 + (lvl - 1) * 4, // 14m -> 30m (sniffs straight through bushes!)
    biteDamage: Math.round(12 + (lvl - 1) * 3.5), // 12 -> 26 HP
    stunDurationSec: Math.max(1.5, 3.5 - (lvl - 1) * 0.5), // 3.5s -> 1.5s
  };
}

/**
 * Manages BOTH:
 *  1) The local Guard player's owned 3D Companion Dog (sniffs Thieves through bushes,
 *     vaults 1.2m fences, barks alerts, bites Thieves, can be stunned by Thief melee).
 *  2) All remote Guard players' 3D Dogs smoothly interpolated across the network.
 */
export class PlayerDogManager {
  private static readonly DOG_RADIUS = 0.36;
  private static readonly JUMP_PEAK = 1.45;
  private static readonly JUMP_DURATION = 0.36;
  private static readonly BITE_RANGE = 1.65;
  private static readonly BITE_COOLDOWN = 1.2;

  private readonly rootGroup = new THREE.Group();
  private localDog: LocalPlayerDog | null = null;
  private readonly remoteDogs = new Map<string, RemotePlayerDog>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: WorldBuilder,
    private readonly callbacks: PlayerDogCallbacks = {}
  ) {
    this.rootGroup.name = 'PlayerDogManagerRoot';
    this.scene.add(this.rootGroup);
  }

  private createDogNametag(label: string, isLocal: boolean): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 56;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = isLocal ? 'rgba(8, 47, 73, 0.90)' : 'rgba(30, 20, 12, 0.86)';
    ctx.strokeStyle = isLocal ? '#38bdf8' : '#fb923c';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(10, 8, 236, 40, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isLocal ? '#bae6fd' : '#fed7aa';
    ctx.font = 'bold 19px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 19), canvas.width / 2, canvas.height / 2 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthTest: true,
      fog: true,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.8, 0.4, 1);
    sprite.position.set(0, 1.3, 0);
    return sprite;
  }

  private disposeNametag(sprite: THREE.Sprite): void {
    const mat = sprite.material as THREE.SpriteMaterial;
    mat.map?.dispose();
    mat.dispose();
  }

  /**
   * Enables, upgrades, or disables the local Guard player's companion 3D dog.
   */
  public configureLocalDog(
    enabled: boolean,
    dogLevel: number,
    ownerName: string,
    ownerPos: THREE.Vector3,
    ownerYaw: number
  ): void {
    if (!enabled) {
      if (this.localDog) {
        this.localDog.gltf?.dispose();
        this.rootGroup.remove(this.localDog.rig.group);
        this.disposeNametag(this.localDog.nametag);
        this.localDog = null;
      }
      return;
    }

    const lvl = Math.max(1, Math.min(5, Math.floor(dogLevel)));
    if (this.localDog) {
      if (this.localDog.level !== lvl) {
        this.localDog.level = lvl;
        this.localDog.rig.group.remove(this.localDog.nametag);
        this.disposeNametag(this.localDog.nametag);
        this.localDog.nametag = this.createDogNametag(`🐕 Chó Lv.${lvl} • ${ownerName}`, true);
        this.localDog.rig.group.add(this.localDog.nametag);
      }
      return;
    }

    const rig = ProceduralAssets.createDogModel();
    const nametag = this.createDogNametag(`🐕 Chó Lv.${lvl} • ${ownerName}`, true);
    rig.group.add(nametag);
    rig.group.add(ProceduralAssets.createRoleGroundRing(0x38bdf8, 0.36, 0.5, 0.72));

    const startX = ownerPos.x + Math.cos(ownerYaw) * 1.45;
    const startZ = ownerPos.z - Math.sin(ownerYaw) * 1.45;
    const pos = new THREE.Vector3(startX, 0, startZ);
    this.world.resolveCircleCollision(pos, PlayerDogManager.DOG_RADIUS);

    rig.group.position.copy(pos);
    rig.group.rotation.y = ownerYaw;
    this.rootGroup.add(rig.group);

    const createdDog: LocalPlayerDog = {
      rig,
      gltf: null,
      nametag,
      position: pos,
      yaw: ownerYaw,
      state: 'FOLLOW',
      level: lvl,
      stunTimer: 0,
      biteCooldown: 0,
      barkCooldown: 0,
      isJumping: false,
      jumpElapsed: 0,
      jumpCooldown: 0,
      animPhase: 0,
      targetSocketId: null,
    };
    this.localDog = createdDog;

    if (DEFAULT_DOG_MODEL_ENTRY) {
      void ModelLoader.loadCharacterInstance(DEFAULT_DOG_MODEL_ENTRY.fileName, {
        targetHeight: 0.85,
        rotationY: DEFAULT_DOG_MODEL_ENTRY.rotationY,
        castShadow: false,
        receiveShadow: false,
      }).then((inst) => {
        if (!inst || this.localDog !== createdDog) {
          inst?.dispose();
          return;
        }
        createdDog.gltf = inst;
        createdDog.rig.bodyPivot.visible = false;
        createdDog.rig.group.add(inst.root);
        createdDog.rig.stunHalo.position.set(0, 1.08, 0.25);
      });
    }
  }

  public teleportLocalDogNearOwner(ownerPos: THREE.Vector3, ownerYaw: number): void {
    if (!this.localDog) return;
    this.localDog.position.set(
      ownerPos.x + Math.cos(ownerYaw) * 1.45,
      0,
      ownerPos.z - Math.sin(ownerYaw) * 1.45
    );
    this.world.resolveCircleCollision(this.localDog.position, PlayerDogManager.DOG_RADIUS);
    this.localDog.yaw = ownerYaw;
    this.localDog.state = 'FOLLOW';
    this.localDog.isJumping = false;
    this.localDog.rig.group.position.copy(this.localDog.position);
    this.localDog.rig.group.rotation.y = ownerYaw;
  }

  public applyLocalDogStun(durationSec: number): void {
    if (!this.localDog) return;
    this.localDog.state = 'STUNNED';
    this.localDog.stunTimer = Math.max(this.localDog.stunTimer, durationSec);
    this.localDog.isJumping = false;
    this.localDog.position.y = 0;
    this.localDog.rig.stunHalo.visible = true;
  }

  public hasLocalDog(): boolean {
    return this.localDog !== null;
  }

  public getLocalDogSync(): {
    x: number;
    y: number;
    z: number;
    yaw: number;
    state: DogState;
    isJumping: boolean;
  } | null {
    if (!this.localDog) return null;
    return {
      x: Number(this.localDog.position.x.toFixed(2)),
      y: Number(this.localDog.position.y.toFixed(2)),
      z: Number(this.localDog.position.z.toFixed(2)),
      yaw: Number(this.localDog.yaw.toFixed(3)),
      state: this.localDog.state,
      isJumping: this.localDog.isJumping,
    };
  }

  /**
   * Synchronizes all REMOTE Guards' player-owned dogs from the 20Hz `room:players` broadcast.
   */
  public syncRemoteDogs(
    players: SerializedRoomPlayer[],
    selfSocketId: string | null
  ): void {
    const activeOwners = new Set<string>();
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.socketId === selfSocketId) continue;
      if (p.role !== 'guard' || !p.dog) continue;

      activeOwners.add(p.socketId);
      this.upsertRemoteDog(p.socketId, p.username, p.dog);
    }

    for (const ownerId of Array.from(this.remoteDogs.keys())) {
      if (!activeOwners.has(ownerId)) {
        this.removeRemoteDog(ownerId);
      }
    }
  }

  private upsertRemoteDog(
    ownerSocketId: string,
    ownerName: string,
    dog: SerializedPlayerDog
  ): void {
    const existing = this.remoteDogs.get(ownerSocketId);
    if (existing) {
      existing.targetPos.set(dog.x, dog.y, dog.z);
      existing.targetYaw = dog.yaw;
      existing.state = dog.state;
      existing.isJumping = dog.isJumping;
      existing.stunRemaining = dog.stunRemaining;
      if (existing.level !== dog.level) {
        existing.level = dog.level;
        existing.rig.group.remove(existing.nametag);
        this.disposeNametag(existing.nametag);
        existing.nametag = this.createDogNametag(`🐕 Chó Lv.${dog.level} • ${ownerName}`, false);
        existing.rig.group.add(existing.nametag);
      }
      return;
    }

    const rig = ProceduralAssets.createDogModel();
    const nametag = this.createDogNametag(`🐕 Chó Lv.${dog.level} • ${ownerName}`, false);
    rig.group.add(nametag);
    rig.group.add(ProceduralAssets.createRoleGroundRing(0xfb923c, 0.36, 0.5, 0.62));
    const startPos = new THREE.Vector3(dog.x, dog.y, dog.z);
    rig.group.position.copy(startPos);
    rig.group.rotation.y = dog.yaw;
    this.rootGroup.add(rig.group);

    const remoteDog: RemotePlayerDog = {
      ownerSocketId,
      ownerName,
      rig,
      gltf: null,
      nametag,
      currentPos: startPos.clone(),
      targetPos: startPos.clone(),
      currentYaw: dog.yaw,
      targetYaw: dog.yaw,
      state: dog.state,
      isJumping: dog.isJumping,
      level: dog.level,
      stunRemaining: dog.stunRemaining,
      animPhase: 0,
    };
    this.remoteDogs.set(ownerSocketId, remoteDog);

    if (DEFAULT_DOG_MODEL_ENTRY) {
      void ModelLoader.loadCharacterInstance(DEFAULT_DOG_MODEL_ENTRY.fileName, {
        targetHeight: 0.85,
        rotationY: DEFAULT_DOG_MODEL_ENTRY.rotationY,
        castShadow: false,
        receiveShadow: false,
      }).then((inst) => {
        if (!inst || this.remoteDogs.get(ownerSocketId) !== remoteDog) {
          inst?.dispose();
          return;
        }
        remoteDog.gltf = inst;
        remoteDog.rig.bodyPivot.visible = false;
        remoteDog.rig.group.add(inst.root);
        remoteDog.rig.stunHalo.position.set(0, 1.08, 0.25);
      });
    }
  }

  public removeRemoteDog(ownerSocketId: string): void {
    const d = this.remoteDogs.get(ownerSocketId);
    if (!d) return;
    d.gltf?.dispose();
    this.rootGroup.remove(d.rig.group);
    this.disposeNametag(d.nametag);
    this.remoteDogs.delete(ownerSocketId);
  }

  public clearAll(): void {
    if (this.localDog) {
      this.localDog.gltf?.dispose();
      this.rootGroup.remove(this.localDog.rig.group);
      this.disposeNametag(this.localDog.nametag);
      this.localDog = null;
    }
    for (const id of Array.from(this.remoteDogs.keys())) {
      this.removeRemoteDog(id);
    }
  }

  public update(
    dt: number,
    elapsed: number,
    localPos: THREE.Vector3,
    localYaw: number,
    localFlashlightRange: number,
    thiefTargets: RemoteThiefTarget[],
    tactical?: { wolfSpeedMultiplier?: number; baits?: Array<{ x: number; z: number }> }
  ): void {
    if (this.localDog) {
      this.updateLocalDog(dt, elapsed, localPos, localYaw, thiefTargets, tactical);
    }
    this.updateRemoteDogs(dt, elapsed, localPos, localFlashlightRange);
  }

  private advanceJumpArc(dog: LocalPlayerDog, dt: number): void {
    dog.jumpElapsed += dt;
    const u = Math.min(1, dog.jumpElapsed / PlayerDogManager.JUMP_DURATION);
    dog.position.y = 4 * PlayerDogManager.JUMP_PEAK * u * (1 - u);
    if (u >= 1) {
      dog.position.y = 0;
      dog.isJumping = false;
      dog.jumpElapsed = 0;
      dog.jumpCooldown = 0.28;
    }
  }

  private moveLocalDogToward(
    dog: LocalPlayerDog,
    targetX: number,
    targetZ: number,
    speed: number,
    dt: number
  ): number {
    const dx = targetX - dog.position.x;
    const dz = targetZ - dog.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.45 && !dog.isJumping) {
      return dist;
    }

    const dirX = dist > 1e-4 ? dx / dist : Math.sin(dog.yaw);
    const dirZ = dist > 1e-4 ? dz / dist : Math.cos(dog.yaw);

    // Automatically vault over 1.2m wooden farm fences!
    if (
      !dog.isJumping &&
      dog.jumpCooldown <= 0 &&
      this.world.isInteriorFenceAhead(
        dog.position.x,
        dog.position.z,
        dirX,
        dirZ,
        0.9,
        PlayerDogManager.DOG_RADIUS
      )
    ) {
      dog.isJumping = true;
      dog.jumpElapsed = 0;
      dog.gltf?.animator.playOneShot('jump', PlayerDogManager.JUMP_DURATION);
    }

    if (dog.isJumping) {
      this.advanceJumpArc(dog, dt);
    }

    const moveSpeed = dog.isJumping ? Math.max(speed, 12.5) : speed;
    const step = dog.isJumping ? moveSpeed * dt : Math.min(dist, moveSpeed * dt);
    dog.position.x += dirX * step;
    dog.position.z += dirZ * step;

    this.world.resolveCircleCollision(dog.position, PlayerDogManager.DOG_RADIUS);

    const desiredYaw = Math.atan2(dirX, dirZ);
    const delta = ((desiredYaw - dog.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    dog.yaw += delta * (1 - Math.exp(-15 * dt));

    dog.animPhase += dt * (moveSpeed * 2.9);
    return dist;
  }

  private updateLocalDog(
    dt: number,
    elapsed: number,
    ownerPos: THREE.Vector3,
    ownerYaw: number,
    thiefTargets: RemoteThiefTarget[],
    tactical?: { wolfSpeedMultiplier?: number; baits?: Array<{ x: number; z: number }> }
  ): void {
    const dog = this.localDog;
    if (!dog) return;

    if (dog.jumpCooldown > 0) dog.jumpCooldown = Math.max(0, dog.jumpCooldown - dt);
    if (dog.biteCooldown > 0) dog.biteCooldown = Math.max(0, dog.biteCooldown - dt);
    if (dog.barkCooldown > 0) dog.barkCooldown = Math.max(0, dog.barkCooldown - dt);

    const rawStats = getPlayerDogStats(dog.level);
    const speedMult = tactical?.wolfSpeedMultiplier ?? 1.0;
    const stats = { ...rawStats, speed: rawStats.speed * speedMult };
    const maxLeashDist = Math.max(36, stats.sniffRange + 14);

    // Meat Bait distraction: if a Thief threw Meat Bait within 22m, the Guard's Wolf runs to chew it!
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
        dog.targetSocketId = null;
        let baitMoving = false;
        if (nearestBait.dist > 0.9 || dog.isJumping) {
          this.moveLocalDogToward(dog, nearestBait.x, nearestBait.z, stats.speed, dt);
          baitMoving = true;
        }
        dog.rig.group.position.copy(dog.position);
        dog.rig.group.rotation.y = dog.yaw;
        dog.rig.group.visible = true;
        if (dog.gltf) {
          dog.gltf.animator.update(dt, {
            speed: baitMoving ? stats.speed : 0,
            isSprinting: baitMoving,
            isGrounded: !dog.isJumping,
          });
        }
        return;
      }
    }

    // Sniff out closest online Thief (WORKS STRAIGHT THROUGH LARGE HIDING BUSHES!)
    let bestTarget: RemoteThiefTarget | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < thiefTargets.length; i++) {
      const t = thiefTargets[i];
      const distFromDog = Math.hypot(t.x - dog.position.x, t.z - dog.position.z);
      const distFromOwner = Math.hypot(t.x - ownerPos.x, t.z - ownerPos.z);
      if (distFromOwner > maxLeashDist) continue;
      if (distFromDog <= stats.sniffRange || distFromOwner <= stats.sniffRange) {
        if (distFromDog < bestDist) {
          bestDist = distFromDog;
          bestTarget = t;
        }
      }
    }

    const heelX = ownerPos.x + Math.cos(ownerYaw) * 1.45 - Math.sin(ownerYaw) * 0.55;
    const heelZ = ownerPos.z - Math.sin(ownerYaw) * 1.45 - Math.cos(ownerYaw) * 0.55;
    const distToOwner = Math.hypot(ownerPos.x - dog.position.x, ownerPos.z - dog.position.z);

    let isMoving = false;

    switch (dog.state) {
      case 'STUNNED': {
        dog.stunTimer -= dt;
        dog.isJumping = false;
        if (dog.position.y > 0) dog.position.y = Math.max(0, dog.position.y - 10 * dt);
        dog.rig.stunHalo.visible = true;
        dog.rig.stunHalo.rotation.y += dt * 6.8;
        if (dog.stunTimer <= 0) {
          dog.stunTimer = 0;
          dog.rig.stunHalo.visible = false;
          dog.state = bestTarget ? 'CHASE' : 'RETURN';
        }
        break;
      }

      case 'FOLLOW': {
        dog.rig.stunHalo.visible = false;
        if (bestTarget) {
          dog.state = 'CHASE';
          dog.targetSocketId = bestTarget.socketId;
          if (dog.barkCooldown <= 0) {
            dog.barkCooldown = 2.8;
            this.callbacks.onLocalDogBark?.(
              dog.position.x,
              dog.position.z,
              bestTarget.isHiddenInBush,
              bestTarget.username
            );
          }
          break;
        }

        const distToHeel = Math.hypot(heelX - dog.position.x, heelZ - dog.position.z);
        if (distToHeel > 0.7 || dog.isJumping) {
          const followSpeed = distToHeel > 6 ? stats.speed : Math.min(stats.speed, 8.2);
          this.moveLocalDogToward(dog, heelX, heelZ, followSpeed, dt);
          isMoving = true;
        } else {
          const delta = ((ownerYaw - dog.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          dog.yaw += delta * (1 - Math.exp(-8 * dt));
        }
        break;
      }

      case 'CHASE': {
        dog.rig.stunHalo.visible = false;
        if (!bestTarget || distToOwner > maxLeashDist + 4) {
          dog.state = 'RETURN';
          dog.targetSocketId = null;
          break;
        }

        dog.targetSocketId = bestTarget.socketId;
        const dTarget = Math.hypot(bestTarget.x - dog.position.x, bestTarget.z - dog.position.z);

        if (dTarget > 1.15 || dog.isJumping) {
          this.moveLocalDogToward(dog, bestTarget.x, bestTarget.z, stats.speed, dt);
          isMoving = true;
        } else {
          const desiredYaw = Math.atan2(bestTarget.x - dog.position.x, bestTarget.z - dog.position.z);
          const delta = ((desiredYaw - dog.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          dog.yaw += delta * (1 - Math.exp(-16 * dt));
        }

        // Bite Thief (works even if Thief is hiding in a Large Bush!)
        if (
          !dog.isJumping &&
          dTarget <= PlayerDogManager.BITE_RANGE &&
          dog.biteCooldown <= 0
        ) {
          dog.biteCooldown = PlayerDogManager.BITE_COOLDOWN;
          dog.gltf?.animator.playOneShot('attack', 0.36);
          this.callbacks.onLocalDogBite?.(bestTarget.socketId);
        }
        break;
      }

      case 'RETURN': {
        dog.rig.stunHalo.visible = false;
        if (bestTarget && distToOwner <= maxLeashDist) {
          dog.state = 'CHASE';
          dog.targetSocketId = bestTarget.socketId;
          if (dog.barkCooldown <= 0) {
            dog.barkCooldown = 2.8;
            this.callbacks.onLocalDogBark?.(
              dog.position.x,
              dog.position.z,
              bestTarget.isHiddenInBush,
              bestTarget.username
            );
          }
          break;
        }

        const dHeel = this.moveLocalDogToward(dog, heelX, heelZ, stats.speed * 0.95, dt);
        isMoving = true;
        if (dHeel <= 2.2 && !dog.isJumping) {
          dog.state = 'FOLLOW';
        }
        break;
      }
    }

    dog.rig.group.position.copy(dog.position);
    dog.rig.group.rotation.y = dog.yaw;
    dog.rig.group.visible = true;

    if (dog.gltf) {
      dog.gltf.animator.update(dt, {
        speed: isMoving ? (dog.state === 'CHASE' ? stats.speed : 6.0) : 0,
        isSprinting: dog.state === 'CHASE',
        isGrounded: !dog.isJumping,
        isStunned: dog.state === 'STUNNED',
      });
    } else {
      this.animateDogRig(dog.rig, dog.state, dog.isJumping, isMoving, dog.animPhase, dt, elapsed);
    }
  }

  private updateRemoteDogs(
    dt: number,
    elapsed: number,
    localPos: THREE.Vector3,
    localFlashRange: number
  ): void {
    const posLerp = 1 - Math.exp(-16 * dt);
    const yawLerp = 1 - Math.exp(-15 * dt);
    const visDist = Math.max(58, localFlashRange + 18);
    const visDistSq = visDist * visDist;

    for (const dog of this.remoteDogs.values()) {
      const moveSq = dog.currentPos.distanceToSquared(dog.targetPos);
      if (moveSq > 16 * 16) {
        dog.currentPos.copy(dog.targetPos);
      } else {
        dog.currentPos.lerp(dog.targetPos, posLerp);
      }

      const yawDelta = ((dog.targetYaw - dog.currentYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      dog.currentYaw += yawDelta * yawLerp;

      dog.rig.group.position.copy(dog.currentPos);
      dog.rig.group.rotation.y = dog.currentYaw;

      const dx = dog.currentPos.x - localPos.x;
      const dz = dog.currentPos.z - localPos.z;
      const visible = dx * dx + dz * dz <= visDistSq;
      dog.rig.group.visible = visible;
      if (!visible) continue;

      const isMoving = moveSq > 0.0025;
      if (isMoving) {
        dog.animPhase += dt * (dog.state === 'CHASE' ? 32 : 18);
      }

      dog.rig.stunHalo.visible = dog.state === 'STUNNED';
      if (dog.state === 'STUNNED') {
        dog.rig.stunHalo.rotation.y += dt * 6.8;
      }

      if (dog.gltf) {
        dog.gltf.animator.update(dt, {
          speed: isMoving ? (dog.state === 'CHASE' ? 11.5 : 5.5) : 0,
          isSprinting: dog.state === 'CHASE',
          isGrounded: !dog.isJumping,
          isStunned: dog.state === 'STUNNED',
        });
      } else {
        this.animateDogRig(
          dog.rig,
          dog.state,
          dog.isJumping,
          isMoving,
          dog.animPhase,
          dt,
          elapsed
        );
      }
    }
  }

  private animateDogRig(
    rig: DogRig,
    state: DogState,
    isJumping: boolean,
    isMoving: boolean,
    animPhase: number,
    dt: number,
    elapsed: number
  ): void {
    const blend = 1 - Math.exp(-14 * dt);

    if (state === 'STUNNED') {
      rig.headPivot.rotation.z = Math.sin(elapsed * 11) * 0.38;
      rig.headPivot.rotation.x = 0.25;
      rig.bodyPivot.position.y += (-0.08 - rig.bodyPivot.position.y) * blend;
      rig.frontLeftLeg.rotation.x *= 1 - blend;
      rig.frontRightLeg.rotation.x *= 1 - blend;
      rig.backLeftLeg.rotation.x *= 1 - blend;
      rig.backRightLeg.rotation.x *= 1 - blend;
      rig.tailPivot.rotation.y *= 1 - blend;
    } else if (isJumping) {
      rig.frontLeftLeg.rotation.x += (-0.7 - rig.frontLeftLeg.rotation.x) * blend;
      rig.frontRightLeg.rotation.x += (-0.7 - rig.frontRightLeg.rotation.x) * blend;
      rig.backLeftLeg.rotation.x += (0.7 - rig.backLeftLeg.rotation.x) * blend;
      rig.backRightLeg.rotation.x += (0.7 - rig.backRightLeg.rotation.x) * blend;
      rig.headPivot.rotation.z *= 1 - blend;
      rig.headPivot.rotation.x *= 1 - blend;
      rig.bodyPivot.position.y *= 1 - blend;
    } else if (isMoving) {
      const stride = Math.sin(animPhase);
      const amp = state === 'CHASE' ? 0.85 : 0.55;
      if (state === 'CHASE') {
        rig.frontLeftLeg.rotation.x = stride * amp;
        rig.frontRightLeg.rotation.x = stride * amp * 0.9;
        rig.backLeftLeg.rotation.x = -stride * amp;
        rig.backRightLeg.rotation.x = -stride * amp * 0.9;
      } else {
        rig.frontLeftLeg.rotation.x = stride * amp;
        rig.backRightLeg.rotation.x = stride * amp;
        rig.frontRightLeg.rotation.x = -stride * amp;
        rig.backLeftLeg.rotation.x = -stride * amp;
      }
      rig.bodyPivot.position.y = Math.abs(Math.cos(animPhase)) * 0.045;
      rig.headPivot.rotation.z *= 1 - blend;
      rig.headPivot.rotation.x = state === 'CHASE' ? -0.14 : 0;
      rig.tailPivot.rotation.y = Math.sin(elapsed * (state === 'CHASE' ? 18 : 10)) * 0.45;
    } else {
      rig.frontLeftLeg.rotation.x *= 1 - blend;
      rig.frontRightLeg.rotation.x *= 1 - blend;
      rig.backLeftLeg.rotation.x *= 1 - blend;
      rig.backRightLeg.rotation.x *= 1 - blend;
      rig.bodyPivot.position.y *= 1 - blend;
      rig.headPivot.rotation.z *= 1 - blend;
      rig.headPivot.rotation.x *= 1 - blend;
      rig.tailPivot.rotation.y = Math.sin(elapsed * 7) * 0.35;
    }
  }

  /**
   * Returns all player-owned dogs (both local Guard's dog and remote Guards' dogs)
   * formatted as DogSnapshot[] for seamless rendering on the 2D Minimap.
   */
  public getMinimapDogs(): DogSnapshot[] {
    const out: DogSnapshot[] = [];
    if (this.localDog) {
      out.push({
        id: 'local_player_dog',
        masterId: 'self',
        state: this.localDog.state,
        x: this.localDog.position.x,
        z: this.localDog.position.z,
        stunTimer: this.localDog.stunTimer,
      });
    }
    for (const d of this.remoteDogs.values()) {
      out.push({
        id: `remote_dog_${d.ownerSocketId}`,
        masterId: d.ownerSocketId,
        state: d.state,
        x: d.currentPos.x,
        z: d.currentPos.z,
        stunTimer: d.stunRemaining,
      });
    }
    return out;
  }
}
