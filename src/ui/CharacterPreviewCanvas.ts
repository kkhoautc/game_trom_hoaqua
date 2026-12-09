import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { ModelLoader, type LoadedCharacterInstance } from '../game/ModelLoader';

export type PreviewAnimMode = 'idle' | 'run' | 'attack';

/**
 * Cinema-grade Studio 3D WebGL Turntable for the Character Select Lobby:
 *  - Retina HiDPI (up to 2x), ACES Filmic Tone Mapping, PCFSoftShadowMap
 *  - PMREM RoomEnvironment Studio IBL + 3-point warm-key / cyan-rim / soft-fill lighting
 *  - Brushed metallic PBR pedestal casting real soft character shadows + glowing gold ring
 */
export class CharacterPreviewCanvas {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly turntable: THREE.Group;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly glowDiscMat: THREE.MeshBasicMaterial;

  private activeInstance: LoadedCharacterInstance | null = null;
  private loadSeq = 0;
  private animMode: PreviewAnimMode = 'idle';
  private rafId: number | null = null;
  private lastTime = 0;
  private elapsed = 0;
  private disposed = false;

  private isDragging = false;
  private lastDragX = 0;
  private userYawOffset = 0;

  constructor(private readonly container: HTMLElement) {
    this.scene = new THREE.Scene();

    const w = Math.max(180, container.clientWidth || 240);
    const h = Math.max(200, container.clientHeight || 260);

    this.camera = new THREE.PerspectiveCamera(32, w / h, 0.1, 30);
    this.camera.position.set(0, 1.35, 4.15);
    this.camera.lookAt(0, 0.9, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.0));
    this.renderer.setSize(w, h, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.className = 'w-full h-full block cursor-grab active:cursor-grabbing';

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    // Studio PMREM IBL Environment so PBR armor, hats, skin & clothing shine with rich specular highlights!
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.65;
    pmrem.dispose();

    // 4-Light AAA Hero Select Studio Rig
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.95);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.15);
    keyLight.position.set(2.8, 5.0, 3.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 14;
    keyLight.shadow.camera.left = -2;
    keyLight.shadow.camera.right = 2;
    keyLight.shadow.camera.top = 2.6;
    keyLight.shadow.camera.bottom = -1.2;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    // Crisp cool cyan-blue back rim light separating silhouette from dark studio backdrop
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.85);
    rimLight.position.set(-3.2, 2.8, -3.4);
    this.scene.add(rimLight);

    // Subtle warm golden uplight bouncing from pedestal ring
    const underLight = new THREE.PointLight(0xfbbf24, 2.4, 4.2, 2.0);
    underLight.position.set(0, 0.25, 0.9);
    this.scene.add(underLight);

    // Brushed Dark-Steel Metallic PBR Pedestal (receives soft character shadow!)
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.96, 1.08, 0.12, 48),
      new THREE.MeshStandardMaterial({
        color: 0x162033,
        metalness: 0.62,
        roughness: 0.34,
      })
    );
    pedestal.position.y = -0.06;
    pedestal.receiveShadow = true;
    this.scene.add(pedestal);

    const trimBevel = new THREE.Mesh(
      new THREE.TorusGeometry(0.97, 0.022, 10, 48),
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        metalness: 0.85,
        roughness: 0.22,
        emissive: 0xd97706,
        emissiveIntensity: 0.45,
      })
    );
    trimBevel.rotation.x = Math.PI / 2;
    trimBevel.position.y = 0.002;
    this.scene.add(trimBevel);

    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.84, 0.94, 48), this.ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.01;
    this.scene.add(ring);

    this.glowDiscMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const innerDisc = new THREE.Mesh(new THREE.CircleGeometry(0.84, 36), this.glowDiscMat);
    innerDisc.rotation.x = -Math.PI / 2;
    innerDisc.position.y = 0.006;
    this.scene.add(innerDisc);

    this.turntable = new THREE.Group();
    this.scene.add(this.turntable);

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);

    this.startLoop();
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    this.isDragging = true;
    this.lastDragX = e.clientX;
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastDragX;
    this.lastDragX = e.clientX;
    this.userYawOffset += dx * 0.014;
  };

  private readonly onPointerUp = (): void => {
    this.isDragging = false;
  };

  public setAnimMode(mode: PreviewAnimMode): void {
    this.animMode = mode;
    if (!this.activeInstance) return;
    if (mode === 'attack') {
      this.activeInstance.animator.playOneShot('attack', 0.65);
    } else if (mode === 'run') {
      this.activeInstance.animator.transitionTo('run', 0.2, 1.0);
    } else {
      this.activeInstance.animator.transitionTo('idle', 0.2, 1.0);
    }
  }

  public async loadModel(
    fileName: string,
    onLoaded?: (ok: boolean) => void
  ): Promise<void> {
    const seq = ++this.loadSeq;
    const inst = await ModelLoader.loadCharacterInstance(fileName, {
      targetHeight: 1.72,
      castShadow: true,
      receiveShadow: true,
      preservePbrMaterials: true,
    });

    if (this.disposed || seq !== this.loadSeq) {
      inst?.dispose();
      return;
    }

    if (this.activeInstance) {
      this.turntable.remove(this.activeInstance.root);
      this.activeInstance.dispose();
      this.activeInstance = null;
    }

    if (inst) {
      this.activeInstance = inst;
      this.turntable.add(inst.root);
      this.setAnimMode(this.animMode);
      onLoaded?.(true);
    } else {
      onLoaded?.(false);
    }
  }

  private startLoop(): void {
    if (this.rafId !== null || this.disposed) return;
    this.lastTime = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this.elapsed += dt;

      const cw = this.container.clientWidth;
      const ch = this.container.clientHeight;
      if (cw > 20 && ch > 20) {
        const size = this.renderer.getSize(new THREE.Vector2());
        if (Math.abs(size.x - cw) > 2 || Math.abs(size.y - ch) > 2) {
          this.renderer.setSize(cw, ch, false);
          this.camera.aspect = cw / ch;
          this.camera.updateProjectionMatrix();
        }
      }

      if (!this.isDragging) {
        this.userYawOffset += dt * 0.55;
      }
      this.turntable.rotation.y = this.userYawOffset;
      this.ringMat.opacity = 0.72 + Math.sin(this.elapsed * 2.8) * 0.16;
      this.glowDiscMat.opacity = 0.11 + Math.sin(this.elapsed * 2.1 + 1.2) * 0.05;

      if (this.activeInstance) {
        const speed = this.animMode === 'run' ? 8.0 : 0;
        this.activeInstance.animator.update(dt, {
          speed,
          isSprinting: this.animMode === 'run',
          isGrounded: true,
        });
      }

      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);

    if (this.activeInstance) {
      this.turntable.remove(this.activeInstance.root);
      this.activeInstance.dispose();
      this.activeInstance = null;
    }
    this.envRT.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
