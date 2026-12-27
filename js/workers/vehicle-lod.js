// The game already serves Three's add-ons from this dependency. A missing
// worker or disabled WASM leaves the main thread's full meshes intact.
import { MeshoptSimplifier } from '../../node_modules/three/examples/jsm/libs/meshopt_simplifier.module.js';

self.onmessage = async ({ data: { indices, positions } }) => {
  try {
    await MeshoptSimplifier.ready;
    // Keep UV seams and bound the error relative to each part's extent.
    const target = 3 * Math.floor(indices.length / 12);
    const [lod] = MeshoptSimplifier.simplify(indices, positions, 3, target, 0.003);
    if (lod.length > 0 && lod.length < indices.length * 0.8) {
      self.postMessage(lod, [lod.buffer]);
      return;
    }
  } catch { /* unsupported buffer or WASM */ }
  self.postMessage(null);
};
