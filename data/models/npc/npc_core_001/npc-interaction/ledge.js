// Ledges: climb (Climbing.fbx with motion warping + contact pinning) for tops ~1.3-2.65 m. The clip is a hold-to-hold wall climb that ends kneeling on the top;
// we (1) find its contacts numerically, (2) warp it vertically so the top plants land on the real top height, (3) start it late for lower walls, and
// (4) pin every wall / edge / top contact to the real geometry. Blend-in (idle -> first hold) and blend-out (kneel -> standing on top) are generated with IK.
import * as THREE from 'three';
import { Plan, ss, fade, rotY, yawOf, lerp } from './plan.js';

const PALM_T = 0.035;              // palm centre sits this far above a surface it rests on
const ANKLE_SOLE = 0.0932;         // ankle bone -> sole
export function analyzeClimbClip(rig, clipData) {
  const ROLE = 'obstacle_climb', clip = rig.clips[ROLE], T = clip.duration, dt = 1 / 60, N = Math.round(T / dt);
  rig.root.position.set(0, 0, 0); rig.root.rotation.set(0, 0, 0);
  const limbs = [['LeftHand', 'palm', 'Left', 0.30], ['RightHand', 'palm', 'Right', 0.30], ['LeftFoot', 'bone', null, 0.45], ['RightFoot', 'bone', null, 0.45]];
  const traj = limbs.map(() => []), sole = [], hips = [];
  for (let i = 0; i <= N; i++) { const t = Math.min(T, i * dt); rig.samplePose([{ role: ROLE, time: t }]); const rm = rig.rootMotionAt(ROLE, t); const add = new THREE.Vector3(rm.x, 0, rm.z);
    limbs.forEach(([n, k, side], j) => traj[j].push((k === 'palm' ? rig.palm(side) : rig.pos(n)).clone().add(add))); sole.push(rig.meshPoints(null, 3).reduce((m, p) => Math.min(m, p.y), 1e9));   /* true lowest vertex (toes included) */ hips.push(rig.pos('Hips').clone().add(add)); }
  const wins = limbs.map((l, j) => { const out = []; let s = null; for (let i = 1; i <= N; i++) { const sp = traj[j][i].distanceTo(traj[j][i - 1]) / dt; if (sp < l[3]) { if (s === null) s = i - 1; } else { if (s !== null && (i - 1 - s) * dt > 0.08) out.push([s, i - 1]); s = null; } } if (s !== null && (N - s) * dt > 0.08) out.push([s, N]); return out.map(([a, b]) => { const m = new THREE.Vector3(); for (let i = a; i <= b; i++) m.add(traj[j][i]); return { t0: a * dt, t1: b * dt, p: m.multiplyScalar(1 / (b - a + 1)) }; }); });
  // top surface = where the final hand plants rest; edge = first hand hold that reaches the top level
  const finalHands = [0, 1].map(j => wins[j].at(-1)); const topY = (finalHands[0].p.y + finalHands[1].p.y) / 2 - PALM_T;
  const edgeHold = [0, 1].flatMap(j => wins[j].filter(h => h.p.y > topY - 0.06 && h.t1 < T - 0.9)).sort((a, b) => a.t0 - b.t0)[0];
  const edgeZ = edgeHold.p.z;                                      // palms rest on the lip: the lip is at about this z
  const kinds = limbs.map((l, j) => wins[j].map(h => ({ ...h, kind: l[1] === 'palm' ? (h.p.y > topY + PALM_T * 0 - 0.06 ? (h.p.z > edgeZ + 0.3 ? 'top' : 'edge') : 'wall') : (h.p.y > topY - ANKLE_SOLE * 0 - 0.3 ? 'top' : 'wall') })));
  return { ROLE, T, dt, N, limbs, traj, sole, hips, wins: kinds, topY, edgeZ, soleStart: sole[0], tPlant: edgeHold.t0 };
}

/**
 * @param ob {H: top height above floor, edge: Vector3 (point on the NEAR top edge, y = H), approach:[x,z] unit (from climber towards the obstacle), floorY}
 */
export function planClimb(rig, clipData, ob, { blendIn = 0.4, blendOut = 0.6, maxWarp = 0.45, A = null, standOff = 0.04 } = {}) {
  A = A ?? analyzeClimbClip(rig, clipData); const { ROLE, T, limbs, traj, sole, wins, topY, edgeZ } = A;
  const yaw = yawOf(ob.approach[0], ob.approach[1]); const floorY = ob.floorY ?? 0; const H = ob.H - 0 + 0;     // heights are relative to floorY
  const w1 = H - topY;                                                // vertical warp at the top plant (clip origin height above floor)
  // choose the start time: smallest t whose feet-on-ground warp is within maxWarp of the end warp
  let iS = 0; const ws = i => -sole[i];
  while (iS < sole.length - 1 && Math.abs(w1 - ws(iS)) > maxWarp) iS++;
  if (Math.abs(w1 - ws(iS)) > maxWarp) return null;                   // outside what the clip can do
  const tS = iS * A.dt, wS = ws(iS), tPlant = Math.max(A.tPlant, tS + 0.1);
  const soleAt = t => { const x = Math.min(sole.length - 1, Math.max(0, t / A.dt)); const i = Math.floor(x); return lerp(sole[i], sole[Math.min(sole.length - 1, i + 1)], x - i); };
  const smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * 0.25; };           // smooth max: never let the body sink below the floor while the warp is lowering it
  const warp = t => { const base = t <= tS ? wS : t >= tPlant ? w1 : lerp(wS, w1, ss((t - tS) / (tPlant - tS))); return t >= tPlant ? base : smax(base, -soleAt(t), 0.04); };
  const E = ob.edge.clone(); const Rv = v => rotY(v, yaw);
  const rootBase = new THREE.Vector3(E.x, 0, E.z).sub(Rv(new THREE.Vector3(0, 0, edgeZ))).addScaledVector(new THREE.Vector3(ob.approach[0], 0, ob.approach[1]), -standOff);   // stand a little back from the wall: the clip hugs it         // the clip's lip (z = edgeZ) lands on the real lip
  const cp = tau => { const rm = rig.rootMotionAt(ROLE, tau); return rootBase.clone().add(Rv(new THREE.Vector3(rm.x, 0, rm.z))); };
  // Leave room for the elbows during the first reach, then recover the
  // measured wall spacing before the next contact. Keep the top plant fixed.
  const firstPlant = Math.min(...wins.slice(2).flat().filter(h => h.kind === 'top').map(h => h.t0));
  const rootAt = tau => {
    const clearance = (.046 + .008 * (1 - ss(tS / .35))) * (1 - ss((tau - tS) / .55));
    const pos = cp(tau).addScaledVector(dirV, -clearance);
    const kneeLift = Number.isFinite(firstPlant)
      ? .026 * fade(tau, firstPlant-.13, firstPlant+.15, .11, .12) : 0;
    return { pos: pos.setY(floorY + warp(tau) + kneeLift), yaw };
  };
  // pins from clip holds
  const pins = []; const tAt = tp => tS + (tp - blendIn); const total = blendIn + (T - tS) + blendOut; const tEnd = blendIn + (T - tS);
  const dirV = new THREE.Vector3(ob.approach[0], 0, ob.approach[1]);
  const wallOffset = (p, off) => { const d = p.clone().sub(E).dot(dirV); return p.clone().addScaledVector(dirV, -d - off); };      // project onto the wall plane, `off` metres in front of it
  limbs.forEach(([name, kind, side], j) => wins[j].forEach(h => {
    if (h.t1 < tS - 0.05) return; if (kind === 'bone' && h.t0 <= tS + 1e-6) return;   /* foot holds that end inside the blend-in are just standing on the floor */ const a = (h.t0 <= tS ? 0 : h.t0 - tS + blendIn), b = h.t1 - tS + blendIn;
    const world = Rv(h.p.clone().sub(new THREE.Vector3(0, 0, 0))).add(rootBase).setY(0); const wy = floorY + warp((h.t0 + h.t1) / 2) + h.p.y;
    let target = new THREE.Vector3(world.x, wy, world.z);
    if (h.kind === 'wall') target = kind === 'palm' ? wallOffset(target, 0.03 + standOff) : wallOffset(target, 0.20 + standOff);
    else if (h.kind === 'edge') { target.y = floorY + H + PALM_T; target.addScaledVector(dirV, 0); }
    else { target.y = floorY + H + (kind === 'palm' ? PALM_T : ANKLE_SOLE); }
    const tgt = target.clone(); const startsAtStart = h.t0 <= tS + 1e-6;
    if (kind === 'palm' && startsAtStart) {      // hand already on the wall when the climb starts: the palm travels from its idle position to the hold during the blend-in (no pop, no swing through the wall)
      pins.push({ kind, limb: name, side, hold: h.kind, tMid: (a + b) / 2, weight: t => (t <= tEnd ? ss((b - t) / 0.07) : 0), target: t => (t < blendIn ? (side === 'Left' ? m0.iPL : m0.iPR).clone().lerp(tgt, ss(t / blendIn)) : tgt) });
    } else pins.push({ kind, limb: name, side, hold: h.kind, tMid: (a + b) / 2, weight: t => fade(t, a, b, Math.min(0.07, (b - a) / 2.5), Math.min(0.07, (b - a) / 2.5)) * (t <= tEnd ? 1 : 0), target: () => tgt });
  }));
  // idle <-> clip blends
  const m0 = (() => { const save = rig.root.position.clone(); rig.root.position.copy(rootAt(tS).pos).setY(floorY); rig.root.rotation.set(0, yaw, 0); rig.samplePose([{ role: 'idle', time: 0 }]); const o = { L: rig.pos('LeftFoot').clone(), R: rig.pos('RightFoot').clone(), qL: rig.quat('LeftFoot'), qR: rig.quat('RightFoot'), iPL: rig.palm('Left').clone(), iPR: rig.palm('Right').clone() }; rig.root.position.copy(rootAt(tS).pos); rig.root.updateMatrixWorld(true); rig.samplePose([{ role: ROLE, time: tS }]); o.cL = rig.pos('LeftFoot').clone(); o.cR = rig.pos('RightFoot').clone(); o.cqL = rig.quat('LeftFoot'); o.cqR = rig.quat('RightFoot'); rig.root.position.copy(save); return o; })();
  // The idle shoes extend just below the skeleton origin. Lift the
  // initial pin and account for sole rotation while rolling onto the toes.
  m0.L.y += .006;
  m0.R.y += .006;
  const rEnd = rootAt(T); const endStand = { pos: new THREE.Vector3(rEnd.pos.x, floorY + H, rEnd.pos.z), yaw };
  const rollingFoot = (side,t) => {
    const phase = ss(t / blendIn);
    const point = (side > 0 ? m0.L : m0.R).clone().lerp(side > 0 ? m0.cL : m0.cR, phase);
    point.y += .032 * Math.sin(Math.PI * phase) * ss(tS / .4);
    return point;
  };
  const footPin = (limb, side) => ({ kind: 'bone', limb, weight: t => (t < blendIn ? 1 : 0), target: t => rollingFoot(side,t), orient: t => (side > 0 ? m0.qL : m0.qR).clone().slerp(side > 0 ? m0.cqL : m0.cqR, ss(t / blendIn)) });
  pins.push(footPin('LeftFoot', 1), footPin('RightFoot', -1));
  const plan = new Plan(rig, { name: 'climb', duration: total,
    layers: t => { if (t < blendIn) { const b = ss(t / blendIn); return [{ role: 'idle', time: 0, weight: 1 - b }, { role: ROLE, time: tS, weight: b }]; } if (t <= tEnd) return [{ role: ROLE, time: tAt(t), weight: 1 }]; const b = ss((t - tEnd) / blendOut); return [{ role: ROLE, time: T, weight: 1 - b }, { role: 'idle', time: 0, weight: b }]; },
    root: t => { if (t < blendIn) { const r = rootAt(tS); r.pos.y = lerp(floorY, r.pos.y, ss(t / blendIn)); return r; } if (t <= tEnd) return rootAt(Math.max(tS, tAt(t))); const b = ss((t - tEnd) / blendOut); return { pos: rEnd.pos.clone().lerp(endStand.pos, b), yaw }; },
    pins,
    // Let the scapula travel the last few centimetres on extended holds.
    // The next sampled frame restores the unmodified local transforms.
    post: t => {
      for (const pin of pins) {
        if (pin.kind !== 'palm' || pin.hold !== 'top') continue;
        const weight = pin.weight(t);
        if (weight < .9) continue;
        const residual = pin.target(t).clone().sub(rig.palm(pin.side));
        const arm = rig.bone(pin.side + 'Arm');
        residual.clampLength(0,.046).multiplyScalar(ss((weight-.9)/.1));
        const desired = arm.getWorldPosition(new THREE.Vector3()).add(residual);
        arm.position.copy(arm.parent.worldToLocal(desired));
        arm.updateMatrixWorld(true);
      }
    }
  });
  // blend-out foot pins: both soles stay on the top surface while the body rises
  const endQ = (() => { const save = rig.root.position.clone(); rig.root.position.copy(endStand.pos); rig.root.rotation.set(0, yaw, 0); rig.root.updateMatrixWorld(true); rig.samplePose([{ role: 'idle', time: 0 }]); const q = [rig.quat('LeftFoot'), rig.quat('RightFoot')]; rig.root.position.copy(save); return q; })();
  const lastFeet = [2, 3].map(j => wins[j].at(-1)); const outFoot = (limb, j, sideSign) => { const h = lastFeet[j - 2]; const w = Rv(h.p.clone()).add(rootBase); const startP = new THREE.Vector3(w.x, floorY + H + ANKLE_SOLE, w.z); return { kind: 'bone', limb, weight: t => (t > tEnd ? 1 : 0), target: () => startP, orient: () => endQ[j - 2] }; };
  pins.push(outFoot('LeftFoot', 2, 1), outFoot('RightFoot', 3, -1));
  plan.info = { tS, wS, w1, tPlant, warp, blendIn, tEnd, total, topClip: topY, edgeClipZ: edgeZ, startHopOverGround: 0, rootBase };
  return plan;
}
