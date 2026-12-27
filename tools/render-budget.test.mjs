import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Box3, BoxGeometry, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Vector3,
} from 'three';
import { RenderBudget, setGlassRefraction } from '../js/render-budget.js';
import { batchStaticDetails } from '../js/static-batches.js';

test('30 FPS and isolated upload hitches leave all effects on', () => {
  const budget = new RenderBudget();
  for (let i = 0; i < 300; i++) assert.ok(!budget.update(1 / 30, 1000 / 30));
  budget.update(1.4, 180);
  for (let i = 0; i < 120; i++) budget.update(1 / 60, i < 25 ? 80 : 17);
  assert.equal(budget.level, 0);
});

test('sustained overload drops one stage at a time and gradual recovery restores both', () => {
  const budget = new RenderBudget();
  const sample = (frames, fps) => {
    for (let i = 0; i < frames; i++) budget.update(1 / fps, 1000 / fps);
    return budget.level;
  };
  assert.equal(sample(15, 15), 1);
  assert.equal(sample(45, 15), 2);
  assert.equal(sample(60 * 7, 60), 2);
  assert.equal(sample(60 * 2, 60), 1);
  assert.equal(sample(60 * 9, 60), 0);
});

test('glass restores original material flags even on panels cloned under load', () => {
  const root = new Group();
  const glass = new MeshPhysicalMaterial({ transmission: 0.9, opacity: 0.6 });
  const paint = new MeshPhysicalMaterial();
  const mesh = new Mesh(new BoxGeometry(), [glass, paint]);
  root.add(mesh);
  setGlassRefraction(root, false);
  setGlassRefraction(root, false);
  assert.equal(glass.transmission, 0);
  assert.equal(glass.depthWrite, false);
  assert.equal(paint.depthWrite, true);
  const panel = glass.clone();
  root.add(new Mesh(mesh.geometry, panel));
  setGlassRefraction(root, true);
  for (const mat of [glass, panel]) {
    assert.equal(mat.transmission, 0.9);
    assert.equal(mat.opacity, 0.6);
    assert.equal(mat.depthWrite, true);
    assert.equal(mat.transparent, false);
    assert.equal(mat.userData.fullGlass, undefined);
  }
});

test('static batches keep bounds, triangles, pivots and interaction nodes intact', () => {
  const root = new Group();
  root.rotation.y = Math.PI / 2;
  root.position.set(3, 4, 5);
  root.scale.setScalar(2);
  const mat = new MeshStandardMaterial();
  const geo = new BoxGeometry();
  geo.clearGroups();
  const originals = [];
  for (let i = 0; i < 6; i++) {
    const node = new Mesh(geo, mat);
    node.userData.worldKit = { role: 'static-visual' };
    node.position.set(i, 0, i);
    if (i === 4) node.name = 'entrance-door';
    if (i === 5) node.visible = false;
    root.add(node);
    originals.push(node);
  }
  root.updateMatrixWorld(true);
  const before = new Box3();
  for (const mesh of originals.slice(0, 4)) before.expandByObject(mesh);
  const [merged] = batchStaticDetails(root);
  const batch = root.children.at(-1);
  const after = new Box3().setFromObject(batch);
  assert.equal(merged.index.count, 4 * geo.index.count);
  for (const key of ['min','max']) assert.ok(before[key].distanceTo(after[key]) < 1e-5);
  assert.equal(originals[0].layers.mask, 0);
  assert.equal(originals[4].layers.mask, 1);
  assert.equal(originals[5].layers.mask, 1);
  assert.equal(root.getObjectByName('entrance-door'), originals[4]);
  assert.deepEqual(originals[3].position, new Vector3(3, 0, 3));
});
