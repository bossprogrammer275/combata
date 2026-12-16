import { makeRig, clipData, mm, THREE } from './common.mjs';
import { planVault, planStepUp } from '../npc-interaction/vault.js';
import { resolveObstacle } from '../npc-interaction/resolver.js';
const rig = makeRig();
function pen(pts, box) { let w = 0; for (const p of pts) { if (p.x < box.minX || p.x > box.maxX || p.z < box.minZ || p.z > box.maxZ || p.y > box.H || p.y < 0) continue; w = Math.max(w, Math.min(box.H - p.y, p.x - box.minX, box.maxX - p.x, p.z - box.minZ, box.maxZ - p.z)); } return w; }
for (const [H, D] of [[0.6, 0.5], [0.8, 0.5], [1.0, 0.6], [1.2, 0.4]]) {
  const ob = { H, depth: D, edge: new THREE.Vector3(0, H, 0), approach: [0, 1], floorY: 0, length: 3 }; const r = resolveObstacle(H, D); const plan = planVault(rig, clipData, ob);
  const box = { minX: -1.5, maxX: 1.5, minZ: 0, maxZ: D, H }; let worst = 0, below = 0, nanF = 0; const N = Math.round(plan.duration / 0.025);
  for (let i = 0; i <= N; i++) { plan.evaluate(plan.duration * i / N); const pts = rig.meshPoints(null, 3); if (pts.some(p => !isFinite(p.y))) nanF++; worst = Math.max(worst, pen(pts, box)); below = Math.max(below, -Math.min(...pts.map(p => p.y))); }
  plan.evaluate(plan.duration); const endSole = Math.min(...rig.meshPoints(null, 2).map(p => p.y));
  let handErr = 0; for (const pin of plan.pins) { if (!plan.info.handsPlanted) continue; plan.evaluate(pin.tMid); handErr = Math.max(handErr, rig.palm(pin.side).distanceTo(pin.target(0))); }
  console.log(`H=${H} depth=${D} -> ${r.kind.padEnd(7)} | body-in-obstacle ${mm(worst)} | below floor ${mm(below)} | landing soles vs floor ${mm(endSole)} | hands ${plan.info.handsPlanted ? 'planted on top, palm error ' + mm(handErr) : 'free (body arcs above arm reach: ' + plan.info.shoulderToTop.toFixed(2) + ' m from the top)'} | arc height ${plan.info.arcHeight.toFixed(2)} m | NaN ${nanF}`);
}
for (const H of [0.3, 0.4, 0.5, 0.6]) { const ob = { H, depth: 0.6, edge: new THREE.Vector3(0, H, 0), approach: [0, 1], floorY: 0 }; const plan = planStepUp(rig, clipData, ob); let worst = 0, nanF = 0; const box = { minX: -0.4, maxX: 0.4, minZ: 0, maxZ: 0.6, H }; const N = Math.round(plan.duration / 0.025); let reach = 0;
  for (let i = 0; i <= N; i++) { plan.evaluate(plan.duration * i / N); const pts = rig.meshPoints(null, 3); if (pts.some(p => !isFinite(p.y))) nanF++; worst = Math.max(worst, pen(pts, box)); }
  console.log(`step-up H=${H}: body-in-step ${mm(worst)} | NaN ${nanF} | duration ${plan.duration.toFixed(2)}s`); }
for (const h of [0.2, 0.5, 0.9, 1.25, 1.6, 2.2, 2.6, 2.9, 3.5]) console.log('resolve', h, '->', resolveObstacle(h, 0.5).kind);
