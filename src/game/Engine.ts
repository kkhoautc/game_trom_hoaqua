import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { EngineStats } from '../types';
import { NightAtmosphere } from './NightAtmosphere';
import { PBRTextures, WIND_UNIFORMS } from './PBRTextures';

export type UpdateCallback = (dt: number, elapsed: number) => void;
export type GraphicsQualityMode = 'ultra' | 'standard';

const QUALITY_STORAGE_KEY = 'dao_chich_graphics_quality_v2';

/**
 * Custom Post-Processing Shader:
 *  - Subtle adaptive Contrast-Aware Unsharp Mask (makes textures, leaves, wood & GLTF silhouettes razor-crisp!)
 *  - Cinema color polish (subtle cool shadows / warm highlight lift + Blood Moon crimson tint)
 *  - Soft lens vignette framing the night stealth atmosphere
 */
const CinematicPolishShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uSharpen: { value: 0.26 },
    uVignette: { value: 0.24 },
    uBloodMoon: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uSharpen;
    uniform float uVignette;
    uniform float uBloodMoon;
    varying vec2 vUv;

    void main() {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec4 center = texture2D(tDiffuse, vUv);
      vec3 col = center.rgb;

      if (uSharpen > 0.001) {
        vec3 n = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
        vec3 s = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
        vec3 e = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
        vec3 w = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
        vec3 blur = (n + s + e + w) * 0.25;
        vec3 detail = clamp(col - blur, -0.18, 0.18);
        col = max(vec3(0.0), col + detail * uSharpen);
      }

      // Subtle cinematic S-curve contrast & micro saturation boost for crisp HDR look
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, 1.09);

      // Gentle Blood Moon crimson atmospheric tint when Blood Moon event is active
      if (uBloodMoon > 0.001) {
        vec3 bloodShift = vec3(col.r * 1.16, col.g * 0.86, col.b * 0.88);
        col = mix(col, bloodShift, uBloodMoon * 0.55);
      }

      // Soft photographic lens vignette
      vec2 centered = vUv - 0.5;
      float vig = 1.0 - dot(centered, centered) * uVignette * 1.35;
      col *= clamp(vig, 0.58, 1.0);

      gl_FragColor = vec4(col, center.a);
    }
  `,
};

export class Engine {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly container: HTMLElement;
  public readonly atmosphere: NightAtmosphere;

  private readonly updateCallbacks = new Set<UpdateCallback>();
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private isRunning = false;

  // Post-Processing Composer (MSAA HDR -> UnrealBloom -> Cinematic Sharpen/Vignette -> ACES Output)
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private polishPass: ShaderPass | null = null;
  private nightEnvMap: THREE.Texture | null = null;

  // Quality & Lighting Rig
  private qualityMode: GraphicsQualityMode = 'ultra';
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly moonLight: THREE.DirectionalLight;
  private readonly moonRimLight: THREE.DirectionalLight;
  private readonly fogExp: THREE.FogExp2;

  private bloodMoonActive = false;
  private bloodMoonBlend = 0;
  private guardVisionBoost = false;
  private currentFlashlightRange = 76;

  // Performance telemetry
  private frameCounter = 0;
  private fpsAccumTime = 0;
  private stats: EngineStats = {
    fps: 60,
    frameTimeMs: 16.6,
    drawCalls: 0,
    triangles: 0,
  };

  constructor(container: HTMLElement) {
    this.container = container;

    // Load saved quality preference (defaults to ULTRA — maximum visual fidelity!)
    try {
      const saved = window.localStorage.getItem(QUALITY_STORAGE_KEY);
      if (saved === 'standard' || saved === 'ultra') {
        this.qualityMode = saved;
      }
    } catch {
      // Ignore storage errors
    }

    // 1. Atmospheric Moonlit Night Scene + Smooth Exponential Mist Fog
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#091324');
    this.fogExp = new THREE.FogExp2(0x091324, 0.0115);
    this.scene.fog = this.fogExp;

    // 2. Wide Cinematic Perspective Camera (far = 280m so Sky Dome, Moon & distant hills render cleanly!)
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.2, 280);
    this.camera.position.set(0, 6, 30);

    // 3. High-Fidelity WebGL2 Renderer (Retina HiDPI, PCFSoftShadowMap, ACES Filmic HDR)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(this.getTargetPixelRatio());
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    // Unlock max GPU texture anisotropy (up to 16x) so ground furrows & wood planks stay crisp at oblique angles!
    PBRTextures.configureAnisotropy(this.renderer);

    // 4. Procedural Night-Sky PMREM Environment Map (gives all PBR metals, foliage & characters crisp moonlight IBL!)
    this.nightEnvMap = NightAtmosphere.buildNightEnvironmentMap(this.renderer);
    this.scene.environment = this.nightEnvMap;
    this.scene.environmentIntensity = 0.5;

    // 5. Living Night Sky Dome, Moon, Twinkling Stars, Horizon Treeline & Golden Fireflies
    this.atmosphere = new NightAtmosphere(this.scene);

    // 6. Three-Point Moonlit Night Lighting Rig (Dramatic Moonlight + Cool Twilight Sky Fill + Subtle Rim)
    this.hemiLight = new THREE.HemisphereLight(0x4168a8, 0x131d18, 0.48);
    this.scene.add(this.hemiLight);

    const moonDir = this.atmosphere.getMoonDirection();
    this.moonLight = new THREE.DirectionalLight(0x96beff, 0.9);
    this.moonLight.position.copy(moonDir).multiplyScalar(68);
    this.moonLight.castShadow = true;
    this.moonLight.shadow.mapSize.set(2048, 2048);
    this.moonLight.shadow.camera.near = 6;
    this.moonLight.shadow.camera.far = 160;
    const shadowExtent = 46;
    this.moonLight.shadow.camera.left = -shadowExtent;
    this.moonLight.shadow.camera.right = shadowExtent;
    this.moonLight.shadow.camera.top = shadowExtent;
    this.moonLight.shadow.camera.bottom = -shadowExtent;
    this.moonLight.shadow.bias = -0.00045;
    this.moonLight.shadow.normalBias = 0.04;
    this.scene.add(this.moonLight);
    this.scene.add(this.moonLight.target);

    // Gentle opposite cool-warm bounce rim light so dark backsides retain sculpted 3D contours
    this.moonRimLight = new THREE.DirectionalLight(0x3a5482, 0.34);
    this.moonRimLight.position.set(42, 22, 48);
    this.scene.add(this.moonRimLight);

    // 7. HDR Post-Processing Pipeline (MSAA RenderTarget -> UnrealBloom -> Sharpen/Vignette -> OutputPass)
    this.buildPostProcessing(width, height);
    this.applyQualityMode();
    this.applyAtmosphereLighting();

    window.addEventListener('resize', this.handleResize);
  }

  private getTargetPixelRatio(): number {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    if (this.qualityMode === 'ultra') {
      return Math.min(dpr, 2.0);
    }
    return Math.min(dpr, 1.25);
  }

  private buildPostProcessing(width: number, height: number): void {
    const pixelRatio = this.getTargetPixelRatio();
    const rtWidth = Math.max(1, Math.floor(width * pixelRatio));
    const rtHeight = Math.max(1, Math.floor(height * pixelRatio));

    const renderTarget = new THREE.WebGLRenderTarget(rtWidth, rtHeight, {
      type: THREE.HalfFloatType,
      samples: this.renderer.capabilities.isWebGL2 ? 4 : 0,
    });

    const composer = new EffectComposer(this.renderer, renderTarget);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(width, height);

    const renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(renderPass);

    // High-threshold selective HDR Bloom: ONLY true emissive lanterns, fireflies, moon, tracers & golden durian bloom!
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.30, // crisp subtle glow strength
      0.46, // soft radius
      1.38  // high HDR threshold -> never blows out lit corn or soil!
    );
    composer.addPass(bloomPass);

    const outputPass = new OutputPass();
    composer.addPass(outputPass);

    const polishPass = new ShaderPass(CinematicPolishShader);
    polishPass.uniforms.uResolution.value.set(rtWidth, rtHeight);
    composer.addPass(polishPass);

    this.composer = composer;
    this.bloomPass = bloomPass;
    this.polishPass = polishPass;
  }

  public getGraphicsQuality(): GraphicsQualityMode {
    return this.qualityMode;
  }

  public setGraphicsQuality(mode: GraphicsQualityMode): GraphicsQualityMode {
    this.qualityMode = mode;
    try {
      window.localStorage.setItem(QUALITY_STORAGE_KEY, mode);
    } catch {
      // Ignore
    }
    this.applyQualityMode();
    return this.qualityMode;
  }

  public toggleGraphicsQuality(): GraphicsQualityMode {
    return this.setGraphicsQuality(this.qualityMode === 'ultra' ? 'standard' : 'ultra');
  }

  private applyQualityMode(): void {
    const isUltra = this.qualityMode === 'ultra';
    const dpr = this.getTargetPixelRatio();
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;

    const shadowSize = isUltra ? 2048 : 1024;
    if (this.moonLight.shadow.mapSize.x !== shadowSize) {
      this.moonLight.shadow.mapSize.set(shadowSize, shadowSize);
      this.moonLight.shadow.map?.dispose();
      this.moonLight.shadow.map = null;
    }

    if (this.bloomPass) {
      this.bloomPass.enabled = isUltra;
    }
    if (this.polishPass) {
      this.polishPass.enabled = isUltra;
      this.polishPass.uniforms.uResolution.value.set(
        Math.max(1, Math.floor(width * dpr)),
        Math.max(1, Math.floor(height * dpr))
      );
    }
    if (this.composer) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(width, height);
    }
  }

  public setBloodMoonMode(active: boolean): void {
    if (this.bloodMoonActive === active) return;
    this.bloodMoonActive = active;
    this.atmosphere.setBloodMoon(active);
    this.applyAtmosphereLighting();
  }

  private applyAtmosphereLighting(): void {
    const bgHex = this.bloodMoonActive ? 0x220710 : 0x091324;
    (this.scene.background as THREE.Color).setHex(bgHex);
    this.fogExp.color.setHex(bgHex);

    if (this.bloodMoonActive) {
      this.hemiLight.color.setHex(0xb8294a);
      this.hemiLight.groundColor.setHex(0x22080e);
      this.hemiLight.intensity = 0.56;
      this.moonLight.color.setHex(0xff6b7a);
      this.moonLight.intensity = 1.05;
      this.moonRimLight.color.setHex(0x881337);
      this.moonRimLight.intensity = 0.3;
    } else {
      this.hemiLight.color.setHex(this.guardVisionBoost ? 0x4d78bd : 0x4168a8);
      this.hemiLight.groundColor.setHex(0x131d18);
      this.hemiLight.intensity = this.guardVisionBoost ? 0.52 : 0.46;
      this.moonLight.color.setHex(0x96beff);
      this.moonLight.intensity = this.guardVisionBoost ? 0.94 : 0.86;
      this.moonRimLight.color.setHex(0x324a73);
      this.moonRimLight.intensity = 0.28;
    }
    this.updateFogDensity();
  }

  private updateFogDensity(): void {
    // Soft moonlit atmospheric perspective — clear within 60-80m, dreamy misty fade on horizon
    const rangeFactor = Math.max(40, this.currentFlashlightRange);
    const baseDensity = rangeFactor >= 70 ? 0.0095 : 0.013;
    this.fogExp.density = this.bloodMoonActive ? baseDensity * 1.12 : baseDensity;
  }

  /**
   * Adjusts atmospheric mist density cleanly to match active role/flashlight vision range.
   */
  public setNightVisibilityRange(flashlightRange: number): void {
    this.currentFlashlightRange = flashlightRange;
    const isGuardMaxVision = flashlightRange >= 70;
    if (this.guardVisionBoost !== isGuardMaxVision) {
      this.guardVisionBoost = isGuardMaxVision;
      this.applyAtmosphereLighting();
    } else {
      this.updateFogDensity();
    }
  }

  /**
   * Keeps the 2048x2048 Moonlight shadow frustum tightly centered on the player (texel-snapped to eliminate shimmer!).
   */
  public updateShadowFocus(focusPoint: THREE.Vector3): void {
    const snap = 0.5;
    const fx = Math.round(focusPoint.x / snap) * snap;
    const fz = Math.round(focusPoint.z / snap) * snap;
    const moonDir = this.atmosphere.getMoonDirection();
    this.moonLight.target.position.set(fx, 0, fz);
    this.moonLight.position.set(
      fx + moonDir.x * 68,
      moonDir.y * 68,
      fz + moonDir.z * 68
    );
    this.moonLight.target.updateMatrixWorld();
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

    // Advance global GPU foliage wind breeze shader time
    WIND_UNIFORMS.uTime.value = this.elapsed;

    for (const cb of this.updateCallbacks) {
      cb(dt, this.elapsed);
    }

    // Update sky dome, moon, stars, clouds & drifting fireflies
    this.atmosphere.update(dt, this.elapsed, this.camera.position);

    const bmTarget = this.bloodMoonActive ? 1 : 0;
    this.bloodMoonBlend += (bmTarget - this.bloodMoonBlend) * Math.min(1, dt * 2.4);
    if (this.polishPass) {
      this.polishPass.uniforms.uBloodMoon.value = this.bloodMoonBlend;
    }

    if (this.qualityMode === 'ultra' && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Update FPS & render telemetry every 250ms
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
    }
  };

  private readonly handleResize = (): void => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    const dpr = this.getTargetPixelRatio();
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setPixelRatio(dpr);
      this.composer.setSize(width, height);
    }
    if (this.polishPass) {
      this.polishPass.uniforms.uResolution.value.set(
        Math.max(1, Math.floor(width * dpr)),
        Math.max(1, Math.floor(height * dpr))
      );
    }
  };

  public dispose(): void {
    this.stop();
    window.removeEventListener('resize', this.handleResize);
    this.atmosphere.dispose();
    this.nightEnvMap?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
