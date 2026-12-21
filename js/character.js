import { variation } from './wardrobe.js';
import { dress, preferences } from "./appearance.js";
// Player and combatants share the npc_core_001 humanoid rig.
import * as THREE from 'three';
import { loadNpcCoreBase, cloneNpcCoreModel, preloadNpcCoreAnimations } from './npc-system/core-assets.js';
import { resolvePlayerAnimation, jumpStartOffset } from './player-animation.js';
import { NpcInteractionRuntime } from './npc-system/interaction-runtime.js';

const MODEL = Object.freeze({ id: 'npc_core_001', displayName: 'NPC Core 001', targetHeight: 1.74 });
const PLAYER_ANIMATION_KEYS = Object.freeze([
  'idle', 'walk', 'walk_aim', 'run', 'rifle_run', 'sprint',
  'crouch_idle', 'crouch_walk', 'crouch_walk_aim',
  'rifle_aim_idle', 'crouch_aim_idle', 'reload_idle', 'jump_idle',
  'obstacle_climb', 'ladder_climb_up',
  'punch', 'block', 'hit_reaction', 'knocked_down', 'exit_vehicle', 'vehicle_driver_idle', 'sit_idle'
]);
let _baseGroup = null;
let _clips = {};
let _loadingPromise = null;

function findSkinnedMesh(group) {
  let found = null;
  group.traverse((node) => { if (node.isSkinnedMesh && !found) found = node; });
  return found;
}
function findBone(group, keywords) {
  let found = null;
  group.traverse((node) => {
    if (found || !node.isBone) return;
    const name = (node.name || '').toLowerCase();
    if (keywords.some((key) => name.includes(key.toLowerCase()))) found = node;
  });
  return found;
}
function cloneModel() {
  if (!_baseGroup) return null;
  return cloneNpcCoreModel(_baseGroup);
}
async function ensureLoaded() {
  if (_baseGroup && _clips.idle) return;
  if (_loadingPromise) return _loadingPromise;
  _loadingPromise = (async () => {
    [_baseGroup, _clips] = await Promise.all([loadNpcCoreBase(),preloadNpcCoreAnimations(PLAYER_ANIMATION_KEYS)]);
    if (!_clips.idle) throw new Error('npc_core_001 failed its required idle animation load');
    console.info('[Character] npc_core_001 ready; loaded ' + Object.keys(_clips).length
      + '/' + PLAYER_ANIMATION_KEYS.length + ' player animations');
  })();
  try { await _loadingPromise; }
  catch (error) {
    _loadingPromise = null;
    _baseGroup = null;
    _clips = {};
    throw error;
  }
}
// Start relative URL downloads early in the browser. Importing Player for
// a headless collision check does not need to fetch the character assets.
if (typeof document !== 'undefined') {
  ensureLoaded().catch((error) => console.error('[Character] npc_core_001 preload failed:', error));
}




export class Character {
  constructor(appearance = {}) {
    this.appearance = Object.assign({ weaponType: 'rifle', weaponTint: [0.18, 0.18, 0.20], modelYawOffset: Math.PI, runThreshold: 0.48 }, appearance);
    this.root = new THREE.Group();
    this.root.name = 'Character_npc_core_001';
    this.weaponType = this.appearance.weaponType || 'rifle';
    this._firstPerson = false;
    this._mixer = null;
    this._actions = {};
    this._rightHand = null;
    this._model = null;
    this._pendingState = null;
    this._isBuilt = false;
    this._poseMode = 'idle';
    this._forceRestPose = false;
    this._prevAirborne = false;
    this._wasAirborne = false;
    this._wasClimbing = false;
    this._weaponBones = [];
    this._pendingWeaponPose = { aiming: false, moving: false };
    this.interactionRuntime = null;
    this.interactionActive = false;
    this.model = null;
    this.mixer = null;
    this.ready = this.build();
    this.weaponReady = this.ready.then(() => this._ensureInteractionRuntime()).then(runtime => runtime.prepareWeapon()).catch(error => { console.warn('[Character] Imported AK interaction setup failed:', error); return null; });
  }

  async build() {
    await ensureLoaded();
    if (this._isBuilt) return;
    const clone = cloneModel();
    if (!clone) throw new Error('npc_core_001 player rig could not be cloned');
    this._model = clone;
    this.root.add(clone);
    this._rightHand = findBone(clone, ['RightHand', 'mixamorig:RightHand', 'Hand_R']);
    this._leftHand = findBone(clone, ['LeftHand', 'mixamorig:LeftHand', 'Hand_L']);
    this._head = findBone(clone, ['Head', 'mixamorig:Head', 'HeadTop']);
    this._hips = findBone(clone, ['Hips', 'mixamorig:Hips', 'Pelvis']);
    this.hips = this._hips || this.root;
    this.chest = findBone(clone, ['Spine2', 'Spine1', 'Spine', 'mixamorig:Spine2']) || this.root;
    this.head = this._head || this.root;
    this.handR = this._rightHand || this.root;
    this.handL = this._leftHand || this.root;
    this.mesh = findSkinnedMesh(clone);
    this.skeleton = this.mesh?.skeleton || null;
    this._mixer = new THREE.AnimationMixer(clone);
    this.model = clone;
    this.mixer = this._mixer;
    for (const [key, clip] of Object.entries(_clips)) {
      const action = this._mixer.clipAction(clip, clone);
      action.enabled = true;
      const oneShot = ['jump_idle', 'reload_idle', 'obstacle_climb', 'punch', 'block', 'hit_reaction', 'knocked_down', 'exit_vehicle'].includes(key);
      action.setLoop(oneShot ? THREE.LoopOnce : THREE.LoopRepeat, oneShot ? 1 : Infinity);
      action.clampWhenFinished = oneShot;
      action.reset();
      action.setEffectiveWeight(key === 'idle' ? 1 : 0);
      action.play();
      this._actions[key] = action;
    }
    this._isBuilt = true;
    this.wardrobeId=this.appearance.wardrobeId;
    dress(this,this.appearance.isBot?{...variation(this.wardrobeId),...preferences('npc')}:preferences('player'));
    if (this._pendingState) {
      const state = this._pendingState;
      this._pendingState = null;
      this.setState(state);
    }
    // A gameplay spawn/respawn can happen before the async rig finishes loading.
    // Apply the requested rest pose after the pending state so no startup jump
    // anticipation frame leaks into the first visible frame.
    if (this._forceRestPose) this.setRestPose();
    if (this._firstPerson) this.root.visible = false;
    console.info('[Character] Built ' + MODEL.displayName + ' player rig');
  }

  buildWeapon(_type) {
    this.weaponType = 'rifle';
    return false;
  }

  setAppearance(appearance) {
    Object.assign(this.appearance, appearance);
    this.weaponType = 'rifle';
  }

  setFirstPerson(value) {
    this._firstPerson = !!value;
    this.root.visible = !this._firstPerson;
  }

  setState(state, dt = 1 / 60) {
    if (state.weaponType) this.weaponType = 'rifle';
    const yaw = Number.isFinite(state.yaw) ? state.yaw : 0;
    const yawOffset = Number.isFinite(this.appearance.modelYawOffset) ? this.appearance.modelYawOffset : Math.PI;
    if (!this._isBuilt) {
      this._pendingState = Object.assign({}, state);
      this.root.position.set(state.x || 0, state.y || 0, state.z || 0);
      this.root.rotation.y = yaw + yawOffset;
      return;
    }
    this.root.position.set(state.x, state.y, state.z);
    this.root.rotation.y = yaw + yawOffset;
    if (this._firstPerson) this.root.visible = false;
    this.applyPose(state, dt);
  }

  applyPose(state = {}, dt = 1 / 60) {
    if (!this._mixer || !this._model) return;

    let desired = this._actions[state.actionAnimation] ? state.actionAnimation
      : this._actions[state.traversalAnimation] ? state.traversalAnimation
        : resolvePlayerAnimation(state, this._poseMode || 'idle');
    if (!this._actions[desired]) {
      const fallback = {
        walk_aim: 'walk', rifle_run: 'run',
        crouch_walk_aim: 'crouch_walk', crouch_aim_idle: 'crouch_idle',
        rifle_aim_idle: 'idle', reload_idle: 'idle', jump_idle: this._poseMode || 'idle'
      };
      desired = this._actions[fallback[desired]] ? fallback[desired] : 'idle';
    }
    const weapon = this.interactionRuntime?.weaponSystem;
    if (weapon) {
      weapon.aim = Number(state.aim) || 0;
      weapon.pitch = Number(state.pitch) || 0;
      weapon.aimYaw = Number(state.aimYaw) || 0;
      weapon.gun.visible = !['exit_vehicle', 'vehicle_driver_idle', 'sit_idle'].includes(desired);
    }


    // Only enter/reset a clip when the state actually changes. This prevents
    // locomotion clips from restarting every frame or blending in response to
    // tiny changes in key intent / collision velocity.
    if (desired !== this._poseMode) {
      const next = this._actions[desired];
      if (next) {
        next.reset();
        next.enabled = true;
        // reset() restores Three.js action weight to 1; explicitly zero it so
        // ordinary clip changes crossfade instead of stacking two full poses.
        next.setEffectiveWeight(0);
        if (desired === 'jump_idle') next.time = jumpStartOffset(next.getClip().duration);
        next.play();
      }
      this._poseMode = desired;
    }

    // Locomotion gets a short crossfade. Jump is exclusive: do not blend the
    // old walk/run cycle into the takeoff pose.
    const blend = 1 - Math.exp(-Math.max(0, Math.min(dt, 0.1)) * 24);
    const poseBlend = desired === 'jump_idle' ? 1 : blend;
    const speed = Number(state.speed) || 0;
    // Turn the gait towards actual travel while keeping aim on the target.
    // Reverse the cycle for backpedalling instead of twisting the hips 180°.
    const walking = /^(walk|crouch_walk|run|sprint|rifle_run)/.test(desired);
    let stepAngle = walking && Math.hypot(state.moveX,state.moveZ)>.0001
      ? Math.atan2(-state.moveX,-state.moveZ) - state.yaw : 0;
    stepAngle = Math.atan2(Math.sin(stepAngle),Math.cos(stepAngle));
    const reverse = Math.abs(stepAngle)>1.75;
    if(reverse)stepAngle -= Math.sign(stepAngle)*Math.PI;
    this._legYaw = walking ? THREE.MathUtils.damp(this._legYaw||0, THREE.MathUtils.clamp(stepAngle,-1.1,1.1),14,dt) : 0;
    for (const [name, action] of Object.entries(this._actions)) {
      const target = name === desired ? 1 : 0;
      const current = action.getEffectiveWeight();
      action.setEffectiveWeight(current + (target - current) * poseBlend);
      if (target > 0) action.setEffectiveTimeScale((reverse ? -1 : 1) * (
        name === 'obstacle_climb' ? 1
          : name === 'ladder_climb_up' ? THREE.MathUtils.clamp(Number(state.traversalAnimationTimeScale) || 1, 0.6, 1.4)
            : name === 'sprint' ? THREE.MathUtils.clamp(speed * 2.1, 0.92, 1.32)
              : name === 'run' || name === 'rifle_run' ? THREE.MathUtils.clamp(speed * 2.0, 0.82, 1.28)
                : name === 'walk' || name === 'walk_aim' || name === 'crouch_walk' || name === 'crouch_walk_aim' ? THREE.MathUtils.clamp(speed * 2.2, 0.68, 1.2) : 1
      ));
    }

    // Crouch height is authored in the Mixamo crouch/crouch-walk clips.
    // Do not translate the model as well or the visual crouch is doubled.
  }

  getBoneOffsetFromRoot(name, target = new THREE.Vector3()) {
    if (!this._model || !name) return null;
    const aliases = {
      LeftHand: ['LeftHand', 'mixamorig:LeftHand'],
      RightHand: ['RightHand', 'mixamorig:RightHand'],
      LeftFoot: ['LeftFoot', 'mixamorig:LeftFoot'],
      RightFoot: ['RightFoot', 'mixamorig:RightFoot'],
      Hips: ['Hips', 'mixamorig:Hips', 'Pelvis'],
    };
    const bone = findBone(this._model, aliases[name] || [String(name)]);
    if (!bone) return null;
    this.root.updateWorldMatrix(true, true);
    bone.getWorldPosition(target);
    const rootWorld = this.root.getWorldPosition(new THREE.Vector3());
    return target.sub(rootWorld);
  }

  async _ensureInteractionRuntime() {
    if (!this.interactionRuntime) this.interactionRuntime = new NpcInteractionRuntime(this);
    return this.interactionRuntime;
  }

  get weaponState() { return this.interactionRuntime?.weaponSystem?.state || 'loading'; }
  get weaponEquipped() { return !!this.interactionRuntime?.weaponSystem && this.weaponState !== 'unarmed'; }

  async toggleWeapon() {
    const runtime = await this._ensureInteractionRuntime();
    const weapon = await runtime.prepareWeapon();
    this._poseMode = '';
    return weapon.toggle();
  }

  async drawWeapon() {
    const runtime = await this._ensureInteractionRuntime();
    const weapon = await runtime.prepareWeapon();
    if (weapon.state === 'unarmed') weapon.equip();
    this._poseMode = '';
    return weapon.state !== 'unarmed';
  }

  async holsterWeapon() {
    const weapon = this.interactionRuntime?.weaponSystem;
    if (!weapon) return false;
    const changed = weapon.unequip();
    this._poseMode = '';
    return changed;
  }

  setWeaponReloading(enabled) {
    const apply = () => { if (this.interactionRuntime?.weaponSystem) this.interactionRuntime.weaponSystem.reloading = !!enabled; };
    if (this.interactionRuntime?.weaponSystem) apply();
    else this.weaponReady?.then(apply);
  }

  fireWeapon() {
    const apply = () => this.interactionRuntime?.weaponSystem?.fire();
    if (this.interactionRuntime?.weaponSystem) apply();
    else this.weaponReady?.then(apply);
  }

  async playInteraction(assetRoot, request = {}, position = this.root.position) {
    await this.ready;
    const runtime = await this._ensureInteractionRuntime();
    await this.weaponReady;
    const plan = await runtime.createPlan(assetRoot, request, position);
    if (!plan) return false;
    this._mixer?.stopAllAction();
    this.interactionActive = runtime.start(plan);
    return this.interactionActive;
  }

  cancelInteraction() {
    this.interactionRuntime?.cancelPlan();
    this.interactionActive = false;
    this._poseMode = '';
  }

  update(dt, traversalInput = 0) {
    if (this.interactionActive && this.interactionRuntime) {
      this.interactionActive = this.interactionRuntime.update(dt, traversalInput);
      if (!this.interactionActive) this._poseMode = '';
      return;
    }
    if (!this._mixer) return;
    // Three skips unchanged tracks. Never use the previous frame's IK as
    // the next animation sample (especially on held poses and recoil).
    const runtime = this.interactionRuntime;
    if (this._armPose) for (const [bone, q] of this._armPose) bone.quaternion.copy(q);
    if(this._stride)for(const [bone,q] of this._stride)bone.quaternion.copy(q);
    this._mixer.update(dt);
    if(this._hips && Math.abs(this._legYaw)>.001) {
      const hips=this._hips, spine=hips.children.find(b=>/Spine$/.test(b.name));
      if(spine) {
        this._stride=[[hips,hips.quaternion.clone()],[spine,spine.quaternion.clone()]];
        const upper=hips.quaternion.clone().multiply(spine.quaternion);
        hips.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),this._legYaw));
        spine.quaternion.copy(hips.quaternion).invert().multiply(upper);
      }
    }else this._stride=null;
    if (runtime?.weaponSystem) {
      this._armPose ??= this._poseBones(runtime.rig);
      for (const [bone, q] of this._armPose) q.copy(bone.quaternion);
      runtime.updateWeapon(dt, { sampleBase: false });
    }
  }

  // The mixer skips unchanged tracks. Restore every procedurally posed
  // joint, including the fingers, before driving, exiting or changing clips.
  _poseBones(rig) {
    return Object.entries(rig.bones)
      .filter(([name]) => /^(Spine|(Left|Right)(Arm|ForeArm|Hand.*|UpLeg|Leg|Foot))$/.test(name))
      .map(([, bone]) => [bone, new THREE.Quaternion()]);
  }

  sampleSeat(clip, progress, seated, blend, elapsed=0) {
    if(this._stride)for(const [bone,q] of this._stride)bone.quaternion.copy(q);
    this._stride=null;
    if (this._armPose) for (const [bone,q] of this._armPose) bone.quaternion.copy(q);
    this._armPose ??= this._poseBones(this.interactionRuntime.rig);
    for (const [key,action] of Object.entries(this._actions)) {
      const weight = key===clip ? 1-blend : key===seated ? blend : 0;
      if (weight) {
        action.enabled = true;
        action.play();
        action.time = key===clip ? progress*action.getClip().duration : elapsed%action.getClip().duration;
      }
      action.setEffectiveWeight(weight);
    }
    this._poseMode = blend===1 ? seated : clip;
    this._mixer.update(0);
    for (const [bone,q] of this._armPose) q.copy(bone.quaternion);
    const w=this.interactionRuntime.weaponSystem;
    if (w) w.gun.visible = w.strap.visible = false;
  }

  getActionDuration(key) {
    return Number(this._actions[key]?.getClip?.().duration) || 0;
  }

  setRestPose() {
    this.interactionRuntime?.weaponSystem?.stow();
    this._forceRestPose = true;
    this._poseMode = 'idle';
    this._pendingWeaponPose = { aiming: false, moving: false };
    this._wasAirborne = false;
    this._prevAirborne = false;
    if (!this._isBuilt || !this._mixer) return;

    // Hard-reset every action once at spawn. This removes any leftover jump
    // anticipation/crouch blend from loading or the previous life.
    for (const [name, action] of Object.entries(this._actions)) {
      action.enabled = true;
      action.reset();
      action.setEffectiveTimeScale(1);
      action.setEffectiveWeight(name === 'idle' ? 1 : 0);
      action.play();
    }
    this._forceRestPose = false;
  }

  dispose() {
    this.interactionRuntime?.stop();
    if (this._mixer) this._mixer.stopAllAction();
    // Character materials are cloned per instance; textures and imported
    // geometry are shared through the npc_core_001 base cache.
    this._model?.traverse((node) => {
      if (!node.material) return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      materials.forEach((material) => material?.dispose?.());
    });
    this.root.removeFromParent();
    this._actions = {};
    this._weaponBones = [];
    this._model = null;
    this._mixer = null;
    this.mesh = null;
    this.skeleton = null;
  }
}

export function buildWeaponProxy() { return new THREE.Group(); }
export { ensureLoaded as ensureFbxLoaded, _baseGroup as _fbxBase };
