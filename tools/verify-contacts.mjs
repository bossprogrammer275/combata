import assert from 'node:assert/strict';

export async function checkContacts(page,capture) {
  const run=fn=>page.evaluate(fn);
  await run(async()=>{
    window.T=await import('three');
    window.R=await import('./js/lib/rapier.es.js');
    window.car=await v.spawn({kind:'van',x:-57,z:34,ry:Math.PI});
    step(60);
    window.approach=()=>{
      p.pos.copy(car.root.localToWorld(car.interactionAnchors.entry.clone()));
      g.physics.setPlayerPosition(...p.pos.toArray());
      p.onGround=true;
    };
    approach();
    step(4);
  });
  for(const key of ['i','l']) await page.keyboard.press(key);
  const panels=await run(()=>{
    step(6);
    car.root.updateWorldMatrix(true,true);
    const data=car.panelShapes.map(({joint,collider,box})=>{
      const center=box.getCenter(new T.Vector3()).applyMatrix4(joint.matrixWorld);
      const ray=new R.Ray(center.clone().add({x:1.5,y:0,z:0}),{x:-1,y:0,z:0});
      const hit=g.physics.world.castRay(ray,3,true,undefined,undefined,undefined,undefined,c=>c.handle===collider.handle);
      return {id:joint.userData.joint.id,hit:!!hit,error:center.distanceTo(collider.translation())};
    });
    // Cross the open van doors behind the chassis. Repeat once closed.
    window.probe=()=>{
      const start=car.root.localToWorld(new T.Vector3(-2,0,-3.32));
      start.y=.03;
      p.pos.copy(start);
      g.physics.setPlayerPosition(...p.pos.toArray());
      step(2);
      return g.physics.movePlayer(2,0,0).movement.x;
    };
    const travel=probe();
    step(2);
    g.camera.position.copy(car.pos).add({x:-4,y:2.4,z:-7});
    g.camera.lookAt(car.pos.clone().add({x:0,y:1.1,z:-2.7}));
    return {data,travel};
  });
  console.log('Open van',panels);
  await capture('cargo-contact');
  assert.ok(panels.data.some(p=>p.id==='boot') && panels.data.some(p=>p.id==='hood'));
  assert.ok(panels.data.every(p=>p.hit && p.error<.06));
  assert.ok(panels.travel<1.5);
  await run(()=>{approach();step(3)});
  for(const key of ['i','l']) await page.keyboard.press(key);
  const closed=await run(()=>{
    step(4);
    const travel=probe();
    return {travel,disabled:car.panelShapes.every(p=>!p.collider.isEnabled())};
  });
  console.log('Closed van',closed);
  assert.ok(closed.disabled && closed.travel>1.95);
  assert.ok(await run(()=>{approach();return v.enter(car,p,'driver')}));
  const lights=await run(()=>{
    g.input.forward=1;
    step(90);
    g.input.forward=-1;
    step(4);
    const brake=car.brakeLights;
    step(160);
    g.input.forward=0;
    return {brake,reverse:car.reverseLights};
  });
  console.log('Pedals',lights);
  assert.ok(lights.brake && lights.reverse);
  await run(async()=>{
    v.resetOccupant(p);
    window.car=await v.spawn({kind:'bus',x:38,z:36,ry:Math.PI});
    step(30);
    approach();
    if(!v.enter(car,p,'driver')) throw Error('Coach driver failed to board');
    step(1);
    g.camera.updateMatrixWorld();
    const bumper=car.root.localToWorld(new T.Vector3(0,0,-7.426)).project(g.camera);
    if (bumper.y < -.94 || bumper.z>1) throw Error('Coach outside chase view');
    step(35);
  });
  await capture('coach-chase');
  await page.keyboard.press('v');
  await run(()=>step(15));
  await capture('coach-driver');
  await page.keyboard.press('v');
  await run(async()=>{
    v.resetOccupant(p);
    window.car=await v.spawn({kind:'heli',x:10,z:40,ry:Math.PI});
    const wall=new T.Mesh(new T.BoxGeometry(16,14,.1),new T.MeshStandardMaterial({color:0xb97149}));
    wall.position.set(10,7,52.05);
    g.scene.add(wall);
    const bounds=new T.Box3().setFromObject(wall);
    g.physics.registerStaticAABB(bounds.min,bounds.max);
    step(5);
    approach();
    if(!v.enter(car,p,'driver')) throw Error('Pilot failed to board');
    g.input.sprint=true;
    step(82);
    g.input.sprint=false;
    step(40);
  });
  const contact=await run(()=>{
    g.input.forward=1;
    step(150);
    const pos=car.pos.clone();
    g.camera.position.copy(pos).add({x:-11,y:5,z:-5});
    g.camera.lookAt(pos.clone().add({x:0,y:2,z:1.8}));
    return {contact:car.flight.contact,z:pos.z,y:pos.y,integrity:car.integrity};
  });
  console.log('Flight into wall',contact);
  await capture('rotor-contact');
  assert.ok(contact.contact==='rotor' && contact.z>46 && contact.z<47.35 && contact.integrity<100);
  assert.ok(await run(()=>{
    g.input.forward=-1;
    step(45);
    return car.pos.z<46 && !car.flight.contact;
  }),'aircraft must reverse away from obstacle');
}
