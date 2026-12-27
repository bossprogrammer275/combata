// Costs that scale with the number of objects (extra scene and shadow passes)
// are largely independent of the drawing buffer size. Back those off before
// trading away resolution, even on a GPU that advertises Ultra support.
export class RenderBudget {
  constructor() {
    this.level = 0;
    this.slowSeconds = this.fastSeconds = this.slowFrames = 0;
  }

  update(dt, averageMs) {
    // Require several actual slow frames. A single shader compilation can
    // leave a moving average above budget long after the hitch has passed.
    const limit = this.level ? 36 : 35;
    const slow = averageMs > limit && dt * 1000 > 34;
    const fast = averageMs < 23 && dt < 0.032;
    if (slow) {
      this.slowSeconds += Math.min(dt, 0.25);
      this.slowFrames++;
    } else if (averageMs <= limit) {
      this.slowSeconds = this.slowFrames = 0;
    }
    this.fastSeconds = fast ? this.fastSeconds + dt : 0;
    if (this.level < 2 && this.slowFrames >= 4 && this.slowSeconds >= (this.level ? 1.5 : 0.9)) {
      this.level++;
    } else if (this.level > 0 && this.fastSeconds >= 8) {
      this.level--;
    } else return false;

    this.slowSeconds = this.fastSeconds = this.slowFrames = 0;
    return true;
  }
}

// A single transmissive surface makes Three r160 draw every opaque object
// again into a full-resolution, multisampled refraction buffer. Keep the
// original values on the material so cloning a panel or a cached car during
// overload doesn't permanently bake the fallback into the new copy.
export function setGlassRefraction(root, enabled) {
  function update(mat) {
    if (!mat?.isMeshPhysicalMaterial) return;
    const saved = mat.userData.fullGlass;
    if (enabled && saved) {
      Object.assign(mat, saved);
      delete mat.userData.fullGlass;
    } else if (!enabled && mat.transmission > 0) {
      const { transmission, opacity, transparent, depthWrite, forceSinglePass } = mat;
      mat.userData.fullGlass = { transmission, opacity, transparent, depthWrite, forceSinglePass };
      mat.opacity = Math.min(opacity, 1 - transmission * 0.8);
      mat.transmission = 0;
      mat.transparent = true;
      mat.depthWrite = false;
      mat.forceSinglePass = true;
    } else return;
    mat.needsUpdate = true;
  }
  root.traverse(node => {
    if (Array.isArray(node.material)) node.material.forEach(update);
    else update(node.material);
  });
}
