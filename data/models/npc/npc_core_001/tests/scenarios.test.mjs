// End-to-end: every calibrated prop through planInteraction() with numeric checks.
import { makeRig, clipData, calib, mm, THREE } from './common.mjs';
import { PropInstance, planInteraction, resolveObstacle } from '../npc-interaction/index.js';
const rig = makeRig(); const out = [];
const bench = new PropInstance(calib('wooden_bench'), new THREE.Vector3(3, 0, 2), Math.PI / 2 * 0.5);
const sit = planInteraction(rig, clipData, bench, { action: 'sit', slot: 1 }); sit.evaluate(sit.duration); const feetOnFloor = Math.min(...rig.meshPoints(null, 2).map(p => p.y)); const hips = rig.pos('Hips');
console.log('BENCH (rotated 22.5 deg, at (3,0,2)): sit slot 1 -> hips', hips.toArray().map(v => v.toFixed(3)).join(','), '| soles vs floor', mm(feetOnFloor), '| duration', sit.duration.toFixed(2) + 's');
const stairs = new PropInstance(calib('stair'), new THREE.Vector3(-4, 0.3, 1), 0.7);
for (const act of ['up', 'down']) { const p = planInteraction(rig, clipData, stairs, { action: act, flight: 0 }); p.evaluate(p.duration / 2); const hy = rig.pos('Hips').y; console.log(`STAIRS (rotated 0.7 rad, raised 0.3 m): ${act}: ok, mid-way hips y ${hy.toFixed(2)}, duration ${p.duration.toFixed(1)}s`); }
const hedge = new PropInstance(calib('hedge'), new THREE.Vector3(0, 0, 0), 0); const hp = planInteraction(rig, clipData, hedge, { action: 'cross', approach: [0, 1] }); console.log('HEDGE (scale', calib('hedge').worldScale.toFixed(4) + ', top', calib('hedge').obstacle.topHeight, 'm, depth', calib('hedge').obstacle.depth, 'm) ->', hp.resolved);
const fence = new PropInstance(calib('fence'), new THREE.Vector3(0, 0, 0), 0); const fp = planInteraction(rig, clipData, fence, { action: 'cross', approach: [0, 1], part: 0 }); console.log('   fence parts', calib('fence').parts.length, 'part0 depth', calib('fence').parts[0].obstacle.depth, 'length', calib('fence').parts[0].obstacle.length); console.log('FENCE (top', calib('fence').obstacle.topHeight, 'm) ->', fp.resolved, fp.reason ?? '');
for (const s of [0.3, 0.4, 0.5, 0.6]) console.log('   fence if worldScale were', s, '-> top', (calib('fence').parts[0].obstacle.topHeight * s).toFixed(2), 'm ->', resolveObstacle(calib('fence').parts[0].obstacle.topHeight * s, calib('fence').parts[0].obstacle.depth * s).kind);
