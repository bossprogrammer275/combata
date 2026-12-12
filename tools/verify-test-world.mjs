import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { globSync } from 'glob';

const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const map = await readJson('data/worlds/test.json');
const worldSource = await readFile('js/world.js', 'utf8');
const editorSource = await readFile('map-editor.html', 'utf8');
const mainSource = await readFile('js/main.js', 'utf8');
const vehicleSource = await readFile('js/vehicles.js', 'utf8');
const civilianSource = await readFile('js/civilians.js', 'utf8');

const sourceAssets = new Set(globSync('data/models/assets/**/*.{glb,gltf}', { nodir: true })
  .map(path => path.replace(/\\/g, '/').replace(/^data\\/models\\/assets\\//, '')));
const expectedAssets = [
  'ilorin_innovation_hub.glb',
  'low_poly_street_light.glb',
  'others/concrete_road_barrier_photoscanned/scene.gltf',
  'others/fence_-_11mb.glb',
  'others/stair.glb',
  'others/low_poly_plastic_crates.glb',
  'others/wooden_bench.glb',
  'tree_low-poly.glb',
].sort();
const placedAssets = (map.glbAssets || [])
  .map(asset => String(asset.url || '').replace(/^\\.\\/data\\/models\\/assets\\//, ''))
  .sort();

assert.equal(placedAssets.length, expectedAssets.length, 'Compact test map must load only its curated model set.');
assert.equal(new Set(placedAssets).size, placedAssets.length, 'A model asset appears more than once in test.json.');
assert.deepEqual(placedAssets, expectedAssets, 'Test map model set changed; update the curated inventory intentionally.');
for (const asset of expectedAssets) {
  assert.ok(sourceAssets.has(asset), 'Required test asset is missing from data/models/assets: ' + asset);
}
assert.equal(map.id, 'test');
assert.equal(map.testWorld?.expectedAssetCount, 8, 'Runtime must verify the eight curated model placements.');
assert.equal(map.bounds, 125, 'The test block must stay within a 250m square.');
assert.equal(map.ground?.size, 250, 'Ground footprint must be 250m across.');
const placementKeys = map.glbAssets.map(asset => asset.x + ',' + asset.z);
assert.equal(new Set(placementKeys).size, placementKeys.length,
  'Each test asset must occupy a separate inspection position.');
assert.equal(map.streaming?.enabled, false, 'Streaming must be disabled in the test world.');
assert.equal(map.streaming?.assetConcurrency, 1, 'Test world uses one-asset loading concurrency for the low-memory target.');
assert.equal(map.disableAutoSpawns, true, 'Ambient combat spawns must not contaminate the interaction test.');
assert.equal(map.disableHostiles, true, 'The test world must not auto-spawn hostiles.');

assert.equal(map.npcLimit, 1);
assert.equal(map.npcSpawns?.length, 1, 'One NPC should spawn in the compact test world.');
assert.deepEqual(
  [...new Set(map.npcSpawns.map(spawn => spawn.profile))].sort(),
  ['civilian'],
);
assert.equal(map.trafficVehicles?.length, 0, 'Traffic is disabled in the compact engine test world.');
assert.equal(map.vehicles?.length, 1, 'Only the Bugatti should be loaded as the test vehicle.');
assert.equal(map.vehicles?.[0]?.kind, 'bugatti');
assert.ok(map.roads?.length >= 5, 'Street network needs intersections and ramp connections.');

const rampRoads = map.roads.filter(road => /ramp/i.test(road.name || ''));
assert.ok(rampRoads.length >= 3, 'Multiple diagonal hill ramps must be present.');
const pointToSegmentDistance = (point, a, b) => {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 1e-8
    ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSq))
    : 0;
  return Math.hypot(point[0] - (a[0] + dx * t), point[1] - (a[1] + dz * t));
};
for (const road of rampRoads) {
  const elevations = road.points.map(point => Number(point[2]) || 0);
  assert.ok(Math.max(...elevations) - Math.min(...elevations) > 1, road.name + ' must have a real height profile.');
  const endpoint = road.points.at(-1);
  assert.ok(map.roads.some(other => other !== road && other.points.slice(1).some((point, index) =>
    pointToSegmentDistance(endpoint, other.points[index], point) < 2)),
  road.name + ' must connect back into a street.');
}
assert.ok(map.ground?.hills?.length >= 4, 'The test map needs multiple authored hills.');
assert.ok(map.ground?.cellSize > 0, 'Terrain must use a subdivided, measurable grid.');

const obstacles = map.testWorld?.obstacles || [];
for (const expectedHeight of [1, 1.6, 2.7]) {
  assert.ok(obstacles.some(item => Math.abs(item.h - expectedHeight) < 0.001),
    'Missing fence traversal height ' + expectedHeight + 'm.');
}
assert.ok(map.testWorld?.referenceWall?.height >= 5, 'Metre reference wall is missing.');
assert.equal(map.testWorld?.grassPatches?.length > 0, true, 'Decorative grass patches must be present.');
assert.equal(map.testWorld?.rocks?.length > 0, true, 'Rock props must be present.');
assert.equal(map.testWorld?.sandPatches?.length > 0, true, 'Sand test surfaces must be present.');

const nonCollidingFoliage = new Set([
  'others/hedge.glb',
  'others/low_poly_shrub.glb',
  'others/real_bush.glb',
]);
for (const asset of map.glbAssets) {
  const path = String(asset.url).replace(/^\.\/data\/models\/assets\//, '');
  if (nonCollidingFoliage.has(path)) {
    assert.equal(asset.noCollision, true, path + ' must never create collision.');
  }
}
assert.match(worldSource, /isSoftFoliage/);
assert.match(worldSource, /const hasNoCollision = !!a\.noCollision \|\| isSoftFoliage/);
assert.match(worldSource, /test_grass_no_collision/);
assert.match(worldSource, /_terrainHeightAt/);
assert.match(worldSource, /groundHeightAt\(x, z, maxHeight = Infinity\)/);
assert.match(worldSource, /configuredConcurrency/);
assert.match(worldSource, /assetDimensionBase/);
assert.match(worldSource, /_reportTestWorldAssetLoads/);
assert.match(worldSource, /All ' \+ loadedCount \+ ' authored GLB\/glTF assets loaded successfully/);
assert.match(worldSource, /dimensions\.widthM/);
assert.match(worldSource, /dimensions\.heightM/);

assert.match(editorSource, /Edit global model size/);
assert.match(editorSource, /applyAeGlobalDimensions/);
assert.match(editorSource, /saveGlobalAssetDimensions/);
assert.match(editorSource, /\/api\/asset-overrides/);
assert.match(editorSource, /Width \(m\)/);
assert.match(editorSource, /Height \(m\)/);
assert.match(mainSource, /'test\.json'/);
assert.match(mainSource, /this\.vehicles\.updateTraffic\(dt\)/);
assert.match(vehicleSource, /_createTrafficRoute/);
assert.match(vehicleSource, /this\._trafficVehicles\.push\(vehicle\)/);
assert.match(civilianSource, /authoredSpawns/);
assert.match(civilianSource, /spawnAt\(selected, spawn\.profile/);

console.log('[TestWorld] PASS — eight curated GLB/glTF test assets are placed once.');
console.log('[TestWorld] PASS — streaming disabled; 1-model decode concurrency.');
console.log('[TestWorld] PASS — one NPC and one Bugatti; background traffic disabled.');
console.log('[TestWorld] PASS — hills, ramp profiles, traversal height tests, sand, rocks and non-colliding foliage.');
console.log('[TestWorld] PASS — live global model sizing metadata is wired to runtime loading.');
