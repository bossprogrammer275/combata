import test from 'node:test';
import assert from 'node:assert/strict';
import { ImageBitmapLoader, ImageLoader } from 'three';
import { CharacterTextures, configureAssets, createModelLoader } from '../js/asset-budget.js';

// Exercise the browser branches without a WebGL context. The real GLTFLoader
// still chooses samplers, wraps images and shares sources between slots.
class Bitmap {
  constructor(width, height) { this.width = width; this.height = height; }
  close() { this.closed = true; }
}

test.beforeEach(t => {
  const globals = {
    self: globalThis,
    ImageBitmap: Bitmap,
    createImageBitmap: async (_, options) => new Bitmap(options.resizeWidth, options.resizeHeight),
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  configureAssets('balanced', 4);
});

async function sampleModel() {
  return createModelLoader().parseAsync(JSON.stringify({
    asset: { version: '2.0' }, scenes: [{}],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }, { source: 1 }, { source: 0, sampler: 0 }],
    samplers: [{ wrapS: 33071 }],
    images: Array.from({ length: 16 }, (_, i) => ({ uri: `map-${i}.png` })),
  }), './');
}

test('dense color maps keep extra detail even when another sampler loads first', async t => {
  const decode = t.mock.method(ImageBitmapLoader.prototype, 'loadAsync', async () => new Bitmap(2048, 1024));
  const { parser } = await sampleModel();
  const other = await parser.getDependency('texture', 2);
  const color = await parser.getDependency('texture', 0);
  const normal = await parser.getDependency('texture', 1);
  assert.equal(other.image, color.image);
  assert.notEqual(other.wrapS, color.wrapS);
  assert.equal(decode.mock.callCount(), 2);
  assert.deepEqual([color.image.width, color.image.height], [448, 224]);
  assert.deepEqual([normal.image.width, normal.image.height], [320, 160]);
  assert.equal(configureAssets('ultra', 8).denseColor, 2048);
  assert.equal(configureAssets('high', 4).denseColor, 512);
});

test('character readiness waits for shared images and a single Y flip', async t => {
  const pending = Promise.withResolvers();
  const decode = t.mock.method(ImageBitmapLoader.prototype, 'loadAsync', () => pending.promise);
  const loader = new CharacterTextures();
  const a = loader.load('shirt.png'), b = loader.load('shirt.png');
  const ready = loader.ready();
  assert.equal(a.image, null);
  const source = new Bitmap(2048, 2048);
  pending.resolve(source);
  await ready;
  assert.equal(decode.mock.callCount(), 1);
  assert.equal(decode.mock.calls[0].this.options.imageOrientation, 'flipY');
  assert.equal(a.flipY, false);
  assert.equal(a.image, b.image);
  assert.equal(a.image.width, 1024);
  assert.equal(source.closed, true);
});

test('native decode retry preserves FBX and glTF orientation after bitmap failure', async t => {
  t.mock.method(ImageBitmapLoader.prototype, 'loadAsync', async () => { throw Error('unsupported'); });
  const retry = t.mock.method(ImageLoader.prototype, 'loadAsync', async () => ({ width: 64, height: 64 }));
  const loader = new CharacterTextures().setPath('rig/');
  const shirt = loader.load('shirt.png');
  loader.setPath('next/'); // FBXLoader can change its path before the retry
  await loader.ready();
  assert.equal(retry.mock.calls[0].this.path, 'rig/');
  assert.equal(shirt.image.width, 64);
  assert.equal(shirt.flipY, true);
  const { parser } = await sampleModel();
  const color = await parser.getDependency('texture', 0);
  assert.equal(color.image.width, 64);
  assert.equal(color.flipY, false);
  assert.equal(retry.mock.callCount(), 2);
});
