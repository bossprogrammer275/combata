// A Plan is a deterministic, time-addressable interaction: evaluate(t) poses the rig exactly (root placement, base-clip blend, pelvis offset, IK pins).
// The same Plan drives gameplay (advance t by dt), the calibration lab (scrub t) and the headless tests (sample t) - so what is tested is what runs.
import * as THREE from 'three';
export const ss = x => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };
export const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
export const fade = (t, t0, t1, fin = 0.12, fout = 0.12) => ss((t - t0) / Math.max(1e-6, fin)) * ss((t1 - t) / Math.max(1e-6, fout));
export const yawOf = (fx, fz) => Math.atan2(fx, fz);
export const rotY = (v, yaw) => { const c = Math.cos(yaw), s = Math.sin(yaw); return new THREE.Vector3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c); };

export class Plan {
  /**
   * @param {object} o  duration (s, Infinity for holds) | layers(t)->[{role,time,weight}] | root(t)->{pos:Vector3,yaw} | hips(t)->Vector3|null
   *                    pins: [{kind:'palm'|'bone', limb:'LeftFoot'.., side:'Left'.., weight(t), target(t)->Vector3, orient?(t)->Quaternion}]  | post(t)  optional hook
   */
  constructor(rig, o) { this.rig = rig; Object.assign(this, { name: 'plan', pins: [], hips: null }, o); }
  evaluate(t) {
    const rig = this.rig; t = Math.min(Math.max(t, 0), this.duration);
    const r = this.root(t); rig.root.position.copy(r.pos); rig.root.rotation.set(0, r.yaw, 0); rig.root.updateMatrixWorld(true);
    rig.samplePose(this.layers(t));
    const h = this.hips && this.hips(t); if (h) rig.offsetHips(h);
    for (const phase of ['bone', 'palm']) for (const p of this.pins) {            // feet first, then hands
      if (p.kind !== phase) continue; const w = p.weight(t); if (w <= 1e-4) continue; const target = p.target(t);
      if (p.kind === 'palm') rig.ikPalm(p.side, target, { weight: w });
      else { rig.ik(p.limb, target, { weight: w }); if (p.orient) rig.setWorldQuaternion(p.limb, p.orient(t), w); }
    }
    if (this.post) this.post(t); rig.update(); return this;
  }
}
