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
const capsule = (r, l) => geo(`cap${r},${l}`, () => new THREE.CapsuleGeometry(r, l, 5, 14));
const sph = (r, w = 16, h = 12) => geo(`sph${r},${w},${h}`, () => new THREE.SphereGeometry(r, w, h));
const ico = (r) => geo(`ico${r}`, () => new THREE.IcosahedronGeometry(r, 0));
const dode = (r) => geo(`dod${r}`, () => new THREE.DodecahedronGeometry(r, 0));
const box = (x, y, z) => geo(`box${x},${y},${z}`, () => new THREE.BoxGeometry(x, y, z));
const cyl = (rt, rb, h, s = 12) => geo(`cyl${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const cone = (r, h, s = 10) => geo(`cone${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s));
const octa = (r) => geo(`oct${r}`, () => new THREE.OctahedronGeometry(r, 0));
const torus = (r, t, s = 10) => geo(`tor${r},${t}`, () => new THREE.TorusGeometry(r, t, 8, s * 2));

function std(color, rough = 0.8, metal = 0.0, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, envMapIntensity: 0.55, ...extra });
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
// Anatomical procedural rigs: lathe-turned torsos (waist->chest->traps taper),
// tapered limbs with joint spheres, shaped heads (skull + jaw volume + brow +
// nose + ears), hero-specific gear. Proportions ~6.6 heads tall (Thor).
const HERO_PARAMS = {
  thor:     { R: 1.00, arm: 1.00, leg: 1.00, scale: 1.02, shoulderX: 0.345, hipX: 0.115, trapF: 0.85,
              skin: 0xe2ac7d, armor: 0x93a7c2, trim: 0xd4af37, cloth: 0x33404f, leather: 0x6b4a2f, hair: 0xa07c4b, eye: 0xbfe3ff },
  hulk:     { R: 1.38, arm: 1.52, leg: 1.42, scale: 1.13, shoulderX: 0.445, hipX: 0.165, trapF: 1.35,
              skin: 0x4f9a44, armor: 0x4a3b2a, trim: 0x2e2418, cloth: 0x53356e, leather: 0x3a2c1c, hair: 0x181818, eye: 0xffc266 },
  red_hulk: { R: 1.24, arm: 1.32, leg: 1.26, scale: 1.10, shoulderX: 0.415, hipX: 0.145, trapF: 1.10,
              skin: 0xa83c26, armor: 0x2c2c30, trim: 0x1f1f22, cloth: 0x42443a, leather: 0x2e2a24, hair: 0x241d18, eye: 0xffd27a },
};
const TORSO_PROFILE = [[0.02,-0.12],[0.15,-0.08],[0.205,-0.02],[0.22,0.06],[0.232,0.16],[0.25,0.28],[0.272,0.40],[0.28,0.47],[0.262,0.535],[0.215,0.59],[0.15,0.645],[0.105,0.69],[0.09,0.715]];
const torsoLathe = (R) => geo(`torso${R}`, () => new THREE.LatheGeometry(TORSO_PROFILE.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r * R), y)), 22));
const domeGeo = (key, r, theta) => geo(key, () => new THREE.SphereGeometry(r, 22, 14, 0, Math.PI * 2, 0, theta));

export function buildHeroMesh(heroId) {
  const P = HERO_PARAMS[heroId] || HERO_PARAMS.thor;
  const R = P.R, A = P.arm, L = P.leg;
  const skinMat = std(P.skin, 0.55);
  const armorMat = std(P.armor, heroId === 'thor' ? 0.38 : 0.85, heroId === 'thor' ? 0.85 : 0.15);
  const trimMat = std(P.trim, heroId === 'thor' ? 0.3 : 0.5, heroId === 'thor' ? 1.0 : 0.5);
  const clothMat = std(P.cloth, 0.9);
  const leatherMat = std(P.leather, 0.8);
  const hairMat = std(P.hair, 0.85);
  const darkMat = std(0x23242a, 0.6, 0.4);
  const mouthMat = std(0x33201c, 1);
  const eyeMat = new THREE.MeshBasicMaterial({ color: P.eye, toneMapped: false });
  const coreMat = new THREE.MeshStandardMaterial({ color: 0xff8c3a, emissive: 0xff5a1a, emissiveIntensity: 0.4, roughness: 0.5 });
  const M = (g, mat, x = 0, y = 0, z = 0) => shadowed(mesh(g, mat, x, y, z));

  const root = new THREE.Group();
  const hips = new THREE.Group(); hips.position.y = 0.95; root.add(hips);

  const thighMat = heroId === 'thor' ? clothMat : (heroId === 'hulk' ? skinMat : clothMat);
  const shinMat = heroId === 'thor' ? armorMat : (heroId === 'hulk' ? skinMat : clothMat);

  // ---- legs: tapered thigh/shin, knee ball, calf mass, shaped foot
  function leg(side) {
    const hip = new THREE.Group(); hip.position.set(P.hipX * side, -0.02, 0); hips.add(hip);
    hip.add(M(cyl(0.098 * L, 0.072 * L, 0.44, 16), thighMat, 0, -0.22, 0));
    hip.add(M(sph(0.07 * L, 16, 12), thighMat, 0, -0.44, 0));
    if (heroId === 'hulk') {
      // torn purple pants over the top of the thigh + jagged fringe
      hip.add(M(cyl(0.128 * L, 0.11 * L, 0.25, 16), clothMat, 0, -0.115, 0));
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const f = M(cone(0.036, 0.11, 5), clothMat, Math.sin(a) * 0.106 * L, -0.27, Math.cos(a) * 0.106 * L);
        f.rotation.set(Math.PI + Math.cos(a) * 0.3, 0, Math.sin(a) * 0.3);
        hip.add(f);
      }
    }
    const knee = new THREE.Group(); knee.position.y = -0.44; hip.add(knee);
    knee.add(M(cyl(0.064 * L, 0.046 * L, 0.40, 16), shinMat, 0, -0.20, 0));
    const calf = M(sph(0.068 * L, 16, 12), shinMat, 0, -0.09, -0.042 * L); calf.scale.set(0.85, 1.35, 0.85); knee.add(calf);
    if (heroId === 'thor') {
      const disc = M(cyl(0.058, 0.058, 0.025, 16), trimMat, 0, -0.005, 0.062); disc.rotation.x = Math.PI / 2; knee.add(disc);
    } else if (heroId === 'red_hulk') {
      const pad = M(box(0.105 * L, 0.14, 0.035), darkMat, 0, -0.01, 0.06); pad.rotation.x = 0.1; knee.add(pad);
    }
    // foot
    const foot = new THREE.Group(); foot.position.set(0, -0.42, 0.02); knee.add(foot);
    if (heroId === 'hulk') {
      const f = M(sph(0.095, 16, 12), skinMat, 0, -0.035, 0.05); f.scale.set(0.95, 0.5, 1.55); foot.add(f);
      for (const tx of [-0.048, 0, 0.048]) foot.add(M(sph(0.028, 10, 8), skinMat, tx, -0.05, 0.165));
    } else {
      const fmat = heroId === 'thor' ? armorMat : darkMat;
      const heel = M(sph(0.085 * L, 16, 12), fmat, 0, -0.03, 0.03); heel.scale.set(0.82, 0.55, 1.45); foot.add(heel);
      const toe = M(sph(0.06 * L, 14, 10), fmat, 0, -0.045, 0.12); toe.scale.set(0.95, 0.6, 0.95); foot.add(toe);
      if (heroId === 'thor') { const ring = M(torus(0.064, 0.014, 14), trimMat, 0, 0.035, 0.005); ring.rotation.x = Math.PI / 2; foot.add(ring); }
    }
    return { hip, knee };
  }
  const legL = leg(-1), legR = leg(1);

  // ---- pelvis + belt
  const pelvis = M(sph(0.205 * R, 20, 16), clothMat, 0, 0.02, 0); pelvis.scale.set(1.28, 0.78, 0.88); hips.add(pelvis);
  if (heroId === 'thor') {
    const belt = M(cyl(0.228 * R, 0.24 * R, 0.105, 20), leatherMat, 0, 0.10, 0); belt.scale.set(1.24, 1, 0.84); hips.add(belt);
    hips.add(M(box(0.12, 0.085, 0.035), trimMat, 0, 0.10, 0.20 * R));
    const skirtMat = std(0x6b4a2f, 0.85);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const holder = new THREE.Group(); holder.rotation.y = a; hips.add(holder);
      const strip = M(box(0.088, 0.24, 0.018), skirtMat, 0, -0.04, 0.235 * R);
      strip.rotation.x = -0.18; holder.add(strip);
    }
  } else if (heroId === 'red_hulk') {
    const belt = M(cyl(0.232 * R, 0.244 * R, 0.09, 20), leatherMat, 0, 0.10, 0); belt.scale.set(1.24, 1, 0.84); hips.add(belt);
    hips.add(M(box(0.1, 0.07, 0.03), darkMat, 0, 0.10, 0.205 * R));
    for (const s of [-1, 1]) {
      const pouch = M(box(0.09, 0.11, 0.05), clothMat, s * 0.21 * R, 0.0, 0.12 * R); pouch.rotation.y = -s * 0.5; hips.add(pouch);
    }
  }

  // ---- torso (lathe) + pectorals/abs + traps
  const torso = new THREE.Group(); torso.position.y = 0.06; hips.add(torso);
  const torsoMat = heroId === 'thor' ? armorMat : skinMat;
  const chest = M(torsoLathe(R), torsoMat, 0, 0, 0); chest.scale.set(1.24, 1, 0.84); torso.add(chest);
  if (heroId !== 'red_hulk') {
    for (const s of [-1, 1]) {
      const pec = M(sph(0.15 * R, 18, 14), torsoMat, s * 0.135 * R, heroId === 'hulk' ? 0.40 : 0.45, 0.145 * R);
      pec.scale.set(1.08, 0.88, 0.55); pec.rotation.x = -0.12; torso.add(pec);
    }
  }
  if (heroId === 'hulk') {
    const ragMat = std(0x6b543a, 1);
    const rag = M(cyl(0.285 * R, 0.30 * R, 0.20, 20), ragMat, 0, 0.47, 0);
    rag.scale.set(1.24, 1, 0.84); rag.material = ragMat.clone(); rag.material.side = THREE.DoubleSide; torso.add(rag);
    for (let i = 0; i < 7; i++) {
      const a = -0.9 + i * 0.3;
      const f = M(cone(0.04, 0.1, 5), ragMat, Math.sin(a) * 0.33 * R, 0.355, Math.cos(a) * 0.225 * R);
      f.rotation.set(Math.PI + Math.cos(a) * 0.25, 0, Math.sin(a) * 0.25); torso.add(f);
    }
    for (const ay of [0.26, 0.13]) {
      const ab = M(sph(0.11 * R, 14, 12), skinMat, 0, ay, 0.155 * R); ab.scale.set(1.05, 0.85, 0.42); torso.add(ab);
    }
  }
  if (heroId === 'red_hulk') {
    const vestMat = std(0x2c2c30, 0.9); vestMat.side = THREE.DoubleSide;
    const vest = M(geo(`vest${R}`, () => new THREE.CylinderGeometry(0.285 * R, 0.262 * R, 0.34, 20, 1, true)), vestMat, 0, 0.40, 0);
    vest.scale.set(1.24, 1, 0.84); torso.add(vest);
    for (const s of [-1, 1]) {
      const strap = M(box(0.07, 0.17, 0.02), vestMat, s * 0.155 * R, 0.59, 0.10 * R); strap.rotation.x = -0.5; torso.add(strap);
    }
  }
  if (heroId === 'thor') {
    for (const s of [-1, 1]) {
      const disc = M(cyl(0.068, 0.068, 0.035, 18), darkMat, s * 0.135, 0.455, 0.208); disc.rotation.x = Math.PI / 2 - 0.12; torso.add(disc);
      const core = M(cyl(0.036, 0.036, 0.045, 14), trimMat, s * 0.135, 0.455, 0.216); core.rotation.x = Math.PI / 2 - 0.12; torso.add(core);
      const pauldron = M(domeGeo('pauldron', 0.14, Math.PI * 0.58), armorMat, s * P.shoulderX, 0.50, 0);
      pauldron.scale.set(1.12, 0.95, 1.12); torso.add(pauldron);
      const rim = M(torus(0.1355, 0.013, 20), trimMat, s * P.shoulderX, 0.465, 0);
      rim.rotation.x = Math.PI / 2; rim.scale.set(1.12, 1.12, 1); torso.add(rim);
    }
    const strip = M(box(0.02, 0.3, 0.014), trimMat, 0, 0.40, 0.222); strip.rotation.x = -0.08; torso.add(strip);
    const collar = M(torus(0.125, 0.02, 18), trimMat, 0, 0.625, 0); collar.rotation.x = Math.PI / 2; collar.scale.set(1.1, 0.85, 1); torso.add(collar);
  }
  for (const s of [-1, 1]) {
    const trap = M(sph(0.165 * R * P.trapF, 16, 12), heroId === 'thor' ? armorMat : skinMat, s * 0.15 * R, 0.60, -0.015);
    trap.scale.set(1.3, 0.55, 0.95); trap.rotation.z = -s * 0.38; torso.add(trap);
  }

  // ---- cape (Thor): shaped plane, wider at the hem; clasps at the shoulders
  let cape = null, capeBase = null;
  if (heroId === 'thor') {
    const capeG = new THREE.Group(); capeG.position.set(0, 0.60, -0.165); torso.add(capeG);
    const cg = new THREE.PlaneGeometry(1.0, 1.34, 8, 10);
    cg.translate(0, -0.67, 0);
    const cp = cg.attributes.position;
    for (let i = 0; i < cp.count; i++) {
      const hang = clamp(-cp.getY(i) / 1.34, 0, 1);
      cp.setX(i, cp.getX(i) * (0.72 + hang * 0.55));
      cp.setZ(i, hang * hang * 0.05);
    }
    capeBase = cp.array.slice();
    const capeMat = std(0x8f1620, 0.75); capeMat.side = THREE.DoubleSide; capeMat.envMapIntensity = 0.35;
    cape = new THREE.Mesh(cg, capeMat); cape.castShadow = true; capeG.add(cape);
    for (const s of [-1, 1]) {
      const clasp = M(cyl(0.045, 0.045, 0.028, 14), trimMat, s * 0.17, 0.60, -0.145);
      clasp.rotation.x = Math.PI / 2 + 0.4; torso.add(clasp);
    }
  }

  // ---- neck + head
  const neck = new THREE.Group(); neck.position.y = 0.60; torso.add(neck);
  neck.add(M(cyl(0.082 * R, 0.095 * R, 0.17, 14), skinMat, 0, 0.03, 0));
  const headG = new THREE.Group(); headG.position.y = 0.14; neck.add(headG);
  const skull = M(sph(0.132, 22, 18), skinMat, 0, 0.05, 0); skull.scale.set(0.94, 1.14, 1.0); headG.add(skull);
  const jawX = heroId === 'thor' ? 0.92 : heroId === 'hulk' ? 1.12 : 1.05;
  const jaw = M(sph(0.104, 18, 14), skinMat, 0, -0.048, 0.018); jaw.scale.set(jawX, 0.82, 0.95); headG.add(jaw);
  const nose = M(sph(0.027, 12, 10), skinMat, 0, -0.002, 0.122); nose.scale.set(0.8, 1.15, 0.9); headG.add(nose);
  const browShelf = M(sph(0.05, 14, 10), skinMat, 0, 0.072, 0.10); browShelf.scale.set(2.1, 0.55, 0.75); headG.add(browShelf);
  for (const s of [-1, 1]) {
    const eye = mesh(sph(0.017, 10, 8), eyeMat, s * 0.051, 0.042, 0.116); eye.scale.set(1.35, 0.7, 0.55); headG.add(eye);
    const ear = M(sph(0.03, 10, 8), skinMat, s * 0.117, 0.015, 0); ear.scale.set(0.45, 0.85, 0.65); headG.add(ear);
  }
  if (heroId === 'hulk') {
    for (const s of [-1, 1]) {
      const brow = M(box(0.085, 0.028, 0.03), skinMat, s * 0.048, 0.088, 0.115); brow.rotation.z = -s * 0.45; brow.rotation.y = s * 0.2; headG.add(brow);
    }
    const mouth = M(box(0.095, 0.028, 0.02), mouthMat, 0, -0.072, 0.108); mouth.rotation.x = 0.25; headG.add(mouth);
    const teeth = M(box(0.08, 0.016, 0.012), std(0xe6dcc2, 0.5), 0, -0.066, 0.114); teeth.rotation.x = 0.25; headG.add(teeth);
    const hairTop = M(sph(0.14, 18, 12), hairMat, 0, 0.115, -0.01); hairTop.scale.set(1.0, 0.6, 1.0); headG.add(hairTop);
  } else if (heroId === 'red_hulk') {
    const brow = M(box(0.17, 0.03, 0.03), skinMat, 0, 0.088, 0.115); brow.rotation.x = 0.15; headG.add(brow);
    const mouth = M(box(0.075, 0.014, 0.015), mouthMat, 0, -0.07, 0.112); mouth.rotation.x = 0.25; headG.add(mouth);
    const hairTop = M(sph(0.142, 18, 12), hairMat, 0, 0.11, -0.012); hairTop.scale.set(1.0, 0.68, 1.0); headG.add(hairTop);
  } else {
    // Thor: long hair (cap + backfall + side locks), beard volume, winged helm
    const cap = M(sph(0.14, 20, 16), hairMat, 0, 0.095, -0.04); cap.scale.set(1.0, 0.98, 1.02); headG.add(cap);
    for (const s of [-1, 1]) {
      const lock = M(cyl(0.048, 0.032, 0.30, 10), hairMat, s * 0.112, -0.03, 0.015); lock.rotation.z = -s * 0.06; headG.add(lock);
    }
    const backfall = M(cyl(0.105, 0.055, 0.36, 12), hairMat, 0, -0.05, -0.105); backfall.rotation.x = 0.12; headG.add(backfall);
    const beard = M(sph(0.092, 16, 12), hairMat, 0, -0.088, 0.052); beard.scale.set(0.98, 0.9, 0.82); headG.add(beard);
    const helm = M(domeGeo('helm', 0.152, Math.PI * 0.52), trimMat, 0, 0.085, -0.015); helm.scale.set(0.99, 1.05, 1.02); headG.add(helm);
    const band = M(torus(0.1515, 0.016, 20), trimMat, 0, 0.076, -0.015); band.rotation.x = Math.PI / 2; band.scale.set(0.99, 1.02, 1); headG.add(band);
    const guard = M(box(0.034, 0.085, 0.014), trimMat, 0, 0.035, 0.142); guard.rotation.x = -0.08; headG.add(guard);
    for (const s of [-1, 1]) {
      const wingG = new THREE.Group(); wingG.position.set(s * 0.14, 0.17, -0.01); headG.add(wingG);
      const w1 = M(cone(0.042, 0.27, 6), trimMat, 0, 0.10, 0); w1.rotation.z = -1.05 * s; w1.scale.set(1, 1, 0.42); wingG.add(w1);
      const w2 = M(cone(0.034, 0.21, 6), trimMat, s * 0.03, 0.06, -0.02); w2.rotation.z = -0.72 * s; w2.scale.set(1, 1, 0.42); wingG.add(w2);
      const w3 = M(cone(0.028, 0.17, 6), trimMat, s * 0.045, 0.02, -0.03); w3.rotation.z = -0.4 * s; w3.scale.set(1, 1, 0.42); wingG.add(w3);
    }
  }

  // ---- arms: deltoid ball, tapered upper arm, elbow, mass forearm, shaped hand
  function arm(side, withHammer) {
    const sh = new THREE.Group(); sh.position.set(P.shoulderX * side, 0.50, 0); torso.add(sh);
    const delt = M(sph(0.105 * A, 18, 14), skinMat, 0, -0.02, 0); delt.scale.set(1, 1.18, 1); sh.add(delt);
    sh.add(M(cyl(0.072 * A, 0.056 * A, 0.34, 16), skinMat, 0, -0.19, 0));
    sh.add(M(sph(0.054 * A, 14, 12), skinMat, 0, -0.36, 0));
    if (heroId === 'thor') {
      const sleeve = M(torus(0.068, 0.016, 14), trimMat, 0, -0.30, 0); sleeve.rotation.x = Math.PI / 2; sh.add(sleeve);
    }
    const el = new THREE.Group(); el.position.y = -0.36; sh.add(el);
    el.add(M(cyl(0.058 * A, 0.042 * A, 0.32, 16), skinMat, 0, -0.16, 0));
    if (heroId === 'hulk') {
      const mass = M(sph(0.085 * A, 16, 12), skinMat, 0, -0.09, 0); mass.scale.set(1, 1.25, 1); el.add(mass);
    }
    if (heroId === 'thor') {
      el.add(M(cyl(0.066, 0.056, 0.15, 14), trimMat, 0, -0.235, 0));
      const ring = M(torus(0.06, 0.012, 12), armorMat, 0, -0.165, 0); ring.rotation.x = Math.PI / 2; el.add(ring);
    }
    if (heroId === 'red_hulk') {
      el.add(M(cyl(0.062 * A, 0.054 * A, 0.07, 14), darkMat, 0, -0.27, 0));
      for (let i = 0; i < 3; i++) {
        const crack = mesh(box(0.014, 0.075, 0.006), coreMat, side * 0.012 * (i - 1), -0.10 - i * 0.07, 0.052 * A);
        crack.rotation.z = (i - 1) * 0.5; crack.rotation.x = 0.15; el.add(crack);
      }
    }
    const hand = new THREE.Group(); hand.position.y = -0.33; el.add(hand);
    const palm = M(sph(0.06 * A, 14, 12), skinMat, 0, -0.045, 0); palm.scale.set(0.95, 1.1, 0.6); hand.add(palm);
    const fingers = M(sph(0.052 * A, 14, 12), skinMat, 0, -0.105, 0.008); fingers.scale.set(1.05, 0.75, 0.62); hand.add(fingers);
    const thumb = M(capsule(0.018 * A, 0.045), skinMat, -side * 0.048 * A, -0.05, 0.03);
    thumb.rotation.set(-0.4, 0, side * 0.7); hand.add(thumb);
    let hammer = null;
    if (withHammer) {
      hammer = new THREE.Group(); hammer.position.set(0, -0.05, 0.01); hammer.rotation.set(0.5, 0, 0.08); hand.add(hammer);
      const wrapMat = std(0x3a2a18, 0.9);
      hammer.add(M(cyl(0.024, 0.03, 0.46, 10), leatherMat, 0, -0.17, 0));
      for (let i = 0; i < 4; i++) {
        const wrap = M(torus(0.031, 0.009, 8), wrapMat, 0, -0.06 - i * 0.08, 0); wrap.rotation.x = Math.PI / 2; hammer.add(wrap);
      }
      hammer.add(M(sph(0.034, 12, 10), trimMat, 0, 0.07, 0));
      const steel = std(0xaebfd2, 0.32, 0.9);
      const headG2 = new THREE.Group(); headG2.position.y = -0.42; hammer.add(headG2);
      headG2.add(M(box(0.33, 0.155, 0.155), steel, 0, 0, 0));
      for (const s of [-1, 1]) {
        headG2.add(M(box(0.045, 0.18, 0.18), steel, s * 0.16, 0, 0));
        headG2.add(M(box(0.018, 0.165, 0.165), std(0xc7d6e8, 0.25, 0.9), s * 0.19, 0, 0));
      }
      const runeMat = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, emissive: 0x4db8ff, emissiveIntensity: 2.2, roughness: 0.4 });
      headG2.add(mesh(box(0.335, 0.045, 0.16), runeMat, 0, 0, 0));
    }
    return { sh, el, hand, hammer };
  }
  const armL = arm(-1, false), armR = arm(1, heroId === 'thor');

  root.scale.setScalar(P.scale);
  const rig = {
    group: root, hips, torso, neck, headG, legL, legR, armL, armR, cape, capeBase,
    coreMat, eyeMat, heroId, _phase: 0, _cur: {},
    _breath: { m: chest, x: 1.24, z: 0.84 },
    mats: [skinMat, armorMat, trimMat, clothMat, hairMat, darkMat, leatherMat],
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
  rig.headG.rotation.y = D('headY', hasMovingTurn(ctx) ? clamp(ctx.turnRate * 0.3, -0.65, 0.65) : 0);

  // Red Hulk heat core glow
  if (rig.coreMat) rig.coreMat.emissiveIntensity = 0.25 + heat * 2.4 + Math.sin(time * 9) * heat * 0.5;

  // subtle idle breathing on the chest lathe
  if (rig._breath) {
    const b = 1 + (st === 'idle' ? Math.sin(time * 1.5) * 0.018 : Math.sin(time * 3.2) * 0.006);
    rig._breath.m.scale.set(rig._breath.x * b, 1, rig._breath.z * b);
  }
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
  const robe = M2(geo('npcrobe', () => new THREE.LatheGeometry(
    [[0.02, 0], [0.30, 0.02], [0.26, 0.3], [0.205, 0.7], [0.19, 1.05], [0.215, 1.25], [0.12, 1.42]].map(([r, y]) => new THREE.Vector2(r, y)), 16)), robeMat, 0, 0, 0);
  robe.scale.set(1, 1, 0.85); g.add(robe);
  const belt = M2(torus(0.20, 0.025, 14), std(0x4a3520, 0.9), 0, 0.98, 0); belt.rotation.x = Math.PI / 2; belt.scale.set(1, 0.85, 1); g.add(belt);
  const skinM = std(0xd9a37a, 0.65);
  for (const s of [-1, 1]) {
    const armN = M2(cyl(0.045, 0.034, 0.5, 10), robeMat, s * 0.20, 1.05, 0.02);
    armN.rotation.set(-0.25, 0, -s * 0.18); g.add(armN);
    g.add(M2(sph(0.038, 10, 8), skinM, s * 0.24, 0.82, 0.09));
  }
  const head = M2(sph(0.125, 16, 12), skinM, 0, 1.56, 0); head.scale.set(0.92, 1.12, 0.98); g.add(head);
  const hood = M2(domeGeo('npchood', 0.15, Math.PI * 0.62), robeMat, 0, 1.60, -0.015); hood.scale.set(1, 1.12, 1.05); g.add(hood);
  return { group: g, kind: 'npc' };
}
function M2(geometry, material, x = 0, y = 0, z = 0) { return shadowed(mesh(geometry, material, x, y, z)); }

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
