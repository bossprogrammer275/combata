import { RenderBudget, setGlassRefraction } from './render-budget.js';
import { updateVehicleLod } from './vehicle-lod.js';
import { configureAssets } from './asset-budget.js';
import { cockpitRange } from './vehicle-cockpit.js';
import { advancePlaying } from './frame-time.js';
import {updateImpacts} from './impacts.js';
import {busAction,boardCivilian,choose as chooseBusSeat,busHint} from './bus.js';
import {beams,signalCar} from './vehicle-finish.js';
import {togglePanel} from './fleet.js';
import {nearAction} from './prop-actions.js';
import { SeatPicker } from './seat-picker.js';
import { Workshop } from './workshop.js';
import { dress, preferences, saveStyle } from './appearance.js';
// STATIC COMMAND — single-player open world (free roam).
// Handcrafted city loaded from a scene JSON. Third-person / first-person, combat,
// fast travel, achievements. Multiplayer removed.
import * as THREE from 'three';
import { World } from './world.js';
import { Player } from './player.js';
import { Character } from './character.js';
import { WeaponSystem } from './weapons.js';
import { EnemyManager, Enemy } from './enemies.js';
import { Effects } from './effects.js';
import { Tools } from './tools.js';
import { HUD } from './hud.js';
import { GameAudio } from './audio.js';
import { Profile, SHOP } from './profile.js';
import { AchievementSystem } from './achievements.js';
import { VehicleSystem, CAR_MODELS, CAR_PHYSICS } from './vehicles.js';
import { Civilians } from './civilians.js';
import { Physics } from './physics.js';
import { resolveDriveAxes } from './vehicle-steering.js';
import { prefetchPersistent } from './model-loader.js';

const currentScene = new URLSearchParams(location.search).get('scene') || 'test.json';
const SCENE_URL = './data/worlds/' + currentScene;

// Cap actual rasterized pixels, including DPR. Dynamic resolution operates
// inside that budget so even a 4K desktop can use the low-memory settings.
const GRAPHICS_PROFILES = Object.freeze({
  'ultra-low': { maxPixels: 518400, minScale: 0.65, maxScale: 1.00, startScale: 1.00, maxDpr: 1.0, targetMs: 1000 / 30, shadows: false, shadowSize: 0, shadowExtent: 140, far: 200, toneMapping: 'aces', anisotropy: 1, adaptive: true },
  low:         { maxPixels: 1048576, minScale: 0.70, maxScale: 1.00, startScale: 1.00, maxDpr: 1.0, targetMs: 1000 / 30, shadows: false, shadowSize: 0, shadowExtent: 140, far: 250, toneMapping: 'aces', anisotropy: 2, adaptive: true },
  balanced:    { maxPixels: 1440000, minScale: 0.60, maxScale: 1.00, startScale: 1.00, maxDpr: 1.0, targetMs: 1000 / 30, shadows: true, shadowSize: 1024, shadowExtent: 64, far: 300, toneMapping: 'aces', anisotropy: 4, adaptive: true },
  medium:      { maxPixels: 1600000, minScale: 0.75, maxScale: 1.00, startScale: 1.00, maxDpr: 1.0, targetMs: 1000 / 30, shadows: true,  shadowSize: 1024, shadowExtent: 190, far: 300, toneMapping: 'aces', anisotropy: 4, adaptive: true },
  high:        { maxPixels: 2560000, minScale: 0.80, maxScale: 1.00, startScale: 1.00, maxDpr: 1.25, targetMs: 1000 / 30, shadows: true,  shadowSize: 2048, shadowExtent: 220, far: 400, toneMapping: 'aces', anisotropy: 8, adaptive: true },
  ultra:       { maxPixels: 3686400, minScale: 0.85, maxScale: 1.00, startScale: 1.00, maxDpr: 1.50, targetMs: 1000 / 30, shadows: true,  shadowSize: 4096, shadowExtent: 180, far: 500, toneMapping: 'aces', anisotropy: 16, adaptive: true },
});

class Game {
  constructor() {
    this.state = 'boot';
    this.profile = new Profile();
    this.stats = { score: 0, kills: 0, deaths: 0, shotsFired: 0, shotsHit: 0 };
    this.match = null;
    this.input = { forward: 0, right: 0, sprint: false, crouch: false, jump: false, climb: false, melee: false, fire: false, ads: false, throwGrenade: false, mouseDX: 0, mouseDY: 0, toRoof: false };
    this.playerTeam = -1; // -1: every NPC is hostile to the player
    this.fullMapOpen = false;
    this.transitMenuOpen = false;
    this.vehicleSpawnMenuOpen = false;
    this.nearTransit = null;
    this.nearLoot = null;
    this.ismailg = false;
    this.overview = null;
    // Reuse hot-path arrays/contexts/callbacks instead of creating garbage every frame.
    this._hittableBuffer = [];
    this._onWeaponKill = (enemy, hit, damage) => this.registerKill(enemy, hit, damage);
    this._onPlayerDamage = (damage, source) => this.damagePlayer(damage, source);
    this._civilianUpdateContext = { player: null, vehicles: null, aiming: false, camera: null, gunshot: false };

    window.__getCoins = () => this.profile ? this.profile.coins : 0;
    window.__transitPick = (idx) => {
      const locs = this.world && this.world.namedLocations;
      if (this.transitMenuOpen && locs && idx >= 0 && idx < locs.length) {
        this.fastTravelTo(locs[idx]);
      }
    };

    this.graphicsQuality = this.profile.data.settings.quality;
    this.graphicsProfile = GRAPHICS_PROFILES[this.graphicsQuality] || GRAPHICS_PROFILES.medium;
    this.setupRenderer();
    this._frameTimeEMA = 1000 / 30;
    this._frameHistory = new Float32Array(120);
    this._frameCount = 0;
    this._resolutionSampleTime = 0;
    this._graphicsCapabilities = this.detectGraphicsCapabilities();
    // Character preloading starts during module evaluation. Configure before
    // its first asynchronous response, even on a warm local cache.
    this.assetBudget = configureAssets(this.resolveGraphicsQuality(this.graphicsQuality), this._graphicsCapabilities.deviceMemory);
    this.hud = new HUD();
    this.audio = new GameAudio(this.profile.data.settings.quality);
    this.achievements = new AchievementSystem(this.profile, this.audio);
    this.bindUI();
    this.bindInput();
    this.setupRemoteController();
    this.clock = new THREE.Clock();
    this.shakeOffset = new THREE.Vector3();
    this.ambientPlanes = [];
    this.planeTimer = 12 + Math.random() * 20;
    this.skipIntro = false;
    this.applyProfileSettings();
    // Boot straight into the loading sequence. No callsign/name form is needed.
    this.playerName = 'PLAYER';
    this.ismailg = false;
    this.bootLoader();
  }

  showNamePrompt() {
    const prompt = document.getElementById('name-prompt');
    const input = document.getElementById('name-input');
    const confirm = document.getElementById('name-confirm');
    prompt.classList.remove('hidden');

    const doName = () => {
      const name = input.value.trim() || 'OPERATOR';
      this.playerName = name;
      this.ismailg = name.toLowerCase() === 'ismailg';
      prompt.classList.add('hidden');
      this.showLogo();
    };

    confirm.onclick = doName;
    input.onkeydown = (e) => { if (e.key === 'Enter') doName(); };
    const qn = new URLSearchParams(location.search).get('name');
    if (qn) { input.value = qn; doName(); return; }
    setTimeout(() => input.focus(), 300);
  }

  showLogo() {
    const logo = document.getElementById('logo-screen');
    const firstRun = !localStorage.getItem('sc_has_launched');
    if (!firstRun) {
      logo.classList.add('hidden');
      this.bootLoader();
      return;
    }
    localStorage.setItem('sc_has_launched', '1');
    setTimeout(() => {
      logo.classList.add('hidden');
      this.bootLoader();
    }, 2800);
  }

  bootLoader() {
    const setLoad = (p, msg) => {
      const f = document.getElementById('load-fill'), m = document.getElementById('load-msg');
      if (f) f.style.width = Math.round(p * 100) + '%';
      if (m && msg) m.textContent = msg;
    };
    setLoad(0.05, 'INITIALIZING…');
    // Fetch the scene first, then persist only vehicle assets this scene actually uses.
    // Do not preload every garage option on low-memory devices.
    this._sceneFetch = fetch(SCENE_URL).then(r => r.json()).then(data => {
      const activeKinds = new Set([
        ...(data?.vehicles || []).map(vehicle => vehicle.kind),
        ...(data?.trafficVehicles || []).map(vehicle => vehicle.kind),
      ]);
      const activeUrls = [...activeKinds]
        .map(kind => CAR_MODELS[kind]?.url)
        .filter(Boolean);
      // Don't duplicate the immediate loader requests in a cache worker on
      // memory-limited devices. Existing service worker caches still work.
      if (activeUrls.length && navigator.deviceMemory > 4) void prefetchPersistent(activeUrls);
      return data;
    }).catch(() => null);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      setLoad(0.15, 'LOADING CITY…');
      setTimeout(() => this.initGame(this.profile.data.settings.quality, setLoad), 30);
    }));
  }

  async initGame(quality, setLoad) {
    quality = this.resolveGraphicsQuality(quality);
    this.profile.data.settings.quality = quality;
    this.profile.save();
    setLoad(0.25, 'LOADING CITY DATA…');
    let sceneData = null;
    try {
      sceneData = this._sceneFetch ? await this._sceneFetch : await fetch(SCENE_URL).then(r => r.json());
    } catch (e) {
      console.warn('scene load failed — falling back to empty world', e);
    }
    this._sceneFetch = null;
    setLoad(0.45, 'TERRAIN & STRUCTURES…');
    this.world = new World(this.scene, quality, sceneData, {
      maxAnisotropy: this._graphicsCapabilities?.maxAnisotropy || 4,
      deviceMemory: this._graphicsCapabilities?.deviceMemory || 4,
    });
    await this.world.assetsReady;
    this.fx = new Effects(this.scene, quality);

    // Initialize Rapier physics engine
    this.physics = null;
    try {
      this.physics = new Physics();
      await Physics.init();
      this.physics.createWorld();
      this.world.registerStreamingPhysics(this.physics);
      this.physics.addGroundPlane();
      console.log('[Game] Rapier physics initialized');
    } catch (e) {
      console.warn('[Game] Rapier physics init failed, falling back to AABB collision:', e);
      this.physics = null;
    }
    this.player = new Player(this.camera, this.world, this.audio, this.physics);
    if (this.physics) {
      // Prime Rapier's broadphase/query state with the player already at the
      // authored spawn. Without this first step, the first live movement query
      // can report airborne for one frame and trigger the jump anticipation pose.
      const spawn = this.world.startPoint;
      const supportY = this.world.groundHeightAt
        ? this.world.groundHeightAt(spawn.x, spawn.z)
        : 0;
      this.player.pos.set(spawn.x, Math.max(0, Number(supportY) || 0), spawn.z);
      this.player.onGround = true;
      this.physics.setPlayerPosition(this.player.pos.x, this.player.pos.y, this.player.pos.z);
      this.physics.step(1 / 60);
    }
    this.player.applyProfile(this.profile);
    this.weapons = new WeaponSystem(this.camera, this.scene, this.world, this.fx, this.audio, this.hud);
    this.scene.add(this.player.char.root);
    this.weapons.rig.visible = false;
    this.weapons.firstPerson = false;
    this.enemyMgr = new EnemyManager(this.scene, this.world, this.fx, this.audio, this.camera, this.hud, quality);
    this.enemyMgr.onBotKilled = (shooter, victim) => {
      this.hud.killfeed(shooter.name, shooter.weaponType, victim.name, false);
      this.updateHud();
    };
    this.vehicles = new VehicleSystem(this.scene, this.world, this.camera, this.audio, this.physics);
    const vehicleStartup = this.vehicles.buildFromWorld();
    this.vehicles.setPlayerRef(this.player);
    this.seatPicker=new SeatPicker();
    setLoad(0.74, 'LOADING VEHICLES & NPC CORE…');
    this.civilians = new Civilians(this.scene, this.world, {
      quality,
      physics: this.physics,
      vehicles: this.vehicles,
      player: this.player,
      hud: this.hud,
    });
    this.civilians.onCasualty = (civ) => this.civilianDown(civ);
    // Finish heavy vehicle parsing behind the loading screen so it cannot hitch
    // the first moments of driving.
    await Promise.all([this.civilians.ready, vehicleStartup]);
    this.tools = new Tools(this);
    this.godMode = false;
    this._hostileCap = sceneData?.disableHostiles ? 0 : 1;
    this._hostileTimer = 6;
    setLoad(0.85, 'FINALIZING…');
    this.hud.setQuality(quality);
    this.applyQuality(quality);
    await this.setupPostProcessing();
    this.renderer.setAnimationLoop(() => this.tick());
    setLoad(1, 'READY');
    const loadScreen = document.getElementById('load-screen');
    if (loadScreen) loadScreen.classList.add('hidden');
    // Open the menu immediately. The intro cinematic was a separate,
    // expensive 13-second sequence and is not required for world startup.
    this.openMenu();
  }

  openMenu({ skipAutoStart = false } = {}) {
    this.state = 'menu';
    this.hud && this.hud.hide && this.hud.hide();
    document.getElementById('death-screen').style.display = 'none';
    document.getElementById('menu-screen').style.display = 'flex';
    this.refreshMenu();
    document.getElementById('coins-menu').textContent = this.profile.coins;
    this.audio.init();
    this.audio.stopMusic();
    if (!skipAutoStart && location.search.includes('autostart')) this.startFreeRoam();
  }

  returnToMainMenu() {
    if (!['playing', 'paused', 'dead'].includes(this.state)) return false;
    if (this.vehicleSpawnMenuOpen) this.toggleVehicleSpawnMenu(false, false);
    if (this.transitMenuOpen) {
      this.transitMenuOpen = false;
      this.hud.hideTransitMenu();
    }
    if (this.tools && this.tools.isOpen()) this.tools.close();
    this.vehicles?.resetOccupant(this.player);
    if (this.audio?.stopEngine) this.audio.stopEngine();
    if (this._driveKeys) this._driveKeys.clear();
    if (this._crouchKeys) this._crouchKeys.clear();
    Object.assign(this.input, {
      forward: 0, right: 0, sprint: false, crouch: false, jump: false,
      climb: false, fire: false, ads: false, throwGrenade: false,
      mouseDX: 0, mouseDY: 0, toRoof: false,
    });
    this.lookDrag = false;
    this.drone = null;
    this.overview = null;
    this.fullMapOpen = false;
    document.getElementById('fullmap-wrap')?.classList.add('hidden');
    document.getElementById('pause-screen').style.display = 'none';
    document.getElementById('death-screen').style.display = 'none';
    document.getElementById('vehicle-spawn-menu')?.classList.add('hidden');
    document.getElementById('intro-screen').style.display = 'none';
    document.getElementById('damage-vignette').style.opacity = '0';
    document.exitPointerLock();
    this.openMenu({ skipAutoStart: true });
    return true;
  }

  refreshMenu() {
    const p = this.profile;
    const names = ['OLIVE', 'RUST', 'NAVY', 'TAN', 'SLATE', 'TEAL', 'VIOLET', 'MOSS'];
    const cs = document.getElementById('cloth-sel');
    cs.innerHTML = '';
    for (const i of p.data.owned.clothColors) {
      const opt = document.createElement('option');
      opt.value = i; opt.textContent = names[i] || ('Color ' + i);
      if (p.data.equipped.clothColor === i) opt.selected = true;
      cs.appendChild(opt);
    }
    document.getElementById('cap-state').textContent = p.data.equipped.cap ? 'ON' : 'OFF';
    document.getElementById('glasses-state').textContent = p.data.equipped.glasses ? 'ON' : 'OFF';
    const al = document.getElementById('ammo-shop');
    al.innerHTML = '';
    for (const a of SHOP.ammo) {
      const cur = this.weapons ? this.weapons.defs.find(d => d.id === a.weapon) : null;
      if (!cur) continue;
      const curReserve = (cur && cur.state) ? cur.state.reserve : '—';
      const row = document.createElement('div'); row.className = 'shop-item';
      row.innerHTML = `<div><div class="nm">${a.name}</div><div class="ds">◈ ${a.price} · RESERVE: ${curReserve}</div></div>`;
      const b = document.createElement('button'); b.textContent = 'BUY';
      b.onclick = () => {
        const r = this.profile.buyAmmo(a.id);
        if (r.ok) {
          const def = this.weapons.defs.find(d => d.id === a.weapon);
          if (def && def.state) def.state.reserve += a.amount;
          this.hud.toast && this.hud.toast('Bought ' + a.name);
        } else {
          this.hud.toast && this.hud.toast(r.msg);
        }
        this.refreshMenu();
      };
      row.appendChild(b); al.appendChild(row);
    }
  }

  applyProfileSettings() {
    const s = this.profile.data.settings;
    this.player && (this.player.sensitivity = s.sens);
    this._pendingQuality = s.quality;
    const sens = document.getElementById('sens');
    const vol = document.getElementById('vol');
    const quality = document.getElementById('quality');
    if (sens) sens.value = String(s.sens ?? 1);
    if (vol) vol.value = String(s.vol ?? 0.7);
    if (quality) quality.value = s.quality || 'high';
  }

  buildVehicleSpawnMenu() {
    const list = document.getElementById('vehicle-spawn-list');
    if (!list) return;
    const labels = {
      bike: { name: 'MOTORCYCLE', className: 'MOTORBIKE' },
      bus: { name: 'SCANIA TOURING', className: 'COACH' },
      bugatti: { name: 'BUGATTI CHIRON PUR SPORT', className: 'HYPERCAR' },
      heli: { name: 'MH-6 LITTLE BIRD', className:'HELICOPTER' },
      van: { name: 'IVECO DAILY', className: 'VAN' },
    };
    this.workshop = new Workshop(this);
    list.replaceChildren();
    Object.keys(CAR_MODELS).forEach((kind, index) => {
      const tune = CAR_PHYSICS[kind] || {};
      const meta = labels[kind] || {
        name: kind.replace(/[-_]+/g, ' ').toUpperCase(),
        className: 'VEHICLE',
      };
      const powertrain = kind === 'heli' ? 'TURBOSHAFT' : tune.powertrain?.type === 'ev' ? 'ELECTRIC' : 'COMBUSTION';
      const drivetrain = String(tune.drivetrain || 'DRIVE').toUpperCase();
      const speed = Number.isFinite(tune.speedometerMaxKmh)
        ? ' · ' + Math.round(tune.speedometerMaxKmh) + ' KM/H'
        : '';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'vehicle-spawn-card';
      button.dataset.vehicleKind = kind;
      button.setAttribute('aria-label', 'Customize ' + meta.name);
      const number = document.createElement('span');
      number.className = 'vehicle-spawn-number';
      number.textContent = String(index + 1).padStart(2, '0');
      const name = document.createElement('span');
      name.className = 'vehicle-spawn-name';
      name.textContent = meta.name;
      const type = document.createElement('span');
      type.className = 'vehicle-spawn-meta';
      type.textContent = meta.className + ' · ' + powertrain + ' · ' + drivetrain + speed;
      button.title=type.textContent;
      button.append(number, name);
      button.addEventListener('click', () => this.workshop.choose(kind,()=>{
        this.toggleVehicleSpawnMenu(false);
        this.requestVehicleSpawn(kind, meta.name);
      }));
      list.appendChild(button);
    });
  }

  toggleVehicleSpawnMenu(forceOpen, restorePointer = true) {
    const menu = document.getElementById('vehicle-spawn-menu');
    if (!menu) return false;
    const shouldOpen = typeof forceOpen === 'boolean'
      ? forceOpen
      : !this.vehicleSpawnMenuOpen;

    if (shouldOpen) {
      if (this.state !== 'playing' || !this.vehicles || this.vehicles._enterState || this.player?.skydive) return false;
      if (this.vehicleSpawnMenuOpen) return true;
      if (this.transitMenuOpen) {
        this.transitMenuOpen = false;
        this.hud.hideTransitMenu();
      }
      if (this.tools && this.tools.isOpen()) this.tools.close();
      this.vehicleSpawnMenuOpen = true;
      if (this._driveKeys) this._driveKeys.clear();
      if (this._crouchKeys) this._crouchKeys.clear();
      Object.assign(this.input, {
        forward: 0, right: 0, sprint: false, crouch: false, jump: false,
        climb: false, fire: false, ads: false, mouseDX: 0, mouseDY: 0,
      });
      this.lookDrag = false;
      menu.classList.remove('hidden');
      menu.setAttribute('aria-hidden', 'false');
      const crosshair = document.getElementById('crosshair');
      if (crosshair) crosshair.style.opacity = '0';
      // Set the open flag before releasing pointer lock; the lock-change
      // handler must not interpret this intentional menu interaction as pause.
      if (document.pointerLockElement) document.exitPointerLock();
      const kind=this.vehicles.driver?.kind || this.vehicles.vehicles[0]?.kind;
      const button=menu.querySelector('[data-vehicle-kind="'+kind+'"]') || menu.querySelector('[data-vehicle-kind]');
      button.focus();
      button.click();
      return true;
    }

    if (!this.vehicleSpawnMenuOpen) return false;
    this.vehicleSpawnMenuOpen = false;
    this.workshop.release();
    menu.classList.add('hidden');
    menu.setAttribute('aria-hidden', 'true');
    if (restorePointer && this.state === 'playing') this.lockPointer();
    return true;
  }

  requestVehicleSpawn(kind, label) {
    if (this.state !== 'playing' || !this.player || this.player.skydive
      || !this.vehicles || !CAR_MODELS[kind]) return false;
    const vehicles = this.vehicles;
    vehicles.spawnNearPlayer(kind, this.player).then((vehicle) => {
      if (vehicle) {
        this.hud.toast(label + ' READY · PRESS E TO ENTER');
        return;
      }
      const reason = vehicles.lastSpawnError?.message;
      this.hud.toast(reason
        ? label + ' SPAWN FAILED · CHECK CONSOLE'
        : 'NO CLEAR SPACE FOR ' + label);
    }).catch((error) => {
      console.error('[Vehicle] ' + label + ' spawn failed:', error);
      this.hud.toast(label + ' SPAWN FAILED · CHECK CONSOLE');
    });
    return true;
  }

  // ===== FREE ROAM =====
  startFreeRoam() {
    this.vehicles?.resetOccupant(this.player);
    this.match = { mode: 'freeroam', running: true };
    this.audio.init();
    this.audio.setVolume(parseFloat(document.getElementById('vol').value));
    this.audio.stopMusic();
    document.getElementById('menu-screen').style.display = 'none';
    this.hud.show();
    this.resetRun();
    this.state = 'playing';
    this.match.running = true;
    this.lockPointer();
    this.hud.waveBanner('FREE ROAM', 'THE CITY IS YOURS');
    for (let i = 0; i < Math.min(1, this._hostileCap); i++) this.spawnHostile();
    this.updateHud();
    if (location.search.includes('autostart')) this.autoDeploy();
  }

  // dev deep-link: ?ov=yaw,pitch,dist,tx,tz drops straight into overview camera
  autoDeploy() {
    const qp = new URLSearchParams(location.search);
    const ov = qp.get('ov');
    if (!ov) return;
    this.toggleOverview();
    const o = this.overview;
    if (!o) return;
    const [yaw, pitch, dist, tx, tz] = ov.split(',').map(parseFloat);
    if (!isNaN(yaw)) o.yaw = yaw;
    if (!isNaN(pitch)) o.pitch = pitch;
    if (!isNaN(dist)) o.dist = dist;
    if (!isNaN(tx)) o.tx = tx;
    if (!isNaN(tz)) o.tz = tz;
  }

  toggleOverview() {
    if (this.drone) this.toggleDrone();
    if (this.overview) {
      this.overview = null;
      this.hud.toast('FIRST PERSON');
      this.lockPointer();
    } else {
      this.overview = { yaw: 0.8, pitch: 0.5, dist: 460, tx: 0, tz: 0, ty: 12 };
      document.exitPointerLock();
      this.hud.toast('OVERVIEW — [O] BACK · DRAG ORBIT · WHEEL ZOOM · WASD PAN');
      document.getElementById('crosshair').style.opacity = 0;
    }
  }

  toggleDrone() {
    if (this.overview) this.toggleOverview();
    if (this.drone) {
      this.drone = null;
      this.hud.toast('FIRST PERSON');
      this.lockPointer();
      this.player.char.root.visible = !this.player.firstPerson;
      this.weapons.rig.visible = this.player.firstPerson;
    } else {
      const p = this.player.pos;
      this.drone = {
        pos: new THREE.Vector3(p.x, p.y + 15, p.z),
        yaw: this.player.yaw,
        pitch: -0.3,
        speed: 40,
      };
      this.player.char.root.visible = false;
      this.weapons.rig.visible = false;
      document.exitPointerLock();
      this.hud.toast('DRONE — [F5] EXIT · WASD FLY · MOUSE LOOK · SHIFT FAST · SPACE/CTRL UP/DOWN');
      document.getElementById('crosshair').style.opacity = 0;
    }
  }

  _showWeatherUI(active) {
    let el = document.getElementById('weather-panel');
    if (!el) {
      el = document.createElement('div');
      el.id = 'weather-panel';
      el.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:20;display:flex;flex-direction:column;gap:10px;padding:18px 24px;background:rgba(0,0,0,0.75);border-radius:14px;backdrop-filter:blur(8px);pointer-events:auto;';
      // Time of day buttons
      const timeLabel = document.createElement('div');
      timeLabel.textContent = 'TIME OF DAY';
      timeLabel.style.cssText = 'color:#aaa;font:600 11px "Bebas Neue","Oswald",sans-serif;letter-spacing:2px;text-align:center;';
      el.appendChild(timeLabel);
      const timeRow = document.createElement('div');
      timeRow.style.cssText = 'display:flex;gap:8px;';
      const times = [
        { id: 'morning', label: 'Morning', icon: '\u{1F305}', h: 8 },
        { id: 'afternoon', label: 'Afternoon', icon: '\u{2600}', h: 14 },
        { id: 'evening', label: 'Evening', icon: '\u{1F307}', h: 18 },
        { id: 'night', label: 'Night', icon: '\u{1F319}', h: 22 },
      ];
      for (const t of times) {
        const btn = document.createElement('button');
        btn.dataset.time = t.id;
        btn.textContent = `${t.icon} ${t.label}`;
        btn.style.cssText = 'padding:8px 14px;border:2px solid rgba(255,255,255,0.2);border-radius:8px;background:rgba(255,255,255,0.08);color:#ccc;font:600 13px "Bebas Neue","Oswald",sans-serif;cursor:pointer;transition:all .15s;';
        btn.onmouseenter = () => btn.style.background = 'rgba(255,255,255,0.2)';
        btn.onmouseleave = () => btn.style.background = 'rgba(255,255,255,0.08)';
        btn.onclick = () => {
          if (this.world.atmosphere) this.world.atmosphere.setTime(t.h);
          this.hud.toast(`TIME: ${t.label.toUpperCase()}`);
        };
        timeRow.appendChild(btn);
      }
      el.appendChild(timeRow);
      // Weather buttons
      const weatherLabel = document.createElement('div');
      weatherLabel.textContent = 'WEATHER';
      weatherLabel.style.cssText = 'color:#aaa;font:600 11px "Bebas Neue","Oswald",sans-serif;letter-spacing:2px;text-align:center;margin-top:4px;';
      el.appendChild(weatherLabel);
      const weatherRow = document.createElement('div');
      weatherRow.style.cssText = 'display:flex;gap:8px;';
      const weathers = [
        { id: 'clear', label: 'Clear', icon: '\u2600' },
        { id: 'overcast', label: 'Overcast', icon: '\u2601' },
        { id: 'fog', label: 'Fog', icon: '\u26B6' },
        { id: 'rain', label: 'Rain', icon: '\u2614' },
      ];
      for (const w of weathers) {
        const btn = document.createElement('button');
        btn.dataset.weather = w.id;
        btn.textContent = `${w.icon} ${w.label}`;
        btn.style.cssText = 'padding:8px 14px;border:2px solid rgba(255,255,255,0.2);border-radius:8px;background:rgba(255,255,255,0.08);color:#ccc;font:600 13px "Bebas Neue","Oswald",sans-serif;cursor:pointer;transition:all .15s;';
        btn.onmouseenter = () => btn.style.background = 'rgba(255,255,255,0.2)';
        btn.onmouseleave = () => btn.style.background = w.id === active ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.08)';
        btn.onclick = () => {
          if (this.world.atmosphere) this.world.atmosphere.weather = w.id;
          this.hud.toast(`WEATHER: ${w.id.toUpperCase()}`);
        };
        weatherRow.appendChild(btn);
      }
      el.appendChild(weatherRow);
      document.body.appendChild(el);
      setTimeout(() => { el.style.opacity = '1'; }, 10);
      this._weatherUITimer = setTimeout(() => { el.style.display = 'none'; }, 4000);
    } else {
      el.style.display = 'flex';
      clearTimeout(this._weatherUITimer);
      for (const btn of el.children) {
        btn.style.borderColor = btn.dataset.weather === active ? '#fff' : 'rgba(255,255,255,0.2)';
        btn.style.background = btn.dataset.weather === active ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.08)';
      }
      this._weatherUITimer = setTimeout(() => { el.style.display = 'none'; }, 3000);
    }
  }

  updateDrone(dt) {
    const d = this.drone;
    if (!d) return;
    const spd = d.speed * (this.input.sprint ? 3 : 1);
    const cy = Math.cos(d.yaw), sy = Math.sin(d.yaw);
    let vert = 0;
    if (this.input.jump) vert = 1;
    if (this.input.crouch) vert = -1;
    d.pos.x += (-sy * this.input.forward + cy * this.input.right) * spd * dt;
    d.pos.z += (-cy * this.input.forward - sy * this.input.right) * spd * dt;
    d.pos.y += vert * spd * dt;
    d.yaw += this.input.mouseDX * 0.004;
    d.pitch = Math.max(-1.5, Math.min(1.5, d.pitch + this.input.mouseDY * 0.004));
    const cp = Math.cos(d.pitch), sp = Math.sin(d.pitch);
    this.camera.position.set(
      d.pos.x + cp * Math.sin(d.yaw) * 0.1,
      d.pos.y + sp * 0.1,
      d.pos.z + cp * Math.cos(d.yaw) * 0.1
    );
    this.camera.lookAt(
      d.pos.x + cp * Math.sin(d.yaw) * 10,
      d.pos.y + sp * 10,
      d.pos.z + cp * Math.cos(d.yaw) * 10
    );
    this.input.mouseDX = 0;
    this.input.mouseDY = 0;
  }

  updateOverview(dt) {
    const o = this.overview;
    const spd = (this.input.sprint ? 260 : 90) * dt;
    const cy = Math.cos(o.yaw), sy = Math.sin(o.yaw);
    if (this.input.forward) { o.tx += -sy * this.input.forward * spd; o.tz += -cy * this.input.forward * spd; }
    if (this.input.right) { o.tx += cy * this.input.right * spd; o.tz += -sy * this.input.right * spd; }
    o.yaw += this.input.mouseDX * 0.004;
    o.pitch = Math.max(0.06, Math.min(1.45, o.pitch + this.input.mouseDY * 0.004));
    const cp = Math.cos(o.pitch), sp = Math.sin(o.pitch);
    this.camera.position.set(o.tx + o.dist * cp * Math.sin(o.yaw), o.ty + o.dist * sp, o.tz + o.dist * cp * Math.cos(o.yaw));
    this.camera.lookAt(o.tx, o.ty, o.tz);
    this.input.mouseDX = 0; this.input.mouseDY = 0;
  }

  respawn() {
    this.vehicles?.resetOccupant(this.player);
    document.getElementById('death-screen').style.display = 'none';
    this.hp = this.maxHp;
    this.killChain = { count: 0, timer: 0 };
    this.weapons.equip(0, true);
    for (const weapon of this.weapons.defs) {
      if (weapon.state) Object.assign(weapon.state, { mag: weapon.mag, reserve: weapon.reserve, cooldown: 0 });
    }
    const s = this.world.startPoint;
    const supportY = this.world.groundHeightAt
      ? this.world.groundHeightAt(s.x, s.z)
      : 0;
    this.player.pos.set(s.x, Math.max(0, Number(supportY) || 0), s.z);
    this.player.vel.set(0, 0, 0);
    this.player.jumpCameraHeight = 0;
    this.player.jumpCameraVelocity = 0;
    this.player._animationVelocityX = 0;
    this.player._animationVelocityZ = 0;
    this.player.yaw = s.yaw != null ? s.yaw : Math.PI;
    this.player.bodyYaw = this.player.yaw;
    this.player.actionAnimation = null;
    this.player.pitch = 0;
    this.player.onGround = true;
    this.player.skydive = false;
    if (this.physics) this.physics.setPlayerPosition(this.player.pos.x, this.player.pos.y, this.player.pos.z);
    this.player.char?.setRestPose?.();
    this.state = 'playing';
    this.hud.setHealth(this.hp, this.maxHp);
    this.updateHud();
    this.lockPointer();
    this.hud.toast('RESPAWNED');
  }

  resetRun() {
    this.vehicles?.resetOccupant(this.player);
    this.stats = { score: 0, kills: 0, deaths: 0, shotsFired: 0, shotsHit: 0 };
    this.diff = { dmg: 1.3, acc: 0.95, spd: 1.25, aggro: 1 };
    this.hp = 100;
    this.maxHp = 100;
    this.killChain = { count: 0, timer: 0 };
    this.enemyMgr.clearAll();
    if (this.civilians) this.civilians.resetPopulation();
    this.weapons.equip(0, true);
    // Reset only weapons that are actually registered. The current weapon
    // catalogue can contain fewer than three entries.
    for (const weapon of this.weapons.defs || []) {
      if (!weapon) continue;
      if (!weapon.state) {
        weapon.state = {
          mag: weapon.mag ?? 0,
          reserve: weapon.reserve ?? 0,
          reloading: false,
          reloadT: 0,
          lastShot: 0,
          semiLatch: false,
        };
      }
      weapon.state.mag = weapon.mag ?? weapon.state.mag;
      weapon.state.reserve = 240;
    }
    if (this.weapons.def && this.weapons.state) {
      this.weapons.hud.setWeapon(this.weapons.def, this.weapons.state);
    }
    const s = this.world.startPoint;
    const supportY = this.world.groundHeightAt
      ? this.world.groundHeightAt(s.x, s.z)
      : 0;
    this.player.pos.set(s.x, Math.max(0, Number(supportY) || 0), s.z);
    this.player.vel.set(0, 0, 0);
    this.player.jumpCameraHeight = 0;
    this.player.jumpCameraVelocity = 0;
    this.player._animationVelocityX = 0;
    this.player._animationVelocityZ = 0;
    this.player.yaw = s.yaw != null ? s.yaw : Math.PI;
    this.player.bodyYaw = this.player.yaw;
    this.player.actionAnimation = null;
    this.player.pitch = 0;
    this.player.onGround = true;
    if (this.physics) this.physics.setPlayerPosition(this.player.pos.x, this.player.pos.y, this.player.pos.z);
    this.player.char?.setRestPose?.();
    this.updateHud();
  }

  spawnHostile() {
    if (!this.world.spawnPoints || !this.world.spawnPoints.length) return;
    const names = ['MARLOWE', 'VEX', 'CORVUS', 'SABLE', 'TALON', 'ODIN', 'RAVEN', 'KESTREL', 'SLADE', 'BORG'];
    this.enemyMgr.spawnWave(1, 1, this.diff || { dmg: .9, acc: .7, spd: 1, aggro: .8 },
      { name: names[(Math.random() * names.length) | 0] });
    this.updateHud();
  }

  registerKill(enemy, headshot, weaponDef) {
    if (enemy && enemy.isPlayer) return;
    if (enemy?.civilian) return; // Civilian.takeDamage emits onCasualty once.
    this.stats.kills++;
    const base = headshot ? 150 : 100;
    this.killChain.count++;
    this.killChain.timer = 4;
    let bonus = 0;
    if (this.killChain.count === 2) { bonus = 50; this.hud.medal('DOUBLE KILL', '+50'); }
    else if (this.killChain.count === 3) { bonus = 100; this.hud.medal('TRIPLE KILL', '+100'); }
    else if (this.killChain.count >= 4) { bonus = 150; this.hud.medal('RAMPAGE x' + this.killChain.count, '+150'); }
    if (headshot) this.hud.medal('HEADSHOT', '+150');
    this.trackAchievementProgress('kill', headshot, weaponDef?.id);

    if (headshot && this.weapons.adsT < 0.3 && (weaponDef?.id === 'dmr' || weaponDef?.id === 'sniper')) {
      this.trackAchievementProgress('noScope', true, weaponDef?.id);
    }

    this.stats.score += base + bonus + 25;
    this.hud.killfeed('YOU', weaponDef.name, enemy.name, headshot);
    this.profile.addCoins(20);
    this.updateHud();
    this.achievements.check(this.hud);
  }

  trackAchievementProgress(killType, headshot, weaponId) {
    const prog = this.achievements.progress;
    prog.totalKills = (prog.totalKills || 0) + 1;
    if (headshot) prog.headshots = (prog.headshots || 0) + 1;
    if (killType === 'noScope') prog.noScopeKills = (prog.noScopeKills || 0) + 1;
    if (!prog.weaponKills) prog.weaponKills = {};
    prog.weaponKills[weaponId] = (prog.weaponKills[weaponId] || 0) + 1;
    if (this.killChain.count === 2) prog.doubleKills = (prog.doubleKills || 0) + 1;
    if (this.killChain.count === 3) prog.tripleKills = (prog.tripleKills || 0) + 1;
    if (this.killChain.count >= 4) prog.rampages = (prog.rampages || 0) + 1;
    this.achievements.saveProgress();
  }

  playerDown() {
    this.hp = 0;
    this.stats.deaths++;
    this.state = 'dead';
    document.exitPointerLock();

    const acc = this.stats.shotsFired ? Math.round(this.stats.shotsHit / this.stats.shotsFired * 100) : 0;
    document.getElementById('death-title').textContent = 'K.I.A.';
    document.getElementById('death-cause').textContent = 'ELIMINATED';
    document.getElementById('d-score').textContent = this.stats.score;
    document.getElementById('d-kills').textContent = this.stats.kills;
    document.getElementById('d-acc').textContent = acc + '%';
    document.getElementById('death-screen').style.display = 'flex';
    this.achievements.check(this.hud);
  }

  // ===== INPUT / UI =====
  bindUI() {
    const $ = (id) => document.getElementById(id);

    $('deploy-btn').onclick = () => {
      this.audio.init();
      this.audio.setVolume(parseFloat($('vol').value));
      this.audio.click();
      this.startFreeRoam();
    };
    $('respawn-btn').onclick = () => { this.audio.click(); this.respawn(); };
    $('resume-btn').onclick = () => { this.audio.click(); this.resume(); };
    $('hud-menu-button').onclick = () => { this.audio.click(); this.pause(); };
    $('open-pause-controls').onclick = () => { this.audio.click(); this.showPausePanel('controls'); };
    $('open-pause-settings').onclick = () => { this.audio.click(); this.showPausePanel('settings'); };
    $('pause-controls-back').onclick = () => { this.audio.click(); this.showPausePanel('main'); };
    $('pause-settings-back').onclick = () => { this.audio.click(); this.showPausePanel('main'); };
    $('return-to-menu-btn').onclick = () => { this.audio.click(); this.returnToMainMenu(); };
    $('death-menu-btn').onclick = () => { this.audio.click(); this.returnToMainMenu(); };
    $('open-cockpit-settings').onclick = () => { this.audio.click(); this.showPausePanel('cockpit'); };
    $('cockpit-back').onclick = () => { this.audio.click(); this.showPausePanel('main'); };
    $('cockpit-resume-btn').onclick = () => { this.audio.click(); this.resume(); };
    $('cockpit-reset').onclick = () => {
      if (this.vehicles && this.vehicles.resetInteriorCameraSettings()) this.refreshCockpitSettingsUI();
    };
    $('cockpit-view-toggle').onclick = () => {
      if (this.vehicles && this.vehicles.driver) {
        this.vehicles.toggleInteriorView();
        this.refreshCockpitSettingsUI();
      }
    };
    document.querySelectorAll('[data-cockpit-setting]').forEach((input) => {
      input.addEventListener('input', () => {
        const key = input.dataset.cockpitSetting;
        const value = Number(input.value);
        if (this.vehicles && this.vehicles.setInteriorCameraSetting(key, value)) {
          const output = document.querySelector('[data-cockpit-value="' + key + '"]');
          if (output) output.textContent = this.formatCockpitSetting(key, value);
        }
      });
    });
    $('sens').oninput = (e) => { this.player.sensitivity = parseFloat(e.target.value); this.profile.data.settings.sens = parseFloat(e.target.value); this.profile.save(); };
    $('vol').oninput = (e) => { this.audio.setVolume(parseFloat(e.target.value)); this.profile.data.settings.vol = parseFloat(e.target.value); this.profile.save(); };
    $('pause-sens').oninput = (e) => {
      const value = parseFloat(e.target.value);
      if (this.player) this.player.sensitivity = value;
      this.profile.data.settings.sens = value;
      document.getElementById('sens').value = String(value);
      document.getElementById('pause-sens-value').textContent = value.toFixed(1) + '×';
      this.profile.save();
    };
    $('pause-vol').oninput = (e) => {
      const value = parseFloat(e.target.value);
      this.audio.setVolume(value);
      this.profile.data.settings.vol = value;
      document.getElementById('vol').value = String(value);
      document.getElementById('pause-vol-value').textContent = Math.round(value * 100) + '%';
      this.profile.save();
    };
    $('pause-quality').onchange = (e) => {
      const next = this.resolveGraphicsQuality(e.target.value);
      if (next === this.profile.data.settings.quality) return;
      this.profile.data.settings.quality = next;
      this.profile.save();
      location.reload();
    };
    $('quality').onchange = (e) => {
      const next = this.resolveGraphicsQuality(e.target.value);
      if (next === this.profile.data.settings.quality) return;
      // World materials, atmosphere and asset budgets are built for the chosen
      // quality tier. Rebuild the world cleanly instead of changing only the
      // renderer and leaving low-quality materials in memory.
      this.profile.data.settings.quality = next;
      this.profile.save();
      location.reload();
    };
    const mapSel = $('map-select');
    if (mapSel) {
      mapSel.value = currentScene;
      mapSel.onchange = (e) => {
        const u = new URL(location.href);
        u.searchParams.set('scene', e.target.value);
        location.href = u.toString();
      };
    }

    document.querySelectorAll('.navbtn').forEach(b => b.onclick = () => {
      document.querySelectorAll('.navbtn').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      document.querySelectorAll('.sec').forEach(s => s.classList.add('hidden'));
      document.getElementById('sec-' + b.dataset.sec).classList.remove('hidden');
      this.audio && this.audio.click && this.audio.click();
    });

    $('outfit-sel').onchange = (e) => { this.profile.equip('outfit', e.target.value); this.player.applyProfile(this.profile,'outfit'); this.refreshMenu(); };
    $('cloth-sel').onchange = (e) => { this.profile.equip('cloth', parseInt(e.target.value, 10)); this.player.applyProfile(this.profile,'cloth'); this.refreshMenu(); };
    $('buy-cap').onclick = () => { const r = this.profile.buy('caps'); this.hud.toast(r.ok ? 'Cap owned!' : r.msg); this.refreshMenu(); };
    $('buy-glasses').onclick = () => { const r = this.profile.buy('glasses'); this.hud.toast(r.ok ? 'Shades owned!' : r.msg); this.refreshMenu(); };
    $('toggle-cap').onclick = () => { this.profile.equip('cap', !this.profile.data.equipped.cap); this.player.applyProfile(this.profile,'cap'); this.refreshMenu(); };
    $('toggle-glasses').onclick = () => { this.profile.equip('glasses', !this.profile.data.equipped.glasses); this.player.applyProfile(this.profile,'shades'); this.refreshMenu(); };

    this.buildVehicleSpawnMenu();
    const vehicleMenu = $('vehicle-spawn-menu');
    const closeVehicleMenu = () => this.toggleVehicleSpawnMenu(false);
    $('vehicle-spawn-close')?.addEventListener('click', closeVehicleMenu);
    vehicleMenu?.addEventListener('click', (event) => {
      if (event.target === vehicleMenu) closeVehicleMenu();
    });

    const introSkip = document.getElementById('intro-skip');
    if (introSkip) introSkip.onclick = () => { this.skipIntro = true; };
  }


  setupRemoteController() {
    if (typeof window.io !== 'function') return;
    const socket = window.io({ autoConnect: false, transports: ['websocket', 'polling'], reconnection: true });
    this.remoteSocket = socket;

    const codeBox = document.getElementById('remote-pair-result');
    const codeText = document.getElementById('remote-pair-code');
    const statusText = document.getElementById('remote-pair-status');
    const createButton = document.getElementById('remote-pair-create');

    socket.on('connect', () => {
      if (statusText && !this.remoteControllerConnected) statusText.textContent = 'CONNECTED TO GAME SERVER · GENERATE A CODE';
    });
    socket.on('connect_error', () => {
      if (statusText) statusText.textContent = 'SERVER CONNECTION FAILED · CHECK THE GAME SERVER';
    });
    socket.on('pair:created', (data) => {
      if (codeBox) codeBox.classList.remove('hidden');
      if (codeText) codeText.textContent = data.code;
      if (statusText) statusText.textContent = 'WAITING FOR PHONE · CODE EXPIRES IN 10 MINUTES';
      this.remotePairCode = data.code;
    });
    socket.on('pair:error', (data) => {
      if (statusText) statusText.textContent = String(data?.message || 'PAIRING FAILED').toUpperCase();
      this.hud?.toast?.(data?.message || 'Phone pairing failed');
    });
    socket.on('controller:connected', () => {
      this.remoteControllerConnected = true;
      if (statusText) statusText.textContent = 'PHONE CONNECTED · CONTROLS ARE LIVE';
      if (this.state === 'menu') {
        // Pairing happens from its own menu tab. Put the desktop back on PLAY
        // and make the first phone confirm land on the actual game start button.
        document.querySelector('.navbtn[data-sec="play"]')?.click();
        document.getElementById('deploy-btn')?.focus({ preventScroll: true });
        this.remoteMenuIndex = 0;
      }
      this.hud?.toast?.('PHONE CONTROLLER CONNECTED');
      this.sendRemoteGameMode();
    });
    socket.on('controller:disconnected', () => {
      this.remoteControllerConnected = false;
      this.remoteControllerState = null;
      this.remoteLastPacketAt = 0;
      this.clearRemoteControllerInput();
      if (statusText) statusText.textContent = 'PHONE DISCONNECTED · SAME CODE CAN RECONNECT';
      this.hud?.toast?.('PHONE CONTROLLER DISCONNECTED');
    });
    socket.on('controller:input', (packet) => {
      if (!packet || typeof packet !== 'object') return;
      this.remoteControllerState = packet;
      this.remoteLastPacketAt = performance.now();
    });
    socket.on('pair:expired', () => {
      this.remoteControllerConnected = false;
      this.remoteControllerState = null;
      if (codeBox) codeBox.classList.add('hidden');
      if (statusText) statusText.textContent = 'PAIR CODE EXPIRED · CREATE A NEW ONE';
    });
    socket.on('pair:closed', (data) => {
      this.remoteControllerConnected = false;
      this.remoteControllerState = null;
      this.clearRemoteControllerInput();
      if (codeBox) codeBox.classList.add('hidden');
      if (statusText) statusText.textContent = 'PHONE LINK CLOSED' + (data?.reason ? ' · ' + String(data.reason).toUpperCase() : '');
    });

    createButton?.addEventListener('click', () => {
      if (statusText) statusText.textContent = 'CONNECTING TO GAME SERVER…';
      const create = () => socket.emit('pair:create');
      if (socket.connected) create();
      else {
        socket.connect();
        socket.once('connect', create);
      }
    });
    document.getElementById('remote-pair-cancel')?.addEventListener('click', () => {
      socket.emit('pair:cancel');
    });
    document.getElementById('remote-pair-copy')?.addEventListener('click', async () => {
      if (!this.remotePairCode) return;
      try {
        await navigator.clipboard.writeText(this.remotePairCode);
        statusText.textContent = 'PAIR CODE COPIED';
      } catch (_) {
        statusText.textContent = 'PAIR CODE: ' + this.remotePairCode;
      }
    });
    document.getElementById('remote-open-controller')?.addEventListener('click', () => {
      window.open('./controller.html', '_blank', 'noopener');
    });

    this.remotePreviousButtons = {};
    this.remoteMenuIndex = 0;
    setInterval(() => {
      if (socket.connected && this.remotePairCode) this.sendRemoteGameMode();
    }, 300);
  }

  sendRemoteGameMode() {
    if (!this.remoteSocket?.connected || !this.remotePairCode) return;
    const driving = !!this.vehicles?.driver;
    const vehicle = this.vehicles?.driver;
    this.remoteSocket.emit('game:mode', {
      state: this.state,
      mode: driving ? 'vehicle' : 'foot',
      vehicleName: vehicle?.kind || '',
    });
  }

  clearRemoteControllerInput() {
    this.input.forward = 0;
    this.input.right = 0;
    this.input.sprint = false;
    this.input.crouch = false;
    this.input.jump = false;
    this.input.fire = false;
    this.input.ads = false;
    this.input.mouseDX = 0;
    this.input.mouseDY = 0;
    this.input.throwGrenade = false;
    this.remotePreviousButtons = {};
  }

  dispatchRemoteKey(code, modifiers = {}) {
    const keyByCode = {
      KeyE: 'e', KeyR: 'r', KeyV: 'v', KeyQ: 'q', KeyK: 'k',
      KeyX: 'x', KeyM: 'm', KeyO: 'o', Digit1: '1', Digit2: '2', Digit3: '3',
      Escape: 'Escape', Space: ' ',
    };
    const key = keyByCode[code] || code;
    window.dispatchEvent(new KeyboardEvent('keydown', {
      code, key, bubbles: true, cancelable: true,
      ctrlKey: !!modifiers.ctrlKey, metaKey: !!modifiers.metaKey,
    }));
    window.dispatchEvent(new KeyboardEvent('keyup', {
      code, key, bubbles: true, cancelable: true,
      ctrlKey: !!modifiers.ctrlKey, metaKey: !!modifiers.metaKey,
    }));
  }

  moveRemoteMenuFocus(direction) {
    const scope = this.state === 'paused' ? '#pause-screen' : '#menu-screen';
    const elements = Array.from(document.querySelectorAll(
      scope + ' button:not(:disabled), ' + scope + ' select:not(:disabled), ' + scope + ' input:not(:disabled)'
    )).filter((element) => {
      const style = getComputedStyle(element);
      return style.display !== 'none' && style.visibility !== 'hidden'
        && element.getClientRects().length && !element.closest('.hidden');
    });
    if (!elements.length) return;
    let index = elements.indexOf(document.activeElement);
    if (index < 0) {
      const preferred = this.state === 'menu'
        ? elements.indexOf(document.getElementById('deploy-btn'))
        : -1;
      index = preferred >= 0 ? preferred : (this.remoteMenuIndex || 0);
    }
    index = (index + direction + elements.length) % elements.length;
    this.remoteMenuIndex = index;
    elements[index].focus({ preventScroll: true });
  }

  handleRemoteControllerButton(control) {
    if (this.state !== 'playing') {
      if (control === 'DPAD_UP' || control === 'DPAD_LEFT') this.moveRemoteMenuFocus(-1);
      if (control === 'DPAD_DOWN' || control === 'DPAD_RIGHT') this.moveRemoteMenuFocus(1);
      if (control === 'CROSS') {
        const active = document.activeElement;
        const scope = this.state === 'paused' ? '#pause-screen' : '#menu-screen';
        const activeIsVisible = active && typeof active.click === 'function'
          && active !== document.body && active.closest(scope)
          && active.getClientRects().length && !active.closest('.hidden');
        if (activeIsVisible) active.click();
        else if (this.state === 'menu') document.getElementById('deploy-btn')?.click();
        else if (this.state === 'paused') document.getElementById('resume-btn')?.click();
      }
      if (control === 'CIRCLE' && this.state === 'paused') {
        const controlsPanel = document.getElementById('pause-controls-panel');
        const settingsPanel = document.getElementById('pause-settings-panel');
        const cockpitPanel = document.getElementById('pause-cockpit-panel');
        if (controlsPanel && !controlsPanel.classList.contains('hidden')) {
          document.getElementById('pause-controls-back')?.click();
        } else if (settingsPanel && !settingsPanel.classList.contains('hidden')) {
          document.getElementById('pause-settings-back')?.click();
        } else if (cockpitPanel && !cockpitPanel.classList.contains('hidden')) {
          document.getElementById('cockpit-back')?.click();
        } else {
          this.resume();
        }
      }
      if (control === 'OPTIONS') {
        if (this.state === 'paused') this.resume();
        else if (this.state === 'menu') document.getElementById('deploy-btn')?.click();
      }
      return;
    }

    switch (control) {
      case 'TRIANGLE': this.dispatchRemoteKey('KeyE'); break;
      case 'SQUARE':
        if (this.vehicles?.driver) this.dispatchRemoteKey('KeyV');
        else this.dispatchRemoteKey('KeyR');
        break;
      case 'CIRCLE':
        if (this.vehicles?.driver) this.toggleFullMap();
        else this.dispatchRemoteKey('KeyV');
        break;
      case 'L1': this.dispatchRemoteKey('KeyQ'); break;
      case 'DPAD_UP': this.dispatchRemoteKey('Digit1'); break;
      case 'DPAD_RIGHT': this.dispatchRemoteKey('Digit2'); break;
      case 'DPAD_LEFT': this.dispatchRemoteKey('Digit3'); break;
      case 'DPAD_DOWN': this.dispatchRemoteKey('KeyX'); break;
      case 'TOUCHPAD': this.toggleFullMap(); break;
      case 'SHARE': this.toggleVehicleSpawnMenu(); break;
      case 'OPTIONS': this.pause(); break;
      case 'PS': this.toggleOverview(); break;
      case 'R3': this.dispatchRemoteKey('KeyV'); break;
    }
  }

  applyRemoteControllerInput() {
    const packet = this.remoteControllerState;
    if (!this.remoteControllerConnected || !packet
      || performance.now() - (this.remoteLastPacketAt || 0) > 1400) {
      if (this.remoteControllerConnected && packet) {
        this.remoteControllerState = null;
        this.clearRemoteControllerInput();
      }
      return;
    }
    const buttons = packet.buttons || {};
    for (const [control, pressed] of Object.entries(buttons)) {
      if (pressed && !this.remotePreviousButtons?.[control]) {
        this.handleRemoteControllerButton(control);
      }
    }
    this.remotePreviousButtons = { ...buttons };

    // Button edges are consumed in every game state. Analogue movement is only
    // applied while playing so the phone can navigate the title and pause menus.
    if (this.state !== 'playing' || !this.player) return;

    const left = packet.left || { x: 0, y: 0 };
    const right = packet.right || { x: 0, y: 0 };
    const driving = !!this.vehicles?.driver;
    const clamp = (value) => Math.max(-1, Math.min(1, Number(value) || 0));

    if (driving) {
      const triggers = (buttons.R2 ? 1 : 0) - (buttons.L2 ? 1 : 0);
      const stickThrottle = -clamp(left.y);
      this.input.forward = Math.abs(triggers) > 0.01 ? triggers : stickThrottle;
      this.input.right = clamp(left.x);
      this.input.jump = !!(buttons.CROSS || buttons.R1);
      this.input.sprint = false;
      this.input.crouch = false;
      this.input.fire = false;
      this.input.ads = false;
      this.input.mouseDX = clamp(right.x) * 8;
      this.input.mouseDY = clamp(right.y) * 8;
    } else {
      this.input.forward = clamp(-left.y);
      this.input.right = clamp(left.x);
      this.input.sprint = !!buttons.R1;
      this.input.crouch = !!buttons.L3;
      this.input.jump = !!buttons.CROSS;
      this.input.fire = !!buttons.R2;
      this.input.ads = !!buttons.L2;
      this.input.mouseDX = 0;
      this.input.mouseDY = 0;
      if (!this.overview && !this.drone && !this.player.skydive) {
        this.player.onMouseMove(clamp(right.x) * 10, clamp(right.y) * 10);
      }
    }
  }

  bindInput() {
    const I = this.input;
    const driveKeys = this._driveKeys || (this._driveKeys = new Set());
    const driveKeyCodes = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
    ]);
    // Crouch is a held-key action. Track every crouch key independently so
    // releasing Ctrl cannot cancel C while C is still physically held.
    const crouchKeys = this._crouchKeys || (this._crouchKeys = new Set());
    const crouchKeyCodes = new Set(['KeyC', 'ControlLeft']);
    const updateDriveAxes = () => Object.assign(I, resolveDriveAxes(driveKeys));
    const updateCrouch = () => { I.crouch = crouchKeys.size > 0; };
    addEventListener('keydown', (e) => {
      if (this.vehicleSpawnMenuOpen) {
        if (e.code === 'Escape' || (e.code === 'KeyK' && e.target.type !== 'text')) {
          e.preventDefault();
          this.toggleVehicleSpawnMenu(false);
        }
        return;
      }
      if (this.state === 'paused' && e.code !== 'Escape') { e.preventDefault(); return; }
      if (driveKeyCodes.has(e.code)) {
        e.preventDefault();
        driveKeys.add(e.code);
        updateDriveAxes();
        return;
      }
      if (crouchKeyCodes.has(e.code)) {
        e.preventDefault();
        if (this.state === 'playing') crouchKeys.add(e.code);
        updateCrouch();
        return;
      }
      if (e.repeat) return;
      if (this.vehicles?._enterState && !['Escape','KeyK'].includes(e.code)) return;
      if (this.state === 'playing' && this.civilians?.currentConversation) {
        if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
          e.preventDefault();
          this.civilians.chooseDialogue(Number(e.code.slice(-1)) - 1);
          return;
        }
        if (e.code === 'Escape') {
          e.preventDefault();
          this.civilians.closeConversation();
          return;
        }
      }
      if(this.state==='playing' && this.seatPicker?.car && !this.transitMenuOpen && /^Digit[1-9]$/.test(e.code)
          && this.seatPicker.select(Number(e.code.slice(-1))-1)) {
        e.preventDefault();
        return;
      }
      switch (e.code) {
        case 'ShiftLeft': case 'ShiftRight': I.sprint = true; break;
        case 'Space':
          e.preventDefault();
          if(this.player?._traversal?.hold)this.player.useProp();
          else I.jump=true;
          break;
        case 'KeyR': if (this.state === 'playing' && !this.player.skydive && !(this.vehicles && this.vehicles.driver)) this.weapons.startReload(this); break;
        case 'KeyH': case 'Comma': case 'Period': case 'Slash': {
          const car=this.vehicles?.driver;
          if (!car) { if (e.code === 'KeyH') I.guard=true; break; }
          if (e.repeat || car.flight || car.activeSeat?.role!=='driver') break;
          if (e.code==='KeyH') {
            car.lighting.beam=beams[(beams.indexOf(car.lighting.beam)+1)%beams.length];
            this.hud.toast('HEADLIGHTS · '+car.lighting.beam.toUpperCase());
          } else {
            signalCar(car, {Comma:'Left', Period:'Right', Slash:'Hazards'}[e.code]);
            this.hud.toast('SIGNAL · '+car.signal.toUpperCase());
          }
          break;
        }
        case 'KeyJ':
          if (!e.repeat && this.state === 'playing' && !this.vehicles.driver && !this.vehicles._enterState
            && !this.enemyMgr.aliveCount()) {
            const p = this.player;
            const point = p.pos.clone().add(new THREE.Vector3(-Math.sin(p.yaw),0,-Math.cos(p.yaw)).multiplyScalar(8));
            point.y = this.world.groundHeightAt(point.x, point.z, p.pos.y + 1);
            if (!Number.isFinite(point.y) || !this.world.isCapsuleClearAt(point)) {
              this.hud.toast('FIND OPEN SPACE FOR PRACTICE');
              break;
            }
            const bot = new Enemy(this.scene, this.world, point, 1, this.diff);
            bot.yaw = p.yaw + Math.PI;
            this.enemyMgr.enemies.push(bot);
            this.hud.toast('PRACTICE • P PUNCH / HOLD H TO GUARD');
          }
          break;
        case 'KeyP':
          if (this.state === 'playing' && !this.player.skydive && !this.vehicles?.driver && !this.vehicles?._enterState) {
            I.melee = true;
            e.preventDefault();
          }
          break;
        case 'KeyX': if (this.state === 'playing' && !this.player.skydive && !(this.vehicles && this.vehicles.driver)) this.input.throwGrenade = true; break;
        case 'KeyF':
        case 'KeyZ':
          if(this.player?._traversal?.hold){this.player.useProp();break}
          if (this.state === 'playing' && !this.vehicles?.driver) {
            if (e.code === 'KeyF' && this.nearLoot) this.lootPickup();
            else I.climb = true;
          }
          e.preventDefault();
          break;
        case 'F9':
          if (this.state === 'playing' && this.vehicles) {
            const enabled = this.vehicles.togglePhysicsDebug();
            this.hud.toast(enabled ? 'VEHICLE PHYSICS DEBUG ON' : 'VEHICLE PHYSICS DEBUG OFF');
          }
          e.preventDefault();
          break;
        case 'F10':
          if (this.state === 'playing' && this.civilians) {
            const changed = this.civilians.cycleNearbyProfile(this.player.pos);
            this.hud.toast(changed
              ? 'NPC PROFILE: ' + changed.profileId.toUpperCase()
              : 'NO NPC NEARBY — PROFILE TEST');
          }
          e.preventDefault();
          break;
        case 'KeyK':
          e.preventDefault();
          this.toggleVehicleSpawnMenu();
          break;
        case 'KeyU':
          if (this.state === 'playing' && !this.player.skydive && !(this.vehicles && this.vehicles.driver) && this.nearTransit && this.world.namedLocations) {
            this.transitMenuOpen = !this.transitMenuOpen;
            if (this.transitMenuOpen) this.hud.showTransitMenu(this.world.namedLocations);
            else this.hud.hideTransitMenu();
          }
          break;
        case 'KeyV':
          if (this.state === 'playing' && this.vehicles && this.vehicles.driver) this.vehicles.toggleInteriorView();
          else if (this.state === 'playing') this.toggleView();
          break;
        case 'F6': window.open('./tools/asset-lab.html', 'open-world-asset-lab'); break;
        case 'KeyQ': if (this.state === 'playing' && !this.player.skydive && !(this.vehicles && this.vehicles.driver)) this.weapons.swap(); break;
        case 'KeyE':
          if (this.state === 'playing') {
            this.audio.resume();
            if(this.vehicles.driver?.walk){busAction(this,true);break}
            if(!this.vehicles?.driver && this.player.useProp())break;
            if (this.vehicles && this.vehicles.driver) {
              if (this.vehicles.exit(this.player)) this.audio.stopEngine();
            } else if (!(this.seatPicker?.car && this.seatPicker.explicit) && this.civilians && this.player.onGround && !this.player.skydive && this.civilians.tryInteract(this.player)) {
              // Civilian interaction takes priority over nearby vehicle/tool interaction.
            } else if (this.vehicles && this.player.onGround && !this.player.skydive) {
              const preferred = this.vehicles.preferredVehicle;
              const preferredDistance = preferred && this.vehicles.vehicles.includes(preferred)
                ? this.vehicles.surfaceDistance(preferred, this.player.pos.x, this.player.pos.z)
                : Infinity;
              const v = preferredDistance <= 4.5
                ? preferred
                : this.vehicles.nearest(this.player.pos.x, this.player.pos.z, 4.5);
              if (v) {
                this.vehicles.preferredVehicle = null;
                const seat=e.shiftKey?'front-passenger':this.seatPicker.car===v?this.seatPicker.selected:'driver';
                if(!this.vehicles.enter(v,this.player,seat))this.hud.toast('CANNOT BOARD NOW');
              }
              else if (this.tools && this.tools.isOpen()) this.tools.close();
              else if (this.tools) this.tools.open();
            } else if (this.tools && this.tools.isOpen()) this.tools.close();
            else if (this.tools && this.player && this.player.onGround && !this.player.skydive) this.tools.open();
          }
          break;
        case 'BracketLeft': if (this.state === 'playing') this.cycleClothes(-1); break;
        case 'BracketRight': if (this.state === 'playing') this.cycleClothes(1); break;
        case 'KeyN':
          if(this.state==='playing') this.hud.toast(boardCivilian(this)?'PASSENGER CALLED':'NEED A STOPPED BUS AND A NEARBY PEDESTRIAN');
          break;
        case 'KeyT':
          if(this.state==='playing' && busAction(this))this.hud.toast(this.vehicles.driver?'WASD WALK • E SIT • T EXIT':'LEFT BUS');
          break;
        case 'KeyI': case 'KeyL': {
          if(this.state!=='playing'||e.repeat)break;
          const car=this.vehicles.driver || this.vehicles.nearest(this.player.pos.x,this.player.pos.z,3);
          const panel=e.code==='KeyI'?'hood':'boot';
          this.hud.toast(togglePanel(car,panel)?panel.toUpperCase()+' TOGGLED':'NO MOVABLE PANEL HERE');
          break;
        }
        case 'KeyB': if (this.state === 'playing') this.toggleCap(); break;
        case 'KeyG': this.godMode = !this.godMode; this.hud.toast(this.godMode ? 'GOD MODE ON' : 'GOD MODE OFF'); break;
        case 'Digit1':
          if (this.state === 'playing' && !this.player.skydive && !this.vehicles?.driver && !this.player.char.weaponEquipped) this.weapons.swap();
          break;
        case 'Digit4': case 'Digit5': case 'Digit6': case 'Digit7': case 'Digit8': case 'Digit9':
          if (this.transitMenuOpen) {
            const idx = parseInt(e.code.slice(5)) - 1;
            const locs = this.world && this.world.namedLocations;
            if (locs && idx >= 0 && idx < locs.length) this.fastTravelTo(locs[idx]);
          }
          break;
        case 'KeyM':
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            this.toggleFullMap();
          } else if (this.state === 'playing' && this.vehicles?.driver?.activeSeat?.role === 'driver' && this.vehicles?.driver?.kind === 'cybertruck') {
            const mode = this.vehicles.toggleDriveMode();
            if (mode) this.hud.toast(mode === 'beast' ? 'DRIVE MODE: CYBERBEAST' : 'DRIVE MODE: DUAL MOTOR AWD');
          }
          break;
        case 'KeyY': if (this.state === 'playing') this.input.toRoof = true; break;
        case 'KeyO': if (this.state === 'playing') this.toggleOverview(); break;
        case 'F5': if (this.state === 'playing') this.toggleDrone(); break;
        case 'F6': if (this.state === 'playing' && this.world.atmosphere) { this.world.atmosphere.timeSpeed = Math.min((this.world.atmosphere.timeSpeed || 0) + 2, 20); this.hud.toast(`TIME SPEED: ${this.world.atmosphere.timeSpeed.toFixed(0)}x`); } break;
        case 'F7': if (this.state === 'playing' && this.world.atmosphere) { this.world.atmosphere.timeSpeed = Math.max((this.world.atmosphere.timeSpeed || 0) - 2, 0); this.hud.toast(`TIME SPEED: ${this.world.atmosphere.timeSpeed.toFixed(0)}x`); } break;
        case 'F8': if (this.state === 'playing' && this.world.atmosphere) { const tod = this.world.atmosphere; const times = [{name:'MORNING',h:8},{name:'AFTERNOON',h:14},{name:'EVENING',h:18},{name:'NIGHT',h:22}]; let ci = times.findIndex(t => { const d = Math.abs(tod.timeOfDay - t.h); return d < 3 || d > 21; }); ci = (ci + 1) % times.length; tod.setTime(times[ci].h); this.hud.toast(`TIME: ${times[ci].name}`); } break;
        case 'Escape':
          e.preventDefault();
          if (this.state === 'paused') this.resume();
          else if (this.fullMapOpen) this.toggleFullMap();
          else if (this.tools && this.tools.isOpen()) this.tools.close();
          else if (this.state === 'playing') this.pause();
          break;
      }
    });
    addEventListener('keyup', (e) => {
      if (this.vehicleSpawnMenuOpen) return;
      if (driveKeyCodes.has(e.code)) {
        e.preventDefault();
        if (driveKeys.delete(e.code)) updateDriveAxes();
      }
      if (crouchKeyCodes.has(e.code)) {
        e.preventDefault();
        crouchKeys.delete(e.code);
        updateCrouch();
      }
      switch (e.code) {
        case 'ShiftLeft': case 'ShiftRight': I.sprint = false; break;
        case 'Space': if(this.vehicles?.driver || this.state!=='playing' || this.drone || this.overview || this.player?.skydive) I.jump = false; break;
        case 'KeyH': I.guard = false; break;
      }
    });
    addEventListener('blur', () => {
      driveKeys.clear();
      crouchKeys.clear();
      updateDriveAxes();
      updateCrouch();
      I.sprint = false; I.jump = false; I.guard = false; I.fire = false; I.ads = false;
    });
    addEventListener('mousedown', (e) => {
      if (this.vehicleSpawnMenuOpen || this.state !== 'playing' || this.player.skydive || (this.tools && this.tools.isOpen())) return;
      if (e.button === 0) I.fire = true;
      if (e.button === 2) I.ads = true;
    });
    addEventListener('mouseup', (e) => {
      if (this.vehicleSpawnMenuOpen || (this.tools && this.tools.isOpen())) return;
      if (e.button === 0) I.fire = false;
      if (e.button === 2) I.ads = false;
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('wheel', (e) => {
      if (this.vehicleSpawnMenuOpen) return;
      if (this.tools && this.tools.isOpen()) { this.tools.handleWheel(e.deltaY); return; }
      if (this.overview) {
        this.overview.dist = Math.max(15, Math.min(2400, this.overview.dist * (e.deltaY > 0 ? 1.12 : 1 / 1.12)));
        return;
      }
      if(this.state==='playing' && this.vehicles.driver?.walk){
        chooseBusSeat(this.vehicles.driver,e.deltaY);
        return;
      }
      if(this.state==='playing' && this.seatPicker?.car && this.seatPicker.cycle(e.deltaY))return;
      if (this.state === 'playing' && !this.player.skydive && !(this.vehicles && this.vehicles.driver)) this.weapons.swap(e.deltaY > 0 ? 1 : -1);
    }, { passive: true });
    addEventListener('mousemove', (e) => {
      if (this.vehicleSpawnMenuOpen || this.state !== 'playing' || this.player.skydive || (this.tools && this.tools.isOpen())) return;
      if (this.drone) {
        this.input.mouseDX = e.movementX; this.input.mouseDY = e.movementY;
        return;
      }
      if (this.overview) {
        if (document.pointerLockElement === this.renderer.domElement || this.lookDrag) {
          this.input.mouseDX = e.movementX; this.input.mouseDY = e.movementY;
        }
        return;
      }
      if (document.pointerLockElement === this.renderer.domElement) {
        this.player.onMouseMove(e.movementX, e.movementY);
        I.mouseDX = e.movementX; I.mouseDY = e.movementY;
      } else if (this.lookDrag) {
        this.player.onMouseMove(e.movementX, e.movementY);
      }
    });
    addEventListener('mousedown', (e) => {
      if (e.target?.closest?.('.hud-interactive, #hud-menu-button, #vehicle-spawn-menu, #pause-screen, #menu-screen')) return;
      if (!this.vehicleSpawnMenuOpen && this.state === 'playing' && !this.player.skydive && document.pointerLockElement !== this.renderer.domElement && !(this.tools && this.tools.isOpen())) this.lookDrag = true;
    });
    addEventListener('mouseup', () => { this.lookDrag = false; });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== this.renderer.domElement && this.state === 'playing' && !this.player.skydive && !(this.tools && this.tools.isOpen()) && !this.drone && !this.vehicleSpawnMenuOpen) this.pause();
    });
  }

  lockPointer() {
    try { const p = this.renderer.domElement.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) {}
  }

  formatCockpitSetting(key, value) {
    const degrees = key === 'lookPitch' || key === 'lookYaw';
    return Number(value).toFixed(degrees ? 1 : 2) + (degrees ? '°' : ' m');
  }

  refreshCockpitSettingsUI() {
    const vehicle = this.vehicles && this.vehicles.driver;
    const settings = this.vehicles && this.vehicles.getInteriorCameraSettings();
    const hint = document.getElementById('cockpit-settings-hint');
    const toggle = document.getElementById('cockpit-view-toggle');
    if (hint) hint.textContent = vehicle
      ? vehicle.kind.toUpperCase() + ' · CHANGES SAVE FOR THIS VEHICLE'
      : 'ENTER A VEHICLE TO ADJUST ITS COCKPIT CAMERA. EACH VEHICLE KEEPS ITS OWN SETTINGS.';
    if (toggle) {
      toggle.disabled = !vehicle;
      toggle.textContent = this.vehicles && this.vehicles.interiorView ? 'EXIT COCKPIT VIEW · V' : 'ENTER COCKPIT VIEW · V';
    }
    const reset = document.getElementById('cockpit-reset');
    if (reset) reset.disabled = !vehicle;
    document.querySelectorAll('[data-cockpit-setting]').forEach((input) => {
      const key = input.dataset.cockpitSetting;
      const range = cockpitRange(key,vehicle?.baseInteriorCamera);
      input.min = range.min;
      input.max = range.max;
      input.disabled = !settings;
      if (settings && Number.isFinite(settings[key])) input.value = String(settings[key]);
      const output = document.querySelector('[data-cockpit-value="' + key + '"]');
      if (output) output.textContent = this.formatCockpitSetting(key, settings ? settings[key] : Number(input.value));
    });
  }

  showPausePanel(panel = 'main') {
    const panels = {
      main: 'pause-main-panel',
      controls: 'pause-controls-panel',
      settings: 'pause-settings-panel',
      cockpit: 'pause-cockpit-panel',
    };
    for (const [key, id] of Object.entries(panels)) {
      document.getElementById(id)?.classList.toggle('hidden', panel !== key);
    }
    if (panel === 'cockpit') this.refreshCockpitSettingsUI();
    if (panel === 'settings') this.refreshPauseSettingsUI();
  }

  refreshPauseSettingsUI() {
    const settings = this.profile.data.settings || {};
    const values = [
      ['pause-sens', settings.sens ?? 1],
      ['pause-vol', settings.vol ?? 0.7],
      ['pause-quality', settings.quality || 'high'],
    ];
    for (const [id, value] of values) {
      const input = document.getElementById(id);
      if (input) input.value = String(value);
    }
    const stats = document.getElementById('pause-frame-stats');
    if (stats && this._frameCount) {
      // Sort a copy only when the player asks for settings.
      const recent = this._frameHistory.slice(0, this._frameCount).sort();
      const fps = 1000 * recent.length / recent.reduce((sum, ms) => sum + ms, 0);
      const p95 = recent[Math.ceil(recent.length * 0.95) - 1];
      const { width, height } = this.renderer.domElement;
      const software = this._graphicsCapabilities.software;
      const hint = software ? ' · Software rendering detected. Check browser graphics acceleration.' : '';
      const status = this._shadowFallbackActive ? ' · Shadows paused' : this._effectsPaused ? ' · Reduced effects' : '';
      stats.textContent = `${recent.length} recent frame${recent.length === 1 ? '' : 's'} · ${fps.toFixed(1)} FPS · 95th percentile ${p95.toFixed(1)} ms · ${width} × ${height}${status}${hint}`;
    }
    const sensOut = document.getElementById('pause-sens-value');
    const volOut = document.getElementById('pause-vol-value');
    if (sensOut) sensOut.textContent = Number(settings.sens ?? 1).toFixed(1) + '×';
    if (volOut) volOut.textContent = Math.round(Number(settings.vol ?? 0.7) * 100) + '%';
  }

  pause() {
    if (this.state !== 'playing') return;
    if (this.vehicleSpawnMenuOpen) this.toggleVehicleSpawnMenu(false, false);
    if (this.audio && this.audio.stopEngine) this.audio.stopEngine();
    this.state = 'paused';
    if (this._driveKeys) this._driveKeys.clear();
    if (this._crouchKeys) this._crouchKeys.clear();
    this.input.forward = 0; this.input.right = 0;
    this.input.fire = false; this.input.ads = false;
    this.input.sprint = false; this.input.crouch = false; this.input.jump = false;
    if (document.pointerLockElement) document.exitPointerLock();
    this.showPausePanel('main');
    document.getElementById('pause-screen').style.display = 'flex';
  }

  resume() {
    if (this.state !== 'paused') return;
    document.getElementById('pause-screen').style.display = 'none';
    this.state = 'playing';
    if (this.vehicles && this.vehicles.driver) {
      this.vehicles._camPos = null;
      this.vehicles._camLook = null;
    }
    this.lockPointer();
  }

  toggleFullMap() {
    this.fullMapOpen = !this.fullMapOpen;
    document.getElementById('fullmap-wrap').classList.toggle('hidden', !this.fullMapOpen);
  }

  fastTravelTo(dest) {
    if (!dest || !this.player || !this.profile) return;
    const cost = 50;
    if (this.profile.coins < cost) { this.hud.toast('Not enough coins! ◈' + cost + ' needed'); return; }
    this.profile.spend(cost);
    this.profile.save();
    this.player.pos.set(dest.x, 0.5, dest.z);
    this.player.vel.set(0, 0, 0);
    if (this.physics) this.physics.setPlayerPosition(dest.x, 0.5, dest.z);
    this.transitMenuOpen = false;
    this.hud.hideTransitMenu();
    this.hud.toast('Fast-travel to ' + dest.name + '  ◈' + cost);
    this.audio.click && this.audio.click();
    this.updateHud();
  }

  toggleView() {
    this.player.firstPerson = !this.player.firstPerson;
    // New skinned rig: root contains the mesh; toggling root.visible is correct.
    // In first-person we hide the third-person body but show viewmodel arms + gun.
    // Use new helper so head/pack don't leak into FPS cam.
    if (this.player.char.setFirstPerson) this.player.char.setFirstPerson(this.player.firstPerson);
    else this.player.char.root.visible = !this.player.firstPerson;
    this.weapons.syncViewVisibility?.();
    this.audio && this.audio.click && this.audio.click();
    this.hud.toast(this.player.firstPerson ? 'FIRST PERSON' : 'THIRD PERSON');
  }

  cycleClothes(dir) {
    const p = this.player; const n = p.clothesPalette.length;
    p.colorIndex = (p.colorIndex + dir + n) % n;
    this.profile.data.equipped.clothColor = p.colorIndex; this.profile.save();
    const style={...preferences('player'),shirt:'#'+new THREE.Color().fromArray(p.clothesPalette[p.colorIndex]).getHexString()};
    saveStyle('player',style);
    dress(p.char,style);
    this.hud.toast && this.hud.toast('Outfit #' + (p.colorIndex + 1));
  }
  toggleCap() { this.profile.equip('cap', !this.profile.data.equipped.cap); this.player.applyProfile(this.profile,'cap'); this.hud.toast(this.profile.data.equipped.cap ? 'Cap on' : 'Cap off'); }
  toggleGlasses() { this.profile.equip('glasses', !this.profile.data.equipped.glasses); this.player.applyProfile(this.profile,'shades'); this.hud.toast(this.profile.data.equipped.glasses ? 'Shades on' : 'Shades off'); }

  damagePlayer(amount, fromEnemy) {
    if (this.godMode) return;
    if (this.state !== 'playing' || this.player.skydive) return;
    this.hp -= amount;
    this.lastDamageT = performance.now() / 1000;
    this.audio.hurt();
    this.fx.addShake(.15);
    if (fromEnemy) {
      const to = fromEnemy.pos.clone().sub(this.player.pos);
      const worldAngle = Math.atan2(-to.x, -to.z);
      const rel = worldAngle - this.player.yaw + Math.PI;
      this.hud.damageFrom(-rel);
    }
    this.hud.setHealth(this.hp, this.maxHp);
    if (this.hp <= 0) this.playerDown();
  }

  airstrikeDamage(p, radius, damage) {
    if (!this.enemyMgr || !this.fx) return;
    for (const e of this.enemyMgr.enemies) {
      if (!e.alive) continue;
      const dist = e.pos.distanceTo(p);
      if (dist < radius) {
        const dmg = damage * (1 - dist / radius) + 20;
        const killed = e.takeDamage(dmg, false);
        if (killed) this.registerKill(e, false, { name: 'PRECISION AIRSTRIKE', headMult: 1 });
      }
    }
    if (this.civilians) this.civilians.fleeFrom(p, radius + 10);
    const pd = this.player.pos.distanceTo(p);
    if (pd < radius) this.damagePlayer(Math.min(damage * (1 - pd / radius) * .5, 80), null);
    this.fx.addShake(.5);
  }

  updateHud() {
    const hostiles = this.enemyMgr ? this.enemyMgr.aliveCount() : 0;
    this.hud.setScore(this.stats.score, this.stats.kills, this.stats.deaths, 1, hostiles);
    this.hud.setHealth(this.hp, this.maxHp);
    const av = document.getElementById('alive-num'); if (av) av.textContent = hostiles;
    const ch = document.getElementById('coins-hud-v'); if (ch) ch.textContent = this.profile.coins;
  }

  // ===== LOOT =====
  lootPickup() {
    if (!this.nearLoot || !this.world) return;
    const L = this.nearLoot;
    const i = this.world.lootPoints.indexOf(L);
    if (i < 0) return;
    const at = new THREE.Vector3(L.x, 1, L.z);
    this.fx.burst(at, 14, new THREE.Color(1, .85, .3), 2.6, .6, .5, 1.1);
    this.audio.click && this.audio.click();
    const roll = Math.random();
    let msg = '';
    if (roll < 0.45) {
      const coins = 30 + ((Math.random() * 50) | 0);
      this.profile.addCoins(coins);
      msg = 'LOOTED: ◈' + coins;
    } else if (roll < 0.75) {
      const d = this.weapons.def;
      if (d && d.state) { d.state.reserve += 60; msg = 'LOOTED: +60 ' + d.name + ' AMMO'; }
      else { this.profile.addCoins(40); msg = 'LOOTED: ◈40'; }
    } else {
      const heal = Math.min(30, this.maxHp - this.hp);
      this.hp += heal;
      this.hud.setHealth(this.hp, this.maxHp);
      msg = heal > 0 ? 'LOOTED: +' + heal + ' INTEGRITY' : 'LOOTED: ◈25';
    }
    this.hud.toast && this.hud.toast(msg);
    this.world.removeLoot(i);
    this.nearLoot = null;
    this.stats.looted = (this.stats.looted || 0) + 1;
    this.updateHud();
  }

  // ===== CIVILIANS =====
  civilianDown(civ) {
    this.stats.civilianKills = (this.stats.civilianKills || 0) + 1;
    this.stats.score = Math.max(0, this.stats.score - 75);
    this.killChain.count = 0;
    this.killChain.timer = 0;
    this.fx.bloodPuff(civ.pos.clone().add(new THREE.Vector3(0, 1.1, 0)));
    this.hud.toast && this.hud.toast('CIVILIAN DOWN — -75 SCORE');
    this.audio.hurt && this.audio.hurt();
    this.updateHud();
  }

  // ===== MAIN LOOP =====
  tick() {
    const rawFrameDt = Math.max(0, this.clock.getDelta());
    this._rawFrameDt = rawFrameDt;
    const dt = Math.min(rawFrameDt, .05);
    this.applyRemoteControllerInput();
    if (this.vehicleSpawnMenuOpen) return;
    // The pause overlay is HTML. Repaint the frozen backdrop only on resize.
    if (this.state === 'paused' && !this._needsRepaint) return;
    this._needsRepaint = false;
    if (this.state === 'playing' && rawFrameDt > 0 && !document.hidden) {
      this._frameHistory[this._frameCount++ % this._frameHistory.length] = rawFrameDt * 1000;
    }
    if(this.state!=='playing' && this.seatPicker?.car)this.seatPicker.update(this.vehicles,this.player,false);
    if (this.state === 'playing') advancePlaying(this, rawFrameDt);
    else if (this.state === 'menu') this.tickMenu(dt);
    else if (this.state === 'intro') { this.tickIntro(dt); this.renderFrame(dt); return; }
    this.fx.update(dt);
    if (this.state === 'playing' && this.fx.shake > 0) {
      this.fx.getShakeOffset(this.shakeOffset);
      this.camera.position.add(this.shakeOffset);
    }
    // Simulation remains capped; graphics adaptation observes real elapsed frame time.
    this._updateDynamicResolution(rawFrameDt);
    this.tools.renderPip();
    this.renderFrame(dt);
  }

  tickMenu(dt) {
    const t = performance.now() / 1000 * .08;
    this.camera.position.set(Math.cos(t) * 34, 12, Math.sin(t) * 34);
    this.camera.lookAt(0, 2, 0);
    if (this.camera.fov !== 60) { this.camera.fov = 60; this.camera.updateProjectionMatrix(); }
  }

  tickPlaying(dt, lastStep = true) {
    const now = performance.now() / 1000;

    // overview camera: freeze the sim, orbit the fully-rendered map like the editor
    if (this.overview) {
      this.updateOverview(dt);
      this.updateAmbient(dt);
      this.hud.drawMinimap(this.player, this.enemyMgr.enemies, this.world);
      this.updateHud();
      return;
    }

    // drone camera: free-fly, no physics/enemies
    if (this.drone) {
      this.updateDrone(dt);
      this.updateAmbient(dt);
      this.hud.drawMinimap(this.player, this.enemyMgr.enemies, this.world);
      this.updateHud();
      return;
    }

    // ---- ismailg privileges: unlimited ammo ----
    if (this.ismailg) {
      for (const d of this.weapons.defs) {
        if (d.state) { d.state.mag = d.mag; d.state.reserve = 9999; }
      }
    }

    // ---- ambient hostiles: keep the streets alive ----
    if (this.enemyMgr.aliveCount() < this._hostileCap) {
      this._hostileTimer -= dt;
      if (this._hostileTimer <= 0) {
        this._hostileTimer = 6 + Math.random() * 8;
        this.spawnHostile();
      }
    }

    if (this.hp < this.maxHp && now - (this.lastDamageT || 0) > 4) {
      this.hp = Math.min(this.maxHp, this.hp + dt * 18); this.hud.setHealth(this.hp, this.maxHp);
    }

    const lowHp = 1 - this.hp / this.maxHp;
    this.hud.setVignette(Math.min(lowHp * .9 + (now - (this.lastDamageT || 0) < .3 ? .3 : 0), 1));

    if (this.killChain.timer > 0) { this.killChain.timer -= dt; if (this.killChain.timer <= 0) this.killChain.count = 0; }

    this.planeTimer -= dt;
    if (this.planeTimer <= 0) { this.planeTimer = 24 + Math.random() * 30; this.spawnPlane(); }

    let driving = !!(this.vehicles && this.vehicles.driver);
    const entering = !!(this.vehicles && this.vehicles._enterState);
    let passenger = driving && this.vehicles.driver.activeSeat?.role !== 'driver';

    // Move kinematic gameplay objects first, then advance Rapier. Stepping
    // before movement made collision/query state trail player and vehicle transforms.
    if (driving || entering) {
      this.vehicles.update(dt, this.input, this.player);
      driving=!!this.vehicles.driver;
      passenger=driving && this.vehicles.driver.activeSeat?.role!=='driver';
    } else {
      this.player.update(dt, this.input);
    }
    // Consume a tap once, even when keydown and keyup share a slow frame.
    this.input.climb = false;
    if (this.physics && this.physics.world) {
      this.physics.step(dt, (physicsDt) => {
        if (this.vehicles) this.vehicles.stepPhysics(physicsDt);
      });
    }
    if (this.vehicles) {
      this.vehicles.syncDynamicBodies(dt, this.physics?.getInterpolationAlpha?.() ?? 1);
      this.vehicles.updateTraffic(dt);
      updateImpacts(this,dt);
      if (this.vehicles._enterState) this.vehicles.updateDoorCamera(dt,this.player);
      else if (this.vehicles.driver) {
        this.vehicles.updateChaseCamera(dt, this.input, this.player);
        if (this.audio && this.audio.updateVehicleEngine) {
          this.audio.updateVehicleEngine(
            this.vehicles.driver,
            this.vehicles.getEngineAudioState(dt),
          );
        }
      }
    }

    const streamingPosition = this.vehicles?.driver?.pos || this.player?.pos;
    if (lastStep && streamingPosition && this.world._streamingConfig.enabled) this.world.updateStreaming(
      streamingPosition, this._rawFrameDt || dt,
    );

    // update atmospheric sky (time-of-day, lighting, clouds)
    if (this.world.atmosphere) {
      this.world.atmosphere.update(dt, this.camera.position);
    }
    const wt = this.weapons.def.id;
    if (wt !== this.player.weaponType) { this.player.weaponType = wt; this.player.char.setAppearance({ weaponType: wt }); }

    this.world.updateReactive(dt, this.fx, this.audio, this.player, this.enemyMgr.enemies, this);
    const roof = this.player.nearestRoof();
    this.hud.showRoofPrompt(!!roof && !this.player.skydive && !driving);
    if (this.input.toRoof && !driving) { if (roof) this.player.goToRoof(roof); this.input.toRoof = false; }
    if (this.input.toRoof && driving) this.input.toRoof = false;

    // climb prompt
    const cpEl = document.getElementById('climb-prompt');
    if (cpEl) {
      const nearClimb = !driving && !this.player.skydive && this.player.onGround && !this.player.nearPortal && this.player.nearestClimbable();
      const held=this.player._traversal?.hold;
      const seat=!driving && !this.player.climbing && nearAction(this.player,true);
      const route = this.player._traversal?.action;
      const manual = route?.kind === 'stairs' || route?.kind === 'ladder';
      cpEl.classList.toggle('hidden', !held && !seat && !nearClimb && !manual);
      cpEl.textContent = manual ? '[W / ↑] UP   [S / ↓] DOWN   RELEASE TO STOP'
        :held ? '[E] STAND' :seat ? '[E] SIT'
        :nearClimb?.kind === 'ladder' || nearClimb?.kind === 'stairs'
          ? (nearClimb.down ? '[S / ↓] DESCEND ' : '[W / ↑] CLIMB ') + nearClimb.kind.toUpperCase()
        :nearClimb?.stand?'[SPACE] CLIMB ON TOP':'[SPACE] CLIMB OVER';
    }

    // portal prompt
    const ppEl = document.getElementById('portal-prompt');
    if (ppEl) {
      const nearPortal = !driving && !this.player.skydive && this.player.onGround && this.player.nearPortal;
      ppEl.classList.toggle('hidden', !nearPortal);
      if (nearPortal) {
        ppEl.textContent = this.player.insideBuilding ? 'PRESS [F] TO EXIT' : 'PRESS [F] TO ENTER';
      }
    }

    // vehicle enter/exit prompt
    const vpEl = document.getElementById('vehicle-prompt');
    if (vpEl) {
      document.getElementById('hud').classList.toggle('in-vehicle', driving);
      this.seatPicker.update(this.vehicles,this.player,!driving && !entering && this.player.onGround &&
        !this.player.skydive && !this.player.climbing && !this.transitMenuOpen && !this.civilians?.currentConversation);
      vpEl.classList.toggle('hidden', entering || !driving);
      const car=this.vehicles.driver;
      if (car?.walk) vpEl.textContent=busHint(car);
      else if(car?.kind==='bus'&&passenger)vpEl.textContent='[T] STAND UP · [E] EXIT';
      else if(car?.kind==='heli'&&!passenger)vpEl.textContent='SHIFT / C LIFT · W / S FLY · A / D TURN · LAND TO EXIT';
      else if (driving) vpEl.textContent = passenger
        ? 'PASSENGER · PRESS [E] TO EXIT'
        : 'W / S DRIVE · V VIEW · K VEHICLE · H LIGHTS · E EXIT' +
          (car?.signal && car.signal!=='Off' ? ' · '+car.signal.toUpperCase() : '');

    }

    this.nearTransit = null;
    if (this.player.onGround && !this.player.skydive && this.world.transitPoints && this.world.transitPoints.length) {
      const pp = this.player.pos;
      const ts = this.world.transitPoints[0];
      if (ts && Math.hypot(pp.x - ts.x, pp.z - ts.z) < 6) this.nearTransit = ts;
    }
    const tpEl = document.getElementById('transit-prompt');
    if (tpEl) {
      const show = !!this.nearTransit && !this.transitMenuOpen;
      tpEl.classList.toggle('hidden', !show);
      if (show) {
        const coin = this.profile ? this.profile.coins : 0;
        tpEl.textContent = 'PRESS [U] TO FAST-TRAVEL  ◈' + coin;
      }
    }
    if (this.transitMenuOpen && !this.nearTransit) {
      this.transitMenuOpen = false;
      this.hud.hideTransitMenu();
    }

    // ---- loot pickup ----
    this.nearLoot = null;
    if (this.player.onGround && !this.player.skydive && !driving) {
      const pp = this.player.pos;
      for (const L of this.world.lootPoints) {
        if (L.looted) continue;
        if (Math.hypot(L.x - pp.x, L.z - pp.z) < 2.2) { this.nearLoot = L; break; }
      }
    }
    const lpEl = document.getElementById('loot-prompt');
    if (lpEl) lpEl.classList.toggle('hidden', !this.nearLoot);

    // weather button — always visible when playing
    const wbEl = document.getElementById('weather-btn');
    if (wbEl) {
      // The low-memory renderer has a static sky and no time-of-day system.
      // Don't show an F8 control there when the key handler cannot change it.
      wbEl.style.display = (this.state === 'playing' && !driving && this.world.atmosphere) ? 'block' : 'none';
      wbEl.onclick = () => { if (this.world.atmosphere) { const tod = this.world.atmosphere; const times = [{name:'MORNING',h:8},{name:'AFTERNOON',h:14},{name:'EVENING',h:18},{name:'NIGHT',h:22}]; let ci = times.findIndex(t => { const d = Math.abs(tod.timeOfDay - t.h); return d < 3 || d > 21; }); ci = (ci + 1) % times.length; tod.setTime(times[ci].h); this.hud.toast(`TIME: ${times[ci].name}`); } };
      const ap = this.world.atmosphere ? this.world.atmosphere.phaseName : 'day';
      wbEl.textContent = `F8: ${ap.toUpperCase()}`;
    }

    this.updateAmbient(dt);
    if (driving || entering || this.player.skydive) this.weapons.rig.visible = false;
    if (!this.player.skydive && !driving && !entering) {
      const hittables = this._hittableBuffer;
      hittables.length = 0;
      for (const enemy of this.enemyMgr.enemies) hittables.push(enemy);
      if (this.civilians) {
        for (const civilian of this.civilians.list) if (civilian.alive) hittables.push(civilian);
      }
      this.weapons.update(dt, this.input, hittables, this._onWeaponKill, this);
    }
    this.enemyMgr.update(dt, this.player, this._onPlayerDamage, this);
    if (!driving && !entering && this.player.consumePunchImpact?.()) {
      const origin = this.player.pos;
      const forward = new THREE.Vector3(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
      let target = null;
      let nearestDistance = 1.22;
      const shoulder = origin.clone().add(new THREE.Vector3(0, 1.3, 0));
      for (const enemy of this._hittableBuffer) {
        if (!enemy?.alive || !enemy.pos) continue;
        const delta = new THREE.Vector3(
          enemy.pos.x - origin.x, 0, enemy.pos.z - origin.z,
        );
        const distance = delta.length();
        if (distance < 0.12 || distance > nearestDistance
          || Math.abs((enemy.pos.y || 0) - origin.y) > 1.1) continue;
        if (delta.normalize().dot(forward) < .7) continue;
        const chest = enemy.pos.clone().add(new THREE.Vector3(0, 1.2, 0));
        if (this.world.losBlocked(shoulder, chest)) continue;
        target = enemy;
        nearestDistance = distance;
      }
      if (target) {
        this.audio.impact();
        const damage = 24;
        const killed = target.takeDamage(damage, false);
        if (killed && !target.civilian) this._onWeaponKill(target, false, { name: 'Fists', id: 'melee' });
        const impact = target.pos.clone().add(new THREE.Vector3(0, 1.0, 0));
        this.fx.burst(impact, 7, new THREE.Color(1, 0.55, 0.16), 2.4, 0.45, 0.55, 1.1);
      }
    }
    if (this.civilians) {
      const shots = this.stats.shotsFired || 0;
      const playerFired = shots > (this._lastCivilianShotCount || 0);
      this._lastCivilianShotCount = shots;
      if (playerFired) this.civilians.fleeFrom(this.player.pos, 25);
      const context = this._civilianUpdateContext;
      context.player = this.player;
      context.vehicles = this.vehicles;
      context.aiming = this.weapons.adsT > 0.45;
      context.camera = this.camera;
      context.gunshot = playerFired;
      this.civilians.update(dt, context);
    }
    this.tools.update(dt);
    if (!driving && !this.player.skydive) this.input.jump = false;
    this.input.melee = false;

    if (!lastStep) return; // Draw maps and update HUD once per presented frame.
    const spread = (this.weapons.def.spreadHip * (1 - this.weapons.adsT) + this.weapons.def.spreadAds * this.weapons.adsT) * 900 + 8;
    this.hud.setCrosshairSpread(driving ? 0 : (this.weapons.adsT > .7 ? 2 : spread));
    const showCrosshair = !this.player.skydive && !driving && !entering && this.weapons.adsT > 0.3;
    document.getElementById('crosshair').style.opacity = showCrosshair ? Math.min(1, (this.weapons.adsT - 0.3) * 2.5) : 0;
    this.hud.setStance(driving
      ? (passenger
        ? 'PASSENGER · [E] EXIT'
        : `DRIVING · ${Math.round(Math.abs(this.vehicles.driver.speed) * 3.6)} KM/H · [E] EXIT`)
      : (this.player.crouched ? 'CROUCHED' : this.player.sprinting ? 'SPRINTING' : 'STANDING') + ' · [SHIFT] SPRINT · [C] CROUCH');
    this.hud.drawMinimap(this.player, this.enemyMgr.enemies, this.world);
    if (this.fullMapOpen) this.hud.drawFullMap(this.player, this.enemyMgr.enemies, this.world);
    this.updateHud();
  }

  // ---- INTRO ----
  playIntro() {
    this.state = 'intro';
    const cap = document.getElementById('intro-cap');
    const skip = document.getElementById('intro-skip');
    const scr = document.getElementById('intro-screen');
    if (scr) scr.style.display = 'flex';
    if (cap) { cap.textContent = 'ONE CITY · CRAFTED BY HAND'; cap.style.opacity = 1; }
    this.audio.init();
    this.audio.startMusic(true);

    const introObjs = [];
    const soldiers = [];
    const outfits = ['camo', 'navy', 'soldier', 'casual', 'cadpat', 'urban'];
    const pts = (this.world.spawnPoints && this.world.spawnPoints.length) ? this.world.spawnPoints
      : [new THREE.Vector3(0, 0, 0), new THREE.Vector3(20, 0, -20), new THREE.Vector3(-20, 0, 20)];
    for (let i = 0; i < 10; i++) {
      const base = pts[(Math.random() * pts.length) | 0].clone();
      base.x += (Math.random() - .5) * 14; base.z += (Math.random() - .5) * 14;
      const ch = new Character({
        skin: [0.7, 0.56, 0.44], pants: [0.18, 0.2, 0.22], shirt: [0.3, 0.3, 0.26],
        boots: [0.12, 0.12, 0.12], vest: [0.26, 0.27, 0.23], helmet: Math.random() < .7,
        weaponType: ['rifle', 'rifle', 'smg', 'shotgun', 'dmr', 'lmg'][(Math.random() * 6) | 0],
        weaponTint: [0.15, 0.15, 0.18]
      });
      ch.setAppearance({ outfit: outfits[(Math.random() * outfits.length) | 0], glasses: Math.random() < .4, showCap: Math.random() < .3 });
      ch.root.position.copy(base);
      ch.root.rotation.y = Math.random() * Math.PI * 2;
      this.scene.add(ch.root); introObjs.push(ch.root);
      soldiers.push({ ch, phase: Math.random() * 10, yaw: ch.root.rotation.y, aim: Math.random() < .5, idx: i });
    }

    const planes = [];
    const mkPlane = (scale, color) => {
      const g = new THREE.Group();
      const m = new THREE.MeshStandardMaterial({ color, roughness: .8, metalness: .2 });
      g.add(new THREE.Mesh(new THREE.BoxGeometry(3.4 * scale, 2.6 * scale, 22 * scale), m));
      const wing = new THREE.Mesh(new THREE.BoxGeometry(26 * scale, .5 * scale, 4.4 * scale),
        new THREE.MeshStandardMaterial({ color: 0x2b2f2a, roughness: .85 }));
      wing.position.y = .6 * scale; g.add(wing);
      const glow = new THREE.Mesh(new THREE.SphereGeometry(.9 * scale, 8, 6), new THREE.MeshBasicMaterial({ color: 0x66ccff }));
      glow.position.set(0, 0, -11.5 * scale); g.add(glow);
      return g;
    };
    for (let i = 0; i < 4; i++) {
      const g = mkPlane(1, 0x39432f);
      const dir = i % 2 ? 1 : -1;
      g.position.set(-dir * 170, 34 + i * 7, (Math.random() - .5) * 80);
      g.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      this.scene.add(g); introObjs.push(g);
      planes.push({ mesh: g, vx: dir * (30 + Math.random() * 16) });
    }

    this.introObjs = introObjs;
    this.intro = { soldiers, planes, t: 0, cap, skip, scr, duration: 13, fxT: 0 };

    const end = () => {
      if (this.state !== 'intro') return;
      if (scr) scr.style.display = 'none';
      for (const o of introObjs) this.scene.remove(o);
      this.intro = null; this.introObjs = null;
      if (this.camera.fov !== 60) { this.camera.fov = 60; this.camera.updateProjectionMatrix(); }
      this.openMenu();
    };
    this._endIntro = end;
    if (skip) skip.onclick = () => { this.audio && this.audio.click && this.audio.click(); end(); };
    this._capTimer = 0; this._capIdx = 0;
    if (location.search.includes('autostart')) { end(); }
  }

  tickIntro(dt) {
    const I = this.intro; if (!I) return;
    I.t += dt; I.fxT += dt;
    this._capTimer += dt;
    if (this._capTimer > 3.2) {
      this._capTimer = 0; this._capIdx = (this._capIdx + 1) % 4;
      const caps = ['ONE CITY · CRAFTED BY HAND', 'NO GRIDS · NO GENERATION · PLACED BY HAND', 'EVERY CORNER TELLS A STORY', 'OPEN WORLD'];
      if (I.cap) { I.cap.style.opacity = 0; setTimeout(() => { if (I.cap) { I.cap.textContent = caps[this._capIdx]; I.cap.style.opacity = 1; } }, 400); }
    }
    I.tickCount = (I.tickCount || 0) + 1;
    for (const s of I.soldiers) {
      s.phase += dt * (2 + Math.random() * 1.5);
      if (I.tickCount % 3 !== s.idx % 3) continue;
      const speed = 0.5 + (s.aim ? 0.3 : 0.8);
      s.ch.setState({
        x: s.ch.root.position.x, y: 0, z: s.ch.root.position.z, yaw: s.yaw, pitch: 0,
        crouch: 0, aim: s.aim ? 1 : 0, moveX: 0, moveZ: 1, sprint: 0, lean: 0,
        speed, phase: s.phase, weaponType: s.ch.weaponType, airborne: 0, landDip: 0
      });
      if (s.aim && Math.random() < dt * 6) {
        const muzzle = s.ch.root.position.clone().add(new THREE.Vector3(0, 1.35, 0));
        const tgt = I.soldiers[(Math.random() * I.soldiers.length) | 0].ch.root.position.clone().add(new THREE.Vector3(0, 1.3, 0));
        this.fx.tracer(muzzle, tgt, 0xffd36a);
        this.fx.flashLight(muzzle, 0xffd070, 8, .04);
        this.audio.enemyShot(muzzle.distanceTo(tgt));
      }
    }
    for (const p of I.planes) {
      p.mesh.position.x += p.vx * dt;
      if (Math.abs(p.mesh.position.x) > 180) p.mesh.position.x = -Math.sign(p.vx) * 180;
    }
    if (I.fxT > 0.35) {
      I.fxT = 0;
      const a = Math.random() * Math.PI * 2, r = 20 + Math.random() * 90;
      const at = new THREE.Vector3(Math.cos(a) * r, 0.5, Math.sin(a) * r);
      this.fx.burst(at, 16, new THREE.Color(1, .5 + Math.random() * .3, .12), 4, .7, .9, 2.2);
      this.fx.flashLight(at.clone().add(new THREE.Vector3(0, 2, 0)), 0xff5a10, 14, .12);
      this.fx.smoke(at.clone().add(new THREE.Vector3(0, 1, 0)), .8, 1.2, 2.4);
      this.audio.explosion ? this.audio.explosion() : this.audio.enemyShot(60);
    }
    this.fx.update(dt);

    const t = I.t, D = I.duration, k = Math.min(t / D, 1);
    const ang = t * 0.3;
    const rad = 54 - k * 30 + Math.sin(t * 0.7) * 6;
    const h = 22 - k * 12 + Math.sin(t * 0.9) * 4;
    this.camera.position.set(Math.cos(ang) * rad, h, Math.sin(ang) * rad);
    this.camera.lookAt(Math.sin(t * 0.4) * 10, 2 + Math.cos(t * 0.5) * 3, Math.cos(t * 0.3) * 10);
    if (this.camera.fov !== 60) { this.camera.fov = 60; this.camera.updateProjectionMatrix(); }

    if (this.skipIntro || t >= D) { this.skipIntro = false; this._endIntro(); }
  }

  spawnPlane() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, .5, 5), new THREE.MeshStandardMaterial({ color: 0x2b2f2a, roughness: .8 }));
    g.add(body);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(9, .12, 1.2), new THREE.MeshStandardMaterial({ color: 0x39432f, roughness: .85 }));
    g.add(wing);
    const dir = Math.random() < .5 ? 1 : -1;
    const y = 34 + Math.random() * 10;
    g.position.set(-dir * 160, y, (Math.random() - .5) * 120);
    g.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    this.scene.add(g);
    this.ambientPlanes.push({ mesh: g, vx: dir * (28 + Math.random() * 14) });
    this.audio.planeDrone(60);
  }

  updateAmbient(dt) {
    for (let i = this.ambientPlanes.length - 1; i >= 0; i--) {
      const p = this.ambientPlanes[i];
      p.mesh.position.x += p.vx * dt;
      if (Math.abs(p.mesh.position.x) > 180) { this.scene.remove(p.mesh); this.ambientPlanes.splice(i, 1); }
    }
  }

  detectGraphicsCapabilities() {
    const gl = this.renderer.getContext();
    let rendererName = '';
    try {
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      rendererName = debug
        ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) || '')
        : String(gl.getParameter(gl.RENDERER) || '');
    } catch {}
    const deviceMemory = Number(navigator.deviceMemory) || 0;
    const maxTextureSize = this.renderer.capabilities?.maxTextureSize || 0;
    const maxRenderbufferSize = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 0;
    const software = /SwiftShader|llvmpipe|WARP|Microsoft Basic Render Driver/i.test(rendererName);
    const legacyGpu = software || /Intel.*HD Graphics 5\d\d|HD Graphics 520|Mali-4|Adreno 3\d\d/i.test(rendererName);
    const modernGpu = /GeForce|RTX|GTX 1[0-9]{3}|Radeon RX|AMD Radeon Pro|Arc A|Apple M[1-9]/i.test(rendererName);
    const webgl2 = !!this.renderer.capabilities?.isWebGL2;
    const ultra = webgl2
      && maxTextureSize >= 8192
      && maxRenderbufferSize >= 8192
      && !legacyGpu
      && modernGpu
      && (deviceMemory === 0 || deviceMemory >= 8);
    const capabilities = {
      webgl2,
      renderer: rendererName || 'Unknown GPU',
      deviceMemory,
      maxTextureSize,
      maxRenderbufferSize,
      maxAnisotropy: this.renderer.capabilities?.getMaxAnisotropy?.() || 1,
      legacyGpu,
      software,
      ultra,
    };
    console.info('[Graphics] Capabilities', capabilities);
    return capabilities;
  }

  resolveGraphicsQuality(requested) {
    const quality = GRAPHICS_PROFILES[requested] ? requested : 'high';
    if (quality === 'ultra' && !this._graphicsCapabilities?.ultra) {
      console.warn('[Graphics] Ultra is unavailable on this GPU; using High.');
      return 'high';
    }
    return quality;
  }

  _applyRenderSize() {
    if (!this.renderer || !this.graphicsProfile) return;
    const profile = this.graphicsProfile;
    const dpr = Math.min(window.devicePixelRatio || 1, profile.maxDpr);
    const scale = THREE.MathUtils.clamp(
      this.renderScale || profile.startScale,
      Math.min(profile.maxScale, this._adaptiveMinScale ?? profile.minScale),
      profile.maxScale,
    );
    const pixels = Math.max(1, innerWidth * innerHeight * dpr * dpr);
    const factor = Math.min(1, Math.sqrt(profile.maxPixels / pixels)) * scale;
    const renderWidth = Math.max(1, Math.floor(innerWidth * factor));
    const renderHeight = Math.max(1, Math.floor(innerHeight * factor));
    // One allocation per change. Setting DPR separately first resizes the old
    // drawing buffer, which can briefly allocate two full sets of targets.
    this.renderer.setDrawingBufferSize(renderWidth, renderHeight, dpr);
    this._needsRepaint = true;
    if (this.composer && !this._effectsPaused) this.composer.setSize(this.renderer.domElement.width, this.renderer.domElement.height);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    if (this.camera) {
      this.camera.aspect = innerWidth / Math.max(1, innerHeight);
      this.camera.updateProjectionMatrix();
    }
  }

  async setupPostProcessing() {
    if (this.graphicsQuality !== 'ultra' || !this._graphicsCapabilities?.ultra) return false;
    let composer = null;
    let gtao = null;
    try {
      const [
        { EffectComposer },
        { RenderPass },
        { GTAOPass },
        { UnrealBloomPass },
        { OutputPass },
        { SMAAPass },
      ] = await Promise.all([
        import('three/addons/postprocessing/EffectComposer.js'),
        import('three/addons/postprocessing/RenderPass.js'),
        import('three/addons/postprocessing/GTAOPass.js'),
        import('three/addons/postprocessing/UnrealBloomPass.js'),
        import('three/addons/postprocessing/OutputPass.js'),
        import('three/addons/postprocessing/SMAAPass.js'),
      ]);

      const { width, height } = this.renderer.domElement;
      composer = new EffectComposer(this.renderer);
      // Pass exact backing pixels to every pass, including after resize.
      composer.setPixelRatio(1);
      composer.setSize(width, height);
      composer.addPass(new RenderPass(this.scene, this.camera));

      // RenderPass already writes depth. Read it on both sides of the
      // composer's ping-pong instead of drawing the scene a second time
      // with a normal override (which also used to repeat shadow draws).
      for (const target of [composer.renderTarget1, composer.renderTarget2]) {
        target.depthTexture = new THREE.DepthTexture(width, height);
      }
      class ScaledAO extends GTAOPass {
        setSize(w, h) {
          super.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
        }
        render(renderer, write, read) {
          // setGBuffer with depth alone selects depth-derived normals.
          this.setGBuffer(read.depthTexture);
          super.render(renderer, write, read);
        }
      }
      gtao = new ScaledAO(this.scene, this.camera, width, height);
      gtao.output = GTAOPass.OUTPUT.Default;
      gtao.blendIntensity = 0.78;
      gtao.updatePdMaterial({ samples: 8 });
      gtao.gtaoRenderTarget.depthBuffer = gtao.pdRenderTarget.depthBuffer = false;
      composer.addPass(gtao);

      // Keep bloom subtle: it should lift emissive lights, not wash out the city.
      composer.addPass(new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.12,
        0.32,
        0.92,
      ));
      const smaa = new SMAAPass(width, height);
      // Edge masks and blend weights are normalized [0,1], never HDR.
      smaa.edgesRT.texture.type = smaa.weightsRT.texture.type = THREE.UnsignedByteType;
      composer.addPass(smaa);
      composer.addPass(new OutputPass());

      this.composer = composer;
      this.gtaoPass = gtao;
      this._applyRenderSize();
      console.info('[Graphics] Ultra post-processing enabled: GTAO, bloom and SMAA.');
      if (window.__graphics) window.__graphics.postProcessing = 'GTAO + restrained bloom + SMAA';
      return true;
    } catch (error) {
      for (const pass of composer?.passes || []) pass.dispose?.();
      composer?.dispose();
      this.composer = null;
      this.gtaoPass = null;
      console.warn('[Graphics] Ultra post-processing unavailable; using direct renderer.', error);
      if (window.__graphics) window.__graphics.postProcessing = 'unavailable; direct renderer fallback';
      return false;
    }
  }

  renderFrame(dt = 0) {
    if (this.vehicles) updateVehicleLod(this.vehicles, this.camera, this.graphicsQuality);
    // Mark the sun once per refresh, even when more than one render
    // pass runs. Animation and gameplay still run on every frame.
    const shadow = this.world?.sun?.shadow;
    if (shadow && this.world.sun.castShadow) {
      const interval = this.graphicsQuality === 'balanced' || this._effectsPaused ? 1 / 15 : 1 / 30;
      this._shadowElapsed += dt;
      if (!shadow.map || this._shadowElapsed + 0.0001 >= interval) {
        shadow.needsUpdate = true;
        this._shadowElapsed = 0;
      }
    }
    if (this.composer && !this._effectsPaused) this.composer.render(Math.min(Math.max(Number(dt) || 0, 0), 0.1));
    else this.renderer.render(this.scene, this.camera);
  }

  _updateDynamicResolution(frameDt) {
    const profile = this.graphicsProfile;
    if (!profile?.adaptive || this.state !== 'playing') return;
    // Adapt on wall time, independently of the simulation step cap.
    const elapsed = Math.min(Math.max(Number(frameDt) || 0, 0), 1.5);
    if (elapsed <= 0 || document.hidden) return;
    // A stalled GPU can alternate long stalls and short callbacks.
    // Count those stalls even when they are not on consecutive frames.
    // RenderBudget requires several slow frames before changing effects.
    const frameMs = Math.min(elapsed * 1000, 250);
    this._frameTimeEMA += (frameMs - this._frameTimeEMA) * 0.12;
    this._resolutionSampleTime += Math.min(elapsed, 0.5);
    if (profile.shadows && this._renderBudget.update(elapsed, this._frameTimeEMA)) {
      this._applyRenderBudget();
      this._resolutionSampleTime = this._slowWindows = this._fastWindows = 0;
      return;
    }
    const balanced = this.graphicsQuality === 'balanced';
    if (this._resolutionSampleTime < (balanced ? 0.5 : 1)) return;
    this._resolutionSampleTime = 0;
    const slow = this._frameTimeEMA > profile.targetMs * 1.04;
    const fast = this._frameTimeEMA < profile.targetMs * 0.8;
    // Require sustained overload/recovery before touching resolution. A single
    // bad second (streaming a chunk, a grenade) must not change the image.
    this._slowWindows = slow ? (this._slowWindows || 0) + 1 : 0;
    this._fastWindows = fast ? (this._fastWindows || 0) + 1 : 0;
    let nextScale = this.renderScale;
    if (this._slowWindows >= 2) { nextScale -= this._frameTimeEMA > 45 ? 0.10 : 0.05; this._slowWindows = 0; }
    else if (this._fastWindows >= 5) { nextScale += 0.025; this._fastWindows = 0; }
    const minScale = this._adaptiveMinScale ?? profile.minScale;
    nextScale = THREE.MathUtils.clamp(Math.round(nextScale * 1000) / 1000, minScale, profile.maxScale);
    if (Math.abs(nextScale - this.renderScale) >= 0.02) {
      this.renderScale = nextScale;
      this._applyRenderSize();
    }
    if (window.__graphics) {
      window.__graphics.frameTimeMs = this._frameTimeEMA;
      window.__graphics.renderScale = this.renderScale;
      window.__graphics.shadowFallback = !!this._shadowFallbackActive;
    }
  }

  _applyRenderBudget() {
    const level = this._renderBudget.level;
    const reduced = level > 0;
    const profile = this.graphicsProfile;
    if (this._effectsPaused !== reduced) {
      this._effectsPaused = reduced;
      if (this.assetBudget.refraction) {
        this.scene.userData.reduceGlass = reduced;
        setGlassRefraction(this.scene, !reduced);
      }
      if (this.composer) {
        const { width, height } = this.renderer.domElement;
        // Shrinking the inactive targets releases their large GPU allocations
        // without tearing down the passes, shaders and SMAA lookup textures.
        if (reduced) this.composer.setSize(32, 32);
        else this.composer.setSize(width, height);
        window.__graphics.postProcessing = reduced ? 'paused' : 'GTAO + restrained bloom + SMAA';
      }
    }
    this._shadowFallbackActive = level === 2;
    const sun = this.world?.sun;
    if (sun) {
      this.renderer.shadowMap.enabled = sun.castShadow = profile.shadows && !this._shadowFallbackActive;
      const size = reduced ? Math.min(1024, profile.shadowSize) : profile.shadowSize;
      const extent = reduced ? Math.min(64, profile.shadowExtent) : profile.shadowExtent;
      const shadow = sun.shadow;
      if (!sun.castShadow || size !== shadow.mapSize.x) {
        shadow.map?.dispose();
        shadow.map = null;
        shadow.mapSize.setScalar(size);
      }
      Object.assign(shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent });
      shadow.camera.updateProjectionMatrix();
      shadow.needsUpdate = true;
      this._shadowElapsed = 0;
    }
    window.__graphics.shadowFallback = this._shadowFallbackActive;
    window.__graphics.effectsPaused = reduced;
  }

  setupRenderer() {
    this.renderScale = 1;
    this.renderer = new THREE.WebGLRenderer({
      // MSAA is a context attribute. Ultra has its own SMAA pass.
      antialias: ['medium', 'high'].includes(this.graphicsQuality)
        && !(navigator.deviceMemory > 0 && navigator.deviceMemory <= 4),
      powerPreference: 'high-performance',
      depth: true,
      stencil: false,
      preserveDrawingBuffer: false,
      alpha: false,
    });
    this.renderer.localClippingEnabled = true;
    this._applyRenderSize();
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.className = 'game';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      console.warn('[Renderer] WebGL context lost; waiting for browser restoration.');
    }, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      this._needsRepaint = true;
      if (this.world?.sun) this.world.sun.shadow.needsUpdate = true;
      console.info('[Renderer] WebGL context restored.');
    }, false);
    document.getElementById('app').appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, .05, 400);
    this.scene.add(this.camera);
    addEventListener('resize', () => this._applyRenderSize());
  }

  applyQuality(requested) {
    const q = this.resolveGraphicsQuality(requested);
    const baseProfile = GRAPHICS_PROFILES[q];
    const memoryLimited = (this._graphicsCapabilities?.deviceMemory || 0) > 0
      && this._graphicsCapabilities.deviceMemory <= 4;
    const legacyGpu = !!this._graphicsCapabilities?.legacyGpu;
    const constrainedHigh = q === 'high' && (legacyGpu || memoryLimited);
    const profile = constrainedHigh
      ? {
          ...baseProfile,
          minScale: 0.75,
          maxPixels: 1920000,
          maxScale: 1.00,
          startScale: 1.00,
          maxDpr: 1.0,
          targetMs: 1000 / 30,
          shadowSize: 1024,
          shadowExtent: 160,
          anisotropy: 4,
        }
      : baseProfile;
    this.graphicsQuality = q;
    this.graphicsProfile = profile;
    // Keep selected visual quality; legacy/4 GB devices can scale down on measured overload.
    this._adaptiveMinScale = profile.minScale;
    this._shadowFallbackActive = false;
    this._renderBudget = new RenderBudget();
    this._effectsPaused = false;
    this._shadowElapsed = 0;
    this._slowWindows = 0;
    this._fastWindows = 0;
    this.profile.data.settings.quality = q;
    this.profile.save();

    this.renderScale = profile.startScale;
    this._frameTimeEMA = profile.targetMs;
    this._resolutionSampleTime = 0;
    const selector = document.getElementById('quality');
    if (selector) {
      selector.value = q;
      const ultraOption = selector.querySelector('option[value="ultra"]');
      if (ultraOption) {
        ultraOption.disabled = !this._graphicsCapabilities?.ultra;
        ultraOption.textContent = this._graphicsCapabilities?.ultra ? 'Ultra' : 'Ultra (unsupported on this device)';
      }
    }

    this.renderer.toneMapping = profile.toneMapping === 'none'
      ? THREE.NoToneMapping
      : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = q === 'ultra' ? 1.0 : q === 'high' ? 1.05 : 1.08;
    this.renderer.shadowMap.enabled = profile.shadows;
    this.renderer.shadowMap.type = q === 'ultra' || q === 'high'
      ? THREE.PCFSoftShadowMap
      : THREE.PCFShadowMap;

    if (this.world?.sun) {
      this.world.sun.castShadow = profile.shadows;
      this.world.sun.shadow.autoUpdate = false;
      this.world.sun.shadow.needsUpdate = true;
      if (profile.shadows) {
        this.world.sun.shadow.mapSize.setScalar(profile.shadowSize);
        Object.assign(this.world.sun.shadow.camera, {
          left: -profile.shadowExtent,
          right: profile.shadowExtent,
          top: profile.shadowExtent,
          bottom: -profile.shadowExtent,
          near: 10,
          far: profile.far + 100,
        });
        this.world.sun.shadow.camera.updateProjectionMatrix();
      }
      this.world.sun.shadow.map?.dispose();
      this.world.sun.shadow.map = null;
    }
    if (this.world?.scene?.environment) {
      this.world.scene.environmentIntensity = q === 'ultra' ? 0.68 : q === 'high' ? 0.55 : 0.45;
    }
    if (this.world) {
      this.world._quality = q;
      if (this.world.atmosphere) this.world.atmosphere.quality = q;
    }
    this.camera.far = profile.far;
    this.camera.updateProjectionMatrix();

    // Raise texture filtering only within the GPU's supported anisotropy limit.
    const anisotropy = Math.min(profile.anisotropy, this._graphicsCapabilities?.maxAnisotropy || 1);
    this._textureAnisotropy = anisotropy;
    this.world?.setTextureAnisotropy?.(anisotropy);
    this._applyRenderSize();
    window.__graphics = {
      quality: q,
      targetMs: profile.targetMs,
      performanceProfile: constrainedHigh ? 'legacy-gpu-balanced-high' : q,
      capabilities: this._graphicsCapabilities,
      renderScale: this.renderScale,
      adaptiveMinScale: this._adaptiveMinScale,
      frameTimeMs: this._frameTimeEMA,
      shadowFallback: !!this._shadowFallbackActive,
      effectsPaused: false,
      assetBudget: this.assetBudget,
      rendererInfo: this.renderer.info,
      postProcessing: this.composer ? 'GTAO + restrained bloom + SMAA' : 'direct renderer',
    };
    // With CPU rasterization the 4 GB preset otherwise compiles every
    // material twice in the first seconds. Let headroom restore shadows.
    if (q === 'balanced' && this._graphicsCapabilities.software) {
      this._renderBudget.level = 2;
      this._applyRenderBudget();
    }
  }
}

const __game = new Game();
if (typeof window !== 'undefined') window.__game = __game;
