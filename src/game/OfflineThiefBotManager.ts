import * as THREE from 'three';
import type {
  CropNode,
  DogSnapshot,
  NPCSnapshot,
  RemotePlayerMinimapSnapshot,
} from '../types';
import { THIEF_BOT_MODEL_FILES } from './CharacterCatalog';
import { ModelLoader, type LoadedCharacterInstance } from './ModelLoader';
import { ProceduralAssets, type HumanoidRig } from './ProceduralAssets';
import type { WorldBuilder } from './WorldBuilder';

type OfflineThiefState = 'SEEK_CROP' | 'HARVEST' | 'FLEE_HIDE' | 'SELL' | 'DEAD';

interface OfflineThiefBot {
  slot: number;
  id: string;
  name: string;
  modelFile: string;
  rig: HumanoidRig;
  gltf: LoadedCharacterInstance | null;
  nametag: THREE.Sprite;
  beamMesh: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  position: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  carriedCount: number;
  sellTargetCount: number;
  state: OfflineThiefState;
  targetCrop: CropNode | null;
  harvestTimer: number;
  fleeTarget: THREE.Vector3;
  fleeSafeTimer: number;
  respawnTimer: number;
  isMoving: boolean;
  isSprinting: boolean;
  isJumping: boolean;
  jumpElapsed: number;
  jumpCooldown: number;
  isFlashlightOn: boolean;
  flashlightTimer: number;
  isHiddenInBush: boolean;
  isHarvesting: boolean;
}

/**
 * Offline 4 Bot Thieves (`[BOT] Trộm #1..4` -> 1 Human + 4 Bots = 5 Thieves total!)
 * Runs the identical 4-state FSM (SEEK_CROP / HARVEST / FLEE_HIDE / SELL + 5s respawn)
 * with random non-Cow/non-Wolf .gltf models, real 20s crop harvesting, fence vaulting & bush hiding!
 */
export class OfflineThiefBotManager {
  private readonly rootGroup = new THREE.Group();
  private readonly bots: OfflineThiefBot[] = [];
  private readonly beamGeo: THREE.BufferGeometry;
  private active = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: WorldBuilder
  ) {
    this.rootGroup.name = 'OfflineThiefBotManagerRoot';
    this.scene.add(this.rootGroup);
    this.beamGeo = this.createBeamGeo(24, (20 * Math.PI) / 180);
  }

  private createBeamGeo(length: number, halfFov: number): THREE.BufferGeometry {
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

  private createNametag(label: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 60;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = 'rgba(38, 26, 10, 0.88)';
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(10, 9, 236, 42, 13);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 20px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, fog: true })
    );
    sprite.scale.set(2.1, 0.48, 1);
    sprite.position.set(0, 2.48, 0);
    return sprite;
  }

  public setEnabled(enabled: boolean, count = 4): void {
    this.active = enabled;
    if (!enabled) {
      this.clearAll();
      return;
    }
    if (this.bots.length === count) return;
    this.clearAll();
    for (let i = 1; i <= count; i++) {
      this.spawnBot(i);
    }
  }

  private pickEdgeSpawn(): THREE.Vector3 {
    const pick = Math.floor(Math.random() * 4);
    if (pick === 0) return new THREE.Vector3(-73, 0, -52 + Math.random() * 104);
    if (pick === 1) return new THREE.Vector3(73, 0, -52 + Math.random() * 104);
    if (pick === 2) return new THREE.Vector3(-52 + Math.random() * 104, 0, -73);
    return new THREE.Vector3(-52 + Math.random() * 104, 0, 73);
  }

  private spawnBot(slot: number): void {
    const modelFile =
      THIEF_BOT_MODEL_FILES[
        (slot * 9 + Math.floor(Math.random() * THIEF_BOT_MODEL_FILES.length)) %
          THIEF_BOT_MODEL_FILES.length
      ];
    const rig = ProceduralAssets.createPlayerModel();
    const name = `[BOT] Trộm #${slot}`;
    const nametag = this.createNametag(name);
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
    const beamMesh = new THREE.Mesh(this.beamGeo, beamMat);
    beamMesh.position.set(0.28, 1.32, 0.28);
    beamMesh.rotation.x = 0.05;
    rig.group.add(beamMesh);

    const pos = this.pickEdgeSpawn();
    this.world.resolveCircleCollision(pos, 0.45);
    const yaw = Math.atan2(-pos.x, -pos.z);
    rig.group.position.copy(pos);
    rig.group.rotation.y = yaw;
    this.rootGroup.add(rig.group);

    const bot: OfflineThiefBot = {
      slot,
      id: `offline_bot_thief_${slot}`,
      name,
      modelFile,
      rig,
      gltf: null,
      nametag,
      beamMesh,
      beamMat,
      position: pos,
      yaw,
      hp: 100,
      maxHp: 100,
      carriedCount: 0,
      sellTargetCount: 3 + Math.floor(Math.random() * 3),
      state: 'SEEK_CROP',
      targetCrop: null,
      harvestTimer: 0,
      fleeTarget: new THREE.Vector3(),
      fleeSafeTimer: 0,
      respawnTimer: 0,
      isMoving: false,
      isSprinting: false,
      isJumping: false,
      jumpElapsed: 0,
      jumpCooldown: 0,
      isFlashlightOn: Math.random() > 0.45,
      flashlightTimer: 4 + Math.random() * 5,
      isHiddenInBush: false,
      isHarvesting: false,
    };
    this.pickCrop(bot);
    this.bots.push(bot);

    void ModelLoader.loadCharacterInstance(modelFile, {
      targetHeight: 1.7,
      castShadow: false,
      receiveShadow: false,
    }).then((inst) => {
      if (!inst || !this.bots.includes(bot)) {
        inst?.dispose();
        return;
      }
      bot.gltf = inst;
      bot.rig.bodyPivot.visible = false;
      bot.rig.group.add(inst.root);
    });
  }

  public clearAll(): void {
    for (const b of this.bots) {
      b.gltf?.dispose();
      (b.nametag.material as THREE.SpriteMaterial).map?.dispose();
      (b.nametag.material as THREE.SpriteMaterial).dispose();
      b.beamMat.dispose();
      this.rootGroup.remove(b.rig.group);
    }
    this.bots.length = 0;
  }

  private pickCrop(bot: OfflineThiefBot): void {
    const crops = this.world.crops;
    if (crops.length === 0) return;
    let best: CropNode | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < 20; i++) {
      const c = crops[Math.floor(Math.random() * crops.length)];
      if (!c.harvestable) continue;
      const d = Math.hypot(c.position.x - bot.position.x, c.position.z - bot.position.z);
      const score = d + Math.random() * 14;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    bot.targetCrop = best;
  }

  private startFlee(bot: OfflineThiefBot, threatX: number, threatZ: number): void {
    bot.state = 'FLEE_HIDE';
    bot.isHarvesting = false;
    bot.isFlashlightOn = false;
    bot.fleeSafeTimer = 0;

    let bestBush: { x: number; z: number } | null = null;
    let bestScore = Infinity;
    for (const hb of this.world.hidingBushes) {
      const dSelf = Math.hypot(hb.x - bot.position.x, hb.z - bot.position.z);
      if (dSelf > 46) continue;
      const dThreat = Math.hypot(hb.x - threatX, hb.z - threatZ);
      const score = dSelf - dThreat * 0.45;
      if (score < bestScore) {
        bestScore = score;
        bestBush = hb;
      }
    }
    if (bestBush) {
      bot.fleeTarget.set(bestBush.x, 0, bestBush.z);
    } else {
      const dx = bot.position.x - threatX;
      const dz = bot.position.z - threatZ;
      const len = Math.hypot(dx, dz) || 1;
      bot.fleeTarget.set(
        Math.max(-72, Math.min(72, bot.position.x + (dx / len) * 24)),
        0,
        Math.max(-72, Math.min(72, bot.position.z + (dz / len) * 24))
      );
    }
  }

  private moveToward(bot: OfflineThiefBot, tx: number, tz: number, speed: number, dt: number): number {
    if (bot.jumpCooldown > 0) bot.jumpCooldown = Math.max(0, bot.jumpCooldown - dt);
    const dx = tx - bot.position.x;
    const dz = tz - bot.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.35 && !bot.isJumping) return dist;

    const dirX = dist > 1e-4 ? dx / dist : Math.sin(bot.yaw);
    const dirZ = dist > 1e-4 ? dz / dist : Math.cos(bot.yaw);

    if (
      !bot.isJumping &&
      bot.jumpCooldown <= 0 &&
      this.world.isInteriorFenceAhead(bot.position.x, bot.position.z, dirX, dirZ, 0.95, 0.45)
    ) {
      bot.isJumping = true;
      bot.jumpElapsed = 0;
      bot.gltf?.animator.playOneShot('jump', 0.44);
    }

    if (bot.isJumping) {
      bot.jumpElapsed += dt;
      const u = Math.min(1, bot.jumpElapsed / 0.45);
      bot.position.y = 4 * 1.7 * u * (1 - u);
      if (u >= 1) {
        bot.position.y = 0;
        bot.isJumping = false;
        bot.jumpElapsed = 0;
        bot.jumpCooldown = 0.35;
      }
    }

    const spd = bot.isJumping ? Math.max(speed, 7.2) : speed;
    const step = bot.isJumping ? spd * dt : Math.min(dist, spd * dt);
    bot.position.x += dirX * step;
    bot.position.z += dirZ * step;
    this.world.resolveCircleCollision(bot.position, 0.45);

    const desiredYaw = Math.atan2(dirX, dirZ);
    const delta = ((desiredYaw - bot.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    bot.yaw += delta * (1 - Math.exp(-12 * dt));
    return dist;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    guards: NPCSnapshot[],
    dogs: DogSnapshot[]
  ): void {
    if (!this.active) return;
    const cullSq = 55 * 55;

    for (const bot of this.bots) {
      if (bot.state === 'DEAD') {
        bot.rig.group.visible = false;
        bot.respawnTimer -= dt;
        if (bot.respawnTimer <= 0) {
          bot.position.copy(this.pickEdgeSpawn());
          this.world.resolveCircleCollision(bot.position, 0.45);
          bot.hp = bot.maxHp;
          bot.carriedCount = 0;
          bot.state = 'SEEK_CROP';
          this.pickCrop(bot);
        }
        continue;
      }

      // Check nearest Cow Guard / Wolf threat
      let nearestThreatDist = Infinity;
      let threatX = 0;
      let threatZ = 0;
      let threatIsWolf = false;

      for (const g of guards) {
        if (g.state === 'STUNNED') continue;
        const d = Math.hypot(g.x - bot.position.x, g.z - bot.position.z);
        if (d < nearestThreatDist) {
          nearestThreatDist = d;
          threatX = g.x;
          threatZ = g.z;
          threatIsWolf = false;
        }
      }
      for (const d of dogs) {
        if (d.state === 'STUNNED') continue;
        const dist = Math.hypot(d.x - bot.position.x, d.z - bot.position.z);
        if (dist < nearestThreatDist) {
          nearestThreatDist = dist;
          threatX = d.x;
          threatZ = d.z;
          threatIsWolf = true;
        }
      }

      const inSafe = this.world.isInSafeZone(bot.position.x, bot.position.z);

      // Smart flashlight toggle: turns off when Cow Guard approaches
      if (bot.state === 'FLEE_HIDE' || nearestThreatDist < 22) {
        bot.isFlashlightOn = false;
      } else {
        bot.flashlightTimer -= dt;
        if (bot.flashlightTimer <= 0) {
          bot.isFlashlightOn = !bot.isFlashlightOn;
          bot.flashlightTimer = 4 + Math.random() * 6;
        }
      }

      if (bot.state !== 'FLEE_HIDE' && !inSafe && nearestThreatDist < 13.0) {
        this.startFlee(bot, threatX, threatZ);
      }

      // Offline Cow Guards & Wolves can wound and down Bot Thieves -> 5s respawn at edge!
      if (!inSafe) {
        if (threatIsWolf && nearestThreatDist <= 2.2) {
          bot.hp -= 16 * dt;
        } else if (!threatIsWolf && !bot.isHiddenInBush && nearestThreatDist <= 10.5) {
          bot.hp -= 10 * dt;
        }
        if (bot.hp <= 0) {
          bot.hp = 0;
          bot.state = 'DEAD';
          bot.respawnTimer = 5.0;
          bot.carriedCount = 0;
          bot.isFlashlightOn = false;
          bot.isHarvesting = false;
          bot.rig.group.visible = false;
          continue;
        }
      }

      bot.isMoving = false;
      bot.isSprinting = false;
      bot.isHarvesting = false;

      switch (bot.state) {
        case 'SEEK_CROP': {
          if (!bot.targetCrop || !bot.targetCrop.harvestable) {
            this.pickCrop(bot);
          }
          if (!bot.targetCrop) break;
          const dist = this.moveToward(
            bot,
            bot.targetCrop.position.x,
            bot.targetCrop.position.z,
            5.8,
            dt
          );
          bot.isMoving = true;
          if (dist <= 1.85 && !bot.isJumping) {
            bot.state = 'HARVEST';
            bot.harvestTimer = 1.35;
            bot.isMoving = false;
          }
          break;
        }

        case 'HARVEST': {
          if (!bot.targetCrop || !bot.targetCrop.harvestable) {
            bot.state = 'SEEK_CROP';
            this.pickCrop(bot);
            break;
          }
          bot.isHarvesting = true;
          bot.harvestTimer -= dt;
          if (bot.harvestTimer <= 0) {
            bot.isHarvesting = false;
            this.world.setCropHarvested(bot.targetCrop.id, true);
            bot.carriedCount += 1;
            bot.targetCrop = null;
            if (bot.carriedCount >= bot.sellTargetCount) {
              bot.state = 'SELL';
            } else {
              bot.state = 'SEEK_CROP';
              this.pickCrop(bot);
            }
          }
          break;
        }

        case 'FLEE_HIDE': {
          bot.isFlashlightOn = false;
          const dist = Math.hypot(
            bot.fleeTarget.x - bot.position.x,
            bot.fleeTarget.z - bot.position.z
          );
          if (dist <= 1.5 && threatIsWolf && nearestThreatDist < 6.5) {
            this.startFlee(bot, threatX, threatZ);
          }
          if (dist > 1.35 || bot.isJumping) {
            this.moveToward(bot, bot.fleeTarget.x, bot.fleeTarget.z, 9.2, dt);
            bot.isMoving = true;
            bot.isSprinting = true;
            bot.fleeSafeTimer = 0;
          } else if (nearestThreatDist > 16.5) {
            bot.fleeSafeTimer += dt;
            if (bot.fleeSafeTimer >= 3.2) {
              bot.state = bot.carriedCount >= bot.sellTargetCount ? 'SELL' : 'SEEK_CROP';
              if (bot.state === 'SEEK_CROP') this.pickCrop(bot);
            }
          } else {
            bot.fleeSafeTimer = 0;
          }
          break;
        }

        case 'SELL': {
          const dist = this.moveToward(
            bot,
            this.world.safeZoneCenter.x,
            this.world.safeZoneCenter.z,
            6.8,
            dt
          );
          bot.isMoving = true;
          if (dist <= 4.6 && !bot.isJumping) {
            bot.carriedCount = 0;
            bot.sellTargetCount = 3 + Math.floor(Math.random() * 3);
            bot.state = 'SEEK_CROP';
            this.pickCrop(bot);
          }
          break;
        }
      }

      bot.isHiddenInBush = !inSafe && this.world.isInHidingBush(bot.position.x, bot.position.z);

      bot.rig.group.position.copy(bot.position);
      bot.rig.group.rotation.y = bot.yaw;
      bot.beamMesh.visible = bot.isFlashlightOn;

      const dxP = bot.position.x - playerPos.x;
      const dzP = bot.position.z - playerPos.z;
      const vis = dxP * dxP + dzP * dzP <= cullSq;
      bot.rig.group.visible = vis;
      if (vis && bot.gltf) {
        bot.gltf.animator.update(dt, {
          speed: bot.isMoving ? (bot.isSprinting ? 9.2 : 5.8) : 0,
          isSprinting: bot.isSprinting,
          isGrounded: !bot.isJumping,
          isHarvesting: bot.isHarvesting,
          isHiddenInBush: bot.isHiddenInBush,
        });
      }
    }
  }

  public getBotCount(): number {
    return this.bots.length;
  }

  public getMinimapSnapshots(): RemotePlayerMinimapSnapshot[] {
    const out: RemotePlayerMinimapSnapshot[] = [];
    for (const b of this.bots) {
      if (b.state === 'DEAD') continue;
      out.push({
        socketId: b.id,
        username: b.name,
        role: 'thief',
        isBot: true,
        x: b.position.x,
        z: b.position.z,
        yaw: b.yaw,
        isFlashlightOn: b.isFlashlightOn,
        flashlightRange: 24,
        flashlightHalfAngle: (20 * Math.PI) / 180,
        isHiddenInBush: b.isHiddenInBush,
        isSpotted: false,
        isHarvestingNoise: b.isHarvesting,
      });
    }
    return out;
  }
}
