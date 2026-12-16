// Low obstacles. step-up (0.30-0.65 m): the stair gait with a single tall tread. Vault (0.55-1.30 m): Jumping.fbx as the body motion, stretched to cross the obstacle,
// lifted by a numerically-derived clearance envelope (no body vertex may end up inside the obstacle) and with both palms planted on the top at the crossing.
import * as THREE from 'three';
import { Plan, ss, fade, rotY, yawOf, lerp } from './plan.js';
import { planStairs } from './stairs.js';
const PALM_T = 0.035;

/** one tall tread in front of the climber; reuses the stair gait (leg IK + pelvis). */
export function planStepUp(rig, clipData, ob) {
  const dir = new THREE.Vector3(ob.approach[0], 0, ob.approach[1]).normalize(); const E = ob.edge.clone();
  const run = Math.max(0.3, Math.min(ob.depth, 0.6)); const c = E.clone().addScaledVector(dir, run / 2);
  const t = { y: ob.floorY + ob.H, center: c.clone().setY(ob.floorY + ob.H), min: new THREE.Vector3(c.x - 0.4, 0, c.z - run / 2), max: new THREE.Vector3(c.x + 0.4, 0, c.z + run / 2) };
  const flight = { dir, rise: ob.H, run, width: 0.8, treads: [t], n: 1 };
  flight.treadPoint = i => i < 0 ? t.center.clone().addScaledVector(dir, -(run + 0.3)).setY(ob.floorY) : t.center.clone().addScaledVector(dir, run * 0.0 + 0.0 + Math.max(0, i) * 0.0).setY(t.y);
  return planStairs(rig, clipData, flight, { stepTime: 0.55 });
}

/**
 * Vault = Jumping.fbx played up to its apex and then back down (the reverse of a take-off is a believable landing), on an analytic root arc whose height is solved
 * numerically so that no body vertex enters the obstacle. Palms are planted on the top while the body is over the near half.
 * @param ob {H, depth, edge: Vector3 (near top edge, y=H, centre of the lane), approach:[x,z], floorY, length}
 */
export function planVault(rig, clipData, ob, { margin = 0.35, peak = 1.0, tOff = 0.45 } = {}) {
  const ROLE = 'jump_idle'; const yaw = yawOf(ob.approach[0], ob.approach[1]); const dir = new THREE.Vector3(ob.approach[0], 0, ob.approach[1]); const side = new THREE.Vector3(-dir.z, 0, dir.x);
  const floorY = ob.floorY, H = ob.H, D = ob.depth; const T2 = 2 * peak;
  const takeOff = 0.8, need = takeOff + D + 0.6;          // arms swing 0.65 m ahead of the root before lift-off, so take off 0.8 m before the near face                                                       // take-off to landing distance (toe clearance on both sides)
  const start = ob.edge.clone().addScaledVector(dir, -takeOff).setY(floorY);
  const tau = t => (t < peak ? t : T2 - t);                                                  // jump clip forward, then backward
  const prog = t => ss(Math.min(1, Math.max(0, (t - tOff * 0.5) / (T2 - tOff))));
  const xAt = t => need * prog(t);                                                           // distance travelled from the take-off point
  // lift: rises with TIME (the take-off swing of the arms/legs happens at fixed clip times), falls with POSITION (only after the trailing legs have cleared the far face)
  const arc = (t, Ap) => Ap * ss((t - 0.25) / 0.55) * (1 - ss((xAt(t) - (takeOff + D + 0.2)) / 0.35));
  const rootWith = Ap => t => ({ pos: start.clone().addScaledVector(dir, need * prog(t)).add(new THREE.Vector3(0, arc(t, Ap), 0)), yaw });
  const region = p => { const d = p.clone().sub(ob.edge).dot(dir); return d > 0 && d < D && Math.abs(p.clone().sub(ob.edge).dot(side)) < (ob.length ?? 3) / 2; };
  const clearance = Ap => { const r = rootWith(Ap); let worst = Infinity; for (let i = 0; i <= 48; i++) { const t = T2 * i / 48; const R = r(t); rig.root.position.copy(R.pos); rig.root.rotation.set(0, yaw, 0); rig.root.updateMatrixWorld(true); rig.samplePose([{ role: ROLE, time: tau(t) }]); const ins = rig.meshPoints(region, 4); if (ins.length) worst = Math.min(worst, Math.min(...ins.map(p => p.y)) - (floorY + H)); } return worst === Infinity ? 1 : worst; };
  let lo = 0, hi = Math.max(0.2, H + 0.8); for (let k = 0; k < 9; k++) { const mid = (lo + hi) / 2; if (clearance(mid) >= 0.03) hi = mid; else lo = mid; } const Ap = hi;
  const root = rootWith(Ap);
  const tA = (() => { for (let i = 0; i <= 200; i++) { const t = T2 * i / 200; if (root(t).pos.clone().sub(ob.edge).dot(dir) > -0.22) return t; } return 0; })();
  const tB = (() => { for (let i = 200; i >= 0; i--) { const t = T2 * i / 200; if (root(t).pos.clone().sub(ob.edge).dot(dir) < D * 0.6) return t; } return T2; })();
  // palms only plant when the body is low enough for the arms (0.45 m reach) to touch the top; the Jumping clip's tuck is high, so tall obstacles become hands-free hops
  const shoulderToTop = (() => { const t = (tA + tB) / 2; rig.root.position.copy(root(t).pos); rig.root.rotation.set(0, yaw, 0); rig.root.updateMatrixWorld(true); rig.samplePose([{ role: ROLE, time: tau(t) }]); const tgt = ob.edge.clone().addScaledVector(dir, Math.min(0.18, D * 0.4)).setY(floorY + H + PALM_T); return Math.min(rig.pos('LeftArm').distanceTo(tgt), rig.pos('RightArm').distanceTo(tgt)); })();
  const handsPlanted = H >= 0.55 && shoulderToTop < 0.42;
  const handPin = (sideName, sgn) => { const tgt = ob.edge.clone().addScaledVector(dir, Math.min(0.18, D * 0.4)).addScaledVector(side, sgn * 0.17).setY(floorY + H + PALM_T); return { kind: 'palm', side: sideName, limb: sideName + 'Hand', hold: 'top', tMid: (tA + tB) / 2, weight: t => (handsPlanted ? fade(t, tA, tB, 0.12, 0.12) : 0), target: () => tgt }; };
  const plan = new Plan(rig, { name: 'vault', duration: T2, layers: t => [{ role: ROLE, time: tau(t), weight: 1 }], root, pins: [handPin('Left', 1), handPin('Right', -1)] });
  plan.info = { arcHeight: Ap, handsPlanted, shoulderToTop, takeOff: start, landing: start.clone().addScaledVector(dir, need), handsWindow: [tA, tB] };
  return plan;
}
