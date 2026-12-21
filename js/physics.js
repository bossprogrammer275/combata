import { installAircraft, installPanels } from './vehicle-collisions.js';
import {damageBody,impact} from './impacts.js';
// Physics engine wrapper around Rapier.js (WASM).
// Provides: world simulation, character controller, vehicle controller, raycasting.
import * as THREE from 'three';
import { ackermannSteerAngle } from './vehicle-steering.js';
import { createPowertrainState, stepVehiclePowertrain } from './vehicle-powertrains.js';

let RAPIER = null; // Rapier WASM module (high-level API)

// Character controllers still sweep against vehicles and props. Exclude
// the kinematic capsules from their solver so a walking character doesn't
// act like a fixed wall. Gameplay impulses use the character's finite mass.
const ACTOR_SOLVER = 0x00010001;
const BODY_SOLVER = 0x00020002;
const FIXED_STEP = 1 / 120;
const MAX_FRAME_STEP = 0.1;
const MAX_SUBSTEPS = 12;

function captureVehiclePose(body, target = {}) {
  const translation = body.translation();
  const rotation = body.rotation();
  target.position ||= new THREE.Vector3();
  target.quaternion ||= new THREE.Quaternion();
  target.position.set(translation.x, translation.y, translation.z);
  target.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
  return target;
}

export class Physics {
  constructor() {
    this.world = null;
    this.gravity = { x: 0, y: -9.81, z: 0 };
    this._stepCount = 0;
    this._eventQueue = null;
    this._queryPipeline = null;
    this._rigidBodySet = null;
    this._colliderSet = null;
    this._playerBody = null;
    this._playerCollider = null;
    this._playerController = null;
    this._vehicleBodies = new Map();
    this._staticBatchBodies = [];
    this._npcControllers = new Set();
    this._accumulator = 0;
    this._interpolationAlpha = 0;
  }

  static async init() {
    if (RAPIER) return RAPIER;
    const mod = await import('./lib/rapier.es.js');
    const initFn = mod.init || mod.default;
    if (!initFn) throw new Error('Rapier init function not found in module exports');
    const wasmUrl = new URL('./lib/rapier_wasm3d_bg.wasm', import.meta.url);
    await initFn(wasmUrl);
    RAPIER = mod;
    console.log('[Physics] Rapier WASM initialized, version:', RAPIER.version());
    return RAPIER;
  }

  createWorld() {
    if (!RAPIER) throw new Error('Physics.init() must be called first');
    this.world = new RAPIER.World(this.gravity);
    this._eventQueue = new RAPIER.EventQueue(true);
    this._rigidBodySet = this.world.bodies;
    this._colliderSet = this.world.colliders;
    return this.world;
  }

  step(dt, beforeSubstep = null) {
    if (!this.world) return 0;
    // Accumulate render time and advance Rapier only at an exact 120 Hz.
    // A bounded backlog avoids a spiral of death after a long browser stall.
    const frameDt = Math.min(Math.max(Number(dt) || 0, 0), MAX_FRAME_STEP);
    this._accumulator = Math.min(
      this._accumulator + frameDt,
      FIXED_STEP * MAX_SUBSTEPS,
    );
    let substeps = 0;
    while (this._accumulator + 1e-10 >= FIXED_STEP && substeps < MAX_SUBSTEPS) {
      for (const body of this._vehicleBodies.values()) {
        if (!body._openWorldCurrentPose) {
          body._openWorldCurrentPose = captureVehiclePose(body);
        }
        if (!body._openWorldPreviousPose) {
          body._openWorldPreviousPose = captureVehiclePose(body);
        } else {
          body._openWorldPreviousPose.position.copy(body._openWorldCurrentPose.position);
          body._openWorldPreviousPose.quaternion.copy(body._openWorldCurrentPose.quaternion);
        }
      }
      if (typeof beforeSubstep === 'function') beforeSubstep(FIXED_STEP);
      this.world.timestep = FIXED_STEP;
      this.world.step(this._eventQueue);
      for(const body of this._vehicleBodies.values()){
        if(!body.vehicle||body.isSleeping())continue;
        for(let i=0;i<body.numColliders();i++){
          const shape=body.collider(i);
          this.world.contactPairsWith(shape,other=>{
            const prop=other.parent()?.prop;
            this.world.contactPair(shape,other,manifold=>{
              if(Math.abs(manifold.normal().y)>.7)return;
              let impulse=0;
              for(let j=0;j<manifold.numContacts();j++)impulse+=Math.abs(manifold.contactImpulse(j));
              damageBody(body.vehicle,impulse/body.vehicle.mass);
              if(prop)damageBody(prop,impulse/prop.mass);
            });
          });
        }
      }
      for (const body of this._vehicleBodies.values()) {
        body._openWorldCurrentPose = captureVehiclePose(
          body,
          body._openWorldCurrentPose || {},
        );
      }
      this._accumulator = Math.max(0, this._accumulator - FIXED_STEP);
      this._stepCount++;
      substeps++;
    }
    this._interpolationAlpha = THREE.MathUtils.clamp(
      this._accumulator / FIXED_STEP,
      0,
      1,
    );
    for(const prop of this.props||[]){
      const next=prop.body.translation();
      const diff=new THREE.Vector3(next.x,next.y,next.z).sub(prop.center);
      if(diff.lengthSq()<1e-10)continue;
      prop.bvh?._unindexAABB(prop);
      prop.center.add(diff);prop.mesh.position.add(diff);prop.mesh.updateMatrix();prop.min.add(diff);prop.max.add(diff);
      prop.bvh?.indexAABB(prop);
    }
    return substeps;
  }

  getInterpolationAlpha() {
    return this._interpolationAlpha;
  }

  getInterpolatedVehiclePose(body, alpha = this._interpolationAlpha) {
    if (!body) return null;
    const previous = body._openWorldPreviousPose;
    const current = body._openWorldCurrentPose;
    if (!previous || !current) return captureVehiclePose(body);
    const blend = THREE.MathUtils.clamp(Number(alpha) || 0, 0, 1);
    return {
      position: previous.position.clone().lerp(current.position, blend),
      quaternion: previous.quaternion.clone().slerp(current.quaternion, blend),
    };
  }

  // ===== COLLIDER REGISTRATION =====

  registerStaticAABB(min, max, userData = null) {
    const hx = (max.x - min.x) / 2;
    const hy = (max.y - min.y) / 2;
    const hz = (max.z - min.z) / 2;
    if (hx <= 0.001 || hy <= 0.001 || hz <= 0.001) return null;

    const cx = (min.x + max.x) / 2;
    const cy = (min.y + max.y) / 2;
    const cz = (min.z + max.z) / 2;

    const rigidBodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(cx, cy, cz);
    const rigidBody = this.world.createRigidBody(rigidBodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz);
    const collider = this.world.createCollider(colliderDesc, rigidBody);

    return { handle: collider.handle, min, max, userData, rigidBody, _collider: collider };
  }

  registerStaticBatch(colliders) {
    if (!this.world || !Array.isArray(colliders) || !colliders.length) return 0;
    // Avoid registering the same source twice when a world reloads or a
    // collision manifest is re-injected after initial physics setup.
    const pending = colliders.filter(source => source?.min && source?.max
      && !source.surfaceOnly && source.type !== 'road_surface' && !source.physicsCollider);
    if (!pending.length) return 0;
    // A single fixed body can own thousands of static cuboids. One rigid body
    // per box made detailed collision manifests needlessly expensive.
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    let count = 0;
    for (const source of pending) {
      const min = source.min, max = source.max;
      const oriented = source.orientedBox || null;
      const hx = oriented ? oriented.halfExtents.x : (max.x - min.x) / 2;
      const hy = oriented ? oriented.halfExtents.y : (max.y - min.y) / 2;
      const hz = oriented ? oriented.halfExtents.z : (max.z - min.z) / 2;
      if (![hx, hy, hz].every(Number.isFinite) || hx <= 0.001 || hy <= 0.001 || hz <= 0.001) continue;
      const cx = oriented ? oriented.center.x : (min.x + max.x) / 2;
      const cy = oriented ? oriented.center.y : (min.y + max.y) / 2;
      const cz = oriented ? oriented.center.z : (min.z + max.z) / 2;
      if(this.registerProp(source,cx,cy,cz,hx,hy,hz)){count++;continue;}
      const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(cx, cy, cz)
        .setFriction(source.type === 'road_surface' ? 0.72 : 0.8)
        .setRestitution(0);
      if (oriented) {
        const halfYaw = oriented.yaw / 2;
        desc.setRotation({ x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) });
      }
      const collider = this.world.createCollider(desc, body);
      source.physicsCollider = {
        handle: collider.handle, min, max, userData: source,
        rigidBody: body, _collider: collider, _sharedStaticBatch: true,
      };
      count++;
    }
    if (!count) this.world.removeRigidBody(body);
    else this._staticBatchBodies.push(body);
    console.log(`[Physics] Registered ${count} static colliders in ${count ? 1 : 0} fixed batch body`);
    return count;
  }

  registerProp(source,cx,cy,cz,hx,hy,hz){
      if(!source.mesh || !(source.mass>0)) return false;
        // Constrain rotation so the climb footprint stays axis-aligned.
        const rb=this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(cx,cy,cz)
          .enabledRotations(false,false,false).setLinearDamping(1.1).setCcdEnabled(true));
        const shape=this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx,hy,hz).setMass(source.mass).setSolverGroups(BODY_SOLVER).setFriction(.55),rb);
        source.center=new THREE.Vector3(cx,cy,cz);rb.prop=source;source.body=rb;source.integrity=100;
        source.physicsCollider={rigidBody:rb,handle:shape.handle,_collider:shape};
        (this.props??=[]).push(source);return true;
  }

  registerStreamingChunk(colliders = [], surfaces = []) {
    if (!this.world) return null;
    const pendingBoxes = (colliders || []).filter(source =>
      source?.min && source?.max && !source.surfaceOnly
      && source.type !== 'road_surface' && !source.physicsCollider
    );
    const pendingSurfaces = (surfaces || []).filter(source =>
      source?.geometry?.attributes?.position && !source.physicsCollider
    );
    if (!pendingBoxes.length && !pendingSurfaces.length) return null;

    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const batch = { body, colliders: [], surfaces: [], count: 0 };

    for (const source of pendingBoxes) {
      const min = source.min, max = source.max;
      const oriented = source.orientedBox || null;
      const hx = oriented ? oriented.halfExtents.x : (max.x - min.x) / 2;
      const hy = oriented ? oriented.halfExtents.y : (max.y - min.y) / 2;
      const hz = oriented ? oriented.halfExtents.z : (max.z - min.z) / 2;
      if (![hx, hy, hz].every(Number.isFinite) || hx <= 0.001 || hy <= 0.001 || hz <= 0.001) continue;
      const cx = oriented ? oriented.center.x : (min.x + max.x) / 2;
      const cy = oriented ? oriented.center.y : (min.y + max.y) / 2;
      const cz = oriented ? oriented.center.z : (min.z + max.z) / 2;
      if(this.registerProp(source,cx,cy,cz,hx,hy,hz)){
        batch.colliders.push(source);batch.count++;continue;
      }
      const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(cx, cy, cz)
        .setFriction(0.8)
        .setRestitution(0);
      if (oriented) {
        const halfYaw = oriented.yaw / 2;
        desc.setRotation({ x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) });
      }
      const collider = this.world.createCollider(desc, body);
      source.physicsCollider = {
        handle: collider.handle, min, max, userData: source,
        rigidBody: body, _collider: collider, _sharedStaticBatch: true,
      };
      batch.colliders.push(source);
      batch.count++;
    }

    for (const source of pendingSurfaces) {
      const attr = source.geometry.attributes.position;
      const vertices = new Float32Array(attr.count * 3);
      for (let i = 0; i < attr.count; i++) {
        vertices[i * 3] = attr.getX(i);
        vertices[i * 3 + 1] = attr.getY(i);
        vertices[i * 3 + 2] = attr.getZ(i);
      }
      const sourceIndex = source.geometry.index;
      if (!sourceIndex && attr.count % 3 !== 0) continue;
      const indices = sourceIndex
        ? Uint32Array.from(sourceIndex.array)
        : Uint32Array.from({ length: attr.count }, (_, i) => i);
      if (indices.length < 3) continue;
      const friction = Number.isFinite(source.frictionHint)
        ? THREE.MathUtils.clamp(source.frictionHint, 0.2, 1.5)
        : source.kind === 'road' ? 0.72 : source.kind === 'sidewalk' ? 0.82 : 0.76;
      const collider = this.world.createCollider(
        RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(friction).setRestitution(0),
        body,
      );
      source.physicsCollider = {
        handle: collider.handle, userData: source,
        rigidBody: body, _collider: collider, _sharedStaticBatch: true,
      };
      batch.surfaces.push(source);
      batch.count++;
    }

    if (!batch.count) {
      this.world.removeRigidBody(body);
      return null;
    }
    this._staticBatchBodies.push(body);
    return batch;
  }

  unregisterStreamingChunk(batch) {
    if (!batch?.body || !this.world) return false;
    this.world.removeRigidBody(batch.body);
    const bodyIndex = this._staticBatchBodies.indexOf(batch.body);
    if (bodyIndex >= 0) this._staticBatchBodies.splice(bodyIndex, 1);
    for (const source of [...(batch.colliders || []), ...(batch.surfaces || [])]) {
      if(source.body?.prop===source)this.removeCollider(source.physicsCollider);
      if (source.physicsCollider?.rigidBody === batch.body) source.physicsCollider = null;
    }
    batch.body = null;
    return true;
  }

  // Register merged visual road ribbons as static triangle surfaces. Unlike thin
  // cuboid strips, these have no vertical edge faces. One collider per rendered
  // surface mesh also avoids a pile of overlapping segment boxes at junctions.
  registerStaticRoadMeshes(surfaces = []) {
    if (!this.world || !Array.isArray(surfaces) || !surfaces.length) return 0;
    const pending = surfaces.filter(s => s?.geometry?.attributes?.position && !s.physicsCollider);
    if (!pending.length) return 0;
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    let count = 0;
    for (const source of pending) {
      const attr = source.geometry.attributes.position;
      const vertices = new Float32Array(attr.count * 3);
      for (let i = 0; i < attr.count; i++) {
        vertices[i * 3] = attr.getX(i);
        vertices[i * 3 + 1] = attr.getY(i);
        vertices[i * 3 + 2] = attr.getZ(i);
      }
      const sourceIndex = source.geometry.index;
      if (!sourceIndex && attr.count % 3 !== 0) continue;
      const indices = sourceIndex
        ? Uint32Array.from(sourceIndex.array)
        : Uint32Array.from({ length: attr.count }, (_, i) => i);
      if (indices.length < 3) continue;
      const friction = Number.isFinite(source.frictionHint)
        ? THREE.MathUtils.clamp(source.frictionHint, 0.2, 1.5)
        : source.kind === 'road' ? 0.72 : source.kind === 'sidewalk' ? 0.82 : 0.76;
      const desc = RAPIER.ColliderDesc.trimesh(vertices, indices)
        .setFriction(friction)
        .setRestitution(0);
      const collider = this.world.createCollider(desc, body);
      source.physicsCollider = {
        handle: collider.handle, userData: source,
        rigidBody: body, _collider: collider, _sharedStaticBatch: true,
      };
      count++;
    }
    if (!count) this.world.removeRigidBody(body);
    else this._staticBatchBodies.push(body);
    console.log(`[Physics] Registered ${count} exact road-surface triangle meshes`);
    return count;
  }

  removeCollider(entry) {
    if (!entry || !this.world) return;
    if (entry._sharedStaticBatch && entry._collider) {
      // Remove only this collider. Removing its shared body would delete every
      // static wall and prop in the city.
      this.world.removeCollider(entry._collider, true);
      if (entry.userData?.physicsCollider === entry) entry.userData.physicsCollider = null;
      return;
    }
    const prop=entry.rigidBody?.prop;
    if(prop){
      this.props=this.props.filter(p=>p!==prop);
      prop.body=prop.physicsCollider=null;
    }
    if (entry.rigidBody) this.world.removeRigidBody(entry.rigidBody);
  }

  addGroundPlane() {
    if (!RAPIER || !this.world) return;
    const rb = RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.5, 0);
    const body = this.world.createRigidBody(rb);
    const cd = RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000);
    this.world.createCollider(cd, body);
    console.log('[Physics] Ground plane added');
  }

  // ===== PLAYER CHARACTER CONTROLLER =====

  createPlayerBody(x, y, z) {
    if (this._playerBody) {
      this.world.removeRigidBody(this._playerBody);
    }

    const rigidBodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(x, y, z)
      .enabledRotations(false, false, false);
    this._playerBody = this.world.createRigidBody(rigidBodyDesc);

    // Capsule: half-height 0.49, radius 0.42 → total height ~1.8m.
    // The body origin is the player's FEET, so the collider is lifted by half
    // the capsule height (0.49 + 0.42 = 0.91m). Without this offset the whole
    // capsule sits below the feet and the character floats ~0.9m in the air.
    const colliderDesc = RAPIER.ColliderDesc.capsule(0.49, 0.42).setSolverGroups(ACTOR_SOLVER)
      .setTranslation(0, 0.91, 0)
      .setFriction(0.0)
      .setRestitution(0.0);
    this._playerCollider = this.world.createCollider(colliderDesc, this._playerBody);

    // Create character controller via world (correct API)
    this._playerController = this.world.createCharacterController(0.01);
    // Curbs are only 0.36m wide. The old 0.5m minimum rejected them as
    // step candidates, forcing the player to jump at road/sidewalk edges.
    this._playerController.enableAutostep(0.6, 0.18, true);
    this._playerController.enableSnapToGround(0.5);
    this._playerController.setApplyImpulsesToDynamicBodies(false);

    return this._playerBody;
  }

  // Move the player using the character controller.
  // Uses computeColliderMovement with the player's collider handle.
  pushProps(controller,actor,dt){
    const mass=actor?.mass||76;
    if(!this.props?.length)return;
    for(let i=0;i<controller.numComputedCollisions();i++){
      const hit=controller.computedCollision(i);
      const body=hit.collider?.parent();
      if(!body?.prop||Math.abs(hit.normal1.y)>.45)continue;
      const speed=Math.max(0,-(hit.translationDeltaRemaining.x*hit.normal1.x+hit.translationDeltaRemaining.z*hit.normal1.z)/Math.max(.001,dt));
      if(speed<.02) continue;
      const contact=impact(speed,mass,body.prop.mass);
      const hardHit=speed>3.3 && actor && !actor.hitCooldown && !actor.propContact;
      const impulse=hardHit?contact.impulse:Math.min(contact.impulse,dt*mass*speed*4);
      if(hardHit){
        damageBody(body.prop,contact.deltaB);
        if(contact.deltaA>1.5)actor.propContact={normal:new THREE.Vector3(hit.normal1.x,0,hit.normal1.z).normalize(),delta:contact.deltaA};
      }
      body.applyImpulse({x:-hit.normal1.x*impulse,y:0,z:-hit.normal1.z*impulse},true);
    }
  }

  movePlayer(dx, dy, dz, actor=null, dt=1/60) {
    if (!this._playerBody || !this._playerController || !this._playerCollider) {
      return { ground: false, position: new THREE.Vector3(), movement: new THREE.Vector3() };
    }

    const desiredTranslation = { x: dx, y: dy, z: dz };

    // computeColliderMovement takes the collider to move, and the desired delta
    this._playerController.computeColliderMovement(
      this._playerCollider,
      desiredTranslation,
    );

    this.pushProps(this._playerController,actor,dt);
    const correctedMovement = this._playerController.computedMovement();
    const grounded = this._playerController.computedGrounded();
    const pos = this._playerBody.translation();

    const result = {
      x: pos.x + correctedMovement.x,
      y: pos.y + correctedMovement.y,
      z: pos.z + correctedMovement.z,
    };

    this._playerBody.setNextKinematicTranslation(result);

    return {
      ground: grounded,
      position: new THREE.Vector3(result.x, result.y, result.z),
      movement: new THREE.Vector3(correctedMovement.x, correctedMovement.y, correctedMovement.z),
    };
  }

  setPlayerCollisionEnabled(enabled) {
    if (!this._playerCollider) return;
    this._playerCollider.setEnabled(!!enabled);
  }

  setPlayerPosition(x, y, z) {
    if (!this._playerBody) return;
    const position = { x, y, z };
    // Used for vehicle enter/exit and other explicit relocations: update the
    // kinematic body immediately, then leave the same next target queued so
    // the following physics step does not interpolate from the old position.
    this._playerBody.setTranslation(position, true);
    this._playerBody.setNextKinematicTranslation(position);
  }

  getPlayerPosition() {
    if (!this._playerBody) return new THREE.Vector3();
    const t = this._playerBody.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  isPlayerOnGround() {
    return this._playerController ? this._playerController.computedGrounded() : true;
  }

  // ===== NPC CHARACTER CONTROLLERS =====

  createNpcController(x, y, z, options = {}) {
    if (!this.world || !RAPIER) return null;
    const radius = Math.max(0.16, Number(options.radius) || 0.32);
    const height = Math.max(radius * 2 + 0.1, Number(options.height) || 1.74);
    const halfHeight = Math.max(0.05, height * 0.5 - radius);
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(x, y, z)
        .enabledRotations(false, false, false)
        .setCanSleep(false),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(halfHeight, radius).setSolverGroups(ACTOR_SOLVER)
        .setTranslation(0, height * 0.5, 0)
        .setFriction(0)
        .setRestitution(0),
      body,
    );
    const controller = this.world.createCharacterController(0.02);
    controller.enableAutostep(Math.max(0.05, Number(options.stepHeight) || 0.28), 0.35, true);
    controller.enableSnapToGround(0.32);
    controller.setApplyImpulsesToDynamicBodies(false);
    const entry = { body, collider, controller, radius, height, alive: true };
    this._npcControllers.add(entry);
    return entry;
  }

  moveNpcController(entry, dx, dy, dz, actor=null, dt=1/60) {
    if (!entry?.alive || !entry.body || !entry.controller || !entry.collider) return null;
    const current = entry.body.translation();
    entry.controller.computeColliderMovement(entry.collider, {
      x: Number.isFinite(dx) ? dx : 0,
      y: Number.isFinite(dy) ? dy : 0,
      z: Number.isFinite(dz) ? dz : 0,
    });
    this.pushProps(entry.controller,actor,dt);
    const movement = entry.controller.computedMovement();
    const next = {
      x: current.x + movement.x,
      y: current.y + movement.y,
      z: current.z + movement.z,
    };
    entry.body.setNextKinematicTranslation(next);
    return {
      position: new THREE.Vector3(next.x, next.y, next.z),
      movement: new THREE.Vector3(movement.x, movement.y, movement.z),
      grounded: entry.controller.computedGrounded(),
    };
  }

  setNpcControllerPosition(entry, x, y, z) {
    if (!entry?.alive || !entry.body) return null;
    const next = {
      x: Number.isFinite(x) ? x : 0,
      y: Number.isFinite(y) ? y : 0,
      z: Number.isFinite(z) ? z : 0,
    };
    entry.body.setTranslation(next, true);
    entry.body.setNextKinematicTranslation(next);
    return new THREE.Vector3(next.x, next.y, next.z);
  }

  removeNpcController(entry) {
    if (!entry || !entry.alive) return;
    entry.alive = false;
    if (this.world && entry.body) {
      try { this.world.removeRigidBody(entry.body); } catch {}
    }
    if (this.world && entry.controller && this.world.removeCharacterController) {
      try { this.world.removeCharacterController(entry.controller); } catch {}
    }
    this._npcControllers.delete(entry);
  }

  // ===== VEHICLE =====

  installMovingParts(car) {
    if (!this.world) return;
    if (car.flight) installAircraft(this,car,RAPIER,BODY_SOLVER);
    else if (car.rapierBody && car.joints.length) installPanels(this,car,RAPIER,BODY_SOLVER);
  }

  // Dynamic Rapier chassis. Collision boxes are model-local and the body origin
  // is moved to the chassis centre so yaw rotates around the correct point.
  createVehicleBody(x, y, z, yaw = 0, boxes = null, options = {}) {
    if (!RAPIER || !this.world) return null;
    const list = (boxes && boxes.length ? boxes : [{
      min: { x: -1.05, y: 0, z: -2.35 }, max: { x: 1.05, y: 1.2, z: 2.35 },
    }]);
    const minY = Math.min(...list.map(b => b.min.y));
    const maxY = Math.max(...list.map(b => b.max.y));
    const centerY = Number.isFinite(options.centerY) ? options.centerY : (minY + maxY) * 0.5;
    const dynamic = options.dynamic !== false;
    const tune = options.tuning || {};
    const mass = Math.max(1, Number(options.mass) || Number(tune.mass) || 1450);
    const centerOfMass = options.centerOfMass || { x: 0, y: 0, z: 0 };
    const width = Math.max(0.05, Math.max(...list.map(box => box.max.x)) - Math.min(...list.map(box => box.min.x)));
    const height = Math.max(0.05, maxY - minY);
    const length = Math.max(0.05, Math.max(...list.map(box => box.max.z)) - Math.min(...list.map(box => box.min.z)));
    const inertiaScale = THREE.MathUtils.clamp(Number(tune.inertiaScale ?? 0.85), 0.5, 1.5);
    const principalInertia = {
      x: mass * (height * height + length * length) / 12 * inertiaScale,
      y: mass * (width * width + length * length) / 12 * inertiaScale,
      z: mass * (width * width + height * height) / 12 * inertiaScale,
    };
    let desc;
    let customMassProperties = false;
    if (dynamic) {
      desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y + centerY, z)
        // Tyre rolling resistance and aerodynamic drag are applied explicitly.
        .setLinearDamping(0.008)
        .setAngularDamping(options.angularDamping ?? 0.95)
        .setCcdEnabled(true)
        .enabledRotations(true, true, true)
        .setCanSleep(false);
      if (typeof desc.setAdditionalMassProperties === 'function') {
        desc.setAdditionalMassProperties(
          mass,
          centerOfMass,
          principalInertia,
          { x: 0, y: 0, z: 0, w: 1 },
        );
        customMassProperties = true;
      } else {
        desc.setAdditionalMass(mass);
        console.warn('[Physics] Bundled Rapier build lacks custom COM/inertia support; using profile mass only.');
      }
    } else {
      desc = RAPIER.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(x, y, z);
    }
    const body = this.world.createRigidBody(desc);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
    if (dynamic) body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    else body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });

    let created = 0;
    for (const b of list) {
      const hx = (b.max.x - b.min.x) / 2;
      const hy = (b.max.y - b.min.y) / 2;
      const hz = (b.max.z - b.min.z) / 2;
      if (![hx, hy, hz].every(Number.isFinite) || hx <= 0.025 || hy <= 0.025 || hz <= 0.025) continue;
      const cd = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setDensity(0)
        .setTranslation(
          (b.min.x + b.max.x) / 2,
          (b.min.y + b.max.y) / 2 - (dynamic ? centerY : 0),
          (b.min.z + b.max.z) / 2,
        )
        // Low chassis-contact friction avoids a full-width box sticking to
        // the ground. Lateral tyre grip is applied explicitly in controls.
        .setSolverGroups(BODY_SOLVER)
        .setFriction(dynamic ? 0.12 : 0.95)
        .setRestitution(0);
      this.world.createCollider(cd, body);
      created++;
    }
    if (created === 0) {
      this.world.removeRigidBody(body);
      throw new Error('Vehicle chassis has no valid Rapier colliders.');
    }
    if (dynamic) {
      // Rapier defers the combined body + attached-collider mass calculation
      // until the next physics step. Recompute now so spawn-time validation
      // reads the actual configured chassis mass and centre of mass immediately.
      if (customMassProperties && typeof body.setAdditionalMassProperties === 'function') {
        body.setAdditionalMassProperties(
          mass,
          centerOfMass,
          principalInertia,
          { x: 0, y: 0, z: 0, w: 1 },
          true,
        );
      }
      if (typeof body.recomputeMassPropertiesFromColliders === 'function') {
        body.recomputeMassPropertiesFromColliders();
      }
    }
    if (dynamic) {
      const actualMass = body.mass();
      if (!Number.isFinite(actualMass) || Math.abs(actualMass - mass) > Math.max(1, mass * 0.001)) {
        this.world.removeRigidBody(body);
        throw new Error(`Vehicle mass mismatch: profile=${mass.toFixed(2)}kg Rapier=${actualMass.toFixed(2)}kg`);
      }
      if (customMassProperties && typeof body.localCom === 'function') {
        const actualCom = body.localCom();
        if (Math.abs(actualCom.x - centerOfMass.x) > 1e-3
          || Math.abs(actualCom.y - centerOfMass.y) > 1e-3
          || Math.abs(actualCom.z - centerOfMass.z) > 1e-3) {
          this.world.removeRigidBody(body);
          throw new Error('Vehicle centre of mass does not match its physics profile.');
        }
      }
    }
    body._openWorldDynamic = dynamic;
    body._openWorldCenterY = dynamic ? centerY : 0;
    body._openWorldGroundY = y;
    body._openWorldYawOffset = options.yawOffset || 0;
    body._openWorldTuning = tune;
    body._openWorldPowertrainState = createPowertrainState(tune);
    body._openWorldColliderCount = created;
    body._openWorldMassProperties = { mass, centerOfMass, principalInertia, customMassProperties };
    if (dynamic) {
      body._openWorldPreviousPose = captureVehiclePose(body);
      body._openWorldCurrentPose = captureVehiclePose(body);
    }
    this._vehicleBodies.set(body.handle, body);
    return body;
  }

  // Apply throttle, braking and lateral tyre grip as impulses on the dynamic
  // chassis. Steering is expressed as a bounded yaw-rate target, but translation
  // and all collisions remain under Rapier's rigid-body solver.
  applyVehicleControls(body, controls = {}) {
    if (!body || !this.world || !body._openWorldDynamic) return null;
    const suppliedDt = Number(controls.dt);
    const dt = Number.isFinite(suppliedDt) && suppliedDt > 0 ? Math.min(suppliedDt, FIXED_STEP) : FIXED_STEP;
    if (dt <= 0) return null;

    const translation = body.translation();
    const rotation = body.rotation();
    const q = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
    // bodyYaw rotates the imported GLB. Remove its axis correction to derive
    // gameplay heading; use the rotated chassis axes for hardpoints, and project
    // the nose/right vectors onto the road plane for throttle and tire forces.
    const yawOffset = body._openWorldYawOffset || 0;
    const bodyYaw = new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
    const yaw = bodyYaw - yawOffset;
    const forwardV = new THREE.Vector3(0, 0, -Math.cos(yawOffset)).applyQuaternion(q);
    forwardV.y = 0;
    if (forwardV.lengthSq() < 1e-8) forwardV.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    forwardV.normalize();
    // The GLBs use a +Z nose and a PI model correction, so local +X is
    // not always gameplay-right. Derive right from forward x world-up.
    const rightV = forwardV.clone().cross(new THREE.Vector3(0, 1, 0));
    if (rightV.lengthSq() < 1e-8) rightV.set(Math.cos(yaw), 0, -Math.sin(yaw));
    rightV.normalize();
    const forward = { x: forwardV.x, z: forwardV.z };
    const right = { x: rightV.x, z: rightV.z };
    const velocity = body.linvel();
    const angular = body.angvel();
    const worldCom = typeof body.worldCom === 'function' ? body.worldCom() : translation;
    let forwardSpeed = velocity.x * forward.x + velocity.z * forward.z;
    let lateralSpeed = velocity.x * right.x + velocity.z * right.z;
    let horizontalSpeed = Math.hypot(velocity.x, velocity.z);
    const mass = Math.max(1, body.mass());
    const throttle = THREE.MathUtils.clamp(controls.throttle || 0, -1, 1);
    const rawSteer = THREE.MathUtils.clamp(controls.steer || 0, -1, 1);
    const steer = Math.abs(rawSteer) < 0.02 ? 0 : rawSteer;
    const handbrake = !!controls.handbrake;
    const wheelSpecs = Array.isArray(controls.wheels) ? controls.wheels : [];
    const tune = controls.tuning || body._openWorldTuning || {};
    const weightFront = THREE.MathUtils.clamp(Number(tune.weightFront ?? 0.5), 0.25, 0.75);
    const frontWheelCount = Math.max(1, wheelSpecs.filter(wheel => wheel.front).length);
    const rearWheelCount = Math.max(1, wheelSpecs.filter(wheel => !wheel.front).length);
    const downforceCoefficient = tune.downforceCoefficient ?? 0.25;
    const maxDownforce = mass * 9.81 * (tune.maxDownforceG ?? 0.2);
    const downforce = Math.min(maxDownforce, downforceCoefficient * horizontalSpeed * horizontalSpeed);
    const aeroLoadPerWheel = wheelSpecs.length ? downforce / wheelSpecs.length : 0;

    // ---- Four raycast suspension struts ----
    // Spring, damper, ride-height and tire tuning are per vehicle model.
    const restLength = tune.suspensionRestLength ?? 0.22;
    const travel = tune.suspensionTravel ?? 0.18;
    const springRateBase = tune.springRate ?? 32000;
    const springDampingBase = tune.springDamping ?? 3400;
    const dampingRatio = Number(tune.suspensionDampingRatio);
    const suspensionResponse = tune.suspensionResponse ?? 28;
    const wheelStates = [];
    const rayHits = [];
    const supportCache = body._openWorldWheelSupportCache || (body._openWorldWheelSupportCache = []);
    const bodyCenterY = body._openWorldCenterY || 0;

    for (let wheelIndex = 0; wheelIndex < wheelSpecs.length; wheelIndex++) {
      const wheel = wheelSpecs[wheelIndex];
      const sprungMass = mass * (wheel.front ? weightFront / frontWheelCount : (1 - weightFront) / rearWheelCount);
      const springRate = wheel.front
        ? (tune.springRateFront ?? springRateBase)
        : (tune.springRateRear ?? springRateBase);
      const calculatedDamping = Number.isFinite(dampingRatio) && dampingRatio > 0
        ? 2 * dampingRatio * Math.sqrt(springRate * sprungMass)
        : springDampingBase;
      const compressionDamping = wheel.front
        ? (tune.springDampingFront ?? calculatedDamping * 0.8)
        : (tune.springDampingRear ?? calculatedDamping * 0.8);
      const reboundDamping = wheel.front
        ? (tune.springDampingRelaxationFront ?? calculatedDamping * 1.2)
        : (tune.springDampingRelaxationRear ?? calculatedDamping * 1.2);
      const lx = wheel.x || 0;
      const lz = wheel.z || 0;
      const localHardpointY = (wheel.y || 0) - bodyCenterY + restLength;
      // Wheel hardpoints follow the complete body quaternion, including pitch
      // and roll, instead of assuming the chassis stays perfectly upright.
      const localOffset = new THREE.Vector3(lx, localHardpointY, lz).applyQuaternion(q);
      const hardpoint = {
        x: translation.x + localOffset.x,
        y: translation.y + localOffset.y,
        z: translation.z + localOffset.z,
      };
      const radius = THREE.MathUtils.clamp(wheel.radius || 0.32, 0.18, 0.65);
      const maxRay = radius + restLength + travel;
      const maxCompression = Math.max(travel * 0.55, radius * 1.25);
      const ray = new RAPIER.Ray(hardpoint, { x: 0, y: -1, z: 0 });
      let hit = null;
      try {
        hit = this.world.castRayAndGetNormal
          ? this.world.castRayAndGetNormal(ray, maxRay, true, undefined, undefined, null, body)
          : this.world.castRay(ray, maxRay, true, undefined, undefined, null, body);
      } catch (error) {
        // Preserve vehicle controls if a Rapier build doesn't expose the normal variant.
        hit = this.world.castRay(ray, maxRay, true, undefined, undefined, null, body);
      }

      // At a curb/road-mesh seam a ray can hit a vertical fragment first.
      // Ignore that single obstruction and retry for the drivable surface below.
      if (hit && (!hit.normal || hit.normal.y < 0.45) && hit.collider && this.world.castRayAndGetNormal) {
        try {
          const obstruction = hit.collider;
          const alternate = this.world.castRayAndGetNormal(
            ray, maxRay, true, undefined, undefined, obstruction, body,
          );
          if (alternate) hit = alternate;
        } catch {}
      }

      // Keep a valid support plane for one missed frame only, and only when the
      // tyre is still within 35cm of its previous support. This filters single
      // ray misses at road edges without letting a car float over real gaps.
      if (!hit || !hit.normal || hit.normal.y < 0.45) {
        const cached = supportCache[wheelIndex];
        if (cached && (cached.ageSeconds || 0) < 0.05
          && Math.hypot(hardpoint.x - cached.hardpoint.x, hardpoint.z - cached.hardpoint.z) < Math.max(0.35, horizontalSpeed * dt * 1.35)
          && Math.abs(hardpoint.y - cached.hardpoint.y) < 0.16) {
          const timeOfImpact = hardpoint.y - cached.pointY;
          const suspensionLength = timeOfImpact - radius;
          if (suspensionLength >= -maxCompression && suspensionLength <= restLength + travel) {
            hit = {
              timeOfImpact,
              normal: cached.normal,
              _openWorldGrace: true,
            };
            cached.ageSeconds = (cached.ageSeconds || 0) + dt;
          }
        }
      }

      if (!hit || !hit.normal || hit.normal.y < 0.45) {
        if (supportCache[wheelIndex]) supportCache[wheelIndex].ageSeconds = (supportCache[wheelIndex].ageSeconds || 0) + dt;
        wheelStates.push({ contact: false, offset: -travel, front: !!wheel.front, hardpoint, radius, compression: 0, normalLoad: 0 });
        rayHits.push(null);
        continue;
      }
      const suspensionLength = hit.timeOfImpact - radius;
      // A ramp transition or a low initial chassis pose can put the hub below the
      // tyre-radius plane. Keep a valid ground ray as a deeply compressed strut;
      // dropping all wheel forces here lets the chassis settle onto its collider
      // and visually bury the car in the floor.
      // Give the ray enough recovery range to lift a car whose collider has started
      // resting on the ground. Applied spring travel remains bounded below.
      if (suspensionLength < -maxCompression || suspensionLength > restLength + travel) {
        wheelStates.push({ contact: false, offset: -travel, front: !!wheel.front, hardpoint, radius, compression: 0, normalLoad: 0 });
        rayHits.push(null);
        continue;
      }

      const targetCompression = THREE.MathUtils.clamp(restLength - suspensionLength, -maxCompression, travel);
      const cachedSupport = supportCache[wheelIndex];
      const compressionBlend = 1 - Math.exp(-suspensionResponse * dt);
      const compression = Number.isFinite(cachedSupport?.compressionFiltered)
        ? cachedSupport.compressionFiltered
          + (targetCompression - cachedSupport.compressionFiltered) * compressionBlend
        : targetCompression;
      const hardpointX = hardpoint.x - worldCom.x;
      const hardpointY = hardpoint.y - worldCom.y;
      const hardpointZ = hardpoint.z - worldCom.z;
      let contactNormal = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z).normalize();
      if (cachedSupport?.normal && !hit._openWorldGrace) {
        const previousNormal = new THREE.Vector3(
          cachedSupport.normal.x, cachedSupport.normal.y, cachedSupport.normal.z,
        ).normalize();
        if (previousNormal.dot(contactNormal) > 0.72) {
          contactNormal = previousNormal.lerp(contactNormal, 1 - Math.exp(-24 * dt)).normalize();
        }
      }
      // Damping uses the complete velocity at the strut mount projected onto
      // the road normal. This is stable on ramps and when the chassis pitches.
      const anchorVX = velocity.x + angular.y * hardpointZ - angular.z * hardpointY;
      const anchorVY = velocity.y + angular.z * hardpointX - angular.x * hardpointZ;
      const anchorVZ = velocity.z + angular.x * hardpointY - angular.y * hardpointX;
      const anchorNormalSpeed = anchorVX * contactNormal.x
        + anchorVY * contactNormal.y + anchorVZ * contactNormal.z;
      const damping = anchorNormalSpeed < 0 ? compressionDamping : reboundDamping;
      const normalBaseLoad = (sprungMass * 9.81 + aeroLoadPerWheel) / Math.max(0.55, contactNormal.y);
      const springForce = THREE.MathUtils.clamp(
        normalBaseLoad + springRate * compression - damping * anchorNormalSpeed,
        0,
        normalBaseLoad * 1.75,
      );
      if (springForce > 0) {
        body.applyImpulseAtPoint(
          {
            x: contactNormal.x * springForce * dt,
            y: contactNormal.y * springForce * dt,
            z: contactNormal.z * springForce * dt,
          },
          hardpoint,
          true,
        );
      }
      const contactPoint = {
        x: hardpoint.x,
        y: hardpoint.y - hit.timeOfImpact,
        z: hardpoint.z,
      };
      if (!hit._openWorldGrace) {
        supportCache[wheelIndex] = {
          pointY: contactPoint.y,
          hardpoint: { x: hardpoint.x, y: hardpoint.y, z: hardpoint.z },
          normal: { x: contactNormal.x, y: contactNormal.y, z: contactNormal.z },
          compressionFiltered: compression,
          ageSeconds: 0,
        };
      } else if (supportCache[wheelIndex]) {
        supportCache[wheelIndex].compressionFiltered = compression;
      }
      let surface = null;
      if (typeof controls.surfaceAt === 'function') {
        try { surface = controls.surfaceAt(contactPoint.x, contactPoint.z, contactPoint.y); } catch {}
      }
      if (!surface) surface = { surface: 'asphalt', grip: 1, rollingDrag: 1, speedLimitMultiplier: 1 };
      const state = {
        contact: true,
        offset: THREE.MathUtils.clamp(compression, -travel, travel),
        compression,
        suspensionLength,
        normal: { x: contactNormal.x, y: contactNormal.y, z: contactNormal.z },
        point: contactPoint,
        hardpoint,
        radius,
        normalLoad: springForce,
        surface,
        front: !!wheel.front,
      };
      wheelStates.push(state);
      rayHits.push(state);
    }
    // Anti-roll bars transfer load across each axle. Without this, a hard loop
    // applies all cornering force at the tyre contact patches and can roll the
    // sprung mass until the inside tyres visibly lift.
    const antiRollStiffness = tune.antiRollStiffness ?? 22000;
    const antiRollLoadTransferLimit = THREE.MathUtils.clamp(tune.antiRollLoadTransferLimit ?? 0.18, 0.05, 0.28);
    const antiRollLimit = mass * 9.81 * antiRollLoadTransferLimit;
    for (const frontAxle of [true, false]) {
      let left = -1, right = -1;
      for (let i = 0; i < wheelSpecs.length; i++) {
        const wheel = wheelSpecs[i];
        if (!!wheel.front !== frontAxle || !wheelStates[i]?.contact) continue;
        if (wheel.x > 0) left = i;
        else if (wheel.x < 0) right = i;
      }
      if (left < 0 || right < 0) continue;
      const compressionDifference = (wheelStates[left].compression || 0)
        - (wheelStates[right].compression || 0);
      const transferForce = THREE.MathUtils.clamp(
        compressionDifference * antiRollStiffness,
        -antiRollLimit,
        antiRollLimit,
      );
      if (Math.abs(transferForce) < 1) continue;
      // The suspension forces act on the chassis at the strut mounts.
      // Lift the more-compressed side and lower the opposite side to oppose
      // the body roll moment without adding net vertical force.
      body.applyImpulseAtPoint(
        { x: 0, y: transferForce * dt, z: 0 },
        wheelStates[left].hardpoint,
        true,
      );
      body.applyImpulseAtPoint(
        { x: 0, y: -transferForce * dt, z: 0 },
        wheelStates[right].hardpoint,
        true,
      );
    }
    body._openWorldWheelStates = wheelStates;
    const grounded = wheelStates.map((state, index) => state.contact ? index : -1).filter(index => index >= 0);
    const meanSurface = (key, fallback = 1) => grounded.length
      ? grounded.reduce((sum, index) => sum + (Number.isFinite(wheelStates[index].surface?.[key]) ? wheelStates[index].surface[key] : fallback), 0) / grounded.length
      : fallback;
    const surfaceSpeedMultiplier = THREE.MathUtils.clamp(meanSurface('speedLimitMultiplier', 1), 0.35, 1.05);
    const surfaceRollingDrag = THREE.MathUtils.clamp(meanSurface('rollingDrag', 1), 0.4, 2.5);

    // Aero load is passed through the suspension springs to increase tyre normal
    // force at speed; applying the matching downward impulse keeps it grounded.
    if (downforce > 0 && grounded.length >= 1) {
      body.applyImpulse({ x: 0, y: -downforce * dt, z: 0 }, true);
    }

    // Independent EV or combustion powertrain; each car keeps its own torque/gear behaviour.
    const powertrain = stepVehiclePowertrain(body._openWorldPowertrainState || (body._openWorldPowertrainState = createPowertrainState(tune)), tune, throttle, forwardSpeed, dt, surfaceSpeedMultiplier);
    const driveAcceleration = powertrain.driveAcceleration;
    const brakeAcceleration = powertrain.brakeAcceleration;
    const maxForward = powertrain.maxForward;
    const frontDriveWheels = grounded.filter(index => wheelSpecs[index].front);
    const rearDriveWheels = grounded.filter(index => !wheelSpecs[index].front);
    const powered = tune.drivetrain === 'fwd' ? (frontDriveWheels.length ? frontDriveWheels : grounded) : (rearDriveWheels.length ? rearDriveWheels : grounded);
    const longitudinalImpulseByWheel = new Array(wheelSpecs.length).fill(0);
    const applyWheelImpulse = (indices, ix, iz, strength, gripBudget = 1) => {
      if (!indices.length || Math.abs(strength) < 1e-5) return;
      const requestedImpulse = strength * mass * dt / indices.length;
      const mu = tune.tireFriction ?? 1.2;
      for (const index of indices) {
        const state = wheelStates[index];
        if (!state?.contact) continue;
        // Reserve part of the tyre's friction circle for lateral force: full
        // engine torque must not make steering disappear on AWD cars.
        const surfaceGrip = THREE.MathUtils.clamp(state.surface?.grip ?? 1, 0.2, 1.4);
        const maxImpulse = Math.max(0, state.normalLoad || 0) * mu * surfaceGrip * dt
          * THREE.MathUtils.clamp(gripBudget, 0.2, 1);
        const wheelImpulse = THREE.MathUtils.clamp(requestedImpulse, -maxImpulse, maxImpulse);
        longitudinalImpulseByWheel[index] += Math.abs(wheelImpulse);
        body.applyImpulseAtPoint(
          { x: ix * wheelImpulse, y: 0, z: iz * wheelImpulse },
          state.point,
          true,
        );
      }
    };
    if (wheelSpecs.length && grounded.length) {
      const driveGripBudget = throttle < -0.01
        ? (tune.reverseGripUsageLimit ?? tune.driveGripUsageLimit ?? 0.76)
        : (tune.driveGripUsageLimit ?? 0.76);
      if (tune.drivetrain === 'awd' && frontDriveWheels.length && rearDriveWheels.length) {
        const frontBias = THREE.MathUtils.clamp(tune.frontDriveBias ?? 0.5, 0.25, 0.75);
        applyWheelImpulse(frontDriveWheels, forward.x, forward.z, driveAcceleration * frontBias, driveGripBudget);
        applyWheelImpulse(rearDriveWheels, forward.x, forward.z, driveAcceleration * (1 - frontBias), driveGripBudget);
      } else {
        applyWheelImpulse(powered, forward.x, forward.z, driveAcceleration, driveGripBudget);
      }
      if (brakeAcceleration > 0) {
        const brakeSign = forwardSpeed === 0 ? 0 : -Math.sign(forwardSpeed);
        const frontBrakes = grounded.filter(index => wheelSpecs[index].front);
        const rearBrakes = grounded.filter(index => !wheelSpecs[index].front);
        const brakeBias = THREE.MathUtils.clamp(tune.brakeBias ?? 0.60, 0.45, 0.80);
        if (frontBrakes.length && rearBrakes.length) {
          applyWheelImpulse(frontBrakes, forward.x * brakeSign, forward.z * brakeSign,
            brakeAcceleration * brakeBias, tune.brakingGripUsageLimit ?? 0.92);
          applyWheelImpulse(rearBrakes, forward.x * brakeSign, forward.z * brakeSign,
            brakeAcceleration * (1 - brakeBias), tune.brakingGripUsageLimit ?? 0.92);
        } else {
          applyWheelImpulse(grounded, forward.x * brakeSign, forward.z * brakeSign,
            brakeAcceleration, tune.brakingGripUsageLimit ?? 0.92);
        }
      }
      if (handbrake && Math.abs(forwardSpeed) > 0.2) {
        const rear = grounded.filter(index => !wheelSpecs[index].front);
        const brakeWheels = rear.length ? rear : grounded;
        const brakeSign = -Math.sign(forwardSpeed);
        applyWheelImpulse(brakeWheels, forward.x * brakeSign, forward.z * brakeSign, 5.5, tune.handbrakeGripUsageLimit ?? 0.82);
      }
    } else if (!wheelSpecs.length) {
      // Compatibility path for simple test bodies/vehicles without wheel rigs.
      const acceleration = driveAcceleration - brakeAcceleration * Math.sign(forwardSpeed || 1);
      body.applyImpulse({
        x: forward.x * acceleration * mass * dt,
        y: 0,
        z: forward.z * acceleration * mass * dt,
      }, true);
      if (handbrake && Math.abs(forwardSpeed) > 0.2) {
        const brakeImpulse = -forwardSpeed * mass * (1 - Math.exp(-3.2 * dt));
        body.applyImpulse({ x: forward.x * brakeImpulse, y: 0, z: forward.z * brakeImpulse }, true);
      }
    }

    // Aerodynamic drag acts even under throttle; rolling resistance is amplified
    // on loose terrain. The drag impulse is bounded so it cannot reverse a car.
    if (horizontalSpeed > 0.03) {
      const dragArea = tune.aeroDragArea ?? 0.95; // Cd*A, m²
      const aeroDragForce = 0.5 * 1.225 * dragArea * horizontalSpeed * horizontalSpeed;
      const rollingResistance = (tune.rollingResistance ?? 0.014) * surfaceRollingDrag;
      const rollingForce = mass * 9.81 * rollingResistance;
      const dragImpulse = Math.min(mass * horizontalSpeed, (aeroDragForce + rollingForce) * dt);
      body.applyImpulse({
        x: -velocity.x / horizontalSpeed * dragImpulse,
        y: 0,
        z: -velocity.z / horizontalSpeed * dragImpulse,
      }, true);
    }

    // Per-wheel tire forces are applied at the contact patch so front steering
    // naturally creates yaw torque. A handbrake lowers rear grip; it does not
    // turn the whole vehicle instantly like the previous arcade yaw controller.
    const steeringFalloff = tune.speedSteeringFalloff ?? 0.008;
    const minSteeringScale = tune.minSteeringScale ?? 0.4;
    const steeringScale = THREE.MathUtils.clamp(1 - horizontalSpeed * steeringFalloff, minSteeringScale, 1);
    const wheelAngle = steer * (handbrake
      ? (tune.handbrakeSteerAngle ?? 0.42)
      : (tune.steeringAngle ?? 0.28)) * steeringScale;
    const modelRightSign = Math.cos(yawOffset) >= 0 ? 1 : -1;
    const wheelSteerAngles = wheelSpecs.map(wheel => {
      // Four-wheel steering is disabled: only the front axle steers.
      const axleAngle = wheel.front ? wheelAngle : 0;
      if (Math.abs(axleAngle) < 1e-4) return 0;
      return ackermannSteerAngle(
        axleAngle, wheel.x || 0, wheelSpecs, tune.wheelbase ?? 2.7, modelRightSign,
      );
    });
    body._openWorldSteerAngles = wheelSteerAngles;
    if (wheelSpecs.length && grounded.length) {
      for (const index of grounded) {
        const wheel = wheelSpecs[index];
        const state = wheelStates[index];
        const wheelForwardV = forwardV.clone();
        if (Math.abs(wheelSteerAngles[index] || 0) > 1e-5) {
          wheelForwardV.applyAxisAngle(new THREE.Vector3(0, 1, 0), -(wheelSteerAngles[index] || 0));
        }
        wheelForwardV.y = 0;
        if (wheelForwardV.lengthSq() < 1e-8) wheelForwardV.set(forward.x, 0, forward.z);
        wheelForwardV.normalize();
        const wheelRightV = wheelForwardV.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
        const rx = state.point.x - worldCom.x;
        const ry = state.point.y - worldCom.y;
        const rz = state.point.z - worldCom.z;
        const pointVX = velocity.x + angular.y * rz - angular.z * ry;
        const pointVY = velocity.y + angular.z * rx - angular.x * rz;
        const pointVZ = velocity.z + angular.x * ry - angular.y * rx;
        const pointVelocity = new THREE.Vector3(pointVX, pointVY, pointVZ);
        const wheelLongSpeed = pointVelocity.dot(wheelForwardV);
        const wheelLateralSpeed = pointVelocity.dot(wheelRightV);
        // This chassis-local tyre basis already reverses the lateral slip
        // sign when the car travels backward, producing the correct opposite yaw.
        const slipAngle = Math.atan2(
          wheelLateralSpeed,
          Math.max(tune.lowSpeedCorneringReference ?? 4.0, Math.abs(wheelLongSpeed)),
        );
        const baseCorneringStiffness = wheel.front
          ? (tune.frontCorneringStiffness ?? 60000)
          : (tune.rearCorneringStiffness ?? 68000);
        const handbrakeRear = handbrake && !wheel.front;
        const rearCorneringScale = handbrakeRear ? (tune.handbrakeRearGrip ?? 0.7) : 1;
        const surfaceGrip = THREE.MathUtils.clamp(state.surface?.grip ?? 1, 0.2, 1.4);
        const tireMu = tune.tireFriction ?? 1.2;
        const cornerMu = handbrakeRear ? (tune.handbrakeRearFriction ?? 0.55) : tireMu;
        const normalLoad = Math.max(0, state.normalLoad || 0);
        const nominalWheelLoad = mass * 9.81
          * (wheel.front ? weightFront : 1 - weightFront)
          / (wheel.front ? frontWheelCount : rearWheelCount);
        // Cornering stiffness follows the wheel's live normal load. This reduces
        // the artificial extra grip of a heavily loaded tyre and the steering
        // imbalance caused by suspension load transfer.
        const loadSensitivity = Math.sqrt(THREE.MathUtils.clamp(
          normalLoad / Math.max(1, nominalWheelLoad), 0.35, 1.65,
        ));
        const corneringStiffness = baseCorneringStiffness * loadSensitivity;
        const normalImpulse = normalLoad * tireMu * surfaceGrip * dt;
        const usedLongitudinal = Math.min(normalImpulse, longitudinalImpulseByWheel[index] || 0);
        const combinedGripScale = normalImpulse > 1e-6
          ? Math.sqrt(Math.max(0, 1 - (usedLongitudinal / normalImpulse) ** 2))
          : 0;
        // Use a brush-style slip response with a gentle peak-to-slide falloff:
        // lateral force rises near-linearly, then loses grip at large slip.
        const slipFalloff = THREE.MathUtils.clamp(
          1 - Math.max(0, Math.abs(slipAngle) - 0.18) * 0.45, 0.62, 1,
        );
        const lateralForce = -corneringStiffness * slipAngle * rearCorneringScale;
        const maxLateralImpulse = normalLoad
          * cornerMu * surfaceGrip * dt * combinedGripScale * slipFalloff;
        const lateralImpulse = THREE.MathUtils.clamp(
          lateralForce * dt, -maxLateralImpulse, maxLateralImpulse,
        );
        body.applyImpulseAtPoint(
          { x: wheelRightV.x * lateralImpulse, y: wheelRightV.y * lateralImpulse, z: wheelRightV.z * lateralImpulse },
          state.point,
          true,
        );
      }
    } else {
      const gripRate = handbrake ? 0.9 : 8.5;
      const lateralImpulse = -lateralSpeed * mass * (1 - Math.exp(-gripRate * dt));
      body.applyImpulse({ x: right.x * lateralImpulse, y: 0, z: right.z * lateralImpulse }, true);
    }

    // Reverse steering produces the opposite yaw response to forward travel.
    // Keep this assist coupled to wheel angle and signed longitudinal speed;
    // handbrake slides remain governed by the rear tire grip model.
    if (wheelSpecs.length && grounded.length && forwardSpeed < -0.35
      && !handbrake && Math.abs(steer) > 0.02) {
      const wheelbase = Math.max(1.5, tune.wheelbase ?? 2.7);
      const targetYawRate = THREE.MathUtils.clamp(
        -steer * forwardSpeed * Math.tan(Math.abs(wheelAngle)) / wheelbase,
        -1.2, 1.2,
      );
      const inertiaY = body._openWorldMassProperties?.principalInertia?.y || mass * 5.5;
      const response = 1 - Math.exp(-3.2 * dt);
      body.applyTorqueImpulse({
        x: 0,
        y: (targetYawRate - angular.y) * inertiaY * response,
        z: 0,
      }, true);
    }

    if (wheelSpecs.length && grounded.length) {
      // Cap speed by reducing drive/braking impulse rather than teleporting or
      // clamping the rigid body's velocity. Tire forces still govern turning.
      const maxReverse = tune.maxReverseSpeed ?? 9;
      if (forwardSpeed > maxForward) {
        const impulse = -Math.min((forwardSpeed - maxForward) * 3.5, 3) * mass * dt;
        body.applyImpulse({ x: forward.x * impulse, y: 0, z: forward.z * impulse }, true);
      } else if (forwardSpeed < -maxReverse) {
        const impulse = (-maxReverse - forwardSpeed) * mass * Math.min(1, dt * 3.5);
        body.applyImpulse({ x: forward.x * impulse, y: 0, z: forward.z * impulse }, true);
      }
    } else if (!wheelSpecs.length) {
      const wheelAngleRate = Math.abs(forwardSpeed) > 0.25
        ? THREE.MathUtils.clamp(-(forwardSpeed / 2.8) * Math.tan(wheelAngle), -1.0, 1.0)
        : 0;
      const steeringResponse = 1 - Math.exp(-(handbrake ? 3.2 : 5.5) * dt);
      body.setAngvel({
        x: angular.x,
        y: angular.y + (wheelAngleRate - angular.y) * steeringResponse,
        z: angular.z,
      }, true);
    }

    // A small high-speed yaw damper acts like a stability-control layer only
    // when the driver is travelling quickly with the wheel centred. It is fully
    // released as steering or handbrake input increases, so intentional turns
    // and handbrake slides remain driver-controlled.
    const yawDamping = Math.max(0, Number(tune.highSpeedYawDamping) || 0);
    const neutralSteer = 1 - THREE.MathUtils.clamp(Math.abs(steer) / 0.06, 0, 1);
    const highSpeedBlend = THREE.MathUtils.clamp((horizontalSpeed - 16) / 14, 0, 1);
    if (yawDamping > 0 && !handbrake && neutralSteer > 0 && highSpeedBlend > 0) {
      const inertiaY = body._openWorldMassProperties?.principalInertia?.y
        || mass * 5.5;
      const dampFraction = 1 - Math.exp(-yawDamping * neutralSteer * highSpeedBlend * dt);
      body.applyTorqueImpulse({
        x: 0,
        y: -angular.y * inertiaY * dampFraction,
        z: 0,
      }, true);
    }

    // A gentle upright assist keeps this arcade/open-world controller fun
    // and recoverable, while still allowing chassis pitch and roll over bumps.
    // Spring/damper struts handle heave; this only corrects excessive tilt.
    const chassisUp = new THREE.Vector3(0, 1, 0).applyQuaternion(q).normalize();
    const uprightErrorWorld = chassisUp.clone().cross(new THREE.Vector3(0, 1, 0));
    const inverseRotation = q.clone().invert();
    const uprightErrorLocal = uprightErrorWorld.clone().applyQuaternion(inverseRotation);
    const angularLocal = new THREE.Vector3(angular.x, angular.y, angular.z).applyQuaternion(inverseRotation);
    const pitchUprightStrength = tune.pitchUprightStrength ?? tune.uprightStrength ?? 4.0;
    const pitchUprightDamping = tune.pitchUprightDamping ?? tune.uprightDamping ?? 3.0;
    const rollUprightStrength = tune.rollUprightStrength ?? tune.uprightStrength ?? 4.0;
    const rollUprightDamping = tune.rollUprightDamping ?? tune.uprightDamping ?? 3.0;
    const inertiaScale = tune.uprightInertiaScale ?? 1.8;
    const torqueScale = mass * inertiaScale * dt;
    // Stabilization is tuned in chassis-local axes, then rotated back to world.
    // Pitch remains free to follow ramps; roll gets a firmer damper so ordinary
    // steering does not unload a diagonal pair of tyres at any vehicle heading.
    const uprightTorqueWorld = new THREE.Vector3(
      uprightErrorLocal.x * pitchUprightStrength - angularLocal.x * pitchUprightDamping,
      0,
      uprightErrorLocal.z * rollUprightStrength - angularLocal.z * rollUprightDamping,
    ).multiplyScalar(torqueScale).applyQuaternion(q);
    body.applyTorqueImpulse({
      x: uprightTorqueWorld.x,
      y: uprightTorqueWorld.y,
      z: uprightTorqueWorld.z,
    }, true);

    return {
      yaw, forwardSpeed, lateralSpeed, horizontalSpeed,
      wheelContacts: grounded.length, wheelStates,
      gear: powertrain.gear,
      gearNumber: powertrain.gearNumber,
      rpm: powertrain.rpm,
      motorRpm: powertrain.motorRpm,
      engineLoad: powertrain.engineLoad,
      driveDemand: powertrain.driveDemand,
      regenLevel: powertrain.regenLevel,
      boost: powertrain.boost,
      shiftTimer: powertrain.shiftTimer,
      shiftDirection: powertrain.shiftDirection,
      revLimiter: powertrain.revLimiter,
      powertrainType: powertrain.powertrainType,
    };
  }

  updateVehicleBody(body, x, y, z, yaw = 0) {
    if (!body) return;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw || 0, 0));
    if (body._openWorldDynamic) {
      const centerY = body._openWorldCenterY || 0;
      body.setTranslation({ x, y: y + centerY, z }, true);
      body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
      body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      body._openWorldGroundY = y;
      body._openWorldPreviousPose = captureVehiclePose(body, body._openWorldPreviousPose || {});
      body._openWorldCurrentPose = captureVehiclePose(body, body._openWorldCurrentPose || {});
      if (body._openWorldWheelSupportCache) body._openWorldWheelSupportCache.length = 0;
    } else {
      body.setNextKinematicTranslation({ x, y, z });
      body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    }
  }

  removeVehicleBody(body) {
    if (!body || !this.world) return;
    this.world.removeRigidBody(body);
    this._vehicleBodies.delete(body.handle);
  }

  // ===== RAYCASTING =====

  castRay(origin, dir, maxDist) {
    if (!this.world) return null;

    const ray = new RAPIER.Ray(origin, dir);
    // Rapier 0.14 expects maxToi and solid as separate positional arguments.
    // Passing only (ray, true) silently casts a one-unit ray and omits normals.
    const hit = this.world.castRayAndGetNormal
      ? this.world.castRayAndGetNormal(ray, maxDist, true)
      : this.world.castRay(ray, maxDist, true);
    if (!hit) return null;

    return {
      dist: hit.timeOfImpact,
      point: new THREE.Vector3(
        origin.x + dir.x * hit.timeOfImpact,
        origin.y + dir.y * hit.timeOfImpact,
        origin.z + dir.z * hit.timeOfImpact,
      ),
      normal: new THREE.Vector3(hit.normal?.x || 0, hit.normal?.y || 1, hit.normal?.z || 0),
    };
  }

  castRayDown(x, y, z, maxDist = 50) {
    return this.castRay({ x, y, z }, { x: 0, y: -1, z: 0 }, maxDist);
  }

  // ===== SHAPES CAST =====

  // Sweep a box shape along a direction to detect collisions
  castBox(position, rotation, halfExtents, direction, maxDist) {
    if (!this.world) return null;

    try {
      const shape = new RAPIER.Cuboid(halfExtents.x, halfExtents.y, halfExtents.z);
      const pos = { x: position.x, y: position.y, z: position.z };
      const rot = rotation || { x: 0, y: 0, z: 0, w: 1 };
      const dir = { x: direction.x, y: direction.y, z: direction.z };
      const filter = new RAPIER.QueryFilter();

      const hit = this.world.castShape(
        pos,
        rot,
        shape,
        dir,
        maxDist,
        filter,
      );

      if (!hit) return null;
      return {
        timeOfImpact: hit.timeOfImpact,
        normal: hit.normal || { x: 0, y: 1, z: 0 },
      };
    } catch (e) {
      // castShape may not be available on World — fall back to raycast
      const origin = { x: position.x, y: position.y, z: position.z };
      const ray = new RAPIER.Ray(origin, direction);
      ray.maxDist = maxDist;
      const hit = this.world.castRay(ray, true);
      if (!hit) return null;
      return {
        timeOfImpact: hit.timeOfImpact,
        normal: hit.normal || { x: 0, y: 1, z: 0 },
      };
    }
  }

  // ===== CLEANUP =====

  destroy() {
    if (this.world) {
      this.world.free();
      this.world = null;
    }
    this._playerBody = null;
    this._playerCollider = null;
    this._playerController = null;
    this.props=[];
    this._vehicleBodies.clear();
    this._eventQueue = null;
    this._accumulator = 0;
    this._interpolationAlpha = 0;
  }
}

let _instance = null;
export function getPhysics() {
  if (!_instance) _instance = new Physics();
  return _instance;
}
