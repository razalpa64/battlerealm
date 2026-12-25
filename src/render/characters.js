// Procedural character rigs built from primitives (no external assets — everything
// is generated in-code so the slice is fully self-contained and legally clean).
// Heroes share a joint skeleton but have distinct proportions, gear and silhouettes
// (Thor's cape/hammer/winged helm, Hulk's bulk, Red Hulk's vest + heat core).
// Pose animation is procedural from the simulation's AnimController state, with
// distance-driven stride phase so feet don't slide. (Spec §8)
import * as THREE from 'three';
import { clamp, lerp } from '../core/mathx.js';

// ---------------------------------------------------------------- geometry cache
const GEO_CACHE = new Map();
function geo(key, make) {
  if (!GEO_CACHE.has(key)) GEO_CACHE.set(key, make());
  return GEO_CACHE.get(key);
}
const capsule = (r, l) => geo(`cap${r},${l}`, () => new THREE.CapsuleGeometry(r, l, 4, 10));
const sph = (r, w = 16, h = 12) => geo(`sph${r},${w},${h}`, () => new THREE.SphereGeometry(r, w, h));
const ico = (r) => geo(`ico${r}`, () => new THREE.IcosahedronGeometry(r, 0));
const dode = (r) => geo(`dod${r}`, () => new THREE.DodecahedronGeometry(r, 0));
const box = (x, y, z) => geo(`box${x},${y},${z}`, () => new THREE.BoxGeometry(x, y, z));
const cyl = (rt, rb, h, s = 12) => geo(`cyl${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const cone = (r, h, s = 10) => geo(`cone${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s));
const octa = (r) => geo(`oct${r}`, () => new THREE.OctahedronGeometry(r, 0));
const torus = (r, t, s = 10) => geo(`tor${r},${t}`, () => new THREE.TorusGeometry(r, t, 8, s * 2));

function std(color, rough = 0.8, metal = 0.0, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });
}
function mesh(geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}
function shadowed(m, cast = true, receive = true) { m.castShadow = cast; m.receiveShadow = receive; return m; }

// Accumulated stride phase so locomotion matches ground speed (no foot slide).
function advancePhase(rig, dt, speed) {
  rig._phase = (rig._phase || 0) + (speed * dt) * 1.9;
}
function damp(cur, target, lambda, dt) { return lerp(cur, target, 1 - Math.exp(-lambda * dt)); }

// ===================================================================== HEROES
const HERO_SKINS = {
  thor: { skin: 0xd9a37a, armor: 0xb9c6d8, trim: 0xd4af37, cloth: 0x3a3f4a, cape: 0x9e1b24, hair: 0x8a6b46, bulk: 1.0, scale: 1.0, eye: 0xbfe3ff },
  hulk: { skin: 0x4da855, armor: 0x4a3b2a, trim: 0x2e2418, cloth: 0x4a3b2a, cape: null, hair: 0x1c1c1c, bulk: 1.5, scale: 1.16, eye: 0xffc266 },
  red_hulk: { skin: 0xb84a38, armor: 0x3d3d42, trim: 0x222226, cloth: 0x2f2f33, cape: null, hair: 0x2a2320, bulk: 1.32, scale: 1.1, eye: 0xffd27a },
};

export function buildHeroMesh(heroId) {
  const C = HERO_SKINS[heroId] || HERO_SKINS.thor;
  const bulk = C.bulk;
  const skinMat = std(C.skin, 0.62);
  const armorMat = std(C.armor, heroId === 'thor' ? 0.34 : 0.85, heroId === 'thor' ? 0.85 : 0.15);
  const trimMat = std(C.trim, 0.4, heroId === 'thor' ? 0.9 : 0.3);
  const clothMat = std(C.cloth, 0.92);
  const hairMat = std(C.hair, 0.9);
  const darkMat = std(0x23242a, 0.7, 0.3);
  const eyeMat = new THREE.MeshBasicMaterial({ color: C.eye });
  const coreMat = new THREE.MeshStandardMaterial({ color: 0xff8c3a, emissive: 0xff5a1a, emissiveIntensity: 0.4, roughness: 0.4 });

  const root = new THREE.Group();
  const hips = new THREE.Group(); hips.position.y = 0.96; root.add(hips);

  // ---- legs
  function leg(side) {
    const hip = new THREE.Group(); hip.position.set(0.17 * side * (0.6 + bulk * 0.4), 0, 0); hips.add(hip);
    const thigh = shadowed(mesh(capsule(0.115 * bulk, 0.24), heroId === 'thor' ? clothMat : skinMat, 0, -0.24, 0));
    hip.add(thigh);
    const knee = new THREE.Group(); knee.position.y = -0.48; hip.add(knee);
    knee.add(shadowed(mesh(capsule(0.09 * bulk, 0.22), heroId === 'thor' ? clothMat : skinMat, 0, -0.2, 0)));
    const boot = shadowed(mesh(box(0.13 * bulk, 0.09, 0.27), heroId === 'thor' ? hairMat : skinMat, 0, -0.44, 0.05));
    knee.add(boot);
    return { hip, knee };
  }
  const legL = leg(-1), legR = leg(1);

  // ---- skirt / belt
  if (heroId === 'thor') {
    const skirt = shadowed(mesh(cyl(0.3, 0.44, 0.26, 12), std(0x6b4a2f, 0.85), 0, -0.06, 0));
    skirt.material.side = THREE.DoubleSide;
    hips.add(skirt);
  }
  const belt = mesh(cyl(0.27 * bulk, 0.29 * bulk, 0.13, 12), trimMat, 0, 0.05, 0); hips.add(belt);

  // ---- torso
  const torso = new THREE.Group(); torso.position.y = 0.08; hips.add(torso);
  const chest = shadowed(mesh(capsule(0.26 * bulk, 0.34), armorMat, 0, 0.34, 0));
  chest.scale.set(1.18, 1, 0.82); torso.add(chest);
  if (heroId === 'thor') {
    for (const s of [-1, 1]) {
      const disc = mesh(cyl(0.085, 0.085, 0.04, 16), darkMat, 0.15 * s, 0.47, 0.19);
      disc.rotation.x = Math.PI / 2; torso.add(disc);
      const discIn = mesh(cyl(0.045, 0.045, 0.05, 12), trimMat, 0.15 * s, 0.47, 0.2);
      discIn.rotation.x = Math.PI / 2; torso.add(discIn);
    }
  }
  if (heroId === 'red_hulk') {
    const vest = shadowed(mesh(box(0.52 * bulk, 0.4, 0.16), std(0x2c2c30, 0.9), 0, 0.36, 0.1));
    torso.add(vest);
    const core = mesh(sph(0.09, 12, 10), coreMat, 0, 0.42, 0.2); core.scale.set(1, 1, 0.5); torso.add(core);
  }
  if (heroId === 'hulk') {
    // torn shirt remnants: jagged band across chest
    const rag = mesh(cyl(0.34, 0.38, 0.22, 10), std(0x5c4a33, 0.95), 0, 0.42, 0);
    rag.scale.set(1.15, 1, 0.8); torso.add(rag);
  }
  // shoulder pauldrons
  for (const s of [-1, 1]) {
    const p = shadowed(mesh(sph(0.16 * bulk, 12, 10), armorMat, 0.34 * s * (0.7 + bulk * 0.3), 0.56, 0));
    p.scale.set(1.15, 0.75, 1.05); torso.add(p);
  }

  // ---- cape (Thor)
  let cape = null, capeBase = null;
  if (C.cape) {
    const capeG = new THREE.Group(); capeG.position.set(0, 0.58, -0.17); torso.add(capeG);
    const cg = new THREE.PlaneGeometry(0.98, 1.3, 6, 8);
    cg.translate(0, -0.65, 0);
    capeBase = cg.attributes.position.array.slice();
    const capeMat = std(C.cape, 0.85); capeMat.side = THREE.DoubleSide;
    cape = new THREE.Mesh(cg, capeMat);
    cape.castShadow = true;
    capeG.add(cape);
    // clasp
    const clasp = mesh(sph(0.06, 10, 8), trimMat, 0, 0.6, -0.12); torso.add(clasp);
  }

  // ---- head
  const neck = new THREE.Group(); neck.position.y = 0.66; torso.add(neck);
  neck.add(mesh(cyl(0.09 * bulk, 0.11 * bulk, 0.12, 10), skinMat, 0, 0.03, 0));
  const headG = new THREE.Group(); headG.position.y = 0.16; neck.add(headG);
  const skull = shadowed(mesh(sph(0.165, 18, 14), skinMat, 0, 0.06, 0));
  skull.scale.set(0.95 * (0.7 + bulk * 0.3), 1.12, 1.02); headG.add(skull);
  for (const s of [-1, 1]) {
    const eye = mesh(sph(0.022, 8, 6), eyeMat, 0.062 * s * (0.7 + bulk * 0.3), 0.075, 0.145);
    headG.add(eye);
  }
  // jaw / brow for bulk heroes
  const jaw = mesh(box(0.2 * bulk, 0.09, 0.12), skinMat, 0, -0.05, 0.09); headG.add(jaw);
  if (heroId === 'thor') {
    const helm = shadowed(mesh(geo('helm', () => new THREE.SphereGeometry(0.185, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.55)), trimMat, 0, 0.085, -0.01));
    helm.scale.set(0.98, 1.1, 1.05); headG.add(helm);
    for (const s of [-1, 1]) {
      const wing = shadowed(mesh(cone(0.05, 0.34, 6), trimMat, 0.21 * s, 0.17, -0.02));
      wing.rotation.z = -0.9 * s; wing.rotation.x = -0.25; wing.scale.set(1, 1, 0.45); headG.add(wing);
    }
    const guard = mesh(box(0.045, 0.1, 0.03), trimMat, 0, 0.02, 0.165); headG.add(guard);
    const beard = mesh(cone(0.1, 0.24, 8), hairMat, 0, -0.09, 0.1);
    beard.rotation.x = Math.PI + 0.35; headG.add(beard);
    const hairBack = mesh(sph(0.17, 14, 10), hairMat, 0, 0.03, -0.045);
    hairBack.scale.set(0.95, 1.05, 0.9); headG.add(hairBack);
  } else if (heroId === 'hulk') {
    const hairTop = mesh(sph(0.17, 14, 10), hairMat, 0, 0.1, -0.02);
    hairTop.scale.set(1, 0.62, 1); headG.add(hairTop);
    const brow = mesh(box(0.24, 0.05, 0.06), skinMat, 0, 0.12, 0.14); headG.add(brow);
  } else {
    const hairTop = mesh(sph(0.175, 14, 10), hairMat, 0, 0.09, -0.02);
    hairTop.scale.set(1, 0.7, 1); headG.add(hairTop);
    const brow = mesh(box(0.22, 0.045, 0.05), skinMat, 0, 0.115, 0.14); headG.add(brow);
  }

  // ---- arms
  function arm(side, withHammer) {
    const sh = new THREE.Group(); sh.position.set(0.36 * side * (0.7 + bulk * 0.3), 0.54, 0); torso.add(sh);
    sh.add(shadowed(mesh(capsule(0.1 * bulk, 0.16), heroId === 'thor' ? skinMat : skinMat, 0, -0.16, 0)));
    const el = new THREE.Group(); el.position.y = -0.32; sh.add(el);
    el.add(shadowed(mesh(capsule(0.085 * bulk, 0.15), skinMat, 0, -0.14, 0)));
    if (heroId === 'thor') {
      const guard = mesh(cyl(0.1, 0.11, 0.12, 10), trimMat, 0, -0.22, 0); el.add(guard);
    }
    const hand = new THREE.Group(); hand.position.y = -0.3; el.add(hand);
    hand.add(shadowed(mesh(sph(0.085 * bulk, 10, 8), skinMat, 0, -0.03, 0)));
    let hammer = null;
    if (withHammer) {
      hammer = new THREE.Group(); hammer.position.set(0, -0.05, 0.02); hammer.rotation.x = 0.5; hand.add(hammer);
      const handle = mesh(cyl(0.028, 0.034, 0.5, 8), std(0x6b4a2f, 0.7), 0, -0.18, 0); hammer.add(handle);
      const head = shadowed(mesh(box(0.36, 0.17, 0.18), std(0x9fb4c8, 0.3, 0.9), 0, -0.44, 0)); hammer.add(head);
      const strip = mesh(box(0.37, 0.045, 0.19), new THREE.MeshStandardMaterial({ color: 0x9fd8ff, emissive: 0x4db8ff, emissiveIntensity: 1.6 }), 0, -0.44, 0);
      hammer.add(strip);
      const strap = mesh(torus(0.05, 0.014, 6), std(0x6b4a2f, 0.8), 0, 0.06, 0); strap.rotation.x = 0.4; hammer.add(strap);
    }
    return { sh, el, hand, hammer };
  }
  const armL = arm(-1, false), armR = arm(1, heroId === 'thor');

  root.scale.setScalar(C.scale);
  const rig = {
    group: root, hips, torso, neck, headG, legL, legR, armL, armR, cape, capeBase,
    coreMat, eyeMat, heroId, _phase: 0, _cur: {},
    mats: [skinMat, armorMat, trimMat, clothMat, hairMat, darkMat],
  };
  return rig;
}

// Procedural pose from the sim animation state. pose = AnimController.getPose().
export function poseHero(rig, pose, ctx) {
  const { dt, speed, time, guarding = false, heat = 0 } = ctx;
  advancePhase(rig, dt, speed);
  const ph = rig._phase;
  const st = pose.state || 'idle';
  const t = pose.time || 0;
  const moveAmt = clamp(speed / 8, 0, 1);
  const dur = { light: 0.45, heavy: 0.68, cast: 0.75, ultimate: 1.3, evade: 0.35, hurt: 0.4, land: 0.35, jump: 0.6 }[st] || 1;
  const p = clamp(t / dur, 0, 1);
  const spike = Math.sin(p * Math.PI);

  // targets
  let shLx = Math.sin(ph) * 0.65 * moveAmt, shRx = -Math.sin(ph) * 0.65 * moveAmt;
  let shLz = 0.14 + Math.sin(time * 1.4) * 0.03, shRz = -0.14 - Math.sin(time * 1.4) * 0.03;
  let elLx = -0.25 - moveAmt * 0.5, elRx = -0.25 - moveAmt * 0.5;
  let hipLx = -Math.sin(ph) * 0.75 * moveAmt, hipRx = Math.sin(ph) * 0.75 * moveAmt;
  let kneeLx = Math.max(0, Math.sin(ph + 0.6)) * 0.9 * moveAmt + 0.06;
  let kneeRx = Math.max(0, Math.sin(ph + Math.PI + 0.6)) * 0.9 * moveAmt + 0.06;
  let torsoX = moveAmt * 0.14, torsoY = Math.sin(ph) * 0.06 * moveAmt;
  let hipsY = 0.96 + Math.abs(Math.sin(ph)) * 0.05 * moveAmt + Math.sin(time * 1.6) * 0.008;
  let headX = -torsoX * 0.7;
  let hipsX = 0;

  switch (st) {
    case 'light':
      shRx = -1.45 * spike; elRx = -0.15 * spike;
      torsoY = spike * 0.35; torsoX += spike * 0.12;
      break;
    case 'heavy':
      shLx = shRx = lerp(-2.5, -0.75, 1 - Math.pow(1 - p, 2)) * spike + (1 - spike) * shLx;
      elLx = elRx = -0.5 * spike;
      torsoX += spike * 0.3;
      break;
    case 'cast':
      shRx = -2.4 * spike; elRx = -0.4; shLx = -0.8 * spike; shLz = 0.7 * spike;
      headX = -0.25 * spike;
      break;
    case 'ultimate':
      shLx = shRx = -2.7 * spike; shLz = 0.55 * spike; shRz = -0.55 * spike;
      torsoX = -0.18 * spike; headX = -0.3 * spike;
      break;
    case 'evade':
      torsoX += 0.35 * spike; shLx = -0.9 * spike; shRx = 0.7 * spike;
      break;
    case 'hurt':
      torsoX -= 0.3 * spike; shLx = -0.7 * spike; shRx = -0.7 * spike; headX = 0.25 * spike;
      break;
    case 'jump':
      hipLx = -0.55; hipRx = -0.25; kneeLx = 0.85; kneeRx = 0.5;
      shLx = -1.9; shRx = -1.5; shLz = 0.5; shRz = -0.5;
      torsoX = 0.12;
      break;
    case 'fly':
      hipsX = 1.02; hipsY = 1.15;
      hipLx = 0.15; hipRx = -0.1; kneeLx = 0.18; kneeRx = 0.12;
      shRx = -1.5; elRx = -0.1; shLx = -0.85; shLz = 0.35;
      headX = -0.85; torsoX = 0.08;
      break;
    case 'land': {
      const c = Math.sin(p * Math.PI);
      hipsY -= 0.3 * c; torsoX += 0.42 * c;
      hipLx = hipRx = -0.5 * c; kneeLx = kneeRx = 0.9 * c;
      break;
    }
  }
  if (guarding && st !== 'fly') {
    shLx = shRx = -0.95; elLx = elRx = -1.5; shLz = -0.25; shRz = 0.25; torsoX += 0.12;
  }

  const cur = rig._cur;
  const D = (k, target, lam = 16) => { cur[k] = damp(cur[k] ?? target, target, lam, dt); return cur[k]; };
  rig.armL.sh.rotation.x = D('shLx', shLx); rig.armR.sh.rotation.x = D('shRx', shRx);
  rig.armL.sh.rotation.z = D('shLz', shLz); rig.armR.sh.rotation.z = D('shRz', shRz);
  rig.armL.el.rotation.x = D('elLx', elLx); rig.armR.el.rotation.x = D('elRx', elRx);
  rig.legL.hip.rotation.x = D('hipLx', hipLx); rig.legR.hip.rotation.x = D('hipRx', hipRx);
  rig.legL.knee.rotation.x = D('kneeLx', kneeLx); rig.legR.knee.rotation.x = D('kneeRx', kneeRx);
  rig.torso.rotation.x = D('torsoX', torsoX); rig.torso.rotation.y = D('torsoY', torsoY);
  rig.hips.rotation.x = D('hipsX', hipsX, 10);
  rig.hips.position.y = D('hipsY', hipsY, 20);
  rig.headG.rotation.x = D('headX', headX);
  rig.headG.rotation.y = D('headY', hasMovingTurn(ctx) ? ctx.turnRate * 0.35 : 0);

  // Red Hulk heat core glow
  if (rig.coreMat) rig.coreMat.emissiveIntensity = 0.25 + heat * 2.4 + Math.sin(time * 9) * heat * 0.5;

  // cape simulation (vertex wave; streams when moving/flying)
  if (rig.cape && rig.capeBase) {
    const pos = rig.cape.geometry.attributes.position;
    const arr = pos.array, base = rig.capeBase;
    const stream = st === 'fly' ? 1.6 : 0.35 + moveAmt * 0.9;
    for (let i = 0; i < arr.length; i += 3) {
      const bx = base[i], by = base[i + 1];
      const hang = clamp(-by / 1.3, 0, 1); // 0 top .. 1 bottom
      arr[i] = bx + Math.sin(time * 3.1 + by * 3 + bx * 2) * 0.05 * hang;
      arr[i + 1] = by + hang * hang * stream * 0.55;
      arr[i + 2] = base[i + 2] - hang * hang * stream * 0.8 + Math.sin(time * 5.2 + by * 4.5) * 0.07 * hang * stream;
    }
    pos.needsUpdate = true;
    rig.cape.geometry.computeVertexNormals();
  }
}
function hasMovingTurn(ctx) { return Math.abs(ctx.turnRate || 0) > 0.01; }

// ===================================================================== ENEMIES
export function buildEnemyMesh(type) {
  const builders = {
    stormbound_sentinel: buildSentinel, astral_colossus: buildColossus,
    verdant_behemoth: buildBehemoth, rift_stalker: buildStalker,
    crimson_furnace_beast: buildFurnace, neon_phantom: buildPhantom,
  };
  const b = builders[type] || buildSentinel;
  return b();
}

function flashMat(color, rough, metal = 0, extra = {}) {
  const m = std(color, rough, metal, extra); m.flatShading = true; return m;
}

function buildSentinel() {
  const g = new THREE.Group();
  const rockMat = flashMat(0x7e8aa0, 0.95);
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x7fd4ff });
  const glow = mesh(sph(0.62, 14, 12), glowMat, 0, 0, 0); g.add(glow);
  const rocks = new THREE.Group(); g.add(rocks);
  const dirs = [[1, 0.3, 0.2], [-0.8, 0.5, -0.4], [0.2, -0.9, 0.5], [-0.3, -0.4, 0.9], [0.4, 0.8, -0.5], [-0.9, -0.2, 0.3]];
  for (const d of dirs) {
    const r = shadowed(mesh(ico(0.62), rockMat, d[0] * 0.85, d[1] * 0.85, d[2] * 0.85));
    r.rotation.set(d[0] * 2, d[1] * 3, d[2] * 2);
    r.scale.set(1, 0.8, 1.2);
    rocks.add(r);
  }
  const spike = shadowed(mesh(cone(0.4, 1.3, 6), rockMat, 0, -1.15, 0)); spike.rotation.x = Math.PI; g.add(spike);
  const shards = [];
  for (let i = 0; i < 5; i++) {
    const s = shadowed(mesh(dode(0.34), rockMat, 0, 0, 0));
    shards.push(s); g.add(s);
  }
  const halo = mesh(torus(1.7, 0.07, 24), new THREE.MeshStandardMaterial({ color: 0x9fd0ff, emissive: 0x3fa9ff, emissiveIntensity: 1.4, roughness: 0.4, metalness: 0.6 }), 0, 0.25, 0);
  halo.rotation.x = Math.PI / 2.4; g.add(halo);
  return { group: g, kind: 'sentinel', glow, rocks, shards, halo, flashMats: [rockMat] };
}

function buildColossus() {
  const inner = buildSentinel();
  const g = inner.group;
  g.scale.setScalar(5.4);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xb9a3ff, emissive: 0x7a3cff, emissiveIntensity: 1.2, roughness: 0.35, metalness: 0.7 });
  const rings = [];
  for (const [r, rx, rz] of [[2.3, 0.4, 0.2], [2.9, 1.1, -0.5], [1.8, -0.7, 0.9]]) {
    const ring = mesh(torus(r, 0.11, 36), ringMat, 0, 0, 0);
    ring.rotation.set(rx, rz, 0); rings.push(ring); g.add(ring);
  }
  // extra shards
  for (let i = 0; i < 7; i++) {
    const s = shadowed(mesh(dode(0.3), inner.flashMats[0], 0, 0, 0));
    inner.shards.push(s); g.add(s);
  }
  return { ...inner, group: g, kind: 'colossus', rings, ringMat };
}

function buildBehemoth() {
  const g = new THREE.Group();
  const bodyMat = flashMat(0x5d7a44, 1);
  const darkMat = flashMat(0x4a3b2a, 1);
  const body = shadowed(mesh(sph(1, 18, 14), bodyMat, 0, 2.3, 0));
  body.scale.set(2.3, 1.8, 3.1); g.add(body);
  const head = new THREE.Group(); head.position.set(0, 1.7, 2.9); g.add(head);
  head.add(shadowed(mesh(sph(1.05, 16, 12), bodyMat, 0, 0, 0.3)));
  const snout = shadowed(mesh(box(1.1, 0.7, 0.9), darkMat, 0, -0.3, 1.1)); head.add(snout);
  for (const s of [-1, 1]) {
    const tusk = mesh(cone(0.14, 0.9, 6), std(0xe8e0c8, 0.6), 0.45 * s, -0.35, 1.35);
    tusk.rotation.x = Math.PI * 0.62; head.add(tusk);
    const eye = mesh(sph(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: 0xaef29a }), 0.55 * s, 0.25, 0.95); head.add(eye);
  }
  const legs = [];
  for (const [lx, lz] of [[-1.4, 1.9], [1.4, 1.9], [-1.4, -2.0], [1.4, -2.0]]) {
    const legG = new THREE.Group(); legG.position.set(lx, 1.9, lz); g.add(legG);
    legG.add(shadowed(mesh(cyl(0.42, 0.52, 1.9, 8), darkMat, 0, -0.95, 0)));
    legG.add(shadowed(mesh(cyl(0.6, 0.68, 0.35, 8), bodyMat, 0, -1.85, 0.1)));
    legs.push(legG);
  }
  for (let i = 0; i < 5; i++) {
    const plate = shadowed(mesh(cone(0.55, 1.5, 6), darkMat, 0, 4.0 - Math.abs(i - 2) * 0.25, 1.6 - i * 0.85));
    plate.rotation.x = -0.5; g.add(plate);
    const tuft = mesh(sph(0.8, 10, 8), std(0x7fcf6a, 1), (i % 2 ? 0.8 : -0.8), 3.8, 1.2 - i * 0.8);
    tuft.scale.set(1, 0.6, 1); g.add(tuft);
  }
  const tail = new THREE.Group(); tail.position.set(0, 2.6, -3.0); g.add(tail);
  tail.add(shadowed(mesh(cyl(0.12, 0.3, 2.2, 6), darkMat, 0, -0.6, -0.9)));
  tail.children[0].rotation.x = 1.1;
  return { group: g, kind: 'behemoth', legs, head, tail, flashMats: [bodyMat] };
}

function buildStalker() {
  const g = new THREE.Group();
  const bodyMat = flashMat(0x4a3566, 0.7, 0.2);
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xb478ff });
  const body = shadowed(mesh(capsule(0.55, 1.5), bodyMat, 0, 1.35, 0));
  body.rotation.x = Math.PI / 2; body.scale.set(0.85, 1, 1); g.add(body);
  for (let i = -1; i <= 1; i++) {
    const rib = mesh(torus(0.52, 0.045, 18), glowMat, 0, 1.35, i * 0.7);
    rib.scale.set(0.85, 1, 1); g.add(rib);
  }
  const head = new THREE.Group(); head.position.set(0, 1.55, 1.55); g.add(head);
  head.add(shadowed(mesh(ico(0.5), bodyMat, 0, 0, 0.1)));
  const snout = mesh(cone(0.26, 0.9, 6), bodyMat, 0, -0.08, 0.55); snout.rotation.x = Math.PI / 2 + 0.2; head.add(snout);
  for (const s of [-1, 1]) {
    const ear = mesh(cone(0.11, 0.55, 5), bodyMat, 0.3 * s, 0.42, -0.1);
    ear.rotation.z = -0.5 * s; ear.rotation.x = -0.4; head.add(ear);
    const eye = mesh(sph(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xe0b3ff }), 0.24 * s, 0.08, 0.42); head.add(eye);
  }
  const legs = [];
  for (const [lx, lz] of [[-0.42, 0.8], [0.42, 0.8], [-0.42, -0.85], [0.42, -0.85]]) {
    const legG = new THREE.Group(); legG.position.set(lx, 1.15, lz); g.add(legG);
    legG.add(shadowed(mesh(capsule(0.11, 0.75), bodyMat, 0, -0.5, 0)));
    legs.push(legG);
  }
  const tailSegs = [];
  let parent = new THREE.Group(); parent.position.set(0, 1.5, -1.4); g.add(parent);
  for (let i = 0; i < 3; i++) {
    const seg = new THREE.Group(); seg.position.set(0, 0, i === 0 ? 0 : -0.75); parent.add(seg);
    seg.add(shadowed(mesh(capsule(0.12 - i * 0.03, 0.55), bodyMat, 0, 0, -0.35)));
    seg.children[0].rotation.x = Math.PI / 2;
    tailSegs.push(seg); parent = seg;
  }
  return { group: g, kind: 'stalker', legs, head, tailSegs, flashMats: [bodyMat] };
}

function buildFurnace() {
  const g = new THREE.Group();
  const bodyMat = flashMat(0x33262b, 1);
  const plateMat = flashMat(0x241c20, 0.9, 0.3);
  const body = shadowed(mesh(sph(1, 16, 12), bodyMat, 0, 2.0, 0));
  body.scale.set(1.9, 1.6, 2.5); g.add(body);
  const coreMat = new THREE.MeshStandardMaterial({ color: 0xff8c3a, emissive: 0xff5a14, emissiveIntensity: 2.2, roughness: 0.5 });
  const core = mesh(sph(0.85, 14, 12), coreMat, 0, 1.55, 2.15); core.scale.set(1, 0.9, 0.55); g.add(core);
  for (let i = 0; i < 6; i++) {
    const plate = shadowed(mesh(box(1.5 - (i % 2) * 0.4, 0.22, 1.1), plateMat, (i % 2 ? 0.9 : -0.9) * 0.7, 3.2 - Math.abs(i - 2.5) * 0.35, 1.4 - i * 0.55));
    plate.rotation.set(-0.5, 0, (i % 2 ? -1 : 1) * 0.35); g.add(plate);
  }
  const stacks = [];
  for (let i = -1; i <= 1; i++) {
    const st = shadowed(mesh(cyl(0.3, 0.4, 1.6, 8), plateMat, i * 0.9, 3.6, -1.4));
    g.add(st);
    const rim = mesh(torus(0.3, 0.05, 10), coreMat, i * 0.9, 4.4, -1.4); rim.rotation.x = Math.PI / 2; g.add(rim);
    stacks.push(new THREE.Vector3(i * 0.9, 4.5, -1.4));
  }
  const head = new THREE.Group(); head.position.set(0, 2.5, 2.5); g.add(head);
  head.add(shadowed(mesh(box(1.3, 0.85, 1.1), bodyMat, 0, 0, 0.2)));
  for (const s of [-1, 1]) {
    const horn = mesh(cone(0.16, 1.1, 6), plateMat, 0.7 * s, 0.55, -0.1);
    horn.rotation.z = -0.9 * s; head.add(horn);
    const eye = mesh(box(0.3, 0.07, 0.05), new THREE.MeshBasicMaterial({ color: 0xffb14a }), 0.3 * s, 0.12, 0.78); head.add(eye);
  }
  const legs = [];
  for (const [lx, lz] of [[-1.25, 1.5], [1.25, 1.5], [-1.25, -1.6], [1.25, -1.6]]) {
    const legG = new THREE.Group(); legG.position.set(lx, 1.7, lz); g.add(legG);
    legG.add(shadowed(mesh(cyl(0.4, 0.5, 1.7, 8), bodyMat, 0, -0.85, 0)));
    legs.push(legG);
  }
  return { group: g, kind: 'furnace', legs, head, coreMat, stacks, flashMats: [bodyMat] };
}

function buildPhantom() {
  const g = new THREE.Group();
  const robeMat = new THREE.MeshBasicMaterial({ color: 0x66d8ff, transparent: true, opacity: 0.5, depthWrite: false });
  const robe = mesh(cone(1.05, 2.7, 10), robeMat, 0, 0.4, 0); g.add(robe);
  const shoulders = mesh(sph(0.62, 12, 10), robeMat, 0, 1.65, 0); shoulders.scale.set(1.15, 0.7, 1); g.add(shoulders);
  const hood = mesh(sph(0.42, 12, 10), new THREE.MeshBasicMaterial({ color: 0x0a2a3a, transparent: true, opacity: 0.85 }), 0, 2.05, 0);
  hood.scale.set(1, 1.25, 1); g.add(hood);
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff66d8 });
  for (const s of [-1, 1]) g.add(mesh(sph(0.055, 8, 6), eyeMat, 0.15 * s, 2.05, 0.36));
  const core = mesh(sph(0.3, 12, 10), new THREE.MeshBasicMaterial({ color: 0xbdf6ff }), 0, 1.2, 0.15); g.add(core);
  const arms = [];
  for (const s of [-1, 1]) {
    const a = new THREE.Group(); a.position.set(0.55 * s, 1.7, 0); g.add(a);
    const sleeve = mesh(cone(0.16, 1.1, 6), robeMat, 0, -0.5, 0); sleeve.rotation.x = Math.PI; sleeve.rotation.z = 0.3 * s; a.add(sleeve);
    arms.push(a);
  }
  return { group: g, kind: 'phantom', core, arms, robeMat, flashMats: [robeMat] };
}

export function buildNPCMesh(color) {
  const g = new THREE.Group();
  const robeMat = std(color, 0.95);
  const robe = shadowed(mesh(cone(0.42, 1.25, 10), robeMat, 0, 0.62, 0)); g.add(robe);
  g.add(shadowed(mesh(capsule(0.2, 0.3), robeMat, 0, 1.15, 0)));
  const head = mesh(sph(0.16, 12, 10), std(0xd9a37a, 0.65), 0, 1.62, 0); g.add(head);
  const hood = mesh(torus(0.17, 0.05, 10), robeMat, 0, 1.66, 0); hood.rotation.x = Math.PI / 2.3; g.add(hood);
  return { group: g, kind: 'npc' };
}

export function buildShardMesh() {
  const g = new THREE.Group();
  const outer = mesh(octa(0.55), new THREE.MeshBasicMaterial({ color: 0x6fe3ff, transparent: true, opacity: 0.85 }), 0, 0, 0);
  const inner = mesh(octa(0.3), new THREE.MeshBasicMaterial({ color: 0xffffff }), 0, 0, 0);
  const ring = mesh(torus(0.85, 0.045, 28), new THREE.MeshStandardMaterial({ color: 0xd4af37, emissive: 0x8a6b1a, emissiveIntensity: 0.8, metalness: 0.9, roughness: 0.35 }), 0, 0, 0);
  ring.rotation.x = Math.PI / 2.6;
  g.add(outer, inner, ring);
  return { group: g, outer, inner, ring };
}

// Per-enemy animation driven by type + time + locomotion phase.
export function animateEnemyRig(rig, ctx) {
  const { time, phase, speed, hitFlash = 0 } = ctx;
  const t = time;
  switch (rig.kind) {
    case 'sentinel': case 'colossus': {
      rig.rocks.rotation.y = t * 0.7; rig.rocks.rotation.x = Math.sin(t * 0.4) * 0.25;
      rig.glow.scale.setScalar(1 + Math.sin(t * 3.2) * 0.14);
      rig.halo.rotation.z = t * 0.9; rig.halo.rotation.x = Math.PI / 2.4 + Math.sin(t * 0.6) * 0.25;
      rig.shards.forEach((s, i) => {
        const a = t * (0.7 + (i % 3) * 0.22) + (i / rig.shards.length) * Math.PI * 2;
        const r = rig.kind === 'colossus' ? 2.1 : 2.3;
        s.position.set(Math.cos(a) * r, Math.sin(t * 1.3 + i * 1.7) * 0.5, Math.sin(a) * r);
        s.rotation.x = t * 1.4 + i; s.rotation.y = t * 1.1 + i * 2;
      });
      if (rig.rings) rig.rings.forEach((r, i) => { r.rotation.x += 0.003 * (i + 1); r.rotation.y += 0.004 * (i + 1) * (i % 2 ? -1 : 1); });
      break;
    }
    case 'behemoth': {
      rig.legs.forEach((l, i) => { l.rotation.x = Math.sin(phase + (i === 0 || i === 3 ? 0 : Math.PI)) * clamp(speed / 4, 0, 1) * 0.4; });
      rig.head.rotation.x = Math.sin(t * 0.7) * 0.08 + Math.sin(phase) * 0.06;
      rig.tail.rotation.y = Math.sin(t * 1.1) * 0.3;
      break;
    }
    case 'stalker': {
      rig.legs.forEach((l, i) => { l.rotation.x = Math.sin(phase * 1.35 + (i === 0 || i === 3 ? 0 : Math.PI)) * clamp(speed / 8, 0, 1) * 0.75; });
      rig.head.rotation.x = Math.sin(phase * 1.35) * 0.08;
      rig.tailSegs.forEach((s, i) => { s.rotation.y = Math.sin(t * 2.4 - i * 0.7) * 0.28; s.rotation.x = Math.sin(t * 1.8 - i * 0.5) * 0.12; });
      break;
    }
    case 'furnace': {
      rig.legs.forEach((l, i) => { l.rotation.x = Math.sin(phase + (i === 0 || i === 3 ? 0 : Math.PI)) * clamp(speed / 6, 0, 1) * 0.3; });
      rig.coreMat.emissiveIntensity = 2.0 + Math.sin(t * 2.6) * 0.6;
      rig.head.rotation.x = Math.sin(t * 0.5) * 0.07;
      break;
    }
    case 'phantom': {
      rig.core.scale.setScalar(1 + Math.sin(t * 4) * 0.2);
      rig.arms.forEach((a, i) => { a.rotation.x = Math.sin(t * 2 + i * 2) * 0.35 - 0.3; a.rotation.z = (i ? -1 : 1) * (0.25 + Math.sin(t * 1.3 + i) * 0.15); });
      rig.group.position.x += Math.sin(t * 37) * 0.004; // glitch jitter (re-centered by sync placement each frame)
      break;
    }
  }
  // hit flash
  if (rig.flashMats.length) {
    const f = clamp(hitFlash * 4, 0, 1);
    for (const m of rig.flashMats) {
      if ('emissive' in m) { m.emissive.setRGB(f, f, f); }
      if (m.color && m.transparent) { /* phantom: pulse opacity handled by base mat */ }
    }
  }
}
