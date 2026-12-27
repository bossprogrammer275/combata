// model-loader.js — central GLB/FBX loading with Web Worker prefetch,
// Draco/Meshopt decoding, geometry optimization, and aggressive caching.
import * as THREE from 'three';
import { createModelLoader } from './asset-budget.js';

const REGISTRY_BASE = './data/models';
const _cache = new Map();
const _rawBufferCache = new Map();  // url -> ArrayBuffer (prefetched)
// Prefetched binaries are a cache, not a guarantee: cap them so loading a big
// map cannot pin hundreds of MB of raw GLB in a 4 GB browser tab.
const RAW_BUFFER_CACHE_MAX_BYTES = 48 * 1024 * 1024;
let _rawBufferCacheBytes = 0;
let _registry = null;
let _loading = false;

function rememberRawBuffer(url, buffer) {
  const size = buffer?.byteLength || 0;
  const existing = _rawBufferCache.get(url);
  if (existing) {
    _rawBufferCache.delete(url);
    _rawBufferCacheBytes -= existing.byteLength || 0;
  }
  while (_rawBufferCacheBytes + size > RAW_BUFFER_CACHE_MAX_BYTES && _rawBufferCache.size) {
    const [oldUrl, oldBuffer] = _rawBufferCache.entries().next().value;
    _rawBufferCache.delete(oldUrl);
    _rawBufferCacheBytes -= oldBuffer?.byteLength || 0;
  }
  if (size > RAW_BUFFER_CACHE_MAX_BYTES) return; // too big to keep; load on demand
  _rawBufferCache.set(url, buffer);
  _rawBufferCacheBytes += size;
}

function takeRawBuffer(url) {
  const buffer = _rawBufferCache.get(url);
  if (!buffer) return null;
  _rawBufferCache.delete(url);
  _rawBufferCacheBytes -= buffer.byteLength || 0;
  return buffer;
}

// ---- GLTFLoader with Draco + Meshopt decoder registration ----
const loader = createModelLoader();
let _decodersReady = false;

async function ensureDecoders() {
  if (_decodersReady) return;
  _decodersReady = true;

  try {
    const mod = await import('three/addons/loaders/DRACOLoader.js');
    if (mod.DRACOLoader) {
      const draco = new mod.DRACOLoader();
      draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/');
      loader.setDRACOLoader(draco);
      console.log('[Loader] Draco decoder registered');
    }
  } catch { /* Draco not available */ }

  try {
    const mod = await import('three/addons/libs/meshopt_decoder.module.js');
    if (mod.MeshoptDecoder) {
      loader.setMeshoptDecoder(mod.MeshoptDecoder);
      console.log('[Loader] Meshopt decoder registered');
    }
  } catch { /* Meshopt not available */ }
}

// ---- Web Worker pool for binary prefetch ----
const HAS_BROWSER_WORKERS = typeof Worker !== 'undefined'
  && typeof navigator !== 'undefined'
  && typeof window !== 'undefined';
const DEVICE_MEMORY_GB = HAS_BROWSER_WORKERS ? (Number(navigator.deviceMemory) || 4) : 0;
const WORKER_LIMIT = DEVICE_MEMORY_GB <= 4 ? 2 : DEVICE_MEMORY_GB <= 8 ? 4 : 6;
const WORKER_COUNT = HAS_BROWSER_WORKERS
  ? Math.min(navigator.hardwareConcurrency || 4, WORKER_LIMIT)
  : 0;
let _workers = [];
let _workerId = 0;
let _pendingFetches = new Map();
let _workersInited = false;

function initWorkers() {
  if (_workersInited) return;
  _workersInited = true;
  if (!HAS_BROWSER_WORKERS) return;
  for (let i = 0; i < WORKER_COUNT; i++) {
    const w = new Worker(new URL('./workers/asset-loader.worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      const { id, ok, data, error, size } = e.data;
      const p = _pendingFetches.get(id);
      if (p) {
        _pendingFetches.delete(id);
        if (ok) p.resolve({ buffer: data, size });
        else p.reject(new Error(error));
      }
    };
    _workers.push(w);
  }
}

export function fetchViaWorker(url, opts) {
  initWorkers();
  const id = _workerId++;
  const w = _workers[id % _workers.length];
  return new Promise((resolve, reject) => {
    _pendingFetches.set(id, { resolve, reject });
    w.postMessage({ id, url, type: 'glb', opts });
  });
}

// ---- Prefetch: fetch binary data off main thread in background ----
export function prefetch(urls) {
  if (!HAS_BROWSER_WORKERS) return; // Node/tests: loading happens on demand
  initWorkers();
  for (const url of urls) {
    if (_rawBufferCache.has(url) || _cache.has(url)) continue;
    fetchViaWorker(url, {}).then(({ buffer, size }) => {
      rememberRawBuffer(url, buffer);
      console.log(`[Loader] Prefetched ${url.split('/').pop()} (${(size / 1024).toFixed(0)}KB)`);
    }).catch(() => {});
  }
}

let _assetServiceWorkerPromise = null;

// Persist car GLTF files, their .bin buffers and referenced textures between
// game sessions. The service worker performs the actual downloads off the page
// thread and the fetch handler serves these same-origin assets cache-first.
export async function prefetchPersistent(urls = []) {
  if (typeof window === 'undefined'
    || !('serviceWorker' in navigator)
    || !window.isSecureContext
    || !Array.isArray(urls)
    || !urls.length) return false;
  // Best-effort persistent storage keeps the car cache from being evicted
  // as readily under browser storage pressure. This never blocks startup.
  try {
    const persistenceRequest = navigator.storage?.persist?.();
    persistenceRequest?.catch?.(() => {});
  } catch { /* unsupported */ }
  if (!_assetServiceWorkerPromise) {
    const serviceWorkerUrl = new URL('../service-worker.js', import.meta.url);
    const scopeUrl = new URL('../', import.meta.url);
    _assetServiceWorkerPromise = navigator.serviceWorker.register(serviceWorkerUrl, {
      scope: scopeUrl.pathname,
    }).then(async registration => {
      await navigator.serviceWorker.ready;
      return registration.active || registration.waiting || registration.installing;
    }).catch(error => {
      console.warn('[Loader] Persistent vehicle cache unavailable:', error);
      _assetServiceWorkerPromise = null;
      return null;
    });
  }
  const worker = await _assetServiceWorkerPromise;
  if (!worker) return false;
  worker.postMessage({
    type: 'PREFETCH_VEHICLE_ASSETS',
    urls: urls.map(url => new URL(url, document.baseURI).href),
  });
  return true;
}

// ---- Registry ----
export async function loadRegistry() {
  if (_registry) return _registry;
  if (_loading) {
    while (_loading) await new Promise(r => setTimeout(r, 50));
    return _registry;
  }
  _loading = true;
  try {
    const resp = await fetch(`${REGISTRY_BASE}/projects.json`);
    const projects = await resp.json();
    const collections = [];
    for (const p of projects) {
      let assets = [];
      try {
        const aResp = await fetch(`${REGISTRY_BASE}/${p.asset_data_file}`);
        assets = await aResp.json();
      } catch (e) { console.warn(`Failed to load assets for ${p.id}:`, e); }
      collections.push({ ...p, assets });
    }
    _registry = collections;
    return _registry;
  } finally {
    _loading = false;
  }
}

export function getRegistry() { return _registry; }

export function getCollections() {
  return _registry ? _registry.map(c => ({
    id: c.id, name: c.name, description: c.description,
    license: c.license, assetCount: c.assets.length
  })) : [];
}

export function getAssets(collectionId) {
  if (!_registry) return [];
  const col = _registry.find(c => c.id === collectionId);
  return col ? col.assets : [];
}

export function searchAssets(query) {
  if (!_registry) return [];
  const q = query.toLowerCase();
  const results = [];
  for (const col of _registry) {
    for (const a of col.assets) {
      const name = (a.name || '').toLowerCase();
      const type = (a.type || '').toLowerCase();
      const category = (a.category || '').toLowerCase();
      if (name.includes(q) || type.includes(q) || category.includes(q)) {
        results.push({ ...a, collectionId: col.id, collectionName: col.name });
      }
    }
  }
  return results;
}

export function getCategories() {
  if (!_registry) return [];
  const cats = new Set();
  for (const col of _registry) {
    for (const a of col.assets) {
      if (a.metadata?.attributes?.Category) cats.add(a.metadata.attributes.Category);
      if (a.metadata?.attributes?.Type) cats.add(a.metadata.attributes.Type);
    }
  }
  return [...cats].sort();
}

// ---- Core model loading with optimization ----
export async function loadModel(url, opts = {}) {
  if (_cache.has(url)) return _cache.get(url);

  await ensureDecoders();

  // Use prefetched buffer if available (avoids extra network request)
  const rawBuffer = takeRawBuffer(url);
  let result;

  if (rawBuffer) {
    result = await _decodeFromBuffer(rawBuffer, url);
  } else {
    result = await _decodeFromUrl(url);
  }

  const scene = result.scene;
  const cloned = scene.clone();

  // Apply geometry optimizations
  _optimizeGeometry(cloned, opts);

  if (opts.tint) {
    cloned.traverse(child => {
      if (child.isMesh) {
        child.material = child.material.clone();
        child.material.color.multiplyScalar(opts.tint);
      }
    });
  }

  if (opts.scale) {
    cloned.scale.setScalar(opts.scale);
  }

  _cache.set(url, cloned);
  return cloned;
}

function _decodeFromBuffer(buffer, url) {
  return new Promise((resolve, reject) => {
    // Parse the ArrayBuffer directly: no Blob, no object URL and no second
    // copy of the GLB in memory (the old path copied the file twice).
    let base = '';
    try { base = new URL('.', new URL(url, location.href)).href; } catch { base = ''; }
    loader.parse(buffer, base, resolve, reject);
  });
}

function _decodeFromUrl(url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

// Strip unnecessary geometry attributes, ensure normals, flag frustum culling
function _optimizeGeometry(scene, opts) {
  scene.traverse(child => {
    if (!child.isMesh) return;
    const geo = child.geometry;
    if (!geo) return;

    // Remove non-essential attributes (tangent2, color2, etc.)
    const essential = new Set(['position', 'normal', 'uv', 'uv1', 'color', 'tangent']);
    for (const name of Object.keys(geo.attributes)) {
      if (!essential.has(name)) geo.deleteAttribute(name);
    }

    // Ensure normals
    if (!geo.attributes.normal) geo.computeVertexNormals();

    // Frustum culling + shadows
    child.frustumCulled = true;
    child.castShadow = true;
    child.receiveShadow = true;
  });
}

// ---- Dispose ----
export function disposeModel(url) {
  const m = _cache.get(url);
  if (m) {
    m.traverse(child => {
      if (child.isMesh) {
        child.geometry?.dispose();
        if (child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          for (const mat of mats) {
            if (mat.map) mat.map.dispose();
            mat.dispose();
          }
        }
      }
    });
    _cache.delete(url);
  }
}

export function clearCache() {
  for (const [url] of _cache) disposeModel(url);
  _cache.clear();
  _rawBufferCache.clear();
  _rawBufferCacheBytes = 0;
}

export function getModelUrl(asset) {
  return asset?.model_file_url || null;
}

export function getThumbnailUrl(asset) {
  return asset?.thumbnail_url || null;
}

// Expose stats for debugging
export function getLoaderStats() {
  return {
    cachedModels: _cache.size,
    prefetchedBuffers: _rawBufferCache.size,
    prefetchedBytes: _rawBufferCacheBytes,
    workers: _workers.length,
    decodersReady: _decodersReady,
  };
}
