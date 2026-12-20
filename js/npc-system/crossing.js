import * as THREE from 'three';
import { Plan, ss, fade } from '../../data/models/npc/npc_core_001/npc-interaction/plan.js';

// Both NPCs and players use the actual face under the approach line. Never
// promote an arbitrary wall, vehicle or unreviewed sidecar into a climb.
export function findCrossing(world, start, yaw, radius = 0.42) {
  const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  const reviewed = world.findTraversalCandidateHit?.(start, yaw, 1.8);
  const candidates = new Set(world.climbables || []);
  if (
    reviewed?.candidate?.accepted &&
    !reviewed.candidate.requiresReview &&
    reviewed.candidate.actionCandidate === 'obstacle-climb'
  )
    candidates.add(reviewed.collider);
  let best = null;
  for (const collider of candidates) {
    const { min, max } = collider;
    const height = max.y - start.y;
    if (height < 0.55 || height > 2.75 || min.y > start.y + 0.32) continue;
    const axis = max.x - min.x < max.z - min.z ? 'x' : 'z';
    const across = axis === 'x' ? 'z' : 'x';
    if (
      Math.abs(forward[axis]) < 0.55 ||
      start[across] < min[across] + 0.19 ||
      start[across] > max[across] - 0.19
    )
      continue;
    const depth = max[axis] - min[axis];
    if (depth > 1.23) continue;
    const sign = Math.sign(forward[axis]);
    const edge = start.clone();
    edge[axis] = sign > 0 ? min[axis] : max[axis];
    const distance = sign * (edge[axis] - start[axis]);
    if (distance < 0.12 || distance > 1.8 || distance >= (best?.distance ?? Infinity)) continue;
    const direction = new THREE.Vector3();
    direction[axis] = sign;
    const end = edge.clone().addScaledVector(direction, depth + radius + 0.32);
    end.y = world.groundHeightAt(end.x, end.z, start.y + 0.6);
    if (!Number.isFinite(end.y) || Math.abs(start.y - end.y) > 0.65) continue;
    if (!world.isCapsuleClearAt(end, radius)) continue;
    let blocked = false;
    for (let d = -0.34; d <= depth + radius; d += 0.2) {
      const above = edge
        .clone()
        .addScaledVector(direction, d)
        .setY(max.y + 0.035);
      if (!world.isCapsuleClearAt(above, radius, 1.45)) {
        blocked = true;
        break;
      }
    }
    if (!blocked) best = { collider, start: start.clone(), end, edge, direction, distance, height, depth };
  }
  return best;
}

// Climbing.fbx ends on the ledge. Blend the tucked pose into the falling
// phase of Jumping.fbx, then absorb the landing with the crouch take.
// Phase times are normalized to the source clips, distances are metres.
export function planCrossing(rig, crossing) {
  const { start, end, edge, direction, distance, height, depth } = crossing;
  const yaw = Math.atan2(direction.x, direction.z);
  const lateral = new THREE.Vector3(direction.z, 0, -direction.x);
  const vault = height < 1.24;
  const approach = Math.max(0.1, (distance - 0.48) / 2.1);
  const pull = vault ? 0.55 : 0.95 + 0.64 * (height - 1.24);
  const travel = 0.34 + depth * 0.34;
  const fall = Math.sqrt((2 * (edge.y + height + 0.08 - end.y)) / 12);
  const land = approach + pull + travel + fall;
  const top = edge.y + height;
  const duration = land + 0.37;
  const progress = (t, a, b) => ss((t - a) / (b - a));
  const clipStart = THREE.MathUtils.clamp(0.49 - (height - 1.35) * 0.24, 0.16, 0.49);
  const clipTime = (u) => rig.clips.obstacle_climb.duration * THREE.MathUtils.lerp(clipStart, 0.82, u);
  const layer = (role, time, weight = 1) => ({ role, time, weight });
  const layers = (t) => {
    const u = (t - approach) / pull;
    if (t <= approach) return [layer(distance > 0.8 ? 'walk' : 'idle', t)];
    if (t >= land) {
      const b = progress(t, land + 0.06, duration);
      return [layer('crouch_idle', 0, 1 - b), layer('idle', t - land, b)];
    }
    const plant = progress(u, 0, 0.24);
    const release = progress(t, approach + pull, approach + pull + travel + 0.12);
    const tuck = progress(t, land - 0.16, land);
    return [
      layer('idle', 0, 1 - plant),
      layer('obstacle_climb', clipTime(ss(u)), plant * (1 - release)),
      layer('jump_idle', 0.93 - 0.25 * progress(t, land - fall, land), release * (1 - tuck)),
      layer('crouch_idle', 0, release * tuck),
    ].filter((l) => l.weight > 0);
  };
  const root = (t) => {
    if (t < approach)
      return {
        pos: start.clone().lerp(edge.clone().addScaledVector(direction, -0.48), ss(t / approach)),
        yaw,
      };
    const u = (t - approach) / pull;
    const over = progress(t, approach + pull * 0.91, land - fall * 0.7);
    const reach = progress(u, 0.38, 1);
    const along = -0.48 + 0.59 * reach + (depth + 0.42) * over;
    const pos = edge.clone().addScaledVector(direction, along);
    const falling = THREE.MathUtils.clamp((t - land + fall) / fall, 0, 1);
    pos.lerp(end, ss(falling));
    pos.y = start.y + (height + 0.08) * progress(u, 0.12, 1);
    if (falling > 0) pos.y = THREE.MathUtils.lerp(top + 0.08, end.y, falling * falling);
    return { pos, yaw };
  };
  // The raw climb take already moves the hips vertically. Cancel that
  // displacement against the physical arc while preserving the tucked pose.
  const hips = (t) => {
    if (t <= approach || t >= land) return null;
    const u = (t - approach) / pull;
    const stance = 0.96 - 0.45 * progress(u, 0.32, 1);
    const lift = Math.max(0, height - 1.65) * progress(u, 0, 0.29) * (1 - progress(u, 0.29, 0.72));
    const desired = rig.root.position.y + stance + lift;
    const head = rig.pos('Head');
    const depthAtHead = head.clone().sub(edge).dot(direction);
    const delta = desired - rig.pos('Hips').y;
    // Clear the brow before leaning across and lift the leading knee
    // over the lip before extending the leg on the far side.
    const clear =
      Math.max(0, top + 0.21 - head.y - delta) *
      progress(depthAtHead, -0.37, -0.15) *
      (1 - progress(depthAtHead, depth + 0.18, depth + 0.44));
    return new THREE.Vector3(0, (delta + clear) * fade(t, approach, land, 0.06, 0.13), 0);
  };
  const pins = ['Left', 'Right'].map((side, i) => {
    const point = edge
      .clone()
      .addScaledVector(direction, Math.min(0.08, depth * 0.5))
      .addScaledVector(lateral, i ? -0.21 : 0.21)
      .setY(top + 0.035);
    return {
      kind: 'palm',
      side,
      target: () => point,
      weight: (t) => fade(t, approach + 0.025 + i * 0.04, approach + pull + 0.08 - i * 0.06, 0.14, 0.18),
    };
  });
  for (const limb of ['LeftFoot', 'RightFoot']) {
    pins.push({
      kind: 'bone',
      limb,
      weight: (t) => fade(t, approach, approach + pull + 0.16, 0.1, 0.16),
      target: () => {
        const foot = rig.pos(limb);
        const d = foot.clone().sub(edge).dot(direction);
        if (d > -0.17 && foot.y < top + 0.12) {
          const plant = progress(foot.y, top - 0.33, top + 0.06);
          foot.addScaledVector(direction, (-0.17 - d) * (1 - plant));
          foot.y += (top + 0.12 - foot.y) * plant;
        }
        return foot;
      },
    });
  }
  return new Plan(rig, { name: vault ? 'vault' : 'mantle', duration, layers, root, hips, pins });
}
