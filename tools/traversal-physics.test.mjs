import test from 'node:test';
import { Vector3 } from 'three';
import { findCrossing, planCrossing } from '../js/npc-system/crossing.js';
import assert from 'node:assert/strict';
import {
  buildObstacleClimbPath,
  buildLadderTraversalPath,
  sampleTimedPath,
  validateTraversalPath,
  normalizeTimedPath,
  validateReviewedTraversalProfile,
  capsuleIntersectsAabb,
} from '../js/traversal-physics.js';

const clear = () => true;

test('obstacle climb builds a staged root path from ground contact to a supported top', () => {
  const plan = buildObstacleClimbPath({
    start: [0, 0, 2],
    bounds: { min: [-1, 0, -1], max: [1, 1.25, 1] },
    normal: [0, 0, 1],
    radius: 0.42,
    height: 1.8,
  });
  assert.ok(plan);
  assert.equal(plan.animation, 'obstacle_climb');
  assert.equal(plan.path[0].position.z, 2);
  assert.ok(plan.path.at(-1).position.y >= 1.25);
  assert.equal(plan.path.at(-1).position.y, plan.landing.y);
  assert.equal(validateTraversalPath(plan.path, clear), true);
});

test('obstacle climb rejects thin tops and obstacles beyond the supported climb height', () => {
  assert.equal(buildObstacleClimbPath({
    start: [0, 0, 2],
    bounds: { min: [-1, 0, -0.2], max: [1, 1.2, 0.2] },
    normal: [0, 0, 1],
  }), null);
  assert.equal(buildObstacleClimbPath({
    start: [0, 0, 2],
    bounds: { min: [-1, 0, -1], max: [1, 2.6, 1] },
    normal: [0, 0, 1],
  }), null);
});

test('manual root paths retain authored times and landing anchor', () => {
  const rootPath = [
    { t: 0, position: [0, 0, 2] },
    { t: 0.18, position: [0, 0, 1.55] },
    { t: 0.72, position: [0, 1.4, 1.55] },
    { t: 1, position: [0, 1.25, 0] },
  ];
  const plan = buildObstacleClimbPath({
    start: [0, 0, 2],
    bounds: { min: [-0.2, 0, -0.2], max: [0.2, 1.25, 0.2] },
    normal: [0, 0, 1],
    rootPath,
    landing: [0, 1.25, 0],
  });
  // The authored path can climb a narrow obstacle only when its custom
  // landing route has been measured and independently clearance-tested.
  assert.ok(plan);
  assert.equal(plan.path.length, 4);
  assert.deepEqual(plan.landing, { x: 0, y: 1.25, z: 0 });
});

test('ladder traversal maps rung spacing to the downloaded repeating climb cycle', () => {
  const plan = buildLadderTraversalPath({
    start: [0, 0, 1],
    approach: [0, 0, 1],
    mountBottom: [0, 0.2, 0.55],
    mountTop: [0, 2.8, 0.55],
    climbPath: [[0, 0.2, 0.55], [0, 1, 0.55], [0, 2, 0.55], [0, 3, 0.55]],
    topOut: [0, 3, 0],
    rungSpacing: 0.3,
  });
  assert.ok(plan);
  assert.equal(plan.animation, 'ladder_climb_up');
  assert.ok(plan.duration > 7);
  assert.equal(plan.path[0].t, 0);
  assert.equal(plan.path.at(-1).t, 1);
});

test('timed path rejects unordered/non-normalized anchors and samples endpoints exactly', () => {
  assert.equal(normalizeTimedPath([{ t: 0.1, position: [0, 0, 0] }, { t: 1, position: [0, 1, 0] }]), null);
  const path = normalizeTimedPath([
    { t: 0, position: [0, 0, 0] },
    { t: 1, position: [1, 2, 3] },
  ]);
  assert.ok(path);
  assert.deepEqual(sampleTimedPath(path, 0), { x: 0, y: 0, z: 0 });
  assert.deepEqual(sampleTimedPath(path, 1), { x: 1, y: 2, z: 3 });
});

test('capsule path validation samples the full movement and stops at the first blocked segment', () => {
  const path = [
    { t: 0, position: { x: 0, y: 0, z: 0 } },
    { t: 1, position: { x: 2, y: 0, z: 0 } },
  ];
  assert.equal(validateTraversalPath(path, point => point.x < 1.1, { sampleSpacing: 0.1 }), false);
  assert.equal(validateTraversalPath(path, clear, { sampleSpacing: 0.1 }), true);
});


const limbContacts = [
  { bone: 'LeftHand', t: 0.18, position: [-0.25, 1.35, 0.4] },
  { bone: 'RightHand', t: 0.22, position: [0.25, 1.35, 0.4] },
  { bone: 'LeftFoot', t: 0.72, position: [-0.18, 1.15, -0.2] },
  { bone: 'RightFoot', t: 0.78, position: [0.18, 1.15, -0.2] },
];

test('only manually reviewed obstacle profiles with a full timed limb-contact contract can be enabled', () => {
  const anchors = {
    approach: [0, 0, 2],
    handContact: [0, 1.35, 0.4],
    topOut: [0, 1.37, 0],
    landing: [0, 1.25, 0],
    rootPath: [
      { t: 0, position: [0, 0, 2] },
      { t: 0.2, position: [0, 0, 1.4] },
      { t: 0.65, position: [0, 1.35, 0.4] },
      { t: 0.84, position: [0, 1.37, 0.05] },
      { t: 1, position: [0, 1.25, 0] },
    ],
    boneContacts: limbContacts,
  };
  const candidate = {
    nodeKey: 'Obstacle[0]', actionCandidate: 'obstacle-climb',
    coordinateSpace: 'component-local', accepted: true, runtimeEnabled: true,
    requiresReview: false, manual: true, anchors,
    animation: { key: 'obstacle_climb', durationSeconds: 3.833 },
    capabilities: { obstacleClimbAnimation: true, vaultAnimation: false, mantleAnimation: false },
  };
  const component = { nodeKey: 'Obstacle[0]', kind: 'obstacle', manual: true, requiresReview: false };
  assert.equal(validateReviewedTraversalProfile(candidate, component), null);
  assert.match(validateReviewedTraversalProfile({ ...candidate, runtimeEnabled: false }, component), /runtime-enabled/);
  assert.match(validateReviewedTraversalProfile({
    ...candidate, anchors: { ...anchors, boneContacts: limbContacts.slice(0, 2) },
  }, component), /hand and foot bone contacts/);
});

test('ladder profiles are upward-only and require rung, mount, dismount and four limb contacts', () => {
  const candidate = {
    nodeKey: 'Ladder[0]', actionCandidate: 'ladder-climb',
    coordinateSpace: 'component-local', accepted: true, runtimeEnabled: true,
    requiresReview: false, manual: true,
    anchors: {
      approach: [0, 0, 1],
      mountBottom: [0, 0, 0.4],
      mountTop: [0, 2.8, 0],
      topOut: [0, 3, -0.35],
      bottomDismount: [0, 0, 0.8],
      planeNormal: [0, 0, 1],
      rungSpacing: 0.28,
      climbPath: [[0, 0.05, 0.4], [0, 1, 0], [0, 2, 0], [0, 2.8, 0]],
      boneContacts: limbContacts,
    },
    animation: { key: 'ladder_climb_up', cycleSeconds: 0.767 },
    capabilities: { ladderClimbUpAnimation: true, ladderClimbDown: false },
  };
  const component = { nodeKey: 'Ladder[0]', kind: 'ladder', manual: true, requiresReview: false };
  assert.equal(validateReviewedTraversalProfile(candidate, component), null);
  assert.match(validateReviewedTraversalProfile({
    ...candidate, capabilities: { ladderClimbUpAnimation: true, ladderClimbDown: 'experimental-reverse-clip' },
  }, component), /upward ladder climbing/);
});


test('vertical capsule clearance preserves floor contact but rejects low walls and overhead blockers', () => {
  const floor = {
    min: { x: -5, y: -0.5, z: -5 },
    max: { x: 5, y: 0, z: 5 },
  };
  const lowWall = {
    min: { x: 0.1, y: 0, z: -1 },
    max: { x: 0.25, y: 0.2, z: 1 },
  };
  const wall = {
    min: { x: 0.1, y: 0, z: -1 },
    max: { x: 0.25, y: 2.2, z: 1 },
  };
  const overhead = {
    min: { x: -1, y: 1.5, z: -1 },
    max: { x: 1, y: 1.7, z: 1 },
  };
  const safelyAboveHead = {
    min: { x: -1, y: 1.9, z: -1 },
    max: { x: 1, y: 2.2, z: 1 },
  };
  assert.equal(capsuleIntersectsAabb({ x: 0, y: 0, z: 0 }, 0.42, 1.8, floor), false);
  assert.equal(capsuleIntersectsAabb({ x: 0, y: 0, z: 0 }, 0.42, 1.8, lowWall), true);
  assert.equal(capsuleIntersectsAabb({ x: 0, y: 0, z: 0 }, 0.42, 1.8, wall), true);
  assert.equal(capsuleIntersectsAabb({ x: 0, y: 0, z: 0 }, 0.42, 1.8, overhead), true);
  assert.equal(capsuleIntersectsAabb({ x: 0, y: 0, z: 0 }, 0.42, 1.8, safelyAboveHead), false);
});

test('a second climb can start directly from a crate or a raised dock', () => {
  const box = (z, depth, y) => ({ min: new Vector3(-2, 0, z), max: new Vector3(2, y, z + depth) });
  const crate = box(0, 1, 1);
  const dock = box(1, 5, 2);
  const world = {
    climbables: [crate, dock],
    groundHeightAt: () => 0,
    isCapsuleClearAt: (pos, r, h) => !world.climbables.some(b => capsuleIntersectsAabb(pos, r, h, b)),
  };
  const first = findCrossing(world, new Vector3(0, 0, -0.6), Math.PI);
  assert.equal(first.stand, true);
  const plan = planCrossing({}, first);
  const landing = plan.root(plan.duration).pos;
  assert.ok(landing.distanceTo(first.end) < 1e-6);
  const next = findCrossing(world, landing, Math.PI);
  assert.equal(next.collider, dock);
  assert.equal(next.end.y, 2);
  assert.ok(next.end.z < 1.6);
  const fence = box(2.2, 0.3, 3);
  world.climbables.push(fence);
  world.hasTraversalSupport = p => p.y === 2 && p.z < 6;
  const over = findCrossing(world, next.end, Math.PI);
  assert.equal(over.stand, false);
  assert.equal(over.end.y, 2);
  assert.ok(over.end.z > fence.max.z);
});

test('the approach side determines climb depth and a blocked landing cancels it', () => {
  const world = {
    climbables: [{ min: new Vector3(0, 0, 0), max: new Vector3(1, 1.2, 5) }],
    groundHeightAt: () => 0,
    isCapsuleClearAt: () => true,
  };
  const start = new Vector3(0.5, 0, -0.6);
  assert.equal(findCrossing(world, start, Math.PI).depth, 5);
  assert.equal(findCrossing(world, new Vector3(-0.6, 0, 2), -Math.PI / 2).depth, 1);
  world.isCapsuleClearAt = p => p.z < 0;
  assert.equal(findCrossing(world, start, Math.PI), null);
});
