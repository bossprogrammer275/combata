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
  [156.12, 35.97, -169.74], [0.611427, 0.17381, -0.099304, 0.765563], [0.0004, 0.0245, 0.0067],
  [[36.3, 86.7, 155.3], [30.3, 80.5, 163.0], [40.1, 94.8, 161.4], [49.4, 104.8, 164.3]],
);
const right = profile(
  [-155.09, 36.57, -173.04], [0.612595, -0.211649, 0.103521, 0.754464], [-0.0867, -0.1635, -0.0839],
  [[30.9, 78.2, 152.1], [24.1, 104.3, 172.3], [56.5, 110.4, 177.8], [42.8, 97.2, 164.4]],
);
const collective = profile(
  [17.5, 381.4, 139.2], [-0.603612, 0.248329, 0.674325, -0.345356], [-0.083, -0.1471, -0.0629],
  [[56.6, 98.2, 158.1], [55.6, 107.3, 170.0], [55.7, 105.2, 167.3], [44.9, 100.0, 183.0]],
);
const cyclic = profile(
  [-81.1, 757.58, 64.03], [0.619455, 0.458463, 0.533787, 0.348079], [0.024, -0.1318, 0.0993],
  [[35.9, 81.9, 134.7], [37.3, 88.3, 140.8], [43.5, 95.1, 141.2], [33.7, 74.9, 134.7]],
);

const bugatti = [
  profile(
    [205.77, -157.49, -90.17], [0.297836, -0.796399, -0.485349, 0.203662], [-0.057, -0.1302, 0.0565],
    [[47.7, 105.5, 175.1], [56.2, 107.5, 168.0], [40.8, 124.2, 172.8], [62.1, 122.2, 177.9]],
  ),
  profile(
    [-177.53, -173.47, -89.92], [0.350446, 0.764201, 0.493502, 0.2228], [-0.0207, -0.0119, 0.017],
    [[54.4, 110.4, 175.3], [56.4, 115.6, 176.6], [59.0, 119.0, 179.7], [52.0, 112.8, 177.7]],
  ),
];
const van = [
  profile(
    [204.66, -151.49, -86.85], [-0.283349, 0.800538, 0.496229, -0.180581], [-0.4827, -0.4123, 0.4285],
    [[50.2, 110.8, 184.2], [57.2, 118.9, 179.3], [62.2, 130.1, 184.4], [76.7, 135.4, 155.3]],
  ),
  profile(
    [-206.1, -151.73, -89.14], [-0.27672, -0.804135, -0.496177, -0.174932], [-0.4956, 0.4249, -0.4406],
    [[47.3, 106.8, 185.5], [58.1, 125.4, 183.3], [66.1, 136.5, 186.3], [76.1, 133.6, 154.6]],
  ),
];
const bus = [
  profile(
    [244.92, -152.06, -81.8],
    [-0.287648, 0.799888, 0.494052, -0.182619],
    [-0.424, -0.386, 0.4015],
    [[50.8, 111.2, 183.7], [56.6, 117.6, 178.9], [61.9, 127.6, 183.0], [78.6, 138.1, 156.8]],
  ),
  profile(
    [-246.2, -152.03, -83.22],
    [-0.27986, -0.803307, -0.494544, -0.178332],
    [-0.4385, 0.3909, -0.4112],
    [[48.9, 108.5, 184.7], [56.6, 122.4, 182.8], [65.5, 135.4, 185.9], [77.6, 135.9, 155.2]],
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
  // The lower rim needs a stronger outward elbow preference, especially
  // at full lock. Handlebars and flight controls allow more swivel.
  const elbowBias = v.flight || v.kind === 'bike' ? .65 : v.kind === 'bus' ? 1.08 : 1.55;
  rig.grasp(side, wrist, orientation, weight, pole, elbowBias);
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
