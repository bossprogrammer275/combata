// NPCRig: shared Mixamo skeleton wrapper. Feet-origin root group + scaled model, bone lookup, clip prep (root-motion extraction), pose layers, IK helpers.
import * as THREE from 'three';
import { solveTwoBone, LIMBS, setWorldQuaternion } from './ik.js';

export const NPC_HEIGHT = 1.74;          // matches the runtime rigPolicy in manifest.json
export const SOURCE_HEIGHT = 1.874;      // measured: skinned body mesh, no hair (tools/analyze-clips.mjs -> rig.meshMaxY_noHair - meshMinY)
const norm = n => n.replace(/^mixamorig:?/, '');

export class NPCRig {
  /** @param model FBXLoader result of Idle.fbx (skinned meshes + skeleton). */
  constructor(model, { targetHeight = NPC_HEIGHT, sourceHeight = SOURCE_HEIGHT, root = null, mixer = null, scaleModel = true } = {}) {
    this.k = targetHeight / sourceHeight;
    this.root = root || new THREE.Group();
    if (!root) this.root.name = 'npc_root_feet';
    this.model = model;
    if (model.parent !== this.root) this.root.add(model);
    if (scaleModel) model.scale.setScalar(this.k);
    this.mixer = mixer || new THREE.AnimationMixer(model);
    this.bones = {}; model.traverse(o => { if (o.isBone && /^mixamorig/.test(o.name)) this.bones[norm(o.name)] ??= o; });
    this.skinned = []; model.traverse(o => { if (o.isSkinnedMesh) this.skinned.push(o); });
    this.clips = {};        // role -> prepared clip
    this.layers = new Map();// clip.uuid -> action
  }
  bone(n) { return this.bones[n]; }
  pos(n, v = new THREE.Vector3()) { return this.bones[n].getWorldPosition(v); }
  quat(n, q = new THREE.Quaternion()) { return this.bones[n].getWorldQuaternion(q); }
  /** Centre of the palm (mean of wrist and finger bases), what a grip/rung actually touches. */
  palm(side, v = new THREE.Vector3()) { const c = new THREE.Vector3(); ['Index1','Middle1','Ring1','Pinky1'].forEach(f => c.add(this.pos(side + 'Hand' + f))); return v.copy(c.multiplyScalar(.25).add(this.pos(side + 'Hand')).multiplyScalar(.5)); }
  update() { this.root.updateMatrixWorld(true); }

  /**
   * Prepare a clip: strips Hips x/z translation (the controller/interaction owns world motion) and records the removed path as `rootMotion`
   * (metres, already scaled by k, relative to frame 0, in the clip's own facing). Hips Y is kept unless keepY=false.
   */
  addClip(role, clip, { stripXZ = true, keepY = true } = {}) {
    const c = clip.clone(); c.name = role; const hipsTrack = c.tracks.find(t => /Hips\.position$/.test(t.name));
    const rm = { times: [], values: [] };
    if (hipsTrack) {
      const v = hipsTrack.values; const x0 = v[0], y0 = v[1], z0 = v[2];
      for (let i = 0; i < hipsTrack.times.length; i++) {
        rm.times.push(hipsTrack.times[i]); rm.values.push((v[i*3]-x0)*this.k, (v[i*3+1]-y0)*this.k, (v[i*3+2]-z0)*this.k);
        if (stripXZ) { v[i*3] = x0; v[i*3+2] = z0; } if (!keepY) v[i*3+1] = y0;
      }
    }
    c.rootMotion = rm; this.clips[role] = c; return c;
  }
  rootMotionAt(role, t, out = new THREE.Vector3()) {
    const rm = this.clips[role].rootMotion; if (!rm.times.length) return out.set(0,0,0);
    const T = rm.times; t = Math.min(Math.max(t, T[0]), T[T.length-1]); let i = 0; while (i < T.length-2 && T[i+1] < t) i++;
    const f = T[i+1] === T[i] ? 0 : (t - T[i]) / (T[i+1] - T[i]); const a = i*3, b = (i+1)*3, v = rm.values;
    return out.set(v[a]+(v[b]-v[a])*f, v[a+1]+(v[b+1]-v[a+1])*f, v[a+2]+(v[b+2]-v[a+2])*f);
  }
  /** Deterministic pose: blend of [{role,time,weight}] sampled exactly (used by interactions, tests and the lab). */
  samplePose(layers) {
    // three.js only writes a bone when its animated value CHANGED since the last update, so IK / pelvis offsets applied last frame would survive.
    // Undo them first by restoring the clean animated pose captured right after the previous mixer update.
    if (this._clean) for (let i = 0; i < this._boneList.length; i++) { const b = this._boneList[i], c = this._clean[i]; b.position.copy(c.p); b.quaternion.copy(c.q); }
    for (const a of this.layers.values()) { a.enabled = false; }
    for (const L of layers) {
      const clip = this.clips[L.role]; let a = this.layers.get(clip.uuid);
      if (!a) { a = this.mixer.clipAction(clip); a.paused = true; this.layers.set(clip.uuid, a); }
      a.enabled = true; a.play(); a.paused = true; a.time = Math.min(Math.max(L.time, 0), clip.duration); a.setEffectiveWeight(L.weight ?? 1);
    }
    this.mixer.update(0);
    if (!this._boneList) this._boneList = [...new Set(Object.values(this.bones))];
    this._clean = this._boneList.map(b => ({ p: b.position.clone(), q: b.quaternion.clone() }));
    this.root.updateMatrixWorld(true);
  }
  /** Move the whole body so the Hips bone is displaced by a world-space delta (used for seat height / stair pelvis drop). */
  offsetHips(delta) { const h = this.bones.Hips; const w = h.getWorldPosition(new THREE.Vector3()).add(delta); h.position.copy(h.parent.worldToLocal(w)); h.updateMatrixWorld(true); }
  /** IK a limb end (LeftHand/RightHand/LeftFoot/RightFoot) onto a world point. */
  ik(end, target, opts = {}) {
    const [u, l, e] = LIMBS[end].map(n => this.bones[n]);
    const fb = end.endsWith('Foot') ? new THREE.Vector3(0,0,1).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion())) : new THREE.Vector3(0,0,-1).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion()));
    return solveTwoBone(u, l, e, target, { fallbackBend: fb, ...opts });
  }
  // Aim the forearm along the palm before setting the wrist. Transfer
  // pronation to the forearm around its own axis, preserving both the
  // wrist position and the full calibrated hand transform.
  grasp(side, target, orientation, weight, pole = null, elbowBias = .4) {
    const name = side + 'Hand';
    const gripDirection = this.palm(side).sub(this.pos(name)).normalize()
      .applyQuaternion(this.quat(name).invert()).applyQuaternion(orientation);
    this.ik(name, target, { gripDirection, weight, pole, elbowBias });
    this.setWorldQuaternion(name, orientation, weight);
    this.spreadTwist(side);
  }
  spreadTwist(side) {
    const hand = this.bone(side + 'Hand');
    const axis = hand.position.clone().normalize();
    const q = hand.quaternion;
    const projection = axis.x * q.x + axis.y * q.y + axis.z * q.z;
    const roll = 2 * Math.atan2(projection * Math.sign(q.w), Math.abs(q.w));
    const twist = new THREE.Quaternion().setFromAxisAngle(axis, THREE.MathUtils.clamp(roll * .78, -1.42, 1.42));
    hand.parent.quaternion.multiply(twist);
    q.premultiply(twist.invert());
    hand.parent.updateMatrixWorld(true);
  }
  /** IK so the PALM CENTRE (not the wrist bone) reaches `palmTarget`. The wrist->palm vector rotates with the forearm, so it is re-measured over a few passes. */
  ikPalm(side, palmTarget, { weight = 1, ...opts } = {}) {
    const names = [side + 'Arm', side + 'ForeArm', side + 'Hand']; const q0 = names.map(n => this.bones[n].quaternion.clone());
    const hand = this.bones[side + 'Hand']; let r;
    for (let i = 0; i < 5; i++) {
      const off = this.palm(side).sub(hand.getWorldPosition(new THREE.Vector3()));
      const wrist = hand.getWorldPosition(new THREE.Vector3()).add(palmTarget).sub(this.palm(side));   // wrist that would put the palm on target with the CURRENT hand orientation
      r = this.ik(side + 'Hand', wrist, opts);
    }
    r.palmError = this.palm(side).distanceTo(palmTarget);
    if (weight < 1) { names.forEach((n, i) => this.bones[n].quaternion.slerpQuaternions(q0[i], this.bones[n].quaternion.clone(), weight)); this.bones[names[0]].updateMatrixWorld(true); }
    if (weight > 0) this.spreadTwist(side);
    return r;
  }
  setWorldQuaternion(boneName, q, w = 1) { setWorldQuaternion(this.bones[boneName], q, w); }
  /** Skin-evaluated body/shoe vertices (world) passing `filter(v)`; step>1 subsamples. */
  meshPoints(filter, step = 2) { const v = new THREE.Vector3(), out = []; for (const s of this.skinned) { if (!['baseobj', 'male_casualsuit01obj', 'shoes01obj'].includes(s.name)) continue; s.skeleton.update(); const p = s.geometry.attributes.position; for (let i = 0; i < p.count; i += step) { s.getVertexPosition(i, v); v.applyMatrix4(s.matrixWorld); if (!filter || filter(v)) out.push(v.clone()); } } return out; }
  /** Lowest point of the body mesh (m, world) - used to keep soles on a surface. */
  soleHeight() { const v = new THREE.Vector3(); let m = 1e9; for (const s of this.skinned) { if (!['baseobj','shoes01obj'].includes(s.name)) continue; s.skeleton.update(); const p = s.geometry.attributes.position; for (let i = 0; i < p.count; i += 2) { s.getVertexPosition(i, v); v.applyMatrix4(s.matrixWorld); if (v.y < m) m = v.y; } } return m; }
}
