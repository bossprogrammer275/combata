import * as T from 'three';

// Reuse the live IK skeleton and wardrobe. Filter the existing skin once,
// then move its posed vertices from world space into the camera gun frame.
export function rifleArms(character, gun) {
  const weapon = character.interactionRuntime.weaponSystem;
  const group = new T.Group();
  group.name = 'first_person_arms';
  group.matrixAutoUpdate = false;
  gun.add(group);
  const pairs = [];
  for (const source of weapon.rig.skinned) {
    const g = source.geometry,
      { skinIndex, skinWeight } = g.attributes;
    // The suit covers the forearm. Keep only the exposed hand and wrist
    // underneath it so bent elbows cannot poke through the sleeve.
    const handsOnly =
      source.name === 'baseobj' && weapon.rig.skinned.some((m) => m.name.includes('casualsuit'));
    const area = handsOnly ? /(Right|Left)Hand/i : /(Right|Left)(Arm|ForeArm|Hand)/i;
    const bones = source.skeleton.bones.map((b) => area.test(b.name));
    if (!bones.includes(true)) continue;
    const valid = new Uint8Array(skinIndex.count);
    for (let i = 0; i < valid.length; i++) {
      let w = 0;
      for (let j = 0; j < 4; j++) if (bones[skinIndex.array[i * 4 + j]]) w += skinWeight.array[i * 4 + j];
      valid[i] = w > (handsOnly ? 0.015 : 0.35);
    }
    const indices = [];
    const geo = new T.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) geo.setAttribute(name, attr);
    const count = g.index?.count ?? valid.length;
    const index = (i) => (g.index ? g.index.getX(i) : i);
    for (const part of g.groups.length ? g.groups : [{ start: 0, count, materialIndex: 0 }]) {
      const start = indices.length;
      for (let i = part.start; i < Math.min(count, part.start + part.count); i += 3) {
        const a = index(i),
          b = index(i + 1),
          c = index(i + 2);
        if (valid[a] && valid[b] && valid[c]) indices.push(a, b, c);
      }
      geo.addGroup(start, indices.length - start, part.materialIndex);
    }
    if (!indices.length) continue;
    geo.setIndex(indices);
    geo.morphAttributes = g.morphAttributes;
    geo.morphTargetsRelative = g.morphTargetsRelative;
    // The camera sits ahead of the shoulder. Extend only the cut end of
    // the sleeve below the near plane, keeping hand and wrist skin intact.
    const sleeve = new Float32Array(valid.length);
    for (let i = 0; i < valid.length; i++)
      for (let j = 0; j < 4; j++) {
        const name = source.skeleton.bones[skinIndex.array[i * 4 + j]].name;
        if (!name.includes('Hand')) sleeve[i] += skinWeight.array[i * 4 + j];
      }
    geo.setAttribute('sleeve', new T.BufferAttribute(sleeve, 1));
    const mat = source.material.clone();
    mat.customProgramCacheKey = () => 'view-arms-' + source.material.customProgramCacheKey();
    mat.onBeforeCompile = (shader, renderer) => {
      source.material.onBeforeCompile(shader, renderer);
      shader.vertexShader =
        'attribute float sleeve;\n' +
        shader.vertexShader.replace(
          '#include <project_vertex>',
          `
        #include <project_vertex>
        mvPosition.y -= .55*sleeve*smoothstep(-.46,-.04,mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;`,
        );
    };
    const skin = new T.SkinnedMesh(geo, mat);
    skin.bindMode = T.DetachedBindMode;
    skin.bind(source.skeleton, source.bindMatrix);
    skin.matrixAutoUpdate = false;
    skin.matrix.copy(source.bindMatrix);
    skin.frustumCulled = false;
    skin.morphTargetInfluences = source.morphTargetInfluences;
    group.add(skin);
    pairs.push([skin, source]);
  }
  return () => {
    group.matrix.copy(weapon.gunWorld).invert();
    group.matrixWorldNeedsUpdate = true;
    for (const [skin, source] of pairs) {
      skin.material.color.copy(source.material.color);
      skin.visible = source.visible;
    }
  };
}
