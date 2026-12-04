import * as THREE from 'three';
import type { CropNode, EquippedWeapon, HarvestPromptState, PlayerTelemetry } from '../types';
import { CROP_CONFIGS, type GameState } from './GameState';
import { ProceduralAssets, type HumanoidRig } from './ProceduralAssets';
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

export interface PlayerCallbacks {
  onFootstep?: (isSprinting: boolean) => void;
  onShopInteract?: () => void;
  onFlashlightToggle?: (isOn: boolean) => void;
  onJump?: () => void;
  onHarvestRustle?: () => void;
  onHarvestBlocked?: (message: string) => void;
  onWeaponSwitch?: (weapon: EquippedWeapon) => void;
  onMeleeAttack?: (
    origin: THREE.Vector3,
    forwardDir: THREE.Vector3,
    range: number,
    stunDuration: number,
    knockback: number,
    weapon: 'knife' | 'stick'
  ) => void;
}

export class Player {
  public readonly rig: HumanoidRig;
  public readonly position: THREE.Vector3;
  public readonly collisionRadius = 0.45;

  // Public night vision, flashlight & bush stealth state (DOUBLED range: 36m, 22° half-cone)
  public isFlashlightOn = true;
  public isHiddenInBush = false;
  public readonly flashlightDirection = new THREE.Vector3(0, 0, -1);
  public readonly flashlightOrigin = new THREE.Vector3();
  public readonly flashlightRange = 36;
  public readonly flashlightHalfAngle = THREE.MathUtils.degToRad(22);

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

  // Melee combat state (Knife [1] / Stick [2] to stun Guard Dogs)
  private attackTimer = 0;
  private readonly attackDuration = 0.28;
  private attackCooldown = 0;
  private readonly slashArcMesh: THREE.Mesh;
  private readonly slashArcMat: THREE.MeshBasicMaterial;
  private readonly attackForwardVec = new THREE.Vector3();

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

  // Input state
  private readonly keys = new Set<string>();
  private inputEnabled = true;
  private pointerLocked = false;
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
    this.rig = ProceduralAssets.createPlayerModel();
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

    this.syncEquippedWeaponMesh();
    this.bindInputs();
    this.updateCamera(1); // Snap camera cleanly on frame 0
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
      this.isDraggingMouse = false;
      this.isLeftMouseDownOnCanvas = false;
      this.cancelHarvest();
    }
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
      this.rig.knifeMesh.visible = equipped === 'knife';
    }
    if (this.rig.stickMesh) {
      this.rig.stickMesh.visible = equipped === 'stick';
    }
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

  public triggerMeleeAttack(): boolean {
    if (!this.inputEnabled) return false;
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

    if (e.code === 'Space') {
      e.preventDefault();
      if (!wasDown) {
        this.jumpBufferTimer = 0.12;
      }
    } else if (e.code === 'KeyF' && !wasDown) {
      this.toggleFlashlight();
    } else if (e.code === 'Digit1' && !wasDown) {
      this.switchWeapon('knife');
    } else if (e.code === 'Digit2' && !wasDown) {
      this.switchWeapon('stick');
    } else if (e.code === 'KeyQ' && !wasDown) {
      this.triggerMeleeAttack();
    } else if (e.code === 'KeyE' && !wasDown) {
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
    this.isDraggingMouse = false;
    this.isLeftMouseDownOnCanvas = false;
    this.cancelHarvest();
  };

  private readonly onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readonly onMouseDown = (e: MouseEvent): void => {
    if (!this.inputEnabled) return;
    if (e.button === 0) {
      if (this.pointerLocked) {
        // In pointer-lock mode, left-click swings the equipped Knife/Stick immediately
        this.triggerMeleeAttack();
        return;
      }
      // Track clean tap vs camera drag when not pointer-locked
      this.isLeftMouseDownOnCanvas = true;
      this.mouseDownX = e.clientX;
      this.mouseDownY = e.clientY;
      this.mouseDownTime = performance.now();

      // Request Pointer Lock safely (catch both sync throws and async Promise rejections in sandboxes/iframes)
      try {
        const result = this.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (result && typeof result.catch === 'function') {
          result.catch(() => {
            // Silently fall back to drag-to-orbit camera
          });
        }
      } catch {
        // Silently fall back to drag-to-orbit camera
      }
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
      if (dragDist < 6 && elapsedMs < 240 && this.inputEnabled) {
        this.triggerMeleeAttack();
      }
    }
    this.isDraggingMouse = false;
  };

  private readonly onPointerLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.domElement;
    if (!this.pointerLocked) {
      this.isDraggingMouse = false;
    }
  };

  private readonly onMouseMove = (e: MouseEvent): void => {
    if (!this.inputEnabled) return;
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
    this.syncEquippedWeaponMesh();
    this.updateMovementAndStamina(dt);
    this.isHiddenInBush = this.world.isInHidingBush(this.position.x, this.position.z);
    this.updateHarvesting(dt);
    this.updateAnimation(dt);
    this.updateDust(dt);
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
    if (this.harvestCooldown > 0) {
      this.harvestCooldown = Math.max(0, this.harvestCooldown - dt);
    }

    const eHeld = this.keys.has('KeyE');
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
    const maxStamina = this.gameState.getMaxStamina();
    const speedMult = this.gameState.getMoveSpeedMultiplier();

    // 1. Gather directional input (WASD + Arrow keys)
    let inputForward = 0;
    let inputRight = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) inputForward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) inputForward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) inputRight += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) inputRight -= 1;

    const wantsMove = inputForward !== 0 || inputRight !== 0;
    const shiftHeld = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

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
        harvestMoveScale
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
      this.rig.rightArmPivot.rotation.x = swing * armAmp;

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
      // Subtle ready stance when holding Knife or Stick while grounded & not harvesting
      if (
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
      stamina: this.gameState.stamina,
      maxStamina: this.gameState.getMaxStamina(),
      isSprinting: this.isSprinting,
      isExhausted: this.isExhausted,
      isMoving: this.isMoving,
      isHarvesting: this.activeHarvestCrop !== null,
      isGrounded: this.isGrounded,
      isFlashlightOn: this.isFlashlightOn,
      isHiddenInBush: this.isHiddenInBush,
      equippedWeapon: this.gameState.equippedWeapon,
      isAttacking: this.attackTimer > 0,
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
