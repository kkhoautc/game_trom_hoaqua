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

export interface OfflineThiefBotCallbacks {
  onBotMeleeAttack?: (
    origin: THREE.Vector3,
    forwardDir: THREE.Vector3,
    range: number,
    wolfStunSec: number,
    knockback: number
  ) => void;
  onBotUseGadget?: (
    gadget: 'bait' | 'smoke' | 'clone',
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    ownerName: string,
    modelFile: string
  ) => void;
}

interface OfflineThiefBot {
  slot: number;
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
  fleeIsBushTarget: boolean;
  fleeSafeTimer: number;
  fleeReplanTimer: number;
  respawnTimer: number;

  // Pro Bot Thief stats: Shift-sprint stamina + Melee Weapon + Tactical Skills!
  stamina: number;
  maxStamina: number;
  isExhausted: boolean;
  equippedWeapon: 'knife' | 'stick';
  attackCooldown: number;
  slashTimer: number;
  baitCooldown: number;
  smokeCooldown: number;
  cloneCooldown: number;
  skillGlobalCooldown: number;
  jukeSign: number;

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
 * Offline 4 Pro Bot Thieves (`[BOT] Trộm #1..4` -> 1 Human + 4 Bots = 5 Thieves total!)
 * Features real stamina-managed Shift-sprinting (10.6 m/s), Knife/Stick melee stunning
 * against Wolves & Cow Guards, Meat Bait / Smoke Bomb / Decoy Clone usage, fence vaulting,
 * and anti-bush-suicide evasion when chased by Wolves!
 */
export class OfflineThiefBotManager {
  private readonly rootGroup = new THREE.Group();
  private readonly bots: OfflineThiefBot[] = [];
  private readonly beamGeo: THREE.BufferGeometry;
  private readonly meleeForwardScratch = new THREE.Vector3();
  private active = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly world: WorldBuilder,
    private readonly callbacks: OfflineThiefBotCallbacks = {}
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

    const equippedWeapon: 'knife' | 'stick' = slot % 2 === 0 ? 'stick' : 'knife';
    const weaponMount = new THREE.Group();
    weaponMount.position.set(-0.34, 1.06, 0.3);
    const props = ProceduralAssets.createGltfWeaponProps();
    props.knife.visible = equippedWeapon === 'knife';
    props.stick.visible = equippedWeapon === 'stick';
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
      weaponMount,
      weaponKnife: props.knife,
      weaponStick: props.stick,
      slashArcMesh,
      slashArcMat,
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
      fleeIsBushTarget: false,
      fleeSafeTimer: 0,
      fleeReplanTimer: 0,
      respawnTimer: 0,
      stamina: 100,
      maxStamina: 100,
      isExhausted: false,
      equippedWeapon,
      attackCooldown: 0,
      slashTimer: 0,
      baitCooldown: 1 + Math.random() * 2,
      smokeCooldown: 1 + Math.random() * 2,
      cloneCooldown: 2 + Math.random() * 3,
      skillGlobalCooldown: 0,
      jukeSign: Math.random() > 0.5 ? 1 : -1,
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
      b.slashArcMesh.geometry.dispose();
      b.slashArcMat.dispose();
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

  private pickOpenEscapePoint(
    bot: OfflineThiefBot,
    threatX: number,
    threatZ: number
  ): { x: number; z: number } {
    const safeDist = Math.hypot(
      this.world.safeZoneCenter.x - bot.position.x,
      this.world.safeZoneCenter.z - bot.position.z
    );
    const threatToSafe = Math.hypot(
      this.world.safeZoneCenter.x - threatX,
      this.world.safeZoneCenter.z - threatZ
    );
    if (safeDist <= 38 && safeDist < threatToSafe + 6) {
      return { x: this.world.safeZoneCenter.x, z: this.world.safeZoneCenter.z };
    }

    const dx = bot.position.x - threatX;
    const dz = bot.position.z - threatZ;
    const baseAngle = Math.hypot(dx, dz) > 0.1 ? Math.atan2(dz, dx) : Math.random() * Math.PI * 2;
    const jukeAngle = baseAngle + bot.jukeSign * (0.35 + Math.random() * 0.35);
    const escapeDist = 28 + Math.random() * 10;
    let ex = bot.position.x + Math.cos(jukeAngle) * escapeDist;
    let ez = bot.position.z + Math.sin(jukeAngle) * escapeDist;

    if (Math.abs(ex) > 70 || Math.abs(ez) > 70) {
      const toCenter = Math.atan2(-bot.position.z, -bot.position.x) + bot.jukeSign * 0.55;
      ex = bot.position.x + Math.cos(toCenter) * 28;
      ez = bot.position.z + Math.sin(toCenter) * 28;
    }

    return {
      x: Math.max(-71, Math.min(71, ex)),
      z: Math.max(-71, Math.min(71, ez)),
    };
  }

  private startFlee(
    bot: OfflineThiefBot,
    threatX: number,
    threatZ: number,
    wolfNearby: boolean
  ): void {
    bot.state = 'FLEE_HIDE';
    bot.isHarvesting = false;
    bot.isFlashlightOn = false;
    bot.fleeSafeTimer = 0;
    bot.fleeReplanTimer = 1.6;
    if (Math.random() < 0.45) bot.jukeSign *= -1;

    // Anti-Bush-Suicide: NEVER hide in a bush when a Wolf is nearby!
    if (wolfNearby) {
      const pt = this.pickOpenEscapePoint(bot, threatX, threatZ);
      bot.fleeTarget.set(pt.x, 0, pt.z);
      bot.fleeIsBushTarget = false;
      return;
    }

    let bestBush: { x: number; z: number } | null = null;
    let bestScore = Infinity;
    for (const hb of this.world.hidingBushes) {
      const dSelf = Math.hypot(hb.x - bot.position.x, hb.z - bot.position.z);
      if (dSelf > 46) continue;
      const dThreat = Math.hypot(hb.x - threatX, hb.z - threatZ);
      if (dThreat < 14.0) continue;
      const score = dSelf - dThreat * 0.45;
      if (score < bestScore) {
        bestScore = score;
        bestBush = hb;
      }
    }
    if (bestBush) {
      bot.fleeTarget.set(bestBush.x, 0, bestBush.z);
      bot.fleeIsBushTarget = true;
    } else {
      const pt = this.pickOpenEscapePoint(bot, threatX, threatZ);
      bot.fleeTarget.set(pt.x, 0, pt.z);
      bot.fleeIsBushTarget = false;
    }
  }

  private updateStamina(
    bot: OfflineThiefBot,
    wantsSprint: boolean,
    isMoving: boolean,
    dt: number
  ): boolean {
    if (wantsSprint && isMoving && !bot.isExhausted && bot.stamina > 0) {
      bot.stamina = Math.max(0, bot.stamina - 28 * dt);
      if (bot.stamina <= 0) bot.isExhausted = true;
      return true;
    }
    const regen = isMoving ? 18 : 28;
    bot.stamina = Math.min(bot.maxStamina, bot.stamina + regen * dt);
    if (bot.isExhausted && bot.stamina >= 25) bot.isExhausted = false;
    return false;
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
      bot.position.y = 4 * 1.75 * u * (1 - u);
      if (u >= 1) {
        bot.position.y = 0;
        bot.isJumping = false;
        bot.jumpElapsed = 0;
        bot.jumpCooldown = 0.35;
      }
    }

    const spd = bot.isJumping ? Math.max(speed, 7.6) : speed;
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
          bot.stamina = bot.maxStamina;
          bot.isExhausted = false;
          bot.carriedCount = 0;
          bot.state = 'SEEK_CROP';
          this.pickCrop(bot);
        }
        continue;
      }

      if (bot.attackCooldown > 0) bot.attackCooldown = Math.max(0, bot.attackCooldown - dt);
      if (bot.slashTimer > 0) bot.slashTimer = Math.max(0, bot.slashTimer - dt);
      if (bot.baitCooldown > 0) bot.baitCooldown = Math.max(0, bot.baitCooldown - dt);
      if (bot.smokeCooldown > 0) bot.smokeCooldown = Math.max(0, bot.smokeCooldown - dt);
      if (bot.cloneCooldown > 0) bot.cloneCooldown = Math.max(0, bot.cloneCooldown - dt);
      if (bot.skillGlobalCooldown > 0) {
        bot.skillGlobalCooldown = Math.max(0, bot.skillGlobalCooldown - dt);
      }

      // Separate nearest Wolf & nearest Cow Guard threats!
      let wolfDist = Infinity;
      let wolfX = 0;
      let wolfZ = 0;
      let guardDist = Infinity;
      let guardX = 0;
      let guardZ = 0;

      for (const g of guards) {
        if (g.state === 'STUNNED') continue;
        const d = Math.hypot(g.x - bot.position.x, g.z - bot.position.z);
        if (d < guardDist) {
          guardDist = d;
          guardX = g.x;
          guardZ = g.z;
        }
      }
      for (const d of dogs) {
        if (d.state === 'STUNNED') continue;
        const dist = Math.hypot(d.x - bot.position.x, d.z - bot.position.z);
        if (dist < wolfDist) {
          wolfDist = dist;
          wolfX = d.x;
          wolfZ = d.z;
        }
      }

      const threatIsWolf = wolfDist <= guardDist;
      const nearestThreatDist = threatIsWolf ? wolfDist : guardDist;
      const threatX = threatIsWolf ? wolfX : guardX;
      const threatZ = threatIsWolf ? wolfZ : guardZ;
      const wolfNearby = wolfDist < 17.5;
      const inSafe = this.world.isInSafeZone(bot.position.x, bot.position.z);

      // 1. MELEE COMBAT: Smack & STUN Wolves or close Cow Guards!
      if (!inSafe && bot.attackCooldown <= 0) {
        const meleeRange = bot.equippedWeapon === 'stick' ? 4.7 : 3.8;
        const wolfStunSec = bot.equippedWeapon === 'stick' ? 4.5 : 3.5;
        const knockback = bot.equippedWeapon === 'stick' ? 3.0 : 2.2;

        let targetX: number | null = null;
        let targetZ: number | null = null;
        if (wolfDist <= meleeRange) {
          targetX = wolfX;
          targetZ = wolfZ;
        } else if (guardDist <= Math.min(3.8, meleeRange)) {
          targetX = guardX;
          targetZ = guardZ;
        }

        if (targetX !== null && targetZ !== null) {
          const dx = targetX - bot.position.x;
          const dz = targetZ - bot.position.z;
          const len = Math.hypot(dx, dz) || 1;
          bot.yaw = Math.atan2(dx, dz);
          bot.attackCooldown = 0.95;
          bot.slashTimer = 0.28;
          bot.gltf?.animator.playOneShot('attack', 0.34);
          this.meleeForwardScratch.set(dx / len, 0, dz / len);
          this.callbacks.onBotMeleeAttack?.(
            bot.position,
            this.meleeForwardScratch,
            meleeRange,
            wolfStunSec,
            knockback
          );
          this.startFlee(bot, targetX, targetZ, wolfNearby);
        }
      }

      // 2. TACTICAL SKILLS: Meat Bait [Z], Smoke Bomb [X], Decoy Clone [C]!
      if (!inSafe && bot.skillGlobalCooldown <= 0 && this.callbacks.onBotUseGadget) {
        if (wolfDist <= 16.5 && wolfDist >= 3.2 && bot.baitCooldown <= 0) {
          const tx = wolfX - bot.position.x;
          const tz = wolfZ - bot.position.z;
          const len = Math.hypot(tx, tz) || 1;
          const nx = tx / len;
          const nz = tz / len;
          const sideX = -nz * bot.jukeSign;
          const sideZ = nx * bot.jukeSign;
          bot.baitCooldown = 16.0;
          bot.skillGlobalCooldown = 2.6;
          this.callbacks.onBotUseGadget(
            'bait',
            bot.position.x,
            bot.position.z,
            nx * 0.55 + sideX * 0.85,
            nz * 0.55 + sideZ * 0.85,
            bot.name,
            bot.modelFile
          );
          this.startFlee(bot, wolfX, wolfZ, true);
        } else if (
          guardDist <= 17.5 &&
          (guardDist <= 13.5 || bot.hp < 95) &&
          bot.smokeCooldown <= 0
        ) {
          bot.smokeCooldown = 20.0;
          bot.skillGlobalCooldown = 2.8;
          this.callbacks.onBotUseGadget(
            'smoke',
            bot.position.x,
            bot.position.z,
            bot.position.x - guardX,
            bot.position.z - guardZ,
            bot.name,
            bot.modelFile
          );
        } else if ((guardDist <= 15.5 || wolfDist <= 14.5) && bot.cloneCooldown <= 0) {
          const ax = bot.position.x - threatX;
          const az = bot.position.z - threatZ;
          const baseAng = Math.hypot(ax, az) > 0.1 ? Math.atan2(az, ax) : bot.yaw;
          const cloneAng = baseAng + bot.jukeSign * 0.95;
          const realAng = baseAng - bot.jukeSign * 0.95;
          bot.cloneCooldown = 24.0;
          bot.skillGlobalCooldown = 3.0;
          this.callbacks.onBotUseGadget(
            'clone',
            bot.position.x,
            bot.position.z,
            Math.cos(cloneAng),
            Math.sin(cloneAng),
            bot.name,
            bot.modelFile
          );
          bot.state = 'FLEE_HIDE';
          bot.fleeIsBushTarget = false;
          bot.fleeSafeTimer = 0;
          bot.fleeReplanTimer = 2.0;
          bot.fleeTarget.set(
            Math.max(-71, Math.min(71, bot.position.x + Math.cos(realAng) * 30)),
            0,
            Math.max(-71, Math.min(71, bot.position.z + Math.sin(realAng) * 30))
          );
        }
      }

      // Passive Safe Zone heal
      if (inSafe && bot.hp < bot.maxHp) {
        bot.hp = Math.min(bot.maxHp, bot.hp + 12 * dt);
      }

      // Smart flashlight toggle
      if (bot.state === 'FLEE_HIDE' || nearestThreatDist < 22) {
        bot.isFlashlightOn = false;
      } else {
        bot.flashlightTimer -= dt;
        if (bot.flashlightTimer <= 0) {
          bot.isFlashlightOn = !bot.isFlashlightOn;
          bot.flashlightTimer = 4 + Math.random() * 6;
        }
      }

      if (bot.state !== 'FLEE_HIDE' && !inSafe && (wolfDist < 13.5 || guardDist < 14.0)) {
        this.startFlee(bot, threatX, threatZ, wolfNearby);
      }

      // Offline Cow Guards & Wolves can wound and down Bot Thieves -> 5s respawn at edge!
      if (!inSafe) {
        if (wolfDist <= 2.0) {
          bot.hp -= 15 * dt;
        } else if (!bot.isHiddenInBush && guardDist <= 10.5) {
          bot.hp -= 9 * dt;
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
          if (!bot.targetCrop) {
            this.updateStamina(bot, false, false, dt);
            break;
          }
          const rawDist = Math.hypot(
            bot.targetCrop.position.x - bot.position.x,
            bot.targetCrop.position.z - bot.position.z
          );
          const wantsSprint = rawDist > 11.0 && bot.stamina > (bot.isSprinting ? 38 : 62);
          const sprinting = this.updateStamina(bot, wantsSprint, true, dt);
          const speed = sprinting ? 10.6 : 6.2;

          const dist = this.moveToward(
            bot,
            bot.targetCrop.position.x,
            bot.targetCrop.position.z,
            speed,
            dt
          );
          bot.isMoving = true;
          bot.isSprinting = sprinting;
          if (dist <= 1.85 && !bot.isJumping) {
            bot.state = 'HARVEST';
            bot.harvestTimer = 1.25;
            bot.isMoving = false;
            bot.isSprinting = false;
          }
          break;
        }

        case 'HARVEST': {
          this.updateStamina(bot, false, false, dt);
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
          bot.fleeReplanTimer = Math.max(0, bot.fleeReplanTimer - dt);
          const dist = Math.hypot(
            bot.fleeTarget.x - bot.position.x,
            bot.fleeTarget.z - bot.position.z
          );

          if (wolfNearby && (bot.fleeIsBushTarget || dist <= 2.2)) {
            const pt = this.pickOpenEscapePoint(bot, wolfX, wolfZ);
            bot.fleeTarget.set(pt.x, 0, pt.z);
            bot.fleeIsBushTarget = false;
            bot.fleeReplanTimer = 1.4;
          } else if (!bot.fleeIsBushTarget && bot.fleeReplanTimer <= 0 && nearestThreatDist < 14.0) {
            const pt = this.pickOpenEscapePoint(bot, threatX, threatZ);
            bot.fleeTarget.set(pt.x, 0, pt.z);
            bot.fleeReplanTimer = 1.5;
          }

          if (dist > 1.45 || bot.isJumping) {
            const wantsSprint = nearestThreatDist < 24.0 || !bot.fleeIsBushTarget;
            const sprinting = this.updateStamina(bot, wantsSprint, true, dt);
            this.moveToward(bot, bot.fleeTarget.x, bot.fleeTarget.z, sprinting ? 10.6 : 6.2, dt);
            bot.isMoving = true;
            bot.isSprinting = sprinting;
            bot.fleeSafeTimer = 0;

            if (inSafe) {
              bot.carriedCount = 0;
              bot.equippedWeapon = 'stick';
              bot.state = 'SEEK_CROP';
              this.pickCrop(bot);
            }
          } else {
            this.updateStamina(bot, false, false, dt);
            if (!wolfNearby && guardDist > 16.0) {
              bot.fleeSafeTimer += dt;
              const waitSec = bot.fleeIsBushTarget ? 2.2 : 0.8;
              if (bot.fleeSafeTimer >= waitSec) {
                bot.state = bot.carriedCount >= bot.sellTargetCount ? 'SELL' : 'SEEK_CROP';
                if (bot.state === 'SEEK_CROP') this.pickCrop(bot);
              }
            } else if (wolfNearby) {
              const pt = this.pickOpenEscapePoint(bot, wolfX, wolfZ);
              bot.fleeTarget.set(pt.x, 0, pt.z);
              bot.fleeIsBushTarget = false;
            } else {
              bot.fleeSafeTimer = 0;
            }
          }
          break;
        }

        case 'SELL': {
          const wantsSprint = bot.stamina > (bot.isSprinting ? 20 : 45);
          const sprinting = this.updateStamina(bot, wantsSprint, true, dt);
          const dist = this.moveToward(
            bot,
            this.world.safeZoneCenter.x,
            this.world.safeZoneCenter.z,
            sprinting ? 10.6 : 6.5,
            dt
          );
          bot.isMoving = true;
          bot.isSprinting = sprinting;
          if (dist <= 4.6 && !bot.isJumping) {
            bot.carriedCount = 0;
            bot.equippedWeapon = 'stick';
            bot.sellTargetCount = 3 + Math.floor(Math.random() * 3);
            bot.state = 'SEEK_CROP';
            this.pickCrop(bot);
          }
          break;
        }
      }

      bot.isHiddenInBush =
        !inSafe && !bot.isMoving && this.world.isInHidingBush(bot.position.x, bot.position.z);

      bot.rig.group.position.copy(bot.position);
      bot.rig.group.rotation.y = bot.yaw;
      bot.beamMesh.visible = bot.isFlashlightOn;

      const isStick = bot.equippedWeapon === 'stick';
      bot.weaponKnife.visible = !isStick;
      bot.weaponStick.visible = isStick;

      const dxP = bot.position.x - playerPos.x;
      const dzP = bot.position.z - playerPos.z;
      const vis = dxP * dxP + dzP * dzP <= cullSq;
      bot.rig.group.visible = vis;

      if (bot.slashTimer > 0) {
        const p = 1 - bot.slashTimer / 0.28;
        bot.slashArcMesh.visible = vis;
        bot.slashArcMesh.scale.setScalar(isStick ? 1.38 : 1.0);
        bot.slashArcMesh.rotation.y = 0.45 - p * 1.05;
        bot.slashArcMat.color.setHex(isStick ? 0xa7f3d0 : 0xfff0a8);
        bot.slashArcMat.opacity = Math.max(0, (1 - p) * 0.85);
      } else if (bot.slashArcMesh.visible) {
        bot.slashArcMesh.visible = false;
        bot.slashArcMat.opacity = 0;
      }

      if (vis && bot.gltf) {
        bot.gltf.animator.update(dt, {
          speed: bot.isMoving ? (bot.isSprinting ? 10.6 : 6.2) : 0,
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
