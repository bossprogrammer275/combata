import * as T from 'three';

// Calibrated against the skinned npc_core_001 mesh and the imported control
// surfaces. Wrist in pivot-local millimetres, orientation in XYZW, thumb
// opposition as a hand-local rotation vector (radians). Each row contains
// three absolute phalanx angles in the hand's YZ plane, from index to pinky.
// The motorcycle poses also clear the separate brake and clutch levers.
function profile(mm, xyzw, opposition, curl) {
  const axis = new T.Vector3(...opposition);
  const angle = axis.length();
  return {
    wrist: new T.Vector3(...mm).multiplyScalar(.001),
    orientation: new T.Quaternion(...xyzw).normalize(),
    thumb: new T.Quaternion().setFromAxisAngle(axis.normalize(), angle),
    curl,
  };
}

const left = profile(
  [167.77, 89.3, -158.12], [0.763124, 0.155407, -0.158333, 0.606977], [-0.0711, -0.1219, 0.0237],
  [[44.4, 76.2, 143.7], [33.8, 77.0, 154.5], [41.1, 72.8, 158.8], [43.3, 98.0, 163.5]],
);
const right = profile(
  [-167.31, 88.19, -159.42], [0.759453, -0.167197, 0.150281, 0.610486], [-0.1332, 0.0841, -0.057],
  [[44.1, 78.9, 148.4], [34.1, 86.9, 161.1], [38.6, 80.2, 154.9], [41.9, 95.6, 164.2]],
);
const collective = profile(
  [17.5, 381.4, 139.2], [-0.603612, 0.248329, 0.674325, -0.345356], [-0.083, -0.1471, -0.0629],
  [[56.6, 98.2, 158.1], [55.6, 107.3, 170.0], [55.7, 105.2, 167.3], [44.9, 100.0, 183.0]],
);
const cyclic = profile(
  [-23.26, 768.58, 41.85], [0.530793, 0.330279, 0.622514, 0.470798], [0.1106, -0.078, 0.1525],
  [[37.2, 82.4, 134.7], [40.6, 94.7, 142.9], [40.7, 94.6, 141.6], [31.0, 77.0, 139.6]],
);

const bugatti = [
  profile(
    [184.4, 99.18, -123.55], [0.579346, -0.343646, -0.367934, 0.641007], [0.0953, -0.068, 0.0367],
    [[52.1, 105.1, 175.6], [55.7, 110.4, 174.3], [55.4, 108.7, 176.4], [52.7, 111.4, 177.8]],
  ),
  profile(
    [-155.54, 97.99, -124.26], [0.585723, 0.3329, 0.368904, 0.640325], [0.0253, -0.0193, 0.0255],
    [[53.2, 108.1, 173.1], [56.6, 119.1, 179.4], [58.3, 118.3, 179.4], [51.9, 108.6, 172.8]],
  ),
];
const van = [
  profile(
    [167.14, 107.41, -124.96], [0.588854, -0.310158, -0.354107, 0.657009], [-0.1278, 0.0599, -0.011],
    [[58.6, 110.9, 172.5], [55.8, 118.3, 179.8], [60.7, 116.6, 178.2], [52.9, 111.7, 179.4]],
  ),
  profile(
    [-169.05, 104.83, -124.34], [0.587447, 0.290925, 0.372218, 0.656958], [0.1386, -0.1668, 0.2521],
    [[59.5, 115.5, 175.2], [54.3, 126.7, 186.6], [61.7, 122.5, 181.6], [55.5, 111.6, 169.4]],
  ),
];
const bus = [
  profile(
    [220.56, 156.41, -138.07], [-0.483344, -0.15472, 0.858407, -0.074677], [0.0723, 0.0373, -0.0513],
    [[57.5, 120.2, 179.2], [57.1, 121.6, 180.4], [58.1, 120.6, 182.1], [56.7, 114.4, 177.0]],
  ),
  profile(
    [-220.8, 155.37, -138.09], [0.484707, -0.159934, 0.857487, 0.064775], [0.0371, -0.0271, 0.0469],
    [[58.6, 124.7, 181.1], [58.4, 134.2, 187.9], [65.9, 132.2, 184.6], [56.4, 113.6, 176.3]],
  ),
];
const rims = { bugatti, van, bus };

const poses = new WeakMap();
function handPose(rig, side, grip, scale) {
  if (!poses.has(rig)) poses.set(rig, new Map());
  const cache = poses.get(rig);
  if (cache.has(grip)) return cache.get(grip);
  const hand = side + 'Hand';
  const inverse = rig.quat(hand).invert();
  const offset = rig.palm(side).sub(rig.pos(hand)).applyQuaternion(inverse);
  const palm = grip.wrist.clone().add(offset.applyQuaternion(grip.orientation).divideScalar(scale));
  const thumb = rig.bone(hand + 'Thumb1');
  const joints = [[thumb, grip.thumb.clone().multiply(thumb.quaternion)]];
  // Preserve the authored finger roll. Compute the local rotations once
  // from the driving clip, using each phalanx's actual rest direction.
  for (const [row, digit] of ['Index', 'Middle', 'Ring', 'Pinky'].entries()) {
    let parent = new T.Quaternion();
    for (let i = 0; i < 3; i++) {
      const name = hand + digit;
      const joint = rig.bone(name + (i + 1));
      const q = inverse.clone().multiply(rig.quat(name + (i + 1)));
      const direction = rig.bone(name + (i + 2)).position.clone().applyQuaternion(q).normalize();
      const angle = T.MathUtils.degToRad(grip.curl[row][i]);
      const target = new T.Vector3(0, Math.cos(angle), Math.sin(angle));
      q.premultiply(new T.Quaternion().setFromUnitVectors(direction, target));
      joints.push([joint, parent.invert().multiply(q)]);
      parent = q;
    }
  }
  const pose = { palm, joints };
  cache.set(grip, pose);
  return pose;
}

function control(v, sign) {
  if (v.steeringWheel && rims[v.kind]) return [v.steeringWheel.pivot, rims[v.kind][sign > 0 ? 0 : 1]];
  if (v.flight) return sign > 0 ? [v.flight.collective, collective] : [v.flight.cyclic, cyclic];
  if (v.kind === 'bike' && v.steeringWheel) return [v.steeringWheel.pivot, sign > 0 ? left : right];
}

export function fitGrip(v, rig, sign, pole, weight) {
  const pair = control(v, sign);
  if (!pair) return false;
  const [pivot, grip] = pair;
  const side = sign > 0 ? 'Left' : 'Right';
  const pose = handPose(rig, side, grip, pivot.getWorldScale(new T.Vector3()).x);
  (v.fit.gripTargets ??= {})[sign] = pose.palm;
  const wrist = pivot.localToWorld(grip.wrist.clone());
  const orientation = pivot.getWorldQuaternion(new T.Quaternion()).multiply(grip.orientation);
  rig.ik(side + 'Hand', wrist, { pole, weight });
  rig.setWorldQuaternion(side + 'Hand', orientation, weight);
  for (const [joint, q] of pose.joints) joint.quaternion.slerp(q, weight);
  rig.bone(side + 'Hand').updateMatrixWorld(true);
  return true;
}

export function controlPalm(v, sign) {
  const pair = control(v, sign);
  if (!pair) return null;
  const [pivot, grip] = pair;
  return pivot.localToWorld((v.fit.gripTargets?.[sign] ?? grip.wrist).clone());
}
