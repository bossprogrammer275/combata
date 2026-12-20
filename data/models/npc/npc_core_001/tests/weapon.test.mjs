// Headless numeric verification of the gun <-> no gun system on the real rig + real AK model.
import fs from 'fs';
import assert from 'node:assert/strict';
import { THREE, loadFBX, loadGLB } from '../tools/node-shims.mjs';
import { NPCRig } from '../npc-interaction/rig.js';
import { WeaponSystem, buildGun } from '../npc-interaction/weapon.js';
import { CLIP_FILES, LOCO } from '../npc-interaction/profile.js';
const root = new URL('..', import.meta.url).pathname; const dir = root + 'animations/';
const model = loadFBX(dir + 'Idle.fbx'); const rig = new NPCRig(model);
for (const [role, f] of Object.entries(CLIP_FILES)) rig.addClip(role, f === 'Idle' ? model.animations[0] : loadFBX(dir + f + '.fbx').animations[0], { stripXZ: true });
const calib = JSON.parse(fs.readFileSync(root + 'calibration/ak47.calib.json')); const gltf = await loadGLB(root + 'models/' + calib.source);
const gun = buildGun(gltf.scene, calib); const ws = new WeaponSystem(rig, gun, calib);
const mm = x => (x * 1000).toFixed(2) + ' mm';
function frame(dt, tIdle) {
  ws.tick(dt); const r = ws.roles(); const a = ws.armedBlend; const layers = [];
  if (a < 1) layers.push({ role: r === LOCO.armed && a >= 1 ? r.idle : 'idle', time: tIdle % 4, weight: 1 - a });
  if (a > 0) layers.push({ role: 'rifle_aim_idle', time: tIdle % 3, weight: a });
  rig.samplePose(layers); return ws.apply();
}
// reference unarmed pose
rig.samplePose([{ role: 'idle', time: 0 }]); const ref = {}; for (const n of Object.keys(rig.bones)) ref[n] = rig.pos(n).clone();
let t = 0; const dt = 1 / 60; const log = [];
const phase = (label) => log.push(label);
console.log('state', ws.state);
ws.equip(); let minHandGunErr = 1e9; const samples = [];
while (ws.state === 'equipping') { frame(dt, t); t += dt; if (Math.abs(ws.t - 0.30) < dt / 2 || Math.abs(ws.t - 0.6) < dt / 2 || Math.abs(ws.t - 0.9) < dt / 2) samples.push({ t: +ws.t.toFixed(2), armed: +ws.armedBlend.toFixed(2), rightIK: +ws.rightIK.toFixed(2), gunBlend: +ws.handBlend.toFixed(2), rightPalmToGrip: mm(rig.palm('Right').distanceTo(ws.anchorWorld('grip'))) }); }
frame(dt, t); t += dt;
console.log('after equip: state', ws.state);
const W = ws.gunWorld; const fore = ws.anchors.foregripPalm.clone().applyMatrix4(W);
console.log('ARMED  right palm -> grip anchor error:', mm(rig.palm('Right').distanceTo(ws.anchorWorld('grip'))), '| left palm -> foregrip error:', mm(rig.palm('Left').distanceTo(fore)));
const f = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(W)); console.log('bore pitch', THREE.MathUtils.radToDeg(Math.asin(f.y)).toFixed(2), 'deg, muzzle', ws.anchorWorld('muzzle').toArray().map(v => v.toFixed(3)).join(','));
console.log('equip samples', JSON.stringify(samples));
// a few armed frames: check hands stay locked while the clip loops
let worstR = 0, worstL = 0; for (let i = 0; i < 180; i++) { frame(dt, t); t += dt; const Wg = ws.gunWorld; worstR = Math.max(worstR, rig.palm('Right').distanceTo(ws.anchorWorld('grip'))); worstL = Math.max(worstL, rig.palm('Left').distanceTo(ws.anchors.foregripPalm.clone().applyMatrix4(Wg))); }
console.log('ARMED 3 s loop: worst right palm err', mm(worstR), ' worst left palm err', mm(worstL));
ws.fire(); for (let i = 0; i < 10; i++) frame(dt, t += dt); console.log('recoil kick applied, muzzle', ws.anchorWorld('muzzle').toArray().map(v => v.toFixed(3)).join(','));
for (let i = 0; i < 30; i++) frame(dt, t += dt);
ws.unequip(); while (ws.state === 'unequipping') { frame(dt, t); t += dt; }
frame(dt, t); // settled unarmed frame at a known idle time to compare with pure idle
const idleT = (t) % 4; rig.samplePose([{ role: 'idle', time: idleT }]); const refNow = {}; for (const n of Object.keys(rig.bones)) refNow[n] = rig.pos(n).clone();
ws.tick(0); const lay = [{ role: 'idle', time: idleT, weight: 1 }]; rig.samplePose(lay); ws.apply();
let worst = 0, wn = ''; for (const n of Object.keys(rig.bones)) { const d = rig.pos(n).distanceTo(refNow[n]); if (d > worst) { worst = d; wn = n; } }
console.log('AFTER UNEQUIP: state', ws.state, '| worst bone deviation from pure Idle pose:', mm(worst), '(' + wn + ')');
const sl = ws.slingPose(); console.log('gun on sling: grip anchor to sling socket distance', mm(ws.anchorWorld('grip').distanceTo(sl.p)));

// Check actual skinned vertices. Testing only the virtual anchors missed a
// frame-order bug where the anchors lined up but the mesh was 19 cm away.
const bounds = new THREE.Box3(), point = new THREE.Vector3();
const inverse = ws.gunWorld.clone().invert();
gun.traverse(mesh => {
  if (!mesh.isMesh) return;
  for (let i=0; i<mesh.geometry.attributes.position.count; i++) {
    mesh.getVertexPosition(i,point);
    bounds.expandByPoint(point.applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse));
  }
});
assert.ok(Math.abs(bounds.max.z - ws.anchors.muzzle.z) < .002);
assert.ok(Math.abs(bounds.min.z - ws.anchors.buttPad.z) < .002);
assert.ok(Math.abs(bounds.getCenter(point).x) < .01);
assert.ok(worstR < .003 && worstL < .01);
