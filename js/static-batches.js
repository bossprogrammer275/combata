import { Matrix4, Mesh } from 'three';
import { mergeGeometries } from './utils/BufferGeometryUtils.js';

// Opt in per placement after calibration and collision registration. Only
// combine small, rigid, opaque details with identical draw state. Keep each
// original node for named lookup and direct BVH queries, outside camera layers.
export function batchStaticDetails(model) {
  const groups = new Map();
  model.updateWorldMatrix(true, true);
  const inverse = model.matrixWorld.clone().invert();
  model.traverseVisible(node => {
    const { geometry: geo, material: mat } = node;
    if (!node.isMesh || node.isInstancedMesh || node.isSkinnedMesh || node.children.length
      || node.userData.worldKit?.role !== 'static-visual' || node.layers.mask !== 1
      || !mat?.isMeshStandardMaterial || mat.transparent || mat.transmission || mat.alphaTest
      || geo.attributes.position.count > 1024 || geo.groups.length
      || geo.drawRange.start || geo.drawRange.count !== Infinity || Object.keys(geo.morphAttributes).length
      || node.matrixWorld.determinant() <= 0) return;
    for (let parent = node; parent && parent !== model; parent = parent.parent) {
      if (/door|gate|hinge|shutter|elevator/i.test(parent.name) || parent.animations.length
        || parent.userData.npcInteractable || parent.userData.worldKit?.calibratedDoor) return;
    }
    const layout = [];
    for (const [key, attr] of Object.entries(geo.attributes)) {
      if (attr.isInterleavedBufferAttribute || attr.isInstancedBufferAttribute) return;
      layout.push(key, attr.array.constructor.name, attr.itemSize, attr.normalized);
    }
    const key = [mat.id, node.castShadow, node.receiveShadow, node.renderOrder, !!geo.index, ...layout].join('/');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(node);
  });

  const batches = [];
  for (const nodes of groups.values()) {
    if (nodes.length < 4) continue;
    const geometry = mergeGeometries(nodes.map(node =>
      node.geometry.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse, node.matrixWorld))));
    if (!geometry) continue;
    const first = nodes[0];
    const batch = new Mesh(geometry, first.material);
    batch.name = 'static-detail-batch';
    batch.castShadow = first.castShadow;
    batch.receiveShadow = first.receiveShadow;
    batch.renderOrder = first.renderOrder;
    model.add(batch);
    for (const node of nodes) node.layers.disableAll();
    batches.push(geometry);
  }
  return batches;
}
