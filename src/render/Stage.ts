import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { clampRgb, labToLinear, oklch } from '../planet/color';
import { biomes, type PlanetMesh } from '../planet/generate';
import { buildIcosphere } from '../planet/icosphere';
import { fbm } from '../planet/noise';
import type { Moon, PlanetTraits } from '../planet/traits';
import { Random } from '../math/random';
import {
  ATMOSPHERE_FRAGMENT,
  ATMOSPHERE_VERTEX,
  CLOUD_FRAGMENT,
  CLOUD_VERTEX,
  RING_FRAGMENT,
  RING_VERTEX,
  STAR_FRAGMENT,
  STAR_VERTEX,
} from './shaders';

/**
 * The 3D scene: the planet with its oceans, clouds, atmosphere, rings and
 * moons, a starfield, and the camera. The planet's growth is animated on
 * the GPU: each vertex rises from the bare "seed" crust when the sentence
 * reaches its moment (the `aBirth` attribute).
 */

const SUN = new THREE.Vector3(4, 1.5, 2.6).normalize();
const SEED_ROCK = new THREE.Color().setRGB(0.075, 0.07, 0.08);

function linearColor(l: number, c: number, h: number): THREE.Color {
  const [r, g, b] = clampRgb(labToLinear(oklch(l, c, h)));
  return new THREE.Color().setRGB(r, g, b);
}

export class WebGLUnavailableError extends Error {
  override name = 'WebGLUnavailableError';
}

export class Stage {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.05, 400);
  private readonly controls: OrbitControls;
  private readonly tiltGroup = new THREE.Group();
  private readonly spinGroup = new THREE.Group();
  private readonly stars: THREE.Points;
  private lastFrame = 0;
  private elapsed = 0;
  private world: {
    planet: THREE.Mesh;
    material: THREE.MeshStandardMaterial;
    ocean: THREE.Mesh;
    oceanMaterial: THREE.MeshStandardMaterial;
    clouds: THREE.Mesh;
    cloudMaterial: THREE.ShaderMaterial;
    atmosphere: THREE.Mesh;
    atmosphereMaterial: THREE.ShaderMaterial;
    rings: THREE.Mesh | null;
    ringMaterial: THREE.ShaderMaterial | null;
    track: THREE.Line;
    moons: Array<{ mesh: THREE.Mesh; spec: Moon; appearAt: number }>;
    traits: PlanetTraits;
  } | null = null;
  private progress = 1;
  private readonly uniforms = { uProgress: { value: 1 }, uFront: { value: new THREE.Color(1, 0.55, 0.2) } };
  private frame = 0;
  private running = false;
  private reducedMotion: boolean;
  showTrack = true;
  private following = false;

  constructor(container: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'stage-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'A 3D view of your planet. Drag to turn it, scroll or pinch to zoom.');
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: false });
    } catch {
      throw new WebGLUnavailableError('WebGL is not available');
    }
    container.prepend(this.canvas);
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color(0x03040a);

    this.camera.position.set(0, 1.1, 6.6);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;
    this.controls.minDistance = 1.7;
    this.controls.maxDistance = 14;
    this.controls.rotateSpeed = 0.6;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.controls.autoRotate = !this.reducedMotion;
    this.controls.autoRotateSpeed = 0.35;

    const sun = new THREE.DirectionalLight(0xfff4e6, 2.6);
    sun.position.copy(SUN).multiplyScalar(10);
    this.scene.add(sun, new THREE.AmbientLight(0x8090b0, 0.07), new THREE.HemisphereLight(0x8fb4ff, 0x1a1020, 0.12));

    this.stars = makeStars();
    this.scene.add(this.stars);
    this.scene.add(this.tiltGroup);
    this.tiltGroup.add(this.spinGroup);

    const resize = (): void => {
      this.resize();
    };
    new ResizeObserver(resize).observe(container);
    resize();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
      else this.start();
    });
    this.start();
  }

  private resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Stand far enough back that the planet (and most of any rings) fits the
    // narrower side of the view, on wide monitors and tall phones alike.
    const halfView = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(6.2, 1.55 / (halfView * Math.min(1, this.camera.aspect)));
    this.camera.position.setLength(distance);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    const loop = (): void => {
      if (!this.running) return;
      this.frame = requestAnimationFrame(loop);
      this.render();
    };
    this.frame = requestAnimationFrame(loop);
  }

  pause(): void {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  /** 0 = bare seed, 1 = fully grown (values a little beyond 1 finish the last growth). */
  setProgress(u: number): void {
    this.progress = u;
  }

  getProgress(): number {
    return this.progress;
  }

  /** Turn the planet to follow the growth (during playback). */
  follow(on: boolean): void {
    this.following = on;
    this.controls.autoRotate = !on && !this.reducedMotion;
  }

  /** Spin angle that brings the voice track at progress u round to face the camera. */
  private frontAngle(u: number): number {
    const track = this.world?.traits.track;
    if (!track || track.length === 0) return this.spinGroup.rotation.y;
    let k = 0;
    while (k < track.length - 1 && track[k + 1]!.u <= u) k++;
    const [x, , z] = track[k]!.dir;
    // rotation.y = θ moves a point at longitude λ (measured from +x towards +z)
    // to λ − θ. Put the front a little towards the sun from the camera.
    const lon = Math.atan2(z, x);
    const camera = Math.atan2(this.camera.position.z, this.camera.position.x);
    return lon - camera + 0.35;
  }

  setAutoRotate(on: boolean): void {
    this.controls.autoRotate = on && !this.reducedMotion;
  }

  private render(): void {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.elapsed += dt;
    const time = this.elapsed;
    this.controls.update(dt);
    (this.stars.material as THREE.ShaderMaterial).uniforms.uTime!.value = time;
    const w = this.world;
    if (w) {
      const u = this.progress;
      this.uniforms.uProgress.value = u;
      if (this.following && u >= 0 && u <= 1) {
        // While it grows, turn the planet so the growing front faces the camera.
        const target = this.frontAngle(u);
        let delta = target - this.spinGroup.rotation.y;
        delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        this.spinGroup.rotation.y += delta * Math.min(1, dt * 3);
      } else if (!this.reducedMotion) this.spinGroup.rotation.y += dt * 0.04;
      const grown = THREE.MathUtils.smoothstep(u, 0.0, 0.25);
      w.oceanMaterial.opacity = 0.86 * THREE.MathUtils.smoothstep(u, 0.0, 0.08);
      w.ocean.visible = u > 0.001;
      w.cloudMaterial.uniforms.uTime!.value = time;
      w.cloudMaterial.uniforms.uOpacity!.value = 0.92 * THREE.MathUtils.smoothstep(u, 0.6, 1.05);
      w.atmosphereMaterial.uniforms.uStrength!.value = w.traits.atmosphere * (0.35 + 0.65 * grown);
      if (w.ringMaterial && w.rings) {
        const r = w.traits.rings!;
        const a = THREE.MathUtils.smoothstep(u, 0.88, 1.08);
        w.ringMaterial.uniforms.uOpacity!.value = r.opacity * a;
        w.rings.visible = a > 0.001;
        w.rings.scale.setScalar(0.85 + 0.15 * a);
      }
      for (const m of w.moons) {
        const a = THREE.MathUtils.smoothstep(u, m.appearAt, m.appearAt + 0.08);
        m.mesh.visible = a > 0.001;
        m.mesh.scale.setScalar(Math.max(0.001, a) * m.spec.radius);
        const angle = m.spec.phase + (this.reducedMotion ? 0 : time * m.spec.speed);
        m.mesh.position.set(
          Math.cos(angle) * m.spec.distance,
          Math.sin(angle) * m.spec.distance * m.spec.inclination,
          Math.sin(angle) * m.spec.distance,
        );
        m.mesh.rotation.y = angle;
      }
      const count = Math.round(w.traits.track.length * Math.min(1, Math.max(0, u)));
      w.track.geometry.setDrawRange(0, count);
      w.track.visible = this.showTrack && u > 0 && u < 1.02;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** Replace the planet. */
  show(mesh: PlanetMesh, traits: PlanetTraits): void {
    this.clear();
    const colours = biomes(traits);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
    geometry.setAttribute('aBirth', new THREE.BufferAttribute(mesh.birth, 1));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geometry.computeBoundingSphere();

    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const front = linearColor(0.75, 0.17, traits.landHue + 180);
    this.uniforms.uFront.value.copy(front);
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uProgress = this.uniforms.uProgress;
      shader.uniforms.uFront = this.uniforms.uFront;
      shader.uniforms.uSeedRock = { value: SEED_ROCK };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aBirth;
          uniform float uProgress;
          uniform vec3 uSeedRock;
          varying float vFront;`,
        )
        .replace(
          '#include <color_vertex>',
          `float grow = smoothstep(aBirth - 0.012, aBirth + 0.085, uProgress);
          float since = uProgress - aBirth;
          vFront = exp(-since * since / 0.0004) * (1.0 - smoothstep(1.0, 1.06, uProgress));
          #include <color_vertex>
          vColor.rgb = mix(uSeedRock, vColor.rgb, grow);`,
        )
        .replace(
          '#include <beginnormal_vertex>',
          `vec3 objectNormal = normalize(mix(normalize(position), normal, grow));
          #ifdef USE_TANGENT
            vec3 objectTangent = vec3(tangent.xyz);
          #endif`,
        )
        .replace('#include <begin_vertex>', 'vec3 transformed = mix(normalize(position) * 1.004, position, grow);');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uFront;\nvarying float vFront;')
        .replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uFront * vFront * 0.6;',
        );
    };
    const planet = new THREE.Mesh(geometry, material);
    planet.name = 'planet';

    const oceanColour = colours.shallow;
    const [or, og, ob] = clampRgb(labToLinear(oceanColour));
    const oceanMaterial = new THREE.MeshStandardMaterial({
      color: new THREE.Color().setRGB(or, og, ob),
      roughness: 0.16,
      metalness: 0.0,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    const ocean = new THREE.Mesh(new THREE.SphereGeometry(1, 192, 96), oceanMaterial);
    ocean.name = 'ocean';
    ocean.renderOrder = 1;

    const cloudMaterial = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERTEX,
      fragmentShader: CLOUD_FRAGMENT,
      uniforms: {
        uCoverage: { value: traits.clouds },
        uOpacity: { value: 0 },
        uTime: { value: 0 },
        uSeed: { value: (traits.seed % 1000) / 10 },
        uSun: { value: SUN },
      },
      transparent: true,
      depthWrite: false,
    });
    const clouds = new THREE.Mesh(new THREE.SphereGeometry(1.028, 128, 64), cloudMaterial);
    clouds.renderOrder = 2;

    const atmosphereMaterial = new THREE.ShaderMaterial({
      vertexShader: ATMOSPHERE_VERTEX,
      fragmentShader: ATMOSPHERE_FRAGMENT,
      uniforms: {
        uColor: { value: linearColor(0.75, 0.13, traits.atmosphereHue) },
        uStrength: { value: traits.atmosphere },
        uSun: { value: SUN },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.14, 96, 48), atmosphereMaterial);
    atmosphere.renderOrder = 3;

    const trackGeometry = new THREE.BufferGeometry();
    trackGeometry.setAttribute('position', new THREE.BufferAttribute(mesh.trackLine, 3));
    const track = new THREE.Line(
      trackGeometry,
      new THREE.LineBasicMaterial({ color: front, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    track.renderOrder = 4;

    this.spinGroup.add(planet, ocean, clouds, track);
    this.scene.add(atmosphere);

    let rings: THREE.Mesh | null = null;
    let ringMaterial: THREE.ShaderMaterial | null = null;
    if (traits.rings) {
      ringMaterial = new THREE.ShaderMaterial({
        vertexShader: RING_VERTEX,
        fragmentShader: RING_FRAGMENT,
        uniforms: {
          uInner: { value: traits.rings.inner },
          uOuter: { value: traits.rings.outer },
          uOpacity: { value: 0 },
          uSeed: { value: (traits.seed % 997) / 7 },
          uColorA: { value: linearColor(0.62, 0.05, traits.landHue + 20) },
          uColorB: { value: linearColor(0.88, 0.04, traits.waterHue) },
          uSun: { value: SUN },
          uPlanetCentre: { value: new THREE.Vector3() },
        },
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      rings = new THREE.Mesh(new THREE.RingGeometry(traits.rings.inner, traits.rings.outer, 192, 1), ringMaterial);
      rings.rotation.x = -Math.PI / 2;
      rings.renderOrder = 5;
      this.tiltGroup.add(rings);
    }

    const moons = traits.moons.map((spec, k) => {
      const moon = new THREE.Mesh(moonGeometry(traits.seed + k * 31), moonMaterial(spec.tone));
      moon.visible = false;
      this.tiltGroup.add(moon);
      return { mesh: moon, spec, appearAt: spec.appearAt };
    });

    this.tiltGroup.rotation.z = THREE.MathUtils.degToRad(traits.tilt);
    this.spinGroup.rotation.y = 0;
    this.world = {
      planet,
      material,
      ocean,
      oceanMaterial,
      clouds,
      cloudMaterial,
      atmosphere,
      atmosphereMaterial,
      rings,
      ringMaterial,
      track,
      moons,
      traits,
    };
  }

  private clear(): void {
    const w = this.world;
    if (!w) return;
    const dispose = (o: THREE.Object3D): void => {
      o.traverse((child) => {
        const m = child as Partial<THREE.Mesh>;
        m.geometry?.dispose();
        const mat = m.material;
        if (Array.isArray(mat))
          mat.forEach((x) => {
            x.dispose();
          });
        else mat?.dispose();
      });
      o.removeFromParent();
    };
    [
      w.planet,
      w.ocean,
      w.clouds,
      w.atmosphere,
      w.track,
      ...(w.rings ? [w.rings] : []),
      ...w.moons.map((m) => m.mesh),
    ].forEach(dispose);
    this.world = null;
  }

  /** A PNG of the current view. */
  snapshot(): Promise<Blob> {
    this.render();
    return new Promise((resolve, reject) => {
      this.canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('snapshot failed'));
      }, 'image/png');
    });
  }

  /**
   * The fully grown planet as a binary glTF (GLB): the terrain with vertex
   * colours and the ocean sphere, in metres-free units (radius 1).
   */
  async exportGlb(mesh: PlanetMesh, traits: PlanetTraits): Promise<ArrayBuffer> {
    const group = new THREE.Group();
    group.name = traits.name;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    const land = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
    land.name = 'terrain';
    const [or, og, ob] = clampRgb(labToLinear(biomes(traits).shallow));
    const ocean = new THREE.Mesh(
      new THREE.SphereGeometry(1, 128, 64),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color().setRGB(or, og, ob),
        roughness: 0.15,
        transparent: true,
        opacity: 0.85,
      }),
    );
    ocean.name = 'ocean';
    group.add(land, ocean);
    const result = await new GLTFExporter().parseAsync(group, { binary: true });
    geometry.dispose();
    return result as ArrayBuffer;
  }
}

function makeStars(): THREE.Points {
  const r = new Random(0x57a25);
  const count = 3200;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const twinkle = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const z = r.next() * 2 - 1;
    const a = r.next() * Math.PI * 2;
    const s = Math.sqrt(1 - z * z);
    const d = 120 + r.next() * 60;
    positions[i * 3] = Math.cos(a) * s * d;
    positions[i * 3 + 1] = z * d;
    positions[i * 3 + 2] = Math.sin(a) * s * d;
    sizes[i] = 0.6 + r.next() ** 6 * 3.4;
    twinkle[i] = r.next();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  g.setAttribute('aTwinkle', new THREE.BufferAttribute(twinkle, 1));
  const m = new THREE.ShaderMaterial({
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    uniforms: { uTime: { value: 0 }, uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) } },
    transparent: true,
    depthWrite: false,
  });
  return new THREE.Points(g, m);
}

function moonGeometry(seed: number): THREE.BufferGeometry {
  const s = buildIcosphere(4);
  const positions = new Float32Array(s.positions.length);
  for (let i = 0; i < s.positions.length; i += 3) {
    const x = s.positions[i]!;
    const y = s.positions[i + 1]!;
    const z = s.positions[i + 2]!;
    const craters = Math.abs(fbm(seed, x * 3, y * 3, z * 3, 4));
    const r = 1 + 0.06 * fbm(seed + 1, x * 1.5, y * 1.5, z * 1.5, 3) - 0.05 * Math.max(0, 0.18 - craters) * 4;
    positions[i] = x * r;
    positions[i + 1] = y * r;
    positions[i + 2] = z * r;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setIndex(new THREE.BufferAttribute(s.indices, 1));
  g.computeVertexNormals();
  return g;
}

function moonMaterial(tone: number): THREE.MeshStandardMaterial {
  const t = tone * tone * 0.6;
  return new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(t, t * 0.97, t * 0.94), roughness: 1 });
}
