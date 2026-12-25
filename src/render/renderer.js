// Three.js presentation layer. Reads simulation state from Game each frame and
// renders it. The simulation never imports three — this layer is a pure consumer,
// so the same Game runs headless in Node for benchmarks/tests.
//
// Rendering optimizations (measured in PERFORMANCE_LOG.md):
//  - terrain indices run through meshoptimizer optimizeVertexCache (post-transform cache)
//  - vegetation/props/buildings via InstancedMesh (1 draw call per type)
//  - region is rebuilt on travel; only the active region exists in the scene
//  - quality presets drive pixel ratio, shadow size/distance, fog distance, particle cap
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { optimizeVertexCache, computeACMR } from '../../vendor/meshopt.js';
import { Terrain } from '../game/terrain.js';
import { REGIONS } from '../game/world.js';
import { RNG } from '../core/rng.js';
import { clamp, lerp, angleDiff } from '../core/mathx.js';
import { buildHeroMesh, buildEnemyMesh, buildNPCMesh, buildShardMesh, poseHero, animateEnemyRig } from './characters.js';

const std = (c, r = 0.85, m = 0, x = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, envMapIntensity: 0.45, ...x });
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();

function facadeTexture({ w = 128, h = 256, cols = 6, rows = 14, litProb = 0.5, lit = '#ffb46b', bg = '#3a3d47', frame = '#26282f' }) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  const cw = w / cols, ch = h / rows;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    g.fillStyle = frame; g.fillRect(x * cw + 2, y * ch + 3, cw - 4, ch - 6);
    if (Math.random() < litProb) { g.fillStyle = lit; g.fillRect(x * cw + 4, y * ch + 5, cw - 8, ch - 10); }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
function plazaTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#6b6f7f'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#4c4f5e'; g.lineWidth = 3;
  for (let r = 24; r < 200; r += 26) { g.beginPath(); g.arc(128, 128, r, 0, Math.PI * 2); g.stroke(); }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    g.beginPath(); g.moveTo(128 + Math.cos(a) * 24, 128 + Math.sin(a) * 24);
    g.lineTo(128 + Math.cos(a) * 200, 128 + Math.sin(a) * 200); g.stroke();
  }
  g.strokeStyle = '#d4af37'; g.lineWidth = 4;
  g.beginPath(); g.arc(128, 128, 112, 0, Math.PI * 2); g.stroke();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}
function softTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

// ---------------------------------------------------------------- particles
class ParticleSystem {
  constructor(scene, cap = 2000) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    this.grav = new Float32Array(cap);
    this.drag = new Float32Array(cap);
    this.alive = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo = geo;
    this.mat = new THREE.PointsMaterial({ size: 0.55, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    scene.add(this.points);
    this._tmpC = new THREE.Color();
  }
  setCapacity(n) {
    n = clamp(n, 128, 6000);
    if (n === this.cap) return;
    this.cap = n;
    this.alive = Math.min(this.alive, n);
    this.pos = new Float32Array(n * 3); this.col = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3); this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n); this.grav = new Float32Array(n); this.drag = new Float32Array(n);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo.setDrawRange(0, this.alive);
  }
  spawn(x, y, z, vx, vy, vz, life, r, g, b, grav = 0, drag = 0) {
    if (this.alive >= this.cap) return;
    const i = this.alive++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b;
    this.life[i] = life; this.maxLife[i] = life; this.grav[i] = grav; this.drag[i] = drag;
  }
  burst(p, hex, count, speed, life, grav = -4, up = 2) {
    this._tmpC.set(hex);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, b = Math.random() * Math.PI - Math.PI / 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.spawn(p.x, p.y + 0.4, p.z, Math.cos(a) * Math.cos(b) * s, Math.abs(Math.sin(b)) * s * 0.6 + up * Math.random(), Math.sin(a) * Math.cos(b) * s,
        life * (0.5 + Math.random() * 0.8), this._tmpC.r, this._tmpC.g, this._tmpC.b, grav, 1.2);
    }
  }
  update(dt) {
    let i = 0;
    while (i < this.alive) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        const l = --this.alive;
        for (let k = 0; k < 3; k++) {
          this.pos[i * 3 + k] = this.pos[l * 3 + k];
          this.vel[i * 3 + k] = this.vel[l * 3 + k];
          this.col[i * 3 + k] = this.col[l * 3 + k];
        }
        this.life[i] = this.life[l]; this.maxLife[i] = this.maxLife[l]; this.grav[i] = this.grav[l]; this.drag[i] = this.drag[l];
        continue;
      }
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= d; this.vel[i * 3 + 2] *= d;
      this.vel[i * 3 + 1] += this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const fade = clamp(this.life[i] / this.maxLife[i], 0, 1);
      const l = i * 3;
      // fade toward black (additive blending → fade out)
      this.col[l] *= (0.96); this.col[l + 1] *= 0.96; this.col[l + 2] *= 0.96;
      void fade;
      i++;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.setDrawRange(0, this.alive);
  }
}

// ---------------------------------------------------------------- renderer
export class Renderer {
  constructor(canvas, game, settings) {
    this.canvas = canvas;
    this.game = game;
    this.settings = settings || {};
    this.regionId = game.regionId;
    this.previewMode = false;
    this._camInit = false; this._camYawS = 0; this._camPitchS = 0;
    this._camTgtS = new THREE.Vector3(); this._camSnapped = false;
    this._snap = true;
    this._time = 0;
    this.flash = 0;
    this.burstT = 0;
    this.meshoptStats = {};
    this.enemyMeshes = new Map();   // id -> { rig, bar, fg, phase, lastPos, deathT }
    this.npcMeshes = new Map();
    this.floaters = [];
    this.lavaMats = [];
    this.smokePoints = [];
    this._ambAcc = 0;
    this._silActive = false;
    this._prevFacing = game.hero.facing;

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    // image-based lighting: without an environment map, high-metalness materials
    // (Thor's steel/gold) render near-black. RoomEnvironment via PMREM fixes that.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(this.renderer), 0.04).texture;
    pmrem.dispose();
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.3, 7000);
    this.camera.position.set(0, 8, 30);

    // sky dome
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x2a3b66) }, botColor: { value: new THREE.Color(0x8fa3cc) },
        time: { value: 0 }, aurora: { value: 0.6 }, auroraColor: { value: new THREE.Color(0x4db8ff) },
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `
        uniform vec3 topColor, botColor, auroraColor; uniform float time, aurora;
        varying vec3 vDir;
        void main(){
          float h = clamp(vDir.y, -1.0, 1.0);
          vec3 col = mix(botColor, topColor, pow(max(h, 0.0), 0.62));
          col = mix(col, botColor * 0.55, smoothstep(0.0, -0.35, h));
          float band = smoothstep(0.10, 0.34, h) * smoothstep(0.78, 0.42, h);
          float wave = 0.5 + 0.5 * sin(vDir.x * 7.0 + time * 0.25 + sin(vDir.z * 5.0 - time * 0.18) * 2.2);
          float wave2 = 0.5 + 0.5 * sin(vDir.z * 11.0 - time * 0.4 + vDir.x * 3.0);
          col += auroraColor * band * (wave * 0.7 + wave2 * 0.3) * aurora * smoothstep(-0.02, 0.22, h);
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(3200, 24, 16), this.skyMat);
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);

    // lights
    this.hemi = new THREE.HemisphereLight(0xbdd3ff, 0x3a3550, 1.0);
    this.scene.add(this.hemi);
    this.sunDir = new THREE.Vector3(-0.45, 0.8, -0.35).normalize();
    this.sun = new THREE.DirectionalLight(0xfff2dd, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 10; this.sun.shadow.camera.far = 700;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sun); this.scene.add(this.sun.target);

    // clouds
    this.cloudTex = softTexture();
    this.clouds = [];
    const cloudMat = new THREE.SpriteMaterial({ map: this.cloudTex, color: 0xdfe8ff, transparent: true, opacity: 0.4, depthWrite: false });
    this.cloudMat = cloudMat;
    for (let i = 0; i < 16; i++) {
      const s = new THREE.Sprite(cloudMat);
      const sc = 260 + Math.random() * 380;
      s.scale.set(sc, sc * 0.32, 1);
      s.position.set((Math.random() - 0.5) * 2200, 170 + Math.random() * 140, (Math.random() - 0.5) * 2200);
      this.clouds.push(s); this.scene.add(s);
    }

    this.particles = new ParticleSystem(this.scene, this.settings.maxParticles || 2000);
    this.softTex = this.cloudTex;

    // fx pools: rings, lightning, ghosts
    this.rings = [];
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.visible = false; m.renderOrder = 8;
      this.scene.add(m);
      this.rings.push({ mesh: m, t: 0, life: 0, maxR: 8 });
    }
    this.bolts = [];
    for (let i = 0; i < 6; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(14 * 3), 3));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xcfe9ff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      line.frustumCulled = false; line.visible = false; line.renderOrder = 11;
      this.scene.add(line);
      this.bolts.push({ line, t: 0, life: 0 });
    }
    this.ghosts = [];
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Group();
      const gm = new THREE.MeshBasicMaterial({ color: 0x5aa9ff, transparent: true, opacity: 0 });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.9, 4, 10), gm); body.position.y = 1.0; g.add(body);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), gm); head.position.y = 1.78; g.add(head);
      g.visible = false; this.scene.add(g);
      this.ghosts.push({ group: g, mat: gm, t: 0, life: 0 });
    }

    // hero
    this.heroRig = buildHeroMesh(game.heroId);
    this.scene.add(this.heroRig.group);
    this._silMats = {
      black: new THREE.MeshBasicMaterial({ color: 0x050508 }),
      white: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      hero: new THREE.MeshBasicMaterial({ color: 0x5aa9ff }),
    };

    this.shardRig = buildShardMesh();
    this.shardRig.group.visible = false;
    this.scene.add(this.shardRig.group);

    this.regionGroup = null;
    this._disposables = [];
    this.buildRegion(game.regionId);
    this.applyPreset(this.settings);

    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    this.resize();

    this._busHandlers = [];
    this._bindGame(game);
    this.camSm = new THREE.Vector3(0, 10, 40);
  }

  _bindGame(game) {
    const on = (type, fn) => { game.bus.on(type, fn); this._busHandlers.push([game.bus, type, fn]); };
    on('world:region-changed', ({ regionId }) => {
      if (regionId !== this.regionId) { this.buildRegion(regionId); this._snap = true; }
    });
    on('enemy:death', ({ position, type }) => {
      const col = type === 'astral_colossus' ? 0xb9a3ff : type === 'crimson_furnace_beast' ? 0xff8c3a : 0x9fd0ff;
      this.particles.burst(position, col, type === 'astral_colossus' ? 120 : 36, 11, 1.1, -5);
    });
    on('fx:vfx', ({ type, center }) => {
      if (type === 'spark') this.particles.burst(center, 0x9fd0ff, 8, 7, 0.4, -3);
      else if (type === 'thunder_impact') { this.particles.burst(center, 0xbfe3ff, 26, 12, 0.7, -4); this.flash = Math.max(this.flash, 0.5); }
      else if (type === 'tempest') this.particles.burst(center, 0x8fc9ff, 90, 20, 1.2, -2);
      else if (type === 'levelup') this.particles.burst(center, 0xffd166, 50, 8, 1.4, 3);
    });
  }

  // Swap the simulation instance (hero-select preview → real run). Caller must
  // then call buildRegion() + setHero() for the new game's region/hero.
  setGame(game) {
    for (const [bus, type, fn] of this._busHandlers) bus.off(type, fn);
    this._busHandlers = [];
    this.game = game;
    this._bindGame(game);
    this._prevFacing = game.hero.facing;
    this._silActive = false;
    this._snap = true;
  }

  snapCamera() { this._snap = true; }
  setPreviewMode(on) { this.previewMode = on; this.camSm.set(0, 0, 0); }

  setHero(heroId) {
    // dispose previous hero materials (geometries are cached/shared; cape geo is marked own)
    this.heroRig.group.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry?.userData.own) o.geometry.dispose();
        if (o.material) o.material.dispose?.();
      }
    });
    this.scene.remove(this.heroRig.group);
    this.heroRig = buildHeroMesh(heroId);
    this._silActive = false;
    this.scene.add(this.heroRig.group);
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  applyPreset(s) {
    if (!s) return;
    this.settings = s;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(Math.max(0.5, dpr * (s.resolutionScale || 1)));
    // shadows
    const q = s.shadowQuality ?? 2;
    this.sun.castShadow = q > 0;
    const sizes = [512, 512, 1024, 2048, 2048];
    const sz = sizes[q] || 1024;
    if (this.sun.shadow.mapSize.x !== sz) {
      this.sun.shadow.mapSize.set(sz, sz);
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    const ext = clamp(s.shadowDistance || 220, 60, 500);
    const c = this.sun.shadow.camera;
    c.left = -ext; c.right = ext; c.top = ext; c.bottom = -ext; c.updateProjectionMatrix();
    if (this.scene.fog) this.scene.fog.far = s.viewDistance || 1100;
    if (s.maxParticles) this.particles.setCapacity(s.maxParticles);
    this.resize();
  }

  // ---------------------------------------------------------------- region build
  buildRegion(regionId) {
    const game = this.game;
    const R = REGIONS[regionId] || REGIONS.thunderlands;
    const T = game.terrain && game.terrain.regionId === regionId ? game.terrain : new Terrain(regionId);
    this.regionId = regionId;
    this.terrain = T;

    if (this.regionGroup) {
      this.scene.remove(this.regionGroup);
      for (const d of this._disposables) d.dispose?.();
      this._disposables = [];
    }
    // clear dynamic entity meshes (region respawn)
    for (const [, e] of this.enemyMeshes) this._disposeRig(e.rig);
    for (const [, e] of this.npcMeshes) this._disposeRig(e.rig);
    this.enemyMeshes.clear(); this.npcMeshes.clear();
    this.floaters = []; this.lavaMats = []; this.smokePoints = [];
    this.portalMat = null;

    const g = new THREE.Group();
    this.regionGroup = g;
    this.scene.add(g);

    // palette
    const palettes = {
      thunderlands: { low: 0x47426b, mid: 0x5d5a7e, high: 0xa8b2c8, rock: 0x363b4f, sky: 0x2a3b66, bot: 0x93a7cf, fog: 0x4b5b84, aurora: 0.65, acc: 0x5aa9ff },
      savage_expanse: { low: 0x2e4423, mid: 0x486b34, high: 0x93a873, rock: 0x5c5648, sky: 0x5d7d4a, bot: 0xbcd3a4, fog: 0x6f8a5a, aurora: 0.12, acc: 0x7fcf6a },
      crimson_wastes: { low: 0x4a1f16, mid: 0x6e2b1c, high: 0x93503a, rock: 0x2c1813, sky: 0x5a2418, bot: 0xc47a55, fog: 0x6b2a1c, aurora: 0.1, acc: 0xff7043 },
      neon_convergence: { low: 0x17172c, mid: 0x22223e, high: 0x34345c, rock: 0x10101e, sky: 0x0d0d2a, bot: 0x35356b, fog: 0x221a44, aurora: 0.35, acc: 0x66f0ff },
      hollow_reach: { low: 0x251d3a, mid: 0x382c56, high: 0x63548f, rock: 0x1a1428, sky: 0x2a2240, bot: 0x6a5a9e, fog: 0x332a52, aurora: 0.85, acc: 0xb9a3ff },
      convergence: { low: 0x37305c, mid: 0x4d4470, high: 0x978fc0, rock: 0x2a2444, sky: 0x3a2a55, bot: 0x9a86c9, fog: 0x453463, aurora: 0.75, acc: 0xe7d6ff },
    };
    const P = palettes[regionId] || palettes.thunderlands;

    // --- terrain mesh with vertex colors + meshopt-optimized indices
    const size = T.size;
    const RES = 150;
    const tgeo = new THREE.PlaneGeometry(size, size, RES, RES);
    tgeo.rotateX(-Math.PI / 2);
    const pos = tgeo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cLow = new THREE.Color(P.low), cMid = new THREE.Color(P.mid), cHigh = new THREE.Color(P.high), cRock = new THREE.Color(P.rock), tmpC = new THREE.Color();
    const base = T.profile.base, amp = T.profile.amp;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = T.height(x, z);
      pos.setY(i, h);
      const t = clamp((h - base) / Math.max(1, amp), 0, 1);
      if (t < 0.55) tmpC.copy(cLow).lerp(cMid, t / 0.55); else tmpC.copy(cMid).lerp(cHigh, (t - 0.55) / 0.45);
      const sl = T.slope(x, z);
      const rockF = clamp((sl - 0.55) / 0.9, 0, 1);
      tmpC.lerp(cRock, rockF);
      const detail = 0.9 + 0.2 * ((Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1 + 1) % 1;
      colors[i * 3] = tmpC.r * detail; colors[i * 3 + 1] = tmpC.g * detail; colors[i * 3 + 2] = tmpC.b * detail;
    }
    tgeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (tgeo.index) {
      const idx = tgeo.index.array;
      const before = computeACMR(idx, pos.count).acmr;
      const opt = optimizeVertexCache(new Uint32Array(idx), pos.count);
      const after = computeACMR(opt, pos.count).acmr;
      // measured adoption guard: keep whichever ordering actually caches better
      if (after <= before) tgeo.setIndex(new THREE.BufferAttribute(opt, 1));
      this.meshoptStats[regionId] = { triangles: idx.length / 3, acmrBefore: before, acmrAfter: after, adopted: after <= before };
    }
    tgeo.computeVertexNormals();
    const tmat = std(0xffffff, 0.96, 0, { vertexColors: true });
    const terr = new THREE.Mesh(tgeo, tmat);
    terr.receiveShadow = true;
    g.add(terr);
    this._disposables.push(tgeo, tmat);

    // sky + fog + lights per region
    this.skyMat.uniforms.topColor.value.set(P.sky);
    this.skyMat.uniforms.botColor.value.set(P.bot);
    this.skyMat.uniforms.aurora.value = P.aurora;
    this.skyMat.uniforms.auroraColor.value.set(P.acc);
    if (!this.scene.fog) this.scene.fog = new THREE.Fog(P.fog, 90, this.settings.viewDistance || 1100);
    this.scene.fog.color.set(P.fog);
    this.scene.background = new THREE.Color(P.fog);
    this.cloudMat.color.set(0xffffff).lerp(new THREE.Color(P.bot), 0.4);
    this.hemi.color.set(P.bot); this.hemi.groundColor.set(P.low);
    this.regionPalette = P;

    this._buildStructures(g, regionId, T, R);
    this._buildProps(g, regionId, T, this.settings.vegetationDensity ?? 0.85);
    this._snap = true;
  }

  _conformingDisc(T, cx, cz, r, mat, seg = 40, lift = 0.22) {
    const geo = new THREE.CircleGeometry(r, seg);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = cx + p.getX(i), z = cz + p.getZ(i);
      p.setY(i, T.height(x, z) + lift);
    }
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, mat);
    m.position.set(cx, 0, cz);
    m.receiveShadow = true;
    return m;
  }

  _buildStructures(g, regionId, T, R) {
    const rng = new RNG(5000 + regionId.length * 131);
    const gold = std(0xd4af37, 0.32, 0.9);
    const stone = std(0x70748a, 0.9);
    const darkStone = std(0x474b5e, 0.95);
    const rockMat = std(0x5b5f73, 1); rockMat.flatShading = true;
    this._disposables.push(gold, stone, darkStone, rockMat);
    const add = (m, x = 0, y = 0, z = 0, cast = true) => { m.position.set(x, y, z); m.castShadow = cast; m.receiveShadow = true; g.add(m); return m; };

    if (regionId === 'thunderlands' || regionId === 'convergence') {
      const plazaTex = plazaTexture(); this._disposables.push(plazaTex);
      const plazaMat = std(0xffffff, 0.85, 0.05, { map: plazaTex });
      g.add(this._conformingDisc(T, 0, 0, 44, plazaMat, 48, 0.25));
      const gy = T.height(0, 0);
      // central spire
      const spire = new THREE.Group(); spire.position.set(0, gy, 0); g.add(spire);
      const seg = (rt, rb, h, y, mat) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, 18), mat); m.position.y = y; m.castShadow = m.receiveShadow = true; spire.add(m); return m; };
      seg(10, 12, 9, 4.5, stone);
      seg(6.5, 9, 15, 16, darkStone);
      seg(4.4, 6.2, 12, 29, stone);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 10, 18), gold); roof.position.y = 40; roof.castShadow = true; spire.add(roof);
      const orb = new THREE.Mesh(new THREE.SphereGeometry(1.7, 18, 14), new THREE.MeshBasicMaterial({ color: 0x9fe0ff })); orb.position.y = 46.5; spire.add(orb);
      this._spireOrb = orb;
      const orbLight = new THREE.PointLight(0x7fd4ff, 900, 160, 1.9); orbLight.position.y = 47; spire.add(orbLight);
      this._disposables.push(orbLight);
      // window bands
      const winTex = facadeTexture({ bg: '#45495c', frame: '#33364,', lit: '#ffc978' });
      const t1 = facadeTexture({ bg: '#45495c', frame: '#33364a', lit: '#ffc978' });
      const winMat = std(0xffffff, 0.8, 0.1, { map: t1, emissive: 0xffbe78, emissiveMap: t1, emissiveIntensity: 0.85 });
      this._disposables.push(t1, winTex);
      // towers ring
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.4;
        const tx = Math.cos(a) * 30, tz = Math.sin(a) * 30;
        const th = 13 + rng.range(0, 8);
        const tower = new THREE.Group(); tower.position.set(tx, T.height(tx, tz), tz); g.add(tower);
        const tm = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, th, 12), winMat); tm.position.y = th / 2; tm.castShadow = tm.receiveShadow = true; tower.add(tm);
        const tr = new THREE.Mesh(new THREE.ConeGeometry(3.6, 5, 12), gold); tr.position.y = th + 2.4; tr.castShadow = true; tower.add(tr);
        const fin = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 8), new THREE.MeshBasicMaterial({ color: 0xbfe9ff })); fin.position.y = th + 5.2; tower.add(fin);
      }
      // domed hall
      const hall = new THREE.Group(); hall.position.set(27, T.height(27, 12), 12); g.add(hall);
      const hb = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 8, 6, 16), stone); hb.position.y = 3; hb.castShadow = hb.receiveShadow = true; hall.add(hb);
      const dome = new THREE.Mesh(new THREE.SphereGeometry(7.6, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), gold); dome.position.y = 6; dome.castShadow = true; hall.add(dome);
      // banners at plaza edge
      const bannerMat = std(0x9e1b24, 0.9); bannerMat.side = THREE.DoubleSide; this._disposables.push(bannerMat);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.2;
        const bx = Math.cos(a) * 40, bz = Math.sin(a) * 40;
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 7, 6), darkStone);
        add(pole, bx, T.height(bx, bz) + 3.5, bz);
        const ban = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.6), bannerMat);
        ban.position.set(bx + Math.cos(a + Math.PI / 2) * 0.6, T.height(bx, bz) + 5.2, bz + Math.sin(a + Math.PI / 2) * 0.6);
        ban.rotation.y = -a + Math.PI / 2; g.add(ban);
      }
      // observatory at landmark
      const lm = { x: 120, z: -160 };
      const obs = new THREE.Group(); obs.position.set(lm.x, T.height(lm.x, lm.z), lm.z); g.add(obs);
      const ob = new THREE.Mesh(new THREE.CylinderGeometry(5, 6, 13, 14), stone); ob.position.y = 6.5; ob.castShadow = ob.receiveShadow = true; obs.add(ob);
      const dome2 = new THREE.Mesh(new THREE.SphereGeometry(5.6, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), std(0x9fc4e8, 0.15, 0.4, { transparent: true, opacity: 0.55 }));
      dome2.position.y = 13; obs.add(dome2);
      const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 6, 8), gold); scope.position.set(1.5, 15, 0); scope.rotation.z = -0.7; obs.add(scope);
      // north bridge + gate + arena
      this._buildGate(g, T, gold, darkStone);
      // floating islands
      const islandSpots = [[150, -60, 34], [-170, -120, 46], [-120, 150, 30], [190, 120, 52], [40, -320, 60], [-260, 40, 40]];
      for (const [ix, iz, ih] of islandSpots) {
        const isl = new THREE.Group();
        const baseY = T.height(ix, iz) + ih;
        isl.position.set(ix, baseY, iz);
        const coneR = 9 + rng.range(0, 7);
        const rock = new THREE.Mesh(new THREE.ConeGeometry(coneR, coneR * 1.5, 9), rockMat);
        rock.rotation.x = Math.PI; rock.castShadow = true; isl.add(rock);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(coneR * 0.95, coneR * 0.8, 1.6, 12), std(regionId === 'convergence' ? 0x4d4470 : 0x6f7d5c, 1));
        top.position.y = 0.6; top.receiveShadow = true; isl.add(top);
        const shr = new THREE.Group(); shr.position.y = 1.4; isl.add(shr);
        for (const s of [-1, 1]) {
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.7, 5, 8), stone); p.position.set(2.2 * s, 2.5, 0); p.castShadow = true; shr.add(p);
        }
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(6, 0.7, 1.4), stone); lintel.position.y = 5.2; lintel.castShadow = true; shr.add(lintel);
        const cry = new THREE.Mesh(new THREE.OctahedronGeometry(0.9), new THREE.MeshBasicMaterial({ color: regionId === 'convergence' ? 0xe7d6ff : 0x7fd4ff }));
        cry.position.y = 6.4; shr.add(cry);
        g.add(isl);
        this.floaters.push({ obj: isl, baseY, phase: rng.range(0, 6.28), amp: rng.range(0.8, 1.8) });
      }
    } else if (regionId === 'savage_expanse') {
      // ruins: broken pillars + lintels
      for (let i = 0; i < 9; i++) {
        const a = rng.range(0, Math.PI * 2), r = rng.range(70, 320);
        const px = Math.cos(a) * r, pz = Math.sin(a) * r;
        const ruin = new THREE.Group(); ruin.position.set(px, T.height(px, pz), pz); ruin.rotation.y = rng.range(0, 3);
        const n = rng.int(2, 4);
        for (let k = 0; k < n; k++) {
          const h = rng.range(2, 7);
          const p = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, h, 9), stone);
          p.position.set(k * 2.6 - n, h / 2, rng.range(-1, 1));
          p.rotation.z = rng.range(-0.06, 0.06) + (k === n - 1 ? rng.range(0.9, 1.5) : 0);
          p.castShadow = p.receiveShadow = true; ruin.add(p);
        }
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1, 1.6), stone);
        lintel.position.set(0, 5.4, 0); lintel.rotation.z = rng.range(-0.15, 0.15); lintel.castShadow = true; ruin.add(lintel);
        g.add(ruin);
      }
      // great tree at landmark
      const lm = { x: -180, z: -220 };
      const gt = new THREE.Group(); gt.position.set(lm.x, T.height(lm.x, lm.z), lm.z); g.add(gt);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 3.2, 17, 10), std(0x5b4630, 1)); trunk.position.y = 8.5; trunk.castShadow = true; gt.add(trunk);
      for (let i = 0; i < 4; i++) {
        const can = new THREE.Mesh(new THREE.SphereGeometry(4.5 + rng.range(0, 2), 12, 10), std(0x4a7a3a, 1));
        can.position.set(rng.range(-4, 4), 18 + rng.range(0, 3), rng.range(-4, 4)); can.scale.y = 0.7; can.castShadow = true; gt.add(can);
      }
      // standing stones at spawn settlement
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const sx = Math.cos(a) * 16, sz = 20 + Math.sin(a) * 16;
        const st2 = new THREE.Mesh(new THREE.BoxGeometry(1.4, rng.range(3, 4.6), 0.8), darkStone);
        add(st2, sx, T.height(sx, sz) + 1.6, sz);
        st2.rotation.set(rng.range(-0.1, 0.1), a, rng.range(-0.12, 0.12));
      }
    } else if (regionId === 'crimson_wastes') {
      // lava pools at low spots
      const lavaMat = new THREE.MeshStandardMaterial({ color: 0xff6a1a, emissive: 0xff4d00, emissiveIntensity: 2.4, roughness: 0.6 });
      this.lavaMats.push(lavaMat); this._disposables.push(lavaMat);
      let placed = 0, guard = 0;
      while (placed < 7 && guard++ < 300) {
        const x = rng.range(-420, 420), z = rng.range(-420, 420);
        const h = T.height(x, z);
        if (h > T.profile.base + 6) continue;
        if (Math.hypot(x, z) < 60) continue;
        const r = rng.range(6, 15);
        const pool = this._conformingDisc(T, x, z, r, lavaMat, 22, 0.18);
        pool.material = lavaMat;
        g.add(pool);
        placed++;
      }
      // industrial complex at profile citadel (-120, 80)
      const ix = -120, iz = 80, iy = T.height(ix, iz);
      const plat = new THREE.Mesh(new THREE.CylinderGeometry(26, 28, 2, 20), darkStone);
      add(plat, ix, iy + 0.4, iz);
      const rust = std(0x7a4a30, 0.85, 0.4); this._disposables.push(rust);
      for (let i = 0; i < 3; i++) {
        const tx2 = ix + rng.range(-12, 12), tz2 = iz + rng.range(-10, 10);
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 11, 14), rust);
        add(tank, tx2, T.height(tx2, tz2) + 5.5, tz2);
        const cap = new THREE.Mesh(new THREE.SphereGeometry(4, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), rust);
        cap.position.set(tx2, T.height(tx2, tz2) + 11, tz2); cap.castShadow = true; g.add(cap);
      }
      for (let i = 0; i < 2; i++) {
        const sx = ix + (i ? 16 : -18), sz = iz + (i ? -8 : 10);
        const stack = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.7, 16, 10), darkStone);
        add(stack, sx, T.height(sx, sz) + 8, sz);
        this.smokePoints.push(new THREE.Vector3(sx, T.height(sx, sz) + 16.5, sz));
      }
      const pipe = new THREE.Mesh(new THREE.TorusGeometry(9, 0.55, 8, 20, Math.PI), rust);
      pipe.position.set(ix, iy + 3, iz); pipe.rotation.z = 0; pipe.rotation.y = 0.4; pipe.castShadow = true; g.add(pipe);
      for (let i = 0; i < 10; i++) {
        const cx = ix + rng.range(-20, 20), cz = iz + rng.range(-18, 18);
        const crate = new THREE.Mesh(new THREE.BoxGeometry(rng.range(1.2, 2.4), rng.range(1, 2), rng.range(1.2, 2.4)), rust);
        add(crate, cx, T.height(cx, cz) + 1, cz);
      }
      const lavaLight = new THREE.PointLight(0xff6a22, 700, 130, 1.9);
      lavaLight.position.set(ix + 10, iy + 8, iz - 6); g.add(lavaLight);
      this._disposables.push(lavaLight);
    } else if (regionId === 'neon_convergence') {
      const bTex = facadeTexture({ w: 128, h: 256, cols: 7, rows: 18, litProb: 0.55, lit: '#ffd9a0', bg: '#23233d', frame: '#151524' });
      const bTex2 = facadeTexture({ w: 128, h: 256, cols: 5, rows: 16, litProb: 0.45, lit: '#9fe8ff', bg: '#1b1b33', frame: '#101020' });
      const bMat = std(0xffffff, 0.85, 0.2, { map: bTex, emissive: 0xffc98a, emissiveMap: bTex, emissiveIntensity: 0.9 });
      const bMat2 = std(0xffffff, 0.85, 0.2, { map: bTex2, emissive: 0x8fd8ff, emissiveMap: bTex2, emissiveIntensity: 0.8 });
      this._disposables.push(bTex, bTex2, bMat, bMat2);
      const spots = [];
      for (let x = -390; x <= 390; x += 30) for (let z = -390; z <= 390; z += 30) {
        if (Math.abs(x) < 22 || Math.abs(z) < 22) continue;           // avenues
        if (Math.hypot(x, z) < 58) continue;                          // plaza
        if (rng() < 0.22) continue;
        spots.push({ x: x + rng.range(-4, 4), z: z + rng.range(-4, 4), w: rng.range(13, 21), d: rng.range(13, 21), h: rng.range(10, 30) + (Math.hypot(x, z) < 160 ? rng.range(0, 18) : 0) });
      }
      const mkInst = (mat, list) => {
        const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, list.length);
        const dummy = new THREE.Object3D();
        list.forEach((b, i) => {
          dummy.position.set(b.x, 0, b.z); dummy.scale.set(b.w, b.h, b.d); dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
        });
        im.castShadow = true; im.receiveShadow = true;
        g.add(im); this._disposables.push(im.geometry, im.material === mat ? null : im.material);
        return im;
      };
      mkInst(bMat, spots.filter((_, i) => i % 2 === 0));
      mkInst(bMat2, spots.filter((_, i) => i % 2 === 1));
      // neon signs (instanced planes with instance colors)
      const signMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const signs = new THREE.InstancedMesh(new THREE.PlaneGeometry(4, 1.2), signMat, Math.min(90, spots.length));
      const dummy = new THREE.Object3D(); const neonCols = [0xff66d8, 0x66f0ff, 0xffd166, 0x7dff9a, 0xb48cff].map((c) => new THREE.Color(c));
      let si = 0;
      for (const b of spots) {
        if (si >= signs.count) break;
        if (rng() < 0.4) continue;
        const a = rng.range(0, Math.PI * 2);
        dummy.position.set(b.x + Math.sin(a) * (b.w / 2 + 0.15), rng.range(3, b.h - 2), b.z + Math.cos(a) * (b.w / 2 + 0.15));
        dummy.rotation.set(0, a, 0); dummy.scale.setScalar(rng.range(0.7, 1.6));
        dummy.updateMatrix(); signs.setMatrixAt(si, dummy.matrix);
        signs.setColorAt(si, neonCols[rng.int(0, neonCols.length - 1)]);
        si++;
      }
      signs.count = si;
      g.add(signs);
      this._disposables.push(signs.geometry, signMat);
      // elevated transit ring
      const ring = new THREE.Mesh(new THREE.TorusGeometry(150, 0.5, 8, 72), darkStone);
      ring.rotation.x = Math.PI / 2; ring.position.y = 15; g.add(ring);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const px = Math.cos(a) * 150, pz = Math.sin(a) * 150;
        const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.1, 15, 8), darkStone);
        add(pil, px, T.height(px, pz) + 7.5, pz);
      }
      const neonLight = new THREE.PointLight(0x66f0ff, 500, 110, 1.9);
      neonLight.position.set(0, 26, 0); g.add(neonLight);
      this._disposables.push(neonLight);
    } else if (regionId === 'hollow_reach') {
      // floating shards (bobbing singles)
      for (let i = 0; i < 7; i++) {
        const x = rng.range(-380, 380), z = rng.range(-380, 380);
        const m = new THREE.Mesh(new THREE.DodecahedronGeometry(rng.range(2.2, 5), 0), rockMat);
        const by = T.height(x, z) + rng.range(8, 26);
        m.position.set(x, by, z); m.scale.y = 1.5; m.rotation.set(rng.range(0, 3), rng.range(0, 3), 0);
        m.castShadow = true; g.add(m);
        this.floaters.push({ obj: m, baseY: by, phase: rng.range(0, 6.28), amp: rng.range(0.7, 1.6) });
      }
      // memory portal at landmark
      const lm = { x: -150, z: -190 };
      const portal = new THREE.Group(); portal.position.set(lm.x, T.height(lm.x, lm.z), lm.z); g.add(portal);
      const pMat = new THREE.MeshStandardMaterial({ color: 0xb9a3ff, emissive: 0x7a3cff, emissiveIntensity: 1.6, roughness: 0.4, metalness: 0.5 });
      const pr = new THREE.Mesh(new THREE.TorusGeometry(5, 0.45, 10, 32), pMat); pr.position.y = 6; portal.add(pr);
      this.portalMat = pMat;
      for (const s of [-1, 1]) {
        const pil = new THREE.Mesh(new THREE.BoxGeometry(1.6, 8, 1.6), darkStone);
        pil.position.set(5.4 * s, 4, 0); pil.rotation.z = -0.12 * s; pil.castShadow = true; portal.add(pil);
      }
      // broken pillars
      for (let i = 0; i < 10; i++) {
        const x = rng.range(-350, 350), z = rng.range(-350, 350);
        const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, rng.range(3, 8), 9), stone);
        add(pil, x, T.height(x, z) + 1.4, z);
        pil.rotation.set(rng.range(-0.4, 0.4), rng.range(0, 3), rng.range(-0.4, 0.4));
      }
    }
  }

  _buildGate(g, T, gold, darkStone) {
    const stone = std(0x70748a, 0.9); this._disposables.push(stone);
    // bridge slabs north
    for (let i = 0; i < 9; i++) {
      const z = -48 - i * 24;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(8, 1, 20), stone);
      slab.position.set(0, T.height(0, z) + 1.1, z);
      slab.castShadow = slab.receiveShadow = true; g.add(slab);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.8, 20), gold);
      rail.position.set(3.6, T.height(3.6, z) + 1.9, z); g.add(rail);
      const rail2 = rail.clone(); rail2.position.x = -3.6; g.add(rail2);
    }
    // gate pylons + portal
    const gy = T.height(0, -260);
    const gate = new THREE.Group(); gate.position.set(0, gy, -260); g.add(gate);
    for (const s of [-1, 1]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.2, 17, 2.2), darkStone);
      pylon.position.set(6.4 * s, 8.5, 0); pylon.rotation.z = -0.08 * s; pylon.castShadow = true; gate.add(pylon);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3, 4), gold);
      cap.position.set(6.9 * s, 18.2, 0); cap.rotation.y = Math.PI / 4; gate.add(cap);
    }
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(15.5, 1.8, 2), darkStone);
    lintel.position.y = 16.4; lintel.castShadow = true; gate.add(lintel);
    const pMat = new THREE.MeshStandardMaterial({ color: 0xb478ff, emissive: 0x8a3cff, emissiveIntensity: 1.8, roughness: 0.35, metalness: 0.4 });
    const portal = new THREE.Mesh(new THREE.TorusGeometry(5.2, 0.5, 10, 40), pMat);
    portal.position.y = 8.2; gate.add(portal);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(4.8, 32), new THREE.MeshBasicMaterial({ color: 0x9a5cff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
    disc.position.y = 8.2; gate.add(disc);
    this.portalMat = pMat;
    this._gateDisc = disc;
    // boss arena disc + rune ring
    const arenaTexC = plazaTexture(); this._disposables.push(arenaTexC);
    const arenaMat = std(0x8a7f9e, 0.9, 0.05, { map: arenaTexC });
    g.add(this._conformingDisc(T, 0, -300, 36, arenaMat, 44, 0.3));
    const rune = new THREE.Mesh(new THREE.TorusGeometry(20, 0.35, 8, 60), new THREE.MeshStandardMaterial({ color: 0xb9a3ff, emissive: 0x7a3cff, emissiveIntensity: 1.6 }));
    rune.rotation.x = Math.PI / 2;
    rune.position.set(0, T.height(0, -300) + 2.4, -300);
    g.add(rune);
    this._arenaRune = rune;
    this._disposables.push(pMat, disc.material, rune.material);
  }

  _buildProps(g, regionId, T, density) {
    const rng = new RNG(9000 + regionId.length * 977);
    const dummy = new THREE.Object3D();
    const size = T.size;
    const tryPlace = (minCenter = 46) => {
      for (let k = 0; k < 12; k++) {
        const x = rng.range(-size / 2 + 20, size / 2 - 20), z = rng.range(-size / 2 + 20, size / 2 - 20);
        if (Math.hypot(x, z) < minCenter) continue;
        if (T.slope(x, z) > 1.15) continue;
        return { x, z };
      }
      return null;
    };
    const inst = (geo, mat, count, place, cast = false) => {
      if (count <= 0) return;
      const im = new THREE.InstancedMesh(geo, mat, count);
      let n = 0;
      for (let i = 0; i < count; i++) {
        const p = place(i);
        if (!p) continue;
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(p.rx || 0, p.ry || 0, p.rz || 0);
        dummy.scale.set(p.sx || 1, p.sy || 1, p.sz || 1);
        dummy.updateMatrix();
        im.setMatrixAt(n++, dummy.matrix);
      }
      im.count = n;
      im.castShadow = cast; im.receiveShadow = true;
      g.add(im);
      this._disposables.push(geo, mat);
    };
    const D = clamp(density, 0, 1);
    const rockGeo = new THREE.DodecahedronGeometry(1, 0);
    const rockMat = std(0x62667a, 1); rockMat.flatShading = true;

    if (regionId === 'thunderlands' || regionId === 'convergence') {
      inst(rockGeo, rockMat, Math.round(120 * D), () => { const p = tryPlace(); if (!p) return null; const s = rng.range(0.7, 3.2); return { x: p.x, y: T.height(p.x, p.z) + s * 0.3, z: p.z, ry: rng.range(0, 3), sx: s, sy: s * rng.range(0.6, 1), sz: s }; }, true);
      const cryMat = new THREE.MeshStandardMaterial({ color: 0x7fd4ff, emissive: 0x3fa9ff, emissiveIntensity: 1.1, roughness: 0.3, flatShading: true });
      const cryGeo = new THREE.OctahedronGeometry(0.6, 0);
      inst(cryGeo, cryMat, Math.round(46 * D), () => { const p = tryPlace(60); if (!p) return null; const s = rng.range(0.8, 2.4); return { x: p.x, y: T.height(p.x, p.z) + s * 0.5, z: p.z, ry: rng.range(0, 3), rx: rng.range(-0.3, 0.3), sx: s * 0.5, sy: s * 1.8, sz: s * 0.5 }; });
      // pines
      const trunkMat = std(0x4a3a28, 1);
      const canMat = std(0x35506b, 1);
      const trees = [];
      inst(new THREE.CylinderGeometry(0.22, 0.4, 3.2, 6), trunkMat, Math.round(56 * D), () => { const p = tryPlace(70); if (!p) return null; trees.push(p); const s = rng.range(0.8, 1.5); return { x: p.x, y: T.height(p.x, p.z) + 1.6 * s, z: p.z, ry: rng.range(0, 3), sx: s, sy: s, sz: s }; }, true);
      inst(new THREE.ConeGeometry(1.9, 4.6, 8), canMat, trees.length, (i) => { const p = trees[i]; const s = 1 + ((i * 37) % 10) / 18; return { x: p.x, y: T.height(p.x, p.z) + (3.2 + 2) * s - 0.4, z: p.z, ry: i, sx: s, sy: s, sz: s }; }, true);
    } else if (regionId === 'savage_expanse') {
      const trunkMat = std(0x5b4630, 1);
      const canMat = std(0x4a7a3a, 1); canMat.flatShading = true;
      const trees = [];
      const nTree = Math.round(130 * D);
      inst(new THREE.CylinderGeometry(0.35, 0.6, 5.5, 7), trunkMat, nTree, () => { const p = tryPlace(55); if (!p) return null; trees.push(p); const s = rng.range(0.8, 1.8); return { x: p.x, y: T.height(p.x, p.z) + 2.7 * s, z: p.z, ry: rng.range(0, 3), rz: rng.range(-0.06, 0.06), sx: s, sy: s, sz: s }; }, true);
      inst(new THREE.SphereGeometry(2.6, 10, 8), canMat, trees.length * 2, (i) => {
        const p = trees[i >> 1]; const s = 0.9 + ((i * 53) % 10) / 12;
        return { x: p.x + (i % 2 ? 1.6 : -1.6), y: T.height(p.x, p.z) + 6.4 * s, z: p.z + (i % 2 ? -0.8 : 1.2), ry: i * 1.3, sx: s, sy: s * 0.75, sz: s };
      }, true);
      const fernMat = std(0x6fae4e, 1);
      inst(new THREE.ConeGeometry(0.8, 1.4, 6), fernMat, Math.round(200 * D), () => { const p = tryPlace(50); if (!p) return null; const s = rng.range(0.7, 1.6); return { x: p.x, y: T.height(p.x, p.z) + 0.6 * s, z: p.z, ry: rng.range(0, 3), sx: s, sy: s, sz: s }; });
      inst(rockGeo, rockMat, Math.round(80 * D), () => { const p = tryPlace(); if (!p) return null; const s = rng.range(0.8, 3.4); return { x: p.x, y: T.height(p.x, p.z) + s * 0.25, z: p.z, ry: rng.range(0, 3), sx: s, sy: s * 0.7, sz: s }; }, true);
    } else if (regionId === 'crimson_wastes') {
      const spireMat = std(0x6e2b1c, 1); spireMat.flatShading = true;
      inst(new THREE.ConeGeometry(1.6, 9, 6), spireMat, Math.round(90 * D), () => { const p = tryPlace(55); if (!p) return null; const s = rng.range(0.7, 2.2); return { x: p.x, y: T.height(p.x, p.z) + 3.4 * s, z: p.z, ry: rng.range(0, 3), rx: rng.range(-0.15, 0.15), sx: s, sy: s, sz: s }; }, true);
      inst(rockGeo, std(0x3a2320, 1), Math.round(130 * D), () => { const p = tryPlace(); if (!p) return null; const s = rng.range(0.7, 3); return { x: p.x, y: T.height(p.x, p.z) + s * 0.25, z: p.z, ry: rng.range(0, 3), sx: s, sy: s * 0.8, sz: s }; }, true);
      const deadMat = std(0x2e2a26, 1);
      inst(new THREE.CylinderGeometry(0.12, 0.3, 3.4, 5), deadMat, Math.round(34 * D), () => { const p = tryPlace(60); if (!p) return null; return { x: p.x, y: T.height(p.x, p.z) + 1, z: p.z, ry: rng.range(0, 3), rz: rng.range(0.5, 1.3) }; });
    } else if (regionId === 'neon_convergence') {
      const poleMat = std(0x2a2a3e, 0.7, 0.5);
      const lampMat = new THREE.MeshBasicMaterial({ color: 0xbdf6ff });
      const lamps = [];
      inst(new THREE.CylinderGeometry(0.09, 0.13, 5.4, 6), poleMat, Math.round(70 * D), () => {
        const along = rng() < 0.5;
        const p = along ? { x: rng.range(-380, 380), z: (rng() < 0.5 ? -13 : 13) } : { x: (rng() < 0.5 ? -13 : 13), z: rng.range(-380, 380) };
        lamps.push(p); return { x: p.x, y: 2.7, z: p.z };
      });
      inst(new THREE.SphereGeometry(0.32, 8, 6), lampMat, lamps.length, (i) => ({ x: lamps[i].x, y: 5.5, z: lamps[i].z }));
      const crateMat = std(0x3a3a55, 0.9);
      inst(new THREE.BoxGeometry(1.6, 1.6, 1.6), crateMat, Math.round(90 * D), () => { const p = tryPlace(58); if (!p) return null; const s = rng.range(0.7, 1.8); return { x: p.x, y: T.height(p.x, p.z) + 0.8 * s, z: p.z, ry: rng.range(0, 3), sx: s, sy: s, sz: s }; });
    } else if (regionId === 'hollow_reach') {
      const cryMat = new THREE.MeshStandardMaterial({ color: 0xb9a3ff, emissive: 0x7a3cff, emissiveIntensity: 1.2, roughness: 0.3, flatShading: true });
      inst(new THREE.ConeGeometry(0.4, 2.2, 5), cryMat, Math.round(110 * D), () => { const p = tryPlace(55); if (!p) return null; const s = rng.range(0.7, 2.6); return { x: p.x, y: T.height(p.x, p.z) + 0.9 * s, z: p.z, ry: rng.range(0, 3), rx: rng.range(-0.35, 0.35), rz: rng.range(-0.35, 0.35), sx: s, sy: s, sz: s }; });
      inst(rockGeo, rockMat, Math.round(80 * D), () => { const p = tryPlace(); if (!p) return null; const s = rng.range(0.6, 2.6); return { x: p.x, y: T.height(p.x, p.z) + s * 0.3, z: p.z, ry: rng.range(0, 3), sx: s, sy: s, sz: s }; }, true);
    }
  }

  _disposeRig(rig) {
    if (!rig) return;
    rig.group.traverse((o) => { if (o.isMesh && o.material) o.material.dispose?.(); });
  }

  // ---------------------------------------------------------------- fx spawns
  _spawnRing(pos, colorHex) {
    const r = this.rings.find((x) => x.life <= 0) || this.rings[0];
    r.t = 0; r.life = 0.5; r.maxR = 9;
    r.mesh.visible = true;
    r.mesh.position.set(pos.x, pos.y + 0.35, pos.z);
    r.mesh.material.color.set(colorHex || '#ffffff');
    r.mesh.scale.setScalar(0.5);
  }
  _spawnBolt(a, b) {
    const bolt = this.bolts.find((x) => x.life <= 0) || this.bolts[0];
    bolt.t = 0; bolt.life = 0.42;
    bolt.line.visible = true;
    const arr = bolt.line.geometry.attributes.position.array;
    const N = 14;
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const jitter = i === 0 || i === N - 1 ? 0 : 1;
      arr[i * 3] = lerp(a.x, b.x, t) + (Math.random() - 0.5) * 3.2 * jitter * t;
      arr[i * 3 + 1] = lerp(a.y, b.y, t);
      arr[i * 3 + 2] = lerp(a.z, b.z, t) + (Math.random() - 0.5) * 3.2 * jitter * t;
    }
    bolt.line.geometry.attributes.position.needsUpdate = true;
    bolt.line.material.opacity = 1;
    this.flash = Math.max(this.flash, 0.75);
  }
  _spawnGhost(hero) {
    const gh = this.ghosts.find((x) => x.life <= 0) || this.ghosts[0];
    gh.t = 0; gh.life = 0.35;
    gh.group.visible = true;
    gh.group.position.copy(hero.position);
    gh.group.rotation.y = hero.facing;
    gh.group.scale.setScalar(hero.id === 'hulk' ? 1.35 : hero.id === 'red_hulk' ? 1.22 : 1.1);
    gh.mat.color.set(hero.color || '#7fd4ff');
  }

  // ---------------------------------------------------------------- per-frame sync
  sync(dtRaw) {
    const game = this.game, hero = game.hero;
    const dt = clamp(dtRaw, 0, 0.05);
    this._time += dt;
    const t = this._time;
    const fx = game.fx;

    // --- consume VFX director effects (each object seen once)
    for (const e of fx.getActive()) {
      if (e._seen) continue;
      e._seen = true;
      if (e.type === 'lightning') this._spawnBolt(e.a, e.b);
      else if (e.type === 'impact_ring') this._spawnRing(e.pos, e.color);
      else if (e.type === 'afterimage') this._spawnGhost(hero);
      else if (e.type === 'burst_lines') { this.burstT = 0.35; this.particles.burst(e.pos, 0xbfe3ff, 14, 9, 0.5, -2); }
      else if (e.type === 'trail') this.particles.spawn(e.pos.x, e.pos.y + 1, e.pos.z, 0, 0.5, 0, 0.4, 0.4, 0.65, 1, 0, 1);
    }
    this.burstT = Math.max(0, this.burstT - dt);
    this.flash = Math.max(0, this.flash - dt * 2.6);
    const storm = game.weather?.storm ?? 0.5;
    this.hemi.intensity = 1.0 * (1 + this.flash * 1.7);
    this.sun.intensity = 2.6 * (1 - storm * 0.32) + this.flash * 0.6;
    this.skyMat.uniforms.time.value = t;

    // ambient storm lightning (Thunderlands flavour, visual only)
    if (this.regionId === 'thunderlands' && Math.random() < dt * storm * 0.22) {
      const a = Math.random() * Math.PI * 2, d = 90 + Math.random() * 220;
      const x = hero.position.x + Math.sin(a) * d, z = hero.position.z + Math.cos(a) * d;
      const gy = this.terrain.height(x, z);
      this._spawnBolt(new THREE.Vector3(x, gy + 130, z), new THREE.Vector3(x, gy, z));
    }
    // ambient motes by region kind
    this._ambAcc += dt * 14;
    const kind = game.weather?.kind || 'storm';
    while (this._ambAcc >= 1) {
      this._ambAcc -= 1;
      const a = Math.random() * Math.PI * 2, d = Math.random() * 55;
      const x = hero.position.x + Math.sin(a) * d, z = hero.position.z + Math.cos(a) * d;
      const y = hero.position.y + Math.random() * 7;
      if (kind === 'ash') this.particles.spawn(x, y, z, 0.4, -0.9, 0.2, 2.4, 0.9, 0.45, 0.2, -0.15, 0.1);
      else if (kind === 'pollen') this.particles.spawn(x, y, z, 0.3, 0.25, 0.1, 2.2, 0.55, 0.85, 0.35, 0, 0.05);
      else if (kind === 'data') this.particles.spawn(x, y, z, 0, 0.5, 0, 1.6, 0.25, 0.8, 1, 0, 0);
      else if (kind === 'storm') { if (Math.random() < 0.5) this.particles.spawn(x, y + 5, z, 0.5, -16, 0.3, 0.5, 0.45, 0.55, 0.8, -2, 0); }
      else this.particles.spawn(x, y, z, 0, 0.35, 0, 2.6, 0.55, 0.4, 0.95, 0, 0);
    }
    // crimson smoke stacks
    if (this.smokePoints.length && Math.random() < dt * 16) {
      const p = this.smokePoints[(Math.random() * this.smokePoints.length) | 0];
      this.particles.spawn(p.x, p.y, p.z, 0.6, 3.2, 0.2, 2.2, 0.32, 0.3, 0.3, 0.4, 0.2);
    }
    this.particles.update(dt);

    // pools
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.t += dt;
      const f = r.t / r.life;
      if (f >= 1) { r.life = 0; r.mesh.visible = false; continue; }
      r.mesh.scale.setScalar(0.5 + f * r.maxR);
      r.mesh.material.opacity = (1 - f) * 0.85;
    }
    for (const b of this.bolts) {
      if (b.life <= 0) continue;
      b.t += dt;
      const f = b.t / b.life;
      if (f >= 1) { b.life = 0; b.line.visible = false; continue; }
      b.line.material.opacity = (1 - f) * (0.7 + Math.random() * 0.3);
    }
    for (const gh of this.ghosts) {
      if (gh.life <= 0) continue;
      gh.t += dt;
      const f = gh.t / gh.life;
      if (f >= 1) { gh.life = 0; gh.group.visible = false; continue; }
      gh.mat.opacity = (1 - f) * 0.55;
    }

    // portal / lava pulses, floaters, clouds, spire orb
    if (this.portalMat) this.portalMat.emissiveIntensity = 1.6 + Math.sin(t * 2.4) * 0.5;
    if (this._gateDisc) this._gateDisc.material.opacity = 0.18 + Math.sin(t * 3) * 0.07;
    if (this._arenaRune) { this._arenaRune.rotation.z = t * 0.15; }
    if (this._spireOrb) { const s = 1 + Math.sin(t * 2) * 0.08; this._spireOrb.scale.setScalar(s); }
    for (const f of this.floaters) f.obj.position.y = f.baseY + Math.sin(t * 0.55 + f.phase) * f.amp;
    for (const lm of this.lavaMats) lm.emissiveIntensity = 2.2 + Math.sin(t * 1.7) * 0.45;
    for (const c of this.clouds) {
      c.position.x += dt * 2.2;
      if (c.position.x > 1200) c.position.x = -1200;
    }

    // --- hero
    const rig = this.heroRig;
    _v1.copy(hero.position);
    if (this._snap) { rig.group.position.copy(_v1); this.camSm.copy(_v1); }
    else rig.group.position.lerp(_v1, 1 - Math.exp(-30 * dt));
    const facingDelta = this.previewMode ? 0 : angleDiff(this._prevFacing, hero.facing);
    this._prevFacing = hero.facing;
    if (this.previewMode) rig.group.rotation.y += dt * 0.45;
    else {
      const cur = rig.group.rotation.y;
      rig.group.rotation.y = cur + angleDiff(cur, hero.facing) * Math.min(1, dt * 14);
    }
    poseHero(rig, hero.animation || { state: 'idle', time: 0 }, {
      dt, speed: game.heroSpeed || 0, time: t + game.time * 0, guarding: !!hero.guarding,
      heat: hero.id === 'red_hulk' ? (hero.resources.heat || 0) / 100 : 0,
      turnRate: dt > 0 ? facingDelta / dt : 0,
    });
    // silhouette flash swap
    const sil = fx.silhouette;
    if (sil && !this._silActive) {
      this._silActive = true;
      const mat = sil.mode === 'black' ? this._silMats.black : sil.mode === 'white' ? this._silMats.white : this._silMats.hero;
      this._silMats.hero.color.set(hero.color || '#5aa9ff');
      rig.group.traverse((o) => { if (o.isMesh) { o.userData._origMat = o.material; o.material = mat; } });
    } else if (!sil && this._silActive) {
      this._silActive = false;
      rig.group.traverse((o) => { if (o.isMesh && o.userData._origMat) { o.material = o.userData._origMat; o.userData._origMat = null; } });
    }

    // --- enemies
    const camQ = this.camera.quaternion;
    for (const e of game.enemies) {
      let entry = this.enemyMeshes.get(e.id);
      if (!entry) {
        const erig = buildEnemyMesh(e.type);
        this.scene.add(erig.group);
        entry = { rig: erig, phase: Math.random() * 6, lastPos: e.position.clone(), deathT: 0, bar: null, fg: null, seed: Math.random() * 10 };
        this.enemyMeshes.set(e.id, entry);
      }
      const g2 = entry.rig.group;
      const alive = e.alive;
      if (!alive) {
        entry.deathT += dt * 1.4;
        const f = clamp(entry.deathT, 0, 1);
        g2.position.y = e.position.y - f * f * 3;
        g2.rotation.x = -f * 0.8;
        g2.visible = f < 1;
        continue;
      }
      entry.deathT = 0;
      g2.visible = true;
      g2.position.copy(e.position);
      // phantom jitter is additive in animate; position was just set so it's bounded
      g2.rotation.y = e.ai?.facing ?? g2.rotation.y;
      g2.rotation.x = 0;
      const dx = e.position.x - entry.lastPos.x, dz = e.position.z - entry.lastPos.z;
      const spd = dt > 0 ? Math.hypot(dx, dz) / dt : 0;
      entry.phase += spd * dt * 1.35;
      entry.lastPos.copy(e.position);
      animateEnemyRig(entry.rig, { time: game.time + entry.seed, phase: entry.phase, speed: spd, hitFlash: e.hitFlash || 0 });
      if (e.type === 'stormbound_sentinel' || e.type === 'astral_colossus') {
        // slow counter-rotation of rock shell for menace
        if (entry.rig.rocks) entry.rig.rocks.rotation.y = -game.time * 0.5;
      }
      // hp bar
      const dist = Math.hypot(e.position.x - hero.position.x, e.position.z - hero.position.z);
      const showBar = !e.isBoss && e.hp < e.maxHp && dist < 46;
      if (showBar) {
        if (!entry.bar) {
          entry.bar = new THREE.Group();
          const bg = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.16), new THREE.MeshBasicMaterial({ color: 0x0a0a12, transparent: true, opacity: 0.75, depthWrite: false }));
          entry.fg = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.1), new THREE.MeshBasicMaterial({ color: 0xff5a4a, depthWrite: false }));
          entry.fg.position.z = 0.01;
          entry.bar.add(bg, entry.fg);
          entry.bar.renderOrder = 9;
          g2.add(entry.bar);
        }
        const barY = { stormbound_sentinel: 3.1, verdant_behemoth: 6.4, rift_stalker: 3.1, crimson_furnace_beast: 5.6, neon_phantom: 3.6 }[e.type] || 3;
        entry.bar.position.set(0, barY / (e.type === 'astral_colossus' ? 5.4 : 1), 0);
        entry.bar.visible = true;
        entry.bar.quaternion.copy(camQ);
        const frac = clamp(e.hp / e.maxHp, 0, 1);
        entry.fg.scale.x = Math.max(0.001, frac);
        entry.fg.position.x = -(1 - frac) * 0.9;
      } else if (entry.bar) entry.bar.visible = false;
    }

    // --- npcs
    for (const n of game.npcs) {
      let entry = this.npcMeshes.get(n.id);
      if (!entry) {
        entry = { rig: buildNPCMesh(n.color), lastPos: n.position.clone() };
        this.scene.add(entry.rig.group);
        this.npcMeshes.set(n.id, entry);
      }
      const g3 = entry.rig.group;
      g3.position.copy(n.position);
      const dx = n.position.x - entry.lastPos.x, dz = n.position.z - entry.lastPos.z;
      const moving = Math.hypot(dx, dz) > 0.0004;
      entry.lastPos.copy(n.position);
      if (n.facing !== undefined && moving) g3.rotation.y = n.facing;
      g3.position.y += moving ? Math.abs(Math.sin(t * 7 + n.home.x)) * 0.06 : Math.sin(t * 1.6 + n.home.x) * 0.015;
    }

    // --- shard
    if (game.shard && !game.shard.collected) {
      this.shardRig.group.visible = true;
      this.shardRig.group.position.copy(game.shard.position);
      this.shardRig.group.position.y += Math.sin(t * 2.2) * 0.25;
      this.shardRig.outer.rotation.y = t * 1.4;
      this.shardRig.inner.rotation.y = -t * 2;
      this.shardRig.ring.rotation.z = t * 0.8;
      this.shardRig.ring.rotation.x = Math.PI / 2.6 + Math.sin(t * 0.9) * 0.3;
      if (Math.random() < dt * 8) this.particles.spawn(game.shard.position.x, game.shard.position.y, game.shard.position.z, 0, 0.6, 0, 0.8, 0.35, 0.8, 1, 0, 0);
    } else this.shardRig.group.visible = false;

    this._updateCamera(dt, t);
    this._snap = false;
  }

  _updateCamera(dt, t) {
    const game = this.game, hero = game.hero;
    const cam = this.camera;
    const fx = game.fx;
    this.sky.position.copy(cam.position);

    if (this.previewMode) {
      const a = t * 0.35;
      _v1.set(hero.position.x + Math.sin(a) * 4.6, hero.position.y + 1.75, hero.position.z + Math.cos(a) * 4.6);
      cam.position.lerp(_v1, 1 - Math.exp(-4 * dt));
      cam.lookAt(hero.position.x, hero.position.y + 1.15, hero.position.z);
      this._updateSun(hero.position);
      return;
    }
    // cinematic camera
    if (game.cinematic.playing) {
      const pose = game.cinematic.getCameraPose();
      if (pose) {
        _v1.copy(pose.cam); _v2.copy(pose.tgt);
        if (this._snap) cam.position.copy(_v1);
        else cam.position.lerp(_v1, 1 - Math.exp(-3.2 * dt));
        cam.lookAt(_v2);
        this._updateSun(hero.position);
        return;
      }
    }
    // boss intro staging
    if (game.boss && game.bossCtl?.intro && game.boss.alive) {
      const b = game.boss.position;
      const mx = (b.x + hero.position.x) / 2, mz = (b.z + hero.position.z) / 2;
      const a = game.time * 0.22;
      _v1.set(mx + Math.sin(a) * 30, Math.max(b.y, hero.position.y) + 7, mz + Math.cos(a) * 30);
      cam.position.lerp(_v1, 1 - Math.exp(-2.4 * dt));
      cam.lookAt(b.x, b.y, b.z);
      this._updateSun(hero.position);
      return;
    }
    // follow camera — smoothed view yaw/pitch, smoothed pivot with velocity
    // look-ahead, terrain-aware pull-in, positional-only shake.
    // Convention: camPitch > 0 = looking UP (aim above horizon); camera sits
    // opposite the aim direction. (Previous build inverted this and pinned the
    // camera below terrain against its clamp — see PERFORMANCE_LOG R12.)
    const yaw = game.camYaw, pitch = game.camPitch;
    if (!this._camInit || this._snap) {
      this._camYawS = yaw; this._camPitchS = pitch; this._camInit = true; this._camSnapped = true;
      this._camTgtS.set(hero.position.x, hero.position.y + 1.55, hero.position.z);
    }
    this._camYawS += angleDiff(this._camYawS, yaw) * (1 - Math.exp(-16 * dt));
    this._camPitchS = lerp(this._camPitchS, pitch, 1 - Math.exp(-18 * dt));
    const hvx = hero.velocity.x || 0, hvz = hero.velocity.z || 0;
    const hSpeed = Math.hypot(hvx, hvz);
    _v2.set(hero.position.x, hero.position.y + 1.55, hero.position.z);
    if (hSpeed > 0.5) {
      const la = Math.min(1.1, hSpeed * 0.16);
      _v2.x += (hvx / hSpeed) * la; _v2.z += (hvz / hSpeed) * la;
    }
    if (this._camSnapped) this._camTgtS.copy(_v2);
    else this._camTgtS.lerp(_v2, 1 - Math.exp(-12 * dt));
    let dist = game.camDist * (this.burstT > 0 ? 0.82 : 1);
    dist *= 1 + Math.min(0.22, hSpeed * 0.006);
    const cp = Math.cos(this._camPitchS), sp = Math.sin(this._camPitchS);
    const sy = Math.sin(this._camYawS), cy = Math.cos(this._camYawS);
    const place = (d) => _v1.set(
      this._camTgtS.x - sy * cp * d,
      this._camTgtS.y - sp * d,
      this._camTgtS.z - cy * cp * d);
    place(dist);
    const terr = this.terrain;
    if (terr) {
      let gy = terr.height(_v1.x, _v1.z) + 0.7;
      let guard = 0;
      while (_v1.y < gy && dist > game.camDist * 0.45 && guard++ < 6) { dist *= 0.82; place(dist); gy = terr.height(_v1.x, _v1.z) + 0.7; }
      if (_v1.y < gy) _v1.y = gy;
    }
    if (this._snap || this._camSnapped) { cam.position.copy(_v1); this._camSnapped = false; }
    else cam.position.lerp(_v1, 1 - Math.exp(-12 * dt));
    // positional shake only (look target stays steady), accessibility-scaled
    const shakeAmp = fx.getShake() * 0.10 * (this.game.config?.accessibility?.cameraShake ?? 1);
    if (shakeAmp > 0.001) {
      cam.position.x += Math.sin(t * 23.7) * shakeAmp;
      cam.position.y += Math.sin(t * 19.3 + 2) * shakeAmp * 0.7;
      cam.position.z += Math.cos(t * 27.1) * shakeAmp;
    }
    _v2.set(this._camTgtS.x + sy * cp * 2.2, this._camTgtS.y + sp * 2.2, this._camTgtS.z + cy * cp * 2.2);
    cam.lookAt(_v2);
    // subtle FOV widen while flying
    const targetFov = hero.flying ? 64 : 58;
    if (Math.abs(cam.fov - targetFov) > 0.05) {
      cam.fov += (targetFov - cam.fov) * Math.min(1, dt * 3);
      cam.updateProjectionMatrix();
    }
    this._updateSun(hero.position);
  }

  _updateSun(focus) {
    _v1.copy(focus).addScaledVector(this.sunDir, 260);
    this.sun.position.copy(_v1);
    this.sun.target.position.copy(focus);
    this.sun.target.updateMatrixWorld();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info;
    return { calls: info.render.calls, triangles: info.render.triangles };
  }

  getStats() {
    const info = this.renderer.info;
    return { calls: info.render.calls, triangles: info.render.triangles };
  }

  // Rebuild props only (vegetation density changes)
  setVegetationDensity(d) {
    if (!this.regionGroup) return;
    this._buildProps(this.regionGroup, this.regionId, this.terrain, d);
  }

  dispose() {
    window.removeEventListener('resize', this._resize);
    this.renderer.dispose();
  }
}
