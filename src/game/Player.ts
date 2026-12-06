import * as THREE from 'three';
import type { CropNode, CropType, EquippedWeapon, HarvestPromptState, PlayerTelemetry } from '../types';
import type { GuardUpgrades, PlayerRole } from '../network/ApiClient';
import { getSavedCharacterFileName } from './CharacterCatalog';
import { CROP_CONFIGS, type GameState } from './GameState';
import { ModelLoader, type LoadedCharacterInstance } from './ModelLoader';
import { ProceduralAssets, type HumanoidRig, type NPCRig } from './ProceduralAssets';
import type { WorldBuilder } from './WorldBuilder';

interface DustParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
}

interface LocalGuardBullet {
  active: boolean;
  mesh: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
}

export interface PlayerCallbacks {
  onFootstep?: (isSprinting: boolean) => void;
  onShopInteract?: () => void;
  onFlashlightToggle?: (isOn: boolean) => void;
  onJump?: () => void;
  onHarvestRustle?: () => void;
  onHarvestBlocked?: (message: string) => void;
  onCropHarvested?: (cropId: string, cropType: CropType) => void;
  onWeaponSwitch?: (weapon: EquippedWeapon) => void;
  onMeleeAttack?: (
    origin: THREE.Vector3,
    forwardDir: THREE.Vector3,
    range: number,
    stunDuration: number,
    knockback: number,
    weapon: 'knife' | 'stick'
  ) => void;
  onGuardShoot?: (
    origin: { x: number; y: number; z: number },
    dir: { x: number; y: number; z: number },
    speed: number
  ) => void;
  onPointerLockChange?: (locked: boolean, byBrowserEscape: boolean) => void;
}

export class Player {
  public rig: HumanoidRig;
  private readonly thiefRig: HumanoidRig;
  private guardRig: NPCRig | null = null;
  public role: PlayerRole = 'thief';
  private guardUpgrades: GuardUpgrades = {
    flashlightLevel: 0,
    hasDog: false,
    dogLevel: 0,
    bootsLevel: 0,
    gunLevel: 0,
  };
  private stunTimer = 0;
  private rootTimer = 0;
  private danceTimer = 0;
  public isInSmoke = false;

  // Custom .gltf player character + AnimationMixer + equipped tool props
  private selectedModelFile: string = getSavedCharacterFileName();
  private gltfCharacter: LoadedCharacterInstance | null = null;
  private modelLoadSeq = 0;
  private readonly gltfPropsGroup = new THREE.Group();
  private readonly gltfProps: {
    knife: THREE.Mesh;
    stick: THREE.Mesh;
    gun: THREE.Mesh;
    flashlight: THREE.Mesh;
  };
  private readonly gltfStunHalo: THREE.Group;

  public readonly position: THREE.Vector3;
  public readonly collisionRadius = 0.45;

  // Public night vision, flashlight & bush stealth state (Thief: 36m/22°, Guard: 36..76m / 22..32°)
  public isFlashlightOn = true;
  public isHiddenInBush = false;
  public readonly flashlightDirection = new THREE.Vector3(0, 0, -1);
  public readonly flashlightOrigin = new THREE.Vector3();
  public flashlightRange = 36;
  public flashlightHalfAngle = THREE.MathUtils.degToRad(22);

  private readonly ambientFootLight: THREE.PointLight;
  private readonly flashlight: THREE.SpotLight;

  // Movement, Jump & Stamina configuration
  private readonly walkSpeed = 6.2;
  private readonly sprintSpeed = 10.6;
  private readonly gravity = 24.0;
  private readonly jumpPeakHeight = 1.75;
  private readonly jumpVelocity = Math.sqrt(2 * this.gravity * this.jumpPeakHeight); // ~9.165 m/s -> exact 1.75m peak
  private readonly staminaDrainRate = 28;
  private readonly staminaRegenIdle = 28;
  private readonly staminaRegenWalk = 18;
  private readonly staminaRegenDelay = 0.55;
  private readonly exhaustedRecoveryThreshold = 25;

  private velocityY = 0;
  private isGrounded = true;
  private jumpBufferTimer = 0;

  private staminaRegenCooldown = 0;
  private isExhausted = false;
  private isSprinting = false;
  private isMoving = false;
  private currentSpeed = 0;

  // Harvesting [E] state (supports BOTH holding E and tapping E)
  private activeHarvestCrop: CropNode | null = null;
  private harvestProgress = 0;
  private harvestTapLocked = false;
  private harvestCooldown = 0;
  private harvestPrompt: HarvestPromptState = { kind: 'none', progress: 0 };
  private harvestAnimPhase = 0;
  private harvestRustleTimer = 0;

  // Facing & Animation state
  private characterYaw = Math.PI; // Initially facing North (-Z)
  private animPhase = 0;
  private idleTime = 0;

  // Melee combat state (Thief Knife [1] / Stick [2])
  private attackTimer = 0;
  private readonly attackDuration = 0.28;
  private attackCooldown = 0;
  private readonly slashArcMesh: THREE.Mesh;
  private readonly slashArcMat: THREE.MeshBasicMaterial;
  private readonly attackForwardVec = new THREE.Vector3();

  // Guard ranged gun state (pooled fast cyan-white tracer bolts, zero per-shot allocations)
  private gunCooldown = 0;
  private gunMaxCooldown = 1.2;
  private gunAimTimer = 0;
  private readonly bulletRoot = new THREE.Group();
  private readonly localBullets: LocalGuardBullet[] = [];
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly bulletQuat = new THREE.Quaternion();
  private readonly shotDir = new THREE.Vector3();
  private readonly shotOrigin = new THREE.Vector3();

  // Smooth Third-Person Orbit Camera state
  private targetYaw = 0.14;
  private currentYaw = 0.14;
  private targetPitch = 0.2;
  private currentPitch = 0.2;
  private targetDistance = 7.4;
  private currentDistance = 7.4;
  private readonly minPitch = 0.14;
  private readonly maxPitch = 1.12;
  private readonly minDistance = 4.6;
  private readonly maxDistance = 11.5;
  private readonly baseFov = 58;
  private readonly sprintFov = 64.5;

  private readonly cameraLookTarget = new THREE.Vector3();
  private readonly desiredCameraPos = new THREE.Vector3();
  private readonly smoothedCameraPos = new THREE.Vector3();
  private readonly cameraRaycaster = new THREE.Raycaster();
  private readonly cameraRayDir = new THREE.Vector3();
  private cameraInitialized = false;

  // Input state (Keyboard/Mouse + Mobile Touch Virtual Joystick)
  private readonly keys = new Set<string>();
  private virtualMoveRight = 0;
  private virtualMoveForward = 0;
  private virtualSprint = false;
  private virtualHarvestHeld = false;
  private inputEnabled = true;
  private cameraMousePaused = false;
  private pointerLocked = false;
  private intentionalPointerUnlock = false;
  private isDraggingMouse = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private isLeftMouseDownOnCanvas = false;
  private mouseDownX = 0;
  private mouseDownY = 0;
  private mouseDownTime = 0;
  private lastStrideIndex = 0;

  // Pooled sprint footstep dust puffs (1 InstancedMesh draw call)
  private readonly dustMesh: THREE.InstancedMesh;
  private readonly dustParticles: DustParticle[] = [];
  private dustSpawnTimer = 0;
  private readonly dustTempMatrix = new THREE.Matrix4();
  private readonly dustTempPos = new THREE.Vector3();
  private readonly dustTempQuat = new THREE.Quaternion();
  private readonly dustTempScale = new THREE.Vector3();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  // Reusable scratch vectors (zero per-frame allocations)
  private readonly moveDir = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly domElement: HTMLElement,
    private readonly world: WorldBuilder,
    private readonly gameState: GameState,
    private readonly callbacks: PlayerCallbacks = {}
  ) {
    this.thiefRig = ProceduralAssets.createPlayerModel();
    this.rig = this.thiefRig;
    this.position = this.world.playerSpawn.clone();

    // Orient player & initial camera slightly toward the Buyer NPC's warm lantern inside the corn forest
    const toBuyerX = this.world.safeZoneCenter.x - this.position.x;
    const toBuyerZ = this.world.safeZoneCenter.z - this.position.z;
    const facingBuyerYaw = Math.atan2(toBuyerX, toBuyerZ);
    this.characterYaw = facingBuyerYaw;
    // Camera looks toward (-sin(camYaw), -cos(camYaw)), so camYaw = atan2(-dx, -dz)
    const camYawToBuyer = Math.atan2(-toBuyerX, -toBuyerZ);
    this.targetYaw = camYawToBuyer;
    this.currentYaw = camYawToBuyer;

    this.rig.group.position.copy(this.position);
    this.rig.group.rotation.y = this.characterYaw;
    this.scene.add(this.rig.group);

    // 1. Ultra-weak personal ambient PointLight around player's feet (~4m radius)
    // Allows barely seeing objects right in your face when flashlight is off, total dark afar.
    this.ambientFootLight = new THREE.PointLight(0x88a4c4, 1.45, 4.0, 2.0);
    this.ambientFootLight.position.set(0, 0.85, 0);
    this.rig.group.add(this.ambientFootLight);

    // 2. Tactical Flashlight SpotLight toggled with [F]: DOUBLED 36m range, 22° half-cone
    this.flashlight = new THREE.SpotLight(
      0xfff4d9,
      95,
      this.flashlightRange,
      this.flashlightHalfAngle,
      0.44,
      1.05
    );
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(512, 512);
    this.flashlight.shadow.camera.near = 0.6;
    this.flashlight.shadow.camera.far = 36;
    this.flashlight.shadow.bias = -0.0008;
    this.flashlight.shadow.normalBias = 0.035;
    this.flashlight.visible = this.isFlashlightOn;
    this.scene.add(this.flashlight);
    this.scene.add(this.flashlight.target);

    // Initialize dust trail pool (MeshLambertMaterial -> fast GPU shader)
    const dustCount = 16;
    const dustGeo = new THREE.DodecahedronGeometry(0.14, 0);
    const dustMat = new THREE.MeshLambertMaterial({
      color: 0xd9bfa0,
      flatShading: true,
      transparent: true,
      opacity: 0.72,
    });
    this.dustMesh = new THREE.InstancedMesh(dustGeo, dustMat, dustCount);
    this.dustMesh.castShadow = false;
    this.dustMesh.receiveShadow = false;
    for (let i = 0; i < dustCount; i++) {
      this.dustParticles.push({
        active: false,
        x: 0,
        y: -10,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 0.45,
        size: 1,
      });
      this.dustMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.dustMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(this.dustMesh);

    // 3. Pooled 3D crescent slash arc mesh for melee swings (0 extra allocations per attack)
    const slashGeo = new THREE.RingGeometry(0.95, 1.5, 12, 1, Math.PI * 0.08, Math.PI * 0.84);
    slashGeo.rotateX(Math.PI / 2); // Maps +Y arc directly to +Z in front of player
    this.slashArcMat = new THREE.MeshBasicMaterial({
      color: 0xfff0a8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.slashArcMesh = new THREE.Mesh(slashGeo, this.slashArcMat);
    this.slashArcMesh.position.set(0, 1.05, 0.15);
    this.slashArcMesh.visible = false;
    this.rig.group.add(this.slashArcMesh);

    this.initLocalBulletPool(12);
    this.scene.add(this.bulletRoot);

    this.gltfProps = ProceduralAssets.createGltfWeaponProps();
    this.gltfPropsGroup.position.set(-0.34, 1.06, 0.3);
    this.gltfPropsGroup.add(
      this.gltfProps.knife,
      this.gltfProps.stick,
      this.gltfProps.gun,
      this.gltfProps.flashlight
    );
    this.gltfPropsGroup.visible = false;
    this.rig.group.add(this.gltfPropsGroup);

    this.gltfStunHalo = ProceduralAssets.createStunHalo(2.02);
    this.rig.group.add(this.gltfStunHalo);

    this.syncEquippedWeaponMesh();
    this.setCharacterModel(this.selectedModelFile);
    this.bindInputs();
    this.updateCamera(1); // Snap camera cleanly on frame 0
    this.updateFlashlight();
  }

  private initLocalBulletPool(count: number): void {
    const coreGeo = new THREE.CapsuleGeometry(0.055, 0.62, 3, 6);
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
    const glowGeo = new THREE.CapsuleGeometry(0.11, 0.72, 3, 6);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    });
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      g.visible = false;
      g.add(new THREE.Mesh(coreGeo, coreMat));
      g.add(new THREE.Mesh(glowGeo, glowMat));
      this.bulletRoot.add(g);
      this.localBullets.push({
        active: false,
        mesh: g,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        age: 0,
        maxAge: 1.5,
      });
    }
  }

  public getCharacterYaw(): number {
    return this.characterYaw;
  }

  public getCharacterModel(): string {
    return this.selectedModelFile;
  }

  public setCharacterModel(fileName: string): void {
    this.selectedModelFile = fileName;
    const seq = ++this.modelLoadSeq;

    void ModelLoader.loadCharacterInstance(fileName, {
      targetHeight: 1.72,
      castShadow: true,
      receiveShadow: true,
    }).then((inst) => {
      if (seq !== this.modelLoadSeq) {
        inst?.dispose();
        return;
      }

      if (this.gltfCharacter) {
        this.gltfCharacter.root.parent?.remove(this.gltfCharacter.root);
        this.gltfCharacter.dispose();
        this.gltfCharacter = null;
      }

      if (inst) {
        this.gltfCharacter = inst;
        this.rig.bodyPivot.visible = false;
        this.rig.group.add(inst.root);
        this.gltfPropsGroup.visible = true;
        this.syncEquippedWeaponMesh();
      } else {
        // Clean fallback to procedural rig on load error
        this.rig.bodyPivot.visible = true;
        this.gltfPropsGroup.visible = false;
      }
    });
  }

  public isStunned(): boolean {
    return this.stunTimer > 0;
  }

  public getStunRemaining(): number {
    return this.stunTimer;
  }

  public applyStun(durationSec: number): void {
    this.stunTimer = Math.max(this.stunTimer, durationSec);
    this.cancelHarvest();
    this.isSprinting = false;
    this.isMoving = false;
    this.currentSpeed = 0;
    if (this.guardRig) {
      this.guardRig.stunHalo.visible = true;
    }
  }

  public applyRoot(durationSec: number): void {
    this.rootTimer = Math.max(this.rootTimer, durationSec);
    this.cancelHarvest();
    this.isSprinting = false;
    this.isMoving = false;
    this.currentSpeed = 0;
  }

  public triggerDance(durationSec: number): void {
    this.danceTimer = Math.max(this.danceTimer, durationSec);
  }

  public setSmokeConcealed(inSmoke: boolean): void {
    this.isInSmoke = inSmoke;
  }

  public getAimForwardXZ(): { x: number; z: number } {
    return {
      x: -Math.sin(this.currentYaw),
      z: -Math.cos(this.currentYaw),
    };
  }

  public updateGuardUpgrades(guardUpgrades: GuardUpgrades): void {
    this.guardUpgrades = { ...guardUpgrades };
    if (this.role !== 'guard') return;
    const fl = this.guardUpgrades.flashlightLevel;
    this.flashlightRange = 36 + fl * 8;
    this.flashlightHalfAngle = THREE.MathUtils.degToRad(22 + fl * 2);
    this.gunMaxCooldown = Math.max(0.75, 1.2 - this.guardUpgrades.gunLevel * 0.09);
    this.flashlight.intensity = 112 + fl * 14;
    this.flashlight.distance = this.flashlightRange;
    this.flashlight.angle = this.flashlightHalfAngle;
    this.flashlight.shadow.camera.far = Math.min(78, this.flashlightRange + 1);
    this.flashlight.shadow.camera.updateProjectionMatrix();
    this.gameState.stamina = Math.min(this.getMaxStamina(), this.gameState.stamina + 20);
    this.updateFlashlight();
  }

  public getMaxStamina(): number {
    if (this.role === 'guard') {
      return 100 + this.guardUpgrades.bootsLevel * 20;
    }
    return this.gameState.getMaxStamina();
  }

  public setRole(role: PlayerRole, guardUpgrades?: GuardUpgrades): void {
    this.role = role;
    if (guardUpgrades) {
      this.guardUpgrades = { ...guardUpgrades };
    }

    if (role === 'guard' && !this.guardRig) {
      this.guardRig = ProceduralAssets.createNPCModel('patrol_blue');
    }

    const nextRig = role === 'guard' ? this.guardRig! : this.thiefRig;
    if (nextRig !== this.rig) {
      this.scene.remove(this.rig.group);
      this.rig = nextRig;
      this.rig.group.add(this.ambientFootLight);
      this.rig.group.add(this.slashArcMesh);
      this.rig.group.add(this.gltfPropsGroup);
      this.rig.group.add(this.gltfStunHalo);
      if (this.gltfCharacter) {
        this.rig.bodyPivot.visible = false;
        this.rig.group.add(this.gltfCharacter.root);
      } else {
        this.rig.bodyPivot.visible = true;
      }
      this.rig.group.position.copy(this.position);
      this.rig.group.rotation.y = this.characterYaw;
      this.scene.add(this.rig.group);
    }

    this.cancelHarvest();
    this.world.setHighlightedCrop(null, false);
    this.harvestPrompt = { kind: 'none', progress: 0 };

    if (role === 'guard') {
      const fl = this.guardUpgrades.flashlightLevel;
      this.flashlightRange = 36 + fl * 8; // 36m -> 76m
      this.flashlightHalfAngle = THREE.MathUtils.degToRad(22 + fl * 2); // 22° -> 32°
      this.gunMaxCooldown = Math.max(0.75, 1.2 - this.guardUpgrades.gunLevel * 0.09);
      this.gunCooldown = 0;
      this.gunAimTimer = 0;
      this.isFlashlightOn = true; // Guard defaults with cyan tactical flashlight ON!
      this.flashlight.color.setHex(0x8ce8ff);
      this.flashlight.intensity = 112 + fl * 14;
      this.flashlight.distance = this.flashlightRange;
      this.flashlight.angle = this.flashlightHalfAngle;
      this.flashlight.shadow.camera.far = Math.min(78, this.flashlightRange + 1);
      this.flashlight.shadow.camera.updateProjectionMatrix();
      this.slashArcMesh.visible = false;
      this.gameState.stamina = this.getMaxStamina();
    } else {
      this.flashlightRange = 36;
      this.flashlightHalfAngle = THREE.MathUtils.degToRad(22);
      this.flashlight.color.setHex(0xfff4d9);
      this.flashlight.intensity = 95;
      this.flashlight.distance = 36;
      this.flashlight.angle = this.flashlightHalfAngle;
      this.flashlight.shadow.camera.far = 36;
      this.flashlight.shadow.camera.updateProjectionMatrix();
      this.syncEquippedWeaponMesh();
    }

    this.updateFlashlight();
  }

  public spawnAt(pos: THREE.Vector3, faceBuyer = false): void {
    this.cancelHarvest();
    this.position.copy(pos);
    this.position.y = 0;
    this.velocityY = 0;
    this.isGrounded = true;
    this.jumpBufferTimer = 0;
    this.currentSpeed = 0;
    this.isSprinting = false;
    this.isExhausted = false;
    this.staminaRegenCooldown = 0;
    this.gameState.stamina = this.getMaxStamina();

    const targetX = faceBuyer ? this.world.safeZoneCenter.x : 0;
    const targetZ = faceBuyer ? this.world.safeZoneCenter.z : 0;
    const dx = targetX - this.position.x;
    const dz = targetZ - this.position.z;
    this.characterYaw = Math.atan2(dx, dz);
    const camYaw = Math.atan2(-dx, -dz);
    this.targetYaw = camYaw;
    this.currentYaw = camYaw;

    this.rig.group.position.copy(this.position);
    this.rig.group.rotation.y = this.characterYaw;
    this.cameraInitialized = false;
    this.updateCamera(1);
    this.updateFlashlight();
  }

  private bindInputs(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);

    this.domElement.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    this.domElement.addEventListener('wheel', this.onWheel, { passive: false });
    this.domElement.addEventListener('contextmenu', this.onContextMenu);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  public setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.virtualMoveRight = 0;
      this.virtualMoveForward = 0;
      this.virtualSprint = false;
      this.virtualHarvestHeld = false;
      this.isDraggingMouse = false;
      this.isLeftMouseDownOnCanvas = false;
      this.cancelHarvest();
    }
  }

  public setCameraMousePaused(paused: boolean): void {
    this.cameraMousePaused = paused;
    if (paused) {
      this.isDraggingMouse = false;
      this.isLeftMouseDownOnCanvas = false;
    }
  }

  public isPointerLocked(): boolean {
    return this.pointerLocked || document.pointerLockElement === this.domElement;
  }

  public requestPointerLock(): void {
    try {
      const result = this.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // Silently ignore sandbox/cooldown rejections
        });
      }
    } catch {
      // Silently ignore unsupported environments
    }
  }

  public exitPointerLock(): void {
    try {
      if (document.pointerLockElement) {
        this.intentionalPointerUnlock = true;
        document.exitPointerLock?.();
      }
    } catch {
      this.intentionalPointerUnlock = false;
    }
  }

  public togglePointerLock(): boolean {
    if (this.isPointerLocked()) {
      this.exitPointerLock();
      return false;
    }
    this.requestPointerLock();
    return true;
  }

  public toggleFlashlight(): boolean {
    this.isFlashlightOn = !this.isFlashlightOn;
    this.flashlight.visible = this.isFlashlightOn;
    this.callbacks.onFlashlightToggle?.(this.isFlashlightOn);
    return this.isFlashlightOn;
  }

  public syncEquippedWeaponMesh(): void {
    const equipped = this.gameState.equippedWeapon;
    if (this.rig.knifeMesh) {
      this.rig.knifeMesh.visible = this.role === 'thief' && equipped === 'knife';
    }
    if (this.rig.stickMesh) {
      this.rig.stickMesh.visible = this.role === 'thief' && equipped === 'stick';
    }
    this.gltfProps.knife.visible = this.role === 'thief' && equipped === 'knife';
    this.gltfProps.stick.visible = this.role === 'thief' && equipped === 'stick';
    this.gltfProps.gun.visible = this.role === 'guard';
    this.gltfProps.flashlight.visible =
      this.isFlashlightOn && this.role === 'thief' && equipped === 'none';
  }

  public switchWeapon(weapon: EquippedWeapon): boolean {
    const prev = this.gameState.equippedWeapon;
    const ok = this.gameState.equipWeapon(weapon);
    if (!ok) return false;
    this.syncEquippedWeaponMesh();
    if (prev !== weapon) {
      this.callbacks.onWeaponSwitch?.(weapon);
    }
    return true;
  }

  public triggerPrimaryAction(): boolean {
    if (this.role === 'guard') {
      return this.triggerGuardShoot();
    }
    return this.triggerMeleeAttack();
  }

  public triggerGuardShoot(): boolean {
    if (!this.inputEnabled) return false;
    if (this.role !== 'guard') return false;
    if (this.stunTimer > 0) return false;
    if (this.gunCooldown > 0) return false;

    const camFwdX = -Math.sin(this.currentYaw);
    const camFwdZ = -Math.cos(this.currentYaw);
    this.characterYaw = Math.atan2(camFwdX, camFwdZ);
    this.rig.group.rotation.y = this.characterYaw;

    this.gunCooldown = this.gunMaxCooldown;
    this.gunAimTimer = 0.45;
    this.gltfCharacter?.animator.playOneShot('shoot', 0.42);

    const speed = 34 + this.guardUpgrades.gunLevel * 4;
    this.shotOrigin.set(
      this.position.x + camFwdX * 0.55,
      this.position.y + 1.32,
      this.position.z + camFwdZ * 0.55
    );
    this.shotDir.set(camFwdX, -0.02, camFwdZ).normalize();

    const slot = this.localBullets.find((b) => !b.active);
    if (slot) {
      slot.active = true;
      slot.age = 0;
      slot.maxAge = 1.5;
      slot.position.copy(this.shotOrigin);
      slot.velocity.copy(this.shotDir).multiplyScalar(speed);
      slot.mesh.position.copy(slot.position);
      this.bulletQuat.setFromUnitVectors(this.upAxis, this.shotDir);
      slot.mesh.quaternion.copy(this.bulletQuat);
      slot.mesh.visible = true;
    }

    this.callbacks.onGuardShoot?.(
      { x: this.shotOrigin.x, y: this.shotOrigin.y, z: this.shotOrigin.z },
      { x: this.shotDir.x, y: this.shotDir.y, z: this.shotDir.z },
      speed
    );
    return true;
  }

  private updateLocalBullets(dt: number): void {
    for (let i = 0; i < this.localBullets.length; i++) {
      const b = this.localBullets[i];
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
  }

  public triggerMeleeAttack(): boolean {
    if (!this.inputEnabled) return false;
    if (this.role !== 'thief') return false;
    if (this.attackCooldown > 0) return false;

    const weapon = this.gameState.equippedWeapon;
    if (weapon !== 'knife' && weapon !== 'stick') return false;

    this.cancelHarvest();

    // Turn character toward current camera aim so melee swings strike where the player is looking
    const camFwdX = -Math.sin(this.currentYaw);
    const camFwdZ = -Math.cos(this.currentYaw);
    this.characterYaw = Math.atan2(camFwdX, camFwdZ);
    this.rig.group.rotation.y = this.characterYaw;

    const isStick = weapon === 'stick';
    const cooldown = isStick ? 0.72 : 0.52;
    const range = isStick ? 4.8 : 3.5;
    const stunDuration = isStick ? 4.5 : 3.5;
    const knockback = isStick ? 3.0 : 2.2;

    this.attackTimer = this.attackDuration;
    this.attackCooldown = cooldown;
    this.gltfCharacter?.animator.playOneShot('attack', 0.36);

    this.slashArcMesh.visible = true;
    this.slashArcMesh.scale.setScalar(isStick ? 1.42 : 1.0);
    this.slashArcMesh.rotation.y = 0.45;
    this.slashArcMat.color.setHex(isStick ? 0xa7f3d0 : 0xfff0a8);
    this.slashArcMat.opacity = 0.85;

    this.attackForwardVec
      .set(Math.sin(this.characterYaw), 0, Math.cos(this.characterYaw))
      .normalize();

    this.callbacks.onMeleeAttack?.(
      this.position,
      this.attackForwardVec,
      range,
      stunDuration,
      knockback,
      weapon
    );
    return true;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.inputEnabled) return;
    const wasDown = this.keys.has(e.code);
    this.keys.add(e.code);

    if (e.code === 'ControlLeft' || e.code === 'ControlRight') {
      if (!wasDown && !e.altKey && !e.metaKey) {
        this.togglePointerLock();
      }
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      if (!wasDown) {
        this.jumpBufferTimer = 0.12;
      }
    } else if (e.code === 'KeyF' && !wasDown) {
      this.toggleFlashlight();
    } else if (e.code === 'Digit1' && !wasDown && this.role === 'thief') {
      this.switchWeapon('knife');
    } else if (e.code === 'Digit2' && !wasDown && this.role === 'thief') {
      this.switchWeapon('stick');
    } else if (e.code === 'KeyQ' && !wasDown) {
      this.triggerPrimaryAction();
    } else if (e.code === 'KeyE' && !wasDown && this.role === 'thief') {
      // Near Quầy Thu Mua, pressing E attempts to open the Shop (blocked if being chased!)
      if (this.world.isNearShopArea(this.position.x, this.position.z)) {
        this.callbacks.onShopInteract?.();
      } else {
        this.tryStartHarvest(true);
      }
    }
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onWindowBlur = (): void => {
    this.keys.clear();
    this.virtualMoveRight = 0;
    this.virtualMoveForward = 0;
    this.virtualSprint = false;
    this.virtualHarvestHeld = false;
    this.isDraggingMouse = false;
    this.isLeftMouseDownOnCanvas = false;
    this.cancelHarvest();
  };

  // ---------- Mobile Touch / Virtual Controller Hooks ----------

  public setVirtualMove(right: number, forward: number): void {
    if (!this.inputEnabled) {
      this.virtualMoveRight = 0;
      this.virtualMoveForward = 0;
      return;
    }
    this.virtualMoveRight = Math.max(-1, Math.min(1, right));
    this.virtualMoveForward = Math.max(-1, Math.min(1, forward));
  }

  public setVirtualSprint(active: boolean): void {
    this.virtualSprint = this.inputEnabled && active;
  }

  public setVirtualHarvestHeld(held: boolean): void {
    this.virtualHarvestHeld = this.inputEnabled && held;
  }

  public addCameraOrbitDelta(deltaX: number, deltaY: number): void {
    if (!this.inputEnabled) return;
    const sensitivity = 0.0052;
    this.targetYaw -= deltaX * sensitivity;
    this.targetPitch = Math.max(
      this.minPitch,
      Math.min(this.maxPitch, this.targetPitch + deltaY * sensitivity)
    );
  }

  public triggerJump(): void {
    if (!this.inputEnabled || this.stunTimer > 0) return;
    this.jumpBufferTimer = 0.14;
  }

  public triggerInteractOrHarvest(): void {
    if (!this.inputEnabled || this.role !== 'thief') return;
    if (this.world.isNearShopArea(this.position.x, this.position.z)) {
      this.callbacks.onShopInteract?.();
    } else {
      this.tryStartHarvest(true);
    }
  }

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.inputEnabled || this.cameraMousePaused) return;
    if (e.button === 0) {
      if (this.pointerLocked) {
        // In pointer-lock mode, left-click swings weapon (Thief) or fires gun (Guard) immediately
        this.triggerPrimaryAction();
        return;
      }
      // Track clean tap vs camera drag when mouse is unlocked (Ctrl toggles Pointer Lock!)
      this.isLeftMouseDownOnCanvas = true;
      this.mouseDownX = e.clientX;
      this.mouseDownY = e.clientY;
      this.mouseDownTime = performance.now();
    }
    if (e.button === 0 || e.button === 2) {
      this.isDraggingMouse = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private readonly onMouseUp = (e: MouseEvent): void => {
    if (this.isLeftMouseDownOnCanvas && e.button === 0 && !this.pointerLocked) {
      const dragDist = Math.hypot(e.clientX - this.mouseDownX, e.clientY - this.mouseDownY);
      const elapsedMs = performance.now() - this.mouseDownTime;
      this.isLeftMouseDownOnCanvas = false;
      if (dragDist < 6 && elapsedMs < 240 && this.inputEnabled && !this.cameraMousePaused) {
        this.triggerPrimaryAction();
      }
    }
    this.isDraggingMouse = false;
  };

  private readonly onPointerLockChange = (): void => {
    const nextLocked = document.pointerLockElement === this.domElement;
    const changed = this.pointerLocked !== nextLocked;
    this.pointerLocked = nextLocked;
    let byBrowserEscape = false;
    if (!this.pointerLocked) {
      this.isDraggingMouse = false;
      byBrowserEscape = changed && !this.intentionalPointerUnlock;
      this.intentionalPointerUnlock = false;
    } else {
      this.intentionalPointerUnlock = false;
    }
    if (changed) {
      this.callbacks.onPointerLockChange?.(nextLocked, byBrowserEscape);
    }
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.inputEnabled || this.cameraMousePaused) return;
    if (this.pointerLocked) {
      const sensitivity = 0.0024;
      this.targetYaw -= e.movementX * sensitivity;
      this.targetPitch = Math.max(
        this.minPitch,
        Math.min(this.maxPitch, this.targetPitch + e.movementY * sensitivity)
      );
    } else if (this.isDraggingMouse) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      const sensitivity = 0.0042;
      this.targetYaw -= dx * sensitivity;
      this.targetPitch = Math.max(
        this.minPitch,
        Math.min(this.maxPitch, this.targetPitch + dy * sensitivity)
      );
    }
  };

  private readonly onWheel = (e: WheelEvent): void => {
    if (!this.inputEnabled) return;
    e.preventDefault();
    this.targetDistance = Math.max(
      this.minDistance,
      Math.min(this.maxDistance, this.targetDistance + e.deltaY * 0.004)
    );
  };

  public update(dt: number): void {
    if (this.attackCooldown > 0) {
      this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    }
    if (this.attackTimer > 0) {
      this.attackTimer = Math.max(0, this.attackTimer - dt);
    }
    if (this.gunCooldown > 0) {
      this.gunCooldown = Math.max(0, this.gunCooldown - dt);
    }
    if (this.gunAimTimer > 0) {
      this.gunAimTimer = Math.max(0, this.gunAimTimer - dt);
    }
    if (this.stunTimer > 0) {
      this.stunTimer = Math.max(0, this.stunTimer - dt);
      const showHalo = this.stunTimer > 0;
      if (this.guardRig) {
        this.guardRig.stunHalo.visible = !this.gltfCharacter && showHalo;
        if (!this.gltfCharacter && showHalo) {
          this.guardRig.stunHalo.rotation.y += dt * 6.5;
        }
      }
      this.gltfStunHalo.visible = Boolean(this.gltfCharacter) && showHalo;
      if (this.gltfStunHalo.visible) {
        this.gltfStunHalo.rotation.y += dt * 6.5;
      }
    } else {
      if (this.guardRig?.stunHalo.visible) {
        this.guardRig.stunHalo.visible = false;
      }
      if (this.gltfStunHalo.visible) {
        this.gltfStunHalo.visible = false;
      }
    }
    if (this.rootTimer > 0) {
      this.rootTimer = Math.max(0, this.rootTimer - dt);
    }
    if (this.danceTimer > 0) {
      this.danceTimer = Math.max(0, this.danceTimer - dt);
      if (this.danceTimer > 0 && !this.isMoving) {
        this.rig.group.rotation.y = this.characterYaw + Math.sin(performance.now() * 0.018) * 0.45;
      }
    }
    this.syncEquippedWeaponMesh();
    this.updateMovementAndStamina(dt);
    this.isHiddenInBush =
      this.role === 'thief' &&
      (this.world.isInHidingBush(this.position.x, this.position.z) || this.isInSmoke);
    this.updateHarvesting(dt);
    this.updateAnimation(dt);
    this.updateDust(dt);
    this.updateLocalBullets(dt);
    this.updateCamera(dt);
    this.updateFlashlight();
  }

  public respawnAtSafeZone(): void {
    this.cancelHarvest();
    const respawn = this.world.getRespawnPointNearBuyer();
    this.position.copy(respawn);
    this.position.y = 0;
    this.velocityY = 0;
    this.isGrounded = true;
    this.jumpBufferTimer = 0;
    this.currentSpeed = 0;
    this.isSprinting = false;
    this.isExhausted = false;
    this.staminaRegenCooldown = 0;
    this.gameState.stamina = this.gameState.getMaxStamina();
    const toBuyerX = this.world.safeZoneCenter.x - this.position.x;
    const toBuyerZ = this.world.safeZoneCenter.z - this.position.z;
    this.characterYaw = Math.atan2(toBuyerX, toBuyerZ);
    const camYaw = Math.atan2(-toBuyerX, -toBuyerZ);
    this.targetYaw = camYaw;
    this.currentYaw = camYaw;
    this.rig.group.position.copy(this.position);
    this.rig.group.rotation.y = this.characterYaw;
    this.cameraInitialized = false;
    this.updateCamera(1);
    this.updateFlashlight();
  }

  public isHarvesting(): boolean {
    return this.activeHarvestCrop !== null;
  }

  private tryStartHarvest(fromTap: boolean): void {
    if (this.harvestCooldown > 0) return;
    if (this.activeHarvestCrop) return;
    if (this.gameState.isBackpackFull()) {
      if (fromTap) {
        this.callbacks.onHarvestBlocked?.('Balo đã đầy! Hãy mang về Người Thu Mua để bán.');
      }
      return;
    }

    const { harvestable } = this.world.getNearestCrop(this.position);
    if (!harvestable) return;

    // Enforce tool progression: Corn=Free, Sugarcane=Knife, Durian=Stick
    const check = this.gameState.canHarvestCrop(harvestable.type);
    if (!check.allowed) {
      if (fromTap && check.lockMessage) {
        this.callbacks.onHarvestBlocked?.(check.lockMessage);
      }
      return;
    }

    this.activeHarvestCrop = harvestable;
    this.harvestProgress = 0;
    this.harvestTapLocked = fromTap;
    this.harvestRustleTimer = 0;
  }

  private cancelHarvest(): void {
    this.activeHarvestCrop = null;
    this.harvestProgress = 0;
    this.harvestTapLocked = false;
  }

  private updateHarvesting(dt: number): void {
    if (this.role === 'guard') {
      if (this.activeHarvestCrop) this.cancelHarvest();
      this.world.setHighlightedCrop(null, false);
      this.harvestPrompt = { kind: 'none', progress: 0 };
      return;
    }

    if (this.harvestCooldown > 0) {
      this.harvestCooldown = Math.max(0, this.harvestCooldown - dt);
    }

    const eHeld = this.keys.has('KeyE') || this.virtualHarvestHeld;
    const nearest = this.world.getNearestCrop(this.position);

    // If holding E while idle next to a crop, seamlessly begin harvesting
    if (eHeld && !this.activeHarvestCrop && this.harvestCooldown <= 0) {
      this.tryStartHarvest(false);
    }

    // Validate ongoing harvest
    if (this.activeHarvestCrop) {
      const crop = this.activeHarvestCrop;
      const dx = crop.position.x - this.position.x;
      const dz = crop.position.z - this.position.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const maxAllowDist = this.world.getHarvestReach(crop.type) + 0.75;

      const stillEngaged = eHeld || this.harvestTapLocked;
      if (
        !crop.harvestable ||
        this.gameState.isBackpackFull() ||
        !stillEngaged ||
        this.isSprinting ||
        dist > maxAllowDist
      ) {
        this.cancelHarvest();
      } else {
        // Turn gently toward the targeted plant while plucking
        const desiredYaw = Math.atan2(dx, dz);
        const yawDelta =
          ((desiredYaw - this.characterYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        this.characterYaw += yawDelta * (1 - Math.exp(-12 * dt));
        this.rig.group.rotation.y = this.characterYaw;

        const duration = this.gameState.getHarvestDuration(crop.type);
        this.harvestProgress = Math.min(1, this.harvestProgress + dt / duration);

        // Repeating soft leaf rustle sound while actively harvesting
        this.harvestRustleTimer -= dt;
        if (this.harvestRustleTimer <= 0) {
          this.callbacks.onHarvestRustle?.();
          this.harvestRustleTimer = 0.27;
        }

        if (this.harvestProgress >= 1) {
          // Harvest complete! Hide detached fruit/cob & start 20s respawn
          const added = this.gameState.addCrop(crop.type, 1);
          if (added) {
            this.world.setCropHarvested(crop.id, true);
            this.spawnHarvestBurst(crop.position.x, crop.position.z);
            this.callbacks.onCropHarvested?.(crop.id, crop.type);
          }
          this.cancelHarvest();
          this.harvestCooldown = 0.16;
        }
      }
    }

    // Update 3D ground highlight ring & HUD prompt state
    if (this.activeHarvestCrop) {
      const cfg = CROP_CONFIGS[this.activeHarvestCrop.type];
      this.world.setHighlightedCrop(this.activeHarvestCrop, true);
      this.harvestPrompt = {
        kind: 'harvesting',
        cropId: this.activeHarvestCrop.id,
        cropType: this.activeHarvestCrop.type,
        cropLabel: cfg.label,
        progress: this.harvestProgress,
      };
    } else if (nearest.harvestable) {
      const cfg = CROP_CONFIGS[nearest.harvestable.type];
      const toolCheck = this.gameState.canHarvestCrop(nearest.harvestable.type);
      this.world.setHighlightedCrop(nearest.harvestable, false);

      if (!toolCheck.allowed) {
        this.harvestPrompt = {
          kind: 'tool_locked',
          cropId: nearest.harvestable.id,
          cropType: nearest.harvestable.type,
          cropLabel: cfg.label,
          lockMessage: toolCheck.lockMessage,
          progress: 0,
        };
      } else if (this.gameState.isBackpackFull()) {
        this.harvestPrompt = {
          kind: 'backpack_full',
          cropId: nearest.harvestable.id,
          cropType: nearest.harvestable.type,
          cropLabel: cfg.label,
          progress: 0,
        };
      } else {
        this.harvestPrompt = {
          kind: 'ready',
          cropId: nearest.harvestable.id,
          cropType: nearest.harvestable.type,
          cropLabel: cfg.label,
          progress: 0,
        };
      }
    } else if (nearest.regrowing) {
      const cfg = CROP_CONFIGS[nearest.regrowing.type];
      this.world.setHighlightedCrop(null, false);
      this.harvestPrompt = {
        kind: 'regrowing',
        cropId: nearest.regrowing.id,
        cropType: nearest.regrowing.type,
        cropLabel: cfg.label,
        progress: 0,
        respawnRemaining: Math.ceil(nearest.regrowing.respawnTimer),
      };
    } else {
      this.world.setHighlightedCrop(null, false);
      this.harvestPrompt = { kind: 'none', progress: 0 };
    }
  }

  private spawnHarvestBurst(x: number, z: number): void {
    for (let i = 0; i < 5; i++) {
      const slot = this.dustParticles.find((p) => !p.active);
      if (!slot) break;
      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.36 + Math.random() * 0.18;
      slot.size = 0.9 + Math.random() * 0.65;
      slot.x = x + (Math.random() - 0.5) * 0.5;
      slot.y = 0.9 + Math.random() * 0.4;
      slot.z = z + (Math.random() - 0.5) * 0.5;
      slot.vx = (Math.random() - 0.5) * 2.4;
      slot.vy = 1.4 + Math.random() * 1.3;
      slot.vz = (Math.random() - 0.5) * 2.4;
    }
  }

  private updateMovementAndStamina(dt: number): void {
    const maxStamina = this.getMaxStamina();
    const speedMult =
      this.role === 'guard'
        ? 1 + this.guardUpgrades.bootsLevel * 0.08
        : this.gameState.getMoveSpeedMultiplier();

    // 1. Gather directional input (WASD + Arrow keys + Mobile Virtual Joystick; locked while Stunned or Rooted!)
    let inputForward = 0;
    let inputRight = 0;
    if (this.stunTimer <= 0 && this.rootTimer <= 0) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputForward += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputForward -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inputRight += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inputRight -= 1;

      if (Math.abs(this.virtualMoveForward) > 0.02 || Math.abs(this.virtualMoveRight) > 0.02) {
        inputForward += this.virtualMoveForward;
        inputRight += this.virtualMoveRight;
      }
    } else {
      this.jumpBufferTimer = 0;
    }

    const inputMag = Math.hypot(inputForward, inputRight);
    const wantsMove = inputMag > 0.05;
    const analogScale = wantsMove ? Math.min(1, inputMag) : 0;
    const shiftHeld =
      this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.virtualSprint;

    // 2. Stamina logic (Shift drains stamina while moving; exhaustion latch prevents stutter)
    const canSprint =
      wantsMove && shiftHeld && !this.isExhausted && this.gameState.stamina > 0.5;

    if (canSprint) {
      this.isSprinting = true;
      this.gameState.stamina = Math.max(
        0,
        this.gameState.stamina - this.staminaDrainRate * dt
      );
      this.staminaRegenCooldown = this.staminaRegenDelay;
      if (this.gameState.stamina <= 0.01) {
        this.gameState.stamina = 0;
        this.isExhausted = true;
        this.isSprinting = false;
      }
    } else {
      this.isSprinting = false;
      if (this.staminaRegenCooldown > 0) {
        this.staminaRegenCooldown = Math.max(0, this.staminaRegenCooldown - dt);
      } else if (this.gameState.stamina < maxStamina) {
        const regenRate = wantsMove ? this.staminaRegenWalk : this.staminaRegenIdle;
        this.gameState.stamina = Math.min(
          maxStamina,
          this.gameState.stamina + regenRate * dt
        );
        if (
          this.isExhausted &&
          this.gameState.stamina >= this.exhaustedRecoveryThreshold
        ) {
          this.isExhausted = false;
        }
      }
    }

    // 3. Compute camera-relative horizontal velocity
    this.isMoving = wantsMove;
    const harvestMoveScale = this.activeHarvestCrop ? 0.55 : 1.0;
    const targetSpeed = wantsMove
      ? (this.isSprinting ? this.sprintSpeed : this.walkSpeed) *
        speedMult *
        harvestMoveScale *
        Math.max(0.42, analogScale)
      : 0;

    // Snappy acceleration / deceleration smoothing
    const accelFactor = 1 - Math.exp(-(wantsMove ? 14 : 16) * dt);
    this.currentSpeed += (targetSpeed - this.currentSpeed) * accelFactor;

    if (wantsMove) {
      // Forward on XZ plane (camera looking from +offset toward player)
      this.forwardVec.set(-Math.sin(this.currentYaw), 0, -Math.cos(this.currentYaw));
      this.rightVec.set(Math.cos(this.currentYaw), 0, -Math.sin(this.currentYaw));

      this.moveDir
        .set(0, 0, 0)
        .addScaledVector(this.forwardVec, inputForward)
        .addScaledVector(this.rightVec, inputRight)
        .normalize();

      this.position.x += this.moveDir.x * this.currentSpeed * dt;
      this.position.z += this.moveDir.z * this.currentSpeed * dt;

      // Smoothly turn character toward movement direction
      const desiredYaw = Math.atan2(this.moveDir.x, this.moveDir.z);
      const yawDelta =
        ((desiredYaw - this.characterYaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      this.characterYaw += yawDelta * (1 - Math.exp(-14 * dt));
    }

    // 4. Vertical Jump Physics ([Space] -> realistic gravity, ~1.75m peak to clear 1.2m fences!)
    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }
    if (this.jumpBufferTimer > 0 && this.isGrounded) {
      this.velocityY = this.jumpVelocity;
      this.isGrounded = false;
      this.jumpBufferTimer = 0;
      this.cancelHarvest();
      this.spawnDustPuff();
      this.gltfCharacter?.animator.playOneShot('jump', 0.45);
      this.callbacks.onJump?.();
    }

    if (!this.isGrounded) {
      this.velocityY -= this.gravity * dt;
      this.position.y += this.velocityY * dt;
      if (this.position.y <= 0) {
        this.position.y = 0;
        this.velocityY = 0;
        this.isGrounded = true;
        this.spawnDustPuff();
        this.callbacks.onFootstep?.(true);
      }
    }

    // 5. Resolve height-aware sliding collisions (clears 1.2m fences smoothly when y >= 0.95m!)
    this.world.resolveCircleCollision(this.position, this.collisionRadius);

    // 6. Sync visual mesh transform
    this.rig.group.position.copy(this.position);
    this.rig.group.rotation.y = this.characterYaw;
  }

  private updateAnimation(dt: number): void {
    const speedNorm = Math.min(this.currentSpeed / this.walkSpeed, 1.75);
    const blend = 1 - Math.exp(-12 * dt);

    // If custom .gltf character is loaded, drive smooth AnimationMixer (crossFadeTo 0.2s)
    // while keeping footsteps, sprint dust puffs & melee crescent slash arc intact!
    if (this.gltfCharacter) {
      if (this.isGrounded && speedNorm > 0.08) {
        const freq = this.isSprinting ? 13.5 : 8.8;
        this.animPhase += dt * freq;
        const strideIndex = Math.floor(this.animPhase / Math.PI);
        if (strideIndex !== this.lastStrideIndex) {
          this.lastStrideIndex = strideIndex;
          this.callbacks.onFootstep?.(this.isSprinting);
        }
        if (this.isSprinting) {
          this.dustSpawnTimer -= dt;
          if (this.dustSpawnTimer <= 0) {
            this.spawnDustPuff();
            this.dustSpawnTimer = 0.095;
          }
        }
      }

      if (this.attackTimer > 0) {
        const p = 1 - this.attackTimer / this.attackDuration;
        this.slashArcMesh.visible = true;
        this.slashArcMesh.rotation.y = 0.45 - p * 1.05;
        this.slashArcMat.opacity = Math.max(0, (1 - p) * 0.85);
      } else if (this.slashArcMesh.visible) {
        this.slashArcMesh.visible = false;
        this.slashArcMat.opacity = 0;
      }

      this.gltfCharacter.animator.update(dt, {
        speed: this.currentSpeed,
        isSprinting: this.isSprinting,
        isGrounded: this.isGrounded,
        isHarvesting: this.activeHarvestCrop !== null,
        isStunned: this.stunTimer > 0,
        isHiddenInBush: this.isHiddenInBush,
      });
      return;
    }

    if (!this.isGrounded) {
      // Crisp airborne fence-vaulting pose
      const riseFactor = Math.max(-1, Math.min(1, this.velocityY / this.jumpVelocity));
      this.rig.leftLegPivot.rotation.x += (-0.52 * Math.max(0.2, riseFactor) - this.rig.leftLegPivot.rotation.x) * blend;
      this.rig.rightLegPivot.rotation.x += (0.38 - this.rig.rightLegPivot.rotation.x) * blend;
      this.rig.leftArmPivot.rotation.x += (-0.75 - this.rig.leftArmPivot.rotation.x) * blend;
      this.rig.rightArmPivot.rotation.x += (-0.58 - this.rig.rightArmPivot.rotation.x) * blend;
      this.rig.bodyPivot.rotation.x += (0.16 - this.rig.bodyPivot.rotation.x) * blend;
      this.rig.bodyPivot.position.y *= 1 - blend;
    } else if (this.activeHarvestCrop && speedNorm <= 0.45) {
      // Energetic plucking / reaching harvest animation
      this.harvestAnimPhase += dt * 11;
      const pluck = Math.sin(this.harvestAnimPhase);
      this.rig.leftLegPivot.rotation.x *= 1 - blend;
      this.rig.rightLegPivot.rotation.x *= 1 - blend;
      this.rig.leftArmPivot.rotation.x = -1.15 + pluck * 0.38;
      this.rig.rightArmPivot.rotation.x = -1.15 - pluck * 0.38;
      this.rig.bodyPivot.rotation.x += (0.24 - this.rig.bodyPivot.rotation.x) * blend;
      this.rig.bodyPivot.position.y +=
        ((-0.05 + Math.abs(pluck) * 0.04) - this.rig.bodyPivot.position.y) * blend;
    } else if (speedNorm > 0.08) {
      const freq = this.isSprinting ? 13.5 : 8.8;
      this.animPhase += dt * freq;

      // Trigger procedural footstep audio synced with each foot strike
      const strideIndex = Math.floor(this.animPhase / Math.PI);
      if (strideIndex !== this.lastStrideIndex) {
        this.lastStrideIndex = strideIndex;
        this.callbacks.onFootstep?.(this.isSprinting);
      }

      const strideAmp = this.isSprinting ? 0.92 : 0.62;
      const armAmp = this.isSprinting ? 0.95 : 0.52;
      const swing = Math.sin(this.animPhase);
      const bob = Math.abs(Math.cos(this.animPhase)) * (this.isSprinting ? 0.11 : 0.055);

      this.rig.leftLegPivot.rotation.x = swing * strideAmp;
      this.rig.rightLegPivot.rotation.x = -swing * strideAmp;
      this.rig.leftArmPivot.rotation.x = -swing * armAmp;
      if (this.role === 'thief') {
        this.rig.rightArmPivot.rotation.x = swing * armAmp;
      }

      // Subtle energetic sprint forward lean & backpack bounce
      const targetLean = this.isSprinting ? 0.18 : 0.06;
      this.rig.bodyPivot.rotation.x += (targetLean - this.rig.bodyPivot.rotation.x) * blend;
      this.rig.bodyPivot.position.y += (bob - this.rig.bodyPivot.position.y) * blend;

      if (this.rig.backpack) {
        this.rig.backpack.rotation.x = -0.05 + Math.abs(swing) * (this.isSprinting ? 0.1 : 0.04);
      }

      // Emit tiny sprint footstep dust puffs
      if (this.isSprinting) {
        this.dustSpawnTimer -= dt;
        if (this.dustSpawnTimer <= 0) {
          this.spawnDustPuff();
          this.dustSpawnTimer = 0.095;
        }
      }
    } else {
      // Gentle idle breathing (crouches stealthily when hidden inside a Large Hiding Bush!)
      this.idleTime += dt;
      const breathe = Math.sin(this.idleTime * 2.4) * 0.025;
      const crouchY = this.isHiddenInBush ? -0.18 : 0;
      const crouchLean = this.isHiddenInBush ? 0.24 : 0;
      this.rig.leftLegPivot.rotation.x *= 1 - blend;
      this.rig.rightLegPivot.rotation.x *= 1 - blend;
      this.rig.leftArmPivot.rotation.x += (breathe - this.rig.leftArmPivot.rotation.x) * blend;
      this.rig.rightArmPivot.rotation.x += (-breathe - this.rig.rightArmPivot.rotation.x) * blend;
      this.rig.bodyPivot.rotation.x += (crouchLean - this.rig.bodyPivot.rotation.x) * blend;
      this.rig.bodyPivot.position.y += ((crouchY + breathe * 0.7) - this.rig.bodyPivot.position.y) * blend;
      if (this.rig.backpack) {
        this.rig.backpack.rotation.x *= 1 - blend;
      }
    }

    // Overlay weapon ready stance or energetic melee slash on right arm + slash arc
    if (this.attackTimer > 0) {
      const p = 1 - this.attackTimer / this.attackDuration; // 0 -> 1
      // Fast diagonal overhead-to-cross swing
      const swingCurve = Math.sin(p * Math.PI);
      this.rig.rightArmPivot.rotation.x = -1.9 + p * 1.65;
      this.rig.rightArmPivot.rotation.y = 0.75 - p * 1.55;
      this.rig.bodyPivot.rotation.y = (0.35 - p * 0.7) * swingCurve;

      this.slashArcMesh.visible = true;
      this.slashArcMesh.rotation.y = 0.45 - p * 1.05;
      this.slashArcMat.opacity = Math.max(0, (1 - p) * 0.85);
    } else {
      this.rig.rightArmPivot.rotation.y *= 1 - blend;
      this.rig.bodyPivot.rotation.y *= 1 - blend;
      if (this.slashArcMesh.visible) {
        this.slashArcMesh.visible = false;
        this.slashArcMat.opacity = 0;
      }
      // Guard aiming stance OR Thief subtle weapon ready stance
      if (this.role === 'guard') {
        const aimPitch = this.gunAimTimer > 0 ? -Math.PI / 2 : -0.62;
        this.rig.rightArmPivot.rotation.x += (aimPitch - this.rig.rightArmPivot.rotation.x) * blend;
      } else if (
        this.gameState.equippedWeapon !== 'none' &&
        this.isGrounded &&
        !this.activeHarvestCrop &&
        speedNorm <= 0.08
      ) {
        this.rig.rightArmPivot.rotation.x += (-0.32 - this.rig.rightArmPivot.rotation.x) * blend;
      }
    }
  }

  private spawnDustPuff(): void {
    const slot = this.dustParticles.find((p) => !p.active);
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.maxAge = 0.38 + Math.random() * 0.16;
    slot.size = 0.75 + Math.random() * 0.6;
    slot.x = this.position.x + (Math.random() - 0.5) * 0.45;
    slot.y = 0.12;
    slot.z = this.position.z + (Math.random() - 0.5) * 0.45;
    slot.vx = (Math.random() - 0.5) * 0.8;
    slot.vy = 0.75 + Math.random() * 0.6;
    slot.vz = (Math.random() - 0.5) * 0.8;
  }

  private updateDust(dt: number): void {
    let anyDirty = false;
    for (let i = 0; i < this.dustParticles.length; i++) {
      const p = this.dustParticles[i];
      if (!p.active) continue;
      anyDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.dustMesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy *= Math.max(0, 1 - 2.5 * dt);

      const t = p.age / p.maxAge;
      const s = p.size * (1 - t);
      this.dustTempPos.set(p.x, p.y, p.z);
      this.dustTempQuat.setFromEuler(new THREE.Euler(p.age * 3, p.age * 2, 0));
      this.dustTempScale.setScalar(Math.max(0.01, s));
      this.dustTempMatrix.compose(
        this.dustTempPos,
        this.dustTempQuat,
        this.dustTempScale
      );
      this.dustMesh.setMatrixAt(i, this.dustTempMatrix);
    }
    if (anyDirty) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private updateCamera(dt: number): void {
    const rotSmooth = 1 - Math.exp(-16 * dt);
    const posSmooth = 1 - Math.exp(-12 * dt);

    this.currentYaw += (this.targetYaw - this.currentYaw) * rotSmooth;
    this.currentPitch += (this.targetPitch - this.currentPitch) * rotSmooth;
    this.currentDistance += (this.targetDistance - this.currentDistance) * rotSmooth;

    // Smooth sprint FOV kick
    const desiredFov = this.isSprinting ? this.sprintFov : this.baseFov;
    if (Math.abs(this.camera.fov - desiredFov) > 0.02) {
      this.camera.fov += (desiredFov - this.camera.fov) * (1 - Math.exp(-8 * dt));
      this.camera.updateProjectionMatrix();
    }

    // Look focus slightly above shoulders
    this.cameraLookTarget.set(
      this.position.x,
      this.position.y + 1.55,
      this.position.z
    );

    const horizontalDist = Math.cos(this.currentPitch) * this.currentDistance;
    const verticalOffset = Math.sin(this.currentPitch) * this.currentDistance;

    this.desiredCameraPos.set(
      this.cameraLookTarget.x + Math.sin(this.currentYaw) * horizontalDist,
      Math.max(0.85, this.cameraLookTarget.y + verticalOffset),
      this.cameraLookTarget.z + Math.cos(this.currentYaw) * horizontalDist
    );

    // Lightweight Spring-Arm check only when near the Buyer NPC clearing (skips raycast 95% of the time!)
    const dxBuyer = this.position.x - this.world.safeZoneCenter.x;
    const dzBuyer = this.position.z - this.world.safeZoneCenter.z;
    if (this.world.cameraObstacles.length > 0 && dxBuyer * dxBuyer + dzBuyer * dzBuyer < 16 * 16) {
      this.cameraRayDir.subVectors(this.desiredCameraPos, this.cameraLookTarget);
      const fullDist = this.cameraRayDir.length();
      if (fullDist > 0.5) {
        this.cameraRayDir.divideScalar(fullDist);
        this.cameraRaycaster.set(this.cameraLookTarget, this.cameraRayDir);
        this.cameraRaycaster.near = 0.25;
        this.cameraRaycaster.far = fullDist;
        const hits = this.cameraRaycaster.intersectObjects(this.world.cameraObstacles, true);
        if (hits.length > 0) {
          const safeDist = Math.max(2.1, hits[0].distance - 0.55);
          this.desiredCameraPos
            .copy(this.cameraLookTarget)
            .addScaledVector(this.cameraRayDir, safeDist);
          this.desiredCameraPos.y = Math.max(0.85, this.desiredCameraPos.y);
        }
      }
    }

    if (!this.cameraInitialized) {
      this.smoothedCameraPos.copy(this.desiredCameraPos);
      this.cameraInitialized = true;
    } else {
      this.smoothedCameraPos.lerp(this.desiredCameraPos, posSmooth);
    }

    this.camera.position.copy(this.smoothedCameraPos);
    this.camera.lookAt(this.cameraLookTarget);
  }

  /**
   * Aligns the player's SpotLight beam directly along the camera's forward look vector
   * and updates public flashlightOrigin & flashlightDirection for NPCManager inspection.
   */
  private updateFlashlight(): void {
    this.camera.getWorldDirection(this.flashlightDirection);
    this.flashlightOrigin
      .set(this.position.x, this.position.y + 1.38, this.position.z)
      .addScaledVector(this.flashlightDirection, 0.45);

    this.flashlight.position.copy(this.flashlightOrigin);
    this.flashlight.target.position
      .copy(this.flashlightOrigin)
      .addScaledVector(this.flashlightDirection, 12);
    this.flashlight.target.updateMatrixWorld();
    this.flashlight.visible = this.isFlashlightOn;
  }

  public getTelemetry(): PlayerTelemetry {
    const zone = this.world.getZoneAt(this.position.x, this.position.z);
    return {
      role: this.role,
      stamina: this.gameState.stamina,
      maxStamina: this.getMaxStamina(),
      isSprinting: this.isSprinting,
      isExhausted: this.isExhausted,
      isMoving: this.isMoving,
      isHarvesting: this.activeHarvestCrop !== null,
      isGrounded: this.isGrounded,
      isFlashlightOn: this.isFlashlightOn,
      flashlightRange: this.flashlightRange,
      flashlightHalfAngle: this.flashlightHalfAngle,
      isHiddenInBush: this.isHiddenInBush,
      equippedWeapon: this.role === 'thief' ? this.gameState.equippedWeapon : 'none',
      isAttacking: this.attackTimer > 0 || this.gunAimTimer > 0.2,
      gunCooldownRatio:
        this.role === 'guard'
          ? Math.min(1, this.gunCooldown / Math.max(0.1, this.gunMaxCooldown))
          : 0,
      stunRemaining: this.stunTimer,
      rootRemaining: this.rootTimer,
      isInSmoke: this.isInSmoke,
      speed: this.currentSpeed,
      position: {
        x: this.position.x,
        y: this.position.y,
        z: this.position.z,
      },
      yaw: this.currentYaw,
      zone,
      pointerLocked: this.pointerLocked,
      harvestPrompt: this.harvestPrompt,
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.domElement.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.domElement.removeEventListener('wheel', this.onWheel);
    this.domElement.removeEventListener('contextmenu', this.onContextMenu);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
  }
}
