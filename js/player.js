import {nearAction} from './prop-actions.js';
import { dress, preferences, saveStyle } from './appearance.js';
// Player: pointer-lock third-person controller with capsule-vs-AABB collision.
// Physics/collision and the npc_core_001 character adapter are kept separate.
// This state object is also suitable for network replication later.
import * as THREE from 'three';
import { findCrossing } from './npc-system/crossing.js';
import { Character } from './character.js';

export class Player {
  constructor(camera, world, audio, physics = null) {
    this.camera = camera;
    this.world = world;
    this.audio = audio;
    this.physics = physics;
    this.pos = new THREE.Vector3(0, 0, 30);      // feet position
    this.vel = new THREE.Vector3();
    if (this.physics) {
      this.physics.createPlayerBody(this.pos.x, this.pos.y, this.pos.z);
    }
    this.yaw = 0;
    this.pitch = 0;
    this.eyeStand = 1.66;
    this.eyeCrouch = 1.05;
    this.eye = this.eyeStand;
    this.radius = 0.42;
    this.height = 1.8;
    this.onGround = true;
    this.reloadLocked = false;
    this._jumpFromIdle = false;
    // Retained as zero-valued compatibility fields; jump displacement is physical.
    this.jumpCameraHeight = 0;
    this.jumpCameraVelocity = 0;
    this._jumpWasDown = false;
    this._animationVelocityX = 0;
    this._animationVelocityZ = 0;
    this.crouched = false;
    this.sprinting = false;
    this.sensitivity = 1;
    this.baseSpeed = 2.8;
    this.sprintMult = 1.9;
    this.crouchMult = 0.55;
    this.bobPhase = 0;
    this.bobAmp = 0;
    this.stepTimer = 0;
    this.fovBase = 75;
    this.fovKick = 0;      // sprint adds, ADS subtracts (set by weapons)
    this.landDip = 0;
    this.keys = {};
    this.climbing = false;
    this.climbTarget = null;
    this.stairClimbing = false;
    this._prevGroundY = 0;
    this._stairTimer = 0;
    this._climbPhase = null;
    this._climbT = 0;
    this._climbCol = null;
    this._climbStart = null;
    this._climbWallNormal = null;
    this._traversal = null;
    this._traversalCooldown = 0;
    this._portalCooldown = 0;
    this.nearPortal = null;
    this.insideBuilding = false;
    // ---- third-person procedural body ----
    // shirt/pants colors are swappable via the [ and ] keys (CLOTHES palette).
    this.clothesPalette = [
      [0.40, 0.55, 0.45], [0.55, 0.20, 0.22], [0.20, 0.30, 0.55], [0.55, 0.45, 0.20],
      [0.35, 0.35, 0.38], [0.20, 0.50, 0.50], [0.50, 0.25, 0.50], [0.30, 0.45, 0.25],
    ];
    this.colorIndex = 0;
    this.appearance = {
      skin: [0.82, 0.62, 0.48], pants: [0.20, 0.22, 0.30], shirt: this.clothesPalette[0],
      boots: [0.14, 0.12, 0.10], vest: [0.28, 0.32, 0.22], cap: [0.20, 0.22, 0.26],
      showCap: false, pack: true, helmet: false, weaponTint: [0.18, 0.18, 0.20],
      // Match the npc_core_001 forward axis with a 180-degree root correction.
      modelYawOffset: Math.PI,
      // Use the actual walk cycle at normal speed; the run/sprint clips are
      // reserved for faster movement and explicit sprint input.
      runThreshold: 0.62,
      // Let the rig's idle/walk/run clips control relaxed arms until aiming.
      hipWeaponPose: false,
    };
    this.char = new Character(this.appearance);
    this.phase = 0;          // walk-cycle phase, advanced by movement
    this.aimAmount = 0;      // smoothed aim pose blend
    this.skydive = false;    // true while falling from the plane (parachute)
    this.canopy = 0;         // 0..1 parachute deployment
    this.freefallV = 0;
    this.parachute = null;   // THREE.Group canopy, built by main when dropping
    this.leanAmount = 0;     // smoothed strafe/cover lean
    this.bodyYaw = this.yaw; // visual facing of the mesh (turns to move/aim, NOT to look)
    this.weaponType = 'rifle'; // updated from WeaponSystem each frame
    this.firstPerson = false;  // V toggles third <-> first person
    this.actionAnimation = null;
    this._punchElapsed = 0;
    this._punchCooldown = 0;
    this._punchImpactPending = false;
    this._punchImpactFired = false;
  }

  // networkable description of this character (also fed to the local rig).
  // Remote players in MP will be built from the same shape.
  getState() {
    // The local body animation follows actual travel, not requested input.
    // During a skydive, use the body's horizontal velocity directly.
    const animationVX = this.skydive ? this.vel.x : this._animationVelocityX;
    const animationVZ = this.skydive ? this.vel.z : this._animationVelocityZ;
    const hs = Math.hypot(animationVX, animationVZ);
    const speed = Math.min(1, hs / (this.baseSpeed * this.sprintMult));
    return {
      x: this.pos.x, y: this.pos.y, z: this.pos.z,
      yaw: this.bodyYaw, pitch: this.pitch,
      crouch: this.crouched ? 1 : 0,
      aim: this.aimAmount,
      aimYaw: this._aimYaw || 0,
      moveX: hs > 0.05 ? animationVX / hs : 0,
      moveZ: hs > 0.05 ? animationVZ / hs : 0,
      groundSpeed: hs,
      sprint: this.sprinting ? 1 : 0,
      lean: this.leanAmount,
      speed,
      phase: this.phase,
      weaponType: 'rifle',
      weaponEquipped: this.char?.weaponEquipped ? 1 : 0,
      airborne: !this.onGround ? 1 : 0,
      jumpFromIdle: this._jumpFromIdle ? 1 : 0,
      reloading: this.reloadLocked ? 1 : 0,
      landDip: this.landDip,
      skydive: this.skydive ? 1 : 0,
      canopy: this.canopy || 0,
      climbing: this.climbing ? 1 : 0,
      stairClimb: this.stairClimbing ? 1 : 0,
      traversalAnimation: this._traversal?.plan?.animation || null,
      traversalAnimationTimeScale: 1,
      actionAnimation: this.actionAnimation || null,
    };
  }

  // copy physics transform + pose onto the visible rig — FBX-only, no procedural fallback
  syncCharacter(dt = 1 / 60) {
    this.char.setState(this.getState(), dt);
  }

  startPunch() {
    if (this.reloadLocked || this.skydive || this.climbing || this._traversal
      || this._climbPhase || this._punchCooldown > 0
      || ['enter_vehicle', 'exit_vehicle', 'vehicle_driver_idle'].includes(this.actionAnimation)) return false;
    if (!this.onGround || this.crouched) return false;
    this.char.interactionRuntime?.weaponSystem?.stow();
    this.actionAnimation = 'punch';
    this._punchElapsed = 0;
    this._punchCooldown = 0.62;
    this._punchImpactPending = false;
    this._punchImpactFired = false;
    return true;
  }

  consumePunchImpact() {
    if (!this._punchImpactPending) return false;
    this._punchImpactPending = false;
    return true;
  }

  setReloading(enabled) {
    this.reloadLocked = !!enabled;
    if (this.reloadLocked) {
      this.vel.x = 0;
      this.vel.z = 0;
      this.sprinting = false;
      this.aimAmount = 0;
    }
  }

  // swap clothing/headgear appearance and rebuild the visible rig in place,
  // preserving position + yaw so the change is seamless.
  setAppearance(appearance) {
    Object.assign(this.appearance, appearance);
    this.char.setAppearance(this.appearance);
    if (this.char.setFirstPerson) this.char.setFirstPerson(this.firstPerson);
    else this.char.root.visible = !this.firstPerson;
  }

  applyProfile(profile, changed) {
    const eq = profile.data.equipped;
    this.colorIndex = eq.clothColor;
    const style=preferences('player');
    if(changed==='outfit') {
      const uniforms={
        navy:['#2d3e59','#1d2532','Plain'],soldier:['#8c7355','#514938','Plain'],
        casual:['#576884','#444954','Check'],urban:['#626870','#393f44','Field'],
        camo:['#596046','#383e32','Field'],cadpat:['#435337','#303925','Field']
      };
      const [shirt,pants,fabric]=uniforms[eq.outfit] || uniforms.casual;
      Object.assign(style,{shirt,pants,fabric});
    }
    if(changed==='cloth')style.shirt='#'+new THREE.Color().fromArray(this.clothesPalette[this.colorIndex]).getHexString();
    if(changed==='cap' || style.cap==null)style.cap=!!eq.cap;
    if(changed==='cap')style.hat=eq.cap?'Baseball':'None';
    if(changed==='shades' || style.shades==null)style.shades=!!eq.glasses;
    saveStyle('player',style);
    if(this.char.model)dress(this.char,style);
  }

  onMouseMove(dx, dy) {
    const s = 0.0021 * this.sensitivity;
    this.yaw -= dx * s;
    this.pitch -= dy * s;
    this.pitch = Math.max(-1.53, Math.min(1.53, this.pitch));
  }

  // Physics for the drop: free-fall first (arms up, fast), then parachute glide.
  // Horizontal steering uses the movement keys; landing zeroes velocity.
  updateSkydive(dt, k) {
    const targetCanopy = (k.jump || k.crouch) ? 1 : 0;
    this.canopy += (targetCanopy - this.canopy) * Math.min(dt * 2.5, 1);
    const deployed = this.canopy > 0.6;

    // gravity / drag
    if (!deployed) {
      this.freefallV += 22 * dt;             // accelerate downward
      this.freefallV = Math.min(this.freefallV, 55); // free-fall terminal
    } else {
      this.freefallV += (3.2 - this.freefallV) * Math.min(dt * 3, 1); // parachute terminal
    }
    this.vel.y = -this.freefallV;

    // horizontal steering (slower while canopy open for a glide feel)
    const steer = deployed ? 9 : 4;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    let mx = k.forward * (-sin) + k.right * cos;
    let mz = k.forward * (-cos) + k.right * (-sin);
    const len = Math.hypot(mx, mz) || 1; mx /= len; mz /= len;
    const moving = (k.forward || k.right) ? 1 : 0;
    this._moveX = moving ? mx * 0.6 : 0;
    this._moveZ = moving ? mz * 0.6 : 0;
    this.vel.x += (mx * moving * steer - this.vel.x) * Math.min(dt * 3, 1);
    this.vel.z += (mz * moving * steer - this.vel.z) * Math.min(dt * 3, 1);

    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.pos.z += this.vel.z * dt;

    if (this.pos.y <= 0) {
      this.pos.y = 0; this.vel.set(0, 0, 0);
      this.skydive = false; this.canopy = 0; this.freefallV = 0;
      this.onGround = true;
      this.landDip = 0.16;
      if (this.physics) this.physics.setPlayerPosition(this.pos.x, this.pos.y, this.pos.z);
      if (this._onLand) this._onLand();
    }
  }

  // feed skydive info to the visible rig (arms up in free-fall, relaxed under canopy)
  _skydiveState(dt = 1 / 60) {
    const s = this.getState();
    s.skydive = this.skydive ? 1 : 0;
    s.canopy = this.canopy;
    s.moveX = this._moveX || 0; s.moveZ = this._moveZ || 0;
    this.char.setState(s, dt);
  }

  update(dt, input) {
    if(this.hitTime>0){
      this.hitTime=Math.max(0,this.hitTime-dt);
      if(!this.hitTime)this.actionAnimation=null;
    }
    let k = this.reloadLocked
      ? { ...input, forward: 0, right: 0, sprint: false, jump: false, crouch: false, climb: false, ads: false, fire: false, melee: false }
      : input;
    // Track the physical key even while controls are locked so holding Space
    // through a reload cannot trigger a delayed jump when the reload ends.
    const jumpPressed = !this.reloadLocked && !this.actionAnimation && !input.melee && !input.guard && !!input.jump && !this._jumpWasDown;
    this._jumpWasDown = !!input.jump;
    this._punchCooldown = Math.max(0, this._punchCooldown - Math.min(Math.max(dt, 0), 0.05));
    if (this.actionAnimation === 'block' && (!k.guard || k.melee)) this.actionAnimation = null;
    if (k.melee && !this.actionAnimation) this.startPunch();
    if (k.guard && this.onGround && !this.actionAnimation && !this.climbing && !this.reloadLocked && !this.skydive) {
      this.char.interactionRuntime?.weaponSystem?.stow();
      this.actionAnimation = 'block';
    }
    if (this.actionAnimation) {
      k = { ...k, forward: 0, right: 0, sprint: false, crouch: false, climb: false, ads: false, fire: false };
    }
    if (this.actionAnimation === 'punch') {
      if (this._punchElapsed === 0) this.audio.swing?.();
      this._punchElapsed += Math.min(Math.max(dt, 0), 0.05);
      // The strike is applied once during forward arm extension.
      if (!this._punchImpactFired && this._punchElapsed >= 0.39) {
        this._punchImpactFired = true;
        this._punchImpactPending = true;
      }
      const clipDuration = this.char.getActionDuration?.('punch') || 1.0;
      if (this._punchElapsed >= clipDuration) this.actionAnimation = null;
    }

    // ---- SKYDIVE / PARACHUTE BRANCH (drop from the plane) ----
    if (this.skydive) {
      this.updateSkydive(dt, k);
      // camera follows the falling body
      if (this.firstPerson) {
        const eyeY = this.pos.y + 1.5;
        this.camera.position.set(this.pos.x, eyeY, this.pos.z);
        this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
      } else {
        const headY = this.pos.y + 1.4;
        const cy = Math.cos(this.pitch), sy = Math.sin(this.pitch);
        const fwdX = -Math.sin(this.yaw) * cy, fwdZ = -Math.cos(this.yaw) * cy, fwdY = sy;
        const origin = new THREE.Vector3(this.pos.x, headY, this.pos.z);
        const camPos = origin.clone().addScaledVector(new THREE.Vector3(-fwdX, -fwdY, -fwdZ), 7).addScaledVector(new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)), 1.5);
        camPos.y += 1.5;
        this.camera.position.copy(camPos);
        this.camera.lookAt(this.pos.x + fwdX * 3, headY + fwdY * 3, this.pos.z + fwdZ * 3);
      }
      this.syncCharacter(dt);
      this._skydiveState(dt);
      if (this.char.update) this.char.update(dt);
      return;
    }

    // S means descend on the route. Do not turn it into a backwards
    // walk into the first riser when the player reaches the ground.
    if (this._releasedAtBase) {
      if (k.forward < 0) k = { ...k, forward: 0 };
      else this._releasedAtBase = false;
    }
    this._traversalCooldown = Math.max(0, this._traversalCooldown - Math.min(Math.max(dt, 0), 0.05));
    if (this._climbPhase) {
      const importedInteraction = this._traversal?.imported === true;
      this.handleClimb(dt, k);
      const headY = this.pos.y + (this._traversal?.action.kind==='bench'?.89:1.55);
      const normal = this._traversal?.normal || this._climbWallNormal || new THREE.Vector3(0, 0, 1);
      const camPos = new THREE.Vector3(
        this.pos.x + normal.x * 2.95,
        headY + 0.86,
        this.pos.z + normal.z * 2.95,
      );
      this.camera.position.lerp(camPos, Math.min(1, dt * 5.5));
      this.camera.lookAt(this.pos.x - normal.x * 0.35, headY - 0.4, this.pos.z - normal.z * 0.35);
      if (!importedInteraction) {
        this.syncCharacter(dt);
        if (this.char.update) this.char.update(dt);
        this._applyTraversalBoneContacts();
      }
      if (this._traversal?.completed) this._finishTraversal(false);
      else if (this._traversal?.aborted) this._finishTraversal(true);
      return;
    }

    // W / Up engages the lower approach, S / Down the upper approach.
    // Crossing past the entrance sideways should not capture the player.
    if (k.forward && !k.right && this.onGround && !this.actionAnimation &&
        !this.nearPortal && this._traversalCooldown <= 0) {
      const a = nearAction(this);
      if (a && a.down === (k.forward < 0) && a.start.distanceTo(this.pos) < .54) {
        const toward = -Math.sin(this.yaw)*a.direction.x - Math.cos(this.yaw)*a.direction.z;
        if ((a.down || toward > .45) && this._startClimb(a)) return;
      }
    }
    const frameStartX = this.pos.x;
    const frameStartZ = this.pos.z;
    this.crouched = !!k.crouch;
    const rawMoving = (k.forward !== 0 || k.right !== 0) ? 1 : 0;
    this.sprinting = !!(k.sprint && rawMoving && !this.crouched && !k.ads && !k.fire);

    const speed = this.crouched ? 1.28 : this.baseSpeed * (this.sprinting ? this.sprintMult : 1);
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const fwd = k.forward, rgt = k.right;
    const moving = (fwd !== 0 || rgt !== 0) ? 1 : 0;
    let mx = fwd * (-sin) + rgt * cos;
    let mz = fwd * (-cos) + rgt * (-sin);
    const len = Math.hypot(mx, mz) || 1;
    mx /= len; mz /= len;
    this._moveX = (moving ? mx : 0);
    this._moveZ = (moving ? mz : 0);

    // desired horizontal velocity (camera-relative direction * speed)
    const dirX = mx * moving, dirZ = mz * moving;
    const targetVX = dirX * speed, targetVZ = dirZ * speed;
    // accelerate current velocity toward target
    const accel = this.onGround ? (this.sprinting ? 80 : 60) : 14;
    // Exponential response is stable across 30/60/144 Hz and avoids abrupt
    // velocity snaps when a frame stalls.
    const accelK = 1 - Math.exp(-accel * Math.min(dt, 0.05));
    this.vel.x += (targetVX - this.vel.x) * accelK;
    this.vel.z += (targetVZ - this.vel.z) * accelK;
    // clamp horizontal speed
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (hs > speed) { this.vel.x *= speed / hs; this.vel.z *= speed / hs; }

    // Jump movement is owned by the character controller, not a camera-only offset.
    // Jumping.fbx supplies the idle-start pose; physics handles takeoff, gravity,
    // collision, apex and landing for every jump.
    if ((jumpPressed || k.climb) && this.onGround && !this.nearPortal && !this.actionAnimation && this._traversalCooldown<=0) {
      const action=findCrossing(this.world, this.pos, this.yaw, this.radius);
      if(action && this._startClimb(action))return;
    }
    if (jumpPressed && this.onGround && !this.climbing) {
      this._jumpFromIdle = Math.hypot(this.vel.x, this.vel.z) < 0.14 && !this.crouched && !this.sprinting;
      this.vel.y = 5.2;
      this.onGround = false;
      this.jumpCameraHeight = 0;
      this.jumpCameraVelocity = 0;
      this.audio.jump();
    }

    // Gravity moves the capsule only when genuinely falling off an edge.
    if (!this.climbing) {
      // Rapier's kinematic character controller needs a downward contact probe
      // to keep computedGrounded() true while standing still. With zero vertical
      // translation it alternates false/true, retriggering the jump animation.
      if (this.onGround) this.vel.y = this.physics && this.physics._playerBody ? -1.0 : 0;
      else this.vel.y -= 16 * dt;

      // integrate with axis-separated collision
      if (this.physics && this.physics._playerBody) {
        // Use Rapier character controller for movement
        const wasAir = !this.onGround;
        const result = this.physics.movePlayer(
          this.vel.x * dt,
          this.vel.y * dt,
          this.vel.z * dt, this, dt
        );
        // Update position from physics
        this.pos.copy(result.position);
        this.onGround = result.ground;
        if (wasAir && this.onGround) { this._jumpFromIdle = false; this.landDip = Math.min(Math.abs(this.vel.y) * 0.008 + .04, .18); this.audio.footstep(); }
      } else {
        // Substep axis-separated movement. At a long frame, a single 0.3-0.4m
        // move could cross a thin wall before the AABB test ever saw overlap.
        const dx = this.vel.x * dt, dy = this.vel.y * dt, dz = this.vel.z * dt;
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) / 0.18));
        const sx = dx / steps, sy = dy / steps, sz = dz / steps;
        const wasAir = !this.onGround;
        for (let i = 0; i < steps; i++) {
          this.moveAxis(sx, 0, 0);
          this.moveAxis(0, 0, sz);
          this.moveAxis(0, sy, 0);
        }
        if (wasAir && this.onGround) { this._jumpFromIdle = false; this.landDip = Math.min(Math.abs(this.vel.y) * 0.008 + .04, .18); this.audio.footstep(); }
      }
    } else {
      this.moveAxis(0, this.vel.y * dt, 0);
    }

    // world bounds — but allow stepping outside when inside an enterable building's
    // interior volume (so you can walk out the door without getting clamped to the wall)
    const B = this.world.bounds;
    if (!this.world.insideInterior(this.pos)) {
      this.pos.x = Math.max(-B, Math.min(B, this.pos.x));
      this.pos.z = Math.max(-B, Math.min(B, this.pos.z));
    }
    if (this.pos.y < 0) { this.pos.y = 0; this.vel.y = 0; this.onGround = true; }

    // Measure the movement the collision controller actually allowed. This is
    // the source of truth for locomotion animation and body facing.
    const animationDt = Math.max(dt, 1 / 240);
    this._animationVelocityX = (this.pos.x - frameStartX) / animationDt;
    this._animationVelocityZ = (this.pos.z - frameStartZ) / animationDt;

    // Staircase detection: if we stepped up while on ground and moving, we're on stairs
    if (this.onGround && moving && !this.climbing) {
      const yDelta = this.pos.y - this._prevGroundY;
      if (yDelta > 0.03) {
        this.stairClimbing = true;
        this._stairTimer = 0.3;
      }
    }
    if (this._stairTimer > 0) {
      this._stairTimer -= dt;
      if (this._stairTimer <= 0 || !this.onGround) {
        this.stairClimbing = false;
      }
    }
    if (this.onGround) this._prevGroundY = this.pos.y;

    // portal detection — press F to enter/exit building (checked before climb)
    if (this._portalCooldown > 0) this._portalCooldown -= dt;
    this.nearPortal = null;
    if (this.world.nearestPortal && this.onGround && !this.skydive && !this._climbPhase) {
      const p = this.world.nearestPortal(this.pos, 1.8);
      if (p && this._portalCooldown <= 0) {
        this.nearPortal = p;
        if (k.climb) {
          this.pos.copy(p.target);
          this.vel.set(0, 0, 0);
          this.onGround = true;
          this.insideBuilding = (p.type === 'enter');
          this._portalCooldown = 0.5;
          this.nearPortal = null;
          if (this.physics) this.physics.setPlayerPosition(this.pos.x, this.pos.y, this.pos.z);
          return;
        }
      }
    }

    // A short approach can bring a crossing in range during the frame.
    if (k.climb && this._traversalCooldown <= 0 && this.onGround && !this.skydive && !this._climbPhase && !this.nearPortal) {
      const crossing = findCrossing(this.world, this.pos, this.yaw, this.radius);
      if (crossing && this._startClimb(crossing)) return;
    }

    // eye height & head bob
    const targetEye = this.crouched ? this.eyeCrouch : this.eyeStand;
    this.eye += (targetEye - this.eye) * Math.min(dt * 10, 1);
    this.landDip = Math.max(0, this.landDip - dt * .6);
    const speedRatio = hs / this.baseSpeed;
    this.bobAmp += ((moving && this.onGround ? speedRatio : 0) - this.bobAmp) * Math.min(dt * 8, 1);
    this.bobPhase += dt * (this.sprinting ? 13 : 9) * Math.max(speedRatio, .01) * (moving ? 1 : 0);

    // footsteps
    if (moving && this.onGround && Math.hypot(this._animationVelocityX, this._animationVelocityZ) > .2) {
      this.stepTimer -= dt;
      if (this.stepTimer <= 0) {
        this.audio.footstep(this.crouched ? .45 : this.sprinting ? 1.3 : 1);
        this.stepTimer = this.crouched ? .52 : this.sprinting ? .27 : .4;
      }
    }

    // ---- body pose state (smoothed, networkable) ----
    // walk-cycle phase advances with ground speed (only when actually moving)
    const groundSpeed = Math.hypot(this._animationVelocityX, this._animationVelocityZ);
    if (moving) this.phase += dt * (this.sprinting ? 11 : 7.5) * Math.min(1, groundSpeed / (this.baseSpeed * 0.6) + 0.2);
    // aim blend from ADS; lean from strafe intent
    const targetAim = (k.ads || k.fire) ? 1 : 0;
    this.aimAmount += (targetAim - this.aimAmount) * Math.min(dt * 10, 1);
    const targetLean = moving ? Math.max(-1, Math.min(1, this._moveX * 1.4)) : 0;
    this.leanAmount += (targetLean - this.leanAmount) * Math.min(dt * 8, 1);

    // Strafe with the sight line while aiming. Free movement follows travel.
    let faceYaw = this.bodyYaw;
    if (this.climbing && this._climbCol && this._climbWallNormal) {
      if (this._climbPhase === 'drop' || this._climbPhase === 'over') {
        faceYaw = Math.atan2(this._climbWallNormal.x, this._climbWallNormal.z);
      } else {
        const ccx = (this._climbCol.min.x + this._climbCol.max.x) / 2;
        const ccz = (this._climbCol.min.z + this._climbCol.max.z) / 2;
        faceYaw = Math.atan2(-(ccx - this.pos.x), -(ccz - this.pos.z));
      }
    } else if (this.aimAmount > 0.12 || this.actionAnimation) {
      faceYaw = this.yaw;
    } else if (moving) {
      // Face the direction the body is actually travelling, not the new key
      // intent while momentum is still carrying the player the other way.
      // This prevents the walk/run cycle from appearing to play backwards
      // during quick direction changes.
      const facingX = this._animationVelocityX;
      const facingZ = this._animationVelocityZ;
      if (Math.hypot(facingX, facingZ) > 0.01) {
        faceYaw = Math.atan2(-facingX, -facingZ);
      }
    }
    let dy = faceYaw - this.bodyYaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.bodyYaw += dy * Math.min(dt * 12, 1);

    // aim offset: how far the camera look direction is from the body's facing.
    // Character uses this to twist the upper spine/head toward the sight line.
    let aimOff = this.yaw - this.bodyYaw;
    while (aimOff > Math.PI) aimOff -= Math.PI * 2;
    while (aimOff < -Math.PI) aimOff += Math.PI * 2;
    this._aimYaw = aimOff;

    // push the pose onto the visible rig
    this.syncCharacter(dt);
    if (this.char.update) this.char.update(dt);

    if (this.firstPerson) {
      // ---- first-person: camera at the eyes, no visible body ----
      const eyeY = this.pos.y + (this.crouched ? this.eyeCrouch : this.eyeStand) - this.landDip + this.jumpCameraHeight;
      this.camera.position.set(this.pos.x, eyeY, this.pos.z);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    } else {
      // ---- third-person camera ----
      const headY = this.pos.y + (this.crouched ? 1.25 : 1.55) - this.landDip + this.jumpCameraHeight;
      const cy = Math.cos(this.pitch), sy = Math.sin(this.pitch);
      // forward (look) direction on the ground, and the right vector
      const fwdX = -Math.sin(this.yaw) * cy;
      const fwdZ = -Math.cos(this.yaw) * cy;
      const fwdY = sy;
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);

      // When AIMING: pull in close and slide to the SIDE of the head (over-the-
      // shoulder), so the player lines up opponents like an over-shoulder 3rd
      // person. When hip/looking: a relaxed behind-the-back orbit.
      const boom = 2.22 - this.aimAmount * 0.42;
      const side = 0.34 + this.aimAmount * 0.56;           // lateral shoulder offset when aiming
      const origin = new THREE.Vector3(this.pos.x, headY, this.pos.z);
      const toCam = new THREE.Vector3(-fwdX, -fwdY, -fwdZ);
      let camPos = origin.clone()
        .addScaledVector(toCam, boom)
        .addScaledVector(new THREE.Vector3(rightX, 0, rightZ), side);
      camPos.y += side * 0.3;

      // ---- BVH-accelerated camera wall avoidance ----
      // Cast a ray from the head (origin) toward the desired camera position.
      // If any collider is hit along the way, pull the camera to just before that hit.
      const rayDir = camPos.clone().sub(origin);
      const rayLen = rayDir.length();
      if (rayLen > 0.01) {
        rayDir.divideScalar(rayLen);
        const hit = this.world.bvhWorld
          ? this.world.bvhWorld.raycast(origin, rayDir, rayLen)
          : null;
        if (hit && hit.dist > 0.1) {
          camPos = origin.clone().addScaledVector(rayDir, Math.max(0.8, hit.dist - 0.3));
        }
      }
      this.camera.position.copy(camPos);
      // aim slightly past the shoulder so the gun/man lines up with the target
      this.camera.lookAt(this.pos.x + fwdX * 3, headY + fwdY * 3 + 0.1 - 0.6 * (1 - this.aimAmount), this.pos.z + fwdZ * 3);
    }

    // FOV
    const targetFov = this.fovBase + (this.sprinting ? 6 : 0) + this.fovKick;
    if (Math.abs(this.camera.fov - targetFov) > .01) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(dt * 12, 1);
      this.camera.updateProjectionMatrix();
    }
  }

  handleClimb(dt, input) {
    const state = this._traversal;
    if (!state || state.completed || state.aborted) return;
    if (!state.imported || state.failed) { state.aborted = true; return; }
    if (!state.ready) {
      this.syncCharacter(dt);
      this.char.update?.(dt);
      return;
    }
    if(state.hold){
      if(this._standRequested){
        this._standRequested=false;
        const next={...state.action,down:true};
        this._traversal=null;
        this._startClimb(next);
        this._traversal.lastSafePosition=state.lastSafePosition;
      }
      return;
    }
    const runtime=this.char.interactionRuntime;
    const route = runtime.activePlan;
    if (route?.manual) {
      const axis = input.forward || 0;
      const before = runtime.elapsed;
      this.char.update(dt, axis);
      this.pos.copy(this.char.root.position);
      this.bodyYaw = this.yaw = state.action.ladder ? Math.atan2(-state.action.direction.x,-state.action.direction.z)
        : this.char.root.rotation.y - Math.PI;
      state.normal = this._climbWallNormal.set(Math.sin(this.yaw),0,Math.cos(this.yaw));
      this.physics?.setPlayerPosition(...this.pos.toArray());
      if (Math.floor(before/route.stepTime) !== Math.floor(runtime.elapsed/route.stepTime))
        this.audio.footstep(.58);
      if (!this.char.interactionActive) {
        state.completed = true;
        this.onGround = true;
        // Back off the bottom rung facing the ladder. Stair descents
        // finish facing away, so consume the remaining held S input.
        this._releasedAtBase = !state.action.ladder && axis < 0;
      }
      return;
    }
    if (!state.action.down && state.action.kind === 'bench'
        && runtime.activePlan && runtime.elapsed+dt>=runtime.activePlan.duration-.0001){
      runtime.activePlan.evaluate(runtime.activePlan.duration);
      this.pos.copy(this.char.root.position);
      state.hold=true;
      if(state.action.kind==='bench' && runtime.weaponSystem){
        runtime.weaponSystem.gun.visible=false;
        runtime.weaponSystem.strap.visible=false;
      }
      return;
    }
    // Plan.evaluate() moves the live skeleton root and evaluates the actual IK pins.
    this.char.update?.(dt);
    this.pos.copy(this.char.root.position);
    this.yaw = this.char.root.rotation.y - Math.PI;
    this.bodyYaw = this.yaw;
    this.vel.set(0, 0, 0);
    this.onGround = false;
    if (this.physics) this.physics.setPlayerPosition(this.pos.x, this.pos.y, this.pos.z);
    if (!state.planted && this.char.interactionRuntime.elapsed > .32) {
      state.planted = true;
      this.audio.footstep(.7);
    }
    if (!this.char.interactionActive && !state.action.down && state.action.kind === 'bench') {
      state.hold=true;
      return;
    }
    if (!this.char.interactionActive) {
      if(state.action.kind==='bench')this.pos.copy(state.lastSafePosition || this.pos);
      this.onGround = true; state.completed = true; }
  }

  _moveTraversalPosition() { return false; }

  _applyTraversalBoneContacts() { /* the imported Plan handles all contact IK */ }

  _finishTraversal(aborted = false) {
    const state = this._traversal;
    if (!state) return;
    if (aborted && state.imported) this.char.cancelInteraction?.();
    if (aborted) {
      this.pos.copy(state.lastSafePosition);
      const supportY = this.world.groundHeightAt(this.pos.x, this.pos.z, this.pos.y + 0.25);
      if (Math.abs(supportY - this.pos.y) <= 0.2) {
        this.pos.y = supportY;
        this.onGround = true;
      } else {
        this.onGround = false;
      }
    }
    this._traversal = null;
    this._traversalCooldown = aborted ? 0.6 : 0;
    this._climbPhase = null;
    this.climbing = false;
    this.climbTarget = null;
    this._climbCol = null;
    this._climbStart = null;
    this._climbWallNormal = null;
    this.vel.set(0, 0, 0);
    this._animationVelocityX = 0;
    this._animationVelocityZ = 0;
    this._jumpFromIdle = false;
    this.physics?.setPlayerCollisionEnabled(true);
    this.char.setFirstPerson(this.firstPerson);
    this.landDip = aborted ? 0.04 : 0.11;
    if (!aborted) this.audio?.footstep?.();
    if (this.physics) this.physics.setPlayerPosition(this.pos.x, this.pos.y, this.pos.z);
    this.bodyYaw = this.yaw;
  }

  _startClimb(crossing) {
    if (!crossing || this._traversal) return false;
    const {direction:toward, collider} = crossing;
    const state = { imported: true, ready: false, failed: false, completed: false, aborted: false, lastSafePosition: this.pos.clone() };
    this._traversal = state;
    // Approach the top in the uphill heading, then pivot on the landing
    // under S input. A player already facing the steps can descend directly.
    const pivot = crossing.kind === 'stairs' && crossing.down &&
      Math.sin(this.bodyYaw)*toward.x + Math.cos(this.bodyYaw)*toward.z > 0;
    this.yaw = Math.atan2(-toward.x, -toward.z) + (pivot ? Math.PI : 0);
    this.bodyYaw = this.yaw;
    this.aimAmount = 0;
    this.sprinting = false;
    this.crouched = false;
    this.vel.set(0, 0, 0);
    this.climbing = true;
    this.climbTarget = collider;
    this._climbCol = collider;
    this._climbStart = this.pos.clone();
    this._climbWallNormal = toward.clone().multiplyScalar(pivot ? 1 : -1);
    this._climbPhase = 'interaction';
    if (this.physics) this.physics.setPlayerPosition(this.pos.x, this.pos.y, this.pos.z);
    this.char.interactionRuntime?.weaponSystem?.stow();
    this.physics?.setPlayerCollisionEnabled(false);
    this.char.setFirstPerson(false);
    state.action = crossing;
    if (crossing.ladder || crossing.kind === 'stairs') this.onGround = false;
    const request = crossing.kind==='bench' ? {action: crossing.down?'stand':'sit',slot:crossing.slot}
      : crossing.kind==='stairs' ? {action:crossing.down?'down':'up',fullFlight:true,landing:crossing.landing,turn:crossing.turn,pivot}
      : crossing.ladder ? crossing : {crossing};
    this.char.playInteraction(crossing.model || null, request, this.pos)
      .then(ok => { if (this._traversal === state) { state.ready = true; state.failed = !ok; } })
      .catch(() => { if (this._traversal === state) { state.ready = true; state.failed = true; } });
    return true;
  }

  useProp(){
    if(this._traversal?.hold){this._standRequested=true;return true}
    if(this.climbing)return true;
    if(this.actionAnimation||this.reloadLocked||this.skydive)return false;
    const seat=this.onGround && nearAction(this,true);
    return seat && this._startClimb(seat);
  }

  nearestClimbable() {
    if (!this.world) return null;
    return nearAction(this) || findCrossing(this.world, this.pos, this.yaw, this.radius);
  }

  // nearest walkable rooftop within reach of the player (for the "press Y" prompt)
  nearestRoof() {
    let best = null, bestD = 1e9;
    for (const r of this.world.roofAccess) {
      const dx = this.pos.x - r.x, dz = this.pos.z - r.z;
      if (Math.abs(dx) > r.rx + 4 || Math.abs(dz) > r.rz + 4) continue;
      const d = Math.hypot(dx, dz);
      if (d < bestD) { bestD = d; best = r; }
    }
    return best;
  }

  // teleport onto the roof (used by the "press Y" prompt)
  goToRoof(r) {
    if (!r) return;
    this.pos.set(r.x, r.y, r.z);
    this.vel.set(0, 0, 0);
    this.onGround = true;
    if (this.physics) this.physics.setPlayerPosition(this.pos.x, this.pos.y, this.pos.z);
  }

  moveAxis(dx, dy, dz) {
    this.pos.x += dx; this.pos.y += dy; this.pos.z += dz;
    const r = this.radius;
    const feet = this.pos.y, head = this.pos.y + (this.crouched ? 1.25 : this.height);
    let landedOnCollider = false;
    const moveR = r + 0.5;
    const moveCandidates = this.world.bvhWorld
      ? this.world.bvhWorld.queryAABB(this.pos.x - moveR, this.pos.z - moveR, this.pos.x + moveR, this.pos.z + moveR)
      : this.world.colliders;
    for (const c of moveCandidates) {
      // Road/sidewalk proxies only answer ground-height queries; they are not walls.
      if (c.surfaceOnly) continue;
      if (this.pos.x + r <= c.min.x || this.pos.x - r >= c.max.x) continue;
      if (this.pos.z + r <= c.min.z || this.pos.z - r >= c.max.z) continue;
      // Road/sidewalk collision AABBs are only broad-phase bounds. An actual
      // diagonal ribbon is much narrower than its enclosing world rectangle;
      // ignore the false-positive corners for movement and step-up resolution.
      if (c.type === 'road_surface' && c.orientedBox) {
        const o = c.orientedBox;
        const dx = this.pos.x - o.center.x, dz = this.pos.z - o.center.z;
        const cs = Math.cos(o.yaw), sn = Math.sin(o.yaw);
        const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        const cx = THREE.MathUtils.clamp(lx, -o.halfExtents.x, o.halfExtents.x);
        const cz = THREE.MathUtils.clamp(lz, -o.halfExtents.z, o.halfExtents.z);
        // Exact circle-vs-rounded-rectangle overlap. Expanding both axes by r
        // creates square corner regions that feel like invisible road-edge walls.
        if ((lx - cx) ** 2 + (lz - cz) ** 2 > r * r) continue;
      }
      if (head <= c.min.y || feet >= c.max.y) continue;
      // Interior AABBs must remain solid. The old "skip every collider inside
      // the room volume" rule made invisible internal walls and props ghostlike.
      // Exterior walls now have real doorway gaps, so no global interior bypass
      // is needed here.
      // step-up: low cover / stair treads. We snap feet onto the top of the step so the
      // player walks up smoothly WITHOUT needing the mantle (climb) key.
      if (dy === 0 && c.max.y - feet <= 0.45 && this.onGround) {
        this.pos.y = c.max.y; this.vel.y = 0; this.onGround = true; landedOnCollider = true; continue;
      }
      if (dx > 0) this.pos.x = c.min.x - r; else if (dx < 0) this.pos.x = c.max.x + r;
      if (dz > 0) this.pos.z = c.min.z - r; else if (dz < 0) this.pos.z = c.max.z + r;
      if (dy < 0) { this.pos.y = c.max.y; this.vel.y = 0; this.onGround = true; landedOnCollider = true; }
      else if (dy > 0) { this.pos.y = c.min.y - this.height; this.vel.y = 0; }
    }
    // Only mark airborne if we were moving vertically AND didn't land on any collider.
    // This fixes the bug where landing on elevated surfaces (rooftops, crates) was
    // immediately overridden back to airborne, causing jitter.
    if (dy !== 0 && !landedOnCollider) {
      if (this.pos.y > 0.01) this.onGround = false;
    }
    // ground-plane floor
    if (this.pos.y <= 0 && this.vel.y <= 0) { this.pos.y = 0; this.vel.y = 0; this.onGround = true; }
    // Fallback mode still follows road/sidewalk elevation while their broad boxes
    // remain non-solid. This preserves the small visible height change at curbs.
    if (dy <= 0 && this.world.groundHeightAt) {
      const surfaceY = this.world.groundHeightAt(this.pos.x, this.pos.z, this.pos.y + 0.18);
      if (surfaceY >= this.pos.y - 0.03 && surfaceY <= this.pos.y + 0.18) {
        this.pos.y = surfaceY;
        this.vel.y = 0;
        this.onGround = true;
      }
    }
  }

  get eyePos() {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.eye, this.pos.z);
  }
}
