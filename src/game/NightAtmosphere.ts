import * as THREE from 'three';
import { PBRTextures } from './PBRTextures';

/**
 * Cinema-grade living Night Atmosphere:
 *  - High-res smooth GLSL midnight-indigo Sky Dome with twinkling stars & rotated-fBm wispy moonlit clouds
 *  - Luminous Full Moon disc + atmospheric corona placed visibly above the treeline (shifts to Crimson Blood Moon!)
 *  - Serene multi-layered distant rolling highland hills + soft misty treeline horizon
 *  - 340 softly pulsing drifting golden-emerald fireflies catching selective UnrealBloom
 *  - Procedural Night-Sky PMREM IBL Environment Map for realistic moonlight material reflections
 */
export class NightAtmosphere {
  public readonly group = new THREE.Group();

  private readonly skyMesh: THREE.Mesh;
  private readonly skyUniforms: {
    uTime: { value: number };
    uBloodMoon: { value: number };
    uMoonDir: { value: THREE.Vector3 };
  };

  private readonly moonGroup = new THREE.Group();
  private readonly moonDiscMat: THREE.SpriteMaterial;
  private readonly moonHaloMat: THREE.SpriteMaterial;

  private readonly horizonRingMesh: THREE.Mesh;
  private readonly horizonMat: THREE.ShaderMaterial;

  private readonly firefliesPoints: THREE.Points;
  private readonly fireflyUniforms: {
    uTime: { value: number };
    uBloodMoon: { value: number };
  };

  // Framed gracefully above the northern treeline so players regularly glimpse the glowing Full Moon!
  private readonly moonDirection = new THREE.Vector3(-0.36, 0.31, -0.88).normalize();
  private bloodMoonTarget = 0;
  private bloodMoonCurrent = 0;

  constructor(private readonly scene: THREE.Scene) {
    this.group.name = 'NightAtmosphere';

    // 1. High-Res Smooth GLSL Night Sky Dome (stays centered on camera!)
    this.skyUniforms = {
      uTime: { value: 0 },
      uBloodMoon: { value: 0 },
      uMoonDir: { value: this.moonDirection.clone() },
    };

    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uBloodMoon;
        uniform vec3 uMoonDir;
        varying vec3 vWorldDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.23);
          return fract(p.x * p.y);
        }

        // Smooth C2 quintic value noise (zero blocky interpolation artifacts!)
        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
          float a = hash21(i);
          float b = hash21(i + vec2(1.0, 0.0));
          float c = hash21(i + vec2(0.0, 1.0));
          float d = hash21(i + vec2(1.0, 1.0));
          return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
        }

        // Rotated-octave fBm eliminates all axis-aligned square patterns in clouds!
        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 5; i++) {
            v += a * noise2(p);
            p = rot * p * 2.02 + vec2(13.7, 9.2);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, 0.0, 1.0);

          // Rich deep midnight indigo zenith -> atmospheric moonlit twilight horizon
          vec3 normalZenith = vec3(0.010, 0.022, 0.058);
          vec3 normalMid = vec3(0.028, 0.056, 0.122);
          vec3 normalHorizon = vec3(0.054, 0.098, 0.175);

          vec3 bloodZenith = vec3(0.075, 0.010, 0.026);
          vec3 bloodMid = vec3(0.19, 0.024, 0.052);
          vec3 bloodHorizon = vec3(0.30, 0.052, 0.078);

          vec3 zenith = mix(normalZenith, bloodZenith, uBloodMoon);
          vec3 mid = mix(normalMid, bloodMid, uBloodMoon);
          vec3 horizon = mix(normalHorizon, bloodHorizon, uBloodMoon);

          vec3 col = mix(horizon, mid, smoothstep(0.0, 0.28, h));
          col = mix(col, zenith, smoothstep(0.20, 0.82, h));

          // Soft Mie-like atmospheric scattering halo around the Full Moon
          float moonDot = max(dot(dir, normalize(uMoonDir)), 0.0);
          vec3 moonGlowCol = mix(vec3(0.36, 0.58, 0.94), vec3(0.95, 0.20, 0.22), uBloodMoon);
          col += moonGlowCol * (pow(moonDot, 12.0) * 0.30 + pow(moonDot, 72.0) * 0.42);

          // Organic wispy drifting clouds (smooth curved dome projection)
          if (dir.y > 0.02) {
            vec2 cloudUv = dir.xz / (dir.y + 0.35) * 1.25;
            float c1 = fbm(cloudUv + vec2(uTime * 0.009, uTime * 0.004));
            float c2 = fbm(cloudUv * 1.9 - vec2(uTime * 0.014, -uTime * 0.006));
            float cloudMask = smoothstep(0.50, 0.82, c1 * 0.72 + c2 * 0.35) * smoothstep(0.03, 0.28, dir.y);
            vec3 cloudShade = mix(vec3(0.075, 0.125, 0.22), vec3(0.28, 0.055, 0.085), uBloodMoon);
            vec3 cloudRim = mix(vec3(0.45, 0.65, 0.95), vec3(0.98, 0.32, 0.28), uBloodMoon);
            vec3 cloudCol = mix(cloudShade, cloudRim, pow(moonDot, 4.0) * 0.8);
            col = mix(col, cloudCol, cloudMask * 0.45);

            // Crisp multi-scale twinkling starfield
            vec2 starUv = dir.xz / (dir.y + 0.18) * 155.0;
            vec2 starCell = floor(starUv);
            float starRand = hash21(starCell);
            if (starRand > 0.986) {
              vec2 jitter = vec2(hash21(starCell + 19.3), hash21(starCell + 47.1)) * 0.5 - 0.25;
              vec2 localUv = fract(starUv) - 0.5 - jitter;
              float dist = length(localUv);
              float twinkle = 0.58 + 0.42 * sin(uTime * (2.0 + starRand * 5.0) + starRand * 110.0);
              float starBright = smoothstep(0.22, 0.02, dist) * twinkle * smoothstep(0.06, 0.32, dir.y) * (1.0 - cloudMask * 0.82);
              vec3 starTint = mix(vec3(0.84, 0.92, 1.0), vec3(1.0, 0.88, 0.72), fract(starRand * 73.0));
              col += starTint * starBright * 1.35;
            }
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(230, 64, 32), skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -100;
    this.group.add(this.skyMesh);

    // 2. Luminous Full Moon Disc + Soft Atmospheric Halo
    const moonPos = this.moonDirection.clone().multiplyScalar(195);
    this.moonGroup.position.copy(moonPos);

    this.moonHaloMat = new THREE.SpriteMaterial({
      map: PBRTextures.getSoftGlowTexture(),
      color: 0x8cc0ff,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const moonHalo = new THREE.Sprite(this.moonHaloMat);
    moonHalo.scale.set(52, 52, 1);
    moonHalo.raycast = () => {};
    this.moonGroup.add(moonHalo);

    this.moonDiscMat = new THREE.SpriteMaterial({
      map: PBRTextures.getMoonTexture(),
      color: 0xfff8e8,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
      fog: false,
    });
    const moonDisc = new THREE.Sprite(this.moonDiscMat);
    moonDisc.scale.set(22, 22, 1);
    moonDisc.raycast = () => {};
    this.moonGroup.add(moonDisc);
    this.group.add(this.moonGroup);

    // 3. Serene Multi-Layered Rolling Highland Hills & Low Forest Silhouette Horizon (zero sawtooth spikes!)
    this.horizonMat = new THREE.ShaderMaterial({
      uniforms: {
        uBloodMoon: this.skyUniforms.uBloodMoon,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uBloodMoon;
        varying vec2 vUv;

        void main() {
          float a = vUv.x * 6.2831853;

          // Far misty rolling mountain range (gentle natural hills)
          float farHills =
            0.22 +
            0.095 * sin(a * 3.0 + 0.4) +
            0.055 * sin(a * 7.0 - 1.2) +
            0.025 * cos(a * 13.0 + 2.1);

          // Nearer low dark woodland canopy silhouette
          float nearTrees =
            0.125 +
            0.035 * sin(a * 5.0 + 2.3) +
            0.022 * sin(a * 17.0) +
            0.014 * sin(a * 41.0 + sin(a * 11.0)) +
            0.008 * cos(a * 79.0);

          float y = vUv.y;
          if (y > max(farHills, nearTrees) + 0.015) discard;

          float farMask = smoothstep(farHills + 0.012, farHills - 0.012, y);
          float nearMask = smoothstep(nearTrees + 0.008, nearTrees - 0.008, y);

          vec3 farNormal = mix(vec3(0.056, 0.098, 0.172), vec3(0.036, 0.068, 0.125), smoothstep(0.0, 0.35, y));
          vec3 nearNormal = mix(vec3(0.042, 0.072, 0.118), vec3(0.018, 0.036, 0.058), smoothstep(0.0, 0.22, y));

          vec3 farBlood = mix(vec3(0.28, 0.048, 0.072), vec3(0.15, 0.025, 0.042), smoothstep(0.0, 0.35, y));
          vec3 nearBlood = mix(vec3(0.14, 0.022, 0.036), vec3(0.065, 0.012, 0.022), smoothstep(0.0, 0.22, y));

          vec3 farCol = mix(farNormal, farBlood, uBloodMoon);
          vec3 nearCol = mix(nearNormal, nearBlood, uBloodMoon);

          vec3 col = mix(farCol, nearCol, nearMask);
          float alpha = max(farMask * 0.85, nearMask * 0.96);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const horizonGeo = new THREE.CylinderGeometry(124, 124, 42, 128, 1, true);
    horizonGeo.translate(0, 14, 0);
    this.horizonRingMesh = new THREE.Mesh(horizonGeo, this.horizonMat);
    this.horizonRingMesh.frustumCulled = false;
    this.group.add(this.horizonRingMesh);

    // 4. Drifting Golden-Emerald Fireflies hovering softly above the 4x4 farm fields!
    const fireflyCount = 340;
    const positions = new Float32Array(fireflyCount * 3);
    const phases = new Float32Array(fireflyCount);
    const sizes = new Float32Array(fireflyCount);
    const tints = new Float32Array(fireflyCount);

    for (let i = 0; i < fireflyCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 150;
      positions[i * 3 + 1] = 0.75 + Math.random() * 4.4;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 150;
      phases[i] = Math.random() * Math.PI * 2;
      sizes[i] = 10 + Math.random() * 14;
      tints[i] = Math.random();
    }

    const ffGeo = new THREE.BufferGeometry();
    ffGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    ffGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    ffGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    ffGeo.setAttribute('aTint', new THREE.BufferAttribute(tints, 1));

    this.fireflyUniforms = {
      uTime: { value: 0 },
      uBloodMoon: this.skyUniforms.uBloodMoon,
    };

    const ffMat = new THREE.ShaderMaterial({
      uniforms: this.fireflyUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float aPhase;
        attribute float aSize;
        attribute float aTint;
        uniform float uTime;
        varying float vPulse;
        varying float vTint;
        varying float vDistFade;

        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.55 + aPhase) * 1.15;
          p.y += sin(uTime * 0.9 + aPhase * 1.7) * 0.42;
          p.z += cos(uTime * 0.48 + aPhase * 1.3) * 1.15;

          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          float dist = -mvPos.z;
          vDistFade = smoothstep(82.0, 18.0, dist) * smoothstep(1.2, 4.0, dist);
          vPulse = 0.25 + 0.75 * pow(0.5 + 0.5 * sin(uTime * 2.1 + aPhase * 3.1), 2.2);
          vTint = aTint;

          gl_PointSize = clamp(aSize * (28.0 / max(dist, 2.0)), 2.0, 22.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uBloodMoon;
        varying float vPulse;
        varying float vTint;
        varying float vDistFade;

        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float r = length(uv) * 2.0;
          if (r > 1.0) discard;
          float glow = pow(1.0 - r, 2.4);

          vec3 warmGold = vec3(1.85, 1.55, 0.52);
          vec3 limeGlow = vec3(0.95, 1.85, 0.65);
          vec3 bloodEmber = vec3(2.0, 0.42, 0.25);

          vec3 normalCol = mix(warmGold, limeGlow, vTint);
          vec3 col = mix(normalCol, bloodEmber, uBloodMoon);
          gl_FragColor = vec4(col * vPulse, glow * vPulse * vDistFade * 0.9);
        }
      `,
    });

    this.firefliesPoints = new THREE.Points(ffGeo, ffMat);
    this.firefliesPoints.frustumCulled = false;
    this.group.add(this.firefliesPoints);

    this.scene.add(this.group);
  }

  public getMoonDirection(): THREE.Vector3 {
    return this.moonDirection;
  }

  public setBloodMoon(active: boolean): void {
    this.bloodMoonTarget = active ? 1 : 0;
  }

  public update(dt: number, elapsed: number, cameraPos: THREE.Vector3): void {
    this.bloodMoonCurrent += (this.bloodMoonTarget - this.bloodMoonCurrent) * Math.min(1, dt * 2.4);

    this.skyUniforms.uTime.value = elapsed;
    this.skyUniforms.uBloodMoon.value = this.bloodMoonCurrent;
    this.fireflyUniforms.uTime.value = elapsed;

    this.skyMesh.position.copy(cameraPos);
    this.moonGroup.position
      .copy(cameraPos)
      .addScaledVector(this.moonDirection, 195);

    const bm = this.bloodMoonCurrent;
    this.moonDiscMat.color.setRGB(1.0, 0.97 - bm * 0.72, 0.9 - bm * 0.76);
    this.moonHaloMat.color.setRGB(0.55 + bm * 0.45, 0.75 - bm * 0.62, 1.0 - bm * 0.85);
    this.moonHaloMat.opacity = 0.54 + Math.sin(elapsed * 1.4) * 0.05 + bm * 0.2;
  }

  /**
   * Generates a real procedural Night-Sky IBL Cube Environment Map via PMREMGenerator
   * so all PBR materials (weapons, foliage, GLTF characters, timber) gain subtle realistic moonlight reflections.
   */
  public static buildNightEnvironmentMap(renderer: THREE.WebGLRenderer): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();

    const domeGeo = new THREE.SphereGeometry(20, 24, 16);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          float y = vDir.y;
          vec3 ground = vec3(0.05, 0.08, 0.06);
          vec3 horizon = vec3(0.18, 0.28, 0.46);
          vec3 zenith = vec3(0.08, 0.14, 0.30);
          vec3 col = y < 0.0
            ? mix(horizon, ground, smoothstep(0.0, -0.5, y))
            : mix(horizon, zenith, smoothstep(0.0, 0.75, y));

          vec3 mDir = normalize(vec3(-0.36, 0.31, -0.88));
          float m = max(dot(vDir, mDir), 0.0);
          col += vec3(1.1, 1.4, 1.9) * pow(m, 16.0);

          vec3 warmDir = normalize(vec3(0.6, 0.12, 0.5));
          col += vec3(0.38, 0.24, 0.10) * pow(max(dot(vDir, warmDir), 0.0), 6.0);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(domeGeo, domeMat));

    const envRT = pmrem.fromScene(envScene, 0.04);
    domeGeo.dispose();
    domeMat.dispose();
    pmrem.dispose();
    return envRT.texture;
  }

  public dispose(): void {
    this.scene.remove(this.group);
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.horizonRingMesh.geometry.dispose();
    this.horizonMat.dispose();
    this.firefliesPoints.geometry.dispose();
    (this.firefliesPoints.material as THREE.Material).dispose();
    this.moonDiscMat.dispose();
    this.moonHaloMat.dispose();
  }
}
