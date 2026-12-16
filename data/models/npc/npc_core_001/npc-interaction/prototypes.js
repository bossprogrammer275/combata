// Box-geometry test props (pure three.js, also exported as calibration specs): ladder, ledges of any height, and stairs, so every interaction can be tested without a model.
import * as THREE from 'three';
const mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 });
export function makeBoxLadder({ spacing = 0.28, rungs = 14, width = 0.45, rungRadius = 0.016, center = new THREE.Vector3(), face = [0, 1], firstRung = 0.30, wallGap = 0.2, extraTop = 0.9 } = {}) {
  const g = new THREE.Group(); g.name = 'proto_ladder'; const heights = Array.from({ length: rungs }, (_, i) => firstRung + i * spacing); const top = heights.at(-1);
  const railH = top + extraTop; const yaw = Math.atan2(face[0], face[1]);
  for (const sx of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.04, railH, 0.06), mat(0x8a6a3a)); r.position.set(sx * (width / 2 + 0.02), railH / 2, 0); g.add(r); }
  for (const y of heights) { const m = new THREE.Mesh(new THREE.CylinderGeometry(rungRadius, rungRadius, width, 10), mat(0xb08a50)); m.rotation.z = Math.PI / 2; m.position.set(0, y, 0); g.add(m); }
  g.position.copy(center); g.rotation.y = yaw;
  return { object: g, spec: { type: 'ladder', center: center.clone(), face, spacing, rungHeights: heights, width, rungRadius, wallGap, top: railH } };
}
/** a solid box obstacle: height h (m), depth along the approach, length across */
export function makeBoxObstacle({ height, depth = 0.5, length = 2, center = new THREE.Vector3(), color = 0x7a8aa0 } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(length, height, depth), mat(color)); m.position.copy(center).setY(height / 2); m.name = `proto_box_${height.toFixed(2)}m`;
  return { object: m, spec: { type: 'obstacle', topHeight: height, depth, length, center: center.clone(), flatTop: true } };
}
/** a set of ledges at the heights that matter for the interaction thresholds (slightly above / well above each threshold) */
export const LEDGE_HEIGHTS = [0.25, 0.45, 0.80, 1.05, 1.30, 1.60, 1.90, 2.10, 2.25, 2.45, 2.70, 3.20];
