// Height -> interaction. Thresholds come from the character (1.74 m) and the measured clip capabilities, not from magic numbers in game code.
// All heights are the TOP of the obstacle above the floor the NPC stands on (metres).
export const LIMITS = {
  stepOver: 0.30,       // below this: walk over, foot IK only
  stepUp: 0.65,         // single tall step (stair gait)
  vaultMax: 1.30,       // waist/chest-high thin obstacle: hands-on vault (Jumping.fbx + clearance envelope)
  vaultMaxDepth: 1.20,  // deeper than this and a vault would land on top: treat as a climb-up
  climbMin: 1.30,       // mantle/climb with Climbing.fbx (started late for low walls)
  climbMax: 2.65,       // top the climbing clip can reach (measured: 2.38 m top at clip origin + 0.45 m warp - 0.13 m standing start)
};
/** @returns {{kind:'walk'|'step_up'|'vault'|'climb'|'blocked', reason:string}} */
export function resolveObstacle(H, depth = 0.5, limits = LIMITS) {
  if (H <= limits.stepOver) return { kind: 'walk', reason: `${H.toFixed(2)} m <= ${limits.stepOver} m: step over with foot IK` };
  if (H <= limits.stepUp) return { kind: 'step_up', reason: `${H.toFixed(2)} m <= ${limits.stepUp} m: single tall step (stair gait)` };
  if (H <= limits.vaultMax && depth <= limits.vaultMaxDepth) return { kind: 'vault', reason: `${H.toFixed(2)} m <= ${limits.vaultMax} m and ${depth.toFixed(2)} m deep: hands-on vault` };
  if (H <= limits.climbMax) return { kind: 'climb', reason: `${H.toFixed(2)} m: climb up (Climbing.fbx, warped to the real top)` };
  return { kind: 'blocked', reason: `${H.toFixed(2)} m > ${limits.climbMax} m: no animation can reach it - use a ladder or stairs` };
}
