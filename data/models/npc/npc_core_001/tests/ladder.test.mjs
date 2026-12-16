import { makeRig, clipData, mm, THREE } from './common.mjs';
import { planLadder, reversePlan } from '../npc-interaction/ladder.js';
import { makeBoxLadder } from '../npc-interaction/prototypes.js';
const rig = makeRig(); const lad = makeBoxLadder({ spacing: 0.28, rungs: 14, center: new THREE.Vector3(0, 0, 0), face: [0, 1] });
const plan = planLadder(rig, clipData, lad.spec, { cycles: 3, startRung: 1 });
console.log('ladder spec: spacing', lad.spec.spacing, 'rungs', lad.spec.rungHeights.length, 'top rung y', +lad.spec.rungHeights.at(-1).toFixed(2));
console.log('clip cycle', plan.info.T.toFixed(3), 's | vertical stretch', plan.info.sY.toFixed(3), '| rise per cycle', plan.info.rise.toFixed(3), 'm -> 2 rungs =', (2 * lad.spec.spacing).toFixed(3));
console.log('hold windows (s):', JSON.stringify(plan.info.windows));
const c = plan.info.corrections; console.log('IK correction per hold (m): max |dy|', Math.max(...c.map(x => Math.abs(x.dy))).toFixed(3), ' mean', (c.reduce((s, x) => s + Math.abs(x.dy), 0) / c.length).toFixed(3));
// verify at the middle of each pinned hold: palm / ankle error to the rung target, and no NaN anywhere
let worst = 0, nan = 0, checks = 0;
for (const pin of plan.pins) { const w = pin.tMid; if (w < 0 || w > plan.duration) continue; plan.evaluate(w); const tgt = pin.target(w); const got = pin.kind === 'palm' ? rig.palm(pin.side) : rig.pos(pin.limb); const e = got.distanceTo(tgt); if (!isFinite(e)) nan++; worst = Math.max(worst, e); checks++; }
console.log('PIN ACCURACY: ' + checks + ' holds checked, worst limb-to-rung error', mm(worst), ', NaN frames', nan);
// body vs rails: lowest distance of body vertices to the rail plane (rails at x = +-width/2): the torso must stay between them
plan.evaluate(1.0); const pts = rig.meshPoints(null, 6); const fwdZ = lad.spec.center.z; const torso = pts.filter(p => p.y > rig.pos('Hips').y - 0.3 && p.y < rig.pos('Hips').y + 0.4); const maxX = Math.max(...torso.map(p => Math.abs(p.x))); const minDepth = Math.min(...pts.map(p => lad.spec.center.z - p.z)); 
console.log('torso half-width at mid climb', maxX.toFixed(3), 'm (ladder half-width', (lad.spec.width / 2).toFixed(3) + ')', '| closest body point to rung axis plane (depth, + = in front):', minDepth.toFixed(3), 'm');
const down = reversePlan(plan); down.evaluate(0.5); console.log('reverse plan ok (ladder down), hips y', rig.pos('Hips').y.toFixed(3));

{ let toeDepth = -1, kneeDepth = -1; for (let t = 0; t < plan.info.T * 2; t += plan.info.T / 24) { plan.evaluate(t); const pts = rig.meshPoints(null, 3); toeDepth = Math.max(toeDepth, Math.max(...pts.map(p => p.z - lad.spec.center.z))); }
  console.log('deepest body point beyond the rung axis (toes) over 2 cycles:', toeDepth.toFixed(3), 'm  => keep the wall / back plane at least', (toeDepth + 0.04).toFixed(2), 'm behind the rung axis'); }
