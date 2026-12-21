import * as T from 'three';
import { sampleCabin } from './vehicle-rig.js';
const V = T.Vector3;
const clamp = T.MathUtils.clamp;
// The measured aisle climbs over the rear axle. Keep bodies inside the
// handrails, with a wider range at the door vestibules.
function aisle(p) {
  p.z = clamp(p.z, -4.49, 4.52);
  const wide = (p.z > 1.65 && p.z < 2.8) || (p.z < -0.29 && p.z > -1.36);
  p.x = clamp(p.x, wide ? -0.64 : -0.075, wide ? 0.54 : 0.31);
  p.y =
    0.62 +
    0.25 * T.MathUtils.smoothstep(p.z, -0.5, 0.04) +
    0.35 * (1 - T.MathUtils.smoothstep(p.z, -4.45, -3.19));
  return p;
}
function available(v) {
  const a = v.walk;
  return v.interactionAnchors.seats.filter(
    (seat) =>
      seat.role === 'passenger' && !seat.reserved && seat.anchors.occupant.distanceToSquared(a.point) < 3.5,
  );
}
export function choose(v, scroll = 0) {
  const a = v.walk;
  const choices = available(v);
  if (!choices.length) return null;
  let chosen = choices.find((s) => s.id === a.selection);
  if (!chosen) {
    let best = Infinity;
    for (const seat of choices) {
      const delta = seat.anchors.occupant.clone().sub(a.point);
      const d = Math.hypot(delta.z, delta.x) - 0.48 * Math.sign(delta.x) * Math.sin(a.yaw);
      if (d < best) {
        chosen = seat;
        best = d;
      }
    }
  }
  if (scroll) {
    chosen = choices[(choices.indexOf(chosen) + Math.sign(scroll) + choices.length) % choices.length];
    a.selection = chosen.id;
  }
  return chosen;
}
export function busHint(v) {
  const seat = choose(v);
  const name = seat?.id === 'front-passenger' ? 'left forward' : seat?.id.replaceAll('-', ' ');
  return name ? '[E] SIT · ' + name.toUpperCase() + ' · SCROLL TO SELECT · [T] EXIT' : 'WASD WALK · [T] EXIT';
}
export function busAction(game, sit = false) {
  const system = game.vehicles,
    p = game.player;
  const v = system.driver || system.nearest(p.pos.x, p.pos.z, 3.5);
  if (v?.kind !== 'bus' || Math.abs(v.speed) > 0.3 || system._enterState) return false;
  if (!system.driver && (p.actionAnimation || p.climbing || p.skydive || p.reloadLocked || !p.onGround))
    return false;
  if (sit) {
    if (!v.walk) return false;
    const seat = choose(v);
    if (!seat) {
      game.hud.toast('MOVE CLOSER TO A FREE SEAT');
      return true;
    }
    v.walk = null;
    v.activeSeat = seat;
    v.root.attach(p.char.root);
    p.actionAnimation = 'sit_idle';
    p.char.root.visible = true;
    sampleCabin(v, p, null, 1);
    system.interiorView = true;
    system._showDriverHead(false);
    system._lookYaw = 0;
    system._camPos = null;
    return true;
  }
  if (v.walk) return system.exit(p);
  if (!system.driver && !system.enter(v, p, 'driver')) return false;
  const z = v.activeSeat.role === 'driver' ? 2.23 : v.activeSeat.anchors.occupant.z;
  system._showDriverHead(true);
  if (system._speedometerCanvas) system._speedometerCanvas.style.display = 'none';
  system.scene.attach(p.char.root);
  p.char.root.visible = false;
  p.actionAnimation = null;
  v.walk = { point: aisle(new V(0.1, 0, z)), yaw: Math.PI, pitch: -0.15 };
  v.activeSeat = { id: 'aisle', role: 'standing', anchors: v.interactionAnchors.driverSeat.anchors };
  return true;
}
export function walkBus(v, p, dt, input) {
  const a = v.walk;
  if (input.forward || input.right || input.mouseDX) a.selection = null;
  a.yaw -= input.mouseDX * 0.002;
  a.pitch = clamp(a.pitch - input.mouseDY * 0.002, -1.2, 1.2);
  input.mouseDX = input.mouseDY = 0;
  const dir = new V(-input.right, 0, input.forward).applyAxisAngle(new V(0, 1, 0), a.yaw);
  aisle(a.point.addScaledVector(dir.clampLength(0, 1), dt * 1.55));
  p.pos.copy(v.root.localToWorld(a.point.clone()));
}
export function aisleCamera(v, cam) {
  const { point, yaw, pitch } = v.walk;
  cam.position.copy(v.root.localToWorld(point.clone().add(new V(0, 1.54, 0))));
  cam.quaternion
    .copy(v.root.quaternion)
    .multiply(new T.Quaternion().setFromEuler(new T.Euler(pitch, yaw + Math.PI, 0, 'YXZ')));
  if (cam.fov !== 78) {
    cam.fov = 78;
    cam.updateProjectionMatrix();
  }
}

export function boardCivilian(game) {
  const v = game.vehicles.driver || game.vehicles.nearest(game.player.pos.x, game.player.pos.z, 4);
  if (!v || v.kind !== 'bus' || Math.abs(v.speed) > 0.15) return false;
  const seat = v.interactionAnchors.seats.find(
    (s) => s.role !== 'driver' && !s.reserved && s.id !== v.activeSeat?.id,
  );
  const door = v.root.localToWorld(new V(-1.7, 0, 2.2));
  const npc = game.civilians.list
    .filter(
      (n) => n.alive && !n.ride && !n._traversal && !n.activity && !n.fleeT && !n.hitTime && !n.interactionT,
    )
    .sort((a, b) => a.pos.distanceToSquared(door) - b.pos.distanceToSquared(door))[0];
  if (!seat || !npc || npc.pos.distanceTo(door) > 22) return false;
  // Walk around the nearest end of the bus if the pedestrian starts
  // on the opposite side. Avoid trying to walk through the cabin wall.
  const local = v.root.worldToLocal(npc.pos.clone());
  const waypoints = [];
  if (local.x > 0) {
    const end = local.z > 0 ? 6.95 : -6.95;
    if (Math.abs(local.z) < 6.6) waypoints.push(new V(1.98, 0, end));
    waypoints.push(new V(-1.98, 0, end));
  }
  game.civilians.endSocial(npc);
  npc.ride = { v, seat, waypoints, point: new V(0.08, 0, 2.23), phase: 'approach', time: 0 };
  seat.reserved = true;
  return true;
}
export function leaveBus(npc) {
  const ride = npc.ride;
  if (!ride) return;
  ride.seat.reserved = false;
  npc.ride = null;
  if (ride.phase === 'approach') return;
  npc.body?.collider?.setEnabled(true);
  npc._snapToAnchor(ride.v.root.localToWorld(new V(-1.9, 0, 2.2)));
  npc.ch.play('idle', { loop: true });
}
export function rideBus(npc, dt) {
  const ride = npc.ride,
    { v, seat, point } = ride;
  ride.time += dt;
  if (!v.root.parent || !npc.alive) {
    leaveBus(npc);
    return;
  }
  if (ride.phase === 'approach') {
    const destination = ride.waypoints[0]?.clone() || new V(-1.78, 0, 2.2);
    const dir = v.root.localToWorld(destination).sub(npc.pos).setY(0);
    if (ride.waypoints.length && dir.length() < 0.36) {
      ride.waypoints.shift();
      return;
    }
    if (ride.time > 22 || Math.abs(v.speed) > 0.4) {
      leaveBus(npc);
      return;
    }
    if (ride.waypoints.length || dir.length() > 0.6) {
      npc.yaw = Math.atan2(-dir.x, -dir.z);
      npc.root.rotation.y = npc.yaw + Math.PI;
      npc._move(dt, dir.normalize().multiplyScalar(1.65), npc.pos.y);
      npc.root.position.copy(npc.pos);
      if (npc.ch.currentAnimation !== 'walk') npc.ch.play('walk', { loop: true });
      npc.ch.update(dt);
      return;
    }
    npc.body?.collider?.setEnabled(false);
    ride.phase = 'walk';
    npc.ch.play('walk', { loop: true });
  }
  const { occupant, seatFacing } = seat.anchors;
  if (ride.phase === 'walk') {
    const dz = occupant.z - point.z;
    point.z += clamp(dz, -dt * 1.35, dt * 1.35);
    npc.pos.copy(v.root.localToWorld(aisle(point).clone()));
    npc.root.position.copy(npc.pos);
    npc.root.quaternion.copy(v.root.quaternion);
    if (dz < 0) npc.root.rotateY(Math.PI);
    if (Math.abs(dz) < 0.16 || point.z <= -4.49) {
      ride.phase = 'seated';
      ride.time = 0;
      npc.ch.play('sit_idle', { loop: true });
    }
  }
  npc.ch.update(dt);
  if (ride.phase === 'seated') {
    npc.root.quaternion.copy(v.root.quaternion);
    if (seatFacing.z < 0) npc.root.rotateY(Math.PI);
    const offset = npc.ch.getBoneOffsetFromRoot('Hips');
    if (offset) npc.pos.copy(v.root.localToWorld(occupant.clone())).sub(offset);
    npc.root.position.copy(npc.pos);
    if (ride.time > 30 && Math.abs(v.speed) < 0.15) leaveBus(npc);
  }
}
