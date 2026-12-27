import { CharacterTextures } from './asset-budget.js';
import * as T from 'three';

export const caps = ['None', 'Baseball', 'Snapback', 'Reverse', 'Bucket', 'Beanie'];
export const haircuts = ['Natural', 'Crop', 'Fade', 'Full', 'Close shave'];
export const patterns = ['Plain', 'Stripe', 'Check', 'Field', 'Oxford'];
export const trousers = ['Denim', 'Chinos', 'Tapered', 'Cargo', 'Track'];
export const shirts = ['Button down', 'Overshirt', 'Zip jacket', 'Varsity'];
export const tones = ['#593423', '#74412b', '#975b43', '#b27653', '#c48d6c', '#deab8c', '#efc3a3'];
const colours = ['#534337', '#183f44', '#394e67', '#7c3731', '#674866', '#526045', '#c3b795', '#b08b50'];
export function variation(seed) {
  // A stable mixed-radix index, independent of route order or frame time.
  let n = Math.imul(Math.abs(Math.trunc(seed)) + 1, 0x9e3779b1) >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x85ebca6b) >>> 0;
  const pick = (list) => {
    const result = list[n % list.length];
    n = Math.floor(n / list.length);
    return result;
  };
  const shirt = pick(colours),
    pants = pick(colours),
    fabric = pick(patterns),
    cut = pick(trousers);
  const style = pick(shirts),
    hair = pick(haircuts),
    hat = pick(caps),
    skin = pick(tones);
  return {
    shirt,
    pants,
    fabric,
    cut,
    style,
    hair,
    hat,
    skin,
    build: ((seed * 17) % 22) / 20 - 0.15,
    hairColour: ['#201915', '#150f0b', '#48362c', '#3c3028', '#70645b'][seed % 5],
    shades: seed % 4 === 1,
    shoes: seed % 2 ? '#443429' : '#948575',
  };
}

const images = new Map();
function clothNormal(file) {
  if (!images.has(file)) {
    const normal = new CharacterTextures().load(
      './data/models/npc/npc_core_001/textures/' + file + '_normal.png',
    );
    normal.name = file;
    images.set(file, normal);
  }
  return images.get(file);
}

// Bind-space offsets keep the same topology and skin indices for every cut.
// Suppress the torso displacement on the sleeves, wrists and fingers.
const shapes = new WeakMap(),
  suitedShapes = new WeakMap(),
  arms = new WeakMap();
function buildShape(mesh, suited) {
  const cache = suited ? suitedShapes : shapes;
  const source = mesh.geometry;
  if (cache.has(source)) return cache.get(source);
  const geometry = new T.BufferGeometry();
  for (const key in source.attributes) geometry.setAttribute(key, source.attributes[key]);
  geometry.setIndex(source.index);
  for (const group of source.groups) geometry.addGroup(group.start, group.count, group.materialIndex);
  const { position, skinIndex, skinWeight } = source.attributes;
  const body = position.clone(),
    cut = position.clone(),
    jacket = position.clone();
  const smooth = T.MathUtils.smoothstep;
  const arm = mesh.skeleton.bones.map((b) => /Arm|Hand/.test(b.name));
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    let limb = 0;
    for (let k = 0; k < 4; k++) if (arm[skinIndex.getComponent(i, k)]) limb += skinWeight.getComponent(i, k);
    const waist = smooth(y, 0.51, 1.03) * (1 - smooth(y, 1.25, 1.6)) * (1 - limb);
    const leg = smooth(y, 0.22, 0.7) * (1 - smooth(y, 0.64, 0.94));
    body.setXYZ(
      i,
      x * (1 + 0.32 * waist + 0.08 * leg),
      y,
      z * (1 + 0.5 * waist + 0.09 * leg) + waist * 0.025,
    );
    const flare = smooth(y, 0.06, 0.22) * (1 - smooth(y, 0.52, 0.95));
    const axis = Math.sign(x) * (0.22 - y * 0.11);
    cut.setXYZ(i, x + (x - axis) * 0.24 * flare, y, z + z * 0.16 * flare);
    jacket.setXYZ(i, x * (1 + 0.082 * waist), y - 0.026 * waist, z * (1 + 0.12 * waist));
  }
  // Only this long-sleeved suit uses the coverage mask. Work on its render
  // copy in bind space so elbow, shoulder and knee bends cannot expose skin
  // through the fabric. Leave an overlap inside each cuff and the collar.
  if (suited && mesh.name === 'baseobj' && !Array.isArray(mesh.material)) {
    const count = source.index?.count ?? position.count;
    const exposed = [];
    const index = i => source.index ? source.index.getX(i) : i;
    const covered = (i) => {
      const x = Math.abs(position.getX(i)), y = position.getY(i), z = position.getZ(i);
      if (y <= .105 || y >= 1.60) return false;
      if (y > 1.435 && x < .092 && (z > .04 || y > 1.545)) return false;
      // Both wrists angle forward and down in the source mesh. The fitted
      // cuff ends at -0.011 along this axis, well past the covered forearm.
      return x < .37 || .43 * x - .38 * y + .82 * z < -.048;
    };
    for (let i = 0; i < count; i += 3) {
      const a = index(i), b = index(i + 1), c = index(i + 2);
      if (!covered(a) || !covered(b) || !covered(c)) exposed.push(a, b, c);
    }
    geometry.clearGroups();
    geometry.setIndex(exposed);
  }
  geometry.morphAttributes.position = mesh.name === 'baseobj' ? [body] : [body, cut, jacket];
  geometry.computeBoundingSphere();
  cache.set(source, geometry);
  return geometry;
}
// Compressing the head bone alone leaves a fan of neck-weighted face
// triangles at the bottom of the cockpit. Only swap the render index on
// the seated character. The animation rig and other instances stay intact.
const cockpitSkins = new WeakMap();
export function cockpitSkin(source) {
  if (cockpitSkins.has(source)) return cockpitSkins.get(source);
  const { position } = source.attributes;
  const count = source.index?.count ?? position.count;
  const index = i => source.index ? source.index.getX(i) : i;
  const face = i => position.getY(i) > 1.49 && Math.abs(position.getX(i)) < .14;
  const visible = [];
  for (let i = 0; i < count; i += 3) {
    const a = index(i), b = index(i + 1), c = index(i + 2);
    if (!face(a) && !face(b) && !face(c)) visible.push(a, b, c);
  }
  const g = new T.BufferGeometry();
  for (const [key, attribute] of Object.entries(source.attributes)) g.setAttribute(key, attribute);
  g.morphAttributes = source.morphAttributes;
  g.morphTargetsRelative = source.morphTargetsRelative;
  g.setIndex(visible);
  cockpitSkins.set(source, g);
  return g;
}

function skin(mesh, options) {
  const mat = mesh.material;
  const tone = new T.Color(options.skin || '#74412b');
  // Keep the pores, creases and baked ambient occlusion of the original skin.
  const base = new T.Color('#74412b');
  const gain = (c) => Math.pow(c, 0.72);
  mat.color.setRGB(gain(tone.r / base.r), gain(tone.g / base.g), gain(tone.b / base.b));
  mat.specular?.setRGB(0.03, 0.024, 0.021);
  mat.shininess = 24;
  mat.bumpMap = mat.map;
  mat.bumpScale = 0.00045;
}
function eyes(mesh) {
  // The export's front UVs land on a white calibration dot. Project the
  // included brown-eye atlas onto the two corneas in their bind pose.
  const mat = mesh.material;
  mat.color.setRGB(0.62, 0.59, 0.55);
  mat.shininess = 64;
  mat.specular?.setScalar(0.22);
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
      #ifdef USE_MAP
        vec2 eyeCentre=position.x>0.0?vec2(.703,.70):vec2(.297,.29);
        vMapUv=eyeCentre+clamp(vec2(abs(position.x)-.032,position.y-1.754)*16.,vec2(-.258),vec2(.258));
      #endif`,
    );
  };
  mat.needsUpdate = true;
}
const outfits = new WeakMap();
function fabric(mat, options) {
  const shirt = new T.Color(options.shirt || '#576884'),
    pants = new T.Color(options.pants || '#444954');
  mat.normalMap = clothNormal('male_casualsuit01');
  mat.normalScale.set(0.54, 0.54);
  mat.specular?.setScalar(0.018);
  const config = {
    shirt,
    trousers: pants,
    weave: patterns.indexOf(options.fabric),
    style: shirts.indexOf(options.style),
    cut: trousers.indexOf(options.cut),
  };
  const uniforms = outfits.get(mat) || {};
  for (const [key, value] of Object.entries(config)) {
    uniforms[key] ??= {};
    uniforms[key].value = value;
  }
  if (outfits.has(mat)) return;
  outfits.set(mat, uniforms);
  mat.customProgramCacheKey = () => 'casual-weave';
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      'varying vec3 restCoord;varying float upper;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n restCoord = position; upper = float(uv.x<.35 || uv.x>.715);',
      );
    shader.fragmentShader =
      'varying vec3 restCoord;varying float upper;uniform vec3 shirt,trousers;uniform float weave,style,cut;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec2 tex=vec2(restCoord.x+restCoord.z*.35,restCoord.y);
        float lightness=dot(diffuseColor.rgb,vec3(.235,.58,.185));
        float tone=clamp(lightness*6.2,.045,2.2);
        vec2 line=1.-smoothstep(vec2(.02),vec2(.11),abs(fract(tex*18.)-.5));
        float detail=1.;
        if(weave==1.) detail+=line.x*.7;
        if(weave==2.) detail+=.55*(line.x+line.y)-.24*step(.5,fract(tex.y*9.));
        if(weave==3.) detail+=.29*sign(sin(51.*tex.x+sin(55.*tex.y)*3.)+sin(86.*tex.y+tex.x*17.));
        if(weave==4.) detail+=.14*sin(360.*tex.x)*sin(360.*tex.y);
        vec3 cloth=shirt*detail;
        float x=abs(restCoord.x);
        if(style==1. && restCoord.z>.11 && x>.045 && x<.14 && tex.y<1.44 && tex.y>1.33)
          cloth*=tex.y>1.41?.65:.84;
        if(style>=2.){
          if(tex.y<1.105)cloth*=.52;
          if(restCoord.z>.08 && x<.008)cloth=mix(cloth,vec3(.25),.82);
          if(style==3. && x>.245)cloth=mix(cloth,vec3(.63,.57,.48),.82);
        }
        vec3 lower=trousers;
        if(cut==1.)lower*=vec3(1.4,1.29,1.1);
        if(cut==4. && x>.186 && abs(restCoord.z)<.014)lower=vec3(.5);
        diffuseColor.rgb=mix(lower,cloth,upper)*tone;
      `,
      );
  };
  mat.needsUpdate = true;
}

const extras = new WeakMap();
const geometries = new Map();
function geometry(id, create) {
  if (!geometries.has(id)) geometries.set(id, create());
  return geometries.get(id);
}
function accessories(model, head, options) {
  if (!head) return;
  const old = extras.get(head);
  if (old) {
    old.nodes.forEach((m) => m.removeFromParent());
    old.materials.forEach((mat) => mat.dispose());
  }
  const nodes = [],
    materials = [];
  extras.set(head, { nodes, materials });
  const hat = options.hat || (options.cap ? 'Baseball' : 'None');
  if (hat === 'None' && !options.shades && options.cut !== 'Cargo') return;
  function material(color, roughness) {
    const mat = new T.MeshStandardMaterial({ color, roughness });
    materials.push(mat);
    return mat;
  }
  const twill = material(options.hatColour || '#20242b', 0.87);
  const dark = material(0x14181e, 0.18);
  const ball = geometry('sphere', () => new T.SphereGeometry(1, 24, 14));
  const cube = geometry('cube', () => new T.BoxGeometry());
  const ring = geometry('rim', () => new T.CylinderGeometry(0.96, 1, 1, 32));
  const piece = (parent, geo, mat, x, y, z, w, h, d) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    m.userData.accessory = true;
    parent.add(m);
    nodes.push(m);
    return m;
  };
  if (hat === 'Bucket') {
    piece(head, ring, twill, 0, 0.201, 0, 0.116, 0.11, 0.143);
    piece(
      head,
      geometry('brim', () => new T.CylinderGeometry(0.72, 1, 1, 32)),
      twill,
      0,
      0.147,
      0.003,
      0.162,
      0.04,
      0.19,
    );
    piece(head, ring, dark, 0, 0.173, 0, 0.118, 0.012, 0.145);
  } else if (hat === 'Beanie') {
    piece(head, ball, twill, 0, 0.193, 0, 0.116, 0.115, 0.146);
    piece(head, ring, twill, 0, 0.156, 0, 0.12, 0.056, 0.147);
    piece(head, cube, dark, 0, 0.155, 0.149, 0.042, 0.022, 0.003);
  } else if (hat !== 'None') {
    const dir = hat === 'Reverse' ? -1 : 1;
    const dome = geometry('dome', () => new T.SphereGeometry(1, 28, 15, 0, Math.PI * 2, 0, 1.75));
    piece(head, dome, twill, 0, 0.166, 0, 0.113, 0.107, 0.142);
    piece(head, ring, twill, 0, 0.162, 0, 0.114, 0.032, 0.143);
    piece(
      head,
      ball,
      twill,
      0,
      0.149,
      0.123 * dir,
      0.111,
      0.009,
      hat === 'Snapback' ? 0.098 : 0.085,
    ).rotation.x = hat === 'Baseball' ? 0.13 : 0;
    piece(head, ball, twill, 0, 0.273, 0, 0.009, 0.007, 0.009);
    for (const sign of [-1, 1]) piece(head, ball, dark, sign * 0.045, 0.214, 0.112, 0.004, 0.004, 0.004);
  }
  if (options.shades) {
    for (const sign of [-1, 1]) {
      piece(head, ball, dark, sign * 0.039, 0.097, 0.131, 0.037, 0.025, 0.009);
      piece(head, cube, dark, sign * 0.079, 0.105, 0.067, 0.006, 0.008, 0.132).rotation.y = -sign * 0.09;
    }
    piece(head, cube, dark, 0, 0.105, 0.132, 0.031, 0.006, 0.006);
  }
  if (options.cut === 'Cargo') {
    const pocket = material(options.pants || '#444954', 0.88);
    pocket.color.multiplyScalar(0.72);
    for (const sign of [-1, 1]) {
      const leg = model
        .getObjectByName('baseobj')
        .skeleton.bones.find((b) => b.name.endsWith((sign > 0 ? 'Left' : 'Right') + 'UpLeg'));
      if (!leg) continue;
      const x = -sign * (0.075 + 0.006 * (options.build || 0));
      piece(leg, cube, pocket, x, 0.255, 0, 0.04, 0.135, 0.127);
      piece(leg, cube, pocket, x * 1.16, 0.206, 0, 0.022, 0.04, 0.134);
    }
  }
}

function hair(mesh, options) {
  const cut = options.hair || 'Natural';

  const underHat = options.hat ? options.hat !== 'None' : options.cap;
  mesh.visible = cut !== 'Close shave' && !underHat;
  const height = underHat ? 0.73 : { Crop: 0.84, Fade: 0.97, Full: 1.28 }[cut] || 1;
  const width = underHat ? 0.92 : { Crop: 0.96, Fade: 0.9, Full: 1.18 }[cut] || 1;
  const mat = mesh.material;
  mat.color.set(options.hairColour || '#211815').multiplyScalar(30);
  mat.specular?.setScalar(0.013);
  const shape = (mat.userData.hairShape ??= new T.Vector2());
  shape.set(width, height);
  mat.alphaTest = 0.36;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.shape = { value: shape };
    shader.vertexShader =
      'uniform vec2 shape;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      transformed.y=1.72+(position.y-1.72)*shape.y;
      transformed.xz=vec2(0.,.034)+(position.xz-vec2(0.,.034))*shape.x;`,
      );
  };
  mat.needsUpdate = true;
}

export function dress(actor, options) {
  const model = actor.model;
  if (!model) return;
  const build = T.MathUtils.clamp(Number(options.build) || 0, -0.3, 1);
  actor.buildWidth = 1 + 0.32 * build;
  const weapon = actor.interactionRuntime?.weaponSystem;
  if (weapon) weapon.buildWidth = actor.buildWidth;
  let head, suited = false;
  model.traverse(m => { if (m.isSkinnedMesh && m.name.includes('casualsuit')) suited = true; });
  model.traverse((m) => {
    if (m.isBone && /mixamorig:?Head$/.test(m.name)) head = m;
    if (m.isBone && /mixamorig:?(Left|Right)Arm$/.test(m.name)) {
      if (!arms.has(m)) arms.set(m, m.position.y);
      m.position.y = arms.get(m) + 0.074 * build + (options.cut === 'Cargo' ? 0.012 : 0);
    }
    if (!m.isSkinnedMesh) return;
    if (m.name === 'baseobj' || m.name.includes('casualsuit')) {
      if (!m.geometry.morphAttributes.position) {
        m.geometry = buildShape(m, suited);
        m.updateMorphTargets();
      }
      m.morphTargetInfluences[0] = build;
      if (m.name === 'baseobj') skin(m, options);
      else {
        m.morphTargetInfluences[1] = { Tapered: -0.6, Chinos: 0.23, Cargo: 1, Track: 0.52 }[options.cut] || 0;
        m.morphTargetInfluences[2] = { Overshirt: 0.6, 'Zip jacket': 0.82, Varsity: 1 }[options.style] || 0;
      }
    }
    if (m.name === 'afro01obj') hair(m, options);
    for (const mat of [].concat(m.material)) {
      if (m.name.includes('casualsuit')) fabric(mat, options);
      if (m.name === 'shoes01obj') {
        mat.normalMap = clothNormal('shoes01');
        mat.color.set(options.shoes || '#f0e7df');
      }
      if (m.name.includes('eyelashes')) mat.alphaTest = 0.25;
      if (m.name.includes('eyebrow')) mat.alphaTest = 0.025;
      if (m.name === 'high-polyobj') eyes(m);
    }
  });
  accessories(model, head, options);
}
