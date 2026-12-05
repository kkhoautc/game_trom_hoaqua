import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  resolveCatalogEntry,
  type CharacterModelEntry,
} from './CharacterCatalog';

export type AnimationSlot =
  | 'idle'
  | 'walk'
  | 'run'
  | 'jump'
  | 'attack'
  | 'shoot'
  | 'harvest'
  | 'stun';

interface CachedGltfAsset {
  fileName: string;
  templateScene: THREE.Object3D;
  animations: THREE.AnimationClip[];
  rawHeight: number;
  rawMinY: number;
  clipMap: Partial<Record<AnimationSlot, THREE.AnimationClip>>;
}

export interface CharacterLoadOptions {
  targetHeight?: number;
  rotationY?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Keep MeshStandardMaterial for bright UI previews; convert to MeshLambertMaterial in-game for 70-144 FPS! */
  preservePbrMaterials?: boolean;
}

export interface LoadedCharacterInstance {
  fileName: string;
  /** Outer normalized wrapper: feet strictly at y=0, facing +Z, scaled to targetHeight. */
  root: THREE.Group;
  /** Cloned GLTF scene inside root. */
  modelRoot: THREE.Object3D;
  animator: CharacterAnimator;
  rightHandBone: THREE.Object3D | null;
  headBone: THREE.Object3D | null;
  normalizedScale: number;
  targetHeight: number;
  dispose: () => void;
}

const CLIP_MATCH_RULES: Record<AnimationSlot, string[]> = {
  idle: ['idle', 'stand', 'breathe'],
  walk: ['walk'],
  run: ['run', 'gallop', 'sprint'],
  jump: ['gallop_jump', 'jump'],
  attack: ['attack', 'swordslash', 'bite', 'slash', 'headbutt', 'kick', 'punch', 'shoot'],
  shoot: ['shoot', 'attack', 'punch'],
  harvest: ['pickup', 'interact', 'gather', 'work', 'punch'],
  stun: ['idle_hitreact1', 'recievehit', 'receivehit', 'hit', 'defeat', 'dizzy', 'stun'],
};

function findBestClip(
  clips: THREE.AnimationClip[],
  keywords: string[]
): THREE.AnimationClip | undefined {
  if (clips.length === 0) return undefined;

  // Pass 1: exact case-insensitive match (e.g. "Walk" beats "Walk_Carry", "Run" beats "Run_Carry")
  for (const kw of keywords) {
    const exact = clips.find((c) => c.name.trim().toLowerCase() === kw);
    if (exact) return exact;
  }

  // Pass 2: startsWith match (e.g. "Idle_01" beats "StandUp_Idle")
  for (const kw of keywords) {
    const starts = clips.find((c) => c.name.trim().toLowerCase().startsWith(kw));
    if (starts) return starts;
  }

  // Pass 3: substring match
  for (const kw of keywords) {
    const sub = clips.find((c) => c.name.toLowerCase().includes(kw));
    if (sub) return sub;
  }

  return undefined;
}

function buildClipMap(
  clips: THREE.AnimationClip[]
): Partial<Record<AnimationSlot, THREE.AnimationClip>> {
  const map: Partial<Record<AnimationSlot, THREE.AnimationClip>> = {};
  (Object.keys(CLIP_MATCH_RULES) as AnimationSlot[]).forEach((slot) => {
    const match = findBestClip(clips, CLIP_MATCH_RULES[slot]);
    if (match) {
      map[slot] = match;
    }
  });
  return map;
}

/**
 * Smart AnimationMixer controller with automatic clip mapping, 0.2s crossFadeTo blending,
 * one-shot attack/shoot playback, and procedural bob/tilt fallback when a model has no clips.
 */
export class CharacterAnimator {
  public readonly mixer: THREE.AnimationMixer;
  public readonly hasClips: boolean;

  private readonly actions = new Map<AnimationSlot, THREE.AnimationAction>();
  private activeSlot: AnimationSlot | null = null;
  private activeAction: THREE.AnimationAction | null = null;
  private oneShotTimer = 0;
  private fallbackPhase = 0;

  constructor(
    private readonly modelRoot: THREE.Object3D,
    clipMap: Partial<Record<AnimationSlot, THREE.AnimationClip>>,
    private readonly baseModelY: number,
    private readonly baseRotationY: number
  ) {
    this.mixer = new THREE.AnimationMixer(modelRoot);

    let count = 0;
    (Object.keys(clipMap) as AnimationSlot[]).forEach((slot) => {
      const clip = clipMap[slot];
      if (!clip) return;
      const action = this.mixer.clipAction(clip);
      if (slot === 'attack' || slot === 'shoot' || slot === 'jump') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      this.actions.set(slot, action);
      count++;
    });

    this.hasClips = count > 0;
    if (this.hasClips) {
      this.transitionTo('idle', 0.01);
    }
  }

  public hasSlot(slot: AnimationSlot): boolean {
    return this.actions.has(slot);
  }

  private resolveAvailableSlot(desired: AnimationSlot): AnimationSlot | null {
    if (this.actions.has(desired)) return desired;
    if (desired === 'run') return this.resolveAvailableSlot('walk');
    if (desired === 'walk') return this.resolveAvailableSlot('idle');
    if (desired === 'jump') return this.resolveAvailableSlot('run');
    if (desired === 'shoot') return this.resolveAvailableSlot('attack');
    if (desired === 'harvest') return this.resolveAvailableSlot('idle');
    if (desired === 'stun') return this.resolveAvailableSlot('idle');
    if (desired === 'attack') return this.resolveAvailableSlot('idle');
    return this.actions.keys().next().value ?? null;
  }

  public transitionTo(desired: AnimationSlot, fadeSeconds = 0.2, timeScale = 1): void {
    if (!this.hasClips) return;
    if (this.oneShotTimer > 0 && desired !== 'stun') return;

    const slot = this.resolveAvailableSlot(desired);
    if (!slot) return;

    const nextAction = this.actions.get(slot);
    if (!nextAction) return;

    nextAction.timeScale = timeScale;

    if (this.activeAction === nextAction && this.activeSlot === slot) {
      if (!nextAction.isRunning()) {
        nextAction.reset().play();
      }
      return;
    }

    nextAction.enabled = true;
    nextAction.reset();
    nextAction.setEffectiveWeight(1);
    nextAction.play();

    if (this.activeAction && this.activeAction !== nextAction) {
      this.activeAction.crossFadeTo(nextAction, fadeSeconds, true);
    }

    this.activeAction = nextAction;
    this.activeSlot = slot;
  }

  public playOneShot(
    desired: 'attack' | 'shoot' | 'jump',
    durationOverrideSec?: number,
    fadeSeconds = 0.14
  ): void {
    if (!this.hasClips) return;
    const slot = this.resolveAvailableSlot(desired);
    if (!slot) return;
    const nextAction = this.actions.get(slot);
    if (!nextAction) return;

    const clipDur = Math.max(0.22, nextAction.getClip().duration || 0.45);
    const playDur = durationOverrideSec ?? Math.min(0.55, clipDur);
    nextAction.timeScale = clipDur / playDur;
    nextAction.enabled = true;
    nextAction.reset();
    nextAction.setEffectiveWeight(1);
    nextAction.play();

    if (this.activeAction && this.activeAction !== nextAction) {
      this.activeAction.crossFadeTo(nextAction, fadeSeconds, true);
    }

    this.activeAction = nextAction;
    this.activeSlot = slot;
    this.oneShotTimer = playDur * 0.92;
  }

  /**
   * Advances AnimationMixer (or subtle procedural bob/lean fallback when a model has no clips).
   */
  public update(
    dt: number,
    state: {
      speed: number;
      isSprinting?: boolean;
      isGrounded?: boolean;
      isHarvesting?: boolean;
      isStunned?: boolean;
      isHiddenInBush?: boolean;
    }
  ): void {
    if (this.oneShotTimer > 0) {
      this.oneShotTimer = Math.max(0, this.oneShotTimer - dt);
    }

    if (this.hasClips) {
      if (state.isStunned) {
        this.oneShotTimer = 0;
        this.transitionTo('stun', 0.18, 0.85);
      } else if (state.isGrounded === false) {
        if (this.activeSlot !== 'jump' && this.oneShotTimer <= 0) {
          this.transitionTo('jump', 0.15, 1.0);
        }
      } else if (state.isHarvesting && state.speed < 2.2) {
        this.transitionTo('harvest', 0.2, 1.35);
      } else if (state.speed > 0.35) {
        if (state.isSprinting || state.speed >= 6.8) {
          const scale = Math.max(0.85, Math.min(1.65, state.speed / 8.0));
          this.transitionTo('run', 0.2, scale);
        } else {
          const scale = Math.max(0.75, Math.min(1.5, state.speed / 4.2));
          this.transitionTo('walk', 0.2, scale);
        }
      } else {
        this.transitionTo('idle', 0.2, 1.0);
      }

      this.mixer.update(dt);

      // Subtle crouch offset when hiding in bush & dizzy sway when stunned
      const targetY = this.baseModelY + (state.isHiddenInBush ? -0.18 : 0);
      const blend = 1 - Math.exp(-12 * dt);
      this.modelRoot.position.y += (targetY - this.modelRoot.position.y) * blend;
      if (state.isStunned) {
        this.fallbackPhase += dt * 11;
        this.modelRoot.rotation.z = Math.sin(this.fallbackPhase) * 0.14;
      } else {
        this.modelRoot.rotation.z *= 1 - blend;
      }
      this.modelRoot.rotation.y = this.baseRotationY;
      return;
    }

    // Fallback procedural bounce/lean when a .gltf has no animation clips
    const blend = 1 - Math.exp(-12 * dt);
    if (state.speed > 0.3) {
      this.fallbackPhase += dt * (state.isSprinting ? 13 : 9);
      const bob = Math.abs(Math.sin(this.fallbackPhase)) * (state.isSprinting ? 0.1 : 0.06);
      const lean = state.isSprinting ? 0.14 : 0.07;
      this.modelRoot.position.y += (this.baseModelY + bob - this.modelRoot.position.y) * blend;
      this.modelRoot.rotation.x += (lean - this.modelRoot.rotation.x) * blend;
      this.modelRoot.rotation.z +=
        (Math.sin(this.fallbackPhase) * 0.06 - this.modelRoot.rotation.z) * blend;
    } else {
      const targetY = this.baseModelY + (state.isHiddenInBush ? -0.18 : 0);
      this.modelRoot.position.y += (targetY - this.modelRoot.position.y) * blend;
      this.modelRoot.rotation.x *= 1 - blend;
      this.modelRoot.rotation.z *= 1 - blend;
    }
    this.modelRoot.rotation.y = this.baseRotationY;
  }

  public dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.modelRoot);
  }
}

/**
 * Singleton GLTF loader with request/asset caching, SkeletonUtils.clone support,
 * Box3 auto-height & ground normalization, and night-friendly high-FPS material tuning.
 */
class ModelLoaderService {
  private readonly loader = new GLTFLoader();
  private readonly cache = new Map<string, Promise<CachedGltfAsset | null>>();
  private readonly loggedFiles = new Set<string>();

  private tuneMaterialForNight(
    mat: THREE.Material,
    preservePbr: boolean
  ): THREE.Material {
    const std = mat as THREE.MeshStandardMaterial;
    if (!preservePbr && std.isMeshStandardMaterial) {
      // Convert PBR to fast MeshLambertMaterial (fully supports GPU skinning & SpotLights at 70-144 FPS!)
      const emissive = std.emissive ? std.emissive.clone() : new THREE.Color(0x000000);
      const emissiveIntensity = Math.min(0.12, std.emissiveIntensity ?? 0);
      const lambert = new THREE.MeshLambertMaterial({
        name: std.name,
        color: std.color ? std.color.clone() : new THREE.Color(0xffffff),
        map: std.map ?? null,
        emissive,
        emissiveIntensity,
        transparent: std.transparent,
        opacity: std.opacity,
        alphaTest: std.alphaTest,
        side: std.side,
        vertexColors: std.vertexColors,
        fog: true,
      });
      return lambert;
    }

    // Preview mode or non-standard material: clamp excessive metalness/emissive for balanced lighting
    const cloned = mat.clone();
    const m = cloned as THREE.MeshStandardMaterial;
    if (typeof m.metalness === 'number') {
      m.metalness = Math.min(0.18, m.metalness);
    }
    if (typeof m.roughness === 'number') {
      m.roughness = Math.max(0.55, m.roughness);
    }
    if (typeof m.emissiveIntensity === 'number') {
      m.emissiveIntensity = Math.min(0.15, m.emissiveIntensity);
    }
    return cloned;
  }

  private async loadTemplate(entry: CharacterModelEntry): Promise<CachedGltfAsset | null> {
    const key = entry.fileName;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const promise = (async (): Promise<CachedGltfAsset | null> => {
      try {
        const gltf = await this.loader.loadAsync(entry.url);
        const templateScene = gltf.scene;
        const animations = gltf.animations ?? [];

        if (!this.loggedFiles.has(key)) {
          this.loggedFiles.add(key);
          console.log(
            `[ModelLoader] ✅ Loaded ${entry.fileName} (${animations.length} clips):`,
            animations.map((a) => a.name)
          );
        }

        templateScene.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(templateScene);
        const rawHeight = Math.max(0.25, box.max.y - box.min.y);
        const rawMinY = Number.isFinite(box.min.y) ? box.min.y : 0;
        const clipMap = buildClipMap(animations);

        return {
          fileName: entry.fileName,
          templateScene,
          animations,
          rawHeight,
          rawMinY,
          clipMap,
        };
      } catch (err) {
        console.warn(
          `[ModelLoader] ⚠️ Không tải được ${entry.url}, dùng fallback ProceduralAssets:`,
          err
        );
        return null;
      }
    })();

    this.cache.set(key, promise);
    return promise;
  }

  public async preload(fileNameOrId: string): Promise<boolean> {
    const entry = resolveCatalogEntry(fileNameOrId);
    if (!entry) return false;
    const asset = await this.loadTemplate(entry);
    return asset !== null;
  }

  /**
   * Loads (from cache or network) and clones a rigged character using SkeletonUtils.clone,
   * auto-normalized by Box3 so height = targetHeight and feet touch y = 0.
   */
  public async loadCharacterInstance(
    fileNameOrId: string,
    options: CharacterLoadOptions = {}
  ): Promise<LoadedCharacterInstance | null> {
    const entry = resolveCatalogEntry(fileNameOrId);
    if (!entry) {
      console.warn(`[ModelLoader] ⚠️ Không tìm thấy model trong catalog: "${fileNameOrId}"`);
      return null;
    }

    const asset = await this.loadTemplate(entry);
    if (!asset) return null;

    // MANDATORY SkeletonUtils.clone so multiple SkinnedMeshes animate independently!
    const clonedModel = SkeletonUtils.clone(asset.templateScene);
    const targetHeight = options.targetHeight ?? entry.targetHeight;
    const rotationY = options.rotationY ?? entry.rotationY;
    const normalizedScale = targetHeight / asset.rawHeight;
    const groundOffsetY = -asset.rawMinY * normalizedScale;

    const castShadow = options.castShadow ?? false;
    const receiveShadow = options.receiveShadow ?? false;
    const preservePbr = options.preservePbrMaterials ?? false;

    let rightHandBone: THREE.Object3D | null = null;
    let headBone: THREE.Object3D | null = null;
    const ownedMaterials: THREE.Material[] = [];

    clonedModel.traverse((obj) => {
      const nameLow = obj.name.toLowerCase();
      if (
        !rightHandBone &&
        (nameLow === 'fist.r' ||
          nameLow === 'hand.r' ||
          nameLow.includes('righthand') ||
          nameLow.includes('hand_r'))
      ) {
        rightHandBone = obj;
      }
      if (!headBone && (nameLow === 'head' || nameLow.includes('head'))) {
        headBone = obj;
      }

      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = castShadow;
        mesh.receiveShadow = receiveShadow;
        // Prevent frustum-cull popping on animated skinned meshes
        if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
          mesh.frustumCulled = false;
        }
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => {
            const tuned = this.tuneMaterialForNight(m, preservePbr);
            ownedMaterials.push(tuned);
            return tuned;
          });
        } else if (mesh.material) {
          const tuned = this.tuneMaterialForNight(mesh.material, preservePbr);
          ownedMaterials.push(tuned);
          mesh.material = tuned;
        }
      }
    });

    clonedModel.scale.setScalar(normalizedScale);
    clonedModel.position.set(0, groundOffsetY, 0);
    clonedModel.rotation.set(0, rotationY, 0);

    const root = new THREE.Group();
    root.name = `GltfChar_${entry.id}`;
    root.add(clonedModel);

    const animator = new CharacterAnimator(
      clonedModel,
      asset.clipMap,
      groundOffsetY,
      rotationY
    );

    return {
      fileName: entry.fileName,
      root,
      modelRoot: clonedModel,
      animator,
      rightHandBone,
      headBone,
      normalizedScale,
      targetHeight,
      dispose: () => {
        animator.dispose();
        for (const m of ownedMaterials) {
          m.dispose();
        }
      },
    };
  }
}

export const ModelLoader = new ModelLoaderService();
