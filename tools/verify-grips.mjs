import assert from 'node:assert/strict';

// Run inside the isolated asset stage in verify-fit.mjs. All mesh queries
// stay in this test so the game does no triangle searches while driving.
export async function verifyGrips(page) {
  await page.evaluate(async () => {
    const { MeshBVH, ExtendedTriangle } = await import('three-mesh-bvh');
    const trees = new WeakMap();
    // The bus rim is part of a skinned cabin, driven by a bone. Express
    // only the weighted rim triangles in that bone's local coordinates.
    const wheels = new WeakMap();
    function busWheel(bone) {
      if (!wheels.has(bone)) {
        const positions = [];
        car.fit.model.traverse(mesh => {
          if (!mesh.isSkinnedMesh) return;
          const id = mesh.skeleton.bones.indexOf(bone);
          if (id < 0) return;
          const { attributes, index } = mesh.geometry;
          const point = new T.Vector3();
          const local = bone.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
          const weighted = i => [0, 1, 2, 3].some(j =>
            attributes.skinIndex.getComponent(i, j) === id && attributes.skinWeight.getComponent(i, j) > .5);
          mesh.skeleton.update();
          for (let i = 0; i < index.count; i += 3) {
            const ids = [index.getX(i), index.getX(i+1), index.getX(i+2)];
            if (ids.every(weighted)) for (const id of ids) {
              mesh.getVertexPosition(id, point).applyMatrix4(local);
              positions.push(...point.toArray());
            }
          }
        });
        const g = new T.BufferGeometry();
        g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
        wheels.set(bone, new T.Mesh(g));
      }
      const wheel = wheels.get(bone);
      wheel.matrixWorld.copy(bone.matrixWorld);
      return wheel;
    }
    // Collision checks against the actual render triangles catch fingers
    // crossing the controls even if the two virtual palm anchors agree.
    window.measureHand = (side, control) => {
      scene.updateMatrixWorld(true);
      const body = w.rig.skinned.find(m => m.name === 'baseobj');
      const { index, attributes } = body.geometry;
      body.skeleton.update();
      const digits = body.skeleton.bones.map(b => b.name.split(side + 'Hand')[1]?.replace(/\d$/, '') ?? null);
      const finger = i => {
        let largest = 0;
        for (let j = 1; j < 4; j++)
          if (attributes.skinWeight.getComponent(i, j) > attributes.skinWeight.getComponent(i, largest)) largest = j;
        return digits[attributes.skinIndex.getComponent(i, largest)];
      };
      const skin = new ExtendedTriangle();
      const box = new T.Box3(), pt = new T.Vector3(), near = {};
      let hits = 0;
      if (control.isBone) control = busWheel(control);
      control.traverse(m => {
        if (!m.isMesh) return;
        if (!trees.has(m)) {
          const g = m.geometry.clone();
          if (m.isSkinnedMesh) {
            m.skeleton.update();
            for (let i = 0; i < g.attributes.position.count; i++) {
              m.getVertexPosition(i, pt);
              g.attributes.position.setXYZ(i, pt.x, pt.y, pt.z);
            }
          }
          trees.set(m, new MeshBVH(g));
        }
        const tree = trees.get(m);
        const toLocal = m.matrixWorld.clone().invert().multiply(body.matrixWorld);
        const scale = m.getWorldScale(pt).x;
        for (let i = 0; i < index.count; i += 3) {
          const a = index.getX(i), b = index.getX(i+1), c = index.getX(i+2);
          const digit = finger(a) ?? finger(b) ?? finger(c);
          if (digit === null) continue;
          body.getVertexPosition(a, skin.a).applyMatrix4(toLocal);
          body.getVertexPosition(b, skin.b).applyMatrix4(toLocal);
          body.getVertexPosition(c, skin.c).applyMatrix4(toLocal);
          skin.needsUpdate = true;
          box.setFromPoints([skin.a, skin.b, skin.c]).expandByScalar(.01 / scale);
          tree.shapecast({
            intersectsBounds: bounds => bounds.intersectsBox(box),
            intersectsTriangle: tri => {
              const dist = tri.distanceToTriangle(skin) * scale;
              if (dist <= 1e-7) hits++;
              near[digit || 'Palm'] = Math.min(near[digit || 'Palm'] ?? Infinity, dist);
              return false;
            },
          });
        }
      });
      return { hits, mm: Object.fromEntries(Object.entries(near).map(([k,v])=>[k, +(v*1000).toFixed(2)])) };
    };
  });

  for (const kind of ['bike', 'heli', 'bugatti', 'van', 'bus', 'rifle']) {
    const samples = await page.evaluate(async kind => {
      const results = [];
      const rifle = kind === 'rifle';
      if (rifle) {
        w.equip();
      } else {
        window.car = await v.spawn({ kind, x: 0, z: 0, ry: Math.PI });
        p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
        if (!v.enter(car, p)) throw Error('Driver unavailable for ' + kind);
      }
      for (const [build, turn] of [[0, 0], [-.3, -1], [1, 1], [1, -1]]) {
        dress(c, { build, cut: build === 1 ? 'Cargo' : 'Denim' });
        if (rifle) {
          for (let i = 0; i < 75; i++) {
            c.setState({
              x: 0, y: 0, z: 0, yaw: Math.PI, weaponEquipped: true, weaponType: 'rifle',
              aim: 1, pitch: turn * 1.1, aimYaw: build ? -.8 : 0,
            }, 1/60);
            if (build && i === 74) w.fire();
            c.update(1/60);
          }
          if (!w.armed) throw Error('Rifle failed to equip');
        } else {
          tick(55, { right: turn, forward: build ? 1 : 0, sprint: turn > 0, crouch: turn < 0 });
        }
        for (const side of ['Left', 'Right']) {
          const left = side === 'Left';
          const control = rifle ? w.gun : car.steeringWheel ? car.steeringWheel.pivot :
            left ? car.flight.collective : car.flight.cyclic;
          const target = rifle ? w.anchorWorld(left ? 'foregripPalm' : 'grip') : gripPoint(car, left ? 1 : -1);
          const error = w.rig.palm(side).distanceTo(target);
          const wrist = w.rig.pos(side + 'Hand');
          const forearm = wrist.clone().sub(w.rig.pos(side + 'ForeArm'));
          const bend = T.MathUtils.radToDeg(forearm.angleTo(w.rig.palm(side).sub(wrist)));
          results.push({ kind, side, build, turn, bend, error, ...measureHand(side, control) });
        }
      }
      return results;
    }, kind);

    for (const sample of samples) {
      const label = JSON.stringify(sample);
      console.log('Contact', label);
      assert.ok(sample.error < .001, label);
      assert.equal(sample.hits, 0, label);
      assert.ok(sample.bend < (kind === 'bike' || kind === 'heli' ? 50 : 68), label);
      for (const digit of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'])
        assert.ok(sample.mm[digit] < (kind === 'rifle' ? 5 : 2), label);
    }
    await page.evaluate(kind => {
      if (kind === 'rifle') {
        w.stow();
      } else {
        v.resetOccupant(p);
        scene.remove(car.root);
      }
      dress(c, {});
    }, kind);
  }
}
