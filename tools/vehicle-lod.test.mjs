import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Mesh, PerspectiveCamera, PlaneGeometry } from 'three';
import { prepareVehicleLod, updateVehicleLod } from '../js/vehicle-lod.js';
import { simplifyVehiclePart } from '../js/workers/vehicle-simplify.js';

test('a tiny disconnected panel survives simplification with and without UVs', async () => {
  const body = new PlaneGeometry(10, 10, 32, 32);
  const n = body.attributes.position.count;
  // One material covers the entire body and an isolated light. Meshopt can
  // collapse the light before reaching the body triangle budget.
  const light = [n, n + 1, n + 2];
  const positions = new Float32Array([...body.attributes.position.array, 0, 0, 3, 0.0001, 0, 3, 0, 0.0001, 3]);
  const uv = new Float32Array([...body.attributes.uv.array, 0, 0, 0, 0, 0, 0]);
  for (const lockBorders of [false, true]) {
    for (const texture of [uv, null]) {
      const indices = new Uint16Array([...body.index.array, ...light]);
      const reduced = await simplifyVehiclePart({ indices, positions, uv: texture, lockBorders });
      assert.ok(reduced && reduced.length < indices.length * 0.8);
      assert.deepEqual([...reduced.filter(i => i >= n)], light);
      assert.deepEqual(indices.subarray(0, body.index.count), body.index.array);
      if (lockBorders) {
        const vertices = new Set(reduced);
        for (let x = 0; x <= 32; x++) assert.ok(vertices.has(x), 'top border must remain intact');
      }
    }
  }
});

function fakeWorker(t) {
  const worker = globalThis.Worker;
  t.after(() => {
    if (worker) globalThis.Worker = worker;
    else delete globalThis.Worker;
  });
  const jobs = [];
  globalThis.Worker = class {
    postMessage(data) { jobs.push({ worker: this, data }); }
    terminate() {}
  };
  return jobs;
}

function vehicle(...parts) {
  const root = new Group();
  for (const geometry of parts) root.add(new Mesh(geometry));
  const car = { root, half: { z: 6 } };
  prepareVehicleLod(car);
  return car;
}

test('clones share one job per part and all parts change detail together', t => {
  const jobs = fakeWorker(t);
  const body = new PlaneGeometry(10, 10, 32, 32);
  const panel = body.clone();
  const car = vehicle(body, panel);
  const clone = vehicle(body, panel);
  const system = { vehicles: [car, clone] };
  const camera = new PerspectiveCamera(75);
  const update = () => updateVehicleLod(system, camera, 'ultra');
  camera.position.z = 85;
  update();
  assert.equal(jobs.length, 0, 'near end of a long vehicle is still close');
  camera.position.z = 90;
  update();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].data.lockBorders, true);
  assert.equal(jobs[0].data.uv, body.attributes.uv.array);
  jobs[0].worker.onmessage({ data: body.index.array.slice(0, 600) });
  update();
  assert.equal(car.root.children[0].geometry, body, 'panel has not finished');
  jobs[1].worker.onmessage({ data: null }); // cannot safely simplify this panel
  update();
  const reduced = car.root.children[0].geometry;
  assert.notEqual(reduced, body);
  assert.equal(reduced.attributes.uv, body.attributes.uv);
  assert.equal(clone.root.children[0].geometry, reduced);
  assert.equal(car.root.children[1].geometry, panel);
  assert.equal(jobs.length, 2);

  camera.fov = 35;
  update();
  assert.equal(car.root.children[0].geometry, body, 'weapon sight must restore detail');
  camera.fov = 75;
  system._enterState = { veh: car };
  update();
  assert.equal(car.root.children[0].geometry, body);
  assert.equal(clone.root.children[0].geometry, reduced);
  assert.equal(jobs.length, 2, 'zooming must reuse completed jobs');
});

test('leave draw ranges, material groups and morph targets on their original geometry', t => {
  fakeWorker(t);
  const ranged = new PlaneGeometry(10, 10, 32, 32);
  const grouped = ranged.clone();
  const morphed = ranged.clone();
  ranged.setDrawRange(3, Infinity);
  grouped.addGroup(0, 3000, 0);
  morphed.morphAttributes.normal = [morphed.attributes.normal];
  assert.equal(vehicle(ranged, grouped, morphed).lodParts.length, 0);
});
