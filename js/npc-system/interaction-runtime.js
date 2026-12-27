import { ladderPlan, stairPlan, withApproach } from '../prop-actions.js';
import { planCrossing } from './crossing.js';
import * as THREE from 'three';
import { createModelLoader } from '../asset-budget.js';
import { loadNpcCoreClip, loadNpcCoreInteractionClip, NPC_CORE_ROOT, NPC_CORE_TARGET_HEIGHT } from './core-assets.js';
import {
  NPCRig, PropInstance, planInteraction, WeaponSystem, buildGun,
} from '../../data/models/npc/npc_core_001/npc-interaction/index.js';

import { cloneGunModel } from '../../data/models/npc/npc_core_001/npc-interaction/weapon.js';

let weaponTemplate;
const ROOT = NPC_CORE_ROOT;
const CALIBRATION_ROOT = ROOT + 'calibration/';
const PROP_SOURCES = [
  { match: /wooden_bench[.]glb$/i, calibration: 'wooden_bench.calib.json' },
  { match: /stair[.]glb$/i, calibration: 'stair.calib.json' },
  { match: /hedge[.]glb$/i, calibration: 'hedge.calib.json' },
  { match: /fence[^/]*[.]glb$/i, calibration: 'fence.calib.json' },
];
const WEAPON_URL = ROOT + 'models/low-poly_axl-47.glb';
const WEAPON_CALIBRATION_URL = CALIBRATION_ROOT + 'ak47.calib.json';
const CLIP_CALIBRATION_URL = CALIBRATION_ROOT + 'clip-calibration.json';
const jsonCache = new Map();

function scaleVector(value, ratio) {
  if (!Array.isArray(value) || value.length < 3) return value;
  return [value[0] * ratio.x, value[1] * ratio.y, value[2] * ratio.z];
}
function scaleBounds(bounds, ratio) {
  if (!bounds) return;
  for (const key of ['min', 'max', 'size']) {
    if (Array.isArray(bounds[key])) bounds[key] = scaleVector(bounds[key], ratio);
  }
}
function scaleObstacle(obstacle, ratio) {
  if (!obstacle) return;
  obstacle.topHeight = Number(obstacle.topHeight || 0) * ratio.y;
  if (Number.isFinite(obstacle.base)) obstacle.base *= ratio.y;
  if (Number.isFinite(obstacle.depth)) obstacle.depth *= Math.max(ratio.x, ratio.z);
  if (Number.isFinite(obstacle.length)) obstacle.length *= Math.max(ratio.x, ratio.z);
  scaleBounds(obstacle.bounds, ratio);
  if (Array.isArray(obstacle.topProfileAcrossDepth)) {
    const horizontal = obstacle.depthAxis === 'x' ? ratio.x : ratio.z;
    obstacle.topProfileAcrossDepth = obstacle.topProfileAcrossDepth.map(point =>
      Array.isArray(point) ? [point[0] * horizontal, point[1] * ratio.y] : point);
  }
}
function scaleCalibration(source, ratio) {
  const data = JSON.parse(JSON.stringify(source));
  if (Number.isFinite(data.floorY)) data.floorY *= ratio.y;
  if (Number.isFinite(data.height)) data.height *= ratio.y;
  scaleBounds(data.bounds, ratio);
  if (data.seat) {
    const seat = data.seat;
    if (Number.isFinite(seat.surfaceHeight)) seat.surfaceHeight *= ratio.y;
    if (Number.isFinite(seat.seatTop)) seat.seatTop *= ratio.y;
    if (Number.isFinite(seat.backrestTop)) seat.backrestTop *= ratio.y;
    if (Array.isArray(seat.center)) seat.center = scaleVector(seat.center, ratio);
    if (Number.isFinite(seat.halfWidth)) seat.halfWidth *= ratio.x;
    if (Number.isFinite(seat.halfDepth)) seat.halfDepth *= ratio.z;
    for (const slot of seat.slots || []) {
      if (Number.isFinite(slot.x)) slot.x *= ratio.x;
      if (Number.isFinite(slot.z)) slot.z *= ratio.z;
    }
  }
  for (const flight of data.stairs?.flights || []) {
    if (Number.isFinite(flight.rise)) flight.rise *= ratio.y;
    if (Number.isFinite(flight.run)) flight.run *= Math.max(ratio.x, ratio.z);
    if (Number.isFinite(flight.width)) flight.width *= Math.max(ratio.x, ratio.z);
    for (const tread of flight.treads || []) {
      if (Number.isFinite(tread.y)) tread.y *= ratio.y;
      for (const key of ['center', 'min', 'max']) {
        if (Array.isArray(tread[key])) tread[key] = scaleVector(tread[key], ratio);
      }
    }
  }
  if (data.obstacle) scaleObstacle(data.obstacle, ratio);
  for (const part of data.parts || []) scaleObstacle(part.obstacle, ratio);
  return data;
}
async function getJson(url) {
  if (!jsonCache.has(url)) {
    jsonCache.set(url, fetch(url, { cache: 'force-cache' }).then(response => {
      if (!response.ok) throw new Error('NPC interaction JSON HTTP ' + response.status + ': ' + url);
      return response.json();
    }).catch(error => {
      jsonCache.delete(url);
      throw error;
    }));
  }
  return jsonCache.get(url);
}
function findPropSource(url) {
  return PROP_SOURCES.find(item => item.match.test(String(url || '').split(/[?#]/, 1)[0])) || null;
}

export class NpcInteractionRuntime {
  constructor(instance) {
    this.instance = instance;
    this.rig = null;
    this.clipData = null;
    this.loadedRoles = new Set();
    this.activePlan = null;
    this.elapsed = 0;
    this.loader = null;
    this.weaponSystem = null;
    this.weaponTime = 0;
  }

  async prepare(roles = ['idle', 'sit_idle']) {
    await this.instance.ready;
    if (!this.clipData) this.clipData = await getJson(CLIP_CALIBRATION_URL);
    if (!this.rig) {
      const sourceHeight = this.clipData.rig?.meshMaxY_noHair - this.clipData.rig?.meshMinY;
      this.rig = new NPCRig(this.instance.model, {
        targetHeight: NPC_CORE_TARGET_HEIGHT,
        sourceHeight: Number.isFinite(sourceHeight) && sourceHeight > 0 ? sourceHeight : 1.874,
        root: this.instance.root,
        mixer: this.instance.mixer,
        scaleModel: false,
      });
    }
    const missing = [...new Set(roles)].filter(role => !this.loadedRoles.has(role));
    const loaded = await Promise.all(missing.map(async role => {
      const loader = ['jump_idle', 'obstacle_climb', 'ladder_climb_up'].includes(role) ? loadNpcCoreInteractionClip : loadNpcCoreClip;
      return [role, await loader(role)];
    }));
    for (const [role, clip] of loaded) {
      this.rig.addClip(role, clip, { stripXZ: true, keepY: true });
      if (role === 'ladder_climb_up') {
        // This take starts away from the FBX origin. Preserve the rise,
        // expressing the mount relative to the same pelvis as the idle take.
        const track = clip => clip?.tracks.find(t => /Hips[.]position$/.test(t.name));
        const values = track(this.rig.clips[role])?.values;
        const rest = track(this.rig.clips.idle)?.values;
        if (values && rest) {
          const delta = rest.slice(0,3).map((v,i) => v-values[i]);
          for(let i=0;i<values.length;i++) values[i]+=delta[i%3];
        }
      }
      this.loadedRoles.add(role);
    }
    return this;
  }

  async createPlan(assetRoot, request = {}, npcPosition = this.instance.root.position) {
    if(request.ladder){
      await this.prepare(['walk','idle','ladder_climb_up','obstacle_climb']);
      this.rig.mixer.stopAllAction();
      this.rig._clean=null;
      return withApproach(this.rig, npcPosition.clone(), ladderPlan(this.rig,this.clipData,request));
    }
    if (request.crossing) {
      await this.prepare(['idle','walk','crouch_idle','jump_idle','obstacle_climb']);
      return planCrossing(this.rig, request.crossing);
    }
    if (!assetRoot) return null;
    const source = findPropSource(assetRoot.userData?.npcInteractionAssetUrl);
    if (!source) return null;
    const calibration = await getJson(CALIBRATION_ROOT + source.calibration);
    const sourceScale = Number(calibration.worldScale) || 1;
    const placedScale = assetRoot.getWorldScale(new THREE.Vector3());
    const ratio = {
      x: placedScale.x / sourceScale,
      y: placedScale.y / sourceScale,
      z: placedScale.z / sourceScale,
    };
    if (![ratio.x, ratio.y, ratio.z].every(value => Number.isFinite(value) && value > 0)) return null;
    const calibrated = scaleCalibration(calibration, ratio);
    const position = assetRoot.getWorldPosition(new THREE.Vector3());
    const quaternion = assetRoot.getWorldQuaternion(new THREE.Quaternion());
    const yaw = new THREE.Euler().setFromQuaternion(quaternion, 'YXZ').y;
    const prop = new PropInstance(calibrated, position, yaw);
    const npc = npcPosition?.clone ? npcPosition.clone() : this.instance.root.position.clone();

    const roles = ['idle', 'sit_idle','walk'];
    if (calibrated.type === 'obstacle') roles.push('jump_idle', 'obstacle_climb');
    if (calibrated.type === 'ladder') roles.push('ladder_climb_up');
    await this.prepare(roles);

    this.rig.mixer.stopAllAction();
    this.rig._clean=null;
    if(calibrated.type==='stairs' && request.fullFlight)
      return withApproach(this.rig, npc, stairPlan(this.rig,prop,request));
    const options = { ...request };
    if (calibrated.type === 'obstacle') {
      const toward = prop.position.clone().sub(npc).setY(0);
      if (toward.lengthSq() > 1e-6) toward.normalize();
      options.approach = options.approach || [toward.x, toward.z];
      if (calibrated.parts?.length && !Number.isInteger(options.part)) {
        const localNpc = npc.clone().sub(position).applyQuaternion(quaternion.clone().invert());
        let nearest = 0;
        let nearestDistance = Infinity;
        calibrated.parts.forEach((part, index) => {
          const bounds = part.obstacle?.bounds;
          if (!bounds?.min || !bounds?.max) return;
          const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
          const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
          const distance = Math.hypot(localNpc.x - cx, localNpc.z - cz);
          if (distance < nearestDistance) { nearestDistance = distance; nearest = index; }
        });
        options.part = nearest;
      }
    }
    const result = planInteraction(this.rig, this.clipData, prop, options);
    return result?.evaluate ? result : result?.plan || null;
  }

  start(plan) {
    if (!plan?.evaluate || !Number.isFinite(plan.duration) || plan.duration <= 0) return false;
    this.clearPoseLayers();
    if (this.weaponSystem && this.weaponSystem.state !== 'unarmed') {
      this.weaponSystem.stow();
      this.weaponSystem.t = 0;
      this.weaponSystem.tick(0);
    }
    this.activePlan = plan;
    this.elapsed = plan.manual && plan.down ? plan.duration : 0;
    this.turn = plan.down && !plan.pivot ? 1 : 0;
    plan.evaluate(this.elapsed, this.turn);
    if (this.weaponSystem) {
      this.weaponSystem.rightIK = 0;
      this.weaponSystem.leftIK = 0;
      this.weaponSystem.handBlend = 0;
      this.weaponSystem.apply();
    }
    return true;
  }

  clearPoseLayers() {
    if (!this.rig?.layers) return;
    for (const action of this.rig.layers.values()) {
      action.stop();
      action.enabled = false;
      action.setEffectiveWeight(0);
    }
    this.rig.layers.clear();
  }

  cancelPlan() {
    this.activePlan = null;
    this.clearPoseLayers();
  }

  update(dt, input = 0) {
    const plan = this.activePlan;
    if (!plan) return false;
    const rate = plan.manual ? THREE.MathUtils.clamp(input, -1, 1) : 1;
    if (!rate) return true;
    // A stair reversal turns in place. The ladder clip always faces its rungs.
    const goal = rate < 0 ? 1 : 0;
    if (plan.turnInPlace && this.turn !== goal) {
      this.turn += Math.sign(goal-this.turn) * Math.min(Math.abs(goal-this.turn),dt/.38);
      plan.evaluate(this.elapsed,this.turn);
      return true;
    }
    this.elapsed = THREE.MathUtils.clamp(this.elapsed + rate * Math.max(0,dt),0,plan.duration);
    plan.evaluate(this.elapsed,this.turn);
    if (this.weaponSystem) {
      this.weaponSystem.tick(dt);
      this.weaponSystem.rightIK = 0;
      this.weaponSystem.leftIK = 0;
      this.weaponSystem.handBlend = 0;
      this.weaponSystem.apply();
    }
    if (rate > 0 ? this.elapsed >= plan.duration - 1e-5 : this.elapsed <= 1e-5) {
      this.activePlan = null;
      this.clearPoseLayers();
      return false;
    }
    return true;
  }

  async prepareWeapon() {
    await this.prepare(['idle', 'rifle_aim_idle']);
    if (this.weaponSystem) return this.weaponSystem;
    weaponTemplate ??= createModelLoader().loadAsync(WEAPON_URL).catch(error => {
      weaponTemplate = null;
      throw error;
    });
    const [gltf, calibration] = await Promise.all([
      weaponTemplate,
      getJson(WEAPON_CALIBRATION_URL),
    ]);
    this.weaponSystem ??= new WeaponSystem(this.rig, buildGun(cloneGunModel(gltf.scene), calibration), calibration);
    this.weaponSystem.buildWidth=this.instance.buildWidth || 1;
    return this.weaponSystem;
  }

  updateWeapon(dt, { sampleBase = true } = {}) {
    if (!this.weaponSystem || this.activePlan) return;
    this.weaponSystem.tick(dt);
    if (sampleBase) {
      const roles = this.weaponSystem.roles();
      const role = this.weaponSystem.reloading && roles.reload ? roles.reload : roles.idle;
      const clip = this.rig.clips[role];
      if (!clip) return;
      this.weaponTime = (this.weaponTime + Math.max(0, dt)) % Math.max(clip.duration, 0.001);
      this.rig.samplePose([{ role, time: this.weaponTime, weight: 1 }]);
    }
    this.weaponSystem.apply();
  }

  stop() {
    this.cancelPlan();
    const strap = this.weaponSystem?.strap;
    strap?.removeFromParent();
    strap?.geometry.dispose();
    strap?.material.dispose();
    this.weaponSystem?.gun?.removeFromParent();
    this.weaponSystem = null;
  }
}
