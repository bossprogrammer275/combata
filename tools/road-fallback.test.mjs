import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Group, Raycaster, Vector3 } from 'three';
import { World } from '../js/world.js';

function makeWorld() {
  const world = Object.create(World.prototype);
  Object.assign(world, {
    _quality: 'ultra-low', group: new Group(), sceneData: { disableAutoSpawns: true },
    _boxBatch: [], _planeBatch: [], _ribbonBatch: [], _trimBatch: [],
    roadPhysicsMeshes: [], colliders: [], climbables: [], legacyRoadSurfaceCount: 0,
    _loadRoadPackPrefabs: async () => null, _loadSidewalkKit: async () => null,
  });
  return world;
}

test('without imported kits every City A street and bridge keeps a tyre-contact surface', async () => {
  const world = makeWorld();
  const { roads } = JSON.parse(readFileSync(new URL('../data/worlds/city-a.json', import.meta.url)));
  await world._buildAuthoredRoads(roads);
  world._flushGeometry();
  // Innovation Hub Access overlaps Central Spine and is trimmed. Check
  // coverage at its authored points instead of requiring duplicate asphalt.
  assert.equal(world.legacyRoadSurfaceCount, world._roadChains.length);
  assert.ok(world._roadChains.every(chain => chain.surface === 'asphalt'));
  assert.notEqual(world.mRoad().color.getHex(), world._mats['lane-center-mark'].color.getHex());
  const roadMesh = world.group.children.find(child => child.material === world.mRoad());
  assert.ok(world.roadPhysicsMeshes.some(item => item.geometry === roadMesh.geometry));
  const down = new Vector3(0, -1, 0);
  for (const road of roads) {
    if (world._roadChains.some(chain => chain.name === road.name)) continue;
    for (const [x, z, y = 0] of road.points) {
      assert.ok(new Raycaster(new Vector3(x, y + 0.5, z), down, 0, 1).intersectObject(roadMesh).length, road.name);
    }
  }
  for (const road of world._roadChains) {
    if (road.name.includes('Imported Central Spans')) {
      for (const kind of ['bridge_deck', 'barrier']) {
        assert.ok(world.roadPhysicsMeshes.some(item => item.roadName === road.name && item.kind === kind));
      }
    }
    const i = Math.floor(road.pts.length / 2);
    const a = road.pts[i - 1], b = road.pts[i];
    const expected = (a.y + b.y) / 2 + road.roadY;
    const origin = new Vector3((a.x + b.x) / 2, expected + 0.5, (a.z + b.z) / 2);
    const hits = new Raycaster(origin, down, 0, 1).intersectObject(roadMesh);
    assert.ok(hits.some(hit => Math.abs(hit.point.y - expected) < 0.05), road.name);
  }
});

test('with the bridge kit, only the imported deck owns the road surface', async () => {
  const world = makeWorld();
  await world._buildAuthoredRoads([{
    name: 'Bridge', surface: 'modular-bridge', points: [[0, 0, 4], [0, 20, 4]], guardrails: true,
  }], new Map([['deck', {}]]));
  assert.equal(world.legacyRoadSurfaceCount, 0);
  assert.ok(!world._ribbonBatch.some(item => item.mat === world.mRoad()));
  assert.equal(world.roadPhysicsMeshes.length, 0);
});
