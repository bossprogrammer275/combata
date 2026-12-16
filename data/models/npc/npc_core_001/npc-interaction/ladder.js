// Ladders: Climbing Ladder.fbx loop + rung pinning. The clip's hold windows are found numerically from the scaled rig (limb world speed), each hold is snapped
// to the nearest real rung, and the vertical speed is rescaled so one clip cycle rises exactly two rung spacings. Down = the same plan played backwards.
import * as THREE from 'three';
import { Plan, ss, fade, rotY, yawOf, lerp } from './plan.js';

const HOLD_SPEED = 0.30;       // m/s: a limb moving slower than this in the world is "holding a rung" (hold drift in the clip is ~0.13 m/s)
const toDeg = r => r * 180 / Math.PI;

/**
 * @param ladder {center:Vector3 (middle of the rung axis, at floor level), face:[x,z] unit (from the climber towards the ladder), spacing, rungHeights:[y...], width, rungRadius}
 */
export function planLadder(rig, clipData, ladder, { cycles = 3, startRung = 1 } = {}) {
  const ROLE = 'ladder_climb_up'; const clip = rig.clips[ROLE], T = clip.duration; const cd = clipData.clips['Climbing Ladder'];
  const clipYaw = THREE.MathUtils.degToRad(cd.facingYawDeg);                         // the clip's own facing (it faces -Z)
  const yaw = yawOf(ladder.face[0], ladder.face[1]) - clipYaw;
  const S = ladder.spacing, r0 = ladder.rungHeights[0];
  const rm = tau => rig.rootMotionAt(ROLE, tau);                                      // hips path relative to frame 0 (metres, scaled)
  const rise = rm(T).y, sY = (2 * S) / rise;                                          // vertical stretch so one clip cycle = 2 rungs
  const limbs = [['LeftHand', 'palm', 'Left', 0.30], ['RightHand', 'palm', 'Right', 0.30], ['LeftFoot', 'bone', null, 0.60], ['RightFoot', 'bone', null, 0.60]];
  const cyc = t => Math.floor(t / T + 1e-9);
  const root0 = t => new THREE.Vector3(0, sY * cyc(t) * rise + (sY - 1) * rm(t - cyc(t) * T).y, 0);
  // ---- pass 1: unpinned world motion over 3 cycles; find hold windows from limb speed ----
  const dt = 1 / 120, N = Math.round(3 * T / dt); const traj = limbs.map(() => []);
  for (let i = 0; i <= N; i++) { const t = i * dt; rig.root.position.copy(root0(t)); rig.root.rotation.set(0, yaw, 0); rig.root.updateMatrixWorld(true); rig.samplePose([{ role: ROLE, time: t - cyc(t) * T }]);
    limbs.forEach(([n, k, side], j) => traj[j].push((k === 'palm' ? rig.palm(side) : rig.pos(n)).clone())); }
  const tmpl = limbs.map((l, j) => { const out = []; let s = null; const close = i => { const a = s * dt, b = i * dt; if (b - a > 0.08 && a >= T - 1e-3 && a < 2 * T - 1e-3) { const mid = traj[j][Math.round((a + b) / 2 / dt)].clone(); out.push({ t0: a - T, t1: b - T, p: mid.sub(new THREE.Vector3(0, sY * rise, 0)) }); } s = null; };
    for (let i = 1; i <= N; i++) { const sp = traj[j][i].distanceTo(traj[j][i - 1]) / dt; if (sp < l[3]) { if (s === null) s = i - 1; } else if (s !== null) close(i - 1); } if (s !== null) close(N); return out; });
  if (tmpl.some(w => !w.length)) throw new Error('ladder clip: could not find a hold for ' + limbs.filter((l, j) => !tmpl[j].length).map(l => l[0]).join(', '));
  // ---- anchor: lowest foot hold of cycle 0 sits on rung `startRung`; hand plane onto the rung axis ----
  const lowestFoot = Math.min(...[2, 3].flatMap(j => tmpl[j].map(h => h.p.y)));
  const baseY = (r0 + startRung * S) - lowestFoot - 0.0932;                           // soles on the rung (ankle sits 0.093 above the sole)
  const handPts = [0, 1].flatMap(j => tmpl[j].map(h => h.p)); const hm = handPts.reduce((m, p) => m.add(p), new THREE.Vector3()).multiplyScalar(1 / handPts.length);
  const C = ladder.center; const rootXZ = new THREE.Vector3(C.x - hm.x, 0, C.z - hm.z);
  const rootAt = t => ({ pos: root0(t).add(new THREE.Vector3(rootXZ.x, baseY, rootXZ.z)), yaw });
  // ---- pass 2: pins ----
  const total = cycles * T; const pins = [], corrections = [];
  limbs.forEach(([name, kind, side], j) => {
    for (let c = -1; c <= cycles + 1; c++) for (const h of tmpl[j]) {
      const a = h.t0 + c * T, b = h.t1 + c * T; if (b < -0.05 || a > total + 0.05) continue;
      const wp = h.p.clone().add(new THREE.Vector3(rootXZ.x, baseY + sY * c * rise, rootXZ.z));      // where the unpinned limb sits for this hold
      const idx = Math.round((wp.y - (kind === 'palm' ? 0 : 0.0932 + ladder.rungRadius) - r0) / S); const tgtY = r0 + idx * S + (kind === 'palm' ? 0 : 0.0932 + ladder.rungRadius);
      const target = new THREE.Vector3(wp.x, tgtY, kind === 'palm' ? C.z : wp.z);                 // hands wrap the rung axis; feet keep the clip's depth
      corrections.push({ limb: name, cycle: c, idx, dy: +(target.y - wp.y).toFixed(4), dz: +(target.z - wp.z).toFixed(4) });
      pins.push({ kind, limb: name, side, weight: t => fade(t, a, b, 0.06, 0.06), target: () => target, tMid: (a + b) / 2 });
    }
  });
  const plan = new Plan(rig, { name: 'ladder', duration: total, layers: t => [{ role: ROLE, time: t - cyc(t) * T, weight: 1 }], root: rootAt, pins });
  plan.info = { T, sY, rise, yaw, windows: tmpl.map((h, j) => ({ limb: limbs[j][0], holds: h.map(x => [+x.t0.toFixed(3), +x.t1.toFixed(3)]) })), baseY, corrections, rootXZ, startRung };
  return plan;
}
/** play any plan backwards (ladder down, stand-up from sit, climb down...) */
export function reversePlan(plan) { const r = Object.create(plan); r.evaluate = t => plan.evaluate(plan.duration - t); r.name = plan.name + '_reversed'; return r; }
