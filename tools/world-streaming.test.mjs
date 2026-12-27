import assert from 'node:assert/strict';
import test from 'node:test';
import { World } from '../js/world.js';

async function spawn(config, startPoint, glbAssets) {
  const world = Object.create(World.prototype);
  world._streamingConfig = { enabled: true, ...config };
  world._streamingChunks = new Map();
  world._residentChunks = new Set();
  world._streamingQueue = [];
  world._rebuildGrid = () => {};
  world.startPoint = startPoint;
  world._loadStreamingChunk = async chunk => {
    chunk.state = 'loaded';
    world._residentChunks.add(chunk);
  };
  await world._spawnGLBAssets({ glbAssets });
  return world;
}

test('oversized cells also load nearby models across boundaries before crossing', async () => {
  const world = await spawn({ chunkSize: 256, initialRadius: 64, loadRadius: 80 },
    { x: -1, z: -1 }, [
      { x: -240, z: -240 }, // occupied cell
      { x: 240, z: 240 },
      { x: 1, z: 1 },       // adjacent across both axes
      { x: 250, z: -1 },    // distant placement in an adjacent cell
      { x: -1, z: 75 },     // just inside prefetch range
    ]);
  assert.deepEqual([...world._residentChunks].map(chunk => chunk.key), ['-1,-1', '0,0']);
  const nearby = world._nearbyChunks(world.startPoint, 80);
  assert.equal(nearby.length, 1);
  assert.equal(nearby[0].chunk.key, '-1,0');
  assert.equal(nearby[0].distance, 76);
});

test('ordinary city cells keep the existing centre-based residency budget', async () => {
  const world = await spawn({ chunkSize: 96, initialRadius: 96 },
    { x: 10, z: 166 }, [{ x: 12, z: 166 }, { x: 10, z: 90 }]);
  assert.equal(world.getStreamingStats().loadedPlacements, 1);
  assert.equal(world._nearbyChunks(world.startPoint, 144).length, 1);
});
