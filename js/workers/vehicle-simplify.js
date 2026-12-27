import { MeshoptSimplifier } from '../../node_modules/three/examples/jsm/libs/meshopt_simplifier.module.js';

// One material can contain hundreds of disconnected pieces, e.g. the
// Scania's lights. A low error alone can still collapse entire small pieces.
// Weld coincident seam vertices for identification only, then put back the
// original triangles of any piece missing from the reduced index.
function retainPieces(indices, positions, lod) {
  const parent = MeshoptSimplifier.generatePositionRemap(positions, 3);
  function root(i) {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const first = root(indices[i]);
    parent[root(indices[i + 1])] = first;
    parent[root(indices[i + 2])] = first;
  }
  const kept = new Uint8Array(parent.length);
  for (const index of lod) kept[root(index)] = 1;
  let missing = 0;
  for (let i = 0; i < indices.length; i += 3) {
    if (!kept[root(indices[i])]) missing += 3;
  }
  if (!missing) return lod;
  const result = new indices.constructor(lod.length + missing);
  result.set(lod);
  let offset = lod.length;
  for (let i = 0; i < indices.length; i += 3) {
    if (kept[root(indices[i])]) continue;
    result[offset++] = indices[i];
    result[offset++] = indices[i + 1];
    result[offset++] = indices[i + 2];
  }
  return result;
}

export async function simplifyVehiclePart({ indices, positions, uv, lockBorders }) {
  await MeshoptSimplifier.ready;
  // Panels and wheels can share the full body's position buffer. Sparse
  // bounds measure error against just the vertices referenced by this part.
  const flags = lockBorders ? ['Sparse', 'LockBorder'] : ['Sparse'];
  const target = 3 * Math.floor(indices.length / 12);
  const [lod] = uv
    ? MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, uv, 2, [0.25, 0.25], null, target, 0.003, flags)
    : MeshoptSimplifier.simplify(indices, positions, 3, target, 0.003, flags);
  if (!lod.length || lod.length >= indices.length * 0.8) return null;
  const complete = retainPieces(indices, positions, lod);
  return complete.length < indices.length * 0.8 ? complete : null;
}
