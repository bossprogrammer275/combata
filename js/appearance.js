export { dress } from './wardrobe.js';
import * as T from 'three';

const storageKey = 'combata.workshop.1';
let styles = {};
try {
  styles = JSON.parse(localStorage.getItem(storageKey)) || {};
} catch {}
export function preferences(target) {
  return { ...styles[target] };
}
export function saveStyle(target, options) {
  styles[target] = { ...options };
  try {
    localStorage.setItem(storageKey, JSON.stringify(styles));
  } catch {}
}

const originals = new WeakMap();
export function paintCar(model, kind, style) {
  const variants = new Map();
  model.traverse((m) => {
    if (!m.isMesh || !m.material?.isMaterial) return;
    const base = originals.get(m) || m.material;
    const name = base.name;
    const wheel = m.parent.userData.wheelSpinner;
    const rim = wheel && /Wheel1A|rim|material_7$|BodySG/i.test(name);
    const body =
      !wheel &&
      (/Paint_Material|^body(_2)?$|BodySG/i.test(name) || (kind === 'cybertruck' && name === 'material_9'));
    if (!rim && !body) return;
    originals.set(m, base);
    if (m.material !== base) m.material.dispose();
    m.material = base;
    const tint = rim ? style.rim : style.paint;
    if (!tint && (rim || !style.finish || style.finish === 'Factory')) return;
    const key = base.id + '-' + rim;
    if (!variants.has(key)) {
      const mat = base.clone();
      if (tint && (rim || kind === 'lambo')) {
        // These files share an atlas with tyres, inlets and trim.
        mat.customProgramCacheKey = () => (rim ? 'alloy' : 'enamel');
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.dye = { value: new T.Color(tint) };
          const code = rim
            ? 'diffuseColor.rgb=mix(diffuseColor.rgb,dye*min(1.5,.22+lum*2.6),smoothstep(.012,.065,lum));'
            : 'diffuseColor.rgb=mix(diffuseColor.rgb,dye*diffuseColor.r,smoothstep(.04,.19,min(diffuseColor.r,diffuseColor.g)-diffuseColor.b));';
          shader.fragmentShader =
            'uniform vec3 dye;\n' +
            shader.fragmentShader.replace(
              '#include <map_fragment>',
              '#include <map_fragment>\nfloat lum=dot(diffuseColor.rgb,vec3(.25,.6,.15));' + code,
            );
        };
      } else if (tint) mat.color.set(tint);
      if (body && style.finish && style.finish !== 'Factory') {
        mat.roughnessMap = null;
        mat.roughness = style.finish === 'Satin' ? 0.54 : 0.17;
        mat.metalness = style.finish === 'Metallic' ? 0.69 : 0.18;
      }
      variants.set(key, mat);
    }
    m.material = variants.get(key);
  });
}
