// Analytic two-bone IK for Mixamo limbs. All maths in world space, so it works under any parent scale (the rig is scaled to 1.74 m).
import * as THREE from 'three';
const _q1=new THREE.Quaternion(), _q2=new THREE.Quaternion(), _v1=new THREE.Vector3(), _v2=new THREE.Vector3(), _v3=new THREE.Vector3();

export const LIMBS = {
  LeftHand:  ['LeftArm','LeftForeArm','LeftHand'],   RightHand: ['RightArm','RightForeArm','RightHand'],
  LeftFoot:  ['LeftUpLeg','LeftLeg','LeftFoot'],     RightFoot: ['RightUpLeg','RightLeg','RightFoot'],
};

/** Rotate `bone` by a world-space delta rotation and refresh its subtree. */
function rotateWorld(bone, dq) {
  bone.parent.updateWorldMatrix(true, false);
  bone.parent.getWorldQuaternion(_q1);                  // parent world
  bone.getWorldQuaternion(_q2);                          // bone world
  _q2.premultiply(dq);                                   // new world
  bone.quaternion.copy(_q1.invert().multiply(_q2));
  bone.updateMatrixWorld(true);
}

/**
 * Move `end` (hand/foot bone) onto `target` (world Vector3) by bending upper+lower.
 * @returns {{error:number, reached:boolean}} distance (m) left between the bone and the target
 */
export function solveTwoBone(upper, lower, end, target, { pole = null, gripDirection = null, elbowBias = .4, weight = 1, fallbackBend = null } = {}) {
  const q0u = upper.quaternion.clone(), q0l = lower.quaternion.clone();
  upper.updateWorldMatrix(true, true);
  const A = upper.getWorldPosition(new THREE.Vector3()), B = lower.getWorldPosition(new THREE.Vector3()), C = end.getWorldPosition(new THREE.Vector3());
  const l1 = A.distanceTo(B), l2 = B.distanceTo(C);
  const toT = target.clone().sub(A); let d = toT.length();
  const dMax = (l1 + l2) * 0.9995, dMin = Math.abs(l1 - l2) * 1.001 + 1e-4; const dClamped = Math.min(dMax, Math.max(dMin, d));
  const dir = d > 1e-9 ? toT.multiplyScalar(1 / d) : new THREE.Vector3(0, -1, 0);
  // bend direction = current elbow/knee offset from the A->C line (keeps the animator's bend), or the supplied pole
  const ac = C.clone().sub(A).normalize();
  let ref = pole ? pole.clone().sub(A) : B.clone().sub(A);
  ref.sub(ac.clone().multiplyScalar(ref.dot(ac)));
  if (ref.lengthSq() < 1e-8 && fallbackBend) ref.copy(fallbackBend);
  // A fixed grip constrains elbow swivel. The elbow lies on a circle
  // around shoulder -> wrist. Project the backwards palm direction onto
  // that circle, retaining a preferred elbow side near straight reaches.
  if (gripDirection) {
    ref.copy(pole ? pole.clone().sub(A) : B.clone().sub(A));
    ref.addScaledVector(dir, -ref.dot(dir)).normalize();
    const desired = gripDirection.clone().negate();
    desired.addScaledVector(dir, -desired.dot(dir));
    ref.multiplyScalar(elbowBias).add(desired);
  }
  ref.sub(dir.clone().multiplyScalar(ref.dot(dir)));
  if (ref.lengthSq() < 1e-10) ref.set(0, 0, 1).sub(dir.clone().multiplyScalar(dir.z));
  ref.normalize();
  const cosA = THREE.MathUtils.clamp((l1 * l1 + dClamped * dClamped - l2 * l2) / (2 * l1 * dClamped), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
  const Bn = A.clone().addScaledVector(dir, l1 * cosA).addScaledVector(ref, l1 * sinA);
  rotateWorld(upper, new THREE.Quaternion().setFromUnitVectors(B.clone().sub(A).normalize(), Bn.clone().sub(A).normalize()));
  lower.updateWorldMatrix(true, true);
  const B2 = lower.getWorldPosition(_v1).clone(), C2 = end.getWorldPosition(_v2).clone();
  const Tn = A.clone().addScaledVector(dir, dClamped);
  rotateWorld(lower, new THREE.Quaternion().setFromUnitVectors(C2.sub(B2).normalize(), Tn.clone().sub(B2).normalize()));
  if (weight < 1) { upper.quaternion.slerpQuaternions(q0u, upper.quaternion.clone(), weight); lower.quaternion.slerpQuaternions(q0l, lower.quaternion.clone(), weight); upper.updateMatrixWorld(true); }
  const err = end.getWorldPosition(_v3).distanceTo(target);
  return { error: err, reached: err < 1e-3 };
}

/** Set an end bone's world orientation (blend by weight). */
export function setWorldQuaternion(bone, q, weight = 1) {
  bone.parent.updateWorldMatrix(true, false); bone.parent.getWorldQuaternion(_q1);
  const local = _q1.invert().multiply(q.clone());
  if (weight >= 1) bone.quaternion.copy(local); else bone.quaternion.slerp(local, weight);
  bone.updateMatrixWorld(true);
}
