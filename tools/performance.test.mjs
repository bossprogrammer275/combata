import { BVHWorld } from '../js/bvh-collision.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, MeshBasicMaterial, Texture, Vector3 } from 'three';
import { configureAssets, fitImage } from '../js/asset-budget.js';
import { World } from '../js/world.js';
import { updateVehicleLod } from '../js/vehicle-lod.js';

test('bitmap policy preserves aspect ratio, never upscales and caps parallel jobs', () => {
  assert.deepEqual(fitImage(4096, 1024, 512), [512,128]);
  assert.deepEqual(fitImage(64, 32, 512), [64,32]);
  assert.deepEqual(fitImage(1, 4096, 256), [1,256]);
  for (const quality of ['ultra-low', 'low', 'balanced', 'medium', 'high']) {
    const budget = configureAssets(quality, 4);
    assert.ok(budget.jobs <= 2 && budget.dense <= 384 && budget.character <= 1024);
    assert.equal(budget.refraction, false);
  }
  assert.ok(configureAssets('ultra', 8).refraction);
});

test('100,000 distant cells add no lookups to the spawn query or stats', () => {
  const world = Object.create(World.prototype);
  const cells = new Map();
  world._streamingConfig = { chunkSize: 96, enabled: true };
  world._residentChunks = new Set();
  world._streamingQueue = [];
  world._totalPlacements = 100001;
  for (let x = 1; x <= 100000; x++) cells.set(x + ',1000', { state: 'unloaded' });
  cells.set('-1,-1', { state: 'unloaded', minX: -96, maxX: 0, minZ: -96, maxZ: 0 });
  let reads = 0;
  world._streamingChunks = { size: cells.size, get(key) { reads++; return cells.get(key); } };
  assert.equal(world._nearbyChunks({ x: -1, z: -1 }, 144).length, 1);
  assert.equal(world.getStreamingStats().totalPlacements, 100001);
  assert.equal(reads, 16);
  // Containing cell must load even at a corner with a very short radius.
  assert.equal(world._nearbyChunks({ x: -1, z: -1 }, 10).length, 1);
});

test('only the last stream reference releases a shared bitmap, never the environment', () => {
  const world = Object.create(World.prototype);
  const scene = new Group();
  const envMap = new Texture();
  const image = { close() { closed++; } };
  let closed = 0, envDisposals = 0;
  envMap.addEventListener('dispose', () => envDisposals++);
  scene.add(new Mesh(undefined, new MeshBasicMaterial({ map: new Texture(image), envMap })));
  world.scene = { environment: envMap };
  world._glbUrlRefCounts = new Map([['asset',2]]);
  world._glbModelCache = new Map([['asset',scene]]);
  const chunk = { assetUrls: new Map([['asset',1]]) };
  world._releaseStreamingAssetRefs(chunk);
  assert.equal(closed, 0);
  world._releaseStreamingAssetRefs(chunk);
  assert.equal(closed, 1);
  assert.equal(world._glbModelCache.size, 0);
  assert.equal(envDisposals, 0);
});

test('unload removes doors and traversal records and leaves dynamic colliders alone', async () => {
  const world = Object.create(World.prototype);
  const chunk = { state: 'unloaded', assets: [{}], key: '0,0' };
  for (const key of ['colliders','actions','climbables','interiors','portals','roofAccess','npcInteractables',
    'reactiveObjects','coverPoints','worldKitComponents','_buildingData','vehicleSpawns','roadPhysicsMeshes',
    'calibratedRoadChains','calibratedTraversalCandidates','calibratedDoors']) world[key] = [];
  world._residentChunks = new Set();
  world._streamingConfig = { assetConcurrency: 1 };
  world.bvhWorld = new BVHWorld();
  world._loadGLBAsset = async () => {
    world.addCollider(0,0,0,1,1,1);
    world.addCollider(4,0,0,1,1,1,false,null,null);
    world.calibratedDoors.push({});
    world.calibratedTraversalCandidates.push({});
  };
  await world._loadStreamingChunk(chunk);
  assert.equal(chunk.items.colliders.length, 1);
  assert.ok(world._unloadStreamingChunk(chunk));
  assert.equal(world.colliders.length, 1);
  assert.equal(world.colliders[0].min.x, 3.5);
  assert.deepEqual(world.bvhWorld.aabbColliders, world.colliders);
  assert.equal(world.bvhWorld._aabbIndexKeys.size, 1);
  assert.equal(world.calibratedDoors.length + world.calibratedTraversalCandidates.length, 0);
});

test('distance hysteresis preserves full vehicle detail for the driver', () => {
  const mesh = {}, level = { source: {}, reduced: {} };
  const car = { root: new Group(), lodParts: [{ mesh, level }] };
  const system = { vehicles: [car] };
  const at = z => updateVehicleLod(system, { position: new Vector3(0,0,z), zoom: 1 }, 'balanced');
  at(25);
  assert.equal(mesh.geometry, level.reduced);
  at(23);
  assert.equal(mesh.geometry, level.reduced);
  at(19);
  assert.equal(mesh.geometry, level.source);
  at(50);
  system.driver = car;
  at(50);
  assert.equal(mesh.geometry, level.source);
});
