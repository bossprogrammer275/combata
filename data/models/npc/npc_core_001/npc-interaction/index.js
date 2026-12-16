// NPC interaction system facade: identify props, load their calibration, and build the right Plan for what the NPC wants to do.
import * as THREE from 'three';
export { NPCRig, NPC_HEIGHT } from './rig.js';
export { Plan } from './plan.js';
export { solveTwoBone } from './ik.js';
export { WeaponSystem, buildGun } from './weapon.js';
export { analyzeProp } from './prop-analyzer.js';
export { planSit } from './seat.js';
export { makeFlight, reverseFlight, planStairs } from './stairs.js';
export { planLadder, reversePlan } from './ladder.js';
export { planClimb, analyzeClimbClip } from './ledge.js';
export { planVault, planStepUp } from './vault.js';
export { resolveObstacle, LIMITS } from './resolver.js';
export { CLIP_FILES, LOCO } from './profile.js';
export { makeBoxLadder, makeBoxObstacle, LEDGE_HEIGHTS } from './prototypes.js';
import { planSit } from './seat.js'; import { makeFlight, reverseFlight, planStairs } from './stairs.js';
import { planLadder, reversePlan } from './ladder.js'; import { planClimb } from './ledge.js'; import { planVault, planStepUp } from './vault.js'; import { resolveObstacle } from './resolver.js';

/** A calibrated prop placed in the world. `calib` is a *.calib.json (metres, model space). */
export class PropInstance {
  constructor(calib, position = new THREE.Vector3(), yaw = 0) { this.calib = calib; this.position = position.clone(); this.yaw = yaw; this.type = calib.type; }
  toWorld(p) { const c = Math.cos(this.yaw), s = Math.sin(this.yaw); return new THREE.Vector3(p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c).add(this.position); }
  dirToWorld(d) { const c = Math.cos(this.yaw), s = Math.sin(this.yaw); return [d[0] * c + d[1] * s, -d[0] * s + d[1] * c]; }
  // Calibration floorY is the measured local Y of the lowest source vertex.
  // World asset placement raises the model origin by the inverse of that offset.
  get floorY() { return this.position.y + (Number(this.calib.floorY) || 0); }
}

/**
 * Build the plan for an NPC action on a prop.
 *  seat:     {action:'sit'|'stand'|'seated', slot:0}
 *  stairs:   {action:'up'|'down', flight:0}
 *  ladder:   {action:'up'|'down', cycles}
 *  obstacle: {action:'cross', approach:[x,z] (unit, from the NPC towards the obstacle)}  -> resolver picks walk / step_up / vault / climb / blocked
 */
export function planInteraction(rig, clipData, prop, req = {}) {
  const c = prop.calib;
  if (c.type === 'seat') {
    const s = c.seat; const slot = s.slots[req.slot ?? 0]; const facing = prop.dirToWorld(s.facing);
    const front = prop.toWorld([slot.x, 0, s.center[2] + (s.facing[1] < 0 ? -1 : 1) * s.halfDepth]); front.y = prop.floorY;
    return planSit(rig, clipData, { surfaceY: prop.floorY + s.surfaceHeight, frontPoint: front, facing, depth: s.halfDepth * 2, floorY: prop.floorY }, { mode: req.action === 'stand' ? 'stand' : req.action === 'seated' ? 'seated' : 'sit' });
  }
  if (c.type === 'stairs') {
    const fl = c.stairs.flights[req.flight ?? 0]; const up = makeFlight(fl, prop.floorY, { position: prop.position, yaw: prop.yaw });
    return planStairs(rig, clipData, req.action === 'down' ? reverseFlight(up) : up);
  }
  if (c.type === 'ladder') {
    const L = c.ladder; const face = prop.dirToWorld(req.face ?? [0, 1]); const spec = { center: prop.toWorld([L.center?.[0] ?? 0, 0, L.center?.[2] ?? 0]), face, spacing: L.spacing, rungHeights: L.rungHeights.map(h => prop.floorY + h), width: L.width ?? 0.45, rungRadius: L.rungRadius ?? 0.016 };
    const up = planLadder(rig, clipData, spec, { cycles: req.cycles ?? 3, startRung: req.startRung ?? 1 }); return req.action === 'down' ? reversePlan(up) : up;
  }
  if (c.type === 'obstacle') {
    const part = c.parts ? c.parts[req.part ?? 0] : null; const O = part ? part.obstacle : c.obstacle, H = O.topHeight, D = O.depth, a = req.approach ?? [0, 1]; const kind = resolveObstacle(H, D).kind;
    const b = part ? O.bounds : c.bounds; const mid = [(b.min[0] + b.max[0]) / 2, 0, (b.min[2] + b.max[2]) / 2];
    // near edge: the obstacle face the NPC walks into. depthAxis tells which horizontal axis is the thin one.
    const wa = prop.dirToWorld(O.depthAxis === 'z' ? [0, 1] : [1, 0]); const sign = Math.sign(a[0] * wa[0] + a[1] * wa[1]) || 1; const approach = [wa[0] * sign, wa[1] * sign];
    const halfD = D / 2; const centre = prop.toWorld(mid); const edge = centre.clone().addScaledVector(new THREE.Vector3(approach[0], 0, approach[1]), -halfD).setY(prop.floorY + H);
    const ob = { H, depth: D, edge, approach, floorY: prop.floorY, length: O.length }; const plan = kind === 'climb' ? planClimb(rig, clipData, ob) : kind === 'vault' ? planVault(rig, clipData, ob) : kind === 'step_up' ? planStepUp(rig, clipData, ob) : null;
    return plan ? Object.assign(plan, { resolved: kind }) : { resolved: kind, plan: null, reason: resolveObstacle(H, D).reason };
  }
  throw new Error('unknown prop type ' + c.type);
}
