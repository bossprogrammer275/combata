import * as T from 'three';
const V = T.Vector3;
const models = {
  bus: ['scania_touring_2026', 14.853, 0, 17400, 7.75, 2.2, 1.85, 0.521],
  van: ['iveco_daily_van_2014', 6, 0, 2490, 3.8, 1.84, 1.84, 0.389],
  bike: ['motorcycle', 2.15, Math.PI, 218, 1.49, 0.36, 0.36, 0.294],
  heli: ['mh-6_little_bird_low_poly', 10.03, Math.PI * 0.75, 1060, 2, 1, 1, 0.25],
};
export function registerFleet(cars, physics) {
  for (const [kind, [name, targetLen, yaw, mass, wheelbase, trackFront, trackRear, radius]] of Object.entries(
    models,
  )) {
    cars[kind] = { url: './data/models/cars/' + name + '.glb', targetLen, nose: 1, yaw };
    if (kind === 'heli') {
      physics.heli = {
        mass,
        wheelbase,
        trackFront,
        trackRear,
        wheelRadiusFront: radius,
        wheelRadiusRear: radius,
        speedometerMaxKmh: 86,
        maxSpeed: 24,
        drivetrain: 'rotor',
        powertrain: { type: 'turboshaft' },
        interiorCamera: { height: 2.04, forward: 1.38, side: 0.35, fov: 86, pitch: -8 },
      };
      continue;
    }
    const heavy = kind === 'bus',
      bike = kind === 'bike';
    const base = physics.escalade;
    physics[kind] = {
      ...base,
      mass,
      wheelbase,
      trackFront,
      trackRear,
      wheelRadiusFront: radius,
      wheelRadiusRear: radius,
      drivetrain: 'rwd',
      antiRollStiffness: bike ? 900 : mass * 14,
      centerOfMassHeight: heavy ? 0.84 : bike ? 0.18 : 0.64,
      weightFront: heavy ? 0.42 : 0.51,
      steeringResponse: heavy ? 13 : 20,
      steeringAngle: heavy ? 0.62 : bike ? 0.43 : 0.64,
      speedSteeringFalloff: bike ? 0.046 : 0.025,
      minSteeringScale: 0.23,
      speedometerMaxKmh: heavy ? 100 : bike ? 195 : 145,
      aeroDragArea: heavy ? 5.7 : bike ? 0.46 : 1.38,
      tireFriction: bike ? 1.43 : 1.14,
      driveGripUsageLimit: bike ? 0.92 : 0.84,
      maxSpeed: (heavy ? 100 : bike ? 185 : 140) / 3.6,
      maxReverseSpeed: bike ? 1.4 : heavy ? 3 : 5,
      reverseAcceleration: bike ? 1 : heavy ? 1.2 : 3.0,
      brakeAcceleration: heavy ? 5.8 : bike ? 8.8 : 7.6,
      road: { acceleration: heavy ? 1.46 : bike ? 5.35 : 2.7, response: heavy ? .55 : bike ? .28 : .38 },
      engineAcceleration: heavy ? 3.2 : bike ? 9 : 5,
      springRateFront: mass * 19,
      springRateRear: mass * 21,
      frontCorneringStiffness: mass * 38,
      rearCorneringStiffness: mass * 42,
      powertrain: {
        ...base.powertrain,
        gearRatios: heavy ? [9.2,6.8,4.9,3.6,2.65,1.97,1.44,1,.78] :
          bike ? [2.8,2.05,1.65,1.39,1.2,1.07] : [4.7,3.15,2.1,1.67,1.29,1,.84,.67],
        idleRpm: heavy ? 590 : bike ? 1250 : 800,
        redline: heavy ? 2200 : bike ? 10500 : 4400,
        upshiftRpmLowLoad: heavy ? 1400 : bike ? 4700 : 2400,
        upshiftRpmFullLoad: heavy ? 1950 : bike ? 9500 : 3950,
        downshiftRpmHighLoad: heavy ? 990 : bike ? 4100 : 1850,
        downshiftRpmLowLoad: heavy ? 780 : bike ? 2450 : 1300,
        downshiftRpmBraking: heavy ? 880 : bike ? 3200 : 1500,
        launchRpm: heavy ? 1450 : bike ? 3350 : 1850,
        shiftTime: heavy ? 0.34 : bike ? 0.105 : 0.22,
        torqueModel: 'curve',
        peakTorqueNm: heavy ? 2300 : bike ? 90 : 390,
        torqueCurve: heavy ? [[590,980],[1000,2300],[1450,2300],[1950,1660],[2200,0]] :
          bike ? [[1250,31],[3500,59],[7300,90],[9500,76],[10500,0]] :
          [[800,160],[1500,390],[2600,380],[3950,290],[4400,0]],
        wheelRadius: radius,
        finalDrive: heavy ? 3.36 : bike ? 5.25 : 3.8,
        maxAcceleration: heavy ? 1.85 : bike ? 7.6 : 3.35,
      },
    };
  }
}

// Re-index the original triangles, preserving normals, colours and UVs.
// Never add a stand-in wheel, cabin shell or replacement interior.
// Find connected shells inside merged materials. Coincident seam vertices
// are welded for classification only. Skin, UVs and normals stay untouched.
function shells(geo, transform) {
  const p = geo.attributes.position,
    faces = geo.index?.array;
  const root = new Int32Array(p.count).fill(-1),
    weld = new Map(),
    point = new V();
  const at = (i) => (faces ? faces[i] : i);
  function find(i) {
    if (root[i] === -1) {
      point.fromBufferAttribute(p, i).applyMatrix4(transform);
      const key = [point.x, point.y, point.z].map((v) => Math.round(v * 10000)).join(',');
      if (!weld.has(key)) weld.set(key, i);
      root[i] = weld.get(key);
    }
    while (root[i] !== i) {
      root[i] = root[root[i]];
      i = root[i];
    }
    return i;
  }
  const n = faces?.length ?? p.count;
  for (let i = 0; i < n; i += 3) {
    const first = find(at(i));
    root[find(at(i + 1))] = first;
    root[find(at(i + 2))] = first;
  }
  const boxes = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(at(i));
    if (!boxes.has(r)) boxes.set(r, { box: new T.Box3(), count: 0 });
    const entry = boxes.get(r);
    entry.count++;
    entry.box.expandByPoint(point.fromBufferAttribute(p, at(i)).applyMatrix4(transform));
  }
  return { boxes, find };
}

// A single painted primitive on the Chiron contains two separate front
// luggage-lid shells. The rear engine covers are in the textured primitive.
export function rigChironPanels(scene) {
  scene.updateMatrixWorld(true);
  const candidates = [];
  scene.traverse((m) => {
    if (m.isMesh && /Paint_Material|Textured2_Geo_lodA/.test(m.name)) candidates.push(m);
  });
  for (const m of candidates) {
    const front = m.name.includes('Paint_Material');
    const { boxes, find } = shells(m.geometry, m.matrixWorld);
    const lids = new Set();
    for (const [id, { box: b }] of boxes) {
      const s = b.getSize(new V()),
        p = b.getCenter(new V());
      if (
        front
          ? b.min.z > 1.1 && b.max.z > 2.16 && s.x > 0.6 && Math.abs(p.x) < 0.4
          : b.min.z > -1.25 && b.max.z < -0.55 && b.min.y > 0.8 && Math.abs(p.x) < 0.26 && s.z > 0.5
      )
        lids.add(id);
    }
    if (!lids.size) continue;
    const group = new T.Group();
    group.name = front ? 'boot' : 'hood';
    group.userData.joint = { id: group.name, axis: 'x', angle: front ? -1 : 1 };
    group.position.set(0, front ? 0.818 : 0.9, front ? 1.119 : -0.575);
    group.updateMatrixWorld();
    for (const [lid, part] of partition(m, (_, i) => lids.has(find(i)))) {
      if (!lid) {
        m.geometry = part.geometry;
        continue;
      }
      part.matrixAutoUpdate = false;
      part.matrix.copy(group.matrixWorld).invert().multiply(m.matrixWorld);
      group.add(part);
    }
    scene.attach(group);
  }
}
function partition(mesh, key) {
  const geo = mesh.geometry,
    p = geo.attributes.position;
  const at = (i) => (geo.index ? geo.index.getX(i) : i);
  const parts = new Map(),
    a = new V(),
    b = new V(),
    c = new V();
  for (let i = 0; i < (geo.index?.count ?? p.count); i += 3) {
    const x = at(i),
      y = at(i + 1),
      z = at(i + 2);
    a.fromBufferAttribute(p, x);
    b.fromBufferAttribute(p, y);
    c.fromBufferAttribute(p, z);
    const id = key(
      a
        .add(b)
        .add(c)
        .multiplyScalar(1 / 3),
      x,
    );
    if (!parts.has(id)) parts.set(id, []);
    parts.get(id).push(x, y, z);
  }
  return [...parts].map(([id, indices]) => {
    const g = new T.BufferGeometry();
    for (const [k, v] of Object.entries(geo.attributes)) g.setAttribute(k, v);
    g.setIndex(indices);
    const m = new T.Mesh(g, mesh.material);
    m.name = mesh.name;
    return [id, m];
  });
}
function indexedBox(m) {
  const b = new T.Box3(),
    point = new V(),
    g = m.geometry;
  for (const i of g.index.array) b.expandByPoint(point.fromBufferAttribute(g.attributes.position, i));
  return b;
}
function hinge(group, mesh, id, center, axis, angle) {
  const pivot = new T.Group();
  pivot.position.copy(center);
  pivot.name = id;
  pivot.userData.joint = { id, axis, angle };
  mesh.position.sub(center);
  pivot.add(mesh);
  group.add(pivot);
}
export function buildImport(scene, kind) {
  const root = new T.Group(),
    bus = kind === 'bus',
    heli = kind === 'heli';
  scene.rotation.y = models[kind][2];
  const scale = bus ? 1 : kind === 'van' ? 0.82189167 : heli ? 3.6 : 0.894483;
  scene.scale.setScalar(scale);
  scene.updateMatrixWorld(true);
  const shadow = scene.getObjectByName('ShadowPlane');
  shadow?.removeFromParent();
  const bb = new T.Box3().setFromObject(scene, true);
  const offset = bb.getCenter(new V()).setY(bb.min.y);
  if (heli) offset.set(0, bb.min.y, 0);

  scene.position.sub(offset);
  root.add(scene);
  root.updateMatrixWorld(true);
  const meshes = [],
    rigs = [];
  scene.traverse((m) => {
    if (m.isMesh) meshes.push(m);
  });
  for (const m of meshes) {
    // Scania has separate front and tandem rear tyre primitives. The rear
    // engine cover is welded into a paint mesh, unlike its luggage hatches.
    const engine = bus && m.name === 'Object_176';
    const luggage = bus && m.parent.name.startsWith('Middledoor_Side_Hatch');
    const bayPanels = bus && ['Object_250','Object_251','Object_213'].includes(m.name);
    const columnMesh = bus && m.material.name === 'SteeringWheel';
    const wheel = /^(Front_wheel|Back_wheels|Wheels?)$/i.test(m.material.name);
    const doors = /^Back_door_[12]_/.test(m.name);
    const hood = kind === 'van' && /Body_exterior_1/.test(m.material.name);
    const steering = kind === 'van' && m.material.name === 'Interior';
    const bars = kind === 'bike' && /props/i.test(m.material.name);
    if (!engine && !luggage && !bayPanels && !columnMesh && !wheel && !doors && !hood && !heli && !steering && !bars) continue;
    m.geometry = m.geometry.clone().applyMatrix4(m.matrixWorld);
    m.removeFromParent();
    const grouped = engine || heli || steering || bars ? shells(m.geometry, new T.Matrix4()) : null;
    const parts = partition(m, ({ x, y, z }, i) => {
      if (luggage) return z<0?'aft-bay':'luggage';
      if (bayPanels && z > -1.661 && z < 3.5) {
        if (x>0) return 'left-bay';
        if (m.name==='Object_213' && (z<-.225 || z>.625)) return z<0?'aft-bay':'luggage';
      }
      if (columnMesh) return 'steering';
      if (grouped) {
        const { min, max } = grouped.boxes.get(grouped.find(i)).box;
        if (engine && min.z < -7.41 && max.y < 1.91 && min.x < -1 && max.x > 1) return 'engine';
        if (heli && min.z > -3.5 && max.y > 2.79 && min.y > 2.48) return 'rotor';
        if (heli && min.z < -4.35 && min.x > 0.3 && max.x < 0.44) return 'tail';
        // MH-6 controls are separate shells in the same textured primitive.
        if (heli && min.x > 0.25 && max.x < 0.34 && min.z > 1.49 && max.z < 1.84 && max.y > 1.2)
          return 'cyclic';
        if (heli && min.x > 0.6 && max.x < 0.67 && min.y > 1.14 && max.z < 1.62 && max.y > 1.5)
          return 'collective';
        if (heli && !m.material.transparent && (min.z < -1.2 || min.y < 0.15)) return 'airframe';
        if (steering && min.y > 1.28 && max.z < 1.65 && min.z < 1.445 && min.x > 0.3) return 'steering';
        if (bars && min.y > 1 && min.z > 0.18 && max.z < 0.4) return 'bars';
      }
      if (wheel) return (z > 0 ? 'F' : bus && z < -3.16 ? 'T' : 'R') + (kind === 'bike' ? '' : x > 0 ? 'L' : 'R');
      if (doors) return x > 0 ? 'left' : 'right';
      if (hood && z > 2.13 && z < 2.935 && Math.abs(x) < 0.76 && y > 1.02) return 'hood';

      return 'body';
    });
    for (const [id, part] of parts) {
      if (heli) part.userData.paintZone = id;
      if (id === 'luggage' || id === 'aft-bay') hinge(root, part, 'boot', new V(-1.268,1.548,0), 'z', -1.43);
      else if (id === 'left-bay') hinge(root, part, 'boot', new V(1.269,1.548,0), 'z', 1.43);
      else if (id === 'engine') hinge(root, part, 'hood', new V(0,1.898,-7.31), 'x', 1.32);
      else if (id === 'cyclic') hinge(root, part, id, new V(0.29, 0.96, 1.57), 'x', 1);
      else if (id === 'collective') hinge(root, part, id, new V(0.637, 1.15, 1.32), 'x', 1);
      else if (wheel) {
        const box = indexedBox(part),
          center = box.getCenter(new V());
        const pivot = new T.Group(),
          spinner = new T.Group();
        pivot.position.copy(center);
        pivot.userData.wheelPivot = { front: id.startsWith('F'), radius: box.getSize(new V()).y / 2 };
        spinner.userData.wheelSpinner = true;
        part.position.sub(center);
        spinner.add(part);
        pivot.add(spinner);
        root.add(pivot);
        rigs.push({ pivot, spinner, center, front: id.startsWith('F'), axle: 'x', meshes: [part] });
      } else if (id === 'rotor') hinge(root, part, id, new V(-0.1, 2.94, 0.61), 'y', 1);
      else if (id === 'tail') hinge(root, part, id, new V(0.366, 2.28, -4.46), 'x', 4);
      else if (id === 'bars') hinge(root, part, id, new V(0, 1.08, 0.33), 'y', 1);
      else if (id === 'steering') {
        const column = new T.Group(),
          pivot = new T.Group();
        if (bus) column.position.set(.638, 1.76, 6.578);
        else column.position.set(0.516, 1.424, 1.503);
        column.rotation.x = bus ? 1.094 : 0.77;
        pivot.name = 'steering';
        column.add(pivot);
        root.add(column);
        column.updateMatrixWorld();
        part.applyMatrix4(column.matrixWorld.clone().invert());
        pivot.add(part);
      } else if (id === 'hood') hinge(root, part, id, new V(0, 1.48, 2.13), 'x', -1.05);
      else if (doors)
        hinge(
          root,
          part,
          'boot',
          new V(id === 'left' ? 0.89 : -0.89, 0, -2.74),
          'y',
          id === 'left' ? -1.75 : 1.75,
        );
      else root.add(part);
    }
  }
  const [w, h, d] = bus
    ? [1.27, 3.844, 7.427]
    : heli
      ? [1.15, 2.75, 2.45]
      : kind === 'bike'
        ? [0.32, 1.33, 1.075]
        : [1.09, 2.26, 3];
  const bodyBox = { min: new V(-w, 0, -d), max: new V(w, h, d) };
  Object.assign(root.userData, {
    bodyBox,
    colBoxes: [bodyBox],
    half: { x: w, z: d },
    yawOffset: Math.PI,
    nose: 1,
  });
  Object.defineProperty(root.userData, 'wheels', { value: rigs });
  return root;
}
export function cloneVehicle(base) {
  const copy = base.clone(true);
  const nodes = new Map();
  copy.traverse((n) => {
    if (n.isBone) nodes.set(n.name, n);
  });
  copy.traverse((n) => {
    if (!n.isSkinnedMesh) return;
    const s = n.skeleton.clone();
    s.bones = s.bones.map((b) => nodes.get(b.name));
    n.bind(s, n.bindMatrix.clone());
  });
  return copy;
}
export function cabin(kind) {
  const seats = [];
  function add(id, x, y, z, floor, forward = 1, offset = 0.43) {
    const side = Math.sign(x) || 1,
      doorZ = kind === 'bus' ? 6.4 : z;
    const width = kind === 'bike' ? 0.95 : kind === 'bus' ? 1.87 : 1.77;
    const entry = new V((kind === 'bus' ? (id==='driver' ? 1 : -1) : side) * width, 0, doorZ);
    seats.push({
      id,
      role: id === 'driver' ? 'driver' : 'passenger',
      row: 'front',
      floorSource: 'measured',
      anchors: {
        occupant: new V(x, y, z),
        seatFacing: new V(0, 0, forward),
        floor: new V(x, floor, z + forward * offset),
        entry,
        exit: entry.clone(),
      },
    });
  }
  if (kind === 'bus') {
    add('driver', .638, 1.526, 6.069, .956);
    // Cushion backs measured from the Scania LOD0 pair meshes. There is
    // no right-hand pair across the centre stairwell. All seats face +Z.
    const left = [4.617,3.88,3.146,2.409,1.624,.887,.177,-.56,-1.294,-2.065,-2.816,-3.554,-4.288,-5.059,-5.81,-6.426];
    const right = [4.805,4.068,3.334,2.597,1.812,1.075,-1.623,-2.357,-3.094,-3.879,-4.639,-5.39,-6.228];
    for (const [bank, sign, rows] of [['left',1,left], ['right',-1,right]]) {
      rows.forEach((back, row) => {
        for (const [x, place] of [[.445,'aisle'],[.91,'window']]) {
          const name = row===0 && sign===1 && place==='aisle' ? 'front-passenger' : bank+'-'+(row+1)+'-'+place;
          add(name, sign*x, 2.104, back+.33, 1.624, 1, .35);
          seats.at(-1).aisleOnly = row !== 0;
        }
      });
    }
    for (let i=-2; i<=2; i++) {
      add('rear-'+(i+3), i*.45, 2.135, -6.866, 1.624, 1, .35);
      seats.at(-1).aisleOnly = true;
    }
  } else if (kind === 'bike') add('driver', 0, 0.9, -0.18, 0.31, 1, 0.2);
  else if (kind === 'heli') {
    add('driver', 0.35, 1.45, 1.29, 1.02);
    add('front-passenger', -0.35, 1.45, 1.29, 1.02);
  } else {
    add('driver', 0.54, 1.16, 1.105, 0.61);
    add('front-passenger', -0.54, 1.16, 1.105, 0.61);
  }
  return { seats, driverSeat: seats[0], ...seats[0].anchors, seatFacingForward: new V(0, 0, 1) };
}
export function fitImport(v, model) {
  const bike = v.kind === 'bike',
    bus = v.kind === 'bus',
    heli = v.kind === 'heli';
  const hip = v.interactionAnchors.occupant;
  v.fit = {
    model,
    wheel: bus
      ? new V(.638, 1.76, 6.578)
      : bike
        ? new V(0, 1.067, 0.276)
        : heli
          ? new V(0.35, 1.72, 1.75)
          : new V(0.54, 1.38, 1.56),
    radius: bike ? 0.235 : bus ? 0.215 : 0.175,
  };
  Object.assign(v.baseInteriorCamera, {
    height: hip.y + 0.59,
    side: hip.x,
    forward: hip.z + (bus ? .012 : .09),
    lookPitch: bus ? -16 : bike || heli ? -12 : -8,
    fov: 86,
  });
  const pivot = model.getObjectByName(bike ? 'bars' : 'steering');
  if (pivot) {
    v.steeringWheel = {
      pivot,
      axis: bike ? 'y' : 'z',
      response: 14,
      angle: 0,
      sign: bike ? -1 : 1,
      rest: pivot.quaternion.clone(),
      maxAngleRad: bike ? 0.235 : bus ? 0.38 : 0.68,
    };
    if (!bike && !bus) {
      v.fit.column = pivot.parent;
      v.fit.radius = 0.186;
      v.fit.wheel.copy(pivot.parent.position);
    }
  }
  if (heli) {
    v.flight = {
      cyclic: model.getObjectByName('cyclic'),
      collective: model.getObjectByName('collective'),
      pitch: 0,
      bank: 0,
      altitude: 0,
    };
    if (!v.flight.cyclic || !v.flight.collective) throw Error('Missing MH-6 control pivots');
  }
  v.joints = [];
  model.traverse((m) => {
    if (m.userData.joint) v.joints.push(m);
  });
}
export function togglePanel(v, key) {
  if (!v || Math.abs(v.speed) > 0.25) return false;
  const parts = v.joints?.filter((m) => m.userData.joint.id === key);
  if (!parts?.length) return false;
  for (const m of parts) {
    const { axis, angle } = m.userData.joint;
    m.rotation[axis] = m.rotation[axis] ? 0 : angle;
  }
  v.syncPanels?.();
  return true;
}

export function advanceRotors(v, dt, running) {
  v.rotorSpeed = T.MathUtils.damp(v.rotorSpeed || 0, running ? 32 : 0, running ? 3 : 1.65, dt);
  if (v.rotorSpeed < 0.01) v.rotorSpeed = 0;
  if (!running && v.rotorSpeed<=5) v.flight.rotorCollider?.setEnabled(false);
  for (const joint of v.joints) {
    const { id, axis, angle } = joint.userData.joint;
    if (id === 'rotor' || id === 'tail')
      joint.rotation[axis] = (joint.rotation[axis] + dt * v.rotorSpeed * angle) % (Math.PI * 2);
  }
}

export function fly(v, dt, input, world) {
  const step = Math.min(0.05, dt);
  const lift = Number(!!input.sprint) - Number(!!input.crouch);
  const origin=v.pos.clone(), oldYaw=v.yaw;
  const ground = world.groundHeightAt(v.pos.x, v.pos.z, v.pos.y + 0.45);
  const f = v.flight;
  advanceRotors(v, step, true);
  // Tilting the cyclic and raising the collective also moves the pilot's
  // grip targets. Keep these controls responsive while the rotors spool.
  const damp = (from, to, rate = 8) => T.MathUtils.damp(from, to, rate, step);
  f.cyclic.rotation.x = damp(f.cyclic.rotation.x, (input.forward || 0) * 0.067);
  f.cyclic.rotation.z = damp(f.cyclic.rotation.z, (input.right || 0) * 0.11);
  f.collective.rotation.x = damp(f.collective.rotation.x, lift > 0 ? -0.17 : lift < 0 ? 0.022 : 0);
  v.climbSpeed = damp(v.climbSpeed || 0, v.rotorSpeed > 22 ? lift * 5 : 0, 4);
  v.pos.y = Math.max(ground, Math.min(120, v.pos.y + step * v.climbSpeed));
  f.altitude = Math.max(0, v.pos.y - ground);
  const flying = f.altitude > 0.06;
  if (!flying && v.climbSpeed < 0) v.climbSpeed = 0;
  const cruise = v.physicsProfile.maxSpeed * (0.3 + (0.7 * (v.integrity ?? 100)) / 100);
  v.speed = damp(v.speed, flying ? (input.forward || 0) * cruise : 0, flying ? 1.4 : 10);
  if (!flying && Math.abs(v.speed) < 0.01) v.speed = 0;
  f.bank = damp(f.bank, flying ? (input.right || 0) * 0.15 : 0, 5);
  f.pitch = damp(f.pitch, flying ? v.speed * 0.006 : 0, 6);
  if (flying) v.yaw -= f.bank * step * 10;
  const next = v.pos.clone().addScaledVector(new V(-Math.sin(v.yaw), 0, -Math.cos(v.yaw)), v.speed * step);
  const orientation = new T.Quaternion().setFromEuler(new T.Euler(f.pitch, v.yaw+Math.PI, f.bank,'YXZ'));
  if (f.resolve) {
    const fraction=f.resolve(origin,v.root.quaternion,next,orientation,step);
    if (fraction<1) {
      v.speed=v.climbSpeed=0;
      v.yaw=T.MathUtils.lerp(oldYaw,v.yaw,fraction);
      const euler=new T.Euler().setFromQuaternion(orientation,'YXZ');
      f.bank=euler.z;
      f.pitch=euler.x;
    }
  } else if (world.isCapsuleClearAt?.(next,1.1,2.8)===false) {
    next.copy(origin);
    v.speed=v.climbSpeed=0;
  }
  v.pos.copy(next);
  f.altitude=Math.max(0,next.y-ground);
  v.root.position.copy(next);
  v.root.quaternion.copy(orientation);
}
