import { makeRig, THREE } from './common.mjs';
import { LIMBS } from '../npc-interaction/ik.js';
const rig = makeRig(); let worst = 0, n = 0;
for (const e of ['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot']) { const [u, l, en] = LIMBS[e]; for (let i = 0; i < 80; i++) { rig.samplePose([{ role: 'idle', time: 0 }]); const A = rig.pos(u); const reach = A.distanceTo(rig.pos(l)) + rig.pos(l).distanceTo(rig.pos(en));
  const T = A.clone().add(new THREE.Vector3(Math.random() - .5, Math.random() - .5, Math.random() - .5).normalize().multiplyScalar(reach * (0.35 + 0.55 * Math.random()))); rig.ik(e, T); worst = Math.max(worst, rig.pos(e).distanceTo(T)); n++; } }
console.log(`IK: ${n} random reachable targets on all four limbs, worst error ${(worst * 1000).toFixed(4)} mm`);
