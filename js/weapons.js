import {rifleArms} from './rifle-arms.js';
// Weapons: procedural viewmodels, firing, ADS, recoil, reload, tracers.
import * as THREE from 'three';
import { cloneGunModel } from '../data/models/npc/npc_core_001/npc-interaction/weapon.js';
import { makeFlashSprite } from './textures.js';

const V = () => new THREE.Vector3();

export class WeaponSystem {
  constructor(camera, scene, world, effects, audio, hud) {
    this.camera = camera; this.scene = scene; this.world = world;
    this.fx = effects; this.audio = audio; this.hud = hud;
    this.rig = new THREE.Group();           // attached to camera
    camera.add(this.rig);
    this.swayRot = new THREE.Vector2();
    this.recoil = 0; this.recoilRot = 0;
    this.adsT = 0;                          // 0 hip, 1 ads
    this.switching = 0;
    this.flashTex = makeFlashSprite();
    this.defs = this.buildDefs();
    this.current = 0;
    this.projectiles = [];
    this.mesh = null;
    this.muzzle = null;
    this.flash = null;
    this._game = null;
    this.loadingWeapon = null;
    this.ready = null;
    this.equip(0, true);
  }

  buildDefs() {
    return [{
      id: 'rifle', name: 'AK-47', mode: 'FULL AUTO', auto: true, type: 'hitscan',
      rpm: 720, damage: 26, headMult: 2.4, mag: 30, reserve: 240, reloadTime: 3.3,
      spreadHip: 0.028, spreadAds: 0.0035, kick: 0.016, range: 120, zoomFov: 48,
      tracerEvery: 3, adsPos: new THREE.Vector3(0, -0.145, 0.1),
    }];
  }

  loadImportedWeapon() {
    if (this.loadingWeapon) return this.loadingWeapon;
    this.loadingWeapon = (async () => {
      const character = this._game?.player?.char;
      if (!character) return null;
      await character.weaponReady;
      const sourceWeapon = character.interactionRuntime?.weaponSystem?.gun;
      const sourceBody = sourceWeapon?.children?.[0];
      if (!sourceWeapon || !sourceBody) throw new Error('Imported AK rig is not ready for first-person view');
      const gun = new THREE.Group();
      gun.name = 'ak47_first_person_asset';
      gun.matrixAutoUpdate = false;
      gun.add(cloneGunModel(sourceBody));
      gun.userData.anchors = Object.fromEntries(
        Object.entries(sourceWeapon.userData.anchors || {}).map(([key, value]) => [key, value.clone()])
      );
      const rear = gun.userData.anchors.rearSight;
      this.def.adsPos.set(rear.x, -rear.y - .006, -.26 + rear.z);
      const mount = new THREE.Group();
      mount.name = 'ak47_first_person_mount';
      const pose = new THREE.Group();
      pose.name = 'ak47_camera_pose';
      pose.rotation.y = Math.PI;
      pose.add(gun);
      mount.add(pose);
      const muzzle = new THREE.Object3D();
      muzzle.name = 'muzzle';
      muzzle.position.copy(gun.userData.anchors.muzzle);
      gun.add(muzzle);
      const flash = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.flashTex, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      flash.name = 'flash';
      flash.position.copy(gun.userData.anchors.muzzle);
      flash.visible = false;
      flash.scale.setScalar(0.12);
      gun.add(flash);
      this.mesh = mount;
      this.updateArms=rifleArms(character,gun);
      this.muzzle = muzzle;
      this.flash = flash;
      mount.position.copy(this.hipPos());
      mount.visible = false;
      this.rig.add(mount);
      this.syncViewVisibility();
      this.hud.setWeapon(this.def, this.state);
      return mount;
    })();
    return this.loadingWeapon;
  }

  syncViewVisibility() {
    const player = this._game?.player;
    const equipped = player?.char?.weaponEquipped && !player.actionAnimation && !player.climbing
      && !this._game.vehicles?.driver && !this._game.vehicles?._enterState;
    if (this.mesh) this.mesh.visible = equipped;
    this.rig.visible = !!this._game?.player?.firstPerson && equipped;
    if(this.rig.visible)this.updateArms?.();
  }

  equip(i = 0, instant = false) {
    if (this.state && this.state.reloading) {
      this.state.reloading = false;
      this._reloadPlayer?.setReloading?.(false);
      this._reloadPlayer?.char?.setWeaponReloading?.(false);
      this._reloadPlayer = null;
    }
    this.current = 0;
    const d = this.defs[0];
    if (!d.state) d.state = { mag: d.mag, reserve: d.reserve, reloading: false, reloadT: 0, lastShot: 0, semiLatch: false };
    this.state = d.state;
    this.switching = instant ? 0 : 1;
    this.hud.setWeapon(d, this.state);
    return true;
  }

  hipPos() { return new THREE.Vector3(0.135, -0.18, -0.32); }
  get def() { return this.defs[0]; }

  swap() {
    const character = this._game?.player?.char;
    if (!character || this.state.reloading || this._game.player.actionAnimation || this._game.player.climbing
      || this._game.vehicles?._enterState || character.interactionRuntime?.weaponSystem?.busy) return false;
    this.audio.reload(1);
    return character.weaponEquipped ? character.holsterWeapon() : character.drawWeapon();
  }

  startReload(game) {
    const d = this.def, s = this.state;
    const player = game?.player;
    if (player?.actionAnimation || player?.char?.weaponState !== 'armed' || game.vehicles?._enterState || game.vehicles?.driver) return false;
    if (s.reloading || s.mag >= d.mag || s.reserve <= 0 || !player) return false;
    const horizontalSpeed = Math.hypot(player.vel?.x || 0, player.vel?.z || 0);
    const standingIdle = player.onGround && !player.crouched && !player.sprinting
      && !player.climbing && !player.stairClimbing && !player.skydive
      && horizontalSpeed < 0.14 && (player.aimAmount || 0) < 0.12;
    if (!standingIdle) {
      this.hud.showReloadHint?.(true);
      return false;
    }
    player.char?.setWeaponReloading?.(true);
    s.reloading = true;
    s.reloadT = player.char.getActionDuration('reload_idle') || d.reloadTime;
    s.reloadDuration = s.reloadT;
    s.inserted = false;
    this._reloadPlayer = player;
    player.setReloading?.(true);
    this.audio.reload(0);
    this.hud.setReloading(true);
    return true;
  }

  update(dt, input, enemies, onKill, game) {
    this._game = game;
    if (game.player.actionAnimation || game.player.climbing || game.vehicles?._enterState || game.vehicles?.driver) {
      this.rig.visible = false;
      this.adsT = this.recoil = this.recoilRot = game.player.fovKick = 0;
      return;
    }
    if (game?.player?.firstPerson && !this.mesh && !this.loadingWeapon) this.ready = this.loadImportedWeapon().catch(error => { console.warn('[Weapons] Imported AK viewmodel failed:', error); return null; });
    const d = this.def, s = this.state;
    if ((input.ads || input.fire) && !game?.player?.char?.weaponEquipped) game?.player?.char?.drawWeapon?.();
    this.syncViewVisibility();
    if (game?.player) game.player.weaponType = d.id;

    // switching animation
    if (this.switching > 0) this.switching = Math.max(0, this.switching - dt * 4);

    // reload
    if (s.reloading) {
      s.reloadT -= dt;
      if (!s.inserted && s.reloadT <= s.reloadDuration * .43) {
        s.inserted = true;
        this.audio.reload(2);
      }
      if (s.reloadT <= 0) {
        const need = d.mag - s.mag;
        const take = Math.min(need, s.reserve);
        s.mag += take; s.reserve -= take;
        s.reloading = false;
        this._reloadPlayer?.setReloading?.(false);
        this._reloadPlayer?.char?.setWeaponReloading?.(false);
        this._reloadPlayer = null;
        this.audio.reload(1);
        this.hud.setReloading(false);
        this.hud.setWeapon(d, s);
      }
    } else if (s.mag <= 0 && s.reserve > 0 && d.type !== 'grenade') {
      // automatic reload when the magazine runs dry
      this.startReload(game);
    }

    // ADS
    const wantAds = game.player.char.weaponState === 'armed' && input.ads && !s.reloading && this.switching <= 0 && !game.player.sprinting;
    this.adsT += ((wantAds ? 1 : 0) - this.adsT) * Math.min(dt * 11, 1);
    game.player.fovKick = (d.zoomFov - game.player.fovBase) * this.adsT;

    // firing
    const canFire = game.player.char?.weaponState === 'armed' && !s.reloading && this.switching <= 0 && !game.player.sprinting;
    const interval = 60 / d.rpm;
    // Simulation time prevents a paused frame from emitting a burst.
    s.cooldown = Math.max(-dt, (s.cooldown || 0) - dt);
    const now = performance.now() / 1000;
    input.throwGrenade = false;
    if (input.fire && canFire) {
      if (s.mag > 0 && s.cooldown <= 0) {
        this.fire(enemies, onKill, game);
        s.cooldown += interval;
        s.lastShot = now;
      } else if (!s.mag && !s.semiLatch) {
        this.audio.reload(1);
      }
      s.semiLatch = true;
    } else {
      s.cooldown = Math.max(0, s.cooldown);
      s.semiLatch = false;
    }
    if (s.mag > 0) this.hud.showReloadHint(false);
    else if (!s.reloading) this.hud.showReloadHint(true);

    // recoil recovery
    this.recoil *= Math.pow(0.001, dt);
    this.recoilRot *= Math.pow(0.001, dt);
    game.player.pitch += this.recoilRot * dt * 10;
    this.recoilRot *= Math.pow(0.02, dt);

    // viewmodel motion
    const p = game.player;
    this.swayRot.x += ((-input.mouseDX * 0.0016) - this.swayRot.x) * Math.min(dt * 9, 1);
    this.swayRot.y += ((-input.mouseDY * 0.0016) - this.swayRot.y) * Math.min(dt * 9, 1);
    input.mouseDX *= 0.5; input.mouseDY *= 0.5;

    const hip = this.hipPos(), ads = d.adsPos;
    const t = this.adsT;
    const pos = hip.clone().lerp(ads, t);
    const bob = Math.sin(p.bobPhase) * 0.008 * p.bobAmp * (1 - t * .9);
    const bob2 = Math.abs(Math.cos(p.bobPhase)) * 0.006 * p.bobAmp * (1 - t * .9);
    pos.x += bob; pos.y += bob2;
    pos.z += this.recoil * 0.12;
    const draw = p.char.interactionRuntime?.weaponSystem?.armedBlend ?? 0;
    const lower = s.reloading ? Math.sin(Math.PI * s.reloadT / s.reloadDuration) : 1 - draw;
    pos.y -= this.switching * .25 + lower * .18;
    pos.x -= lower * .08;
    if (this.mesh) {
      this.mesh.position.copy(pos);
      this.mesh.rotation.set(
        this.recoil * 1.2 + this.swayRot.y + this.switching * -.8,
        this.swayRot.x,
        this.swayRot.x * .5 + lower * .52
      );
    }

    // hide viewmodel at high ADS zoom (scope feel) for DMR
    this.syncViewVisibility();

    // muzzle flash decay
    if (this.flash && this.flash.visible) {
      this.flash.material.opacity -= dt * 22;
      if (this.flash.material.opacity <= 0) this.flash.visible = false;
    }

    // travelling warheads (rocket)
    if (this.projectiles.length) this.updateProjectiles(dt, enemies, onKill, game);
  }

  fire(enemies, onKill, game) {
    const d = this.def, s = this.state;
    game.player.char?.fireWeapon?.();
    s.mag--;
    this.hud.setWeapon(d, s);

    // recoil
    const kick = d.kick * (1 - this.adsT * .45);
    game.player.pitch += kick * (0.8 + Math.random() * .4);
    game.player.yaw += kick * (Math.random() - .5) * .8;
    this.recoil = Math.min(this.recoil + kick * 3.2, .3);
    this.recoilRot = kick * .4;
    this.fx.addShake(d.id === 'dmr' ? .12 : .04);

    // spread
    const spread = (d.spreadHip * (1 - this.adsT) + d.spreadAds * this.adsT) * (game.player.sprinting ? 1.6 : 1);
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    dir.x += (Math.random() - .5) * spread * 2;
    dir.y += (Math.random() - .5) * spread * 2;
    dir.z += (Math.random() - .5) * spread * 2;
    dir.normalize();

    const origin = this.camera.getWorldPosition(V());

    // muzzle world position for tracer/flash origin
    const muzzlePos = new THREE.Vector3();
    const bodyWeapon = game.player.char?.interactionRuntime?.weaponSystem;
    if (game.player.firstPerson && this.muzzle) this.muzzle.getWorldPosition(muzzlePos);
    else if (bodyWeapon?.armed) muzzlePos.copy(bodyWeapon.anchorWorld('muzzle'));
    else muzzlePos.copy(origin).addScaledVector(dir, 1);

    // explosive weapons (rocket) spawn a travelling warhead instead of a hitscan
    if (d.type === 'bouncer') {
      this.spawnRocket(muzzlePos, dir, d, game);
      this.audio.gunshot('rocket', 0);
      if (this.flash) { this.flash.visible = true; this.flash.material.opacity = 1; this.flash.material.rotation = Math.random() * Math.PI; this.flash.scale.setScalar(.9); }
      this.fx.flashLight(muzzlePos, 0xffc060, 26, .06);
      if (game.civilians) game.civilians.fleeFrom(game.player.pos, 45);
      game.stats.shotsFired++;
      return;
    }

    // raycast: enemies first (sphere tests), then world
    const myTeam = game.network?.myTeam;
    let hitDist = d.range, hitEnemy = null, hitHead = false;
    for (const e of enemies) {
      if (!e.alive) continue;
      if (myTeam >= 0 && e.team === myTeam) continue;
      const hit = e.raycastHit(origin, dir, hitDist);
      if (hit && hit.dist < hitDist) { hitDist = hit.dist; hitEnemy = e; hitHead = hit.head; }
    }
    // Solid world geometry can occlude the shot, but the ground plane should NOT
    // cancel an enemy hit (aiming slightly down at a target on the ground).
    let wHit = this.world.raycastSolids(origin, dir, hitDist);
    if (wHit && wHit.dist < hitDist) { hitDist = wHit.dist; hitEnemy = null; }

    const end = origin.clone().addScaledVector(dir, hitDist);
    // The camera can see past a corner while the barrel is behind cover.
    const barrelRay = end.clone().sub(muzzlePos);
    const distance = barrelRay.length();
    const cover = this.world.raycastSolids(muzzlePos, barrelRay.normalize(), distance);
    if (cover && cover.dist < distance - .01) {
      hitEnemy = null;
      wHit = cover;
      end.copy(muzzlePos).addScaledVector(barrelRay, cover.dist);
    }
    // A long barrel can project through a thin wall before firing. Trace
    // from the shoulder as well as the muzzle, including at point blank.
    const shoulder=game.player.pos.clone();
    shoulder.y+=game.player.crouched?.94:1.38;
    const barrel=muzzlePos.clone().sub(shoulder);
    const length=barrel.length();
    const obstruction=this.world.raycastSolids(shoulder,barrel.normalize(),length);
    if (obstruction && obstruction.dist<length) {
      hitEnemy=null;
      wHit=obstruction;
      end.copy(shoulder).addScaledVector(barrel,obstruction.dist);
      muzzlePos.copy(end).addScaledVector(barrel,-.03);
    }
    if ((d.mag - s.mag - 1) % d.tracerEvery === 0) this.fx.tracer(muzzlePos, end);
    if (!game.player.firstPerson) this.fx.muzzleFlash(muzzlePos);
    if (s.mag % 3 === 0) this.fx.smoke(muzzlePos, .045, .24, .24);
    this.audio.gunshot(d.id === 'dmr' ? 'sniper' : d.id);
    if (game.civilians) game.civilians.fleeFrom(game.player.pos, 45);

    // muzzle flash
    if (this.flash) {
      this.flash.visible = true;
      this.flash.material.opacity = 1;
      this.flash.material.rotation = Math.random() * Math.PI;
      const fs = .085 + Math.random() * .055;
      this.flash.scale.setScalar(fs);
    }
    this.fx.flashLight(muzzlePos, 0xffc060, 26, .06);

    if (hitEnemy) {
      const dmg = d.damage * (hitHead ? d.headMult : 1);
      this.fx.bloodPuff(end);
      const killed = hitEnemy.takeDamage(dmg, hitHead);
      this.hud.hitmarker(killed);
      this.audio.hitmarker(killed);
      game.stats.shotsHit++;
      if (killed) onKill(hitEnemy, hitHead, d);
    } else if (wHit) {
      this.fx.impactDust(end, wHit.normal && !wHit.ground ? wHit.normal : new THREE.Vector3(0, 1, 0));
      // shooting solid world geometry can set flexible props swaying or set flammables alight
      if (!wHit.ground) this.world.hitReactive(end, true);
    }
    game.stats.shotsFired++;
  }

  spawnRocket(pos, dir, d, game) {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(.06, .06, .5, 8),
      new THREE.MeshStandardMaterial({ color: 0x2a2c28, roughness: .6, metalness: .5, emissive: 0x551500, emissiveIntensity: .6 })
    );
    mesh.rotation.x = Math.PI / 2;
    mesh.position.copy(pos);
    this.scene.add(mesh);
    const vel = dir.clone().multiplyScalar(60);
    this.projectiles.push({ mesh, vel, pos: pos.clone(), life: 5, dmg: d.damage, blast: d.blastRadius, blastDmg: d.blastDmg, game, bouncer: true });
    this.fx.flashLight(pos.clone(), 0xff7020, 18, .1);
  }

  throwGrenade(game) {
    const d = this.def;
    if (this.state.mag <= 0) { this.audio.reload(0); this.hud.showReloadHint(true); return; }
    this.state.mag--;
    this.hud.setWeapon(d, this.state);
    game.stats.shotsFired++;
    // launch from camera, gentle lob
    const origin = this.camera.getWorldPosition(V());
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(.12, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x2f3a22, roughness: .8 })
    );
    mesh.position.copy(origin);
    this.scene.add(mesh);
    const vel = dir.clone().multiplyScalar(22); vel.y += 6;
    this.projectiles.push({ mesh, vel, pos: origin.clone(), life: 3.5, dmg: d.damage, blast: d.blastRadius, blastDmg: d.blastDmg, game, grenade: true });
    this.audio.grenadeThrow();
    this.fx.flashLight(origin.clone(), 0xfff0c0, 8, .05);
  }

  // Flamethrower: sprays a short fire cone. Enemies caught in it are ignited (set on
  // fire) and take burn damage; they can do nothing while burning.
  flame(enemies, game) {
    const d = this.def, s = this.state;
    s.mag--;
    this.hud.setWeapon(d, s);
    game.stats.shotsFired++;
    const origin = this.camera.getWorldPosition(V());
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    const muzzle = new THREE.Vector3();
    if (this.muzzle) this.muzzle.getWorldPosition(muzzle); else muzzle.copy(origin).addScaledVector(dir, 1);
    this.fx.fire(muzzle, dir, 1);
    this.audio.flame();
    this.fx.flashLight(muzzle, 0xff6a20, 10, .05);
    // ignite + damage enemies within range and inside the cone
    const myTeam = game.network?.myTeam;
    for (const e of enemies) {
      if (!e.alive) continue;
      if (myTeam >= 0 && e.team === myTeam) continue;
      const to = e.pos.clone().add(new THREE.Vector3(0, 1, 0)).sub(origin);
      const dist = to.length();
      if (dist > d.flameRange) continue;
      to.normalize();
      if (to.dot(dir) < 0.86) continue; // outside the ~30° cone
      e.takeDamage(d.damage, false);
      if (e.ignite) e.ignite(d.burnDur, d.flameDps);
    }
    // also set nearby flammable world props alight
    const tip = origin.clone().addScaledVector(dir, d.flameRange * 0.6);
    this.world.hitReactive(tip, true);
  }

  updateProjectiles(dt, enemies, onKill, game) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.vel.y -= 9 * dt;                       // slight arc
      const step = p.vel.clone().multiplyScalar(dt);
      const next = p.pos.clone().add(step);
      // hit world solids?
      const wHit = this.world.raycastSolids(p.pos, step.clone().normalize(), step.length());
      // hit ground?
      let groundHit = null;
      if (step.y < 0 && next.y <= 0.1) groundHit = p.pos.clone().setY(0.1);
      // hit enemy?
      let enemyHit = null;
      for (const e of enemies) {
        if (!e.alive) continue;
        const hit = e.raycastHit(p.pos, step.clone().normalize(), step.length());
        if (hit) { enemyHit = e; break; }
      }
      if (p.life <= 0) {
        // grenade / rocket fuse runs out -> detonate in place (grenade "waits until it explodes")
        this.detonate(next.clone(), p, enemies, onKill, game);
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      } else if (enemyHit && (p.bouncer || p.grenade)) {
        // rocket / grenade strikes a target -> massive explosion
        this.detonate(enemyHit.pos.clone().add(new THREE.Vector3(0, 1, 0)), p, enemies, onKill, game);
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      } else if ((p.grenade || p.bouncer) && (groundHit || wHit)) {
        // bounce off surfaces, losing energy, until the fuse expires
        if (groundHit) { p.vel.y = Math.abs(p.vel.y) * .5; p.vel.x *= .62; p.vel.z *= .62; p.pos.y = 0.12; }
        if (wHit) { p.vel.x *= -.42; p.vel.z *= -.42; p.vel.y = Math.abs(p.vel.y) * .32; }
        this.audio.grenadeBounce();
        if (p.vel.lengthSq() < 0.5) p.vel.set(0, 0, 0);
      } else if (groundHit || wHit) {
        // fallback: detonate on contact
        const at = groundHit || (wHit ? wHit.point : next.clone());
        this.detonate(at, p, enemies, onKill, game);
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      } else {
        p.pos.copy(next);
        p.mesh.position.copy(next);
        // orient along velocity
        const dir = p.vel.clone().normalize();
        p.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        this.fx.flashLight(next.clone(), 0xff6020, 10, .04);
      }
    }
  }

  detonate(at, p, enemies, onKill, game) {
    this.fx.explosion(at, Math.min(p.blast / 7, 4));
    this.audio.rocketImpact(0);
    // damage every enemy within blast radius
    const myTeam = game.network?.myTeam;
    for (const e of enemies) {
      if (!e.alive) continue;
      if (myTeam >= 0 && e.team === myTeam) continue;
      const dist = e.pos.distanceTo(at);
      if (dist < p.blast) {
        const dmg = p.blastDmg * (1 - dist / p.blast) + 30;
        const killed = e.takeDamage(dmg, false);
        game.stats.shotsHit++;
        if (killed) onKill(e, false, { name: p.bouncer ? 'RPG-9' : 'M67', headMult: 1 });
      }
    }
    // self-damage if close (capped so the giant frag doesn't always kill)
    const pd = game.player.pos.distanceTo(at);
    if (pd < p.blast) game.damagePlayer(Math.min(p.blastDmg * (1 - pd / p.blast) * 0.5, 60), null);
    if (game.civilians) game.civilians.fleeFrom(at, p.blast + 12);
  }
}
