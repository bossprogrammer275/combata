import fs from 'fs';
import { THREE, loadFBX, loadGLB } from '../tools/node-shims.mjs';
import { NPCRig } from '../npc-interaction/rig.js';
import { CLIP_FILES } from '../npc-interaction/profile.js';
export const ROOT = new URL('..', import.meta.url).pathname;
export function makeRig() {
  const dir = ROOT + 'npc_core_001/animations/'; const model = loadFBX(dir + 'Idle.fbx'); const rig = new NPCRig(model);
  for (const [role, f] of Object.entries(CLIP_FILES)) rig.addClip(role, f === 'Idle' ? model.animations[0] : loadFBX(dir + f + '.fbx').animations[0], { stripXZ: true });
  return rig;
}
export const clipData = JSON.parse(fs.readFileSync(ROOT + 'calibration/clip-calibration.json'));
export const calib = n => JSON.parse(fs.readFileSync(ROOT + `calibration/${n}.calib.json`));
export const mm = x => (x * 1000).toFixed(1) + ' mm';
/** lowest world Y of the skinned body+shoes (soles) and of selected region */
export function bodyPoints(rig, filter) { const v = new THREE.Vector3(), out = []; for (const s of rig.skinned) { if (!['baseobj', 'male_casualsuit01obj', 'shoes01obj'].includes(s.name)) continue; s.skeleton.update(); const p = s.geometry.attributes.position; for (let i = 0; i < p.count; i += 2) { s.getVertexPosition(i, v); v.applyMatrix4(s.matrixWorld); if (!filter || filter(v)) out.push(v.clone()); } } return out; }
export { THREE };
