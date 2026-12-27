// A quality change reloads the game. Leave editors and calibration tools at
// source resolution unless the gameplay entry point explicitly opts in.
import { Cache, ImageBitmapLoader, ImageLoader, Texture, TextureLoader } from 'three';
import { GLTFLoader } from './lib/GLTFLoader.js';
import { setGlassRefraction } from './render-budget.js';

const presets = {
  'ultra-low': { edge: 256, character: 512, dense: 128, denseColor: 192, jobs: 2 },
  low:         { edge: 512, character: 768, dense: 256, denseColor: 320, jobs: 2 },
  balanced:    { edge: 768, character: 1024, dense: 320, denseColor: 448, jobs: 2 },
  medium:      { edge: 768, character: 1024, dense: 384, denseColor: 512, jobs: 3 },
  high:        { edge: 1024, character: 1536, dense: 512, denseColor: 768, jobs: 4 },
  ultra:       { edge: 2048, character: 2048, dense: 1024, denseColor: 2048, jobs: 6 },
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
    budget.denseColor = Math.min(profile.denseColor, 512);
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

function loadImage(loader, url) {
  return new ImageLoader(loader.manager)
    .setPath(loader.path).setCrossOrigin(loader.crossOrigin).loadAsync(url);
}

function loadBitmap(loader, url, edge) {
  return new Promise((resolve, reject) => {
    pending.push(() => loader.loadAsync(url)
      .then(bitmap => resize(bitmap, edge))
      // GLTFLoader silently replaces a rejected texture with null. Keep the
      // same URL alive for an ordinary image decode before reporting failure.
      .catch(() => loadImage(loader, url))
      .then(resolve, reject));
    drain();
  });
}

function bitmapLoader(loader, edge) {
  return {
    isImageBitmapLoader: true,
    load(url, onLoad, progress, onError) {
      loadBitmap(loader, url, edge).then(onLoad, onError);
    },
  };
}

export function createModelLoader() {
  return new GLTFLoader().register(parser => {
    const loader = parser.textureLoader;
    let colorLoader;
    const colors = new Set();
    if (budget && loader.isImageBitmapLoader && !Cache.enabled) {
      // Keep glTF sampler, UV, color space and source sharing in GLTFLoader.
      // Only intercept ordinary bitmaps, never compressed texture decoders.
      const dense = parser.json.images?.length >= 16;
      parser.textureLoader = bitmapLoader(loader, dense ? budget.dense : budget.edge);
      if (dense) {
        // Prioritize lettering, badges and alpha cutouts. Select by source
        // so sharing a map with another slot cannot lower its resolution.
        for (const material of parser.json.materials || []) {
          const map = material.pbrMetallicRoughness?.baseColorTexture;
          const source = parser.json.textures?.[map?.index]?.source;
          if (source !== undefined) colors.add(source);
        }
        colorLoader = bitmapLoader(loader, budget.denseColor);
      }
    }
    return {
      name: 'GameTextureBudget',
      loadTexture(index) {
        if (!colorLoader) return null;
        const source = parser.json.textures[index].source;
        if (!colors.has(source)) return null;
        const uri = parser.json.images[source].uri;
        if (uri && loader.manager.getHandler(uri)) return null;
        return parser.loadTextureImage(index, source, colorLoader);
      },
      afterRoot({ scene }) {
        if (budget && !budget.refraction) setGlassRefraction(scene, false);
      },
    };
  });
}

// FBX and wardrobe textures normally rely on WebGL's Y flip. ImageBitmap
// ignores that unpack flag, so flip at decode time instead.
export class CharacterTextures extends TextureLoader {
  // FBXLoader returns its scene as soon as it has started loading images.
  // Wait for this loader's decodes only, independent of world streaming.
  jobs = new Map();

  ready() {
    return Promise.allSettled(this.jobs.values());
  }

  load(url, onLoad, progress, onError) {
    const texture = new Texture();
    const key = (this.path || '') + url;
    let job = this.jobs.get(key);
    if (!job) {
      if (!budget || typeof createImageBitmap !== 'function' || Cache.enabled) {
        job = loadImage(this, url);
      } else {
        const loader = new ImageBitmapLoader(this.manager)
          .setPath(this.path).setCrossOrigin(this.crossOrigin)
          .setOptions({ imageOrientation: 'flipY', premultiplyAlpha: 'none' });
        job = loadBitmap(loader, url, budget.character);
      }
      // A single embedded FBX image can be referenced by multiple materials.
      job = job.finally(() => {
        this.jobs.delete(key);
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
      });
      this.jobs.set(key, job);
    }
    job.then(image => {
      texture.image = image;
      texture.flipY = typeof ImageBitmap === 'undefined' || !(image instanceof ImageBitmap);
      texture.needsUpdate = true;
      onLoad?.(texture);
    }, error => {
      if (onError) onError(error);
      else console.warn('Character texture failed to load', error);
    });
    return texture;
  }
}
