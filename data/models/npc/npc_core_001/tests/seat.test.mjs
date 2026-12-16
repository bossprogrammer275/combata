import { makeRig, clipData, calib, mm, bodyPoints, THREE } from './common.mjs';
import { planSit } from '../npc-interaction/seat.js';
const rig = makeRig(); const b = calib('wooden_bench'); const s = b.seat;
// place the bench at the origin (model origin = world origin, scale already applied in the calibration). floor = bench floor (y = 0 after floorY removal)
const floorY = 0; const slot = s.slots[0];
const seat = { surfaceY: s.surfaceHeight, frontPoint: new THREE.Vector3(slot.x, 0, s.center[2] + (s.facing[1] < 0 ? -1 : 1) * s.halfDepth), facing: s.facing, depth: s.halfDepth * 2, floorY };
console.log('bench seat', { surfaceY: seat.surfaceY, front: seat.frontPoint.toArray().map(v => +v.toFixed(3)), facing: seat.facing, depth: +seat.depth.toFixed(3) });
const sit = planSit(rig, clipData, seat, { mode: 'sit' }); console.log('plan info', { dy: +sit.info.dy.toFixed(4), depthBack: +sit.info.depthBack.toFixed(3), seatPlaneClip: +sit.info.seatPlaneClip.toFixed(4) });
const T = sit.duration; const rows = [];
let prevL = null, slide = 0, maxSpeed = 0, prevT = 0;
for (let i = 0; i <= 60; i++) { const t = T * i / 60; sit.evaluate(t); const L = rig.pos('LeftFoot').clone(); if (prevL) { const d = L.distanceTo(prevL); slide += d; maxSpeed = Math.max(maxSpeed, d / (T / 60)); } prevL = L; }
// end pose metrics
sit.evaluate(T); const yaw = sit.info.yaw;
const hips = rig.pos('Hips'); const thigh = bodyPoints(rig, v => { const rel = v.clone().sub(rig.root.position); const c = Math.cos(-yaw), sn = Math.sin(-yaw); const lz = rel.x * sn + rel.z * c; return lz > rig.pos('Hips').clone().sub(rig.root.position).z * 1 - 0.02 && lz < 0.35 && Math.abs(v.x - hips.x) < 0.3 && v.y < hips.y + 0.05; });
const thighMin = Math.min(...thigh.map(p => p.y)); const sole = Math.min(...bodyPoints(rig, v => true).map(p => p.y));
console.log('SIT END  thigh underside vs seat plane:', mm(thighMin - seat.surfaceY), '| lowest sole vs floor:', mm(sole - floorY), '| pelvis xz vs target:', mm(new THREE.Vector2(hips.x - sit.info.pelvis.x, hips.z - sit.info.pelvis.z).length()));
console.log('feet pinned: left foot travel during transition', mm(slide), ' peak speed', maxSpeed.toFixed(2), 'm/s');
const seated = planSit(rig, clipData, seat, { mode: 'seated' }); seated.evaluate(2.0); const th2 = Math.min(...bodyPoints(rig, v => { const hh = rig.pos('Hips'); return v.y < hh.y + 0.05 && Math.abs(v.x - hh.x) < 0.3 && v.z > hh.z - 0.25 && v.z < hh.z + 0.35 && false; }).map(p => p.y), 1e9);
// seated loop: pelvis stays on the seat for the whole 4.3 s clip
let minPelvisY = 1e9, maxPelvisY = -1e9; for (let t = 0; t < 4.3; t += 0.05) { seated.evaluate(t); const y = rig.pos('Hips').y; minPelvisY = Math.min(minPelvisY, y); maxPelvisY = Math.max(maxPelvisY, y); }
console.log('SEATED loop pelvis y range', minPelvisY.toFixed(3), maxPelvisY.toFixed(3), '(spread', mm(maxPelvisY - minPelvisY) + ')');
// stand up returns to the start of the sit plan
const stand = planSit(rig, clipData, seat, { mode: 'stand' }); stand.evaluate(stand.duration); const idleRef = (() => { rig.root.position.copy(sit.info.root0); rig.root.rotation.set(0, yaw, 0); rig.samplePose([{ role: 'idle', time: 0 }]); return rig.pos('Hips').clone(); })();
stand.evaluate(stand.duration); console.log('STAND END hips vs standing-idle hips', mm(rig.pos('Hips').distanceTo(idleRef)));
