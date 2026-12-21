export { dress } from './wardrobe.js';
import { applyFinish, clearFinish } from './vehicle-finish.js';
import * as T from 'three';

const storageKey = 'combata.workshop.1';
let styles = {};
try {
  styles = JSON.parse(localStorage.getItem(storageKey)) || {};
} catch {}
export function preferences(target) {
  return structuredClone(styles[target] || {});
}
export function saveStyle(target, options) {
  const next = { ...styles, [target]: structuredClone(options) };
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
    styles=next;
    return true;
  } catch { return false; }
}

const originals = new WeakMap();
export function paintCar(model, kind, style) {
  clearFinish(model);
  const painted = new Set();
  const variants = new Map();
  model.traverse((m) => {
    if (!m.isMesh || !m.material?.isMaterial) return;
    const base = originals.get(m) || m.material;
    const name = base.name;
    const wheel = m.parent.userData.wheelSpinner;
    const zone = m.userData.paintZone;
    const rotor = kind === 'heli' && (zone === 'rotor' || zone === 'tail');
    if (kind === 'heli' && !rotor && zone !== 'airframe') return;
    const rim = rotor || (wheel && /Front_wheel|Back_wheels|Wheel1A|rim|material_7$|BodySG/i.test(name));
    const body =
      !wheel &&
      !rotor &&
      /Paint_Material|^body(_2)?$|BodySG|Body_exterior_1|Front_door|Back_door|Lateral_door|^Main_Body_Colur_RAL9016|^Main2$|^mat_0-ah6/i.test(
        name,
      );
    if (!rim && !body) return;
    if (body) painted.add(m);
    originals.set(m, base);
    if (m.material !== base) m.material.dispose();
    m.material = base;
    const tint = rotor ? style.rotor : rim ? style.rim : style.paint;
    if (!tint && (rim || !style.finish || style.finish === 'Factory')) return;
    const key = base.id + '-' + rim;
    if (!variants.has(key)) {
      const mat = base.clone();
      if (tint && kind === 'heli') {
        // Preserve panel lines on the dark atlas. Only the imported hull and
        // blades have dye zones. Leave windows and flight instruments alone.
        mat.customProgramCacheKey = () => 'mh6-dye';
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.dye = { value: new T.Color(tint) };
          shader.fragmentShader =
            'uniform vec3 dye;\n' +
            shader.fragmentShader.replace(
              '#include <map_fragment>',
              `#include <map_fragment>
             float brightness=dot(diffuseColor.rgb, vec3(.299,.587,.114));
             diffuseColor.rgb=mix(diffuseColor.rgb,dye*clamp(.18+brightness*4.,.18,1.3),
               smoothstep(.001,.02,brightness)*(1.-smoothstep(.45,.80,brightness)));`,
            );
        };
      } else if (tint && (rim || (kind !== 'bugatti' && kind !== 'bus'))) {
        // These files share an atlas with tyres, inlets and trim.
        mat.customProgramCacheKey = () => (rim ? 'alloy' : kind+'-enamel');
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.dye = { value: new T.Color(tint) };
          const code = rim
            ? 'diffuseColor.rgb=mix(diffuseColor.rgb,dye*min(1.5,.22+lum*2.6),smoothstep(.012,.065,lum));'
            : kind==='van'
            ? 'diffuseColor.rgb=mix(diffuseColor.rgb,dye*lum,smoothstep(.24,.55,min(min(diffuseColor.r,diffuseColor.g),diffuseColor.b)));'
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
  applyFinish(model,kind,style,painted);
}
