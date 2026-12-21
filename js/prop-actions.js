import * as T from 'three';
import { planLadder, planStairs, makeFlight } from '../data/models/npc/npc_core_001/npc-interaction/index.js';
const V = T.Vector3;
export function registerProp(world, model, url) {
  model.updateWorldMatrix(true, true);
  const point = (x, y, z) => model.localToWorld(new V(x, y, z));
  const forward = new V(0, 0, 1).transformDirection(model.matrixWorld);
  const add = (kind, start, dir, extra = {}) =>
    (world.actions ??= []).push({ kind, start, direction: dir, model, ...extra });
  if (/wooden_bench.glb$/i.test(url)) {
    for (const [slot, x] of [-73, 73].entries()) add('bench', point(x, 0.34, -126), forward, { slot });
  } else if (/stair.glb$/i.test(url)) {
    add('stairs', point(30, -101.585, -161), forward);
    add('stairs', point(110, 300, -135), forward, { down: true });
  } else if (/fence.*glb$/i.test(url)) {
    // Individual panels have separate collision proxies for posts and trim.
    model.traverse((m) => {
      if (!m.isMesh || m.material?.name !== 'fance') return;
      const box = new T.Box3().setFromObject(m, true);
      box.max.y += 0.08;
      world.climbables.push(box);
    });
  } else if (/plastic_crates.glb$/i.test(url)) {
    world.climbables.push(new T.Box3().setFromObject(model, true));
  }
}
export function addLadder(world, x, y, z, h) {
  const steel = new T.MeshStandardMaterial({ color: 0xd59430, roughness: 0.55, metalness: 0.35 });
  for (const side of [-1, 1]) world.box(x + side * 0.34, y, z, 0.056, h + 0.79, 0.065, steel, false);
  for (let i = 1; i <= 10; i++) world.box(x, y + 0.32 * i - 0.025, z, 0.67, 0.05, 0.055, steel, false);
  const bottom = new V(x, y, z - 0.51),
    top = new V(x, y + h, z + 0.78);
  const ladder = {
    center: new V(x, y, z),
    face: [0, 1],
    spacing: 0.32,
    rungHeights: Array.from({ length: 10 }, (_, i) => y + 0.32 * (i + 1)),
    width: 0.68,
    rungRadius: 0.025,
  };
  for (const down of [false, true])
    (world.actions ??= []).push({
      kind: 'ladder',
      direction: new V(0, 0, 1),
      down,
      start: down ? top : bottom,
      bottom,
      top,
      ladder,
    });
}
export function nearAction(p, seat = false) {
  let pick = null,
    dist = seat ? 1.6 : 1.12;
  for (const a of p.world.actions || []) {
    if ((a.kind === 'bench') !== seat || (a.model && !a.model.parent)) continue;
    const d = a.start.distanceTo(p.pos);
    if (d < dist) {
      pick = a;
      dist = d;
    }
  }
  return pick;
}
// Join the fitted contact plans at the turn and at the mount/dismount.
function walk(rig, a, b, yaw, time) {
  return {
    duration: time,
    evaluate(t) {
      rig.root.position.lerpVectors(a, b, T.MathUtils.smoothstep(t, 0, time));
      rig.root.rotation.set(0, yaw, 0);
      rig.samplePose([{ role: 'walk', time: t % rig.clips.walk.duration }]);
    },
  };
}
function sequence(parts, reverse = false) {
  const duration = parts.reduce((sum, v) => sum + v.duration, 0);
  return {
    duration,
    evaluate(t) {
      if (reverse) t = duration - t;
      for (const part of parts) {
        if (t <= part.duration || part === parts.at(-1)) return part.evaluate(Math.min(t, part.duration));
        t -= part.duration;
      }
    },
  };
}
export function ladderPlan(rig, data, a) {
  const loop = planLadder(rig, data, a.ladder, { cycles: 3, startRung: 0 });
  const mount = loop.root(0).pos;
  const last = loop.root(loop.duration).pos;
  // The step off the top should start from the final rung, without
  // carrying the ladder take's authored root offset into the walk clip.
  const edge = a.top.clone().add(new V(0, 0, -0.83));
  const pull = {
    duration: 0.95,
    evaluate(t) {
      const u = T.MathUtils.smoothstep(t, 0, 0.95);
      rig.root.position.lerpVectors(last, edge, u);
      rig.root.rotation.set(0, 0, 0);
      rig.samplePose([
        { role: 'crouch_idle', time: 0, weight: 1 - u },
        { role: 'idle', time: 0, weight: u },
      ]);
      for (const side of ['Left', 'Right'])
        rig.ikPalm(side, edge.clone().add(new V(side === 'Left' ? 0.23 : -0.23, 0.07, 0)), { weight: 1 - u });
    },
  };
  return sequence([walk(rig, a.bottom, mount, 0, 0.25), loop, pull, walk(rig, edge, a.top, 0, 0.47)], a.down);
}
export function stairPlan(rig, data, prop, action) {
  const flights = prop.calib.stairs.flights.map((f) =>
    planStairs(rig, data, makeFlight(f, prop.floorY, { position: prop.position, yaw: prop.yaw }), {
      stepTime: 0.32,
    }),
  );
  const [first, last] = flights;
  const turn = walk(rig, first.root(first.duration).pos, last.root(0).pos, prop.yaw + Math.PI / 2, 0.66);
  const finish = last.root(last.duration).pos;
  const top = finish.clone().setY(prop.floorY + prop.calib.stairs.flights.at(-1).treads.at(-1).y);
  return sequence([first, turn, last, walk(rig, finish, top, prop.yaw + Math.PI, 0.18)], action === 'down');
}
