// usage: node tests/dump-frames.mjs <plan> <param> <out.json>   (plan: climb|ladder|stairs|sit)  -> frames for the side-view QA plots
import fs from 'fs';
import { makeRig, clipData, calib, THREE } from './common.mjs';
import { planClimb } from '../npc-interaction/ledge.js';
import { planLadder } from '../npc-interaction/ladder.js';
import { makeBoxLadder } from '../npc-interaction/prototypes.js';
import { planSit } from '../npc-interaction/seat.js';
import { makeFlight, planStairs } from '../npc-interaction/stairs.js';
const [,, kind, param, out] = process.argv; const rig = makeRig(); let plan, times, scene = {};
if (kind === 'climb') { const H = +param; plan = planClimb(rig, clipData, { H, edge: new THREE.Vector3(0, H, 0), approach: [0, 1], floorY: 0 }); times = [0, 0.3, 0.6, 1.2, 1.9, 2.5, 3.1, 3.6, 4.1, plan.duration]; scene = { box: { z0: 0, z1: 1.6, h: H } }; }
if (kind === 'ladder') { const lad = makeBoxLadder({ spacing: 0.28, rungs: 14, center: new THREE.Vector3(0, 0, 0), face: [0, 1] }); plan = planLadder(rig, clipData, lad.spec, { cycles: 3, startRung: 1 }); times = [0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.4, 1.8, 2.0, 2.2]; scene = { ladder: { z: 0, rungs: lad.spec.rungHeights, top: lad.spec.top, wall: 0.2 } }; }
if (kind === 'sit') { const b = calib('wooden_bench'), se = b.seat; const front = new THREE.Vector3(se.slots[0].x, 0, se.center[2] - se.halfDepth); plan = planSit(rig, clipData, { surfaceY: se.surfaceHeight, frontPoint: front, facing: se.facing, depth: se.halfDepth * 2, floorY: 0 }, { mode: 'sit' }); times = [0, 0.2, 0.4, 0.6, 0.8, 1.0, 1.1, 1.25]; scene = { rects: [[se.center[2] - se.halfDepth, se.center[2] + se.halfDepth, se.surfaceHeight - 0.04, se.surfaceHeight], [se.center[2] + se.halfDepth - 0.05, se.center[2] + se.halfDepth, se.surfaceHeight, b.seat.backrestTop]] }; }
if (kind === 'stairs') { const c = calib('stair'); const fl = makeFlight(c.stairs.flights[0], 0); plan = planStairs(rig, clipData, fl); const st = plan.info.stepTime; times = [1.5, 1.5 + st * 0.25, 1.5 + st * 0.5, 1.5 + st * 0.75, 1.5 + st, 1.5 + st * 1.5, 1.5 + st * 2, 1.5 + st * 2.5, 1.5 + st * 3, 1.5 + st * 3.5]; scene = { rects: fl.treads.map(t => [t.min.z, t.max.z, t.y - 0.04, t.y]) }; }
const frames = times.map(t => { plan.evaluate(t); const pts = rig.meshPoints(null, 6).map(p => [+p.z.toFixed(3), +p.y.toFixed(3)]); const b = n => { const p = rig.pos(n); return [+p.z.toFixed(3), +p.y.toFixed(3)]; }; return { t, pts, hands: [b('LeftHand'), b('RightHand')], feet: [b('LeftFoot'), b('RightFoot')] }; });
fs.writeFileSync(out, JSON.stringify({ frames, scene }));
