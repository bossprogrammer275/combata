import * as T from 'three';
import { planLadder, makeFlight } from '../data/models/npc/npc_core_001/npc-interaction/index.js';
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
    const deck = world.stairLanding;
    const top = point(110, 300, -142);
    const landing = !!deck && Math.abs(deck.x-top.x) <= deck.width/2 &&
      Math.abs(deck.z-top.z) <= deck.depth/2+.28 && Math.abs(deck.y-top.y)<.04;
    const turn = landing && deck.turn;
    add('stairs', point(30, -101.585, -157), forward, { down:false, landing, turn });
    if (landing) top.addScaledVector(forward,-.95);
    add('stairs', top, forward, { down:true, landing, turn });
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
      const weight = Math.sin(Math.PI * t / time);
      rig.samplePose([{ role: 'walk', time: t % rig.clips.walk.duration, weight },
        { role: 'idle', time: 0, weight: 1-weight }]);
    },
  };
}
// Walk from the actual approach position to the first contact. Keep this
// segment on the same reversible clock so releasing the key also pauses it.
export function withApproach(rig, origin, plan) {
  const entry = plan.down ? plan.duration : 0;
  plan.evaluate(entry);
  const target = rig.root.position.clone();
  const distance = origin.distanceTo(target);
  if (distance < .025) return plan;
  const time = Math.max(.16, distance / 1.65);
  const yaw = rig.root.rotation.y;
  const segment = walk(rig, origin, target, yaw, time);
  return {
    ...plan, duration: plan.duration + time,
    evaluate(t, turn = plan.down ? 1 : 0) {
      const approach = plan.down ? this.duration - t : t;
      if (approach >= time) return plan.evaluate(plan.down ? t : t-time, turn);
      segment.evaluate(approach);
      if (plan.turnInPlace) rig.root.rotation.y += Math.PI * (turn - Number(plan.down));
      rig.update();
    },
  };
}

function sequence(parts) {
  const duration = parts.reduce((sum, v) => sum + v.duration, 0);
  return {
    duration,
    evaluate(t) {
      for (const part of parts) {
        if (t <= part.duration || part === parts.at(-1)) return part.evaluate(Math.min(t, part.duration));
        t -= part.duration;
      }
    },
  };
}
export function ladderPlan(rig, data, a) {
  const loop = planLadder(rig, data, a.ladder, { cycles: 3, startRung: 0 });
  // The ladder clip faces backwards and stores its rise on the hips.
  // Move that rise into the root so the camera does not drop every cycle.
  // Keep the actual world-space contacts intact.
  const climb = {
    duration: loop.duration,
    evaluate(t) {
      loop.evaluate(t);
      const hips = rig.pos('Hips');
      const phase = t - Math.floor(t / loop.info.T + 1e-9) * loop.info.T;
      const rise = rig.rootMotionAt('ladder_climb_up', phase).y;
      rig.root.position.y += rise;
      rig.root.updateMatrixWorld(true);
      rig.offsetHips(hips.sub(rig.pos('Hips')));
    },
  };
  // Re-express the ladder endpoints in the walking frame before blending
  // so the pelvis never rotates through the rails on a clip change.
  function endpoint(t) {
    climb.evaluate(t);
    const hips = rig.pos('Hips'), rotation = rig.quat('Hips');
    rig.root.rotation.set(0,0,0);
    rig.update();
    rig.offsetHips(hips.sub(rig.pos('Hips')));
    rig.setWorldQuaternion('Hips',rotation);
    return { root: rig.root.position.clone(), hips: rig.bone('Hips').position.clone(),
      joints: Object.values(rig.bones).map(b => [b, b.quaternion.clone()]) };
  }
  const mount = endpoint(0), last = endpoint(loop.duration);
  function blend(pose, weight) {
    for (const [bone, q] of pose.joints) bone.quaternion.slerp(q,weight);
    rig.bone('Hips').position.lerp(pose.hips,weight);
    rig.update();
  }
  const approach = {
    duration: .48,
    evaluate(t) {
      const u = T.MathUtils.smoothstep(t,0,this.duration);
      rig.root.position.lerpVectors(a.bottom, mount.root, u);
      rig.root.rotation.set(0,0,0);
      rig.samplePose([{role:'idle', time:0}]);
      blend(mount,u);
    },
  };
  // Enter Climbing.fbx at its first edge hold. These measurements are
  // from the same top plane and contact analysis as the ledge controller.
  const role = 'obstacle_climb';
  const start = 1.85, end = rig.clips[role].duration;
  const lip = a.ladder.center.clone().setY(a.top.y);
  lip.z += .28;
  const stand = lip.clone().add(new V(0,0,.3));
  const pull = {
    duration: 1.95,
    evaluate(t) {
      const u = t / this.duration, smooth = T.MathUtils.smoothstep;
      const time = T.MathUtils.lerp(start,end,Math.min(1,u/.78));
      const motion = rig.rootMotionAt(role,time);
      const enter = smooth(u,0,.22), leave = smooth(u,.78,1);
      const clip = new V(motion.x, -2.379, motion.z-.127).add(lip);
      rig.root.position.copy(last.root).lerp(stand,smooth(u,.06,1));
      rig.root.rotation.set(0,0,0);
      rig.samplePose([{role,time,weight:1-leave},{role:'idle',time:0,weight:leave}]);
      // Apply the clip's translation to the skeleton, keeping the camera's
      // path continuous across both ends of the change of coordinate frame.
      rig.offsetHips(clip.sub(rig.root.position).multiplyScalar(1-leave));
      blend(last,1-enter);
      for (const side of ['Left','Right']) {
        const sign = side==='Left' ? 1 : -1;
        const grip = lip.clone().add(new V(sign*.245,.035,.03));
        const hold = enter * (1-smooth(time,sign>0 ? 2.32 : 2.62,sign>0 ? 2.56 : 2.92));
        if (hold>0) rig.ikPalm(side,grip,{weight:hold});
        const plant = sign>0 ? smooth(time,2.52,2.78) : smooth(time,3.12,3.46);
        if (plant>0) {
          const target = stand.clone().add(new V(sign*.105,.093,sign>0 ? -.11 : .015));
          rig.ik(side+'Foot',target,{weight:plant*(1-leave)});
        }
      }
    },
  };
  const plan = sequence([approach, climb, pull, walk(rig, stand, a.top, 0, .28)]);
  return Object.assign(plan, { manual:true, down:a.down, stepTime:loop.info.T/2 });
}
// One continuous path through the measured treads and landing. Time always
// increases uphill. A planted foot stays on its tread until the other lands.
export function stairPlan(rig, prop, request) {
  const flights = prop.calib.stairs.flights.map(f =>
    makeFlight(f, prop.floorY, { position: prop.position, yaw: prop.yaw }));
  const points = [flights[0].treadPoint(-1).setY(prop.floorY)];
  for (const [index, flight] of flights.entries()) {
    const from = points.at(-1), to = flight.treads[0].center;
    const span = Math.hypot(to.x - from.x, to.z - from.z);
    // On the test switchback, arc around the end of the handrail.
    const previous = flights[index-1];
    if (request.turn && previous && previous.dir.dot(flight.dir) < -.95) {
      const across = to.clone().sub(from).setY(0);
      across.addScaledVector(previous.dir, -across.dot(previous.dir));
      const radius = across.length()/2;
      const centre = from.clone().addScaledVector(across,.5).addScaledVector(previous.dir,.25);
      const count = Math.ceil(Math.PI*radius/.3);
      for (let i=0; i<=count; ++i) {
        const angle = i * Math.PI/count;
        points.push(centre.clone().addScaledVector(across,-.5*Math.cos(angle))
          .addScaledVector(previous.dir,radius*Math.sin(angle)));
      }
      points.push(to.clone().setY(from.y).addScaledVector(flight.dir,-flight.run));
    } else {
      for (let d = .28; d < span - .18; d += .28)
        points.push(from.clone().lerp(to, d / span).setY(from.y));
    }
    for (const tread of flight.treads) points.push(tread.center);
  }
  const last = flights.at(-1);
  if (request.landing) {
    const top = points.at(-1);
    for (const d of [.31, .63, .95]) points.push(top.clone().addScaledVector(last.dir, d));
  }
  const stepTime = .34, end = points.length - 1;
  const at = i => points[T.MathUtils.clamp(i, 0, end)];
  const yaw = points.map((p, i) => {
    const d = at(i+1).clone().sub(at(i-1));
    return Math.atan2(d.x, d.z);
  });
  for (let i = 1; i <= end; ++i)
    yaw[i] += Math.round((yaw[i-1] - yaw[i]) / (2*Math.PI)) * 2*Math.PI;

  const up = new V(0,1,0);
  rig.root.position.set(0,0,0);
  rig.root.rotation.set(0,0,0);
  rig.samplePose([{ role: 'idle', time: 0 }]);
  const hipsHeight = rig.pos('Hips').y;
  const feet = ['LeftFoot','RightFoot'].map(name => ({
    name, height: rig.pos(name).y + .0063 * rig.k, flat: rig.quat(name),
  }));
  const duration = points.length * stepTime;
  return {
    manual: true, turnInPlace: true, pivot: request.pivot, down: request.action === 'down', stepTime, duration,
    evaluate(t, turn = this.down ? 1 : 0) {
      const phase = T.MathUtils.clamp(t / stepTime, 0, points.length);
      const i = Math.min(end, Math.floor(phase)), u = phase - i;
      const a = at(i-1), b = at(i+1);
      const smooth = T.MathUtils.smoothstep;
      const x = smooth(u, .14, .93);
      const y = smooth(u, 0, .45) + smooth(u, .55, 1);
      const lift = Math.sin(Math.PI*u);
      const moving = a.clone().lerp(b,x);
      moving.y = y < 1 ? T.MathUtils.lerp(a.y,at(i).y,y) : T.MathUtils.lerp(at(i).y,b.y,y-1);
      moving.y += lift * (.065 + Math.abs(b.y-a.y)*.39);
      const plant = at(i);
      const index = T.MathUtils.clamp(phase - .5,0,end);
      const j = Math.floor(index);
      const facing = T.MathUtils.lerp(yaw[j],yaw[Math.min(j+1,end)],index-j) + Math.PI * smooth(turn,0,1);
      const q = new T.Quaternion().setFromAxisAngle(up, facing);
      const forward = new V(0,0,1).applyQuaternion(q);
      const lateral = new V(1,0,0).applyQuaternion(q);
      const stride = smooth(Math.min(phase,points.length-phase),0,1);
      // Let the pelvis travel through the stance instead of stopping and
      // restarting on every foot strike. Limit extension on either leg.
      const root = at(j).clone().lerp(at(j+1),index-j);
      root.y = Math.min(plant.y,moving.y, T.MathUtils.lerp(a.y,plant.y, u)) -
        stride * (.078 - .014*lift);
      root.addScaledVector(lateral,(i%2 ? -1 : 1)*.022*lift);
      rig.root.position.copy(root);
      rig.root.rotation.set(0,facing,0);
      // The walk clip supplies the shoulders, arms and weight shift. Solve
      // the legs after sampling so clip stride cannot slide a planted shoe.
      const cycle = (turn > .5 ? -phase : phase) * .5;
      const armSwing = .76*stride*Math.abs(1-2*turn);
      rig.samplePose([
        {role:'idle', time:0, weight:1-armSwing},
        {role:'walk', time:T.MathUtils.euclideanModulo(cycle,1)*rig.clips.walk.duration, weight:armSwing},
      ]);
      rig.offsetHips(root.clone().addScaledVector(up,hipsHeight).sub(rig.pos('Hips')));
      rig.bone('Spine').rotateX(T.MathUtils.lerp(.105,.025,turn)*stride);
      for (const [n, foot] of feet.entries()) {
        const swing = n !== i%2;
        const ankle = (swing ? moving : plant).clone().addScaledVector(lateral,n ? -.09 : .09)
          .addScaledVector(forward,T.MathUtils.lerp(-.09,-.026,turn));
        ankle.y += foot.height;
        const pole = ankle.clone().addScaledVector(forward,.65).addScaledVector(up,.45);
        rig.ik(foot.name,ankle,{pole});
        rig.setWorldQuaternion(foot.name,q.clone().multiply(foot.flat));
      }
      rig.update();
    },
  };
}
