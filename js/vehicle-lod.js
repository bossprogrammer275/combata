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
          // Index-only LODs stay inside the source bounds. Reuse those
          // instead of scanning every vertex on the first distant frame.
          reduced.boundingSphere = current.source.boundingSphere;
          reduced.boundingBox = current.source.boundingBox;
          current.reduced = reduced;
        }
        current.pending = false;
        revision++;
        current = null;
        runNext();
      };
    }
    // One mesh in flight, never transfer the live originals.
    current = pending.shift();
    const source = current.source;
    const { position, uv } = source.attributes;
    worker.postMessage({
      indices: source.index.array,
      positions: position.array,
      uv: uv?.itemSize === 2 && !uv.isInterleavedBufferAttribute && uv.array instanceof Float32Array
        ? uv.array : null,
      lockBorders: current.lockBorders,
    });
  } catch { disable(); }
}

function disable() {
  disabled = true;
  if (current) current.pending = false;
  for (const level of pending) level.pending = false;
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
      || geo.index.count < 3000 || geo.groups.length || Object.keys(geo.morphAttributes).length
      || geo.drawRange.start !== 0 || geo.drawRange.count !== Infinity || geo.attributes.position.itemSize !== 3
      || geo.attributes.position.isInterleavedBufferAttribute
      || !(geo.attributes.position.array instanceof Float32Array)) return;
    let level = levels.get(geo);
    if (!level) {
      level = { source: geo, reduced: null, pending: false };
      levels.set(geo, level);
    }
    car.lodParts.push({ mesh, level });
  });
}

const switchDistance = { 'ultra-low': 12, low: 18, balanced: 24, medium: 32, high: 50, ultra: 80 };
export function updateVehicleLod(system, camera, quality) {
  // The weapon sight narrows FOV instead of changing camera.zoom.
  const magnification = camera.fov > 0 && camera.fov < 75
    ? Math.tan(75 * Math.PI / 360) / Math.tan(camera.fov * Math.PI / 360) : 1;
  const distance = (switchDistance[quality] || 32) * (camera.zoom || 1) * magnification;
  for (const car of system.vehicles) {
    if (!car.lodParts?.length) continue;
    const threshold = (car.half?.z || 0) + (car.distant ? distance * 0.85 : distance);
    const far = !disabled && car !== system.driver && car !== system._enterState?.veh
      && car.root.position.distanceToSquared(camera.position) > threshold ** 2;
    if (far === car.distant && (!far || car.lodRevision === revision)) continue;
    car.distant = far;
    car.lodRevision = revision;
    // Nearby and player vehicles never need a worker on their own. Each
    // source is requested once, even when multiple clones move out of range.
    if (far && !car.lodRequested) {
      car.lodRequested = true;
      for (const { level } of car.lodParts) {
        if (level.requested || level.reduced) continue;
        level.requested = level.pending = true;
        level.lockBorders = quality === 'high' || quality === 'ultra';
        pending.push(level);
      }
      runNext();
    }
    // Never show a half-switched vehicle while its panels are still cooking.
    if (far && car.lodParts.some(({ level }) => level.pending)) continue;
    for (const { mesh, level } of car.lodParts) {
      mesh.geometry = far && level.reduced ? level.reduced : level.source;
    }
  }
}
