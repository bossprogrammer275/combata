// Start npm start first. Exercise the game with real assets and deterministic
// simulation steps, so the same contacts are checked on software WebGL.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const dir = process.env.SHOTS || 'artifacts/gameplay';
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      errors.push(m.text());
      console.error(m.text());
    }
  });
  await page.addInitScript(() => localStorage.setItem('sc_has_launched', '1'));
  await page.goto((process.env.BASE || 'http://localhost:3000/') + '?name=TEST&autostart=1');
  await page.waitForFunction(() => window.__game?.state === 'playing', null, { timeout: 120000 });
  const evaluate = (fn) => page.evaluate(fn);
  console.log(
    'Boot ms',
    await evaluate(async () => {
      const g = window.__game;
      g.renderer.setAnimationLoop(null);
      const p = g.player,
        c = p.char,
        w = await c.weaponReady;
      Object.assign(window, {
        g,
        p,
        c,
        w,
        v: g.vehicles,
        step: (n) => {
          for (let i = 0; i < n; i++) {
            g.tickPlaying(1 / 60);
            g.fx.update(1 / 60);
          }
        },
      });
      step(5);
      return Math.round(performance.now());
    }),
  );
  const capture = async (name) => {
    const data = await evaluate(() => {
      g.renderer.render(g.scene, g.camera);
      return g.renderer.domElement.toDataURL('image/jpeg', 0.95).split(',')[1];
    });
    assert.ok(data.length > 5000, name);
    await writeFile(dir + '/' + name + '.jpg', Buffer.from(data, 'base64'));
    console.log('Rendered', name);
  };
  if (process.argv.includes('--contacts')) {
    const { checkContacts } = await import('./verify-contacts.mjs');
    await checkContacts(page,capture);
  } else if (process.argv.includes('--workshop')) {
    const { checkWorkshop } = await import('./verify-workshop.mjs');
    await checkWorkshop(page,dir,capture);
  } else if (process.argv.includes('--flight')) {
    await page.keyboard.press('k');
    await page.locator('[data-vehicle-kind="heli"]').click();
    await page.waitForFunction(
      () =>
        g.workshop.target === 'heli' &&
        g.workshop.model &&
        document.querySelector('#workshop-status').innerText.includes('Applies'),
    );
    await page.locator('[aria-label="Body #8c261e"]').click();
    await page.locator('[aria-label="Rotors #cf842b"]').click();
    await page.locator('#style-finish').selectOption('Satin');
    await page.locator('#workshop-apply').click();
    await page.screenshot({ path: dir + '/flight-custom.jpg' });
    await page.locator('#workshop-spawn').click();
    await page.waitForFunction(() => v.vehicles.some((x) => x.kind === 'heli'));
    const painted = await evaluate(() => {
      window.car = v.vehicles.find((x) => x.kind === 'heli');
      const result = {};
      car.fit.model.traverse((m) => {
        const zone = m.userData.paintZone;
        if (zone) result[zone] = [m.material.roughness, m.material.customProgramCacheKey()];
      });
      p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
      g.physics.setPlayerPosition(...p.pos.toArray());
      step(5);
      return result;
    });
    console.log('Saved finish', painted);
    assert.deepEqual(painted.airframe, [0.54, 'mh6-dye']);
    for (const zone of ['rotor', 'tail']) assert.equal(painted[zone][1], 'mh6-dye');
    assert.notEqual(painted.cyclic[1], 'mh6-dye');
    await page.keyboard.press('1');
    await page.keyboard.press('e');
    assert.ok(await evaluate(() => v.driver === car && car.activeSeat.role === 'driver'));
    const control = await evaluate(async () => {
      const { gripPoint } = await import('./js/vehicle-rig.js');
      const f = car.flight;
      const initial = car.root.worldToLocal(gripPoint(car, -1));
      g.input.sprint = true;
      g.input.forward = 0.72;
      g.input.right = 0.32;
      step(130);
      const errs = [1, -1].map((sign) =>
        w.rig.palm(sign > 0 ? 'Left' : 'Right').distanceTo(gripPoint(car, sign)),
      );
      const spins = car.joints
        .filter((m) => ['tail', 'rotor'].includes(m.userData.joint.id))
        .map((m) => m.rotation[m.userData.joint.axis]);
      return {
        altitude: f.altitude,
        err: Math.max(...errs),
        movement: initial.distanceTo(car.root.worldToLocal(gripPoint(car, -1))),
        cyclic: f.cyclic.rotation.x,
        collective: f.collective.rotation.x,
        spins,
      };
    });
    console.log('Flight controls', control);
    assert.ok(
      control.altitude > 3 &&
        control.err < 0.006 &&
        control.movement > 0.04 &&
        control.cyclic > 0.035 &&
        control.collective < -0.1 &&
        control.spins.length === 2 &&
        control.spins.every((n) => Math.abs(n) > 0.01),
    );
    await capture('flight');
    await page.keyboard.press('v');
    await evaluate(() => {
      g.input.sprint = false;
      g.input.right = 0;
      step(12);
    });
    await capture('flight-cockpit');
    await evaluate(() => {
      const target = car.root.localToWorld(p.pos.clone().set(0.32, 1.59, 1.58));
      g.camera.position.copy(car.root.localToWorld(p.pos.clone().set(1.26, 1.82, 1.91)));
      v._showDriverHead(true);
      g.camera.lookAt(target);
    });
    await capture('pilot');
    assert.ok(
      await evaluate(() => {
        if (v.exit(p)) return false;
        g.input.forward = 0;
        g.input.crouch = true;
        step(240);
        g.input.crouch = false;
        if (!v.exit(p)) return false;
        step(180);
        return car.rotorSpeed < 0.5 && !v.driver;
      }),
    );
  } else if (process.argv.includes('--driving')) {
    // Real scene, controls and road meshes. Feed exact frame intervals so a
    // software WebGL device can still exercise the 60 FPS control path.
    const runs = [];
    for (const fps of [10, 60]) {
      await page.evaluate(async (fps) => {
        const z = fps === 10 ? -20 : -16;
        window.car = await v.spawn({ kind: 'bugatti', x: -82, z, ry: -Math.PI / 2 });
        step(60);
        p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
        g.physics.setPlayerPosition(...p.pos.toArray());
        if (!v.enter(car, p, 'driver')) throw Error('Driver entry failed');
      }, fps);
      await page.keyboard.down('w');
      const drive = await page.evaluate(async (fps) => {
        const { advancePlaying } = await import('./js/frame-time.js');
        const start = car.pos.clone();
        for (let frame = 0; frame < 3 * fps; frame++) advancePlaying(g, 1 / fps);
        return {
          fps: v.renderFps,
          kmh: car.speed * 3.6,
          distance: start.distanceTo(car.pos),
          cameraGap: g.camera.position.distanceTo(car.pos),
        };
      }, fps);
      await page.keyboard.up('w');
      console.log('Service road', drive);
      runs.push(drive);
      await capture('chase-' + fps);
      await page.screenshot({ path: dir + '/hud-' + fps + '.jpg' });
      await page.keyboard.press('v');
      await evaluate(() => step(4));
      await capture('cockpit-' + fps);
      await evaluate(() => v.resetOccupant(p));
      assert.equal(Math.round(drive.fps), fps);
      assert.ok(drive.kmh > 54 && drive.kmh < 75 && drive.cameraGap < 7);
    }
    assert.ok(Math.abs(runs[0].kmh - runs[1].kmh) < 1);
    assert.ok(Math.abs(runs[0].distance - runs[1].distance) < 0.5);
  } else if (process.argv.includes('--interactions')) {
    const { checkInteractions } = await import('./verify-interactions.mjs');
    await checkInteractions(page, evaluate, capture);
  } else {
    await capture('spawn');
    const bench = await evaluate(async () => {
      const T = await import('three');
      let bench;
      g.scene.traverse((m) => {
        if (m.userData.npcInteractionAssetUrl?.includes('wooden_bench')) bench = m;
      });
      const box = new T.Box3().setFromObject(bench, true);
      const at = box.getCenter(new T.Vector3());
      const error = box.min.y - g.world.groundHeightAt(at.x, at.z);
      g.camera.position.copy(at).add(new T.Vector3(1.6, 0.45, 2.2));
      g.camera.lookAt(at);
      return error;
    });
    console.log('Bench ground error', bench);
    assert.ok(Math.abs(bench) < 0.02);
    await capture('bench');
    await page.keyboard.press('q');
    assert.equal(
      await evaluate(() => {
        step(70);
        return w.state;
      }),
      'armed',
    );
    await evaluate(() => {
      g.input.ads = true;
      step(25);
    });
    assert.ok(await evaluate(() => w.rig.palm('Left').distanceTo(w.anchorWorld('foregripPalm')) < 0.015));
    await capture('shoulder');
    await evaluate(async () => {
      g.toggleView();
      step(1);
      await g.weapons.ready;
      step(30);
    });
    assert.ok(await evaluate(() => g.weapons.rig.visible && g.weapons.mesh.visible));
    assert.ok(
      await evaluate(() =>
        g.weapons.rig
          .getObjectByName('first_person_arms')
          ?.children.some((m) => m.visible && m.isSkinnedMesh),
      ),
    );
    await capture('sights');
    await evaluate(() => {
      g.input.fire = true;
      step(12);
      g.input.fire = false;
      g.input.ads = false;
      step(25);
    });
    assert.equal(await evaluate(() => g.stats.shotsFired), 3);
    await page.keyboard.press('r');
    assert.ok(await evaluate(() => p.reloadLocked));
    assert.deepEqual(
      await evaluate(() => {
        step(205);
        return [g.weapons.state.mag, g.weapons.state.reserve, p.reloadLocked];
      }),
      [30, 237, false],
    );
    await evaluate(() => {
      g.toggleView();
      step(1);
    });
    await page.keyboard.down('h');
    assert.equal(
      await evaluate(() => {
        step(15);
        return c._poseMode;
      }),
      'block',
    );
    await page.keyboard.up('h');
    await page.keyboard.press('j');
    await evaluate(async () => {
      await g.enemyMgr.enemies[0].char.weaponReady;
      step(110);
    });
    assert.equal(await evaluate(() => g.enemyMgr.enemies[0].char.weaponState), 'armed');
    await evaluate(() => {
      const e = g.enemyMgr.enemies[0];
      e.pos.copy(p.pos);
      e.pos.z -= Math.cos(p.yaw);
      e.pos.x -= Math.sin(p.yaw);
      e.hp = 100;
    });
    await page.keyboard.press('p');
    assert.equal(
      await evaluate(() => {
        step(26);
        return g.enemyMgr.enemies[0].hp;
      }),
      76,
    );
    await capture('melee');
    await evaluate(() => {
      step(45);
      g.enemyMgr.clearAll();
      g.respawn();
      step(5);
    });
    for (const x of [-64, -48, -32]) {
      await page.evaluate((x) => {
        p.pos.set(x, g.world.groundHeightAt(x, 55), 55);
        g.physics.setPlayerPosition(...p.pos.toArray());
        p.yaw = p.bodyYaw = Math.PI;
        p.vel.set(0, 0, 0);
        step(15);
        g.input.climb = true;
        step(1);
        g.input.climb = false;
      }, x);
      assert.ok(await evaluate(() => p.climbing), 'Climb starts at ' + x);
      await page.waitForFunction(() => p._traversal.ready);
      assert.ok(await evaluate(() => !p._traversal.failed));
      await evaluate(() => step(42));
      if (x === -48) await capture('mantle');
      assert.ok(
        await evaluate(() => {
          step(220);
          return !p.climbing && p.onGround && p.pos.z > 56.55 && !c.interactionActive;
        }),
        'Safe landing at ' + x,
      );
    }
    // Return over the last fence using the actual landing pose, without
    // teleporting, resetting the character or clearing any interaction flags.
    await evaluate(() => {
      p.yaw = p.bodyYaw = 0;
      step(2);
    });
    await page.keyboard.press('Space');
    await evaluate(() => step(1));
    assert.ok(await evaluate(() => p.climbing), 'Repeat from the other side');
    await page.waitForFunction(() => p._traversal.ready);
    assert.ok(
      await evaluate(() => {
        step(270);
        return p.onGround && !p.climbing && p.pos.z < 55.6;
      }),
    );
    for (const [x, z, top] of [
      [8, 54.85, 1.55],
      [30, 53.6, 1.2],
    ]) {
      const base = await page.evaluate(
        ({ x, z }) => {
          p.pos.set(x, g.world.groundHeightAt(x, z), z);
          g.physics.setPlayerPosition(...p.pos.toArray());
          p.yaw = p.bodyYaw = Math.PI;
          p.vel.set(0, 0, 0);
          step(10);
          const base = p.nearestClimbable().collider.min.y;
          g.input.climb = true;
          step(1);
          return base;
        },
        { x, z },
      );
      assert.ok(await evaluate(() => p.climbing), 'Climb onto ' + x);
      await page.waitForFunction(() => p._traversal.ready);
      const landing = await evaluate(() => {
        step(170);
        const pos = p.pos.clone();
        step(60);
        g.input.climb = false;
        step(1);
        return {
          grounded: p.onGround,
          pos: p.pos.toArray(),
          drift: pos.distanceTo(p.pos),
          climbing: p.climbing,
        };
      });
      console.log('Platform', landing);
      assert.ok(landing.grounded && !landing.climbing && landing.drift < 0.025);
      assert.ok(Math.abs(landing.pos[1] - base - top) < 0.04 && landing.pos[2] - z < 1.4);
      await capture('platform-' + x);
    }
    assert.ok(
      await evaluate(() => {
        const a = (window.car = v.vehicles.find((b) => b.kind === 'bugatti'));
        const pos = a.root.localToWorld(a.interactionAnchors.entry.clone());
        p.pos.copy(pos);
        g.physics.setPlayerPosition(...pos.toArray());
        p.onGround = true;
        step(3);
        return g.seatPicker.car === a;
      }),
      'driver door',
    );
    await page.keyboard.press('1');
    await page.keyboard.press('e');
    assert.ok(await evaluate(() => v.driver === car && !v._enterState && c.root.parent === car.root));
    await evaluate(() => step(1));
    await capture('enter');
    console.log(
      'Seat',
      await evaluate(() => {
        step(125);
        return [v.driver?.kind, v._enterState?.phase, p.pos.toArray(), c._poseMode];
      }),
    );
    assert.ok(
      await evaluate(
        () => v.driver === car && c.root.parent === car.root && c._poseMode === 'vehicle_driver_idle',
      ),
    );
    const contacts = await evaluate(async () => {
      const { gripPoint } = await import('./js/vehicle-rig.js');
      v.toggleInteriorView();
      const errors = [];
      for (const turn of [0, -1, 1]) {
        g.input.right = turn;
        step(48);
        for (const sign of [1, -1])
          errors.push(w.rig.palm(sign > 0 ? 'Left' : 'Right').distanceTo(gripPoint(car, sign)));
      }
      g.input.right = 0;
      return errors;
    });
    console.log('Worst steering error (m)', Math.max(...contacts));
    assert.ok(Math.max(...contacts) < 0.006);
    await capture('cabin');
    assert.ok(await evaluate(() => v.exit(p)));
    await evaluate(() => step(76));
    await capture('exit');
    assert.ok(
      await evaluate(() => {
        step(105);
        return !v.driver && !v._enterState && c.root.parent === g.scene && p.onGround;
      }),
    );
    await page.keyboard.press('2');
    assert.equal(await evaluate(() => g.seatPicker.selected), 'front-passenger');
    await page.locator('#seat-picker').screenshot({ path: dir + '/seats.jpg' });
    await page.keyboard.press('e');
    assert.ok(
      await evaluate(() => {
        if (v.driver !== car || v._enterState) return false;
        step(3);
        g.input.forward = 1;
        g.input.right = 1;
        step(25);
        g.input.forward = g.input.right = 0;
        return (
          v.driver === car &&
          car.activeSeat.role === 'front-passenger' &&
          !car._pendingDriveInput &&
          c._poseMode === 'sit_idle' &&
          w.rig.palm('Left').distanceTo(car.root.localToWorld(car.fit.wheel.clone())) > 0.45
        );
      }),
      'Passenger on opposite side sits clear of steering',
    );
    await evaluate(() => {
      v.resetOccupant(p);
      step(4);
    });
    await page.keyboard.press('k');
    await page.waitForFunction(
      () =>
        window.__game.workshop.model &&
        document.querySelector('#workshop-status').innerText.includes('Applies'),
      null,
      { timeout: 90000 },
    );
    await page.locator('[aria-label="Body #8c261e"]').click();
    await page.locator('#style-finish').selectOption('Gloss');
    await page.locator('#workshop-apply').click();
    await page.screenshot({ path: dir + '/garage.jpg' });
    assert.equal(
      await evaluate(() => JSON.parse(localStorage['combata.workshop.1']).bugatti.paint),
      '#8c261e',
    );
    await page.locator('#edit-npc').click();
    await page.locator('#style-hat').selectOption('Bucket');
    await page.locator('#style-hair').selectOption('Fade');
    await page.locator('#style-shades').check();
    await page.locator('#style-build').press('End');
    await page.locator('#workshop-apply').click();
    await page.screenshot({ path: dir + '/npc.jpg' });
    assert.equal(await evaluate(() => JSON.parse(localStorage['combata.workshop.1']).npc.hat), 'Bucket');
    await page.locator('#style-outfit').click();
    await page.locator('#style-fabric').selectOption('Check');
    await page.locator('#style-cut').selectOption('Cargo');
    await page.locator('#style-shirt').fill('#923522');
    await page.locator('#workshop-apply').click();
    await page.screenshot({ path: dir + '/clothes.jpg' });
    assert.equal(await evaluate(() => JSON.parse(localStorage['combata.workshop.1']).npc.cut), 'Cargo');
    await page.locator('#edit-player').click();
    await page.locator('#style-build').press('End');
    await page.locator('#workshop-apply').click();
    assert.ok(await evaluate(() => c.model.getObjectByName('baseobj').morphTargetInfluences[0] === 1));
    await page.keyboard.press('k');
    await evaluate(() => step(20));
    await capture('custom');
  }
  assert.deepEqual(errors, []);
  console.log('Gameplay passed');
} finally {
  await browser.close();
}
