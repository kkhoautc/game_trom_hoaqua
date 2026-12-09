import * as THREE from 'three';
import { ModelLoader, type LoadedCharacterInstance } from '../game/ModelLoader';

export type PreviewAnimMode = 'idle' | 'run' | 'attack';

/**
 * Dedicated lightweight 3D WebGL preview turntable for the Character Select screen.
 * Automatically stops rendering when unmounted/hidden so in-game FPS stays 70-144+.
 */
export class CharacterPreviewCanvas {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly turntable: THREE.Group;

  private activeInstance: LoadedCharacterInstance | null = null;
  private loadSeq = 0;
  private animMode: PreviewAnimMode = 'idle';
  private rafId: number | null = null;
  private lastTime = 0;
  private disposed = false;

  private isDragging = false;
  private lastDragX = 0;
  private userYawOffset = 0;

  constructor(private readonly container: HTMLElement) {
    this.scene = new THREE.Scene();

    const w = Math.max(180, container.clientWidth || 240);
    const h = Math.max(200, container.clientHeight || 260);

    this.camera = new THREE.PerspectiveCamera(34, w / h, 0.1, 30);
    this.camera.position.set(0, 1.38, 4.15);
    this.camera.lookAt(0, 0.92, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(w, h, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'w-full h-full block cursor-grab active:cursor-grabbing';

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    // Bright studio 3-point lighting so every detail of the character shines clearly!
    const hemi = new THREE.HemisphereLight(0xeef6ff, 0x263147, 1.45);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4dd, 1.75);
    keyLight.position.set(3.2, 5.2, 4.2);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x60a5fa, 0.95);
    rimLight.position.set(-3.5, 3.0, -3.5);
    this.scene.add(rimLight);

    // Pedestal ring under character feet
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 1.05, 0.1, 24),
      new THREE.MeshLambertMaterial({ color: 0x1e293b })
    );
    pedestal.position.y = -0.05;
    this.scene.add(pedestal);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.84, 0.96, 28),
      new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.008;
    this.scene.add(ring);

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
      castShadow: false,
      receiveShadow: false,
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

      // Resize cleanly if CSS layout changed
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
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
