import { makeRig, clipData, calib, mm, bodyPoints, THREE } from './common.mjs';
import { makeFlight, reverseFlight, planStairs } from '../npc-interaction/stairs.js';
import { LIMBS } from '../npc-interaction/ik.js';
const rig = makeRig(); const c = calib('stair'); const fc = c.stairs.flights[0];
const up = makeFlight(fc, 0); console.log('flight0: treads', up.n, 'rise', up.rise, 'run', up.run, 'dir', up.dir.toArray().map(v => +v.toFixed(3)), 'tread0 y', +up.treads[0].y.toFixed(3), 'top y', +up.treads.at(-1).y.toFixed(3));
for (const [label, flight] of [['UP', up], ['DOWN', reverseFlight(up)]]) {
  const plan = planStairs(rig, clipData, flight); const T = plan.duration; const N = Math.round(T / 0.02);
  let worstAt = null, worstPen = 0, worstReach = 0, maxFootSpeed = 0, prev = null, maxHipsJerk = 0, prevHip = null, prevV = null, worstPlant = 0, minKneeBend = 1e9;
  for (let i = 0; i <= N; i++) { const t = T * i / N; plan.evaluate(t);
    // shoe soles vs stairs (points inside a tread footprint must be above the tread surface)
    const shoes = bodyPoints(rig, () => true); for (const p of shoes) { const gi = flight.groundInfo(p.x, p.z); if (gi && p.y < gi.y - 0.0005) { const depth = Math.min(gi.y - p.y, gi.edge); if (depth > worstPen) { worstPen = depth; worstAt = [+t.toFixed(2), +p.x.toFixed(2), +p.y.toFixed(3), +p.z.toFixed(2), +gi.y.toFixed(3)]; } } }
    for (const limb of ['LeftFoot', 'RightFoot']) { const [u, l, e] = LIMBS[limb].map(n => rig.bones[n]); const reach = rig.pos(u.name.replace(/^mixamorig:?/, '')).distanceTo(rig.pos(l.name.replace(/^mixamorig:?/, ''))) + rig.pos(l.name.replace(/^mixamorig:?/, '')).distanceTo(rig.pos(e.name.replace(/^mixamorig:?/, ''))); const d = rig.pos(u.name.replace(/^mixamorig:?/, '')).distanceTo(rig.pos(e.name.replace(/^mixamorig:?/, ''))); worstReach = Math.max(worstReach, d / reach); }
    const hips = rig.pos('Hips').clone(); if (prevHip) { const v = hips.clone().sub(prevHip).divideScalar(0.02); if (prevV) maxHipsJerk = Math.max(maxHipsJerk, v.distanceTo(prevV) / 0.02); prevV = v; } prevHip = hips;
    const feetNow = [rig.pos('LeftFoot').clone(), rig.pos('RightFoot').clone()]; if (prev) maxFootSpeed = Math.max(maxFootSpeed, feetNow[0].distanceTo(prev[0]) / 0.02, feetNow[1].distanceTo(prev[1]) / 0.02); prev = feetNow; }
  // at integer phases both feet stand on treads: sole of each shoe vs tread top
  let worstSole = 0, nPlant = 0, worstN = -1, worstInfo = null; for (let n = 1; n < flight.n - 1; n++) { const t = (n + 1.5) * plan.info.stepTime; plan.evaluate(t); const st = plan.info.stateAt(t);
    for (const s of ['L', 'R']) { if (st[s].swing > 1e-6) continue; const a = st[s].p; const shoes = bodyPoints(rig, v => Math.hypot(v.x - a.x, v.z - a.z) < 0.10 && v.y < a.y + 0.05); const lo = Math.min(...shoes.map(p => p.y)); const g = flight.groundHeight(a.x, a.z); if (g > -1e8) { const e = Math.abs(lo - g); if (e > worstSole) { worstSole = e; worstN = n; worstInfo = { s, lo: +lo.toFixed(3), g: +g.toFixed(3), a: a.toArray().map(v => +v.toFixed(3)), nShoe: shoes.length }; } nPlant++; } } }
  console.log('  worst plant', JSON.stringify(worstInfo)); console.log('  worst penetration at [t,x,y,z,treadTop]', JSON.stringify(worstAt)); console.log(label, 'steps', plan.info.steps, 'duration', T.toFixed(2), 's | worst shoe penetration into treads:', mm(worstPen), '| worst planted-sole error vs tread:', mm(worstSole), '(' + nPlant + ' plants, worst at step ' + worstN + ')', '| max leg extension', (worstReach * 100).toFixed(1) + '% of reach', '| peak foot speed', maxFootSpeed.toFixed(2), 'm/s | hips jerk', maxHipsJerk.toFixed(1), 'm/s3');
}
