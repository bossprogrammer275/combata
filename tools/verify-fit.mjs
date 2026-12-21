// Reproducible asset-stage tests. Run against npm start. World collisions
// and the full Rapier update loop are covered by verify-gameplay.mjs.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { verifyGrips } from './verify-grips.mjs';
import { variation } from '../js/wardrobe.js';
const profiles = new Set(Array.from({ length: 10000 }, (_, i) => JSON.stringify(variation(i))));
assert.equal(profiles.size, 10000);
const dir = process.env.SHOTS || 'artifacts/fit';
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.route('**/fit-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<script type="importmap">{"imports":{"three":"./js/lib/three.module.js","three-mesh-bvh":"./js/lib/three-mesh-bvh.module.js"}}</script><body>',
    }),
  );
  await page.goto(new URL('/fit-test', process.env.BASE || 'http://localhost:3000').href);
  const kinds = await page.evaluate(async () => {
    const T = await import('three');
    const { Player } = await import('./js/player.js');
    const { VehicleSystem, CAR_MODELS } = await import('./js/vehicles.js');
    const { gripPoint } = await import('./js/vehicle-rig.js');
    const { variation, dress } = await import('./js/wardrobe.js');
    const world = {
      groundHeightAt: () => 0,
      colliderAt: () => false,
      colliders: [],
      addCollider: () => null,
    };
    const scene = new T.Scene(),
      cam = new T.PerspectiveCamera(36, 1.5, 0.025, 80);
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.localClippingEnabled = true;
    renderer.setSize(720, 480);
    scene.background = new T.Color(0xabb7c4);
    scene.add(new T.HemisphereLight(0xfffaff, 0xc2bdab, 1.7));
    const sun = new T.DirectionalLight(0xffecd5, 2);
    sun.position.set(3, 6, 4);
    scene.add(sun);
    const p = new Player(cam, world, {}),
      v = new VehicleSystem(scene, world, cam, {});
    const c = p.char,
      w = await c.weaponReady;
    scene.add(c.root);
    p.pos.set(0, 0, 0);
    p.onGround = true;
    p.bodyYaw = p.yaw = -Math.PI;
    p.syncCharacter();
    function tick(n, input = {}) {
      for (let i = 0; i < n; i++) v.update(1 / 60, input, p);
    }
    function photo() {
      renderer.render(scene, cam);
      return renderer.domElement.toDataURL('image/jpeg', 0.96).split(',')[1];
    }
    Object.assign(window, { T, cam, p, c, w, v, scene, tick, photo, gripPoint, variation, dress, renderer });
    return Object.keys(CAR_MODELS);
  });
  async function shot(name) {
    const data = await page.evaluate(() => photo());
    assert.ok(data.length > 5000);
    await writeFile(dir + '/' + name + '.jpg', Buffer.from(data, 'base64'));
  }
  for (let i = 0; i < 6; i++) {
    await page.evaluate(async (i) => {
      const { caps } = await import('./js/wardrobe.js');
      const options = variation(i * 11 + 2);
      options.hat = caps[i];
      options.build = i === 0 ? 1 : options.build;
      dress(c, options);
      c.update(0.1);
      cam.position.set(0.73, 1.16, 2.94);
      cam.lookAt(0, 0.88, 0);
    }, i);
    await shot('look-' + i);
  }
  for (const kind of kinds) {
    const result = await page.evaluate(async (kind) => {
      dress(c, {});
      const car = (window.car = await v.spawn({ kind, x: 0, z: 0, ry: Math.PI }));
      if (!car) throw Error(String(v.lastSpawnError));
      const { rig } = w;
      let worst = 0, ankleError = 0;
      const seats = car.interactionAnchors.seats;
      const positions = [];
      const soleOffsets = [];
      for (const seat of seats) {
        p.pos.copy(car.root.localToWorld(seat.anchors.entry.clone()));
        if (!v.enter(car, p, seat.id)) throw Error('Unavailable ' + seat.id);
        if (v._enterState || v.driver !== car) throw Error('Entry delayed');
        for (const side of ['Left', 'Right']) {
          const foot = car.root.worldToLocal(rig.pos(side + 'Foot'));
          const error = Math.abs(foot.y - 0.0892 - seat.anchors.floor.y);
          ankleError = Math.max(ankleError, error);
          if (error > 0.005) throw Error('Foot misses floor ' + kind + ' ' + seat.id + ' ' + error);
        }
        tick(2);
        scene.updateMatrixWorld(true);
        const local = car.root.matrixWorld.clone().invert();
        const soles = [Infinity, Infinity];
        for (const shoe of rig.skinned.filter(mesh => mesh.name === 'shoes01obj')) {
          shoe.skeleton.update();
          const point = new T.Vector3();
          for (let i = 0; i < shoe.geometry.attributes.position.count; i++) {
            shoe.getVertexPosition(i, point).applyMatrix4(shoe.matrixWorld).applyMatrix4(local);
            const index = point.x < seat.anchors.floor.x ? 0 : 1;
            soles[index] = Math.min(soles[index], point.y - seat.anchors.floor.y);
          }
        }
        soleOffsets.push(...soles);
        if (v.driver !== car || car.activeSeat.id !== seat.id) throw Error('Wrong seat ' + seat.id);
        const hip = car.root.worldToLocal(rig.pos('Hips'));
        if (hip.distanceTo(seat.anchors.occupant) > 0.005 || positions.some((o) => o.distanceTo(hip) < 0.24))
          throw Error('Seat overlap ' + seat.id);
        positions.push(hip);
        if (seat.role === 'driver') {
          const inputs = [0,-1,1].map(right=>({right}));
          if (car.flight) {
            for (const right of [-1,1]) for (const sprint of [true,false])
              inputs.push({right,forward:1,sprint,crouch:!sprint});
          }
          for (const input of inputs) {
            tick(55, input);
            if (input.right && !car.flight) {
              // Local +X points to the driver's left. Track a mark on the
              // top of the rim (forward on handlebars) and the front tyres.
              const sw=car.steeringWheel;
              const mark=new T.Vector3(0,kind==='bike'?0:1,kind==='bike'?1:0);
              mark.applyQuaternion(sw.pivot.quaternion);
              if (mark.x*input.right >= 0 || car.wheels.some(w=>w.front && w.pivot.rotation.y*input.right>=0))
                throw Error('Steering direction disagrees with key input on '+kind);
            }
            for (const sign of [-1, 1]) {
              const palm = rig.palm(sign === 1 ? 'Left' : 'Right');
              worst = Math.max(worst, palm.distanceTo(gripPoint(car, sign)));
            }
          }
        } else {
          tick(10, { right: 1, forward: 1 });
          if (car.speed || c._poseMode !== 'sit_idle') throw Error('Passenger input leaked');
          for (const side of ['Left', 'Right']) {
            const away = rig.palm(side).distanceTo(car.root.localToWorld(car.fit.wheel.clone()));
            if (away < 0.42) throw Error('Passenger hand near wheel ' + seat.id);
          }
        }
        if (car.flight && seat.role === 'driver') tick(270, {crouch:true});
        if (!v.exit(p)) throw Error('Cannot exit ' + seat.id);
        tick(150);
        if (v.driver || c.root.parent !== scene || c.model.scale.x < 0) throw Error('Failed exit ' + seat.id);
      }
      p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
      v.enter(car, p);
      tick(180);
      window.fullSkin = rig.skinned.find(mesh => mesh.name === 'baseobj').geometry;
      window.headDetails = rig.skinned.map(mesh => mesh.visible);
      v.toggleInteriorView();
      if (rig.skinned.find(mesh => mesh.name === 'teeth_baseobj')?.visible) throw Error('Mouth in cockpit');
      const cockpit = rig.skinned.find(mesh => mesh.name === 'baseobj').geometry;
      if (cockpit === fullSkin || cockpit.index.count >= fullSkin.index.count) throw Error('Cockpit skin missing');
      tick(55, { right: 1 });
      for (let i = 0; i < 45; i++) v.updateChaseCamera(0.05, {}, p);
      return { kind, minSole: Math.min(...soleOffsets), maxSole: Math.max(...soleOffsets), floors: seats.map(s => [s.floorSource, s.anchors.floor.y]), ankleError, seats: seats.length, worstPalmErrorMm: worst * 1000 };
    }, kind);
    console.log(result);
    await shot(kind + '-wheel');
    if (kind==='van' || kind==='bus') {
      await page.evaluate(()=>tick(70,{right:-1}));
      await shot(kind+'-left');
      await page.evaluate(()=>tick(70,{right:1}));
    }
    await page.evaluate(() => {
      // Look off centre and accelerate with a pitched/rolled chassis. The
      // eye, view direction and FOV must remain fixed relative to the seat.
      const initial = car.root.quaternion.clone(), speed = car.speed;
      const localPose = () => ({
        eye: car.root.worldToLocal(cam.position.clone()),
        view: car.root.quaternion.clone().invert().multiply(cam.quaternion),
        fov: cam.fov,
      });
      car.speed = 0;
      v.updateChaseCamera(1/60,{mouseDX:82, mouseDY:37},p);
      const parked = localPose();
      for (const velocity of [12, 40, 70, -15, 0]) {
        car.speed = velocity;
        car.root.quaternion.copy(initial);
        car.root.rotateX(.06);
        car.root.rotateZ(-.08);
        for (let frame=0; frame<90; frame++) v.updateChaseCamera(1/60,{},p);
        const moving = localPose();
        if (moving.eye.distanceTo(parked.eye)>1e-5 || moving.view.angleTo(parked.view)>1e-5 ||
            moving.fov!==parked.fov) throw Error('Speed changed cabin view in '+car.kind);
      }
      car.root.quaternion.copy(initial);
      car.speed = speed;
      v.updateChaseCamera(1/60,{mouseDX:-82, mouseDY:-37},p);
    });
    assert.ok(result.worstPalmErrorMm < 6, kind);
    assert.ok(result.minSole >= -0.002 && result.maxSole < 0.002, kind + " shoe clearance");
    await page.evaluate(() => {
      v.toggleInteriorView();
      if (w.rig.skinned.some((mesh, i) => mesh.visible !== headDetails[i])) throw Error('Face visibility changed');
      if (w.rig.skinned.find(mesh => mesh.name === 'baseobj').geometry !== fullSkin)
        throw Error('Full head not restored on camera change');
      const { occupant, floor } = car.activeSeat.anchors;
      car.fit.model.visible = false;
      const mat = new T.Mesh(new T.BoxGeometry(0.6, 0.025, 1.1), new T.MeshStandardMaterial({ color: 0x404752 }));
      mat.position.copy(floor).add(new T.Vector3(0, -0.0125, -0.15));
      car.root.add(mat);
      cam.position.copy(car.root.localToWorld(occupant.clone().add(new T.Vector3(2.55, 0.16, 0.7))));
      cam.lookAt(car.root.localToWorld(occupant.clone().add(new T.Vector3(0, 0.27, 0.25))));
      cam.fov = 34;
      cam.updateProjectionMatrix();
    });
    await shot(kind + '-floor');
    await page.evaluate(() => {
      v.resetOccupant(p);
      scene.remove(car.root);
    });
  }
  await verifyGrips(page);
  assert.deepEqual(errors, []);
  console.log('All seat, steering and wardrobe checks passed');
} finally {
  await browser.close();
}
