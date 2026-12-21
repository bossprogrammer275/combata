import * as T from 'three';
import { fitGrip, controlPalm } from './control-grips.js';
import { mergeGeometries } from './utils/BufferGeometryUtils.js';

// Bake rigid subassemblies once per asset, before spawning any instances.
// Keep each spinner, steering pivot, glass layer and named panel independent.
export function batchWheelParts(model) {
  model.updateWorldMatrix(true, true);
  const groups = new Map();
  model.traverse((m) => {
    if (
      !m.isMesh ||
      m.isSkinnedMesh ||
      m.children.length ||
      !m.material?.isMaterial ||
      m.geometry.morphAttributes.position ||
      m.matrixWorld.determinant() <= 0
    )
      return;
    const parent = m.parent.userData.wheelSpinner
      ? m.parent
      : /calliper|caliper/i.test(m.material.name)
        ? model
        : null;
    if (!parent) return;
    const key = [parent.id, m.material.id, !!m.geometry.index, ...Object.keys(m.geometry.attributes)].join(
      '/',
    );
    if (!groups.has(key)) groups.set(key, { parent, items: [] });
    groups.get(key).items.push(m);
  });
  for (const { parent, items } of groups.values()) {
    if (items.length < 4) continue;
    const inverse = parent.matrixWorld.clone().invert();
    const merged = mergeGeometries(
      items.map((m) =>
        m.geometry.clone().applyMatrix4(new T.Matrix4().multiplyMatrices(inverse, m.matrixWorld)),
      ),
    );
    if (!merged) continue;
    const batch = new T.Mesh(merged, items[0].material);
    batch.name = items[0].name;
    batch.castShadow = items[0].castShadow;
    batch.receiveShadow = items[0].receiveShadow;
    for (const m of items) m.removeFromParent();
    parent.add(batch);
  }
}

// Dimensions measured in the fitted frame (+Z forward, +X driver side).
// Reference half-width, roof, half-length, pelvis xyz, hinge, rear edge,
// sill, window frame and skin offset. Imported reviewed seats take priority.
const measurements = {
  bugatti: [1.093, 1.192, 2.3235, 0.375, 0.34, -0.015, 0.85, -0.34, 0.26, 1.05, 0.93],
  lambo: [1.105, 1.129, 2.35, 0.425, 0.305, 0.02, 0.89, -0.36, 0.27, 1.035, 0.93],
  cybertruck: [1.092, 1.872, 2.85, 0.43, 0.84, 0.54, 1.34, 0.23, 0.46, 1.74, 0.96],
  escalade: [1.199, 1.981, 2.812, 0.46, 0.9, 0.43, 1.2, 0.09, 0.53, 1.81, 1.0],
};
const vec = (x, y, z) => new T.Vector3(x, y, z);
const ease = (x, a, b) => T.MathUtils.smoothstep(x, a, b);

// Sample both shoe positions once in the fitted vehicle frame. Reject
// steep trim, underbody faces and seat cushions above the footwell.
function fitFloor(v, seat) {
  const { occupant: hip, floor } = seat.anchors;
  if (floor && floor.y < hip.y && floor.z > hip.z) {
    seat.floorSource = 'reviewed';
    return floor;
  }
  const low = hip.y < 0.55;
  const point = hip.clone();
  point.z += low ? 0.59 : seat.row === 'front' ? 0.46 : 0.39;
  const down = vec(0, -1, 0).transformDirection(v.root.matrixWorld);
  const levels = [];
  for (const side of [-1, 1]) {
    const start = point.clone().add(vec(side * 0.115, -0.085, 0));
    const ray = new T.Raycaster(v.root.localToWorld(start), down, 0, 0.49);
    for (const hit of ray.intersectObject(v.fit.model, true)) {
      const y = v.root.worldToLocal(hit.point).y;
      if (!hit.face || y < 0.075) continue;
      const normal = hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(hit.object.matrixWorld));
      if (normal.dot(down) > -0.82) continue;
      levels.push(y);
      break;
    }
  }
  if (levels.length === 2 && Math.abs(levels[0] - levels[1]) < 0.055) {
    seat.floorSource = 'geometry';
    point.y = Math.max(...levels);
  } else {
    seat.floorSource = 'estimated';
    point.y = Math.max(0.08, Math.min(v.fit.sill - 0.055, hip.y - (low ? 0.16 : 0.38)));
  }
  return point;
}

export function fitCabin(v, model) {
  const [width, roof, length, x, y, z, hinge, rear, sill, top, skin] =
    measurements[v.kind] || measurements.escalade;
  const sx = v.half.x / width,
    sy = (v.bodyBox.max.y - v.bodyBox.min.y) / roof,
    sz = v.half.z / length;
  const fit = (v.fit = {
    model,
    hinge: hinge * sz,
    rear: rear * sz,
    sill: sill * sy,
    top: top * sy,
    skin: skin * sx,
  });
  const rearDoor =
    v.kind === 'cybertruck'
      ? { ...fit, hinge: 0.21 * sz, rear: -0.83 * sz, top: 1.59 * sy }
      : { ...fit, hinge: 0.06 * sz, rear: -0.81 * sz };
  for (const seat of v.interactionAnchors.seats) {
    const a = seat.anchors;
    seat.door = fit;
    if (seat.estimated && seat.row !== 'front') {
      seat.door = rearDoor;
      const lateral = seat.id.endsWith('center') ? 0 : seat.id.endsWith('left') ? 1 : -1;
      const rearZ = seat.row === 'third' ? -1.38 : v.kind === 'cybertruck' ? -0.5 : -0.52;
      a.occupant.set(lateral * x * sx, (y - 0.04) * sy, rearZ * sz);
      a.entry.set((lateral || 1) * (v.half.x + 0.51), 0, -0.55 * sz);
      a.exit.set((lateral || 1) * (v.half.x + 0.84), 0, -0.58 * sz);
    }
    if (seat.estimated && seat.row === 'front') {
      const side = seat.role === 'driver' ? 1 : -1;
      a.occupant.set(side * x * sx, y * sy, z * sz);
      a.entry.set(side * (v.half.x + 0.51), 0, a.occupant.z - 0.22);
      a.exit.set(side * (v.half.x + 0.84), 0, a.occupant.z - 0.24);
    }
    a.floor = fitFloor(v, seat);
  }
  const seat = v.interactionAnchors.driverSeat?.anchors;
  if (!seat) return;
  for (const k of ['entry', 'exit', 'occupant']) v.interactionAnchors[k] = seat[k].clone();
  const hip = seat.occupant;
  rigControls(v, hip);
  Object.assign(v.baseInteriorCamera, {
    side: hip.x,
    height: Math.min(fit.top - 0.08, hip.y + (v.kind === 'cybertruck' ? 0.49 : 0.58)),
    forward: hip.z + 0.084,
    lookPitch: -9,
    fov: 88,
  });
}

// Cut the actual shell at the calibrated seams. The body and swinging piece
// share vertex buffers. Clipping and extra materials exist only while open.
function openPanel(v, side) {
  const { model, skin, hinge, rear, sill, top } = v.activeSeat.door || v.fit;
  const pivot = new T.Group();
  pivot.position.set(side * skin, 0, hinge);
  v.root.add(pivot);
  v.root.updateWorldMatrix(true, true);
  const inverse = v.root.matrixWorld.clone().invert();
  const cut = [
    new T.Plane(vec(side, 0, 0), -skin + 0.275),
    new T.Plane(vec(0, 1, 0), -sill),
    new T.Plane(vec(0, -1, 0), top),
    new T.Plane(vec(0, 0, 1), -rear),
    new T.Plane(vec(0, 0, -1), hinge),
  ];
  const body = cut.map((p) => p.clone()),
    panel = cut.map((p) => p.clone());
  const saved = [],
    materials = new Map();
  const copy = (base, moving) => {
    const key = base.id * 2 + Number(moving);
    if (!materials.has(key)) {
      const m = base.clone();
      m.onBeforeCompile = base.onBeforeCompile;
      m.customProgramCacheKey = base.customProgramCacheKey.bind(base);
      m.clippingPlanes = moving ? panel : body;
      m.clipIntersection = !moving;
      m.clipShadows = true;
      if (moving) m.side = T.DoubleSide;
      materials.set(key, m);
    }
    return materials.get(key);
  };
  model.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.material.isMaterial || mesh.parent.userData.wheelSpinner) return;
    const transform = inverse.clone().multiply(mesh.matrixWorld);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox.clone().applyMatrix4(transform);
    if (
      cut.some(
        (p) =>
          p.distanceToPoint(box.getCenter(new T.Vector3())) +
            Math.abs(box.getSize(new T.Vector3()).dot(p.normal)) * 0.5 <
          0,
      )
    )
      return;
    saved.push([mesh, mesh.material]);
    const moving = new T.Mesh(mesh.geometry, copy(mesh.material, true));
    moving.matrixAutoUpdate = false;
    moving.matrix.makeTranslation(-side * skin, 0, -hinge).multiply(transform);
    pivot.add(moving);
    mesh.material = copy(mesh.material, false);
  });
  return {
    set(amount) {
      pivot.rotation.y = -side * amount * 1.08;
      pivot.updateWorldMatrix(true, false);
      const matrix = pivot.matrixWorld
        .clone()
        .multiply(new T.Matrix4().makeTranslation(-side * skin, 0, -hinge));
      cut.forEach((plane, i) => {
        body[i].copy(plane).negate().applyMatrix4(v.root.matrixWorld);
        panel[i].copy(plane).applyMatrix4(matrix);
      });
    },
    close() {
      pivot.removeFromParent();
      for (const [mesh, material] of saved) mesh.material = material;
      materials.forEach((m) => m.dispose());
    },
  };
}

export function releasePanel(state) {
  state?.panel?.close();
  if (state) state.panel = null;
}

export function sampleCabin(v, player, state, progress, audio) {
  const c = player.char,
    rig = c?.interactionRuntime?.rig;
  if (!rig || !v.fit) return;
  const hip = v.activeSeat.anchors.occupant,
    side = Math.sign(v.activeSeat.anchors.entry.x) || 1;
  const door = v.activeSeat.door || v.fit;
  const t = state ? 1 - progress : 1;
  const open = ease(t, 0.05, 0.31) * (1 - ease(t, 0.73, 0.99));
  if (state && open > 0) {
    if (!state.panel) {
      state.panel = openPanel(v, side);
      audio?.door?.(false);
    }
    state.panel.set(open);
  } else if (state?.panel) {
    releasePanel(state);
    audio?.door?.(true);
  }
  const seated = v.activeSeat.role === 'driver' ? 'vehicle_driver_idle' : 'sit_idle';
  // Capture flat shoe orientations once from this character's idle take.
  if (!c.flatShoes) {
    c.sampleSeat(null, 0, 'idle', 1);
    c.root.updateWorldMatrix(true, true);
    const inverse = c.root.getWorldQuaternion(new T.Quaternion()).invert();
    c.flatShoes = {};
    for (const foot of ['LeftFoot', 'RightFoot'])
      c.flatShoes[foot] = inverse.clone().multiply(rig.quat(foot));
  }
  const blend = ease(t, 0.62, 0.88);
  c.sampleSeat(
    'exit_vehicle',
    0.05 + 0.74 * (1 - t),
    seated,
    blend,
    seated === 'sit_idle' ? v.seatedTime || 0 : 0,
  );
  const anchor = hip.clone();
  const reverse=v.activeSeat.anchors.seatFacing?.z<0;
  const rotation = new T.Quaternion().setFromAxisAngle(vec(0,1,0),reverse?Math.PI:0);
  if (state) {
    const outside = v.root.worldToLocal(state.target.clone());
    const slide = ease(t, 0.32, 0.66);
    anchor.lerpVectors(outside, hip, slide);
    anchor.y =
      T.MathUtils.lerp(outside.y + 0.94, hip.y, ease(t, 0.32, 0.55)) - 0.032 * Math.sin(Math.PI * slide);
    if (v.activeSeat.row === 'third') anchor.z = T.MathUtils.lerp(outside.z, hip.z, ease(t, 0.53, 0.84));
    anchor.z += 0.12 * Math.sin(Math.PI * slide);
    rotation.copy(v.root.getWorldQuaternion(new T.Quaternion()));
    v.root.localToWorld(anchor);
  }
  const mirror = !!state && side < 0 && blend < 1;
  c.model.scale.x = Math.abs(c.model.scale.x) * (mirror ? -1 : 1);
  c.root.quaternion.copy(rotation);
  c.root.position.copy(anchor);
  c.root.updateWorldMatrix(true, true);
  const worldHip = rig.pos('Hips');
  c.root.parent.worldToLocal(worldHip);
  c.root.position.add(anchor.sub(worldHip));
  c.root.updateWorldMatrix(true, true);
  const bike=v.kind==='bike';
  if (v.activeSeat.role === 'driver') {
    // Follow the rising hand with the shoulders without moving the hips.
    const wheel = v.steeringWheel;
    const steering = wheel?.maxAngleRad ? wheel.angle / wheel.maxAngleRad : 0;
    const turn = Math.abs(steering);
    const lean = v.kind === 'bugatti' ? -.16 + .31 * turn * turn : v.kind === 'van' ? -.12 : v.kind === 'bus' ? .2 : -.20;
    rig.bone('Spine').rotateX(bike ? .43 : v.flight ? .41 : lean);
    if (v.kind === 'bugatti' || v.kind === 'van' || v.kind === 'bus')
      rig.bone('Spine').rotateY((v.kind === 'van' ? -.32 : -.16) * steering);
    rig.bone('Spine').updateMatrixWorld(true);
  }
  const facing=reverse?-1:1;
  const ankle = sign => v.activeSeat.anchors.floor.clone().add(vec(sign * facing * (bike?.202:.115), 0.0892, 0));
  // Each foot crosses the sill separately. Raise the trailing shoe before
  // drawing the knee into the cabin, in reverse order on the way out.
  if (state) {
    const outside = v.root.worldToLocal(state.target.clone());
    for (const sign of [-1, 1]) {
      const name = (mirror ? -sign : sign) > 0 ? 'LeftFoot' : 'RightFoot';
      const lead = sign !== side;
      const step = lead ? ease(t, 0.29, 0.54) : ease(t, 0.46, 0.72);
      const target = outside
        .clone()
        .add(vec(-side * 0.1, 0.115, -sign * side * 0.14))
        .lerp(ankle(sign), step);
      target.y += Math.sin(Math.PI * step) * (v.fit.sill * 0.65 + 0.07);
      const pole = target.clone().add(vec(0, 0.42, 0.6));
      const weight = ease(t, 0.18, 0.33) * (1 - ease(t, 0.72, 0.88));
      if (weight) rig.ik(name, v.root.localToWorld(target), { pole: v.root.localToWorld(pole), weight });
    }
    const grip = ease(t, 0.015, 0.1) * (1 - ease(t, 0.26, 0.36));
    if (grip) {
      const handle = vec(side * 0.01, hip.y + 0.31, door.rear - door.hinge + 0.19)
        .applyAxisAngle(vec(0, 1, 0), -side * open * 1.08)
        .add(vec(side * door.skin, 0, door.hinge));
      rig.ikPalm('Left', v.root.localToWorld(handle), { weight: grip });
    }
  }
  if (blend > 0) {
    for (const sign of [-1, 1]) {
      const hand = sign > 0 ? 'Left' : 'Right';
      const foot = hand + 'Foot';
      const knee = hip.clone().add(vec(sign * facing * (bike?.39:.15), 0.36, .51*facing));
      rig.ik(foot, v.root.localToWorld(ankle(sign)), { pole: v.root.localToWorld(knee), weight: blend });
      const flat = v.root.getWorldQuaternion(new T.Quaternion()).multiply(rotation).multiply(c.flatShoes[foot]);
      rig.setWorldQuaternion(foot, flat, blend);
      if (v.activeSeat.role === 'driver') {
        const pole = hip.clone().add(vec(sign * 0.7, 0.08, 0.06));
        v.root.localToWorld(pole);
        if (fitGrip(v, rig, sign, pole, blend)) continue;
        const contact = gripPoint(v, sign);
        // Rotate the grip with the column. Solve the wrist once using the
        // rotated palm offset so the fingers travel around the rim too.
        const bone = hand + 'Hand';
        const axis = vec(0, 0, 1).transformDirection((v.fit.column || v.root).matrixWorld);
        const twist = new T.Quaternion().setFromAxisAngle(axis, (v.steeringWheel?.angle || 0) * 0.77);
        const orientation = rig.quat(bone).premultiply(twist);
        const offset = rig.palm(hand).sub(rig.pos(bone)).applyQuaternion(twist);
        const wrist = contact.clone().sub(offset);
        rig.ik(bone, wrist, { pole, weight: blend });
        rig.setWorldQuaternion(bone, orientation, blend);
        if (blend === 1 && rig.palm(hand).distanceToSquared(contact) > 0.000025)
          rig.ikPalm(hand, contact, { pole });
      } else {
        // Follow the passenger's own thigh even when the clip moves, with
        // forearms down and elbows outside the seat. No wheel reference.
        const thigh = rig.pos(hand + 'UpLeg').lerp(rig.pos(hand + 'Leg'), 0.62);
        const rest = v.root.worldToLocal(thigh);
        rest.y += 0.103;
        const pole = hip.clone().add(vec(sign * 0.3, 0.08, -0.05));
        rig.ikPalm(hand, v.root.localToWorld(rest), { weight: blend, pole: v.root.localToWorld(pole) });
      }
    }
  }
  rig.pos('Hips', player.pos);
}

// Targets live on the actual rim and therefore include column tilt, pivot
// rotation, suspension and chassis roll. Use the same transform as rendering.
export function gripPoint(v, sign) {
  const palm = controlPalm(v, sign);
  if (palm) return palm;
  const radius = v.fit.radius || 0.16;
  const local = vec(sign * radius * Math.cos(0.18), radius * Math.sin(0.18), -0.025);
  if (v.fit.column) return v.steeringWheel.pivot.localToWorld(local);
  local.applyAxisAngle(vec(0, 0, 1), v.steeringWheel?.angle || 0);
  return v.root.localToWorld(local.add(v.fit.wheel));
}

// The wheels in these assets were exported in the same primitive as the
// dashboard. Partition indices in the local column frame, sharing attributes.
const controls = {
  bugatti: [0, 0.41, 0.544, 0.156, 0.3],
  lambo: [0, 0.39, 0.57, 0.173, 0.29],
  escalade: [-0.035, 0.455, 0.341, 0.195, 0.55],
  cybertruck: [0, 0.247, 0.376, 0.16, 0.13],
};
function rigControls(v, hip) {
  const { model } = v.fit;
  const [dx, y, z, radius, tilt] = controls[v.kind] || controls.cybertruck;
  const center = (v.fit.wheel = hip.clone().add(vec(dx, y, z)));
  v.fit.radius = radius;
  if (v.steeringWheel) return;
  const column = new T.Group(),
    pivot = new T.Group();
  v.root.add(column);
  column.position.copy(center);
  column.rotation.x = tilt;
  column.add(pivot);
  v.fit.column = column;
  v.root.updateWorldMatrix(true, true);
  const inverse = column.matrixWorld.clone().invert();
  model.traverse((m) => {
    if (!m.isMesh || !m.material.isMaterial) return;
    if ((v.kind === 'cybertruck' && m.material.name === 'material_3') || /GlassSG/.test(m.material.name)) {
      m.material = m.material.clone();
      m.material.side = T.FrontSide;
      m.material.transparent = true;
      m.material.opacity = 0.32;
      m.material.depthWrite = false;
    }
    if (!/interior|BodySG|^material_1$/i.test(m.material.name) || m.parent.userData.wheelSpinner) return;
    const geo = m.geometry,
      position = geo.attributes.position;
    const transform = inverse.clone().multiply(m.matrixWorld);
    const points = new Uint8Array(position.count),
      point = new T.Vector3();
    for (let i = 0; i < points.length; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(transform);
      points[i] = Math.abs(point.z) < 0.075 && point.x ** 2 + point.y ** 2 < (radius + 0.036) ** 2;
    }
    const still = [],
      rotating = [],
      index = geo.index?.array;
    for (let i = 0; i < (index?.length || points.length); i += 3) {
      const a = index ? index[i] : i,
        b = index ? index[i + 1] : i + 1,
        c = index ? index[i + 2] : i + 2;
      (points[a] + points[b] + points[c] >= 2 ? rotating : still).push(a, b, c);
    }
    if (!rotating.length) return;
    function part(indices) {
      const g = new T.BufferGeometry();
      for (const key in geo.attributes) g.setAttribute(key, geo.attributes[key]);
      g.setIndex(indices);
      return g;
    }
    m.geometry = part(still);
    const wheel = new T.Mesh(part(rotating), m.material);
    wheel.matrixAutoUpdate = false;
    wheel.matrix.copy(transform);
    pivot.add(wheel);
  });
  // Telescope a distant wheel into the shared rig's reachable envelope.
  // The instrument panel remains in its original position.
  const travel = Math.max(0, z - (v.kind === 'escalade' ? 0.285 : v.kind === 'cybertruck' ? 0.345 : 0.37));
  column.position.z -= travel;
  if (travel > 0.01) {
    const shaft = new T.Mesh(
      new T.CylinderGeometry(0.036, 0.036, travel + 0.05, 16),
      new T.MeshStandardMaterial({ color: 0x222327, roughness: 0.72 }),
    );
    shaft.rotation.x = Math.PI / 2;
    shaft.position.z = travel * 0.5 + 0.064;
    column.add(shaft);
  }
  v.steeringWheel = { pivot, axis: 'z', maxAngleRad: 1.08, sign: 1, response: 11, angle: 0 };
  if (v.kind === 'bugatti') return;
  const leather = new T.MeshStandardMaterial({ color: 0x202127, roughness: 0.68 });
  const metal = new T.MeshStandardMaterial({ color: 0x9ca4ab, roughness: 0.31, metalness: 0.68 });
  const accent = new T.MeshBasicMaterial({ color: 0x8ad6ee });
  const box = (parent, mat, x, y, z, w, h, d) => {
    const mesh = new T.Mesh(new T.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const rim = new T.Mesh(new T.TorusGeometry(radius, 0.018, 12, 64), leather);
  pivot.add(rim);
  for (const sign of [-1, 1]) {
    box(pivot, metal, sign * 0.09, 0, -0.022, 0.095, 0.016, 0.025).rotation.z = sign * 0.12;
    box(pivot, leather, sign * 0.085, 0.014, -0.035, 0.052, 0.029, 0.016);
    for (let i = -1; i <= 1; i++)
      box(pivot, accent, sign * 0.085 + i * 0.012, 0.014, -0.044, 0.006, 0.003, 0.002);
  }
  box(pivot, accent, 0, radius, -0.001, 0.012, 0.04, 0.04);
  const dash = new T.Group();
  v.root.add(dash);
  dash.position.set(
    0,
    hip.y + (v.kind === 'lambo' ? 0.335 : 0.298),
    hip.z + (v.kind === 'lambo' ? 0.79 : 0.48),
  );
  box(dash, leather, 0, -0.05, 0, 1.55, 0.178, 0.068);
  box(dash, metal, 0, -0.095, -0.041, 1.55, 0.008, 0.008);
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 5; i++)
      box(dash, metal, sign * 0.685, -0.047 + 0.013 * i, -0.04, 0.122, 0.004, 0.014);
    box(dash, accent, sign * 0.39, -0.108, -0.04, 0.71, 0.003, 0.005);
  }
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d'),
    map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const lcd = new T.Mesh(
    new T.PlaneGeometry(0.36, 0.113),
    new T.MeshBasicMaterial({ map, toneMapped: false }),
  );
  lcd.position.set(hip.x, v.kind === 'cybertruck' ? 0.064 : 0.108, -0.047);
  lcd.rotation.y = Math.PI;
  dash.add(lcd);
  let previous = -1;
  v.refreshDash = () => {
    const speed = Math.round(Math.abs(v.speed) * 3.6);
    if (speed === previous) return;
    previous = speed;
    ctx.fillStyle = '#090e14';
    ctx.fillRect(0, 0, 512, 160);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f7ffff';
    ctx.font = '600 78px sans-serif';
    ctx.fillText(speed, 256, 96);
    ctx.font = 'bold 18px sans-serif';
    ctx.fillStyle = '#81daed';
    ctx.fillText('KM/H', 256, 126);
    ctx.fillText(v.speed < -0.1 ? 'R' : speed ? 'D' : 'P', 88, 87);
    ctx.fillText(v.kind === 'cybertruck' ? 'EV' : 'AUTO', 422, 87);
    for (let i = 0; i < 42; i++) {
      ctx.fillStyle = i > speed / 6 ? '#233944' : i > 33 ? '#ff5b37' : '#78e0ee';
      ctx.fillRect(26 + 11 * i, 142, 8, 7);
    }
    map.needsUpdate = true;
  };
  v.refreshDash();
}
