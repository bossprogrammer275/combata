import * as THREE from 'three';

// A flat woven strap running from the fore-end over the shoulder and
// around the opposite side to the stock. Coordinates follow the chest.
export function createSling() {
  const segments = 44;
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array((segments + 1) * 12), 3);
  const colors = [],
    indices = [];
  for (let i = 0; i <= segments; i++) {
    for (const shade of [0x766c50, 0x35382b, 0x35382b, 0x766c50]) {
      colors.push(...new THREE.Color(shade).toArray());
    }
    if (i < segments)
      for (let j = i * 4; j < i * 4 + 3; j++) indices.push(j, j + 4, j + 1, j + 1, j + 4, j + 5);
  }
  geometry.setAttribute('position', position.setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      side: THREE.DoubleSide,
    }),
  );
  mesh.name = 'Rifle webbing';
  mesh.frustumCulled = false;
  const points = [
    [0.12, 0.06, -0.19],
    [0.12, 0.115, -0.07],
    [0.115, 0.115, 0.035],
    [0.08, 0.046, 0.142],
    [-0.06, -0.095, 0.163],
    [-0.17, -0.183, 0.084],
    [-0.19, -0.215, -0.042],
    [-0.17, -0.22, -0.16],
  ].map((p) => new THREE.Vector3(...p));
  const curve = new THREE.CatmullRomCurve3(points.map((p) => p.clone()));
  const side = new THREE.Vector3(),
    normal = new THREE.Vector3();
  const tangent = new THREE.Vector3(),
    centre = new THREE.Vector3();
  const widths = [-0.019, -0.016, 0.016, 0.019];
  mesh.fit = (weapon, chest, chestQ) => {
    mesh.visible = weapon.gun.visible && !weapon.armed;
    if (!mesh.visible) return;
    const inverse = weapon.rig.root.matrixWorld.clone().invert();
    const project = (p) => p.applyMatrix4(inverse);
    const curvePoints = curve.points;
    points.forEach((p, i) => {
      const offset = curvePoints[i].copy(p);
      offset.x *= weapon.buildWidth || 1;
      offset.z *= weapon.buildWidth || 1;
      if (i === 4 || i === 5) offset.z += Math.max(0,(weapon.buildWidth || 1)-1)*.09;
      project(offset.applyQuaternion(chestQ).add(chest));
    });
    const gunPoint = (y, z) => project(new THREE.Vector3(0, y, z).applyMatrix4(weapon.gunWorld));
    curvePoints[0].copy(gunPoint(0.09, 0.35));
    curvePoints.at(-1).copy(gunPoint(0.06, -0.15));
    const mid = project(chest.clone());
    for (let i = 0; i <= segments; i++) {
      curve.getPoint(i / segments, centre);
      curve.getTangent(i / segments, tangent);
      normal.copy(centre).sub(mid);
      if (i > segments * 0.33) normal.y *= 0.2;
      side.crossVectors(tangent, normal).normalize();
      for (let j = 0; j < 4; j++) {
        const d = widths[j];
        position.setXYZ(i * 4 + j, centre.x + side.x * d, centre.y + side.y * d, centre.z + side.z * d);
      }
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  };
  return mesh;
}
