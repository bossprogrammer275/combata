// Sitting: sit-down / seated / stand-up on any calibrated seat. No sit transition clip exists in npc_core_001, so the transition is a blend of Idle <-> Sitting Idle
// with the root sliding back, the pelvis lifted/lowered onto the seat plane and both feet pinned to the floor (leg IK).
import * as THREE from 'three';
import { Plan, ss, rotY, yawOf, lerp } from './plan.js';

/** measure what the sit clip needs, from the actual scaled rig (no hard-coded numbers) */
export function measureSit(rig, clipData) {
  const save = { p: rig.root.position.clone(), r: rig.root.rotation.clone() }; rig.root.position.set(0, 0, 0); rig.root.rotation.set(0, 0, 0);
  const m = {}; const grab = role => { rig.samplePose([{ role, time: 0 }]); return { hips: rig.pos('Hips'), L: rig.pos('LeftFoot'), R: rig.pos('RightFoot'), qL: rig.quat('LeftFoot'), qR: rig.quat('RightFoot') }; };
  m.idle = grab('idle'); m.sit = grab('sit_idle');
  m.seatPlaneClip = clipData.clips['Sitting Idle'].seat.seatPlaneFromThighUndersideY * rig.k;     // height of the thigh underside above the clip's floor
  m.kneeForward = clipData.clips['Sitting Idle'].seat.kneeForwardOfHips * rig.k;
  rig.root.position.copy(save.p); rig.root.rotation.copy(save.r); return m;
}

/**
 * @param seat {surfaceY, frontPoint:Vector3 (centre of the seat's front edge, world), facing:[x,z] unit (direction the sitter looks), depth, floorY, lateral?}
 * @param mode 'sit' | 'stand' | 'seated'
 */
export function planSit(rig, clipData, seat, { mode = 'sit', duration = 1.25, back = null } = {}) {
  const m = measureSit(rig, clipData); const yaw = yawOf(seat.facing[0], seat.facing[1]);
  const depthBack = back ?? Math.min(m.kneeForward, Math.max(0.15, seat.depth - 0.08));         // pelvis this far behind the front edge: knees land on the edge
  const pelvis = seat.frontPoint.clone().addScaledVector(new THREE.Vector3(seat.facing[0], 0, seat.facing[1]), -depthBack);
  const hipsRel = new THREE.Vector3(m.sit.hips.x, 0, m.sit.hips.z);
  const root1 = pelvis.clone().sub(rotY(hipsRel, yaw)); root1.y = seat.floorY;
  const midIdle = m.idle.L.clone().add(m.idle.R).multiplyScalar(.5), midSit = m.sit.L.clone().add(m.sit.R).multiplyScalar(.5);
  const root0 = root1.clone().add(rotY(new THREE.Vector3(midSit.x - midIdle.x, 0, midSit.z - midIdle.z), yaw)); root0.y = seat.floorY;
  const dy = seat.surfaceY - (seat.floorY + m.seatPlaneClip);                                     // pelvis lift so the thigh underside meets the seat plane
  const F = (root, rel) => root.clone().add(rotY(rel, yaw));
  const feet = { L0: F(root0, m.idle.L), R0: F(root0, m.idle.R), L1: F(root1, m.sit.L), R1: F(root1, m.sit.R) };
  const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  const qL0 = qYaw.clone().multiply(m.idle.qL), qR0 = qYaw.clone().multiply(m.idle.qR), qL1 = qYaw.clone().multiply(m.sit.qL), qR1 = qYaw.clone().multiply(m.sit.qR);
  const U = t => mode === 'seated' ? 1 : mode === 'sit' ? ss(t / duration) : 1 - ss(t / duration);
  const sitClip = rig.clips.sit_idle, idleClip = rig.clips.idle;
  const foot = (limb, a, b, qa, qb) => ({ kind: 'bone', limb, weight: () => 1, target: t => a.clone().lerp(b, U(t)), orient: t => qa.clone().slerp(qb, U(t)) });
  const plan = new Plan(rig, { name: 'sit_' + mode, duration: mode === 'seated' ? Infinity : duration,
    layers: t => { const u = U(t); const L = []; if (u < 1) L.push({ role: 'idle', time: 0, weight: 1 - u }); if (u > 0) L.push({ role: 'sit_idle', time: mode === 'seated' ? t % sitClip.duration : 0, weight: u }); return L; },
    root: t => ({ pos: root0.clone().lerp(root1, U(t)), yaw }), hips: t => new THREE.Vector3(0, dy * U(t), 0),
    pins: [foot('LeftFoot', feet.L0, feet.L1, qL0, qL1), foot('RightFoot', feet.R0, feet.R1, qR0, qR1)] });
  // close the loop on the seat plane: pose the end state, measure where the thighs really are, and trim the pelvis lift (IK changes thigh angle slightly)
  { const probe = new Plan(rig, { duration: 1, layers: () => [{ role: 'sit_idle', time: 0, weight: 1 }], root: () => ({ pos: root1, yaw }), hips: () => new THREE.Vector3(0, plan._dy, 0), pins: [foot('LeftFoot', feet.L1, feet.L1, qL1, qL1), foot('RightFoot', feet.R1, feet.R1, qR1, qR1)] });
    plan._dy = dy; for (let it = 0; it < 3; it++) { probe.evaluate(0); const h = rig.pos('Hips'); const pts = rig.meshPoints(v => { const rel = v.clone().sub(root1); const lz = rel.x * Math.sin(-yaw) + rel.z * Math.cos(-yaw), lx = rel.x * Math.cos(-yaw) - rel.z * Math.sin(-yaw); const hz = (h.clone().sub(root1).x * Math.sin(-yaw) + h.clone().sub(root1).z * Math.cos(-yaw)); return lz > hz - 0.02 && lz < 0.35 && Math.abs(lx) < 0.3 && v.y < h.y + 0.05; });
      const thighMin = Math.min(...pts.map(p => p.y)); plan._dy += seat.surfaceY - thighMin;
      const sole = Math.min(...rig.meshPoints(null, 2).map(p => p.y)); const fix = seat.floorY - sole; for (const k of ['L0', 'R0', 'L1', 'R1']) feet[k].y += fix; } }
  const dyFinal = plan._dy; plan.hips = t => new THREE.Vector3(0, dyFinal * U(t), 0);
  plan.info = { root0, root1, pelvis, dy: dyFinal, dyAnalytic: dy, yaw, seatPlaneClip: m.seatPlaneClip, depthBack, feet };
  return plan;
}
