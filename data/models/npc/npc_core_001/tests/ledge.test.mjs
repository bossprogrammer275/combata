import { makeRig, clipData, mm, THREE } from './common.mjs';
import { planClimb, analyzeClimbClip } from '../npc-interaction/ledge.js';
const rig = makeRig(); const A = analyzeClimbClip(rig, clipData);
console.log('clip analysis: top surface in clip space', A.topY.toFixed(3), 'm | lip z', A.edgeZ.toFixed(3), '| soles at clip start', A.soleStart.toFixed(3), 'm above clip origin | edge-hold time', A.tPlant.toFixed(2), 's');
for (const l of A.wins.map((w, j) => [A.limbs[j][0], w])) console.log('  ', l[0], l[1].map(h => `${h.kind}@${h.t0.toFixed(2)}-${h.t1.toFixed(2)} y=${h.p.y.toFixed(2)} z=${h.p.z.toFixed(2)}`).join(' | '));
let EXT = null; const extremities = () => [['LeftHand',0.30],['RightHand',0.30],['LeftToeBase',0.12],['RightToeBase',0.12]].map(([n,r]) => Object.assign(rig.pos(n).clone(), { r }));
function boxPen(pts, box, skipExt = true) { const ex = skipExt ? extremities() : []; let worst = 0, at = null; for (const p of pts) { if (skipExt && ex.some(e => e.distanceTo(p) < e.r)) continue; if (p.x < box.minX || p.x > box.maxX || p.z < box.minZ || p.z > box.maxZ || p.y > box.H || p.y < 0) continue; const d = Math.min(box.H - p.y, p.x - box.minX, box.maxX - p.x, p.z - box.minZ, box.maxZ - p.z); if (d > worst) { worst = d; at = p; } } return { worst, at }; }
for (const H of [1.4, 1.6, 1.8, 2.0, 2.19, 2.4, 2.6]) {
  const edge = new THREE.Vector3(0, H, 0); const plan = planClimb(rig, clipData, { H, edge, approach: [0, 1], floorY: 0 }, { A });
  if (!plan) { console.log('H', H, 'outside clip range'); continue; }
  const box = { minX: -2, maxX: 2, minZ: 0, maxZ: 1.6, H };       // solid block: lip at z=0, climber arrives from -z
  let pen = 0, groundPen = 0, nanF = 0; const N = Math.round(plan.duration / 0.04);
  for (let i = 0; i <= N; i++) { plan.evaluate(plan.duration * i / N); const pts = rig.meshPoints(null, 4); if (pts.some(p => !isFinite(p.x + p.y + p.z))) nanF++; pen = Math.max(pen, boxPen(pts, box).worst); groundPen = Math.max(groundPen, -Math.min(...pts.map(p => p.y))); }
  let holdErr = 0; for (const pin of plan.pins) { if (pin.hold === undefined) continue; if (pin.tMid < 0 || pin.tMid > plan.duration) continue; plan.evaluate(pin.tMid); const got = pin.kind === 'palm' ? rig.palm(pin.side) : rig.pos(pin.limb); holdErr = Math.max(holdErr, got.distanceTo(pin.target(pin.tMid))); }
  plan.evaluate(plan.duration); const endMin = Math.min(...rig.meshPoints(null, 2).map(p => p.y)); const endHips = rig.pos('Hips');
  plan.evaluate(0); const startSole = Math.min(...rig.meshPoints(null, 2).map(p => p.y));
  console.log(`H=${H.toFixed(2)} start t=${plan.info.tS.toFixed(2)}s warp ${plan.info.wS.toFixed(2)}->${plan.info.w1.toFixed(2)} | body-in-wall penetration ${mm(pen)} | below-floor ${mm(groundPen)} | hold pin error ${mm(holdErr)} | start soles ${mm(startSole)} above floor | END standing: soles ${mm(endMin - H)} vs top, hips ${(endHips.y - H).toFixed(3)} m above top | NaN ${nanF} | dur ${plan.duration.toFixed(2)}s`);
}
// where does the worst wall penetration happen? (H = 2.0)
{ const H = 2.0; const plan = planClimb(rig, clipData, { H, edge: new THREE.Vector3(0, H, 0), approach: [0, 1], floorY: 0 }, { A }); const box = { minX: -2, maxX: 2, minZ: 0, maxZ: 1.6, H }; let worst = { d: 0 };
  for (let i = 0; i <= 120; i++) { const t = plan.duration * i / 120; plan.evaluate(t); const r = boxPen(rig.meshPoints(null, 3), box); if (r.worst > worst.d) worst = { d: r.worst, t: +t.toFixed(2), at: r.at?.toArray().map(v => +v.toFixed(2)) }; } console.log('worst wall penetration (H=2.0):', JSON.stringify(worst)); }

{ const H = 2.0; const plan = planClimb(rig, clipData, { H, edge: new THREE.Vector3(0, H, 0), approach: [0, 1], floorY: 0 }, { A });
  for (const pin of plan.pins) { if (pin.hold === undefined) continue; plan.evaluate(pin.tMid); const got = pin.kind === 'palm' ? rig.palm(pin.side) : rig.pos(pin.limb); const tgt = pin.target(pin.tMid); console.log('  hold', pin.limb.padEnd(10), pin.hold.padEnd(5), 't=' + pin.tMid.toFixed(2), 'err', mm(got.distanceTo(tgt)), 'delta (x,y,z)', got.clone().sub(tgt).toArray().map(v => v.toFixed(3)).join(',')); } }
