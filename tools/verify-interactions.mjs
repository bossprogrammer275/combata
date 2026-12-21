// Run via npm run test:interactions. Exercise the live controllers, renderer,
// keyboard routing, animation loader, Web Audio and Rapier in the test world.
import assert from 'node:assert/strict';

export async function checkInteractions(page, evaluate, capture) {
  await page.keyboard.press('q');
  await evaluate(async () => {
    step(70);
    g.toggleView();
    step(1);
    await g.weapons.ready;
    step(25);
  });
  assert.ok(await evaluate(() => w.rig.palm('Right').distanceTo(w.anchorWorld('grip')) < 0.01));
  await capture('hip');
  await evaluate(() => {
    g.input.ads = true;
    step(28);
  });
  await capture('ads');
  await evaluate(() => {
    g.input.ads = false;
    g.toggleView();
    step(20);
  });

  for (const kind of ['bench', 'stairs', 'ladder']) {
    const start = await page.evaluate((kind) => {
      const a = g.world.actions.find((a) => a.kind === kind && !a.down);
      p.pos.copy(a.start);
      if (kind !== 'bench') p.pos.addScaledVector(a.direction, -.95);
      p.yaw = p.bodyYaw = Math.PI;
      p.vel.set(0, 0, 0);
      g.physics.setPlayerPosition(...p.pos.toArray());
      step(3);
      return a.start.toArray();
    }, kind);
    for (const down of [false, true]) {
      if (kind !== 'bench') {
        const key = down ? 'ArrowDown' : 'w';
        await page.keyboard.down(key);
        await evaluate(() => {
          for (let i=0; !p.climbing && i<45; ++i) step(1);
        });
        assert.equal(await evaluate(() => p._traversal?.action.kind),kind);
        await page.waitForFunction(() => p._traversal?.ready);
        assert.equal(await evaluate(() => p._traversal.failed),false);
        const paused = await evaluate(() => {
          const entry = p.pos.clone();
          step(1);
          if (entry.distanceTo(p.pos) > .08) throw Error('Snapped onto route');
          step(73);
          return [c.interactionRuntime.elapsed,...p.pos.toArray(),...w.rig.pos('Hips').toArray()];
        });
        await page.keyboard.up(key);
        assert.deepEqual(await evaluate(() => {
          step(30);
          return [c.interactionRuntime.elapsed,...p.pos.toArray(),...w.rig.pos('Hips').toArray()];
        }),paused);
        await capture(kind+(down ? '-down' : ''));
        if (!down) {
          await page.keyboard.down('s');
          await evaluate(() => step(43));
          await page.keyboard.up('s');
          assert.ok(await evaluate(() => c.interactionRuntime.elapsed) < paused[0]);
        }
        const resume = down ? 's' : 'ArrowUp';
        await page.keyboard.down(resume);
        if (kind === 'stairs') {
          const turn = await evaluate(() => {
            const runtime = c.interactionRuntime;
            step(Math.round(Math.abs(runtime.elapsed - runtime.activePlan.duration * .47) * 60));
            return p.pos.toArray();
          });
          assert.ok(turn[1] > 2.4 && turn[1] < 3.2 && turn[2] > 70.32 && turn[2] < 70.8,
            'Walk around the central rail on the middle landing');
          await capture(down ? 'turn-down' : 'turn-up');
        }
        const end = await evaluate(() => {
          let count = 0;
          while (p.climbing && count++ < 1200) step(1);
          return {pos:p.pos.toArray(),yaw:p.bodyYaw,climbing:p.climbing};
        });
        await page.keyboard.up(resume);
        const settled = await evaluate(() => {
          step(35);
          return {pos:p.pos.toArray(),grounded:p.onGround,climbing:p.climbing};
        });
        console.log(kind,down,end,settled);
        await capture(kind+(down ? '-base' : 'top'));
        assert.ok(!end.climbing && !settled.climbing && settled.grounded);
        assert.ok(Math.cos(end.yaw) * (kind === 'stairs' ? 1 : -1) > .99, 'Departure heading');
        assert.ok(Math.abs(settled.pos[1]-end.pos[1])<.05);
        if (!down) assert.ok(settled.pos[1]-start[1]>3);
        else assert.ok(Math.hypot(...settled.pos.map((x,i)=>x-start[i]))<.18);
        continue;
      }
      await page.keyboard.press('e');
      await evaluate(() => step(1));
      assert.equal(await evaluate(() => p._traversal?.action.kind), kind);
      await page.waitForFunction(() => p._traversal?.ready, null, { timeout: 10000 });
      assert.equal(await evaluate(() => p._traversal.failed), false);
      const duration = await evaluate(() => c.interactionRuntime.activePlan.duration);
      await page.evaluate((n) => step(n), Math.round(duration * 25));

      const end = await page.evaluate(
        (n) => {
          step(n);
          return {
            pos: p.pos.toArray(),
            hold: !!p._traversal?.hold,
            grounded: p.onGround,
            climbing: p.climbing,
          };
        },
        Math.ceil(duration * 35) + 35,
      );
      console.log(kind, down ? 'return' : 'use', end);
      if (!down) {
        assert.equal(end.hold, true);
        await capture(kind + 'top');
      } else {
        assert.ok(end.grounded && !end.climbing);
        assert.ok(Math.hypot(...end.pos.map((a, i) => a - start[i])) < 0.18);
      }
    }
  }

  const spawn = async (kind, x, z) => {
    await page.evaluate(
      async ({ kind, x, z }) => {
        const car = (window.car = await v.spawn({ kind, x, z, ry: Math.PI }));
        if (!car) throw Error(String(v.lastSpawnError));
        step(60);
        p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
        g.physics.setPlayerPosition(...p.pos.toArray());
        p.onGround = true;
        step(4);
      },
      { kind, x, z },
    );
  };
  const enter = async () => {
    assert.ok(
      await evaluate(() => {
        p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
        return v.enter(car, p, 'driver');
      }),
    );
  };
  const checkPanels = async kind => {
    for (const open of [true, false]) {
      await page.keyboard.press('i');
      await page.keyboard.press('l');
      assert.ok(
        await page.evaluate(
          (open) =>
            car.panelShapes.length >= 2 &&
            car.panelShapes.every(part=>part.collider.isEnabled()===open) &&
            car.parkedParts.every(part=>!!part.bounds===open) &&
            ['hood', 'boot'].every((id) =>
              car.joints.some((m) => {
                const joint = m.userData.joint;
                return joint.id === id && Math.abs(m.rotation[joint.axis] - (open ? joint.angle : 0)) < 0.001;
              }),
            ),
          open,
        ),
        kind + ' panel state',
      );
      if (open) {
        await evaluate(() => {
          g.camera.position.copy(car.pos).add(car.kind==='bus'?{x:12,y:5,z:-9}:{ x: 5, y: 3, z: 4 });
          g.camera.lookAt(car.pos.clone().setY(1));
        });
        await capture(kind + '-panels');
      }
    }
  };
  await spawn('bus', -57, 34);
  await checkPanels('bus');
  await evaluate(async () => {
    const npc = (window.npc = g.civilians.list[0]);
    await npc.ready;
    npc._releaseObject();
    npc.activity = '';
    npc.fleeT = npc.hitTime = npc.interactionT = 0;
    npc._snapToAnchor(car.root.localToWorld(p.pos.clone().set(-2.9, 0, 6.4)));
  });
  await page.keyboard.press('n');
  assert.equal(
    await evaluate(() => {
      step(210);
      return npc.ride?.phase;
    }),
    'seated',
  );
  await page.waitForFunction(() => npc.ch.animation.currentAnimation === 'sit_idle', null, {
    timeout: 10000,
  });
  await page.keyboard.press('t');
  assert.ok(
    await evaluate(() => {
      step(35);
      return !!car.walk;
    }),
  );
  await capture('board');
  await evaluate(() => {
    car.walk.pitch = -0.45;
    step(1);
  });
  await capture('rider');
  await evaluate(() => {
    g.input.forward = 1;
    step(75);
    g.input.forward = 0;
  });
  await page.keyboard.press('e');
  assert.ok(
    await evaluate(() => {
      step(12);
      return car.activeSeat.role === 'passenger' && car.activeSeat.id !== npc.ride.seat.id;
    }),
  );
  await capture('passenger');
  await page.keyboard.press('t');
  await evaluate(() => step(3));
  await page.keyboard.press('t');
  assert.ok(await evaluate(() => !v.driver));
  await enter();
  assert.ok(
    await evaluate(() => {
      g.input.forward = 1;
      step(115);
      g.input.forward = 0;
      return car.speed > 1;
    }),
  );
  await evaluate(async () => {
    const { leaveBus } = await import('./js/bus.js');
    leaveBus(npc);
    v.resetOccupant(p);
  });
  for (const kind of ['bugatti', 'van']) {
    if (kind === 'bugatti')
      await evaluate(() => {
        window.car = v.vehicles.find((c) => c.kind === 'bugatti');
        p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
        g.physics.setPlayerPosition(...p.pos.toArray());
        step(5);
      });
    else await spawn(kind, 8, 39);
    await checkPanels(kind);
  }
  await enter();
  const hit = await evaluate(() => {
    npc._snapToAnchor(car.root.localToWorld(p.pos.clone().set(0, 0, 5)));
    npc.hitTime = 2;
    const hp = npc.hp;
    car.rapierBody.setLinvel({ x: 0, y: 0, z: 8 }, true);
    g.input.forward = 1;
    step(36);
    return { damage: hp - npc.hp, speed: car.speed, hit: npc.hitCooldown };
  });
  console.log('Pedestrian collision', hit);
  assert.ok(hit.damage > 0 && hit.speed > 4 && hit.hit > 0);
  await page.waitForFunction(() => npc.ch.animation.currentAnimation === 'knocked_down', null, {
    timeout: 5000,
  });
  await evaluate(() => {
    step(65);
    g.camera.position.copy(npc.pos).add({ x: 3, y: 1.6, z: -2 });
    g.camera.lookAt(npc.pos.clone().setY(0.5));
  });
  await capture('collision');
  const result = await evaluate(() => {
    step(27);
    g.input.forward = 0;
    const crate = g.physics.props.find((p) => p.mass === 115);
    g.camera.position.copy(crate.mesh.position).add({ x: 7, y: 3, z: 3 });
    g.camera.lookAt(car.pos.clone().setY(1));
    return { car: car.integrity, crate: crate.integrity, z: crate.mesh.position.z };
  });
  console.log('Weighted crate', result);
  assert.ok(result.z > 57 && result.crate < result.car);
  await capture('crate-hit');
  await evaluate(() => v.resetOccupant(p));
  for (const [kind, x, z] of [
    ['bike', 35, 32],
    ['heli', 10, 40],
  ]) {
    await spawn(kind, x, z);
    await enter();
    const result = await evaluate(() => {
      const start = car.pos.clone(),
        yaw = car.yaw;
      g.input.forward = 1;
      g.input.right = 0.27;
      g.input.sprint = true;
      step(125);
      g.input.forward = g.input.right = 0;
      g.input.sprint = false;
      return { height: car.pos.y, distance: start.distanceTo(car.pos), turn: Math.abs(car.yaw - yaw) };
    });
    console.log(kind, result);
    assert.ok(result.distance > 2 && result.turn > 0.04);
    if (kind === 'heli') {
      assert.ok(result.height > 3);
      assert.equal(await evaluate(() => v.exit(p)), false);
    }
    await capture('drive' + kind);
    await evaluate(() => {
      if (car.kind === 'heli') {
        g.input.crouch = true;
        step(190);
        g.input.crouch = false;
      }
    });
    if (kind === 'heli') assert.ok(await evaluate(() => v.exit(p)));
    else await evaluate(() => v.resetOccupant(p));
  }
  // Run the same controller at the two GLBs. A sprint should move the
  // plastic stack while the heavy barrier transfers more energy to the runner.
  const collisions = await evaluate(() => {
    const results = [];
    for (const mass of [32, 1450]) {
      const prop = g.physics.props.find((p) => p.mass === mass);
      const wide = prop.max.x - prop.min.x >= prop.max.z - prop.min.z;
      const at = prop.center.clone().setY(prop.min.y + 0.01);
      const axis = wide ? 'z' : 'x';
      at[axis] = prop.min[axis] - 1.45;
      p.pos.copy(at);
      p.yaw = p.bodyYaw = wide ? Math.PI : -Math.PI * 0.5;
      p.vel.set(0, 0, 0);
      g.physics.setPlayerPosition(...p.pos.toArray());
      step(8);
      const start = prop.center.clone(),
        hp = g.hp;
      g.input.forward = 1;
      g.input.sprint = true;
      step(85);
      g.input.forward = 0;
      g.input.sprint = false;
      results.push({
        mass,
        moved: start.distanceTo(prop.center),
        damage: hp - g.hp,
        integrity: prop.integrity,
      });
      step(125);
    }
    return results;
  });
  console.log('Running into props', collisions);
  assert.ok(collisions[0].moved > collisions[1].moved && collisions[0].integrity < 100);
  assert.ok(collisions[1].damage > collisions[0].damage);
}
