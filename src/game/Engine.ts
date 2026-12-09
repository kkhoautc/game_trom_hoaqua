import * as THREE from 'three';
import type { EngineStats } from '../types';

export type UpdateCallback = (dt: number, elapsed: number) => void;

export class Engine {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly container: HTMLElement;

  private readonly updateCallbacks = new Set<UpdateCallback>();
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private isRunning = false;

  // Performance telemetry & 70+ FPS adaptive safeguard
  private frameCounter = 0;
  private fpsAccumTime = 0;
  private shadowFrameCounter = 0;
  private shadowUpdateStride = 2; // Updates dynamic flashlight shadow every 2nd frame (~36-72Hz -> half shadow cost!)
  private currentPixelRatio = 1.0;
  private lowFpsStrikes = 0;
  private highRefreshDisplay = false;
  private readonly hemiLight: THREE.HemisphereLight;
  private bloodMoonActive = false;
  private stats: EngineStats = {
    fps: 60,
    frameTimeMs: 16.6,
    drawCalls: 0,
    triangles: 0,
  };

  constructor(container: HTMLElement) {
    this.container = container;

    // 1. Pitch-black night scene & fog tuned to reveal the doubled 36m flashlight beam cleanly
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#020408');
    this.scene.fog = new THREE.Fog('#020408', 6, 44);

    // 2. Camera (far = 58m tightly matches the 44m solid black fog for instant GPU frustum culling)
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.2, 58);
    this.camera.position.set(0, 6, 30);

    const isMobile =
      (typeof window !== 'undefined' &&
        (window.matchMedia?.('(pointer: coarse)').matches ||
          navigator.maxTouchPoints > 0)) ||
      false;

    if (isMobile) {
      this.currentPixelRatio = 0.9;
      this.shadowUpdateStride = 3;
    }

    // 3. Renderer tuned for 70-144+ FPS desktop & smooth 60 FPS mobile
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isMobile,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.currentPixelRatio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // 4. Pitch-Black Night Lighting Rig (tints eerie crimson during Blood Moon!)
    this.hemiLight = new THREE.HemisphereLight(0x1b2942, 0x05070c, 0.07);
    this.scene.add(this.hemiLight);

    window.addEventListener('resize', this.handleResize);
  }

  private guardVisionBoost = false;

  public setBloodMoonMode(active: boolean): void {
    if (this.bloodMoonActive === active) return;
    this.bloodMoonActive = active;
    this.applyAtmosphereLighting();
  }

  private applyAtmosphereLighting(): void {
    const bgHex = this.bloodMoonActive ? 0x19050b : 0x020408;
    (this.scene.background as THREE.Color).setHex(bgHex);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setHex(bgHex);
    }
    if (this.bloodMoonActive) {
      this.hemiLight.color.setHex(0x881337);
      this.hemiLight.groundColor.setHex(0x1f050a);
      this.hemiLight.intensity = this.guardVisionBoost ? 0.22 : 0.16;
    } else {
      this.hemiLight.color.setHex(this.guardVisionBoost ? 0x2b436b : 0x1b2942);
      this.hemiLight.groundColor.setHex(0x05070c);
      this.hemiLight.intensity = this.guardVisionBoost ? 0.16 : 0.07;
    }
  }

  /**
   * Adjusts night fog, ambient contrast & camera far plane dynamically.
   * Guard starts with MAX 76m+ visibility right from match start!
   */
  public setNightVisibilityRange(flashlightRange: number): void {
    const isGuardMaxVision = flashlightRange >= 70;
    if (this.guardVisionBoost !== isGuardMaxVision) {
      this.guardVisionBoost = isGuardMaxVision;
      this.applyAtmosphereLighting();
    }
    const fogFar = Math.max(44, flashlightRange + 14);
    const camFar = fogFar + 18;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = isGuardMaxVision ? 14 : 6;
      this.scene.fog.far = fogFar;
    }
    if (Math.abs(this.camera.far - camFar) > 0.5) {
      this.camera.far = camFar;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * Kept as a clean hook for Engine callers (shadows in night mode are cast dynamically
   * by the player's flashlight SpotLight).
   */
  public updateShadowFocus(_focusPoint: THREE.Vector3): void {
    // No global sun directional light in pitch-black night mode
  }

  public addUpdateListener(callback: UpdateCallback): () => void {
    this.updateCallbacks.add(callback);
    return () => this.updateCallbacks.delete(callback);
  }

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public stop(): void {
    this.isRunning = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public getStats(): EngineStats {
    return this.stats;
  }

  private readonly loop = (now: number): void => {
    if (!this.isRunning) return;
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    this.elapsed += dt;

    for (const cb of this.updateCallbacks) {
      cb(dt, this.elapsed);
    }

    // Update flashlight shadow map at half frame rate (indistinguishable visually, cuts shadow cost 50%)
    if (this.renderer.shadowMap.enabled) {
      this.shadowFrameCounter++;
      if (this.shadowFrameCounter >= this.shadowUpdateStride) {
        this.shadowFrameCounter = 0;
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    this.renderer.render(this.scene, this.camera);

    // Update FPS & render stats every 250ms + automatic 70+ FPS adaptive safeguard
    this.frameCounter++;
    this.fpsAccumTime += rawDt;
    if (this.fpsAccumTime >= 0.25) {
      const avgFrameTime = this.fpsAccumTime / this.frameCounter;
      const fps = Math.round(1 / Math.max(avgFrameTime, 0.0001));
      this.stats = {
        fps,
        frameTimeMs: Math.round(avgFrameTime * 1000 * 10) / 10,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
      };
      this.frameCounter = 0;
      this.fpsAccumTime = 0;

      // Detect high-refresh displays (>=64Hz) vs 60Hz VSync so 60Hz displays don't downscale unnecessarily
      if (fps >= 64) {
        this.highRefreshDisplay = true;
      }
      const minTargetFps = this.highRefreshDisplay ? 68 : 54;
      if (fps > 5 && fps < minTargetFps) {
        this.lowFpsStrikes++;
        if (this.lowFpsStrikes >= 5) {
          this.lowFpsStrikes = 0;
          if (this.currentPixelRatio > 0.85) {
            this.currentPixelRatio = 0.85;
            this.renderer.setPixelRatio(this.currentPixelRatio);
          } else if (this.shadowUpdateStride < 4) {
            this.shadowUpdateStride = 4;
          } else if (this.currentPixelRatio > 0.72) {
            this.currentPixelRatio = 0.72;
            this.renderer.setPixelRatio(this.currentPixelRatio);
          } else if (this.renderer.shadowMap.enabled) {
            this.renderer.shadowMap.enabled = false;
          }
        }
      } else {
        this.lowFpsStrikes = Math.max(0, this.lowFpsStrikes - 1);
      }
    }
  };

  private readonly handleResize = (): void => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  public dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
