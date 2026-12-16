// Stairs: calibrated flight -> procedural stair gait (feet alternate treads, one tread per step) with leg IK and pelvis following the feet.
// npc_core_001 has no stair clip; walking clips assume a flat floor, so the legs here are fully IK-driven and the upper body stays relaxed.
import * as THREE from 'three';
import { Plan, ss, clamp, lerp, rotY, yawOf } from './plan.js';
import { measureSit } from './seat.js';

/** Build a world-space flight from a calibration entry. `xf` = {position:Vector3, yaw:number, scale:1} of the placed prop (calibration is already in metres). */
export function makeFlight(calibFlight, floorY = 0, xf = { position: new THREE.Vector3(), yaw: 0 }) {
  const toW = p => rotY(new THREE.Vector3(p[0], 0, p[2]), xf.yaw).add(xf.position).setY(floorY + p[1]);
  const treads = calibFlight.treads.map(t => ({ y: floorY + xf.position.y + t.y, center: toW([t.center[0], t.y, t.center[2]]), min: toW(t.min).setY(0), max: toW(t.max).setY(0) }));
  // landing-style extra tread beyond the end so the last step has somewhere to go
  const d3 = rotY(new THREE.Vector3(calibFlight.dir[0], 0, calibFlight.dir[1]), xf.yaw).normalize();
  const f = { dir: d3, rise: calibFlight.rise, run: calibFlight.run, width: calibFlight.width, treads, n: treads.length };
  f.treadPoint = i => { if (i < 0) { const t0 = treads[0]; return t0.center.clone().addScaledVector(d3, -(f.run + 0.12)).setY(t0.y - f.rise); }       // floor in front of the first tread
                        if (i >= treads.length) { const t = treads.at(-1); return t.center.clone().addScaledVector(d3, f.run * (i - treads.length + 1)).setY(t.y); } return treads[i].center.clone().setY(treads[i].y); };
  f.groundHeight = (x, z) => { let best = -Infinity; for (const t of treads) { const minx = Math.min(t.min.x, t.max.x), maxx = Math.max(t.min.x, t.max.x), minz = Math.min(t.min.z, t.max.z), maxz = Math.max(t.min.z, t.max.z); if (x >= minx - 1e-3 && x <= maxx + 1e-3 && z >= minz - 1e-3 && z <= maxz + 1e-3) best = Math.max(best, t.y); } return best; };
  f.groundInfo = (x, z) => { let best = null; for (const t of treads) { const minx = Math.min(t.min.x, t.max.x), maxx = Math.max(t.min.x, t.max.x), minz = Math.min(t.min.z, t.max.z), maxz = Math.max(t.min.z, t.max.z); if (x >= minx && x <= maxx && z >= minz && z <= maxz && (!best || t.y > best.y)) best = { y: t.y, edge: Math.min(x - minx, maxx - x, z - minz, maxz - z) }; } return best; };
  return f;
}
/** reverse a flight so the same gait code can walk it downwards */
export function reverseFlight(f) {
  const treads = [...f.treads].reverse(); const g = { groundInfo: f.groundInfo, dir: f.dir.clone().negate(), rise: -f.rise, run: f.run, width: f.width, treads, n: treads.length, groundHeight: f.groundHeight };
  g.treadPoint = i => { if (i < 0) { const t0 = treads[0]; return t0.center.clone().addScaledVector(g.dir, -(g.run + 0.12)).setY(t0.y + Math.abs(g.rise)); } if (i >= treads.length) { const t = treads.at(-1); return t.center.clone().addScaledVector(g.dir, g.run * (i - treads.length + 1)).setY(t.y - Math.abs(g.rise)); } return treads[i].center.clone().setY(treads[i].y); };
  return g;
}

export function planStairs(rig, clipData, flight, { stepTime = 0.46, hipsDrop = 0.0 } = {}) {
  const m = measureSit(rig, clipData); // reuse: idle foot/hip frames at identity root
  const idleHipsY = m.idle.hips.y, ankleY = (m.idle.L.y + m.idle.R.y) / 2; const yaw = yawOf(flight.dir.x, flight.dir.z); const up = new THREE.Vector3(0, 1, 0);
  const left = new THREE.Vector3().crossVectors(up, flight.dir).normalize(); const lane = 0.09, footBack = flight.rise > 0 ? 0.10 : 0.03;   // shoes are longer than the tread run: keep the toe on the tread, let the heel overhang the rear edge
  const hipsAboveAnkle = (idleHipsY - ankleY) * 0.90 + hipsDrop;     // 90% of standing leg length: knees stay slightly bent, never locked
  const nSteps = flight.n + 1; const phi0 = -1;   // gait phase runs from -1 (first half-step off the floor) to n-1 (last step onto the top tread)
  const duration = (nSteps) * stepTime;
  const qYaw = new THREE.Quaternion().setFromAxisAngle(up, yaw);
  const ankleOnTread = (i, side) => { const p = flight.treadPoint(Math.max(-1, i)); const y = p.y + ankleY + 0.0063 * rig.k; p.addScaledVector(left, side * lane).addScaledVector(flight.dir, -footBack); return p.setY(y); };   // ankle bone sits `ankleY` above the sole plane
  const footFlatQ = side => qYaw.clone().multiply(side > 0 ? m.idle.qL : m.idle.qR);
  const stateAt = t => {
    const phi = phi0 + t / stepTime; const n = Math.min(Math.floor(phi + 1e-9), flight.n - 1); const u = n === flight.n - 1 && phi >= flight.n - 1 ? Math.min(1, phi - n) : phi - n;
    const stanceIsLeft = ((n % 2) + 2) % 2 === 0;      // even steps: left foot is the stance foot on tread n, right swings n-1 -> n+1
    const side = (s) => s === 'L' ? 1 : -1; const out = {};
    for (const s of ['L', 'R']) { const stance = (s === 'L') === stanceIsLeft; const sd = side(s);
      if (stance) { out[s] = { p: ankleOnTread(n, sd), swing: 0 }; }
      else { const a = ankleOnTread(n - 1, sd), b = ankleOnTread(n + 1, sd); const down = b.y < a.y; const yf = down ? ss((u - 0.45) / 0.55) : ss(u / 0.5), xf = down ? ss(u / 0.6) : ss((u - 0.22) / 0.78);
        const p = new THREE.Vector3(lerp(a.x, b.x, xf), lerp(a.y, b.y, yf) + 0.07 * Math.sin(Math.PI * u), lerp(a.z, b.z, xf)); out[s] = { p, swing: Math.sin(Math.PI * u) }; } }
    // pelvis: horizontally between the feet; vertically a leg-length above the LOWEST foot (soft minimum, so it never asks a leg to over-extend)
    const tau = 0.03, yL = out.L.p.y, yR = out.R.p.y; const softmin = -tau * Math.log(Math.exp(-yL / tau) + Math.exp(-yR / tau));
    out.hips = new THREE.Vector3((out.L.p.x + out.R.p.x) / 2, softmin + hipsAboveAnkle, (out.L.p.z + out.R.p.z) / 2).addScaledVector(flight.dir, 0.02);
    out.phi = phi; out.n = n; out.u = u; return out;
  };
  const toePitch = s => new THREE.Quaternion().setFromAxisAngle(left.clone(), -0.35 * s);    // toe up while swinging (rotation about the character's left axis)
  const foot = (key, limb, sd) => ({ kind: 'bone', limb, weight: () => 1, target: t => stateAt(t)[key].p, orient: t => { const st = stateAt(t)[key]; return toePitch(st.swing).multiply(footFlatQ(sd)); } });
  const plan = new Plan(rig, { name: 'stairs', duration,
    layers: () => [{ role: 'idle', time: 0, weight: 1 }],
    root: t => { const h = stateAt(t).hips; return { pos: new THREE.Vector3(h.x, h.y - idleHipsY, h.z), yaw }; },
    pins: [foot('L', 'LeftFoot', 1), foot('R', 'RightFoot', -1)] });
  plan.info = { stepTime, steps: nSteps, hipsAboveAnkle, stateAt, yaw };
  return plan;
}
