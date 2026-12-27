// The game already serves Three's add-ons from this dependency. A missing
// worker or disabled WASM leaves the main thread's full meshes intact.
import { simplifyVehiclePart } from './vehicle-simplify.js';

self.onmessage = async ({ data }) => {
  try {
    const lod = await simplifyVehiclePart(data);
    if (lod) {
      self.postMessage(lod, [lod.buffer]);
      return;
    }
  } catch { /* unsupported buffer or WASM */ }
  self.postMessage(null);
};
