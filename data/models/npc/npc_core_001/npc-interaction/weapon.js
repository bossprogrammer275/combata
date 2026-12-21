// Weapon system: gun <-> no gun. Back-sling socket, right-hand grip socket, left palm IK onto the foregrip, and the equip / unequip state machine.
// No draw/holster clip exists in npc_core_001, so the transition is built from the clips that do exist (Idle <-> Rifle Aiming Idle crossfade)
// plus IK: the right palm travels between the sling grip and the aim pose, the gun hands over from sling to hand, then the left palm closes on the foregrip.
import * as THREE from 'three';
import { createSling } from './sling.js';
import { LOCO, smoothstep as ss } from './profile.js';

// Object3D.clone keeps a SkinnedMesh bound to the original bones. Each
// camera or character needs independent bones, even when sharing geometry.
export function cloneGunModel(source) {
  const copy = source.clone(true);
  const nodes = new Map();
  function pair(a, b) {
    nodes.set(a, b);
    a.children.forEach((child, i) => pair(child, b.children[i]));
  }
  pair(source, copy);
  for (const [original, mesh] of nodes) {
    if (!mesh.isSkinnedMesh) continue;
    const skeleton = original.skeleton.clone();
    skeleton.bones = original.skeleton.bones.map(b => nodes.get(b));
    mesh.bind(skeleton, original.bindMatrix);
  }
  return copy;
}
const lerpV = (a, b, t) => a.clone().lerp(b, t);

/** Wrap a loaded gun GLB scene so that its local frame is the canonical gun frame (origin = grip palm point, +Z muzzle, +Y up, metres). */
export function buildGun(gltfScene, calib) {
  const g = new THREE.Group(); g.name = 'weapon_' + calib.id;
  const [L, U, F] = [calib.model.leftDirModel, calib.model.upDirModel, calib.model.muzzleDirModel];
  const R = new THREE.Matrix4().set(L[0],L[1],L[2],0, U[0],U[1],U[2],0, F[0],F[1],F[2],0, 0,0,0,1);
  const s = calib.model.scale, grip = new THREE.Vector3(...calib.model.gripPointModelSpace);
  // The calibrator projects vertices onto L/U/F BEFORE measuring the grip.
  // Subtract in that frame, then scale. Re-rotating the grip offsets the
  // rendered mesh even when both virtual palm anchors report zero error.
  gltfScene.matrixAutoUpdate = false;
  gltfScene.matrix.copy(new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-grip.x, -grip.y, -grip.z)).multiply(R));
  gltfScene.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
  g.add(gltfScene); g.matrixAutoUpdate = false;
  g.userData.anchors = Object.fromEntries(Object.entries(calib.anchors).map(([k, v]) => [k, new THREE.Vector3(...v)]));
  return g;
}

export class WeaponSystem {
  /**
   * @param rig NPCRig   @param gun Group from buildGun()   @param calib ak47.calib.json   @param timeline optional overrides (seconds)
   */
  constructor(rig, gun, calib, timeline = {}) {
    this.rig = rig; this.gun = gun; this.calib = calib; this.anchors = gun.userData.anchors;
    this.T = { equip: 0.95, unequip: 1.0, ...timeline };
    this.strap = createSling();
    rig.root.add(gun, this.strap);
    this.state = 'unarmed'; this.t = 0; this.armedBlend = 0; this.rightIK = 0; this.leftIK = 0; this.handBlend = 0; this.handTarget = null; this.lowReady = false;
    this.reloading = false; this.recoil = 0; this.onChange = null; this.stance = 'stand';
    this.hand = { p: new THREE.Vector3(...calib.handheld.posBoneFrameM), q: new THREE.Quaternion(...calib.handheld.quatBoneFrame), bone: calib.handheld.bone };
    this.sling = { p: new THREE.Vector3(...calib.sling.posBoneFrameM), q: new THREE.Quaternion(...calib.sling.quatBoneFrame), bone: calib.sling.bone };
    this.aim = 1;
    this.pitch = this.aimYaw = 0;
    this._placeGun(this.slingPose());
  }
  get armed() { return this.state === 'armed'; }
  get busy() { return this.state === 'equipping' || this.state === 'unequipping'; }
  /** Role table for the current state (what the controller should play as the base pose). */
  roles() { return this.armedBlend > 0.5 || this.state === 'armed' ? LOCO.armed : LOCO.unarmed; }

  equip()   { if (this.state === 'unarmed')  { this._set('equipping');   this.t = 0; return true; } return false; }
  unequip() { if (this.state === 'armed' && !this.reloading) { this._set('unequipping'); this.t = 0; return true; } return false; }
  toggle()  { return this.state === 'unarmed' ? this.equip() : this.unequip(); }
  stow() {
    this._set('unarmed');
    this.reloading = false;
    this.t = this.recoil = 0;
    this.tick(0);
  }
  fire() { if (this.armed && !this.reloading) this.recoil = Math.min(1.35, this.recoil + 1); }
  _set(s)   { this.state = s; if (this.onChange) this.onChange(s); }

  /** 1) advance the state machine; the controller then reads armedBlend / roles() to build the base pose layers */
  tick(dt) {
    if (this.state === 'equipping') { this.t += dt; if (this.t >= this.T.equip) { this.t = this.T.equip; this._set('armed'); } }
    else if (this.state === 'unequipping') { this.t += dt; if (this.t >= this.T.unequip) { this.t = this.T.unequip; this._set('unarmed'); } }
    this.recoil *= Math.exp(-dt * 14);
    const t = this.t;
    if (this.state === 'unarmed') { this.armedBlend = 0; this.rightIK = 0; this.leftIK = 0; this.handBlend = 0; }
    else if (this.state === 'armed') { this.armedBlend = 1; this.rightIK = 0; this.leftIK = this.reloading ? 0 : 1; this.handBlend = 1; }
    else if (this.state === 'equipping') {
      this.armedBlend = ss((t - 0.30) / 0.60);
      this.rightIK = t < 0.80 ? ss(t / 0.30) : 1 - ss((t - 0.80) / 0.15);
      this.handBlend = ss((t - 0.28) / 0.22);            // gun hands over from sling to palm
      this.leftIK = ss((t - 0.55) / 0.30);
      this.handPath = ss((t - 0.30) / 0.60);              // 0 = palm at sling grip, 1 = palm at its animated aim position
    } else {
      this.armedBlend = 1 - ss(t / 0.55);
      this.rightIK = t < 0.72 ? ss(t / 0.15) : 1 - ss((t - 0.72) / 0.28);
      this.handBlend = 1 - ss((t - 0.50) / 0.22);        // gun returns to the sling once the palm is there
      this.leftIK = 1 - ss(t / 0.25);
      this.handPath = ss(t / 0.55);                       // 0 = animated palm, 1 = palm at sling grip
      this.returnPath = ss((t - 0.72) / 0.28);            // palm eases back to its idle position
    }
    return this;
  }

  _mount(m) { const bp = this.rig.pos(m.bone, new THREE.Vector3()), bq = this.rig.quat(m.bone, new THREE.Quaternion());
    return { p: bp.add(m.p.clone().applyQuaternion(bq)), q: bq.multiply(m.q) }; }
  slingPose() {
    const mount = this._mount(this.sling);
    const back = new THREE.Vector3(0,0,-.012 - ((this.buildWidth || 1) - 1)*.18);
    mount.p.add(back.applyQuaternion(this.rig.quat(this.sling.bone)));
    return mount;
  }
  handPose()  { return this._mount(this.hand); }
  _placeGun({ p, q }) {
    const W = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
    this.rig.root.updateWorldMatrix(true, false);
    this.gun.matrix.copy(this.rig.root.matrixWorld).invert().multiply(W);
    this.gun.matrixWorldNeedsUpdate = true;
    this.gun.updateMatrixWorld(true);
    this.gunWorld = W;
    this.strap.fit(this, this.rig.pos(this.sling.bone), this.rig.quat(this.sling.bone));
    return W;
  }

  // Rotate around the butt pad so the stock stays at the shoulder. A
  // reload uses the wrist rotation from the authored take instead.
  readyPose() {
    const rig = this.rig;
    const pose = this.handPose();
    // A palm centre is inside the hand. Offset it from the grip axis
    // so knuckles wrap around the side and the index reaches the trigger.
    pose.p.copy(rig.palm('Right')).sub(this.anchors.grip.clone().applyQuaternion(pose.q));
    if (this.reloading) return pose;
    const aim = ss(this.aim);
    const pitch = THREE.MathUtils.clamp(this.pitch, -1.1, 1.1) * aim;
    const yaw = THREE.MathUtils.clamp(this.aimYaw, -0.8, 0.8) * aim;
    const frame = rig.root.getWorldQuaternion(new THREE.Quaternion());
    const level = frame.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0), yaw));
    const pivot = pose.p.clone().add(this.anchors.buttPad.clone().applyQuaternion(level));
    const lift = pitch - (1 - aim) * 0.34 + this.recoil * 0.048;
    pose.q.copy(level).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0), -lift));
    pose.p.copy(pivot).sub(this.anchors.buttPad.clone().applyQuaternion(pose.q));
    pose.p.add(new THREE.Vector3(0, 0, -0.023 * this.recoil).applyQuaternion(pose.q));
    return pose;
  }

  apply() {
    const rig = this.rig;
    rig.update();
    const sling = this.slingPose();
    if (this.state === 'unarmed') return this._placeGun(sling);
    const ready = this.readyPose();
    const travel = this.busy ? (this.state === 'equipping' ? this.handPath : 1 - this.handPath) : 1;
    const p = lerpV(sling.p, ready.p, travel);
    const q = sling.q.clone().slerp(ready.q, travel);
    // Sweep around the outside of the right elbow, in character space.
    if (this.busy) {
      const arc = new THREE.Vector3(-0.36, 0.105, 0).applyQuaternion(rig.root.quaternion);
      p.addScaledVector(arc, Math.sin(Math.PI * travel));
    }
    const W = this._placeGun({ p, q });
    const weight = this.busy ? Math.max(this.rightIK, this.handBlend) : 1;
    if (weight > 0 && !this.reloading) {
      // Preserve the grip orientation as the elbow bends.
      const wristQ = q.clone().multiply(this.hand.q.clone().invert());
      const delta = rig.palm('Right').sub(rig.pos('RightHand'))
        .applyQuaternion(rig.quat('RightHand').invert()).applyQuaternion(wristQ);
      rig.ik('RightHand', this.anchorWorld('grip').sub(delta), { weight });
      rig.setWorldQuaternion('RightHand', wristQ, weight);
    }
    if (this.leftIK > 0) {
      const target = this.anchorWorld('foregripPalm');
      const result = rig.ikPalm('Left', target, { weight: this.leftIK });
      // At the limit of arm extension, move the support hand along the
      // rail instead of stretching bones or leaving a gap under the rifle.
      if (this.leftIK === 1 && result.palmError > .005) {
        const along = new THREE.Vector3(0,0,1).applyQuaternion(q);
        const slide = THREE.MathUtils.clamp(rig.palm('Left').sub(target).dot(along), -.065, .055);
        rig.ikPalm('Left', target.addScaledVector(along, slide));
      }
    }
    return W;
  }
  /** world position of an anchor on the gun right now (muzzle, rearSight, ...) - for aiming, tracers, muzzle flash */
  anchorWorld(name) { return this.anchors[name].clone().applyMatrix4(this.gunWorld); }
}
