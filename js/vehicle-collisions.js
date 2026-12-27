import * as T from 'three';
import { damageBody, impact } from './impacts.js';

const V = T.Vector3;

// The supplied Little Bird's pivot is at skid height. Separate shapes leave
// the space below the tail boom and outside the cabin clear.
const hull = [
  [0,1.38,.67, .84,1.02,1.16],
  [0,1.31,2.08, .66,.76,.54],
  [0,.24,.74, .96,.17,1.53],
  [0,1.76,-1.16, .47,.54,.89],
  [0,2.05,-3.04, .21,.24,1.34],
  [.11,2.32,-4.46, .32,.73,.5],
];

export function installAircraft(physics, car, rapier, groups) {
  const parts=hull.map(([x,y,z,hx,hy,hz])=>{
    const center=new V(x,y,z), half=new V(hx,hy,hz);
    return { center, min:center.clone().sub(half), max:center.clone().add(half) };
  });
  const {pos,root}=car;
  const body=physics.createVehicleBody(pos.x,pos.y,pos.z,car.yaw+car.yawOffset,parts,{dynamic:false});
  body.setRotation(root.quaternion,true);
  body.vehicle=car;
  car.rapierBody=body;
  parts.forEach((p,i)=>p.collider=body.collider(i));
  const disc=new V(-.1,2.94,.61);
  const rotor=physics.world.createCollider(rapier.ColliderDesc.cylinder(.065,4.25)
    .setTranslation(...disc.toArray()).setDensity(0).setSolverGroups(groups),body);
  rotor.setEnabled(false);
  parts.push({center:disc,collider:rotor});
  car.flight.rotorCollider=rotor;
  car.flight.parts=parts;

  // Rapier kinematic bodies do not stop on contact by themselves. Sweep
  // each offset shape along its own path, including the rotating tail.
  car.flight.resolve=(origin,rotation,next,orientation,dt)=>{
    const world=physics.world;
    const spinning=car.rotorSpeed>5;
    if (rotor.isEnabled()!==spinning) rotor.setEnabled(spinning);
    let allowed=1, contact=null;
    const ignoreSensor=rapier.QueryFilterFlags.EXCLUDE_SENSORS;
    const span=Math.max(1,Math.ceil(rotation.angleTo(orientation)/.045));
    for(let i=0;i<span;i++){
      const from=i/span,to=(i+1)/span;
      const q0=rotation.clone().slerp(orientation,from), q1=rotation.clone().slerp(orientation,to);
      const start=origin.clone().lerp(next,from), end=origin.clone().lerp(next,to);
      for(const part of parts){
        if (!part.collider.isEnabled()) continue;
        const a=part.center.clone().applyQuaternion(q0).add(start);
        const b=part.center.clone().applyQuaternion(q1).add(end);
        const delta=b.clone().sub(a);
        const shape=part.collider.shape;
        const hit=world.castShape(a,q0,delta,shape,0,1,false,ignoreSensor,undefined,undefined,body);
        // Check the final orientation as well as the translational sweep.
        const obstacle=hit?.collider || world.intersectionWithShape(b,q1,shape,ignoreSensor,undefined,undefined,body);
        if (!obstacle) continue;
        const time=hit ? Math.max(0,hit.time_of_impact-.01/Math.max(.01,delta.length())) : 0;
        const fraction=(i+time)/span;
        if (fraction<allowed) {
          allowed=fraction;
          contact={obstacle,part,delta};
        }
      }
      if(contact) break;
    }
    if(contact) {
      const {obstacle,part,delta}=contact;
      const speed=delta.length()*span/Math.max(.001,dt);
      const other=obstacle.parent();
      if (speed>1.3 && !car.contactDelay) {
        const target=other?.prop || other?.vehicle;
        const result=impact(speed,car.mass,target?.mass || 1e7);
        damageBody(car,result.deltaA);
        if(target) damageBody(target,result.deltaB);
        if(other?.isDynamic()) other.applyImpulse(delta.normalize().multiplyScalar(result.impulse),true);
        car.contactDelay=.35;
      }
      car.flight.contact=part===parts.at(-1)?'rotor':'hull';
    } else car.flight.contact=null;
    car.contactDelay=Math.max(0,(car.contactDelay||0)-dt);
    next.lerp(origin,1-allowed);
    orientation.slerp(rotation,1-allowed);
    body.setNextKinematicTranslation(next);
    body.setNextKinematicRotation(orientation);
    return allowed;
  };
}

// Split primitives share position buffers with the rest of the car. Read
// only referenced vertices, otherwise a single door gets a whole-car box.
function panelBox(joint) {
  const box=new T.Box3(), point=new V();
  const inverse=joint.matrixWorld.clone().invert();
  joint.traverse(m=>{
    if (!m.isMesh) return;
    const frame=inverse.clone().multiply(m.matrixWorld);
    const {index,attributes:{position}}=m.geometry;
    for (let i=0;i<(index?.count??position.count);i++)
      box.expandByPoint(point.fromBufferAttribute(position,index?index.getX(i):i).applyMatrix4(frame));
  });
  return box;
}

export function installPanels(physics,car,rapier,groups) {
  const body=car.rapierBody;
  car.root.updateWorldMatrix(true,true);
  const inverse=car.root.matrixWorld.clone().invert();
  car.panelShapes=[];
  for(const joint of car.joints){
    if(!['hood','boot'].includes(joint.userData.joint.id)) continue;
    const box=panelBox(joint);
    if(box.isEmpty()) continue;
    const frame=inverse.clone().multiply(joint.matrixWorld);
    const scale=new V().setFromMatrixScale(frame);
    const half=box.getSize(new V()).multiply(scale).multiplyScalar(.5).max(new V(.032,.032,.032));
    const collider=physics.world.createCollider(rapier.ColliderDesc.cuboid(...half.toArray())
      .setDensity(0).setSolverGroups(groups).setFriction(.42),body);
    collider.setEnabled(false);
    car.panelShapes.push({joint,box,collider,half});
  }
  car.syncPanels=()=>{
    car.root.updateWorldMatrix(true,true);
    inverse.copy(car.root.matrixWorld).invert();
    for (const part of car.panelShapes){
      const {joint,box,collider}=part;
      const open=!!joint.rotation[joint.userData.joint.axis];
      collider.setEnabled(open);
      if (!open) continue;
      const local=inverse.clone().multiply(joint.matrixWorld);
      const center=box.getCenter(new V()).applyMatrix4(local);
      center.y-=body._openWorldCenterY;
      collider.setTranslationWrtParent(center);
      collider.setRotationWrtParent(new T.Quaternion().setFromRotationMatrix(new T.Matrix4().extractRotation(local)));
    }
    body.wakeUp();
  };
}

// Parked-object queries (line of sight, civilian pathing, placement) use
// the world's spatial index independently of the Rapier step. Keep those
// bounds in sync with the same hinges, including on the fallback controller.
export function syncParkedParts(world, car) {
  const parked = !!car.parkedCol;
  const parts = car.parkedParts ??= [];
  if (!parked && !parts.length) return;
  if (parked && !parts.length) {
    car.root.updateWorldMatrix(true,true);
    if (car.flight) {
      for (const [x,y,z,hx,hy,hz] of hull.slice(4)) {
        const box = new T.Box3().setFromCenterAndSize(new V(x,y,z),new V(2*hx,2*hy,2*hz));
        parts.push({ joint:car.root,box });
      }
    } else {
      for (const joint of car.joints) {
        if (!['hood','boot'].includes(joint.userData.joint.id)) continue;
        const box = car.panelShapes?.find(p=>p.joint===joint)?.box ?? panelBox(joint);
        if (!box.isEmpty()) parts.push({joint,box});
      }
    }
  }
  for (const part of parts) {
    const {joint,box,bounds}=part;
    const enabled=parked && (car.flight || joint.rotation[joint.userData.joint.axis]);
    let next;
    if (enabled) {
      joint.updateWorldMatrix(true,false);
      next=box.clone().applyMatrix4(joint.matrixWorld);
      if (bounds && bounds.min.distanceToSquared(next.min)<1e-6 && bounds.max.distanceToSquared(next.max)<1e-6) continue;
    }
    if (bounds) {
      const i=world.colliders.indexOf(bounds);
      if (i>=0) world.colliders.splice(i,1);
      world.bvhWorld?.removeAABB(bounds);
      part.bounds=null;
    }
    if (next) {
      const center=next.getCenter(new V()), size=next.getSize(new V());
      part.bounds=world.addCollider(center.x,next.min.y,center.z,size.x,size.y,size.z,false,car.flight?'tail':'panel',null);
    }
  }
}
