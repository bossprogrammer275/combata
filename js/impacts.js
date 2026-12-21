import * as T from 'three';
const V = T.Vector3;
// Normal impulse for a mostly inelastic contact. Kinematic characters have
// a gameplay mass even though Rapier treats them as infinitely heavy.
export function impact(speed, a, b) {
  const impulse = (Math.max(0, speed) * 1.08) / (1 / a + 1 / b);
  return { impulse, deltaA: impulse / a, deltaB: impulse / b };
}
export function damageBody(target, delta) {
  const loss = Math.min(100, Math.max(0, delta - 1.3) ** 1.5 * 1.8);
  if (loss < 0.1) return;
  target.integrity = Math.max(0, (target.integrity ?? 100) - loss);
  if (target.mesh?.material?.color)
    target.mesh.material.color.setScalar(0.12 + (0.5 * target.integrity) / 100);
}
export function updateImpacts(game, dt) {
  const system = game.vehicles;
  const actors = [...(game.civilians?.list || []), ...game.enemyMgr.enemies];
  if (!system.driver && !game.player.skydive && !game.player.climbing) actors.push(game.player);
  for (const actor of actors) {
    actor.hitCooldown = Math.max(0, (actor.hitCooldown || 0) - dt);
    if (actor.propContact) {
      const { normal, delta } = actor.propContact;
      actor.propContact = null;
      if (!actor.hitCooldown && actor.alive !== false) hitActor(game, actor, normal, delta);
    }
    if (actor.pushVelocity) {
      const delta = actor.pushVelocity.clone().multiplyScalar(dt);
      const pos = actor.pos.clone().add(delta);
      if (game.world.isCapsuleClearAt(pos, 0.32)) {
        actor.pos.copy(pos);
        if (actor.civilian) actor.root.position.copy(pos);
        if (actor === game.player) game.physics?.setPlayerPosition(pos.x, pos.y, pos.z);
        else if (actor.body) game.physics?.setNpcControllerPosition(actor.body, pos.x, pos.y, pos.z);
      }
      actor.pushVelocity.multiplyScalar(Math.exp(-4 * dt));
      if (actor.pushVelocity.lengthSq() < 0.01) actor.pushVelocity = null;
    }
  }
  const movingProps = (game.physics?.props || []).map((prop) => ({
    pos: prop.center,
    half: { x: (prop.max.x - prop.min.x) / 2, z: (prop.max.z - prop.min.z) / 2 },
    prop,
    mass: prop.mass,
    rapierBody: prop.body,
  }));
  for (const car of [...system.vehicles, ...movingProps]) {
    const source = car.prop || car;
    const previous = source.lastImpactPosition;
    source.lastImpactPosition = car.pos.clone();
    if (!previous || dt <= 0) continue;
    const velocity = car.pos.clone().sub(previous).setY(0).divideScalar(dt);
    const speed = velocity.length();
    if (speed < 1.2 || speed > 105) continue;
    for (const actor of actors) {
      if (actor.alive === false || actor.ride || actor.hitCooldown || actor._traversal) continue;
      const local = car.prop ? actor.pos.clone().sub(car.pos) : car.root.worldToLocal(actor.pos.clone());
      if (
        car.prop
          ? actor.pos.y >= car.prop.max.y - 0.02 || actor.pos.y + 1.7 < car.prop.min.y
          : local.y > car.bodyBox.max.y || local.y < -1.7
      )
        continue;
      const offset = local.clone().setY(0);
      offset.x -= T.MathUtils.clamp(offset.x, -car.half.x, car.half.x);
      offset.z -= T.MathUtils.clamp(offset.z, -car.half.z, car.half.z);
      if (offset.length() > 0.47 + speed * dt * 0.5) continue;
      const normal =
        offset.lengthSq() > 0.00001
          ? car.prop
            ? offset.normalize()
            : offset.transformDirection(car.root.matrixWorld)
          : velocity.clone().normalize();
      const closing = velocity.dot(normal);
      if (closing < 1.2) continue;
      const { deltaB, deltaA, impulse } = impact(closing, car.mass, actor.mass || 76);
      hitActor(game, actor, normal, deltaB);
      damageBody(source, deltaA);
      car.rapierBody?.applyImpulse(normal.multiplyScalar(-impulse), true);
    }
  }
}

function hitActor(game, actor, normal, deltaB) {
  actor.hitCooldown = 1.25;
  actor.pushVelocity = normal.clone().multiplyScalar(Math.min(14, deltaB));
  if (actor.civilian) actor.velocity.set(0, 0, 0);
  const fall = deltaB > 4;
  const damage = Math.max(1, Math.round(deltaB ** 1.6 * 1.45));
  const pose = fall ? 'knocked_down' : 'hit_reaction';
  if (actor === game.player) {
    actor.hitTime = fall ? 1.8 : 0.38;
    actor.actionAnimation = pose;
    game.damagePlayer(damage, null);
  } else {
    actor.takeDamage(damage, false);
    if (actor.alive && actor.civilian) {
      actor.hitTime = fall ? 1.8 : 0.38;
      actor.ch.play(pose, { loop: false, restart: true });
    } else if (actor.alive) {
      actor.stagger = fall ? 1.8 : 0.38;
      actor.fallen = fall;
    }
  }

  game.audio.impact();
}
