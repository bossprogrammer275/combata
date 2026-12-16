// Weapon system: gun <-> no gun. Back-sling socket, right-hand grip socket, left palm IK onto the foregrip, and the equip / unequip state machine.
// No draw/holster clip exists in npc_core_001, so the transition is built from the clips that do exist (Idle <-> Rifle Aiming Idle crossfade)
// plus IK: the right palm travels between the sling grip and the aim pose, the gun hands over from sling to hand, then the left palm closes on the foregrip.
import * as THREE from 'three';
import { LOCO, smoothstep as ss } from './profile.js';

const _p = new THREE.Vector3(), _q = new THREE.Quaternion();
const lerpV = (a, b, t) => a.clone().lerp(b, t);

/** Wrap a loaded gun GLB scene so that its local frame is the canonical gun frame (origin = grip palm point, +Z muzzle, +Y up, metres). */
export function buildGun(gltfScene, calib) {
  const g = new THREE.Group(); g.name = 'weapon_' + calib.id;
  const [L, U, F] = [calib.model.leftDirModel, calib.model.upDirModel, calib.model.muzzleDirModel];
  const R = new THREE.Matrix4().set(L[0],L[1],L[2],0, U[0],U[1],U[2],0, F[0],F[1],F[2],0, 0,0,0,1);
  const s = calib.model.scale, grip = new THREE.Vector3(...calib.model.gripPointModelSpace);
  gltfScene.matrixAutoUpdate = false;
  gltfScene.matrix.copy(new THREE.Matrix4().makeScale(s, s, s).multiply(R).multiply(new THREE.Matrix4().makeTranslation(-grip.x, -grip.y, -grip.z)));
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
    rig.root.add(gun);
    this.state = 'unarmed'; this.t = 0; this.armedBlend = 0; this.rightIK = 0; this.leftIK = 0; this.handBlend = 0; this.handTarget = null; this.lowReady = false;
    this.reloading = false; this.recoil = 0; this.onChange = null; this.stance = 'stand';
    this.hand = { p: new THREE.Vector3(...calib.handheld.posBoneFrameM), q: new THREE.Quaternion(...calib.handheld.quatBoneFrame), bone: calib.handheld.bone };
    this.sling = { p: new THREE.Vector3(...calib.sling.posBoneFrameM), q: new THREE.Quaternion(...calib.sling.quatBoneFrame), bone: calib.sling.bone };
    this._placeGun(0, true);
  }
  get armed() { return this.state === 'armed'; }
  get busy() { return this.state === 'equipping' || this.state === 'unequipping'; }
  /** Role table for the current state (what the controller should play as the base pose). */
  roles() { return this.armedBlend > 0.5 || this.state === 'armed' ? LOCO.armed : LOCO.unarmed; }

  equip()   { if (this.state === 'unarmed')  { this._set('equipping');   this.t = 0; return true; } return false; }
  unequip() { if (this.state === 'armed' && !this.reloading) { this._set('unequipping'); this.t = 0; return true; } return false; }
  toggle()  { return this.state === 'unarmed' ? this.equip() : this.unequip(); }
  fire()    { if (this.state === 'armed') this.recoil = 1; }
  _set(s)   { this.state = s; if (this.onChange) this.onChange(s); }

  /** 1) advance the state machine; the controller then reads armedBlend / roles() to build the base pose layers */
  tick(dt) {
    if (this.state === 'equipping') { this.t += dt; if (this.t >= this.T.equip) { this.t = this.T.equip; this._set('armed'); } }
    else if (this.state === 'unequipping') { this.t += dt; if (this.t >= this.T.unequip) { this.t = this.T.unequip; this._set('unarmed'); } }
    this.recoil = Math.max(0, this.recoil - dt / 0.14);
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
  slingPose() { return this._mount(this.sling); }
  handPose()  { return this._mount(this.hand); }
  _placeGun(blend, force) {
    const a = this.slingPose(), b = this.handPose();
    const p = lerpV(a.p, b.p, blend), q = a.q.clone().slerp(b.q, blend);
    if (this.recoil > 0 && blend > 0.99) { const k = this.recoil * this.recoil; p.addScaledVector(new THREE.Vector3(0, 0, -0.03 * k).applyQuaternion(q), 1); q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.035 * k)); }
    const W = new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1));
    this.rig.root.updateWorldMatrix(true, false);
    this.gun.matrix.copy(new THREE.Matrix4().copy(this.rig.root.matrixWorld).invert().multiply(W)); this.gun.matrixWorldNeedsUpdate = true; this.gun.updateMatrixWorld(true);
    this.gunWorld = W; return W;
  }
  /** 2) after the base pose has been sampled: drive the hands with IK and place the gun. */
  apply() {
    const rig = this.rig; rig.update();
    const sling = this.slingPose(), clipPalm = rig.palm('Right');
    if (this.rightIK > 1e-4) {
      let target;
      if (this.state === 'equipping') target = lerpV(sling.p, clipPalm, this.handPath).add(new THREE.Vector3(0, 0.05 * Math.sin(Math.PI * this.handPath), 0));
      else if (this.state === 'unequipping') { const toSling = lerpV(clipPalm, sling.p, this.handPath); target = this.t < 0.72 ? toSling.add(new THREE.Vector3(0, 0.05 * Math.sin(Math.PI * this.handPath), 0)) : lerpV(sling.p, clipPalm, this.returnPath); }
      else target = clipPalm;
      rig.ikPalm('Right', target, { weight: this.rightIK });
    }
    const W = this._placeGun(this.handBlend);
    if (this.leftIK > 1e-4) { const fore = this.anchors.foregripPalm.clone().applyMatrix4(W); rig.ikPalm('Left', fore, { weight: this.leftIK }); }
    rig.update();
    return W;
  }
  /** world position of an anchor on the gun right now (muzzle, rearSight, ...) - for aiming, tracers, muzzle flash */
  anchorWorld(name) { return this.anchors[name].clone().applyMatrix4(this.gunWorld); }
}
