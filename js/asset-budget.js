// A quality change reloads the game. Leave editors and calibration tools at
// source resolution unless the gameplay entry point explicitly opts in.
import { Cache, ImageBitmapLoader, Texture, TextureLoader } from 'three';
import { GLTFLoader } from './lib/GLTFLoader.js';

const presets = {
  'ultra-low': { edge: 256, character: 512, dense: 128, jobs: 2 },
  low:         { edge: 512, character: 768, dense: 256, jobs: 2 },
  balanced:    { edge: 768, character: 1024, dense: 320, jobs: 2 },
  medium:      { edge: 768, character: 1024, dense: 384, jobs: 3 },
  high:        { edge: 1024, character: 1536, dense: 512, jobs: 4 },
  ultra:       { edge: 2048, character: 2048, dense: 1024, jobs: 6 },
};

let budget;
export function configureAssets(quality, memoryGB) {
  const profile = presets[quality] || presets.medium;
  budget = { ...profile, refraction: quality === 'high' || quality === 'ultra' };
  if (memoryGB > 0 && memoryGB <= 4) {
    budget.jobs = 2;
    budget.refraction = false;
    budget.character = Math.min(profile.character, 1024);
    budget.dense = Math.min(profile.dense, 384);
  }
  return budget;
}

export function fitImage(width, height, edge) {
  const ratio = Math.min(1, edge / Math.max(width, height));
  return [Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio))];
}

// Model-level concurrency alone doesn't bound a bus with 53 embedded images.
// Share one queue across concurrently loading vehicles, characters and chunks.
const pending = [];
let active = 0;
function drain() {
  while (pending.length && active < budget.jobs) {
    const job = pending.shift();
    active++;
    job().finally(() => { active--; drain(); });
  }
}

async function resize(bitmap, edge) {
  if (Math.max(bitmap.width, bitmap.height) <= edge) return bitmap;
  const [resizeWidth, resizeHeight] = fitImage(bitmap.width, bitmap.height, edge);
  try {
    const smaller = await createImageBitmap(bitmap, {
      resizeWidth, resizeHeight, resizeQuality: 'high',
      colorSpaceConversion: 'none', premultiplyAlpha: 'none',
    });
    bitmap.close();
    return smaller;
  } catch {
    // Some older implementations decode but cannot resize ImageBitmaps.
    return bitmap;
  }
}

function loadBitmap(loader, url, edge, onLoad, onError) {
  pending.push(async () => {
    try {
      const original = await loader.loadAsync(url);
      onLoad(await resize(original, edge));
    } catch (error) {
      onError?.(error);
    }
  });
  drain();
}

export function createModelLoader() {
  return new GLTFLoader().register(parser => {
    const loader = parser.textureLoader;
    if (budget && loader.isImageBitmapLoader && !Cache.enabled) {
      // Keep glTF sampler, UV, color space and source sharing in GLTFLoader.
      // Only intercept ordinary bitmaps, never compressed texture decoders.
      const edge = parser.json.images?.length >= 16 ? budget.dense : budget.edge;
      parser.textureLoader = {
        isImageBitmapLoader: true,
        load(url, onLoad, progress, onError) {
          loadBitmap(loader, url, edge, onLoad, onError);
        },
      };
    }
    return {
      name: 'GameTextureBudget',
      afterRoot({ scene }) {
        if (!budget || budget.refraction) return;
        // A single refractive windshield triggers another opaque scene pass.
        // Keep tint and reflections with alpha glass on constrained profiles.
        scene.traverse(node => {
          if (!node.isMesh) return;
          for (const mat of [].concat(node.material)) {
            if (!(mat?.transmission > 0)) continue;
            mat.opacity = Math.min(mat.opacity, 1 - mat.transmission * 0.8);
            mat.transmission = 0;
            mat.transparent = true;
            mat.depthWrite = false;
            mat.forceSinglePass = true;
          }
        });
      },
    };
  });
}

// FBX and wardrobe textures normally rely on WebGL's Y flip. ImageBitmap
// ignores that unpack flag, so flip at decode time instead.
export class CharacterTextures extends TextureLoader {
  load(url, onLoad, progress, onError) {
    if (!budget || typeof createImageBitmap !== 'function' || Cache.enabled) {
      return super.load(url, onLoad, progress, onError);
    }
    const texture = new Texture();
    const loader = new ImageBitmapLoader(this.manager)
      .setPath(this.path).setCrossOrigin(this.crossOrigin)
      .setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
    const release = () => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); };
    loadBitmap(loader, url, budget.character, image => {
      release();
      texture.image = image;
      texture.flipY = false;
      texture.needsUpdate = true;
      onLoad?.(texture);
    }, error => {
      release();
      if (onError) onError(error);
      else console.warn('Character texture failed to load', error);
    });
    return texture;
  }
}
