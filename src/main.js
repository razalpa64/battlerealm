// MARVEL BATTLEWORLD — Sovereign Realms · browser entry point.
// Presentation + UI layer: menus, HUD, minimap, settings, save/load UI, touch
// controls, WebAudio synth cues, and the in-browser GPU benchmark. All gameplay
// simulation lives in src/game (shared with the Node benchmark harness).
import { Game } from './game/orchestrator.js';
import { Renderer } from './render/renderer.js';
import { InputManager } from './core/input.js';
import { GameLoop } from './core/loop.js';
import { SaveManager } from './core/save.js';
import { HERO_DEFS } from './game/heroes.js';
import { REGIONS } from './game/world.js';
import { CINEMATICS } from './game/cinematics.js';
import { ENDINGS, CHAPTERS } from './game/story.js';
import { clamp } from './core/mathx.js';

const $ = (id) => document.getElementById(id);
const dummyInput = { axes: { moveX: 0, moveY: 0 }, pressed: () => false, held: () => false, mouse: { dx: 0, dy: 0, x: 0, y: 0 } };
const isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
if (isTouch) document.body.classList.add('touch');

const saves = new SaveManager();
const input = new InputManager();
let mode = 'menu';            // 'menu' | 'playing'
let panelOpen = null;         // screen id currently open (over HUD/menu)
let paused = false;
let selectedHero = 'thor';
let uiPresetName = 'Auto';
let perfHudOn = false;
let lastDensity = null;
let settingsReturn = 'main-menu';
let mapReturn = 'main-menu';
let fpsEma = 60;
let autoQTimer = 0, autoQCooldown = 0;
let rebindArmed = null;
let dialogueTimer = 0, dialogueText = '';

let game = new Game({ heroId: 'thor', input: dummyInput, preset: 'Auto' });
const renderer = new Renderer($('game-canvas'), game, game.config.settings);
renderer.setPreviewMode(true);

// ------------------------------------------------------------ settings (persisted)
function persistSettings() {
  saves.write('settings', { config: game.config.serialize(), bindings: input.bindings, uiPreset: uiPresetName });
}
function applyUserSettings(saved) {
  if (!saved) return;
  if (saved.config) {
    game.config.load(saved.config);
    game.fx.accessibility = game.config.accessibility;
    game.fx.setQuality(game.config.settings.effectsQuality);
    for (const [k, v] of Object.entries(game.config.audio || {})) game.audio.setBus(k, v);
    uiPresetName = saved.uiPreset || 'Auto';
  }
  if (saved.bindings) for (const [a, codes] of Object.entries(saved.bindings)) { if (input.bindings[a]) input.remap(a, codes); }
  applyAccessibilityToDom();
  renderer.applyPreset(game.config.settings);
  lastDensity = game.config.settings.vegetationDensity;
  for (const [k, v] of Object.entries(game.config.audio || {})) game.audio.setBus(k, v);
}
function applyAccessibilityToDom() {
  const a = game.config.accessibility;
  document.body.classList.toggle('reduced-flash', !!a.reducedFlashing);
  document.body.classList.toggle('high-contrast', !!a.highContrast);
  if (a.colorBlindMode && a.colorBlindMode !== 'none') document.body.dataset.cb = a.colorBlindMode;
  else delete document.body.dataset.cb;
  document.documentElement.style.setProperty('--subscale', a.subtitleSize || 1);
}
function applyGraphics(persist = true) {
  const s = game.config.settings;
  renderer.applyPreset(s);
  game.fx.setQuality(s.effectsQuality);
  if (lastDensity !== s.vegetationDensity) { renderer.setVegetationDensity(s.vegetationDensity); lastDensity = s.vegetationDensity; }
  if (persist) persistSettings();
}

// ------------------------------------------------------------ audio (original synth cues, no licensed audio)
let actx = null, masterGain = null, padGain = null, padOsc = [], voiceCount = 0;
const REGION_ROOTS = { thunderlands: 110, savage_expanse: 98, crimson_wastes: 82.4, neon_convergence: 130.8, hollow_reach: 146.8, convergence: 110 };
function ensureAudio() {
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  try {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = actx.createGain(); masterGain.gain.value = game.config.audio.master || 1;
    masterGain.connect(actx.destination);
    // ambient pad
    padGain = actx.createGain(); padGain.gain.value = 0.05 * (game.config.audio.music ?? 1);
    const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    padGain.connect(lp); lp.connect(masterGain);
    const root = REGION_ROOTS[game.regionId] || 110;
    for (const mult of [1, 1.5, 2.02]) {
      const o = actx.createOscillator(); o.type = 'triangle'; o.frequency.value = root * mult;
      o.connect(padGain); o.start(); padOsc.push(o);
    }
  } catch (_) { actx = null; }
}
function setPadRoot(regionId) {
  if (!actx || !padOsc.length) return;
  const root = REGION_ROOTS[regionId] || 110;
  padOsc.forEach((o, i) => o.frequency.setTargetAtTime(root * [1, 1.5, 2.02][i], actx.currentTime, 1.2));
}
function playCue(p) {
  if (!actx || voiceCount > 12) return;          // bounded polyphony (voice limits)
  const { cue, gain } = p;
  const t = actx.currentTime;
  const o = actx.createOscillator(); o.type = cue.type; o.frequency.value = cue.freq;
  const g = actx.createGain();
  const vol = clamp(cue.gain * (gain ?? 1) * (game.config.audio.master || 1), 0, 0.6);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + cue.dur);
  o.connect(g); g.connect(masterGain);
  voiceCount++;
  o.onended = () => { voiceCount--; };
  o.start(t); o.stop(t + cue.dur + 0.05);
}
window.addEventListener('pointerdown', ensureAudio);
window.addEventListener('keydown', ensureAudio);

// ------------------------------------------------------------ game bus bindings (per Game instance)
let busOffs = [];
function bindGameBus(g) {
  for (const off of busOffs) off();
  busOffs = [];
  const on = (t, f) => busOffs.push(g.bus.on(t, f));
  on('toast', ({ text }) => showToast(text));
  on('dialogue', ({ name, text }) => { dialogueText = `${name}: “${text}”`; dialogueTimer = 4.5; });
  on('audio:cue', (p) => playCue(p));
  on('game:victory', (p) => showVictory(p));
  on('player:defeated', () => { if (mode === 'playing') setScreen('defeat-screen'); });
  on('world:region-changed', ({ regionId }) => { setPadRoot(regionId); });
  on('world:event', ({ kind }) => showToast(kind === 'storm_anomaly' ? '⚡ Storm anomaly — the skies surge… guardians stir.' : '🌀 Rift surge — reality nearby thins…'));
  on('enemy:damage', ({ id, amount }) => applyStrengthBonus(id, amount));
}

function applyStrengthBonus(enemyId, amount) {
  const str = game.progression.attributes?.strength || 0;
  const frac = clamp((str - 10) * 0.02, 0, 0.6);
  const skillBonus = (game.progression.skills?.storm1 ? 0.15 : 0) + (game.progression.skills?.phys1 ? 0.15 : 0) + (game.progression.skills?.as1 ? 0.15 : 0);
  const total = frac + skillBonus;
  if (total <= 0) return;
  const e = game.enemies.find((x) => x.id === enemyId);
  if (e) e.hp -= amount * total;
}

function swapToGame(g) {
  bindGameBus(g);
  renderer.setGame(g);
  renderer.setHero(g.heroId);
  renderer.buildRegion(g.regionId);
  game = g;
  game.fx.setQuality(game.config.settings.effectsQuality);
  renderer.applyPreset(game.config.settings);
  lastDensity = game.config.settings.vegetationDensity;
  applyAccessibilityToDom();
  refreshContinue();
}
function carrySettingsTo(g) {
  g.config.load(game.config.serialize());
  g.fx.accessibility = g.config.accessibility;
  for (const [k, v] of Object.entries(g.config.audio || {})) g.audio.setBus(k, v);
}

// ------------------------------------------------------------ screens
const SCREENS = ['main-menu', 'hero-select', 'pause-menu', 'map-overlay', 'progression-panel', 'settings-panel', 'load-panel', 'gallery-panel', 'benchmark-panel', 'credits-panel', 'victory-screen', 'defeat-screen'];
function setScreen(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  panelOpen = id;
  $('hud').classList.toggle('hidden', mode !== 'playing');
}
function openPanel(id) { setScreen(id); }
function closePanels() {
  if (mode === 'playing') { setScreen(panelOpen === 'settings-panel' && settingsReturn === 'pause-menu' ? 'pause-menu' : null); }
  else setScreen('main-menu');
}
function refreshContinue() { $('menu-continue').disabled = !saves.exists('autosave'); }

function fadeTransition(text, mid) {
  return new Promise((res) => {
    const fade = $('fade'), label = $('loading-label');
    label.textContent = text; label.classList.remove('hidden');
    fade.classList.add('on');
    setTimeout(() => { mid?.(); setTimeout(() => { fade.classList.remove('on'); label.classList.add('hidden'); res(); }, 120); }, 480);
  });
}

// ------------------------------------------------------------ toasts / dialogue
function showToast(text) {
  const box = $('toasts');
  while (box.children.length >= 4) box.firstChild.remove();
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.classList.add('fade'), 3200);
  setTimeout(() => el.remove(), 3800);
}

// ------------------------------------------------------------ hero select
const ABILITY_ICONS = { thor_jab: '👊', thor_hammer: '🔨', thor_strike: '⚡', thor_dash: '💨', thor_flight: '🕊️', thor_tempest: '🌩️', hulk_slam: '👊', hulk_crash: '💥', hulk_quake: '🌋', hulk_leap: '⬆️', hulk_wall: '🛡️', hulk_rampage: '🦍', red_punch: '👊', red_searing: '🔥', red_meteor: '☄️', red_charge: '💨', red_vent: '♨️', red_overload: '🌋' };
function buildHeroCards() {
  const wrap = $('hero-cards');
  wrap.innerHTML = '';
  const attrNames = [['vitality', 'VIT'], ['strength', 'STR'], ['agility', 'AGI'], ['endurance', 'END'], ['focus', 'FOC'], ['cosmic', 'COS']];
  for (const [id, def] of Object.entries(HERO_DEFS)) {
    const card = document.createElement('div');
    card.className = 'hero-card' + (id === selectedHero ? ' selected' : '');
    card.dataset.hero = id;
    const stats = attrNames.map(([k, label]) => {
      const v = def.attributes[k] || 0;
      return `<div class="stat-row"><span class="stat-name">${label}</span><span class="stat-bar"><span class="stat-fill" style="width:${clamp(v / 18 * 100, 4, 100)}%;display:block"></span></span><span>${v}</span></div>`;
    }).join('');
    card.innerHTML = `<h3>${def.name.toUpperCase()}</h3><div class="hero-title">${def.title}</div><p>${def.description}</p>
      <div class="hero-region">ORIGIN — ${REGIONS[def.startingRegion].name.toUpperCase()}</div>${stats}
      <div class="hero-mot">“${def.motivation}”</div>`;
    card.addEventListener('click', () => selectHero(id));
    wrap.appendChild(card);
  }
}
function selectHero(id) {
  selectedHero = id;
  document.querySelectorAll('.hero-card').forEach((c) => c.classList.toggle('selected', c.dataset.hero === id));
  if (game.heroId !== id) {
    const g = new Game({ heroId: id, input: dummyInput, preset: uiPresetName });
    carrySettingsTo(g);
    swapToGame(g);
  }
  showToast(`${HERO_DEFS[id].name} — ${HERO_DEFS[id].title}`);
}

// ------------------------------------------------------------ game flow
async function startNewGame(heroId) {
  await fadeTransition(`ENTERING ${REGIONS[HERO_DEFS[heroId].startingRegion].name.toUpperCase()}…`, null);
  const g = new Game({ heroId, input: dummyInput, preset: uiPresetName });
  carrySettingsTo(g);
  swapToGame(g);
  beginPlay();
  g.save.write('autosave', g.snapshot());
  g.startIntro();
  showToast('Chapter 1 — A World of Many Skies');
}
function loadFromSlot(slot) {
  const data = saves.read(slot);
  if (!data || !data.heroId) { showToast('No save data found in that slot.'); return; }
  const g = new Game({ heroId: data.heroId, regionId: data.regionId, input: dummyInput, preset: uiPresetName });
  carrySettingsTo(g);
  swapToGame(g);
  g.restore(data);
  beginPlay();
  showToast(`Welcome back, ${g.hero.name}.`);
}
function beginPlay() {
  mode = 'playing';
  game.input = input;
  renderer.setPreviewMode(false);
  renderer.snapCamera();
  setScreen(null);
  buildAbilityChips();
  refreshContinue();
}
function quitToMenu(save = true) {
  if (save) game.save.write('autosave', game.snapshot());
  mode = 'menu';
  game.input = dummyInput;
  renderer.setPreviewMode(true);
  renderer.snapCamera();
  setScreen('main-menu');
  refreshContinue();
}

// ------------------------------------------------------------ HUD
let chips = [];
function buildAbilityChips() {
  const wrap = $('abilities');
  wrap.innerHTML = '';
  chips = [];
  const slots = game.slots;
  const defs = [[slots.light, 'LMB'], [slots.heavy, 'RMB'], [slots.a1, 'Q'], [slots.a2, 'R'], [slots.a3, 'F'], [slots.a4, 'ULT']];
  for (const [id, key] of defs) {
    const def = game.abilities.defs.get(id);
    const el = document.createElement('div');
    el.className = 'ability-chip' + (id === slots.a4 ? ' ultimate' : '');
    el.innerHTML = `<div class="ab-icon">${ABILITY_ICONS[id] || '✦'}</div><div class="ab-key">${key}</div>`;
    el.title = def ? `${def.name} — ${def.description}` : id;
    wrap.appendChild(el);
    chips.push({ root: el, id, def });
  }
  buildHeroCardsSelectionFix();
}
function buildHeroCardsSelectionFix() { /* hero nameplate set in HUD tick */ }

const LANDMARK_NAMES = { thunderlands: 'the Storm Observatory', savage_expanse: 'the Great Tree', crimson_wastes: 'the Geothermal Works', neon_convergence: 'the Research Spire', hollow_reach: 'the Memory Portal', convergence: 'the Convergence Gate' };
function objectiveLine() {
  const qs = game.quests.getActive();
  const main = qs.find((q) => q.id === game.mainQuestId()) || qs.find((q) => q.id === 'confront_colossus');
  if (!main) return { title: 'Free Roam', text: 'The realms are yours to explore.', sub: `${game.kills} defeated · ${CHAPTERS[game.story.chapter]?.title || ''}` };
  for (const o of main.objectives) {
    if (o.done) continue;
    if (o.id === 'reach_landmark') {
      const d = Math.round(Math.hypot(game.hero.position.x - game.landmarkPoint.x, game.hero.position.z - game.landmarkPoint.z));
      return { title: main.title, text: `Reach ${LANDMARK_NAMES[game.regionId] || 'the landmark'}`, sub: `${d} m` };
    }
    if (o.id.startsWith('slay_')) {
      const type = o.id.slice(5);
      return { title: main.title, text: `Defeat ${game.enemies.filter((e) => e.type === type).map((e) => e.name)[0] || 'guardians'}`, sub: `${o.current} / ${o.target}` };
    }
    if (o.id === 'claim_shard') return { title: main.title, text: 'Claim the Resonance Shard', sub: 'Search the citadel plaza' };
    if (o.id === 'defeat_colossus') return { title: main.title, text: 'Defeat the Astral Colossus', sub: 'Enter the Convergence Gate to the north' };
  }
  return { title: main.title, text: 'Continue', sub: '' };
}

let minimapTimer = 0, perfTimer = 0;
function hudUpdate(dt) {
  const h = game.hero;
  // cinematic letterbox + subtitles
  const inCine = game.cinematic.playing;
  const bossIntro = !!(game.boss && game.bossCtl?.intro && game.boss.alive);
  document.body.classList.toggle('cinematic', inCine || bossIntro);
  $('cinematic-skip').classList.toggle('hidden', !inCine);
  const sub = $('subtitle');
  if (inCine) sub.textContent = game.cinematic.getCurrentSubtitle();
  else if (dialogueTimer > 0 && mode === 'playing') sub.textContent = dialogueText;
  else sub.textContent = '';
  dialogueTimer = Math.max(0, dialogueTimer - dt);

  // fx overlays
  const a11y = game.config.accessibility;
  if (!a11y.reducedFlashing) {
    $('inversion-flash').style.opacity = clamp(game.fx.getInversion() * 1.7, 0, 0.85);
    $('burst-lines').classList.toggle('on', renderer.burstT > 0 && !a11y.reducedMotion);
  } else {
    $('inversion-flash').style.opacity = 0;
    $('burst-lines').classList.remove('on');
  }

  if (mode !== 'playing') return;
  $('hero-title').textContent = h.name.toUpperCase();
  $('hero-level').textContent = 'Lv ' + game.progression.level;
  $('hp-fill').style.transform = `scaleX(${clamp(h.hp / h.maxHp, 0, 1)})`;
  $('hp-num').textContent = `${Math.ceil(h.hp)}`;
  $('sta-fill').style.transform = `scaleX(${clamp(h.stamina / h.maxStamina, 0, 1)})`;
  const resKey = Object.keys(h.def.resources)[0];
  const resLabel = { storm: 'STORM', rage: 'RAGE', heat: 'HEAT' }[resKey] || resKey.toUpperCase();
  $('res-label').textContent = resLabel;
  const resFrac = clamp((h.resources[resKey] || 0) / (h.resourceMax[resKey] || 100), 0, 1);
  $('res-fill').style.transform = `scaleX(${resFrac})`;
  $('res-num').textContent = `${Math.round(h.resources[resKey] || 0)}`;
  document.body.classList.toggle('res-heat', resKey === 'heat');
  document.body.classList.toggle('hot', resKey === 'heat' && (h.resources.heat || 0) > 75);

  for (const chip of chips) {
    const rt = game.abilities.getRuntime(h, chip.id);
    const frac = chip.def && chip.def.cooldown > 0 && rt ? clamp(rt.cooldownRemaining / chip.def.cooldown, 0, 1) : 0;
    chip.root.style.setProperty('--cd', frac);
    chip.root.classList.toggle('locked', !rt?.unlocked);
    let poor = false;
    if (chip.def?.resource) poor = (h.resources[chip.def.resource] || 0) < chip.def.cost;
    if (chip.id === 'red_overload') poor = (h.resources.heat || 0) < 60;
    chip.root.classList.toggle('poor', poor);
  }

  const obj = objectiveLine();
  $('quest-title').textContent = obj.title;
  $('objective-text').textContent = obj.text;
  $('objective-sub').textContent = obj.sub;

  const bossAlive = game.boss && game.boss.alive && game.bossSpawned;
  $('boss-bar').classList.toggle('hidden', !bossAlive);
  if (bossAlive) {
    $('boss-fill').style.transform = `scaleX(${clamp(game.boss.hp / game.boss.maxHp, 0, 1)})`;
    $('boss-phase').textContent = 'Phase ' + ['I', 'II', 'III'][game.bossCtl.phase - 1];
  }

  $('region-label').textContent = REGIONS[game.regionId].name.toUpperCase();
  const wkind = game.weather.kind;
  const wicon = { storm: '⛈', ash: '🌋', pollen: '🍃', data: '▦' }[wkind] || '✦';
  $('weather-label').textContent = `${wicon} ${wkind === 'storm' ? Math.round((game.weather.storm || 0) * 100) + '% storm' : wkind}`;

  // interact prompt
  let prompt = '';
  if (game.shard && !game.shard.collected && Math.hypot(game.shard.position.x - h.position.x, game.shard.position.z - h.position.z) < 5.5) prompt = '<b>E</b> — Claim the Resonance Shard';
  else {
    const npc = game.npcs.find((n) => Math.hypot(n.position.x - h.position.x, n.position.z - h.position.z) < 3.6);
    if (npc) prompt = `<b>E</b> — Speak with ${npc.name}`;
  }
  const ip = $('interact-prompt');
  ip.classList.toggle('hidden', !prompt);
  if (prompt) ip.innerHTML = prompt;

  minimapTimer -= dt;
  if (minimapTimer <= 0) { minimapTimer = 0.12; drawMinimap(); }

  perfTimer -= dt;
  if (perfHudOn && perfTimer <= 0) {
    perfTimer = 0.25;
    const s = game.perf.summary();
    $('perf-hud').textContent =
`FPS ${Math.round(fpsEma)}  frame ${s.render.avg ? s.render.avg.toFixed(1) : '—'} ms
sim avg ${s.sim.avg.toFixed(2)} ms  p95 ${s.sim.p95.toFixed(2)} ms
draw calls ${lastStats.calls}  tris ${(lastStats.triangles / 1000).toFixed(0)}k
agents ${s.activeAgents}  physics ${s.activePhysics}
particles ${s.particles}  heap ${s.memMB} MB
${game.config.presetName} · ${Math.round((game.config.settings.resolutionScale || 1) * 100)}% res · region ${game.regionId}`;
  }
}

function drawMinimap() {
  const cv = $('minimap');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, C = W / 2, range = (game.terrain?.size || 1200) / 2;
  const sc = (C - 8) / range;
  const mx = (x) => C + x * sc, mz = (z) => C + z * sc;
  ctx.clearRect(0, 0, W, W);
  ctx.save();
  ctx.beginPath(); ctx.arc(C, C, C - 2, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = 'rgba(16,20,40,0.92)'; ctx.fillRect(0, 0, W, W);
  // settlement ring
  ctx.strokeStyle = 'rgba(212,175,55,0.5)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(mx(0), mz(0), 44 * sc, 0, Math.PI * 2); ctx.stroke();
  // landmark star
  if (game.landmarkPoint) {
    ctx.fillStyle = '#ffd97a';
    const lx = mx(game.landmarkPoint.x), ly = mz(game.landmarkPoint.z);
    ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('★', lx, ly + 4);
  }
  // gate / boss
  if (game.shardCollected && !game.bossDefeated) {
    ctx.fillStyle = '#c08bff';
    const gx = mx(game.gatePos.x), gy = mz(game.gatePos.z);
    ctx.save(); ctx.translate(gx, gy); ctx.rotate(Math.PI / 4); ctx.fillRect(-4, -4, 8, 8); ctx.restore();
  }
  if (game.boss && game.boss.alive) {
    ctx.fillStyle = '#ff5a4a';
    ctx.beginPath(); ctx.arc(mx(game.boss.position.x), mz(game.boss.position.z), 4, 0, Math.PI * 2); ctx.fill();
  }
  // shard
  if (game.shard && !game.shard.collected) {
    ctx.fillStyle = '#6fe3ff';
    const sx = mx(game.shard.position.x), sy = mz(game.shard.position.z);
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(Math.PI / 4); ctx.fillRect(-3, -3, 6, 6); ctx.restore();
  }
  // npcs + enemies
  ctx.fillStyle = 'rgba(220,220,230,0.8)';
  for (const n of game.npcs) { ctx.beginPath(); ctx.arc(mx(n.position.x), mz(n.position.z), 1.8, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#ff7a5c';
  for (const e of game.enemies) {
    if (!e.alive || e.isBoss) continue;
    const d = Math.hypot(e.position.x - game.hero.position.x, e.position.z - game.hero.position.z);
    if (d > 260) continue;
    ctx.beginPath(); ctx.arc(mx(e.position.x), mz(e.position.z), 2.2, 0, Math.PI * 2); ctx.fill();
  }
  // hero arrow
  const hx = mx(game.hero.position.x), hy = mz(game.hero.position.z);
  const f = game.hero.facing;
  ctx.save(); ctx.translate(hx, hy);
  ctx.rotate(Math.atan2(Math.sin(f), -Math.cos(f)));
  ctx.fillStyle = '#ffd97a';
  ctx.beginPath(); ctx.moveTo(0, -7); ctx.lineTo(4.5, 5); ctx.lineTo(-4.5, 5); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(242,234,216,0.85)';
  ctx.font = 'bold 9px sans-serif'; ctx.fillText('N', C, 12);
  ctx.restore();
}

// ------------------------------------------------------------ panels content
function buildRegionCards() {
  const wrap = $('region-cards');
  wrap.innerHTML = '';
  for (const [id, R] of Object.entries(REGIONS)) {
    const card = document.createElement('div');
    card.className = 'region-card' + (id === game.regionId ? ' current' : '');
    let status = id === game.regionId ? 'You are here' : (id === 'thunderlands' && game.bossDefeated ? 'Colossus defeated ✓' : 'Unexplored');
    card.innerHTML = `<h3>${R.name}</h3><div class="rc-theme">${R.theme}</div><p>${R.blurb}</p>
      <ul>${R.locations.map((l) => `<li>${l}</li>`).join('')}</ul>
      <div class="rc-theme">${status}</div>`;
    const btn = document.createElement('button');
    btn.className = 'menu-btn primary';
    btn.textContent = id === game.regionId ? 'Current Region' : 'Travel';
    btn.disabled = id === game.regionId;
    btn.addEventListener('click', async () => {
      const prev = panelOpen;
      await fadeTransition(`ENTERING ${R.name.toUpperCase()}…`, () => { game.travelTo(id); });
      renderer.snapCamera();
      buildRegionCards();
      if (mode === 'playing') setScreen(prev);
      showToast(`Welcome to ${R.name}`);
    });
    card.appendChild(btn);
    wrap.appendChild(card);
  }
}

const ATTR_DESCS = { vitality: 'Max health (+3 HP each)', strength: 'Bonus impact damage (+2%/pt)', agility: 'Voidborn grace (tracked)', endurance: 'Max stamina (+5 each)', focus: 'Battle meditation (tracked)', cosmic: 'Resonance affinity (tracked)' };
function buildProgression() {
  const body = $('prog-body');
  const h = game.hero, p = game.progression;
  $('prog-title').textContent = `${h.name.toUpperCase()} — PROGRESSION`;
  const xpFrac = clamp(p.xp / p.xpToNext, 0, 1);
  let attrRows = '';
  for (const [k, desc] of Object.entries(ATTR_DESCS)) {
    attrRows += `<div class="attr-row"><span class="a-name">${k[0].toUpperCase() + k.slice(1)}</span><span class="a-desc">${desc}</span><span class="a-val">${p.attributes[k] || 0}</span><button class="mini-btn" data-attr="${k}" ${p.attributePoints <= 0 ? 'disabled' : ''}>+ Allocate</button></div>`;
  }
  let skillRows = '';
  const def = h.def;
  const branches = {};
  for (const [nid, node] of Object.entries(def.skillTree.nodes)) (branches[node.branch] = branches[node.branch] || []).push([nid, node]);
  for (const [branch, nodes] of Object.entries(branches)) {
    skillRows += `<h3 class="sec">${branch}</h3>`;
    for (const [nid, node] of nodes) {
      const owned = !!p.skills[nid];
      const prereqOk = !node.prereq || p.skills[node.prereq];
      const canAfford = p.attributePoints >= node.cost;
      skillRows += `<div class="skill-row ${owned ? 'owned' : ''}"><span class="s-name">${owned ? '✓ ' : ''}${node.name}</span><span class="s-desc">${node.desc} · ${node.cost} pt${node.prereq && !owned ? ` · requires ${def.skillTree.nodes[node.prereq]?.name || node.prereq}` : ''}</span><button class="mini-btn" data-skill="${nid}" ${owned || !prereqOk || !canAfford ? 'disabled' : ''}>${owned ? 'Unlocked' : 'Unlock'}</button></div>`;
    }
  }
  body.innerHTML = `
    <div class="prog-cols">
      <div>
        <div style="display:flex;justify-content:space-between"><span><b>Level ${p.level}</b> · ${h.title}</span><span>${p.xp} / ${p.xpToNext} XP</span></div>
        <div class="xpbar" style="margin:8px 0"><div class="bar-fill" style="transform:scaleX(${xpFrac})"></div></div>
        <div>Attribute points: <b style="color:var(--gold-bright)">${p.attributePoints}</b> <span style="opacity:.7">(earn by leveling)</span></div>
        <h3 class="sec">Attributes</h3>${attrRows}
        <h3 class="sec">Mastery</h3>
        <div style="font-size:.88rem;line-height:1.7">
          Abilities used: ${Object.values(p.mastery.abilitiesUsed).reduce((a, b) => a + b, 0)}<br/>
          Perfect dodges: ${p.mastery.perfectDodges}<br/>Bosses defeated: ${p.mastery.bossesDefeated}<br/>
          Foes defeated: ${game.kills} · Deaths: ${game.deaths}<br/>
          Chapter: ${CHAPTERS[game.story.chapter]?.title || '—'}
        </div>
      </div>
      <div><h3 class="sec" style="margin-top:0">Skill Tree — ${h.name}</h3>${skillRows}</div>
    </div>`;
  body.querySelectorAll('[data-attr]').forEach((b) => b.addEventListener('click', () => {
    const attr = b.dataset.attr;
    if (!game.progression.allocate(attr)) return;
    const hh = game.hero;
    if (attr === 'vitality') {
      const newMax = 100 + (game.progression.level - 1) * 12 + (game.progression.attributes.vitality || 0) * 3;
      hh.hp += newMax - hh.maxHp; hh.maxHp = newMax;
    } else if (attr === 'endurance') {
      const newMax = 100 + (game.progression.attributes.endurance || 0) * 5;
      hh.stamina += newMax - hh.maxStamina; hh.maxStamina = newMax;
    }
    game.dirty = true;
    showToast(`${attr} increased!`);
    buildProgression();
  }));
  body.querySelectorAll('[data-skill]').forEach((b) => b.addEventListener('click', () => {
    const nid = b.dataset.skill;
    const node = game.hero.def.skillTree.nodes[nid];
    if (game.progression.attributePoints < node.cost) { showToast('Not enough attribute points.'); return; }
    if (game.unlockSkill(nid)) {
      game.progression.attributePoints -= node.cost;
      showToast(`Skill unlocked: ${node.name} — ${node.desc}`);
    }
    buildProgression();
  }));
}

function buildLoadSlots(containerId, mode2) {
  const wrap = $(containerId);
  wrap.innerHTML = '';
  const slots = saves.list().filter((s) => s === 'autosave' || s.startsWith('slot'));
  if (!slots.length) { wrap.innerHTML = '<p class="panel-sub">No saved games yet.</p>'; return; }
  for (const slot of slots) {
    const data = saves.read(slot);
    const row = document.createElement('div');
    row.className = 'slot-row';
    const info = data ? `${slot.toUpperCase()} — ${HERO_DEFS[data.heroId]?.name || data.heroId}, Lv ${data.hero?.level || 1}<small>${REGIONS[data.regionId]?.name || data.regionId} · ${data.kills || 0} defeated · ${Math.round((data.playTime || 0) / 60)} min played</small>` : `${slot.toUpperCase()} — (corrupt or empty)`;
    row.innerHTML = `<div class="s-info">${info}</div>`;
    if (data) {
      const lb = document.createElement('button'); lb.className = 'mini-btn'; lb.textContent = 'Load';
      lb.addEventListener('click', () => loadFromSlot(slot));
      row.appendChild(lb);
    }
    const db = document.createElement('button'); db.className = 'mini-btn'; db.textContent = 'Delete';
    db.addEventListener('click', () => { saves.remove(slot); refreshContinue(); buildLoadSlots(containerId, mode2); showToast('Save deleted.'); });
    row.appendChild(db);
    wrap.appendChild(row);
  }
}

function buildSaveSlots() {
  const wrap = $('save-slots');
  wrap.innerHTML = '<h3 class="sec">Save to slot</h3>';
  for (const slot of ['slot1', 'slot2', 'slot3']) {
    const row = document.createElement('div');
    row.className = 'slot-row';
    const exists = saves.exists(slot);
    row.innerHTML = `<div class="s-info">${slot.toUpperCase()}${exists ? '<small>Occupied — saving overwrites</small>' : '<small>Empty</small>'}</div>`;
    const b = document.createElement('button'); b.className = 'mini-btn'; b.textContent = exists ? 'Overwrite' : 'Save';
    b.addEventListener('click', () => { game.save.write(slot, game.snapshot()); showToast(`Saved to ${slot}.`); buildSaveSlots(); });
    row.appendChild(b);
    wrap.appendChild(row);
  }
}

function buildGallery() {
  const wrap = $('gallery-list');
  wrap.innerHTML = '';
  for (const [id, def] of Object.entries(CINEMATICS)) {
    const unlocked = game.cinematic.gallery.has(id);
    const row = document.createElement('div');
    row.className = 'gallery-row';
    row.innerHTML = `<div class="g-info">${unlocked ? def.title : '??? — Locked'}<small>Chapter ${def.chapter} · ${def.duration}s · ${unlocked ? 'unlocked' : 'progress the story to unlock'}</small></div>`;
    const b = document.createElement('button');
    b.className = 'mini-btn'; b.textContent = 'Replay';
    b.disabled = !unlocked || mode !== 'playing';
    b.addEventListener('click', () => { setScreen(null); game.cinematic.play(id); });
    row.appendChild(b);
    wrap.appendChild(row);
  }
}

// ------------------------------------------------------------ settings UI
const KB_ACTIONS = [['up', 'Move forward'], ['down', 'Move back'], ['left', 'Strafe left'], ['right', 'Strafe right'], ['jump', 'Jump / Fly up'], ['dodge', 'Dodge / Dash'], ['light', 'Light attack'], ['heavy', 'Heavy attack'], ['interact', 'Interact / Talk'], ['ability1', 'Ability I'], ['ability2', 'Ability II'], ['ability3', 'Ability III'], ['ability4', 'Ultimate'], ['map', 'World map'], ['pause', 'Pause']];
function syncSettingsUI() {
  const s = game.config.settings, a = game.config.accessibility, au = game.config.audio;
  $('set-preset').value = uiPresetName;
  $('set-resscale').value = s.resolutionScale; $('set-resscale-val').textContent = Math.round(s.resolutionScale * 100) + '%';
  $('set-shadows').value = String(s.shadowQuality);
  $('set-effects').value = s.effectsQuality;
  $('set-viewdist').value = s.viewDistance; $('set-viewdist-val').textContent = s.viewDistance + ' m';
  $('set-veg').value = s.vegetationDensity; $('set-veg-val').textContent = Math.round(s.vegetationDensity * 100) + '%';
  $('set-particles').value = String([300, 800, 1500, 3000, 5000].includes(s.maxParticles) ? s.maxParticles : 1500);
  $('set-autoquality').checked = !!game.config.autoQuality;
  $('set-reducedflash').checked = !!a.reducedFlashing;
  $('set-reducedmotion').checked = !!a.reducedMotion;
  $('set-shake').value = a.cameraShake; $('set-shake-val').textContent = Math.round(a.cameraShake * 100) + '%';
  $('set-subsize').value = a.subtitleSize; $('set-subsize-val').textContent = Math.round(a.subtitleSize * 100) + '%';
  $('set-colorblind').value = a.colorBlindMode || 'none';
  $('set-contrast').checked = !!a.highContrast;
  $('set-vol-master').value = au.master; $('set-vol-music').value = au.music;
  $('set-vol-sfx').value = au.sfx; $('set-vol-ambience').value = au.ambience;
  renderKeybindings();
}
function renderKeybindings() {
  const wrap = $('keybindings');
  wrap.innerHTML = '';
  for (const [action, label] of KB_ACTIONS) {
    const row = document.createElement('div');
    row.className = 'kb-row';
    row.innerHTML = `<span>${label}</span>`;
    const b = document.createElement('button');
    b.className = 'mini-btn kb-code';
    b.textContent = rebindArmed === action ? 'press a key…' : (input.bindings[action] || []).join(' / ') || '—';
    b.addEventListener('click', () => { rebindArmed = action; renderKeybindings(); });
    row.appendChild(b);
    wrap.appendChild(row);
  }
}
function wireSettings() {
  const note = (t) => { $('settings-note').textContent = t; };
  $('set-preset').addEventListener('change', (e) => {
    uiPresetName = e.target.value;
    game.config.apply(uiPresetName);
    applyGraphics();
    syncSettingsUI();
    note(`Preset “${uiPresetName}” applied (${game.config.presetName} resolved). Vegetation density ${Math.round(game.config.settings.vegetationDensity * 100)}%.`);
  });
  $('set-resscale').addEventListener('input', (e) => {
    game.config.settings.resolutionScale = parseFloat(e.target.value);
    $('set-resscale-val').textContent = Math.round(game.config.settings.resolutionScale * 100) + '%';
    renderer.applyPreset(game.config.settings); persistSettings();
  });
  $('set-shadows').addEventListener('change', (e) => { game.config.settings.shadowQuality = parseInt(e.target.value); applyGraphics(); note('Shadow quality updated.'); });
  $('set-effects').addEventListener('change', (e) => { game.config.settings.effectsQuality = e.target.value; applyGraphics(); note('Effects quality updated — hero identity preserved at every tier.'); });
  $('set-viewdist').addEventListener('input', (e) => {
    game.config.settings.viewDistance = parseInt(e.target.value);
    $('set-viewdist-val').textContent = e.target.value + ' m';
    renderer.applyPreset(game.config.settings); persistSettings();
  });
  $('set-veg').addEventListener('input', (e) => {
    game.config.settings.vegetationDensity = parseFloat(e.target.value);
    $('set-veg-val').textContent = Math.round(game.config.settings.vegetationDensity * 100) + '%';
    applyGraphics();
  });
  $('set-particles').addEventListener('change', (e) => { game.config.settings.maxParticles = parseInt(e.target.value); applyGraphics(); });
  $('set-autoquality').addEventListener('change', (e) => { game.config.autoQuality = e.target.checked; persistSettings(); note(e.target.checked ? 'Adaptive quality on — steps down only if FPS stays low, never during cinematics.' : 'Adaptive quality off.'); });
  const acc = (id, key, isCheck = true, after) => $(id).addEventListener(isCheck ? 'change' : 'input', (e) => {
    game.config.accessibility[key] = isCheck ? e.target.checked : parseFloat(e.target.value);
    applyAccessibilityToDom(); persistSettings(); after?.();
  });
  acc('set-reducedflash', 'reducedFlashing');
  acc('set-reducedmotion', 'reducedMotion');
  acc('set-shake', 'cameraShake', false, () => $('set-shake-val').textContent = Math.round(game.config.accessibility.cameraShake * 100) + '%');
  acc('set-subsize', 'subtitleSize', false, () => $('set-subsize-val').textContent = Math.round(game.config.accessibility.subtitleSize * 100) + '%');
  acc('set-contrast', 'highContrast');
  $('set-colorblind').addEventListener('change', (e) => { game.config.accessibility.colorBlindMode = e.target.value; applyAccessibilityToDom(); persistSettings(); });
  const vol = (id, key) => $(id).addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    game.config.audio[key] = v; game.audio.setBus(key, v);
    if (masterGain) masterGain.gain.value = game.config.audio.master;
    if (padGain) padGain.gain.value = 0.05 * game.config.audio.music;
    persistSettings();
  });
  vol('set-vol-master', 'master'); vol('set-vol-music', 'music'); vol('set-vol-sfx', 'sfx'); vol('set-vol-ambience', 'ambience');
}

// ------------------------------------------------------------ victory / defeat
function showVictory({ ending, kills, playTime }) {
  const e = ENDINGS[ending] || ENDINGS.stabilize_realms;
  $('victory-title').textContent = e.title.toUpperCase();
  $('victory-text').textContent = e.text;
  $('victory-stats').innerHTML = `Foes defeated: ${kills}<br/>Time in the realms: ${Math.floor(playTime / 60)}m ${playTime % 60}s<br/>Hero level: ${game.progression.level} · Chapter: ${CHAPTERS[game.story.chapter]?.title || ''}`;
  if (mode === 'playing') setScreen('victory-screen');
}

// ------------------------------------------------------------ benchmark (live GPU, this hardware)
const bench = { active: false, idx: 0, t: 0, samples: [], calls: [], tris: [], results: [], snapshot: null, prevMode: null, resolve: null, botTimer: 0, pressed: new Set() };
const BENCH_SCENARIOS = [
  { id: 'thunderlands', label: 'Thunderlands — storm + guardians', region: 'thunderlands' },
  { id: 'savage_expanse', label: 'Savage Expanse — behemoths & stalkers', region: 'savage_expanse' },
  { id: 'crimson_wastes', label: 'Crimson Wastes — furnace beasts', region: 'crimson_wastes' },
  { id: 'neon_convergence', label: 'Neon Convergence — dense city', region: 'neon_convergence' },
  { id: 'hollow_reach', label: 'Hollow Reach — rift stalkers', region: 'hollow_reach' },
  { id: 'boss', label: 'Astral Colossus — boss encounter', region: 'thunderlands', boss: true },
];
function botSetKey(code, on) {
  const has = bench.pressed.has(code);
  if (on && !has) { input._onCode(code, true); bench.pressed.add(code); }
  if (!on && has) { input._onCode(code, false); bench.pressed.delete(code); }
}
function botTick(dt) {
  const h = game.hero;
  if (!h.alive) { game.respawn(); }
  const target = (game.boss && game.boss.alive) ? game.boss : game.nearestEnemy();
  // release all
  for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) botSetKey(c, false);
  if (target) {
    const dx = target.position.x - h.position.x, dz = target.position.z - h.position.z;
    const dist = Math.hypot(dx, dz);
    game.camYaw = Math.atan2(dx, dz);
    game.camPitch = -0.18;
    if (dist > 7) botSetKey('KeyW', true);
    else { botSetKey(Math.sin(game.time * 1.7) > 0 ? 'KeyA' : 'KeyD', true); }
    if (dist < 3.5) botSetKey('KeyS', true);
  }
  bench.botTimer -= dt;
  if (bench.botTimer <= 0) {
    bench.botTimer = 0.55 + Math.random() * 0.5;
    const cyc = ['Mouse0', 'Mouse0', 'Mouse1', 'KeyQ', 'KeyR', 'KeyF', 'Space', 'ShiftLeft'];
    const code = cyc[(Math.random() * cyc.length) | 0];
    botSetKey(code, true);
    setTimeout(() => botSetKey(code, false), 70);
    if (Math.random() < 0.06) { botSetKey('KeyC', true); setTimeout(() => botSetKey('KeyC', false), 70); }
  }
}
function benchSetupScenario(sc) {
  if (sc.boss) {
    game.shardCollected = true; game.bossDefeated = false;
    if (game.regionId !== sc.region) game.travelTo(sc.region);
    else game.travelTo(sc.region); // fresh gate state
    game.shardCollected = true; game.bossDefeated = false;
    game.debugTeleport(0, -228);
  } else {
    game.travelTo(sc.region);
    const e = game.enemies.find((x) => x.alive);
    if (e) game.debugTeleport(e.position.x, e.position.z + 20);
  }
  game.camYaw = Math.PI;
  renderer.snapCamera();
}
async function runBenchmark() {
  if (bench.active) return;
  bench.snapshot = game.snapshot();
  bench.prevMode = mode;
  bench.results = []; bench.idx = 0; bench.samples = []; bench.calls = []; bench.tris = [];
  $('bench-results').innerHTML = '';
  mode = 'playing';
  game.input = input;
  renderer.setPreviewMode(false);
  setScreen('benchmark-panel');
  bench.active = true;
  benchSetupScenario(BENCH_SCENARIOS[0]);
  bench.t = 5;
  $('bench-progress').textContent = `Running: ${BENCH_SCENARIOS[0].label} …`;
  $('bench-run').disabled = true;
}
function benchTick(dt) {
  bench.t -= dt;
  if (bench.t > 0) return;
  const sc = BENCH_SCENARIOS[bench.idx];
  const arr = bench.samples.slice().sort((a, b) => a - b);
  const avg = arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
  const p95 = arr[Math.floor(arr.length * 0.95)] || avg;
  const avgCalls = Math.round(bench.calls.reduce((a, b) => a + b, 0) / Math.max(1, bench.calls.length));
  const avgTris = Math.round(bench.tris.reduce((a, b) => a + b, 0) / Math.max(1, bench.tris.length));
  bench.results.push({ label: sc.label, avgFps: 1000 / avg, p95ms: p95, calls: avgCalls, tris: avgTris });
  renderBenchResults();
  bench.idx++;
  bench.samples = []; bench.calls = []; bench.tris = [];
  if (bench.idx >= BENCH_SCENARIOS.length) { finishBenchmark(); return; }
  const next = BENCH_SCENARIOS[bench.idx];
  $('bench-progress').textContent = `Running: ${next.label} …`;
  benchSetupScenario(next);
  bench.t = 5;
}
function finishBenchmark() {
  bench.active = false;
  for (const c of [...bench.pressed]) botSetKey(c, false);
  bench.pressed.clear();
  const snap = bench.snapshot;
  bench.snapshot = null;
  if (snap) {
    const rid = snap.regionId;
    if (game.regionId !== rid) game.travelTo(rid); else game.travelTo(rid);
    game.restore(snap);
  }
  mode = bench.prevMode || 'menu';
  game.input = mode === 'playing' ? input : dummyInput;
  renderer.setPreviewMode(mode !== 'playing');
  renderer.snapCamera();
  $('bench-run').disabled = false;
  $('bench-progress').textContent = 'Benchmark complete — results below. Recommended preset is based on measured FPS on this hardware.';
  renderBenchResults(true);
}
function renderBenchResults(finished = false) {
  const wrap = $('bench-results');
  if (!bench.results.length) { wrap.innerHTML = ''; return; }
  const avgFpsAll = bench.results.reduce((a, r) => a + r.avgFps, 0) / bench.results.length;
  const rec = avgFpsAll >= 55 ? 'High' : avgFpsAll >= 42 ? 'Medium' : avgFpsAll >= 28 ? 'Low' : 'Minimum';
  let html = `<table><tr><th>Scenario</th><th>Avg FPS</th><th>p95 frame</th><th>Draw calls</th><th>Triangles</th></tr>`;
  for (const r of bench.results) html += `<tr><td>${r.label}</td><td>${r.avgFps.toFixed(1)}</td><td>${r.p95ms.toFixed(1)} ms</td><td>${r.calls}</td><td>${(r.tris / 1000).toFixed(0)}k</td></tr>`;
  html += `</table><p>Overall average: <b>${avgFpsAll.toFixed(1)} FPS</b> · Recommended preset for this hardware: <b>${rec}</b>`;
  if (finished) html += ` <button class="mini-btn" id="bench-apply-rec">Apply recommended (${rec})</button>`;
  html += `</p><p style="opacity:.75;font-size:.8rem">Headless simulation timings (CPU-only, all six regions + transitions) are recorded in PERFORMANCE_LOG.md via tools/benchmark.js — run <code>npm run bench</code> in the repo for the full matrix.</p>`;
  wrap.innerHTML = html;
  const btn = $('bench-apply-rec');
  if (btn) btn.addEventListener('click', () => {
    uiPresetName = rec;
    game.config.apply(rec);
    applyGraphics();
    $('set-preset').value = rec;
    showToast(`Applied recommended preset: ${rec}`);
  });
}

// ------------------------------------------------------------ touch controls
function wireTouch() {
  if (!isTouch) return;
  const joy = $('joystick'), knob = $('joystick-knob');
  let joyId = null;
  const joyKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];
  const setKnob = (dx, dy) => { knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`; };
  const releaseJoy = () => { for (const k of joyKeys) input._onCode(k, false); setKnob(0, 0); };
  joy.addEventListener('pointerdown', (e) => { joyId = e.pointerId; joy.setPointerCapture(e.pointerId); joyMove(e); });
  function joyMove(e) {
    if (e.pointerId !== joyId) return;
    const r = joy.getBoundingClientRect();
    let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy), max = 46;
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    setKnob(dx, dy);
    const nx = dx / max, ny = dy / max;
    input._onCode('KeyW', ny < -0.35); input._onCode('KeyS', ny > 0.35);
    input._onCode('KeyA', nx < -0.35); input._onCode('KeyD', nx > 0.35);
  }
  joy.addEventListener('pointermove', joyMove);
  const joyEnd = (e) => { if (e.pointerId === joyId) { joyId = null; releaseJoy(); } };
  joy.addEventListener('pointerup', joyEnd); joy.addEventListener('pointercancel', joyEnd);
  document.querySelectorAll('.tbtn').forEach((b) => {
    const code = b.dataset.code;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); input._onCode(code, true); });
    b.addEventListener('pointerup', () => input._onCode(code, false));
    b.addEventListener('pointerleave', () => input._onCode(code, false));
    b.addEventListener('pointercancel', () => input._onCode(code, false));
  });
  // camera drag (touch pointers only; mouse uses movement deltas)
  const canvas = $('game-canvas');
  let camId = null, lastX = 0, lastY = 0;
  canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') { camId = e.pointerId; lastX = e.clientX; lastY = e.clientY; } });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== camId) return;
    input.mouse.dx += (e.clientX - lastX) * 2.4;
    input.mouse.dy += (e.clientY - lastY) * 2.4;
    lastX = e.clientX; lastY = e.clientY;
  });
  const camEnd = (e) => { if (e.pointerId === camId) camId = null; };
  canvas.addEventListener('pointerup', camEnd); canvas.addEventListener('pointercancel', camEnd);
}

// ------------------------------------------------------------ keyboard shortcuts / rebind capture
window.addEventListener('keydown', (e) => {
  if (rebindArmed) {
    e.preventDefault();
    const action = rebindArmed;
    rebindArmed = null;
    input.remap(action, [e.code]);
    persistSettings();
    renderKeybindings();
    showToast(`${action} → ${e.code}`);
    return;
  }
  ensureAudio();
  if (e.code === 'Escape') {
    if (game.cinematic.playing) { game.cinematic.skip(); return; }
    if (bench.active) return;
    if (mode === 'playing') {
      if (panelOpen) closePanels();
      else { buildSaveSlots(); setScreen('pause-menu'); }
    } else if (panelOpen && panelOpen !== 'main-menu') setScreen('main-menu');
  } else if (e.code === 'KeyM' && mode === 'playing' && !game.cinematic.playing && !bench.active) {
    if (panelOpen === 'map-overlay') closePanels();
    else { mapReturn = panelOpen || 'main-menu'; buildRegionCards(); setScreen('map-overlay'); }
  } else if (e.code === 'KeyP' && mode === 'playing') {
    perfHudOn = !perfHudOn;
    $('perf-hud').classList.toggle('hidden', !perfHudOn);
  } else if ((e.code === 'Enter' || e.code === 'Space') && game.cinematic.playing) {
    e.preventDefault(); game.cinematic.skip();
  }
});

// ------------------------------------------------------------ wire all buttons
function wireUI() {
  $('menu-new').addEventListener('click', () => { buildHeroCards(); setScreen('hero-select'); });
  $('menu-hero').addEventListener('click', () => { buildHeroCards(); setScreen('hero-select'); });
  $('menu-continue').addEventListener('click', () => loadFromSlot('autosave'));
  $('menu-load').addEventListener('click', () => { buildLoadSlots('load-slots', 'load'); setScreen('load-panel'); });
  $('menu-map').addEventListener('click', () => { mapReturn = 'main-menu'; buildRegionCards(); setScreen('map-overlay'); });
  $('menu-gallery').addEventListener('click', () => { buildGallery(); setScreen('gallery-panel'); });
  $('menu-progression').addEventListener('click', () => { buildProgression(); setScreen('progression-panel'); });
  $('menu-settings').addEventListener('click', () => { settingsReturn = 'main-menu'; syncSettingsUI(); setScreen('settings-panel'); });
  $('menu-benchmark').addEventListener('click', () => setScreen('benchmark-panel'));
  $('menu-credits').addEventListener('click', () => {
    setScreen('credits-panel');
    const sc = document.querySelector('.credits-scroll');
    sc.style.animation = 'none'; void sc.offsetWidth; sc.style.animation = '';
  });
  $('hero-back').addEventListener('click', () => setScreen('main-menu'));
  $('hero-begin').addEventListener('click', () => startNewGame(selectedHero));
  $('pause-resume').addEventListener('click', () => setScreen(null));
  $('pause-save').addEventListener('click', () => { const s = $('save-slots'); s.classList.toggle('hidden'); buildSaveSlots(); });
  $('pause-map').addEventListener('click', () => { mapReturn = 'pause-menu'; buildRegionCards(); setScreen('map-overlay'); });
  $('pause-progression').addEventListener('click', () => { buildProgression(); setScreen('progression-panel'); });
  $('pause-settings').addEventListener('click', () => { settingsReturn = 'pause-menu'; syncSettingsUI(); setScreen('settings-panel'); });
  $('pause-quit').addEventListener('click', () => quitToMenu(true));
  $('map-close').addEventListener('click', () => setScreen(mapReturn === 'pause-menu' ? 'pause-menu' : null));
  $('prog-close').addEventListener('click', () => closePanels());
  $('settings-close').addEventListener('click', () => setScreen(settingsReturn));
  $('load-close').addEventListener('click', () => setScreen(mode === 'playing' ? null : 'main-menu'));
  $('gallery-close').addEventListener('click', () => closePanels());
  $('bench-close').addEventListener('click', () => { if (!bench.active) setScreen(mode === 'playing' ? null : 'main-menu'); });
  $('bench-run').addEventListener('click', runBenchmark);
  $('credits-close').addEventListener('click', () => setScreen(mode === 'playing' ? null : 'main-menu'));
  $('victory-explore').addEventListener('click', () => setScreen(null));
  $('victory-map').addEventListener('click', () => { mapReturn = 'victory-screen'; buildRegionCards(); setScreen('map-overlay'); });
  $('victory-menu').addEventListener('click', () => quitToMenu(false));
  $('defeat-respawn').addEventListener('click', () => { game.respawn(); renderer.snapCamera(); setScreen(null); showToast('Back on your feet.'); });
  $('defeat-menu').addEventListener('click', () => quitToMenu(false));
  $('cinematic-skip').addEventListener('click', () => game.cinematic.skip());
  $('btn-perf').addEventListener('click', () => { perfHudOn = !perfHudOn; $('perf-hud').classList.toggle('hidden', !perfHudOn); });
  $('btn-map-hud').addEventListener('click', () => { mapReturn = 'main-menu'; buildRegionCards(); setScreen('map-overlay'); });
  $('btn-pause').addEventListener('click', () => { buildSaveSlots(); setScreen('pause-menu'); });
  if (isTouch) $('touch-controls').classList.remove('hidden');
}

// ------------------------------------------------------------ adaptive quality
function adaptiveQualityTick(dt) {
  autoQTimer += dt; autoQCooldown -= dt;
  if (autoQTimer < 4 || !game.config.autoQuality || mode !== 'playing' || game.cinematic.playing || bench.active) return;
  const fps = fpsEma;
  autoQTimer = 0;
  if (autoQCooldown > 0) return;
  const chain = ['Minimum', 'Low', 'Medium', 'High', 'Ultra'];
  let idx = chain.indexOf(game.config.presetName);
  if (idx < 0) idx = 2;
  let changed = false;
  if (fps < 42 && idx > 0) { idx--; changed = true; }
  else if (fps > 59 && idx < 3) { idx++; changed = true; }
  if (changed) {
    autoQCooldown = 10;
    game.config.apply(chain[idx]);
    applyGraphics(false);
    showToast(`Adaptive quality → ${chain[idx]} (${Math.round(fps)} FPS)`);
  }
}

// ------------------------------------------------------------ main loop
let lastStats = { calls: 0, triangles: 0 };
let lastFrameT = performance.now();
const loop = new GameLoop({
  update(dt) {
    paused = mode === 'playing' && panelOpen !== null && panelOpen !== 'victory-screen' && !bench.active;
    if (bench.active) botTick(dt);
    if (!paused) game.update(dt);
    if (bench.active) benchTick(dt);
    adaptiveQualityTick(dt);
  },
  render(alpha, frameDt) {
    const t0 = performance.now();
    renderer.sync(frameDt);
    lastStats = renderer.render();
    const renderMs = performance.now() - t0;
    game.perf.sampleRender(renderMs);
    const now = performance.now();
    const frameMs = now - lastFrameT;
    lastFrameT = now;
    if (frameMs > 0 && frameMs < 500) fpsEma = fpsEma * 0.92 + (1000 / frameMs) * 0.08;
    if (bench.active) {
      bench.samples.push(frameMs);
      bench.calls.push(lastStats.calls);
      bench.tris.push(lastStats.triangles);
    }
    game.perf.setCounts({ drawCalls: lastStats.calls, triangles: lastStats.triangles });
    hudUpdate(frameDt);
  },
});

// ------------------------------------------------------------ boot
bindGameBus(game);
wireUI();
wireSettings();
wireTouch();
applyUserSettings(saves.read('settings'));
buildHeroCards();
refreshContinue();
setScreen('main-menu');
loop.start();
