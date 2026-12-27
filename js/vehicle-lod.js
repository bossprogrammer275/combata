import { BufferAttribute, BufferGeometry } from 'three';

// Only indices change. All spawns share one reduced index per source geometry,
// and the same positions, normals, tangents and UVs at either distance.
const levels = new WeakMap();
const pending = [];
let worker, current, disabled = false, revision = 0;

function runNext() {
  if (current || disabled) return;
  if (!pending.length) {
    worker?.terminate();
    worker = null;
    return;
  }
  try {
    if (!worker) {
      worker = new Worker(new URL('./workers/vehicle-lod.js', import.meta.url), { type: 'module' });
      worker.onerror = disable;
      worker.onmessage = ({ data }) => {
        if (data) {
          const reduced = new BufferGeometry();
          for (const [name, attr] of Object.entries(current.source.attributes)) reduced.setAttribute(name, attr);
          reduced.setIndex(new BufferAttribute(data, 1));
          current.reduced = reduced;
          revision++;
        }
        current = null;
        runNext();
      };
    }
    // One pair of input arrays in flight, never transfer the live originals.
    current = pending.shift();
    const source = current.source;
    worker.postMessage({ indices: source.index.array, positions: source.attributes.position.array });
  } catch { disable(); }
}

function disable() {
  disabled = true;
  worker?.terminate();
  worker = current = null;
  pending.length = 0;
}

export function prepareVehicleLod(car) {
  if (disabled || typeof Worker === 'undefined') return;
  car.lodParts = [];
  car.root.traverse(mesh => {
    const geo = mesh.geometry;
    if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || !geo?.index
      || geo.index.count < 3000 || geo.groups.length || geo.morphAttributes.position
      || geo.drawRange.count !== Infinity || geo.attributes.position.itemSize !== 3
      || geo.attributes.position.isInterleavedBufferAttribute
      || !(geo.attributes.position.array instanceof Float32Array)) return;
    let level = levels.get(geo);
    if (!level) {
      level = { source: geo, reduced: null };
      levels.set(geo, level);
      pending.push(level);
    }
    car.lodParts.push({ mesh, level });
  });
  runNext();
}

const switchDistance = { 'ultra-low': 12, low: 18, balanced: 24, medium: 32, high: 50, ultra: 80 };
export function updateVehicleLod(system, camera, quality) {
  const distance = (switchDistance[quality] || 32) * camera.zoom;
  for (const car of system.vehicles) {
    if (!car.lodParts?.length) continue;
    const threshold = car.distant ? distance * 0.85 : distance;
    const far = car !== system.driver && car.root.position.distanceToSquared(camera.position) > threshold ** 2;
    if (far === car.distant && (!far || car.lodRevision === revision)) continue;
    car.distant = far;
    car.lodRevision = revision;
    for (const { mesh, level } of car.lodParts) {
      mesh.geometry = far && level.reduced ? level.reduced : level.source;
    }
  }
}
